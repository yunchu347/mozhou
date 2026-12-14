#!/usr/bin/env node
/**
 * 桥接两阶段游标自检（WP3）。
 *
 * 覆盖：
 * - persist 失败（消息 INSERT 违反约束）时 cursor 不推进，事务回滚；
 * - persist 成功后才写 bridge_kv；
 * - 同一快照重复重放不重复插入消息（INSERT OR IGNORE / at-least-once）；
 * - 没有 cursorCommit 的旧桥接保持原行为；
 * - Telegram / Email / GenericJsonl 三个适配器只产出 cursorCommit，不直接写 bridge_kv。
 *
 * 直接加载 src/main/services/database.ts（Node 24 原生类型剥离）。database.ts
 * 依赖 electron 的 app.getPath，本脚本用 module.registerHooks 把 electron 换成
 * 临时目录桩，并在临时目录里建真实的 node:sqlite 数据库。
 */
import { registerHooks } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = mkdtempSync(join(tmpdir(), 'mozhou-cursor-ack-'))
process.env.MOZ_TEST_USER_DATA = dataDir
globalThis.__filename = fileURLToPath(import.meta.url)
globalThis.__dirname = root

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'electron') {
      return {
        url: 'data:text/javascript,export const app = { getPath: () => process.env.MOZ_TEST_USER_DATA || process.cwd() }',
        shortCircuit: true
      }
    }
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const url = new URL(specifier, context.parentURL)
      const file = fileURLToPath(url)
      if (!/\.(ts|js|mjs|cjs|json)$/.test(file) && existsSync(`${file}.ts`)) {
        return { url: pathToFileURL(`${file}.ts`).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  }
})

const { Store } = await import(pathToFileURL(join(root, 'src/main/services/database.ts')).href)
const { persistBridgeSnapshot } = await import(
  pathToFileURL(join(root, 'src/main/services/bridges/cursorAck.ts')).href
)

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? '[ok]' : '[fail]'} ${name}${detail ? `：${detail}` : ''}`)
  if (!ok) failures += 1
}

function read(rel) {
  const path = join(root, rel)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

function buildThread(suffix = 'c1') {
  return {
    id: `feishu:private:${suffix}`,
    platform: 'feishu',
    kind: 'private',
    externalId: suffix,
    name: `测试会话 ${suffix}`,
    avatarText: '测',
    lastMessage: 'hello',
    lastMessageAt: '2026-12-14T10:00:00.000Z',
    unreadCount: 0,
    urgent: false,
    bridgeId: 'feishu-jsonl',
    muted: false,
    pinned: false
  }
}

function buildMessage(id, threadId = 'feishu:private:c1') {
  return {
    id,
    threadId,
    platform: 'feishu',
    senderId: 'u1',
    senderName: '同学',
    direction: 'in',
    kind: 'text',
    text: 'hello',
    createdAt: '2026-12-14T10:00:00.000Z',
    urgent: false,
    rawType: 'jsonl'
  }
}

function buildSnapshot({ messages, cursorKey = 'test_cursor', cursorValue, withCursor = true }) {
  return {
    connection: 'connected',
    online: true,
    message: 'test',
    threads: [buildThread()],
    messages,
    ...(withCursor ? { cursorCommit: { key: cursorKey, value: cursorValue } } : {})
  }
}

const render = (message) => message.text

// --- 1) 桩 store：persist 抛错时绝不写 cursor ---
{
  const writes = []
  const stub = {
    applyBridgeSnapshot() {
      throw new Error('persist exploded')
    },
    setBridgeKv(key, value) {
      writes.push({ key, value })
    }
  }
  let threw = false
  try {
    persistBridgeSnapshot(
      stub,
      buildSnapshot({ messages: [buildMessage('stub-1')], cursorValue: { seq: 2 } }),
      render
    )
  } catch {
    threw = true
  }
  check('桩 store persist 抛错时异常上抛', threw)
  check('桩 store persist 抛错时 cursor 未推进', writes.length === 0, `writes=${JSON.stringify(writes)}`)
}

// --- 2) 桩 store：persist 成功后才写 cursor ---
{
  const writes = []
  const stub = {
    applyBridgeSnapshot() {
      return { inserted: 1, incoming: [{ threadId: 'feishu:private:c1', threadName: '测试会话 c1', text: 'hello' }] }
    },
    setBridgeKv(key, value) {
      writes.push({ key, value })
    }
  }
  const result = persistBridgeSnapshot(
    stub,
    buildSnapshot({ messages: [buildMessage('stub-2')], cursorValue: { seq: 7 } }),
    render
  )
  check('persist 成功返回 inserted', result.inserted === 1)
  check(
    'persist 成功后才写 cursor',
    writes.length === 1 && writes[0].key === 'test_cursor' && writes[0].value?.seq === 7,
    JSON.stringify(writes)
  )
}

// --- 3) 真 Store：失败回滚，cursor 与消息都不推进 ---
const store = new Store()
try {
  store.setBridgeKv('failure_cursor', { seq: 1 })
  const badSnapshot = {
    connection: 'connected',
    online: true,
    message: 'bad',
    threads: [buildThread('bad')],
    messages: [buildMessage('bad-1', null)],
    cursorCommit: { key: 'failure_cursor', value: { seq: 2 } }
  }
  let threw = false
  try {
    persistBridgeSnapshot(store, badSnapshot, () => {
      throw new Error('render exploded')
    })
  } catch {
    threw = true
  }
  check('真实 store：非法快照 persist 抛错', threw)
  check(
    '真实 store：persist 失败后 cursor 未推进',
    JSON.stringify(store.getBridgeKv('failure_cursor')) === JSON.stringify({ seq: 1 }),
    JSON.stringify(store.getBridgeKv('failure_cursor'))
  )
  check('真实 store：persist 失败后消息未落库', store.countChatMessages('feishu') === 0)
  check('真实 store：persist 失败后线程事务回滚', store.getMessageThread('feishu:private:bad') === null)

  // --- 4) 真 Store：成功推进 + 重复重放不重复消息 ---
  store.setBridgeKv('replay_cursor', { seq: 0 })
  const snapshot = buildSnapshot({
    messages: [buildMessage('m-1')],
    cursorKey: 'replay_cursor',
    cursorValue: { seq: 1 }
  })
  const first = persistBridgeSnapshot(store, snapshot, render)
  check('真实 store：首次 persist 插入 1 条', first.inserted === 1)
  check(
    '真实 store：消息落库后 cursor 推进',
    JSON.stringify(store.getBridgeKv('replay_cursor')) === JSON.stringify({ seq: 1 }),
    JSON.stringify(store.getBridgeKv('replay_cursor'))
  )
  check('真实 store：消息数为 1', store.countChatMessages('feishu') === 1)

  const replay = persistBridgeSnapshot(store, snapshot, render)
  check('真实 store：重复重放 inserted=0', replay.inserted === 0)
  check('真实 store：重复重放不重复插入消息', store.countChatMessages('feishu') === 1, `count=${store.countChatMessages('feishu')}`)

  // --- 5) 无 cursorCommit 的旧桥接保持原行为 ---
  store.setBridgeKv('legacy_cursor', { seq: 9 })
  const legacy = persistBridgeSnapshot(
    store,
    buildSnapshot({ messages: [buildMessage('m-2')], withCursor: false }),
    render
  )
  check('旧桥接：无 cursorCommit 仍能落消息', legacy.inserted === 1)
  check(
    '旧桥接：无 cursorCommit 不写任何独立游标',
    JSON.stringify(store.getBridgeKv('legacy_cursor')) === JSON.stringify({ seq: 9 }),
    JSON.stringify(store.getBridgeKv('legacy_cursor'))
  )
} finally {
  store.close()
}

// --- 6) 适配器静态接线：只产出 cursorCommit，不直接写 bridge_kv ---
for (const [name, rel] of [
  ['Telegram', 'src/main/services/bridges/telegram.ts'],
  ['Email', 'src/main/services/bridges/email.ts'],
  ['GenericJsonl', 'src/main/services/bridges/generic.ts']
]) {
  const source = read(rel)
  check(`${name} 产出 cursorCommit`, /cursorCommit/.test(source))
  check(`${name} 不再直接写 bridge_kv`, !/\bsetBridgeKv\s*\(/.test(source))
}

const types = read('src/main/services/bridges/types.ts')
check('BridgeSnapshot 声明 cursorCommit', /cursorCommit\?:\s*BridgeCursorCommit/.test(types))
check('types.ts 声明 BridgeCursorCommit 结构', /interface BridgeCursorCommit[\s\S]*?key:\s*string[\s\S]*?value:\s*unknown/.test(types))
const messagesSource = read('src/main/services/messages.ts')
check('MessageService.persist 走两阶段 helper', /persistBridgeSnapshot\(this\.store,\s*snapshot/.test(messagesSource))
const database = read('src/main/services/database.ts')
check('chat_messages 保留 INSERT OR IGNORE', /INSERT OR IGNORE INTO chat_messages/.test(database))

const pkg = JSON.parse(read('package.json'))
check('pnpm test 接入 check-cursor-ack', String(pkg.scripts?.test ?? '').includes('check-cursor-ack.mjs'))
const docs = read('docs/MESSAGE_BRIDGES.md')
check('文档说明两阶段游标', docs.includes('两阶段'))
check('文档说明 at-least-once', /at-least-once/.test(docs))

try {
  rmSync(dataDir, { recursive: true, force: true })
} catch {
  // 临时目录清理失败不影响断言结果。
}

console.log(`\n桥接两阶段游标自检：${failures === 0 ? '全部通过' : `${failures} 项失败`}`)
process.exitCode = failures ? 1 : 0
