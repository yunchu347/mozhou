import type { ExamRecord, ExamSnapshot, GradeRecord, GradeSnapshot } from '../../shared/records'
import { emptyExams, emptyGrades } from '../../shared/records'
import type { Store } from './database'
import type { CredentialVault } from './credentials'
import type { CaptchaService } from './captcha'
import { closeHiddenSession, openHiddenSession } from './browserSession'
import { extractTablesScript, parseExamTables, parseGradeTables, type ExtractedTable } from './tableParse'
import { logWarn } from './logger'

const JWGL_BASE = 'https://jwgl.ahmu.edu.cn'
const LOGIN_URL = `${JWGL_BASE}/eams/loginExt.action`
const HISTORY_GRADE = `${JWGL_BASE}/eams/teach/grade/course/person!historyCourseGrade.action?projectType=MAJOR`
const GRADE_PERSON = `${JWGL_BASE}/eams/teach/grade/course/person.action`
const COURSE_PAGE = `${JWGL_BASE}/eams/courseTableForStd.action`
const EXAM_TABLE = `${JWGL_BASE}/eams/examTableForStd.action`

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}


export class EamsRecordsService {
  constructor(
    private readonly store: Store,
    private readonly vault: CredentialVault,
    private readonly captcha: CaptchaService
  ) {}

  getGrades(): GradeSnapshot {
    return this.store.getPortalSnapshot<GradeSnapshot>('grades') ?? emptyGrades('needs-login', '还没有同步过成绩，点击同步读取教务系统。')
  }

  getExams(): ExamSnapshot {
    return this.store.getPortalSnapshot<ExamSnapshot>('exams') ?? emptyExams('needs-login', '还没有同步过考试安排，点击同步读取教务系统。')
  }

  private async withJwgl<T>(job: (win: Electron.BrowserWindow) => Promise<T>): Promise<{ loggedIn: boolean; value: T }> {
    const session = await openHiddenSession({ url: LOGIN_URL, credentialHost: 'ahmu' }, this.vault, this.captcha)
    try {
      return { loggedIn: session.loggedIn, value: await job(session.win) }
    } finally {
      closeHiddenSession(session.win)
    }
  }

  private async tablesOf(win: Electron.BrowserWindow): Promise<ExtractedTable[]> {
    return win.webContents.executeJavaScript(extractTablesScript(), true) as Promise<ExtractedTable[]>
  }

  async syncGrades(): Promise<GradeSnapshot> {
    if (!this.vault.get('ahmu')) {
      return emptyGrades('needs-login', '还没有保存学校统一身份认证账号，先到设置里保存。')
    }
    try {
      const { loggedIn, value: records } = await this.withJwgl(async (win) => {
        await win.loadURL(HISTORY_GRADE)
        await wait(1200)
        let tables = await this.tablesOf(win)
        let parsed = parseGradeTables(tables, '')
        if (parsed.length) return parsed

        // 历史页为空时回退到按学期查询页，逐个学期抓。
        await win.loadURL(GRADE_PERSON)
        await wait(1000)
        tables = await this.tablesOf(win)
        const semesters = await win.webContents.executeJavaScript(
          `Array.from(document.querySelectorAll('select option')).map(function (option) { return { value: option.value, text: (option.textContent || '').trim() }; }).filter(function (item) { return /^\\d+$/.test(item.value); })`,
          true
        ) as Array<{ value: string; text: string }>
        if (!semesters.length) return parseGradeTables(tables, '')
        const all: GradeRecord[] = []
        for (const semester of semesters.slice(0, 12)) {
          await win.loadURL(`${JWGL_BASE}/eams/teach/grade/course/person!search.action?semesterId=${encodeURIComponent(semester.value)}`)
          await wait(800)
          const part = parseGradeTables(await this.tablesOf(win), semester.text)
          all.push(...part)
        }
        return all
      })
      if (!loggedIn) {
        const cached = this.store.getPortalSnapshot<GradeSnapshot>('grades')
        const message = '教务登录没有完成：账号或密码错误，请到设置重新保存学校账号。'
        return cached ? { ...cached, state: 'needs-login', message } : emptyGrades('needs-login', message)
      }
      if (!records.length) {
        return emptyGrades('unavailable', '教务返回的页面里没有识别到成绩表，可能页面结构变了。已保留上次缓存。')
      }
      const semesters = [...new Set(records.map((record) => record.semester).filter((item): item is string => Boolean(item)))]
      const snapshot: GradeSnapshot = {
        state: 'ok',
        message: `已同步 ${records.length} 门课程成绩`,
        records,
        semesters,
        fetchedAt: new Date().toISOString()
      }
      this.store.savePortalSnapshot('grades', snapshot)
      this.store.audit('grades.sync', 'jwgl', `同步成绩 ${records.length} 条`)
      return snapshot
    } catch (error) {
      logWarn('grades', '成绩同步失败', error)
      const cached = this.store.getPortalSnapshot<GradeSnapshot>('grades')
      if (cached) return { ...cached, state: 'error', message: `成绩同步失败：${error instanceof Error ? error.message : String(error)}` }
      return emptyGrades('error', `成绩同步失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async syncExams(): Promise<ExamSnapshot> {
    if (!this.vault.get('ahmu')) {
      return emptyExams('needs-login', '还没有保存学校统一身份认证账号，先到设置里保存。')
    }
    try {
      const { loggedIn, value: result } = await this.withJwgl(async (win) => {
        let semesterId = this.store.getTimetable()?.semesterId ?? ''
        if (!semesterId) {
          await win.loadURL(COURSE_PAGE)
          await wait(800)
          semesterId = await win.webContents.executeJavaScript(
            `(function () {
              const text = document.documentElement.innerHTML;
              const matched = text.match(/semester\\.id\\s*[=:]\\s*(\\d+)/) || text.match(/semesterId\\s*[=:]\\s*(\\d+)/);
              return matched ? matched[1] : '';
            })()`,
            true
          ) as string
        }
        if (!semesterId) return { records: [] as ExamRecord[], semesterName: '' }
        await win.loadURL(`${EXAM_TABLE}?semester.id=${encodeURIComponent(semesterId)}`)
        await wait(1000)
        const tables = await this.tablesOf(win)
        return { records: parseExamTables(tables), semesterName: `学期 ${semesterId}` }
      })
      if (!loggedIn) {
        const cached = this.store.getPortalSnapshot<ExamSnapshot>('exams')
        const message = '教务登录没有完成：账号或密码错误，请到设置重新保存学校账号。'
        return cached ? { ...cached, state: 'needs-login', message } : emptyExams('needs-login', message)
      }
      if (!result.records.length) {
        return { ...emptyExams('unavailable', '教务返回的页面里没有识别到考试安排表，可能本学期没有排考或页面结构变了。'), semesterName: result.semesterName }
      }
      const snapshot: ExamSnapshot = {
        state: 'ok',
        message: `已同步 ${result.records.length} 场考试`,
        records: result.records,
        semesterName: result.semesterName,
        fetchedAt: new Date().toISOString()
      }
      this.store.savePortalSnapshot('exams', snapshot)
      this.store.audit('exams.sync', 'jwgl', `同步考试 ${result.records.length} 条`)
      for (const exam of result.records) {
        const window = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(exam.examTime)
        if (!window) continue
        const at = new Date(Number(window[1]), Number(window[2]) - 1, Number(window[3]))
        const days = Math.ceil((at.getTime() - Date.now()) / 86_400_000)
        if (days < 0 || days > 14) continue
        this.store.addNotificationIfNew({
          id: `exam-${exam.id}`,
          title: `考试提醒：${exam.courseName}`,
          body: `${exam.examTime}${exam.location ? ` · ${exam.location}` : ''}${exam.seatNo ? ` · 座位 ${exam.seatNo}` : ''}`,
          kind: 'exam',
          createdAt: new Date().toISOString(),
          read: false,
          targetPage: 'records'
        })
      }
      return snapshot
    } catch (error) {
      logWarn('exams', '考试同步失败', error)
      const cached = this.store.getPortalSnapshot<ExamSnapshot>('exams')
      if (cached) return { ...cached, state: 'error', message: `考试同步失败：${error instanceof Error ? error.message : String(error)}` }
      return emptyExams('error', `考试同步失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
