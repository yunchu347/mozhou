import { useEffect, useMemo, useRef, useState } from 'react'
import { AppIcon } from '../icons'
import {
  DAWN_SET_ABOUT,
  DAWN_TYPE_BY_SET,
  DAWN_TYPES,
  dawn,
  mountDawn,
  needsInner,
  setReducedMotion,
  startClock,
  trackedTimerCount,
  type DawnItem,
  type DawnMount,
  type DawnSet
} from '../dawnui'

interface Entry {
  set: DawnSet
  sid: string
  i: number
  item: DawnItem
  type: string
  hands: boolean
}

type Mode = 'all' | 'hands' | 'auto'

function readFilters(): { q: string; type: string; set: string; mode: Mode } {
  const params = new URLSearchParams(window.location.search)
  const mode = params.get('mode')
  return {
    q: params.get('q') ?? '',
    type: params.get('type') ?? '',
    set: params.get('set') ?? '',
    mode: mode === 'hands' || mode === 'auto' ? mode : 'all'
  }
}

function setNo(set: DawnSet): string {
  return set.no || set.id
}

function DawnTile({ entry, onOpen }: { entry: Entry; onOpen: (entry: Entry) => void }): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const mountRef = useRef<DawnMount | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const observer = new IntersectionObserver(
      (list) => {
        for (const hit of list) {
          if (!hit.isIntersecting || mountRef.current) continue
          const mount = mountDawn(entry.set, entry.i, host, { owner: `lab:${entry.sid}:${entry.i}` })
          mountRef.current = mount
          if (mount.failed) setError(mount.failed instanceof Error ? mount.failed.message : String(mount.failed))
        }
      },
      { rootMargin: '200px 0px' }
    )
    observer.observe(host)
    return () => {
      observer.disconnect()
      mountRef.current?.dispose()
      mountRef.current = null
    }
  }, [entry])

  const typeName = DAWN_TYPES.find((t) => t.key === entry.type)?.zh ?? entry.type

  return (
    <article className="dz-item">
      <button className="dz-tile" onClick={() => onOpen(entry)} aria-label={`${entry.item.zh}（${entry.item.en}）`}>
        <span className="dz-tile-no">{setNo(entry.set)} · {String(entry.i + 1).padStart(2, '0')}</span>
        <div ref={hostRef} className="dz-tile-stage" />
        <span className="dz-tile-open"><AppIcon name="search" /></span>
      </button>
      <div className="dz-item-txt">
        <h3 className="dz-item-name">
          {entry.item.zh}
          <small>{entry.item.en}</small>
        </h3>
        <p className="dz-item-desc">{entry.item.dZh}</p>
        <div className="dz-tags">
          <span className="dz-tag">{setNo(entry.set)} {entry.set.name.zh}</span>
          <span className="dz-tag">{typeName}</span>
          {entry.hands ? <span className="dz-tag dz-hand">可上手</span> : null}
        </div>
        {error ? <div className="dz-error">构建失败：{error}</div> : null}
      </div>
    </article>
  )
}

function DawnDetail({ entry, onClose }: { entry: Entry; onClose: () => void }): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const mount = mountDawn(entry.set, entry.i, host, {
      interactive: true,
      owner: `lab-detail:${entry.sid}:${entry.i}`
    })
    if (mount.failed) setError(mount.failed instanceof Error ? mount.failed.message : String(mount.failed))
    return () => mount.dispose()
  }, [entry])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="dz-overlay" role="dialog" aria-modal="true" aria-label={entry.item.zh} onClick={onClose}>
      <div className="dz-panel" onClick={(event) => event.stopPropagation()}>
        <div className="dz-panel-stage">
          <span className="dz-tile-no">{setNo(entry.set)} · {String(entry.i + 1).padStart(2, '0')} / {entry.set.items.length}</span>
          <div ref={hostRef} className="dz-detail-host" />
          {entry.hands ? <p className="dz-how">☝ {entry.item.how?.[1] ?? ''}</p> : null}
        </div>
        <div className="dz-panel-side">
          <div className="dz-panel-top">
            <div>
              <h2 className="dz-panel-title">{entry.item.zh}</h2>
              <div className="dz-panel-alt">{entry.item.en}</div>
            </div>
            <button className="btn btn-mini btn-ghost" onClick={onClose} aria-label="关闭">
              <AppIcon name="dismiss" />
            </button>
          </div>
          <p className="dz-panel-desc">{entry.item.dZh}</p>
          <p className="dz-panel-desc dz-panel-desc-en">{entry.item.dEn}</p>
          <div className="dz-tags">
            <span className="dz-tag">{setNo(entry.set)} {entry.set.name.zh}</span>
            <span className="dz-tag">{DAWN_TYPES.find((t) => t.key === entry.type)?.zh ?? entry.type}</span>
            {needsInner(entry.sid) ? <span className="dz-tag dz-hand">在此处可亲手操作</span> : null}
          </div>
          <p className="dz-panel-about">{DAWN_SET_ABOUT[entry.sid]?.[1] ?? ''}</p>
          {error ? <div className="dz-error">构建失败：{error}</div> : null}
        </div>
      </div>
    </div>
  )
}

export function MotionLabPage({ reduced }: { reduced: boolean }): JSX.Element {
  const initial = useMemo(readFilters, [])
  const [query, setQuery] = useState(initial.q)
  const [type, setType] = useState(initial.type)
  const [setFilter, setSetFilter] = useState(initial.set)
  const [mode, setMode] = useState<Mode>(initial.mode)
  const [detail, setDetail] = useState<Entry | null>(null)
  const [timers, setTimers] = useState(0)

  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = []
    const sets = [...dawn.UIM.sets].sort((a, b) => setNo(a).localeCompare(setNo(b)))
    for (const set of sets) {
      const types = DAWN_TYPE_BY_SET[set.id] ?? []
      set.items.forEach((item, i) => {
        list.push({ set, sid: set.id, i, item, type: types[i] ?? '', hands: Boolean(item.how) })
      })
    }
    return list
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((entry) => {
      if (setFilter && entry.sid !== setFilter) return false
      if (type && entry.type !== type) return false
      if (mode === 'hands' && !entry.hands) return false
      if (mode === 'auto' && entry.hands) return false
      if (!q) return true
      return (
        entry.item.en.toLowerCase().includes(q) ||
        entry.item.zh.toLowerCase().includes(q) ||
        entry.item.dEn.toLowerCase().includes(q) ||
        entry.item.dZh.toLowerCase().includes(q)
      )
    })
  }, [entries, query, type, setFilter, mode])

  useEffect(() => {
    startClock()
  }, [])

  useEffect(() => {
    setReducedMotion(reduced)
  }, [reduced])

  useEffect(() => {
    const params = new URLSearchParams()
    if (query) params.set('q', query)
    if (type) params.set('type', type)
    if (setFilter) params.set('set', setFilter)
    if (mode !== 'all') params.set('mode', mode)
    const search = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}`)
  }, [query, type, setFilter, mode])

  useEffect(() => {
    const timer = window.setInterval(() => setTimers(trackedTimerCount()), 2000)
    return () => window.clearInterval(timer)
  }, [])

  const sets = useMemo(() => [...dawn.UIM.sets].sort((a, b) => setNo(a).localeCompare(setNo(b))), [])

  return (
    <div className="dz-page">
      <header className="dz-head">
        <div>
          <div className="card-title">动效组件库</div>
          <div className="card-note">
            DawnUI 全部 {entries.length} 个组件，本页实时运行；点开任意卡片可放大并亲手操作。
            已挂载 {visible.length} 个 · 跟踪计时器 {timers}
          </div>
        </div>
      </header>

      <div className="dz-filters">
        <label className="form-row dz-search">
          <span className="form-label">搜索</span>
          <input
            className="input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="名称、描述或类型…"
          />
        </label>
        <label className="form-row">
          <span className="form-label">类型</span>
          <select className="input" value={type} onChange={(event) => setType(event.target.value)}>
            <option value="">全部</option>
            {DAWN_TYPES.map((item) => (
              <option key={item.key} value={item.key}>{item.zh}</option>
            ))}
          </select>
        </label>
        <label className="form-row">
          <span className="form-label">集合</span>
          <select className="input" value={setFilter} onChange={(event) => setSetFilter(event.target.value)}>
            <option value="">全部</option>
            {sets.map((set) => (
              <option key={set.id} value={set.id}>{setNo(set)} {set.name.zh}</option>
            ))}
          </select>
        </label>
        <label className="form-row">
          <span className="form-label">行为</span>
          <select className="input" value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
            <option value="all">全部</option>
            <option value="hands">可上手</option>
            <option value="auto">自动播放</option>
          </select>
        </label>
      </div>

      {visible.length ? (
        <div className="dz-grid">
          {visible.map((entry) => (
            <DawnTile key={`${entry.sid}:${entry.i}`} entry={entry} onOpen={setDetail} />
          ))}
        </div>
      ) : (
        <div className="empty">没有匹配的组件。</div>
      )}

      {detail ? <DawnDetail entry={detail} onClose={() => setDetail(null)} /> : null}
    </div>
  )
}
