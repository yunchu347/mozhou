import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

const update = read('src/main/services/update.ts')
const security = read('src/main/security.ts')
const main = read('src/main/index.ts')
const logger = read('src/main/services/logger.ts')

/* 下载域白名单必须由 security.ts 提供，且 update.ts 必须调用它。 */
check(/export function isAllowedUpdateDownloadUrl/.test(security), 'security.ts 必须导出 isAllowedUpdateDownloadUrl')
check(/isAllowedUpdateDownloadUrl\(/.test(update), 'update.ts 下载前必须校验下载域')
check(/api\.github\.com/.test(update), '更新源必须固定为 api.github.com')

/* 下载地址不得由设置项拼接，防被改成内网地址。 */
check(!/process\.env\.MOZHOU_UPDATE_URL/.test(update), '更新源不得再读 MOZHOU_UPDATE_URL 环境变量')

/* 安装包必须校验 SHA256，校验失败必须删除文件。 */
check(/createHash\('sha256'\)/.test(update), 'update.ts 必须计算 SHA256')
check(/SHA256 校验失败/.test(update) && /unlinkSync\(target\)/.test(update), 'SHA256 不一致时必须删除安装包')

/* 安装前必须再算一次哈希，且只能启动已下载并通过校验的包。 */
check(/async install\(\)[\s\S]*sha256File\(path\)/.test(update), 'install() 必须重新校验已下载文件')
check(/MAX_INSTALLER_BYTES/.test(update), '必须限制安装包体积上限')

/* Token 只能进请求头，不得进日志或返回值。 */
check(/Authorization\s*=\s*`Bearer \$\{token\}`/.test(update), 'Token 必须走 Authorization 头')
check(/token/i.test(logger), 'logger 的脱敏规则必须覆盖 token')
check(!/\btoken:\s*token\b/.test(update), 'update.ts 不得把 token 作为字段返回')

/* IPC 通道与超时：下载允许长超时，检查与安装用短超时。 */
check(/IPC\.appDownloadUpdate[\s\S]*900_000/.test(main), '下载通道超时应为 900_000ms')
check(/IPC\.appInstallUpdate/.test(main), '必须注册安装通道')

if (problems.length) {
  console.error('update assertions FAILED:')
  for (const item of problems) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('update assertions ok')
