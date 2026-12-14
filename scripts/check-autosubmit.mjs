/**
 * 作业确认闸自动化的静态断言 + 生产路径运行时断言。
 *
 * 与 check-security.mjs 同风格：先断言主进程/设置/渲染层里可被重构悄悄破坏的
 * 不变量；随后用 TypeScript 转译真实源文件，在 Node 里跑生产路径：
 *  - taskEngine.submit / approve / draftTask / saveDraft / reconcile 的真实分支；
 *  - lms.submitText 的复核分支（未 confirmed 时绝不给 succeeded）；
 *  - autoSubmit 的纯函数 verdictFromSubmission / isAllPassed。
 * 这样不再只断言 helper 的字符串，而是断言真正会写库的那条路径。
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
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

const autoSubmit = read('src/main/services/autoSubmit.ts')
const taskEngine = read('src/main/services/taskEngine.ts')
const lms = read('src/main/services/lms.ts')
const database = read('src/main/services/database.ts')
const settingsPage = read('src/renderer/pages/SettingsPage.tsx')
const lmsPage = read('src/renderer/pages/LmsPage.tsx')
const contracts = read('src/shared/contracts.ts')
const preload = read('src/preload/index.ts')
const main = read('src/main/index.ts')
const validators = read('src/main/ipc/validators.ts')
const docs = read('docs/REGRESSION-1.11.0.md')

/** 取一段源码：从 startMarker 到 endMarker（不含 endMarker）。 */
function block(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker)
  if (start < 0) return ''
  const end = source.indexOf(endMarker, start + startMarker.length)
  return source.slice(start, end < 0 ? source.length : end)
}

// --- 1. autoSubmitAfterConfirm 默认 false，且是可校验的布尔设置 ---
check(
  'autoSubmitAfterConfirm 默认必须为 false',
  /autoSubmitAfterConfirm:\s*false/.test(database)
)
check(
  'autoSubmitAfterConfirm 必须进入设置白名单',
  /'autoSubmitAfterConfirm'/.test(validators)
)
check(
  'autoSubmitAfterConfirm 必须是布尔校验',
  /autoSubmitAfterConfirm'[\s\S]{0,200}?typeof rawValue !== 'boolean'/.test(validators)
)

// --- 2. confirmBeforeSubmit 硬闸保持 true ---
check(
  'confirmBeforeSubmit 必须被强制 true',
  /result\.confirmBeforeSubmit\s*=\s*true/.test(database)
)
check(
  '自动提交守卫必须要求 confirmBeforeSubmit === true',
  /settings\.confirmBeforeSubmit\s*!==\s*true[\s\S]{0,40}return false/.test(autoSubmit)
)
check(
  'taskEngine.submit 生产路径也必须检查 confirmBeforeSubmit === true',
  /task\.status\s*!==\s*'approved'\s*\|\|\s*settings\.confirmBeforeSubmit\s*!==\s*true/.test(
    block(taskEngine, 'async submit(id: string)', 'reviewDetail(')
  )
)

// --- 3. 未过三审不能 approved：isApprovable 要求 awaiting-review + 三审全过 ---
check(
  'isApprovable 必须是 awaiting-review 且三审全过',
  /status\s*===\s*'awaiting-review'\s*&&\s*isAllPassed/.test(autoSubmit)
)
check(
  'isAllPassed 必须要求审校全部 passed（≥3 条）',
  /passes\.length\s*>=\s*3/.test(autoSubmit) && /passes\.every\([\s\S]{0,80}status\s*===\s*'passed'/.test(autoSubmit)
)
check(
  '批量确认必须用 pickApprovable 过滤',
  /pickApprovable\(this\.store\.listTasks\(\)\)/.test(taskEngine)
)
check(
  '批量确认循环内仍需再次校验 isApprovable',
  /for \(const task of candidates\) \{[\s\S]{0,200}isApprovable\(task\)/.test(taskEngine)
)
check(
  'pickApprovable 必须基于 isApprovable',
  /pickApprovable[\s\S]{0,80}filter\(isApprovable\)/.test(autoSubmit)
)
check(
  '单个 approve 生产路径必须调用 isApprovable',
  /if \(!isApprovable\(task\)\)/.test(block(taskEngine, 'approve(id: string)', 'approveAll()'))
)
check(
  'draftTask 必须调用 isAllPassed（不能只用 passes.every）',
  /isAllPassed\(\{ \.\.\.task, reviewPasses: passes \}\)/.test(
    block(taskEngine, 'async draftTask(id: string)', 'saveDraft(id: string')
  )
)
check(
  'saveDraft 必须调用 isAllPassed（不能只用 passes.every）',
  /isAllPassed\(\{ \.\.\.task, reviewPasses: passes \}\)/.test(
    block(taskEngine, 'saveDraft(id: string', 'async submit(id: string)')
  )
)

// --- 4. 无回执不能 submitted：verdict 只认带回执的 succeeded ---
check(
  'canAutoSubmit 只放行 approved 任务',
  /task\.status\s*!==\s*'approved'[\s\S]{0,20}return false/.test(autoSubmit)
)
check(
  'canAutoSubmit 要求草稿正文非空',
  /content\s*&&\s*content\.length > 0/.test(autoSubmit)
)
check(
  'verdict 只在 succeeded 且带回执号时判 submitted',
  /submission\?\.status\s*===\s*'succeeded'\s*&&\s*submission\.receiptId\)\s*return 'submitted'/.test(autoSubmit)
)
check(
  '提交复核失败必须记 unknown，绝不写 submitted',
  /return 'unknown'/.test(autoSubmit)
)

// --- 5. 生产路径：taskEngine 必须调用 verdictFromSubmission，lms 未确认不得 succeeded ---
const submitBody = block(taskEngine, 'async submit(id: string)', 'reviewDetail(')
check(
  'taskEngine.submit 必须导入并调用 verdictFromSubmission',
  /verdictFromSubmission/.test(taskEngine) &&
    /verdictFromSubmission\(submission\)/.test(submitBody) &&
    /verdict === 'submitted'/.test(submitBody)
)
check(
  'taskEngine.submit 不得仅凭 result.status === succeeded 直接写 submitted',
  !/if\s*\(\s*result\.status\s*===\s*'succeeded'\s*\)/.test(submitBody)
)
const lmsSubmitBody = block(lms, 'async submitText(', 'async openDraftWindow(')
const lmsConfirmed = lmsSubmitBody.slice(lmsSubmitBody.indexOf('if (!confirmed)'))
check(
  'lms.submitText 未 confirmed 时必须返回 unknown',
  lmsConfirmed.length > 0 && /status:\s*'unknown'/.test(lmsConfirmed)
)
check(
  'lms.submitText 不再把「有回执号但未确认」当 succeeded',
  !/if \(!confirmed && !receiptId\)/.test(lms)
)

// --- 6. reconcile 不得伪造 submitted ---
const reconcileBody = block(taskEngine, 'reconcile(seenTaskIds: string[])', 'private advanceCooldowns')
check(
  'reconcile 不得写 submitted',
  !/updateTaskStatus\([^)]*'submitted'/.test(reconcileBody)
)
check(
  'reconcile 对 approved/submitting 记 unknown 并留人工复核',
  /task\.status === 'approved' \|\| task\.status === 'submitting'/.test(reconcileBody) &&
    /updateTaskStatus\(task\.id, 'unknown'/.test(reconcileBody)
)
check(
  'reconcile 对未到期但不存在的任务记 unknown',
  /dueInFuture[\s\S]{0,220}updateTaskStatus\(task\.id, 'unknown'/.test(reconcileBody)
)

// --- 7. 冷却与自动草稿上限保持 ---
check(
  '发布后冷却可被 cooldownReady 判定',
  /export function cooldownReady/.test(autoSubmit) && /detected \+ delaySec \* 1000/.test(autoSubmit)
)
check(
  '自动草稿数量上限 20 保持',
  /slice\(0, 20\)/.test(taskEngine)
)
check(
  '自动提交只在设置开启时执行',
  /if \(settings\.autoSubmitAfterConfirm\) await this\.autoSubmitPass/.test(taskEngine)
)

// --- 8. IPC 通道全链路同步 ---
check('契约里必须有 tasks:approve-all', /tasksApproveAll:\s*'tasks:approve-all'/.test(contracts))
check('AppApi 暴露 approveAllTasks', /approveAllTasks:\s*\(\)\s*=>\s*Promise<ApproveAllResult>/.test(contracts))
check('主进程注册 tasksApproveAll', /IPC\.tasksApproveAll/.test(main))
check('preload 暴露 tasksApproveAll', /IPC\.tasksApproveAll/.test(preload))

// --- 8b. 人工提交窗口：专用通道与职责边界 ---
check('契约里必须有 tasks:open-window', /tasksOpenWindow:\s*'tasks:open-window'/.test(contracts))
check(
  'AppApi 暴露 openManualWindow',
  /openManualWindow:\s*\(id: string\)\s*=>\s*Promise<ManualWindowResult>/.test(contracts)
)
check('主进程注册 tasksOpenWindow', /IPC\.tasksOpenWindow/.test(main))
check(
  'preload 暴露 tasksOpenWindow',
  /openManualWindow: \(id: string\): Promise<ManualWindowResult> => invoke\(IPC\.tasksOpenWindow, id\)/.test(preload)
)
const manualWindowBody = block(taskEngine, 'async openManualWindow(', 'skip(id: string)')
check(
  'openManualWindow 不要求 approved',
  manualWindowBody.length > 0 && !/task\.status\s*!==\s*'approved'/.test(manualWindowBody)
)
check(
  'openManualWindow 必须直接调用 lms.openDraftWindow',
  /this\.lms[\s\S]{0,120}openDraftWindow\(task, content\)/.test(manualWindowBody)
)
check(
  'openManualWindow 不写提交回执、不改变任务状态',
  !/submission\s*:/.test(manualWindowBody) &&
    !/updateTaskPayload\(/.test(manualWindowBody) &&
    !/updateTaskStatus\(/.test(manualWindowBody)
)
check(
  'openManualWindow 草稿为空必须拒绝',
  /if \(!content\)[\s\S]{0,160}VALIDATION_FAILED/.test(manualWindowBody)
)
const openDraftBody = block(lms, 'async openDraftWindow(', 'const win = new BrowserWindow')
check(
  'openDraftWindow 必须通过 LMS 同源解析器选择 URL',
  /resolveLmsDraftUrl\(task\.url/.test(openDraftBody) &&
    /export function resolveLmsDraftUrl[\s\S]{0,900}new URL\(/.test(lms)
)
check(
  '附件/视频任务不得自动提交',
  /task\.type === 'file-upload' \|\| task\.type === 'video'\) return false/.test(autoSubmit)
)

// --- 9. UI：设置开关默认关 + LmsPage 批量确认入口与弹窗 ---
check('设置页有作业确认与自动提交开关', /作业确认与自动提交/.test(settingsPage) && /settings\.autoSubmitAfterConfirm/.test(settingsPage))
check('设置页展示「提交前必须由我确认」', /提交前必须由我确认/.test(settingsPage))
check('LmsPage 有一键确认入口', /onApproveAll/.test(lmsPage) && /一键确认/.test(lmsPage))
check('LmsPage 一键确认只在有可确认任务时显示', /approvableCount > 0 \?/.test(lmsPage))
check('LmsPage 有确认弹窗', /modal-backdrop/.test(lmsPage) && /role="dialog"/.test(lmsPage))
check(
  'LmsPage 草稿面板提交按钮只在 approved 显示',
  /task\.status === 'approved' \? \(/.test(lmsPage) &&
    !/task\.status === 'awaiting-review' \|\| task\.status === 'approved'/.test(lmsPage)
)
check(
  'LmsPage submitting 的「打开提交窗口」改调 openManualWindow',
  /task\.status === 'submitting' \? \([\s\S]{0,260}?onOpenManualWindow\(task\.id\)/.test(lmsPage) &&
    !/task\.status === 'submitting' \? \([\s\S]{0,260}?onSubmit\(task\.id\)/.test(lmsPage)
)
check(
  'LmsPage 对附件/视频任务显示本版不自动提交提示',
  /function isManualOnly\(task: AssignmentTask\): boolean/.test(lmsPage) &&
    /本版不自动提交/.test(lmsPage) &&
    /打开人工提交窗口/.test(lmsPage)
)

// --- 10. 文档口径 ---
check('回归文档写明 20 个未读会话 / 796 条未读消息', /20 个未读会话 \/ 796 条未读消息/.test(docs))
check('回归文档不再写「796 条未读会话数据」', !/796 条未读会话数据/.test(docs))
check(
  '回归文档把确认表述归到 SettingsPage，LmsPage 为条件式一键确认（N）',
  /SettingsPage 显示「提交前必须由我确认」/.test(docs) && /一键确认（N）/.test(docs)
)

// --- 10b. LMS 同步只合并元数据：同步路径不得整行覆盖本地流程状态 ---
const lmsSyncBody = block(lms, 'async sync(options', 'async submitText')
check(
  'lms.sync 必须走 mergeSyncedTask，不得整行 upsertTask',
  /mergeSyncedTask\(/.test(lmsSyncBody) && !/\.upsertTask\(/.test(lmsSyncBody)
)
const newTaskIndex = lmsSyncBody.indexOf('newTaskIds')
const mergeTaskIndex = lmsSyncBody.indexOf('mergeSyncedTask(')
check(
  'lms.sync 必须在 mergeSyncedTask 之前计算 newTaskIds',
  newTaskIndex >= 0 && mergeTaskIndex >= 0 && newTaskIndex < mergeTaskIndex,
  `newTaskIds=${newTaskIndex}, merge=${mergeTaskIndex}`
)
const applySyncBody = block(taskEngine, 'applySync(result: LmsSyncResult)', 'reconcile(seenTaskIds')
check(
  'taskEngine.applySync 必须走 mergeSyncedTask，不得整行 upsertTask',
  /mergeSyncedTask\(/.test(applySyncBody) && !/\.upsertTask\(/.test(applySyncBody)
)
check(
  'taskEngine 六个业务 upsertTask 调用点保持整行语义',
  (taskEngine.match(/this\.store\.upsertTask\(/g) ?? []).length === 6
)
const mergeTaskBody = block(database, 'mergeSyncedTask(task: AssignmentTask)', 'updateTaskPayload(')
check(
  'database.mergeSyncedTask 不写 status/review_passes/draft/submission/detected_at',
  /mergeSyncedTask\(task: AssignmentTask\): void/.test(database) &&
    !/status\s*=/.test(mergeTaskBody) &&
    !/review_passes\s*=/.test(mergeTaskBody) &&
    !/draft\s*=/.test(mergeTaskBody) &&
    !/submission\s*=/.test(mergeTaskBody) &&
    !/detected_at\s*=/.test(mergeTaskBody)
)

// =====================================================================
// 生产路径运行时断言：用 TypeScript 转译真实源文件并在 Node 里执行。
// =====================================================================
function transpile(rel) {
  const source = read(rel)
  return ts.transpileModule(source, {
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

function makeTask(overrides = {}) {
  return {
    id: 'task-1',
    courseId: 1,
    courseName: '测试课程',
    activityId: 100,
    title: '测试作业',
    type: 'homework',
    status: 'approved',
    detectedAt: new Date().toISOString(),
    reviewPasses: [
      { name: '一审', status: 'passed' },
      { name: '二校', status: 'passed' },
      { name: '三审', status: 'passed' }
    ],
    artifacts: [],
    draft: {
      content: '正文',
      promptExcerpt: '题干',
      generatedAt: new Date().toISOString(),
      origin: 'llm',
      edits: 0
    },
    ...overrides
  }
}

function makeStore(tasks, settings) {
  const map = new Map(tasks.map((task) => [task.id, task]))
  const audits = []
  return {
    map,
    audits,
    getSettings: () => settings,
    listTasks: () => [...map.values()],
    updateTaskStatus(id, status, note) {
      const task = map.get(id)
      if (!task) return
      task.status = status
      if (note !== undefined) task.note = note
    },
    updateTaskPayload(id, patch) {
      const task = map.get(id)
      if (!task) return
      if (patch.brief !== undefined) task.brief = patch.brief
      if (patch.draft !== undefined) task.draft = patch.draft
      if (patch.submission !== undefined) task.submission = patch.submission
    },
    upsertTask(task) {
      map.set(task.id, task)
    },
    audit(action, id, detail) {
      audits.push({ action, id, detail })
    }
  }
}

function makeHarness({ tasks, settings, submitResult, generateResult, reviewResult }) {
  const store = makeStore(tasks, settings)
  const calls = { submit: 0, openDraftWindow: 0, generate: 0, reviewEdited: 0 }
  const draftBehavior = {
    generate: async () => {
      calls.generate += 1
      return generateResult ?? { draft: makeTask().draft, passes: [] }
    },
    reviewEdited: () => {
      calls.reviewEdited += 1
      return reviewResult ?? { draft: makeTask().draft, passes: [] }
    }
  }
  const mocks = {
    './draft': {
      DraftService: class {
        async generate() {
          return draftBehavior.generate()
        }
        reviewEdited() {
          return draftBehavior.reviewEdited()
        }
      }
    },
    './autoSubmit': loadModule('src/main/services/autoSubmit.ts'),
    './lms': { LmsService: class {} },
    './notifier': { Notifier: class {} },
    './database': { Store: class {} },
    './errors': loadModule('src/main/services/errors.ts')
  }
  const { TaskEngine } = loadModule('src/main/services/taskEngine.ts', mocks)
  const lmsService = {
    async submitText() {
      calls.submit += 1
      return submitResult
    },
    async openDraftWindow() {
      calls.openDraftWindow += 1
      return { filled: true, message: '已填入' }
    }
  }
  const notifier = { notify() {} }
  const engine = new TaskEngine(store, lmsService, notifier, () => settings)
  return { engine, store, calls }
}

const baseSettings = {
  confirmBeforeSubmit: true,
  autoSubmitAfterConfirm: true,
  processingDelaySec: 0
}

// --- 11. 纯函数运行时断言 ---
const helpers = loadModule('src/main/services/autoSubmit.ts')
check('运行时：isAllPassed 空数组必须 false', helpers.isAllPassed(makeTask({ reviewPasses: [] })) === false)
check(
  '运行时：isAllPassed 三条全 passed 才 true',
  helpers.isAllPassed(makeTask()) === true
)
check(
  '运行时：isAllPassed 有一条 failed 必须 false',
  helpers.isAllPassed(
    makeTask({
      reviewPasses: [
        { name: '一审', status: 'passed' },
        { name: '二校', status: 'failed' },
        { name: '三审', status: 'passed' }
      ]
    })
  ) === false
)
check(
  '运行时：verdict 无回执必须 unknown',
  helpers.verdictFromSubmission({ status: 'succeeded', message: 'ok', attemptedAt: '' }) === 'unknown'
)
check(
  '运行时：verdict 有回执必须 submitted',
  helpers.verdictFromSubmission({ status: 'succeeded', receiptId: 'R-1', message: 'ok', attemptedAt: '' }) === 'submitted'
)
check(
  '运行时：verdict failed 即使有回执也必须 unknown',
  helpers.verdictFromSubmission({ status: 'failed', receiptId: 'R-2', message: 'bad', attemptedAt: '' }) === 'unknown'
)

// --- 12. taskEngine.submit 生产路径 ---
{
  const { engine, store, calls } = makeHarness({
    tasks: [makeTask({ status: 'awaiting-review' })],
    settings: baseSettings,
    submitResult: { status: 'succeeded', receiptId: 'R-OK', message: 'ok' }
  })
  await engine.submit('task-1')
  check('运行时：awaiting-review 不得进入提交', calls.submit === 0 && store.map.get('task-1').status === 'awaiting-review')
}
{
  const { engine, store, calls } = makeHarness({
    tasks: [makeTask({ status: 'approved' })],
    settings: { ...baseSettings, confirmBeforeSubmit: false },
    submitResult: { status: 'succeeded', receiptId: 'R-OK', message: 'ok' }
  })
  await engine.submit('task-1')
  check('运行时：confirmBeforeSubmit=false 不得提交', calls.submit === 0 && store.map.get('task-1').status === 'approved')
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'approved' })],
    settings: baseSettings,
    submitResult: { status: 'succeeded', message: '接口说成功但无回执' }
  })
  const next = await engine.submit('task-1')
  check(
    '运行时：succeeded 无回执不得写 submitted',
    next.status === 'unknown' && next.submission?.status === 'unknown'
  )
  check('运行时：无回执未知态 needsUser=true', next.needsUser === true)
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'approved' })],
    settings: baseSettings,
    submitResult: { status: 'succeeded', receiptId: 'R-OK', message: 'ok' }
  })
  const next = await engine.submit('task-1')
  check(
    '运行时：succeeded + 真实回执才写 submitted',
    next.status === 'submitted' && next.submission?.status === 'succeeded' && next.submission?.receiptId === 'R-OK'
  )
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'approved' })],
    settings: baseSettings,
    submitResult: { status: 'unknown', receiptId: 'R-UNSURE', message: '未确认' }
  })
  const next = await engine.submit('task-1')
  check(
    '运行时：lms 返回 unknown 时不得写 submitted',
    next.status === 'unknown' && next.submission?.status === 'unknown'
  )
}
{
  const { engine, store, calls } = makeHarness({
    tasks: [makeTask({ status: 'approved' })],
    settings: baseSettings,
    submitResult: { status: 'unsupported', message: '未配置接口' }
  })
  const next = await engine.submit('task-1')
  check(
    '运行时：unsupported 走人工窗口并记 unknown',
    calls.openDraftWindow === 1 && next.status === 'submitting' && next.submission?.status === 'unknown'
  )
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'approved' })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: '接口 500' }
  })
  const next = await engine.submit('task-1')
  check(
    '运行时：真实 failed 才记 failed',
    next.status === 'failed' && next.submission?.status === 'failed'
  )
}

// --- 13. approve / draftTask / saveDraft 生产路径 ---
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'awaiting-review', reviewPasses: [{ name: '一审', status: 'passed' }, { name: '二校', status: 'passed' }] })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' }
  })
  engine.approve('task-1')
  check('运行时：只有两条审校不得 approve', store.map.get('task-1').status === 'awaiting-review')
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'awaiting-review' })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' }
  })
  engine.approve('task-1')
  check('运行时：三条全 passed 才能 approve', store.map.get('task-1').status === 'approved')
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'collecting', draft: undefined })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' },
    generateResult: {
      draft: { ...makeTask().draft, origin: 'template' },
      passes: []
    }
  })
  await engine.draftTask('task-1')
  check('运行时：空审校数组不得进 awaiting-review', store.map.get('task-1').status === 'drafting')
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'collecting', draft: undefined })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' },
    generateResult: {
      draft: makeTask().draft,
      passes: [
        { name: '一审', status: 'passed' },
        { name: '二校', status: 'passed' },
        { name: '三审', status: 'passed' }
      ]
    }
  })
  await engine.draftTask('task-1')
  check('运行时：三条全 passed 才进 awaiting-review', store.map.get('task-1').status === 'awaiting-review')
}
{
  const { engine, store } = makeHarness({
    tasks: [makeTask({ status: 'drafting', draft: undefined })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' },
    reviewResult: {
      draft: { ...makeTask().draft, edits: 1 },
      passes: []
    }
  })
  engine.saveDraft('task-1', '改过的正文')
  check('运行时：saveDraft 空审校数组不得进 awaiting-review', store.map.get('task-1').status === 'drafting')
}

// --- 13b. taskEngine.openManualWindow 生产路径：不要求 approved、空草稿拒绝 ---
{
  const { engine, store, calls } = makeHarness({
    tasks: [makeTask({ status: 'drafting' })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' }
  })
  const result = await engine.openManualWindow('task-1')
  check(
    '运行时：openManualWindow 不要求 approved',
    calls.openDraftWindow === 1 && result?.opened === true && store.map.get('task-1').status === 'drafting'
  )
  check(
    '运行时：openManualWindow 不写提交回执、不走接口提交',
    calls.submit === 0 && store.map.get('task-1').submission === undefined
  )
}
{
  const { engine, calls } = makeHarness({
    tasks: [makeTask({ status: 'submitting' })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' }
  })
  const result = await engine.openManualWindow('task-1')
  check('运行时：submitting 状态也能打开人工提交窗口', result?.opened === true && calls.openDraftWindow === 1)
}
{
  const { engine, store, calls } = makeHarness({
    tasks: [makeTask({ status: 'submitting', draft: { ...makeTask().draft, content: '   ' } })],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' }
  })
  let rejected = false
  try {
    await engine.openManualWindow('task-1')
  } catch {
    rejected = true
  }
  check(
    '运行时：openManualWindow 草稿为空必须拒绝',
    rejected && calls.openDraftWindow === 0 && store.map.get('task-1').status === 'submitting'
  )
}
{
  const { engine, calls } = makeHarness({
    tasks: [],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' }
  })
  let rejected = false
  try {
    await engine.openManualWindow('missing')
  } catch {
    rejected = true
  }
  check('运行时：openManualWindow 任务不存在必须拒绝', rejected && calls.openDraftWindow === 0)
}

// --- 14. reconcile 生产路径 ---
{
  const approved = makeTask({ id: 'approved-1', status: 'approved' })
  const future = makeTask({ id: 'future-1', status: 'collecting', dueAt: new Date(Date.now() + 86_400_000).toISOString() })
  const past = makeTask({ id: 'past-1', status: 'collecting', dueAt: new Date(Date.now() - 86_400_000).toISOString() })
  const harness = makeHarness({
    tasks: [approved, future, past],
    settings: baseSettings,
    submitResult: { status: 'failed', message: 'x' }
  })
  harness.engine.reconcile([])
  check(
    '运行时：reconcile 不得把 approved 任务写成 submitted',
    harness.store.map.get('approved-1').status === 'unknown' &&
      harness.store.map.get('approved-1').submission?.status === 'unknown'
  )
  check(
    '运行时：reconcile 未到期但不可见记 unknown',
    harness.store.map.get('future-1').status === 'unknown'
  )
  check(
    '运行时：reconcile 已过期任务才归档 expired',
    harness.store.map.get('past-1').status === 'expired'
  )
}

// --- 15. lms.submitText 生产路径（mock fetch 与 electron） ---
{
  const electronMock = {
    BrowserWindow: class {},
    session: {
      fromPartition: () => ({ cookies: { get: async () => [] } })
    }
  }
  const storeMock = {
    getSettings: () => ({ lmsSubmitEndpoint: '/api/activities/{activityId}/submit' }),
    getCachedCourses: () => [],
    getCachedProfile: () => null
  }
  const lmsModule = loadModule('src/main/services/lms.ts', {
    electron: electronMock,
    '../../shared/courseName': { cleanCourseName: (value) => String(value).replace(/\{\{[^}]+\}\}/g, '').trim() || String(value) },
    './database': { Store: class {} },
    './lmsEndpoint': loadModule('src/main/services/lmsEndpoint.ts'),
    './logger': { logWarn: () => undefined }
  })
  const { LmsService } = lmsModule
  const fallbackDraftUrl = 'https://lms.ahmu.edu.cn/#/course/1/learning-activity/100'
  check(
    'resolveLmsDraftUrl 保留合法 LMS URL',
    lmsModule.resolveLmsDraftUrl('https://lms.ahmu.edu.cn/activity/100', fallbackDraftUrl) ===
      'https://lms.ahmu.edu.cn/activity/100'
  )
  check(
    'resolveLmsDraftUrl 拒绝外部站点',
    lmsModule.resolveLmsDraftUrl('https://evil.example.com/activity/100', fallbackDraftUrl) === fallbackDraftUrl
  )
  check(
    'resolveLmsDraftUrl 拒绝非 http(s) 协议',
    lmsModule.resolveLmsDraftUrl('javascript:alert(1)', fallbackDraftUrl) === fallbackDraftUrl
  )
  check(
    'resolveLmsDraftUrl 接受 LMS 相对路径',
    lmsModule.resolveLmsDraftUrl('/activity/100', fallbackDraftUrl) === 'https://lms.ahmu.edu.cn/activity/100'
  )
  const service = new LmsService(storeMock)
  const task = makeTask()
  const originalFetch = globalThis.fetch

  async function runSubmit(postBody, detailBody, postStatus = 200) {
    const queue = [
      { status: postStatus, body: JSON.stringify(postBody) },
      { status: 200, body: JSON.stringify(detailBody) }
    ]
    globalThis.fetch = async () => {
      const next = queue.shift() ?? { status: 200, body: '{}' }
      return new Response(next.body, { status: next.status, headers: { 'content-type': 'application/json' } })
    }
    try {
      return await service.submitText(task, '正文')
    } finally {
      globalThis.fetch = originalFetch
    }
  }

  const unconfirmedWithReceipt = await runSubmit({ id: 'R-1' }, { is_submitted: false })
  check(
    '运行时：lms 未 confirmed 即使有回执号也返回 unknown',
    unconfirmedWithReceipt.status === 'unknown' && unconfirmedWithReceipt.receiptId === 'R-1'
  )
  const confirmed = await runSubmit({ id: 'R-2' }, { is_submitted: true })
  check(
    '运行时：lms confirmed 才返回 succeeded',
    confirmed.status === 'succeeded' && confirmed.receiptId === 'R-2'
  )
  const unconfirmedNoReceipt = await runSubmit({}, { is_submitted: false })
  check('运行时：lms 未 confirmed 且无回执返回 unknown', unconfirmedNoReceipt.status === 'unknown')
  const httpFailure = await runSubmit({}, {}, 500)
  check('运行时：lms HTTP 失败返回 failed', httpFailure.status === 'failed')
}

// --- 16. LMS 同步合并生产路径：已存在任务的流程状态与草稿不得被覆盖 ---
{
  const tempRoot = mkdtempSync(join(tmpdir(), 'mozhou-sync-'))
  const dbModule = loadModule('src/main/services/database.ts', {
    electron: { app: { getPath: () => tempRoot } },
    'node:module': { createRequire },
    'node:path': { join },
    'node:fs': { mkdirSync },
    '../../shared/auditRedaction': loadModule('src/shared/auditRedaction.ts'),
    '../../shared/courseName': { cleanCourseName: (value) => String(value).replace(/\{\{[^}]+\}\}/g, '').trim() || String(value) },
    './logger': { logWarn: () => {} }
  })
  const store = new dbModule.Store()
  try {
    const detectedAt = '2026-01-01T08:00:00.000Z'
    const passes = [
      { name: '一审', status: 'passed' },
      { name: '二校', status: 'passed' },
      { name: '三审', status: 'passed' }
    ]
    const draft = {
      content: '原始正文不可动',
      promptExcerpt: '题干',
      generatedAt: '2026-01-01T08:00:00.000Z',
      origin: 'llm',
      edits: 2
    }
    store.upsertTask(
      makeTask({
        id: 'sync-approved',
        status: 'approved',
        detectedAt,
        reviewPasses: passes,
        draft,
        needsUser: true,
        note: '等你确认',
        brief: '旧题干',
        dueAt: '2026-12-31T00:00:00.000Z',
        submission: {
          status: 'unknown',
          message: '旧回执',
          attemptedAt: '2026-01-02T00:00:00.000Z',
          channel: 'lms-api'
        }
      })
    )
    const incoming = {
      ...makeTask({
        id: 'sync-approved',
        status: 'detected',
        detectedAt: '2026-02-01T00:00:00.000Z',
        title: '同步后的标题',
        dueAt: '2027-01-15T00:00:00.000Z',
        brief: '同步后的题干',
        url: 'https://lms.ahmu.edu.cn/activity/100'
      }),
      reviewPasses: [],
      draft: undefined,
      submission: undefined
    }
    store.mergeSyncedTask(incoming)
    const merged = store.listTasks().find((task) => task.id === 'sync-approved')
    check('运行时：同步后 approved 状态保留', merged?.status === 'approved')
    check('运行时：同步后草稿正文不变', merged?.draft?.content === '原始正文不可动')
    check('运行时：同步后 reviewPasses 仍 3 条', merged?.reviewPasses?.length === 3)
    check('运行时：同步后 detectedAt 不变', merged?.detectedAt === detectedAt)
    check(
      '运行时：同步更新 LMS 元数据 title/brief/dueAt/url',
      merged?.title === '同步后的标题' &&
        merged?.brief === '同步后的题干' &&
        merged?.dueAt === '2027-01-15T00:00:00.000Z' &&
        merged?.url === 'https://lms.ahmu.edu.cn/activity/100'
    )
    check(
      '运行时：同步保留 submission / needsUser / note',
      merged?.submission?.status === 'unknown' && merged?.needsUser === true && merged?.note === '等你确认'
    )

    for (const status of ['awaiting-review', 'submitting']) {
      const id = `sync-${status}`
      store.upsertTask(makeTask({ id, status, detectedAt, draft: { ...draft, content: `${status}-草稿` } }))
      store.mergeSyncedTask({
        ...makeTask({ id, status: 'detected' }),
        title: `${status}-同步标题`,
        reviewPasses: [],
        draft: undefined
      })
      const after = store.listTasks().find((task) => task.id === id)
      check(
        `运行时：同步后 ${status} 状态与草稿保留`,
        after?.status === status && after?.draft?.content === `${status}-草稿`
      )
    }

    store.mergeSyncedTask({
      ...makeTask({
        id: 'sync-new',
        status: 'detected',
        detectedAt: '2026-03-01T00:00:00.000Z',
        title: '全新作业',
        reviewPasses: []
      }),
      draft: undefined
    })
    const created = store.listTasks().find((task) => task.id === 'sync-new')
    check(
      '运行时：同步新增任务仍为 detected',
      created?.status === 'detected' && created?.reviewPasses?.length === 0 && !created?.draft
    )

    const { TaskEngine } = loadModule('src/main/services/taskEngine.ts', {
      './draft': { DraftService: class {} },
      './autoSubmit': loadModule('src/main/services/autoSubmit.ts'),
      './lms': { LmsService: class {} },
      './notifier': { Notifier: class {} },
      './database': { Store: class {} },
      './errors': loadModule('src/main/services/errors.ts')
    })
    const engine = new TaskEngine(store, {}, { notify() {} }, () => store.getSettings())
    engine.applySync({
      authenticated: true,
      courses: [],
      tasks: [
        {
          ...makeTask({
            id: 'sync-approved',
            status: 'detected',
            detectedAt: '2026-04-01T00:00:00.000Z',
            title: '引擎同步标题',
            reviewPasses: []
          }),
          draft: undefined
        }
      ],
      seenTaskIds: store.listTasks().map((task) => task.id)
    })
    const afterEngine = store.listTasks().find((task) => task.id === 'sync-approved')
    check(
      '运行时：taskEngine.applySync 不覆盖 approved 状态与草稿',
      afterEngine?.status === 'approved' &&
        afterEngine?.draft?.content === '原始正文不可动' &&
        afterEngine?.title === '引擎同步标题'
    )

    const notifications = []
    const engine2 = new TaskEngine(
      store,
      {},
      { notify: (...args) => notifications.push(args) },
      () => store.getSettings()
    )
    engine2.applySync({
      authenticated: true,
      courses: [],
      tasks: [
        {
          ...makeTask({
            id: 'sync-new-notify',
            status: 'detected',
            detectedAt: '2026-04-02T00:00:00.000Z',
            title: '全新的同步任务',
            reviewPasses: []
          }),
          draft: undefined
        }
      ],
      seenTaskIds: [...store.listTasks().map((task) => task.id), 'sync-new-notify'],
      newTaskIds: ['sync-new-notify']
    })
    check(
      '运行时：applySync 对新任务触发通知',
      notifications.filter((args) => args[0] === '墨舟 · 新任务').length === 1
    )
  } finally {
    store.close()
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

// --- 17. lms.sync 同步路径：只合并元数据，不整行覆盖 ---
{
  const electronMock = {
    BrowserWindow: class {},
    session: {
      fromPartition: () => ({ cookies: { get: async () => [] } })
    }
  }
  const merged = []
  let upserts = 0
  const storeMock = {
    getCachedCourses: () => [],
    getCachedProfile: () => ({ name: '同学', school: '安徽医科大学', source: 'local' }),
    saveCourses: () => {},
    saveProfile: () => {},
    listTasks: () => [],
    mergeSyncedTask: (task) => merged.push(task),
    upsertTask: () => {
      upserts += 1
    }
  }
  const { LmsService } = loadModule('src/main/services/lms.ts', {
    electron: electronMock,
    '../../shared/courseName': { cleanCourseName: (value) => String(value).replace(/\{\{[^}]+\}\}/g, '').trim() || String(value) },
    './database': { Store: class {} },
    './lmsEndpoint': loadModule('src/main/services/lmsEndpoint.ts'),
    './logger': { logWarn: () => undefined }
  })
  const service = new LmsService(storeMock)
  service.refreshProfile = async () => storeMock.getCachedProfile()
  const due = new Date(Date.now() + 86_400_000).toISOString()
  const queue = [
    { status: 200, body: { data: [{ id: 1, name: '测试课程' }] } },
    {
      status: 200,
      body: {
        activities: [
          { id: 100, type: 'homework', title: '测试作业', end_time: due, description: '题干' }
        ]
      }
    },
    { status: 200, body: { is_submitted: false } }
  ]
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    const next = queue.shift() ?? { status: 200, body: {} }
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' }
    })
  }
  try {
    const result = await service.sync({ force: true })
    check('运行时：lms.sync 走 mergeSyncedTask 且不调用 upsertTask', merged.length === 1 && upserts === 0)
    check(
      '运行时：lms.sync 新任务仍为 detected',
      merged[0]?.id === 'lms-1-100' && merged[0]?.status === 'detected'
    )
    check('运行时：lms.sync 返回任务清单', result.authenticated === true && result.tasks.length === 1)
    check(
      '运行时：lms.sync 返回合并前计算的新任务 id',
      Array.isArray(result.newTaskIds) && result.newTaskIds.includes('lms-1-100')
    )
  } finally {
    globalThis.fetch = originalFetch
  }
}

if (failures.length) {
  console.error('autosubmit assertions FAILED:')
  for (const line of failures) console.error('  -', line)
  throw new Error(`${failures.length} 项作业自动化断言未通过`)
}
console.log('autosubmit assertions ok')
