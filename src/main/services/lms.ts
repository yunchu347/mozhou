import { session } from 'electron'
import type { AssignmentTask, LmsCourse, LmsSyncResult, UserProfile } from '../../shared/types'
import { Store } from './database'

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

function cleanCourseName(value: string): string {
  return value.replace(/\{\{[^}]+\}\}/g, '').trim() || value
}

function mapCourses(payload: unknown): LmsCourse[] {
  const root = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const raw = asArray(root.courses ?? root.data ?? root.items ?? payload)
  const courses: LmsCourse[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const id = Number(pick(row, ['id', 'course_id', 'courseId'], 0))
    const rawName = String(pick(row, ['name', 'title', 'course_name', 'courseName'], '') ?? '').trim()
    const name = cleanCourseName(rawName)
    if (!id || !name) continue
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
  return courses
}

function isSubmitted(activity: Record<string, unknown>): boolean {
  return Boolean(
    pick(activity, ['is_completed', 'completed', 'is_submitted', 'submitted', 'user_submitted'], false) ||
    Number(pick(activity, ['user_submit_count', 'submit_count', 'submission_count'], 0)) > 0
  )
}

function mapTasks(course: LmsCourse, activitiesPayload: unknown): AssignmentTask[] {
  const root = (activitiesPayload && typeof activitiesPayload === 'object' ? activitiesPayload : {}) as Record<string, unknown>
  const activities = asArray(root.activities ?? root.data ?? activitiesPayload)
  const tasks: AssignmentTask[] = []
  for (const item of activities) {
    if (!item || typeof item !== 'object') continue
    const activity = item as Record<string, unknown>
    const type = String(pick(activity, ['type', 'activity_type', 'activityType'], '') ?? '').toLowerCase()
    if (!['homework', 'exam', 'file_upload', 'file-upload', 'essay'].includes(type)) continue
    if (isSubmitted(activity)) continue
    const closed = Boolean(pick(activity, ['is_closed', 'closed', 'is_closed_for_examinee'], false))
    if (closed) continue
    const dueAt = parseDate(pick(activity, ['end_time', 'endTime', 'due_at', 'dueAt', 'deadline']))
    if (dueAt && Date.parse(dueAt) < Date.now()) continue
    const activityId = Number(pick(activity, ['id', 'activity_id', 'activityId'], 0))
    const title = String(pick(activity, ['title', 'name'], '未命名作业') ?? '未命名作业')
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
      artifacts: []
    })
  }
  return tasks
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
    const coursesResponse = await getJson('/api/my-courses')
    if (coursesResponse.status === 401 || coursesResponse.status === 403) {
      return { authenticated: false, courses: [], tasks: [], seenTaskIds: [], message: 'LMS 登录态已失效，请在应用内完成统一身份认证' }
    }
    if (coursesResponse.status !== 200) {
      return { authenticated: false, courses: [], tasks: [], seenTaskIds: [], message: `LMS 返回 ${coursesResponse.status}` }
    }
    const courses = mapCourses(coursesResponse.body)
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
        if (response.status !== 200) return []
        body = response.body
        this.activityCache.set(course.id, { at: Date.now(), body })
      }
      const candidates = mapTasks(course, body)
      const checked = await mapLimit(candidates, 8, async (task) => {
        const detail = await getJsonRetry(`/api/activities/${task.activityId}`)
        if (detail.status === 200 && isSubmitted(detail.body as Record<string, unknown>)) return null
        return task
      })
      return checked.filter((task): task is AssignmentTask => Boolean(task))
    })
    for (const tasksForCourse of results) {
      for (const task of tasksForCourse) taskMap.set(task.id, task)
    }
    const tasks = [...taskMap.values()]
    for (const task of tasks) this.store.upsertTask(task)
    for (const course of courses) {
      const pending = tasks.filter((task) => task.courseId === course.id).length
      if (pending) course.pending = pending
    }
    return {
      authenticated: true,
      courses,
      tasks,
      seenTaskIds: tasks.map((task) => task.id),
      message: tasks.length ? `已发现 ${tasks.length} 项待处理任务` : '当前没有新的待处理任务'
    }
  }
}
