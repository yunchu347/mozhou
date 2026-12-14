import { app, BrowserWindow, ipcMain, screen, session, shell, type Session, type WebContents } from 'electron'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IPC } from '../shared/contracts'
import type { AutofillResult, RuntimeInfo, WindowState } from '../shared/contracts'
import type { AppSettings } from '../shared/types'
import { fillLoginScript, hasLoginFormScript } from '../shared/loginScripts'
import { registerHandler } from './ipc/register'
import {
  isAllowedCredentialUrl,
  isAllowedDownloadName,
  isAllowedDownloadSource,
  isAllowedWebviewUrl,
  isBlockedOpenExtension,
  isOversizedDownload,
  isSafeExternalUrl,
  sanitizeDownloadName
} from './security'
import {
  asBase64Image,
  asHost,
  asId,
  asString,
  noInput,
  validateCredentialInput,
  validateEhallFormRequest,
  validateEhallSubmitPayload,
  validateCleanupTarget,
  validateHistoryQuery,
  validatePdfOpenAt,
  validatePdfPath,
  validatePdfSearch,
  validatePlatformOnly,
  validateSearchQuery,
  validateSendMessage,
  validateSettingsPatch,
  validateThreadFlags,
  validateThreadId,
  validateThreadsQuery
} from './ipc/validators'
import { Store } from './services/database'
import { CredentialVault } from './services/credentials'
import { Notifier } from './services/notifier'
import { CaptchaService } from './services/captcha'
import { LmsService } from './services/lms'
import { CampusService } from './services/campus'
import { TaskEngine } from './services/taskEngine'
import { SessionKeeper } from './services/sessionKeeper'
import { MessageService } from './services/messages'
import { UpdateService } from './services/update'
import { EhallFormService } from './services/ehallForm'
import { JwglService } from './services/jwgl'
import { EamsRecordsService } from './services/eamsRecords'
import { FeeService } from './services/fees'
import { LibraryService } from './services/library'
import { TrayService } from './services/tray'
import { HardwareService } from './services/hardware'
import { LlbotSupervisor } from './services/llbot'
import { BackupService } from './services/backup'
import { disposePdf, listPdfs, openPdf, pickPdf } from './services/pdf'
import { PdfTextService } from './services/pdfText'
import { ensureLogsDir, getLogsPath, logError, logInfo, logWarn, redact } from './services/logger'
import { MozhouError } from './services/errors'

declare const __MOZHOU_BUILD_DATE__: string

HardwareService.applyGpuSwitches()

// Isolated profile for local smoke tests; ignored in a packaged build so an
// environment variable cannot redirect the encrypted vault to another folder.
if (process.env.MOZHOU_USER_DATA && !app.isPackaged) {
  app.setPath('userData', resolve(process.env.MOZHOU_USER_DATA))
}

const gotLock = app.requestSingleInstanceLock()

let mainWindow: BrowserWindow | null = null
let store: Store
let vault: CredentialVault
let notifier: Notifier
let captcha: CaptchaService
let lms: LmsService
let campus: CampusService
let taskEngine: TaskEngine
let sessionKeeper: SessionKeeper
let messages: MessageService
let updates: UpdateService
let ehallForm: EhallFormService
let jwgl: JwglService
let eamsRecords: EamsRecordsService
let fees: FeeService
let library: LibraryService
let trayService: TrayService
let hardware: HardwareService
let llbot: LlbotSupervisor
let pdfText: PdfTextService
let backups: BackupService
let isQuitting = false
let activeWebContents: WebContents | null = null

if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })
}

function buildUserProfile() {
  return lms.getProfile()
}

async function bootstrap() {
  const profile = buildUserProfile()
  return {
    version: app.getVersion(),
    user: profile,
    profile,
    credential: vault.status('ahmu'),
    courses: lms.getCourses(),
    tasks: store.listTasks(),
    notifications: store.listNotifications(),
    messages: store.listMessages(),
    campus: campus.status(),
    settings: store.getSettings()
  }
}

function runtimeInfo(): RuntimeInfo {
  return {
    version: app.getVersion(),
    buildDate: typeof __MOZHOU_BUILD_DATE__ === 'string' ? __MOZHOU_BUILD_DATE__ : new Date().toISOString(),
    platform: process.platform,
    userDataPath: app.getPath('userData'),
    logsPath: getLogsPath(),
    execPath: process.execPath,
    sidecars: {
      captcha: captcha.status().available,
      campus: existsSync(join(process.resourcesPath, 'sidecars', 'campus', 'campus_login.exe')) ||
        existsSync(join(process.cwd(), 'sidecars', 'campus', 'campus_login.exe'))
    }
  }
}

function lmsTaskUrl(task: { courseId: number; activityId: number }): string {
  return `https://lms.ahmu.edu.cn/course/${task.courseId}/activity/${task.activityId}`
}

function saveWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const bounds = mainWindow.getBounds()
  const state: WindowState = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    maximized: mainWindow.isMaximized()
  }
  store.saveWindowState(state)
}

function applyLoginItemSettings(settings: AppSettings): void {
  if (!app.isPackaged) return
  try {
    app.setLoginItemSettings({
      openAtLogin: settings.launchAtLogin,
      path: process.execPath,
      args: ['--hidden']
    })
  } catch (error) {
    logWarn('app', '设置开机启动失败', error)
  }
}

/**
 * 主窗口只允许两个入口：打包后的 renderer file:// 入口，以及开发时的
 * ELECTRON_RENDERER_URL 同源页面。任何页面内跳转/重定向到其他地方都拦截。
 */
function isAllowedMainWindowUrl(raw: string, devUrl: string | undefined, entryFile: string): boolean {
  try {
    const url = new URL(raw)
    if (devUrl) {
      const dev = new URL(devUrl)
      if (url.protocol === dev.protocol && url.host === dev.host && url.pathname.startsWith(dev.pathname)) {
        return true
      }
    }
    if (url.protocol === 'file:') {
      return resolve(fileURLToPath(url)) === resolve(entryFile)
    }
  } catch {
    return false
  }
  return false
}

/**
 * 一次性迁移：旧版本的 llmApiKey 存在 settings 明文里。只有写入凭据库并
 * 回读一致后才删除旧行；任何一步失败都保留原值并记录日志，绝不丢 Key。
 */
function migrateLegacyLlmApiKey(): void {
  const legacy = store.getRawSetting('llmApiKey')
  if (legacy === null) return
  if (!legacy.trim()) {
    store.deleteSetting('llmApiKey')
    return
  }
  try {
    vault.set('llm', 'api-key', legacy)
    const readBack = vault.get('llm')?.password
    if (readBack !== legacy) throw new Error('凭据库回读值与旧设置不一致')
    store.deleteSetting('llmApiKey')
    logInfo('security', '模型 API Key 已迁入加密凭据库')
  } catch (error) {
    logWarn('security', '模型 API Key 迁移失败，保留旧设置值', error)
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function uniqueDownloadPath(dir: string, name: string): string {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  let candidate = join(dir, name)
  let index = 1
  while (existsSync(candidate)) {
    candidate = join(dir, `${stem}-${index}${ext}`)
    index += 1
    if (index > 200) break
  }
  return candidate
}

function configureSessionSecurity(): void {
  const harden = (ses: Session, options: { allowClipboard: boolean; restrictDownloadSource: boolean }): void => {
    ses.setPermissionRequestHandler((_contents, permission, callback) => {
      callback(options.allowClipboard && permission === 'clipboard-read')
    })
    ses.setPermissionCheckHandler((_contents, permission) => options.allowClipboard && permission === 'clipboard-read')
    ses.on('will-download', (event, item) => {
      const name = sanitizeDownloadName(item.getFilename())
      if (!isAllowedDownloadName(name)) {
        event.preventDefault()
        logWarn('security', '已拦截不允许的下载文件', { name })
        return
      }
      if (options.restrictDownloadSource && !isAllowedDownloadSource(item.getURL())) {
        event.preventDefault()
        logWarn('security', '已拦截非学校域名的下载', { name, url: item.getURL() })
        return
      }
      if (isOversizedDownload(item.getTotalBytes())) {
        event.preventDefault()
        logWarn('security', '已拦截超大下载', { name, bytes: item.getTotalBytes() })
        return
      }
      const dir = join(app.getPath('downloads'), 'Mozhou')
      mkdirSync(dir, { recursive: true })
      item.setSavePath(uniqueDownloadPath(dir, name))
    })
  }
  // The default session carries the app's own renderer (clipboard read is used
  // by the command palette). The webview partition only hosts school pages, so
  // it gets no privileged permissions and only school-domain downloads.
  harden(session.defaultSession, { allowClipboard: true, restrictDownloadSource: false })
  harden(session.fromPartition('persist:mozhou'), { allowClipboard: false, restrictDownloadSource: true })
}

function createWindow(): void {
  const saved = store.getWindowState()
  const settings = store.getSettings()
  const display = screen.getPrimaryDisplay().workArea
  const width = Math.min(Math.max(saved.width, 1080), display.width)
  const height = Math.min(Math.max(saved.height, 700), display.height)
  const x = saved.x === undefined ? undefined : Math.min(Math.max(saved.x, display.x), display.x + display.width - width)
  const y = saved.y === undefined ? undefined : Math.min(Math.max(saved.y, display.y), display.y + display.height - height)

  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    frame: false,
    icon: join(__dirname, '../../resources/icon.ico'),
    backgroundColor: '#0E100F',
    backgroundMaterial: 'mica',
    titleBarStyle: 'hidden',
    titleBarOverlay: false,
    trafficLightPosition: { x: 16, y: 14 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true
    }
  })

  if (saved.maximized) mainWindow.maximize()
  const startHidden = process.argv.includes('--hidden') || settings.startMinimized
  mainWindow.once('ready-to-show', () => {
    if (!startHidden) mainWindow?.show()
  })

  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (!isAllowedWebviewUrl(params.src)) {
      event.preventDefault()
      return
    }
    // 校内页面必须落在固定持久化分区，否则会话隔离与下载策略都会失效。
    if (params.partition !== 'persist:mozhou') {
      event.preventDefault()
      logWarn('security', '已拦截未授权分区的 WebView', { partition: params.partition })
      return
    }
    delete webPreferences.preload
    webPreferences.partition = 'persist:mozhou'
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
  })

  mainWindow.webContents.on('did-attach-webview', (_event, contents) => {
    activeWebContents = contents
    const blockUntrustedNavigation = (event: Electron.Event, url: string): void => {
      if (isAllowedWebviewUrl(url)) return
      event.preventDefault()
      logWarn('security', '已拦截 WebView 越权跳转', { url })
    }
    contents.on('will-navigate', blockUntrustedNavigation)
    contents.on('will-redirect', blockUntrustedNavigation)
    // Electron 45：will-navigate 只管主框架，iframe 子框架必须用 will-frame-navigate 再拦一层。
    contents.on('will-frame-navigate', (details) => {
      if (details.url === 'about:blank' || details.url === 'about:srcdoc') return
      if (isAllowedWebviewUrl(details.url)) return
      details.preventDefault()
      logWarn('security', '已拦截 WebView 子框架越权跳转', { url: details.url })
    })
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedWebviewUrl(url)) void contents.loadURL(url)
      else logWarn('security', '已拦截 WebView 弹窗', { url })
      return { action: 'deny' }
    })
    contents.on('destroyed', () => {
      if (activeWebContents === contents) activeWebContents = null
    })
  })

  mainWindow.on('close', (event) => {
    saveWindowState()
    if (!isQuitting && trayService?.shouldCloseToTray()) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  const rendererEntry = join(__dirname, '../renderer/index.html')
  const guardMainNavigation = (event: Electron.Event, url: string): void => {
    if (isAllowedMainWindowUrl(url, rendererUrl, rendererEntry)) return
    event.preventDefault()
    logWarn('security', '已拦截主窗口越权跳转', { url })
  }
  mainWindow.webContents.on('will-navigate', guardMainNavigation)
  mainWindow.webContents.on('will-redirect', guardMainNavigation)
  mainWindow.webContents.on('will-frame-navigate', (details) => {
    if (details.url === 'about:blank' || details.url === 'about:srcdoc') return
    if (isAllowedMainWindowUrl(details.url, rendererUrl, rendererEntry)) return
    details.preventDefault()
    logWarn('security', '已拦截主窗口子框架越权跳转', { url: details.url })
  })
  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl)
  } else {
    void mainWindow.loadFile(rendererEntry)
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function assertAllowedPath(target: string): string {
  const normalized = resolve(target)
  if (isBlockedOpenExtension(normalized)) {
    throw new MozhouError('VALIDATION_FAILED', '出于安全考虑，不能从应用内直接打开可执行文件', target)
  }
  const roots = [
    resolve(app.getPath('userData')),
    resolve(getLogsPath()),
    resolve(process.resourcesPath),
    resolve(app.getAppPath())
  ]
  const allowed = roots.some((root) => normalized === root || normalized.startsWith(`${root}${sep}`))
  if (!allowed) throw new MozhouError('VALIDATION_FAILED', '路径不在应用允许的目录内', target)
  return normalized
}

async function buildDiagnostics(): Promise<Record<string, unknown>> {
  const dataDir = join(app.getPath('userData'), 'data')
  const db = join(dataDir, 'mozhou.db')
  const wal = join(dataDir, 'mozhou.db-wal')
  const logs = getLogsPath()
  const logBytes = existsSync(logs)
    ? readdirSync(logs).reduce((sum, name) => {
        try {
          return sum + statSync(join(logs, name)).size
        } catch {
          return sum
        }
      }, 0)
    : 0
  const memory = process.memoryUsage()
  const llbotStatus = llbot.status()
  const hardwareInfo = await hardware.detect()
  const backupList = (() => {
    try {
      return backups.list()
    } catch {
      return []
    }
  })()
  const backupBytes = backupList.reduce((sum, backup) => sum + backup.size, 0)
  const auditTotal = store.countAuditLogs({ excludeHeartbeats: false })
  const auditVisible = store.countAuditLogs({ excludeHeartbeats: true })
  const heartbeatRows = Math.max(0, auditTotal - auditVisible)
  let webviewCacheBytes = 0
  try {
    webviewCacheBytes = await session.fromPartition('persist:mozhou').getCacheSize()
  } catch {
    // A locked cache must not break the health snapshot.
  }
  const databaseBytes = existsSync(db) ? statSync(db).size : 0
  const walBytes = existsSync(wal) ? statSync(wal).size : 0
  // IPC uses structured clone, so strip anything non-cloneable (functions,
  // class instances, undefined-valued keys) down to plain JSON.
  return JSON.parse(JSON.stringify({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    userDataPath: app.getPath('userData'),
    databaseBytes,
    walBytes,
    logBytes,
    uptimeSec: Math.round(process.uptime()),
    memoryRss: memory.rss,
    worker: messages.workerStats(),
    llbot: llbotStatus,
    hardware: hardwareInfo,
    backups: { count: backupList.length, bytes: backupBytes },
    audit: {
      total: auditTotal,
      heartbeats: heartbeatRows,
      heartbeatRatio: auditTotal > 0 ? heartbeatRows / auditTotal : 0
    },
    disk: {
      databaseBytes,
      walBytes,
      logBytes,
      backupBytes,
      webviewCacheBytes,
      totalBytes: databaseBytes + walBytes + logBytes + backupBytes + webviewCacheBytes
    },
    bridgeCursors: store.getMessageSyncSummary()
  }))
}

/** 日志尾部整段过一遍脱敏，诊断包里不留凭据。 */
function redactedLogTail(lines = 300): string {
  const file = join(getLogsPath(), 'main.log')
  if (!existsSync(file)) return ''
  try {
    const text = readFileSync(file, 'utf8')
    return redact(text.split(/\r?\n/).slice(-lines).join('\n'))
  } catch {
    return ''
  }
}

/** 诊断包只写 userData/diagnostics，不含数据库内容，可直接发给别人排查。 */
function writeDiagnosticsBundle(reason: string, snapshot: Record<string, unknown>): string {
  const dir = join(app.getPath('userData'), 'diagnostics')
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = join(dir, `mozhou-diagnostics-${stamp}.json`)
  const payload = {
    generatedAt: new Date().toISOString(),
    reason,
    snapshot,
    logTail: redactedLogTail()
  }
  writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8')
  return file
}

function registerIpc(): void {
  registerHandler(IPC.appBootstrap, noInput, () => bootstrap(), { timeoutMs: 8_000 })
  registerHandler(IPC.appRuntime, noInput, () => runtimeInfo())
  registerHandler(IPC.appMinimize, noInput, () => mainWindow?.minimize())
  registerHandler(IPC.appMaximize, noInput, () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })
  registerHandler(IPC.appClose, noInput, () => mainWindow?.close())
  registerHandler(IPC.appIsMaximized, noInput, () => mainWindow?.isMaximized() ?? false)
  registerHandler(IPC.appOpenPath, (raw) => asString(raw, '路径', { min: 1, max: 1024 }), (path) => shell.openPath(assertAllowedPath(path)))
  registerHandler(IPC.appOpenLogs, noInput, async () => {
    ensureLogsDir()
    const error = await shell.openPath(getLogsPath())
    if (error) throw new MozhouError('INTERNAL_ERROR', error)
    return getLogsPath()
  })
  registerHandler(IPC.appCheckUpdate, noInput, () => updates.check(), { timeoutMs: 20_000 })
  registerHandler(IPC.appDownloadUpdate, noInput, () => updates.download(), { timeoutMs: 900_000 })
  registerHandler(IPC.appInstallUpdate, noInput, () => updates.install(), { timeoutMs: 20_000 })
  registerHandler(IPC.appUpdateProgress, noInput, () => updates.getProgress() ?? null)
  registerHandler(
    IPC.auditList,
    (raw) => {
      const input = (raw ?? {}) as Record<string, unknown>
      const limit = Math.min(Math.max(1, Number(input.limit) || 100), 500)
      const offset = Math.max(0, Number(input.offset) || 0)
      const actionPrefix = String(input.actionPrefix ?? '').slice(0, 80)
      const action = String(input.action ?? '').slice(0, 120)
      const excludeHeartbeats = input.excludeHeartbeats !== false
      return { limit, offset, actionPrefix, action: action || undefined, excludeHeartbeats }
    },
    (query) => ({ items: store.listAuditLogs(query), total: store.countAuditLogs(query) })
  )
  registerHandler(IPC.backupList, noInput, () => backups.list())
  registerHandler(IPC.backupCreate, noInput, () => {
    const info = backups.create()
    backups.prune()
    return info
  }, { timeoutMs: 60_000 })
  registerHandler(IPC.backupRestore, (raw) => asString(raw, '备份路径', { min: 1, max: 2_000 }), async (path) => {
    try {
      await backups.restore(path)
    } catch (error) {
      // restore() 会尽力回滚并 reopen；如果仍处于关闭状态，只能重启进程，
      // 不能让应用留在 store closed 的坏状态里。
      logWarn('backup', '恢复备份失败', error)
      if (!store.isOpen()) {
        setTimeout(() => {
          app.relaunch()
          app.exit(1)
        }, 400)
      }
      throw error
    }
    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 400)
    return true
  }, { timeoutMs: 60_000 })
  registerHandler(IPC.appDiagnostics, noInput, () => buildDiagnostics(), { timeoutMs: 15_000 })
  registerHandler(IPC.appExportDiagnostics, noInput, async () => {
    const snapshot = await buildDiagnostics()
    const path = writeDiagnosticsBundle('manual', snapshot)
    store.audit('diagnostics.export', path, '导出诊断包')
    return { path }
  }, { timeoutMs: 20_000 })
  registerHandler(IPC.appCleanup, validateCleanupTarget, async (target) => {
    if (target === 'webview-cache') {
      const ses = session.fromPartition('persist:mozhou')
      const cacheBytes = await ses.getCacheSize().catch(() => 0)
      await ses.clearCache()
      store.audit('app.cleanup', target, `清理 WebView 缓存，释放 ${cacheBytes} 字节`)
      return { target, removed: cacheBytes > 0 ? 1 : 0, freedBytes: cacheBytes, message: 'WebView 缓存已清理，登录状态不受影响' }
    }
    const before = backups.list()
    const beforeBytes = before.reduce((sum, backup) => sum + backup.size, 0)
    backups.prune(3)
    const after = backups.list()
    const afterBytes = after.reduce((sum, backup) => sum + backup.size, 0)
    const removed = Math.max(0, before.length - after.length)
    const freedBytes = Math.max(0, beforeBytes - afterBytes)
    store.audit('app.cleanup', target, `清理旧备份 ${removed} 份，释放 ${freedBytes} 字节`)
    return {
      target,
      removed,
      freedBytes,
      message: removed > 0 ? `已清理 ${removed} 份旧备份` : '没有可清理的旧备份'
    }
  }, { timeoutMs: 30_000 })

  registerHandler(IPC.credentialsStatus, asHost, (host) => vault.status(host))
  registerHandler(IPC.credentialsAutofill, noInput, async (): Promise<AutofillResult> => {
    const contents = activeWebContents
    if (!contents || contents.isDestroyed()) return { filled: false, reason: '没有可填充的网页' }
    const url = contents.getURL()
    if (!isAllowedCredentialUrl(url)) {
      logWarn('security', '已拒绝向非 AHMU 页面填充凭据', { url })
      return { filled: false, reason: '当前页面不是学校登录页，已拒绝填充' }
    }
    const credential = vault.get('ahmu')
    if (!credential) return { filled: false, reason: '尚未保存统一身份认证账号' }
    try {
      const hasForm = await contents.executeJavaScript(hasLoginFormScript(), true) as boolean
      if (!hasForm) return { filled: false, reason: '当前页面没有登录表单' }
      const filled = await contents.executeJavaScript(
        fillLoginScript(credential.username, credential.password),
        true
      ) as boolean
      return filled
        ? { filled: true, reason: '已填充学校登录表单' }
        : { filled: false, reason: '页面表单结构不匹配，未填充' }
    } catch (error) {
      return { filled: false, reason: error instanceof Error ? error.message : '填充登录表单失败' }
    }
  })
  registerHandler(IPC.credentialsSet, validateCredentialInput, (input) => {
    const status = vault.set(input.host, input.username, input.password)
    store.audit('credentials.save', input.host, '凭据已写入 Windows 加密库')
    return status
  })
  registerHandler(IPC.credentialsClear, asHost, (host) => {
    const status = vault.clear(host)
    store.audit('credentials.clear', host, '凭据已清除')
    return status
  })

  registerHandler(IPC.lmsSync, (raw) => {
    // A manual sync from the UI must bypass the 5-minute activity cache so a
    // freshly submitted assignment is not reported as still pending.
    const input = raw as { force?: unknown } | undefined
    return { force: Boolean(input && typeof input === 'object' && input.force === true) }
  }, async ({ force }) => {
    const result = await lms.sync({ force })
    if (result.authenticated) taskEngine.applySync(result)
    return result
  }, { timeoutMs: 60_000 })
  registerHandler(IPC.lmsCourses, noInput, () => lms.getCourses())
  registerHandler(IPC.lmsProfile, noInput, () => lms.getProfile())
  registerHandler(IPC.lmsTaskDetail, asId, (id) => {
    const task = store.listTasks().find((item) => item.id === id)
    if (!task) throw new MozhouError('NOT_FOUND', '未找到该任务')
    return { task, lmsUrl: lmsTaskUrl(task) }
  })

  registerHandler(
    IPC.ehallFormSchema,
    validateEhallFormRequest,
    ({ serviceId, applyUrl }) => ehallForm.getSchema(serviceId, applyUrl),
    { timeoutMs: 35_000 }
  )
  registerHandler(
    IPC.ehallSubmit,
    validateEhallSubmitPayload,
    (payload) => ehallForm.submit(payload),
    { timeoutMs: 55_000 }
  )
  registerHandler(IPC.ehallSubmissions, noInput, () => ehallForm.getSubmissions())

  registerHandler(IPC.tasksList, noInput, () => store.listTasks())
  registerHandler(IPC.tasksApprove, asId, (id) => taskEngine.approve(id))
  registerHandler(IPC.tasksApproveAll, noInput, () => taskEngine.approveAll())
  registerHandler(IPC.tasksSkip, asId, (id) => taskEngine.skip(id))
  registerHandler(IPC.tasksDraft, asId, (id) => taskEngine.draftTask(id), { timeoutMs: 180_000 })
  registerHandler(
    IPC.tasksSaveDraft,
    (raw) => {
      const input = raw as { id?: unknown; content?: unknown }
      const id = asString(input?.id, '任务 ID', { min: 1, max: 200 })
      const content = asString(input?.content, '草稿正文', { min: 1, max: 60_000 })
      return { id, content }
    },
    (input) => taskEngine.saveDraft(input.id, input.content)
  )
  registerHandler(IPC.tasksSubmit, asId, (id) => taskEngine.submit(id), { timeoutMs: 180_000 })
  registerHandler(IPC.tasksOpenWindow, asId, (id) => taskEngine.openManualWindow(id), { timeoutMs: 60_000 })

  registerHandler(IPC.notificationsList, noInput, () => store.listNotifications())
  registerHandler(IPC.notificationsMarkRead, asId, (id) => {
    store.markNotificationRead(id)
    return store.listNotifications()
  })
  registerHandler(IPC.notificationsMarkAllRead, noInput, () => {
    store.markAllNotificationsRead()
    return store.listNotifications()
  })
  registerHandler(IPC.messagesList, noInput, () => store.listMessages())
  registerHandler(IPC.messagesHealth, noInput, async () => {
    const statuses = await messages.getStatuses()
    const qq = statuses.find((status) => status.platform === 'qq')
    return {
      ok: Boolean(qq?.online),
      url: store.getSettings().qqBridgeUrl,
      message: qq?.message ?? 'QQ 桥接未配置',
      checkedAt: new Date().toISOString()
    }
  }, { timeoutMs: 8_000 })
  registerHandler(IPC.messagesThreads, validateThreadsQuery, ({ platform, query }) => messages.listThreads(platform, query))
  registerHandler(IPC.messagesHistory, validateHistoryQuery, ({ threadId, limit, before }) =>
    messages.getHistory(threadId, limit, before))
  registerHandler(IPC.messagesMarkRead, validateThreadId, (threadId) => messages.markThreadRead(threadId))
  registerHandler(IPC.messagesMarkAllRead, validatePlatformOnly, (platform) => messages.markAllRead(platform))
  registerHandler(IPC.messagesSetThreadFlags, validateThreadFlags, ({ threadId, flags }) => messages.setThreadFlags(threadId, flags))
  registerHandler(IPC.messagesSend, validateSendMessage, ({ threadId, text, confirmed }) => messages.sendText(threadId, text, confirmed), { timeoutMs: 20_000 })
  registerHandler(IPC.messagesSync, noInput, () => messages.syncNow(), { timeoutMs: 60_000 })
  registerHandler(IPC.messagesBridgeStatuses, noInput, () => messages.getStatuses(), { timeoutMs: 10_000 })
  registerHandler(IPC.messagesSearch, validateSearchQuery, ({ query, ...options }) =>
    store.searchChatMessages(query, options), { timeoutMs: 10_000 })

  registerHandler(IPC.jwglTimetable, noInput, () => jwgl.getTimetable())
  registerHandler(IPC.jwglSync, noInput, () => jwgl.sync(), { timeoutMs: 70_000 })

  registerHandler(IPC.gradesGet, noInput, () => eamsRecords.getGrades())
  registerHandler(IPC.gradesSync, noInput, () => eamsRecords.syncGrades(), { timeoutMs: 90_000 })
  registerHandler(IPC.examsGet, noInput, () => eamsRecords.getExams())
  registerHandler(IPC.examsSync, noInput, () => eamsRecords.syncExams(), { timeoutMs: 90_000 })
  registerHandler(IPC.feesGet, noInput, () => fees.getFees())
  registerHandler(IPC.feesSync, noInput, () => fees.sync(), { timeoutMs: 90_000 })
  registerHandler(IPC.loansGet, noInput, () => library.getLoans())
  registerHandler(IPC.loansSync, noInput, () => library.sync(), { timeoutMs: 90_000 })

  registerHandler(IPC.campusStatus, noInput, () => campus.status())
  registerHandler(IPC.campusProbe, noInput, () => campus.probe(true), { timeoutMs: 15_000 })
  registerHandler(IPC.campusReconnect, noInput, () => campus.reconnect(), { timeoutMs: 40_000 })

  registerHandler(IPC.settingsGet, noInput, () => store.getSettings())
  registerHandler(IPC.settingsUpdate, validateSettingsPatch, (patch) => {
    const previous = store.getSettings()
    const settings = store.updateSettings(patch)
    trayService?.updateSettings(settings)
    applyLoginItemSettings(settings)
    // The captcha backend is pinned after the first probe; a settings change
    // must clear that pin so the new choice actually takes effect.
    if (patch.captchaBackend && patch.captchaBackend !== previous.captchaBackend) {
      captcha?.resetBackend()
    }
    if (
      patch.messageWorkerThreads !== undefined &&
      patch.messageWorkerThreads !== previous.messageWorkerThreads
    ) {
      messages?.applyWorkerSetting(settings.messageWorkerThreads)
    }
    // 审计只记录改了哪些键，不落原始值：设置里可能包含路径、账号等敏感信息。
    store.audit('settings.update', 'settings', JSON.stringify({ changed: Object.keys(patch).sort() }))
    return settings
  })

  registerHandler(IPC.captchaStatus, noInput, () => captcha.status())
  registerHandler(IPC.captchaSolve, asBase64Image, (imageBase64) => captcha.solve(imageBase64), { timeoutMs: 25_000 })

  registerHandler(IPC.llbotStatus, noInput, () => llbot.status())
  registerHandler(IPC.llbotStart, noInput, () => llbot.start(), { timeoutMs: 40_000 })
  registerHandler(IPC.llbotStop, noInput, () => llbot.stop(), { timeoutMs: 10_000 })
  registerHandler(IPC.llbotOpenWebui, noInput, () => llbot.openWebUi())
  registerHandler(IPC.hardwareInfo, noInput, () => hardware.detect())
  registerHandler(IPC.performanceStats, noInput, () => messages.workerStats())

  registerHandler(IPC.pdfList, noInput, () => listPdfs())
  registerHandler(IPC.pdfOpen, validatePdfPath, (path) => openPdf(path))
  registerHandler(IPC.pdfPick, noInput, () => pickPdf(mainWindow))
  registerHandler(IPC.pdfSearch, validatePdfSearch, (input) => pdfText.search(input.query, input.limit), {
    timeoutMs: 120_000
  })
  registerHandler(IPC.pdfOpenAt, validatePdfOpenAt, (input) => openPdf(input.path, input.page))
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.ahmu.mozhou')
  ensureLogsDir()
  configureSessionSecurity()
  vault = new CredentialVault()
  // 设置对象只暴露模型 Key 是否已保存，明文只从 DPAPI 凭据库读。
  store = new Store(() => vault.status('llm').saved)
  migrateLegacyLlmApiKey()
  // 清理不再只挂在消息同步后：启动即跑一次，之后每 6 小时一次。
  store.startHousekeeping()
  pdfText = new PdfTextService(store)
  backups = new BackupService(store, {
    quiesce: () => {
      taskEngine?.stop()
      sessionKeeper?.stop()
      messages?.stop()
    }
  })
  // 备份上限 7：启动先收敛历史遗留的旧快照；非标准备份只提示不删除。
  backups.prune(7)
  notifier = new Notifier(store)
  hardware = new HardwareService()
  captcha = new CaptchaService(() => store.getSettings())
  llbot = new LlbotSupervisor(
    () => store.getSettings(),
    (host) => vault.get(host)?.password,
    () => undefined
  )
  lms = new LmsService(store)
  campus = new CampusService(vault, store)
  taskEngine = new TaskEngine(
    store,
    lms,
    notifier,
    () => store.getSettings(),
    () => vault.get('llm')?.password ?? ''
  )
  sessionKeeper = new SessionKeeper(store, campus)
  messages = new MessageService(
    store,
    () => store.getSettings(),
    (host) => vault.get(host)?.password,
    (host) => vault.get(host),
    notifier
  )
  updates = new UpdateService()
  ehallForm = new EhallFormService(store, vault, captcha)
  jwgl = new JwglService(store, vault, captcha)
  eamsRecords = new EamsRecordsService(store, vault, captcha)
  fees = new FeeService(store, vault, captcha)
  library = new LibraryService(store, vault, captcha)
  trayService = new TrayService({
    showWindow: () => showMainWindow(),
    syncMessages: async () => {
      await messages.syncNow()
    },
    reconnectCampus: async () => {
      await campus.reconnect()
    },
    startLlbot: async () => {
      await llbot.start()
    },
    quit: () => app.quit()
  })
  registerIpc()
  trayService.create(store.getSettings())
  applyLoginItemSettings(store.getSettings())
  createWindow()
  // Campus probing can block on the campus portal for up to 15 seconds. The
  // window must be visible first; the probe updates the status asynchronously.
  void campus.probe(true).catch((error) => logWarn('bootstrap', '首次校园网探测失败', error))
  taskEngine.start()
  sessionKeeper.start()
  messages.start()
  llbot.startMonitor()
  void lms.refreshProfile().catch(() => undefined)

  logInfo('app', '墨舟启动', { version: app.getVersion() })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

process.on('uncaughtException', (error) => {
  logError('process', 'uncaughtException', error)
  try {
    // 崩溃时服务可能已经不可用，只写能拿到的最小快照，日志尾部仍然脱敏。
    writeDiagnosticsBundle('crash', {
      version: app.getVersion(),
      error: redact(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
    })
  } catch {
    // 诊断包写不出来也不能再抛第二次异常。
  }
})
process.on('unhandledRejection', (reason) => logError('process', 'unhandledRejection', reason))

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !trayService?.shouldCloseToTray()) app.quit()
})

app.on('before-quit', () => {
  isQuitting = true
  saveWindowState()
  taskEngine?.stop()
  sessionKeeper?.stop()
  messages?.stop()
  captcha?.dispose()
  void llbot?.dispose()
  ehallForm?.dispose()
  trayService?.destroy()
  disposePdf()
  store?.close()
})
