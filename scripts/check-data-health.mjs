/**
 * 数据健康检查（只读，不删除任何数据）。
 *
 * 用法：
 *   node scripts/check-data-health.mjs                 # 检查默认墨舟数据库
 *   node scripts/check-data-health.mjs --db <path>     # 检查指定数据库
 *   node scripts/check-data-health.mjs --json          # JSON 输出
 *   node scripts/check-data-health.mjs --self-test     # 用临时库验证重复检测逻辑
 *
 * chat_messages 的重复只做检测报告，绝不删除或修改数据。
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function parseArgs(argv) {
  const options = { db: '', json: false, selfTest: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--db') {
      options.db = argv[index + 1] ?? ''
      index += 1
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--self-test') {
      options.selfTest = true
    }
  }
  return options
}

function defaultDbPath() {
  const appData = process.env.APPDATA
  if (!appData) return ''
  return join(appData, '墨舟', 'data', 'mozhou.db')
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)?.name)
}

function countRows(db, table) {
  if (!tableExists(db, table)) return 0
  return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n ?? 0)
}

export function inspectDatabase(dbPath) {
  if (!existsSync(dbPath)) {
    return { ok: false, missing: true, path: dbPath, errors: [`数据库不存在：${dbPath}`] }
  }
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const integrity = String(db.prepare('PRAGMA integrity_check').get()?.integrity_check ?? '')
    const userVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
    const migrations = tableExists(db, 'schema_migrations')
      ? db
          .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
          .all()
          .map((row) => ({ version: Number(row.version), name: String(row.name), appliedAt: String(row.applied_at) }))
      : []
    const counts = {
      chatMessages: countRows(db, 'chat_messages'),
      messageThreads: countRows(db, 'message_threads'),
      tasks: countRows(db, 'tasks'),
      auditLogs: countRows(db, 'audit_logs')
    }
    const duplicateGroups = tableExists(db, 'chat_messages')
      ? db
          .prepare(
            `SELECT thread_id, sender_name, direction, kind, created_at, COUNT(*) AS n,
                    substr(text, 1, 120) AS sample
             FROM chat_messages
             GROUP BY thread_id, sender_name, direction, kind, text, created_at
             HAVING COUNT(*) > 1
             ORDER BY n DESC, created_at ASC
             LIMIT 100`
          )
          .all()
          .map((row) => ({
            threadId: String(row.thread_id),
            sender: String(row.sender_name),
            direction: String(row.direction),
            kind: String(row.kind),
            createdAt: String(row.created_at),
            count: Number(row.n),
            sample: String(row.sample ?? '')
          }))
      : []
    const orphanChatMessages =
      tableExists(db, 'chat_messages') && tableExists(db, 'message_threads')
        ? Number(
            db
              .prepare(
                `SELECT COUNT(*) AS n FROM chat_messages c
                 LEFT JOIN message_threads t ON t.id = c.thread_id
                 WHERE t.id IS NULL`
              )
              .get()?.n ?? 0
          )
        : 0
    const duplicateTotal = duplicateGroups.reduce((sum, group) => sum + (group.count - 1), 0)
    return {
      ok: integrity.toLowerCase() === 'ok',
      missing: false,
      path: dbPath,
      integrity,
      userVersion,
      migrations,
      counts,
      duplicateGroups,
      duplicateExtraRows: duplicateTotal,
      orphanChatMessages,
      errors: integrity.toLowerCase() === 'ok' ? [] : [`integrity_check 未通过：${integrity}`]
    }
  } finally {
    try {
      db.close()
    } catch {
      // ignore
    }
  }
}

function printReport(report) {
  if (report.missing) {
    console.log(`data-health: ${report.errors[0]}`)
    return
  }
  console.log(`data-health: ${report.path}`)
  console.log(`  integrity_check: ${report.integrity}`)
  console.log(`  user_version: ${report.userVersion}`)
  console.log(`  schema_migrations: ${report.migrations.map((item) => `${item.version}:${item.name}`).join(', ') || '(none)'}`)
  console.log(
    `  tables: chat_messages=${report.counts.chatMessages} message_threads=${report.counts.messageThreads} tasks=${report.counts.tasks} audit_logs=${report.counts.auditLogs}`
  )
  console.log(`  chat_messages duplicate extra rows: ${report.duplicateExtraRows} (report only, never deleted)`)
  for (const group of report.duplicateGroups.slice(0, 20)) {
    console.log(
      `    - thread=${group.threadId} sender=${group.sender} direction=${group.direction} kind=${group.kind} created=${group.createdAt} x${group.count} sample=${JSON.stringify(group.sample)}`
    )
  }
  if (report.duplicateGroups.length > 20) console.log(`    ... ${report.duplicateGroups.length - 20} more group(s)`)
  console.log(`  orphan chat_messages: ${report.orphanChatMessages}`)
}

function selfTest() {
  const tempRoot = mkdtempSync(join(tmpdir(), 'mozhou-health-'))
  const dbPath = join(tempRoot, 'mozhou.db')
  try {
    const db = new DatabaseSync(dbPath)
    db.exec(`
      PRAGMA user_version = 1;
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations VALUES (1, '1.13.0', '2026-12-14T00:00:00.000Z');
      CREATE TABLE message_threads (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE chat_messages (
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, platform TEXT NOT NULL, sender_id TEXT,
        sender_name TEXT NOT NULL, direction TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
        created_at TEXT NOT NULL, urgent INTEGER NOT NULL DEFAULT 0, raw_type TEXT, updated_at TEXT NOT NULL
      );
      CREATE TABLE tasks (id TEXT PRIMARY KEY);
      CREATE TABLE audit_logs (id TEXT PRIMARY KEY, action TEXT, target TEXT, detail TEXT, created_at TEXT);
      INSERT INTO message_threads VALUES ('thread-1', 'fixture');
      INSERT INTO chat_messages VALUES ('m1','thread-1','qq','u1','alice','in','text','hello','2026-12-14T00:00:00.000Z',0,NULL,'2026-12-14T00:00:00.000Z');
      INSERT INTO chat_messages VALUES ('m2','thread-1','qq','u1','alice','in','text','hello','2026-12-14T00:00:00.000Z',0,NULL,'2026-12-14T00:00:00.000Z');
      INSERT INTO chat_messages VALUES ('m3','thread-1','qq','u1','alice','in','text','unique','2026-12-14T00:01:00.000Z',0,NULL,'2026-12-14T00:01:00.000Z');
      INSERT INTO chat_messages VALUES ('m4','thread-missing','qq','u1','bob','in','text','orphan','2026-12-14T00:02:00.000Z',0,NULL,'2026-12-14T00:02:00.000Z');
    `)
    db.close()
    const report = inspectDatabase(dbPath)
    const failures = []
    if (report.integrity !== 'ok') failures.push(`integrity=${report.integrity}`)
    if (report.duplicateExtraRows !== 1) failures.push(`duplicateExtraRows=${report.duplicateExtraRows}`)
    if (report.orphanChatMessages !== 1) failures.push(`orphanChatMessages=${report.orphanChatMessages}`)
    if (report.userVersion !== 1) failures.push(`userVersion=${report.userVersion}`)
    if (failures.length) {
      console.error(`data-health self-test FAILED: ${failures.join(', ')}`)
      process.exitCode = 1
      return
    }
    console.log('data-health self-test ok')
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

const options = parseArgs(process.argv.slice(2))
if (options.selfTest) {
  selfTest()
} else {
  const dbPath = options.db || defaultDbPath()
  if (!dbPath) {
    console.error('data-health: 未指定数据库路径，且当前环境没有 APPDATA')
    process.exit(1)
  }
  const report = inspectDatabase(dbPath)
  if (options.json) console.log(JSON.stringify(report, null, 2))
  else printReport(report)
  if (!report.ok) process.exitCode = 1
}
