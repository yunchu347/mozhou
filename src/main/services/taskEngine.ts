import type { AssignmentTask, LmsSyncResult } from '../../shared/types'
import { LmsService } from './lms'
import { Notifier } from './notifier'
import { Store } from './database'

/**
 * TaskEngine owns only observable state transitions. It never invents review
 * results or marks an assignment as reviewed without real review material.
 */
export class TaskEngine {
  private timer: NodeJS.Timeout | null = null
  private lastSync = 0
  private busy = false

  constructor(
    private readonly store: Store,
    private readonly lms: LmsService,
    private readonly notifier: Notifier
  ) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), 30_000)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const settings = this.store.getSettings()
      if (settings.autoDetect && Date.now() - this.lastSync >= settings.detectIntervalSec * 1000) {
        this.lastSync = Date.now()
        const result = await this.lms.sync().catch(() => null)
        if (result?.authenticated) this.applySync(result)
      }
      this.advanceCooldowns(settings.processingDelaySec)
    } finally {
      this.busy = false
    }
  }

  /** Persist a sync result and retire tasks that no longer exist in LMS. */
  applySync(result: LmsSyncResult): void {
    const existingCount = this.store.listTasks().length
    const known = new Set(this.store.listTasks().map((task) => task.id))
    for (const task of result.tasks) this.store.upsertTask(task)
    const fresh = result.tasks.filter((task) => !known.has(task.id))
    if (existingCount > 0 && fresh.length) {
      const first = fresh[0]
      const title = fresh.length === 1 ? first.title : `${fresh.length} 项新任务`
      const body = fresh.length === 1
        ? `${first.courseName} · 截止 ${first.dueAt ? new Date(first.dueAt).toLocaleString('zh-CN') : '未设置'}`
        : `已发现 ${fresh.length} 项新的 LMS 任务，打开学习页查看截止时间。`
      this.notifier.notify('墨舟 · 新任务', body, 'assignment', 'lms')
      if (fresh.length === 1) this.store.audit('task.detected', first.id, title)
    }
    this.reconcile(result.seenTaskIds)
  }

  reconcile(seenTaskIds: string[]): void {
    const seen = new Set(seenTaskIds)
    const active = this.store.listTasks().filter((task) =>
      !['submitted', 'skipped', 'expired', 'failed'].includes(task.status)
    )
    for (const task of active) {
      if (seen.has(task.id)) continue
      const dueInFuture = Boolean(task.dueAt && Date.parse(task.dueAt) > Date.now())
      const nextStatus = task.status === 'approved' || dueInFuture ? 'submitted' : 'expired'
      this.store.updateTaskStatus(
        task.id,
        nextStatus,
        nextStatus === 'submitted'
          ? 'LMS 待办中已不可见，按已提交归档'
          : 'LMS 中已不可见且已过截止时间，已自动归档'
      )
    }
  }

  private advanceCooldowns(delaySec: number): void {
    const now = Date.now()
    for (const task of this.store.listTasks()) {
      if (task.status === 'detected') {
        const detected = Date.parse(task.detectedAt)
        const readyAt = detected + delaySec * 1000
        if (Number.isFinite(detected) && now >= readyAt) {
          this.store.updateTaskStatus(task.id, 'collecting', '冷却结束，等待你打开 LMS 查看要求')
        } else if (Number.isFinite(detected) && delaySec > 0) {
          this.store.updateTaskStatus(task.id, 'cooling', '发布后冷却中，暂不处理')
        }
      }
      if (task.status === 'cooling') {
        const detected = Date.parse(task.detectedAt)
        const readyAt = detected + delaySec * 1000
        if (Number.isFinite(detected) && now >= readyAt) {
          this.store.updateTaskStatus(task.id, 'collecting', '冷却结束，等待你打开 LMS 查看要求')
        }
      }
    }
  }

  approve(id: string): AssignmentTask | null {
    const task = this.store.listTasks().find((item) => item.id === id)
    if (!task) return null
    if (task.status !== 'awaiting-review') {
      this.store.audit('task.approve.rejected', id, `任务当前状态为 ${task.status}，不能确认提交`)
      return task
    }
    this.store.updateTaskStatus(id, 'approved', '用户已在墨舟中确认，进入提交流程')
    this.store.audit('task.approve', id, `用户确认提交：${task.title}`)
    this.notifier.notify('墨舟 · 已确认', `${task.courseName} · ${task.title} 已进入提交队列`, 'assignment')
    return this.store.listTasks().find((item) => item.id === id) ?? null
  }

  skip(id: string): AssignmentTask | null {
    const task = this.store.listTasks().find((item) => item.id === id)
    if (!task) return null
    this.store.updateTaskStatus(id, 'skipped', '用户选择跳过')
    this.store.audit('task.skip', id, `用户跳过：${task.title}`)
    return this.store.listTasks().find((item) => item.id === id) ?? null
  }
}
