/**
 * Static security + UX assertions for Mozhou. These are greppable invariants
 * that a refactor could silently break (a flipped sandbox flag, a removed IPC
 * guard, an undefined CSS variable). They are cheap and run with the rest of
 * `pnpm test`.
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
