import { extname, resolve, sep } from 'node:path'

const WEBVIEW_HOSTS = [
  'ahmu.edu.cn',
  'libsp.cn',
  'chaoxing.com',
  'cnki.net',
  'wanfangdata.com.cn',
  'pubmed.ncbi.nlm.nih.gov'
]

const CREDENTIAL_HOSTS = ['ahmu.edu.cn']

const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024

const DOWNLOAD_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.txt', '.csv', '.md', '.ics',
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
 * 隐藏会话要跟着学校 SSO 走：图书馆 CAS 仍是 HTTP，但只允许 sso.ahmu.edu.cn
 * 和 10.41.16.1:8090 这两个校内地址，其他 HTTP 一律拒绝。
 */
export function isAllowedSessionUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol === 'https:') {
    return WEBVIEW_HOSTS.some((allowed) => hostMatches(url.hostname.toLowerCase(), allowed))
  }
  if (url.protocol === 'http:') {
    const host = url.hostname.toLowerCase()
    if (host === 'sso.ahmu.edu.cn') return true
    if (host === '10.41.16.1' && url.port === '8090') return true
  }
  return false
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

// --- PDF 应用内阅读：只读、只认 .pdf、限定目录、限体积 ---

/** 单个 PDF 允许的最大体积：100 MiB。 */
export const MAX_PDF_BYTES = 100 * 1024 * 1024

/** 只允许 .pdf 扩展名（大小写不敏感）。 */
export function isPdfPath(path: string): boolean {
  return extname(path).toLowerCase() === '.pdf'
}

function isUnder(root: string, target: string): boolean {
  const n = resolve(target)
  const r = resolve(root)
  return n === r || n.startsWith(`${r}${sep}`)
}

/**
 * 判定一个绝对路径是否落在允许的 PDF 根目录内。根目录由调用方给出（下载目录 /
 * Mozhou 下载目录 / 用户经对话框选择的文件所在目录）。任何 `..` 穿越、指向根目录
 * 之外、或非 .pdf 的路径都返回 false；不信任任何渲染进程传入的字符串。
 */
export function isAllowedPdfPath(target: string, roots: readonly string[]): boolean {
  if (typeof target !== 'string' || target.length === 0) return false
  if (!isPdfPath(target)) return false
  const normalized = resolve(target)
  // 显式拒绝残留的路径穿越片段（resolve 已消解，但作为纵深防御再断言一次）。
  if (normalized.split(/[\\/]+/).includes('..')) return false
  return roots.some((root) => isUnder(root, normalized))
}

/** 判定一个已落盘文件的可读体积是否超限。 */
export function isOversizedPdf(bytes: number): boolean {
  return !Number.isFinite(bytes) || bytes > MAX_PDF_BYTES
}
