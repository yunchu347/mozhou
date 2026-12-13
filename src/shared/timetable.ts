export type TimetableState = 'ok' | 'needs-login' | 'needs-semester-date' | 'error'

export interface TimetableEntry {
  id: string
  courseName: string
  teacher?: string
  room?: string
  dayOfWeek: number
  startSection: number
  endSection: number
  weekMask: string
  weeks: number[]
}

export interface TimetableSnapshot {
  state: TimetableState
  message: string
  semesterId?: string
  semesterName?: string
  semesterStartDate?: string
  currentWeek: number
  maxWeek: number
  entries: TimetableEntry[]
  fetchedAt?: string
}

export function weeksFromMask(mask: string): number[] {
  return Array.from(mask)
    .map((value, index) => (value === '1' ? index + 1 : 0))
    .filter((week) => week > 0)
}

export function isWeekActive(mask: string, week: number): boolean {
  return mask.length >= week && mask[week - 1] === '1'
}

export function startOfWeek(date: Date): Date {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)
  const day = copy.getDay()
  const diff = day === 0 ? -6 : 1 - day
  copy.setDate(copy.getDate() + diff)
  return copy
}

export function weekNumberFromStart(startDate: string, current = new Date()): number {
  const parsed = new Date(`${startDate}T00:00:00`)
  if (Number.isNaN(parsed.getTime())) return 0
  const diff = startOfWeek(current).getTime() - startOfWeek(parsed).getTime()
  return Math.floor(diff / (7 * 24 * 60 * 60 * 1000)) + 1
}

export function weekDays(): Array<{ day: number; label: string; short: string }> {
  return [
    { day: 1, label: '星期一', short: '一' },
    { day: 2, label: '星期二', short: '二' },
    { day: 3, label: '星期三', short: '三' },
    { day: 4, label: '星期四', short: '四' },
    { day: 5, label: '星期五', short: '五' },
    { day: 6, label: '星期六', short: '六' },
    { day: 7, label: '星期日', short: '日' }
  ]
}

export function sectionLabel(section: number): string {
  const labels = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
  return labels[section - 1] ?? String(section)
}

export interface SectionTime {
  start: string
  end: string
}

/**
 * 安医大现行作息（2026 秋核对）。第 12 节暂无权威来源，按 21:30-22:10 占位；
 * 设置页的「作息时间」可以逐行覆盖，格式：1=08:30-09:10。
 */
export const SECTION_TIMES: SectionTime[] = [
  { start: '08:30', end: '09:10' },
  { start: '09:20', end: '10:00' },
  { start: '10:10', end: '10:50' },
  { start: '11:00', end: '11:40' },
  { start: '14:00', end: '14:40' },
  { start: '14:50', end: '15:30' },
  { start: '15:40', end: '16:20' },
  { start: '16:30', end: '17:10' },
  { start: '19:00', end: '19:40' },
  { start: '19:50', end: '20:30' },
  { start: '20:40', end: '21:20' },
  { start: '21:30', end: '22:10' }
]

/** 把设置里的多行文本解析成节次时间；解析失败的行直接忽略，空行用内置值。 */
export function parseSectionTimes(raw: string | undefined | null): SectionTime[] {
  const result = SECTION_TIMES.map((item) => ({ ...item }))
  if (!raw) return result
  for (const line of raw.split(/\r?\n/)) {
    const matched = /^\s*(\d{1,2})\s*[=:：]\s*(\d{1,2}:\d{2})\s*[-~～]\s*(\d{1,2}:\d{2})\s*$/.exec(line)
    if (!matched) continue
    const index = Number(matched[1]) - 1
    if (index < 0 || index >= result.length) continue
    result[index] = { start: matched[2].padStart(5, '0'), end: matched[3].padStart(5, '0') }
  }
  return result
}

export function sectionTimeAt(times: SectionTime[], section: number): SectionTime | undefined {
  return times[section - 1]
}
