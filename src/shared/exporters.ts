import type { ExamRecord, FeeItem, GradeRecord, LoanItem } from './records'
import { sectionTimeAt, startOfWeek, type SectionTime, type TimetableEntry, type TimetableSnapshot } from './timetable'

/** CSV 统一带 BOM + CRLF，Excel 直接打开中文不乱码。 */
function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value)
  return `"${text.replace(/"/g, '""')}"`
}

function csv(rows: Array<Array<string | number | null | undefined>>): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function dateStamp(date: Date): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}

function localStamp(date: Date): string {
  return `${dateStamp(date)}T${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** DTSTAMP 按 RFC 5545 用 UTC（带 Z），其余时间保留 Asia/Shanghai 本地时间。 */
function utcStamp(date: Date): string {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
}

function icsText(value: string | undefined): string {
  return (value ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}

function atTime(date: Date, time: string): Date {
  const [hours, minutes] = time.split(':').map((part) => Number(part))
  const copy = new Date(date)
  copy.setHours(Number.isFinite(hours) ? hours : 0, Number.isFinite(minutes) ? minutes : 0, 0, 0)
  return copy
}

const ICS_HEAD = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Mozhou//Academic Records//CN',
  'CALSCALE:GREGORIAN',
  'METHOD:PUBLISH',
  'X-WR-TIMEZONE:Asia/Shanghai',
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Shanghai',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0800',
  'TZOFFSETTO:+0800',
  'TZNAME:CST',
  'END:STANDARD',
  'END:VTIMEZONE'
]

function wrapCalendar(events: string[]): string {
  return [...ICS_HEAD, ...events, 'END:VCALENDAR', ''].join('\r\n')
}

function eventBlock(lines: string[]): string {
  return ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n')
}

function safeFilePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
}

/** 课表导出：每门课每个有效周生成一个独立 VEVENT，避免 RRULE 处理非连续周次。 */
export function buildTimetableIcs(snapshot: TimetableSnapshot, sectionTimes: SectionTime[]): string {
  if (!snapshot.entries.length || !snapshot.semesterStartDate) return wrapCalendar([])
  const weekOne = startOfWeek(new Date(`${snapshot.semesterStartDate}T00:00:00`))
  const events: string[] = []
  for (const entry of snapshot.entries) {
    const weeks = entry.weeks.length
      ? entry.weeks
      : Array.from(entry.weekMask)
          .map((value, index) => (value === '1' ? index + 1 : 0))
          .filter((week) => week > 0)
    const start = sectionTimeAt(sectionTimes, entry.startSection)
    const end = sectionTimeAt(sectionTimes, entry.endSection)
    if (!start || !end) continue
    for (const week of weeks) {
      const day = addDays(weekOne, (week - 1) * 7 + (entry.dayOfWeek - 1))
      const dtStart = atTime(day, start.start)
      const dtEnd = atTime(day, end.end)
      events.push(eventBlock([
        `UID:mozhou-timetable-${safeFilePart(entry.id)}-w${week}@local`,
        `DTSTAMP:${utcStamp(new Date())}`,
        `DTSTART;TZID=Asia/Shanghai:${localStamp(dtStart)}`,
        `DTEND;TZID=Asia/Shanghai:${localStamp(dtEnd)}`,
        `SUMMARY:${icsText(entry.courseName)}`,
        `LOCATION:${icsText(entry.room)}`,
        `DESCRIPTION:${icsText(`${entry.teacher ?? ''} · 第 ${week} 周 · 第 ${entry.startSection}-${entry.endSection} 节`)}`
      ]))
    }
  }
  return wrapCalendar(events)
}

export function buildTimetableCsv(snapshot: TimetableSnapshot, sectionTimes: SectionTime[]): string {
  const rows: Array<Array<string | number>> = [['课程名称', '教师', '教室', '星期', '开始节次', '结束节次', '周次', '开始时间', '结束时间']]
  const dayNames = ['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']
  for (const entry of snapshot.entries) {
    const start = sectionTimeAt(sectionTimes, entry.startSection)
    const end = sectionTimeAt(sectionTimes, entry.endSection)
    rows.push([
      entry.courseName,
      entry.teacher ?? '',
      entry.room ?? '',
      dayNames[entry.dayOfWeek] ?? String(entry.dayOfWeek),
      entry.startSection,
      entry.endSection,
      entry.weeks.join(','),
      start?.start ?? '',
      end?.end ?? ''
    ])
  }
  return csv(rows)
}

export function buildGradesCsv(records: GradeRecord[]): string {
  const rows: Array<Array<string | number | null | undefined>> = [['学期', '课程名称', '课程代码', '课程类型', '学分', '总评成绩', '绩点', '补考成绩']]
  for (const record of records) {
    rows.push([
      record.semester ?? '',
      record.courseName,
      record.courseCode ?? '',
      record.courseType ?? '',
      record.credit ?? '',
      record.score ?? '',
      record.gpa ?? '',
      record.resit ?? ''
    ])
  }
  return csv(rows)
}

/** 考试时间可能写成“2026-01-10 09:00-11:00”“2026-01-10 09:00”或“2026/01/10 09:00”。 */
export function parseExamWindow(record: ExamRecord): { start: Date; end: Date } | null {
  const text = record.examTime.trim().replace(/\//g, '-')
  const matched = /(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+|T)(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*[-~～至]\s*(\d{1,2}):(\d{2}))?/.exec(text)
  if (!matched) return null
  const start = new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]), Number(matched[4]), Number(matched[5]), 0, 0)
  let end: Date
  if (matched[6] && matched[7]) {
    end = new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]), Number(matched[6]), Number(matched[7]), 0, 0)
  } else if (record.endTime) {
    const endMatch = /(\d{1,2}):(\d{2})/.exec(record.endTime)
    end = endMatch
      ? new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]), Number(endMatch[1]), Number(endMatch[2]), 0, 0)
      : new Date(start.getTime() + 2 * 60 * 60 * 1000)
  } else {
    end = new Date(start.getTime() + 2 * 60 * 60 * 1000)
  }
  return { start, end }
}

export function buildExamsIcs(records: ExamRecord[]): string {
  const events: string[] = []
  for (const record of records) {
    const window = parseExamWindow(record)
    if (!window) continue
    events.push(eventBlock([
      `UID:mozhou-exam-${safeFilePart(record.id)}@local`,
      `DTSTAMP:${utcStamp(new Date())}`,
      `DTSTART;TZID=Asia/Shanghai:${localStamp(window.start)}`,
      `DTEND;TZID=Asia/Shanghai:${localStamp(window.end)}`,
      `SUMMARY:${icsText(`考试：${record.courseName}`)}`,
      `LOCATION:${icsText([record.location, record.seatNo].filter(Boolean).join(' · '))}`,
      `DESCRIPTION:${icsText([record.examType, record.note].filter(Boolean).join(' · '))}`
    ]))
  }
  return wrapCalendar(events)
}

export function buildExamsCsv(records: ExamRecord[]): string {
  const rows: Array<Array<string | null | undefined>> = [['课程名称', '考试时间', '结束时间', '地点', '座位号', '考试形式', '备注']]
  for (const record of records) {
    rows.push([record.courseName, record.examTime, record.endTime ?? '', record.location ?? '', record.seatNo ?? '', record.examType ?? '', record.note ?? ''])
  }
  return csv(rows)
}

const FEE_STATUS_LABEL: Record<FeeItem['status'], string> = {
  unpaid: '待缴',
  partial: '部分缴',
  paid: '已缴',
  unknown: '未知'
}

export function buildFeesCsv(items: FeeItem[]): string {
  const rows: Array<Array<string | number>> = [['项目名称', '学期', '应缴金额', '已缴金额', '待缴金额', '状态', '截止日期']]
  for (const item of items) {
    rows.push([
      item.title,
      item.term ?? '',
      item.amount,
      item.paid,
      Math.max(0, Math.round((item.amount - item.paid) * 100) / 100),
      FEE_STATUS_LABEL[item.status],
      item.dueDate ?? ''
    ])
  }
  return csv(rows)
}

export function buildLoansCsv(current: LoanItem[], history: LoanItem[]): string {
  const rows: Array<Array<string | null>> = [['状态', '书名', '作者', '条码号', '借阅日期', '应还日期', '归还日期', '馆藏地', '可续借']]
  for (const item of current) {
    rows.push(['在借', item.title, item.author ?? '', item.barcode ?? '', item.loanDate ?? '', item.dueDate ?? '', '', item.location ?? '', item.renewable ? '是' : '否'])
  }
  for (const item of history) {
    rows.push(['历史', item.title, item.author ?? '', item.barcode ?? '', item.loanDate ?? '', item.dueDate ?? '', item.returnDate ?? '', item.location ?? '', item.renewable ? '是' : '否'])
  }
  return csv(rows)
}
