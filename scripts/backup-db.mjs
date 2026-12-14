/**
 * 发布脚本用数据库快照工具。
 *
 * 用法：
 *   node scripts/backup-db.mjs <source.db> <dest.db>
 *     用 VACUUM INTO 生成一致性单文件快照（包含 source 的 WAL 中已提交事务），
 *     随后对快照执行 PRAGMA integrity_check。
 *   node scripts/backup-db.mjs --verify <db>
 *     只校验一个数据库文件：integrity_check=ok 且存在 settings 表。
 *
 * 退出码：0 成功；1 失败。失败时打印可读错误到 stderr。
 */
import { existsSync, rmSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

function fail(message) {
  console.error(`backup-db: ${message}`)
  process.exit(1)
}

function quoteSqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

function verify(path) {
  if (!existsSync(path)) fail(`文件不存在：${path}`)
  let db
  try {
    db = new DatabaseSync(path)
    const integrity = db.prepare('PRAGMA integrity_check').get()
    const ok = String(integrity?.integrity_check ?? '').toLowerCase() === 'ok'
    if (!ok) fail(`integrity_check 未通过：${path}`)
    const settings = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'")
      .get()
    if (!settings?.name) fail(`不是墨舟数据库（缺少 settings 表）：${path}`)
    return { integrity: 'ok', schemaVersion: Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0) }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
  } finally {
    try {
      db?.close()
    } catch {
      // ignore
    }
  }
}

const args = process.argv.slice(2)
if (args[0] === '--verify') {
  const result = verify(args[1])
  console.log(JSON.stringify({ path: args[1], ...result }))
  process.exit(0)
}
if (args.length < 2) fail('用法：node scripts/backup-db.mjs <source.db> <dest.db> 或 --verify <db>')

const [source, destination] = args
if (!existsSync(source)) fail(`源数据库不存在：${source}`)
if (existsSync(destination)) rmSync(destination, { force: true })

let db
try {
  db = new DatabaseSync(source)
  db.exec(`VACUUM INTO ${quoteSqlLiteral(destination)}`)
} catch (error) {
  fail(`VACUUM INTO 失败：${error instanceof Error ? error.message : String(error)}`)
} finally {
  try {
    db?.close()
  } catch {
    // ignore
  }
}

const result = verify(destination)
console.log(JSON.stringify({ path: destination, bytes: statSync(destination).size, ...result }))
