import { useEffect, useMemo, useState } from 'react'
import type { EhallService, EhallServiceDetail } from '../../shared/types'
import type { EhallFormField, EhallFormSchema, EhallSubmitFile, EhallSubmitResult } from '../../shared/formTypes'
import { AppIcon } from '../icons'

type FieldValue = string | string[]

function defaultFor(field: EhallFormField): FieldValue {
  return field.kind === 'checkbox' ? [] : ''
}

function fileToBase64(file: File): Promise<EhallSubmitFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve({
        name: file.name,
        mime: file.type || 'application/octet-stream',
        base64: comma >= 0 ? result.slice(comma + 1) : result
      })
    }
    reader.onerror = () => reject(reader.error ?? new Error(`读取 ${file.name} 失败`))
    reader.readAsDataURL(file)
  })
}

function fieldText(value: FieldValue | undefined, field: EhallFormField): string {
  if (field.kind === 'checkbox') {
    const values = Array.isArray(value) ? value : []
    return values.length ? values.join('、') : '未选择'
  }
  const text = String(value ?? '').trim()
  if (!text) return '未填写'
  if (field.kind === 'radio' || field.kind === 'select') {
    return field.options?.find((option) => option.value === text)?.label ?? text
  }
  return text
}

function FieldControl({
  field,
  value,
  files,
  onChange,
  onFiles
}: {
  field: EhallFormField
  value: FieldValue | undefined
  files: File[]
  onChange: (value: FieldValue) => void
  onFiles: (files: File[]) => void
}) {
  if (field.kind === 'textarea') {
    return (
      <textarea
        className="input apply-textarea"
        rows={4}
        value={String(value ?? '')}
        placeholder={field.placeholder || `请输入${field.label}`}
        onChange={(event) => onChange(event.target.value)}
      />
    )
  }
  if (field.kind === 'select') {
    return (
      <select className="input" value={String(value ?? '')} onChange={(event) => onChange(event.target.value)}>
        <option value="">请选择</option>
        {(field.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    )
  }
  if (field.kind === 'radio') {
    return (
      <div className="apply-choice-group">
        {(field.options ?? []).map((option) => (
          <label key={option.value} className={`apply-choice ${String(value ?? '') === option.value ? 'active' : ''}`}>
            <input
              type="radio"
              name={field.key}
              value={option.value}
              checked={String(value ?? '') === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    )
  }
  if (field.kind === 'checkbox') {
    const selected = Array.isArray(value) ? value : []
    return (
      <div className="apply-choice-group">
        {(field.options ?? []).map((option) => (
          <label key={option.value} className={`apply-choice ${selected.includes(option.value) ? 'active' : ''}`}>
            <input
              type="checkbox"
              value={option.value}
              checked={selected.includes(option.value)}
              onChange={(event) => {
                onChange(event.target.checked
                  ? [...selected, option.value]
                  : selected.filter((item) => item !== option.value))
              }}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    )
  }
  if (field.kind === 'file') {
    return (
      <div className="apply-file">
        <input
          className="input apply-file-input"
          type="file"
          accept={field.accept || undefined}
          multiple
          onChange={(event) => onFiles(Array.from(event.target.files ?? []))}
        />
        <div className="apply-file-list">
          {files.length ? files.map((file) => (
            <span className="pill" key={`${file.name}-${file.lastModified}`}>{file.name}</span>
          )) : <span className="apply-file-empty">未选择附件</span>}
        </div>
      </div>
    )
  }
  return (
    <input
      className="input"
      type={field.kind === 'date' ? 'date' : field.kind === 'number' ? 'number' : 'text'}
      value={String(value ?? '')}
      placeholder={field.placeholder || `请输入${field.label}`}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

export function EhallApplyPage({
  service,
  detail,
  onBack
}: {
  service: EhallService
  detail?: EhallServiceDetail
  onBack: () => void
}) {
  const [schema, setSchema] = useState<EhallFormSchema | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [values, setValues] = useState<Record<string, FieldValue>>({})
  const [files, setFiles] = useState<Record<string, File[]>>({})
  const [stage, setStage] = useState<'edit' | 'review' | 'success' | 'failure'>('edit')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<EhallSubmitResult | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError('')
    if (!detail?.applyUrl) {
      setLoading(false)
      setLoadError('这个服务还没有可用的办理表单')
      return
    }
    void window.mozhou.getEhallFormSchema(service.id, detail.applyUrl)
      .then((next) => {
        if (!alive) return
        setSchema(next)
        const initial: Record<string, FieldValue> = {}
        for (const field of next.fields) initial[field.key] = defaultFor(field)
        setValues(initial)
      })
      .catch((reason) => {
        if (alive) setLoadError(reason instanceof Error ? reason.message : String(reason))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [detail?.applyUrl, service.id])

  const missing = useMemo(() => {
    if (!schema) return []
    return schema.fields
      .filter((field) => {
        if (!field.required) return false
        if (field.kind === 'file') return !(files[field.key]?.length)
        const value = values[field.key]
        return Array.isArray(value) ? value.length === 0 : !String(value ?? '').trim()
      })
      .map((field) => field.label || field.key)
  }, [files, schema, values])

  const materialCount = (detail?.materials.length ?? 0) + 0

  const goReview = () => {
    setError('')
    if (missing.length) {
      setError(`还有 ${missing.length} 项必填未完成：${missing.slice(0, 3).join('、')}${missing.length > 3 ? '…' : ''}`)
      return
    }
    setStage('review')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const submit = async () => {
    if (!schema || !detail?.applyUrl) return
    setSubmitting(true)
    setError('')
    try {
      const payloadFiles: Record<string, EhallSubmitFile[]> = {}
      for (const [key, list] of Object.entries(files)) {
        if (!list.length) continue
        payloadFiles[key] = await Promise.all(list.map(fileToBase64))
      }
      const output = await window.mozhou.submitEhallForm({
        serviceId: service.id,
        serviceTitle: service.title,
        formUrl: schema.formUrl,
        values: values as Record<string, string | string[]>,
        files: payloadFiles
      })
      setResult(output)
      setStage(output.ok ? 'success' : 'failure')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setStage('failure')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="apply-page">
        <div className="detail-backbar">
          <button className="back-btn" onClick={onBack}><AppIcon name="chevron-left" />返回服务详情</button>
          <span className="detail-breadcrumb">办事大厅 <span>/</span> 在线办理</span>
        </div>
        <div className="apply-loading">
          <div className="boot-spinner" />
          <div>正在读取学校表单字段…</div>
        </div>
      </div>
    )
  }

  if (loadError || !schema) {
    return (
      <div className="apply-page">
        <div className="detail-backbar">
          <button className="back-btn" onClick={onBack}><AppIcon name="chevron-left" />返回服务详情</button>
          <span className="detail-breadcrumb">办事大厅 <span>/</span> 在线办理</span>
        </div>
        <div className="apply-error-card">
          <div className="handoff-icon"><AppIcon name="alert" /></div>
          <h2>表单没有加载出来</h2>
          <p>{loadError || '学校表单暂时不可用'}</p>
          <button className="btn btn-jade" onClick={() => window.location.reload()}>重新加载</button>
        </div>
      </div>
    )
  }

  if (stage === 'success') {
    return (
      <div className="apply-page">
        <div className="detail-backbar">
          <button className="back-btn" onClick={onBack}><AppIcon name="chevron-left" />返回服务详情</button>
          <span className="detail-breadcrumb">办事大厅 <span>/</span> 提交成功</span>
        </div>
        <div className="apply-success-card">
          <div className="apply-success-mark"><AppIcon name="check" /></div>
          <div className="eyebrow">SUBMITTED · SCHOOL SERVICE HALL</div>
          <h1>已提交到学校办事大厅</h1>
          <p>{result?.message || '提交成功'}</p>
          {result?.receiptId ? <div className="apply-receipt">流水号 <strong>{result.receiptId}</strong></div> : null}
          <div className="apply-success-actions">
            <button className="btn btn-jade" onClick={onBack}>返回服务详情</button>
            <button className="btn btn-ghost" onClick={() => setStage('edit')}>再填一份</button>
          </div>
        </div>
      </div>
    )
  }

  if (stage === 'failure') {
    return (
      <div className="apply-page">
        <div className="detail-backbar">
          <button className="back-btn" onClick={onBack}><AppIcon name="chevron-left" />返回服务详情</button>
          <span className="detail-breadcrumb">办事大厅 <span>/</span> 提交结果</span>
        </div>
        <div className="apply-error-card">
          <div className="handoff-icon"><AppIcon name="alert" /></div>
          <h2>{result?.status === 'unknown' ? '提交结果未确认' : '提交没有完成'}</h2>
          <p>{error || result?.message || '学校表单没有返回可识别的结果'}</p>
          <div className="apply-success-actions">
            <button className="btn btn-jade" onClick={() => setStage('edit')}>返回修改</button>
            <button className="btn btn-ghost" onClick={onBack}>返回服务详情</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="apply-page">
      <div className="detail-backbar">
        <button className="back-btn" onClick={onBack}><AppIcon name="chevron-left" />返回服务详情</button>
        <span className="detail-breadcrumb">办事大厅 <span>/</span> {service.title}</span>
        <span className="pill jade detail-native-pill">原生表单</span>
      </div>

      <header className="apply-hero">
        <div>
          <div className="eyebrow">ONLINE SERVICE HALL · APPLICATION</div>
          <h1 className="page-title">{service.title}</h1>
          <p className="detail-hero-sub">表单直接提交到学校办事大厅，提交前会先核对。</p>
        </div>
        <div className="apply-hero-chips">
          <span className="pill jade">{detail?.meta['服务对象'] || service.audience || '校园服务'}</span>
          <span className="pill">{detail?.meta['办理地点'] || '线上办理'}</span>
          {materialCount ? <span className="pill gold">{materialCount} 项材料</span> : null}
        </div>
      </header>

      <div className="apply-layout">
        <div className="apply-main">
          {stage === 'review' ? (
            <section className="apply-card">
              <div className="detail-card-head">
                <span className="detail-card-kicker">核对信息</span>
                <span className="detail-card-rule" />
              </div>
              <div className="apply-review-grid">
                {schema.fields.map((field) => (
                  <div className="apply-review-row" key={field.key}>
                    <span>{field.label}</span>
                    <strong>{field.kind === 'file'
                      ? (files[field.key]?.map((file) => file.name).join('、') || '未选择附件')
                      : fieldText(values[field.key], field)}</strong>
                  </div>
                ))}
              </div>
              <div className="apply-review-note">确认无误后点击提交；提交后由学校办事大厅继续审批流程。</div>
            </section>
          ) : (
            <>
              <section className="apply-card">
                <div className="detail-card-head">
                  <span className="detail-card-kicker">填写表单</span>
                  <span className="detail-card-rule" />
                  <span className="pill">{schema.fields.length} 个字段</span>
                </div>
                <div className="apply-grid">
                  {schema.fields.map((field) => (
                    <div className={`apply-field ${field.kind === 'textarea' || field.kind === 'file' ? 'wide' : ''}`} key={field.key}>
                      <label className="apply-label">
                        {field.label || field.key}
                        {field.required ? <span className="field-required">*</span> : null}
                      </label>
                      <FieldControl
                        field={field}
                        value={values[field.key]}
                        files={files[field.key] ?? []}
                        onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
                        onFiles={(next) => setFiles((current) => ({ ...current, [field.key]: next }))}
                      />
                      {field.help ? <div className="apply-help">{field.help}</div> : null}
                    </div>
                  ))}
                </div>
              </section>
              {error ? <div className="apply-inline-error">{error}</div> : null}
            </>
          )}
        </div>

        <aside className="apply-side">
          <section className="detail-side-card apply-side-card">
            <div className="detail-side-title">办理摘要</div>
            <div className="apply-side-row"><span>责任部门</span><strong>{service.department}</strong></div>
            <div className="apply-side-row"><span>服务主题</span><strong>{detail?.meta['服务主题'] || service.category || '校园服务'}</strong></div>
            <div className="apply-side-row"><span>办理方式</span><strong>应用内直接提交</strong></div>
            <div className="apply-side-row"><span>字段数</span><strong>{schema.fields.length} 项</strong></div>
            <div className="apply-side-row"><span>当前状态</span><strong className="jade-text">草稿</strong></div>
          </section>
          <section className="detail-side-card apply-side-note">
            <div className="detail-side-title">说明</div>
            <p>表单字段来自学校办事大厅的真实表单。墨舟只负责填写和提交，不修改字段规则，不伪造提交结果。</p>
          </section>
        </aside>
      </div>

      <div className="apply-footer">
        <div className="apply-footer-status">
          {missing.length ? `${missing.length} 项必填未完成` : '按学校表单填写后提交'}
        </div>
        <div className="apply-footer-actions">
          {stage === 'review' ? (
            <>
              <button className="btn btn-ghost" onClick={() => setStage('edit')}>返回修改</button>
              <button className="btn btn-jade" disabled={submitting} onClick={() => void submit()}>
                <AppIcon name="check" />{submitting ? '正在提交…' : '提交到学校'}
              </button>
            </>
          ) : (
            <button className="btn btn-jade" onClick={goReview}>
              <AppIcon name="check" />核对信息
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
