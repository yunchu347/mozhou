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
