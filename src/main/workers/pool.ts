import { availableParallelism, cpus } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { MessageSyncCursor } from '../../shared/messaging'
import type { BridgeSnapshot } from '../services/bridges/types'
import type { WorkerStats } from '../../shared/hardware'

export interface QqChatKey {
  kind: 'group' | 'private'
  id: string
}

export type MessageWorkerTask =
  | {
      kind: 'parse-qq-local-shard'
      dbPath: string
      chats: QqChatKey[]
      cursors: MessageSyncCursor[]
      initialLimit: number
    }

export interface MessageWorkerResult {
  snapshot: BridgeSnapshot
  cursors: MessageSyncCursor[]
}

interface Pending {
  id: number
  task: MessageWorkerTask
  resolve: (value: MessageWorkerResult) => void
  reject: (reason: Error) => void
}

/**
 * A small fixed-size worker pool built on Node's worker_threads.
 *
 * Piscina is intentionally not used: its internal worker.js cannot survive
 * electron-builder asar packing without shipping the whole package. A local
 * pool keeps the worker entry point explicit and easy to unpack.
 */
export class MessageWorkerPool {
  private readonly maxThreads: number
  private readonly workers: Worker[] = []
  private readonly idle: Worker[] = []
  private readonly idleTimers = new Map<Worker, NodeJS.Timeout>()
  private readonly busy = new Map<Worker, Pending>()
  private readonly queue: Pending[] = []
  private nextId = 1
  private totalCompleted = 0
  private peakActive = 0
  private lastDuration = 0
  private lastBatchMs = 0
  private lastTask = ''

  constructor(threads = 0) {
    const logical = availableParallelism?.() ?? cpus().length
    // Benchmark on this 18-core Ultra 7: 12 workers is the fastest warm batch
    // (23ms vs 26ms at 16); the extra workers add page-cache churn. The hard
    // ceiling stays 16 for large indexes or an explicit setting.
    this.maxThreads = threads > 0
      ? Math.min(16, Math.max(1, Math.round(threads)))
      : Math.min(16, Math.max(4, logical - 6))
  }

  /** Create the pool ahead of the first sync so worker startup is not on the critical path. */
  prewarm(count = this.maxThreads): void {
    const target = Math.min(this.maxThreads, Math.max(1, count))
    while (this.workers.length < target) {
      const worker = this.ensureWorker()
      this.idle.push(worker)
      this.armIdleTimer(worker)
    }
  }

  private armIdleTimer(worker: Worker): void {
    this.clearIdleTimer(worker)
    const timer = setTimeout(() => this.retireIdle(worker), 5 * 60_000)
    timer.unref()
    this.idleTimers.set(worker, timer)
  }

  private clearIdleTimer(worker: Worker): void {
    const timer = this.idleTimers.get(worker)
    if (timer) clearTimeout(timer)
    this.idleTimers.delete(worker)
  }

  private retireIdle(worker: Worker): void {
    this.clearIdleTimer(worker)
    const idleIndex = this.idle.indexOf(worker)
    if (idleIndex < 0) return
    this.idle.splice(idleIndex, 1)
    const index = this.workers.indexOf(worker)
    if (index >= 0) this.workers.splice(index, 1)
    void worker.terminate().catch(() => undefined)
  }

  private workerPath(): string {
    const bundled = join(__dirname, 'messageWorker.js')
    // electron-builder unpacks this entry; worker_threads cannot always read a
    // script from inside app.asar on older Electron versions.
    const unpacked = bundled.replace('app.asar', 'app.asar.unpacked')
    return unpacked !== bundled && require('node:fs').existsSync(unpacked) ? unpacked : bundled
  }

  private ensureWorker(): Worker {
    const worker = new Worker(this.workerPath(), { name: 'mozhou-message-worker' })
    worker.on('message', (payload: { id: number; result?: MessageWorkerResult; error?: string }) => {
      const pending = this.busy.get(worker)
      if (!pending || pending.id !== payload.id) return
      this.busy.delete(worker)
      this.idle.push(worker)
      this.armIdleTimer(worker)
      if (payload.error) pending.reject(new Error(payload.error))
      else if (payload.result) pending.resolve(payload.result)
      else pending.reject(new Error('消息工作线程返回空结果'))
      this.drain()
    })
    const fail = (error: Error): void => {
      const pending = this.busy.get(worker)
      this.busy.delete(worker)
      this.clearIdleTimer(worker)
      const index = this.workers.indexOf(worker)
      if (index >= 0) this.workers.splice(index, 1)
      const idleIndex = this.idle.indexOf(worker)
      if (idleIndex >= 0) this.idle.splice(idleIndex, 1)
      if (pending) pending.reject(error)
      void worker.terminate().catch(() => undefined)
    }
    worker.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))))
    worker.on('exit', (code) => {
      this.clearIdleTimer(worker)
      if (code !== 0) fail(new Error(`消息工作线程退出：${code}`))
      else {
        const index = this.workers.indexOf(worker)
        if (index >= 0) this.workers.splice(index, 1)
        const idleIndex = this.idle.indexOf(worker)
        if (idleIndex >= 0) this.idle.splice(idleIndex, 1)
      }
    })
    this.workers.push(worker)
    return worker
  }

  private drain(): void {
    while (this.queue.length) {
      let worker = this.idle.pop()
      if (worker) {
        this.clearIdleTimer(worker)
      } else {
        if (this.workers.length >= this.maxThreads) return
        worker = this.ensureWorker()
      }
      const pending = this.queue.shift()
      if (!pending) return
      this.busy.set(worker, pending)
      this.peakActive = Math.max(this.peakActive, this.busy.size)
      worker.postMessage({ id: pending.id, task: pending.task })
    }
  }

  private runTask(task: MessageWorkerTask): Promise<MessageWorkerResult> {
    const started = Date.now()
    this.lastTask = task.kind
    return new Promise<MessageWorkerResult>((resolve, reject) => {
      this.queue.push({
        id: this.nextId++,
        task,
        resolve: (value) => {
          this.totalCompleted += 1
          this.lastDuration = Date.now() - started
          resolve(value)
        },
        reject
      })
      this.drain()
    })
  }

  /**
   * One task per conversation, not one fixed slice per worker. A 62-chat index
   * becomes 62 small queue items and the 16 workers steal work as they finish,
   * so a heavy conversation cannot leave the other cores idle.
   */
  async parseQqLocal(
    dbPath: string,
    chats: QqChatKey[],
    cursors: MessageSyncCursor[],
    initialLimit = 160
  ): Promise<MessageWorkerResult> {
    const batchStarted = Date.now()
    if (!chats.length) {
      return {
        snapshot: {
          connection: 'connected',
          online: true,
          message: 'QQ 本地索引没有可解析的会话',
          threads: [],
          messages: []
        },
        cursors
      }
    }

    const cursorByThread = new Map(cursors.map((cursor) => [cursor.threadId, cursor]))
    const tasks = chats.map((chat) => {
      const cursor = cursorByThread.get(`qq:${chat.kind}:${chat.id}`)
      return this.runTask({
        kind: 'parse-qq-local-shard',
        dbPath,
        chats: [chat],
        cursors: cursor ? [cursor] : [],
        initialLimit
      })
    })
    const results = await Promise.all(tasks)

    const threads: BridgeSnapshot['threads'] = []
    const messages: BridgeSnapshot['messages'] = []
    const nextCursors: MessageSyncCursor[] = []
    for (const result of results) {
      threads.push(...result.snapshot.threads)
      messages.push(...result.snapshot.messages)
      nextCursors.push(...result.cursors)
    }
    threads.sort((left, right) => right.lastMessageAt.localeCompare(left.lastMessageAt))
    messages.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    this.lastBatchMs = Date.now() - batchStarted
    const workersUsed = Math.min(this.maxThreads, chats.length)
    return {
      snapshot: {
        connection: 'connected',
        online: true,
        message: `已连接 QQ NT 本地索引，共 ${threads.length} 个会话（${workersUsed} 个工作线程并行解析）`,
        threads,
        messages
      },
      cursors: nextCursors
    }
  }

  stats(): WorkerStats {
    return {
      threads: this.maxThreads,
      queued: this.queue.length,
      completed: this.totalCompleted,
      active: this.busy.size,
      peakActive: this.peakActive,
      durationMs: this.lastDuration,
      lastBatchMs: this.lastBatchMs,
      lastTask: this.lastTask || undefined
    }
  }

  async destroy(): Promise<void> {
    const error = new Error('消息工作线程池已关闭')
    for (const pending of this.queue.splice(0)) pending.reject(error)
    for (const pending of this.busy.values()) pending.reject(error)
    this.busy.clear()
    for (const timer of this.idleTimers.values()) clearTimeout(timer)
    this.idleTimers.clear()
    await Promise.all(this.workers.map((worker) => worker.terminate().catch(() => undefined)))
    this.workers.length = 0
    this.idle.length = 0
  }
}
