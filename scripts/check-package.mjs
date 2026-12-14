import { closeSync, existsSync, openSync, readFileSync, readdirSync, readSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)}MB`

/* 体积阈值：app.asar 只允许装 out/resources/package.json，预计和实测都不得超过 20MB。 */
const SIZE_LIMIT = 20 * 1024 * 1024

/* ---------- 1. package.json 静态约束 ---------- */

const pkg = JSON.parse(read('package.json'))
const deps = pkg.dependencies ?? {}
check(!Object.hasOwn(deps, 'electron-updater'), 'dependencies 不得包含 electron-updater')
check(!Object.hasOwn(deps, 'piscina'), 'dependencies 不得包含 piscina')

const expectedFiles = ['out/**/*', 'resources/**/*', 'package.json', '!node_modules/**/*']
check(
  JSON.stringify(pkg.build?.files ?? null) === JSON.stringify(expectedFiles),
  `build.files 必须严格为 ${JSON.stringify(expectedFiles)}`
)
const positiveNodeModules = (pkg.build?.files ?? []).filter((pattern) => String(pattern).includes('node_modules') && !String(pattern).startsWith('!'))
check(positiveNodeModules.length === 0, `build.files 不得包含任何正向 node_modules 规则（发现 ${positiveNodeModules.join(', ')}）`)

const asarUnpack = pkg.build?.asarUnpack ?? []
check(
  Array.isArray(asarUnpack) &&
    asarUnpack.length === 2 &&
    asarUnpack[0] === 'out/main/messageWorker.js' &&
    asarUnpack[1] === 'out/main/chunks/**',
  'asarUnpack 必须包含 out/main/messageWorker.js 与 out/main/chunks/**'
)
check(
  String(pkg.scripts?.test ?? '').includes('node scripts/check-package.mjs'),
  'package.json 的 test 必须接入 scripts/check-package.mjs'
)
const releaseScript = read('scripts/release.ps1')
check(
  /build_sidecars\.ps1[\s\S]{0,120}-Target campus/.test(releaseScript) && /参数不足/.test(releaseScript),
  'release.ps1 必须构建 campus sidecar 并做协议冒烟'
)

/* ---------- 2. out/** 裸 require/import 扫描 ---------- */

const builtins = new Set(builtinModules)
builtins.add('node:sqlite')

function isAllowedSpecifier(specifier) {
  if (!specifier) return true
  if (specifier.startsWith('.') || specifier.startsWith('/')) return true
  if (specifier === 'electron' || specifier.startsWith('electron/')) return true
  if (builtins.has(specifier)) return true
  const withoutPrefix = specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier
  return builtins.has(withoutPrefix)
}

function walkFiles(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(full))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

/** 用 TypeScript AST 扫描，避免把注释/字符串里的 require 示例误判成真实依赖。 */
function moduleSpecifiers(file) {
  const content = readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const found = []
  const add = (node, specifier) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    found.push({ line: line + 1, specifier })
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text)
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression
      const isRequire = ts.isIdentifier(callee) && /^require(?:$|\$)/.test(callee.text)
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword
      if ((isRequire || isDynamicImport) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
        add(node, node.arguments[0].text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const outDir = join(root, 'out')
const outExists = existsSync(outDir)
const moduleFiles = []
/** messageWorker 及其相对 chunk 依赖（相对 out/main 的路径集合）。 */
const workerDependencies = new Set()
if (outExists) {
  for (const file of walkFiles(outDir)) {
    if (['.js', '.mjs', '.cjs'].includes(extname(file).toLowerCase())) moduleFiles.push(file)
  }
  check(
    existsSync(join(outDir, 'main', 'messageWorker.js')),
    'asarUnpack 指向的 out/main/messageWorker.js 不存在'
  )
  const workerPath = join(outDir, 'main', 'messageWorker.js')
  if (existsSync(workerPath)) {
    workerDependencies.add('messageWorker.js')
    const queue = [workerPath]
    while (queue.length) {
      const current = queue.shift()
      for (const { specifier } of moduleSpecifiers(current)) {
        if (!specifier.startsWith('.')) continue
        const target = resolve(dirname(current), specifier)
        if (!existsSync(target)) {
          check(false, `messageWorker 依赖的 chunk 不存在：${relative(root, target)}`)
          continue
        }
        if (!target.startsWith(join(outDir, 'main') + '\\') && target !== workerPath) continue
        const relMain = relative(join(outDir, 'main'), target).replace(/\\/g, '/')
        if (!workerDependencies.has(relMain)) {
          workerDependencies.add(relMain)
          queue.push(target)
        }
      }
    }
  }
}

const badSpecifiers = []
for (const file of moduleFiles) {
  for (const { line, specifier } of moduleSpecifiers(file)) {
    if (isAllowedSpecifier(specifier)) continue
    badSpecifiers.push(`${relative(root, file)}:${line} -> ${specifier}`)
  }
}
check(
  badSpecifiers.length === 0,
  `out/** 存在第三方裸模块引用（只允许 node 内置、electron、相对 chunk、node:sqlite）：\n    ${badSpecifiers.join('\n    ')}`
)

/* ---------- 3. 体积检查：预计值与实际 app.asar ---------- */

function dirSize(dir) {
  if (!existsSync(dir)) return 0
  return walkFiles(dir).reduce((sum, file) => sum + statSync(file).size, 0)
}

const estimateBytes = dirSize(join(root, 'out')) + dirSize(join(root, 'resources')) + statSync(join(root, 'package.json')).size
check(estimateBytes <= SIZE_LIMIT, `预计 app.asar 体积 ${mb(estimateBytes)} 超过 ${mb(SIZE_LIMIT)} 阈值`)

function readAsarRootEntries(file) {
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(16)
    readSync(fd, head, 0, 16, 0)
    const jsonLength = head.readUInt32LE(12)
    if (jsonLength <= 0 || jsonLength > 64 * 1024 * 1024) throw new Error(`非法 asar 头长度 ${jsonLength}`)
    const jsonBuffer = Buffer.alloc(jsonLength)
    readSync(fd, jsonBuffer, 0, jsonLength, 16)
    const parsed = JSON.parse(jsonBuffer.toString('utf8').replace(/\0+$/u, ''))
    return Object.keys(parsed.files ?? {})
  } finally {
    closeSync(fd)
  }
}

const asarCandidates = [
  join(root, 'release', 'win-unpacked', 'resources', 'app.asar'),
  join(root, 'release', 'resources', 'app.asar')
]
const asarPath = asarCandidates.find((candidate) => existsSync(candidate))
const unpackedCandidates = [
  join(root, 'release', 'win-unpacked', 'resources', 'app.asar.unpacked'),
  join(root, 'release', 'resources', 'app.asar.unpacked')
]
const unpackedDir = unpackedCandidates.find((candidate) => existsSync(candidate))
if (asarPath && workerDependencies.size && !unpackedDir) {
  check(false, '存在 app.asar 但缺少 app.asar.unpacked（messageWorker 无法加载）')
}
if (unpackedDir && workerDependencies.size) {
  for (const relMain of workerDependencies) {
    const unpackedFile = join(unpackedDir, 'out', 'main', relMain)
    check(existsSync(unpackedFile), `app.asar.unpacked 缺少 messageWorker 依赖：out/main/${relMain}`)
  }
}
let asarBytes = 0
if (asarPath) {
  asarBytes = statSync(asarPath).size
  check(asarBytes <= SIZE_LIMIT, `实际 app.asar 体积 ${mb(asarBytes)} 超过 ${mb(SIZE_LIMIT)} 阈值`)
  let rootEntries = []
  try {
    rootEntries = readAsarRootEntries(asarPath)
  } catch (error) {
    check(false, `无法解析 app.asar 头：${error instanceof Error ? error.message : String(error)}`)
  }
  check(!rootEntries.includes('node_modules'), `app.asar 根目录仍含 node_modules（${rootEntries.join(', ')}）`)
}

/* ---------- 4. 结果 ---------- */

if (problems.length) {
  console.error('package assertions FAILED:')
  for (const item of problems) console.error(`  - ${item}`)
  process.exit(1)
}

console.log(
  `package assertions ok: out=${outExists ? `${moduleFiles.length} files` : 'missing(skip scan)'}, ` +
  `estimate=${mb(estimateBytes)}, asar=${asarPath ? `${mb(asarBytes)} (${relative(root, asarPath)})` : 'missing(skip)'}`
)
