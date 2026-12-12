import { useMemo, useState } from 'react'
import type { EhallService } from '../../shared/types'
import { EHALL_SERVICES } from '../../shared/catalog'
import { AppIcon } from '../icons'

export function EhallPage({ onOpen }: { onOpen: (service: EhallService) => void }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('全部')
  const categories = useMemo(() => ['全部', ...new Set(EHALL_SERVICES.map((service) => service.category ?? '其他'))], [])
  const filtered = EHALL_SERVICES.filter((service) => {
    const haystack = `${service.title}${service.department}${service.category ?? ''}`.toLowerCase()
    return (!query.trim() || haystack.includes(query.toLowerCase())) && (category === '全部' || service.category === category)
  })

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">ONLINE SERVICE HALL</div>
          <h1 className="page-title">办事大厅</h1>
          <div className="page-subtitle">
            54 项服务已从学校网上办事大厅同步，全部用墨舟原生页面呈现。服务说明、办理须知和材料清单在这里一次看清；需要办理时直接在这里填写并提交。
          </div>
        </div>
        <div className="header-actions">
          <span className="pill jade">54 项服务</span>
          <span className="pill">学生 22 · 教职工 22 · 单位 17</span>
        </div>
      </div>

      <div className="toolbar">
        <input
          className="input search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索服务名称、部门或分类…"
        />
        {categories.map((item) => (
          <button key={item} className={`chip ${category === item ? 'active' : ''}`} onClick={() => setCategory(item)}>
            {item}
          </button>
        ))}
      </div>

      <div className="service-grid">
        {filtered.map((service) => (
          <button key={service.id} className="service-card" onClick={() => onOpen(service)}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <span className="portal-icon" style={{ width: 30, height: 30, flex: '0 0 30px' }}><AppIcon name="document" /></span>
              <div style={{ minWidth: 0 }}>
                <div className="service-name">{service.title}</div>
                <div className="service-dept">{service.department}</div>
              </div>
            </div>
            <div className="service-tag">
              <span className="pill">{service.category ?? '其他'}</span>
            </div>
          </button>
        ))}
      </div>
      {!filtered.length ? <div className="empty">没有匹配的服务。</div> : null}
    </>
  )
}
