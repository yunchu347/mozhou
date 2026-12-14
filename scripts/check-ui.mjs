/**
 * 1.13.0 UI 一致性与数据健康页静态断言。
 *
 * 只锁会被重构悄悄改坏的用户可见行为：课程名清洗链路、桥接设置定位、
 * 未读口径、桥接状态明细、设置防抖 flush、审计 CSV 防注入、健康页入口与字段。
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? `（${detail}）` : ''}`)
}

const courseName = read('src/shared/courseName.ts')
const lms = read('src/main/services/lms.ts')
const jwgl = read('src/main/services/jwgl.ts')
const database = read('src/main/services/database.ts')
const lmsPage = read('src/renderer/pages/LmsPage.tsx')
const timetablePage = read('src/renderer/pages/TimetablePage.tsx')
const dashboard = read('src/renderer/pages/Dashboard.tsx')
const settingsPage = read('src/renderer/pages/SettingsPage.tsx')
const messagesPage = read('src/renderer/pages/MessagesPage.tsx')
const sidebar = read('src/renderer/components/Sidebar.tsx')
const campusPage = read('src/renderer/pages/CampusPage.tsx')
const auditPage = read('src/renderer/pages/AuditPage.tsx')
const csvHelper = read('src/shared/csv.ts')
const qqBridge = read('src/main/services/bridges/qq.ts')
const healthPage = read('src/renderer/pages/HealthPage.tsx')
const app = read('src/renderer/App.tsx')
const contracts = read('src/shared/contracts.ts')
const preload = read('src/preload/index.ts')
const main = read('src/main/index.ts')
const validators = read('src/main/ipc/validators.ts')
const ipcDoc = read('docs/IPC.md')
const ipcCheck = read('scripts/check-ipc-docs.mjs')
const packageJson = JSON.parse(read('package.json'))

function loadSharedModule(file) {
  const output = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: resolve(root, file)
  }).outputText
  const module = { exports: {} }
  new Function('exports', 'module', 'require', output)(module.exports, module, () => {
    throw new Error(`unexpected require in ${file}`)
  })
  return module.exports
}

// 1. 课程名模板占位符统一清洗
check('课程名清洗落在 shared 模块', /export function cleanCourseName/.test(courseName))
check(
  'cleanCourseName 实际去掉 {{TERM_...}} 占位符',
  loadSharedModule('src/shared/courseName.ts').cleanCourseName('\u007b\u007bTERM_sxdpofqt\u007d\u007d\u6cd5\u6cbb\u601d\u60f3\u6982\u8bba') === '法治思想概论'
)
check('lms 解析使用 cleanCourseName', /import \{ cleanCourseName \}/.test(lms) && /const name = cleanCourseName\(rawName\)/.test(lms))
check('jwgl 课表解析使用 cleanCourseName', /import \{ cleanCourseName \}/.test(jwgl) && /cleanCourseName\(stripQuotes\(args\[3\]/.test(jwgl))
check('database 任务与课表落库/读取清洗', /cleanCourseName\(String\(row\.courseName\)\)/.test(database) && /cleanCourseName\(task\.courseName\)/.test(database) && /cleanCourseName\(entry\.courseName\)/.test(database))
check('LMS 页面复用 shared 清洗', /cleanCourseName as displayCourseName/.test(lmsPage))
check('课表页面渲染清洗课程名', /cleanCourseName\(entry\.courseName\)/.test(timetablePage))
check('总览页面复用 shared 清洗', /cleanCourseName as displayCourseName/.test(dashboard))

// 2. 桥接设置入口滚动定位到消息桥接卡片
check('设置页消息桥接卡片有锚点', /id="settings-message-bridges"/.test(settingsPage))
check('设置页按锚点滚动', /scrollIntoView\(\{ behavior: 'smooth', block: 'start' \}\)/.test(settingsPage) && /focusSection/.test(settingsPage))
check('消息中心打开设置时传入桥接锚点', /openSettings\('settings-message-bridges'\)/.test(app))

// 3. 校园网提示与已保存/自动重登状态一致
check(
  '校园网凭据已保存且自动重登时不再提示去设置',
  /status\.configured && bootstrap\.settings\.autoLogin/.test(campusPage) && /凭据已保存，自动重登已启用/.test(campusPage)
)

// 4. 消息未读口径
check(
  '消息中心顶部同时显示未读消息数与未读会话数',
  /条未读消息 · \{unreadThreads\} 个未读会话/.test(messagesPage) || /条未读消息 · .*个未读会话/.test(messagesPage)
)
check('侧栏消息徽标按会话去重', /new Set\(/.test(sidebar) && /\.map\(\(item\) => item\.chat\)/.test(sidebar))

// 5. QQ 在线但 LLBot fetch failed 的明细
check(
  'QQ 本地索引可用 / LLBot 实时写入不可用文案',
  /QQ 本地索引可用 \/ LLBot 实时写入不可用/.test(qqBridge)
)
check('设置页桥接明细展示 status.message', /bridge-settings-message/.test(settingsPage) && /\{status\.message\}/.test(settingsPage))

// 6. 设置 debounce 按 key 独立并在卸载时 flush
check('debounce 使用按 key 的定时器 Map', /debouncedPatchTimers/.test(settingsPage) && /new Map<keyof AppSettings, number>\(\)/.test(settingsPage))
check('debounce 暂存值按 key 保存', /pendingPatches/.test(settingsPage) && /new Map<keyof AppSettings, AppSettings\[keyof AppSettings\]>\(\)/.test(settingsPage))
check('卸载时 flush 全部待提交设置', /flushPendingPatches/.test(settingsPage) && /useEffect\(\(\) => \(\) => \{\s*flushPendingPatches\(\)/.test(settingsPage))

// 7. AuditPage CSV 公式注入
check(
  '审计 CSV 对 = + - @ 开头单元格加单引号',
  /sanitizeCsvCell/.test(auditPage) && /\^\[=\+\\-@\\t\\r\]/.test(csvHelper) && /`'\$\{text\}`/.test(csvHelper)
)
check(
  'sanitizeCsvCell 对公式前缀实际加单引号',
  loadSharedModule('src/shared/csv.ts').sanitizeCsvCell('=SUM(A1)') === "'=SUM(A1)" &&
    loadSharedModule('src/shared/csv.ts').sanitizeCsvCell('@user') === "'@user"
)

// 8. 数据健康页与清理通道
for (const field of ['备份份数', '审计行数', '心跳占比', '磁盘占用', '桥接游标', 'WebView 缓存', '清理缓存', '清理旧备份']) {
  check(`健康页包含「${field}」`, healthPage.includes(field))
}
check('AppPage 增加 health', /\| 'health'/.test(read('src/shared/types.ts')))
check('侧栏有数据健康入口', /数据健康/.test(sidebar))
check('App 渲染 HealthPage', /import \{ HealthPage \}/.test(app) && /page === 'health' \? <HealthPage \/>/.test(app))
check('健康页复用 appDiagnostics', /getDiagnostics\(\)/.test(healthPage) && /window\.mozhou\.cleanup\(target\)/.test(healthPage))
check('IPC 新增 app:cleanup 四处同步', /appCleanup: 'app:cleanup'/.test(contracts) && /IPC\.appCleanup/.test(preload) && /IPC\.appCleanup/.test(main) && /validateCleanupTarget/.test(validators))
check('IPC 文档覆盖 app:cleanup', /`app:cleanup`/.test(ipcDoc))
check('IPC 基数 80', /EXPECTED_CHANNELS = 80/.test(ipcCheck))
check('pnpm test 接入 check-ui.mjs', /node scripts\/check-ui\.mjs/.test(packageJson.scripts.test))

if (failures.length) {
  console.error('ui assertions FAILED:')
  for (const item of failures) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('ui assertions ok')
