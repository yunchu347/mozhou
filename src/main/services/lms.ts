import { BrowserWindow, session } from 'electron'
import type { AssignmentTask, LmsCourse, LmsSyncResult, UserProfile } from '../../shared/types'
import { cleanCourseName } from '../../shared/courseName'
import { Store } from './database'
import { isAllowedLmsDraftNavigation, isAllowedLmsNavigation, resolveLmsSubmitUrl } from './lmsEndpoint'
import { logWarn } from './logger'

const LMS = 'https://lms.ahmu.edu.cn'

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function pick<T = unknown>(obj: Record<string, unknown>, keys: string[], fallback?: T): T | undefined {
  for (const key of keys) {
    const value = obj[key]
    if (value !== undefined && value !== null && value !== '') return value as T
  }
  return fallback
}

function parseDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined
}

async function cookieHeader(): Promise<string> {
  const ses = session.fromPartition('persist:mozhou')
  const cookies = await ses.cookies.get({ url: LMS })
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')
}

async function getJson(path: string): Promise<{ status: number; body: unknown; text: string }> {
  const ck = await cookieHeader()
  const response = await fetch(`${LMS}${path}`, {
    headers: {
      Accept: 'application/json, text/plain, */*',
      Cookie: ck,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36'
    },
    signal: AbortSignal.timeout(20_000)
  }).catch((error: unknown) => {
    throw new Error(`LMS 请求失败：${error instanceof Error ? error.message : String(error)}`)
  })
  const text = await response.text()
  let body: unknown = null
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  return { status: response.status, body, text }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function getJsonRetry(path: string): Promise<{ status: number; body: unknown; text: string }> {
  let last: { status: number; body: unknown; text: string } | null = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await getJson(path)
    if (response.status !== 429 && response.status < 500) return response
    last = response
    if (attempt < 2) await sleep(250 * (2 ** attempt) + Math.floor(Math.random() * 120))
  }
  return last ?? { status: 0, body: null, text: '' }
}

async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length || 1) }, async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      results[index] = await task(items[index])
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * 只允许打开 LMS 同源地址。task.url 来自远端数据，不能让浏览器窗口加载
 * 任意外部站点；非法或非 http(s) 地址一律回退到内置 LMS 作业路径。
 */
export function resolveLmsDraftUrl(taskUrl: string | undefined, fallback: string): string {
  const raw = String(taskUrl ?? '').trim()
  if (!raw) return fallback
  try {
    const url = new URL(raw, LMS)
    if (!isAllowedLmsNavigation(url.toString())) return fallback
    if (url.username || url.password) return fallback
    return url.toString()
  } catch {
    return fallback
  }
}

/** 活动列表响应必须是对象且带 activities 或 data 数组；空串/数组以外的畸形值直接判失败。 */
function activityListOf(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload
  if (!payload || typeof payload !== 'object') return null
  const root = payload as Record<string, unknown>
  if (Array.isArray(root.activities)) return root.activities
  if (Array.isArray(root.data)) return root.data
  return null
}

interface MappedCourses {
  courses: LmsCourse[]
  invalid: number
}

function mapCourses(payload: unknown): MappedCourses {
  const root = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const raw = asArray(root.courses ?? root.data ?? root.items ?? payload)
  const courses: LmsCourse[] = []
  let invalid = 0
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      invalid += 1
      continue
    }
    const row = item as Record<string, unknown>
    const id = Number(pick(row, ['id', 'course_id', 'courseId'], 0))
    const rawName = String(pick(row, ['name', 'title', 'course_name', 'courseName'], '') ?? '').trim()
    const name = cleanCourseName(rawName)
    if (!Number.isFinite(id) || id <= 0 || !name) {
      invalid += 1
      continue
    }
    const teacherRaw = pick(row, ['teacher_name', 'teacherName', 'teacher', 'teachers'], '')
    const teacher = Array.isArray(teacherRaw)
      ? teacherRaw.map((item) => String(item)).filter(Boolean).join('、')
      : String(teacherRaw ?? '').trim()
    courses.push({
      id,
      name,
      code: String(pick(row, ['code', 'course_code', 'courseCode'], '') ?? '') || undefined,
      teacher: teacher || undefined,
      progress: Number(pick(row, ['progress', 'complete_rate', 'study_completeness'], 0)) || 0,
      pending: 0,
      color: ['jade', 'gold', 'crimson', 'moss', 'stone'][courses.length % 5]
    })
  }
  return { courses, invalid }
}

function isSubmitted(activity: Record<string, unknown>): boolean {
  return Boolean(
    pick(activity, ['is_completed', 'completed', 'is_submitted', 'submitted', 'user_submitted'], false) ||
    Number(pick(activity, ['user_submit_count', 'submit_count', 'submission_count'], 0)) > 0
  )
}

function mapTasks(course: LmsCourse, activitiesPayload: unknown): { tasks: AssignmentTask[]; invalid: number } {
  const root = (activitiesPayload && typeof activitiesPayload === 'object' ? activitiesPayload : {}) as Record<string, unknown>
  const activities = asArray(root.activities ?? root.data ?? activitiesPayload)
  const tasks: AssignmentTask[] = []
  let invalid = 0
  for (const item of activities) {
    if (!item || typeof item !== 'object') {
      invalid += 1
      continue
    }
    const activity = item as Record<string, unknown>
    const type = String(pick(activity, ['type', 'activity_type', 'activityType'], '') ?? '').toLowerCase()
    if (!['homework', 'exam', 'file_upload', 'file-upload', 'essay'].includes(type)) continue
    if (isSubmitted(activity)) continue
    const closed = Boolean(pick(activity, ['is_closed', 'closed', 'is_closed_for_examinee'], false))
    if (closed) continue
    const dueAt = parseDate(pick(activity, ['end_time', 'endTime', 'due_at', 'dueAt', 'deadline']))
    if (dueAt && Date.parse(dueAt) < Date.now()) continue
    const activityId = Number(pick(activity, ['id', 'activity_id', 'activityId'], 0))
    if (!Number.isFinite(activityId) || activityId <= 0) {
      invalid += 1
      continue
    }
    const title = String(pick(activity, ['title', 'name'], '未命名作业') ?? '未命名作业')
    // 题干：列表里通常带一段描述/要求，抓下来给草稿当输入；没有就留空。
    const briefRaw = pick(activity, ['description', 'content', 'requirement', 'requirement_text', 'instruction', 'summary'], '')
    const brief = typeof briefRaw === 'string' ? briefRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : ''
    const urlRaw = pick(activity, ['url', 'web_url', 'link'], '')
    const publishedAt = parseDate(pick(activity, ['published_at', 'publish_time', 'created_at', 'updated_at'])) ?? new Date().toISOString()
    tasks.push({
      id: `lms-${course.id}-${activityId}`,
      courseId: course.id,
      courseName: course.name,
      activityId,
      title,
      type: type === 'file_upload' || type === 'file-upload' ? 'file-upload' : type === 'essay' ? 'essay' : type as AssignmentTask['type'],
      status: 'detected',
      publishedAt,
      detectedAt: new Date().toISOString(),
      dueAt,
      reviewPasses: [],
      artifacts: [],
      brief: brief || undefined,
      url: typeof urlRaw === 'string' && urlRaw ? urlRaw : undefined
    })
  }
  return { tasks, invalid }
}

export class LmsService {
  private cachedCourses: LmsCourse[] = []
  private cachedProfile: UserProfile
  private readonly activityCache = new Map<number, { at: number; body: unknown }>()

  constructor(private readonly store: Store) {
    this.cachedCourses = store.getCachedCourses<LmsCourse>().map((course) => ({
      ...course,
      name: cleanCourseName(course.name)
    }))
    this.cachedProfile = store.getCachedProfile<UserProfile>() ?? {
      name: '同学',
      school: '安徽医科大学',
      source: 'local'
    }
  }

  getCourses(): LmsCourse[] {
    return this.cachedCourses
  }

  getProfile(): UserProfile {
    return this.cachedProfile
  }

  async refreshProfile(): Promise<UserProfile> {
    for (const path of ['/api/user/profile', '/api/profile', '/api/users/me', '/api/user-info']) {
      try {
        const response = await getJson(path)
        if (response.status !== 200 || !response.body || typeof response.body !== 'object') continue
        const root = response.body as Record<string, unknown>
        const source = (root.data && typeof root.data === 'object' ? root.data : root) as Record<string, unknown>
        const name = String(pick(source, ['real_name', 'realName', 'display_name', 'displayName', 'name', 'username'], '') ?? '').trim()
        if (!name) continue
        const studentId = String(pick(source, ['student_id', 'studentId', 'student_no', 'studentNo', 'login'], '') ?? '') || undefined
        this.cachedProfile = { name, studentId, school: '安徽医科大学', source: 'lms' }
        this.store.saveProfile(this.cachedProfile)
        return this.cachedProfile
      } catch {
        // Try the next known profile endpoint.
      }
    }
    return this.cachedProfile
  }

  async sync(options: { force?: boolean } = {}): Promise<LmsSyncResult> {
    const force = options.force === true
    const errors: string[] = []
    const coursesResponse = await getJson('/api/my-courses')
    if (coursesResponse.status === 401 || coursesResponse.status === 403) {
      const message = 'LMS 登录态已失效，请在应用内完成统一身份认证'
      return {
        authenticated: false,
        courses: [],
        tasks: [],
        seenTaskIds: [],
        newTaskIds: [],
        complete: false,
        errors: [message],
        message
      }
    }
    if (coursesResponse.status !== 200) {
      const detail = coursesResponse.text.trim().slice(0, 160)
      const message = `LMS 课程列表返回 ${coursesResponse.status}${detail ? `：${detail}` : ''}`
      return {
        authenticated: false,
        courses: [],
        tasks: [],
        seenTaskIds: [],
        newTaskIds: [],
        complete: false,
        errors: [message],
        message
      }
    }
    const mappedCourses = mapCourses(coursesResponse.body)
    const courses = mappedCourses.courses
    if (!courses.length) {
      const message = 'LMS 课程列表为空或格式无法识别，本轮同步不完整'
      return {
        authenticated: true,
        courses: [],
        tasks: [],
        seenTaskIds: [],
        newTaskIds: [],
        complete: false,
        errors: [message],
        message
      }
    }
    if (mappedCourses.invalid > 0) {
      errors.push(`LMS 课程列表有 ${mappedCourses.invalid} 门课程格式无效（缺少有效 id 或名称），本轮同步不完整`)
    }
    this.cachedCourses = courses
    this.store.saveCourses(courses)
    void this.refreshProfile().catch(() => undefined)
    const taskMap = new Map<string, AssignmentTask>()
    // The old code fired one request per course and one per activity at once.
    // Keep at most six course requests and eight activity-detail requests in
    // flight so a 17-course account cannot trip the school's rate limiter.
    const results = await mapLimit(courses, 6, async (course) => {
      let body: unknown = null
      const cached = force ? undefined : this.activityCache.get(course.id)
      if (cached && Date.now() - cached.at < 5 * 60_000) {
        body = cached.body
      } else {
        const response = await getJsonRetry(`/api/courses/${course.id}/activities`)
        if (response.status !== 200) {
          errors.push(`课程「${course.name}」活动列表返回 ${response.status}`)
          return []
        }
        if (!response.text.trim()) {
          errors.push(`课程「${course.name}」活动列表返回空响应（200）`)
          return []
        }
        const activities = activityListOf(response.body)
        if (!activities) {
          errors.push(`课程「${course.name}」活动列表格式畸形（200）`)
          return []
        }
        // 合法的空活动列表代表这门课当前没有作业，仍然是一次完整同步：
        // 不能记 error，否则 complete 永远为 false，reconcile 永远不执行。
        body = response.body
        this.activityCache.set(course.id, { at: Date.now(), body })
      }
      const mappedTasks = mapTasks(course, body)
      if (mappedTasks.invalid > 0) {
        errors.push(`课程「${course.name}」有 ${mappedTasks.invalid} 条活动缺少有效 id，本轮同步不完整`)
      }
      const candidates = mappedTasks.tasks
      const checked = await mapLimit(candidates, 8, async (task) => {
        const detail = await getJsonRetry(`/api/activities/${task.activityId}`)
        if (detail.status !== 200) {
          errors.push(`活动 ${task.activityId} 详情返回 ${detail.status}`)
          return task
        }
        if (detail.status === 200 && isSubmitted(detail.body as Record<string, unknown>)) return null
        return task
      })
      return checked.filter((task): task is AssignmentTask => Boolean(task))
    })
    for (const tasksForCourse of results) {
      for (const task of tasksForCourse) taskMap.set(task.id, task)
    }
    const tasks = [...taskMap.values()]
    // 必须在合并写入之前记录「本轮新增」；若先 mergeSyncedTask，所有任务都已
    // 落库，taskEngine 再算 known/fresh 会恒为空，新任务通知永远不触发。
    let newTaskIds: string[] = []
    try {
      const knownTaskIds = new Set(this.store.listTasks().map((task) => task.id))
      newTaskIds = tasks.filter((task) => !knownTaskIds.has(task.id)).map((task) => task.id)
    } catch {
      // 兼容不含 listTasks 的旧存储/测试桩：退化为不报新任务，不能阻断同步。
    }
    // 同步只合并 LMS 元数据，不能把已 approved/awaiting-review 的本地状态冲回 detected。
    for (const task of tasks) this.store.mergeSyncedTask(task)
    for (const course of courses) {
      const pending = tasks.filter((task) => task.courseId === course.id).length
      if (pending) course.pending = pending
    }
    return {
      authenticated: true,
      courses,
      tasks,
      seenTaskIds: tasks.map((task) => task.id),
      newTaskIds,
      complete: errors.length === 0,
      errors,
      message: errors.length
        ? `同步不完整（${errors.length} 项异常）：${errors[0]}`
        : tasks.length
          ? `已发现 ${tasks.length} 项待处理任务`
          : '当前没有新的待处理任务'
    }
  }

  /**
   * 走接口提交。只有拿到 2xx 且能读出提交标记才算 succeeded；
   * 提交标记复核不通过时一律返回 unknown，绝不把「有回执号」当成成功。
   */
  async submitText(
    task: AssignmentTask,
    content: string
  ): Promise<{ status: 'succeeded' | 'failed' | 'unsupported' | 'unknown'; receiptId?: string; message: string }> {
    const template = (this.store.getSettings().lmsSubmitEndpoint || '').trim()
    if (!template) {
      return { status: 'unsupported', message: '未配置 LMS 提交接口，只能走人工确认通道' }
    }
    // 使用前再次校验，防止旧版本设置里残留的外域 URL 把 Cookie 发出去。
    const url = resolveLmsSubmitUrl(template, task.activityId)
    if (!url) {
      return { status: 'unsupported', message: 'LMS 提交接口不是 LMS 同源地址，已拒绝请求且未发送 Cookie' }
    }
    const ck = await cookieHeader()
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Accept: 'application/json, text/plain, */*',
          Cookie: ck,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36'
        },
        body: JSON.stringify({ content, submission: content }),
        signal: AbortSignal.timeout(30_000)
      })
    } catch (error) {
      return {
        status: 'failed',
        message: `提交请求失败：${error instanceof Error ? error.message : String(error)}`
      }
    }
    const text = await response.text().catch(() => '')
    if (!response.ok) {
      return { status: 'failed', message: `接口返回 ${response.status}：${text.slice(0, 200)}` }
    }
    let receiptId: string | undefined
    try {
      const body = JSON.parse(text) as Record<string, unknown>
      const raw = body.id ?? body.submission_id ?? body.submissionId ?? (body.data as Record<string, unknown>)?.id
      if (raw !== undefined && raw !== null) receiptId = String(raw)
    } catch {
      // 非 JSON 响应：仍然算 2xx，但回执号缺失，后续靠复核确认
    }
    // 复核：再读一次活动详情，确认真的变成已提交
    const detail = await getJsonRetry(`/api/activities/${task.activityId}`).catch(() => null)
    const confirmed = detail?.status === 200 && isSubmitted((detail.body ?? {}) as Record<string, unknown>)
    if (!confirmed) {
      return {
        status: 'unknown',
        receiptId,
        message: receiptId
          ? '接口返回成功并带回执号，但活动详情未显示已提交，结果未知，请人工核对'
          : '接口返回成功但没有提交标记，未确认为已提交，请人工核对'
      }
    }
    return {
      status: 'succeeded',
      receiptId,
      message: '接口提交成功，活动详情已显示已提交'
    }
  }

  /**
   * 人工通道：打开 LMS 作业页，把草稿填进编辑器，由用户自己点提交。
   * 返回是否填进去了，不假装提交。
   */
  async openDraftWindow(task: AssignmentTask, content: string): Promise<{ filled: boolean; message: string }> {
    const fallback = `${LMS}/#/course/${task.courseId}/learning-activity/${task.activityId}`
    const target = resolveLmsDraftUrl(task.url, fallback)
    const win = new BrowserWindow({
      width: 1080,
      height: 820,
      title: `提交作业 · ${task.title}`,
      webPreferences: {
        partition: 'persist:mozhou',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    // 提交窗口只服务 LMS：外部弹窗一律拒绝，窗口内导航也只允许 LMS 同源。
    win.webContents.setWindowOpenHandler(({ url }) => {
      logWarn('security', '已拦截 LMS 提交窗口弹窗', { url })
      return { action: 'deny' }
    })
    const guardNavigation = (event: Electron.Event, url: string): void => {
      if (isAllowedLmsDraftNavigation(url)) return
      event.preventDefault()
      logWarn('security', '已拦截 LMS 提交窗口越权跳转', { url })
    }
    win.webContents.on('will-navigate', guardNavigation)
    win.webContents.on('will-redirect', guardNavigation)
    // Electron 45：will-frame-navigate 覆盖 iframe 子框架，事件参数是带 url 的 details 对象。
    win.webContents.on('will-frame-navigate', (details) => {
      const url = String(details.url ?? '')
      if (url === 'about:blank' || url === 'about:srcdoc') return
      if (isAllowedLmsDraftNavigation(url)) return
      details.preventDefault()
      logWarn('security', '已拦截 LMS 提交窗口子框架越权跳转', { url })
    })
    await win.loadURL(target)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const script = `(function (text) {
      const box = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], .ql-editor, .ProseMirror'))
        .find(function (node) { return node.offsetParent !== null })
      if (!box) return false
      if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
          || Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(box, text)
        box.dispatchEvent(new Event('input', { bubbles: true }))
        box.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      }
      box.focus()
      box.innerHTML = text.split('\\n').map(function (line) {
        return '<p>' + line.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</p>'
      }).join('')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })(${JSON.stringify(content)})`
    const filled = Boolean(await win.webContents.executeJavaScript(script, true).catch(() => false))
    return {
      filled,
      message: filled
        ? '草稿已填入 LMS 编辑器，请你在窗口里核对后点提交'
        : '已打开 LMS 作业页，但没找到可填写的编辑器，请手动粘贴草稿'
    }
  }
}
