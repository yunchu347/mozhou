import { useMemo, useState } from 'react'
import type { PortalEntry } from '../../shared/types'
import { PORTAL_ENTRIES } from '../../shared/catalog'
import { AppIcon, type IconName } from '../icons'

function iconFor(name: string): IconName {
  const map: Record<string, IconName> = {
    apps: 'apps',
    wallet: 'wallet',
    calendar: 'calendar',
    flag: 'flag',
    people: 'people',
    book: 'book',
    flask: 'beaker',
    board: 'document',
    library: 'library',
    tool: 'tool',
    shield: 'shield',
    card: 'wallet',
    video: 'video',
    star: 'star',
    beaker: 'beaker',
    home: 'home',
    globe: 'globe',
    sparkle: 'sparkle',
    puzzle: 'sparkle',
    search: 'search'
  }
  return map[name] ?? 'apps'
}

export function PortalPage({ onOpen }: { onOpen: (entry: PortalEntry) => void }) {
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('全部')
  const groups = useMemo(() => ['全部', ...new Set(PORTAL_ENTRIES.map((entry) => entry.group))], [])
  const filtered = PORTAL_ENTRIES.filter((entry) => {
    const hitQuery = !query.trim() || `${entry.title}${entry.subtitle}${entry.group}`.toLowerCase().includes(query.toLowerCase())
    return hitQuery && (group === '全部' || entry.group === group)
  })

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">CAMPUS PORTAL</div>
          <h1 className="page-title">校园入口</h1>
          <div className="page-subtitle">
            信息门户的 22 个入口，全部在墨舟内以原生页面打开。需要登录的系统会复用同一套统一身份认证会话，不再跳学校网页。
          </div>
        </div>
        <div className="header-actions">
          <span className="pill jade">22 个入口</span>
          <span className="pill gold">应用内打开</span>
        </div>
      </div>

      <div className="toolbar">
        <input
          className="input search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索入口、服务或部门…"
        />
        {groups.map((item) => (
          <button
            key={item}
            className={`chip ${group === item ? 'active' : ''}`}
            onClick={() => setGroup(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="portal-grid">
        {filtered.map((entry) => (
          <button key={entry.id} className="portal-card" onClick={() => onOpen(entry)}>
            <span className={`portal-icon ${entry.accent}`}><AppIcon name={iconFor(entry.icon)} /></span>
            <span className="portal-title">{entry.title}</span>
            <span className="portal-subtitle">{entry.subtitle}</span>
            <span className="portal-footer">
              <span>{entry.group}</span>
              <span>原生页面</span>
            </span>
          </button>
        ))}
      </div>
      {!filtered.length ? <div className="empty">没有匹配的入口。</div> : null}
    </>
  )
}
