import { createRequire } from 'node:module'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { AppSettings } from '../../../shared/types'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageThread,
  BridgeConnectionStatus
} from '../../../shared/messaging'
import type { Store } from '../database'
import type { QqChatKey } from '../../workers/pool'
import type { BridgeContext, BridgeSnapshot, MessageBridge } from './types'
import {
  asArray,
  asRecord,
  avatarText,
  buildMessage,
  buildThread,
  firstNumber,
  firstText,
  isUrgentText,
  kindFromOneBotSegments,
  stableId,
  textFromOneBotSegments,
  toIso,
  truncateText
} from './helpers'

const require = createRequire(__filename)
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => {
    prepare(sql: string): {
      all(...args: unknown[]): unknown[]
      get(...args: unknown[]): unknown
    }
    close(): void
  }
}

interface OneBotResponse {
  status?: string
  retcode?: number
  data?: unknown
  message?: string
  wording?: string
}

class OneBotClient {
  private readonly base: string
  private readonly token: string
  private route = ''

  constructor(baseUrl: string, token: string) {
    this.base = baseUrl.trim().replace(/\/+$/, '')
    this.token = token.trim()
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (this.token) headers.authorization = `Bearer ${this.token}`
    return headers
  }

  private async post(url: string, action: string, params: Record<string, unknown>): Promise<OneBotResponse> {
    const response = await fetch(url, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ action, params }),
      signal: AbortSignal.timeout(8_000)
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json() as OneBotResponse
  }

  async call(action: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const candidates = this.route
      ? [`${this.base}${this.route}`]
      : [this.base, `${this.base}/`, `${this.base}/api`, `${this.base}/api/`]
    let lastError: unknown
    for (const url of candidates) {
      try {
        const payload = await this.post(url, action, params)
        if (payload.status === 'failed' || (payload.retcode !== undefined && payload.retcode !== 0)) {
          throw new Error(payload.message ?? payload.wording ?? `OneBot retcode ${payload.retcode}`)
        }
        const parsed = new URL(url)
        this.route = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '')
        return payload.data
      } catch (error) {
        lastError = error
      }
    }
    throw lastError instanceof Error ? lastError : new Error('OneBot 请求失败')
  }
}

function resolveLocalIndexPath(settings: AppSettings): string {
  const explicit = settings.qqLocalIndexPath.trim()
  if (explicit) {
    const expanded = explicit
      .replace(/^~(?=$|[\\/])/, homedir())
      .replace(/%LOCALAPPDATA%/gi, process.env.LOCALAPPDATA ?? '')
      .replace(/%APPDATA%/gi, process.env.APPDATA ?? '')
    return isAbsolute(expanded) ? expanded : resolve(expanded)
  }
  const candidates = [
    join(process.env.LOCALAPPDATA ?? '', 'dsh-qqnt-chat-export', 'work', 'index.sqlite'),
    join(process.env.APPDATA ?? '', 'dsh-qqnt-chat-export', 'work', 'index.sqlite'),
    join(homedir(), 'AppData', 'Local', 'dsh-qqnt-chat-export', 'work', 'index.sqlite'),
    join(homedir(), 'Documents', 'QQExport', 'index.sqlite')
  ]
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? candidates[0]
}

/** Read only the chat keys from the main thread; the heavy message parsing is sharded. */
function listQqChatKeys(dbPath: string): QqChatKey[] {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const rows = db.prepare(
      'SELECT chat_kind, chat_id FROM chats'
    ).all() as Array<{ chat_kind?: string; chat_id?: string }>
    return rows
      .map((row) => ({
        kind: String(row.chat_kind) === 'group' ? 'group' as const : 'private' as const,
        id: String(row.chat_id ?? '')
      }))
      .filter((chat) => chat.id)
  } finally {
    db.close()
  }
}

function segmentKind(segKinds: string, text: string): ChatMessage['kind'] {
  const kinds = segKinds.split(',').map((item) => item.trim()).filter(Boolean)
  if (kinds.includes('2')) return 'image'
  if (kinds.includes('3')) return 'file'
  if (kinds.includes('4')) return 'audio'
  if (kinds.includes('5')) return 'video'
  if (kinds.includes('10')) return 'link'
  if (kinds.includes('8') && !text) return 'system'
  if (kinds.includes('1') || text) return 'text'
  return 'other'
}

export class QqLocalBridge implements MessageBridge {
  readonly platform: ChatPlatform = 'qq'
  readonly bridgeId = 'qq-local-index'
  readonly read = true
  readonly write = false
  private lastSyncAt?: string
  private statusCache?: { at: number; path: string; value: BridgeStatus }

  constructor(private readonly context: BridgeContext) {}

  private open(): { db: InstanceType<typeof DatabaseSync>; path: string } {
    const path = resolveLocalIndexPath(this.context.getSettings())
    if (!existsSync(path)) throw new Error(`QQ 本地索引不存在：${path}`)
    const stat = statSync(path)
    if (!stat.isFile() || stat.size < 1024) throw new Error('QQ 本地索引文件不完整')
    return { db: new DatabaseSync(path, { readOnly: true }), path }
  }

  async sync(): Promise<BridgeSnapshot> {
    const settings = this.context.getSettings()
    if (!settings.messageIncrementalSync || !this.context.workers) return this.syncInline()
    try {
      const dbPath = resolveLocalIndexPath(settings)
      if (!existsSync(dbPath)) throw new Error(`QQ 本地索引不存在：${dbPath}`)
      const result = await this.context.workers.parseQqLocal(
        dbPath,
        listQqChatKeys(dbPath),
        this.context.store.getMessageSyncStates('qq'),
        160
      )
      this.lastSyncAt = new Date().toISOString()
      return { ...result.snapshot, cursors: result.cursors }
    } catch {
      return this.syncInline()
    }
  }

  private async syncInline(): Promise<BridgeSnapshot> {
    const threads: MessageThread[] = []
    const messages: ChatMessage[] = []
    const { db } = this.open()
    try {
      const rows = db.prepare(
        `WITH ranked AS (
           SELECT m.chat_kind, m.chat_id, m.ts, m.text, m.sender_name, m.is_out,
                  c.name, COUNT(*) OVER (PARTITION BY m.chat_kind, m.chat_id) AS total,
                  ROW_NUMBER() OVER (PARTITION BY m.chat_kind, m.chat_id ORDER BY m.ts DESC) AS rn
           FROM messages m
           LEFT JOIN chats c ON c.chat_kind = m.chat_kind AND c.chat_id = m.chat_id
           WHERE m.ts > 0
         )
         SELECT chat_kind, chat_id, name, ts, text, sender_name, is_out, total
         FROM ranked WHERE rn = 1 ORDER BY ts DESC`
      ).all() as Array<Record<string, unknown>>

      for (const row of rows) {
        const chatKind = String(row.chat_kind) === 'group' ? 'group' : 'private'
        const chatId = String(row.chat_id)
        const displayName = firstText(row.name, row.chat_id)
        const lastText = firstText(row.text, '[暂无文本]')
        const thread = buildThread({
          platform: 'qq',
          kind: chatKind,
          externalId: chatId,
          name: displayName,
          lastMessage: lastText,
          lastMessageAt: toIso(row.ts),
          bridgeId: this.bridgeId,
          urgent: isUrgentText(lastText)
        })
        threads.push(thread)

        const history = db.prepare(
          `SELECT CAST(id AS TEXT) AS id, CAST(msg_id AS TEXT) AS msg_id, ts, sender_uid, sender_qq, sender_name, is_out, msg_type, subtype, seg_kinds, text
           FROM messages
           WHERE chat_kind = ? AND chat_id = ? AND ts > 0
           ORDER BY ts DESC LIMIT 160`
        ).all(chatKind, chatId) as Array<Record<string, unknown>>

        for (const item of history.reverse()) {
          const text = firstText(item.text, '[空消息]')
          const externalId = firstText(item.msg_id, item.id)
          const out = Number(item.is_out) === 1
          messages.push(buildMessage({
            platform: 'qq',
            threadId: thread.id,
            externalId,
            senderId: firstText(item.sender_uid, item.sender_qq),
            senderName: out ? '我' : firstText(item.sender_name, chatKind === 'private' ? displayName : '群成员'),
            direction: out ? 'out' : 'in',
            kind: segmentKind(firstText(item.seg_kinds), text),
            text,
            createdAt: toIso(item.ts),
            rawType: `${String(item.msg_type ?? '')}/${String(item.subtype ?? '')}`
          }))
        }
      }
    } finally {
      db.close()
    }

    this.lastSyncAt = new Date().toISOString()
    return {
      connection: 'connected',
      online: true,
      message: `已连接 QQ NT 本地索引，共 ${threads.length} 个会话`,
      threads,
      messages
    }
  }

  async status(): Promise<BridgeStatus> {
    const path = resolveLocalIndexPath(this.context.getSettings())
    if (this.statusCache && this.statusCache.path === path && Date.now() - this.statusCache.at < 60_000) {
      return this.statusCache.value
    }
    let connection: BridgeConnectionStatus = 'not-configured'
    let message = `未找到 QQ 本地索引：${path}`
    let online = false
    let threadCount = 0
    let messageCount = 0
    if (existsSync(path)) {
      try {
        const { db } = this.open()
        try {
          const chatCount = db.prepare('SELECT COUNT(*) AS n FROM chats').get() as { n: number }
          const msgCount = db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }
          threadCount = Number(chatCount?.n ?? 0)
          messageCount = Number(msgCount?.n ?? 0)
          connection = 'connected'
          online = true
          message = `QQ 本地索引可用，${threadCount} 个会话 / ${messageCount} 条消息`
        } finally {
          db.close()
        }
      } catch (error) {
        connection = 'error'
        message = error instanceof Error ? error.message : 'QQ 本地索引读取失败'
      }
    }
    const status: BridgeStatus = {
      platform: 'qq',
      name: 'QQ',
      adapter: 'QQ NT 本地索引',
      connection,
      online,
      read: true,
      write: false,
      message,
      lastSyncAt: this.lastSyncAt,
      threadCount,
      messageCount,
      planned: false,
      setupHint: '在设置中填写 QQ 导出索引 index.sqlite 的路径，或先用 dsh-qqnt-chat-export 建立索引。'
    }
    this.statusCache = { at: Date.now(), path, value: status }
    return status
  }
}

export class QqOneBotBridge implements MessageBridge {
  readonly platform: ChatPlatform = 'qq'
  readonly bridgeId = 'qq-onebot'
  readonly read = true
  readonly write = true
  private lastSyncAt?: string
  private lastMessage = '未连接'

  constructor(private readonly context: BridgeContext) {}

  private client(): OneBotClient {
    const settings = this.context.getSettings()
    const token = this.context.getToken('llbot') ?? this.context.getToken('qq-bridge') ?? ''
    return new OneBotClient(settings.qqBridgeUrl, token)
  }

  async sync(): Promise<BridgeSnapshot> {
    const client = this.client()
    const login = asRecord(await client.call('get_login_info'))
    const selfId = firstText(login.user_id)
    let contacts: Array<Record<string, unknown>> = []
    try {
      const recent = await client.call('get_recent_contact', { count: 100 })
      const recentRecord = asRecord(recent)
      const recentList = asArray(recent)
      contacts = (recentList.length ? recentList : asArray(recentRecord.contacts ?? recentRecord.list ?? recentRecord.data))
        .map((item) => asRecord(item))
    } catch {
      contacts = []
    }
    if (!contacts.length) {
      const [friends, groups] = await Promise.allSettled([
        client.call('get_friend_list'),
        client.call('get_group_list')
      ])
      if (friends.status === 'fulfilled') {
        for (const item of asArray(friends.value)) {
          const record = asRecord(item)
          contacts.push({ ...record, is_group: false })
        }
      }
      if (groups.status === 'fulfilled') {
        for (const item of asArray(groups.value)) {
          const record = asRecord(item)
          contacts.push({ ...record, is_group: true })
        }
      }
    }

    const threads: MessageThread[] = []
    const messages: ChatMessage[] = []
    const errors: string[] = []
    for (const contact of contacts.slice(0, 120)) {
      const peer = asRecord(contact.peer)
      const group = Boolean(contact.is_group ?? contact.group_id ?? contact.group_name ?? peer.group_id)
      const id = firstText(
        group ? contact.group_id : undefined,
        group ? peer.group_id : undefined,
        contact.peer_id,
        contact.user_id,
        contact.chat_id,
        peer.peer_id,
        peer.user_id
      )
      if (!id) continue
      const name = firstText(
        group ? contact.group_name : undefined,
        contact.peer_name,
        peer.peer_name,
        contact.remark,
        contact.nickname,
        peer.nickname,
        contact.card,
        id
      )
      try {
        const data = asRecord(await client.call(
          group ? 'get_group_msg_history' : 'get_friend_msg_history',
          group ? { group_id: id, count: 120 } : { user_id: id, count: 120 }
        ))
        const history = asArray(data.messages ?? data.message ?? data).map((item) => asRecord(item))
        history.sort((left, right) => Number(left.time ?? 0) - Number(right.time ?? 0))
        const latest = history[history.length - 1]
        const latestText = latest
          ? firstText(latest.raw_message, textFromOneBotSegments(asArray(latest.message)), '[非文本消息]')
          : '[暂无消息]'
        const thread = buildThread({
          platform: 'qq',
          kind: group ? 'group' : 'private',
          externalId: id,
          name,
          lastMessage: latestText,
          lastMessageAt: latest ? toIso(latest.time) : new Date().toISOString(),
          bridgeId: this.bridgeId,
          urgent: isUrgentText(latestText)
        })
        threads.push(thread)
        for (const item of history) {
          const segments = asArray(item.message)
          const text = firstText(item.raw_message, textFromOneBotSegments(segments), '[非文本消息]')
          const sender = asRecord(item.sender)
          const senderId = firstText(sender.user_id, item.user_id, item.sender_id)
          const out = Boolean(selfId) && senderId === selfId
          messages.push(buildMessage({
            platform: 'qq',
            threadId: thread.id,
            externalId: firstText(item.message_id, item.msg_id, item.seq),
            senderId,
            senderName: out ? '我' : firstText(sender.card, sender.nickname, name),
            direction: out ? 'out' : 'in',
            kind: kindFromOneBotSegments(segments, text),
            text,
            createdAt: toIso(item.time),
            rawType: firstText(item.sub_type, item.message_type)
          }))
        }
      } catch (error) {
        errors.push(`${name || id}: ${error instanceof Error ? error.message : '历史消息读取失败'}`)
        threads.push(buildThread({
          platform: 'qq',
          kind: group ? 'group' : 'private',
          externalId: id,
          name,
          lastMessage: '[历史消息读取失败]',
          lastMessageAt: new Date().toISOString(),
          bridgeId: this.bridgeId
        }))
      }
    }

    if (!threads.length) throw new Error(errors[0] ?? 'OneBot 未返回任何会话')
    this.lastSyncAt = new Date().toISOString()
    this.lastMessage = `LLBot 在线，${threads.length} 个会话${errors.length ? `，${errors.length} 个会话读取失败` : ''}`
    return {
      connection: errors.length ? 'degraded' : 'connected',
      online: true,
      message: this.lastMessage,
      threads,
      messages
    }
  }

  async status(): Promise<BridgeStatus> {
    const settings = this.context.getSettings()
    try {
      const login = asRecord(await this.client().call('get_login_info'))
      const nickname = firstText(login.nickname, login.user_id, '已登录')
      this.lastMessage = `LLBot 在线：${nickname}`
      return {
        platform: 'qq',
        name: 'QQ',
        adapter: 'LLBot OneBot 11',
        connection: 'connected',
        online: true,
        read: true,
        write: true,
        message: this.lastMessage,
        lastSyncAt: this.lastSyncAt,
        threadCount: this.context.store.listMessageThreads('qq').length,
        messageCount: 0,
        planned: false,
        setupHint: `当前地址 ${settings.qqBridgeUrl}`
      }
    } catch (error) {
      this.lastMessage = error instanceof Error ? error.message : 'LLBot 未连接'
      return {
        platform: 'qq',
        name: 'QQ',
        adapter: 'LLBot OneBot 11',
        connection: 'error',
        online: false,
        read: true,
        write: false,
        message: this.lastMessage,
        lastSyncAt: this.lastSyncAt,
        threadCount: 0,
        messageCount: 0,
        planned: false,
        setupHint: `请确认 LLBot 已启动并监听 ${settings.qqBridgeUrl}`
      }
    }
  }

  async sendText(thread: MessageThread, text: string): Promise<ChatMessage> {
    if (thread.bridgeId !== this.bridgeId) {
      throw new Error('当前 QQ 会话来自本地索引，只读；切到 LLBot OneBot 后才能回复')
    }
    const group = thread.kind === 'group'
    const data = asRecord(await this.client().call(
      group ? 'send_group_msg' : 'send_private_msg',
      group ? { group_id: thread.externalId, message: text } : { user_id: thread.externalId, message: text }
    ))
    const messageId = firstText(data.message_id, data.messageId, data.msg_id, data.id)
    return buildMessage({
      platform: 'qq',
      threadId: thread.id,
      externalId: messageId || stableId('qq-send', thread.id, Date.now(), text),
      senderId: 'self',
      senderName: '我',
      direction: 'out',
      kind: 'text',
      text,
      createdAt: new Date().toISOString(),
      rawType: group ? 'send_group_msg' : 'send_private_msg'
    })
  }
}

export class QqBridge implements MessageBridge {
  readonly platform: ChatPlatform = 'qq'
  readonly bridgeId = 'qq'
  readonly read = true
  readonly write = true
  private readonly onebot: QqOneBotBridge
  private readonly local: QqLocalBridge
  private active: 'onebot' | 'local' = 'local'
  private lastMessage = '未连接'
  private lastSyncAt?: string
  private onebotError?: string

  constructor(private readonly context: BridgeContext) {
    this.onebot = new QqOneBotBridge(context)
    this.local = new QqLocalBridge(context)
  }

  async sync(): Promise<BridgeSnapshot> {
    const settings = this.context.getSettings()
    if (settings.qqBridgeMode === 'onebot') return this.runOneBot()
    if (settings.qqBridgeMode === 'local-index') return this.runLocal()
    try {
      return await this.runOneBot()
    } catch (error) {
      this.onebotError = error instanceof Error ? error.message : '未知错误'
      this.lastMessage = `LLBot 不可用，回退本地索引：${this.onebotError}`
      return this.runLocal()
    }
  }

  private async runOneBot(): Promise<BridgeSnapshot> {
    const snapshot = await this.onebot.sync()
    this.onebotError = undefined
    this.active = 'onebot'
    this.lastSyncAt = new Date().toISOString()
    this.lastMessage = snapshot.message
    return snapshot
  }

  private async runLocal(): Promise<BridgeSnapshot> {
    const snapshot = await this.local.sync()
    this.active = 'local'
    this.lastSyncAt = new Date().toISOString()
    this.lastMessage = snapshot.message
    return snapshot
  }

  async status(): Promise<BridgeStatus> {
    const settings = this.context.getSettings()
    if (settings.qqBridgeMode === 'onebot') {
      const status = await this.onebot.status()
      return { ...status, adapter: 'LLBot OneBot 11' }
    }
    if (settings.qqBridgeMode === 'local-index') {
      const status = await this.local.status()
      return { ...status, adapter: 'QQ NT 本地索引' }
    }
    const [onebot, local] = await Promise.all([this.onebot.status(), this.local.status()])
    if (onebot.online && this.onebotError) {
      return {
        ...onebot,
        adapter: 'LLBot OneBot 11（自动，实时写入不可用）',
        connection: 'degraded',
        write: false,
        message: local.online
          ? `QQ 本地索引可用 / LLBot 实时写入不可用（${this.onebotError}）`
          : `LLBot 实时写入不可用（${this.onebotError}）`,
        threadCount: local.threadCount || onebot.threadCount,
        messageCount: local.messageCount
      }
    }
    if (onebot.online) {
      return {
        ...onebot,
        adapter: 'LLBot OneBot 11（自动）',
        threadCount: local.threadCount || onebot.threadCount,
        messageCount: local.messageCount
      }
    }
    return {
      ...local,
      adapter: 'QQ NT 本地索引（自动回退）',
      connection: local.connection === 'connected' ? 'degraded' : local.connection,
      message: local.online
        ? `QQ 本地索引可用 / LLBot 实时写入不可用（${onebot.message}）`
        : local.message
    }
  }

  async sendText(thread: MessageThread, text: string): Promise<ChatMessage> {
    if (thread.bridgeId !== 'qq-onebot') {
      throw new Error('当前 QQ 会话来自本地索引，只读；请切换到 LLBot OneBot 模式后再回复')
    }
    return this.onebot.sendText(thread, text)
  }

  async dispose(): Promise<void> {
    return undefined
  }
}
