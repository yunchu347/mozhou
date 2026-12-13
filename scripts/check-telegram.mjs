#!/usr/bin/env node
/**
 * Telegram bridge self-check.
 *
 * 静态断言（结构、注册、设置键、token 轮换重置等）**总是执行**，默认
 * `pnpm test` 无 Token 也能覆盖这些回归点。
 *
 * 只有提供真实 Token（MOZHOU_TELEGRAM_TOKEN / TELEGRAM_BOT_TOKEN）时，
 * 才追加真实 getMe 断言；没有 Token 只跳过这一段，脚本仍然 exit 0。
 * Token 永不出现在输出里。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const token = (process.env.MOZHOU_TELEGRAM_TOKEN ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim()

let failures = 0
function check(name, ok, detail) {
  console.log(`${ok ? '[ok]' : '[fail]'} ${name}${detail ? `：${detail}` : ''}`)
  if (!ok) failures += 1
}

function read(rel) {
  const path = join(root, rel)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

// --- 静态断言：总是执行 ---
const bridge = read('src/main/services/bridges/telegram.ts')
check('telegram.ts 存在', bridge.length > 0)
check('声明 platform = telegram', /platform:\s*ChatPlatform\s*=\s*'telegram'|platform:\s*'telegram'/.test(bridge))
check('实现 getMe', /getMe/.test(bridge))
check('实现 getUpdates', /getUpdates/.test(bridge))
check('实现 sendMessage', /sendMessage/.test(bridge))
check('offset 持久化（getBridgeKv/setBridgeKv）', /getBridgeKv|setBridgeKv/.test(bridge))
check('token 从 vault host telegram 读取', /getToken\(\s*'telegram'\s*\)/.test(bridge))
check('未把 token 写入 settings/日志（无 console.*token）', !/console\.(log|error|warn)\([^)]*token/i.test(bridge))
check('线程 id 形如 telegram:private/group', /`\$\{this\.platform\}:\$\{kind\}:\$\{externalId\}`/.test(bridge) || /telegram:(private|group)/.test(bridge))
check('token 轮换时重置 bot id 与 offset', /tokenFingerprint|fingerprintToken/.test(bridge))
check('Telegram 提供自身轮询节奏 syncIntervalSec', /syncIntervalSec\(\)\s*:\s*number/.test(bridge))

const messages = read('src/main/services/messages.ts')
check('messages.ts 注册 TelegramBridge', /new TelegramBridge\(/.test(messages))
check('通用循环跳过 telegram', /item\.planned\s*&&\s*item\.id\s*!==\s*'telegram'/.test(messages))
check('messages.ts 使用桥接自身轮询节奏', /syncIntervalSec/.test(messages))

const messaging = read('src/shared/messaging.ts')
// Isolate the telegram descriptor block and assert planned: false within it.
const tgBlock = messaging.match(/id:\s*'telegram'[\s\S]*?\n\s*\}/)
check('messaging.ts telegram planned=false', Boolean(tgBlock) && /planned:\s*false/.test(tgBlock[0]))

const types = read('src/shared/types.ts')
for (const key of ['telegramBridgeEnabled', 'telegramPollIntervalSec', 'telegramPollTimeoutSec']) {
  check(`types.ts 含 ${key}`, new RegExp(`${key}\\s*:`).test(types))
}

const db = read('src/main/services/database.ts')
for (const key of ['telegramBridgeEnabled', 'telegramPollIntervalSec', 'telegramPollTimeoutSec']) {
  check(`database.ts DEFAULT_SETTINGS 含 ${key}`, new RegExp(`${key}\\s*:`).test(db))
}

const validators = read('src/main/ipc/validators.ts')
for (const key of ['telegramBridgeEnabled', 'telegramPollIntervalSec', 'telegramPollTimeoutSec']) {
  check(`validators.ts 接受 ${key}`, validators.includes(`'${key}'`))
}

console.log(`\nTelegram 静态断言：${failures === 0 ? '全部通过' : `${failures} 项失败`}`)

// --- 真实 Token 断言：没有 Token 才跳过 ---
if (!token) {
  console.log('[skip] 未提供 Telegram Bot Token（MOZHOU_TELEGRAM_TOKEN / TELEGRAM_BOT_TOKEN），仅跳过真实 getMe 断言')
} else {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000)
    })
    const payload = await response.json().catch(() => ({}))
    check('真实 getMe 返回 ok=true', response.ok && payload?.ok === true)
    check('真实 getMe 返回 bot 身份', payload?.result?.is_bot === true && typeof payload?.result?.username === 'string')
  } catch (error) {
    // 不打印 error.message：底层错误可能带 token-bearing URL。
    check('真实 getMe 请求可完成', false, error instanceof Error ? error.name : '网络错误')
  }
}

process.exitCode = failures ? 1 : 0
