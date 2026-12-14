/**
 * LMS 提交接口白名单。设置里只允许两种形态：
 * 1) 空串：只走人工确认窗口；
 * 2) 以单个 `/` 开头的相对路径：运行时拼到 https://lms.ahmu.edu.cn；
 * 3) https://lms.ahmu.edu.cn 的同源绝对 URL（不许带账号、非默认端口）。
 * 其他协议、协议相对路径、外域一律拒绝，避免把 Cookie 发到非 LMS 站点。
 */
export const LMS_ORIGIN = 'https://lms.ahmu.edu.cn'

export function isAllowedLmsSubmitEndpoint(raw: string): boolean {
  const value = String(raw ?? '').trim()
  if (!value) return true
  // `//evil.example.com` 是协议相对 URL，不是站内相对路径。
  if (value.startsWith('//')) return false
  if (value.startsWith('/')) return true
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.hostname.toLowerCase() !== 'lms.ahmu.edu.cn') return false
  if (url.port && url.port !== '443') return false
  if (url.username || url.password) return false
  return true
}

/**
 * 使用前再次校验（防旧库脏值），并替换 {activityId} 占位符。
 * 返回 null 表示不允许请求，调用方必须直接拒绝且不读 Cookie。
 */
export function resolveLmsSubmitUrl(template: string, activityId: number): string | null {
  const value = String(template ?? '').trim()
  if (!value || !isAllowedLmsSubmitEndpoint(value)) return null
  const replaced = value.replace(/\{activityId\}/g, String(activityId))
  if (replaced.startsWith('/')) return `${LMS_ORIGIN}${replaced}`
  try {
    return new URL(replaced).toString()
  } catch {
    return null
  }
}

/** 只允许 LMS 同源 https 页面在提交窗口内导航。 */
export function isAllowedLmsNavigation(raw: string): boolean {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return false
    if (url.hostname.toLowerCase() !== 'lms.ahmu.edu.cn') return false
    // 与提交端点保持一致：非默认端口和 URL 内嵌账号都属于越权形态。
    if (url.port && url.port !== '443') return false
    if (url.username || url.password) return false
    return true
  } catch {
    return false
  }
}

/**
 * LMS 提交窗口的导航白名单：除 LMS 同源外，只额外放行学校统一身份认证
 * （authserver.ahmu.edu.cn）的 https 只读登录跳转，避免会话过期时窗口空白。
 * 其他外部域一律拒绝，且认证页只允许导航，不允许注入或提交。
 */
export function isAllowedLmsDraftNavigation(raw: string): boolean {
  if (isAllowedLmsNavigation(raw)) return true
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return false
    if (url.hostname.toLowerCase() !== 'authserver.ahmu.edu.cn') return false
    if (url.port && url.port !== '443') return false
    if (url.username || url.password) return false
    return true
  } catch {
    return false
  }
}
