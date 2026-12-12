import { useMemo } from 'react'
import type { EhallSection, EhallService, EhallServiceDetail } from '../../shared/types'
import { AppIcon } from '../icons'

const MATERIAL_OVERRIDES: Record<string, {
  fields: string[]
  files: string[]
  note?: string
}> = {
  '3946343B-8B5F-44CB-9731-F79240B493CF': {
    fields: [
      '请假类型：事假 / 病假 / 婚假 / 产假 / 其他',
      '开始时间、结束时间、请假天数',
      '请假事由',
      '联系电话',
      '所在部门与姓名'
    ],
    files: [
      '病假：病例报告单或出院小结',
      '婚假：结婚证',
      '产假：出院小结',
      '其他类型：按学校要求补充证明'
    ],
    note: '返校后 2 个工作日内还需要填写销假单，节假日顺延。'
  }
}

function cleanLines(body: string): string[] {
  return body
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\d+[、.)]\s*/, '').trim())
    .filter(Boolean)
}

function splitFlow(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  const parts = normalized.split(/(?=第[一二三四五六七八九十百]+步[:：])/).map((part) => part.trim()).filter(Boolean)
  return parts.length > 1 ? parts : [normalized]
}

function buildChecklist(detail: EhallServiceDetail): { fields: string[]; files: string[]; note?: string } {
  const override = MATERIAL_OVERRIDES[detail.id]
  if (override) return override

  const explicit = detail.materials
    .map((row) => row.filter(Boolean).join(' · ').trim())
    .filter(Boolean)
  if (explicit.length) return { fields: [], files: explicit }

  const materialLines = detail.sections
    .flatMap((section) => cleanLines(section.body))
    .concat(detail.flows)
    .filter((line) => /材料|附件|证件|证明|照片|表格|盖章|签字|上传|复印件|原件/.test(line))
    .filter((line) => line.length <= 180)

  const allText = [
    ...detail.sections.map((section) => section.body),
    ...detail.flows
  ].join(' ')
  const extractedFields = [...allText.matchAll(/[（(]([^（）()]{4,160})[）)]/g)]
    .flatMap((match) => match[1].split(/[，,、；;]/))
    .map((part) => part.trim())
    .filter((part) => part.length >= 2 && part.length <= 34)
    .filter((part) => /姓名|电话|手机|联系方式|证件|地址|事由|类型|部门|单位|日期|时间|金额|账号|卡号|材料/.test(part))

  return {
    fields: [...new Set(extractedFields)],
    files: [...new Set(materialLines)]
  }
}

function orderedInfo(detail: EhallServiceDetail): Array<[string, string]> {
  const preferred = ['责任部门', '服务主题', '清单类型', '服务对象', '业务周期', '办理地点', '办理时间', '咨询电话', '到场次数']
  const merged: Record<string, string> = { ...detail.meta, ...detail.info }
  const rows: Array<[string, string]> = []
  for (const key of preferred) {
    if (merged[key]) rows.push([key, merged[key]])
  }
  for (const [key, value] of Object.entries(merged)) {
    if (!preferred.includes(key) && value) rows.push([key, value])
  }
  return rows
}

function SectionCard({ section }: { section: EhallSection }) {
  const lines = cleanLines(section.body)
  if (!lines.length) return null
  const numbered = lines.length > 1 && lines.every((line, index) => /^\s*\d+[、.)]/.test(section.body.split(/\r?\n/)[index] ?? ''))
  return (
    <section className="detail-card">
      <div className="detail-card-head">
        <span className="detail-card-kicker">{section.heading}</span>
        <span className="detail-card-rule" />
      </div>
      {numbered ? (
        <div className="detail-numbered">
          {lines.map((line, index) => (
            <div className="detail-number-row" key={`${section.heading}-${index}`}>
              <span className="detail-number">{String(index + 1).padStart(2, '0')}</span>
              <p>{line}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="detail-copy">{section.body}</p>
      )}
    </section>
  )
}

export function EhallDetailPage({
  service,
  detail,
  onBack,
  onApply
}: {
  service: EhallService
  detail?: EhallServiceDetail
  onBack: () => void
  onApply: () => void
}) {
  const checklist = useMemo(() => (detail ? buildChecklist(detail) : { fields: [], files: [] }), [detail])
  const info = useMemo(() => (detail ? orderedInfo(detail) : []), [detail])
  const sections = detail?.sections.filter((section) => section.body.trim()) ?? []
  const flow = (detail?.flows ?? []).flatMap(splitFlow)
  const materialCount = checklist.fields.length + checklist.files.length

  return (
    <div className="detail-page">
      <div className="detail-backbar">
        <button className="back-btn" onClick={onBack}>
          <AppIcon name="chevron-left" />
          返回办事大厅
        </button>
        <span className="detail-breadcrumb">办事大厅 <span>/</span> 服务详情</span>
        <span className="pill jade detail-native-pill">原生页面</span>
      </div>

      <header className="detail-hero">
        <div className="detail-hero-icon"><AppIcon name="document" /></div>
        <div className="detail-hero-copy">
          <div className="eyebrow">ONLINE SERVICE HALL · SERVICE GUIDE</div>
          <h1 className="page-title">{service.title}</h1>
          <p className="detail-hero-sub">
            {detail?.meta['服务主题'] ?? service.category ?? '校园服务'} · {service.department}
          </p>
        </div>
        <div className="detail-hero-badges">
          <span className="pill jade">{detail?.meta['服务对象'] ?? service.audience ?? '校园服务'}</span>
          <span className="pill">{detail?.meta['清单类型'] ?? '线上办理'}</span>
          <span className="pill">{detail?.meta['业务周期'] ?? '常年'}</span>
        </div>
      </header>

      <div className="detail-layout">
        <div className="detail-main">
          {sections.map((section) => <SectionCard key={section.heading} section={section} />)}

          {flow.length ? (
            <section className="detail-card">
              <div className="detail-card-head">
                <span className="detail-card-kicker">办事流程</span>
                <span className="detail-card-rule" />
              </div>
              <div className="detail-flow">
                {flow.map((step, index) => (
                  <div className="detail-flow-row" key={`${step}-${index}`}>
                    <span className="detail-flow-number">{index + 1}</span>
                    <p>{step}</p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {detail?.faq ? (
            <section className="detail-card">
              <div className="detail-card-head">
                <span className="detail-card-kicker">常见问题</span>
                <span className="detail-card-rule" />
              </div>
              <p className="detail-copy">{detail.faq}</p>
            </section>
          ) : null}

          <section className="detail-card detail-material-card">
            <div className="detail-card-head">
              <span className="detail-card-kicker">表单信息</span>
              <span className="detail-card-rule" />
              {materialCount ? <span className="pill gold">{materialCount} 项</span> : null}
            </div>
            <p className="detail-material-intro">
              以下信息在墨舟原生表单里直接填写，附件直接选择上传；提交前会先展示核对页。
            </p>

            {checklist.fields.length ? (
              <div className="material-group">
                <div className="material-group-title">申请信息</div>
                <div className="material-list">
                  {checklist.fields.map((item) => (
                    <div className="material-item" key={item}>
                      <span className="material-check"><AppIcon name="check" /></span>
                      <span>{item}</span>
                      <span className="material-required">必填</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {checklist.files.length ? (
              <div className="material-group">
                <div className="material-group-title">附件 / 证明</div>
                <div className="material-list">
                  {checklist.files.map((item) => (
                    <div className="material-item" key={item}>
                      <span className="material-check"><AppIcon name="document" /></span>
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {!materialCount ? (
              <div className="detail-material-empty">
                该服务在办事大厅页面未单独列出附件清单，提交时以真实表单字段为准；缺项会在核对页标出。
              </div>
            ) : null}

            {checklist.note ? <div className="detail-note">{checklist.note}</div> : null}
          </section>
        </div>

        <aside className="detail-aside">
          <section className="detail-side-card">
            <div className="detail-side-title">办理信息</div>
            <div className="detail-info-list">
              {info.map(([label, value]) => (
                <div className="detail-info-row" key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
          </section>

          <section className="detail-side-card detail-handoff-card">
            <div className="handoff-icon"><AppIcon name="document" /></div>
            <div className="detail-side-title">在线办理</div>
            <p className="handoff-copy">
              表单在墨舟内直接填写、直接提交到学校办事大厅。提交前会先展示核对页，不需要把材料发给任何人。
            </p>
            <button className="btn btn-jade handoff-btn" onClick={onApply}>
              <AppIcon name="check" />
              在线填写并提交
            </button>
            <div className="handoff-status visible">所有字段都在墨舟内完成，提交动作由本机程序直接发出。</div>
          </section>

          <section className="detail-side-card detail-side-note">
            <div className="detail-side-title">说明</div>
            <p>页面内容来自学校网上办事大厅的服务指南，已在墨舟内重新排版。提交动作由墨舟的办事大厅适配器直接发到学校最终表单，提交结果以学校返回为准。</p>
          </section>
        </aside>
      </div>
    </div>
  )
}
