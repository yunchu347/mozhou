import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

export type LogLevel = 'info' | 'warn' | 'error'

const MAX_BYTES = 2 * 1024 * 1024

function logsDir(): string {
  return join(app.getPath('userData'), 'logs')
}

export function getLogsPath(): string {
  return logsDir()
}

export function ensureLogsDir(): string {
  const dir = logsDir()
  mkdirSync(dir, { recursive: true })
  return dir
}

function rotateIfNeeded(file: string): void {
  if (!existsSync(file)) return
  try {
    if (statSync(file).size < MAX_BYTES) return
    const previous = `${file}.1`
    if (existsSync(previous)) {
      renameSync(previous, `${file}.2`)
    }
    renameSync(file, previous)
  } catch {
    // Logging must never take down the app.
  }
}

export function writeLog(level: LogLevel, scope: string, message: string, detail?: unknown): void {
  try {
    const dir = ensureLogsDir()
    const file = join(dir, 'main.log')
    rotateIfNeeded(file)
    const payload = detail === undefined ? '' : ` ${safeDetail(detail)}`
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] [${scope}] ${redact(message)}${payload}\n`
    appendFileSync(file, line, 'utf8')
  } catch {
    // Ignore logging failures.
  }
}

export function logInfo(scope: string, message: string, detail?: unknown): void {
  writeLog('info', scope, message, detail)
}

export function logWarn(scope: string, message: string, detail?: unknown): void {
  writeLog('warn', scope, message, detail)
}

export function logError(scope: string, message: string, detail?: unknown): void {
  writeLog('error', scope, message, detail)
}

export function redact(value: string): string {
  return value
    .replace(/(authorization|set-cookie|proxy-authorization)\s*[:=]\s*[^\r\n]+/gi, '$1=[redacted]')
    .replace(/([?&](?:token|key|secret|password|auth)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(password|passwd|pwd|cookie|token|secret)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/("(?:password|passwd|pwd|cookie|token|secret)"\s*:\s*")[^"]*"/gi, '$1[redacted]"')
}

function safeDetail(detail: unknown): string {
  try {
    if (detail instanceof Error) return redact(`${detail.name}: ${detail.message}`)
    if (typeof detail === 'string') return redact(detail)
    return redact(JSON.stringify(detail))
  } catch {
    return '[unserializable]'
  }
}
