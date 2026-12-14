import { useCallback, useEffect, useState } from 'react'
import type { PdfEntry, PdfListResult, PdfSearchHit, PdfSearchResult } from '../../shared/types'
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
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [search, setSearch] = useState<PdfSearchResult | null>(null)
  const [openingHit, setOpeningHit] = useState<string | null>(null)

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

  const runSearch = async () => {
    const keyword = query.trim()
    if (!keyword) return
    setSearching(true)
    try {
      const result = await window.mozhou.searchPdfs(keyword)
      setSearch(result)
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setSearching(false)
    }
  }

  const openHit = async (hit: PdfSearchHit) => {
    setOpeningHit(`${hit.path}#${hit.page}`)
    try {
      const result = await window.mozhou.openPdfAt(hit.path, hit.page)
      if (!result.opened) onError(result.reason === 'canceled' ? '已取消打开' : (result.reason ?? '未能打开该 PDF'))
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setOpeningHit(null)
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
            <div className="card-title">全文检索</div>
            <div className="card-note">
              从下载目录的 PDF 中提取文本并建立本地索引；扫描件没有文本层时会明确提示，不会假装搜到。
            </div>
          </div>
          {search ? <span className="pill jade">{search.hits.length} 条命中</span> : null}
        </div>
        <div className="pdf-search-row">
          <input
            className="input pdf-search-input"
            value={query}
            placeholder="输入关键词，至少 1 个字（中文 3 字以上走 trigram 索引）"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void runSearch()
            }}
          />
          <button className="btn btn-jade" onClick={() => void runSearch()} disabled={searching || !query.trim()}>
            <AppIcon name="search" /> {searching ? '检索中…' : '搜索'}
          </button>
        </div>

        {search ? (
          <div className="pdf-search-result">
            <div className="card-note">
              已索引 {search.indexed} 份 PDF；扫描件 {search.scanned} 份
              {search.skipped.length ? `；${search.skipped.length} 份无法检索` : ''}
            </div>
            {search.skipped.length ? (
              <ul className="pdf-skip-list">
                {search.skipped.map((item) => (
                  <li key={item.path} className="pdf-skip-item">
                    <span className="pdf-name">{item.name}</span>
                    <span className="pill">{item.message}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {search.hits.length === 0 ? (
              <div className="empty">没有命中。换个关键词，或确认目标 PDF 有文本层。</div>
            ) : (
              <ul className="pdf-list">
                {search.hits.map((hit) => (
                  <li key={`${hit.path}#${hit.page}`} className="pdf-row">
                    <button
                      className="pdf-open pdf-hit"
                      onClick={() => void openHit(hit)}
                      disabled={openingHit !== null}
                      title={`${hit.path}（第 ${hit.page} 页）`}
                    >
                      <span className="pdf-icon" aria-hidden="true"><AppIcon name="document" /></span>
                      <span className="pdf-meta">
                        <span className="pdf-name">{hit.name}</span>
                        <span className="pdf-sub mono">第 {hit.page} 页 · {hit.snippet}</span>
                      </span>
                      <span className="pdf-action pill">
                        {openingHit === `${hit.path}#${hit.page}` ? '打开中…' : '跳到该页'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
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
