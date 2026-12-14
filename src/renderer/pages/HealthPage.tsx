import { useCallback, useEffect, useState } from 'react'
import type { CleanupTarget, DiagnosticsSnapshot } from '../../shared/contracts'
import { AppIcon } from '../icons'

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function platformLabel(platform: string): string {
  const labels: Record<string, string> = {
    qq: 'QQ',
    wechat: '微信',
    feishu: '飞书',
    dingtalk: '钉钉',
    telegram: 'Telegram',
    email: '邮件',
    webhook: 'Webhook'
  }
  return labels[platform] ?? platform
}

function timeLabel(value?: string): string {
  if (!value) return '尚无记录'
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? value : at.toLocaleString('zh-CN', { hour12: false })
}

export function HealthPage() {
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirming, setConfirming] = useState<CleanupTarget | null>(null)
  const [busy, setBusy] = useState<CleanupTarget | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setDiagnostics(await window.mozhou.getDiagnostics())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const cleanup = async (target: CleanupTarget) => {
    setConfirming(null)
    setBusy(target)
    setNotice('')
    try {
      const result = await window.mozhou.cleanup(target)
      setNotice(result.message)
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(null)
    }
  }

  const disk = diagnostics?.disk
  const audit = diagnostics?.audit
  const backups = diagnostics?.backups

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">HEALTH · LOCAL DATA</div>
          <h1 className="page-title">数据健康</h1>
          <div className="page-subtitle">
            备份、审计、磁盘与 WebView 缓存的只读体检；清理动作都需要二次确认，不会动学校账号与登录态。
          </div>
        </div>
        <div className="header-actions">
          <span className={`pill ${loading ? 'gold' : 'jade'}`}>{loading ? '检查中…' : '本机数据'}</span>
          <button className="btn btn-mini btn-ghost" onClick={() => void load()} disabled={loading}>
            <AppIcon name="sync" /> 重新检查
          </button>
        </div>
      </div>

      {notice ? <div className="notice" style={{ marginBottom: 16 }}>{notice}</div> : null}
      {error ? <div className="notice notice-danger" style={{ marginBottom: 16 }}>{error}</div> : null}

      <div className="stat-row" style={{ marginBottom: 18 }}>
        <div className="stat">
          <div className="stat-value">{backups ? backups.count : '—'}</div>
          <div className="stat-label">备份份数</div>
        </div>
        <div className="stat">
          <div className="stat-value">{audit ? audit.total : '—'}</div>
          <div className="stat-label">审计行数 · 心跳 {audit ? audit.heartbeats : '—'}</div>
        </div>
        <div className="stat">
          <div className="stat-value">{audit ? `${(audit.heartbeatRatio * 100).toFixed(1)}%` : '—'}</div>
          <div className="stat-label">心跳占比</div>
        </div>
        <div className="stat">
          <div className="stat-value">{disk ? formatBytes(disk.totalBytes) : '—'}</div>
          <div className="stat-label">磁盘占用</div>
        </div>
      </div>

      <div className="dashboard-grid">
        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">磁盘与缓存</div>
              <div className="card-note">数据库、日志、备份与 WebView 缓存分项占用</div>
            </div>
            <span className="pill">{disk ? formatBytes(disk.totalBytes) : '读取中'}</span>
          </div>
          <div className="form-stack">
            <div className="status-line"><span>数据库</span><span className="mono">{disk ? formatBytes(disk.databaseBytes) : '读取中'}</span></div>
            <div className="status-line"><span>WAL</span><span className="mono">{disk ? formatBytes(disk.walBytes) : '读取中'}</span></div>
            <div className="status-line"><span>日志</span><span className="mono">{disk ? formatBytes(disk.logBytes) : '读取中'}</span></div>
            <div className="status-line"><span>备份</span><span className="mono">{disk ? formatBytes(disk.backupBytes) : '读取中'}</span></div>
            <div className="status-line"><span>WebView 缓存</span><span className="mono">{disk ? formatBytes(disk.webviewCacheBytes) : '读取中'}</span></div>
            <div className="status-line"><span>合计</span><span className="mono">{disk ? formatBytes(disk.totalBytes) : '读取中'}</span></div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">桥接游标</div>
              <div className="card-note">各平台已持久化的会话同步位置</div>
            </div>
          </div>
          <div className="form-stack">
            {diagnostics?.bridgeCursors.length ? diagnostics.bridgeCursors.map((cursor) => (
              <div className="status-line" key={cursor.platform}>
                <span>{platformLabel(cursor.platform)} · {cursor.threads} 个会话</span>
                <span className="mono">{timeLabel(cursor.lastSyncAt)}</span>
              </div>
            )) : <div className="notice">还没有桥接游标；首次同步消息后会生成。</div>}
          </div>
        </div>
      </div>

      <div className="card card-pad" style={{ marginTop: 18 }}>
        <div className="card-head">
          <div>
            <div className="card-title">清理操作</div>
            <div className="card-note">先看占用再动手；所有操作只影响本机缓存或标准备份文件</div>
          </div>
        </div>
        <div className="form-stack">
          <div className="status-line">
            <span>
              <strong>清理 WebView 缓存</strong>
              <small style={{ display: 'block', color: 'var(--muted)', marginTop: 3 }}>
                只删除页面缓存，不动登录态与本地数据；缓存会按需重新下载。
              </small>
            </span>
            {confirming === 'webview-cache' ? (
              <span style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-mini btn-danger" disabled={busy !== null} onClick={() => void cleanup('webview-cache')}>确认清理</button>
                <button className="btn btn-mini btn-ghost" onClick={() => setConfirming(null)}>取消</button>
              </span>
            ) : (
              <button className="btn btn-mini btn-ghost" disabled={busy !== null} onClick={() => setConfirming('webview-cache')}>清理缓存</button>
            )}
          </div>
          <div className="status-line">
            <span>
              <strong>清理旧备份</strong>
              <small style={{ display: 'block', color: 'var(--muted)', marginTop: 3 }}>
                仅删除应用标准备份（mozhou-YYYYMMDD-HHMMSS.db），保留最近 3 份；手动文件与其他目录不碰。
              </small>
            </span>
            {confirming === 'old-backups' ? (
              <span style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-mini btn-danger" disabled={busy !== null} onClick={() => void cleanup('old-backups')}>确认清理</button>
                <button className="btn btn-mini btn-ghost" onClick={() => setConfirming(null)}>取消</button>
              </span>
            ) : (
              <button className="btn btn-mini btn-ghost" disabled={busy !== null} onClick={() => setConfirming('old-backups')}>清理旧备份</button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
