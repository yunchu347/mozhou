import { useCallback, useEffect, useState } from 'react'
import type { PdfEntry, PdfListResult } from '../../shared/types'
import { AppIcon } from '../icons'

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/**
 * 应用内 PDF 阅读。列表来自下载目录（主进程 `pdf:list` 只回可读、≤100MB、目录内的 .pdf）；
 * 点击条目或「打开其他 PDF」都经主进程弹只读独立窗口渲染（Electron 内置 Chromium viewer）。
 * 本页只做展示与触发，不读文件字节、不做任何路径拼装。
 */
export function PdfReaderPage({ onError }: { onError: (message: string) => void }) {
  const [data, setData] = useState<PdfListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [openingId, setOpeningId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await window.mozhou.listPdfs()
      setData(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const openEntry = async (entry: PdfEntry) => {
    setOpeningId(entry.path)
    try {
      const result = await window.mozhou.openPdf(entry.path)
      if (!result.opened) onError(result.reason === 'canceled' ? '已取消打开' : (result.reason ?? '未能打开该 PDF'))
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setOpeningId(null)
    }
  }

  const openByPicker = async () => {
    try {
      const result = await window.mozhou.pickPdf()
      if (!result.opened && result.reason !== 'canceled') {
        onError(result.reason ?? '未能打开该 PDF')
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    }
  }

  const items = data?.items ?? []
  const roots = data?.roots ?? []

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">PDF READER</div>
          <h1 className="page-title">PDF 阅读</h1>
          <div className="page-subtitle">
            在墨舟内只读打开下载目录里的 PDF，由 Electron 内置 Chromium PDF viewer 渲染；不联网、不执行脚本、不落外部进程。
          </div>
        </div>
        <div className="header-actions">
          <button className="btn" onClick={() => void load()} disabled={loading}>
            <AppIcon name="sync" /> {loading ? '刷新中…' : '刷新'}
          </button>
          <button className="btn btn-jade" onClick={() => void openByPicker()}>
            <AppIcon name="document" /> 打开其他 PDF
          </button>
        </div>
      </div>

      <div className="card card-pad">
        <div className="card-head">
          <div>
            <div className="card-title">下载目录中的 PDF</div>
            <div className="card-note">
              {roots.length ? `仅在 ${roots.join(' 与 ')} 中查找，单文件上限 100MB` : '读取下载目录…'}
            </div>
          </div>
          {items.length ? <span className="pill jade">{items.length} 个</span> : null}
        </div>

        {error ? (
          <div className="notice notice-danger">
            <div>{error}</div>
            <div style={{ marginTop: 10 }}>
              <button className="btn btn-mini btn-jade" onClick={() => void load()}>重试</button>
            </div>
          </div>
        ) : loading ? (
          <div className="empty">正在扫描下载目录…</div>
        ) : items.length === 0 ? (
          <div className="empty">
            下载目录里还没有可读的 PDF。<br />
            用「打开其他 PDF」选一份，或把 PDF 放进上面的目录后点「刷新」。
          </div>
        ) : (
          <ul className="pdf-list">
            {items.map((entry) => (
              <li key={entry.path} className="pdf-row">
                <button
                  className="pdf-open"
                  onClick={() => void openEntry(entry)}
                  disabled={openingId !== null}
                  title={entry.path}
                >
                  <span className="pdf-icon" aria-hidden="true"><AppIcon name="document" /></span>
                  <span className="pdf-meta">
                    <span className="pdf-name">{entry.name}</span>
                    <span className="pdf-sub mono">{formatSize(entry.size)} · {formatTime(entry.modifiedAt)}</span>
                  </span>
                  <span className="pdf-action pill">
                    {openingId === entry.path ? '打开中…' : '应用内打开'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
