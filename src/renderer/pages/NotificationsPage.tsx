import { useMemo, useState } from 'react'
import type { AppPage, BootstrapPayload, NotificationItem } from '../../shared/types'
import { AppIcon, type IconName } from '../icons'
import { DawnState } from '../components/DawnState'

type Filter = 'all' | 'unread' | 'assignment' | 'message' | 'system' | 'campus'

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'unread', label: '未读' },
  { id: 'assignment', label: '作业' },
  { id: 'message', label: '消息' },
  { id: 'system', label: '系统' },
  { id: 'campus', label: '校园网' }
]

function kindLabel(kind: NotificationItem['kind']): string {
  if (kind === 'assignment') return '作业'
  if (kind === 'message') return '消息'
  if (kind === 'campus') return '校园网'
  if (kind === 'exam') return '考试'
  return '系统'
}

function kindIcon(kind: NotificationItem['kind']): IconName {
  if (kind === 'assignment') return 'book'
  if (kind === 'message') return 'chat'
  if (kind === 'campus') return 'cloud'
  if (kind === 'exam') return 'clock'
  return 'alert'
}

function timeLabel(value: string): string {
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return value
  return new Date(time).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function NotificationsPage({
  bootstrap,
  onNavigate,
  onRefresh
}: {
  bootstrap: BootstrapPayload
  onNavigate: (page: AppPage) => void
  onRefresh: () => Promise<void>
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [notifications, setNotifications] = useState<NotificationItem[]>(bootstrap.notifications)

  const visible = useMemo(() => {
    if (filter === 'all') return notifications
    if (filter === 'unread') return notifications.filter((item) => !item.read)
    return notifications.filter((item) => item.kind === filter)
  }, [filter, notifications])

  const markRead = async (id: string) => {
    const list = await window.mozhou.markNotificationRead(id)
    setNotifications(list)
  }

  const markAll = async () => {
    const list = await window.mozhou.markAllNotificationsRead()
    setNotifications(list)
    await onRefresh()
  }

  const open = async (item: NotificationItem) => {
    if (!item.read) await markRead(item.id)
    if (item.targetPage) onNavigate(item.targetPage)
  }

  const unread = notifications.filter((item) => !item.read).length

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">INBOX · ALERTS</div>
          <h1 className="page-title">提醒中心</h1>
          <div className="page-subtitle">作业、消息、校园网和系统通知集中在这里。新消息不再只藏在消息中心。</div>
        </div>
        <div className="header-actions">
          <span className={`pill ${unread ? 'crimson' : 'jade'}`}>{unread ? `${unread} 条未读` : '全部已读'}</span>
          <button className="btn btn-ghost" onClick={() => void markAll()} disabled={!unread}>
            <AppIcon name="check" /> 全部已读
          </button>
        </div>
      </div>

      <div className="notification-layout">
        <div className="notification-filter">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              className={`notification-filter-item ${filter === item.id ? 'active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="card card-pad notification-list">
          {visible.length ? visible.map((item) => (
            <button
              key={item.id}
              className={`notification-row ${item.read ? 'is-read' : 'is-unread'}`}
              onClick={() => void open(item)}
            >
              <span className={`notification-icon ${item.kind}`}><AppIcon name={kindIcon(item.kind)} /></span>
              <span className="notification-main">
                <span className="notification-title-line">
                  <strong>{item.title}</strong>
                  <small>{kindLabel(item.kind)}</small>
                </span>
                <span className="notification-body">{item.body}</span>
                <span className="notification-time">{timeLabel(item.createdAt)}</span>
              </span>
              {!item.read ? <span className="notification-dot" /> : null}
            </button>
          )) : (
            <div className="empty">
              <DawnState setId="08" index={1} cacheKey="notifications-empty" />
              当前筛选没有提醒。<br />
              {filter === 'all' ? '新作业、新消息和校园网异常会自动出现在这里。' : '换一个筛选看看。'}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
