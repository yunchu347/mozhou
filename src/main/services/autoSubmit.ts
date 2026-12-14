import type { AppSettings, AssignmentTask } from '../../shared/types'

/**
 * 作业确认闸的自动化守卫。
 *
 * 设计底线：三审三校与人工确认是硬闸，任何自动化都只能「在已确认之后」沿着
 * 现有提交通道走，不能凭空把任务从 awaiting-review 推到 submitted。这里的函数
 * 全部是纯函数，便于脚本与单测反复断言，不必起 Electron。
 */

/** 三审三校全通过：必须有 ≥3 条审校记录且每条都是 passed。 */
export function isAllPassed(task: AssignmentTask): boolean {
  const passes = task.reviewPasses ?? []
  return passes.length >= 3 && passes.every((pass) => pass.status === 'passed')
}

/**
 * 是否允许进入「用户确认」这一步：必须是 awaiting-review 且三审全过。
 * approve / approve-all 都只认这个条件，其他状态一律拒绝。
 */
export function isApprovable(task: AssignmentTask): boolean {
  return task.status === 'awaiting-review' && isAllPassed(task)
}

/**
 * 是否允许自动提交：只有用户已经确认（status === 'approved'）且三审全过、
 * 设置里显式开启 autoSubmitAfterConfirm、并且草稿正文非空才放行。
 * confirmBeforeSubmit 必须是 true，否则一律不放行（防止有人把硬闸关掉）。
 */
export function canAutoSubmit(task: AssignmentTask, settings: AppSettings): boolean {
  if (settings.confirmBeforeSubmit !== true) return false
  if (settings.autoSubmitAfterConfirm !== true) return false
  if (task.status !== 'approved') return false
  // 附件/视频类任务需要上传文件，本版没有自动提交能力，必须走人工窗口。
  if (task.type === 'file-upload' || task.type === 'video') return false
  if (!isAllPassed(task)) return false
  const content = task.draft?.content?.trim()
  return Boolean(content && content.length > 0)
}

/**
 * 发布后冷却是否已过：以 detectedAt 起算，达到 processingDelaySec 秒才允许处理。
 * 自动流程只能处理冷却已过的任务，避免刚发布就被抢跑。
 */
export function cooldownReady(task: AssignmentTask, nowMs: number, delaySec: number): boolean {
  if (delaySec <= 0) return true
  const detected = Date.parse(task.detectedAt)
  if (!Number.isFinite(detected)) return false
  return nowMs >= detected + delaySec * 1000
}

/** 从任务列表里挑出「可以一键确认」的那批：awaiting-review 且三审全过。 */
export function pickApprovable(tasks: AssignmentTask[]): AssignmentTask[] {
  return tasks.filter(isApprovable)
}

/**
 * 从任务列表里挑出「可以自动提交」的那批：已确认 + 三审全过 + 冷却已过 +
 * 设置开启。用来给 tick 里的自动提交队列做素材。
 */
export function pickAutoSubmittable(
  tasks: AssignmentTask[],
  settings: AppSettings,
  nowMs: number
): AssignmentTask[] {
  return tasks.filter(
    (task) =>
      canAutoSubmit(task, settings) &&
      cooldownReady(task, nowMs, settings.processingDelaySec)
  )
}

/**
 * 复核结论归一：只有真实拿到 succeeded 才算 submitted；unsupported / failed /
 * 异常一律记 unknown，绝不伪造回执号或把状态写成 submitted。
 */
export type VerifyVerdict = 'submitted' | 'unknown'

export function verdictFromSubmission(
  submission: AssignmentTask['submission'] | undefined
): VerifyVerdict {
  if (submission?.status === 'succeeded' && submission.receiptId) return 'submitted'
  return 'unknown'
}
