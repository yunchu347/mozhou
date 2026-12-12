import type { AppError, AppErrorCode } from '../../shared/contracts'

export class MozhouError extends Error {
  readonly code: AppErrorCode
  readonly details?: string

  constructor(code: AppErrorCode, message: string, details?: string) {
    super(message)
    this.name = 'MozhouError'
    this.code = code
    this.details = details
  }
}

export function toAppError(error: unknown): AppError {
  if (error instanceof MozhouError) {
    return { code: error.code, message: error.message, details: error.details }
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError' || /timeout/i.test(error.message)) {
      return { code: 'NETWORK_TIMEOUT', message: '请求超时，请稍后重试', details: error.message }
    }
    return { code: 'INTERNAL_ERROR', message: error.message }
  }
  return { code: 'INTERNAL_ERROR', message: String(error) }
}

export function assert(condition: unknown, code: AppErrorCode, message: string): asserts condition {
  if (!condition) throw new MozhouError(code, message)
}
