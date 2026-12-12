import { ipcMain } from 'electron'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AppResult, IpcChannel } from '../../shared/contracts'
import { logError, logInfo } from '../services/logger'
import { toAppError } from '../services/errors'

type Handler<TInput, TOutput> = (input: TInput) => TOutput | Promise<TOutput>

const DEFAULT_TIMEOUT = 20_000

function isTrustedSender(event: Electron.IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  if (!frame) return false
  const url = frame.url || ''
  if (!url) return false
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    const base = devUrl.endsWith('/') ? devUrl.slice(0, -1) : devUrl
    if (url === base || url.startsWith(`${base}/`)) return true
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'file:') return false
  // Only the built renderer entry of THIS app may call IPC. Compare real paths
  // with path.relative so "/C:/…" (file URL) and "C:\\…" (Windows) agree, and a
  // sibling file in a foreign folder (../evil/index.html) cannot slip in.
  let filePath = ''
  try {
    filePath = fileURLToPath(parsed)
  } catch {
    return false
  }
  const expected = join(__dirname, '..', 'renderer', 'index.html')
  return relative(resolve(expected), resolve(filePath)) === ''
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) }
    )
  })
}

/**
 * Registers one IPC channel with a single contract:
 * - every raw argument passes a validator before the handler runs;
 * - the renderer receives AppResult<T>, never an uncaught Electron error;
 * - slow operations are bounded so a stuck sidecar cannot freeze the window.
 */
export function registerHandler<TInput, TOutput>(
  channel: IpcChannel,
  validate: (raw: unknown) => TInput,
  handler: Handler<TInput, TOutput>,
  options: { timeoutMs?: number; audit?: boolean } = {}
): void {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT
  ipcMain.handle(channel, async (event, raw: unknown): Promise<AppResult<TOutput>> => {
    const started = Date.now()
    try {
      if (!isTrustedSender(event)) {
        logError('ipc', channel, { code: 'AUTH_REQUIRED', message: '拒绝非应用页面调用', sender: event.senderFrame?.url })
        return { ok: false, error: { code: 'AUTH_REQUIRED', message: '拒绝非应用页面调用' } }
      }
      const input = validate(raw)
      const value = await withTimeout(Promise.resolve(handler(input)), timeoutMs)
      if (options.audit) logInfo('ipc', channel, { durationMs: Date.now() - started })
      return { ok: true, value }
    } catch (error) {
      const appError = toAppError(error)
      logError('ipc', channel, { code: appError.code, message: appError.message })
      return { ok: false, error: appError }
    }
  })
}
