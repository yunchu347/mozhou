import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BootstrapPayload } from '../../shared/types'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageHistory,
  MessageThreadView
} from '../../shared/messaging'
import { platformLabel } from '../../shared/messaging'
import { AppIcon } from '../icons'
import { DawnState } from '../components/DawnState'

type PlatformFilter = 'all' | ChatPlatform

const FILTERS: Array<{ id: PlatformFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'qq', label: 'QQ' },
  { id: 'wechat', label: '微信' },
  { id: 'feishu', label: '飞书' },
  { id: 'dingtalk', label: '钉钉' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'email', label: '邮件' },
  { id: 'webhook', label: 'Webhook' }
]

function formatThreadTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return '昨天'
  if (now.getTime() - date.getTime() < 7 * 86_400_000) {
    return date.toLocaleDateString('zh-CN', { weekday: 'short' })
  }
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}

function formatMessageDay(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function avatarClass(platform: ChatPlatform): string {
  return `message-avatar platform-${platform}`
}

function bridgeTone(status: BridgeStatus): string {
  if (status.connection === 'connected') return 'ok'
  if (status.connection === 'degraded') return 'warn'
  if (status.connection === 'error') return 'error'
  if (status.connection === 'configured') return 'idle'
  return 'muted'
}

export function MessagesPage({
  bootstrap,
  onOpenSettings
}: {
  bootstrap: BootstrapPayload
  onOpenSettings?: () => void
}) {
  const [threads, setThreads] = useState<MessageThreadView[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [history, setHistory] = useState<MessageHistory | null>(null)
  const [statuses, setStatuses] = useState<BridgeStatus[]>([])
  const [filter, setFilter] = useState<PlatformFilter>('all')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [confirmingSend, setConfirmingSend] = useState(false)
  const selectedRef = useRef('')
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const lastHistoryKey = useRef('')

  const loadThreads = useCallback(async () => {
    const next = await window.mozhou.listMessageThreads()
    setThreads(next)
    if (!selectedRef.current && next.length) {
      setSelectedId(next[0].id)
      selectedRef.current = next[0].id
    }
    return next
  }, [])

  const loadStatuses = useCallback(async () => {
    try {
      const next = await window.mozhou.getBridgeStatuses()
      setStatuses(next)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '桥接状态读取失败')
    }
  }, [])

  const loadHistory = useCallback(async (threadId: string, quiet = false) => {
    if (!threadId) return
    if (!quiet) setHistoryLoading(true)
    try {
      const next = await window.mozhou.getMessageHistory(threadId, 180)
      setHistory(next)
      if (next && next.thread.unreadCount > 0) {
        await window.mozhou.markMessageThreadRead(threadId)
        setThreads((current) =>
          current.map((thread) => thread.id === threadId ? { ...thread, unreadCount: 0 } : thread)
        )
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '消息读取失败')
    } finally {
      if (!quiet) setHistoryLoading(false)
    }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const [nextThreads] = await Promise.all([loadThreads(), loadStatuses()])
        if (alive && nextThreads.length) {
          const first = nextThreads[0].id
          setSelectedId(first)
          selectedRef.current = first
          await loadHistory(first, true)
        }
      } catch (reason) {
        if (alive) setError(reason instanceof Error ? reason.message : '消息中心加载失败')
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [loadThreads, loadStatuses, loadHistory])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return
      void loadThreads().catch(() => undefined)
      void loadStatuses()
      if (selectedRef.current) void loadHistory(selectedRef.current, true)
    }, 12_000)
    return () => window.clearInterval(timer)
  }, [loadThreads, loadStatuses, loadHistory])

  useEffect(() => {
    if (!history) return
    const key = `${history.thread.id}:${history.messages.at(-1)?.id ?? ''}:${history.messages.length}`
    if (key === lastHistoryKey.current) return
    lastHistoryKey.current = key
    const frame = window.requestAnimationFrame(() => {
      bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [history])

  useEffect(() => {
    if (!selectedId) return
    const frame = window.requestAnimationFrame(() => {
      document.querySelector('.thread-item.active')?.scrollIntoView({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [selectedId])

  const selectThread = (thread: MessageThreadView) => {
    selectedRef.current = thread.id
    setSelectedId(thread.id)
    setNotice('')
    setConfirmingSend(false)
    void loadHistory(thread.id)
  }

  const syncNow = async () => {
    setSyncing(true)
    setError('')
    setNotice('正在同步 QQ / 微信桥接…')
    try {
      const result = await window.mozhou.syncMessages()
      await Promise.all([loadThreads(), loadStatuses()])
      if (selectedRef.current) await loadHistory(selectedRef.current, true)
      setNotice(result.ok
        ? `同步完成：${result.threads} 个会话，新增 ${result.messages} 条消息`
        : `同步部分完成：${result.errors.join('；')}`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '同步失败')
      setNotice('')
    } finally {
      setSyncing(false)
    }
  }

  const markAllRead = async () => {
    try {
      const next = await window.mozhou.markAllMessageThreadsRead(filter === 'all' ? undefined : filter)
      setThreads(next)
      if (selectedRef.current) await loadHistory(selectedRef.current, true)
      setNotice('已把当前筛选下的会话标记为已读')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '标记已读失败')
    }
  }

  const setFlag = async (thread: MessageThreadView, flags: { pinned?: boolean; muted?: boolean }) => {
    try {
      const next = await window.mozhou.setMessageThreadFlags(thread.id, flags)
      if (next) {
        setThreads((current) => current.map((item) => item.id === next.id ? next : item))
      }
      setNotice(flags.pinned !== undefined ? (flags.pinned ? '已置顶会话' : '已取消置顶') : flags.muted ? '已开启免打扰' : '已关闭免打扰')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '会话设置失败')
    }
  }

  const send = async (confirmed = false) => {
    const text = draft.trim()
    if (!text || !selected || sending) return
    if (selected.platform === 'email' && bootstrap.settings.emailConfirmBeforeSend && !confirmed) {
      setConfirmingSend(true)
      return
    }
    setSending(true)
    setError('')
    try {
      await window.mozhou.sendMessage(selected.id, text, selected.platform === 'email' ? true : undefined)
      setDraft('')
      setConfirmingSend(false)
      await Promise.all([loadThreads(), loadHistory(selected.id, true)])
      setNotice('消息已发送')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '消息发送失败')
    } finally {
      setSending(false)
    }
  }

  const visibleThreads = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return threads.filter((thread) => {
      if (filter !== 'all' && thread.platform !== filter) return false
      if (!keyword) return true
      return `${thread.name} ${thread.lastMessage}`.toLowerCase().includes(keyword)
    })
  }, [threads, filter, query])

  const unreadTotal = threads.reduce((sum, thread) => sum + thread.unreadCount, 0)
  const unreadThreads = threads.filter((thread) => thread.unreadCount > 0).length
  const selected: MessageThreadView | null =
    threads.find((thread) => thread.id === selectedId) ??
    (history?.thread ? { ...history.thread, messageCount: history.messages.length } : null)
  const selectedStatus = selected ? statuses.find((status) => status.platform === selected.platform) : undefined
  const emailReady = Boolean(
    selectedStatus &&
      (selectedStatus.connection === 'connected' ||
        selectedStatus.connection === 'configured' ||
        selectedStatus.connection === 'degraded')
  )
  const canSend = Boolean(
    selected &&
      ((selected.platform === 'qq' && selected.bridgeId === 'qq-onebot') ||
        selected.bridgeId === 'telegram-bot' ||
        (selected.platform === 'email' && selected.bridgeId === 'email-smtp' && emailReady))
  )
  const sendLockedHint = selected
    ? selected.platform === 'qq' && selected.bridgeId !== 'qq-onebot'
      ? '本地索引只读 · 切到 LLBot 后可回复'
      : selectedStatus && !selectedStatus.write
        ? `只读聚合 · 回复请回 ${platformLabel(selected.platform)}`
        : `当前 ${platformLabel(selected.platform)} 桥接未就绪（未配置或离线），无法发送`
    : ''
  const activeStatuses = statuses.filter((status) => !status.planned)
  const onlineCount = activeStatuses.filter((status) => status.connection === 'connected').length
  const partialCount = activeStatuses.filter((status) => status.connection === 'degraded').length
  const plannedCount = statuses.filter((status) => status.planned).length

  let lastDay = ''
  let lastSender = ''

  return (
    <>
      <div className="page-header message-page-header">
        <div>
          <div className="eyebrow">MESSAGES · UNIFIED INBOX</div>
          <h1 className="page-title">消息中心</h1>
          <div className="page-subtitle">
            把 QQ、微信、Telegram、邮件和以后要接的飞书 / 钉钉汇到一处。QQ OneBot、Telegram Bot 与邮件会话可直接回复（邮件发送前确认）；本地索引和微信保持只读。
          </div>
        </div>
        <div className="header-actions">
          <span className={`pill ${unreadTotal ? 'crimson' : 'jade'}`}>
            {unreadTotal} 条未读消息 · {unreadThreads} 个未读会话
          </span>
          <button className="btn btn-mini" onClick={() => void syncNow()} disabled={syncing}>
            <AppIcon name="sync" /> {syncing ? '同步中' : '立即同步'}
          </button>
          <button className="btn btn-mini btn-ghost" onClick={onOpenSettings}>
            <AppIcon name="settings" /> 桥接设置
          </button>
        </div>
      </div>

      <div className="bridge-strip">
        <div className="bridge-strip-head">
          <span className="bridge-strip-title">桥接状态</span>
          <span className="bridge-strip-note">
            {onlineCount} 个在线 · {partialCount ? `${partialCount} 个部分可用 · ` : ''}
            {activeStatuses.length} 个已接 · {plannedCount} 个预留
          </span>
        </div>
        <div className="bridge-chips">
          {activeStatuses.map((status) => (
            <button
              className={`bridge-chip ${bridgeTone(status)}`}
              key={status.platform}
              onClick={onOpenSettings}
              title={status.message}
            >
              <i />
              <span>{status.name}</span>
              <em>{status.connection === 'connected' ? '在线' : status.connection === 'degraded' ? '部分可用' : status.connection === 'configured' ? '待数据' : status.connection === 'error' ? '错误' : '离线'}</em>
            </button>
          ))}
          {!activeStatuses.length ? <span className="bridge-strip-note">尚未配置桥接，去设置里接入 QQ 或微信。</span> : null}
        </div>
      </div>

      {notice ? <div className="message-notice">{notice}</div> : null}
      {error ? <div className="message-notice error">{error}</div> : null}

      <div className="message-workspace">
        <aside className="thread-panel">
          <div className="thread-toolbar">
            <label className="thread-search">
              <AppIcon name="search" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索会话或消息"
                aria-label="搜索会话"
              />
            </label>
            <button className="btn btn-mini btn-ghost" onClick={() => void markAllRead()} title="当前筛选全部已读">
              已读
            </button>
          </div>
          <div className="thread-filters">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                className={`thread-filter ${filter === item.id ? 'active' : ''}`}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="thread-scroll">
            {visibleThreads.map((thread) => (
              <button
                key={thread.id}
                className={`thread-item ${selectedId === thread.id ? 'active' : ''}`}
                onClick={() => selectThread(thread)}
              >
                <span className={avatarClass(thread.platform)}>{thread.avatarText}</span>
                <span className="thread-main">
                  <span className="thread-name-row">
                    <strong>{thread.name}</strong>
                    <time>{formatThreadTime(thread.lastMessageAt)}</time>
                  </span>
                  <span className="thread-preview-row">
                    <span className="thread-preview">{thread.lastMessage}</span>
                    {thread.unreadCount ? <b className="unread-badge">{thread.unreadCount > 99 ? '99+' : thread.unreadCount}</b> : null}
                  </span>
                  <span className="thread-meta-row">
                    <span className={`platform-tag ${thread.platform}`}>{platformLabel(thread.platform)}</span>
                    {thread.kind === 'group' ? <span className="platform-tag muted">群</span> : null}
                    {thread.urgent ? <span className="platform-tag urgent">重要</span> : null}
                    <span>{thread.messageCount} 条</span>
                  </span>
                </span>
              </button>
            ))}
            {!visibleThreads.length && !loading ? (
              <div className="empty">
                {query ? '没有匹配的会话。' : '还没有聚合消息。先到设置里接 QQ 或微信桥接。'}
              </div>
            ) : null}
            {loading ? (
              <div className="thread-skeleton" aria-hidden="true">
                <DawnState setId="05" index={11} cacheKey="messages-loading" />
                {Array.from({ length: 6 }, (_, index) => (
                  <div className="skeleton-row" key={index}>
                    <span className="skeleton-avatar" />
                    <span className="skeleton-lines">
                      <span className="skeleton-bar" style={{ width: `${72 - index * 4}%` }} />
                      <span className="skeleton-bar dim" style={{ width: `${50 + (index % 3) * 8}%` }} />
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </aside>

        <section className="conversation-panel">
          {selected ? (
            <>
              <header className="conversation-head">
                <span className={avatarClass(selected.platform)}>{selected.avatarText}</span>
                <div className="conversation-title">
                  <strong>{selected.name}</strong>
                  <span>
                    {platformLabel(selected.platform)} · {selected.kind === 'group' ? '群聊' : selected.kind === 'private' ? '私聊' : '频道'}
                    {selected.bridgeId.includes('local') ? ' · 本地索引' : ''}
                  </span>
                </div>
                <div className="conversation-actions">
                  <button className="btn btn-mini btn-ghost" onClick={() => void setFlag(selected, { pinned: !selected.pinned })} title={selected.pinned ? '取消置顶' : '置顶会话'}>
                    <AppIcon name="star" /> {selected.pinned ? '已置顶' : '置顶'}
                  </button>
                  <button className="btn btn-mini btn-ghost" onClick={() => void setFlag(selected, { muted: !selected.muted })} title={selected.muted ? '关闭免打扰' : '开启免打扰'}>
                    <AppIcon name="alert" /> {selected.muted ? '已静音' : '免打扰'}
                  </button>
                  {selected.unreadCount ? <span className="pill crimson">{selected.unreadCount} 未读</span> : <span className="pill jade">已读</span>}
                  <button className="btn btn-mini btn-ghost" onClick={() => void loadHistory(selected.id)}>
                    <AppIcon name="arrow-clockwise" />
                  </button>
                </div>
              </header>

              <div className="conversation-body" ref={bodyRef}>
                {historyLoading ? (
                  <div className="empty">
                    <DawnState setId="08" index={12} cacheKey="messages-history-loading" />
                    正在读取消息…
                  </div>
                ) : null}
                {!historyLoading && !history ? (
                  <div className="empty">
                    <DawnState setId="08" index={12} cacheKey="messages-no-selection" />
                    选择一个会话查看消息。
                  </div>
                ) : null}
                {history?.messages.map((message) => {
                  const day = formatMessageDay(message.createdAt)
                  const showDay = day !== lastDay
                  if (showDay) lastDay = day
                  const showSender = message.direction === 'in' && selected.kind === 'group' && message.senderName !== lastSender
                  lastSender = message.senderName
                  if (message.direction === 'system' || message.kind === 'system') {
                    return (
                      <div key={message.id}>
                        {showDay ? <div className="message-day">{day}</div> : null}
                        <div className="message-system">{message.text}</div>
                      </div>
                    )
                  }
                  return (
                    <div key={message.id}>
                      {showDay ? <div className="message-day">{day}</div> : null}
                      <div className={`message-line ${message.direction === 'out' ? 'out' : 'in'}`}>
                        {message.direction === 'in' ? (
                          <span className="bubble-avatar">{message.senderName.slice(0, 1)}</span>
                        ) : null}
                        <div className="bubble-wrap">
                          {showSender ? <div className="bubble-sender">{message.senderName}</div> : null}
                          <div className={`bubble kind-${message.kind} ${message.urgent ? 'urgent' : ''}`}>
                            <span>{message.text}</span>
                          </div>
                          <div className="bubble-time">
                            {formatMessageTime(message.createdAt)}
                            {message.urgent ? <span className="bubble-urgent">重要</span> : null}
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })}
                {history && !history.messages.length && !historyLoading ? (
                  <div className="empty">这个会话还没有可显示的消息。</div>
                ) : null}
              </div>

              <footer className="conversation-foot">
                {canSend ? (
                  <div className="message-composer">
                    <textarea
                      className="message-input"
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault()
                          void send()
                        }
                      }}
                      placeholder={`回复 ${selected.name}（Enter 发送，Shift+Enter 换行）`}
                      rows={2}
                    />
                    <button className="btn btn-jade btn-mini" onClick={() => void send()} disabled={sending || !draft.trim()}>
                      <AppIcon name="send" /> {sending ? '发送中' : '发送'}
                    </button>
                  </div>
                ) : (
                  <span><AppIcon name="lock" /> {sendLockedHint}</span>
                )}
                <span>{history?.messages.length ?? 0} 条已载入</span>
              </footer>
            </>
          ) : (
            <div className="conversation-empty">
              <div className="conversation-empty-icon"><AppIcon name="chat" /></div>
              <strong>选择一个会话</strong>
              <span>左侧会列出 QQ、微信和以后接入的平台。没有数据时先点右上角「桥接设置」。</span>
              <button className="btn" onClick={onOpenSettings}>打开桥接设置</button>
            </div>
          )}
        </section>
      </div>

      <div className="message-footnote">
        当前接入 {activeStatuses.length} 个平台，{plannedCount} 个接口仍为预留；点右上角「桥接设置」查看详情。
        {bootstrap.settings.messageSyncIntervalSec ? ` 每 ${bootstrap.settings.messageSyncIntervalSec} 秒自动同步。` : ''}
      </div>
      {confirmingSend && selected?.platform === 'email' ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="email-send-confirm-title">
          <div className="modal-card card card-pad">
            <div className="card-title" id="email-send-confirm-title">确认发送邮件</div>
            <div className="card-note">
              收件人：<span className="mono">{selected.externalId}</span><br />
              主题：{draft.trim().split(/\r?\n/).find(Boolean)?.slice(0, 120) || '（无主题）'}
            </div>
            <div className="notice">邮件通过 SMTP 发出后不可撤回。确认内容无误再发送。</div>
            <div className="modal-actions">
              <button className="btn btn-mini btn-ghost" onClick={() => setConfirmingSend(false)}>取消</button>
              <button className="btn btn-mini btn-jade" onClick={() => void send(true)} disabled={sending}>
                <AppIcon name="send" /> {sending ? '发送中' : '确认发送'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
