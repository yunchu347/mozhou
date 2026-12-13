/**
 * 作业确认闸自动化的静态断言。
 * 与 check-security.mjs 同风格：断言主进程/设置/渲染层里可被重构悄悄破坏的不变量。
 * 这些正是「确认硬闸」的骨架，任何一条被破坏都说明自动化越过了人工确认。
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

const autoSubmit = read('src/main/services/autoSubmit.ts')
const taskEngine = read('src/main/services/taskEngine.ts')
const database = read('src/main/services/database.ts')
const settingsPage = read('src/renderer/pages/SettingsPage.tsx')
const lmsPage = read('src/renderer/pages/LmsPage.tsx')
const contracts = read('src/shared/contracts.ts')
const preload = read('src/preload/index.ts')
const main = read('src/main/index.ts')
const validators = read('src/main/ipc/validators.ts')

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

// --- 4. 无回执不能 submitted：canAutoSubmit 只放行 approved，verdict 只认带回执的 succeeded ---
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

// --- 5. 冷却与自动草稿上限保持 ---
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

// --- 6. IPC 通道全链路同步 ---
check('契约里必须有 tasks:approve-all', /tasksApproveAll:\s*'tasks:approve-all'/.test(contracts))
check('AppApi 暴露 approveAllTasks', /approveAllTasks:\s*\(\)\s*=>\s*Promise<ApproveAllResult>/.test(contracts))
check('主进程注册 tasksApproveAll', /IPC\.tasksApproveAll/.test(main))
check('preload 暴露 tasksApproveAll', /IPC\.tasksApproveAll/.test(preload))

// --- 7. UI：设置开关默认关 + LmsPage 批量确认入口与弹窗 ---
check('设置页有作业确认与自动提交开关', /作业确认与自动提交/.test(settingsPage) && /settings\.autoSubmitAfterConfirm/.test(settingsPage))
check('LmsPage 有一键确认入口', /onApproveAll/.test(lmsPage) && /一键确认/.test(lmsPage))
check('LmsPage 有确认弹窗', /modal-backdrop/.test(lmsPage) && /role="dialog"/.test(lmsPage))

if (failures.length) {
  console.error('autosubmit assertions FAILED:')
  for (const line of failures) console.error('  -', line)
  throw new Error(`${failures.length} 项作业自动化断言未通过`)
}
console.log('autosubmit assertions ok')
