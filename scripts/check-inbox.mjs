#!/usr/bin/env node
/**
 * 通用 JSONL 收件箱自检。
 *
 * 直接加载 src/main/services/bridges/inbox.ts（Node 24 原生类型剥离），
 * 用临时目录覆盖：文件名规范、schema 校验、跨平台串号、重复 message id、
 * 游标增量与回退、超限文件、空文件/空目录、错误信息不泄露消息正文。
 */
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const inbox = await import(pathToFileURL(join(root, 'src/main/services/bridges/inbox.ts')).href)

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? '[ok]' : '[fail]'} ${name}${detail ? `：${detail}` : ''}`)
  if (!ok) failures += 1
}

const tempDirs = []
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'mozhou-inbox-'))
  tempDirs.push(dir)
  return dir
}

function writeJsonl(file, lines) {
  const body = lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')
  writeFileSync(file, `${body}\n`, 'utf8')
}

const base = {
  platform: 'feishu',
  chat_id: 'c1',
  chat_name: '测试会话',
  sender_name: '同学',
  text: '课程调整到周五',
  timestamp: '2026-12-14T10:00:00+08:00'
}

// --- 文件名规范 ---
for (const name of ['feishu-2026-12-14.jsonl', 'feishu-a.b_c.jsonl', 'FEISHU-X.JSONL']) {
  check(`文件名接受 ${name}`, inbox.matchesInboxFileName(name, 'feishu'))
}
for (const name of ['feishu.jsonl', 'feishu-.jsonl', 'dingtalk-x.jsonl', 'feishu-x.txt', 'xfeishu-a.jsonl', 'feishu-a/b.jsonl']) {
  check(`文件名拒绝 ${name}`, !inbox.matchesInboxFileName(name, 'feishu'))
}

const listingDir = tempDir()
writeFileSync(join(listingDir, 'feishu-a.jsonl'), '')
writeFileSync(join(listingDir, 'dingtalk-b.jsonl'), '')
writeFileSync(join(listingDir, 'readme.txt'), '')
const listing = inbox.listInboxFiles(listingDir, 'feishu')
check('目录扫描只取本平台命名文件', listing.files.length === 1 && listing.files[0] === 'feishu-a.jsonl', JSON.stringify(listing))
check('目录扫描记录其它平台文件', listing.ignored.includes('dingtalk-b.jsonl'))
const missingDir = inbox.listInboxFiles(join(listingDir, 'missing'), 'feishu')
check('无目录明确提示 exists=false', missingDir.exists === false && missingDir.files.length === 0)
const emptyDirectory = tempDir()
const emptyListing = inbox.listInboxFiles(emptyDirectory, 'feishu')
check('空目录 exists=true 且 files=0', emptyListing.exists === true && emptyListing.files.length === 0)

// --- 畸形行 / 必需字段 / 错误不泄露正文 ---
const malformedFile = join(tempDir(), 'feishu-bad.jsonl')
writeJsonl(malformedFile, [
  { ...base, id: 'm1' },
  '{broken json',
  { platform: 'feishu', text: 'SECRET_TEXT_SHOULD_NOT_LEAK', timestamp: base.timestamp },
  { platform: 'feishu', chat_id: 'c3', kind: 'image', text: '', id: 'm3' }
])
const malformed = inbox.readInboxFile(malformedFile, 'feishu')
const malformedCodes = malformed.issues.map((issue) => issue.code)
check('畸形 JSON 行被跳过', malformedCodes.includes('invalid_json'))
check('缺少必需字段被拒绝', malformedCodes.includes('missing_chat_id'))
check('有效记录仍被读取', malformed.records.length === 2, `records=${malformed.records.length}`)
check('错误信息不包含消息正文', !JSON.stringify(malformed.issues).includes('SECRET_TEXT_SHOULD_NOT_LEAK'))
check(
  '解析失败行不推进游标（只到最后一个连续成功行）',
  malformed.cursor.lineCount === 1,
  `lineCount=${malformed.cursor.lineCount}`
)
check('解析失败项标记 retry 供 UI 提示', malformed.issues.some((issue) => issue.retry === true))

// 修复坏行后从原游标重读，后续记录必须能补回来（不能永久跳过）。
const repairedFile = join(tempDir(), 'feishu-repaired.jsonl')
writeJsonl(repairedFile, [
  { ...base, id: 'm1' },
  { ...base, id: 'm2', text: '修复后的消息' }
])
const repairedRead = inbox.readInboxFile(repairedFile, 'feishu', malformed.cursor)
check('修复坏行后游标继续推进并读到后续记录', repairedRead.records.some((record) => record.messageId.includes('m2')) && repairedRead.cursor.lineCount === 2)

const missingTextFile = join(tempDir(), 'feishu-no-text.jsonl')
writeJsonl(missingTextFile, [{ platform: 'feishu', chat_id: 'c1' }])
const missingText = inbox.readInboxFile(missingTextFile, 'feishu')
check('缺少 text 被拒绝', missingText.issues.some((issue) => issue.code === 'missing_text'))

// --- 重复 message id ---
const duplicateFile = join(tempDir(), 'feishu-dup.jsonl')
writeJsonl(duplicateFile, [
  { ...base, id: 'dup-1', text: '第一次' },
  { ...base, id: 'dup-1', text: '第二次' }
])
const duplicateRead = inbox.readInboxFile(duplicateFile, 'feishu')
const deduped = inbox.dedupeInboxRecords(duplicateRead.records)
check('重复 message id 去重', deduped.records.length === 1 && deduped.duplicates === 1, `unique=${deduped.records.length}, dup=${deduped.duplicates}`)

// --- 缺省 id 与 timestamp：messageId 必须稳定 ---
const noIdFile = join(tempDir(), 'feishu-no-id.jsonl')
writeJsonl(noIdFile, [{ platform: 'feishu', chat_id: 'c1', chat_name: '无 id 会话', text: '同一行重复读取' }])
const noIdFirst = inbox.readInboxFile(noIdFile, 'feishu')
const noIdSecond = inbox.readInboxFile(noIdFile, 'feishu')
check(
  '同一行连续读取两次 messageId 相同',
  noIdFirst.records.length === 1 &&
    noIdSecond.records.length === 1 &&
    noIdFirst.records[0].messageId === noIdSecond.records[0].messageId,
  `first=${noIdFirst.records[0]?.messageId}, second=${noIdSecond.records[0]?.messageId}`
)
check(
  '缺省 timestamp 使用稳定回退时间',
  noIdFirst.records.length === 1 &&
    noIdSecond.records.length === 1 &&
    noIdFirst.records[0].createdAt === noIdSecond.records[0].createdAt
)

// --- 跨平台串号拒绝 ---
const crossFile = join(tempDir(), 'feishu-cross.jsonl')
writeJsonl(crossFile, [
  { ...base, platform: 'dingtalk', id: 'x1' },
  { ...base, platform: 'feishu', source: 'dingtalk', id: 'x2' },
  { ...base, id: 'x3' }
])
const cross = inbox.readInboxFile(crossFile, 'feishu')
check('跨平台记录被拒绝', cross.records.length === 1 && cross.records[0].messageId === 'x3', `records=${cross.records.length}`)
check('跨平台错误码明确', cross.issues.filter((issue) => issue.code === 'platform_mismatch').length === 2)

const noPlatformFile = join(tempDir(), 'feishu-no-platform.jsonl')
writeJsonl(noPlatformFile, [{ chat_id: 'c1', text: 'hi' }])
const noPlatform = inbox.readInboxFile(noPlatformFile, 'feishu')
check('缺少 platform 被拒绝', noPlatform.issues.some((issue) => issue.code === 'missing_platform'))

// --- 游标：增量、回退 ---
const cursorFile = join(tempDir(), 'feishu-cursor.jsonl')
writeJsonl(cursorFile, [
  { ...base, id: 'c1' },
  { ...base, id: 'c2' }
])
const firstRead = inbox.readInboxFile(cursorFile, 'feishu')
check('首次读取完整文件', firstRead.records.length === 2 && firstRead.cursor.lineCount === 2)
appendFileSync(cursorFile, `${JSON.stringify({ ...base, id: 'c3' })}\n`, 'utf8')
let stat = statSync(cursorFile)
const incrementalPlan = inbox.planFileRead(firstRead.cursor, { size: stat.size, mtimeMs: stat.mtimeMs })
check('追加后命中增量游标', incrementalPlan.mode === 'incremental' && incrementalPlan.startLine === 2, JSON.stringify(incrementalPlan))
const incrementalRead = inbox.readInboxFile(cursorFile, 'feishu', firstRead.cursor)
check('增量只读新行', incrementalRead.records.length === 1 && incrementalRead.records[0].messageId === 'c3', `records=${incrementalRead.records.length}`)
const unchangedRead = inbox.readInboxFile(cursorFile, 'feishu', incrementalRead.cursor)
check('文件未变化时跳过并标记 unchanged', unchangedRead.unchanged === true && unchangedRead.records.length === 0)

writeJsonl(cursorFile, [{ ...base, id: 'c9' }])
stat = statSync(cursorFile)
const rollbackPlan = inbox.planFileRead(incrementalRead.cursor, { size: stat.size, mtimeMs: stat.mtimeMs })
check('截断文件触发游标回退', rollbackPlan.mode === 'full' && rollbackPlan.reason === 'cursor_rollback', JSON.stringify(rollbackPlan))
const rollbackRead = inbox.readInboxFile(cursorFile, 'feishu', incrementalRead.cursor)
check('回退后从头重读', rollbackRead.records.length === 1 && rollbackRead.records[0].messageId === 'c9', `records=${rollbackRead.records.length}`)

utimesSync(cursorFile, new Date(2000, 0, 1), new Date(2000, 0, 1))
stat = statSync(cursorFile)
const mtimeRollback = inbox.planFileRead(rollbackRead.cursor, { size: stat.size, mtimeMs: stat.mtimeMs })
check('mtime 变旧触发回退', mtimeRollback.mode === 'full' && mtimeRollback.reason === 'cursor_rollback')

// --- 单轮记录上限：只消费上限内的行，下一轮继续 ---
const limitFile = join(tempDir(), 'feishu-limit.jsonl')
writeJsonl(limitFile, [
  { ...base, id: 'limit-1', text: '第一条' },
  { ...base, id: 'limit-2', text: '第二条' },
  { ...base, id: 'limit-3', text: '第三条' }
])
const limitFirst = inbox.readInboxFile(limitFile, 'feishu', undefined, { maxRecords: 2 })
check(
  '3 行文件 maxRecords=2：首轮 2 条',
  limitFirst.records.length === 2 && limitFirst.records.map((record) => record.messageId).join(',') === 'limit-1,limit-2',
  `records=${limitFirst.records.length}`
)
check('maxRecords 命中时游标只消费 2 行', limitFirst.cursor.lineCount === 2, `lineCount=${limitFirst.cursor.lineCount}`)
const limitSecond = inbox.readInboxFile(limitFile, 'feishu', limitFirst.cursor, { maxRecords: 2 })
check(
  '3 行文件 maxRecords=2：次轮读到第 3 条',
  limitSecond.records.length === 1 && limitSecond.records[0].messageId === 'limit-3',
  `records=${limitSecond.records.length}`
)
check('maxRecords 续读后游标到文件末尾', limitSecond.cursor.lineCount === 3, `lineCount=${limitSecond.cursor.lineCount}`)

// 坏行不能被 record_limit 的游标推进吞掉：首行是两条批量记录，坏行夹在中间，
// 末行好行触发第三条第上限命中。首轮游标只能停在坏行之前，下一轮必须重试坏行。
const limitBadFile = join(tempDir(), 'feishu-limit-bad.jsonl')
writeJsonl(limitBadFile, [
  JSON.stringify([
    { ...base, id: 'lb-1' },
    { ...base, id: 'lb-2' }
  ]),
  '{broken json after good lines',
  { ...base, id: 'lb-3' }
])
const limitBadFirst = inbox.readInboxFile(limitBadFile, 'feishu', undefined, { maxRecords: 2 })
check(
  '好行/坏行/好行 + maxRecords=2：坏行不被消费',
  limitBadFirst.records.length === 2 &&
    limitBadFirst.cursor.lineCount === 1 &&
    limitBadFirst.issues.some((issue) => issue.code === 'invalid_json'),
  `records=${limitBadFirst.records.length}, lineCount=${limitBadFirst.cursor.lineCount}`
)
const limitBadSecond = inbox.readInboxFile(limitBadFile, 'feishu', limitBadFirst.cursor, { maxRecords: 2 })
check(
  '好行/坏行/好行 + maxRecords=2：下一轮重试坏行并补读后续好行',
  limitBadSecond.issues.some((issue) => issue.code === 'invalid_json') &&
    limitBadSecond.records.some((record) => record.messageId === 'lb-3'),
  `records=${limitBadSecond.records.length}, issues=${limitBadSecond.issues.map((issue) => issue.code).join(',')}`
)

// 一行是数组（批量消息）时，上限命中后也要从行内下一条候选继续。
const batchFile = join(tempDir(), 'feishu-batch.jsonl')
writeJsonl(batchFile, [
  JSON.stringify([
    { ...base, id: 'batch-1' },
    { ...base, id: 'batch-2' },
    { ...base, id: 'batch-3' }
  ])
])
const batchFirst = inbox.readInboxFile(batchFile, 'feishu', undefined, { maxRecords: 2 })
const batchSecond = inbox.readInboxFile(batchFile, 'feishu', batchFirst.cursor, { maxRecords: 2 })
check(
  '数组行 maxRecords=2：首轮 2 条、次轮 1 条',
  batchFirst.records.length === 2 &&
    batchFirst.cursor.itemIndex === 2 &&
    batchSecond.records.length === 1 &&
    batchSecond.records[0].messageId === 'batch-3',
  `first=${batchFirst.records.length}, itemIndex=${batchFirst.cursor.itemIndex}, second=${batchSecond.records.length}`
)

// --- 超限文件 / 超长行 / 超长正文 ---
const bigFile = join(tempDir(), 'feishu-big.jsonl')
writeFileSync(bigFile, 'x'.repeat(200), 'utf8')
const bigRead = inbox.readInboxFile(bigFile, 'feishu', undefined, { maxFileBytes: 64 })
check('超限文件整文件跳过', bigRead.issues.some((issue) => issue.code === 'file_too_large') && bigRead.records.length === 0)

const longLineFile = join(tempDir(), 'feishu-long-line.jsonl')
writeJsonl(longLineFile, [{ ...base, id: 'l1', text: 'x'.repeat(200) }])
const longLineRead = inbox.readInboxFile(longLineFile, 'feishu', undefined, { maxLineBytes: 64 })
check('超长行被跳过', longLineRead.issues.some((issue) => issue.code === 'line_too_long'))

const longTextFile = join(tempDir(), 'feishu-long-text.jsonl')
writeJsonl(longTextFile, [{ ...base, id: 't1', text: '中'.repeat(40) }])
const longTextRead = inbox.readInboxFile(longTextFile, 'feishu', undefined, { maxTextLength: 10 })
check('超长正文被拒绝', longTextRead.issues.some((issue) => issue.code === 'text_too_long'))

// --- 类型校验 ---
const typeFile = join(tempDir(), 'feishu-types.jsonl')
writeJsonl(typeFile, [
  { ...base, id: 'ty1', is_group: { bad: true } },
  { ...base, id: 'ty2', timestamp: 'not-a-date' },
  { ...base, id: 'ty3', direction: 'sideways' },
  { ...base, id: 'ty4', kind: { bad: true } }
])
const typeRead = inbox.readInboxFile(typeFile, 'feishu')
check('字段类型错误被拒绝', typeRead.records.length === 0 && typeRead.issues.filter((issue) => issue.code === 'invalid_field_type').length === 4, `records=${typeRead.records.length}, issues=${typeRead.issues.length}`)

// --- 空文件 / 空目录 ---
const emptyFile = join(tempDir(), 'feishu-empty.jsonl')
writeFileSync(emptyFile, '', 'utf8')
const emptyRead = inbox.readInboxFile(emptyFile, 'feishu')
check('空文件返回 empty=true', emptyRead.empty === true && emptyRead.records.length === 0 && emptyRead.issues.length === 0)
const blankFile = join(tempDir(), 'feishu-blank.jsonl')
writeFileSync(blankFile, '\n\n', 'utf8')
check('纯空行文件视为空', inbox.readInboxFile(blankFile, 'feishu').empty === true)

// --- CRLF / BOM 兼容 ---
const crlfFile = join(tempDir(), 'feishu-crlf.jsonl')
writeFileSync(crlfFile, `${JSON.stringify({ ...base, id: 'crlf-1' })}\r\n`, 'utf8')
const crlfRead = inbox.readInboxFile(crlfFile, 'feishu')
check('CRLF 文件可解析且游标覆盖完整字节', crlfRead.records.length === 1 && crlfRead.cursor.offset === statSync(crlfFile).size, `offset=${crlfRead.cursor.offset}`)
const bomFile = join(tempDir(), 'feishu-bom.jsonl')
writeFileSync(bomFile, `\uFEFF${JSON.stringify({ ...base, id: 'bom-1' })}\n`, 'utf8')
check('带 BOM 的 JSONL 可解析', inbox.readInboxFile(bomFile, 'feishu').records.length === 1)

// --- 静态接线断言 ---
const generic = readFileSync(join(root, 'src/main/services/bridges/generic.ts'), 'utf8')
check('generic 使用严格文件扫描', /listInboxFiles/.test(generic))
check('generic 使用读文件与去重', /readInboxFile/.test(generic) && /dedupeInboxRecords/.test(generic))
check(
  'generic 按文件游标改为两阶段 cursorCommit',
  /getBridgeKv/.test(generic) && /cursorCommit/.test(generic) && !/\.setBridgeKv\(/.test(generic)
)
check('generic 目录/空文件提示', /目录不存在/.test(generic) && /目录已就绪/.test(generic) && /内容为空/.test(generic))

const bridgeTypes = readFileSync(join(root, 'src/main/services/bridges/types.ts'), 'utf8')
const messagesSource = readFileSync(join(root, 'src/main/services/messages.ts'), 'utf8')
check('BridgeSnapshot 支持 errors', /errors\?:\s*string\[\]/.test(bridgeTypes))
check('MessageService 汇总桥接错误', /snapshot\.errors/.test(messagesSource))

const docs = readFileSync(join(root, 'docs/MESSAGE_BRIDGES.md'), 'utf8')
for (const token of ['platform-*.jsonl', 'INBOX_MAX_FILE_BYTES', '重复 message id', '游标', '损坏行']) {
  check(`文档包含收件箱规范 ${token}`, docs.includes(token))
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
check('pnpm test 接入 check-inbox', String(pkg.scripts?.test ?? '').includes('check-inbox.mjs'))

for (const dir of tempDirs) {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    // 临时目录清理失败不影响断言结果。
  }
}

console.log(`\n通用 JSONL 收件箱自检：${failures === 0 ? '全部通过' : `${failures} 项失败`}`)
process.exitCode = failures ? 1 : 0
