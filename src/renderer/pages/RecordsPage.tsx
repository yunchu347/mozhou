import { useCallback, useEffect, useMemo, useState } from 'react'
import type { BootstrapPayload, CredentialStatus } from '../../shared/types'
import type { ExamRecord, ExamSnapshot, FeeItem, FeeSnapshot, GradeSnapshot, LoanSnapshot } from '../../shared/records'
import { feeDueTotal, groupGradesBySemester, weightedGpa } from '../../shared/records'
import { buildExamsCsv, buildExamsIcs, buildFeesCsv, buildGradesCsv, buildLoansCsv } from '../../shared/exporters'
import { AppIcon } from '../icons'

export type RecordTab = 'grades' | 'exams' | 'fees' | 'loans'

const TABS: Array<{ id: RecordTab; label: string; icon: 'star' | 'clock' | 'wallet' | 'book' }> = [
  { id: 'grades', label: '成绩', icon: 'star' },
  { id: 'exams', label: '考试', icon: 'clock' },
  { id: 'fees', label: '费用', icon: 'wallet' },
  { id: 'loans', label: '借阅', icon: 'book' }
]

function download(name: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

function dateOnly(value?: string): string {
  return value ? value.slice(0, 10) : ''
}

function dayDiff(value?: string): number | null {
  if (!value) return null
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return null
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  at.setHours(0, 0, 0, 0)
  return Math.round((at.getTime() - today.getTime()) / 86_400_000)
}

function dueLabel(value?: string): { text: string; tone: string } {
  const diff = dayDiff(value)
  if (diff === null) return { text: '未标注应还日', tone: 'stone' }
  if (diff < 0) return { text: `已逾期 ${Math.abs(diff)} 天`, tone: 'crimson' }
  if (diff === 0) return { text: '今天到期', tone: 'crimson' }
  if (diff <= 3) return { text: `${diff} 天后到期`, tone: 'gold' }
  return { text: `${diff} 天后到期`, tone: 'jade' }
}

function stateLabel(state: string): { text: string; tone: string } {
  if (state === 'ok') return { text: '已接通', tone: 'jade' }
  if (state === 'needs-login') return { text: '需要登录', tone: 'gold' }
  if (state === 'needs-credential') return { text: '需要凭据', tone: 'gold' }
  if (state === 'unavailable') return { text: '页面待适配', tone: 'stone' }
  if (state === 'error') return { text: '同步失败', tone: 'crimson' }
  return { text: '未同步', tone: 'stone' }
}

export function RecordsPage({
  bootstrap,
  initialTab = 'grades',
  onNavigateSettings,
  onOpenLibrary,
  onSaveCredential
}: {
  bootstrap: BootstrapPayload
  initialTab?: RecordTab
  onNavigateSettings: () => void
  onOpenLibrary: () => void
  onSaveCredential: (host: string, username: string, password: string) => Promise<CredentialStatus>
}) {
  const [tab, setTab] = useState<RecordTab>(initialTab)
  const [grades, setGrades] = useState<GradeSnapshot | null>(null)
  const [exams, setExams] = useState<ExamSnapshot | null>(null)
  const [fees, setFees] = useState<FeeSnapshot | null>(null)
  const [loans, setLoans] = useState<LoanSnapshot | null>(null)
  const [busy, setBusy] = useState<RecordTab | null>(null)
  const [notice, setNotice] = useState('')
  const [feeUser, setFeeUser] = useState('')
  const [feePassword, setFeePassword] = useState('')

  useEffect(() => setTab(initialTab), [initialTab])

  const load = useCallback(async (which: RecordTab) => {
    try {
      if (which === 'grades' && !grades) setGrades(await window.mozhou.getGrades())
      if (which === 'exams' && !exams) setExams(await window.mozhou.getExams())
      if (which === 'fees' && !fees) setFees(await window.mozhou.getFees())
      if (which === 'loans' && !loans) setLoans(await window.mozhou.getLoans())
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }, [grades, exams, fees, loans])

  useEffect(() => { void load(tab) }, [tab, load])

  const sync = async (which: RecordTab) => {
    setBusy(which)
    setNotice('')
    try {
      if (which === 'grades') setGrades(await window.mozhou.syncGrades())
      if (which === 'exams') setExams(await window.mozhou.syncExams())
      if (which === 'fees') setFees(await window.mozhou.syncFees())
      if (which === 'loans') setLoans(await window.mozhou.syncLoans())
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const saveFeeCredential = async () => {
    if (!feeUser.trim() || !feePassword) {
      setNotice('请填写缴费平台的学号和密码')
      return
    }
    try {
      await onSaveCredential('wsjf.ahmu.edu.cn', feeUser.trim(), feePassword)
      setFeePassword('')
      setNotice('缴费平台凭据已加密保存，正在同步…')
      await sync('fees')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }

  const gradeSummary = useMemo(() => {
    const records = grades?.records ?? []
    const credits = records.reduce((sum, record) => sum + (record.credit ?? 0), 0)
    return { count: records.length, credits: Math.round(credits * 10) / 10, gpa: weightedGpa(records) }
  }, [grades])

  const examRows = useMemo(() => [...(exams?.records ?? [])].sort((a, b) => a.examTime.localeCompare(b.examTime)), [exams])
  const feeItems = fees?.items ?? []
  const feeTotal = fees ? feeDueTotal(fees.items) : 0

  const renderEmpty = (state: string, message: string, extra?: JSX.Element) => (
    <div className="card card-pad records-empty">
      <div className="card-title">还没有数据</div>
      <div className="card-note">{message}</div>
      <div className="records-empty-actions">
        {extra}
        <button className="btn btn-jade" onClick={() => void sync(tab)} disabled={busy === tab}>
          <AppIcon name="sync" /> {busy === tab ? '同步中…' : '立即同步'}
        </button>
      </div>
      <span className={`pill ${stateLabel(state).tone}`}>{stateLabel(state).text}</span>
    </div>
  )

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">ACADEMIC RECORDS · NATIVE</div>
          <h1 className="page-title">学业档案</h1>
          <div className="page-subtitle">成绩、考试、费用和借阅从学校系统直接读取，只保存在本机。没有接通的数据不会显示假行。</div>
        </div>
        <div className="header-actions">
          <button className="btn btn-jade" onClick={() => void sync(tab)} disabled={busy === tab}>
            <AppIcon name="sync" /> {busy === tab ? '同步中…' : '同步当前页'}
          </button>
        </div>
      </div>

      <div className="records-tabs">
        {TABS.map((item) => (
          <button key={item.id} className={`records-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
            <AppIcon name={item.icon} />
            <span>{item.label}</span>
            <span className={`pill ${stateLabel(
              item.id === 'grades' ? grades?.state ?? 'idle'
                : item.id === 'exams' ? exams?.state ?? 'idle'
                  : item.id === 'fees' ? fees?.state ?? 'idle'
                    : loans?.state ?? 'idle'
            ).tone}`}>{stateLabel(
              item.id === 'grades' ? grades?.state ?? 'idle'
                : item.id === 'exams' ? exams?.state ?? 'idle'
                  : item.id === 'fees' ? fees?.state ?? 'idle'
                    : loans?.state ?? 'idle'
            ).text}</span>
          </button>
        ))}
      </div>

      {notice ? <div className="notice">{notice}</div> : null}

      {tab === 'grades' ? (
        !grades || grades.state !== 'ok' ? (
          renderEmpty(grades?.state ?? 'idle', grades?.message ?? '同步后显示成绩。', grades?.state === 'needs-login' ? (
            <button className="btn btn-ghost" onClick={onNavigateSettings}>去设置保存学校账号</button>
          ) : undefined)
        ) : (
          <>
            <div className="records-summary">
              <div className="records-stat"><span>课程</span><strong>{gradeSummary.count}</strong></div>
              <div className="records-stat"><span>总学分</span><strong>{gradeSummary.credits}</strong></div>
              <div className="records-stat"><span>加权绩点</span><strong>{gradeSummary.gpa ?? '—'}</strong></div>
              <div className="records-stat"><span>学期</span><strong>{grades.semesters.length}</strong></div>
            </div>
            <div className="card card-pad">
              <div className="card-head">
                <div>
                  <div className="card-title">成绩明细</div>
                  <div className="card-note">{grades.message}{grades.fetchedAt ? ` · ${new Date(grades.fetchedAt).toLocaleString('zh-CN', { hour12: false })}` : ''}</div>
                </div>
                <button className="btn btn-ghost" onClick={() => download(`mozhou-grades-${dateOnly(new Date().toISOString())}.csv`, buildGradesCsv(grades.records), 'text/csv;charset=utf-8')}>
                  <AppIcon name="document" /> 导出 CSV
                </button>
              </div>
              {groupGradesBySemester(grades.records).map((group) => (
                <div className="records-group" key={group.semester}>
                  <div className="records-group-title">{group.semester}<span>{group.records.length} 门</span></div>
                  <table className="records-table">
                    <thead><tr><th>课程</th><th>学分</th><th>成绩</th><th>绩点</th><th>类型</th></tr></thead>
                    <tbody>
                      {group.records.map((record) => (
                        <tr key={record.id}>
                          <td>{record.courseName}{record.courseCode ? <small>{record.courseCode}</small> : null}</td>
                          <td>{record.credit ?? '—'}</td>
                          <td className="records-score">{record.score ?? '—'}</td>
                          <td>{record.gpa ?? '—'}</td>
                          <td>{record.courseType ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </>
        )
      ) : null}

      {tab === 'exams' ? (
        !exams || exams.state !== 'ok' ? (
          renderEmpty(exams?.state ?? 'idle', exams?.message ?? '同步后显示考试安排。', exams?.state === 'needs-login' ? (
            <button className="btn btn-ghost" onClick={onNavigateSettings}>去设置保存学校账号</button>
          ) : undefined)
        ) : (
          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">考试安排</div>
                <div className="card-note">{exams.message}{exams.semesterName ? ` · ${exams.semesterName}` : ''}</div>
              </div>
              <div className="header-actions">
                <button className="btn btn-ghost" onClick={() => download(`mozhou-exams-${dateOnly(new Date().toISOString())}.ics`, buildExamsIcs(exams.records), 'text/calendar;charset=utf-8')}>
                  <AppIcon name="calendar" /> 导出 ICS
                </button>
                <button className="btn btn-ghost" onClick={() => download(`mozhou-exams-${dateOnly(new Date().toISOString())}.csv`, buildExamsCsv(exams.records), 'text/csv;charset=utf-8')}>
                  <AppIcon name="document" /> 导出 CSV
                </button>
              </div>
            </div>
            <div className="exam-cards">
              {examRows.map((exam: ExamRecord) => {
                const diff = dayDiff(exam.examTime.slice(0, 10))
                return (
                  <div className="exam-card" key={exam.id}>
                    <div className={`exam-date ${diff !== null && diff <= 3 && diff >= 0 ? 'soon' : ''}`}>
                      <strong>{exam.examTime.slice(5, 10)}</strong>
                      <span>{exam.examTime.slice(11, 16) || '时间待定'}</span>
                    </div>
                    <div className="exam-main">
                      <strong>{exam.courseName}</strong>
                      <span>{[exam.location, exam.seatNo ? `座位 ${exam.seatNo}` : '', exam.examType].filter(Boolean).join(' · ') || '地点待定'}</span>
                    </div>
                    <span className={`pill ${diff !== null && diff >= 0 && diff <= 3 ? 'crimson' : 'jade'}`}>
                      {diff === null ? '待确认' : diff < 0 ? '已结束' : diff === 0 ? '今天' : `${diff} 天后`}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )
      ) : null}

      {tab === 'fees' ? (
        !fees || fees.state !== 'ok' ? (
          <div className="card card-pad records-empty">
            <div className="card-title">缴费平台</div>
            <div className="card-note">{fees?.message ?? '同步后显示待缴费用。'}</div>
            {fees?.state === 'needs-credential' || !fees ? (
              <div className="records-credential">
                <div className="form-row"><span className="form-label">学号</span><input className="input" value={feeUser} onChange={(event) => setFeeUser(event.target.value)} placeholder="学号" /></div>
                <div className="form-row"><span className="form-label">缴费密码</span><input className="input" type="password" value={feePassword} onChange={(event) => setFeePassword(event.target.value)} placeholder="默认身份证后六位" /></div>
                <div className="records-empty-actions">
                  <button className="btn btn-jade" onClick={() => void saveFeeCredential()}>保存并同步</button>
                  <button className="btn btn-ghost" onClick={() => void sync('fees')} disabled={busy === 'fees'}>{busy === 'fees' ? '同步中…' : '已保存，重试'}</button>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">待缴费用</div>
                <div className="card-note">{fees.message} · 合计待缴 <strong>{feeTotal.toFixed(2)}</strong> 元</div>
              </div>
              <button className="btn btn-ghost" onClick={() => download(`mozhou-fees-${dateOnly(new Date().toISOString())}.csv`, buildFeesCsv(fees.items), 'text/csv;charset=utf-8')}>
                <AppIcon name="document" /> 导出 CSV
              </button>
            </div>
            <table className="records-table">
              <thead><tr><th>项目</th><th>学期</th><th>应缴</th><th>已缴</th><th>待缴</th><th>状态</th><th>截止</th></tr></thead>
              <tbody>
                {feeItems.map((item: FeeItem) => (
                  <tr key={item.id}>
                    <td>{item.title}</td>
                    <td>{item.term ?? '—'}</td>
                    <td>{item.amount.toFixed(2)}</td>
                    <td>{item.paid.toFixed(2)}</td>
                    <td className={item.amount > item.paid ? 'records-score' : ''}>{Math.max(0, item.amount - item.paid).toFixed(2)}</td>
                    <td><span className={`pill ${item.status === 'paid' ? 'jade' : item.status === 'unpaid' ? 'crimson' : 'gold'}`}>{item.status === 'paid' ? '已缴' : item.status === 'unpaid' ? '待缴' : item.status === 'partial' ? '部分缴' : '未知'}</span></td>
                    <td>{item.dueDate ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {tab === 'loans' ? (
        !loans || loans.state !== 'ok' ? (
          <div className="card card-pad records-empty">
            <div className="card-title">我的借阅</div>
            <div className="card-note">{loans?.message ?? '登录图书馆后同步借阅记录。'}</div>
            <div className="records-empty-actions">
              <button className="btn btn-ghost" onClick={onOpenLibrary}>登录图书馆</button>
              <button className="btn btn-jade" onClick={() => void sync('loans')} disabled={busy === 'loans'}>{busy === 'loans' ? '同步中…' : '同步借阅'}</button>
            </div>
          </div>
        ) : (
          <>
            <div className="card card-pad">
              <div className="card-head">
                <div>
                  <div className="card-title">当前借阅</div>
                  <div className="card-note">{loans.message}</div>
                </div>
                <button className="btn btn-ghost" onClick={() => download(`mozhou-loans-${dateOnly(new Date().toISOString())}.csv`, buildLoansCsv(loans.current, loans.history), 'text/csv;charset=utf-8')}>
                  <AppIcon name="document" /> 导出 CSV
                </button>
              </div>
              <div className="loan-cards">
                {loans.current.map((item) => {
                  const due = dueLabel(item.dueDate)
                  return (
                    <div className="loan-card" key={item.id}>
                      <div className="loan-main">
                        <strong>{item.title}</strong>
                        <span>{[item.author, item.barcode, item.location].filter(Boolean).join(' · ') || '馆藏信息待补'}</span>
                        <small>借阅 {item.loanDate ?? '—'} · 应还 {item.dueDate ?? '—'}</small>
                      </div>
                      <span className={`pill ${due.tone}`}>{due.text}</span>
                    </div>
                  )
                })}
                {!loans.current.length ? <div className="empty">当前没有在借图书。</div> : null}
              </div>
            </div>
            {loans.history.length ? (
              <div className="card card-pad">
                <div className="card-title">借阅历史</div>
                <table className="records-table">
                  <thead><tr><th>书名</th><th>借阅</th><th>应还</th><th>归还</th><th>馆藏地</th></tr></thead>
                  <tbody>
                    {loans.history.slice(0, 100).map((item) => (
                      <tr key={item.id}><td>{item.title}</td><td>{item.loanDate ?? '—'}</td><td>{item.dueDate ?? '—'}</td><td>{item.returnDate ?? '—'}</td><td>{item.location ?? '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        )
      ) : null}
    </>
  )
}
