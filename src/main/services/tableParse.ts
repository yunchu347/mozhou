export interface ExtractedTable {
  id: string
  className: string
  headers: string[]
  rows: string[][]
}

/** 在页面里把所有 table 转成纯 JSON；比按 id/class 写死选择器抗改版。 */
export function extractTablesScript(): string {
  return `(function () {
    const text = function (node) { return (node && node.textContent || '').replace(/\\s+/g, ' ').trim(); };
    return Array.from(document.querySelectorAll('table')).map(function (table) {
      const headCells = Array.from(table.querySelectorAll('thead tr:last-child th, thead tr:last-child td'));
      const headers = headCells.map(text);
      const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
      const rows = bodyRows.map(function (row) {
        return Array.from(row.querySelectorAll('td, th')).map(text);
      }).filter(function (row) { return row.some(Boolean); });
      return { id: table.id || '', className: table.className || '', headers: headers, rows: rows };
    });
  })()`
}

/** 点击第一个文本匹配的可见链接/按钮，用于进入“缴费/订单/借阅”子页。 */
export function clickTextScript(words: string[]): string {
  return `(function (words) {
    const visible = function (node) {
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const nodes = Array.from(document.querySelectorAll('a, button, [role="button"], li, span'));
    for (const word of words) {
      const hit = nodes.find(function (node) {
        return visible(node) && (node.textContent || '').replace(/\\s+/g, '').includes(word);
      });
      if (hit) { hit.click(); return true; }
    }
    return false;
  })(${JSON.stringify(words)})`
}

export function headerIndex(headers: string[], patterns: RegExp[]): number {
  for (let index = 0; index < headers.length; index += 1) {
    const header = headers[index]
    if (patterns.some((pattern) => pattern.test(header))) return index
  }
  return -1
}

/** 按表头关键词挑最像目标数据的表；返回命中数与表。 */
export function pickTable(
  tables: ExtractedTable[],
  required: RegExp[],
  minimum = 2
): { table: ExtractedTable; score: number } | null {
  let best: { table: ExtractedTable; score: number } | null = null
  for (const table of tables) {
    if (!table.rows.length) continue
    let score = 0
    for (const pattern of required) {
      if (table.headers.some((header) => pattern.test(header))) score += 1
    }
    // 有表头但一行都没有的表通常是空占位，直接跳过。
    if (score >= minimum && (!best || score > best.score)) best = { table, score }
  }
  return best
}

export function cell(row: string[], index: number): string {
  return index >= 0 ? (row[index] ?? '').trim() : ''
}

export function toNumber(value: string): number {
  const matched = /-?\d+(?:\.\d+)?/.exec(value.replace(/,/g, ''))
  return matched ? Number(matched[0]) : 0
}

export function normalizeDate(value: string): string {
  const text = value.trim().replace(/[年月]/g, '-').replace(/日/g, '')
  const matched = /(\d{4})-?(\d{1,2})-?(\d{1,2})/.exec(text)
  if (!matched) return text
  return `${matched[1]}-${String(matched[2]).padStart(2, '0')}-${String(matched[3]).padStart(2, '0')}`
}

import type { ExamRecord, FeeItem, FeeStatus, GradeRecord } from '../../shared/records'

export function parseGradeTables(tables: ExtractedTable[], semesterFallback: string): GradeRecord[] {
  const picked = pickTable(tables, [/课程|科目/, /学分/, /成绩|总评|分数/, /绩点|GPA/i], 2)
  if (!picked) return []
  const { table } = picked
  const nameIndex = headerIndex(table.headers, [/课程名称|课程名|课程|科目/])
  const creditIndex = headerIndex(table.headers, [/学分/])
  const scoreIndex = headerIndex(table.headers, [/总评|成绩|分数/])
  const gpaIndex = headerIndex(table.headers, [/绩点|GPA/i])
  const codeIndex = headerIndex(table.headers, [/课程代码|课程号|代码/])
  const typeIndex = headerIndex(table.headers, [/课程类型|课程性质|类别/])
  const semesterIndex = headerIndex(table.headers, [/学期|学年/])
  const resitIndex = headerIndex(table.headers, [/补考/])
  const records: GradeRecord[] = []
  for (const row of table.rows) {
    const name = cell(row, nameIndex)
    if (!name) continue
    const credit = cell(row, creditIndex)
    const gpa = cell(row, gpaIndex)
    records.push({
      id: `grade-${records.length}-${name}`,
      courseName: name,
      courseCode: cell(row, codeIndex) || undefined,
      courseType: cell(row, typeIndex) || undefined,
      credit: credit ? toNumber(credit) : undefined,
      score: cell(row, scoreIndex) || undefined,
      gpa: gpa ? toNumber(gpa) : undefined,
      resit: cell(row, resitIndex) || undefined,
      semester: cell(row, semesterIndex) || semesterFallback || undefined
    })
  }
  return records
}

export function parseExamTables(tables: ExtractedTable[]): ExamRecord[] {
  const picked = pickTable(tables, [/课程|科目/, /考试时间|时间|日期/, /考场|地点|教室/], 2)
  if (!picked) return []
  const { table } = picked
  const courseIndex = headerIndex(table.headers, [/课程|科目/])
  const timeIndex = headerIndex(table.headers, [/考试时间|时间|日期/])
  const dateIndex = headerIndex(table.headers, [/日期/])
  const startIndex = headerIndex(table.headers, [/开始时间|起始/])
  const locationIndex = headerIndex(table.headers, [/考场|地点|教室/])
  const seatIndex = headerIndex(table.headers, [/座位|座号/])
  const typeIndex = headerIndex(table.headers, [/形式|考核方式|考试方式/])
  const records: ExamRecord[] = []
  for (const row of table.rows) {
    const course = cell(row, courseIndex)
    if (!course) continue
    let time = cell(row, timeIndex)
    const date = cell(row, dateIndex)
    const start = cell(row, startIndex)
    if (date && start) time = `${normalizeDate(date)} ${start}`
    if (!time) continue
    records.push({
      id: `exam-${records.length}-${course}`,
      courseName: course,
      examTime: time,
      location: cell(row, locationIndex) || undefined,
      seatNo: cell(row, seatIndex) || undefined,
      examType: cell(row, typeIndex) || undefined
    })
  }
  return records
}

function feeStatus(text: string, amount: number, paid: number): FeeStatus {
  if (/已缴|已付|完成|结清/.test(text)) return 'paid'
  if (/部分|欠缴/.test(text) && paid > 0) return 'partial'
  if (/未缴|待缴|欠费/.test(text)) return 'unpaid'
  if (amount > paid) return 'unpaid'
  if (amount > 0 && paid >= amount) return 'paid'
  return 'unknown'
}

export function parseFeeTables(tables: ExtractedTable[]): FeeItem[] {
  const picked = pickTable(tables, [/项目|收费|名称|费用/, /金额|应缴|应收/, /状态|缴费状态/], 2)
  if (!picked) return []
  const { table } = picked
  const titleIndex = headerIndex(table.headers, [/项目|收费|名称|费用/])
  const amountIndex = headerIndex(table.headers, [/应缴|应收|金额/])
  const paidIndex = headerIndex(table.headers, [/已缴|实缴|已收/])
  const statusIndex = headerIndex(table.headers, [/状态/])
  const termIndex = headerIndex(table.headers, [/学期|学年/])
  const dueIndex = headerIndex(table.headers, [/截止|期限/])
  const items: FeeItem[] = []
  for (const row of table.rows) {
    const title = cell(row, titleIndex)
    if (!title) continue
    const amount = toNumber(cell(row, amountIndex))
    const paid = toNumber(cell(row, paidIndex))
    if (!amount && !paid) continue
    const statusText = cell(row, statusIndex)
    items.push({
      id: `fee-${items.length}-${title}`,
      title,
      term: cell(row, termIndex) || undefined,
      amount,
      paid,
      status: feeStatus(statusText, amount, paid),
      dueDate: cell(row, dueIndex) || undefined
    })
  }
  return items
}
