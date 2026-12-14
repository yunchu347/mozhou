import { BrowserWindow } from 'electron'
import type { AppSettings } from '../../shared/types'
import { cleanCourseName } from '../../shared/courseName'
import {
  captchaImageScript,
  clickLoginButtonScript,
  fillCaptchaScript,
  fillLoginScript,
  hasLoginFormScript
} from '../../shared/loginScripts'
import { weekNumberFromStart, weeksFromMask, type TimetableEntry, type TimetableSnapshot } from '../../shared/timetable'
import type { Store } from './database'
import { CredentialVault } from './credentials'
import { CaptchaService } from './captcha'
import { MozhouError } from './errors'
import { logWarn } from './logger'
import { assertCredentialHost, isAllowedCredentialUrl } from '../security'

const JWGL_BASE = 'https://jwgl.ahmu.edu.cn'
const LOGIN_URL = `${JWGL_BASE}/eams/loginExt.action`
const COURSE_PAGE = `${JWGL_BASE}/eams/courseTableForStd.action`
const COURSE_TABLE = `${JWGL_BASE}/eams/courseTableForStd!courseTable.action`
const MAX_SECTIONS = 12

interface RawRow {
  day: number
  unit: number
  course: string
  teacher: string
  location: string
  weekMask: string
}

interface TablePayload {
  ids?: string[]
  semesterId?: string
  tableId?: string
  html?: string
  error?: string
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function stripQuotes(value: string): string {
  const text = value.trim()
  if (text.length >= 2 && (text[0] === '"' || text[0] === "'") && (text[text.length - 1] === '"' || text[text.length - 1] === "'")) {
    return text.slice(1, -1)
  }
  return text
}

function splitArgs(value: string): string[] {
  const args: string[] = []
  let current = ''
  let depth = 0
  let quote = ''
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (quote) {
      current += char
      if (char === quote && value[index - 1] !== '\\') quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === '(' || char === '[' || char === '{') depth += 1
    if (char === ')' || char === ']' || char === '}') depth -= 1
    if (char === ',' && depth === 0) {
      args.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) args.push(current.trim())
  return args
}

function parseTableHtml(html: string): { entries: TimetableEntry[]; maxWeek: number } {
  const unitMatch = html.match(/unitCount\s*=\s*(\d+)/)
  const unitCount = unitMatch ? Number(unitMatch[1]) : 11
  const pattern = /var\s+teachers\s*=\s*\[([\s\S]*?)\]\s*;|activity\s*=\s*new\s+TaskActivity\(([\s\S]*?)\)\s*;|index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)\s*;/g
  const namePattern = /name:\s*"([^"]*)"/g
  const raw: RawRow[] = []
  let teacher = ''
  let course = ''
  let location = ''
  let weekMask = ''

  for (const match of html.matchAll(pattern)) {
    if (match[1] !== undefined) {
      const names: string[] = []
      for (const name of match[1].matchAll(namePattern)) names.push(name[1])
      teacher = names.filter(Boolean).join('、')
      continue
    }
    if (match[2] !== undefined) {
      const args = splitArgs(match[2])
      course = cleanCourseName(stripQuotes(args[3] ?? ''))
      location = stripQuotes(args[5] ?? '')
      weekMask = stripQuotes(args[6] ?? '')
      continue
    }
    if (!course) continue
    const day = Number(match[3]) + 1
    const unit = Number(match[4])
    if (!day || unit < 0) continue
    raw.push({ day, unit, course, teacher, location, weekMask })
  }

  const rows = raw.sort((left, right) => left.day - right.day || left.unit - right.unit)
  const entries: TimetableEntry[] = []
  for (const row of rows) {
    const previous = entries[entries.length - 1]
    const sameBlock = previous &&
      previous.dayOfWeek === row.day &&
      previous.courseName === row.course &&
      (previous.teacher ?? '') === row.teacher &&
      (previous.room ?? '') === row.location &&
      previous.weekMask === row.weekMask &&
      previous.endSection === row.unit
    if (sameBlock) {
      previous.endSection = row.unit + 1
      continue
    }
    const key = `${row.day}-${row.unit}-${row.course}-${row.teacher}-${row.location}-${row.weekMask}`
    entries.push({
      id: key,
      courseName: row.course,
      teacher: row.teacher || undefined,
      room: row.location || undefined,
      dayOfWeek: row.day,
      startSection: row.unit + 1,
      endSection: row.unit + 1,
      weekMask: row.weekMask,
      weeks: weeksFromMask(row.weekMask)
    })
  }
  const maxWeek = entries.reduce((max, entry) => Math.max(max, ...entry.weeks, 0), 0) || 20
  return {
    entries: entries.filter((entry) => entry.startSection <= MAX_SECTIONS && entry.endSection >= 1),
    maxWeek
  }
}

function buildEmpty(state: TimetableSnapshot['state'], message: string): TimetableSnapshot {
  return {
    state,
    message,
    currentWeek: 0,
    maxWeek: 20,
    entries: []
  }
}

function applyWeek(snapshot: TimetableSnapshot, settings: AppSettings): TimetableSnapshot {
  if (!snapshot.entries.length) return { ...snapshot, state: 'error', message: snapshot.message || '课表为空' }
  if (!settings.semesterStartDate) {
    return { ...snapshot, state: 'needs-semester-date', currentWeek: 0, message: '请先在设置里填写开学日期，墨舟才能计算当前教学周。' }
  }
  const week = weekNumberFromStart(settings.semesterStartDate)
  if (week < 1) {
    return { ...snapshot, state: 'ok', currentWeek: 1, message: '学期尚未开始，先显示第 1 周。' }
  }
  if (week > snapshot.maxWeek) {
    return { ...snapshot, state: 'ok', currentWeek: snapshot.maxWeek, message: `当前日期已超过课表周次，显示第 ${snapshot.maxWeek} 周。` }
  }
  return { ...snapshot, state: 'ok', currentWeek: week, message: `第 ${week} 教学周` }
}

export class JwglService {
  constructor(
    private readonly store: Store,
    private readonly vault: CredentialVault,
    private readonly captcha: CaptchaService
  ) {}

  getTimetable(): TimetableSnapshot {
    const cached = this.store.getTimetable()
    if (!cached) return buildEmpty('needs-login', '还没有同步过课表，点击同步后读取教务系统。')
    return applyWeek(cached, this.store.getSettings())
  }

  async sync(): Promise<TimetableSnapshot> {
    const credential = this.vault.get('ahmu')
    if (!credential) {
      return buildEmpty('needs-login', '还没有保存学校统一身份认证账号，先到设置里保存。')
    }

    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        partition: 'persist:mozhou',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    // A hidden window that only the app drives still has to deny popups and
    // off-domain navigation; otherwise a redirect can drag the whole login flow
    // (and the credential fill below) onto a foreign origin.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const guardNavigation = (event: Electron.Event, url: string): void => {
      if (isAllowedCredentialUrl(url)) return
      event.preventDefault()
      logWarn('security', '已拦截教务窗口越权跳转', { url })
    }
    win.webContents.on('will-navigate', guardNavigation)
    win.webContents.on('will-redirect', guardNavigation)

    try {
      await win.loadURL(LOGIN_URL)
      await wait(800)
      if (await this.hasLoginForm(win)) {
        const loggedIn = await this.login(win, credential)
        if (!loggedIn) {
          return this.withCachedState('needs-login', '教务系统登录没有完成，请到设置检查学校账号或稍后重试。')
        }
      }

      const payload = await this.fetchTable(win)
      if (payload.error || !payload.html) {
        return this.withCachedState('error', payload.error ?? '教务系统没有返回课表页面')
      }
      const parsed = parseTableHtml(payload.html)
      const snapshot: TimetableSnapshot = {
        state: 'ok',
        message: `已读取 ${parsed.entries.length} 个课程时段`,
        semesterId: payload.semesterId,
        semesterName: payload.semesterId ? `学期 ${payload.semesterId}` : undefined,
        semesterStartDate: this.store.getSettings().semesterStartDate || undefined,
        currentWeek: 0,
        maxWeek: parsed.maxWeek,
        entries: parsed.entries,
        fetchedAt: new Date().toISOString()
      }
      const view = applyWeek(snapshot, this.store.getSettings())
      this.store.saveTimetable(view)
      return view
    } catch (error) {
      logWarn('jwgl', '课表同步失败', error)
      return this.withCachedState('error', error instanceof Error ? error.message : '课表同步失败')
    } finally {
      if (!win.isDestroyed()) win.destroy()
    }
  }

  private withCachedState(state: TimetableSnapshot['state'], message: string): TimetableSnapshot {
    const cached = this.store.getTimetable()
    if (cached) return { ...cached, state, message }
    return buildEmpty(state, message)
  }

  private async hasLoginForm(win: BrowserWindow): Promise<boolean> {
    try {
      return Boolean(await win.webContents.executeJavaScript(hasLoginFormScript()))
    } catch {
      return false
    }
  }

  private async login(win: BrowserWindow, credential: { username: string; password: string }): Promise<boolean> {
    // Only fill when the visible URL is still the school's own domain.
    const currentUrl = win.webContents.getURL()
    try {
      assertCredentialHost(currentUrl)
    } catch (error) {
      logWarn('security', '教务登录页主机不匹配，拒绝填写凭据', { url: currentUrl })
      throw new MozhouError('AUTH_REQUIRED', '教务登录页不是学校域名，已拒绝自动填写，请手动登录')
    }
    const execute = <T>(script: string): Promise<T> => win.webContents.executeJavaScript(script) as Promise<T>
    const filled = await execute<boolean>(fillLoginScript(credential.username, credential.password))
    if (!filled) return false
    const image = await execute<string | null>(captchaImageScript())
    if (image) {
      const result = await this.captcha.solve(image).catch(() => null)
      if (result?.ok && result.text) {
        await execute(fillCaptchaScript(result.text))
      }
    }
    await execute(clickLoginButtonScript())
    await wait(3_500)
    if (await this.hasLoginForm(win)) {
      await wait(2_500)
    }
    return !(await this.hasLoginForm(win))
  }

  private async fetchTable(win: BrowserWindow): Promise<TablePayload> {
    const script = `(async function () {
      const root = await fetch('${COURSE_PAGE}', { credentials: 'include' }).then(function (response) { return response.text(); });
      const ids = Array.from(root.matchAll(/bg\\.form\\.addInput\\(form,\\s*"ids",\\s*"(\\d+)"\\)/g)).map(function (match) { return match[1]; });
      const semesterMatch = root.match(/semesterCalendar\\(\\{[^}]*value:"(\\d+)"/);
      if (!ids.length) return { error: '没有找到教务课表入口', html: root.slice(0, 400) };
      if (!semesterMatch) return { error: '没有找到当前学期', html: root.slice(0, 400) };
      let best = { id: '', html: '', count: -1 };
      for (const id of ids) {
        const body = new URLSearchParams({ ignoreHead: '1', 'setting.kind': 'std', startWeek: '', 'semester.id': semesterMatch[1], ids: id });
        const html = await fetch('${COURSE_TABLE}', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        }).then(function (response) { return response.text(); });
        const count = (html.match(/TaskActivity/g) || []).length;
        if (count > best.count) best = { id: id, html: html, count: count };
      }
      return { ids: ids, semesterId: semesterMatch[1], tableId: best.id, html: best.html };
    })()`
    return win.webContents.executeJavaScript(script) as Promise<TablePayload>
  }
}
