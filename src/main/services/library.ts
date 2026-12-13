import type { LoanItem, LoanSnapshot } from '../../shared/records'
import { emptyLoans } from '../../shared/records'
import type { Store } from './database'
import type { CredentialVault } from './credentials'
import type { CaptchaService } from './captcha'
import { closeHiddenSession, fetchJsonInPage, openHiddenSession } from './browserSession'
import { logWarn } from './logger'

const LIBRARY_HOME = 'https://findahmu.libsp.cn/'
const LOAN_LIST = 'https://findahmu.libsp.cn/find/loanInfo/loanList'
const LOAN_HISTORY = 'https://findahmu.libsp.cn/find/loanInfo/loanHistoryList'

interface ApiResponse {
  success?: boolean
  message?: string
  data?: unknown
  errCode?: number
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function pickString(source: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number') return String(value)
  }
  return undefined
}

function pickNumber(source: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  }
  return undefined
}

function toLoanItem(source: Record<string, unknown>, index: number): LoanItem | null {
  const title = pickString(source, ['title', 'bookName', 'bookTitle', 'name', 'marcName'])
  if (!title) return null
  const renewableValue = source.renewable ?? source.canRenew ?? source.allowRenew
  return {
    id: pickString(source, ['id', 'loanId', 'recordId']) ?? `loan-${index}-${title}`,
    title,
    author: pickString(source, ['author', 'authorName', 'creator']),
    barcode: pickString(source, ['barcode', 'barCode', 'copyCode']),
    loanDate: pickString(source, ['loanDate', 'borrowDate', 'lendDate']),
    dueDate: pickString(source, ['normReturnDate', 'dueDate', 'returnDate', 'shouldReturnDate']),
    returnDate: pickString(source, ['returnDate', 'realReturnDate']),
    location: pickString(source, ['locationName', 'location', 'local']),
    renewable: renewableValue === true || renewableValue === 1 || renewableValue === '1' || renewableValue === 'true'
  }
}

function extractArray(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload as Record<string, unknown>[]
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    for (const key of ['list', 'records', 'rows', 'items', 'data']) {
      if (Array.isArray(record[key])) return record[key] as Record<string, unknown>[]
    }
  }
  return []
}

function parseLoanResponse(response: { status: number; data: ApiResponse }): LoanItem[] | 'needs-login' {
  const payload = response.data
  if (!payload) return 'needs-login'
  if (payload.success === false) {
    const message = payload.message ?? ''
    if (/登录|登录超时|未认证|认证失败/.test(message) || payload.errCode === 9999) return 'needs-login'
    return 'needs-login'
  }
  const list = extractArray(payload.data)
  return list.map((item, index) => toLoanItem(item, index)).filter((item): item is LoanItem => Boolean(item))
}

export class LibraryService {
  constructor(
    private readonly store: Store,
    private readonly vault: CredentialVault,
    private readonly captcha: CaptchaService
  ) {}

  getLoans(): LoanSnapshot {
    return this.store.getPortalSnapshot<LoanSnapshot>('loans') ?? emptyLoans('needs-login', '还没有登录图书馆，先在应用内登录一次再同步。')
  }

  async sync(): Promise<LoanSnapshot> {
    const session = await openHiddenSession({ url: LIBRARY_HOME, timeoutMs: 30_000 }, this.vault, this.captcha)
    try {
      const win = session.win
      await wait(1200)
      const body = 'page=1&pageSize=100'
      const current = await fetchJsonInPage<{ status: number; data: ApiResponse }>(win, LOAN_LIST, {
        method: 'POST',
        body,
        contentType: 'application/x-www-form-urlencoded; charset=UTF-8'
      })
      const parsedCurrent = parseLoanResponse(current)
      if (parsedCurrent === 'needs-login') {
        const cached = this.store.getPortalSnapshot<LoanSnapshot>('loans')
        const message = '图书馆还没有登录：点“登录图书馆”在应用内登录一次，之后墨舟会复用会话。'
        return cached ? { ...cached, state: 'needs-login', message } : emptyLoans('needs-login', message)
      }
      const historyResponse = await fetchJsonInPage<{ status: number; data: ApiResponse }>(win, LOAN_HISTORY, {
        method: 'POST',
        body,
        contentType: 'application/x-www-form-urlencoded; charset=UTF-8'
      })
      const parsedHistory = parseLoanResponse(historyResponse)
      const history = parsedHistory === 'needs-login' ? [] : parsedHistory
      const snapshot: LoanSnapshot = {
        state: 'ok',
        message: `当前借阅 ${parsedCurrent.length} 本${history.length ? `，历史 ${history.length} 条` : ''}`,
        current: parsedCurrent,
        history,
        fetchedAt: new Date().toISOString()
      }
      this.store.savePortalSnapshot('loans', snapshot)
      this.store.audit('loans.sync', 'findahmu.libsp.cn', `同步借阅 ${parsedCurrent.length} 本`)
      return snapshot
    } catch (error) {
      logWarn('loans', '借阅同步失败', error)
      const cached = this.store.getPortalSnapshot<LoanSnapshot>('loans')
      if (cached) return { ...cached, state: 'error', message: `借阅同步失败：${error instanceof Error ? error.message : String(error)}` }
      return emptyLoans('error', `借阅同步失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      closeHiddenSession(session.win)
    }
  }
}
