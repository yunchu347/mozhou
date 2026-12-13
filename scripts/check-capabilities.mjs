import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(resolve(root, 'src/renderer/pages/PortalSystemPage.tsx'), 'utf8')
if (/\bready\s*:/.test(source)) throw new Error('PortalSystemPage still uses legacy ready flags')
const states = [...source.matchAll(/dataState:\s*'([^']+)'/g)].map((match) => match[1])
if (!states.length) throw new Error('PortalSystemPage has no dataState declarations')
for (const state of states) {
  if (!['live', 'ready', 'shell', 'planned'].includes(state)) throw new Error(`unknown dataState: ${state}`)
}
const liveCount = states.filter((state) => state === 'live').length
if (liveCount > 6) throw new Error('too many actions claim live data without an adapter')
if (!source.includes('onOpenWorkspace') || !source.includes('onOpenTimetable')) {
  throw new Error('portal system must expose workspace and timetable actions')
}
console.log(`capability states ok: ${states.length} actions, ${liveCount} live`)
