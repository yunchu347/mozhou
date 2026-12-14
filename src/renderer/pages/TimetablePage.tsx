import { useEffect, useMemo, useState } from 'react'
import type { AppSettings, BootstrapPayload } from '../../shared/types'
import type { TimetableSnapshot } from '../../shared/timetable'
import { isWeekActive, parseSectionTimes, sectionLabel, weekDays, weekNumberFromStart } from '../../shared/timetable'
import { buildTimetableCsv, buildTimetableIcs } from '../../shared/exporters'
import { cleanCourseName } from '../../shared/courseName'
import { AppIcon } from '../icons'
import { DawnState } from '../components/DawnState'

const SECTION_COUNT = 12

function colorForCourse(name: string): string {
  const palette = ['jade', 'moss', 'gold', 'crimson', 'stone']
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 997
  return palette[hash % palette.length]
}

export function TimetablePage({
  bootstrap,
  onUpdateSettings
}: {
  bootstrap: BootstrapPayload
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
}) {
  const [snapshot, setSnapshot] = useState<TimetableSnapshot | null>(null)
  const [selectedWeek, setSelectedWeek] = useState(1)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [dateInput, setDateInput] = useState(bootstrap.settings.semesterStartDate)
  const [message, setMessage] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const data = await window.mozhou.getTimetable()
      setSnapshot(data)
      setSelectedWeek(data.currentWeek || 1)
      setMessage(data.message)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [bootstrap.settings.semesterStartDate])

  const computedCurrentWeek = weekNumberFromStart(bootstrap.settings.semesterStartDate)
  useEffect(() => {
    if (computedCurrentWeek && computedCurrentWeek > 0) setSelectedWeek(computedCurrentWeek)
  }, [computedCurrentWeek])

  const sync = async () => {
    setSyncing(true)
    setMessage('正在读取教务课表…')
    try {
      const data = await window.mozhou.syncTimetable()
      setSnapshot(data)
      setSelectedWeek(data.currentWeek || 1)
      setMessage(data.message)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setSyncing(false)
      setLoading(false)
    }
  }

  const saveDate = async () => {
    await onUpdateSettings({ semesterStartDate: dateInput })
    await load()
  }

  const exportAs = (kind: 'ics' | 'csv') => {
    if (!snapshot || snapshot.state !== 'ok') {
      setMessage('先同步课表再导出')
      return
    }
    const times = parseSectionTimes(bootstrap.settings.sectionTimes)
    const content = kind === 'ics' ? buildTimetableIcs(snapshot, times) : buildTimetableCsv(snapshot, times)
    const blob = new Blob([content], { type: kind === 'ics' ? 'text/calendar;charset=utf-8' : 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `mozhou-timetable-${new Date().toISOString().slice(0, 10)}.${kind}`
    anchor.click()
    URL.revokeObjectURL(url)
    setMessage(kind === 'ics' ? '已导出课表 .ics' : '已导出课表 .csv')
  }

  const weekEntries = useMemo(() => {
    if (!snapshot) return []
    return snapshot.entries.filter((entry) => isWeekActive(entry.weekMask, selectedWeek))
  }, [snapshot, selectedWeek])

  const maxWeek = Math.max(snapshot?.maxWeek ?? 20, selectedWeek)
  const current = computedCurrentWeek ?? snapshot?.currentWeek ?? 0
  const needsDate = snapshot?.state === 'needs-semester-date'

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">JWGL · WEEKLY TIMETABLE</div>
          <h1 className="page-title">我的课表</h1>
          <div className="page-subtitle">从教务系统读取本周课程、教室和调课变化。周次按开学日期计算，不把不同周次的课塞进同一周。</div>
        </div>
        <div className="header-actions">
          <span className={`pill ${snapshot?.state === 'ok' ? 'jade' : 'gold'}`}>{snapshot?.state === 'ok' ? `第 ${current} 周` : '待同步'}</span>
          <button className="btn btn-ghost" onClick={() => exportAs('ics')} disabled={snapshot?.state !== 'ok'}>
            <AppIcon name="calendar" /> 导出 ICS
          </button>
          <button className="btn btn-ghost" onClick={() => exportAs('csv')} disabled={snapshot?.state !== 'ok'}>
            <AppIcon name="document" /> 导出 CSV
          </button>
          <button className="btn btn-jade" onClick={() => void sync()} disabled={syncing}>
            <AppIcon name="sync" /> {syncing ? '同步中…' : '同步课表'}
          </button>
        </div>
      </div>

      {needsDate ? (
        <div className="card card-pad timetable-setup">
          <div>
            <div className="card-title">先设置开学日期</div>
            <div className="card-note">墨舟用开学日期计算当前教学周。日期只保存在本机。</div>
          </div>
          <div className="timetable-setup-row">
            <input className="input" type="date" value={dateInput} onChange={(event) => setDateInput(event.target.value)} />
            <button className="btn btn-jade" onClick={() => void saveDate()}>保存</button>
          </div>
        </div>
      ) : null}

      <div className="card card-pad timetable-card">
        <div className="timetable-toolbar">
          <div className="timetable-week-switch">
            <button className="icon-btn" onClick={() => setSelectedWeek((week) => Math.max(1, week - 1))} disabled={selectedWeek <= 1} aria-label="上一周">
              <AppIcon name="chevron-left" />
            </button>
            <span className="timetable-week-label">第 {selectedWeek} 周</span>
            <button className="icon-btn" onClick={() => setSelectedWeek((week) => Math.min(maxWeek, week + 1))} disabled={selectedWeek >= maxWeek} aria-label="下一周">
              <AppIcon name="chevron-right" />
            </button>
            {current > 0 && current !== selectedWeek ? (
              <button className="link-btn" onClick={() => setSelectedWeek(current)}>回到本周</button>
            ) : null}
          </div>
          <span className="card-note">{message || '课程按周次过滤显示'}</span>
        </div>

        {loading ? (
          <div className="empty">
            <DawnState setId="08" index={9} cacheKey="timetable-loading" />
            正在读取课表…
          </div>
        ) : snapshot?.entries.length ? (
          <div className="timetable-grid">
            <div className="timetable-corner">节次</div>
            {weekDays().map((day) => (
              <div className="timetable-day-head" key={day.day}>
                <span>{day.label}</span>
                <small>{selectedWeek} 周</small>
              </div>
            ))}
            {Array.from({ length: SECTION_COUNT }, (_, index) => index + 1).map((section) => (
              <div className="timetable-section-label" key={section} style={{ gridRow: section + 1, gridColumn: 1 }}>
                {sectionLabel(section)}
              </div>
            ))}
            {Array.from({ length: SECTION_COUNT }, (_, sectionIndex) => weekDays().map((day) => (
              <div
                className="timetable-cell"
                key={`${day.day}-${sectionIndex}`}
                style={{ gridRow: sectionIndex + 2, gridColumn: day.day + 1 }}
              />
            )))}
            {weekEntries.map((entry) => (
              <div
                className={`timetable-entry ${colorForCourse(cleanCourseName(entry.courseName))}`}
                key={`${entry.id}-${selectedWeek}`}
                style={{
                  gridRow: `${entry.startSection + 1} / span ${Math.max(1, entry.endSection - entry.startSection + 1)}`,
                  gridColumn: entry.dayOfWeek + 1
                }}
              >
                <strong>{cleanCourseName(entry.courseName)}</strong>
                <span>{entry.room || '教室待定'}</span>
                {entry.teacher ? <small title={entry.teacher}>{entry.teacher}</small> : null}
              </div>
            ))}
          </div>
        ) : !snapshot ? (
          <div className="empty">
            还没有同步课表。<br />
            <button className="link-btn" onClick={() => void sync()}>从教务系统同步</button>
          </div>
        ) : (
          <div className="empty">
            这一周没有课。<br />
            <button className="link-btn" onClick={() => void sync()}>重新同步教务课表</button>
          </div>
        )}
      </div>
    </>
  )
}
