/**
 * 历史审计日志一次性清洗：旧版本曾把 llmApiKey / apiKey / token 等敏感字段
 * 原样写进 audit_logs.detail。默认 dry-run 只统计，加 --apply 才在 VACUUM INTO
 * 备份之后就地脱敏。
 *
 * 用法：
 *   node scripts/cleanup-audit.mjs                 # dry-run，统计将清洗的行数
 *   node scripts/cleanup-audit.mjs --apply         # 先备份，再清洗
 *   node scripts/cleanup-audit.mjs --db <路径>      # 指定数据库（默认 %APPDATA%/墨舟/data/mozhou.db）
 */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MASK = '[已脱敏]'
const SENSITIVE_KEY = /(key|token|secret|password)/i
const LONG_SECRET = /^[A-Za-z0-9+/_=-]{40,}$/

function redactValue(value) {
  if (typeof value === 'string') return LONG_SECRET.test(value) ? MASK : value
  if (Array.isArray(value)) return value.map((item) => redactValue(item))
  if (value && typeof value === 'object') {
    const output = {}
    for (const [key, item] of Object.entries(value)) {
      output[key] = SENSITIVE_KEY.test(key) ? MASK : redactValue(item)
    }
    return output
  }
  return value
}

function redactDetail(detail) {
  const text = String(detail ?? '')
  if (!text) return ''
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object') return JSON.stringify(redactValue(parsed))
  } catch {
    // 继续走文本规则。
  }
  return text
    .replace(
      /((?:[A-Za-z0-9_.-]*(?:key|token|secret|password)[A-Za-z0-9_.-]*)"?\s*[:=]\s*)("?[^",\s}]+"?)/gi,
      `$1${MASK}`
    )
    .replace(/[A-Za-z0-9+/_=-]{40,}={0,2}/g, MASK)
}

function defaultDbPath() {
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const productName = String(packageJson.productName || 'Mozhou')
  const roaming = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  return join(roaming, productName, 'data', 'mozhou.db')
}

function parseArgs(argv) {
  let apply = false
  let dbPath = ''
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--apply') apply = true
    else if (arg === '--dry-run') apply = false
    else if (arg === '--db') {
      dbPath = argv[index + 1] ?? ''
      index += 1
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：node scripts/cleanup-audit.mjs [--apply] [--db <路径>]')
      process.exit(0)
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }
  return { apply, dbPath: dbPath ? resolve(dbPath) : defaultDbPath() }
}

function integrityOk(path) {
  const probe = new DatabaseSync(path, { readOnly: true })
  try {
    const row = probe.prepare('PRAGMA integrity_check').get()
    return String(row?.integrity_check ?? '') === 'ok'
  } finally {
    probe.close()
  }
}

const { apply, dbPath } = parseArgs(process.argv.slice(2))
if (!existsSync(dbPath)) {
  console.error(`审计清洗失败：数据库不存在 ${dbPath}`)
  process.exit(1)
}

const db = new DatabaseSync(dbPath, { readOnly: !apply })
let backupPath = ''
let changed = 0
let scanned = 0
try {
  const rows = db.prepare('SELECT id, detail FROM audit_logs').all()
  scanned = rows.length
  const pending = []
  for (const row of rows) {
    const original = String(row.detail ?? '')
    const redacted = redactDetail(original)
    if (redacted !== original) pending.push({ id: String(row.id), detail: redacted })
  }
  changed = pending.length
  if (apply && pending.length) {
    const backupDir = join(dirname(dbPath), 'backups')
    mkdirSync(backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '')
    backupPath = join(backupDir, `mozhou-before-audit-cleanup-${stamp}.db`)
    db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`)
    if (!existsSync(backupPath) || statSync(backupPath).size === 0) {
      throw new Error('VACUUM INTO 备份失败')
    }
    if (!integrityOk(backupPath)) throw new Error('备份 integrity_check 失败')
    db.exec('BEGIN IMMEDIATE')
    try {
      const update = db.prepare('UPDATE audit_logs SET detail = ? WHERE id = ?')
      for (const row of pending) update.run(row.detail, row.id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  console.log(`扫描 audit_logs ${scanned} 行，命中敏感字段 ${changed} 行`)
  if (!apply) {
    console.log('dry-run：未写入任何数据；确认后加 --apply 执行')
  } else if (changed) {
    console.log(`已清洗 ${changed} 行；备份：${backupPath}`)
  } else {
    console.log('没有需要清洗的行')
  }
} catch (error) {
  console.error(`审计清洗失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  db.close()
}
