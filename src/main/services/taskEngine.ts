import type { AssignmentTask, LmsSyncResult, ReviewPass } from '../../shared/types'
import { DraftService } from './draft'
import { LmsService } from './lms'
import { Notifier } from './notifier'
import { Store } from './database'
import { isApprovable, pickApprovable, pickAutoSubmittable } from './autoSubmit'

/**
 * TaskEngine owns only observable state transitions. It never invents review
 * results or marks an assignment as reviewed without real review material.
 */
export class TaskEngine {
  private timer: NodeJS.Timeout | null = null
  private lastSync = 0
  private busy = false
  private readonly drafts: DraftService

  constructor(
    private readonly store: Store,
    private readonly lms: LmsService,
    private readonly notifier: Notifier,
    private readonly getSettings: () => import('../../shared/types').AppSettings = () => store.getSettings()
  ) {
    this.drafts = new DraftService(getSettings)
  }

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
      if (settings.autoDraft) await this.autoDraftPass()
      if (settings.autoSubmitAfterConfirm) await this.autoSubmitPass()
    } finally {
      this.busy = false
    }
  }

  /** 自动草稿：只处理 cooling 冷却已过、还没有草稿的任务，一天最多生成 20 份，避免失控刷模型。 */
  private async autoDraftPass(): Promise<void> {
    const pending = this.store
      .listTasks()
      .filter((task) => task.status === 'collecting' && !task.draft)
      .slice(0, 20)
    for (const task of pending) {
      const done = await this.draftTask(task.id).catch(() => null)
      if (!done) continue
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
  }

  /** 自动提交：只处理用户已确认（approved）、三审全过、冷却已过的任务，沿现有 submit 通道走，提交后自动复核。 */
  private async autoSubmitPass(): Promise<void> {
    const settings = this.store.getSettings()
    const candidates = pickAutoSubmittable(this.store.listTasks(), settings, Date.now())
    for (const task of candidates) {
      // submit 内部会调 lms.submitText，成功后回执复核，失败/不确定记 unknown。
      await this.submit(task.id).catch(() => null)
      await new Promise((resolve) => setTimeout(resolve, 1000))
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

  /**
   * 一键/批量确认：只处理 awaiting-review 且三审全过的任务。
   * 用 pickApprovable 做硬过滤，任何一个不满足条件的任务都不会被批量塞进 approved。
   */
  approveAll(): { approved: AssignmentTask[]; skipped: number } {
    const candidates = pickApprovable(this.store.listTasks())
    const approved: AssignmentTask[] = []
    for (const task of candidates) {
      if (!isApprovable(task)) continue
      this.store.updateTaskStatus(task.id, 'approved', '用户一键确认，进入提交流程')
      this.store.audit('task.approve', task.id, `批量确认提交：${task.title}`)
      const next = this.store.listTasks().find((item) => item.id === task.id)
      if (next) approved.push(next)
    }
    const skipped = this.store.listTasks().filter((task) => task.status === 'awaiting-review').length
    if (approved.length) {
      this.notifier.notify('墨舟 · 批量确认', `已确认 ${approved.length} 项作业，进入提交队列`, 'assignment', 'lms')
    }
    return { approved, skipped }
  }

  /** 生成草稿并跑三审三校。全过才进 awaiting-review，否则留在 drafting 等人改。 */
  async draftTask(id: string): Promise<AssignmentTask | null> {
    const task = this.store.listTasks().find((item) => item.id === id)
    if (!task) return null
    if (['submitted', 'submitting'].includes(task.status)) return task
    this.store.updateTaskStatus(id, 'drafting', '正在生成草稿')
    try {
      const { draft, passes } = await this.drafts.generate(task)
      const allPassed = passes.every((pass) => pass.status === 'passed')
      this.store.updateTaskPayload(id, { draft })
      this.store.upsertTask({
        ...task,
        status: allPassed ? 'awaiting-review' : 'drafting',
        reviewPasses: passes,
        needsUser: !allPassed,
        note: allPassed ? '草稿通过三审三校，等你确认' : '草稿未过审，需你修改后再审',
        draft
      })
      this.store.audit('task.draft', id, `${draft.origin} 草稿 ${draft.content.length} 字，审校 ${passes.filter((p) => p.status === 'passed').length}/3 通过`)
      if (allPassed) {
        this.notifier.notify('墨舟 · 草稿就绪', `${task.title} 已通过三审三校，等你确认`, 'assignment', 'lms')
      }
      return this.store.listTasks().find((item) => item.id === id) ?? null
    } catch (error) {
      this.store.updateTaskStatus(id, 'failed', `草稿生成失败：${error instanceof Error ? error.message : String(error)}`)
      return this.store.listTasks().find((item) => item.id === id) ?? null
    }
  }

  /** 用户改完草稿后重跑审校。 */
  saveDraft(id: string, content: string): AssignmentTask | null {
    const task = this.store.listTasks().find((item) => item.id === id)
    if (!task) return null
    if (['submitted', 'submitting'].includes(task.status)) return task
    const { draft, passes } = this.drafts.reviewEdited(task, content)
    const allPassed = passes.every((pass) => pass.status === 'passed')
    this.store.upsertTask({
      ...task,
      status: allPassed ? 'awaiting-review' : 'drafting',
      reviewPasses: passes,
      needsUser: !allPassed,
      note: allPassed ? '修改后通过三审三校，等你确认' : '仍有审校项未通过',
      draft
    })
    this.store.audit('task.draft.edit', id, `人工修改第 ${draft.edits} 次，审校 ${passes.filter((p) => p.status === 'passed').length}/3`)
    return this.store.listTasks().find((item) => item.id === id) ?? null
  }

  /**
   * 提交。三档：接口通道成功才算 submitted；接口未配置则开人工窗口并记 unknown；
   * 接口失败记 failed。任何一档都不写假回执。
   */
  async submit(id: string): Promise<AssignmentTask | null> {
    const task = this.store.listTasks().find((item) => item.id === id)
    if (!task) return null
    if (task.status !== 'approved' && task.status !== 'awaiting-review') return task
    const content = task.draft?.content?.trim()
    if (!content) {
      this.store.updateTaskStatus(id, 'failed', '没有草稿正文，不能提交')
      return this.store.listTasks().find((item) => item.id === id) ?? null
    }
    const attemptedAt = new Date().toISOString()
    this.store.updateTaskStatus(id, 'submitting', '正在提交')
    this.store.updateTaskPayload(id, {
      submission: { status: 'submitting', message: '正在提交', attemptedAt }
    })
    const result = await this.lms
      .submitText(task, content)
      .catch((error: unknown) => ({
        status: 'failed' as const,
        message: `提交异常：${error instanceof Error ? error.message : String(error)}`
      }))

    if (result.status === 'succeeded') {
      const next = {
        ...task,
        status: 'submitted' as const,
        note: result.message,
        submission: {
          status: 'succeeded' as const,
          receiptId: result.receiptId,
          message: result.message,
          attemptedAt,
          channel: 'lms-api'
        }
      }
      this.store.upsertTask(next)
      this.store.audit('task.submit', id, `接口提交成功 回执=${result.receiptId ?? '无'}`)
      this.notifier.notify('墨舟 · 已提交', `${task.courseName} · ${task.title} 已提交`, 'assignment', 'lms')
      return next
    }

    if (result.status === 'unsupported') {
      const opened = await this.lms.openDraftWindow(task, content).catch(() => ({ filled: false, message: '打开窗口失败' }))
      const message = `${result.message}。${opened.message}`
      const next = {
        ...task,
        status: 'submitting' as const,
        note: message,
        needsUser: true,
        submission: {
          status: 'unknown' as const,
          message,
          attemptedAt,
          channel: opened.filled ? 'manual-window-filled' : 'manual-window'
        }
      }
      this.store.upsertTask(next)
      this.store.audit('task.submit.manual', id, message)
      this.notifier.notify('墨舟 · 等你提交', message, 'assignment', 'lms')
      return next
    }

    const next = {
      ...task,
      status: 'failed' as const,
      note: result.message,
      submission: {
        status: 'failed' as const,
        message: result.message,
        attemptedAt,
        channel: 'lms-api'
      }
    }
    this.store.upsertTask(next)
    this.store.audit('task.submit.failed', id, result.message)
    return next
  }

  /** 读某个任务的审校明细，给详情页用。 */
  reviewDetail(id: string): { task: AssignmentTask; passes: ReviewPass[] } | null {
    const task = this.store.listTasks().find((item) => item.id === id)
    if (!task) return null
    return { task, passes: task.reviewPasses ?? [] }
  }

  skip(id: string): AssignmentTask | null {
    const task = this.store.listTasks().find((item) => item.id === id)
    if (!task) return null
    this.store.updateTaskStatus(id, 'skipped', '用户选择跳过')
    this.store.audit('task.skip', id, `用户跳过：${task.title}`)
    return this.store.listTasks().find((item) => item.id === id) ?? null
  }
}
