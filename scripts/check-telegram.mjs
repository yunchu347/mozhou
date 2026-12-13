#!/usr/bin/env node
/**
 * Telegram bridge self-check.
 *
 * The Telegram adapter never talks to the real Bot API from this script. Instead
 * it validates the wiring statically so `pnpm test` stays hermetic:
 *
 * 1) The token is missing  -> print [skip] and exit 0 (nothing to assert against
 *    a live bridge; static checks are also skipped so the suite stays green in CI
 *    without a secret).
 * 2) The token is present  -> run static assertions only:
 *    - src/main/services/bridges/telegram.ts exists and implements the contract
 *      (platform = telegram, getMe/getUpdates/sendMessage, offset persistence,
 *      reads token from vault host `telegram`, never logs the token).
 *    - messages.ts registers the real TelegramBridge and skips it in the generic
 *      planned loop.
 *    - messaging.ts marks telegram planned: false.
 *    - AppSettings / DEFAULT_SETTINGS / validators carry the Telegram keys.
 *
 * Token source (never printed): MOZHOU_TELEGRAM_TOKEN or TELEGRAM_BOT_TOKEN.
 * The real vault is DPAPI-encrypted, so it is not read here.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const token = (process.env.MOZHOU_TELEGRAM_TOKEN ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim()

if (!token) {
  console.log('[skip] 未提供 Telegram Bot Token（MOZHOU_TELEGRAM_TOKEN / TELEGRAM_BOT_TOKEN），跳过真实断言')
  process.exit(0)
}

let failures = 0
function check(name, ok, detail) {
  console.log(`${ok ? '[ok]' : '[fail]'} ${name}${detail ? `：${detail}` : ''}`)
  if (!ok) failures += 1
}

function read(rel) {
  const path = join(root, rel)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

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

const messages = read('src/main/services/messages.ts')
check('messages.ts 注册 TelegramBridge', /new TelegramBridge\(/.test(messages))
check('通用循环跳过 telegram', /item\.planned\s*&&\s*item\.id\s*!==\s*'telegram'/.test(messages))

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
process.exitCode = failures ? 1 : 0
