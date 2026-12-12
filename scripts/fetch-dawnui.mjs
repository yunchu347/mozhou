/* Re-fetch the DawnUI files from the live site into src/renderer/vendor/dawnui.
   Nothing is overwritten silently: files whose bytes changed are listed so they can be reviewed first.
   Usage: node scripts/fetch-dawnui.mjs [--apply] */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const vendor = join(root, 'src/renderer/vendor/dawnui')
const BASE = 'https://dawnuix.vercel.app/'
const apply = process.argv.includes('--apply')

const SETS = ['04', '05', '06', '08']
const SET07 = `vernier-slider number-scrub push-range log-duration tape-picker ring-range fisheye-list
  safe-triangle-menu split-button tristate-check swipe-check sort-header format-mask ghost-complete
  token-search hotkey-recorder count-ring inline-edit intent-tooltip tree-branch find-bar index-scrubber
  ellipsis-pager sibling-crumbs detent-stepper aspect-lock unit-toggle reset-dot optimistic-switch
  guarded-switch priority-toolbar shortcut-reveal peek-link dismiss-chip spotlight-hint snooze-picker`
  .trim().split(/\s+/)

const files = [
  ['lib/core.js', 'core.js'],
  ...SETS.map((s) => [`lib/set-${s}.js`, `set-${s}.js`]),
  ...SETS.map((s) => [`lib/set-${s}.css`, `set-${s}.css`]),
  ['lib/base.css', 'base.css'],
  ['lib/set-07/kit.js', 'set-07/kit.js'],
  ['lib/set-07/kit.css', 'set-07/kit.css'],
  ...SET07.map((name, i) => [`lib/set-07/${String(i + 1).padStart(2, '0')}-${name}.js`, `set-07/${String(i + 1).padStart(2, '0')}-${name}.js`]),
  ['site/catalog.js', 'site-catalog.js'],
  ['LICENSE.md', 'LICENSE.md']
]

mkdirSync(join(vendor, 'set-07'), { recursive: true })

let changed = 0
let missing = 0
for (const [remote, local] of files) {
  const target = join(vendor, local)
  const response = await fetch(BASE + remote)
  if (!response.ok) {
    console.error(`FAIL ${remote}: HTTP ${response.status}`)
    missing += 1
    continue
  }
  const text = await response.text()
  const previous = existsSync(target) ? readFileSync(target, 'utf8') : null
  if (previous === text) continue
  changed += 1
  console.log(`${previous === null ? 'NEW ' : 'DIFF'} ${local} (${text.length} bytes)`)
  if (apply) writeFileSync(target, text, 'utf8')
}

console.log(`checked ${files.length} files, ${changed} differ, ${missing} failed${apply ? '' : ' — rerun with --apply to write'}`)
if (missing) process.exit(1)
