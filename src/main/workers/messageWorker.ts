import { createRequire } from 'node:module'
import { existsSync, statSync } from 'node:fs'
import { parentPort } from 'node:worker_threads'
import type { MessageSyncCursor } from '../../shared/messaging'
import type { BridgeSnapshot } from '../services/bridges/types'
import {
  buildMessage,
  buildThread,
  firstText,
  isUrgentText,
  toIso
} from '../services/bridges/helpers'
import type { MessageWorkerResult, MessageWorkerTask } from './pool'

const require = createRequire(__filename)
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => {
    prepare(sql: string): {
      all(...args: unknown[]): unknown[]
      get(...args: unknown[]): unknown
    }
    exec(sql: string): void
    close(): void
  }
}

function segmentKind(segKinds: string, text: string): 'text' | 'image' | 'file' | 'audio' | 'video' | 'link' | 'system' | 'other' {
  const kinds = segKinds.split(',').map((item) => item.trim()).filter(Boolean)
  if (kinds.includes('2')) return 'image'
  if (kinds.includes('3')) return 'file'
  if (kinds.includes('4')) return 'audio'
  if (kinds.includes('5')) return 'video'
  if (kinds.includes('10')) return 'link'
  if (kinds.includes('8') && !text) return 'system'
  if (kinds.includes('1') || text) return 'text'
  return 'other'
}

function asNumber(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function parseQqLocal(task: Extract<MessageWorkerTask, { kind: 'parse-qq-local-shard' }>): MessageWorkerResult {
  if (!existsSync(task.dbPath)) throw new Error(`QQ 本地索引不存在：${task.dbPath}`)
  const stat = statSync(task.dbPath)
  if (!stat.isFile() || stat.size < 1024) throw new Error('QQ 本地索引文件不完整')
  if (!task.chats.length) {
    return {
      snapshot: { connection: 'connected', online: true, message: '空分片', threads: [], messages: [] },
      cursors: []
    }
  }

  const cursors = new Map(task.cursors.map((cursor) => [cursor.threadId, cursor]))
  const threads: BridgeSnapshot['threads'] = []
  const messages: BridgeSnapshot['messages'] = []
  const nextCursors: MessageSyncCursor[] = []
  const db = new DatabaseSync(task.dbPath, { readOnly: true })
  db.exec('PRAGMA mmap_size=268435456; PRAGMA cache_size=-32768; PRAGMA temp_store=MEMORY;')

  try {
    // One indexed lookup per chat uses idx_chat_ts(chat_kind, chat_id, ts);
    // the old OR/IN form forced every shard to scan the whole 80k-row table.
    const latestStatement = db.prepare(
      `SELECT m.chat_kind, m.chat_id, m.id AS local_id, CAST(m.msg_id AS TEXT) AS external_id,
              m.ts, m.text, m.sender_name, m.is_out, c.name
       FROM messages m
       LEFT JOIN chats c ON c.chat_kind = m.chat_kind AND c.chat_id = m.chat_id
       WHERE m.chat_kind = ? AND m.chat_id = ? AND m.ts > 0
         AND (m.text IS NOT NULL OR m.msg_id IS NOT NULL)
       ORDER BY m.ts DESC, m.id DESC
       LIMIT 1`
    )
    const incrementalStatement = db.prepare(
      `SELECT id AS local_id, CAST(msg_id AS TEXT) AS external_id, ts, sender_uid, sender_qq,
              sender_name, is_out, msg_type, subtype, seg_kinds, text
       FROM messages
       WHERE chat_kind = ? AND chat_id = ? AND ts > 0
         AND (ts > ? OR (ts = ? AND id > ?))
       ORDER BY ts ASC, id ASC
       LIMIT 5000`
    )
    const initialStatement = db.prepare(
      `SELECT id AS local_id, CAST(msg_id AS TEXT) AS external_id, ts, sender_uid, sender_qq,
              sender_name, is_out, msg_type, subtype, seg_kinds, text
       FROM messages
       WHERE chat_kind = ? AND chat_id = ? AND ts > 0
       ORDER BY ts DESC, id DESC
       LIMIT ?`
    )

    for (const chat of task.chats) {
      const row = latestStatement.get(chat.kind, chat.id) as Record<string, unknown> | undefined
      if (!row) continue
      const chatKind = chat.kind
      const chatId = String(row.chat_id)
      const displayName = firstText(row.name, row.chat_id)
      const lastText = firstText(row.text, '[暂无文本]')
      const thread = buildThread({
        platform: 'qq',
        kind: chatKind,
        externalId: chatId,
        name: displayName,
        lastMessage: lastText,
        lastMessageAt: toIso(row.ts),
        bridgeId: 'qq-local-index',
        urgent: isUrgentText(lastText)
      })
      threads.push(thread)

      const cursor = cursors.get(thread.id)
      const history = cursor
        ? incrementalStatement.all(chatKind, chatId, cursor.lastTs, cursor.lastTs, cursor.lastId) as Array<Record<string, unknown>>
        : initialStatement.all(chatKind, chatId, task.initialLimit) as Array<Record<string, unknown>>

      const ordered = cursor ? history : history.reverse()
      for (const item of ordered) {
        const text = firstText(item.text, '[空消息]')
        const externalId = firstText(item.external_id, item.local_id)
        const out = Number(item.is_out) === 1
        messages.push(buildMessage({
          platform: 'qq',
          threadId: thread.id,
          externalId,
          senderId: firstText(item.sender_uid, item.sender_qq),
          senderName: out ? '我' : firstText(item.sender_name, chatKind === 'private' ? displayName : '群成员'),
          direction: out ? 'out' : 'in',
          kind: segmentKind(firstText(item.seg_kinds), text),
          text,
          createdAt: toIso(item.ts),
          rawType: `${String(item.msg_type ?? '')}/${String(item.subtype ?? '')}`
        }))
      }

      const latest = ordered[ordered.length - 1] ?? row
      nextCursors.push({
        threadId: thread.id,
        lastTs: asNumber(latest.ts),
        lastId: asNumber(latest.local_id),
        lastExternalId: firstText(latest.external_id, latest.local_id)
      })
    }
  } finally {
    db.close()
  }

  return {
    snapshot: {
      connection: 'connected',
      online: true,
      message: `已连接 QQ NT 本地索引，共 ${threads.length} 个会话`,
      threads,
      messages
    },
    cursors: nextCursors
  }
}

export default async function run(task: MessageWorkerTask): Promise<MessageWorkerResult> {
  if (task.kind === 'parse-qq-local-shard') return parseQqLocal(task)
  throw new Error(`未知的消息任务：${(task as { kind?: string }).kind ?? 'unknown'}`)
}

if (parentPort) {
  const port = parentPort
  port.on('message', (payload: { id: number; task: MessageWorkerTask }) => {
    Promise.resolve()
      .then(() => run(payload.task))
      .then((result) => port.postMessage({ id: payload.id, result }))
      .catch((error: unknown) => port.postMessage({
        id: payload.id,
        error: error instanceof Error ? error.message : String(error)
      }))
  })
}
