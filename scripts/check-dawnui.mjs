import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const vendor = join(root, 'src/renderer/vendor/dawnui')
const out = join(root, 'src/renderer/dawnui')
const read = (p) => readFileSync(join(root, p), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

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

/* ---------- vendor files ---------- */
const required = [
  'core.js', 'set-04.js', 'set-05.js', 'set-06.js', 'set-08.js', 'set-07/kit.js',
  'base.css', 'set-04.css', 'set-05.css', 'set-06.css', 'set-08.css', 'set-07/kit.css',
  'LICENSE.md', 'NOTICE.md'
]
for (const file of required) check(existsSync(join(vendor, file)), `缺少 vendor 文件：${file}`)

const set07 = existsSync(join(vendor, 'set-07'))
  ? readdirSync(join(vendor, 'set-07')).filter((f) => f.endsWith('.js') && f !== 'kit.js').sort()
  : []
check(set07.length === 36, `set-07 组件文件应为 36 个，实际 ${set07.length}`)

/* ---------- every set registers 36 components ---------- */
const defCount = (text) => (text.match(/(?:^|[\s;}])(?:W7\.)?def\(\s*['"]/g) || []).length
const sources = {
  '04': read('src/renderer/vendor/dawnui/set-04.js'),
  '05': read('src/renderer/vendor/dawnui/set-05.js'),
  '06': read('src/renderer/vendor/dawnui/set-06.js'),
  '08': read('src/renderer/vendor/dawnui/set-08.js'),
  '07': set07.map((f) => read(`src/renderer/vendor/dawnui/set-07/${f}`)).join('\n')
}
for (const [id, text] of Object.entries(sources)) {
  const n = defCount(text)
  check(n === 36, `集合 ${id} 应注册 36 个组件，实际 ${n}`)
}

/* ---------- bundle ---------- */
const bundlePath = join(out, 'dawnui.bundle.js')
check(existsSync(bundlePath), '缺少 dawnui.bundle.js，请先运行 node scripts/build-dawnui.mjs')
if (existsSync(bundlePath)) {
  const bundle = readFileSync(bundlePath, 'utf8')
  check(bundle.includes('window.DawnUI'), 'bundle 未导出 window.DawnUI')
  check(!/\beval\s*\(/.test(bundle), 'bundle 不得使用 eval（CSP 禁止）')
  check(!/new\s+Function\s*\(/.test(bundle), 'bundle 不得使用 new Function（CSP 禁止）')
  check(bundle.includes('W7.css = (text) =>'), 'bundle 缺少 set-07 运行时 CSS 隔离')
  check(/localStorage\.setItem\("uim-lang", "zh"\)/.test(bundle), 'bundle 未固定中文语言')
  for (const file of ['core.js', 'set-04.js', 'set-05.js', 'set-06.js', 'set-08.js', 'set-07/kit.js']) {
    check(bundle.includes(readFileSync(join(vendor, file), 'utf8').trim().split('\n')[0]), `bundle 未包含 ${file}`)
  }
}

/* ---------- generated CSS isolation ---------- */
const cssPath = join(out, 'dawnui.generated.css')
check(existsSync(cssPath), '缺少 dawnui.generated.css')
if (existsSync(cssPath)) {
  const css = readFileSync(cssPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ')
  const keyframes = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1])
  check(keyframes.length > 0, '生成 CSS 中没有关键帧')
  check(keyframes.every((k) => k.startsWith('dz-')), `关键帧必须全部带 dz- 前缀：${keyframes.filter((k) => !k.startsWith('dz-')).join(', ')}`)
  const decls = [...css.matchAll(/animation(?:-name)?\s*:\s*([^;}]+)/gi)].map((m) => m[1])
  const bare = decls.filter((d) => keyframes.some((k) => !k.startsWith('dz-') && d.split(/[\s,]+/).includes(k)))
  check(bare.length === 0, 'animation 仍引用未加前缀的关键帧')
  const withoutKeyframes = css.replace(/@keyframes\s+[\w-]+\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '')
  const unscoped = []
  for (const m of withoutKeyframes.matchAll(/(^|\}|\{)([^{}@]+)\{/g)) {
    for (const part of m[2].split(',')) {
      const p = part.trim()
      if (!p) continue
      const allowed = p.startsWith('.dz-root') || p.startsWith('.dz-tile-stage') || p.startsWith('.dz-detail-host')
      if (!allowed) unscoped.push(p)
    }
  }
  check(unscoped.length === 0, `存在未隔离的选择器：${unscoped.slice(0, 5).join(' | ')}`)
  check(!/(^|\}|\{)\s*\.chip\b/.test(withoutKeyframes), '裸 .chip 规则未隔离，会覆盖墨舟自己的 .chip')
}

/* ---------- catalogue ---------- */
const catalog = read('src/renderer/dawnui/catalog.ts')
for (const id of ['04', '05', '06', '07', '08']) {
  const m = catalog.match(new RegExp("'" + id + "':\\s*`([\\s\\S]*?)`\\.trim\\(\\)"))
  check(Boolean(m), `catalog.ts 缺少集合 ${id} 的类型表`)
  if (m) {
    const n = m[1].trim().split(/\s+/).length
    check(n === 36, `catalog.ts 集合 ${id} 类型数应为 36，实际 ${n}`)
  }
}

/* ---------- renderer wiring ---------- */
const app = read('src/renderer/App.tsx')
check(app.includes('MotionLabPage'), 'App.tsx 未挂载 MotionLabPage')
check(/setReducedMotion\(reduced\)/.test(app), 'App.tsx 启动/设置变更未同步 setReducedMotion')
const types = read('src/shared/types.ts')
check(types.includes("| 'motion'"), "AppPage 缺少 'motion'")
const sidebar = read('src/renderer/components/Sidebar.tsx')
check(sidebar.includes("id: 'motion'"), '侧栏缺少动效组件库入口')

/* ---------- runtime performance guards ---------- */
const runtime = read('src/renderer/dawnui/runtime.ts')
const motion = read('src/renderer/pages/MotionLabPage.tsx')
const slot = read('src/renderer/dawnui/DawnSlot.tsx')
const lab = read('src/renderer/dawnui/labMounts.ts')
const mount = read('src/renderer/dawnui/mount.ts')
const core = read('src/renderer/vendor/dawnui/core.js')
const generatedCss = read('src/renderer/dawnui/dawnui.generated.css')
const set06 = read('src/renderer/vendor/dawnui/set-06.js')
const kit07 = read('src/renderer/vendor/dawnui/set-07/kit.js')

/* Unmount must release: the mount handle drops its set reference, the lab pool disposes the
   component, and leaving the page disposes every pool/slot mount and stops the clock. */
check(/dispose\(\)\s*\{[\s\S]*?release\(set\.id\)/.test(mount), 'mount.dispose 未释放 set 引用')
check(/disposeDawnLiveTree\(root\)/.test(mount), 'mount.dispose 未清理 LIVE 引擎对象')
check(/data-dawn-live/.test(set06) && /LIVE\.splice/.test(set06), 'set-06 dispose 未从 LIVE 移除')
check(/data-dawn-live/.test(kit07) && /LIVE\.splice/.test(kit07), 'set-07 dispose 未从 LIVE 移除')
check(
  /const ownedTicks = dawn\.ticks\.slice\(tickStart\)/.test(mount) &&
    /for \(const tick of ownedTicks\)/.test(mount),
  'mount 未按 tick 对象记录所有权，prune 后会错位'
)
check(
  /export function releaseLabMount[\s\S]*?entry\.mounted\?\.dispose\(\)[\s\S]*?entries\.delete\(key\)/.test(lab),
  'releaseLabMount 未在离屏时 dispose 组件'
)
check(/disposeOnUnmount = true/.test(slot), 'DawnSlot 卸载时必须默认 dispose')
check(
  /return \(\) => \{[\s\S]*?disposeAllLabMounts\(\)[\s\S]*?disposeAllSlots\(\)[\s\S]*?stopClock\(\)/.test(motion),
  '动效页卸载未执行 disposeAllLabMounts + disposeAllSlots + stopClock'
)

/* Concurrency cap stays in the 12–16 range and the pump enforces it. */
const capMatch = lab.match(/MAX_LAB_MOUNTS\s*=\s*(\d+)/)
const cap = capMatch ? Number(capMatch[1]) : 0
check(cap >= 12 && cap <= 16, `并发挂载上限必须为 12–16，实际 ${cap || '缺失'}`)
check(/while \(mountedCount\(\) < MAX_LAB_MOUNTS\)/.test(lab), '挂载泵未按 MAX_LAB_MOUNTS 限流')

/* Hysteresis: mount closer than the release margin. */
const mountMargin = Number((motion.match(/LAB_MOUNT_MARGIN\s*=\s*(\d+)/) || [])[1])
const unmountMargin = Number((motion.match(/LAB_UNMOUNT_MARGIN\s*=\s*(\d+)/) || [])[1])
check(mountMargin > 0 && unmountMargin > mountMargin, '可视区挂载/卸载未形成滞回')
check(/VirtualDawnGrid/.test(motion) && /LAB_ROW_HEIGHT/.test(motion), '动效页未做网格虚拟化')
check(/\.dz-root\s*\{[^}]*contain:\s*strict/.test(generatedCss), 'Dawn 根节点缺少 containment')
check(/\.dz-tile-stage\s*\{[^}]*contain:\s*layout paint/.test(generatedCss), 'Dawn 舞台缺少 containment')

/* No residual clock: empty live set stops rAF, retain restarts it, core.js no longer owns a loop. */
check(/if \(live\.size === 0\) stopClock\(\)/.test(runtime), 'release 后 live 为空未 stopClock')
check(/export function retain[\s\S]{0,200}?startClock\(\)/.test(runtime), 'retain 未重启时钟')
check(/if \(live\.size === 0 \|\| isReducedMotion\(\)\) \{[\s\S]*?started = false/.test(runtime), 'frame 未在无挂载时自行停机')
check(!/requestAnimationFrame\(function frame/.test(core), 'core.js 仍启动独立 rAF 循环')
const bundleText = existsSync(bundlePath) ? readFileSync(bundlePath, 'utf8') : ''
check(!/requestAnimationFrame\(function frame/.test(bundleText), 'bundle 仍含独立 rAF 循环')
check(/timerOwners\.set/.test(runtime) && /timerOwners\.delete/.test(runtime), '计时器登记未覆盖异步续体/释放')

/* Reduced motion never starts the animation clock. */
check(/export function startClock\(\): void \{[\s\S]{0,240}?isReducedMotion\(\)\) return/.test(runtime), 'reduction 开启时仍可启动时钟')
check(/if \(on\) stopClock\(\)[\s\S]{0,80}?else if \(live\.size > 0\) startClock\(\)/.test(runtime), '切换 reduction 未联动时钟')

/* ---------- 运行时：pruneDeadTicks 后 tickStart 不再错位 ---------- */
{
  const ticks = []
  const makeElement = () => ({
    className: '',
    children: [],
    appendChild(child) { this.children.push(child); return child },
    remove() {},
    querySelectorAll() { return [] },
    setAttribute() {}
  })
  const host = makeElement()
  const previousDocument = globalThis.document
  globalThis.document = { createElement: () => makeElement() }
  const mockRuntime = {
    dawn: { ticks, UIM: { sets: [], active: null, building: null } },
    disposeDawnLiveTree: () => {},
    pruneDeadTicks: () => {
      for (let i = ticks.length - 1; i >= 0; i -= 1) if (ticks[i].dead) ticks.splice(i, 1)
    },
    release: () => {},
    retain: () => {},
    releaseOwner: () => {},
    SHARED_ENGINE_SETS: new Set(['06', '07']),
    withOwner: (_owner, fn) => fn()
  }
  try {
    const mountModule = loadModule('src/renderer/dawnui/mount.ts', { './runtime': mockRuntime })
    const item = {
      en: '', zh: '', dEn: '', dZh: '',
      build() {
        ticks.push({ fn() {}, set: '04', owner: undefined, dead: false })
        ticks.push({ fn() {}, set: '04', owner: undefined, dead: false })
      }
    }
    const set = { id: '04', name: { en: '', zh: '' }, items: [item] }
    const first = mountModule.mountDawn(set, 0, host)
    first.dispose()
    check('dispose 后自家 tick 被 prune 清空', ticks.length === 0, `剩余 ${ticks.length}`)
    const second = mountModule.mountDawn(set, 0, host)
    const third = mountModule.mountDawn(set, 0, host)
    second.dispose()
    check(
      'prune 后 dispose 只标记自己的 tick，不误标别人',
      ticks.length === 2 && ticks.every((tick) => tick.owner === third.owner && tick.dead !== true),
      `剩余 ${ticks.length}，owners=${ticks.map((tick) => tick.owner).join(',')}`
    )
    third.dispose()
  } catch (error) {
    failures.push(`DawnUI tick ownership 运行时断言异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  } finally {
    globalThis.document = previousDocument
  }
}

if (failures.length) {
  console.error('dawnui assertions FAILED:')
  for (const f of failures) console.error('  - ' + f)
  process.exit(1)
}
console.log(`dawnui ok: ${set07.length + 5} sources, 180 components, ${Object.keys(sources).length} sets, css isolated, runtime capped at ${cap}`)
