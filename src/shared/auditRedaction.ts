/**
 * 审计详情脱敏：审计行可能来自任意调用点，键名里带 key/token/secret/password
 * 的值一律掩码；长度像 base64/hex 的连续串也按敏感值处理。渲染层导出 CSV 时
 * 会再跑一次同样的规则，防止旧库里残留的未脱敏行被原样带出去。
 */
export const AUDIT_MASK = '[已脱敏]'

const SENSITIVE_KEY = /(key|token|secret|password)/i
const LONG_SECRET = /^[A-Za-z0-9+/_=-]{40,}$/

function redactValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return LONG_SECRET.test(value) ? AUDIT_MASK : value
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item))
  }
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      output[key] = SENSITIVE_KEY.test(key) ? AUDIT_MASK : redactValue(item)
    }
    return output
  }
  return value
}

/** 对一条审计 detail 做结构化脱敏；不是 JSON 的文本走键名/长密钥正则兜底。 */
export function redactAuditDetail(detail: string): string {
  const text = String(detail ?? '')
  if (!text) return ''
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed && typeof parsed === 'object') return JSON.stringify(redactValue(parsed))
  } catch {
    // 非 JSON 文本继续走下面的文本规则。
  }
  return text
    .replace(
      /((?:[A-Za-z0-9_.-]*(?:key|token|secret|password)[A-Za-z0-9_.-]*)"?\s*[:=]\s*)("?[^",\s}]+"?)/gi,
      `$1${AUDIT_MASK}`
    )
    .replace(/[A-Za-z0-9+/_=-]{40,}={0,2}/g, AUDIT_MASK)
}
