import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppPage, BootstrapPayload } from '../../shared/types'
import type { MessageSearchHit } from '../../shared/messaging'
import { PORTAL_ENTRIES } from '../../shared/catalog'

type PaletteItem = {
  id: string
  kind: '消息' | '任务' | '课程' | '服务' | '页面'
  title: string
  subtitle: string
  keywords: string
  run: () => void
}

function highlight(text: string, keyword: string) {
  const trimmed = keyword.trim()
  if (!trimmed) return text
  const index = text.toLowerCase().indexOf(trimmed.toLowerCase())
  if (index < 0) return text
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + trimmed.length)}</mark>
      {text.slice(index + trimmed.length)}
    </>
  )
}

export function CommandPalette({
  bootstrap,
  open,
  onClose,
  onNavigate
}: {
  bootstrap: BootstrapPayload
  open: boolean
  onClose: () => void
  onNavigate: (page: AppPage) => void
}) {
  const [query, setQuery] = useState('')
  const [messages, setMessages] = useState<MessageSearchHit[]>([])
  const [active, setActive] = useState(0)
  const [searching, setSearching] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setMessages([])
      setActive(0)
      return
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    const keyword = query.trim()
    if (!open || keyword.length < 1) {
      setMessages([])
      setSearching(false)
      return
    }
    let cancelled = false
    setSearching(true)
    const timer = window.setTimeout(() => {
      void window.mozhou.searchMessages(keyword, { limit: 20 })
        .then((hits) => {
          if (!cancelled) setMessages(hits)
        })
        .catch(() => {
          if (!cancelled) setMessages([])
        })
        .finally(() => {
          if (!cancelled) setSearching(false)
        })
    }, 160)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, open])

  const items = useMemo<PaletteItem[]>(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return []
    const includes = (value: string) => value.toLowerCase().includes(keyword)
    const local: PaletteItem[] = []
    for (const task of bootstrap.tasks) {
      if (includes(task.title) || includes(task.courseName)) {
        local.push({
          id: `task:${task.id}`,
          kind: '任务',
          title: task.title,
          subtitle: `${task.courseName} · ${task.status}`,
          keywords: `${task.title} ${task.courseName}`,
          run: () => onNavigate('lms')
        })
      }
    }
    for (const course of bootstrap.courses) {
      if (includes(course.name)) {
        local.push({
          id: `course:${course.id}`,
          kind: '课程',
          title: course.name,
          subtitle: course.teacher || 'LMS 课程',
          keywords: course.name,
          run: () => onNavigate('lms')
        })
      }
    }
    for (const entry of PORTAL_ENTRIES) {
      if (includes(entry.title) || includes(entry.subtitle)) {
        local.push({
          id: `portal:${entry.id}`,
          kind: '服务',
          title: entry.title,
          subtitle: entry.subtitle,
          keywords: `${entry.title} ${entry.subtitle}`,
          // 'ehall' opens the service hall itself, not the generic portal hub.
          run: () =>
            onNavigate(
              entry.id === 'ehall' ? 'ehall' : entry.id === 'lms' ? 'lms' : entry.id === 'library' ? 'cnki' : 'portal'
            )
        })
      }
    }
    for (const [page, title] of [
      ['settings', '设置'],
      ['messages', '消息中心'],
      ['timetable', '课表'],
      ['records', '学业档案'],
      ['pdf', 'PDF 阅读'],
      ['health', '数据健康'],
      ['dashboard', '工作台'],
      ['notifications', '通知中心']
    ] as Array<[AppPage, string]>) {
      if (includes(title)) {
        local.push({ id: `page:${page}`, kind: '页面', title, subtitle: '前往页面', keywords: title, run: () => onNavigate(page) })
      }
    }
    return local.slice(0, 10)
  }, [bootstrap, query, onNavigate])

  const all = useMemo<PaletteItem[]>(() => {
    const messageItems = messages.map((hit) => ({
      id: `message:${hit.id}`,
      kind: '消息' as const,
      title: hit.text || '[非文本消息]',
      subtitle: `${hit.threadName} · ${hit.senderName || '未知发送者'}`,
      keywords: hit.text,
      run: () => onNavigate('messages')
    }))
    return [...messageItems, ...items]
  }, [messages, items, onNavigate])

  useEffect(() => {
    if (active >= all.length) setActive(0)
  }, [all.length, active])

  // Keep the keyboard-selected row visible when arrowing past the fold.
  useEffect(() => {
    if (!open) return
    const list = listRef.current
    if (!list) return
    const row = list.querySelector<HTMLElement>(`[data-index="${active}"]`)
    row?.scrollIntoView({ block: 'nearest' })
  }, [active, open, all.length])

  const runActive = useCallback(() => {
    const item = all[active]
    if (!item) return
    item.run()
    onClose()
  }, [all, active, onClose])

  if (!open) return null

  const keyword = query.trim()

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="palette-input"
          value={query}
          placeholder="搜索消息、任务、课程、服务或页面…"
          role="combobox"
          aria-expanded={all.length > 0}
          aria-controls="palette-list"
          aria-activedescendant={all[active] ? `palette-item-${active}` : undefined}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setActive((value) => Math.min(all.length - 1, value + 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActive((value) => Math.max(0, value - 1))
            } else if (event.key === 'Enter') {
              event.preventDefault()
              runActive()
            }
          }}
        />
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {!keyword ? (
            <div className="palette-empty">输入关键词开始搜索。Ctrl+K 随时唤起。</div>
          ) : all.length === 0 ? (
            <div className="palette-empty">{searching ? '搜索中…' : '没有匹配结果'}</div>
          ) : (
            all.map((item, index) => (
              <button
                key={item.id}
                id={`palette-item-${index}`}
                data-index={index}
                type="button"
                role="option"
                aria-selected={index === active}
                className={`palette-item${index === active ? ' active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => {
                  item.run()
                  onClose()
                }}
              >
                <span className="palette-kind">{item.kind}</span>
                <span className="palette-main">
                  <span className="palette-title">{highlight(item.title, keyword)}</span>
                  <span className="palette-subtitle">{item.subtitle}</span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
