/**
 * 学业档案：成绩、考试、费用、借阅四类数据的统一形状。
 *
 * 所有快照都带 state，渲染层据此决定“显示数据 / 提示登录 / 提示缺凭据 / 提示页面变化”，
 * 不允许用占位行假装已接通。
 */
export type RecordState = 'ok' | 'needs-login' | 'needs-credential' | 'unavailable' | 'error'

export interface GradeRecord {
  id: string
  courseName: string
  courseCode?: string
  courseType?: string
  credit?: number
  score?: string
  gpa?: number
  resit?: string
  semester?: string
}

export interface GradeSnapshot {
  state: RecordState
  message: string
  records: GradeRecord[]
  semesters: string[]
  fetchedAt?: string
}

export interface ExamRecord {
  id: string
  courseName: string
  examTime: string
  endTime?: string
  location?: string
  seatNo?: string
  examType?: string
  note?: string
}

export interface ExamSnapshot {
  state: RecordState
  message: string
  records: ExamRecord[]
  semesterName?: string
  fetchedAt?: string
}

export type FeeStatus = 'unpaid' | 'partial' | 'paid' | 'unknown'

export interface FeeItem {
  id: string
  title: string
  term?: string
  amount: number
  paid: number
  status: FeeStatus
  dueDate?: string
}

export interface FeeSnapshot {
  state: RecordState
  message: string
  items: FeeItem[]
  totalDue: number
  fetchedAt?: string
}

export interface LoanItem {
  id: string
  title: string
  author?: string
  barcode?: string
  loanDate?: string
  dueDate?: string
  returnDate?: string
  location?: string
  renewable: boolean
}

export interface LoanSnapshot {
  state: RecordState
  message: string
  current: LoanItem[]
  history: LoanItem[]
  fetchedAt?: string
}

export function emptyGrades(state: RecordState, message: string): GradeSnapshot {
  return { state, message, records: [], semesters: [] }
}

export function emptyExams(state: RecordState, message: string): ExamSnapshot {
  return { state, message, records: [] }
}

export function emptyFees(state: RecordState, message: string): FeeSnapshot {
  return { state, message, items: [], totalDue: 0 }
}

export function emptyLoans(state: RecordState, message: string): LoanSnapshot {
  return { state, message, current: [], history: [] }
}

export function feeDueTotal(items: FeeItem[]): number {
  return Math.round(items.reduce((sum, item) => sum + Math.max(0, item.amount - item.paid), 0) * 100) / 100
}

/** 成绩按学期分组，学期保持从新到旧的首次出现顺序。 */
export function groupGradesBySemester(records: GradeRecord[]): Array<{ semester: string; records: GradeRecord[] }> {
  const order: string[] = []
  const buckets = new Map<string, GradeRecord[]>()
  for (const record of records) {
    const key = record.semester?.trim() || '未标注学期'
    if (!buckets.has(key)) {
      buckets.set(key, [])
      order.push(key)
    }
    buckets.get(key)?.push(record)
  }
  return order.map((semester) => ({ semester, records: buckets.get(semester) ?? [] }))
}

/** 按学分加权算平均绩点；没有绩点或学分的记录不参与。 */
export function weightedGpa(records: GradeRecord[]): number | null {
  let creditSum = 0
  let pointSum = 0
  for (const record of records) {
    if (typeof record.gpa !== 'number' || !Number.isFinite(record.gpa)) continue
    const credit = typeof record.credit === 'number' && record.credit > 0 ? record.credit : 1
    creditSum += credit
    pointSum += record.gpa * credit
  }
  if (!creditSum) return null
  return Math.round((pointSum / creditSum) * 100) / 100
}
