export type AppPage =
  | 'dashboard'
  | 'portal'
  | 'portal-system'
  | 'ehall'
  | 'ehall-detail'
  | 'ehall-apply'
  | 'lms'
  | 'timetable'
  | 'cnki'
  | 'campus'
  | 'messages'
  | 'notifications'
  | 'motion'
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
  | 'failed'
  | 'expired'
  | 'skipped'

export interface ReviewPass {
  name: string
  status: 'pending' | 'running' | 'passed' | 'failed'
  note?: string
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
  llbotAutoStart: boolean
  llbotExecutablePath: string
  llbotWebUiUrl: string
  llbotKeepRunningOnExit: boolean
  messageWorkerThreads: number
  messageIncrementalSync: boolean
  captchaBackend: 'auto' | 'cpu' | 'cuda' | 'openvino'
}

export interface LmsSyncResult {
  authenticated: boolean
  courses: LmsCourse[]
  tasks: AssignmentTask[]
  seenTaskIds: string[]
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
