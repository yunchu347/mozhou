import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const contracts = read('src/shared/contracts.ts')
const doc = read('docs/IPC.md')
const block = contracts.match(/export const IPC = \{([\s\S]*?)\} as const/)?.[1] ?? ''
const channels = [...block.matchAll(/^\s{2}(\w+):\s*'([^']+)'/gm)].map(([, , channel]) => channel)

// 空解析、数量漂移或重复键都会让「docs 包含全部通道」变成假通过，先钉死基数。
const EXPECTED_CHANNELS = 76
if (channels.length !== EXPECTED_CHANNELS) {
  throw new Error(`IPC channel count mismatch: expected ${EXPECTED_CHANNELS}, got ${channels.length}`)
}
const duplicates = channels.filter((channel, index) => channels.indexOf(channel) !== index)
if (duplicates.length > 0) {
  throw new Error(`duplicate IPC channels: ${[...new Set(duplicates)].join(', ')}`)
}
const missing = channels.filter((channel) => !doc.includes(`\`${channel}\``))
if (missing.length > 0) throw new Error(`docs/IPC.md missing channels: ${missing.join(', ')}`)
console.log(`ipc docs ok: ${channels.length} channels`)
