import { app, shell } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { UpdateInfo } from '../../shared/contracts'
import { isAllowedUpdateApiUrl, isAllowedUpdateDownloadUrl, isAllowedUpdatePageUrl } from '../security'
import { logInfo, logWarn } from './logger'

/**
 * 更新源是公开的 releases-only 仓库：任何人无需凭据即可检查与下载。
 * 仓库里只有构建产物，源码仍在私有仓库。
 */
const REPO = 'yunchu347/mozhou-releases'
const MAX_INSTALLER_BYTES = 800 * 1024 * 1024
const SUMS_NAME = 'SHA256SUMS.txt'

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

const INSTALLER_NAME = /^Mozhou-Setup-(\d+(?:\.\d+)*)\.exe$/i

function compareVersions(left: string, right: string): number {
  const a = parseVersion(left)
  const b = parseVersion(right)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function installerVersion(name: string): string | undefined {
  return INSTALLER_NAME.exec(name)?.[1]
}

function removeInstaller(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // Windows 上安装包可能正被占用；下次启动或用户手动清理即可。
  }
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
 * 匿名 API 有每 IP 每小时 60 次的上限，校园网出口 NAT 后面几十台机器会一起撞上。
 * 撞上限时改走网页的 latest 重定向：它不计入 API 配额，代价是拿不到 asset 元数据，
 * 所以此时必须用同一 release 里的 SHA256SUMS.txt 作为哈希来源，拿不到就拒绝安装。
 */
export class UpdateService {
  private progress?: DownloadProgress
  private downloadedPath?: string
  private downloadedVersion?: string
  /** 下载时校验通过的期望 SHA256，安装前必须重新计算并比对。 */
  private downloadedDigest?: string

  constructor() {
    // 能启动到新版本，说明上一轮安装已经落地；此时再清理旧版本安装包，避免过早删除。
    try {
      const moved = this.cleanupOldInstallers(app.getVersion())
      if (moved.length) logInfo('update', '启动后清理旧安装包', moved)
    } catch (error) {
      logWarn('update', '启动后清理旧安装包失败', error)
    }
  }

  getProgress(): DownloadProgress | undefined {
    return this.progress
  }

  private async fetchViaApi(): Promise<ReleasePayload> {
    const url = `https://api.github.com/repos/${REPO}/releases/latest`
    if (!isAllowedUpdateApiUrl(url)) throw new Error('更新源地址不在允许范围内')
    const response = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'mozhou-desktop' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw new Error(`更新服务返回 ${response.status}`)
    return (await response.json()) as ReleasePayload
  }

  private async fetchViaRedirect(): Promise<ReleasePayload> {
    // 带时间戳绕开 GitHub 对 /releases/latest 的边缘缓存：新版本发布后几分钟内缓存仍会指向旧标签。
    const url = `https://github.com/${REPO}/releases/latest?t=${Date.now()}`
    if (!isAllowedUpdatePageUrl(url)) throw new Error('更新源地址不在允许范围内')
    const response = await fetch(url, {
      headers: { 'User-Agent': 'mozhou-desktop' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000)
    })
    const location = response.headers.get('location') ?? ''
    const matched = /\/releases\/tag\/(v?[\d.]+)\/?$/.exec(location)
    if (!matched) throw new Error(`无法从重定向解析版本（${response.status}）`)
    const tag = matched[1]
    const version = tag.replace(/^v/i, '')
    const base = `https://github.com/${REPO}/releases/download/${tag}`
    return {
      tag_name: tag,
      name: `墨舟 ${version}`,
      body: '',
      html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
      assets: [
        { name: `Mozhou-Setup-${version}.exe`, size: 0, digest: null, browser_download_url: `${base}/Mozhou-Setup-${version}.exe` },
        { name: SUMS_NAME, size: 0, digest: null, browser_download_url: `${base}/${SUMS_NAME}` }
      ]
    }
  }

  private async fetchRelease(): Promise<ReleasePayload> {
    try {
      return await this.fetchViaApi()
    } catch (error) {
      logWarn('update', 'API 查询失败，改用 releases/latest 重定向', error)
      return await this.fetchViaRedirect()
    }
  }

  async check(): Promise<UpdateInfo> {
    const checkedAt = new Date().toISOString()
    if (!app.isPackaged) {
      return { status: 'not-available', message: '开发版本不检查更新', version: app.getVersion(), checkedAt }
    }
    try {
      const payload = await this.fetchRelease()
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

  /** 同一 release 里的 SHA256SUMS.txt 是 API 不可用时唯一的哈希来源。 */
  private async digestFromSums(assets: ReleaseAsset[], name: string): Promise<string> {
    const sums = assets.find((asset) => asset.name === SUMS_NAME)
    if (!sums) return ''
    if (!isAllowedUpdateDownloadUrl(sums.browser_download_url)) return ''
    const response = await fetch(sums.browser_download_url, {
      headers: { 'User-Agent': 'mozhou-desktop' },
      signal: AbortSignal.timeout(15_000)
    })
    if (!response.ok) return ''
    const text = await response.text()
    for (const line of text.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/)
      if (parts.length >= 2 && parts[parts.length - 1].replace(/^\*/, '') === name) {
        return parts[0].replace(/^sha256:/i, '').toLowerCase()
      }
    }
    return ''
  }

  /** 下载最新安装包到 userData/downloads，边下边算哈希，最后与 release digest 比对。 */
  async download(): Promise<DownloadProgress> {
    const dir = join(app.getPath('userData'), 'downloads')
    mkdirSync(dir, { recursive: true })
    this.downloadedPath = undefined
    this.downloadedVersion = undefined
    this.downloadedDigest = undefined
    this.progress = { phase: 'downloading', received: 0, total: 0 }
    try {
      const payload = await this.fetchRelease()
      const assets = payload.assets ?? []
      const asset = installerAsset(assets)
      if (!asset) throw new Error('最新版本没有安装包附件')
      if (!isAllowedUpdateDownloadUrl(asset.browser_download_url)) {
        throw new Error('安装包地址不在允许的下载域内')
      }
      const target = join(dir, asset.name)
      if (existsSync(target)) unlinkSync(target)

      const response = await fetch(asset.browser_download_url, {
        headers: { 'User-Agent': 'mozhou-desktop' },
        redirect: 'follow'
      })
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
      const expected = (asset.digest?.replace(/^sha256:/i, '') || (await this.digestFromSums(assets, asset.name))).toLowerCase()
      const size = statSync(target).size
      if (size > MAX_INSTALLER_BYTES) throw new Error('安装包体积异常，已拒绝')
      if (!expected) {
        unlinkSync(target)
        throw new Error('更新源没有提供 SHA256，安装包已删除')
      }
      if (digest.toLowerCase() !== expected) {
        unlinkSync(target)
        throw new Error('安装包 SHA256 校验失败，已删除')
      }
      this.downloadedPath = target
      this.downloadedVersion = (payload.tag_name ?? '').replace(/^v/i, '')
      this.downloadedDigest = digest.toLowerCase()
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
    const expected = this.downloadedDigest
    if (!expected) {
      removeInstaller(path)
      this.downloadedPath = undefined
      this.downloadedVersion = undefined
      this.downloadedDigest = undefined
      this.progress = undefined
      throw new Error('缺少下载记录中的 SHA256，安装包已删除')
    }
    const digest = await sha256File(path)
    if (!digest) throw new Error('安装包校验失败')
    if (digest.toLowerCase() !== expected) {
      try {
        unlinkSync(path)
      } catch {
        // 删除失败也要继续报错，不能把未通过校验的包交给安装器。
      }
      this.downloadedPath = undefined
      this.downloadedVersion = undefined
      this.downloadedDigest = undefined
      this.progress = undefined
      throw new Error('安装包 SHA256 与下载记录不一致，已删除')
    }
    const error = await shell.openPath(path)
    if (error) throw new Error(`启动安装包失败：${error}`)
    const keepVersion = this.downloadedVersion ?? app.getVersion()
    try {
      const moved = this.cleanupOldInstallers(keepVersion)
      if (moved.length) logInfo('update', '旧安装包已移入 downloads/old', moved)
    } catch (cleanupError) {
      logWarn('update', '旧安装包清理失败', cleanupError)
    }
    setTimeout(() => app.quit(), 1500)
    return path
  }

  /**
   * 只清理“已安装版本之外”的旧 installer.exe：先列出清单，再移入 downloads/old，
   * 文件仍可恢复。待安装包（downloadedPath）与同版本/更新版本的包一律保留。
   */
  cleanupOldInstallers(keepVersion: string): string[] {
    const dir = join(app.getPath('userData'), 'downloads')
    if (!existsSync(dir)) return []
    const listed: string[] = []
    for (const name of readdirSync(dir)) {
      const version = installerVersion(name)
      if (!version) continue
      if (compareVersions(version, keepVersion) >= 0) continue
      const full = join(dir, name)
      if (this.downloadedPath && resolve(full) === resolve(this.downloadedPath)) continue
      listed.push(name)
    }
    if (!listed.length) return []
    // 先清单：日志里能查到准备清理哪些包，出问题可追溯。
    logInfo('update', '旧安装包清理清单', listed)
    const batch = new Date().toISOString().replace(/[:.]/g, '-')
    const archiveDir = join(dir, 'old', batch)
    mkdirSync(archiveDir, { recursive: true })
    const moved: string[] = []
    for (const name of listed) {
      const from = join(dir, name)
      const to = join(archiveDir, name)
      try {
        renameSync(from, to)
        moved.push(name)
      } catch (error) {
        // 正在运行的安装包无法移动，跳过而不是强行删除。
        logWarn('update', `旧安装包清理失败：${name}`, error)
      }
    }
    if (moved.length) {
      try {
        writeFileSync(
          join(archiveDir, 'manifest.json'),
          JSON.stringify({ cleanedAt: new Date().toISOString(), keepVersion, moved }, null, 2),
          'utf8'
        )
      } catch (error) {
        logWarn('update', '旧安装包清理清单写入失败', error)
      }
    }
    return moved
  }
}
