import { shell } from 'electron'
import { existsSync } from 'node:fs'
import { spawn, type ChildProcess } from 'node:child_process'
import { dirname, join } from 'node:path'
import type { AppSettings } from '../../shared/types'
import type { LlbotStatus } from '../../shared/llbot'
import { logInfo, logWarn } from './logger'
import { isSafeExternalUrl } from '../security'

const CANDIDATES = [
  join(process.env.LOCALAPPDATA ?? '', 'Programs', 'LuckyLillia', 'LuckyLillia.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'LuckyLillia', 'LuckyLillia.exe'),
  join(process.env.PROGRAMFILES ?? '', 'LuckyLillia', 'LuckyLillia.exe'),
  join(process.env['PROGRAMFILES(X86)'] ?? '', 'LuckyLillia', 'LuckyLillia.exe')
]

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function oneBotHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token.trim()) headers.authorization = `Bearer ${token.trim()}`
  return headers
}

export class LlbotSupervisor {
  private child: ChildProcess | undefined
  private startedByUs = false
  private startPromise: Promise<LlbotStatus> | undefined
  private lastStartAt = 0
  private monitorTimer: NodeJS.Timeout | undefined
  private state: LlbotStatus['state'] = 'stopped'
  private message = '尚未启动'
  private lastCheckedAt = new Date().toISOString()
  private disposed = false
  private static readonly START_COOLDOWN_MS = 30_000

  constructor(
    private readonly getSettings: () => AppSettings,
    private readonly getToken: (host: string) => string | undefined,
    private readonly onChange?: () => void
  ) {}

  private executable(): string {
    const explicit = this.getSettings().llbotExecutablePath.trim()
    if (explicit) return explicit
    return CANDIDATES.find((candidate) => candidate && existsSync(candidate)) ?? ''
  }

  private async probeOnline(): Promise<boolean> {
    const settings = this.getSettings()
    try {
      const response = await fetch(`${settings.qqBridgeUrl.replace(/\/+$/, '')}/get_login_info`, {
        method: 'POST',
        headers: oneBotHeaders(this.getToken('llbot') ?? this.getToken('qq-bridge') ?? ''),
        body: JSON.stringify({ action: 'get_login_info', params: {} }),
        signal: AbortSignal.timeout(2_500)
      })
      if (!response.ok) return false
      const payload = await response.json() as { status?: string; retcode?: number; data?: unknown }
      return payload.status !== 'failed' && (payload.retcode === undefined || payload.retcode === 0) && Boolean(payload.data)
    } catch {
      return false
    }
  }

  private async probeManager(): Promise<boolean> {
    const settings = this.getSettings()
    try {
      const response = await fetch(settings.llbotWebUiUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(1_200)
      })
      return response.status > 0
    } catch {
      return false
    }
  }

  async status(): Promise<LlbotStatus> {
    const settings = this.getSettings()
    const executable = this.executable()
    const online = await this.probeOnline()
    const running = Boolean(this.child && !this.child.killed) || online || await this.probeManager()
    if (online) {
      this.state = 'online'
      this.message = 'LLBot 在线'
    } else if (running && this.state !== 'error') {
      this.state = 'running'
      this.message = 'LLBot 进程运行中，等待 QQ 登录或 OneBot 服务就绪'
    } else if (this.state === 'online' || this.state === 'not-installed') {
      this.state = 'stopped'
      this.message = 'LLBot 已安装，等待启动'
    }
    this.lastCheckedAt = new Date().toISOString()
    return {
      state: executable ? this.state : 'not-installed',
      installed: Boolean(executable),
      running,
      online,
      autoStart: settings.llbotAutoStart,
      executable: executable || undefined,
      webUiUrl: settings.llbotWebUiUrl,
      message: executable ? this.message : '未找到 LuckyLillia.exe，请先运行安装脚本',
      lastCheckedAt: this.lastCheckedAt
    }
  }

  /**
   * Launch the desktop executable, not llbot.js directly. The desktop build
   * carries its own manager, instance registry and plugin migration; bypassing
   * it with a hard-coded plugin id breaks whenever upstream renames the plugin.
   */
  private launchSpec(executable: string): { command: string; cwd: string; args: string[] } {
    return {
      command: executable,
      cwd: dirname(executable),
      args: []
    }
  }

  async start(): Promise<LlbotStatus> {
    if (this.startPromise) return this.startPromise
    this.startPromise = this.performStart().finally(() => {
      this.startPromise = undefined
    })
    return this.startPromise
  }

  private async performStart(): Promise<LlbotStatus> {
    const settings = this.getSettings()
    if (await this.probeOnline()) {
      this.state = 'online'
      this.message = 'LLBot 已在线，直接接管现有实例'
      return this.status()
    }
    if (await this.probeManager()) {
      this.state = 'running'
      this.message = 'LLBot 已在运行，等待 QQ 登录或 OneBot 服务就绪'
      return this.status()
    }
    if (this.child && !this.child.killed) {
      return this.status()
    }
    if (Date.now() - this.lastStartAt < LlbotSupervisor.START_COOLDOWN_MS) {
      this.state = 'starting'
      this.message = 'LLBot 正在启动，等待管理器就绪'
      return this.status()
    }
    const executable = this.executable()
    if (!executable || !existsSync(executable)) {
      this.state = 'not-installed'
      this.message = '未找到 LuckyLillia.exe，请先运行 scripts/install-llbot.ps1'
      return this.status()
    }

    this.lastStartAt = Date.now()
    this.state = 'starting'
    this.message = '正在启动 LLBot 与 OneBot 插件…'
    try {
      const spec = this.launchSpec(executable)
      if (!existsSync(spec.command)) {
        throw new Error(`LLBot 可执行文件不存在：${spec.command}`)
      }
      this.child = spawn(spec.command, spec.args, {
        cwd: spec.cwd,
        windowsHide: true,
        detached: false,
        stdio: 'ignore'
      })
      this.startedByUs = true
      this.child.on('exit', (code) => {
        if (this.disposed) return
        this.child = undefined
        this.startedByUs = false
        void this.probeManager().then((managerAlive) => {
          if (this.disposed) return
          if (this.state === 'online') return
          if (managerAlive) {
            this.state = 'running'
            this.message = 'LLBot 管理器已在运行，等待 QQ 登录或 OneBot 服务就绪'
          } else {
            this.state = 'error'
            this.message = `LLBot 已退出（${code ?? 'unknown'}）`
          }
          this.onChange?.()
        })
      })
      logInfo('llbot', 'LLBot 进程已启动', { executable, command: spec.command })

      const deadline = Date.now() + 30_000
      while (Date.now() < deadline) {
        await sleep(500)
        if (this.disposed) break
        if (await this.probeOnline()) {
          this.state = 'online'
          this.message = 'LLBot 在线，OneBot 已接管'
          this.onChange?.()
          return this.status()
        }
      }
      if (this.child && !this.child.killed) {
        this.state = 'running'
        this.message = 'LLBot 进程运行中，等待 QQ 登录或 OneBot 服务就绪'
      } else if (await this.probeManager()) {
        this.state = 'running'
        this.message = 'LLBot 管理器已在运行，等待 QQ 登录或 OneBot 服务就绪'
      } else {
        this.state = 'error'
        this.message = 'LLBot 进程已退出，请打开 WebUI 查看插件日志'
      }
    } catch (error) {
      this.state = 'error'
      this.message = error instanceof Error ? error.message : 'LLBot 启动失败'
      logWarn('llbot', 'LLBot 启动失败', error)
    }
    this.onChange?.()
    return this.status()
  }

  async stop(): Promise<LlbotStatus> {
    const child = this.child
    if (child && !child.killed && child.pid && this.startedByUs) {
      await new Promise<void>((resolve) => {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore'
        })
        killer.on('exit', () => resolve())
        killer.on('error', () => resolve())
      })
    }
    this.child = undefined
    this.startedByUs = false
    this.state = 'stopped'
    this.message = 'LLBot 已停止'
    this.onChange?.()
    return this.status()
  }

  startMonitor(): void {
    if (this.monitorTimer || this.disposed) return
    const tick = async (): Promise<void> => {
      if (this.disposed || this.startPromise) return
      const settings = this.getSettings()
      if (!settings.llbotAutoStart) return
      if (await this.probeOnline()) return
      if (this.child && !this.child.killed) return
      await this.start().catch(() => undefined)
    }
    this.monitorTimer = setInterval(() => void tick(), 15_000)
    this.monitorTimer.unref()
    void tick()
  }

  async openWebUi(): Promise<string> {
    const url = this.getSettings().llbotWebUiUrl.trim()
    if (!isSafeExternalUrl(url)) {
      throw new Error(`LLBot WebUI 地址不是 http/https，已拒绝打开：${url}`)
    }
    await shell.openExternal(url)
    return url
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.monitorTimer) clearInterval(this.monitorTimer)
    this.monitorTimer = undefined
    if (!this.getSettings().llbotKeepRunningOnExit && this.startedByUs) {
      await this.stop()
    }
  }
}
