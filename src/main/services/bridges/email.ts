import { createHash } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageKind,
  MessageSyncCursor,
  MessageThread
} from '../../../shared/messaging'
import { platformMeta } from '../../../shared/messaging'
import { MozhouError } from '../errors'
import type { BridgeContext, BridgeSnapshot, MessageBridge } from './types'
import {
  buildMessage,
  buildThread,
  firstText,
  isUrgentText,
  stableId,
  toIso,
  truncateText
} from './helpers'

/**
 * 邮件桥接：IMAP 只读收信 + SMTP 人工确认发送。
 *
 * 设计边界：
 * - IMAP 只读：邮箱锁固定 `readOnly: true`，不写 flags、不删信、不移动邮件。
 * - 凭据只从 Windows DPAPI 凭据库读取（host=email），不进入 settings，不打印日志。
 * - UID 游标作为 `cursorCommit` 交给 MessageService，在消息落库成功后写入
 *   bridge_kv 命名空间（两阶段 ack）；UIDVALIDITY 变化时自动重置，避免串信。
 * - SMTP 发送前必须由调用方显式传入 `confirmed: true`，否则抛 CONFIRM_REQUIRED。
 */

const INBOX = 'INBOX'
const CURSOR_KEY = 'email_bridge_cursor'
const FETCH_PAGE = 50
const INITIAL_LIMIT = 80
const MAX_PAGES_PER_SYNC = 4
const MAX_BODY_CHARS = 6000
const DEFAULT_IMAP_PORT = 993
const DEFAULT_SMTP_PORT = 465

/**
 * 计算 UID 游标的推进位置：遇到第一封解析失败邮件就停在它前一个 UID，
 * 后面的邮件留到下一轮重试，不能把失败 UID 永久跳过。
 */
export function advanceUidCursor(
  baseUid: number,
  rows: ReadonlyArray<{ uid: number; ok: boolean }>,
  pageEndUid: number
): { lastUid: number; blockedUid: number | null } {
  const failed = rows.find((row) => !row.ok)
  if (failed) return { lastUid: Math.max(baseUid, failed.uid - 1), blockedUid: failed.uid }
  return { lastUid: Math.max(baseUid, pageEndUid), blockedUid: null }
}

interface EmailCursor {
  uidValidity: string
  lastUid: number
  lastSyncAt?: string
  /** 账号 + IMAP 主机的 SHA-256 前 16 位；换账号时重置游标。 */
  accountFingerprint?: string
}

interface EmailCredential {
  username: string
  password: string
}

interface ParsedAddress {
  address: string
  name: string
}

function safeError(error: unknown): string {
  if (!(error instanceof Error)) return '未知错误'
  const code = (error as NodeJS.ErrnoException).code
  if (code && /^[A-Z0-9_]+$/.test(code)) return code
  if (/auth|login|credential|password|invalid user/i.test(error.message)) return '认证失败或授权码无效'
  if (/timeout|timed out/i.test(error.message)) return '连接超时'
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|connect/i.test(error.message)) return '无法连接服务器'
  return error.name || '未知错误'
}

function normalizePort(value: unknown, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 && number <= 65535
    ? Math.round(number)
    : fallback
}

function normalizeHost(value: unknown): string {
  return String(value ?? '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '')
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function addressFromObject(value: AddressObject | AddressObject[] | undefined): ParsedAddress[] {
  if (!value) return []
  const groups = Array.isArray(value) ? value : [value]
  return groups.flatMap((group) =>
    (group.value ?? []).map((item) => ({
      address: String(item.address ?? '').trim().toLowerCase(),
      name: String(item.name ?? '').trim()
    }))
  ).filter((item) => item.address)
}

function firstAddress(value: AddressObject | AddressObject[] | undefined): ParsedAddress {
  return addressFromObject(value)[0] ?? { address: '', name: '' }
}

function stripHtml(value: string): string {
  return value
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

function parsedBody(parsed: ParsedMail): string {
  const text = typeof parsed.text === 'string' ? parsed.text.trim() : ''
  if (text) return text
  if (typeof parsed.html === 'string') return stripHtml(parsed.html)
  return ''
}

function parsedKind(parsed: ParsedMail, body: string): MessageKind {
  const attachments = parsed.attachments ?? []
  if (!body && attachments.length) return 'file'
  if (!body && parsed.subject) return 'text'
  return body ? 'text' : 'other'
}

function attachmentSummary(parsed: ParsedMail): string {
  const names = (parsed.attachments ?? [])
    .map((item) => String(item.filename ?? '').trim())
    .filter(Boolean)
  if (!names.length) return '[附件]'
  return `[附件] ${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 个` : ''}`
}

function emailText(parsed: ParsedMail): string {
  const subject = String(parsed.subject ?? '').trim()
  const body = parsedBody(parsed)
  const clipped = body.length > MAX_BODY_CHARS ? `${body.slice(0, MAX_BODY_CHARS)}…` : body
  if (subject && clipped) return `${subject}\n\n${clipped}`
  if (subject) return subject
  if (clipped) return clipped
  return (parsed.attachments ?? []).length ? attachmentSummary(parsed) : '[无正文邮件]'
}

function buildSystemThread(lastMessage: string, lastMessageAt: string, bridgeId: string): MessageThread {
  return {
    id: 'email:system',
    platform: 'email',
    kind: 'system',
    externalId: 'system',
    name: '邮件系统通知',
    avatarText: '邮',
    lastMessage: truncateText(lastMessage || '[暂无消息]'),
    lastMessageAt,
    unreadCount: 0,
    urgent: isUrgentText(lastMessage),
    bridgeId,
    muted: false,
    pinned: false
  }
}

export class EmailBridge implements MessageBridge {
  readonly platform: ChatPlatform = 'email'
  readonly bridgeId = 'email-smtp'
  readonly read = true
  readonly write = true
  private lastSyncAt?: string
  private lastState: BridgeStatus['connection'] = 'not-configured'
  private lastMessage = '邮件桥接已配置，等待首次同步'

  constructor(private readonly context: BridgeContext) {}

  private credential(): EmailCredential | null {
    // 账号与授权码都来自 CredentialVault（host=email），settings 只存服务器参数。
    try {
      const credential = this.context.getCredential('email')
      if (!credential?.username || !credential.password) return null
      return { username: credential.username.trim(), password: credential.password }
    } catch {
      // 凭据库损坏时按未配置处理，桥接状态给出明确提示而不是拖垮其它平台。
      return null
    }
  }

  private settings() {
    return this.context.getSettings()
  }

  private accountFingerprint(username: string, host: string): string {
    return createHash('sha256').update(`${username}|${host}`).digest('hex').slice(0, 16)
  }

  private loadCursor(): EmailCursor {
    try {
      const stored = this.context.store.getBridgeKv<EmailCursor>(CURSOR_KEY)
      if (stored && typeof stored.lastUid === 'number') return stored
    } catch {
      // 游标损坏时从头开始，最多补最近 INITIAL_LIMIT 封。
    }
    return { uidValidity: '', lastUid: 0 }
  }

  private async fetchPage(client: ImapFlow, startUid: number, endUid: number): Promise<Array<{ uid: number; source?: Buffer; internalDate?: Date | string }>> {
    const rows: Array<{ uid: number; source?: Buffer; internalDate?: Date | string }> = []
    for await (const message of client.fetch(
      `${startUid}:${endUid}`,
      { uid: true, source: true, envelope: true, internalDate: true, flags: true },
      { uid: true }
    )) {
      rows.push({ uid: message.uid, source: message.source, internalDate: message.internalDate })
    }
    rows.sort((left, right) => left.uid - right.uid)
    return rows
  }

  async sync(): Promise<BridgeSnapshot> {
    const settings = this.settings()
    if (!settings.emailBridgeEnabled) {
      this.lastState = 'not-configured'
      this.lastMessage = '邮件桥接已关闭，可在设置中开启'
      return {
        connection: 'not-configured',
        online: false,
        message: this.lastMessage,
        threads: [],
        messages: []
      }
    }

    const credential = this.credential()
    const imapHost = normalizeHost(settings.emailImapHost)
    if (!credential || !imapHost) {
      this.lastState = 'not-configured'
      this.lastMessage = !credential
        ? '尚未保存邮箱账号与授权码，请在设置中保存'
        : '尚未填写 IMAP 服务器'
      return {
        connection: 'not-configured',
        online: false,
        message: this.lastMessage,
        threads: [],
        messages: []
      }
    }

    const client = new ImapFlow({
      host: imapHost,
      port: normalizePort(settings.emailImapPort, DEFAULT_IMAP_PORT),
      secure: settings.emailImapSecure !== false,
      auth: { user: credential.username, pass: credential.password },
      logger: false,
      emitLogs: false
    })

    const threads = new Map<string, MessageThread>()
    const messages: ChatMessage[] = []
    const cursors: MessageSyncCursor[] = []
    let cursorCommit: { key: string; value: EmailCursor } | undefined

    try {
      await client.connect()
      // 只读锁：服务器端拒绝一切写操作，桥接不可能改邮箱状态。
      const lock = await client.getMailboxLock(INBOX, { readOnly: true })
      try {
        const status = await client.status(INBOX, { messages: true, uidNext: true, uidValidity: true })
        if (!status) throw new Error('无法读取 INBOX 状态')
        const uidValidity = String(status.uidValidity ?? '')
        const maxUid = Math.max(0, Number(status.uidNext ?? 1) - 1)
        const fingerprint = this.accountFingerprint(credential.username, imapHost)

        let cursor = this.loadCursor()
        if (cursor.uidValidity !== uidValidity || cursor.accountFingerprint !== fingerprint) {
          cursor = { uidValidity, lastUid: 0, accountFingerprint: fingerprint }
        }

        let startUid = cursor.lastUid > 0
          ? cursor.lastUid + 1
          : Math.max(1, maxUid - INITIAL_LIMIT + 1)
        let lastUid = cursor.lastUid
        let parsedFailures = 0
        let blockedUid: number | null = null
        let page = 0

        while (startUid <= maxUid && page < MAX_PAGES_PER_SYNC) {
          const endUid = Math.min(maxUid, startUid + FETCH_PAGE - 1)
          const rows = await this.fetchPage(client, startUid, endUid)
          let firstFailedUid: number | null = null
          for (const row of rows) {
            if (!row.source) {
              parsedFailures += 1
              firstFailedUid = row.uid
              break
            }
            try {
              const parsed = await simpleParser(row.source)
              const body = parsedBody(parsed)
              const kind = parsedKind(parsed, body)
              const text = emailText(parsed)
              const from = firstAddress(parsed.from)
              const isOut = from.address === credential.username.toLowerCase()
              const counterpart = isOut ? firstAddress(parsed.to) : from
              if (!counterpart.address) {
                parsedFailures += 1
                firstFailedUid = row.uid
                break
              }
              const kindForThread: MessageThread['kind'] = 'private'
              const threadId = `email:private:${counterpart.address}`
              const threadName = counterpart.name || counterpart.address
              const createdAt = toIso(parsed.date ?? row.internalDate ?? Date.now())
              const existing = threads.get(threadId)
              if (!existing || createdAt >= existing.lastMessageAt) {
                threads.set(threadId, buildThread({
                  platform: this.platform,
                  kind: kindForThread,
                  externalId: counterpart.address,
                  name: threadName,
                  lastMessage: text,
                  lastMessageAt: createdAt,
                  bridgeId: this.bridgeId,
                  urgent: isUrgentText(text)
                }))
              }

              const rawMessageId = firstText(parsed.messageId)
              const externalId = rawMessageId
                ? rawMessageId.replace(/^<|>$/g, '')
                : `uid:${row.uid}`
              messages.push(buildMessage({
                platform: this.platform,
                threadId,
                externalId,
                senderId: isOut ? credential.username : from.address,
                senderName: isOut ? '我' : (from.name || from.address),
                direction: isOut ? 'out' : 'in',
                kind,
                text,
                createdAt,
                rawType: 'email'
              }))
            } catch {
              parsedFailures += 1
              firstFailedUid = row.uid
            }
          }
          const advanced = advanceUidCursor(
            lastUid,
            rows.map((row) => ({ uid: row.uid, ok: firstFailedUid === null || row.uid < firstFailedUid })),
            endUid
          )
          // 即使这一页的邮件在服务器上已删除，也推进 UID 游标，避免每次同步
          // 都从同一个空洞开始重扫；有失败项时只推进到失败 UID 的前一个。
          lastUid = advanced.lastUid
          if (advanced.blockedUid !== null) {
            blockedUid = advanced.blockedUid
            break
          }
          startUid = endUid + 1
          page += 1
        }

        if (parsedFailures > 0) {
          const now = new Date().toISOString()
          const text = `有 ${parsedFailures} 封邮件解析失败，游标停在 UID ${blockedUid ?? '未知'} 之前，未跳过；修复或稍后同步会自动重试`
          threads.set('email:system', buildSystemThread(text, now, this.bridgeId))
          messages.push(buildMessage({
            platform: this.platform,
            threadId: 'email:system',
            externalId: `parse-warning:${stableId(now, parsedFailures)}`,
            senderName: '邮件系统',
            direction: 'system',
            kind: 'system',
            text,
            createdAt: now,
            rawType: 'system'
          }))
        }

        const syncedAt = new Date().toISOString()
        this.lastSyncAt = syncedAt
        this.lastState = 'connected'
        this.lastMessage = messages.length
          ? `IMAP 只读同步完成：${messages.length} 封邮件，${threads.size} 个会话`
          : 'IMAP 连接正常，没有新邮件'
        cursorCommit = {
          key: CURSOR_KEY,
          value: {
            uidValidity,
            lastUid: Math.max(lastUid, cursor.lastUid),
            lastSyncAt: syncedAt,
            accountFingerprint: fingerprint
          }
        }
        cursors.push({
          threadId: 'email:system',
          lastTs: Date.now(),
          lastId: Math.max(lastUid, cursor.lastUid),
          lastExternalId: uidValidity
        })
      } finally {
        lock.release()
      }
    } catch (error) {
      this.lastState = 'error'
      this.lastMessage = `IMAP 连接失败：${safeError(error)}`
      return {
        connection: 'error',
        online: false,
        message: this.lastMessage,
        threads: [],
        messages: []
      }
    } finally {
      try {
        await client.logout()
      } catch {
        // 连接已经断开时 logout 会抛错，忽略即可。
      }
    }

    return {
      connection: this.lastState,
      online: true,
      message: this.lastMessage,
      threads: Array.from(threads.values()),
      messages,
      cursors,
      ...(cursorCommit ? { cursorCommit } : {})
    }
  }

  async status(): Promise<BridgeStatus> {
    const settings = this.settings()
    const descriptor = platformMeta(this.platform)
    const base = {
      platform: this.platform,
      name: descriptor.name,
      adapter: 'IMAP 只读 / SMTP 确认发送',
      online: false,
      read: this.read,
      write: this.write,
      lastSyncAt: this.lastSyncAt,
      threadCount: 0,
      messageCount: 0,
      planned: false,
      setupHint: descriptor.setupHint
    }

    if (!settings.emailBridgeEnabled) {
      return {
        ...base,
        connection: 'not-configured',
        message: '邮件桥接已关闭，可在设置中开启'
      }
    }
    if (!this.credential() || !normalizeHost(settings.emailImapHost)) {
      return {
        ...base,
        connection: 'not-configured',
        message: '尚未配置邮箱账号或 IMAP 服务器'
      }
    }
    const imapState = this.lastState === 'not-configured' ? 'configured' : this.lastState
    const smtpConfigured = Boolean(normalizeHost(settings.emailSmtpHost))
    if (!smtpConfigured) {
      // SMTP 缺失只影响发送，不能把 IMAP 收件状态整块标成未配置。
      return {
        ...base,
        connection: imapState,
        online: imapState === 'connected',
        message: `SMTP 未配置，仅能收件不能发送：${this.lastMessage}`
      }
    }
    return {
      ...base,
      connection: imapState,
      online: this.lastState === 'connected',
      message: this.lastMessage
    }
  }

  async sendText(thread: MessageThread, text: string, options?: { confirmed?: boolean }): Promise<ChatMessage> {
    // 硬闸：没有调用方确认，任何路径都发不出去。
    if (options?.confirmed !== true) {
      throw new MozhouError('CONFIRM_REQUIRED', '邮件发送需要人工确认，未确认不会发送')
    }
    const settings = this.settings()
    if (!settings.emailBridgeEnabled) throw new MozhouError('NOT_CONFIGURED', '邮件桥接已关闭')
    const credential = this.credential()
    if (!credential) throw new MozhouError('NOT_CONFIGURED', '请先在设置中保存邮箱账号与授权码')
    if (thread.kind !== 'private' || !isValidEmail(thread.externalId)) {
      throw new MozhouError('VALIDATION_FAILED', '邮件只能发送到个人邮箱会话')
    }
    const smtpHost = normalizeHost(settings.emailSmtpHost)
    if (!smtpHost) throw new MozhouError('NOT_CONFIGURED', '请先填写 SMTP 服务器')
    const from = String(settings.emailFrom ?? '').trim() || credential.username
    if (!isValidEmail(from)) throw new MozhouError('VALIDATION_FAILED', '发件人邮箱格式不正确')

    const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '墨舟消息'
    const subject = firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine
    const transport = nodemailer.createTransport({
      host: smtpHost,
      port: normalizePort(settings.emailSmtpPort, DEFAULT_SMTP_PORT),
      secure: settings.emailSmtpSecure !== false,
      auth: { user: credential.username, pass: credential.password }
    })
    try {
      const info = await transport.sendMail({
        from,
        to: thread.externalId,
        subject,
        text
      })
      return buildMessage({
        platform: this.platform,
        threadId: thread.id,
        externalId: firstText(info.messageId, stableId('email-send', thread.id, Date.now(), text)),
        senderId: credential.username,
        senderName: '我',
        direction: 'out',
        kind: 'text',
        text,
        createdAt: new Date().toISOString(),
        rawType: 'smtp'
      })
    } catch (error) {
      throw new MozhouError('INTERNAL_ERROR', `SMTP 发送失败：${safeError(error)}`)
    } finally {
      transport.close()
    }
  }

  async dispose(): Promise<void> {
    return undefined
  }
}
