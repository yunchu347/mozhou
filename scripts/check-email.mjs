#!/usr/bin/env node
/**
 * Email bridge self-check.
 *
 * 静态断言总是执行：适配器存在、IMAP 只读锁、CredentialVault host=email、
 * UID 游标持久化、SMTP 发送确认硬闸、设置键与注册处。
 *
 * 只有提供 MOZHOU_EMAIL_USER + MOZHOU_EMAIL_PASS（可选 MOZHOU_EMAIL_IMAP_HOST /
 * MOZHOU_EMAIL_IMAP_PORT）时才做真实 IMAP 只读连接；没有凭据只跳过，exit 0。
 * 凭据不会出现在任何输出里。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const user = (process.env.MOZHOU_EMAIL_USER ?? '').trim()
const pass = process.env.MOZHOU_EMAIL_PASS ?? ''
const imapHost = (process.env.MOZHOU_EMAIL_IMAP_HOST ?? '').trim()
const imapPort = Number(process.env.MOZHOU_EMAIL_IMAP_PORT ?? 993)

let failures = 0
function check(name, ok, detail) {
  console.log(`${ok ? '[ok]' : '[fail]'} ${name}${detail ? `：${detail}` : ''}`)
  if (!ok) failures += 1
}

function read(rel) {
  const path = join(root, rel)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

function transpile(rel) {
  return ts.transpileModule(read(rel), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    },
    fileName: resolve(root, rel)
  }).outputText
}

function loadModule(rel, mocks = {}) {
  const module = { exports: {} }
  const require = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) return mocks[specifier]
    throw new Error(`unexpected require(${JSON.stringify(specifier)}) in ${rel}`)
  }
  const run = new Function('require', 'module', 'exports', '__filename', '__dirname', transpile(rel))
  run(require, module, module.exports, resolve(root, rel), dirname(resolve(root, rel)))
  return module.exports
}

// --- 静态断言：总是执行 ---
const bridge = read('src/main/services/bridges/email.ts')
check('email.ts 存在', bridge.length > 0)
check('声明 platform = email', /readonly platform:\s*ChatPlatform\s*=\s*'email'/.test(bridge))
check('声明 bridgeId = email-smtp', /readonly bridgeId\s*=\s*'email-smtp'/.test(bridge))
check('使用 imapflow', /from\s+'imapflow'/.test(bridge))
check('使用 nodemailer', /from\s+'nodemailer'/.test(bridge))
check('使用 mailparser simpleParser', /simpleParser/.test(bridge) && /from\s+'mailparser'/.test(bridge))
check('IMAP 只读锁（readOnly: true）', /getMailboxLock\(INBOX,\s*\{\s*readOnly:\s*true\s*\}\)/.test(bridge))
check('IMAP 不调用写操作', !/\.(append|messageDelete|messageMove|messageCopy|messageFlagsAdd|messageFlagsRemove)\s*\(/.test(bridge))
check('凭据从 vault host=email 读取', /getCredential\(\s*'email'\s*\)/.test(bridge))
check('桥接不使用 settings 明文密码', !/emailPassword|emailPass\b|settings\.password/i.test(bridge))
check('SMTP 发送确认硬闸', /options\?\.confirmed\s*!==\s*true/.test(bridge) && /CONFIRM_REQUIRED/.test(bridge))
check(
  'UID 游标两阶段提交（读取 + cursorCommit）',
  /getBridgeKv<EmailCursor>\(CURSOR_KEY\)/.test(bridge) && /cursorCommit/.test(bridge) && !/\.setBridgeKv\(/.test(bridge)
)
check('UIDVALIDITY 变化重置游标', /uidValidity/.test(bridge) && /cursor\.uidValidity\s*!==\s*uidValidity/.test(bridge))
check('线程 id 支持 email:private:<address>', /email:private:/.test(bridge))
check('线程 id 支持 email:system', /'email:system'/.test(bridge))
check('连接失败返回 error 状态', /connection:\s*'error'/.test(bridge) && /IMAP 连接失败/.test(bridge))
check('不把密码写入日志', !/console\.(log|error|warn)/.test(bridge))
check(
  '解析失败不得推进 UID 游标',
  /advanceUidCursor/.test(bridge) && /blockedUid/.test(bridge) && !/lastUid = Math\.max\(lastUid, endUid\)/.test(bridge)
)
const emailStatusBody = bridge.slice(bridge.indexOf('async status()'), bridge.indexOf('async sendText'))
check(
  'SMTP 未配置时给出明确警告且不阻断 IMAP 收件',
  /emailSmtpHost/.test(emailStatusBody) && /SMTP 未配置/.test(emailStatusBody) && /connection:\s*imapState/.test(emailStatusBody)
)

const messages = read('src/main/services/messages.ts')
check('messages.ts 注册 EmailBridge', /new EmailBridge\(/.test(messages))
check('通用循环跳过 email', /item\.id\s*!==\s*'email'/.test(messages))
const mainIndex = read('src/main/index.ts')
check('messages.ts 传递 confirmed', /sendText\(threadId: string, text: string, confirmed = false\)/.test(messages) && /messages\.sendText\(threadId, text, confirmed\)/.test(mainIndex))

const messaging = read('src/shared/messaging.ts')
const emailBlock = messaging.match(/id:\s*'email'[\s\S]*?\n\s*\}/)
check('messaging.ts email planned=false', Boolean(emailBlock) && /planned:\s*false/.test(emailBlock[0]))

const types = read('src/shared/types.ts')
const db = read('src/main/services/database.ts')
const validators = read('src/main/ipc/validators.ts')
for (const key of [
  'emailBridgeEnabled', 'emailImapHost', 'emailImapPort', 'emailImapSecure',
  'emailSmtpHost', 'emailSmtpPort', 'emailSmtpSecure', 'emailFrom', 'emailConfirmBeforeSend'
]) {
  check(`types.ts 含 ${key}`, new RegExp(`${key}\\s*:`).test(types))
  check(`database.ts DEFAULT_SETTINGS 含 ${key}`, new RegExp(`${key}\\s*:`).test(db))
  check(`validators.ts 接受 ${key}`, validators.includes(`'${key}'`))
}
check('validators.ts 校验发送确认参数', /confirmed\?:\s*boolean/.test(validators) && /发送确认参数/.test(validators))

const settingsPage = read('src/renderer/pages/SettingsPage.tsx')
check('设置页读取 email 凭据状态', /getCredentialStatus\('email'\)/.test(settingsPage))
check('设置页保存 email 凭据', /onSaveCredential\('email'/.test(settingsPage))
check('设置页提供发送前确认开关', /emailConfirmBeforeSend/.test(settingsPage))

const messagesPage = read('src/renderer/pages/MessagesPage.tsx')
check('消息页有邮件确认态', /confirmingSend/.test(messagesPage))
check('消息页邮件发送传 confirmed=true', /sendMessage\(selected\.id, text, selected\.platform === 'email' \? true : undefined\)/.test(messagesPage))

const contracts = read('src/shared/contracts.ts')
check('contracts 定义 CONFIRM_REQUIRED', /CONFIRM_REQUIRED/.test(contracts))
check('contracts sendMessage 带 confirmed 参数', /sendMessage:\s*\(threadId: string, text: string, confirmed\?: boolean\)/.test(contracts))
const preload = read('src/preload/index.ts')
check('preload 转发 confirmed', /sendMessage:\s*\(threadId: string, text: string, confirmed\?: boolean\)/.test(preload) && /confirmed\s*\}\)/.test(preload))

const pkg = JSON.parse(read('package.json'))
check('pnpm test 接入 check-email.mjs', /check-email\.mjs/.test(pkg.scripts?.test ?? ''))
check('package.json 含 imapflow/nodemailer/mailparser', ['imapflow', 'nodemailer', 'mailparser'].every((name) => Boolean(pkg.dependencies?.[name])))

console.log(`\n邮件静态断言：${failures === 0 ? '全部通过' : `${failures} 项失败`}`)

// --- 真实 IMAP 只读连接：没有凭据才跳过 ---
if (!user || !pass) {
  console.log('[skip] 未提供 MOZHOU_EMAIL_USER / MOZHOU_EMAIL_PASS，仅跳过真实 IMAP 连接')
} else if (!imapHost) {
  console.log('[skip] 提供了邮箱凭据但未提供 MOZHOU_EMAIL_IMAP_HOST，跳过真实 IMAP 连接')
} else {
  try {
    const { ImapFlow } = await import('imapflow')
    const client = new ImapFlow({
      host: imapHost,
      port: Number.isFinite(imapPort) && imapPort > 0 ? imapPort : 993,
      secure: imapPort !== 143,
      auth: { user, pass },
      logger: false,
      emitLogs: false
    })
    try {
      await client.connect()
      const lock = await client.getMailboxLock('INBOX', { readOnly: true })
      try {
        const status = await client.status('INBOX', { messages: true, uidNext: true, uidValidity: true })
        check('真实 IMAP 只读连接', true, `${status.messages ?? 0} 封 / uidNext=${status.uidNext ?? '?'}`)
      } finally {
        lock.release()
      }
    } finally {
      await client.logout().catch(() => undefined)
    }
  } catch (error) {
    // 不打印原始 message，避免部分服务器回显账号信息。
    check('真实 IMAP 只读连接', false, error instanceof Error ? error.name : '未知错误')
  }
}

// --- 运行时：UID 游标推进算法 ---
try {
  const emailModule = loadModule('src/main/services/bridges/email.ts', {
    'node:crypto': { createHash: () => ({ update: () => ({ digest: () => '' }) }) },
    imapflow: { ImapFlow: class {} },
    nodemailer: { createTransport: () => ({ close() {}, sendMail: async () => ({}) }) },
    mailparser: { simpleParser: async () => ({}) },
    '../../../shared/messaging': { platformMeta: () => ({ name: '邮箱', id: 'email' }) },
    '../errors': loadModule('src/main/services/errors.ts'),
    './helpers': {
      buildMessage: (value) => value,
      buildThread: (value) => value,
      firstText: () => '',
      isUrgentText: () => false,
      stableId: () => '',
      toIso: () => new Date(0).toISOString(),
      truncateText: (value) => value
    }
  })
  const blocked = emailModule.advanceUidCursor(
    100,
    [
      { uid: 101, ok: true },
      { uid: 102, ok: false },
      { uid: 103, ok: true }
    ],
    103
  )
  check('运行时：解析失败 UID 前的游标不推进到页尾', blocked.lastUid === 101 && blocked.blockedUid === 102, JSON.stringify(blocked))
  const clean = emailModule.advanceUidCursor(100, [{ uid: 101, ok: true }], 101)
  check('运行时：全部解析成功才推进到页尾', clean.lastUid === 101 && clean.blockedUid === null, JSON.stringify(clean))
} catch (error) {
  check('运行时：UID 游标算法可加载', false, error instanceof Error ? error.message : String(error))
}

process.exitCode = failures ? 1 : 0
