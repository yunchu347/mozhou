/**
 * 校园网凭据安全断言。
 *
 * 静态层：
 *  - campus.ts 的 spawn argv 绝不携带密码，stdin 必须是 pipe；
 *  - campus_login.py 必须从 stdin 读取同一份 JSON，同时保留旧 CLI 兼容。
 * 运行时层：
 *  - 用 TypeScript 转译真实 campus.ts，mock child_process.spawn，
 *    跑真实 reconnect() 分支，断言 argv 只有 ['login']、stdin 收到单行 JSON、
 *    错误输出里的密码被脱敏。
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

function block(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker)
  if (start < 0) return ''
  const end = source.indexOf(endMarker, start + startMarker.length)
  if (end < 0) return ''
  return source.slice(start, end)
}

const campusSource = read('src/main/services/campus.ts')
const sidecarSource = read('sidecars/campus/campus_login.py')
const packageJson = JSON.parse(read('package.json'))

// ---------- 1. 静态断言 ----------
const spawnBlock = block(campusSource, 'const child = spawn(', "let stdout = ''")
check('campus.ts 必须找到 spawn 调用', spawnBlock.length > 0)
check(
  'campus.ts spawn 必须用三管道 stdio（stdin 传凭据）',
  /stdio:\s*\[\s*'pipe'\s*,\s*'pipe'\s*,\s*'pipe'\s*\]/.test(spawnBlock),
  spawnBlock
)
check('campus.ts spawn argv 不得出现 password', !/password/i.test(spawnBlock), spawnBlock)
check(
  'campus.ts 登录 argv 只能是固定 ["login"]',
  /this\.run\(runner,\s*\['login'\]\s*,\s*[0-9_]+\s*,\s*\{/.test(campusSource)
)
check(
  'campus.ts 凭据必须经 stdin 写入单行 JSON',
  /child\.stdin\.write\(/.test(campusSource) && /JSON\.stringify\(input\.payload\)/.test(campusSource)
)
check('campus.ts stdin 写完后必须 end', /child\.stdin\.end\(\)/.test(campusSource))
check('campus.ts stderr 必须脱敏', /redactSecrets\(stderr\.trim\(\)/.test(campusSource))
check('campus.ts 返回 message 必须脱敏', /redactSecrets\(parsed\.message/.test(campusSource))

check('campus_login.py 必须读取 stdin', /sys\.stdin/.test(sidecarSource))
check('campus_login.py 必须解析 stdin JSON', /json\.loads\(text\)/.test(sidecarSource))
check(
  'campus_login.py 必须先试 stdin、再回退 argv',
  sidecarSource.indexOf('payload = read_stdin_payload()') >= 0 &&
    sidecarSource.indexOf('payload = read_stdin_payload()') < sidecarSource.indexOf('if len(sys.argv) < 2')
)
check(
  'campus_login.py 保留旧 CLI 兼容',
  /sys\.argv\[1\]/.test(sidecarSource) && /sys\.argv\[3\]/.test(sidecarSource)
)
check(
  'pnpm test 必须接入 check-campus-credential.mjs',
  /node scripts\/check-campus-credential\.mjs/.test(packageJson.scripts.test)
)

// ---------- 2. 运行时断言：真实 campus.ts + mock spawn ----------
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

const PASSWORD = 'campus-test-pass-2026'
const USERNAME = '20240001'
const records = []
let responder = null

function fakeSpawn(command, args, options) {
  const record = { command, args, options, stdin: '', ended: false }
  records.push(record)
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stdout.setEncoding = () => {}
  child.stderr = new EventEmitter()
  child.stderr.setEncoding = () => {}
  child.kill = () => {}
  child.stdin = {
    on: () => {},
    write: (chunk) => {
      record.stdin += String(chunk)
    },
    end: () => {
      record.ended = true
      setImmediate(() => responder?.(record, child))
    }
  }
  return child
}

try {
  const campusModule = loadModule('src/main/services/campus.ts', {
    electron: { net: { isOnline: () => true } },
    'node:fs': { existsSync: () => true },
    'node:path': { join },
    'node:child_process': { spawn: fakeSpawn },
    './credentials': { CredentialVault: class {} },
    './database': { Store: class {} }
  })

  function makeService() {
    const vault = {
      status: () => ({ saved: true, username: USERNAME }),
      get: () => ({ username: USERNAME, password: PASSWORD })
    }
    const store = {
      getSettings: () => ({ campusCarrier: 'telecom' }),
      audit: () => {}
    }
    const service = new campusModule.CampusService(vault, store)
    service.runner = () => ({ command: 'fake-campus-login', prefix: [], cwd: root })
    return service
  }

  // 2.1 成功登录：stdin 收到完整 JSON，argv 只有 ['login']。
  records.length = 0
  responder = (record, child) => {
    child.stdout.emit('data', JSON.stringify({ ok: true, online: true, account: USERNAME, message: '登录成功' }))
    child.emit('close', 0)
  }
  const okService = makeService()
  const okStatus = await okService.reconnect()
  const loginRecord = records[0]
  check('reconnect 必须 spawn 一次', records.length === 1, `实际 ${records.length}`)
  check(
    'spawn argv 只能包含 login',
    loginRecord && JSON.stringify(loginRecord.args) === JSON.stringify(['login']),
    loginRecord ? JSON.stringify(loginRecord.args) : 'missing'
  )
  check(
    'spawn stdio 必须是三管道',
    loginRecord &&
      Array.isArray(loginRecord.options.stdio) &&
      loginRecord.options.stdio.length === 3 &&
      loginRecord.options.stdio.every((item) => item === 'pipe'),
    loginRecord ? JSON.stringify(loginRecord.options.stdio) : 'missing'
  )
  check('stdin 必须在写完后 end', Boolean(loginRecord?.ended))
  check(
    'argv 与命令行不得包含密码',
    !JSON.stringify(loginRecord?.args ?? []).includes(PASSWORD) &&
      !String(loginRecord?.command ?? '').includes(PASSWORD)
  )
  let payload = null
  try {
    payload = JSON.parse((loginRecord?.stdin ?? '').trim())
  } catch {
    payload = null
  }
  check('stdin 必须是单行 JSON', Boolean(loginRecord?.stdin?.endsWith('\n')))
  check(
    'stdin JSON 必须携带 username/password/carrier/mode',
    Boolean(
      payload &&
        payload.mode === 'login' &&
        payload.username === USERNAME &&
        payload.password === PASSWORD &&
        payload.carrier === 'telecom'
    ),
    JSON.stringify(payload)
  )
  check('成功分支必须返回在线', okStatus.online === true && okStatus.message === '校园网重连成功')

  // 2.2 失败输出：stderr 回显密码时必须脱敏。
  records.length = 0
  responder = (record, child) => {
    child.stderr.emit('data', `登录异常: password=${PASSWORD} rejected`)
    child.emit('close', 1)
  }
  const failService = makeService()
  const failStatus = await failService.reconnect()
  check('失败分支不得把密码写进 message', !String(failStatus.message).includes(PASSWORD), failStatus.message)
  check('失败分支必须给出脱敏占位', String(failStatus.message).includes('***'), failStatus.message)
  check('失败分支必须记录 lastError', String(failStatus.lastError ?? '').includes('***'))
} catch (error) {
  failures.push(`运行时断言异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
}

if (failures.length) {
  console.error('campus credential assertions FAILED:')
  for (const item of failures) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('campus credential assertions ok')
