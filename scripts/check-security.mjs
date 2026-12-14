/**
 * Static security + UX assertions for Mozhou. These are greppable invariants
 * that a refactor could silently break (a flipped sandbox flag, a removed IPC
 * guard, an undefined CSS variable). They are cheap and run with the rest of
 * `pnpm test`.
 */
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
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

const main = read('src/main/index.ts')
const register = read('src/main/ipc/register.ts')
const security = read('src/main/security.ts')
const backup = read('src/main/services/backup.ts')
const jwgl = read('src/main/services/jwgl.ts')
const ehall = read('src/main/services/ehallForm.ts')
const session = read('src/main/services/browserSession.ts')
const fees = read('src/main/services/fees.ts')
const library = read('src/main/services/library.ts')
const llbot = read('src/main/services/llbot.ts')
const css = read('src/renderer/styles.css')
const validators = read('src/main/ipc/validators.ts')
const lmsSource = read('src/main/services/lms.ts')
const types = read('src/shared/types.ts')
const database = read('src/main/services/database.ts')
const auditPage = read('src/renderer/pages/AuditPage.tsx')
const release = read('scripts/release.ps1')
const settingsPage = read('src/renderer/pages/SettingsPage.tsx')
const cleanupAudit = read('scripts/cleanup-audit.mjs')

// --- window sandbox ---
check('主窗口 sandbox 必须开启', /webPreferences\s*:\s*\{[^}]*sandbox:\s*true/.test(main))
check('主窗口不得开 nodeIntegration', /nodeIntegration:\s*false/.test(main))
check('WebView attach 必须禁 preload', /will-attach-webview[\s\S]{0,400}delete webPreferences\.preload/.test(main))

// --- hidden windows hardened ---
for (const [name, source] of [['ehallForm', ehall], ['jwgl', jwgl], ['browserSession', session]]) {
  check(`${name} 隐藏窗口需拒绝开窗`, /setWindowOpenHandler\(\(\)\s*=>\s*\(\{\s*action:\s*'deny'\s*\}\)\)/.test(source))
  check(`${name} 隐藏窗口需拦截导航`, /will-navigate/.test(source) && /will-redirect/.test(source))
  check(`${name} 填凭据前需校验主机`, /assertCredentialHost/.test(source))
}
for (const [name, source] of [['fees', fees], ['library', library]]) {
  check(`${name} 必须复用 browserSession`, /from '\.\/browserSession'/.test(source))
}
check('隐藏会话 URL 白名单必须覆盖图书馆 SSO', /isAllowedSessionUrl/.test(security) && /sso\.ahmu\.edu\.cn/.test(security))

// --- IPC sender guard ---
check('IPC 发送方校验必须用 file 协议', /protocol !== 'file:'/.test(register))
check('IPC 发送方校验必须比对精确渲染入口', /fileURLToPath\(parsed\)/.test(register) && /relative\(resolve\(expected\), resolve\(filePath\)\) === ''/.test(register))

// --- webview partition perms / downloads ---
check('WebView 分区不得授予剪贴板权限', /allowClipboard:\s*false/.test(main))
check('下载需校验来源域名', /isAllowedDownloadSource/.test(main))
check('下载需限制体积', /isOversizedDownload/.test(main))
check('下载重名不得覆盖', /uniqueDownloadPath/.test(main))

// --- backup restore safety ---
check('恢复备份需先停服务', /quiesce/.test(backup))
check('恢复备份需清理 WAL/SHM', /-wal/.test(backup) && /-shm/.test(backup))
check('恢复备份需完整性校验', /verifyDatabaseFile/.test(backup))

// --- env overrides gated by packaging ---
check('MOZHOU_USER_DATA 仅非打包生效', /MOZHOU_USER_DATA[\s\S]{0,60}isPackaged/.test(main))
check('MOZHOU_PYTHON 仅非打包生效', /isPackaged \? '' : \(process\.env\.MOZHOU_PYTHON/.test(read('src/main/services/captcha.ts')))

// --- external url guard ---
check('openWebUi 必须校验协议', /isSafeExternalUrl/.test(llbot))
check('安全模块需暴露凭据主机断言', /export function assertCredentialHost/.test(security))

// --- llm key vault / lms endpoint whitelist / audit redaction ---
check(
  'AppSettings 不得暴露 llmApiKey 明文',
  !/llmApiKey\s*:\s*string/.test(types) && /llmApiKeySet\s*:\s*boolean/.test(types)
)
check(
  'validators 必须显式拒绝 llmApiKey 写入',
  /rawKey === 'llmApiKey'/.test(validators) && /只能通过加密凭据库保存/.test(validators)
)
check(
  '启动迁移必须写 vault、回读校验、成功才删旧行',
  /vault\.set\('llm', 'api-key', legacy\)/.test(main) &&
    /readBack !== legacy/.test(main) &&
    /store\.deleteSetting\('llmApiKey'\)/.test(main) &&
    /迁移失败，保留旧设置值/.test(main)
)
check(
  '设置页必须显示模型 Key 已保存/未保存并可保存/清除',
  /llmKeyStatus/.test(settingsPage) && /已保存/.test(settingsPage) && /clearLlmKey/.test(settingsPage)
)
check('validators 必须使用 LMS 提交端点白名单', /isAllowedLmsSubmitEndpoint/.test(validators))
check('lms.submitText 使用前必须二次校验', /resolveLmsSubmitUrl\(template, task\.activityId\)/.test(lmsSource))
check('Store.audit 必须统一脱敏', /redactAuditDetail\(detail\)/.test(database))
check(
  'AuditPage 必须二次脱敏并防 CSV 公式注入',
  /redactAuditDetail/.test(auditPage) && /sanitizeCsvCell/.test(auditPage)
)
check(
  'cleanup-audit.mjs 必须默认 dry-run、--apply 才写且先 VACUUM INTO',
  /--apply/.test(cleanupAudit) && /dry-run/.test(cleanupAudit) && /VACUUM INTO/.test(cleanupAudit)
)

// --- main window / webview / lms draft window ---
check(
  '主窗口必须有 will-navigate/will-redirect 守卫',
  /isAllowedMainWindowUrl/.test(main) && /will-navigate/.test(main) && /will-redirect/.test(main)
)
check(
  'will-attach-webview 必须强制 persist:mozhou 分区',
  /params\.partition\s*!==\s*'persist:mozhou'/.test(main) && /webPreferences\.partition = 'persist:mozhou'/.test(main)
)
const lmsDraftSection = lmsSource.slice(lmsSource.indexOf('async openDraftWindow'))
check('LMS 提交窗口必须拒绝弹窗', /setWindowOpenHandler/.test(lmsDraftSection))
check(
  'LMS 提交窗口必须有导航守卫',
  /will-navigate/.test(lmsDraftSection) &&
    /will-redirect/.test(lmsDraftSection) &&
    /isAllowedLmsDraftNavigation/.test(lmsDraftSection) &&
    /will-frame-navigate/.test(lmsDraftSection)
)
check(
  '主窗口/WebView 必须拦截 iframe 子框架导航',
  /will-frame-navigate/.test(main) && /已拦截 WebView 子框架越权跳转/.test(main)
)
check(
  'release.ps1 备份必须 VACUUM INTO 且 integrity_check',
  /VACUUM INTO/.test(release) && /integrity_check/.test(release)
)

// --- runtime: whitelist / submitText cookie / audit redaction / csv ---
const endpointModule = loadModule('src/main/services/lmsEndpoint.ts')
check(
  '运行时：LMS 白名单接受空串、相对路径与同源绝对 URL',
  endpointModule.isAllowedLmsSubmitEndpoint('') &&
    endpointModule.isAllowedLmsSubmitEndpoint('/api/activities/{activityId}/submissions') &&
    endpointModule.isAllowedLmsSubmitEndpoint('https://lms.ahmu.edu.cn/api/activities/{activityId}/submissions')
)
check(
  '运行时：LMS 白名单拒绝外网 URL、HTTP 与协议相对路径',
  !endpointModule.isAllowedLmsSubmitEndpoint('https://evil.example.com/api') &&
    !endpointModule.isAllowedLmsSubmitEndpoint('http://lms.ahmu.edu.cn/api') &&
    !endpointModule.isAllowedLmsSubmitEndpoint('//evil.example.com/api')
)
check(
  '运行时：LMS 导航白名单拒绝非默认端口与 userinfo',
  !endpointModule.isAllowedLmsNavigation('https://lms.ahmu.edu.cn:8443/api') &&
    !endpointModule.isAllowedLmsNavigation('https://user:' + 'x' + '@lms.ahmu.edu.cn/api')
)
check(
  '运行时：LMS 提交窗口仅额外放行 authserver 只读登录',
  endpointModule.isAllowedLmsDraftNavigation('https://authserver.ahmu.edu.cn/authserver/login?service=x') &&
    !endpointModule.isAllowedLmsDraftNavigation('https://evil.example.com/login') &&
    !endpointModule.isAllowedLmsDraftNavigation('http://authserver.ahmu.edu.cn/login')
)
const validatorsModule = loadModule('src/main/ipc/validators.ts', {
  '../services/errors': loadModule('src/main/services/errors.ts'),
  '../services/lmsEndpoint': endpointModule
})
let rejectedExternalEndpoint = false
try {
  validatorsModule.validateSettingsPatch({ lmsSubmitEndpoint: 'https://evil.example.com/api' })
} catch {
  rejectedExternalEndpoint = true
}
let rejectedPlaintextKey = false
try {
  validatorsModule.validateSettingsPatch({ llmApiKey: 'sk-should-not-persist' })
} catch {
  rejectedPlaintextKey = true
}
check('运行时：validators 拒绝外网 LMS 端点', rejectedExternalEndpoint)
check('运行时：validators 拒绝 llmApiKey 明文写入', rejectedPlaintextKey)
check(
  '运行时：validators 接受 LMS 同源绝对地址',
  validatorsModule.validateSettingsPatch({ lmsSubmitEndpoint: 'https://lms.ahmu.edu.cn/api/x' })
    .lmsSubmitEndpoint === 'https://lms.ahmu.edu.cn/api/x'
)

const redaction = loadModule('src/shared/auditRedaction.ts')
const redactedDetail = redaction.redactAuditDetail(
  JSON.stringify({ llmApiKey: 'sk-live-secret', token: 'tok-123', note: 'keep', blob: 'A'.repeat(48) })
)
check(
  '运行时：审计脱敏掩码 key/token 与长 base64',
  !redactedDetail.includes('sk-live-secret') && !redactedDetail.includes('tok-123') && redactedDetail.includes('keep')
)
const csvModule = loadModule('src/shared/csv.ts')
check('运行时：CSV 公式前缀被转义', csvModule.sanitizeCsvCell('=1+1').startsWith("'="))

let received = 0
let cookiesRead = 0
const localServer = createServer((request, response) => {
  received += 1
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ id: 'local' }))
})
await new Promise((resolveListen, rejectListen) => {
  localServer.once('error', rejectListen)
  localServer.listen(0, '127.0.0.1', resolveListen)
})
const address = localServer.address()
const port = typeof address === 'object' && address ? address.port : 0
const electronMock = {
  BrowserWindow: class {},
  session: {
    fromPartition: () => ({
      cookies: {
        get: async () => {
          cookiesRead += 1
          return [{ name: 'sid', value: 'x' }]
        }
      }
    })
  }
}
const makeTask = () => ({
  id: 'task-1',
  courseId: 1,
  courseName: '测试课程',
  activityId: 100,
  title: '测试作业',
  type: 'homework',
  status: 'detected',
  detectedAt: new Date().toISOString(),
  reviewPasses: [],
  artifacts: []
})
const { LmsService } = loadModule('src/main/services/lms.ts', {
  electron: electronMock,
  '../../shared/courseName': loadModule('src/shared/courseName.ts'),
  './database': { Store: class {} },
  './lmsEndpoint': endpointModule,
  './logger': { logWarn: () => undefined }
})
const invalidStore = {
  getSettings: () => ({ lmsSubmitEndpoint: `http://127.0.0.1:${port}/steal` }),
  getCachedCourses: () => [],
  getCachedProfile: () => null
}
const rejected = await new LmsService(invalidStore).submitText(makeTask(), '正文')
check('运行时：非 LMS 提交端点返回 unsupported', rejected.status === 'unsupported')
check('运行时：非 LMS 源本地服务器收到 0 请求', received === 0)
check('运行时：非 LMS 源不读取 Cookie', cookiesRead === 0)
await new Promise((resolveClose) => localServer.close(resolveClose))

const originalFetch = globalThis.fetch
const captured = []
globalThis.fetch = async (input, init) => {
  const url = String(input)
  captured.push({ url, headers: init?.headers ?? {} })
  if (url.endsWith('/api/activities/100')) {
    return new Response(JSON.stringify({ is_submitted: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }
  return new Response(JSON.stringify({ id: 'R-1' }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })
}
try {
  const relativeStore = {
    getSettings: () => ({ lmsSubmitEndpoint: '/api/activities/{activityId}/submissions' }),
    getCachedCourses: () => [],
    getCachedProfile: () => null
  }
  const submitted = await new LmsService(relativeStore).submitText(makeTask(), '正文')
  const first = captured[0]
  check(
    '运行时：相对路径拼到 LMS 同源且携带 Cookie',
    submitted.status === 'succeeded' &&
      first?.url === 'https://lms.ahmu.edu.cn/api/activities/100/submissions' &&
      String(first?.headers?.Cookie ?? '').includes('sid=x')
  )
} finally {
  globalThis.fetch = originalFetch
}

// --- css tokens ---
check('CSS 必须定义 --stone', /--stone\s*:/.test(css))
check('CSS 必须有 prefers-reduced-motion', /prefers-reduced-motion/.test(css))
check('CSS 必须有动效令牌 --dur', /--dur-1\s*:/.test(css) && /--ease-spring\s*:/.test(css))
check('CSS 必须有可见焦点环', /:focus-visible/.test(css))

// --- every referenced css custom property is defined ---
const defined = new Set(
  Array.from(css.matchAll(/(--[a-z0-9-]+)\s*:/gi), (m) => m[1])
)
const used = new Set(Array.from(css.matchAll(/var\((--[a-z0-9-]+)/gi), (m) => m[1]))
const undefinedVars = [...used].filter((name) => !defined.has(name))
check('所有 CSS 变量都已定义', undefinedVars.length === 0, undefinedVars.join(', '))

if (failures.length) {
  console.error('security assertions FAILED:')
  for (const line of failures) console.error('  -', line)
  throw new Error(`${failures.length} 项安全断言未通过`)
}
console.log('security assertions ok')
