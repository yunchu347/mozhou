/**
 * CSV 公式注入防护：Excel/WPS 会把以 =、+、-、@、制表符或回车开头的单元格
 * 当成公式执行。所有导出单元格在加引号前先补一个单引号，强制按文本处理。
 */
const FORMULA_PREFIX = /^[=+\-@\t\r]/

export function sanitizeCsvCell(value: unknown): string {
  const text = String(value ?? '')
  return FORMULA_PREFIX.test(text) ? `'${text}` : text
}
