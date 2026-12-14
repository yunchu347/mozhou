import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AuditLogEntry } from '../../shared/contracts'
import { redactAuditDetail } from '../../shared/auditRedaction'
import { sanitizeCsvCell } from '../../shared/csv'
import { AppIcon } from '../icons'

const PAGE = 100
const GROUPS: Array<{ key: string; label: string }> = [
  { key: '', label: '全部' },
  { key: 'task.', label: '任务流转' },
  { key: 'settings.', label: '设置变更' },
  { key: 'credentials.', label: '凭据' },
  { key: 'security', label: '安全拦截' }
]

function groupOf(action: string): string {
  if (action.startsWith('task.')) return 'task'
  if (action.startsWith('settings.')) return 'settings'
  if (action.startsWith('credentials.')) return 'credentials'
  if (action.includes('security') || action.includes('blocked') || action.includes('rejected')) return 'security'
  return 'other'
}

function prettyAction(action: string): string {
  const map: Record<string, string> = {
    'task.draft': '生成草稿',
    'task.draft.edit': '人工改稿',
    'task.approve': '确认提交',
    'task.approve.rejected': '确认被拒',
    'task.skip': '跳过任务',
    'task.submit': '接口提交成功',
    'task.submit.manual': '转人工窗口',
    'task.submit.failed': '提交失败',
    'settings.update': '修改设置',
    'credentials.save': '保存凭据',
    'credentials.clear': '清除凭据',
    'campus.status': '校园网状态',
    'campus.reconnect': '校园网重连',
    'session.guard': '会话守护'
  }
  return map[action] ?? action
}

function prettyDetail(detail: string): string {
  if (!detail) return ''
  const safe = redactAuditDetail(detail)
  try {
    const parsed = JSON.parse(safe) as Record<string, unknown>
    return Object.entries(parsed)
      .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
      .join(' · ')
  } catch {
    return safe
  }
}

function timeLabel(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleString('zh-CN', { hour12: false })
}

function toCsv(rows: AuditLogEntry[]): string {
  // 二次脱敏 + 公式注入防护：即使旧库里残留未脱敏行，导出文件也不带密钥、不以 = + - @ 开头。
  const esc = (value: string) => `"${sanitizeCsvCell(value).replace(/"/g, '""')}"`
  const head = '时间,动作,对象,详情'
  const body = rows.map((row) => [timeLabel(row.createdAt), row.action, row.target, prettyDetail(row.detail)].map(esc).join(','))
  return `\uFEFF${[head, ...body].join('\r\n')}`
}

export function AuditPage() {
  const [items, setItems] = useState<AuditLogEntry[]>([])
  const [total, setTotal] = useState(0)
  const [prefix, setPrefix] = useState('')
  const [showHeartbeats, setShowHeartbeats] = useState(false)
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    const result = await window.mozhou.listAuditLogs({
      limit: PAGE,
      offset: page * PAGE,
      actionPrefix: prefix,
      excludeHeartbeats: !showHeartbeats
    })
    setItems(result.items)
    setTotal(result.total)
  }, [page, prefix, showHeartbeats])

  useEffect(() => {
    void load().catch((error) => setNotice(error instanceof Error ? error.message : String(error)))
  }, [load])

  const pages = Math.max(1, Math.ceil(total / PAGE))
  const counts = useMemo(() => {
    const result: Record<string, number> = { task: 0, settings: 0, credentials: 0, security: 0, other: 0 }
    for (const item of items) result[groupOf(item.action)] += 1
    return result
  }, [items])

  const exportCsv = async () => {
    const all = await window.mozhou.listAuditLogs({
      limit: 500,
      offset: 0,
      actionPrefix: prefix,
      excludeHeartbeats: !showHeartbeats
    })
    const blob = new Blob([toCsv(all.items)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `mozhou-audit-${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
    setNotice(`已导出 ${all.items.length} 条`)
  }

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">AUDIT · LOCAL ONLY</div>
          <h1 className="page-title">操作记录</h1>
          <div className="page-subtitle">谁在什么时候改了什么、提交了什么。只存本机，不上传。</div>
        </div>
        <div className="header-actions">
          <button className="btn btn-ghost" onClick={() => void exportCsv()}>
            <AppIcon name="document" /> 导出 CSV
          </button>
          <button className="btn btn-ghost" onClick={() => void load()}>
            <AppIcon name="arrow-clockwise" /> 刷新
          </button>
        </div>
      </div>

      <div className="chip-row">
        {GROUPS.map((group) => {
          const count = group.key ? counts[group.key.replace(/\./g, '')] ?? 0 : 0
          return (
            <button
              key={group.key}
              className={`chip ${prefix === group.key ? 'active' : ''}`}
              onClick={() => { setPrefix(group.key); setPage(0) }}
            >
              {group.label}
              {group.key && count ? <b>{count}</b> : null}
            </button>
          )
        })}
        <button
          className={`chip ${showHeartbeats ? 'active' : ''}`}
          aria-pressed={showHeartbeats}
          title="campus.status 是自动探测心跳，默认折叠"
          onClick={() => {
            setShowHeartbeats((current) => !current)
            setPrefix('')
            setPage(0)
          }}
        >
          显示心跳
        </button>
      </div>

      {notice ? <div className="notice" onClick={() => setNotice('')}>{notice}</div> : null}

      <div className="card card-pad">
        <div className="card-head">
          <div>
            <div className="card-title">最近 {total} 条</div>
            <div className="card-note">第 {page + 1} / {pages} 页 · 点一行展开详情</div>
          </div>
          <div className="header-actions">
            <button className="btn btn-mini btn-ghost" disabled={page <= 0} onClick={() => setPage((current) => current - 1)}>
              <AppIcon name="chevron-left" />
            </button>
            <button className="btn btn-mini btn-ghost" disabled={page + 1 >= pages} onClick={() => setPage((current) => current + 1)}>
              <AppIcon name="chevron-right" />
            </button>
          </div>
        </div>
        {items.length ? (
          <ul className="audit-list">
            {items.map((item) => {
              const open = expanded === item.id
              const detail = prettyDetail(item.detail)
              return (
                <li key={item.id} className={`audit-row ${groupOf(item.action)}`}>
                  <button className="audit-head" onClick={() => setExpanded(open ? null : item.id)}>
                    <span className="audit-time mono">{timeLabel(item.createdAt)}</span>
                    <span className={`pill ${groupOf(item.action) === 'security' ? 'crimson' : groupOf(item.action) === 'task' ? 'jade' : 'gold'}`}>
                      {prettyAction(item.action)}
                    </span>
                    <span className="audit-target">{item.target}</span>
                    <span className={`audit-caret ${open ? 'open' : ''}`}><AppIcon name="chevron-right" /></span>
                  </button>
                  {open ? <div className="audit-detail mono">{detail || '（无详情）'}</div> : null}
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="empty">这个筛选下还没有记录。</div>
        )}
      </div>
    </>
  )
}
