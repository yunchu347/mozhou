import { net } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import type { CampusStatus } from '../../shared/types'
import { CredentialVault } from './credentials'
import { Store } from './database'

type Runner = { command: string; prefix: string[]; cwd: string }
type CampusScriptResult = {
  ok?: boolean
  online?: boolean
  account?: string
  name?: string
  ip?: string
  message?: string
}
type CampusRunPayload = {
  mode?: 'login' | 'status'
  username?: string
  password?: string
  carrier?: string
}
type CampusRunInput = {
  payload?: CampusRunPayload
  secrets?: string[]
}

/** 把错误输出里可能回显的敏感值替换掉，日志与审计永不落密码。 */
function redactSecrets(text: string, secrets: string[]): string {
  let redacted = text
  for (const secret of secrets) {
    if (!secret) continue
    redacted = redacted.split(secret).join('***')
  }
  return redacted
}

function roots(): string[] {
  return [
    join(process.resourcesPath, 'sidecars', 'campus'),
    join(process.cwd(), 'sidecars', 'campus'),
    join(process.cwd(), '03-Projects', 'Mozhou', 'sidecars', 'campus')
  ]
}

function pythonCandidates(): string[] {
  return [
    process.env.MOZHOU_PYTHON ?? '',
    'C:\\AI\\python312\\python.exe',
    join(process.cwd(), '.venv', 'Scripts', 'python.exe')
  ].filter(Boolean)
}

export class CampusService {
  private last: CampusStatus = {
    online: false,
    configured: false,
    carrier: 'telecom',
    message: '尚未检查校园网状态',
    consecutiveFailures: 0
  }
  private lastProbeAt = 0
  private lastAuditedOnline: boolean | null = null

  constructor(private readonly vault: CredentialVault, private readonly store: Store) {}

  /**
   * 审计去噪：30 秒一次的自动探测是心跳，不写审计。只有在线状态真实跳变
   * （在线→离线 / 离线→在线）或用户手动探测时才落一条 campus.status，
   * 避免 audit_logs 被重复心跳淹没。lastAuditedOnline 单独记录，保证并发
   * 或重连之后不会把同一次跳变重复写两遍。
   */
  private commitStatus(next: CampusStatus, manual = false): void {
    // null 表示应用启动后还没建立过基线；首次探测只建立基线，不写
    // 「离线→在线」伪跳变。真正的状态变化从第二次探测开始比较。
    const previousOnline = this.lastAuditedOnline
    this.last = next
    this.lastAuditedOnline = next.online
    if (previousOnline === null && !manual) return
    const changed = previousOnline !== null && previousOnline !== next.online
    if (!changed && !manual) return
    const reason = manual ? '手动探测' : next.online ? '离线→在线' : '在线→离线'
    this.store.audit('campus.status', 'campus', `${reason}：${next.message}`)
  }

  status(): CampusStatus {
    const credential = this.vault.status('campus')
    return {
      ...this.last,
      configured: credential.saved,
      message: !credential.saved && !this.last.online ? '请先在设置中保存校园网账号' : this.last.message
    }
  }

  async probe(force = false): Promise<CampusStatus> {
    if (!force && Date.now() - this.lastProbeAt < 5_000) return this.status()
    // Cheap OS check first: the 5-second SessionKeeper loop must not spawn a
    // sidecar process five times a minute when the machine is simply offline.
    if (!force && !net.isOnline()) {
      this.commitStatus({
        ...this.last,
        online: false,
        configured: this.vault.status('campus').saved,
        message: '本机当前离线',
        lastCheck: new Date().toISOString()
      })
      this.lastProbeAt = Date.now()
      return this.status()
    }
    if (!force && Date.now() - this.lastProbeAt < 30_000) return this.status()
    this.lastProbeAt = Date.now()
    const runner = this.runner()
    if (!runner) {
      this.commitStatus({
        ...this.last,
        online: net.isOnline(),
        configured: this.vault.status('campus').saved,
        message: '校园网登录 sidecar 未安装，仅检测到本机联网',
        consecutiveFailures: this.last.consecutiveFailures + 1,
        lastError: 'sidecar 未安装',
        lastCheck: new Date().toISOString()
      }, force)
      return this.status()
    }
    const result = await this.run(runner, ['status'], 8_000)
    const credential = this.vault.status('campus')
    const online = Boolean(result?.ok && result?.online)
    this.commitStatus({
      online,
      configured: credential.saved,
      carrier: this.store.getSettings().campusCarrier,
      account: result?.account || credential.username || undefined,
      ip: result?.ip || undefined,
      latencyMs: undefined,
      message: result?.message || (online ? '校园网在线' : '校园网未登录'),
      consecutiveFailures: online ? 0 : this.last.consecutiveFailures + 1,
      lastError: result?.ok === false ? result.message : undefined,
      lastCheck: new Date().toISOString()
    }, force)
    return this.status()
  }

  async refresh(): Promise<CampusStatus> {
    return this.probe(true)
  }

  async reconnect(): Promise<CampusStatus> {
    const credential = this.vault.get('campus')
    if (!credential) {
      this.last = { ...this.status(), message: '没有保存校园网账号，请先在设置中填写' }
      this.store.audit('campus.reconnect', 'campus', this.last.message)
      return this.last
    }
    const runner = this.runner()
    if (!runner) {
      this.last = { ...this.status(), message: '校园网登录 sidecar 未安装' }
      this.store.audit('campus.reconnect', 'campus', this.last.message)
      return this.last
    }
    const carrier = this.store.getSettings().campusCarrier
    // 密码绝不进 argv：argv 只留固定动作，凭据走 stdin 单行 JSON。
    const result = await this.run(runner, ['login'], 30_000, {
      payload: { mode: 'login', username: credential.username, password: credential.password, carrier },
      secrets: [credential.password]
    })
    const online = Boolean(result?.ok && result?.online)
    const next: CampusStatus = {
      online,
      configured: true,
      carrier,
      account: result?.account || credential.username,
      ip: result?.ip || undefined,
      latencyMs: undefined,
      message: result?.ok
        ? (online ? '校园网重连成功' : (result.message || '校园网状态已检查'))
        : (result?.message || '校园网登录失败'),
      consecutiveFailures: online ? 0 : this.last.consecutiveFailures + 1,
      lastError: result?.ok === false ? result.message : undefined,
      lastCheck: new Date().toISOString()
    }
    this.last = next
    this.lastAuditedOnline = online
    this.store.audit('campus.reconnect', 'campus', next.message)
    return this.last
  }

  private runner(): Runner | null {
    for (const root of roots()) {
      const exe = join(root, 'campus_login.exe')
      if (existsSync(exe)) return { command: exe, prefix: [], cwd: root }
    }
    for (const root of roots()) {
      const script = join(root, 'campus_login.py')
      if (!existsSync(script)) continue
      const python = pythonCandidates().find((path) => existsSync(path))
      if (python) return { command: python, prefix: [script], cwd: dirname(script) }
    }
    return null
  }

  private run(
    runner: Runner,
    args: string[],
    timeoutMs = 30_000,
    input?: CampusRunInput
  ): Promise<CampusScriptResult | null> {
    return new Promise((resolve) => {
      const secrets = (input?.secrets ?? []).filter(Boolean)
      const child = spawn(runner.command, [...runner.prefix, ...args], {
        cwd: runner.cwd,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill()
        resolve({ ok: false, message: '校园网脚本执行超时' })
      }, timeoutMs)
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => { stdout += chunk })
      child.stderr.on('data', (chunk: string) => { stderr += chunk })
      // stdin 管道只承载凭据 JSON；写完立即 end，sidecar 读到 EOF 后开始登录。
      child.stdin.on('error', () => {})
      try {
        if (input?.payload) child.stdin.write(`${JSON.stringify(input.payload)}\n`)
        child.stdin.end()
      } catch {
        // sidecar 提前退出时忽略管道写入错误，真正原因由 close/error 分支上报。
      }
      child.on('close', (code) => {
        clearTimeout(timer)
        try {
          const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop() || ''
          const parsed = JSON.parse(line) as CampusScriptResult
          resolve({
            ...parsed,
            message: parsed.message ? redactSecrets(parsed.message, secrets) : parsed.message
          })
        } catch {
          const safeStderr = redactSecrets(stderr.trim(), secrets)
          resolve({
            ok: false,
            message: code === 0 ? '校园网脚本返回格式异常' : (safeStderr || `校园网脚本退出码 ${code}`)
          })
        }
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        resolve({ ok: false, message: `校园网脚本启动失败：${error.message}` })
      })
    })
  }
}
