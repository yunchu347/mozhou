/**
 * Static security + contract assertions for the in-app PDF reader (墨舟 1.11.0).
 *
 * The whole repo's test style is greppable invariants (see check-security.mjs /
 * check-contracts.mjs): cheap static proofs that a refactor could not silently
 * break the boundary. This file pins the PDF feature's rules one-to-one with the
 * task brief:
 *   - 只允许 .pdf
 *   - 限定目录（下载目录 / Mozhou 下载目录 / 对话框选择）
 *   - 大小上限 100MB
 *   - 路径穿越 `..` 拒绝
 *   - 目录外拒绝
 *   - IPC 合约 pdf:list / pdf:open / pdf:pick 三处（contracts/main/preload）+ 校验器存在
 *
 * It also compiles and imports the real `src/main/security.ts` guard functions
 * and runs sample inputs through them, so a boundary case that the static regex
 * misses still fails here.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

const security = read('src/main/security.ts')
const pdfService = read('src/main/services/pdf.ts')
const pdfTextService = read('src/main/services/pdfText.ts')
const pdfTextCore = read('src/main/services/pdfTextCore.ts')
const database = read('src/main/services/database.ts')
const contracts = read('src/shared/contracts.ts')
const types = read('src/shared/types.ts')
const validators = read('src/main/ipc/validators.ts')
const register = read('src/main/ipc/register.ts')
const main = read('src/main/index.ts')
const preload = read('src/preload/index.ts')
const renderer = read('src/renderer/pages/PdfReaderPage.tsx')
const app = read('src/renderer/App.tsx')
const packageJson = JSON.parse(read('package.json'))

// --- 1. security.ts 提供纯守卫（可被本脚本按语义复核） ---
check('security 必须导出 MAX_PDF_BYTES 且为 100MB', /export const MAX_PDF_BYTES = 100 \* 1024 \* 1024/.test(security))
check('security 必须导出 isPdfPath', /export function isPdfPath\b/.test(security))
check('security 必须导出 isAllowedPdfPath', /export function isAllowedPdfPath\b/.test(security))
check('security 必须导出 isOversizedPdf', /export function isOversizedPdf\b/.test(security))
check('isPdfPath 只认 .pdf（大小写不敏感）', /extname\(path\)\.toLowerCase\(\) === '\.pdf'/.test(security))
check('isAllowedPdfPath 显式拒绝 .. 穿越', /includes\('\.\.'\)/.test(security))
check('isAllowedPdfPath 用根目录包含判定', /isUnder\(root, normalized\)/.test(security))

// --- 2. pdf 服务只读、限目录、限大小、禁导航/新窗口 ---
check('pdf 服务只走内置 viewer：webPreferences.plugins 必须为 true', /plugins:\s*true/.test(pdfService))
check('pdf 服务窗口必须 contextIsolation:true', /contextIsolation:\s*true/.test(pdfService))
check('pdf 服务窗口必须 nodeIntegration:false', /nodeIntegration:\s*false/.test(pdfService))
check('pdf 服务窗口必须 sandbox:true', /sandbox:\s*true/.test(pdfService))
check('pdf 服务必须拒绝新窗口', /setWindowOpenHandler\(\([^)]*\)\s*=>\s*\{[\s\S]{0,120}action:\s*'deny'/.test(pdfService))
check('pdf 服务必须拦截 will-navigate', /will-navigate/.test(pdfService))
check('pdf 服务必须拦截 will-redirect', /will-redirect/.test(pdfService))
check('pdf 服务必须拒绝 webview', /will-attach-webview/.test(pdfService))
check('pdf 服务打开前必须经过 assertOpenablePdf', /assertOpenablePdf\(target\)/.test(pdfService))
check('pdf 服务目录根仅下载目录与 Mozhou 子目录', /app\.getPath\('downloads'\)/.test(pdfService) && /join\(downloads, 'Mozhou'\)/.test(pdfService))
check('pdf 服务体积上限经由 isOversizedPdf', /isOversizedPdf\(/.test(pdfService))
check(
  'pdf 列表把超限文件归入 skipped 而不放行到 items',
  /isOversizedPdf\(stats\.size\)[\s\S]{0,140}skipped\.push\(/.test(pdfService) &&
    /state:\s*'oversized'/.test(pdfService)
)
check('pdf 服务对非 .pdf 抛错', /只能打开 PDF 文件|isPdfPath\(target\)/.test(pdfService))

// --- 2b. PDF 全文检索：提取服务 + FTS5 + 裸状态 ---
check('package 依赖包含 pdfjs-dist 6.x', /^6\./.test(packageJson.dependencies?.['pdfjs-dist'] ?? ''))
check('pdfText 动态加载 pdfjs legacy pdf.mjs', /pdfjs-dist\/legacy\/build\/pdf\.mjs|join\(base, 'pdf\.mjs'\)/.test(pdfTextService))
check('pdfText 显式设置 pdfjs workerSrc', /GlobalWorkerOptions\.workerSrc/.test(pdfTextService))
check('pdfText 逐页 getTextContent 提取', /getTextContent\(\)/.test(pdfTextService))
check('pdfText 错误映射走纯函数', /classifyPdfError/.test(pdfTextService))
check('pdfTextCore 识别加密异常', /PasswordException/.test(pdfTextCore) && /encrypted/.test(pdfTextCore))
check('pdfTextCore 识别损坏异常', /InvalidPDFException/.test(pdfTextCore) && /corrupt/.test(pdfTextCore))
check('pdfText 无文本层有明确 state', /no_text_layer/.test(pdfTextService) && /isNoTextLayer/.test(pdfTextCore))
check('pdfText 超限返回 oversized', /state: 'oversized'/.test(pdfTextService) && /isOversizedPdf/.test(pdfTextService))
check('database 建 pdf_documents 表', /CREATE TABLE IF NOT EXISTS pdf_documents/.test(database))
check('database 建 pdf_pages_fts trigram 索引', /CREATE VIRTUAL TABLE IF NOT EXISTS pdf_pages_fts USING fts5\([\s\S]{0,120}tokenize='trigram'/.test(database))
check('database 建 pdf_pages 兜底表', /CREATE TABLE IF NOT EXISTS pdf_pages\b/.test(database))
check('database 提供页级 searchPdfPages', /searchPdfPages\(query: string/.test(database))
const searchPdfBody = database.slice(database.indexOf('searchPdfPages(query: string'), database.indexOf('markThreadRead'))
check(
  'FTS 查询异常时必须强制 LIKE 回退',
  /ftsFailed\s*=\s*true/.test(searchPdfBody) && /ftsFailed\s*\|\|/.test(searchPdfBody)
)
check('types 定义 PdfTextState', /export type PdfTextState/.test(types))
check('types 定义 PdfSearchResult', /export interface PdfSearchResult/.test(types))
check(
  '索引结果把 oversized PDF 纳入 skipped',
  /skipped:\s*PdfIndexStateItem\[\]/.test(types) &&
    /list\.skipped\.map/.test(pdfTextService) &&
    /state:\s*entry\.state/.test(pdfTextService)
)
check('pdfText 服务不触碰内置 viewer 的 plugins 开关', !/plugins:\s*true/.test(pdfTextService))
check('openPdf 支持 #page=N 跳页片段', /#page=\$\{safePage\}/.test(pdfService))

// --- 3. IPC 合约三处 + 校验器齐全 ---
const channels = [
  ['pdfList', 'pdf:list'],
  ['pdfOpen', 'pdf:open'],
  ['pdfPick', 'pdf:pick'],
  ['pdfSearch', 'pdf:search'],
  ['pdfOpenAt', 'pdf:openAt']
]
for (const [key, channel] of channels) {
  check(`contracts 定义 ${channel}`, new RegExp(`${key}:\\s*'${channel}'`).test(contracts))
  check(`main 注册 ${channel}`, main.includes(`IPC.${key}`) || main.includes(`'${channel}'`))
  check(`preload 暴露 ${channel}`, preload.includes(`IPC.${key}`) || preload.includes(`'${channel}'`))
}
check('AppApi 暴露 openPdf', /openPdf:\s*\(path:\s*string\)\s*=>\s*Promise<PdfOpenResult>/.test(contracts))
check('AppApi 暴露 listPdfs', /listPdfs:\s*\(\)\s*=>\s*Promise<PdfListResult>/.test(contracts))
check('AppApi 暴露 searchPdfs', /searchPdfs:\s*\(query:\s*string,\s*limit\?:\s*number\)\s*=>\s*Promise<PdfSearchResult>/.test(contracts))
check('AppApi 暴露 openPdfAt', /openPdfAt:\s*\(path:\s*string,\s*page:\s*number\)\s*=>\s*Promise<PdfOpenResult>/.test(contracts))
check('validators 导出 validatePdfPath', /export function validatePdfPath\b/.test(validators))
check('validatePdfPath 拒绝非 .pdf', /只能打开 \.pdf 文件/.test(validators))
check('validatePdfPath 拒绝 NUL', /\\u0000|\\x00/.test(validators))
check('validators 导出 validatePdfSearch', /export function validatePdfSearch\b/.test(validators))
check('validatePdfSearch 限制搜索词 1-200', /搜索词[\s\S]{0,80}max: 200/.test(validators))
check('validators 导出 validatePdfOpenAt', /export function validatePdfOpenAt\b/.test(validators))
check('validatePdfOpenAt 限制页码为 1-100000', /page > 100_000/.test(validators))
check('main 用 validatePdfPath 守卫 pdfOpen', /registerHandler\(IPC\.pdfOpen,\s*validatePdfPath/.test(main))
check('main 用 validatePdfSearch 守卫 pdfSearch', /registerHandler\(IPC\.pdfSearch,\s*validatePdfSearch/.test(main))
check('main 用 validatePdfOpenAt 守卫 pdfOpenAt', /registerHandler\(IPC\.pdfOpenAt,\s*validatePdfOpenAt/.test(main))

// --- 4. UI 接入：页面 + 路由 + 侧栏 ---
check('PdfReaderPage 存在并调用 listPdfs', /listPdfs\(\)/.test(renderer))
check('PdfReaderPage 调用 openPdf', /openPdf\(entry\.path\)/.test(renderer))
check('PdfReaderPage 调用 pickPdf', /pickPdf\(\)/.test(renderer))
check('PdfReaderPage 调用 searchPdfs', /searchPdfs\(/.test(renderer))
check('PdfReaderPage 调用 openPdfAt', /openPdfAt\(/.test(renderer))
check('PdfReaderPage 有全文检索入口', /全文检索/.test(renderer))
check('PdfReaderPage 展示无法检索状态', /无法检索|扫描件没有文本层/.test(renderer))
check('PdfReaderPage 有空态', /className="empty"/.test(renderer))
check('PdfReaderPage 有错误态', /className="notice notice-danger"/.test(renderer))
check('App 路由挂载 pdf 页', /page === 'pdf'\s*\?\s*<PdfReaderPage/.test(app))

// --- 5. 语义复核：直接编译并导入真实 security.ts，不再复制守卫逻辑 ---
const compiledSecurity = ts.transpileModule(security, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText
const securityModule = await import(
  `data:text/javascript;base64,${Buffer.from(compiledSecurity, 'utf8').toString('base64')}`
)
const { isAllowedPdfPath, isPdfPath, isOversizedPdf, MAX_PDF_BYTES } = securityModule
check('真实 security.ts 可编译导入', typeof isAllowedPdfPath === 'function' && typeof isPdfPath === 'function' && typeof isOversizedPdf === 'function')
check('真实 MAX_PDF_BYTES 为 100MB', MAX_PDF_BYTES === 100 * 1024 * 1024)

const sampleRoots = [resolve('/dl'), resolve('/dl/Mozhou')]
const pathSep = sep
const cases = [
  ['目录内 PDF 放行', isAllowedPdfPath(`${sampleRoots[0]}${pathSep}paper.pdf`, sampleRoots), true],
  ['Mozhou 子目录 PDF 放行', isAllowedPdfPath(`${sampleRoots[0]}${pathSep}Mozhou${pathSep}a.PDF`, sampleRoots), true],
  ['非 PDF 拒绝', isAllowedPdfPath(`${sampleRoots[0]}${pathSep}note.txt`, sampleRoots), false],
  ['无扩展名拒绝', isAllowedPdfPath(`${sampleRoots[0]}${pathSep}file`, sampleRoots), false],
  ['.. 穿越拒绝', isAllowedPdfPath(`${sampleRoots[0]}${pathSep}..${pathSep}etc${pathSep}x.pdf`, sampleRoots), false],
  ['目录外绝对路径拒绝', isAllowedPdfPath(resolve('/other/x.pdf'), sampleRoots), false],
  ['空路径拒绝', isAllowedPdfPath('', sampleRoots), false]
]
for (const [name, actual, expected] of cases) {
  check(`边界样例：${name}`, actual === expected, `expected ${expected} got ${actual}`)
}
check('边界样例：超限拒绝', isOversizedPdf(101 * 1024 * 1024) === true)
check('边界样例：临界内放行', isOversizedPdf(100 * 1024 * 1024) === false)
check('边界样例：非法体积拒绝', isOversizedPdf(Number.NaN) === true)

// --- 6. 语义复核：编译 pdfTextCore.ts 并跑真实 PDF 提取 ---
const compiledCore = ts.transpileModule(pdfTextCore, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText
const coreModule = await import(
  `data:text/javascript;base64,${Buffer.from(compiledCore, 'utf8').toString('base64')}`
)
const { classifyPdfError, normalizePageText, isNoTextLayer, buildSnippet } = coreModule
check('真实 pdfTextCore.ts 可编译导入', typeof classifyPdfError === 'function')
const passwordError = Object.assign(new Error('No password given'), { name: 'PasswordException' })
const invalidError = Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' })
check('加密 PDF 映射为 encrypted', classifyPdfError(passwordError).state === 'encrypted')
check('损坏 PDF 映射为 corrupt', classifyPdfError(invalidError).state === 'corrupt')
check('未知错误映射为 error', classifyPdfError(new Error('boom')).state === 'error')
check('无文本层判定：纯空白页为 true', isNoTextLayer(['', '  \n ']) === true)
check('无文本层判定：有字为 false', isNoTextLayer(['扫描件']) === false)
check('文本清洗合并多余空白', normalizePageText('a  \t b\n\n\nc') === 'a b\n\nc')
check('摘要包含命中词', buildSnippet('这是一份墨舟的全文检索测试文档', '全文检索').includes('全文检索'))

const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
async function extractFixture(file) {
  const loading = getDocument({ data: new Uint8Array(readFileSync(file)), useSystemFonts: true })
  const doc = await loading.promise
  let total = 0
  const pages = []
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    const text = content.items.map((item) => ('str' in item ? item.str : '')).join('')
    pages.push(text)
    total += text.length
    page.cleanup()
  }
  await loading.destroy()
  return { total, pages }
}
const textFixture = resolve(root, 'docs/spike/fixtures/pdf-text-sample.pdf')
const scanFixture = resolve(root, 'docs/spike/fixtures/pdf-scan-sample.pdf')
const normalResult = await extractFixture(textFixture)
check('普通 PDF 提取到中文文本', normalResult.total > 0 && normalResult.pages.join('').includes('墨舟'))
check('普通 PDF 提取到正文关键词', normalResult.pages.join('').includes('全文检索'))
const scanResult = await extractFixture(scanFixture)
check('扫描件提取字符数为 0', scanResult.total === 0)
check('扫描件命中 no_text_layer 判定', isNoTextLayer(scanResult.pages) === true)

if (failures.length) {
  console.error('pdf assertions FAILED:')
  for (const line of failures) console.error('  -', line)
  throw new Error(`${failures.length} 项 PDF 断言未通过`)
}
console.log(`pdf assertions ok: ${channels.length} channels + guards + boundary samples`)
