import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const contracts = read('src/shared/contracts.ts')
const doc = read('docs/IPC.md')
const block = contracts.match(/export const IPC = \{([\s\S]*?)\} as const/)?.[1] ?? ''
const channels = [...block.matchAll(/^\s{2}(\w+):\s*'([^']+)'/gm)].map(([, , channel]) => channel)
const missing = channels.filter((channel) => !doc.includes(`\`${channel}\``))
if (missing.length > 0) throw new Error(`docs/IPC.md missing channels: ${missing.join(', ')}`)
console.log(`ipc docs ok: ${channels.length} channels`)
