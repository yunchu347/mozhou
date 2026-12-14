/**
 * 1.13 数据治理与数据健壮性断言（WP7 + WP9）。
 *
 * 静态层：启动 prune(7)、定时 pruneAuditLogs、备份恢复自动快照/reopen、
 * release.ps1 一致快照、cleanup-temp 默认 dry-run、重复只检测不删除。
 * 运行时层：真实转译 database.ts / backup.ts，在临时库上验证：
 *   - 四处任务 JSON 损坏不抛异常、其余任务正常返回；
 *   - saveTimetable 失败回滚保留旧课表；
 *   - PRAGMA user_version=1 + schema_migrations 幂等；
 *   - 心跳审计 7 天、普通审计 90 天；
 *   - 备份保留 7 个且非标准备份不动；
 *   - restore 成功重新打开 store；中途失败回滚且 store 不留在 closed。
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as nodeFs from 'node:fs'
import * as nodePath from 'node:path'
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

function createDatabaseFile(path, marker) {
  const db = new DatabaseSync(path)
  try {
    db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('marker', marker)
  } finally {
    db.close()
  }
}

function readMarker(path) {
  const db = new DatabaseSync(path)
  try {
    return String(db.prepare('SELECT value FROM settings WHERE key = ?').get('marker')?.value ?? '')
  } finally {
    db.close()
  }
}

function verifyRealDatabase(path) {
  try {
    const db = new DatabaseSync(path)
    try {
      const integrity = db.prepare('PRAGMA integrity_check').get()?.integrity_check
      const settings = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'").get()
      if (String(integrity).toLowerCase() !== 'ok') return { ok: false, reason: 'integrity_check failed' }
      if (!settings?.name) return { ok: false, reason: 'missing settings' }
      return { ok: true, reason: '' }
    } finally {
      db.close()
    }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

// ---------- 1. 静态断言 ----------
const databaseSource = read('src/main/services/database.ts')
const backupSource = read('src/main/services/backup.ts')
const mainSource = read('src/main/index.ts')
const releaseSource = read('scripts/release.ps1')
const cleanupPath = resolve(root, 'scripts/cleanup-temp.ps1')
const healthPath = resolve(root, 'scripts/check-data-health.mjs')
const packageJson = JSON.parse(read('package.json'))

check('启动必须调用 backups.prune(7)', /backups\.prune\(7\)/.test(mainSource))
check('启动必须调用 store.startHousekeeping', /store\.startHousekeeping\(\)/.test(mainSource))
check('database 必须使用 PRAGMA user_version', /PRAGMA user_version/.test(databaseSource))
check('database 必须有 schema_migrations 表', /CREATE TABLE IF NOT EXISTS schema_migrations/.test(databaseSource))
check(
  'reopen 必须复用 createBaseSchema 补基础表',
  /private createBaseSchema\(\)/.test(databaseSource) &&
    /reopen\(\)[\s\S]{0,500}?this\.createBaseSchema\(\)/.test(databaseSource)
)
check('listTasks 四处 JSON.parse 必须改为 safeJsonParse', (databaseSource.match(/safeJsonParse\(/g) || []).length >= 4)
check('saveTimetable 必须使用 BEGIN IMMEDIATE', /saveTimetable[\s\S]{0,400}BEGIN IMMEDIATE/.test(databaseSource))
check('saveTimetable 必须有 ROLLBACK', /saveTimetable[\s\S]{0,1400}ROLLBACK/.test(databaseSource))
check('心跳审计保留 7 天逻辑必须存在', /heartbeatDays\s*=\s*7/.test(databaseSource))
check('restore 必须先自动备份', /恢复前自动备份失败/.test(backupSource))
check(
  'restore 必须无条件复制 db+wal+shm 紧急副本',
  /createEmergencySafety\(\)/.test(backupSource) && /copyFileSync\(db, path\)/.test(backupSource)
)
check('restore 失败必须 reopen/store 不留在 closed', /this\.store\.reopen\(\)/.test(backupSource) && /isOpen\(\)/.test(mainSource))
check('备份上限 7 必须存在', /prune\(keep = 7\)/.test(backupSource))
check('非标准备份必须只列清单不删除', /listNonStandard\(\)/.test(backupSource))
check('release.ps1 必须使用 VACUUM INTO 或 db+wal+shm 快照', /VACUUM INTO|backup-db\.mjs/.test(releaseSource))
check('release.ps1 必须校验 integrity_check', /integrity_check/.test(releaseSource))
check('cleanup-temp.ps1 必须存在且默认 dry-run', existsSync(cleanupPath) && /-Apply/.test(read('scripts/cleanup-temp.ps1')) && /DRY-RUN/.test(read('scripts/cleanup-temp.ps1')))
check('cleanup-temp.ps1 必须走回收站', /SendToRecycleBin/.test(read('scripts/cleanup-temp.ps1')))
check('check-data-health.mjs 必须只检测重复不删除', existsSync(healthPath) && /HAVING COUNT\(\*\) > 1/.test(read('scripts/check-data-health.mjs')) && !/DELETE\s+FROM\s+chat_messages/i.test(read('scripts/check-data-health.mjs')))
check('pnpm test 必须接入 check-data-113', /node scripts\/check-data-113\.mjs/.test(packageJson.scripts.test))

// ---------- 2. 数据库运行时断言 ----------
let tempRoot = ''
let store = null
try {
  tempRoot = mkdtempSync(join(tmpdir(), 'mozhou-data-113-'))
  mkdirSync(join(tempRoot, 'data'), { recursive: true })
  const dbModule = loadModule('src/main/services/database.ts', {
    electron: { app: { getPath: () => tempRoot } },
    'node:module': { createRequire },
    'node:path': { join },
    'node:fs': { mkdirSync },
    '../../shared/auditRedaction': loadModule('src/shared/auditRedaction.ts'),
    '../../shared/courseName': loadModule('src/shared/courseName.ts'),
    './logger': { logWarn: () => {} }
  })
  store = new dbModule.Store()

  check('新库 user_version 必须为 1', store.getSchemaVersion() === 1, `实际 ${store.getSchemaVersion()}`)
  const migrations = store.listSchemaMigrations()
  check('schema_migrations 必须只有 1.13 基线', migrations.length === 1 && migrations[0]?.name === '1.13.0')

  const baseTask = {
    courseId: 1,
    courseName: '测试课程',
    activityId: 1,
    title: '任务',
    type: 'assignment',
    status: 'detected',
    detectedAt: '2026-12-14T00:00:00.000Z',
    reviewPasses: [],
    artifacts: []
  }
  store.upsertTask({ ...baseTask, id: 'task-good' })
  store.upsertTask({ ...baseTask, id: 'task-broken' })
  store.db
    .prepare(
      "UPDATE tasks SET review_passes = '{bad', artifacts = '[bad', draft = '{bad', submission = '{bad' WHERE id = 'task-broken'"
    )
    .run()
  let tasks = []
  try {
    tasks = store.listTasks()
  } catch (error) {
    failures.push(`listTasks 不应抛异常：${error instanceof Error ? error.message : error}`)
  }
  check('坏 JSON 任务行仍返回且其余任务正常', tasks.length === 2 && tasks.some((task) => task.id === 'task-good'))
  const broken = tasks.find((task) => task.id === 'task-broken')
  check('坏 JSON 字段按空值处理', Boolean(broken) && broken.reviewPasses.length === 0 && broken.artifacts.length === 0 && broken.draft === undefined && broken.submission === undefined)

  const snapshotA = {
    state: 'ok',
    message: '旧课表',
    semesterId: 's1',
    currentWeek: 1,
    maxWeek: 20,
    entries: [
      { id: 'a', courseName: '旧课', dayOfWeek: 1, startSection: 1, endSection: 2, weekMask: '11111111111111111111', weeks: [1, 2, 3] }
    ]
  }
  store.saveTimetable(snapshotA)
  const snapshotB = {
    state: 'ok',
    message: '新课表',
    semesterId: 's1',
    currentWeek: 1,
    maxWeek: 20,
    entries: [
      { id: 'dup', courseName: '新课A', dayOfWeek: 2, startSection: 1, endSection: 2, weekMask: '1', weeks: [1] },
      { id: 'dup', courseName: '新课B', dayOfWeek: 3, startSection: 1, endSection: 2, weekMask: '1', weeks: [1] }
    ]
  }
  let timetableFailed = false
  try {
    store.saveTimetable(snapshotB)
  } catch {
    timetableFailed = true
  }
  const kept = store.getTimetable()
  check('saveTimetable 失败必须抛错', timetableFailed)
  check('saveTimetable 失败必须保留旧课表', kept?.message === '旧课表' && kept?.entries?.[0]?.courseName === '旧课')

  const now = Date.now()
  const insertAudit = store.db.prepare(
    'INSERT INTO audit_logs (id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)'
  )
  insertAudit.run('a-old-normal', 'task.old', 't', '', new Date(now - 100 * 86400000).toISOString())
  insertAudit.run('a-old-heartbeat', 'campus.status', 'campus', '', new Date(now - 10 * 86400000).toISOString())
  insertAudit.run('a-new-heartbeat', 'campus.status', 'campus', '', new Date(now - 3 * 86400000).toISOString())
  insertAudit.run('a-new-normal', 'task.new', 't', '', new Date(now - 30 * 86400000).toISOString())
  store.pruneAuditLogs(90)
  const remainingAudit = store.db.prepare('SELECT id FROM audit_logs ORDER BY id').all().map((row) => String(row.id))
  check('普通审计按 90 天保留', remainingAudit.includes('a-new-normal'))
  check('普通审计超过 90 天删除', !remainingAudit.includes('a-old-normal'))
  check('心跳审计超过 7 天删除', !remainingAudit.includes('a-old-heartbeat'))
  check('心跳审计 7 天内保留', remainingAudit.includes('a-new-heartbeat'))

  store.close()
  check('close 后 isOpen=false', store.isOpen() === false)
  store.reopen()
  check('reopen 后 isOpen=true 且可查询', store.isOpen() === true && store.listTasks().length === 2)
  store.close()
  const store2 = new dbModule.Store()
  check('旧库重启迁移幂等 user_version=1', store2.getSchemaVersion() === 1)
  check('旧库重启 schema_migrations 不重复', store2.listSchemaMigrations().length === 1)
  store2.startHousekeeping(60_000)
  store2.stopHousekeeping()
  store2.close()
  store = null
} catch (error) {
  failures.push(`数据库运行时断言异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  try {
    store?.close()
  } catch {
    // ignore
  }
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true })
}

// ---------- 3. 备份运行时断言 ----------
let backupTemp = ''
try {
  backupTemp = mkdtempSync(join(tmpdir(), 'mozhou-backup-113-'))
  const errorsModule = loadModule('src/main/services/errors.ts', {})
  let appPath = backupTemp
  const backupModule = loadModule('src/main/services/backup.ts', {
    electron: { app: { getPath: () => appPath } },
    'node:fs': nodeFs,
    'node:path': nodePath,
    './errors': errorsModule,
    './logger': { logWarn: () => {} }
  })

  // 3a. prune keeps 7 standard backups, never touches non-standard files.
  const pruneRoot = join(backupTemp, 'prune-app')
  const pruneDir = join(pruneRoot, 'data', 'backups')
  mkdirSync(pruneDir, { recursive: true })
  createDatabaseFile(join(pruneRoot, 'data', 'mozhou.db'), 'prune-live')
  appPath = pruneRoot
  for (let index = 0; index < 9; index += 1) {
    const file = join(pruneDir, `mozhou-20261201-0000${String(index).padStart(2, '0')}.db`)
    writeFileSync(file, 'fixture')
    const stamp = new Date(2026, 0, index + 1).getTime() / 1000
    utimesSync(file, stamp, stamp)
  }
  const cuaFile = join(pruneDir, 'cua-rollback-20261201.db')
  writeFileSync(cuaFile, 'user-data-do-not-delete')
  const pruneService = new backupModule.BackupService(
    { snapshotTo: (path) => copyFileSync(join(pruneRoot, 'data', 'mozhou.db'), path), verifyDatabaseFile: verifyRealDatabase, close() {}, reopen() {}, isOpen: () => true },
    { quiesce: () => {} }
  )
  const removed = pruneService.prune(7)
  check('prune 只保留 7 个标准备份', pruneService.list().length === 7, `实际 ${pruneService.list().length}`)
  check('prune 返回删除数量', removed === 2, `实际 ${removed}`)
  check('prune 不得删除非标准 cua-rollback', existsSync(cuaFile))

  // 3b. restore success: auto safety backup + reopen.
  const restoreRoot = join(backupTemp, 'restore-app')
  const restoreDir = join(restoreRoot, 'data', 'backups')
  mkdirSync(restoreDir, { recursive: true })
  const liveDb = join(restoreRoot, 'data', 'mozhou.db')
  createDatabaseFile(liveDb, 'live-original')
  appPath = restoreRoot
  let closed = false
  let quiesceCalls = 0
  const verifyQueue = []
  const fakeStore = {
    snapshotTo: (path) => copyFileSync(liveDb, path),
    verifyDatabaseFile: (path) => (verifyQueue.length ? verifyQueue.shift() : verifyRealDatabase(path)),
    close: () => { closed = true },
    reopen: () => { closed = false },
    isOpen: () => !closed
  }
  const service = new backupModule.BackupService(fakeStore, { quiesce: () => { quiesceCalls += 1 } })
  const target = join(restoreDir, 'mozhou-20261214-000000.db')
  createDatabaseFile(target, 'target-restored')
  await service.restore(target)
  check('restore 成功必须重新打开 store', closed === false)
  check('restore 成功必须恢复目标库', readMarker(liveDb) === 'target-restored')
  check('restore 前必须自动备份当前库', service.list().length >= 2, `备份数 ${service.list().length}`)
  check('restore 必须调用 quiesce', quiesceCalls === 1)

  // 3c. restore failure after close: rollback + reopen, never left closed.
  rmSync(liveDb, { force: true })
  createDatabaseFile(liveDb, 'original-rollback')
  const target2 = join(restoreDir, 'mozhou-20261214-000001.db')
  createDatabaseFile(target2, 'target-broken')
  verifyQueue.push({ ok: true, reason: '' }, { ok: false, reason: 'simulated corrupt' })
  let restoreThrew = false
  try {
    await service.restore(target2)
  } catch {
    restoreThrew = true
  }
  check('restore 中途失败必须抛错', restoreThrew)
  check('restore 失败后 store 必须重新打开', closed === false)
  check('restore 失败必须回滚到恢复前备份', readMarker(liveDb) === 'original-rollback', readMarker(liveDb))

  // 3d. 数据库损坏导致 snapshotTo 失败时，仍要用原始 db+wal+shm 副本恢复成功。
  rmSync(liveDb, { force: true })
  createDatabaseFile(liveDb, 'damaged-live')
  const target3 = join(restoreDir, 'mozhou-20261214-000002.db')
  createDatabaseFile(target3, 'target-from-damaged')
  const damagedStore = {
    snapshotTo: () => { throw new Error('database disk image is malformed') },
    verifyDatabaseFile: verifyRealDatabase,
    close: () => { closed = true },
    reopen: () => { closed = false },
    isOpen: () => !closed
  }
  const damagedService = new backupModule.BackupService(damagedStore, { quiesce: () => {} })
  await damagedService.restore(target3)
  check('snapshotTo 失败时紧急副本仍可恢复', readMarker(liveDb) === 'target-from-damaged', readMarker(liveDb))
  check('紧急副本恢复后 store 已重新打开', closed === false)
} catch (error) {
  failures.push(`备份运行时断言异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  if (backupTemp) rmSync(backupTemp, { recursive: true, force: true })
}

// ---------- 4. 真实 Store + BackupService 往返 ----------
let realRoundTripTemp = ''
try {
  realRoundTripTemp = mkdtempSync(join(tmpdir(), 'mozhou-backup-roundtrip-'))
  mkdirSync(join(realRoundTripTemp, 'data'), { recursive: true })
  const dbModule = loadModule('src/main/services/database.ts', {
    electron: { app: { getPath: () => realRoundTripTemp } },
    'node:module': { createRequire },
    'node:path': { join },
    'node:fs': { mkdirSync },
    '../../shared/auditRedaction': loadModule('src/shared/auditRedaction.ts'),
    '../../shared/courseName': loadModule('src/shared/courseName.ts'),
    './logger': { logWarn: () => {} }
  })
  const realBackupModule = loadModule('src/main/services/backup.ts', {
    electron: { app: { getPath: () => realRoundTripTemp } },
    'node:fs': nodeFs,
    'node:path': nodePath,
    './errors': loadModule('src/main/services/errors.ts', {}),
    './logger': { logWarn: () => {} }
  })
  const realStore = new dbModule.Store()
  const realService = new realBackupModule.BackupService(realStore, { quiesce: () => {} })
  realStore.savePortalSnapshot('roundtrip', { value: 'before' })
  const snapshot = realService.create()
  check('真实 Store 备份文件存在且可列出', existsSync(snapshot.path) && realService.list().some((item) => item.name === snapshot.name))
  // 模拟 1.12 备份：删掉 1.13 才有的版本表并把 user_version 归零。
  const legacySnapshot = new DatabaseSync(snapshot.path)
  legacySnapshot.exec('DROP TABLE schema_migrations; PRAGMA user_version = 0')
  legacySnapshot.close()
  realStore.savePortalSnapshot('roundtrip', { value: 'after' })
  await realService.restore(snapshot.path)
  check('真实 Store 恢复后数据回到备份时刻', realStore.getPortalSnapshot('roundtrip')?.value === 'before')
  check('真实 Store 恢复后仍为打开状态', realStore.isOpen() === true)
  check('恢复旧备份后进程内补 schema_migrations', realStore.getSchemaVersion() === 1 && realStore.listSchemaMigrations().length === 1)
  // 模拟只有 settings 表、缺全部基础表的 1.12 前旧备份：restore 后必须补齐基础表。
  const bareLegacyPath = join(realRoundTripTemp, 'data', 'backups', 'mozhou-20261213-000000.db')
  mkdirSync(dirname(bareLegacyPath), { recursive: true })
  createDatabaseFile(bareLegacyPath, 'bare-legacy')
  await realService.restore(bareLegacyPath)
  check('缺基础表的旧备份恢复后可查询 tasks', realStore.listTasks().length === 0)
  check(
    '缺基础表的旧备份恢复后 notifications 表已创建',
    Boolean(realStore.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notifications'").get())
  )
  realStore.close()
} catch (error) {
  failures.push(`真实备份往返断言异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  if (realRoundTripTemp) rmSync(realRoundTripTemp, { recursive: true, force: true })
}

if (failures.length) {
  console.error('data governance assertions FAILED:')
  for (const item of failures) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('data governance assertions ok')
