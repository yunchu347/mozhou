/**
 * 审计日志去噪与索引断言。
 *
 * 静态层：AuditPage 默认排除心跳、导出沿用当前筛选、database 索引 DDL 存在。
 * 运行时层：用 TypeScript 转译真实 campus.ts / database.ts，在临时 node:sqlite
 * 老库上验证索引自动补齐、100 次稳定 probe 不产生心跳洪水、状态跳变/手动探测/
 * reconnect 各写一条、默认列表排除 campus.status 且显式过滤可显示。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as nodeFs from 'node:fs'
import * as nodePath from 'node:path'
import * as nodeChildProcess from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? `（${detail}）` : ''}`)
}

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

// ---------- 1. 静态断言 ----------
const campusSource = read('src/main/services/campus.ts')
const databaseSource = read('src/main/services/database.ts')
const auditPage = read('src/renderer/pages/AuditPage.tsx')
const contracts = read('src/shared/contracts.ts')
const preload = read('src/preload/index.ts')
const main = read('src/main/index.ts')
const packageJson = JSON.parse(read('package.json'))

check(
  'database 必须为 created_at 建索引',
  /CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs\(created_at DESC\)/.test(databaseSource)
)
check(
  'database 必须为 action,created_at 建复合索引',
  /CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created_at ON audit_logs\(action, created_at DESC\)/.test(databaseSource)
)
check('database 不得重建 audit_logs 表', !/DROP TABLE IF EXISTS audit_logs/i.test(databaseSource))
check('campus.status 审计只能集中在一处决策', (campusSource.match(/this\.store\.audit\('campus\.status'/g) || []).length === 1)
check('campus 必须比较前后在线状态', /previousOnline\s*!==\s*next\.online/.test(campusSource))
check('campus 审计基线必须是 unknown 初态', /lastAuditedOnline:\s*boolean\s*\|\s*null\s*=\s*null/.test(campusSource))
check('AuditPage 必须有显示心跳开关', /显示心跳/.test(auditPage) && /showHeartbeats/.test(auditPage))
check('AuditPage 默认排除心跳', /excludeHeartbeats:\s*!showHeartbeats/.test(auditPage))
const excludeCalls = (auditPage.match(/excludeHeartbeats:\s*!showHeartbeats/g) || []).length
check('列表与导出都必须沿用心跳筛选', excludeCalls >= 2, `实际 ${excludeCalls} 处`)
check(
  'contracts/preload/main 必须传递心跳筛选',
  /excludeHeartbeats/.test(contracts) && /AuditLogQuery/.test(preload) && /excludeHeartbeats/.test(main)
)
check('pnpm test 必须接入 check-audit.mjs', /node scripts\/check-audit\.mjs/.test(packageJson.scripts.test))

// ---------- 2. 运行时断言 ----------
let tempRoot = ''
let store = null
try {
  tempRoot = mkdtempSync(join(tmpdir(), 'mozhou-audit-'))
  const dataDir = join(tempRoot, 'data')
  mkdirSync(dataDir, { recursive: true })

  // 模拟旧版数据库：只有 audit_logs 表，没有任何索引。
  const legacy = new DatabaseSync(join(dataDir, 'mozhou.db'))
  legacy.exec('CREATE TABLE audit_logs (id TEXT PRIMARY KEY, action TEXT, target TEXT, detail TEXT, created_at TEXT)')
  legacy.close()

  const dbModule = loadModule('src/main/services/database.ts', {
    electron: { app: { getPath: () => tempRoot } },
    'node:module': { createRequire },
    'node:path': { join },
    'node:fs': { mkdirSync },
    '../../shared/auditRedaction': loadModule('src/shared/auditRedaction.ts'),
    '../../shared/courseName': { cleanCourseName: (value) => String(value).replace(/\{\{[^}]+\}\}/g, '').trim() || String(value) },
    './logger': { logWarn: () => {} }
  })
  store = new dbModule.Store()

  const indexRows = store.db.prepare("PRAGMA index_list('audit_logs')").all()
  const indexNames = new Set(indexRows.map((row) => String(row.name)))
  check('旧库启动后必须补 created_at 索引', indexNames.has('idx_audit_logs_created_at'))
  check('旧库启动后必须补 action,created_at 复合索引', indexNames.has('idx_audit_logs_action_created_at'))
  const compositeColumns = store.db
    .prepare("PRAGMA index_info('idx_audit_logs_action_created_at')")
    .all()
    .map((row) => String(row.name))
  check('复合索引列顺序必须为 action,created_at', compositeColumns.join(',') === 'action,created_at', compositeColumns.join(','))

  // 真实 CampusService + 真实 Store，只把 sidecar 执行与凭据换成内存桩。
  let osOnline = true
  const campusModule = loadModule('src/main/services/campus.ts', {
    electron: { net: { isOnline: () => osOnline } },
    'node:fs': nodeFs,
    'node:path': nodePath,
    'node:child_process': nodeChildProcess,
    './credentials': { CredentialVault: class {} },
    './database': { Store: class {} }
  })
  const vault = {
    status: () => ({ saved: true, username: 'audit-test' }),
    get: () => ({ username: 'audit-test', password: 'local-test-only' })
  }
  const service = new campusModule.CampusService(vault, store)
  service.runner = () => ({ command: 'fake-campus', prefix: [], cwd: tempRoot })
  let probeResult = { ok: true, online: true, message: '校园网在线' }
  service.run = async () => probeResult

  const countStatus = () => store.countAuditLogs({ actionPrefix: 'campus.status', excludeHeartbeats: false })

  // 100 次稳定在线 probe：首次探测只建立基线，不得写「离线→在线」伪跳变。
  const stableBase = countStatus()
  for (let i = 0; i < 100; i += 1) {
    service.lastProbeAt = 0
    await service.probe()
  }
  const stableAdded = countStatus() - stableBase
  check('首次在线探测不得写伪跳变审计', stableAdded === 0, `实际 ${stableAdded}`)

  // 在线 → 离线：恰好一条。
  probeResult = { ok: true, online: false, message: '校园网未登录' }
  let before = countStatus()
  service.lastProbeAt = 0
  await service.probe()
  check('在线→离线跳变必须写 1 条', countStatus() - before === 1, `实际 ${countStatus() - before}`)

  // 持续离线：不再重复写。
  before = countStatus()
  for (let i = 0; i < 10; i += 1) {
    service.lastProbeAt = 0
    await service.probe()
  }
  check('离线后重复 probe 不再写审计', countStatus() - before === 0, `实际 ${countStatus() - before}`)

  // 离线 → 在线：恰好一条。
  probeResult = { ok: true, online: true, message: '校园网在线' }
  before = countStatus()
  service.lastProbeAt = 0
  await service.probe()
  check('离线→在线跳变必须写 1 条', countStatus() - before === 1, `实际 ${countStatus() - before}`)

  // 手动探测：即使状态没变也要写一条。
  before = countStatus()
  await service.refresh()
  check('手动探测必须写 1 条', countStatus() - before === 1, `实际 ${countStatus() - before}`)

  // reconnect：只写 campus.reconnect，不额外重复写 campus.status。
  probeResult = { ok: true, online: true, message: '校园网重连成功' }
  const reconnectBefore = store.countAuditLogs({ actionPrefix: 'campus.reconnect', excludeHeartbeats: false })
  const statusBeforeReconnect = countStatus()
  await service.reconnect()
  check(
    'reconnect 必须写 1 条 campus.reconnect',
    store.countAuditLogs({ actionPrefix: 'campus.reconnect', excludeHeartbeats: false }) - reconnectBefore === 1
  )
  check('reconnect 不重复写 campus.status', countStatus() - statusBeforeReconnect === 0)

  // 默认列表：排除心跳，但保留普通审计。
  store.audit('task.audit-fixture', 'fixture', '普通审计')
  const defaultList = store.listAuditLogs({ limit: 500 })
  check('默认列表不包含 campus.status 心跳', defaultList.every((item) => item.action !== 'campus.status'))
  check('默认列表仍包含普通审计', defaultList.some((item) => item.action === 'task.audit-fixture'))
  check('默认 count 与默认列表口径一致', store.countAuditLogs() === defaultList.length, `${store.countAuditLogs()} vs ${defaultList.length}`)

  // 显式过滤：三种方式都能把心跳放出来。
  const prefixList = store.listAuditLogs({ actionPrefix: 'campus.status', limit: 500 })
  check(
    '按 campus.status 前缀过滤可显示心跳',
    prefixList.length >= 1 && prefixList.every((item) => item.action === 'campus.status')
  )
  const includeList = store.listAuditLogs({ excludeHeartbeats: false, limit: 500 })
  check('excludeHeartbeats=false 可包含心跳', includeList.some((item) => item.action === 'campus.status'))
  const exactList = store.listAuditLogs({ action: 'campus.status', limit: 500 })
  check(
    '按 action 精确过滤可显示心跳',
    exactList.length >= 1 && exactList.every((item) => item.action === 'campus.status')
  )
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
  console.error('audit assertions FAILED:')
  for (const item of failures) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('audit assertions ok')
