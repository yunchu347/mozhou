import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app } from 'electron'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageKind,
  MessageThread
} from '../../../shared/messaging'
import { BRIDGE_PLATFORMS, platformMeta } from '../../../shared/messaging'
import type { BridgeContext, BridgeSnapshot, MessageBridge } from './types'
import {
  asArray,
  asRecord,
  buildMessage,
  buildThread,
  firstText,
  isUrgentText,
  stableId,
  toIso
} from './helpers'

function defaultInboxDir(): string {
  return join(app.getPath('userData'), 'bridges', 'inbox')
}

function resolveInboxDir(context: BridgeContext): string {
  const configured = context.getSettings().futureBridgeDir.trim()
  return configured ? resolve(configured) : defaultInboxDir()
}

function normalizeKind(value: unknown, text: string): MessageKind {
  const raw = String(value ?? '').toLowerCase()
  if (raw.includes('image') || raw === '2') return 'image'
  if (raw.includes('file') || raw === '3') return 'file'
  if (raw.includes('audio') || raw.includes('voice') || raw === '4') return 'audio'
  if (raw.includes('video') || raw === '5') return 'video'
  if (raw.includes('link') || raw.includes('card') || raw === '10') return 'link'
  if (raw.includes('system') || raw === '8') return 'system'
  if (text.startsWith('[图片]')) return 'image'
  if (text.startsWith('[文件]')) return 'file'
  if (text.startsWith('[音频]') || text.startsWith('[语音]')) return 'audio'
  if (text.startsWith('[视频]')) return 'video'
  return text ? 'text' : 'other'
}

interface GenericRecord {
  chatId: string
  chatName: string
  group: boolean
  senderId?: string
  senderName: string
  direction: 'in' | 'out' | 'system'
  kind: MessageKind
  text: string
  createdAt: string
  messageId: string
}

function parseRecord(raw: Record<string, unknown>, platform: ChatPlatform, index: number): GenericRecord | null {
  const recordPlatform = firstText(raw.platform, raw.source).toLowerCase()
  if (recordPlatform && recordPlatform !== platform) return null
  const chatId = firstText(
    raw.chat_id,
    raw.chatId,
    raw.conversation_id,
    raw.conversationId,
    raw.channel_id,
    raw.channelId,
    raw.room_id,
    raw.roomId,
    raw.thread_id,
    raw.threadId,
    raw.user_id,
    raw.userId
  )
  if (!chatId) return null
  const group = Boolean(
    raw.is_group ??
    raw.isGroup ??
    raw.group ??
    raw.room_id ??
    raw.roomId ??
    String(raw.chat_type ?? raw.chatType ?? raw.conversation_type ?? '').toLowerCase().match(/group|channel|server/)
  )
  const text = firstText(raw.text, raw.content, raw.message, raw.body, raw.summary)
  const directionValue = String(raw.direction ?? '').toLowerCase()
  const isOut = Boolean(raw.is_self ?? raw.isSelf ?? raw.is_out ?? raw.isOut ?? raw.from_self ?? raw.fromSelf)
  const direction = directionValue === 'out' || isOut ? 'out' : directionValue === 'system' ? 'system' : 'in'
  const senderName = direction === 'out'
    ? '我'
    : firstText(raw.sender_name, raw.senderName, raw.sender, raw.author, raw.from_name, raw.fromName, raw.nickname, chatId)
  const createdAt = toIso(raw.timestamp ?? raw.time ?? raw.created_at ?? raw.createdAt ?? raw.message_time ?? raw.messageTime)
  const messageId = firstText(raw.id, raw.msg_id, raw.msgId, raw.message_id, raw.messageId, raw.uuid) ||
    stableId(platform, chatId, createdAt, text, index)
  return {
    chatId,
    chatName: firstText(raw.chat_name, raw.chatName, raw.conversation_name, raw.conversationName, raw.channel_name, raw.channelName, raw.room_name, raw.roomName, raw.title, senderName, chatId),
    group,
    senderId: firstText(raw.sender_id, raw.senderId, raw.from_id, raw.fromId, raw.user_id),
    senderName,
    direction,
    kind: normalizeKind(raw.kind ?? raw.type ?? raw.msg_type ?? raw.msgType, text),
    text: text || '[非文本消息]',
    createdAt,
    messageId
  }
}

function readRecords(file: string, platform: ChatPlatform): GenericRecord[] {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim())
  const records: GenericRecord[] = []
  for (let index = 0; index < lines.length; index += 1) {
    try {
      const parsed = JSON.parse(lines[index]) as unknown
      const candidates = Array.isArray(parsed)
        ? parsed
        : asArray(asRecord(parsed).messages ?? asRecord(parsed).items).length
          ? asArray(asRecord(parsed).messages ?? asRecord(parsed).items)
          : [parsed]
      for (const candidate of candidates) {
        const record = parseRecord(asRecord(candidate), platform, index)
        if (record) records.push(record)
      }
    } catch {
      // ignore trailing / corrupted lines; exporters often append atomically
    }
  }
  return records
}

export class GenericJsonlBridge implements MessageBridge {
  readonly platform: ChatPlatform
  readonly bridgeId: string
  readonly read = true
  readonly write = false
  private lastSyncAt?: string

  constructor(private readonly context: BridgeContext, platform: ChatPlatform) {
    this.platform = platform
    this.bridgeId = `${platform}-jsonl`
  }

  private files(): string[] {
    const dir = resolveInboxDir(this.context)
    if (!existsSync(dir)) return []
    const prefix = this.platform
    return readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.jsonl'))
      .filter((name) => name.toLowerCase().startsWith(`${prefix}-`) || name.toLowerCase().startsWith(`${prefix}.`))
      .map((name) => join(dir, name))
  }

  async sync(): Promise<BridgeSnapshot> {
    const files = this.files()
    if (!files.length) {
      return {
        connection: 'planned',
        online: false,
        message: `${platformMeta(this.platform).name} 暂无 JSONL 输入`,
        threads: [],
        messages: []
      }
    }
    const records: GenericRecord[] = []
    for (const file of files.slice(-24)) records.push(...readRecords(file, this.platform))
    const byThread = new Map<string, GenericRecord[]>()
    for (const record of records) {
      const list = byThread.get(record.chatId) ?? []
      list.push(record)
      byThread.set(record.chatId, list)
    }
    const threads: MessageThread[] = []
    const messages: ChatMessage[] = []
    for (const [chatId, list] of byThread) {
      list.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      const latest = list[list.length - 1]
      const thread = buildThread({
        platform: this.platform,
        kind: latest.group ? 'group' : 'private',
        externalId: chatId,
        name: latest.chatName,
        lastMessage: latest.text,
        lastMessageAt: latest.createdAt,
        bridgeId: this.bridgeId,
        urgent: isUrgentText(latest.text)
      })
      threads.push(thread)
      for (const record of list) {
        messages.push(buildMessage({
          platform: this.platform,
          threadId: thread.id,
          externalId: record.messageId,
          senderId: record.senderId,
          senderName: record.senderName,
          direction: record.direction,
          kind: record.kind,
          text: record.text,
          createdAt: record.createdAt
        }))
      }
    }
    this.lastSyncAt = new Date().toISOString()
    return {
      connection: 'connected',
      online: true,
      message: `${platformMeta(this.platform).name} JSONL 已载入 ${threads.length} 个会话`,
      threads,
      messages
    }
  }

  async status(): Promise<BridgeStatus> {
    const files = this.files()
    const dir = resolveInboxDir(this.context)
    const descriptor = BRIDGE_PLATFORMS.find((item) => item.id === this.platform)
    const connection: BridgeStatus['connection'] = files.length ? 'connected' : 'planned'
    return {
      platform: this.platform,
      name: platformMeta(this.platform).name,
      adapter: '通用 JSONL 适配器',
      connection,
      online: files.length > 0,
      read: true,
      write: false,
      message: files.length
        ? `通用 JSONL 已发现 ${files.length} 个文件`
        : `把 ${this.platform}-*.jsonl 放进 ${dir}`,
      lastSyncAt: this.lastSyncAt,
      threadCount: 0,
      messageCount: 0,
      planned: connection === 'planned',
      setupHint: descriptor?.setupHint ?? '按统一 JSON 结构写入 JSONL 文件即可接入。'
    }
  }
}
