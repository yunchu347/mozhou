import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import type { AppSettings, CaptchaResult } from '../../shared/types'
import type { ResolvedCaptchaBackend } from '../../shared/hardware'

interface SidecarCandidate {
  command: string
  args: string[]
  cwd: string
  backend: ResolvedCaptchaBackend
}

function pythonCandidates(): string[] {
  const devOverride = app.isPackaged ? '' : (process.env.MOZHOU_PYTHON ?? '')
  const venv = (root: string) => join(root, '.venv', 'Scripts', 'python.exe')
  const roots = [
    join(app.getAppPath(), 'sidecars', 'captcha'),
    join(app.getAppPath(), '..', '..', 'sidecars', 'captcha'),
    join(process.resourcesPath, 'sidecars', 'captcha')
  ]
  return [
    devOverride,
    'C:\\AI\\python312\\python.exe',
    ...roots.map(venv),
    join(app.getPath('userData'), 'runtime', 'python', 'python.exe'),
    'python.exe',
    'python'
  ].filter(Boolean)
}

function requestedBackend(settings: AppSettings | undefined): 'auto' | 'cpu' | 'cuda' | 'openvino' {
  return settings?.captchaBackend ?? 'auto'
}

function sidecarCandidates(
  settings: AppSettings | undefined,
  forcedBackend?: 'cpu' | 'cuda' | 'openvino'
): SidecarCandidate[] {
  const roots = [
    join(app.getAppPath(), 'sidecars', 'captcha'),
    join(app.getAppPath(), '..', '..', 'sidecars', 'captcha'),
    join(process.resourcesPath, 'sidecars', 'captcha')
  ]
  const mode = forcedBackend ?? requestedBackend(settings)
  const preferred = mode === 'openvino' ? 'captcha_server_npu.exe'
    : mode === 'cuda' ? 'captcha_server_cuda.exe'
      : 'captcha_server.exe'
  const order = Array.from(new Set([
    preferred,
    'captcha_server.exe',
    'captcha_server_npu.exe',
    'captcha_server_cuda.exe'
  ]))
  const result: SidecarCandidate[] = []
  for (const root of roots) {
    for (const name of order) {
      const exe = join(root, name)
      if (!existsSync(exe)) continue
      const backend: ResolvedCaptchaBackend = name.includes('npu') ? 'npu' : name.includes('cuda') ? 'gpu' : 'cpu'
      result.push({ command: exe, args: ['--backend', mode], cwd: root, backend })
    }
    const script = join(root, 'captcha_server.py')
    if (existsSync(script)) {
      for (const python of pythonCandidates()) {
        result.push({ command: python, args: [script, '--backend', mode], cwd: root, backend: 'cpu' })
      }
    }
  }
  return result
}

/**
 * Runs the local ddddocr sidecar. The image never leaves the machine.
 * Backend selection is delegated to the sidecar: OpenVINO NPU -> CUDA GPU -> CPU.
 */
export class CaptchaService {
  private lastError = ''
  private forcedBackend: 'cpu' | 'cuda' | 'openvino' | undefined
  private sidecar:
    | {
        key: string
        child: ChildProcess
        buffer: string
        stderr: string
        pending: Array<{
          resolve: (line: string) => void
          reject: (error: Error) => void
          timer: NodeJS.Timeout
        }>
      }
    | undefined
  private requestChain: Promise<unknown> = Promise.resolve()
  private lastRequestAt = 0
  private idleTimer: NodeJS.Timeout | undefined

  constructor(private readonly getSettings?: () => AppSettings) {}

  private candidates(): SidecarCandidate[] {
    return sidecarCandidates(this.getSettings?.(), this.forcedBackend)
  }

  /**
   * Forget the auto-probed backend. Called when the user changes the captcha
   * backend setting; otherwise the first successful probe pins the choice for
   * the whole session and the setting appears to do nothing.
   */
  resetBackend(): void {
    this.forcedBackend = undefined
    this.killSidecar(new Error('验证码后端已重置'))
  }

  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = undefined
    this.killSidecar(new Error('验证码服务已关闭'))
  }

  status(): { available: boolean; message: string; backends: string[] } {
    const candidates = this.candidates()
    const backends = Array.from(new Set(candidates.map((candidate) => candidate.backend)))
    return {
      available: candidates.length > 0,
      message: candidates.length > 0
        ? `ddddocr 本地识别器已就绪（${backends.join(' / ')}）`
        : this.lastError || '未安装 ddddocr sidecar，将回退到人工输入验证码',
      backends
    }
  }

  async solve(imageBase64: string): Promise<CaptchaResult> {
    const candidates = this.candidates()
    if (!candidates.length) {
      return { ok: false, message: '未找到本地验证码识别器，请手动输入验证码', backend: 'cpu' }
    }
    const payload = `${JSON.stringify({ image_base64: imageBase64 })}\n`
    for (const candidate of candidates) {
      const started = Date.now()
      try {
        const output = await this.runOnce(candidate.command, candidate.args, candidate.cwd, payload)
        const parsed = JSON.parse(output) as {
          text?: string
          confidence?: number
          error?: string
          backend?: ResolvedCaptchaBackend
        }
        if (parsed.error) {
          this.lastError = parsed.error
          continue
        }
        if (parsed.text) {
          const backend = parsed.backend ?? candidate.backend
          // Auto mode probes DML/OpenVINO once; if the provider rejects the
          // model, keep using CPU instead of paying the failed probe each time.
          if (!this.forcedBackend && requestedBackend(this.getSettings?.()) === 'auto') {
            if (backend === 'cpu') this.forcedBackend = 'cpu'
            else if (backend === 'gpu') this.forcedBackend = 'cuda'
            else if (backend === 'npu') this.forcedBackend = 'openvino'
          }
          return {
            ok: true,
            text: parsed.text,
            confidence: parsed.confidence,
            message: `验证码识别成功（${backend}）`,
            backend,
            latencyMs: Date.now() - started
          }
        }
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error)
      }
    }
    return { ok: false, message: this.lastError || '验证码识别失败，请手动输入', backend: 'cpu' }
  }

  private runOnce(command: string, args: string[], cwd: string, input: string): Promise<string> {
    this.lastRequestAt = Date.now()
    this.armIdleTimer()
    return this.enqueue(() => this.runPersistent(command, args, cwd, input))
  }

  /** A sidecar left running forever holds a GPU/NPU context for no reason. */
  private armIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined
      if (Date.now() - this.lastRequestAt >= 10 * 60_000) {
        this.killSidecar(new Error('验证码进程空闲回收'))
      } else {
        this.armIdleTimer()
      }
    }, 10 * 60_000)
    this.idleTimer.unref?.()
  }

  private emitLine(sidecar: NonNullable<CaptchaService['sidecar']>, line: string): void {
    // The sidecar is expected to print one JSON object per line; anything else
    // (a stray warning on stdout) must not be handed to a waiting caller, or
    // every later request pairs with the wrong response.
    try {
      JSON.parse(line)
    } catch {
      sidecar.stderr = `${sidecar.stderr}${line}\n`.slice(-2_000)
      return
    }
    const pending = sidecar.pending.shift()
    pending?.resolve(line)
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.requestChain.then(task, task)
    this.requestChain = next.then(() => undefined, () => undefined)
    return next
  }

  private runPersistent(command: string, args: string[], cwd: string, input: string): Promise<string> {
    const key = [command, ...args, cwd].join('\u0000')
    let sidecar = this.sidecar
    if (!sidecar || sidecar.key !== key || sidecar.child.killed) {
      this.killSidecar(new Error('验证码进程已重启'))
      sidecar = this.startSidecar(command, args, cwd, key)
    }
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.killSidecar(new Error('验证码识别超时'))
      }, 20_000)
      sidecar!.pending.push({
        resolve: (line) => {
          clearTimeout(timer)
          resolve(line)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
        timer
      })
      try {
        sidecar!.child.stdin?.write(input)
      } catch (error) {
        this.killSidecar(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private startSidecar(command: string, args: string[], cwd: string, key: string): NonNullable<CaptchaService['sidecar']> {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const sidecar: NonNullable<CaptchaService['sidecar']> = {
      key,
      child,
      buffer: '',
      stderr: '',
      pending: []
    }
    this.sidecar = sidecar
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      sidecar.buffer += chunk
      let newline = sidecar.buffer.indexOf('\n')
      while (newline >= 0) {
        const line = sidecar.buffer.slice(0, newline).trim()
        sidecar.buffer = sidecar.buffer.slice(newline + 1)
        if (line) this.emitLine(sidecar, line)
        newline = sidecar.buffer.indexOf('\n')
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      sidecar.stderr = `${sidecar.stderr}${chunk}`.slice(-2_000)
    })
    child.on('error', (error) => this.killSidecar(error instanceof Error ? error : new Error(String(error))))
    child.on('exit', (code) => {
      if (this.sidecar === sidecar) {
        this.killSidecar(new Error(sidecar.stderr.trim() || `验证码 sidecar 退出码 ${code ?? 'unknown'}`))
      }
    })
    return sidecar
  }

  private killSidecar(error: Error): void {
    const sidecar = this.sidecar
    if (!sidecar) return
    this.sidecar = undefined
    for (const pending of sidecar.pending.splice(0)) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    try {
      sidecar.child.kill()
    } catch {
      // Already gone.
    }
  }
}
