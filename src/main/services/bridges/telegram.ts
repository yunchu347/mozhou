import { createHash } from 'node:crypto'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageKind,
  MessageSyncCursor,
  MessageThread,
  ThreadKind
} from '../../../shared/messaging'
import { platformMeta } from '../../../shared/messaging'
import type { BridgeContext, BridgeSnapshot, MessageBridge } from './types'
import {
  asArray,
  asRecord,
  buildMessage,
  buildThread,
  firstNumber,
  firstText,
  isUrgentText,
  stableId,
  toIso
} from './helpers'

/** Telegram Bot API long-polling adapter.
 *
 * Design notes:
 * - The bot token never enters settings or logs. It is read from the Windows
 *   DPAPI credential vault under host id `telegram` (the token is the password
 *   field). If the token is missing the bridge reports `not-configured` and
 *   never throws, so other platforms keep syncing.
 * - `getUpdates` uses an integer `offset` that must advance past every handled
 *   update to acknowledge it. The offset survives restarts by persisting
 *   `lastOffset` through the store (a namespaced settings key), NOT via the
 *   per-thread message_sync_state table (which is keyed by thread and would be
 *   lost on a first sync with zero new messages).
 * - Thread ids follow `telegram:private:<chatId>` / `telegram:group:<chatId>`;
 *   groups, supergroups and channels all collapse to `group`/`channel` kinds.
 * - The bot id (from `getMe`) decides send direction: messages whose
 *   `from.id` equals the bot id are `out`, everything else is `in`.
 */

const API_BASE = 'https://api.telegram.org'
const OFFSET_KEY = 'telegram_bridge_offset'
const DEFAULT_POLL_INTERVAL = 20
const DEFAULT_TIMEOUT_SEC = 25
/** How many updates one long-polling call may return; Telegram hard-caps 100. */
const UPDATE_BATCH = 100
/** Initial-sync backfill window: single getUpdates call, so keep it bounded. */
const MAX_INITIAL_UPDATES = UPDATE_BATCH

interface TelegramUser {
  id?: number
  is_bot?: boolean
  first_name?: string
  last_name?: string
  username?: string
}

interface TelegramChat {
  id?: number
  type?: string
  title?: string
  username?: string
  first_name?: string
  last_name?: string
}

interface TelegramMessage {
  message_id?: number
  date?: number
  from?: TelegramUser
  chat?: TelegramChat
  text?: string
  caption?: string
  photo?: unknown[]
  document?: Record<string, unknown>
  audio?: Record<string, unknown>
  voice?: Record<string, unknown>
  video?: Record<string, unknown>
  sticker?: Record<string, unknown>
  animation?: Record<string, unknown>
  new_chat_title?: string
}

interface TelegramUpdate {
  update_id: number
  message?: TelegramMessage
  edited_message?: TelegramMessage
  channel_post?: TelegramMessage
  edited_channel_post?: TelegramMessage
}

interface PersistedOffset {
  lastOffset: number
  lastSyncAt?: string
  /** token 的 SHA-256 前 16 位，只用于识别轮换，不是 token 本身。 */
  tokenFingerprint?: string
  /** 上次 getMe 拿到的 bot id；指纹缺失的旧数据也能靠它识别换 bot。 */
  botId?: number
}

/** 生成不可逆的 token 指纹，避免把 token 本身写进 bridge kv 或日志。 */
function fingerprintToken(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 16)
}

function chatKind(chat: TelegramChat): ThreadKind {
  const type = String(chat.type ?? '').toLowerCase()
  if (type === 'private') return 'private'
  if (type === 'channel') return 'channel'
  if (type === 'supergroup' || type === 'group') return 'group'
  return 'group'
}

function chatDisplayName(chat: TelegramChat): string {
  const title = firstText(chat.title)
  if (title) return title
  const person = [firstText(chat.first_name), firstText(chat.last_name)].filter(Boolean).join(' ').trim()
  if (person) return person
  return firstText(chat.username, chat.id)
}

function senderName(user: TelegramUser | undefined, fallback: string): string {
  if (!user) return fallback
  const person = [firstText(user.first_name), firstText(user.last_name)].filter(Boolean).join(' ').trim()
  return firstText(person, user.username, user.id, fallback)
}

function normalizeKind(message: TelegramMessage): MessageKind {
  if (asArray(message.photo).length) return 'image'
  if (message.document) return 'file'
  if (message.audio || message.voice) return 'audio'
  if (message.video || message.animation) return 'video'
  if (message.sticker) return 'other'
  if (message.text || message.caption) return 'text'
  return 'other'
}

function messageText(message: TelegramMessage): string {
  const text = firstText(message.text, message.caption, message.new_chat_title)
  if (text) return text
  const kind = normalizeKind(message)
  if (kind === 'image') return '[图片]'
  if (kind === 'file') {
    const name = firstText(asRecord(message.document).file_name)
    return name ? `[文件] ${name}` : '[文件]'
  }
  if (kind === 'audio') return '[语音]'
  if (kind === 'video') return '[视频]'
  return '[非文本消息]'
}

export class TelegramBridge implements MessageBridge {
  readonly platform: ChatPlatform = 'telegram'
  readonly bridgeId = 'telegram-bot'
  readonly read = true
  readonly write = true
  private lastSyncAt?: string
  private cachedBotId?: number
  private tokenFingerprint?: string
  private lastState: BridgeStatus['connection'] = 'not-configured'
  private lastMessage = '尚未配置 Telegram Bot Token'

  constructor(private readonly context: BridgeContext) {}

  private token(): string {
    // Vault host id is `telegram`; the bot token lives in the password field.
    return (this.context.getToken('telegram') ?? '').trim()
  }

  private pollIntervalSec(): number {
    const raw = Number(this.context.getSettings().telegramPollIntervalSec)
    if (!Number.isFinite(raw)) return DEFAULT_POLL_INTERVAL
    return Math.max(5, Math.min(300, Math.round(raw)))
  }

  /** 供 MessageService 按桥接自身的节奏调度 Telegram 自动同步。 */
  syncIntervalSec(): number {
    return this.pollIntervalSec()
  }

  private timeoutSec(): number {
    const raw = Number(this.context.getSettings().telegramPollTimeoutSec)
    if (!Number.isFinite(raw)) return DEFAULT_TIMEOUT_SEC
    return Math.max(5, Math.min(60, Math.round(raw)))
  }

  private loadOffset(): PersistedOffset {
    try {
      const stored = this.context.store.getBridgeKv<PersistedOffset>(OFFSET_KEY)
      if (stored && typeof stored.lastOffset === 'number') return stored
    } catch {
      // fall through to defaults
    }
    return { lastOffset: 0 }
  }

  private saveOffset(offset: PersistedOffset): void {
    try {
      this.context.store.setBridgeKv(OFFSET_KEY, offset)
    } catch {
      // Persisting the offset must never break a sync.
    }
  }

  private async call<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    const token = this.token()
    if (!token) throw new Error('未配置 Telegram Bot Token')
    const url = `${API_BASE}/bot${token}/${method}`
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params ?? {}),
        signal: AbortSignal.timeout((this.timeoutSec() + 5) * 1000)
      })
    } catch (error) {
      // 只保留错误类型与机器错误码：原始 message 可能带 token 的 URL。
      const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined
      const reason = code && /^[A-Z0-9_]+$/.test(code) ? code : error instanceof Error ? error.name : '未知错误'
      throw new Error(`Telegram 网络请求失败：${reason}`)
    }
    const payload = asRecord(await response.json().catch(() => ({})))
    if (!response.ok || payload.ok === false) {
      const description = firstText(payload.description, `HTTP ${response.status}`)
      // Telegram echoes the token in some error strings; scrub the URL form.
      const safe = description
        .split(token)
        .join('<token>')
        .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot<token>')
      throw new Error(`Telegram API 返回错误：${safe}`)
    }
    return payload.result as T
  }

  private async ensureBotId(): Promise<number | undefined> {
    if (this.cachedBotId !== undefined) return this.cachedBotId
    const me = asRecord(await this.call<Record<string, unknown>>('getMe'))
    const id = firstNumber(me.id)
    if (id !== undefined) this.cachedBotId = id
    return this.cachedBotId
  }

  async sync(): Promise<BridgeSnapshot> {
    if (!this.context.getSettings().telegramBridgeEnabled) {
      this.lastState = 'not-configured'
      this.lastMessage = 'Telegram 桥接已关闭，可在设置中开启'
      return {
        connection: 'not-configured',
        online: false,
        message: this.lastMessage,
        threads: [],
        messages: []
      }
    }
    const token = this.token()
    if (!token) {
      this.lastState = 'not-configured'
      this.lastMessage = '尚未配置 Telegram Bot Token，请在设置中保存'
      return {
        connection: 'not-configured',
        online: false,
        message: this.lastMessage,
        threads: [],
        messages: []
      }
    }

    const fingerprint = fingerprintToken(token)
    let persisted = this.loadOffset()
    const tokenRotated =
      (persisted.tokenFingerprint !== undefined && persisted.tokenFingerprint !== fingerprint) ||
      (this.tokenFingerprint !== undefined && this.tokenFingerprint !== fingerprint)
    if (tokenRotated) {
      // Token 换过之后旧的 getMe 结果与 offset 都属于上一个 bot：方向判定会错，
      // getUpdates 也会从旧 offset 空转，所以两者一起清零并重写 bridge kv。
      this.cachedBotId = undefined
      persisted = { lastOffset: 0 }
      this.saveOffset({ lastOffset: 0, tokenFingerprint: fingerprint })
    }
    this.tokenFingerprint = fingerprint

    let botId: number | undefined
    try {
      botId = await this.ensureBotId()
    } catch (error) {
      this.lastState = 'error'
      this.lastMessage = error instanceof Error ? error.message : 'Telegram getMe 失败'
      return {
        connection: 'error',
        online: false,
        message: this.lastMessage,
        threads: [],
        messages: []
      }
    }

    if (persisted.botId !== undefined && botId !== undefined && persisted.botId !== botId) {
      // 兼容旧版本 KV（没有 token 指纹）或指纹丢失的情况：bot id 变了，
      // 说明 token 已换，旧 offset 不能再用于新 bot。
      persisted = { lastOffset: 0 }
      this.saveOffset({ lastOffset: 0, tokenFingerprint: this.tokenFingerprint, botId })
    }

    const isInitial = persisted.lastOffset === 0
    const offset = persisted.lastOffset > 0 ? persisted.lastOffset : undefined

    let updates: TelegramUpdate[] = []
    try {
      const raw = await this.call<unknown>('getUpdates', {
        offset,
        timeout: isInitial ? 0 : this.timeoutSec(),
        limit: isInitial ? MAX_INITIAL_UPDATES : UPDATE_BATCH,
        allowed_updates: ['message', 'edited_message', 'channel_post', 'edited_channel_post']
      })
      updates = asArray(raw).map((item) => asRecord(item) as unknown as TelegramUpdate)
    } catch (error) {
      this.lastState = 'error'
      this.lastMessage = error instanceof Error ? error.message : 'Telegram getUpdates 失败'
      return {
        connection: 'error',
        online: false,
        message: this.lastMessage,
        threads: [],
        messages: []
      }
    }

    const threads = new Map<string, MessageThread>()
    const messages: ChatMessage[] = []
    let maxUpdateId = persisted.lastOffset > 0 ? persisted.lastOffset - 1 : -1

    for (const update of updates) {
      const updateId = Number(update.update_id)
      if (!Number.isFinite(updateId)) continue
      if (updateId > maxUpdateId) maxUpdateId = updateId
      const message = update.message ?? update.channel_post ?? update.edited_message ?? update.edited_channel_post
      if (!message) continue
      const chatId = firstNumber(message.chat?.id)
      if (chatId === undefined) continue

      const kind = chatKind(asRecord(message.chat) as TelegramChat)
      const externalId = String(chatId)
      const threadId = `${this.platform}:${kind}:${externalId}`
      const name = chatDisplayName(asRecord(message.chat) as TelegramChat)
      const text = messageText(message)
      const createdAt = toIso(message.date)

      const direction: ChatMessage['direction'] =
        botId !== undefined && Number(message.from?.id) === botId ? 'out' : 'in'

      const existing = threads.get(threadId)
      if (!existing || createdAt >= existing.lastMessageAt) {
        threads.set(threadId, buildThread({
          platform: this.platform,
          kind,
          externalId,
          name,
          lastMessage: text,
          lastMessageAt: createdAt,
          bridgeId: this.bridgeId,
          urgent: isUrgentText(text)
        }))
      }

      messages.push(buildMessage({
        platform: this.platform,
        threadId,
        externalId: firstText(message.message_id, update.update_id),
        senderId: firstText(message.from?.id),
        senderName: direction === 'out' ? '我' : senderName(asRecord(message.from) as TelegramUser, name),
        direction,
        kind: normalizeKind(message),
        text,
        createdAt,
        rawType: update.channel_post ? 'channel_post' : 'message'
      }))
    }

    const nextOffset = maxUpdateId >= 0 ? maxUpdateId + 1 : persisted.lastOffset
    this.lastSyncAt = new Date().toISOString()
    this.saveOffset({
      lastOffset: nextOffset,
      lastSyncAt: this.lastSyncAt,
      tokenFingerprint: this.tokenFingerprint,
      botId
    })

    // Unread accounting lives in the store: it only counts a message when the
    // thread already existed before this snapshot (existingThreads check) and
    // the message is `in`. That makes the first backfill passive automatically,
    // so an initial sync never inflates unread counts while later incremental
    // syncs surface only genuinely new incoming messages.
    this.lastState = threads.size || messages.length ? 'connected' : 'configured'
    this.lastMessage = isInitial
      ? `Telegram 初始同步：${messages.length} 条历史消息`
      : `Telegram 拉取 ${updates.length} 条更新`

    const cursors: MessageSyncCursor[] = []
    return {
      connection: this.lastState,
      online: true,
      message: this.lastMessage,
      threads: Array.from(threads.values()),
      messages,
      cursors
    }
  }

  async status(): Promise<BridgeStatus> {
    const descriptor = platformMeta(this.platform)
    if (!this.context.getSettings().telegramBridgeEnabled) {
      return {
        platform: this.platform,
        name: descriptor.name,
        adapter: 'Telegram Bot API long polling',
        connection: 'not-configured',
        online: false,
        read: this.read,
        write: this.write,
        message: 'Telegram 桥接已关闭，可在设置中开启',
        lastSyncAt: this.lastSyncAt,
        threadCount: 0,
        messageCount: 0,
        planned: false,
        setupHint: descriptor.setupHint
      }
    }
    const hasToken = Boolean(this.token())
    if (!hasToken) {
      return {
        platform: this.platform,
        name: descriptor.name,
        adapter: 'Telegram Bot API long polling',
        connection: 'not-configured',
        online: false,
        read: this.read,
        write: this.write,
        message: '尚未配置 Telegram Bot Token，请在设置中保存',
        lastSyncAt: this.lastSyncAt,
        threadCount: 0,
        messageCount: 0,
        planned: false,
        setupHint: descriptor.setupHint
      }
    }
    return {
      platform: this.platform,
      name: descriptor.name,
      adapter: 'Telegram Bot API long polling',
      connection: this.lastState === 'not-configured' ? 'configured' : this.lastState,
      online: this.lastState === 'connected',
      read: this.read,
      write: this.write,
      message: this.lastMessage,
      lastSyncAt: this.lastSyncAt,
      threadCount: 0,
      messageCount: 0,
      planned: false,
      setupHint: descriptor.setupHint
    }
  }

  async sendText(thread: MessageThread, text: string): Promise<ChatMessage> {
    const chatId = thread.externalId
    if (!chatId) throw new Error('缺少 Telegram chat id，无法发送')
    const result = asRecord(await this.call<Record<string, unknown>>('sendMessage', {
      chat_id: chatId,
      text,
      // Long-polling bots do not receive messages they send themselves, so mark
      // outgoing text `out` by construction.
      disable_web_page_preview: true
    }))
    const messageId = firstText(result.message_id, stableId('telegram-send', thread.id, Date.now(), text))
    return buildMessage({
      platform: this.platform,
      threadId: thread.id,
      externalId: messageId,
      senderId: 'self',
      senderName: '我',
      direction: 'out',
      kind: 'text',
      text,
      createdAt: toIso(result.date),
      rawType: 'sendMessage'
    })
  }

  async dispose(): Promise<void> {
    return undefined
  }
}
