import { useState } from 'react'
import type { BootstrapPayload, WebTarget } from '../../shared/types'
import { AppIcon } from '../icons'

const RECENT_KEY = 'mozhou.cnki.recent'

function readRecent(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 10) : []
  } catch {
    return []
  }
}

export function CnkiPage({
  bootstrap,
  onOpenWorkspace
}: {
  bootstrap: BootstrapPayload
  onOpenWorkspace: (target: WebTarget) => void
}) {
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<string[]>(readRecent)

  const search = (value = query) => {
    const keyword = value.trim()
    if (!keyword) return
    const url = bootstrap.campus.online
      ? `https://kns.cnki.net/kns8s/defaultresult/index?kw=${encodeURIComponent(keyword)}`
      : 'https://webvpn.ahmu.edu.cn/'
    const next = [keyword, ...recent.filter((item) => item !== keyword)].slice(0, 10)
    setRecent(next)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
    onOpenWorkspace({
      url,
      title: `知网检索 · ${keyword}`,
      fallbackUrl: 'https://webvpn.ahmu.edu.cn/'
    })
  }

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">LIBRARY · CNKI</div>
          <h1 className="page-title">知网与图书馆</h1>
          <div className="page-subtitle">
            校园网在线时直接打开中国知网检索；校外自动走 WebVPN 登录入口。检索和阅读都在墨舟内完成。
          </div>
        </div>
        <div className="header-actions">
          <span className={`pill ${bootstrap.campus.online ? 'jade' : 'gold'}`}>{bootstrap.campus.online ? '校园网直连' : 'WebVPN 备用'}</span>
          <span className="pill gold">应用内阅读</span>
        </div>
      </div>

      <div className="hero">
        <div className="hero-line" />
        <div className="hero-inner">
          <h2>在校外，也能像在图书馆一样查文献</h2>
          <p>
            墨舟会复用统一身份认证会话打开知网检索页；校园网断开时自动切换 WebVPN。搜索、阅读和下载都留在应用内。
          </p>
          <div className="toolbar" style={{ marginTop: 20, marginBottom: 0 }}>
            <input
              className="input search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="输入关键词，例如：医学影像 人工智能"
              onKeyDown={(event) => {
                if (event.key === 'Enter') search()
              }}
            />
            <button className="btn btn-jade" onClick={() => search()}>
              <AppIcon name="search" /> 检索文献
            </button>
          </div>
        </div>
      </div>

      <div className="dashboard-grid" style={{ marginTop: 18 }}>
        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">最近检索</div>
              <div className="card-note">最近 10 个关键词只保存在本机</div>
            </div>
          </div>
          {recent.length ? (
            <div className="resource-list">
              {recent.map((item) => (
                <button className="resource-row" key={item} onClick={() => search(item)}>
                  <span className="portal-icon"><AppIcon name="search" /></span>
                  <span><strong>{item}</strong><small>重新打开知网检索</small></span>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty">还没有检索记录。<br />输入关键词后点「检索文献」。</div>
          )}
        </div>
        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">常用资源</div>
              <div className="card-note">学校已购数据库与开放资源</div>
            </div>
          </div>
          <div className="resource-list">
            <button className="resource-row" onClick={() => search('中国知网')}>
              <span className="portal-icon"><AppIcon name="library" /></span>
              <span><strong>中国知网</strong><small>期刊、学位论文、会议论文</small></span>
            </button>
            <button className="resource-row" onClick={() => search('万方数据')}>
              <span className="portal-icon"><AppIcon name="document" /></span>
              <span><strong>万方数据</strong><small>学位论文与科技报告</small></span>
            </button>
            <button className="resource-row" onClick={() => search('PubMed')}>
              <span className="portal-icon"><AppIcon name="search" /></span>
              <span><strong>PubMed</strong><small>生物医学文献检索</small></span>
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
