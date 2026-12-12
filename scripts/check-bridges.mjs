#!/usr/bin/env node
/**
 * Bridge smoke test.
 *
 * 1) QQ local index: opens index.sqlite read-only and prints the five newest
 *    conversations with the exact SQL used by QqLocalBridge.
 * 2) WeChat JSONL: scans the configured output directory (env MOZHOU_WECHAT_DIR
 *    or the default app data path) and validates every JSON line.
 * 3) LLBot: probes get_login_info and reports whether it is reachable.
 *
 * This script never writes to the QQ data directory.
 */
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const local = process.env.LOCALAPPDATA ?? ''
const candidates = [
  process.env.MOZHOU_QQ_INDEX,
  join(local, 'dsh-qqnt-chat-export', 'work', 'index.sqlite'),
  join(process.env.APPDATA ?? '', 'dsh-qqnt-chat-export', 'work', 'index.sqlite')
].filter(Boolean)
const indexPath = candidates.find((path) => existsSync(path))

let failures = 0

if (!indexPath) {
  console.log('[skip] QQ 本地索引未找到')
} else {
  try {
    const db = new DatabaseSync(indexPath, { readOnly: true })
    const rows = db.prepare(`
      WITH ranked AS (
        SELECT m.chat_kind, m.chat_id, m.ts, m.text, m.sender_name,
               c.name, COUNT(*) OVER (PARTITION BY m.chat_kind, m.chat_id) AS total,
               ROW_NUMBER() OVER (PARTITION BY m.chat_kind, m.chat_id ORDER BY m.ts DESC) AS rn
        FROM messages m
        LEFT JOIN chats c ON c.chat_kind = m.chat_kind AND c.chat_id = m.chat_id
      )
      SELECT chat_kind, chat_id, name, ts, text, sender_name, total
      FROM ranked WHERE rn = 1 ORDER BY ts DESC LIMIT 5
    `).all()
    const counts = db.prepare('SELECT COUNT(*) AS chats FROM chats').get()
    const messageCount = db.prepare('SELECT COUNT(*) AS messages FROM messages').get()
    db.close()
    console.log(`[ok] QQ 索引 ${indexPath}`)
    console.log(`     ${counts.chats} 个会话 / ${messageCount.messages} 条消息`)
    for (const row of rows) {
      const name = row.name || row.chat_id
      const preview = String(row.text || '').replace(/\s+/g, ' ').slice(0, 36)
      console.log(`     - [${row.chat_kind}] ${name}: ${preview}`)
    }
  } catch (error) {
    failures += 1
    console.log(`[fail] QQ 索引读取失败：${error.message}`)
  }
}

const wechatCandidates = [
  process.env.MOZHOU_WECHAT_DIR,
  join(process.env.APPDATA ?? '', '墨舟', 'bridges', 'wechat', 'output'),
  join(root, '..', 'WeChatWatcher', 'output')
].filter(Boolean)
const wechatDir = wechatCandidates.find((path) => existsSync(path)) ?? wechatCandidates[0]
if (!existsSync(wechatDir)) {
  console.log(`[skip] 微信 JSONL 目录不存在：${wechatDir}`)
} else {
  const files = readdirSync(wechatDir).filter((name) => name.endsWith('.jsonl'))
  let valid = 0
  let invalid = 0
  for (const file of files) {
    for (const line of readFileSync(join(wechatDir, file), 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        JSON.parse(line)
        valid += 1
      } catch {
        invalid += 1
      }
    }
  }
  console.log(`[ok] 微信目录 ${wechatDir}：${files.length} 个文件 / ${valid} 行有效 / ${invalid} 行不完整`)
}

try {
  const response = await fetch('http://127.0.0.1:3000', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'get_login_info', params: {} }),
    signal: AbortSignal.timeout(1500)
  })
  const payload = await response.json()
  console.log(`[ok] LLBot 可达：${payload.status ?? 'unknown'} / ${payload.data?.nickname ?? payload.data?.user_id ?? 'no-login'}`)
} catch (error) {
  console.log(`[skip] LLBot 未连接：${error.message}`)
}

process.exitCode = failures ? 1 : 0
