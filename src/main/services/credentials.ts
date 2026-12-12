import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CredentialStatus } from '../../shared/types'

interface VaultEntry {
  username: string
  password: string
  updatedAt: string
}

interface VaultFile {
  version: 1
  entries: Record<string, VaultEntry>
}

const FILE = () => join(app.getPath('userData'), 'vault.bin')

function readVault(): VaultFile {
  const path = FILE()
  if (!existsSync(path)) return { version: 1, entries: {} }
  try {
    const encrypted = readFileSync(path, 'utf8').trim()
    if (!encrypted) return { version: 1, entries: {} }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows DPAPI is unavailable')
    }
    const decoded = safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
    const parsed = JSON.parse(decoded) as VaultFile
    if (parsed.version !== 1 || typeof parsed.entries !== 'object') throw new Error('unsupported vault format')
    return parsed
  } catch (error) {
    throw new Error(`无法读取加密凭据库：${error instanceof Error ? error.message : String(error)}`)
  }
}

function writeVault(vault: VaultFile): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('当前 Windows 环境未提供 DPAPI 加密，拒绝明文保存凭据')
  }
  const path = FILE()
  mkdirSync(dirname(path), { recursive: true })
  const plain = JSON.stringify(vault)
  const encrypted = safeStorage.encryptString(plain).toString('base64')
  writeFileSync(path, encrypted, { encoding: 'utf8', mode: 0o600 })
}

export class CredentialVault {
  status(host: string): CredentialStatus {
    try {
      const entry = readVault().entries[host]
      if (!entry) return { saved: false, username: '' }
      const visible = entry.username.length <= 4
        ? `${entry.username.slice(0, 1)}***`
        : `${entry.username.slice(0, 3)}****${entry.username.slice(-2)}`
      return { saved: true, username: visible, updatedAt: entry.updatedAt }
    } catch {
      return { saved: false, username: '' }
    }
  }

  get(host: string): { username: string; password: string } | null {
    const entry = readVault().entries[host]
    return entry ? { username: entry.username, password: entry.password } : null
  }

  set(host: string, username: string, password: string): CredentialStatus {
    const vault = readVault()
    const current = vault.entries[host]
    const finalUsername = username.trim() || current?.username || ''
    if (!finalUsername) throw new Error('请输入账号')
    if (!password) throw new Error('请输入密码')
    vault.entries[host] = {
      username: finalUsername,
      password,
      updatedAt: new Date().toISOString()
    }
    writeVault(vault)
    return this.status(host)
  }

  clear(host: string): CredentialStatus {
    const vault = readVault()
    delete vault.entries[host]
    writeVault(vault)
    return { saved: false, username: '' }
  }
}
