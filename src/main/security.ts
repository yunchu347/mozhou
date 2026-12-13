import { extname } from 'node:path'

const WEBVIEW_HOSTS = [
  'ahmu.edu.cn',
  'cnki.net',
  'wanfangdata.com.cn',
  'pubmed.ncbi.nlm.nih.gov'
]

const CREDENTIAL_HOSTS = ['ahmu.edu.cn']

const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024

const DOWNLOAD_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.txt', '.csv', '.md',
  '.png', '.jpg', '.jpeg', '.gif', '.webp'
])

const BLOCKED_OPEN_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.ps1', '.js', '.vbs', '.scr', '.msi',
  '.com', '.dll', '.lnk', '.reg', '.jar'
])

function hostMatches(hostname: string, allowed: string): boolean {
  return hostname === allowed || hostname.endsWith(`.${allowed}`)
}

function parseHttps(raw: string): URL | null {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

export function isAllowedWebviewUrl(raw: string): boolean {
  const url = parseHttps(raw)
  if (!url) return false
  return WEBVIEW_HOSTS.some((allowed) => hostMatches(url.hostname.toLowerCase(), allowed))
}

/**
 * Credentials are only auto-filled into AHMU pages, never into CNKI or any
 * third-party site that happens to be allowed in the webview.
 */
export function isAllowedCredentialUrl(raw: string): boolean {
  const url = parseHttps(raw)
  if (!url) return false
  return CREDENTIAL_HOSTS.some((allowed) => hostMatches(url.hostname.toLowerCase(), allowed))
}

/**
 * The single guard in front of every credential fill in a hidden window: it
 * refuses when the page has navigated off the school's own domain, which is the
 * difference between a login form and a phishing page that looks like one.
 */
export function assertCredentialHost(raw: string): void {
  if (!isAllowedCredentialUrl(raw)) {
    throw new Error(`拒绝向非学校页面填写凭据：${raw}`)
  }
}

export function isSafeExternalUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function isAllowedDownloadName(name: string): boolean {
  return DOWNLOAD_EXTENSIONS.has(extname(name).toLowerCase())
}

export function isAllowedDownloadSource(raw: string): boolean {
  const url = parseHttps(raw)
  if (!url) return false
  return WEBVIEW_HOSTS.some((allowed) => hostMatches(url.hostname.toLowerCase(), allowed))
}

export function isOversizedDownload(totalBytes: number): boolean {
  return Number.isFinite(totalBytes) && totalBytes > MAX_DOWNLOAD_BYTES
}

export function sanitizeDownloadName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').replace(/^\.+/, '').trim()
  return cleaned || `mozhou-download-${Date.now()}`
}

export function isBlockedOpenExtension(path: string): boolean {
  return BLOCKED_OPEN_EXTENSIONS.has(extname(path).toLowerCase())
}

/** 更新包只认 GitHub 的两个下载域，别的一律不下。 */
const UPDATE_HOSTS = ['github.com', 'uploads.github.com', 'objects.githubusercontent.com']

export function isAllowedUpdateDownloadUrl(raw: string): boolean {
  const url = parseHttps(raw)
  if (!url) return false
  return UPDATE_HOSTS.includes(url.hostname.toLowerCase())
}

/** 更新源只认 GitHub API，防设置被改成内网地址往本机灌包。 */
export function isAllowedUpdateApiUrl(raw: string): boolean {
  const url = parseHttps(raw)
  if (!url) return false
  return url.hostname.toLowerCase() === 'api.github.com'
}

/** API 配额用尽时的备用版本查询只认 github.com 的 releases 页面。 */
export function isAllowedUpdatePageUrl(raw: string): boolean {
  const url = parseHttps(raw)
  if (!url) return false
  return url.hostname.toLowerCase() === 'github.com' && url.pathname.includes('/releases/')
}
