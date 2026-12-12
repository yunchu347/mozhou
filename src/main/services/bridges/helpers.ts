import { createHash } from 'node:crypto'
import type {
  ChatMessage,
  MessageKind,
  MessageThread,
  ThreadKind
} from '../../../shared/messaging'

const URGENT_PATTERN = /(紧急|补考|挂科|截止|点名|签到|答辩|体测|选课|停课|调课|退学|处分|安全事故)/

export function stableId(...parts: Array<string | number | undefined>): string {
  return createHash('sha1').update(parts.map((part) => String(part ?? '')).join('|')).digest('hex').slice(0, 20)
}

export function toIso(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value > 10_000_000_000 ? value : value * 1000
    return new Date(milliseconds).toISOString()
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric) && /^\d+$/.test(value.trim())) return toIso(numeric)
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  }
  return new Date().toISOString()
}

export function avatarText(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  const parts = trimmed.split(/\s+/)
  if (parts.length > 1 && /^[A-Za-z]/.test(trimmed)) {
    return (parts[0][0] + parts[1][0]).toUpperCase()
  }
  return Array.from(trimmed).slice(0, 2).join('')
}

export function isUrgentText(text: string): boolean {
  return URGENT_PATTERN.test(text)
}

export function truncateText(text: string, max = 80): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  return compact.length > max ? `${compact.slice(0, max)}…` : compact
}

export function kindFromOneBotSegments(segments: unknown[], fallbackText: string): MessageKind {
  const types = segments
    .map((segment) => (segment && typeof segment === 'object' ? String((segment as Record<string, unknown>).type ?? '') : ''))
    .filter(Boolean)
  if (types.includes('image')) return 'image'
  if (types.includes('file')) return 'file'
  if (types.includes('record') || types.includes('audio')) return 'audio'
  if (types.includes('video')) return 'video'
  if (types.includes('json') || types.includes('xml')) return 'link'
  if (types.includes('text') || fallbackText) return 'text'
  return 'other'
}

export function textFromOneBotSegments(segments: unknown[]): string {
  return segments
    .map((segment) => {
      if (!segment || typeof segment !== 'object') return ''
      const record = segment as Record<string, unknown>
      const data = record.data && typeof record.data === 'object' ? record.data as Record<string, unknown> : {}
      if (record.type === 'text') return String(data.text ?? '')
      if (record.type === 'image') return '[图片]'
      if (record.type === 'file') return `[文件] ${String(data.name ?? data.file ?? '')}`.trim()
      if (record.type === 'record') return '[语音]'
      if (record.type === 'video') return '[视频]'
      if (record.type === 'face') return '[表情]'
      return ''
    })
    .filter(Boolean)
    .join('')
}

export function buildThread(input: {
  platform: MessageThread['platform']
  kind: ThreadKind
  externalId: string
  name: string
  lastMessage: string
  lastMessageAt: string
  bridgeId: string
  unreadCount?: number
  urgent?: boolean
}): MessageThread {
  return {
    id: `${input.platform}:${input.kind}:${input.externalId}`,
    platform: input.platform,
    kind: input.kind,
    externalId: input.externalId,
    name: input.name || input.externalId,
    avatarText: avatarText(input.name || input.externalId),
    lastMessage: truncateText(input.lastMessage || '[暂无消息]'),
    lastMessageAt: input.lastMessageAt,
    unreadCount: input.unreadCount ?? 0,
    urgent: input.urgent ?? isUrgentText(input.lastMessage),
    bridgeId: input.bridgeId,
    muted: false,
    pinned: false
  }
}

export function buildMessage(input: {
  platform: ChatMessage['platform']
  threadId: string
  externalId: string
  senderId?: string
  senderName: string
  direction: ChatMessage['direction']
  kind: MessageKind
  text: string
  createdAt: string
  rawType?: string
}): ChatMessage {
  return {
    id: stableId(input.platform, input.threadId, input.externalId),
    threadId: input.threadId,
    platform: input.platform,
    senderId: input.senderId,
    senderName: input.senderName,
    direction: input.direction,
    kind: input.kind,
    text: input.text,
    createdAt: input.createdAt,
    urgent: isUrgentText(input.text),
    rawType: input.rawType
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

export function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const number = Number(value)
    if (Number.isFinite(number)) return number
  }
  return undefined
}
