import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app } from 'electron'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageKind,
  MessageThread
} from '../../../shared/messaging'
import type { BridgeContext, BridgeSnapshot, MessageBridge } from './types'
import {
  asArray,
  asRecord,
  buildMessage,
  buildThread,
  firstText,
  isUrgentText,
  stableId,
  toIso,
  truncateText
} from './helpers'

interface NormalizedRecord {
  externalThreadId: string
  threadKind: 'private' | 'group'
  threadName: string
  messageExternalId: string
  senderId?: string
  senderName: string
  direction: 'in' | 'out' | 'system'
  kind: MessageKind
  text: string
  createdAt: string
  rawType?: string
}

function defaultOutputDir(): string {
  return join(app.getPath('userData'), 'bridges', 'wechat', 'output')
}

function resolveOutputDir(context: BridgeContext): string {
  const configured = context.getSettings().wechatOutputDir.trim()
  return configured ? resolve(configured) : defaultOutputDir()
}

function normalizeKind(value: unknown, text: string): MessageKind {
  const raw = String(value ?? '').toLowerCase()
  if (raw.includes('image') || raw === '3' || raw === 'image') return 'image'
  if (raw.includes('file') || raw === '49') return 'file'
  if (raw.includes('voice') || raw.includes('audio') || raw === '34') return 'audio'
  if (raw.includes('video') || raw === '43') return 'video'
  if (raw.includes('link') || raw.includes('card') || raw.includes('app')) return 'link'
  if (raw.includes('system') || raw === '10000') return 'system'
  if (text.startsWith('[图片]')) return 'image'
  if (text.startsWith('[文件]')) return 'file'
  if (text.startsWith('[语音]')) return 'audio'
  if (text.startsWith('[视频]')) return 'video'
  if (text.startsWith('[链接]')) return 'link'
  return text ? 'text' : 'other'
}

function cleanWechatText(value: string, isGroup: boolean): string {
  let text = value.trim()
  // WeChatWatcher prefixes group messages with the sender's wxid/nickname.
  // The bubble already shows the sender, so remove that duplicated prefix.
  if (isGroup) text = text.replace(/^[^\n]{1,180}:\n/, '')
  const xmlStart = text.indexOf('\n<')
  if (xmlStart >= 0) text = text.slice(xmlStart + 1)
  const title = text.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/)
  if (title?.[1]?.trim()) return title[1].trim()
  if (text.startsWith('<')) {
    return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  return text
}

function kindLabel(kind: MessageKind): string {
  if (kind === 'image') return '[图片]'
  if (kind === 'file') return '[文件]'
  if (kind === 'audio') return '[语音]'
  if (kind === 'video') return '[视频]'
  if (kind === 'link') return '[链接]'
  if (kind === 'system') return '[系统消息]'
  return '[非文本消息]'
}

function normalizeRecord(raw: Record<string, unknown>, fallbackIndex: number): NormalizedRecord | null {
  const platform = firstText(raw.platform, raw.source).toLowerCase()
  if (platform && platform !== 'wechat' && platform !== 'wx' && platform !== '微信') return null

  const wrapper = asRecord(raw.data ?? raw.message)
  const record = Object.keys(wrapper).length ? { ...raw, ...wrapper } : raw

  const chatId = firstText(
    record.chat_id,
    record.chatId,
    record.room_id,
    record.roomId,
    record.talker,
    record.username,
    record.session_id,
    record.from_wxid,
    record.fromWxid
  )
  if (!chatId) return null

  const isGroup = Boolean(
    (record.is_group ??
      record.isGroup ??
      record.group ??
      record.room_id ??
      record.roomId ??
      false) ||
    String(record.chat_type ?? record.chatType ?? '').toLowerCase().includes('group') ||
    String(chatId).toLowerCase().endsWith('@chatroom')
  )
  const threadName = firstText(
    record.chat_name,
    record.chatName,
    record.talker_name,
    record.talkerName,
    record.room_name,
    record.roomName,
    record.display_name,
    record.displayName,
    record.nickname,
    record.sender_name,
    chatId
  )
  const rawText = firstText(
    record.text,
    record.content,
    record.message_text,
    record.msg,
    record.body,
    record.summary
  )
  const kind = normalizeKind(record.kind ?? record.msg_type ?? record.msgType ?? record.type, rawText)
  const cleaned = cleanWechatText(rawText, isGroup)
  const text = cleaned.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || kindLabel(kind)
  const directionValue = String(record.direction ?? record.dir ?? '').toLowerCase()
  const isOut = Boolean(record.is_self ?? record.isSelf ?? record.is_out ?? record.isOut ?? record.is_send ?? record.isSend ?? record.from_self ?? record.fromSelf) ||
    directionValue === 'out' || directionValue === 'send' || directionValue === 'sent'
  const direction = isOut ? 'out' : directionValue === 'system' ? 'system' : 'in'
  const senderName = direction === 'out'
    ? '我'
    : firstText(record.sender_name, record.senderName, record.sender, record.nickname, record.from_name, record.fromName, threadName)
  const localId = firstText(record.local_id, record.localId)
  const sourceTable = firstText(record.table, record.db)
  const rawId = localId && sourceTable
    ? `${sourceTable}:${localId}`
    : firstText(record.server_id, record.serverId, record.id, record.msg_id, record.msgId, record.new_msg_id, record.newMsgId, record.message_id)
  const createdAt = toIso(record.timestamp ?? record.time ?? record.create_time ?? record.createTime ?? record.msg_time ?? record.msgTime)

  return {
    externalThreadId: chatId,
    threadKind: isGroup ? 'group' : 'private',
    threadName,
    messageExternalId: rawId || stableId('wechat', chatId, createdAt, text, fallbackIndex),
    senderId: firstText(record.sender_id, record.senderId, record.sender_wxid, record.from_wxid),
    senderName,
    direction,
    kind,
    text: text || kindLabel(kind),
    createdAt,
    rawType: firstText(record.msg_type, record.msgType, record.kind, record.type)
  }
}

function readJsonlFile(path: string, limit = 4000): NormalizedRecord[] {
  const content = readFileSync(path, 'utf8')
  const lines = content.split(/\r?\n/).filter((line) => line.trim()).slice(-limit)
  const records: NormalizedRecord[] = []
  for (let index = 0; index < lines.length; index += 1) {
    try {
      const parsed = JSON.parse(lines[index]) as unknown
      const candidates = Array.isArray(parsed)
        ? parsed
        : asArray(asRecord(parsed).messages ?? asRecord(parsed).items).length
          ? asArray(asRecord(parsed).messages ?? asRecord(parsed).items)
          : [parsed]
      for (const candidate of candidates) {
        const normalized = normalizeRecord(asRecord(candidate), index)
        if (normalized) records.push(normalized)
      }
    } catch {
      // A half-written trailing line is normal while an exporter appends.
    }
  }
  return records
}

export class WechatFileBridge implements MessageBridge {
  readonly platform: ChatPlatform = 'wechat'
  readonly bridgeId = 'wechat-watcher'
  readonly read = true
  readonly write = false
  private lastSyncAt?: string

  constructor(private readonly context: BridgeContext) {}

  private files(): string[] {
    const dir = resolveOutputDir(this.context)
    if (!existsSync(dir)) return []
    const all = readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.jsonl'))
      .map((name) => join(dir, name))
      .sort((left, right) => statSync(left).mtimeMs - statSync(right).mtimeMs)
    // WeChatWatcher writes one aggregate messages.jsonl plus one JSONL per
    // conversation. Reading both would duplicate every message, so prefer the
    // aggregate file when it exists.
    const aggregate = all.find((path) => path.toLowerCase().endsWith('messages.jsonl'))
    return aggregate ? [aggregate] : all
  }

  async sync(): Promise<BridgeSnapshot> {
    if (!this.context.getSettings().wechatBridgeEnabled) {
      return {
        connection: 'not-configured',
        online: false,
        message: '微信桥接未启用',
        threads: [],
        messages: []
      }
    }
    const files = this.files()
    if (!files.length) {
      return {
        connection: existsSync(resolveOutputDir(this.context)) ? 'configured' : 'not-configured',
        online: false,
        message: `微信桥接目录没有 JSONL：${resolveOutputDir(this.context)}`,
        threads: [],
        messages: []
      }
    }
    const byThread = new Map<string, NormalizedRecord[]>()
    for (const file of files.slice(-12)) {
      for (const record of readJsonlFile(file)) {
        const list = byThread.get(record.externalThreadId) ?? []
        list.push(record)
        byThread.set(record.externalThreadId, list)
      }
    }

    const threads: MessageThread[] = []
    const messages: ChatMessage[] = []
    for (const [externalId, records] of byThread) {
      records.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      const latest = records[records.length - 1]
      const thread = buildThread({
        platform: 'wechat',
        kind: latest.threadKind,
        externalId,
        name: latest.threadName,
        lastMessage: latest.text,
        lastMessageAt: latest.createdAt,
        bridgeId: this.bridgeId,
        urgent: isUrgentText(latest.text)
      })
      threads.push(thread)
      for (const record of records) {
        messages.push(buildMessage({
          platform: 'wechat',
          threadId: thread.id,
          externalId: record.messageExternalId,
          senderId: record.senderId,
          senderName: record.senderName,
          direction: record.direction,
          kind: record.kind,
          text: record.text,
          createdAt: record.createdAt,
          rawType: record.rawType
        }))
      }
    }

    this.lastSyncAt = new Date().toISOString()
    return {
      connection: 'connected',
      online: true,
      message: `微信只读桥接已载入 ${threads.length} 个会话 / ${messages.length} 条消息`,
      threads,
      messages
    }
  }

  async status(): Promise<BridgeStatus> {
    const enabled = this.context.getSettings().wechatBridgeEnabled
    const dir = resolveOutputDir(this.context)
    const files = this.files()
    let connection: BridgeStatus['connection'] = 'not-configured'
    let message = '微信桥接未启用'
    if (enabled) {
      if (files.length) {
        connection = 'connected'
        message = `微信桥接目录有 ${files.length} 个 JSONL 文件`
      } else if (existsSync(dir)) {
        connection = 'configured'
        message = '微信桥接目录存在，等待 WeChatWatcher 写入 JSONL'
      } else {
        message = `微信桥接目录不存在：${dir}`
      }
    }
    return {
      platform: 'wechat',
      name: '微信',
      adapter: 'WeChatWatcher JSONL',
      connection,
      online: connection === 'connected',
      read: true,
      write: false,
      message,
      lastSyncAt: this.lastSyncAt,
      threadCount: 0,
      messageCount: 0,
      planned: false,
      setupHint: '运行 WeChatWatcher（或兼容导出器），在设置中把输出目录指向它写出的 output 文件夹。'
    }
  }
}

export function wechatSetupHint(): string {
  return [
    '微信只读桥接不注入、不解密，推荐两种来源：',
    '1) WeChatWatcher：监听微信文件目录，把新消息写成 JSONL；',
    '2) 其他兼容导出器：每条消息一个 JSON 对象，字段 chat_id / chat_name / sender_name / text / timestamp。',
    '把输出目录填入设置即可，消息中心每 20 秒自动同步一次。'
  ].join('\n')
}
