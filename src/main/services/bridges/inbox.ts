import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import type { ChatPlatform, MessageKind } from '../../../shared/messaging'

/** 单个 JSONL 文件读取上限：超过后整文件跳过，避免一次同步拖垮主进程。 */
export const INBOX_MAX_FILE_BYTES = 8 * 1024 * 1024
/** 单行上限：损坏或异常超长行只跳过该行。 */
export const INBOX_MAX_LINE_BYTES = 256 * 1024
/** 单条消息正文上限，超过按坏记录跳过。 */
export const INBOX_MAX_TEXT_LENGTH = 20_000
/** 单个文件单次同步最多接受的记录数。 */
export const INBOX_MAX_RECORDS_PER_FILE = 10_000
export const INBOX_CURSOR_VERSION = 1

export type InboxIssueCode =
  | 'invalid_json'
  | 'not_object'
  | 'missing_platform'
  | 'platform_mismatch'
  | 'missing_chat_id'
  | 'invalid_field_type'
  | 'missing_text'
  | 'text_too_long'
  | 'line_too_long'
  | 'file_too_large'
  | 'record_limit'
  | 'read_error'

export interface InboxIssue {
  file: string
  line: number
  code: InboxIssueCode
  detail: string
  /** 解析失败项：游标停在它之前，修复文件后下次同步会自动重试。 */
  retry?: boolean
}

export interface InboxRecord {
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

export interface InboxFileCursor {
  size: number
  mtimeMs: number
  lineCount: number
  offset: number
  /** 一行是数组/批量消息时，下一轮从该行第几个候选继续（0-based）。 */
  itemIndex?: number
}

export interface InboxCursorState {
  version: number
  files: Record<string, InboxFileCursor>
}

export interface InboxDirListing {
  dir: string
  exists: boolean
  files: string[]
  ignored: string[]
}

export interface InboxReadOptions {
  maxFileBytes?: number
  maxLineBytes?: number
  maxTextLength?: number
  maxRecords?: number
  /**
   * 记录缺省 timestamp 时使用的稳定时间（通常取文件 mtime）。
   * 同一文件重复读取必须得到同一个值，否则 messageId 会漂移。
   */
  fallbackTimestamp?: string
}

export interface InboxReadResult {
  file: string
  records: InboxRecord[]
  issues: InboxIssue[]
  cursor: InboxFileCursor
  empty: boolean
  pendingTail: boolean
  /** 文件大小与 mtime 均未变化，本轮直接跳过。 */
  unchanged?: boolean
}

export interface InboxRecordContext {
  file: string
  line: number
}

export interface InboxParseResult {
  record?: InboxRecord
  issue?: InboxIssue
}

interface FieldResult {
  present: boolean
  invalid: boolean
  value: string
}

interface BooleanFieldResult {
  present: boolean
  invalid: boolean
  value?: boolean
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 收件箱只接受 `<platform>-*.jsonl`。文件名本身是第二道跨平台隔离：
 * feishu 适配器永远不会读到 dingtalk 前缀的文件。
 */
export function matchesInboxFileName(name: string, platform: string): boolean {
  const pattern = new RegExp(`^${escapeRegExp(platform)}-[A-Za-z0-9][A-Za-z0-9._-]*\\.jsonl$`, 'i')
  return pattern.test(name)
}

export function listInboxFiles(dir: string, platform: string): InboxDirListing {
  if (!existsSync(dir)) return { dir, exists: false, files: [], ignored: [] }
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return { dir, exists: true, files: [], ignored: [] }
  }
  const files: string[] = []
  const ignored: string[] = []
  for (const name of names.sort((left, right) => left.localeCompare(right))) {
    if (!name.toLowerCase().endsWith('.jsonl')) continue
    if (matchesInboxFileName(name, platform)) files.push(name)
    else ignored.push(name)
  }
  return { dir, exists: true, files, ignored }
}

export function makeInboxIssue(context: InboxRecordContext, code: InboxIssueCode, detail: string): InboxIssue {
  return { file: context.file, line: context.line, code, detail }
}

/** 供同步结果与状态栏展示；不拼接任何消息正文。 */
export function formatInboxIssue(issue: InboxIssue): string {
  return `${issue.file}:${issue.line} [${issue.code}] ${issue.detail}`
}

export function normalizeInboxCursorState(value: unknown): InboxCursorState {
  if (!isPlainObject(value)) return { version: INBOX_CURSOR_VERSION, files: {} }
  const rawFiles = isPlainObject(value.files) ? value.files : {}
  const files: Record<string, InboxFileCursor> = {}
  for (const [name, rawCursor] of Object.entries(rawFiles)) {
    if (!isPlainObject(rawCursor)) continue
    const size = Number(rawCursor.size)
    const mtimeMs = Number(rawCursor.mtimeMs)
    const lineCount = Number(rawCursor.lineCount)
    const offset = Number(rawCursor.offset)
    const itemIndex = Number(rawCursor.itemIndex ?? 0)
    if (![size, mtimeMs, lineCount, offset, itemIndex].every((item) => Number.isFinite(item))) continue
    if (size < 0 || mtimeMs < 0 || lineCount < 0 || offset < 0 || itemIndex < 0) continue
    files[name] = { size, mtimeMs, lineCount, offset, itemIndex: Math.floor(itemIndex) }
  }
  return { version: INBOX_CURSOR_VERSION, files }
}

/**
 * 游标决策：文件被截断/回退或 mtime 变旧时从头重读，正常追加时从上次
 * 完整行之后继续。mtime+size 都没变化则跳过，避免每轮重复解析整个文件。
 */
export function planFileRead(
  previous: InboxFileCursor | undefined,
  stat: { size: number; mtimeMs: number }
): { mode: 'full' | 'incremental' | 'skip'; startLine: number; reason?: string } {
  if (!previous) return { mode: 'full', startLine: 0 }
  if (stat.size === previous.size) {
    if (stat.mtimeMs === previous.mtimeMs) {
      // 上次因单轮记录上限提前停下时 offset 仍小于文件大小，必须继续增量读，
      // 不能因为 size/mtime 未变就当作 unchanged 跳过。
      if (previous.offset < stat.size) return { mode: 'incremental', startLine: previous.lineCount }
      return { mode: 'skip', startLine: previous.lineCount }
    }
    // 同样大小但 mtime 变了，视为原地改写，从头重读避免漏掉改过的行。
    return { mode: 'full', startLine: 0, reason: 'cursor_rollback' }
  }
  if (stat.size < previous.size || stat.size < previous.offset || stat.mtimeMs + 1 < previous.mtimeMs) {
    return { mode: 'full', startLine: 0, reason: 'cursor_rollback' }
  }
  return { mode: 'incremental', startLine: previous.lineCount }
}

function readTextField(
  raw: Record<string, unknown>,
  keys: string[],
  options: { allowNumber?: boolean; trim?: boolean } = {}
): FieldResult {
  const allowNumber = options.allowNumber !== false
  const trim = options.trim !== false
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (typeof value === 'string') {
      return { present: true, invalid: false, value: trim ? value.trim() : value }
    }
    if (allowNumber && typeof value === 'number' && Number.isFinite(value)) {
      return { present: true, invalid: false, value: String(value) }
    }
    return { present: true, invalid: true, value: '' }
  }
  return { present: false, invalid: false, value: '' }
}

function readBooleanField(raw: Record<string, unknown>, keys: string[]): BooleanFieldResult {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (typeof value === 'boolean') return { present: true, invalid: false, value }
    if (typeof value === 'number' && (value === 0 || value === 1)) {
      return { present: true, invalid: false, value: value === 1 }
    }
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase()
      if (['true', '1', 'yes', 'group', 'channel', 'server'].includes(normalized)) {
        return { present: true, invalid: false, value: true }
      }
      if (['false', '0', 'no', 'private', 'single'].includes(normalized)) {
        return { present: true, invalid: false, value: false }
      }
    }
    return { present: true, invalid: true }
  }
  return { present: false, invalid: false }
}

function normalizeTimestamp(value: string): string | null {
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) {
    const numeric = Number(trimmed)
    if (!Number.isFinite(numeric)) return null
    const milliseconds = numeric > 10_000_000_000 ? numeric : numeric * 1000
    const date = new Date(milliseconds)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  const date = new Date(trimmed)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function normalizeKind(value: unknown, text: string): MessageKind {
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

function kindPlaceholder(kind: MessageKind): string {
  if (kind === 'image') return '[图片]'
  if (kind === 'file') return '[文件]'
  if (kind === 'audio') return '[语音]'
  if (kind === 'video') return '[视频]'
  if (kind === 'link') return '[链接]'
  return '[非文本消息]'
}

function stableInboxId(...parts: Array<string | number | undefined>): string {
  return createHash('sha1').update(parts.map((part) => String(part ?? '')).join('|')).digest('hex').slice(0, 20)
}

function safePlatformLabel(value: string): string {
  const normalized = value.toLowerCase()
  return /^[a-z0-9_-]{1,32}$/.test(normalized) ? normalized : '未知'
}

/**
 * 单条记录 schema 校验。所有失败只返回位置、错误码和字段说明，绝不把
 * `text` 等用户正文带进错误消息。
 */
export function parseInboxRecord(
  value: unknown,
  platform: ChatPlatform,
  context: InboxRecordContext,
  options: InboxReadOptions = {}
): InboxParseResult {
  if (!isPlainObject(value)) {
    return { issue: makeInboxIssue(context, 'not_object', '记录必须是 JSON 对象') }
  }
  const raw = value
  const maxTextLength = options.maxTextLength ?? INBOX_MAX_TEXT_LENGTH

  const platformField = readTextField(raw, ['platform'], { allowNumber: false })
  const sourceField = readTextField(raw, ['source'], { allowNumber: false })
  if (platformField.invalid || sourceField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'platform/source 必须是字符串') }
  }
  if (!platformField.present && !sourceField.present) {
    return { issue: makeInboxIssue(context, 'missing_platform', '缺少 platform 字段') }
  }
  if (!platformField.value && !sourceField.value) {
    return { issue: makeInboxIssue(context, 'missing_platform', 'platform 为空') }
  }
  const declaredPlatform = (platformField.value || sourceField.value).toLowerCase()
  if ((platformField.value && sourceField.value) && platformField.value.toLowerCase() !== sourceField.value.toLowerCase()) {
    return {
      issue: makeInboxIssue(
        context,
        'platform_mismatch',
        `platform=${safePlatformLabel(platformField.value)} 与 source=${safePlatformLabel(sourceField.value)} 不一致`
      )
    }
  }
  if (declaredPlatform !== platform) {
    return {
      issue: makeInboxIssue(context, 'platform_mismatch', `记录平台=${safePlatformLabel(declaredPlatform)}，文件平台=${platform}`)
    }
  }

  const chatIdField = readTextField(raw, [
    'chat_id',
    'chatId',
    'conversation_id',
    'conversationId',
    'channel_id',
    'channelId',
    'room_id',
    'roomId',
    'thread_id',
    'threadId',
    'user_id',
    'userId'
  ])
  if (!chatIdField.present || !chatIdField.value) {
    return { issue: makeInboxIssue(context, 'missing_chat_id', '缺少 chat_id 或 chat_id 为空') }
  }
  if (chatIdField.invalid || chatIdField.value.length > 512) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'chat_id 必须是 1-512 字符的字符串或数字') }
  }

  const kindField = readTextField(raw, ['kind', 'type', 'msg_type', 'msgType'])
  if (kindField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'kind/type 必须是字符串或数字') }
  }

  const textField = readTextField(raw, ['text', 'content', 'message', 'body', 'summary'], { trim: false })
  if (textField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'text/content 必须是字符串') }
  }
  const rawText = textField.present ? textField.value : ''
  const kind = normalizeKind(kindField.value, rawText)
  if (!textField.present && (kind === 'text' || kind === 'other')) {
    return { issue: makeInboxIssue(context, 'missing_text', '缺少 text 字段') }
  }
  if (textField.present && !rawText.trim() && (kind === 'text' || kind === 'other')) {
    return { issue: makeInboxIssue(context, 'missing_text', 'text 为空') }
  }
  if (rawText.length > maxTextLength) {
    return { issue: makeInboxIssue(context, 'text_too_long', `text 长度 ${rawText.length} 超过上限 ${maxTextLength}`) }
  }
  const text = rawText.trim() ? rawText : kindPlaceholder(kind)

  const timestampField = readTextField(raw, [
    'timestamp',
    'time',
    'created_at',
    'createdAt',
    'message_time',
    'messageTime'
  ])
  if (timestampField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'timestamp 必须是 ISO 字符串或 Unix 秒/毫秒数字') }
  }
  const createdAt = timestampField.present
    ? normalizeTimestamp(timestampField.value)
    : options.fallbackTimestamp ?? new Date().toISOString()
  if (!createdAt) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'timestamp 无法解析为有效时间') }
  }

  const groupField = readBooleanField(raw, ['is_group', 'isGroup', 'group'])
  if (groupField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'is_group/group 必须是布尔值或 0/1') }
  }
  const chatTypeField = readTextField(raw, ['chat_type', 'chatType', 'conversation_type', 'conversationType'], { allowNumber: false })
  if (chatTypeField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'chat_type 必须是字符串') }
  }
  const roomField = readTextField(raw, ['room_id', 'roomId'])
  if (roomField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'room_id 必须是字符串') }
  }
  const group = groupField.value ?? (Boolean(roomField.value) || /group|channel|server/i.test(chatTypeField.value))

  const directionField = readTextField(raw, ['direction'], { allowNumber: false })
  if (directionField.invalid || (directionField.value && !['in', 'out', 'system'].includes(directionField.value.toLowerCase()))) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'direction 必须是 in/out/system') }
  }
  const selfField = readBooleanField(raw, ['is_self', 'isSelf', 'is_out', 'isOut', 'from_self', 'fromSelf'])
  if (selfField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'is_self/is_out 必须是布尔值或 0/1') }
  }
  const directionValue = directionField.value.toLowerCase()
  const direction: InboxRecord['direction'] = directionValue === 'out' || selfField.value === true
    ? 'out'
    : directionValue === 'system'
      ? 'system'
      : 'in'

  const chatNameField = readTextField(raw, ['chat_name', 'chatName', 'conversation_name', 'conversationName', 'channel_name', 'channelName', 'room_name', 'roomName', 'title'], { allowNumber: false })
  if (chatNameField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'chat_name 必须是字符串') }
  }
  const senderNameField = readTextField(raw, ['sender_name', 'senderName', 'sender', 'author', 'from_name', 'fromName', 'nickname'], { allowNumber: false })
  if (senderNameField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'sender_name 必须是字符串') }
  }
  const senderIdField = readTextField(raw, ['sender_id', 'senderId', 'from_id', 'fromId'])
  if (senderIdField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', 'sender_id 必须是字符串或数字') }
  }
  const messageIdField = readTextField(raw, ['id', 'msg_id', 'msgId', 'message_id', 'messageId', 'uuid'])
  if (messageIdField.invalid) {
    return { issue: makeInboxIssue(context, 'invalid_field_type', '消息 id 必须是字符串或数字') }
  }

  const senderName = direction === 'out'
    ? '我'
    : senderNameField.value || chatNameField.value || chatIdField.value
  // 没有显式 timestamp 时不能把「当前时间」混进消息指纹，否则同一行重复读取
  // 会得到不同 messageId。这里只使用文件/行号/会话/正文这些稳定因子。
  const messageId = messageIdField.value || stableInboxId(
    platform,
    context.file,
    context.line,
    chatIdField.value,
    timestampField.present ? createdAt : '',
    text
  )

  return {
    record: {
      chatId: chatIdField.value,
      chatName: chatNameField.value || senderName || chatIdField.value,
      group,
      senderId: senderIdField.value || undefined,
      senderName,
      direction,
      kind,
      text,
      createdAt,
      messageId
    }
  }
}

function lineCandidates(parsed: unknown): { candidates: unknown[]; wrapper: boolean } | null {
  if (Array.isArray(parsed)) return { candidates: parsed, wrapper: true }
  if (!isPlainObject(parsed)) return { candidates: [parsed], wrapper: false }
  const wrapperItems = Array.isArray(parsed.messages) ? parsed.messages : Array.isArray(parsed.items) ? parsed.items : null
  if (!wrapperItems) return { candidates: [parsed], wrapper: false }
  const hasRecordField = ['chat_id', 'chatId', 'conversation_id', 'conversationId', 'text', 'content', 'message', 'body', 'summary']
    .some((key) => Object.prototype.hasOwnProperty.call(parsed, key))
  if (hasRecordField) return { candidates: [parsed], wrapper: false }
  return { candidates: wrapperItems, wrapper: true }
}

function computeCursor(
  lines: string[],
  consumed: number,
  endsWithNewline: boolean,
  bomBytes: number,
  stat: { size: number; mtimeMs: number },
  itemIndex = 0
): InboxFileCursor {
  let offset = bomBytes
  for (let index = 0; index < consumed; index += 1) {
    offset += Buffer.byteLength(lines[index] ?? '', 'utf8')
    if (index < lines.length - 1 || endsWithNewline) offset += 1
  }
  return { size: stat.size, mtimeMs: stat.mtimeMs, lineCount: consumed, offset, itemIndex }
}

/**
 * 读取单个 JSONL 文件。只消费完整行；最后一行没有换行且 JSON 不完整时
 * 保留为 pending tail，下一轮追加后再解析。损坏行跳过并记录 issue。
 */
export function readInboxFile(
  filePath: string,
  platform: ChatPlatform,
  previous?: InboxFileCursor,
  options: InboxReadOptions = {}
): InboxReadResult {
  const file = basename(filePath)
  const maxFileBytes = options.maxFileBytes ?? INBOX_MAX_FILE_BYTES
  const maxLineBytes = options.maxLineBytes ?? INBOX_MAX_LINE_BYTES
  const maxRecords = Math.max(1, options.maxRecords ?? INBOX_MAX_RECORDS_PER_FILE)
  let stat: { size: number; mtimeMs: number }
  try {
    const info = statSync(filePath)
    stat = { size: info.size, mtimeMs: info.mtimeMs }
  } catch {
    return {
      file,
      records: [],
      issues: [{ file, line: 0, code: 'read_error', detail: '文件无法读取' }],
      cursor: previous ?? { size: 0, mtimeMs: 0, lineCount: 0, offset: 0 },
      empty: false,
      pendingTail: false
    }
  }

  const plan = planFileRead(previous, stat)
  if (plan.mode === 'skip' && previous) {
    return { file, records: [], issues: [], cursor: previous, empty: false, pendingTail: false, unchanged: true }
  }
  if (stat.size > maxFileBytes) {
    return {
      file,
      records: [],
      issues: [{ file, line: 0, code: 'file_too_large', detail: `文件大小 ${stat.size} 字节超过上限 ${maxFileBytes}` }],
      cursor: previous ?? { size: stat.size, mtimeMs: stat.mtimeMs, lineCount: 0, offset: 0 },
      empty: false,
      pendingTail: false
    }
  }
  if (stat.size === 0) {
    return {
      file,
      records: [],
      issues: [],
      cursor: { size: 0, mtimeMs: stat.mtimeMs, lineCount: 0, offset: 0 },
      empty: true,
      pendingTail: false
    }
  }

  let rawText = ''
  try {
    rawText = readFileSync(filePath, 'utf8')
  } catch {
    return {
      file,
      records: [],
      issues: [{ file, line: 0, code: 'read_error', detail: '文件无法读取' }],
      cursor: previous ?? { size: 0, mtimeMs: 0, lineCount: 0, offset: 0 },
      empty: false,
      pendingTail: false
    }
  }
  const hasBom = rawText.charCodeAt(0) === 0xfeff
  if (hasBom) rawText = rawText.slice(1)
  const bomBytes = hasBom ? Buffer.byteLength('\uFEFF', 'utf8') : 0
  const endsWithNewline = rawText.endsWith('\n')
  const split = rawText.split('\n')
  const lines = endsWithNewline ? split.slice(0, -1) : split
  const startLine = plan.mode === 'incremental' && previous && previous.lineCount <= lines.length
    ? previous.lineCount
    : 0
  const records: InboxRecord[] = []
  const issues: InboxIssue[] = []
  let recordLimitHit = false
  let pendingTail = false
  let pendingItemIndex = 0
  const readOptions: InboxReadOptions = {
    ...options,
    fallbackTimestamp: options.fallbackTimestamp ?? new Date(stat.mtimeMs).toISOString()
  }

  const processLine = (line: string, lineNumber: number, allowPartial: boolean, startCandidate: number): boolean => {
    if (recordLimitHit) return false
    const content = line.endsWith('\r') ? line.slice(0, -1) : line
    if (!content.trim()) return true
    if (Buffer.byteLength(content, 'utf8') > maxLineBytes) {
      issues.push({ file, line: lineNumber, code: 'line_too_long', detail: `行大小超过上限 ${maxLineBytes} 字节` })
      return true
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(content)
    } catch {
      if (!allowPartial) {
        issues.push({ file, line: lineNumber, code: 'invalid_json', detail: 'JSON 解析失败' })
      }
      return !allowPartial
    }
    const shaped = lineCandidates(parsed)
    if (!shaped) return true
    for (let candidateIndex = startCandidate; candidateIndex < shaped.candidates.length; candidateIndex += 1) {
      const candidate = shaped.candidates[candidateIndex]
      if (records.length >= maxRecords) {
        recordLimitHit = true
        pendingItemIndex = candidateIndex
        issues.push({ file, line: lineNumber, code: 'record_limit', detail: `单文件本轮记录数达到上限 ${maxRecords}，余下记录下一轮继续` })
        return false
      }
      const parsedRecord = parseInboxRecord(candidate, platform, { file, line: lineNumber }, readOptions)
      if (parsedRecord.issue) issues.push(parsedRecord.issue)
      if (parsedRecord.record) records.push(parsedRecord.record)
    }
    return true
  }

  const startItemIndex = plan.mode === 'incremental' && previous && previous.lineCount === startLine
    ? previous.itemIndex ?? 0
    : 0
  let consumedLines = startLine
  // 游标只允许推进到最后一个「连续成功」的行：任何解析失败/字段缺失都让游标
  // 停在该行之前，避免坏行被永久跳过。后面的好记录仍会返回，下一轮重读由
  // messageId 去重兜底。
  let lastGoodLine = startLine
  for (let index = startLine; index < lines.length; index += 1) {
    const isLastUnterminated = !endsWithNewline && index === lines.length - 1
    if (isLastUnterminated) {
      const content = lines[index].endsWith('\r') ? lines[index].slice(0, -1) : lines[index]
      if (!content.trim()) break
      let validJson = true
      try {
        JSON.parse(content)
      } catch {
        validJson = false
      }
      if (!validJson) {
        pendingTail = true
        break
      }
    }
    const issuesBefore = issues.length
    const complete = processLine(lines[index], index + 1, isLastUnterminated, index === startLine ? startItemIndex : 0)
    if (!complete) break
    if (issues.length === issuesBefore && lastGoodLine === index) lastGoodLine = index + 1
    consumedLines = index + 1
  }

  // recordLimitHit 时同样只能消费到 lastGoodLine：consumedLines 会把本轮因
  // 记录上限而中断前扫过的坏行也算成「已消费」，导致「好行+坏行+好行」在
  // 达到 maxRecords 后永久跳过坏行。回退到最后连续成功行重读，重复记录由
  // messageId 去重兜底。
  const consumed = pendingTail
    ? Math.min(lastGoodLine, Math.max(0, lines.length - 1))
    : lastGoodLine
  for (const issue of issues) {
    if (issue.code !== 'record_limit' && issue.line > consumed) issue.retry = true
  }
  const empty = records.length === 0 && issues.length === 0 && lines.every((line) => !line.trim())
  return {
    file,
    records,
    issues,
    cursor: computeCursor(
      lines,
      consumed,
      endsWithNewline,
      bomBytes,
      stat,
      recordLimitHit && consumed === consumedLines ? pendingItemIndex : 0
    ),
    empty,
    pendingTail
  }
}

export function dedupeInboxRecords(records: InboxRecord[]): { records: InboxRecord[]; duplicates: number } {
  const seen = new Set<string>()
  const unique: InboxRecord[] = []
  let duplicates = 0
  for (const record of records) {
    if (seen.has(record.messageId)) {
      duplicates += 1
      continue
    }
    seen.add(record.messageId)
    unique.push(record)
  }
  return { records: unique, duplicates }
}
