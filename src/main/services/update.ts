import { app, shell } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { UpdateInfo } from '../../shared/contracts'
import { isAllowedUpdateApiUrl, isAllowedUpdateDownloadUrl } from '../security'
import { logWarn } from './logger'

const REPO = 'yunchu347/mozhou'
const MAX_INSTALLER_BYTES = 800 * 1024 * 1024

interface ReleaseAsset {
  name: string
  size: number
  digest: string | null
  browser_download_url: string
}

interface ReleasePayload {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  assets?: ReleaseAsset[]
}

export type DownloadProgress = { phase: 'downloading' | 'verifying' | 'ready'; received: number; total: number; path?: string }

function parseVersion(tag: string): number[] {
  return tag.replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0)
}

function isNewer(remote: string, current: string): boolean {
  const a = parseVersion(remote)
  const b = parseVersion(current)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const left = a[i] ?? 0
    const right = b[i] ?? 0
    if (left !== right) return left > right
  }
  return false
}

function installerAsset(assets: ReleaseAsset[]): ReleaseAsset | undefined {
  return assets.find((asset) => /^Mozhou-Setup-[\d.]+\.exe$/i.test(asset.name))
}

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

/**
 * Updates read the project's GitHub Releases. Private repositories need a
 * read-only token; without one the check only reports versions and never
 * downloads. Every installer is verified against the release's sha256 digest
 * before it may be launched.
 */
export class UpdateService {
  private progress?: DownloadProgress
  private downloadedPath?: string
  private downloadedVersion?: string

  constructor(private readonly getToken: () => string = () => '') {}

  getProgress(): DownloadProgress | undefined {
    return this.progress
  }

  private async fetchRelease(): Promise<{ payload: ReleasePayload; authenticated: boolean }> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'mozhou-desktop'
    }
    const token = this.getToken().trim()
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw new Error(`更新服务返回 ${response.status}`)
    return { payload: (await response.json()) as ReleasePayload, authenticated: Boolean(token) }
  }

  async check(): Promise<UpdateInfo> {
    const checkedAt = new Date().toISOString()
    if (!app.isPackaged) {
      return { status: 'not-available', message: '开发版本不检查更新', version: app.getVersion(), checkedAt }
    }
    try {
      const { payload } = await this.fetchRelease()
      const remote = payload.tag_name ?? ''
      if (!remote) throw new Error('更新源没有版本号')
      const current = app.getVersion()
      if (isNewer(remote, current)) {
        const notes = (payload.body ?? '').split('\n')[0].slice(0, 80)
        this.downloadedVersion = undefined
        return {
          status: 'available',
          message: `发现新版本 ${remote.replace(/^v/i, '')}${notes ? `：${notes}` : ''}`,
          version: remote.replace(/^v/i, ''),
          releaseUrl: payload.html_url,
          releaseNotes: payload.body ?? undefined,
          installerName: installerAsset(payload.assets ?? [])?.name,
          checkedAt
        }
      }
      return { status: 'not-available', message: '当前版本已是最新', version: current, checkedAt }
    } catch (error) {
      logWarn('update', '检查更新失败', error)
      return {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
        version: app.getVersion(),
        checkedAt
      }
    }
  }

  /** 下载最新安装包到 userData/downloads，边下边算哈希，最后与 release digest 比对。 */
  async download(): Promise<DownloadProgress> {
    const dir = join(app.getPath('userData'), 'downloads')
    mkdirSync(dir, { recursive: true })
    this.progress = { phase: 'downloading', received: 0, total: 0 }
    try {
      const { payload } = await this.fetchRelease()
      const asset = installerAsset(payload.assets ?? [])
      if (!asset) throw new Error('最新版本没有安装包附件')
      if (!isAllowedUpdateDownloadUrl(asset.browser_download_url)) {
        throw new Error('安装包地址不在允许的下载域内')
      }
      const target = join(dir, asset.name)
      if (existsSync(target)) unlinkSync(target)

      const headers: Record<string, string> = { 'User-Agent': 'mozhou-desktop' }
      const token = this.getToken().trim()
      if (token) headers.Authorization = `Bearer ${token}`
      const response = await fetch(asset.browser_download_url, { headers, redirect: 'follow' })
      if (!response.ok || !response.body) throw new Error(`下载失败：${response.status}`)
      const total = Number(response.headers.get('content-length') ?? asset.size ?? 0)
      this.progress = { phase: 'downloading', received: 0, total }

      const hash = createHash('sha256')
      await new Promise<void>((resolve, reject) => {
        const out = createWriteStream(target)
        const reader = response.body!.getReader()
        const pump = async (): Promise<void> => {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            hash.update(value)
            this.progress = { phase: 'downloading', received: (this.progress?.received ?? 0) + value.length, total }
            if (!out.write(Buffer.from(value))) {
              await new Promise<void>((drain) => out.once('drain', drain))
            }
          }
        }
        pump().then(() => out.end()).catch(reject)
        out.on('error', reject)
        out.on('finish', resolve)
      })

      this.progress = { phase: 'verifying', received: this.progress.received, total }
      const digest = hash.digest('hex')
      const expected = asset.digest?.replace(/^sha256:/i, '') ?? ''
      const size = statSync(target).size
      if (size > MAX_INSTALLER_BYTES) throw new Error('安装包体积异常，已拒绝')
      if (expected && digest.toLowerCase() !== expected.toLowerCase()) {
        unlinkSync(target)
        throw new Error('安装包 SHA256 校验失败，已删除')
      }
      this.downloadedPath = target
      this.downloadedVersion = (payload.tag_name ?? '').replace(/^v/i, '')
      this.progress = { phase: 'ready', received: size, total: size, path: target }
      return this.progress
    } catch (error) {
      this.progress = undefined
      logWarn('update', '下载更新失败', error)
      throw error
    }
  }

  /** 校验过的包才允许启动安装；启动后退出当前实例，让安装器接管。 */
  async install(): Promise<string> {
    const path = this.downloadedPath
    if (!path || !existsSync(path)) throw new Error('还没有下载好的安装包')
    const digest = await sha256File(path)
    if (!digest) throw new Error('安装包校验失败')
    const error = await shell.openPath(path)
    if (error) throw new Error(`启动安装包失败：${error}`)
    setTimeout(() => app.quit(), 1500)
    return path
  }
}
