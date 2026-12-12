import { useEffect, useState } from 'react'
import { AppIcon } from '../icons'

export function TitleBar({ onSearch }: { onSearch?: () => void }) {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    void window.mozhou.isMaximized().then(setMaximized)
  }, [])

  const toggleMaximize = async () => {
    const next = await window.mozhou.maximize()
    setMaximized(next)
  }

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <span className="brand-dot" />
        <span>墨舟 · 安徽医科大学校园工作台</span>
      </div>
      <button className="titlebar-search" onClick={onSearch}>
        <AppIcon name="search" />
        <span>搜索</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="titlebar-controls">
        <button className="titlebar-control" aria-label="最小化" onClick={() => void window.mozhou.minimize()}>
          <AppIcon name="minus" />
        </button>
        <button className="titlebar-control" aria-label={maximized ? '还原' : '最大化'} onClick={() => void toggleMaximize()}>
          <span style={{ fontSize: 15, lineHeight: 1 }}>{maximized ? '❐' : '□'}</span>
        </button>
        <button className="titlebar-control close" aria-label="关闭" onClick={() => void window.mozhou.close()}>
          <AppIcon name="dismiss" />
        </button>
      </div>
    </header>
  )
}
