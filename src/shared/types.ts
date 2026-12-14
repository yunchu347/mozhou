export type AppPage =
  | 'dashboard'
  | 'portal'
  | 'portal-system'
  | 'ehall'
  | 'ehall-detail'
  | 'ehall-apply'
  | 'lms'
  | 'timetable'
  | 'records'
  | 'cnki'
  | 'campus'
  | 'messages'
  | 'notifications'
  | 'motion'
  | 'audit'
  | 'health'
  | 'pdf'
  | 'settings'
  | 'web'

export type PortalMode = 'native' | 'web' | 'portal-tile'

export interface PortalEntry {
  id: string
  title: string
  subtitle: string
  group: string
  icon: string
  url: string
  mode: PortalMode
  tileName?: string
  accent: 'jade' | 'moss' | 'crimson' | 'gold' | 'stone'
}

export interface EhallService {
  id: string
  title: string
  department: string
  url: string
  category?: string
  audience?: string
}

export interface EhallSection {
  heading: string
  body: string
}

export interface EhallServiceDetail {
  id: string
  status: number
  title: string
  meta: Record<string, string>
  sections: EhallSection[]
  info: Record<string, string>
  flows: string[]
  materials: string[][]
  faq: string
  applyUrl: string
  error?: string
}

export interface LmsCourse {
  id: number
  name: string
  code?: string
  teacher?: string
  progress?: number
  pending?: number
  color?: string
}

export type AssignmentStatus =
  | 'detected'
  | 'cooling'
  | 'collecting'
  | 'drafting'
  | 'reviewing'
  | 'awaiting-review'
  | 'approved'
  | 'submitting'
  | 'submitted'
  | 'unknown'
  | 'failed'
  | 'expired'
  | 'skipped'

export interface ReviewPass {
  name: string
  status: 'pending' | 'running' | 'passed' | 'failed'
  note?: string
}

/** 一份作业草稿。content 是可直接提交的正文，steps 记录怎么来的，便于回溯。 */
export interface TaskDraft {
  content: string
  /** stdin 来源：题干原文摘要 */
  promptExcerpt: string
  generatedAt: string
  model?: string
  /** 生成方式：llm 真实模型 / template 无模型时的骨架回退 */
  origin: 'llm' | 'template'
  /** 人工改过的次数 */
  edits: number
}

/** 一次提交的尝试与结果。 */
export interface TaskSubmission {
  status: 'submitting' | 'succeeded' | 'failed' | 'unknown'
  receiptId?: string
  message: string
  attemptedAt: string
  channel?: string
}

export interface AssignmentTask {
  id: string
  courseId: number
  courseName: string
  activityId: number
  title: string
  type: 'homework' | 'exam' | 'video' | 'file-upload' | 'essay'
  status: AssignmentStatus
  publishedAt?: string
  detectedAt: string
  dueAt?: string
  reviewPasses: ReviewPass[]
  artifacts: string[]
  needsUser?: boolean
  note?: string
  url?: string
  /** 作业要求原文（从 LMS 页面抓到的题干），草稿据此生成 */
  brief?: string
  draft?: TaskDraft
  submission?: TaskSubmission
}

export interface CredentialStatus {
  saved: boolean
  username: string
  updatedAt?: string
}

export interface CampusStatus {
  online: boolean
  configured: boolean
  carrier: string
  account?: string
  ip?: string
  latencyMs?: number
  message: string
  lastCheck?: string
  consecutiveFailures: number
  lastError?: string
}

export interface NotificationItem {
  id: string
  title: string
  body: string
  kind: 'assignment' | 'exam' | 'system' | 'message' | 'campus'
  createdAt: string
  read: boolean
  targetPage?: AppPage
}

export interface MessageItem {
  id: string
  source: 'QQ' | '微信' | '系统'
  chat: string
  sender: string
  preview: string
  createdAt: string
  unread: boolean
  urgent?: boolean
}

export interface UserProfile {
  name: string
  studentId?: string
  school: string
  source: 'lms' | 'local'
}

export interface BootstrapPayload {
  version: string
  user: UserProfile
  profile: UserProfile
  credential: CredentialStatus
  courses: LmsCourse[]
  tasks: AssignmentTask[]
  notifications: NotificationItem[]
  messages: MessageItem[]
  campus: CampusStatus
  settings: AppSettings
}

export type QqBridgeMode = 'auto' | 'local-index' | 'onebot'

export interface AppSettings {
  theme: 'dark' | 'light'
  accent: 'jade' | 'crimson'
  autoLogin: boolean
  autoDetect: boolean
  detectIntervalSec: number
  processingDelaySec: number
  notifyToast: boolean
  confirmBeforeSubmit: boolean
  qqBridgeMode: QqBridgeMode
  qqBridgeUrl: string
  qqLocalIndexPath: string
  wechatBridgeEnabled: boolean
  wechatOutputDir: string
  futureBridgeDir: string
  /** Telegram Bot API 桥接开关；token 只存 Windows DPAPI 凭据库（host=telegram） */
  telegramBridgeEnabled: boolean
  /** long polling 间隔秒数（仅作状态提示与手动同步节流；真正的轮询由长轮询超时控制） */
  telegramPollIntervalSec: number
  /** getUpdates 长轮询超时秒数（Telegram 侧 long poll timeout） */
  telegramPollTimeoutSec: number
  /** 邮件桥接开关；IMAP/SMTP 账号与授权码只存 Windows DPAPI 凭据库（host=email） */
  emailBridgeEnabled: boolean
  emailImapHost: string
  emailImapPort: number
  /** true = 隐式 TLS（通常 993）；false = STARTTLS（通常 143） */
  emailImapSecure: boolean
  emailSmtpHost: string
  emailSmtpPort: number
  /** true = SMTPS（通常 465）；false = STARTTLS（通常 587） */
  emailSmtpSecure: boolean
  /** 发件人显示地址；留空使用 CredentialVault 里的邮箱账号 */
  emailFrom: string
  /** 发送前是否弹人工确认；后端无论如何都要求 confirmed=true */
  emailConfirmBeforeSend: boolean
  messageSyncIntervalSec: number
  messageRetentionDays: number
  cnkiEntry: string
  campusCarrier: 'telecom' | 'unicom' | 'mobile'
  reduction: boolean
  onboardingDone: boolean
  launchAtLogin: boolean
  startMinimized: boolean
  closeToTray: boolean
  semesterStartDate: string
  /** 作息时间覆盖，每行一节，如 1=08:30-09:10；留空用内置安医大作习表 */
  sectionTimes: string
  llbotAutoStart: boolean
  llbotExecutablePath: string
  llbotWebUiUrl: string
  llbotKeepRunningOnExit: boolean
  messageWorkerThreads: number
  messageIncrementalSync: boolean
  captchaBackend: 'auto' | 'cpu' | 'cuda' | 'openvino'
  /** 草稿生成用的模型接口（OpenAI 兼容 /chat/completions），默认本机 Magpie 网关 */
  llmBaseUrl: string
  llmModel: string
  /** 模型 API Key 是否已存入 Windows DPAPI 凭据库（host=llm）；明文永不进入设置 */
  llmApiKeySet: boolean
  /** LMS 交作业的接口模板，{activityId} 会被替换；留空表示只用人工确认通道 */
  lmsSubmitEndpoint: string
  /** 允许在期望状态到达时自动生成草稿（仍然需要人工确认才提交） */
  autoDraft: boolean
  /**
   * 用户已经在墨舟里确认过的任务，是否自动沿现有提交通道提交。
   * 默认 false；开启后也只处理 status === 'approved' 且三审全过的任务，
   * 提交后必须走回执复核，复核失败/不确定记 unknown，绝不伪造 submitted。
   */
  autoSubmitAfterConfirm: boolean
}

export interface LmsSyncResult {
  authenticated: boolean
  courses: LmsCourse[]
  tasks: AssignmentTask[]
  seenTaskIds: string[]
  /** 本轮同步前本地尚不存在的任务 id；必须在 mergeSyncedTask 之前计算。 */
  newTaskIds?: string[]
  /**
   * 本轮同步是否完整。只有 true 才允许做「LMS 不可见 → 过期/未知」对账；
   * 缺省按 false 处理，必须向后兼容旧调用方。
   */
  complete?: boolean
  /** 本轮同步中保留的错误明细（课程/活动非 200、空响应、畸形响应等）。 */
  errors?: string[]
  message: string
}

export interface CredentialInput {
  host: string
  username: string
  password: string
}

export interface CaptchaResult {
  ok: boolean
  text?: string
  confidence?: number
  message: string
  backend?: 'npu' | 'gpu' | 'cpu'
  latencyMs?: number
}

export interface WebTarget {
  url: string
  title: string
  tileName?: string
  fallbackUrl?: string
}

/** 下载目录内一个可阅读的 PDF 条目。 */
export interface PdfEntry {
  path: string
  name: string
  size: number
  modifiedAt: string
}

/** `pdf:list` 返回：可读 PDF 与生效的根目录（供 UI 提示"在哪里找文件"）。 */
export interface PdfListResult {
  items: PdfEntry[]
  /** 目录内存在但无法索引/阅读的 PDF（如超过 100MB），供索引结果原样上报。 */
  skipped: PdfIndexStateItem[]
  roots: string[]
}

/** `pdf:open` / `pdf:pick` 返回。opened=false 表示被取消或未打开。 */
export interface PdfOpenResult {
  opened: boolean
  path?: string
  reason?: string
}

/** PDF 文本提取状态：ok=有文本层；no_text_layer=扫描件；其余是明确失败。 */
export type PdfTextState = 'ok' | 'no_text_layer' | 'oversized' | 'encrypted' | 'corrupt' | 'error'

/** 索引时被跳过/失败的 PDF，UI 用它解释「为什么搜不到这份」。 */
export interface PdfIndexStateItem {
  path: string
  name: string
  state: PdfTextState
  message: string
}

/** `pdf:search` 的一条命中：文件 + 页码 + 摘要。 */
export interface PdfSearchHit {
  path: string
  name: string
  page: number
  snippet: string
}

/** `pdf:search` 返回：命中、索引概况与无文本层/失败清单。 */
export interface PdfSearchResult {
  query: string
  hits: PdfSearchHit[]
  indexed: number
  scanned: number
  skipped: PdfIndexStateItem[]
}
