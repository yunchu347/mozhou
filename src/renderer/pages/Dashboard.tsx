import { useEffect, useState } from 'react'
import type { AppPage, BootstrapPayload, PortalEntry, AssignmentTask } from '../../shared/types'
import type { TimetableSnapshot } from '../../shared/timetable'
import { isWeekActive } from '../../shared/timetable'
import { PORTAL_ENTRIES } from '../../shared/catalog'
import { AppIcon } from '../icons'
import { RollingNumber } from '../components/RollingNumber'
import { DawnState } from '../components/DawnState'

function displayCourseName(value: string): string {
  return Array.from(value).join('').replace(/\{\{[^}]+\}\}/g, '').trim() || value
}

function statusLabel(task: AssignmentTask): string {
  switch (task.status) {
    case 'detected': return '已发现'
    case 'cooling': return '冷却中'
    case 'collecting': return '材料收集中'
    case 'drafting': return '生成中'
    case 'reviewing': return '三审三校'
    case 'awaiting-review': return '待你确认'
    case 'approved': return '已确认'
    case 'submitting': return '提交中'
    case 'submitted': return '已提交'
    case 'unknown': return '结果未知'
    case 'failed': return '失败'
    case 'expired': return '已过期'
    case 'skipped': return '已跳过'
    default: return task.status
  }
}

function statusClass(task: AssignmentTask): string {
  if (task.status === 'awaiting-review') return 'crimson'
  if (task.status === 'submitted') return 'jade'
  if (task.status === 'failed') return 'crimson'
  if (task.status === 'unknown') return 'crimson'
  if (task.status === 'detected' || task.status === 'collecting' || task.status === 'reviewing') return 'gold'
  return ''
}

function when(value?: string): string {
  if (!value) return '未设置截止'
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return value
  return new Date(time).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 6) return '夜深了'
  if (hour < 12) return '早上好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export function Dashboard({
  bootstrap,
  syncing,
  onSync,
  onNavigate,
  onOpenPortal,
  onOpenCnki,
  onApprove
}: {
  bootstrap: BootstrapPayload
  syncing: boolean
  onSync: () => void
  onNavigate: (page: AppPage) => void
  onOpenPortal: (entry: PortalEntry) => void
  onOpenCnki: () => void
  onApprove: (id: string) => void
}) {
  const pending = bootstrap.tasks.filter((task) => !['submitted', 'skipped', 'expired'].includes(task.status))
  const urgent = bootstrap.tasks.filter((task) => task.status === 'awaiting-review')
  const unreadMessages = bootstrap.messages.filter((item) => item.unread)
  const [timetable, setTimetable] = useState<TimetableSnapshot | null>(null)
  useEffect(() => {
    void window.mozhou.getTimetable().then(setTimetable).catch(() => undefined)
  }, [])
  const today = new Date().getDay() || 7
  const todayCourses = timetable?.currentWeek
    ? timetable.entries
        .filter((entry) => entry.dayOfWeek === today && isWeekActive(entry.weekMask, timetable.currentWeek))
        .sort((left, right) => left.startSection - right.startSection)
    : []
  const quickPortal = ['ehall', 'jwgl', 'library', 'card', 'finance', 'student-affairs']
    .map((id) => PORTAL_ENTRIES.find((entry) => entry.id === id))
    .filter((entry): entry is PortalEntry => Boolean(entry))

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">MOZHOU · CAMPUS DESK</div>
          <h1 className="page-title">{greeting()}，{bootstrap.user.name}</h1>
          <div className="page-subtitle">
            安徽医科大学信息门户、办事大厅、LMS 与知网都在这里。作业有新的变化，墨舟会先整理好，再等你确认。
          </div>
        </div>
        <div className="header-actions">
          <button className="btn btn-ghost" onClick={() => void onSync()} disabled={syncing}>
            <AppIcon name="sync" />
            {syncing ? '同步中…' : '同步 LMS'}
          </button>
          <button className="btn btn-jade" onClick={() => onNavigate('portal')}>
            <AppIcon name="apps" />
            打开校园入口
          </button>
        </div>
      </div>

      <div className="dashboard-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="hero">
            <div className="hero-line" />
            <div className="hero-inner">
              <h2>今天先看这一件事</h2>
              <p>
                {urgent.length
                  ? `有 ${urgent.length} 项任务正等你确认。确认前墨舟不会动提交按钮。`
                  : pending.length
                    ? `有 ${pending.length} 项任务在队列里；发布后先冷却 5 分钟，再提醒你打开 LMS 查看要求。`
                    : '当前没有待处理作业。新作业发布后，墨舟会自动发现并提醒你。'}
              </p>
              <div className="hero-actions">
                <button className="btn btn-jade" onClick={() => onNavigate('lms')}>
                  <AppIcon name="book" />
                  查看学习任务
                </button>
                <button className="btn btn-ghost" onClick={onOpenCnki}>
                  <AppIcon name="library" />
                  知网检索
                </button>
              </div>
            </div>
          </div>

          <div className="stat-row">
            <div className="stat">
              <div className="stat-value jade"><RollingNumber value={bootstrap.courses.length} /></div>
              <div className="stat-label">在修课程</div>
            </div>
            <div className="stat">
              <div className="stat-value crimson"><RollingNumber value={urgent.length} /></div>
              <div className="stat-label">待你确认</div>
            </div>
            <div className="stat">
              <div className="stat-value gold"><RollingNumber value={bootstrap.notifications.filter((item) => !item.read).length} /></div>
              <div className="stat-label">未读提醒</div>
            </div>
            <div className="stat">
              <div className="stat-value">{bootstrap.campus.online ? '在线' : '离线'}</div>
              <div className="stat-label">校园网状态</div>
            </div>
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">今日课程</div>
                <div className="card-note">{timetable?.currentWeek ? `第 ${timetable.currentWeek} 周 · 按教务课表` : '同步课表后显示今天的课'}</div>
              </div>
              <button className="link-btn" onClick={() => onNavigate('timetable')}>打开课表 →</button>
            </div>
            {todayCourses.length ? (
              <div className="today-course-list">
                {todayCourses.map((entry) => (
                  <div className="today-course-row" key={`${entry.id}-${timetable?.currentWeek}`}>
                    <span className="today-course-time">{entry.startSection}-{entry.endSection} 节</span>
                    <span className="today-course-main">
                      <strong>{entry.courseName}</strong>
                      <small>{entry.room || '教室待定'}{entry.teacher ? ` · ${entry.teacher}` : ''}</small>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                {timetable?.state === 'needs-semester-date' ? '先在课表页设置开学日期。' : '今天没有排课，或还没有同步课表。'}
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">待处理作业</div>
                <div className="card-note">发布后冷却 5 分钟，再提醒你查看 LMS 要求</div>
              </div>
              <button className="link-btn" onClick={() => onNavigate('lms')}>全部任务 →</button>
            </div>
            {pending.length ? (
              <div className="task-list">
                {pending.slice(0, 5).map((task) => (
                  <div className="task-row" key={task.id}>
                    <span className={`pill ${statusClass(task)}`}>{statusLabel(task)}</span>
                    <div className="task-main">
                      <div className="task-title">{task.title}</div>
                      <div className="task-meta">
                        <span>{displayCourseName(task.courseName)}</span>
                        <span>截止 {when(task.dueAt)}</span>
                        {task.reviewPasses.length ? <span>审校 {task.reviewPasses.filter((pass) => pass.status === 'passed').length}/3</span> : null}
                      </div>
                    </div>
                    {task.status === 'awaiting-review' ? (
                      <button className="btn btn-mini btn-jade" onClick={() => onApprove(task.id)}>确认查看</button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                <DawnState setId="04" index={6} cacheKey="dashboard-empty-tasks" />
                暂时没有待处理作业。<br />墨舟会在新作业发布后自动发现。
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">校园入口</div>
                <div className="card-note">22 个入口都在墨舟内打开，不跳出浏览器</div>
              </div>
              <button className="link-btn" onClick={() => onNavigate('portal')}>全部 22 个 →</button>
            </div>
            <div className="portal-grid">
              {quickPortal.map((entry) => (
                <button key={entry.id} className="portal-card" onClick={() => onOpenPortal(entry)}>
                  <span className={`portal-icon ${entry.accent}`}><AppIcon name="apps" /></span>
                  <span className="portal-title">{entry.title}</span>
                  <span className="portal-subtitle">{entry.subtitle}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">消息摘要</div>
                <div className="card-note">QQ / 微信导员消息</div>
              </div>
              <button className="link-btn" onClick={() => onNavigate('messages')}>全部 →</button>
            </div>
            {unreadMessages.length ? (
              <div className="message-list">
                {unreadMessages.slice(0, 4).map((message) => (
                  <div className="message-row" key={message.id}>
                    <div className={`message-avatar ${message.source === '微信' ? 'wechat' : ''}`}>{message.source === '微信' ? '微' : 'Q'}</div>
                    <div style={{ minWidth: 0 }}>
                      <div className="task-title">{message.chat} · {message.sender}</div>
                      <div className="task-meta">{message.preview}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                <DawnState setId="04" index={27} cacheKey="dashboard-empty-messages" />
                暂无未读消息。
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">今日状态</div>
                <div className="card-note">账号、校园网与服务健康</div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="status-line">
                <span>统一身份认证</span>
                <span className={`pill ${bootstrap.credential.saved ? 'jade' : 'crimson'}`}>{bootstrap.credential.saved ? '已保存' : '未保存'}</span>
              </div>
              <div className="status-line">
                <span>校园网</span>
                <span className={`pill ${bootstrap.campus.online ? 'jade' : 'crimson'}`}>{bootstrap.campus.online ? '在线' : '未连接'}</span>
              </div>
              <div className="status-line">
                <span>验证码识别</span>
                <span className="pill gold">本地 ddddocr</span>
              </div>
              <div className="divider" />
              <button className="btn btn-ghost" onClick={() => onNavigate('settings')}>
                <AppIcon name="settings" />
                打开设置
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
