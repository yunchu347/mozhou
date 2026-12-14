import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppResult,
  AppApi,
  ApproveAllResult,
  AutofillResult,
  BackupInfo,
  BridgeHealth,
  CleanupResult,
  CleanupTarget,
  DiagnosticsSnapshot,
  ManualWindowResult,
  RuntimeInfo,
  TaskDetail,
  UpdateInfo,
  UpdateProgress,
  AuditPage,
  AuditLogQuery
} from '../shared/contracts'
import { IPC } from '../shared/contracts'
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
} from '../shared/types'
import type {
  EhallFormSchema,
  EhallSubmitPayload,
  EhallSubmitResult,
  PortalSubmission
} from '../shared/formTypes'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageHistory,
  MessageSearchHit,
  MessageSyncResult,
  MessageThreadView
} from '../shared/messaging'
import type { TimetableSnapshot } from '../shared/timetable'
import type { ExamSnapshot, FeeSnapshot, GradeSnapshot, LoanSnapshot } from '../shared/records'
import type { HardwareInfo, WorkerStats } from '../shared/hardware'
import type { LlbotStatus } from '../shared/llbot'

class IpcError extends Error {
  readonly code: string
  readonly details?: string

  constructor(code: string, message: string, details?: string) {
    super(message)
    this.name = 'IpcError'
    this.code = code
    this.details = details
  }
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  let result: AppResult<T>
  try {
    result = await ipcRenderer.invoke(channel, ...args) as AppResult<T>
  } catch (error) {
    throw new IpcError('IPC_UNAVAILABLE', error instanceof Error ? error.message : String(error))
  }
  if (!result || typeof result !== 'object') {
    throw new IpcError('INVALID_RESPONSE', `IPC ${channel} 返回格式不正确`)
  }
  if (result.ok) return result.value
  throw new IpcError(result.error.code, result.error.message, result.error.details)
}

const api: AppApi = {
  getBootstrap: (): Promise<BootstrapPayload> => invoke(IPC.appBootstrap),
  getRuntimeInfo: (): Promise<RuntimeInfo> => invoke(IPC.appRuntime),
  minimize: (): Promise<void> => invoke(IPC.appMinimize),
  maximize: (): Promise<boolean> => invoke(IPC.appMaximize),
  close: (): Promise<void> => invoke(IPC.appClose),
  isMaximized: (): Promise<boolean> => invoke(IPC.appIsMaximized),
  openPath: (path: string): Promise<string> => invoke(IPC.appOpenPath, path),
  openLogs: (): Promise<string> => invoke(IPC.appOpenLogs),
  checkForUpdates: (): Promise<UpdateInfo> => invoke(IPC.appCheckUpdate),
  downloadUpdate: (): Promise<UpdateProgress> => invoke(IPC.appDownloadUpdate),
  installUpdate: (): Promise<string> => invoke(IPC.appInstallUpdate),
  getUpdateProgress: (): Promise<UpdateProgress | null> => invoke(IPC.appUpdateProgress),
  listAuditLogs: (query: AuditLogQuery): Promise<AuditPage> => invoke(IPC.auditList, query),
  getDiagnostics: (): Promise<DiagnosticsSnapshot> => invoke(IPC.appDiagnostics),
  exportDiagnostics: (): Promise<{ path: string }> => invoke(IPC.appExportDiagnostics),
  cleanup: (target: CleanupTarget): Promise<CleanupResult> => invoke(IPC.appCleanup, target),
  listBackups: (): Promise<BackupInfo[]> => invoke(IPC.backupList),
  createBackup: (): Promise<BackupInfo> => invoke(IPC.backupCreate),
  restoreBackup: (path: string): Promise<boolean> => invoke(IPC.backupRestore, path),

  saveCredential: (input: CredentialInput): Promise<CredentialStatus> => invoke(IPC.credentialsSet, input),
  autofillCredential: (): Promise<AutofillResult> => invoke(IPC.credentialsAutofill),
  getCredentialStatus: (host: string): Promise<CredentialStatus> => invoke(IPC.credentialsStatus, host),
  clearCredential: (host: string): Promise<CredentialStatus> => invoke(IPC.credentialsClear, host),

  syncLms: (options?: { force?: boolean }): Promise<LmsSyncResult> => invoke(IPC.lmsSync, options ?? {}),
  getCourses: (): Promise<LmsCourse[]> => invoke(IPC.lmsCourses),
  getProfile: (): Promise<UserProfile> => invoke(IPC.lmsProfile),
  getTaskDetail: (id: string): Promise<TaskDetail> => invoke(IPC.lmsTaskDetail, id),

  getEhallFormSchema: (serviceId: string, applyUrl: string): Promise<EhallFormSchema> =>
    invoke(IPC.ehallFormSchema, { serviceId, applyUrl }),
  submitEhallForm: (payload: EhallSubmitPayload): Promise<EhallSubmitResult> => invoke(IPC.ehallSubmit, payload),
  listPortalSubmissions: (): Promise<PortalSubmission[]> => invoke(IPC.ehallSubmissions),

  listTasks: (): Promise<AssignmentTask[]> => invoke(IPC.tasksList),
  approveTask: (id: string): Promise<AssignmentTask | null> => invoke(IPC.tasksApprove, id),
  approveAllTasks: (): Promise<ApproveAllResult> => invoke(IPC.tasksApproveAll),
  skipTask: (id: string): Promise<AssignmentTask | null> => invoke(IPC.tasksSkip, id),
  draftTask: (id: string): Promise<AssignmentTask | null> => invoke(IPC.tasksDraft, id),
  saveTaskDraft: (id: string, content: string): Promise<AssignmentTask | null> =>
    invoke(IPC.tasksSaveDraft, { id, content }),
  submitTask: (id: string): Promise<AssignmentTask | null> => invoke(IPC.tasksSubmit, id),
  openManualWindow: (id: string): Promise<ManualWindowResult> => invoke(IPC.tasksOpenWindow, id),

  listNotifications: (): Promise<NotificationItem[]> => invoke(IPC.notificationsList),
  markNotificationRead: (id: string): Promise<NotificationItem[]> => invoke(IPC.notificationsMarkRead, id),
  markAllNotificationsRead: (): Promise<NotificationItem[]> => invoke(IPC.notificationsMarkAllRead),
  listMessages: (): Promise<MessageItem[]> => invoke(IPC.messagesList),
  getBridgeHealth: (): Promise<BridgeHealth> => invoke(IPC.messagesHealth),
  listMessageThreads: (platform?: ChatPlatform, query?: string): Promise<MessageThreadView[]> =>
    invoke(IPC.messagesThreads, { platform, query }),
  getMessageHistory: (threadId: string, limit?: number, before?: string): Promise<MessageHistory | null> =>
    invoke(IPC.messagesHistory, { threadId, limit, before }),
  markMessageThreadRead: (threadId: string): Promise<MessageThreadView | null> =>
    invoke(IPC.messagesMarkRead, { threadId }),
  markAllMessageThreadsRead: (platform?: ChatPlatform): Promise<MessageThreadView[]> =>
    invoke(IPC.messagesMarkAllRead, { platform }),
  setMessageThreadFlags: (threadId: string, flags: { pinned?: boolean; muted?: boolean }): Promise<MessageThreadView | null> =>
    invoke(IPC.messagesSetThreadFlags, { threadId, flags }),
  sendMessage: (threadId: string, text: string, confirmed?: boolean): Promise<ChatMessage> =>
    invoke(IPC.messagesSend, { threadId, text, confirmed }),
  syncMessages: (): Promise<MessageSyncResult> => invoke(IPC.messagesSync),
  getBridgeStatuses: (): Promise<BridgeStatus[]> => invoke(IPC.messagesBridgeStatuses),
  searchMessages: (query: string, options?: { platform?: ChatPlatform; threadId?: string; limit?: number }): Promise<MessageSearchHit[]> =>
    invoke(IPC.messagesSearch, { query, ...options }),

  getTimetable: (): Promise<TimetableSnapshot> => invoke(IPC.jwglTimetable),
  syncTimetable: (): Promise<TimetableSnapshot> => invoke(IPC.jwglSync),

  getGrades: (): Promise<GradeSnapshot> => invoke(IPC.gradesGet),
  syncGrades: (): Promise<GradeSnapshot> => invoke(IPC.gradesSync),
  getExams: (): Promise<ExamSnapshot> => invoke(IPC.examsGet),
  syncExams: (): Promise<ExamSnapshot> => invoke(IPC.examsSync),
  getFees: (): Promise<FeeSnapshot> => invoke(IPC.feesGet),
  syncFees: (): Promise<FeeSnapshot> => invoke(IPC.feesSync),
  getLoans: (): Promise<LoanSnapshot> => invoke(IPC.loansGet),
  syncLoans: (): Promise<LoanSnapshot> => invoke(IPC.loansSync),

  getCampusStatus: (): Promise<CampusStatus> => invoke(IPC.campusStatus),
  probeCampus: (): Promise<CampusStatus> => invoke(IPC.campusProbe),
  reconnectCampus: (): Promise<CampusStatus> => invoke(IPC.campusReconnect),

  getSettings: (): Promise<AppSettings> => invoke(IPC.settingsGet),
  updateSettings: (patch: Partial<AppSettings>): Promise<AppSettings> => invoke(IPC.settingsUpdate, patch),

  captchaStatus: (): Promise<{ available: boolean; message: string; backends: string[] }> => invoke(IPC.captchaStatus),
  solveCaptcha: (imageBase64: string): Promise<CaptchaResult> => invoke(IPC.captchaSolve, imageBase64),

  getLlbotStatus: (): Promise<LlbotStatus> => invoke(IPC.llbotStatus),
  startLlbot: (): Promise<LlbotStatus> => invoke(IPC.llbotStart),
  stopLlbot: (): Promise<LlbotStatus> => invoke(IPC.llbotStop),
  openLlbotWebui: (): Promise<string> => invoke(IPC.llbotOpenWebui),
  getHardwareInfo: (): Promise<HardwareInfo> => invoke(IPC.hardwareInfo),
  getPerformanceStats: (): Promise<WorkerStats> => invoke(IPC.performanceStats),

  listPdfs: (): Promise<PdfListResult> => invoke(IPC.pdfList),
  openPdf: (path: string): Promise<PdfOpenResult> => invoke(IPC.pdfOpen, path),
  pickPdf: (): Promise<PdfOpenResult> => invoke(IPC.pdfPick),
  searchPdfs: (query: string, limit?: number): Promise<PdfSearchResult> =>
    invoke(IPC.pdfSearch, { query, limit }),
  openPdfAt: (path: string, page: number): Promise<PdfOpenResult> => invoke(IPC.pdfOpenAt, { path, page })
}

contextBridge.exposeInMainWorld('mozhou', api)

export type MozhouApi = AppApi
