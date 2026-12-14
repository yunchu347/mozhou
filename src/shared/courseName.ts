/**
 * 教务/LMS 的上游数据偶尔把模板占位符（形如双花括号包住的 TERM 变量）塞进课程名。
 * 落库、缓存与渲染共用这一份清洗规则，避免同一门课在不同页面显示不一致。
 */
export function cleanCourseName(value: string): string {
  return value.replace(/\{\{[^}]+\}\}/g, '').trim() || value
}
