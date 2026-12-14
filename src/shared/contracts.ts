import type {
  AppSettings,
  AssignmentTask,
  BootstrapPayload,
  CampusStatus,
  CaptchaResult,
  CredentialInput,
  CredentialStatus,
  LmsCourse,
  LmsSyncResult,
  MessageItem,
  NotificationItem,
  PdfListResult,
  PdfOpenResult,
  PdfSearchResult,
  UserProfile
} from './types'
import type {
  EhallFormSchema,
  EhallSubmitPayload,
  EhallSubmitResult,
  PortalSubmission
} from './formTypes'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageHistory,
  MessageSearchHit,
  MessageSyncResult,
  MessageThreadView
} from './messaging'
import type { TimetableSnapshot } from './timetable'
import type { ExamSnapshot, FeeSnapshot, GradeSnapshot, LoanSnapshot } from './records'
import type { HardwareInfo, WorkerStats } from './hardware'
import type { LlbotStatus } from './llbot'

export const IPC = {
  appBootstrap: 'app:bootstrap',
  appRuntime: 'app:runtime',
  appMinimize: 'app:minimize',
  appMaximize: 'app:maximize',
  appClose: 'app:close',
  appIsMaximized: 'app:is-maximized',
  appOpenPath: 'app:open-path',
  appOpenLogs: 'app:open-logs',
  appCheckUpdate: 'app:check-update',
  appDownloadUpdate: 'app:download-update',
  appInstallUpdate: 'app:install-update',
  appUpdateProgress: 'app:update-progress',
  auditList: 'audit:list',
  appDiagnostics: 'app:diagnostics',
  appExportDiagnostics: 'app:export-diagnostics',
  appCleanup: 'app:cleanup',
  backupList: 'backup:list',
  backupCreate: 'backup:create',
  backupRestore: 'backup:restore',

  credentialsStatus: 'credentials:status',
  credentialsAutofill: 'credentials:autofill',
  credentialsSet: 'credentials:set',
  credentialsClear: 'credentials:clear',

  lmsSync: 'lms:sync',
  lmsCourses: 'lms:courses',
  lmsProfile: 'lms:profile',
  lmsTaskDetail: 'lms:task-detail',

  ehallFormSchema: 'ehall:form-schema',
  ehallSubmit: 'ehall:submit',
  ehallSubmissions: 'ehall:submissions',

  tasksList: 'tasks:list',
  tasksApprove: 'tasks:approve',
  tasksApproveAll: 'tasks:approve-all',
  tasksSkip: 'tasks:skip',
  tasksDraft: 'tasks:draft',
  tasksSaveDraft: 'tasks:save-draft',
  tasksSubmit: 'tasks:submit',
  tasksOpenWindow: 'tasks:open-window',

  notificationsList: 'notifications:list',
  notificationsMarkRead: 'notifications:mark-read',
  notificationsMarkAllRead: 'notifications:mark-all-read',

  messagesList: 'messages:list',
  messagesHealth: 'messages:health',
  messagesThreads: 'messages:threads',
  messagesHistory: 'messages:history',
  messagesMarkRead: 'messages:mark-read',
  messagesMarkAllRead: 'messages:mark-all-read',
  messagesSetThreadFlags: 'messages:set-thread-flags',
  messagesSend: 'messages:send',
  messagesSync: 'messages:sync',
  messagesBridgeStatuses: 'messages:bridge-statuses',
  messagesSearch: 'messages:search',

  jwglTimetable: 'jwgl:timetable',
  jwglSync: 'jwgl:sync',

  gradesGet: 'grades:get',
  gradesSync: 'grades:sync',
  examsGet: 'exams:get',
  examsSync: 'exams:sync',
  feesGet: 'fees:get',
  feesSync: 'fees:sync',
  loansGet: 'loans:get',
  loansSync: 'loans:sync',

  campusStatus: 'campus:status',
  campusProbe: 'campus:probe',
  campusReconnect: 'campus:reconnect',

  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',

  captchaStatus: 'captcha:status',
  captchaSolve: 'captcha:solve',

  llbotStatus: 'llbot:status',
  llbotStart: 'llbot:start',
  llbotStop: 'llbot:stop',
  llbotOpenWebui: 'llbot:open-webui',
  hardwareInfo: 'hardware:info',
  performanceStats: 'performance:stats',

  pdfList: 'pdf:list',
  pdfOpen: 'pdf:open',
  pdfPick: 'pdf:pick',
  pdfSearch: 'pdf:search',
  pdfOpenAt: 'pdf:openAt'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

export type AppErrorCode =
  | 'VALIDATION_FAILED'
  | 'AUTH_REQUIRED'
  | 'NETWORK_TIMEOUT'
  | 'SIDECAR_MISSING'
  | 'NOT_CONFIGURED'
  | 'NOT_FOUND'
  | 'CONFIRM_REQUIRED'
  | 'FORM_SCHEMA_FAILED'
  | 'SUBMIT_FAILED'
  | 'SUBMIT_UNKNOWN'
  | 'INTERNAL_ERROR'

export interface AppError {
  code: AppErrorCode
  message: string
  details?: string
}

export interface AutofillResult {
  filled: boolean
  reason: string
}

export interface BackupInfo {
  path: string
  name: string
  size: number
  createdAt: string
}

export type CleanupTarget = 'webview-cache' | 'old-backups'

export interface CleanupResult {
  target: CleanupTarget
  removed: number
  freedBytes: number
  message: string
}

export interface DiagnosticsAuditStats {
  total: number
  heartbeats: number
  heartbeatRatio: number
}

export interface DiagnosticsDiskUsage {
  databaseBytes: number
  walBytes: number
  logBytes: number
  backupBytes: number
  webviewCacheBytes: number
  totalBytes: number
}

export interface DiagnosticsBridgeCursor {
  platform: ChatPlatform
  threads: number
  lastSyncAt?: string
}

export interface DiagnosticsSnapshot {
  version: string
  platform: string
  arch: string
  electron: string
  chrome: string
  node: string
  userDataPath: string
  databaseBytes: number
  walBytes: number
  logBytes: number
  uptimeSec: number
  memoryRss: number
  worker: WorkerStats
  llbot: LlbotStatus
  hardware: HardwareInfo
  backups: { count: number; bytes: number }
  audit: DiagnosticsAuditStats
  disk: DiagnosticsDiskUsage
  bridgeCursors: DiagnosticsBridgeCursor[]
}

export type AppResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AppError }

export interface RuntimeInfo {
  version: string
  buildDate: string
  platform: string
  userDataPath: string
  logsPath: string
  execPath: string
  sidecars: {
    captcha: boolean
    campus: boolean
  }
  hardware?: HardwareInfo
}

export interface TaskDetail {
  task: AssignmentTask
  lmsUrl: string
  instructions?: string
}

/** 一键确认的结果：approved 是本次真正确认的任务，skipped 是仍留在 awaiting-review（未全过审或状态不符）的数量。 */
export interface ApproveAllResult {
  approved: AssignmentTask[]
  skipped: number
}

/** 人工提交窗口的结果：只表示窗口是否打开、草稿是否填入，绝不代表已经提交。 */
export interface ManualWindowResult {
  opened: boolean
  filled: boolean
  message: string
}

export interface BridgeHealth {
  ok: boolean
  url: string
  message: string
  checkedAt: string
}

export interface UpdateInfo {
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'error'
  message: string
  version?: string
  checkedAt: string
  releaseUrl?: string
  releaseNotes?: string
  installerName?: string
}

export interface AuditLogEntry {
  id: string
  action: string
  target: string
  detail: string
  createdAt: string
}

export interface AuditLogQuery {
  limit?: number
  offset?: number
  /** 动作前缀过滤，如 "task."；显式匹配心跳前缀时会返回心跳记录。 */
  actionPrefix?: string
  /** 动作精确过滤，如 "campus.status"。 */
  action?: string
  /** 默认 true；传 false 表示列表包含 campus.status 心跳记录。 */
  excludeHeartbeats?: boolean
}

export interface AuditPage {
  items: AuditLogEntry[]
  total: number
}

export interface UpdateProgress {
  phase: 'downloading' | 'verifying' | 'ready'
  received: number
  total: number
  path?: string
}

export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

/**
 * The renderer-facing API. Every method is implemented in preload and backed
 * by a validated main-process handler. Keep this interface as the single
 * source of truth for the bridge.
 */
export interface AppApi {
  getBootstrap: () => Promise<BootstrapPayload>
  getRuntimeInfo: () => Promise<RuntimeInfo>
  minimize: () => Promise<void>
  maximize: () => Promise<boolean>
  close: () => Promise<void>
  isMaximized: () => Promise<boolean>
  openPath: (path: string) => Promise<string>
  openLogs: () => Promise<string>
  checkForUpdates: () => Promise<UpdateInfo>
  downloadUpdate: () => Promise<UpdateProgress>
  installUpdate: () => Promise<string>
  getUpdateProgress: () => Promise<UpdateProgress | null>
  listAuditLogs: (query: AuditLogQuery) => Promise<AuditPage>
  getDiagnostics: () => Promise<DiagnosticsSnapshot>
  exportDiagnostics: () => Promise<{ path: string }>
  cleanup: (target: CleanupTarget) => Promise<CleanupResult>
  listBackups: () => Promise<BackupInfo[]>
  createBackup: () => Promise<BackupInfo>
  restoreBackup: (path: string) => Promise<boolean>

  saveCredential: (input: CredentialInput) => Promise<CredentialStatus>
  autofillCredential: () => Promise<AutofillResult>
  getCredentialStatus: (host: string) => Promise<CredentialStatus>
  clearCredential: (host: string) => Promise<CredentialStatus>

  syncLms: (options?: { force?: boolean }) => Promise<LmsSyncResult>
  getCourses: () => Promise<LmsCourse[]>
  getProfile: () => Promise<UserProfile>
  getTaskDetail: (id: string) => Promise<TaskDetail>

  getEhallFormSchema: (serviceId: string, applyUrl: string) => Promise<EhallFormSchema>
  submitEhallForm: (payload: EhallSubmitPayload) => Promise<EhallSubmitResult>
  listPortalSubmissions: () => Promise<PortalSubmission[]>

  listTasks: () => Promise<AssignmentTask[]>
  approveTask: (id: string) => Promise<AssignmentTask | null>
  approveAllTasks: () => Promise<ApproveAllResult>
  skipTask: (id: string) => Promise<AssignmentTask | null>
  draftTask: (id: string) => Promise<AssignmentTask | null>
  saveTaskDraft: (id: string, content: string) => Promise<AssignmentTask | null>
  submitTask: (id: string) => Promise<AssignmentTask | null>
  openManualWindow: (id: string) => Promise<ManualWindowResult>

  listNotifications: () => Promise<NotificationItem[]>
  markNotificationRead: (id: string) => Promise<NotificationItem[]>
  markAllNotificationsRead: () => Promise<NotificationItem[]>
  listMessages: () => Promise<MessageItem[]>
  getBridgeHealth: () => Promise<BridgeHealth>
  listMessageThreads: (platform?: ChatPlatform, query?: string) => Promise<MessageThreadView[]>
  getMessageHistory: (threadId: string, limit?: number, before?: string) => Promise<MessageHistory | null>
  markMessageThreadRead: (threadId: string) => Promise<MessageThreadView | null>
  markAllMessageThreadsRead: (platform?: ChatPlatform) => Promise<MessageThreadView[]>
  setMessageThreadFlags: (threadId: string, flags: { pinned?: boolean; muted?: boolean }) => Promise<MessageThreadView | null>
  sendMessage: (threadId: string, text: string, confirmed?: boolean) => Promise<ChatMessage>
  syncMessages: () => Promise<MessageSyncResult>
  getBridgeStatuses: () => Promise<BridgeStatus[]>
  searchMessages: (query: string, options?: { platform?: ChatPlatform; threadId?: string; limit?: number }) => Promise<MessageSearchHit[]>

  getTimetable: () => Promise<TimetableSnapshot>
  syncTimetable: () => Promise<TimetableSnapshot>

  getGrades: () => Promise<GradeSnapshot>
  syncGrades: () => Promise<GradeSnapshot>
  getExams: () => Promise<ExamSnapshot>
  syncExams: () => Promise<ExamSnapshot>
  getFees: () => Promise<FeeSnapshot>
  syncFees: () => Promise<FeeSnapshot>
  getLoans: () => Promise<LoanSnapshot>
  syncLoans: () => Promise<LoanSnapshot>

  getCampusStatus: () => Promise<CampusStatus>
  probeCampus: () => Promise<CampusStatus>
  reconnectCampus: () => Promise<CampusStatus>

  getSettings: () => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>

  captchaStatus: () => Promise<{ available: boolean; message: string; backends: string[] }>
  solveCaptcha: (imageBase64: string) => Promise<CaptchaResult>

  getLlbotStatus: () => Promise<LlbotStatus>
  startLlbot: () => Promise<LlbotStatus>
  stopLlbot: () => Promise<LlbotStatus>
  openLlbotWebui: () => Promise<string>
  getHardwareInfo: () => Promise<HardwareInfo>
  getPerformanceStats: () => Promise<WorkerStats>

  listPdfs: () => Promise<PdfListResult>
  openPdf: (path: string) => Promise<PdfOpenResult>
  pickPdf: () => Promise<PdfOpenResult>
  searchPdfs: (query: string, limit?: number) => Promise<PdfSearchResult>
  openPdfAt: (path: string, page: number) => Promise<PdfOpenResult>
}
