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

/* 更新源必须是公开的 releases-only 仓库，且不得再带任何凭据。 */
check(/const REPO = '[^']*mozhou-releases'/.test(update), '更新源必须指向公开的 mozhou-releases 仓库')
check(!/Authorization/.test(update) && !/Bearer/.test(update), '公开更新源不得再发送任何凭据')
check(!/githubToken/.test(update), 'update.ts 不得再读 GitHub Token')
check(/token/i.test(logger), 'logger 的脱敏规则必须覆盖 token')

/* 匿名 API 有配额上限，必须有不经 API 的备用版本查询。 */
check(/export function isAllowedUpdatePageUrl/.test(security), 'security.ts 必须导出 isAllowedUpdatePageUrl')
check(/isAllowedUpdatePageUrl\(/.test(update), '备用版本查询必须校验域名')
check(/redirect:\s*'manual'/.test(update), '备用查询必须手动跟随重定向以读取版本号')
check(/releases\/latest\?t=/.test(update), '备用查询必须带时间戳，绕开 /releases/latest 的边缘缓存')

/* 拿不到哈希就拒绝安装，不能只校验体积。 */
check(/digestFromSums/.test(update), '必须能从 SHA256SUMS.txt 取哈希')
check(/更新源没有提供 SHA256/.test(update), '缺少哈希时必须删除安装包并拒绝')

/* 安装前必须与下载记录里的期望哈希再比对一次，不一致删除。 */
check(/downloadedDigest/.test(update), '必须保存下载时校验通过的 SHA256')
check(/下载记录/.test(update), 'install() 必须与下载记录中的 SHA256 比对')
check(
  /digest\.toLowerCase\(\)\s*!==\s*expected[\s\S]{0,400}unlinkSync\(path\)/.test(update),
  '下载记录哈希不一致时必须删除安装包并报错'
)

/* IPC 通道与超时：下载允许长超时，检查与安装用短超时。 */
check(/IPC\.appDownloadUpdate[\s\S]*900_000/.test(main), '下载通道超时应为 900_000ms')
check(/IPC\.appInstallUpdate/.test(main), '必须注册安装通道')

if (problems.length) {
  console.error('update assertions FAILED:')
  for (const item of problems) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('update assertions ok')
