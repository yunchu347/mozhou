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
    failed: '失败',
    expired: '已过期',
    skipped: '已跳过'
  }
  return map[task.status] ?? task.status
}

function isActive(task: AssignmentTask): boolean {
  return !['submitted', 'skipped', 'expired'].includes(task.status)
}

export function LmsPage({
  bootstrap,
  syncing,
  onSync,
  onOpenLms,
  onOpenTask,
  onApprove,
  onSkip
}: {
  bootstrap: BootstrapPayload
  syncing: boolean
  onSync: () => void
  onOpenLms: () => void
  onOpenTask: (id: string) => void
  onApprove: (id: string) => void
  onSkip: (id: string) => void
}) {
  const active = bootstrap.tasks.filter(isActive)
  const archived = bootstrap.tasks.filter((task) => !isActive(task))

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
                      {task.status !== 'awaiting-review' ? (
                        <button className="btn btn-mini btn-ghost" onClick={() => onOpenTask(task.id)}>查看任务</button>
                      ) : null}
                      {task.status === 'awaiting-review' ? (
                        <>
                          <button className="btn btn-mini btn-jade" onClick={() => onApprove(task.id)}>确认并提交</button>
                          <button className="btn btn-mini btn-ghost" onClick={() => onSkip(task.id)}>跳过</button>
                        </>
                      ) : null}
                    </div>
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
    </>
  )
}
