import { useEffect, useState } from 'react'
import type { AssignmentTask, BootstrapPayload } from '../../shared/types'
import { AppIcon } from '../icons'
import { DawnState } from '../components/DawnState'

function displayCourseName(value: string): string {
  return Array.from(value).join('').replace(/\{\{[^}]+\}\}/g, '').trim() || value
}

function statusLabel(task: AssignmentTask): string {
  const map: Record<string, string> = {
    detected: '已发现',
    cooling: '冷却中',
    collecting: '待处理',
    drafting: '生成中',
    reviewing: '审校中',
    'awaiting-review': '待你确认',
    approved: '已确认',
    submitting: '提交中',
    submitted: '已提交',
    unknown: '结果未知',
    failed: '失败',
    expired: '已过期',
    skipped: '已跳过'
  }
  return map[task.status] ?? task.status
}

function isActive(task: AssignmentTask): boolean {
  return !['submitted', 'skipped', 'expired'].includes(task.status)
}

/** 附件/视频任务需要上传文件，本版没有接口提交能力，只能走人工窗口或 LMS 页面。 */
function isManualOnly(task: AssignmentTask): boolean {
  return task.type === 'file-upload' || task.type === 'video'
}

export function LmsPage({
  bootstrap,
  syncing,
  onSync,
  onOpenLms,
  onOpenTask,
  onApprove,
  onApproveAll,
  onSkip,
  onDraft,
  onSaveDraft,
  onOpenManualWindow,
  onSubmit
}: {
  bootstrap: BootstrapPayload
  syncing: boolean
  onSync: () => void
  onOpenLms: () => void
  onOpenTask: (id: string) => void
  onApprove: (id: string) => void
  onApproveAll: () => Promise<void>
  onSkip: (id: string) => void
  onDraft: (id: string) => Promise<void>
  onSaveDraft: (id: string, content: string) => Promise<void>
  onOpenManualWindow: (id: string) => Promise<void>
  onSubmit: (id: string) => Promise<void>
}) {
  const active = bootstrap.tasks.filter(isActive)
  const archived = bootstrap.tasks.filter((task) => !isActive(task))
  const awaiting = active.filter((task) => task.status === 'awaiting-review')
  // 只有三审全过的待确认任务才能被一键确认；未全过审的留在列表里等人改。
  const approvableCount = awaiting.filter(
    (task) => task.reviewPasses.length >= 3 && task.reviewPasses.every((pass) => pass.status === 'passed')
  ).length
  const [openId, setOpenId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [hint, setHint] = useState('')
  const [confirmAll, setConfirmAll] = useState(false)
  const openTask = active.find((task) => task.id === openId)
  const openStamp = String(openTask?.draft?.generatedAt ?? '') + '#' + String(openTask?.draft?.edits ?? 0)
  // 生成或审校后把最新草稿回填进编辑器，否则面板里看不到刚生成的正文。
  useEffect(() => {
    if (openTask?.draft) setText(openTask.draft.content)
  }, [openStamp])

  const openDraft = (task: AssignmentTask) => {
    setOpenId(openId === task.id ? null : task.id)
    setText(task.draft?.content ?? '')
    setHint('')
  }

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label)
    setHint('')
    try {
      await action()
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">LEARNING · TRONCLASS</div>
          <h1 className="page-title">LMS 学习</h1>
          <div className="page-subtitle">
            作业、测验与课程进度。新任务先冷却 5 分钟，再提醒你打开 LMS 查看要求；墨舟不会伪造审校结果或代替你提交。
          </div>
        </div>
        <div className="header-actions">
          {approvableCount > 0 ? (
            <button
              className="btn btn-ghost"
              disabled={Boolean(busy) || approvableCount === 0}
              onClick={() => setConfirmAll(true)}
              title="只确认三审全过的待确认作业"
            >
              <AppIcon name="check" /> 一键确认（{approvableCount}）
            </button>
          ) : null}
          <button className="btn btn-ghost" onClick={() => void onSync()} disabled={syncing}>
            <AppIcon name="sync" /> {syncing ? '同步中…' : '同步 LMS'}
          </button>
          <button className="btn btn-jade" onClick={onOpenLms}>
            <AppIcon name="book" /> 同步 LMS
          </button>
        </div>
      </div>

      <div className="dashboard-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">学习任务</div>
                <div className="card-note">真实同步 · 截止提醒 · 你确认后才归档</div>
              </div>
              <span className="pill gold">{active.length} 项进行中</span>
            </div>
            {active.length ? (
              <div className="task-list">
                {active.map((task) => (
                  <div className="task-row" key={task.id}>
                    <div className="task-main">
                      <div className="task-title">{task.title}</div>
                      <div className="task-meta">
                        <span>{displayCourseName(task.courseName)}</span>
                        <span>截止 {task.dueAt ? new Date(task.dueAt).toLocaleString('zh-CN') : '未设置'}</span>
                        <span className={`pill ${task.status === 'awaiting-review' ? 'crimson' : 'gold'}`}>{statusLabel(task)}</span>
                        {isManualOnly(task) ? <span className="pill crimson">附件/视频 · 仅人工提交</span> : null}
                      </div>
                      {task.reviewPasses.length ? (
                        <div className="review-strip">
                          {task.reviewPasses.map((pass) => (
                            <span key={pass.name} className={`review-pass ${pass.status}`}>
                              <AppIcon name="check" /> {pass.name}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <div className="task-actions">
                      <button className="btn btn-mini btn-ghost" onClick={() => openDraft(task)}>
                        {task.draft ? (openId === task.id ? '收起草稿' : '查看草稿') : '写作业'}
                      </button>
                      {task.status !== 'awaiting-review' ? (
                        <button className="btn btn-mini btn-ghost" onClick={() => onOpenTask(task.id)}>查看任务</button>
                      ) : null}
                      {task.status === 'awaiting-review' ? (
                        <>
                          {isManualOnly(task) ? (
                            <button className="btn btn-mini btn-jade" onClick={() => void onOpenManualWindow(task.id)}>
                              打开人工提交窗口
                            </button>
                          ) : (
                            <button className="btn btn-mini btn-jade" onClick={() => onApprove(task.id)}>确认并提交</button>
                          )}
                          <button className="btn btn-mini btn-ghost" onClick={() => onSkip(task.id)}>跳过</button>
                        </>
                      ) : null}
                      {task.status === 'submitting' ? (
                        <button className="btn btn-mini btn-ghost" onClick={() => void onOpenManualWindow(task.id)}>
                          打开提交窗口
                        </button>
                      ) : null}
                      {isManualOnly(task) && task.draft?.content?.trim() && !['awaiting-review', 'submitting', 'submitted'].includes(task.status) ? (
                        <button className="btn btn-mini btn-ghost" onClick={() => void onOpenManualWindow(task.id)}>
                          打开人工提交窗口
                        </button>
                      ) : null}
                    </div>
                    {openId === task.id ? (
                      <div className="draft-panel">
                        <div className="draft-head">
                          <span className="draft-label">
                            {task.draft
                              ? `草稿 · ${task.draft.origin === 'llm' ? `模型 ${task.draft.model ?? ''}` : '模板骨架'} · ${task.draft.content.length} 字${task.draft.edits ? ` · 手改 ${task.draft.edits} 次` : ''}`
                              : '还没有草稿'}
                          </span>
                          <div className="draft-actions">
                            <button
                              className="btn btn-mini btn-ghost"
                              disabled={Boolean(busy)}
                              onClick={() => void run('生成草稿', () => onDraft(task.id))}
                            >
                              <AppIcon name="arrow-clockwise" /> {busy === '生成草稿' ? '生成中…' : '生成草稿'}
                            </button>
                            <button
                              className="btn btn-mini btn-jade"
                              disabled={Boolean(busy) || !text.trim()}
                              onClick={() => void run('保存并审校', () => onSaveDraft(task.id, text))}
                            >
                              {busy === '保存并审校' ? '审校中…' : '保存并审校'}
                            </button>
                            {task.status === 'approved' ? (
                              isManualOnly(task) ? (
                                <button
                                  className="btn btn-mini btn-jade"
                                  disabled={Boolean(busy)}
                                  onClick={() => void onOpenManualWindow(task.id)}
                                >
                                  打开人工提交窗口
                                </button>
                              ) : (
                                <button
                                  className="btn btn-mini btn-jade"
                                  disabled={Boolean(busy)}
                                  onClick={() => void run('提交', () => onSubmit(task.id))}
                                >
                                  {busy === '提交' ? '提交中…' : '提交'}
                                </button>
                              )
                            ) : null}
                          </div>
                        </div>
                        {task.brief ? <div className="draft-brief">题干：{task.brief.slice(0, 400)}</div> : null}
                        {isManualOnly(task) ? (
                          <div className="draft-hint">
                            附件/视频类任务本版不自动提交：请用「打开人工提交窗口」或直接去 LMS 完成；墨舟不会替你点提交，也不会静默失败。
                          </div>
                        ) : null}
                        <textarea
                          className="draft-editor"
                          value={text}
                          onChange={(event) => setText(event.target.value)}
                          placeholder="点「生成草稿」先出一版；也可以自己在这里写。保存后会重跑三审三校。"
                          spellCheck={false}
                        />
                        {task.reviewPasses.length ? (
                          <ul className="draft-passes">
                            {task.reviewPasses.map((pass) => (
                              <li key={pass.name} className={pass.status}>
                                <strong>{pass.name}</strong>
                                <span className={`pill ${pass.status === 'passed' ? 'jade' : 'crimson'}`}>
                                  {pass.status === 'passed' ? '通过' : '未通过'}
                                </span>
                                <em>{pass.note}</em>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {task.submission ? (
                          <div className="draft-submission">
                            提交记录：{task.submission.status} · {task.submission.message}
                            {task.submission.receiptId ? ` · 回执 ${task.submission.receiptId}` : ''}
                          </div>
                        ) : null}
                        {hint ? <div className="draft-hint">{hint}</div> : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                <DawnState setId="05" index={4} cacheKey="lms-empty" />
                当前没有进行中的作业。<br />墨舟会持续检测 LMS，发现新任务后第一时间提醒你。
              </div>
            )}
          </div>

          {archived.length ? (
            <div className="card card-pad">
              <div className="card-head">
                <div>
                  <div className="card-title">已处理</div>
                  <div className="card-note">已提交、已跳过或已过期的任务</div>
                </div>
              </div>
              <div className="task-list">
                {archived.slice(0, 8).map((task) => (
                  <div className="task-row" key={task.id}>
                    <span className="pill jade">{statusLabel(task)}</span>
                    <div className="task-main">
                      <div className="task-title">{task.title}</div>
                      <div className="task-meta"><span>{displayCourseName(task.courseName)}</span></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">课程</div>
              <div className="card-note">当前学期在修课程</div>
            </div>
          </div>
          {bootstrap.courses.length ? (
            <div className="course-list">
              {bootstrap.courses.map((course) => (
                <div className="course-row" key={course.id}>
                  <div className={`course-mark ${course.color ?? ''}`}>{displayCourseName(course.name).slice(0, 1)}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="task-title">{displayCourseName(course.name)}</div>
                    <div className="task-meta">
                      <span>{course.teacher ?? course.code ?? '课程信息待同步'}</span>
                      {course.pending ? <span className="pill crimson">{course.pending} 项待办</span> : null}
                    </div>
                    <div className="progress"><span style={{ width: `${Math.max(4, Math.min(100, course.progress ?? 0))}%` }} /></div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty">
              还没有课程数据。<br />
              <button className="link-btn" onClick={onOpenLms}>先同步 LMS</button>
            </div>
          )}
        </div>
      </div>

      {confirmAll ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="batch-confirm-title">
          <div className="modal-card card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title" id="batch-confirm-title">一键确认作业</div>
                <div className="card-note">只确认三审三校全过、状态为「待你确认」的作业</div>
              </div>
            </div>
            <div className="notice">
              本次将确认 {approvableCount} 项作业。
              {awaiting.length > approvableCount
                ? `另有 ${awaiting.length - approvableCount} 项未过三审，已自动跳过，请先修改草稿再审。`
                : ''}
              确认后进入提交流程；若在设置里开启了「作业确认与自动提交」，确认过的作业会自动提交，并做回执复核。
            </div>
            <div className="modal-actions">
              <button className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => setConfirmAll(false)}>取消</button>
              <button
                className="btn btn-jade"
                disabled={Boolean(busy) || approvableCount === 0}
                onClick={() => {
                  setConfirmAll(false)
                  void run('一键确认', onApproveAll)
                }}
              >
                {busy === '一键确认' ? '确认中…' : `确认 ${approvableCount} 项`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
