/**
 * LMS 同步完整性断言。
 *
 * 静态层：LmsSyncResult 必须有 complete 字段；taskEngine.applySync 必须在
 * complete !== true 时跳过 reconcile 并写「同步不完整，未对账」审计。
 * 运行时层：mock fetch 覆盖课程非 200、活动非 200、空 200、畸形 200 四种
 * 失败形态，再用真实 node:sqlite Store 验证 approved/submitting 状态不变、
 * 到期任务不会被误标 expired。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? `（${detail}）` : ''}`)
}

function transpile(rel) {
  return ts.transpileModule(read(rel), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    },
    fileName: resolve(root, rel)
  }).outputText
}

function loadModule(rel, mocks = {}) {
  const module = { exports: {} }
  const require = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) return mocks[specifier]
    throw new Error(`unexpected require(${JSON.stringify(specifier)}) in ${rel}`)
  }
  const run = new Function('require', 'module', 'exports', '__filename', '__dirname', transpile(rel))
  run(require, module, module.exports, resolve(root, rel), dirname(resolve(root, rel)))
  return module.exports
}

// ---------- 1. 静态断言 ----------
const types = read('src/shared/types.ts')
const lmsSource = read('src/main/services/lms.ts')
const taskEngine = read('src/main/services/taskEngine.ts')
const packageJson = JSON.parse(read('package.json'))
check('LmsSyncResult 必须有 complete 字段', /complete\?:\s*boolean/.test(types))
check('LmsSyncResult 必须保留 errors 明细', /errors\?:\s*string\[\]/.test(types))
check('lms.sync 必须按错误数计算 complete', /complete:\s*errors\.length === 0/.test(lmsSource))
check('activities=[] 不得记成同步错误', !/活动列表为空（200）/.test(lmsSource))
check(
  'taskEngine.applySync 必须按 complete 拦住 reconcile',
  /result\.complete !== true/.test(taskEngine) && /同步不完整，未对账/.test(taskEngine)
)
check(
  'pnpm test 必须接入 check-lms-sync.mjs',
  /node scripts\/check-lms-sync\.mjs/.test(packageJson.scripts.test)
)

// ---------- 2. lms.sync 四种失败形态 ----------
const electronMock = {
  BrowserWindow: class {},
  session: {
    fromPartition: () => ({ cookies: { get: async () => [] } })
  }
}
const { LmsService } = loadModule('src/main/services/lms.ts', {
  electron: electronMock,
  '../../shared/courseName': loadModule('src/shared/courseName.ts'),
  './database': { Store: class {} },
  './lmsEndpoint': loadModule('src/main/services/lmsEndpoint.ts'),
  './logger': { logWarn: () => undefined }
})

function makeService() {
  const store = {
    getSettings: () => ({ lmsSubmitEndpoint: '' }),
    getCachedCourses: () => [],
    getCachedProfile: () => null,
    saveCourses: () => undefined,
    saveProfile: () => undefined,
    listTasks: () => [],
    mergeSyncedTask: () => undefined
  }
  return new LmsService(store)
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function withFetch(handler, run) {
  const original = globalThis.fetch
  globalThis.fetch = handler
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

const future = new Date(Date.now() + 86_400_000).toISOString()

{
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) return new Response('boom', { status: 500 })
      return json({})
    },
    () => service.sync({ force: true })
  )
  check(
    '课程非200：complete=false 且保留错误',
    result.complete === false && result.authenticated === false && (result.errors?.length ?? 0) > 0
  )
}

{
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) return json({ data: [{ id: 1, name: '测试课程' }] })
      return new Response('activity-down', { status: 502 })
    },
    () => service.sync({ force: true })
  )
  check(
    '活动非200：complete=false 且保留错误',
    result.complete === false && result.errors?.some((item) => /活动列表返回 502/.test(item))
  )
}

{
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) return json({ data: [{ id: 1, name: '测试课程' }] })
      return new Response('', { status: 200 })
    },
    () => service.sync({ force: true })
  )
  check(
    '空200：complete=false 且保留错误',
    result.complete === false && result.errors?.some((item) => /空响应/.test(item))
  )
}

{
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) return json({ data: [{ id: 1, name: '测试课程' }] })
      return new Response('{not-json', { status: 200 })
    },
    () => service.sync({ force: true })
  )
  check(
    '畸形200：complete=false 且保留错误',
    result.complete === false && result.errors?.some((item) => /格式畸形/.test(item))
  )
}

{
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) return json({ data: [{ id: 1, name: '测试课程' }] })
      if (url.endsWith('/api/courses/1/activities')) {
        return json({
          activities: [
            { id: 100, type: 'homework', title: '测试作业', end_time: future, description: '题干' }
          ]
        })
      }
      return json({ is_submitted: false })
    },
    () => service.sync({ force: true })
  )
check(
    '完整同步：complete=true 且解析出任务',
    result.complete === true && result.tasks.length === 1 && (result.errors?.length ?? 0) === 0
  )
}

{
  // activityId=0 / 缺失 id 的作业活动不得生成 lms-<course>-0，且本轮必须标记不完整。
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) return json({ data: [{ id: 1, name: '测试课程' }] })
      if (url.endsWith('/api/courses/1/activities')) {
        return json({
          activities: [
            { id: 0, type: 'homework', title: '零 id 作业', end_time: future },
            { type: 'homework', title: '缺 id 作业', end_time: future },
            { id: 100, type: 'homework', title: '正常作业', end_time: future }
          ]
        })
      }
      return json({ is_submitted: false })
    },
    () => service.sync({ force: true })
  )
  check(
    '活动 id<=0：不落任务、统计 invalid 且 complete=false',
    result.tasks.length === 1 &&
      result.tasks.every((task) => task.activityId > 0) &&
      result.complete === false &&
      (result.errors ?? []).some((item) => /2 条活动缺少有效 id/.test(item)),
    `tasks=${result.tasks.length}, complete=${result.complete}, errors=${(result.errors ?? []).join('|')}`
  )
}

{
  // 课程行缺 id / 缺名称时 mapCourses 以前静默跳过且 complete 仍为 true；
  // 现在必须统计无效课程并让本轮同步不完整。
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) {
        return json({
          data: [
            { id: 1, name: '正常课程' },
            { id: 0, name: '零 id 课程' },
            { id: 2, name: '   ' },
            'not-an-object'
          ]
        })
      }
      return json({ activities: [] })
    },
    () => service.sync({ force: true })
  )
  check(
    '课程畸形行：跳过但统计 invalid、complete=false',
    result.courses.length === 1 &&
      result.courses[0]?.id === 1 &&
      result.complete === false &&
      (result.errors ?? []).some((item) => /3 门课程格式无效/.test(item)),
    `courses=${result.courses.length}, complete=${result.complete}, errors=${(result.errors ?? []).join('|')}`
  )
}

{
  // 合法的空活动列表：课程存在但当前没有作业，complete 必须为 true。
  const service = makeService()
  const result = await withFetch(
    async (input) => {
      const url = String(input)
      if (url.endsWith('/api/my-courses')) return json({ data: [{ id: 1, name: '空课程' }] })
      return json({ activities: [] })
    },
    () => service.sync({ force: true })
  )
  check(
    'activities=[]：complete=true 且无错误',
    result.complete === true && (result.errors?.length ?? 0) === 0 && result.tasks.length === 0
  )
}

// ---------- 3. taskEngine.applySync 不完整时不得对账 ----------
function makeTask(overrides = {}) {
  return {
    id: 'task-1',
    courseId: 1,
    courseName: '测试课程',
    activityId: 100,
    title: '测试作业',
    type: 'homework',
    status: 'detected',
    detectedAt: new Date().toISOString(),
    reviewPasses: [],
    artifacts: [],
    ...overrides
  }
}

let tempRoot = ''
let store = null
try {
  tempRoot = mkdtempSync(join(tmpdir(), 'mozhou-lms-sync-'))
  const dbModule = loadModule('src/main/services/database.ts', {
    electron: { app: { getPath: () => tempRoot } },
    'node:module': { createRequire },
    'node:path': { join },
    'node:fs': { mkdirSync },
    '../../shared/auditRedaction': loadModule('src/shared/auditRedaction.ts'),
    '../../shared/courseName': loadModule('src/shared/courseName.ts'),
    './logger': { logWarn: () => undefined }
  })
  store = new dbModule.Store()
  const overdue = '2020-01-01T00:00:00.000Z'
  store.upsertTask(makeTask({ id: 'keep-approved', status: 'approved', dueAt: future }))
  store.upsertTask(makeTask({ id: 'keep-submitting', status: 'submitting', dueAt: future }))
  store.upsertTask(makeTask({ id: 'keep-collecting', status: 'collecting', dueAt: overdue }))

  const { TaskEngine } = loadModule('src/main/services/taskEngine.ts', {
    './draft': { DraftService: class {} },
    './autoSubmit': loadModule('src/main/services/autoSubmit.ts'),
    './lms': { LmsService: class {} },
    './notifier': { Notifier: class {} },
    './database': { Store: class {} },
    './errors': loadModule('src/main/services/errors.ts')
  })
  const engine = new TaskEngine(store, {}, { notify: () => undefined }, () => store.getSettings())
  engine.applySync({
    authenticated: true,
    courses: [],
    tasks: [],
    seenTaskIds: [],
    complete: false,
    errors: ['课程「测试课程」活动列表返回 500'],
    message: '同步不完整'
  })
  const statusOf = (id) => store.listTasks().find((task) => task.id === id)?.status
  check('不完整同步：approved 不被改写', statusOf('keep-approved') === 'approved')
  check('不完整同步：submitting 不被改写', statusOf('keep-submitting') === 'submitting')
  check('不完整同步：到期任务不误标 expired', statusOf('keep-collecting') === 'collecting')
  const audits = store.listAuditLogs({ action: 'task.sync.incomplete', limit: 10 })
  check(
    '不完整同步：审计写明未对账',
    audits.length === 1 && audits[0].detail.includes('同步不完整，未对账')
  )
  // 同一错误指纹连续刷：10 分钟内只写一条，避免 30 秒一次同步刷屏。
  engine.applySync({
    authenticated: true,
    courses: [],
    tasks: [],
    seenTaskIds: [],
    complete: false,
    errors: ['课程「测试课程」活动列表返回 500'],
    message: '同步不完整'
  })
  const throttled = store.listAuditLogs({ action: 'task.sync.incomplete', limit: 10 })
  check('同一错误指纹 10 分钟内只记一条审计', throttled.length === 1, `实际 ${throttled.length}`)
  engine.applySync({
    authenticated: true,
    courses: [],
    tasks: [],
    seenTaskIds: [],
    complete: false,
    errors: ['另一种错误'],
    message: '同步不完整'
  })
  const changed = store.listAuditLogs({ action: 'task.sync.incomplete', limit: 10 })
  check('错误指纹变化恢复记审计', changed.length === 2, `实际 ${changed.length}`)

  // approved 任务仍在同步结果中时必须保持 approved（merge 不重置本地状态）。
  engine.applySync({
    authenticated: true,
    courses: [],
    tasks: [makeTask({ id: 'keep-approved', status: 'detected', dueAt: future })],
    seenTaskIds: ['keep-approved', 'keep-submitting'],
    complete: true,
    errors: [],
    message: '完整'
  })
  check('approved 任务正常对账后保持 approved', statusOf('keep-approved') === 'approved')

  // 对照：complete=true 时对账必须恢复运行，避免一刀切把功能关死。
  engine.applySync({
    authenticated: true,
    courses: [],
    tasks: [],
    seenTaskIds: [],
    complete: true,
    errors: [],
    message: '完整'
  })
  check('完整同步：对账恢复，过期任务归档 expired', statusOf('keep-collecting') === 'expired')
} catch (error) {
  failures.push(`运行时断言异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  try {
    store?.close()
  } catch {
    // ignore
  }
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true })
}

if (failures.length) {
  console.error('LMS sync assertions FAILED:')
  for (const item of failures) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('lms sync assertions ok')
