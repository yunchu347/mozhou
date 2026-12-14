import type { PdfTextState } from '../../shared/types'

/**
 * PDF 文本提取的纯函数层：不依赖 Electron / pdfjs-dist，便于 check-pdf.mjs
 * 用 TypeScript 编译后直接做语义断言（与 security.ts 的守卫同一测试模式）。
 */

export interface PdfErrorClassification {
  state: PdfTextState
  message: string
}

/** 把 pdfjs-dist 抛出的异常映射成用户可读的明确状态。 */
export function classifyPdfError(error: unknown): PdfErrorClassification {
  const name =
    error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name ?? '') : ''
  const rawMessage =
    error && typeof error === 'object' && 'message' in error ? String((error as { message?: unknown }).message ?? '') : ''
  if (name === 'PasswordException') {
    return { state: 'encrypted', message: 'PDF 已加密，需要密码后才能提取文本' }
  }
  if (name === 'InvalidPDFException') {
    return { state: 'corrupt', message: 'PDF 结构损坏，无法解析' }
  }
  if (name === 'MissingPDFException') {
    return { state: 'error', message: 'PDF 文件不存在或已被移动' }
  }
  return { state: 'error', message: rawMessage || 'PDF 文本提取失败' }
}

/** 单页文本清洗：去掉 NUL，合并横向空白，保留换行；中文之间不插空格。 */
export function normalizePageText(raw: string): string {
  return String(raw ?? '')
    .replace(/\u0000/g, '')
    .replace(/[ \t\u00a0\u3000]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 所有页都没有文字，判定为无文本层（扫描件/纯图形 PDF）。 */
export function isNoTextLayer(pages: readonly string[]): boolean {
  return pages.every((page) => normalizePageText(page).length === 0)
}

/** 围绕命中词截一段摘要；找不到词时退回页首。 */
export function buildSnippet(text: string, query: string, radius = 40): string {
  const clean = normalizePageText(text).replace(/\n+/g, ' ')
  const keyword = query.trim()
  if (!clean) return ''
  const index = keyword ? clean.toLowerCase().indexOf(keyword.toLowerCase()) : -1
  if (index < 0) return clean.length > radius * 2 ? `${clean.slice(0, radius * 2)}…` : clean
  const start = Math.max(0, index - radius)
  const end = Math.min(clean.length, index + keyword.length + radius)
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`
}
