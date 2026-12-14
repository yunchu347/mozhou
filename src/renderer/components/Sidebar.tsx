import type { AppPage, BootstrapPayload } from '../../shared/types'
import { AppIcon, type IconName } from '../icons'

interface NavItem {
  id: AppPage
  label: string
  icon: IconName
  badge?: number
}

export function Sidebar({
  page,
  bootstrap,
  onNavigate
}: {
  page: AppPage
  bootstrap: BootstrapPayload | null
  onNavigate: (page: AppPage) => void
}) {
  const activePage: AppPage = page === 'ehall-detail' || page === 'ehall-apply'
    ? 'ehall'
    : page === 'portal-system'
      ? 'portal'
      : page
  const pending = bootstrap?.tasks.filter((task) => task.status === 'awaiting-review' || task.status === 'detected' || task.status === 'collecting').length ?? 0
  const unread = bootstrap?.notifications.filter((item) => !item.read).length ?? 0
  const messages = new Set(
    (bootstrap?.messages ?? []).filter((item) => item.unread).map((item) => item.chat)
  ).size
  const items: NavItem[] = [
    { id: 'dashboard', label: '总览', icon: 'home' },
    { id: 'portal', label: '校园入口', icon: 'apps' },
    { id: 'ehall', label: '办事大厅', icon: 'document' },
    { id: 'lms', label: 'LMS 学习', icon: 'book', badge: pending },
    { id: 'timetable', label: '我的课表', icon: 'calendar' },
    { id: 'records', label: '学业档案', icon: 'star' },
    { id: 'cnki', label: '知网与图书馆', icon: 'library' },
    { id: 'pdf', label: 'PDF 阅读', icon: 'document' },
    { id: 'campus', label: '校园网', icon: 'cloud' },
    { id: 'messages', label: '消息中心', icon: 'chat', badge: messages },
    { id: 'notifications', label: '提醒中心', icon: 'alert', badge: unread },
    { id: 'motion', label: '动效组件库', icon: 'sparkle' },
    { id: 'audit', label: '操作记录', icon: 'beaker' },
    { id: 'health', label: '数据健康', icon: 'shield' },
    { id: 'settings', label: '设置', icon: 'settings' }
  ]

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true" />
        <div>
          <div className="brand-title">墨舟</div>
          <div className="brand-subtitle">MOZHOU · AHMU</div>
        </div>
      </div>

      <div className="nav-label">工作台</div>
      <nav className="nav">
        {items.map((item) => (
          <button
            key={item.id}
            className={`nav-item ${activePage === item.id ? 'active' : ''}`}
            onClick={() => onNavigate(item.id)}
          >
            <span className="nav-icon"><AppIcon name={item.icon} /></span>
            <span>{item.label}</span>
            {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
          </button>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div className="side-status">
          <span className={`status-dot ${bootstrap?.campus.online ? '' : 'offline'}`} />
          <span>{bootstrap?.campus.online ? '校园网在线' : bootstrap?.campus.configured ? '校园网未连接' : '校园网未配置'}</span>
        </div>
      </div>
    </aside>
  )
}
