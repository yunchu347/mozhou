import type { AppSettings, MessageItem } from '../../shared/types'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageHistory,
  MessageSyncResult,
  MessageThread,
  MessageThreadView
} from '../../shared/messaging'
import { BRIDGE_PLATFORMS, platformLabel } from '../../shared/messaging'
import type { Store } from './database'
import { MozhouError } from './errors'
import type { Notifier } from './notifier'
import type { BridgeContext, BridgeSnapshot, MessageBridge } from './bridges/types'
import { QqBridge } from './bridges/qq'
import { WechatFileBridge } from './bridges/wechat'
import { TelegramBridge } from './bridges/telegram'
import { EmailBridge } from './bridges/email'
import { GenericJsonlBridge } from './bridges/generic'
import { persistBridgeSnapshot } from './bridges/cursorAck'
import { MessageWorkerPool } from '../workers/pool'

function cleanDisplayText(text: string, kind: string): string {
  if (!text) {
    if (kind === 'image') return '[图片]'
    if (kind === 'file') return '[文件]'
    if (kind === 'audio') return '[语音]'
    if (kind === 'video') return '[视频]'
    if (kind === 'link') return '[链接]'
    return '[非文本消息]'
  }
  const title = text.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1]?.trim()
  if (title) return title
  if (kind === 'link' && (text.length > 240 || /^[?&]?(?:_biz|__biz)=/i.test(text.trim()))) return '[链接]'
  if (text.trim().startsWith('<') && /(?:aeskey|cdnthumb|encryver|tpthumburl|md5)=/i.test(text)) {
    if (kind === 'image') return '[图片]'
    if (kind === 'file') return '[文件]'
    if (kind === 'audio') return '[语音]'
    if (kind === 'video') return '[视频]'
    if (kind === 'link') return '[链接]'
    return '[非文本消息]'
  }
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  if (plain) return plain
  if (text.trim().startsWith('<')) {
    if (kind === 'image') return '[图片]'
    if (kind === 'file') return '[文件]'
    if (kind === 'audio') return '[语音]'
    if (kind === 'video') return '[视频]'
    if (kind === 'link') return '[链接]'
    return '[非文本消息]'
  }
  if (kind === 'image') return '[图片]'
  if (kind === 'file') return '[文件]'
  if (kind === 'audio') return '[语音]'
  if (kind === 'video') return '[视频]'
  if (kind === 'link') return '[链接]'
  return '[非文本消息]'
}

export class MessageService {
  private readonly adapters = new Map<ChatPlatform, MessageBridge>()
  private workers: MessageWorkerPool
  private bridgeContext: BridgeContext
  private timer: NodeJS.Timeout | undefined
  private syncing: Promise<MessageSyncResult> | undefined
  private readonly lastSyncStartedAt = new Map<ChatPlatform, number>()
  private disposed = false

  constructor(
    private readonly store: Store,
    private readonly getSettings: () => AppSettings,
    getToken: (host: string) => string | undefined,
    getCredential: (host: string) => { username: string; password: string } | null,
    private readonly notifier: Notifier
  ) {
    this.workers = new MessageWorkerPool(getSettings().messageWorkerThreads)
    const context: BridgeContext = { store, getSettings, getToken, getCredential, workers: this.workers }
    this.bridgeContext = context
    this.adapters.set('qq', new QqBridge(context))
    this.adapters.set('wechat', new WechatFileBridge(context))
    this.adapters.set('telegram', new TelegramBridge(context))
    this.adapters.set('email', new EmailBridge(context))
    // Every remaining planned platform keeps the generic JSONL adapter so data
    // can be validated before a dedicated adapter exists. Telegram is now a
    // real Bot API adapter and Email is a real IMAP/SMTP adapter, so both are
    // registered above and skipped here.
    for (const descriptor of BRIDGE_PLATFORMS.filter((item) => item.planned && item.id !== 'telegram' && item.id !== 'email')) {
      this.adapters.set(descriptor.id, new GenericJsonlBridge(context, descriptor.id))
    }
  }

  workerStats() {
    return this.workers.stats()
  }

  /**
   * Rebuild the pool when the thread setting changes so the new count takes
   * effect without a restart. In-flight syncs keep their old pool until they
   * finish; the swap only affects the next batch.
   */
  applyWorkerSetting(threads: number): void {
    if (this.disposed) return
    const next = new MessageWorkerPool(threads)
    next.prewarm()
    const previous = this.workers
    this.workers = next
    // Bridges read `context.workers` at sync time, so point them at the new pool
    // (keep the same object identity so already-constructed bridges see it).
    ;(this.bridgeContext as { workers: MessageWorkerPool }).workers = next
    void previous.destroy().catch(() => undefined)
  }

  start(): void {
    if (this.timer || this.disposed) return
    this.workers.prewarm()
    void this.syncNow().catch(() => undefined)
    this.schedule()
  }

  stop(): void {
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    void this.workers.destroy().catch(() => undefined)
  }

  private schedule(): void {
    if (this.disposed) return
    const now = Date.now()
    let delayMs = Number.POSITIVE_INFINITY
    for (const adapter of this.adapters.values()) {
      const intervalMs = this.intervalSecFor(adapter) * 1000
      const last = this.lastSyncStartedAt.get(adapter.platform) ?? 0
      delayMs = Math.min(delayMs, Math.max(0, last + intervalMs - now))
    }
    if (!Number.isFinite(delayMs)) delayMs = 20_000
    this.timer = setTimeout(() => {
      void this.runSync(false)
        .catch(() => undefined)
        .finally(() => this.schedule())
    }, Math.max(1000, delayMs))
  }

  /** 每个桥接可以有自己的节奏；Telegram 用 telegramPollIntervalSec，其余用全局设置。 */
  private intervalSecFor(adapter: MessageBridge): number {
    const preferred = adapter.syncIntervalSec?.()
    if (preferred !== undefined && Number.isFinite(preferred)) {
      return Math.max(5, Math.min(3600, Math.round(preferred)))
    }
    const raw = Number(this.getSettings().messageSyncIntervalSec)
    return Math.max(10, Math.min(3600, Number.isFinite(raw) ? Math.round(raw) : 20))
  }

  listThreads(platform?: ChatPlatform, query = ''): MessageThreadView[] {
    return this.store.listMessageThreads(platform, query)
  }

  getHistory(threadId: string, limit = 160, before?: string): MessageHistory | null {
    const thread = this.store.getMessageThread(threadId)
    if (!thread) return null
    const safeLimit = Math.max(20, Math.min(300, Math.round(limit)))
    const messages = this.store.listChatMessages(threadId, safeLimit + 1, before)
    const hasMore = messages.length > safeLimit
    return {
      thread,
      messages: hasMore ? messages.slice(messages.length - safeLimit) : messages,
      hasMore
    }
  }

  markThreadRead(threadId: string): MessageThreadView | null {
    this.store.markThreadRead(threadId)
    return this.store.getMessageThread(threadId)
  }

  markAllRead(platform?: ChatPlatform): MessageThreadView[] {
    this.store.markAllThreadsRead(platform)
    return this.listThreads(platform)
  }

  setThreadFlags(threadId: string, flags: { pinned?: boolean; muted?: boolean }): MessageThreadView | null {
    const thread = this.store.getMessageThread(threadId)
    if (!thread) return null
    this.store.setThreadFlags(threadId, flags)
    return this.store.getMessageThread(threadId)
  }

  async sendText(threadId: string, text: string, confirmed = false): Promise<ChatMessage> {
    const thread = this.store.getMessageThread(threadId)
    if (!thread) throw new MozhouError('NOT_FOUND', '未找到该会话')
    const adapter = this.adapters.get(thread.platform)
    if (!adapter?.sendText) {
      throw new MozhouError('NOT_CONFIGURED', `${platformLabel(thread.platform)} 当前只读，不能从墨舟发送`)
    }
    const message = await adapter.sendText(thread, text, { confirmed })
    this.store.upsertChatMessage(message)
    this.store.upsertMessageThread({
      ...thread,
      lastMessage: message.text,
      lastMessageAt: message.createdAt
    })
    this.store.refreshThreadStats(threadId)
    return message
  }

  async syncNow(): Promise<MessageSyncResult> {
    return this.runSync(true)
  }

  private runSync(force: boolean): Promise<MessageSyncResult> {
    if (this.syncing) return this.syncing
    this.syncing = this.performSync(force).finally(() => {
      this.syncing = undefined
    })
    return this.syncing
  }

  private async performSync(force: boolean): Promise<MessageSyncResult> {
    const errors: string[] = []
    let totalThreads = 0
    let totalMessages = 0
    const now = Date.now()
    const active = Array.from(this.adapters.values()).filter((adapter) => {
      if (force) return true
      const last = this.lastSyncStartedAt.get(adapter.platform) ?? 0
      return now - last >= this.intervalSecFor(adapter) * 1000
    })

    const syncOne = async (adapter: MessageBridge): Promise<void> => {
      this.lastSyncStartedAt.set(adapter.platform, Date.now())
      try {
        const snapshot = await adapter.sync()
        const persisted = this.persist(snapshot)
        totalThreads += snapshot.threads.length
        totalMessages += persisted.inserted
        for (const bridgeError of snapshot.errors ?? []) {
          errors.push(`${platformLabel(adapter.platform)}：${bridgeError}`)
        }
        this.notifyNewMessages(adapter.platform, persisted.incoming)
        const status = await adapter.status()
        this.store.upsertBridgeStatus({
          ...status,
          connection: snapshot.connection,
          online: snapshot.online,
          message: snapshot.message,
          lastSyncAt: new Date().toISOString(),
          threadCount: this.store.listMessageThreads(adapter.platform).length,
          messageCount: this.store.countChatMessages(adapter.platform)
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : '桥接同步失败'
        errors.push(`${platformLabel(adapter.platform)}：${message}`)
        try {
          const status = await adapter.status()
          this.store.upsertBridgeStatus({
            ...status,
            connection: 'error',
            online: false,
            message,
            lastSyncAt: status.lastSyncAt
          })
        } catch {
          this.store.upsertBridgeStatus({
            platform: adapter.platform,
            name: platformLabel(adapter.platform),
            adapter: adapter.bridgeId,
            connection: 'error',
            online: false,
            read: adapter.read,
            write: adapter.write,
            message,
            threadCount: 0,
            messageCount: 0,
            planned: false,
            setupHint: ''
          })
        }
      }
    }

    await Promise.all(active.map((adapter) => syncOne(adapter)))

    this.ensurePlannedStatuses()
    this.store.pruneChatMessages(this.getSettings().messageRetentionDays)
    this.store.pruneAll()

    return {
      ok: errors.length === 0,
      syncedAt: new Date().toISOString(),
      threads: totalThreads,
      messages: totalMessages,
      errors
    }
  }

  private persist(snapshot: BridgeSnapshot): {
    inserted: number
    incoming: Array<{ threadId: string; threadName: string; text: string }>
  } {
    // 两阶段：applyBridgeSnapshot 的单事务先落消息；成功后 cursorAck 才写 bridge_kv。
    const persisted = persistBridgeSnapshot(this.store, snapshot, (message) => cleanDisplayText(message.text, message.kind))

    // Keep the legacy digest table useful for the dashboard without duplicating
    // the full history. Only the latest message per thread is mirrored.
    const latestByThread = new Map<string, (typeof snapshot.messages)[number]>()
    for (const message of snapshot.messages) {
      const current = latestByThread.get(message.threadId)
      if (!current || message.createdAt > current.createdAt) latestByThread.set(message.threadId, message)
    }
    for (const thread of snapshot.threads) {
      const latest = latestByThread.get(thread.id)
      if (!latest) continue
      const storedThread = this.store.getMessageThread(thread.id)
      const item: MessageItem = {
        id: `bridge:${thread.id}`,
        source: thread.platform === 'qq' ? 'QQ' : thread.platform === 'wechat' ? '微信' : '系统',
        chat: thread.name,
        sender: latest.senderName,
        preview: cleanDisplayText(latest.text, latest.kind).slice(0, 120),
        createdAt: latest.createdAt,
        unread: (storedThread?.unreadCount ?? 0) > 0,
        urgent: thread.urgent
      }
      this.store.insertMessage(item)
    }
    return persisted
  }

  private notifyNewMessages(
    platform: ChatPlatform,
    incoming: Array<{ threadId: string; threadName: string; text: string }>
  ): void {
    if (!incoming.length) return
    const byThread = new Map<string, { name: string; text: string }>()
    const seen = new Set<string>()
    // One thread lookup per thread, not one per message: a first sync can carry
    // hundreds of messages for the same conversation.
    for (const item of incoming) {
      if (seen.has(item.threadId)) continue
      seen.add(item.threadId)
      const thread = this.store.getMessageThread(item.threadId)
      if (!thread || thread.muted) continue
      byThread.set(item.threadId, { name: item.threadName, text: item.text })
    }
    if (!byThread.size) return
    const items = Array.from(byThread.values())
    const nameList = items.slice(0, 3).map((item) => item.name).join('、')
    const body = items.length === 1
      ? `${items[0].name}：${items[0].text.slice(0, 80)}`
      : `${items.length} 个会话有新消息：${nameList}${items.length > 3 ? ' 等' : ''}`
    this.notifier.notify(`墨舟 · ${platformLabel(platform)} 新消息`, body, 'message', 'messages')
  }

  private ensurePlannedStatuses(): void {
    const existing = new Set(this.store.listBridgeStatuses().map((status) => status.platform))
    for (const descriptor of BRIDGE_PLATFORMS) {
      if (existing.has(descriptor.id)) continue
      const status: BridgeStatus = {
        platform: descriptor.id,
        name: descriptor.name,
        adapter: descriptor.adapter,
        connection: descriptor.planned ? 'planned' : 'not-configured',
        online: false,
        read: descriptor.read,
        write: descriptor.write,
        message: descriptor.planned ? '预留适配器，尚未配置' : '尚未配置',
        threadCount: 0,
        messageCount: 0,
        planned: descriptor.planned,
        setupHint: descriptor.setupHint
      }
      this.store.upsertBridgeStatus(status)
    }
  }

  async getStatuses(): Promise<BridgeStatus[]> {
    const refreshed: BridgeStatus[] = []
    for (const adapter of this.adapters.values()) {
      try {
        const status = await adapter.status()
        const storedThreads = this.store.listMessageThreads(adapter.platform).length
        const storedMessages = this.store.countChatMessages(adapter.platform)
        const merged: BridgeStatus = {
          ...status,
          threadCount: storedThreads || status.threadCount,
          messageCount: storedMessages || status.messageCount
        }
        this.store.upsertBridgeStatus(merged)
        refreshed.push(merged)
      } catch (error) {
        refreshed.push({
          platform: adapter.platform,
          name: platformLabel(adapter.platform),
          adapter: adapter.bridgeId,
          connection: 'error',
          online: false,
          read: adapter.read,
          write: adapter.write,
          message: error instanceof Error ? error.message : '状态读取失败',
          threadCount: 0,
          messageCount: 0,
          planned: false,
          setupHint: ''
        })
      }
    }
    this.ensurePlannedStatuses()
    const stored = this.store.listBridgeStatuses()
    const byPlatform = new Map(stored.map((status) => [status.platform, status]))
    for (const status of refreshed) byPlatform.set(status.platform, status)
    return Array.from(byPlatform.values()).sort((left, right) => {
      if (left.planned !== right.planned) return left.planned ? 1 : -1
      return left.platform.localeCompare(right.platform)
    })
  }
}
