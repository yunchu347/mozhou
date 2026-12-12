import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const contracts = read('src/shared/contracts.ts')
const register = read('src/main/ipc/register.ts')
const preload = read('src/preload/index.ts')
const main = read('src/main/index.ts')
const renderer = read('src/renderer/App.tsx')

const block = contracts.match(/export const IPC = \{([\s\S]*?)\} as const/)?.[1] ?? ''
const entries = [...block.matchAll(/^\s{2}(\w+):\s*'([^']+)'/gm)]
if (!entries.length) throw new Error('IPC contract has no channels')
const channels = entries.map(([, , channel]) => channel)
if (new Set(channels).size !== channels.length) throw new Error('duplicate IPC channels')
for (const [, key, channel] of entries) {
  if (!main.includes(`IPC.${key}`) && !main.includes(`'${channel}'`)) {
    throw new Error(`IPC ${key} (${channel}) is not registered`)
  }
  if (!preload.includes(`IPC.${key}`) && !preload.includes(`'${channel}'`)) {
    throw new Error(`IPC ${key} (${channel}) is not exposed by preload`)
  }
}
if (!preload.includes("contextBridge.exposeInMainWorld('mozhou'")) throw new Error('preload bridge missing')
if (/nodeIntegration:\s*true/.test(main) || /nodeIntegration:\s*true/.test(renderer)) {
  throw new Error('nodeIntegration must stay disabled')
}
if (!register.includes('ipcMain.handle')) throw new Error('IPC register must own ipcMain.handle')
console.log(`contracts ok: ${entries.length} channels`)
