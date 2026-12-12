import { Worker } from 'node:worker_threads'
import { DatabaseSync } from 'node:sqlite'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

const dbPath = process.env.MOZHOU_QQ_INDEX || join(process.env.LOCALAPPDATA, 'dsh-qqnt-chat-export', 'work', 'index.sqlite')
const workerPath = resolve(process.cwd(), 'out', 'main', 'messageWorker.js')
const counts = (process.argv[2] || '1,4,8,16').split(',').map(Number).filter((n) => n > 0)

const db = new DatabaseSync(dbPath, { readOnly: true })
const chats = db.prepare('SELECT chat_kind, chat_id FROM chats').all().map((row) => ({
  kind: String(row.chat_kind) === 'group' ? 'group' : 'private',
  id: String(row.chat_id)
}))
db.close()

class PersistentPool {
  constructor(size) {
    this.size = size
    this.workers = []
    this.idle = []
    this.busy = new Map()
    this.queue = []
    this.nextId = 1
    for (let index = 0; index < size; index += 1) this.spawn()
  }

  spawn() {
    const worker = new Worker(workerPath)
    worker.on('message', (payload) => {
      const pending = this.busy.get(worker)
      if (!pending || pending.id !== payload.id) return
      this.busy.delete(worker)
      this.idle.push(worker)
      if (payload.error) pending.reject(new Error(payload.error))
      else pending.resolve(payload.result)
      this.drain()
    })
    worker.on('error', (error) => this.fail(worker, error))
    worker.on('exit', (code) => {
      if (code !== 0) this.fail(worker, new Error(`worker exit ${code}`))
    })
    this.workers.push(worker)
    this.idle.push(worker)
  }

  fail(worker, error) {
    const pending = this.busy.get(worker)
    if (pending) pending.reject(error)
    this.busy.delete(worker)
    this.workers = this.workers.filter((item) => item !== worker)
    this.idle = this.idle.filter((item) => item !== worker)
  }

  drain() {
    while (this.queue.length) {
      const worker = this.idle.pop()
      if (!worker) return
      const pending = this.queue.shift()
      if (!pending) return
      this.busy.set(worker, pending)
      worker.postMessage({ id: pending.id, task: pending.task })
    }
  }

  run(task) {
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, task, resolve, reject })
      this.drain()
    })
  }

  async close() {
    await Promise.all(this.workers.map((worker) => worker.terminate().catch(() => undefined)))
  }
}

function tasksFor() {
  return chats.map((chat) => ({
    kind: 'parse-qq-local-shard',
    dbPath,
    chats: [chat],
    cursors: [],
    initialLimit: 160
  }))
}

for (const count of counts) {
  const pool = new PersistentPool(Math.min(count, chats.length))
  const tasks = tasksFor()
  const coldStart = performance.now()
  const cold = await Promise.all(tasks.map((task) => pool.run(task)))
  const coldMs = Math.round(performance.now() - coldStart)
  const warmStart = performance.now()
  const warm = await Promise.all(tasks.map((task) => pool.run(task)))
  const warmMs = Math.round(performance.now() - warmStart)
  await pool.close()
  console.log(JSON.stringify({
    threads: count,
    chats: chats.length,
    messages: warm.reduce((sum, item) => sum + item.snapshot.messages.length, 0),
    coldMs,
    warmMs
  }))
}
