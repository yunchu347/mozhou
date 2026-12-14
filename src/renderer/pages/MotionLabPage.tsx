import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppIcon } from '../icons'
import {
  DAWN_SET_ABOUT,
  DAWN_TYPE_BY_SET,
  DAWN_TYPES,
  acquireLabMount,
  dawn,
  disposeAllLabMounts,
  disposeAllSlots,
  labMountStats,
  mountDawn,
  needsInner,
  releaseLabMount,
  setReducedMotion,
  stopClock,
  trackedTimerCount,
  type DawnItem,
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

/* Mount a tile when it comes within 240px of the viewport; dispose it only once it is 640px away.
   The gap is the hysteresis band that keeps a tile from thrashing while the user scrolls. */
const LAB_MOUNT_MARGIN = 240
const LAB_UNMOUNT_MARGIN = 640

/* The 180-tile grid is taller than 14,000px. Keeping every tile in the layout makes Chrome
   recompute the whole grid whenever one animated component changes a layout property, so only
   the rows near the scroll viewport stay in the DOM; the outer element carries the full height. */
const LAB_ROW_HEIGHT = 328
const LAB_COLUMN_MIN = 232
const LAB_COLUMN_GAP = 18
const LAB_OVERSCAN_ROWS = 1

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

function VirtualDawnGrid({
  entries,
  renderTile
}: {
  entries: Entry[]
  renderTile: (entry: Entry) => JSX.Element
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [box, setBox] = useState({ scrollTop: 0, top: 150, height: 800, width: 1048 })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let scroller: HTMLElement | Window = window
    let parent = host.parentElement
    while (parent) {
      const style = getComputedStyle(parent)
      if (/(auto|scroll)/.test(style.overflowY)) {
        scroller = parent
        break
      }
      parent = parent.parentElement
    }
    const measure = () => {
      const rect = host.getBoundingClientRect()
      const scrollerTop = scroller instanceof Window ? 0 : (scroller as HTMLElement).getBoundingClientRect().top
      const scrollTop = scroller instanceof Window ? window.scrollY : (scroller as HTMLElement).scrollTop
      const height = scroller instanceof Window ? window.innerHeight : (scroller as HTMLElement).clientHeight
      setBox({ scrollTop, top: scrollTop + rect.top - scrollerTop, height, width: rect.width })
    }
    measure()
    const target: HTMLElement | Window = scroller
    target.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(host)
    return () => {
      target.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [])

  const columns = Math.max(1, Math.floor((box.width + LAB_COLUMN_GAP) / (LAB_COLUMN_MIN + LAB_COLUMN_GAP)))
  const rows = Math.max(1, Math.ceil(entries.length / columns))
  const startRow = Math.min(
    rows - 1,
    Math.max(0, Math.floor((box.scrollTop - box.top - box.height * 0.25) / LAB_ROW_HEIGHT) - LAB_OVERSCAN_ROWS)
  )
  const endRow = Math.min(rows, Math.ceil((box.scrollTop - box.top + box.height * 1.25) / LAB_ROW_HEIGHT) + LAB_OVERSCAN_ROWS)
  const start = startRow * columns
  const end = Math.min(entries.length, endRow * columns)
  const totalHeight = Math.max(0, rows * LAB_ROW_HEIGHT - LAB_COLUMN_GAP)

  return (
    <div ref={hostRef} className="dz-grid dz-grid-virtual" style={{ position: 'relative', display: 'block', height: totalHeight }}>
      <div
        style={{
          position: 'absolute',
          top: startRow * LAB_ROW_HEIGHT,
          left: 0,
          right: 0,
          display: 'grid',
          gridTemplateColumns: `repeat(${columns}, minmax(${LAB_COLUMN_MIN}px, 1fr))`,
          gap: LAB_COLUMN_GAP
        }}
      >
        {entries.slice(start, end).map((entry) => renderTile(entry))}
      </div>
    </div>
  )
}

function DawnTile({ entry, onOpen }: { entry: Entry; onOpen: (entry: Entry) => void }): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const key = `lab:${entry.sid}:${entry.i}`
    let active = true
    const request = () => {
      acquireLabMount(
        { key, host, set: entry.set, index: entry.i, owner: key },
        (failed) => {
          if (active) setError(failed instanceof Error ? failed.message : String(failed))
        }
      )
    }
    const drop = () => releaseLabMount(key)
    const mountObserver = new IntersectionObserver(
      (list) => {
        for (const hit of list) if (hit.isIntersecting) request()
      },
      { rootMargin: `${LAB_MOUNT_MARGIN}px 0px`, threshold: 0 }
    )
    const releaseObserver = new IntersectionObserver(
      (list) => {
        for (const hit of list) if (!hit.isIntersecting) drop()
      },
      { rootMargin: `${LAB_UNMOUNT_MARGIN}px 0px`, threshold: 0 }
    )
    mountObserver.observe(host)
    releaseObserver.observe(host)
    return () => {
      active = false
      mountObserver.disconnect()
      releaseObserver.disconnect()
      releaseLabMount(key)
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
  const reducedRef = useRef(reduced)
  reducedRef.current = reduced
  const initial = useMemo(readFilters, [])
  const [query, setQuery] = useState(initial.q)
  const [type, setType] = useState(initial.type)
  const [setFilter, setSetFilter] = useState(initial.set)
  const [mode, setMode] = useState<Mode>(initial.mode)
  const [detail, setDetail] = useState<Entry | null>(null)
  const [stats, setStats] = useState({ timers: 0, mounted: 0, queued: 0 })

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

  useLayoutEffect(() => {
    setReducedMotion(reduced)
  }, [reduced])

  useEffect(() => {
    return () => {
      disposeAllLabMounts()
      disposeAllSlots()
      stopClock()
      // 离开动效页时恢复全局设置值，避免 MotionLab 的局部状态泄漏到其他页面。
      setReducedMotion(reducedRef.current)
    }
  }, [])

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
    const update = () => {
      const mounts = labMountStats()
      const timers = trackedTimerCount()
      setStats((previous) => (
        previous.timers === timers && previous.mounted === mounts.mounted && previous.queued === mounts.queued
          ? previous
          : { timers, mounted: mounts.mounted, queued: mounts.queued }
      ))
    }
    update()
    const timer = window.setInterval(update, 1000)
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
            已挂载 {stats.mounted} 个 · 排队 {stats.queued} 个 · 跟踪计时器 {stats.timers}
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
        <VirtualDawnGrid
          entries={visible}
          renderTile={(entry) => <DawnTile key={`${entry.sid}:${entry.i}`} entry={entry} onOpen={setDetail} />}
        />
      ) : (
        <div className="empty">没有匹配的组件。</div>
      )}

      {detail ? <DawnDetail entry={detail} onClose={() => setDetail(null)} /> : null}
    </div>
  )
}
