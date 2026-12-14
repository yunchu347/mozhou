import type { AppSettings, CredentialInput } from '../../shared/types'
import type { EhallSubmitFile, EhallSubmitPayload } from '../../shared/formTypes'
import type { ChatPlatform } from '../../shared/messaging'
import type { CleanupTarget } from '../../shared/contracts'
import { MozhouError } from '../services/errors'
import { isAllowedLmsSubmitEndpoint } from '../services/lmsEndpoint'

export function noInput(_value: unknown): undefined {
  return undefined
}

export function validateCleanupTarget(value: unknown): CleanupTarget {
  if (value !== 'webview-cache' && value !== 'old-backups') {
    throw new MozhouError('VALIDATION_FAILED', '清理目标不合法')
  }
  return value
}

export function asString(value: unknown, field: string, options: { min?: number; max?: number } = {}): string {
  if (typeof value !== 'string') throw new MozhouError('VALIDATION_FAILED', `${field} 必须是字符串`)
  const text = value.trim()
  if (options.min !== undefined && text.length < options.min) {
    throw new MozhouError('VALIDATION_FAILED', `${field} 不能为空`)
  }
  if (options.max !== undefined && text.length > options.max) {
    throw new MozhouError('VALIDATION_FAILED', `${field} 过长`)
  }
  return text
}

export function asHost(value: unknown): string {
  const host = asString(value, 'host', { max: 64 })
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/i.test(host) || host.includes('..')) {
    throw new MozhouError('VALIDATION_FAILED', '凭据域不合法')
  }
  return host
}

export function asId(value: unknown, field = 'id'): string {
  return asString(value, field, { min: 1, max: 160 })
}

/**
 * 校验 `pdf:open` 的入参：只接受字符串路径，长度有上限，必须 .pdf，且不含 NUL。
 * 目录归属与体积上限在 pdf 服务里用真实文件系统再校验一次（纵深防御）。
 */
export function validatePdfPath(value: unknown): string {
  const path = asString(value, 'PDF 路径', { min: 1, max: 2_048 })
  if (path.includes('\u0000')) throw new MozhouError('VALIDATION_FAILED', 'PDF 路径不合法')
  if (!/\.[pP][dD][fF]$/.test(path)) throw new MozhouError('VALIDATION_FAILED', '只能打开 .pdf 文件')
  return path
}

export interface PdfSearchInput {
  query: string
  limit: number
}

/** 校验 `pdf:search`：搜索词 1-200 字，limit 1-100；拒绝 NUL。 */
export function validatePdfSearch(value: unknown): PdfSearchInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MozhouError('VALIDATION_FAILED', 'PDF 搜索参数不合法')
  }
  const input = value as Record<string, unknown>
  const query = asString(input.query, '搜索词', { min: 1, max: 200 })
  if (query.includes('\u0000')) throw new MozhouError('VALIDATION_FAILED', '搜索词不合法')
  let limit = 30
  if (input.limit !== undefined) {
    const parsed = Number(input.limit)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw new MozhouError('VALIDATION_FAILED', '搜索条数必须在 1-100 之间')
    }
    limit = parsed
  }
  return { query, limit }
}

export interface PdfOpenAtInput {
  path: string
  page: number
}

/** 校验 `pdf:openAt`：路径复用 PDF 守卫，页码 1-100000 的整数。 */
export function validatePdfOpenAt(value: unknown): PdfOpenAtInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MozhouError('VALIDATION_FAILED', 'PDF 跳页参数不合法')
  }
  const input = value as Record<string, unknown>
  const path = validatePdfPath(input.path)
  const page = Number(input.page)
  if (!Number.isInteger(page) || page < 1 || page > 100_000) {
    throw new MozhouError('VALIDATION_FAILED', 'PDF 页码不合法')
  }
  return { path, page }
}

export function asBase64Image(value: unknown): string {
  const text = asString(value, '验证码图片', { min: 20, max: 4_000_000 })
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(text)) {
    throw new MozhouError('VALIDATION_FAILED', '验证码图片格式不正确')
  }
  return text
}

export function validateCredentialInput(value: unknown): CredentialInput {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '凭据参数不合法')
  const input = value as Record<string, unknown>
  const password = asString(input.password, '密码', { min: 1, max: 512 })
  return {
    host: asHost(input.host),
    username: asString(input.username, '账号', { max: 160 }),
    password
  }
}

/** 设置写入侧的 LMS 提交接口白名单（空串 / 站内相对路径 / LMS 同源 https）。 */
export function validateLmsSubmitEndpoint(value: unknown): string {
  const endpoint = asString(value, 'LMS 提交接口', { max: 500 }).trim()
  if (!isAllowedLmsSubmitEndpoint(endpoint)) {
    throw new MozhouError(
      'VALIDATION_FAILED',
      'LMS 提交接口只允许以 / 开头的相对路径，或 https://lms.ahmu.edu.cn 同源绝对地址'
    )
  }
  return endpoint
}

const SETTING_KEYS = new Set<keyof AppSettings>([
  'theme', 'accent', 'autoLogin', 'autoDetect', 'detectIntervalSec', 'processingDelaySec',
  'notifyToast', 'confirmBeforeSubmit', 'qqBridgeMode', 'qqBridgeUrl', 'qqLocalIndexPath',
  'wechatBridgeEnabled', 'wechatOutputDir', 'futureBridgeDir', 'messageSyncIntervalSec',
  'telegramBridgeEnabled', 'telegramPollIntervalSec', 'telegramPollTimeoutSec',
  'emailBridgeEnabled', 'emailImapHost', 'emailImapPort', 'emailImapSecure',
  'emailSmtpHost', 'emailSmtpPort', 'emailSmtpSecure', 'emailFrom', 'emailConfirmBeforeSend',
  'messageRetentionDays', 'cnkiEntry', 'campusCarrier', 'reduction', 'onboardingDone',
  'launchAtLogin', 'startMinimized', 'closeToTray', 'semesterStartDate', 'sectionTimes',
  'llbotAutoStart', 'llbotExecutablePath', 'llbotWebUiUrl', 'llbotKeepRunningOnExit',
  'messageWorkerThreads', 'messageIncrementalSync', 'captchaBackend',
  'llmBaseUrl', 'llmModel', 'lmsSubmitEndpoint', 'autoDraft', 'autoSubmitAfterConfirm'
])

export function validateSettingsPatch(value: unknown): Partial<AppSettings> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MozhouError('VALIDATION_FAILED', '设置参数不合法')
  }
  const input = value as Record<string, unknown>
  const patch: Partial<AppSettings> = {}
  for (const [rawKey, rawValue] of Object.entries(input)) {
    // 模型 Key 只能走 CredentialVault（host=llm），设置接口永远不接受明文。
    if (rawKey === 'llmApiKey') {
      throw new MozhouError('VALIDATION_FAILED', '模型 API Key 只能通过加密凭据库保存，设置接口不再接受该字段')
    }
    if (!SETTING_KEYS.has(rawKey as keyof AppSettings)) {
      throw new MozhouError('VALIDATION_FAILED', `未知设置项：${rawKey}`)
    }
    switch (rawKey) {
      case 'theme':
        if (rawValue !== 'dark' && rawValue !== 'light') throw new MozhouError('VALIDATION_FAILED', '主题参数不合法')
        patch.theme = rawValue
        break
      case 'accent':
        if (rawValue !== 'jade' && rawValue !== 'crimson') throw new MozhouError('VALIDATION_FAILED', '强调色不合法')
        patch.accent = rawValue
        break
      case 'campusCarrier':
        if (!['telecom', 'unicom', 'mobile'].includes(String(rawValue))) {
          throw new MozhouError('VALIDATION_FAILED', '运营商参数不合法')
        }
        patch.campusCarrier = rawValue as AppSettings['campusCarrier']
        break
      case 'qqBridgeMode':
        if (!['auto', 'local-index', 'onebot'].includes(String(rawValue))) {
          throw new MozhouError('VALIDATION_FAILED', 'QQ 桥接模式不合法')
        }
        patch.qqBridgeMode = rawValue as AppSettings['qqBridgeMode']
        break
      case 'detectIntervalSec': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 30 || number > 3600) {
          throw new MozhouError('VALIDATION_FAILED', '检测间隔必须在 30 到 3600 秒之间')
        }
        patch.detectIntervalSec = Math.round(number)
        break
      }
      case 'processingDelaySec': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 0 || number > 86400) {
          throw new MozhouError('VALIDATION_FAILED', '处理延迟不合法')
        }
        patch.processingDelaySec = Math.round(number)
        break
      }
      case 'messageSyncIntervalSec': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 10 || number > 3600) {
          throw new MozhouError('VALIDATION_FAILED', '消息同步间隔必须在 10 到 3600 秒之间')
        }
        patch.messageSyncIntervalSec = Math.round(number)
        break
      }
      case 'telegramPollIntervalSec': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 5 || number > 300) {
          throw new MozhouError('VALIDATION_FAILED', 'Telegram 轮询间隔必须在 5 到 300 秒之间')
        }
        patch.telegramPollIntervalSec = Math.round(number)
        break
      }
      case 'telegramPollTimeoutSec': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 5 || number > 60) {
          throw new MozhouError('VALIDATION_FAILED', 'Telegram 长轮询超时必须在 5 到 60 秒之间')
        }
        patch.telegramPollTimeoutSec = Math.round(number)
        break
      }
      case 'messageRetentionDays': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 7 || number > 3650) {
          throw new MozhouError('VALIDATION_FAILED', '消息保留天数必须在 7 到 3650 天之间')
        }
        patch.messageRetentionDays = Math.round(number)
        break
      }
      case 'emailImapPort':
      case 'emailSmtpPort': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 1 || number > 65535) {
          throw new MozhouError('VALIDATION_FAILED', '邮件服务器端口必须在 1 到 65535 之间')
        }
        patch[rawKey] = Math.round(number)
        break
      }
      case 'emailImapHost':
      case 'emailSmtpHost': {
        const host = asString(rawValue, rawKey === 'emailImapHost' ? 'IMAP 服务器' : 'SMTP 服务器', { max: 255 })
        if (host && (!/^[a-z0-9](?:[a-z0-9.-]{0,253}[a-z0-9])?$/i.test(host) || host.includes('..'))) {
          throw new MozhouError('VALIDATION_FAILED', '邮件服务器地址不合法')
        }
        patch[rawKey] = host
        break
      }
      case 'emailFrom': {
        const from = asString(rawValue, '发件人邮箱', { max: 320 })
        if (from && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) {
          throw new MozhouError('VALIDATION_FAILED', '发件人邮箱格式不正确')
        }
        patch.emailFrom = from
        break
      }
      case 'autoLogin':
      case 'autoDetect':
      case 'notifyToast':
      case 'confirmBeforeSubmit':
      case 'wechatBridgeEnabled':
      case 'telegramBridgeEnabled':
      case 'emailBridgeEnabled':
      case 'emailImapSecure':
      case 'emailSmtpSecure':
      case 'emailConfirmBeforeSend':
      case 'reduction':
      case 'onboardingDone':
      case 'launchAtLogin':
      case 'startMinimized':
      case 'closeToTray':
        if (typeof rawValue !== 'boolean') throw new MozhouError('VALIDATION_FAILED', `${rawKey} 必须是布尔值`)
        patch[rawKey] = rawValue
        break
      case 'semesterStartDate': {
        const text = asString(rawValue, '开学日期', { max: 10 })
        if (text && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
          throw new MozhouError('VALIDATION_FAILED', '开学日期格式应为 YYYY-MM-DD')
        }
        if (text && Number.isNaN(Date.parse(`${text}T00:00:00`))) {
          throw new MozhouError('VALIDATION_FAILED', '开学日期不合法')
        }
        patch.semesterStartDate = text
        break
      }
      case 'sectionTimes': {
        const text = asString(rawValue, '作息时间', { max: 2000 })
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue
          if (!/^\s*\d{1,2}\s*[=:：]\s*\d{1,2}:\d{2}\s*[-~～]\s*\d{1,2}:\d{2}\s*$/.test(line)) {
            throw new MozhouError('VALIDATION_FAILED', '作息时间格式应为 1=08:30-09:10，每行一节')
          }
        }
        patch.sectionTimes = text
        break
      }
      case 'llbotAutoStart':
      case 'llbotKeepRunningOnExit':
      case 'messageIncrementalSync':
        if (typeof rawValue !== 'boolean') throw new MozhouError('VALIDATION_FAILED', `${rawKey} 必须是布尔值`)
        patch[rawKey] = rawValue
        break
      case 'messageWorkerThreads': {
        const number = Number(rawValue)
        if (!Number.isFinite(number) || number < 0 || number > 32) {
          throw new MozhouError('VALIDATION_FAILED', '消息线程数必须在 0 到 32 之间')
        }
        patch.messageWorkerThreads = Math.round(number)
        break
      }
      case 'captchaBackend':
        if (!['auto', 'cpu', 'cuda', 'openvino'].includes(String(rawValue))) {
          throw new MozhouError('VALIDATION_FAILED', '验证码后端不合法')
        }
        patch.captchaBackend = rawValue as AppSettings['captchaBackend']
        break
      case 'llmBaseUrl':
        patch.llmBaseUrl = asString(rawValue, '模型接口地址', { max: 500 })
        break
      case 'llmModel':
        patch.llmModel = asString(rawValue, '模型名', { max: 200 })
        break
      case 'lmsSubmitEndpoint': {
        patch.lmsSubmitEndpoint = validateLmsSubmitEndpoint(rawValue)
        break
      }
      case 'autoDraft':
        if (typeof rawValue !== 'boolean') throw new MozhouError('VALIDATION_FAILED', '自动草稿必须是布尔值')
        patch.autoDraft = rawValue
        break
      case 'autoSubmitAfterConfirm':
        if (typeof rawValue !== 'boolean') throw new MozhouError('VALIDATION_FAILED', '确认后自动提交必须是布尔值')
        patch.autoSubmitAfterConfirm = rawValue
        break
      case 'llbotExecutablePath':
        patch.llbotExecutablePath = asString(rawValue, 'LLBot 路径', { max: 1000 })
        break
      case 'llbotWebUiUrl':
        patch.llbotWebUiUrl = asString(rawValue, 'LLBot WebUI 地址', { max: 500 })
        break
      case 'qqBridgeUrl':
        patch.qqBridgeUrl = asString(rawValue, 'QQ 桥接地址', { max: 500 })
        break
      case 'qqLocalIndexPath':
        patch.qqLocalIndexPath = asString(rawValue, 'QQ 本地索引路径', { max: 1000 })
        break
      case 'wechatOutputDir':
        patch.wechatOutputDir = asString(rawValue, '微信桥接目录', { max: 1000 })
        break
      case 'futureBridgeDir':
        patch.futureBridgeDir = asString(rawValue, '通用桥接目录', { max: 1000 })
        break
      case 'cnkiEntry':
        patch.cnkiEntry = asString(rawValue, '知网入口', { max: 500 })
        break
      default:
        break
    }
  }
  return patch
}

export interface ThreadsQuery {
  platform?: ChatPlatform
  query?: string
}

function optionalPlatform(value: unknown): ChatPlatform | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const platform = String(value)
  if (!['qq', 'wechat', 'feishu', 'dingtalk', 'telegram', 'email', 'webhook'].includes(platform)) {
    throw new MozhouError('VALIDATION_FAILED', '消息平台不合法')
  }
  return platform as ChatPlatform
}

export function validateThreadsQuery(value: unknown): ThreadsQuery {
  if (value === undefined || value === null) return {}
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '会话查询参数不合法')
  const input = value as Record<string, unknown>
  return {
    platform: optionalPlatform(input.platform),
    query: input.query === undefined ? '' : asString(input.query, '搜索关键词', { max: 100 })
  }
}

export interface HistoryQuery {
  threadId: string
  limit?: number
  before?: string
}

export function validateHistoryQuery(value: unknown): HistoryQuery {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '消息查询参数不合法')
  const input = value as Record<string, unknown>
  const threadId = asString(input.threadId, '会话 ID', { min: 1, max: 200 })
  let limit: number | undefined
  if (input.limit !== undefined && input.limit !== null) {
    const number = Number(input.limit)
    if (!Number.isFinite(number) || number < 20 || number > 300) {
      throw new MozhouError('VALIDATION_FAILED', '消息条数必须在 20 到 300 之间')
    }
    limit = Math.round(number)
  }
  const before = input.before === undefined ? undefined : asString(input.before, '时间游标', { max: 64 })
  return { threadId, limit, before }
}

export interface SearchQuery {
  query: string
  platform?: ChatPlatform
  threadId?: string
  limit?: number
}

export function validateSearchQuery(value: unknown): SearchQuery {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '搜索参数不合法')
  const input = value as Record<string, unknown>
  const query = asString(input.query, '搜索关键词', { min: 1, max: 100 })
  let limit: number | undefined
  if (input.limit !== undefined && input.limit !== null) {
    const number = Number(input.limit)
    if (!Number.isFinite(number) || number < 1 || number > 100) {
      throw new MozhouError('VALIDATION_FAILED', '搜索结果数量必须在 1 到 100 之间')
    }
    limit = Math.round(number)
  }
  return {
    query,
    platform: optionalPlatform(input.platform),
    threadId: input.threadId === undefined ? undefined : asString(input.threadId, '会话 ID', { max: 200 }),
    limit
  }
}

export function validateThreadId(value: unknown): string {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '会话参数不合法')
  return asString((value as Record<string, unknown>).threadId, '会话 ID', { min: 1, max: 200 })
}

export interface ThreadFlagsInput {
  threadId: string
  flags: { pinned?: boolean; muted?: boolean }
}

export function validateThreadFlags(value: unknown): ThreadFlagsInput {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '会话参数不合法')
  const input = value as Record<string, unknown>
  const threadId = asString(input.threadId, '会话 ID', { min: 1, max: 200 })
  if (!input.flags || typeof input.flags !== 'object' || Array.isArray(input.flags)) {
    throw new MozhouError('VALIDATION_FAILED', '会话标记不合法')
  }
  const raw = input.flags as Record<string, unknown>
  const flags: { pinned?: boolean; muted?: boolean } = {}
  if (raw.pinned !== undefined) {
    if (typeof raw.pinned !== 'boolean') throw new MozhouError('VALIDATION_FAILED', '置顶参数不合法')
    flags.pinned = raw.pinned
  }
  if (raw.muted !== undefined) {
    if (typeof raw.muted !== 'boolean') throw new MozhouError('VALIDATION_FAILED', '免打扰参数不合法')
    flags.muted = raw.muted
  }
  if (flags.pinned === undefined && flags.muted === undefined) {
    throw new MozhouError('VALIDATION_FAILED', '至少选择一个会话标记')
  }
  return { threadId, flags }
}

export interface SendMessageInput {
  threadId: string
  text: string
  confirmed?: boolean
}

export function validateSendMessage(value: unknown): SendMessageInput {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '消息参数不合法')
  const input = value as Record<string, unknown>
  let confirmed: boolean | undefined
  if (input.confirmed !== undefined && input.confirmed !== null) {
    if (typeof input.confirmed !== 'boolean') {
      throw new MozhouError('VALIDATION_FAILED', '发送确认参数必须是布尔值')
    }
    confirmed = input.confirmed
  }
  return {
    threadId: asString(input.threadId, '会话 ID', { min: 1, max: 200 }),
    text: asString(input.text, '消息内容', { min: 1, max: 2000 }),
    confirmed
  }
}

export function validatePlatformOnly(value: unknown): ChatPlatform | undefined {
  if (value === undefined || value === null) return undefined
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '平台参数不合法')
  return optionalPlatform((value as Record<string, unknown>).platform)
}

export function validateEhallFormRequest(value: unknown): { serviceId: string; applyUrl: string } {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '表单参数不合法')
  const input = value as Record<string, unknown>
  const serviceId = asString(input.serviceId, '服务 ID', { min: 1, max: 160 })
  const applyUrl = asString(input.applyUrl, '表单地址', { min: 1, max: 1200 })
  let parsed: URL
  try {
    parsed = new URL(applyUrl)
  } catch {
    throw new MozhouError('VALIDATION_FAILED', '表单地址格式不正确')
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'ehall.ahmu.edu.cn') {
    throw new MozhouError('VALIDATION_FAILED', '表单地址不在学校办事大厅域名内')
  }
  return { serviceId, applyUrl }
}

function validateSubmitFile(value: unknown, index: number): EhallSubmitFile {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', `附件 ${index + 1} 不合法`)
  const file = value as Record<string, unknown>
  const name = asString(file.name, '附件名称', { min: 1, max: 255 })
  const mime = asString(file.mime, '附件类型', { max: 160 })
  const base64 = asString(file.base64, '附件内容', { min: 1, max: 28_000_000 })
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) {
    throw new MozhouError('VALIDATION_FAILED', `附件 ${name} 内容格式不正确`)
  }
  return { name, mime, base64 }
}

export function validateEhallSubmitPayload(value: unknown): EhallSubmitPayload {
  if (!value || typeof value !== 'object') throw new MozhouError('VALIDATION_FAILED', '提交参数不合法')
  const input = value as Record<string, unknown>
  const serviceId = asString(input.serviceId, '服务 ID', { min: 1, max: 160 })
  const serviceTitle = asString(input.serviceTitle, '服务名称', { min: 1, max: 300 })
  const formUrl = asString(input.formUrl, '表单地址', { min: 1, max: 1200 })
  let parsed: URL
  try {
    parsed = new URL(formUrl)
  } catch {
    throw new MozhouError('VALIDATION_FAILED', '表单地址格式不正确')
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'ehall.ahmu.edu.cn') {
    throw new MozhouError('VALIDATION_FAILED', '表单地址不在学校办事大厅域名内')
  }
  if (!input.values || typeof input.values !== 'object' || Array.isArray(input.values)) {
    throw new MozhouError('VALIDATION_FAILED', '表单值不合法')
  }
  const rawValues = input.values as Record<string, unknown>
  const values: Record<string, string | string[]> = {}
  const valueKeys = Object.keys(rawValues)
  if (valueKeys.length > 200) throw new MozhouError('VALIDATION_FAILED', '表单字段过多')
  for (const key of valueKeys) {
    if (!/^[A-Za-z0-9_\-.]{1,160}$/.test(key)) throw new MozhouError('VALIDATION_FAILED', '表单字段名不合法')
    const raw = rawValues[key]
    if (typeof raw === 'string') {
      if (raw.length > 20_000) throw new MozhouError('VALIDATION_FAILED', `${key} 内容过长`)
      values[key] = raw
    } else if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) {
      if (raw.length > 100) throw new MozhouError('VALIDATION_FAILED', `${key} 选项过多`)
      values[key] = raw as string[]
    } else {
      throw new MozhouError('VALIDATION_FAILED', `${key} 的值不合法`)
    }
  }
  if (!input.files || typeof input.files !== 'object' || Array.isArray(input.files)) {
    throw new MozhouError('VALIDATION_FAILED', '附件参数不合法')
  }
  const rawFiles = input.files as Record<string, unknown>
  const files: Record<string, EhallSubmitFile[]> = {}
  for (const [key, raw] of Object.entries(rawFiles)) {
    if (!/^[A-Za-z0-9_\-.]{1,160}$/.test(key)) throw new MozhouError('VALIDATION_FAILED', '附件字段名不合法')
    if (!Array.isArray(raw)) throw new MozhouError('VALIDATION_FAILED', `${key} 附件列表不合法`)
    if (raw.length > 10) throw new MozhouError('VALIDATION_FAILED', `${key} 附件数量过多`)
    files[key] = raw.map((item, index) => validateSubmitFile(item, index))
  }
  return { serviceId, serviceTitle, formUrl, values, files }
}
