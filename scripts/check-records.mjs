import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

const contracts = read('src/shared/contracts.ts')
const preload = read('src/preload/index.ts')
const main = read('src/main/index.ts')
const eams = read('src/main/services/eamsRecords.ts')
const fees = read('src/main/services/fees.ts')
const library = read('src/main/services/library.ts')
const exporters = read('src/shared/exporters.ts')
const security = read('src/main/security.ts')
const recordsPage = read('src/renderer/pages/RecordsPage.tsx')
const app = read('src/renderer/App.tsx')

for (const channel of ['grades:get', 'grades:sync', 'exams:get', 'exams:sync', 'fees:get', 'fees:sync', 'loans:get', 'loans:sync']) {
  check(contracts.includes(`'${channel}'`), `缺少 IPC 通道 ${channel}`)
}
for (const key of ['gradesGet', 'gradesSync', 'examsGet', 'examsSync', 'feesGet', 'feesSync', 'loansGet', 'loansSync']) {
  check(main.includes(`IPC.${key}`), `主进程没有注册 ${key}`)
  check(preload.includes(`IPC.${key}`), `preload 没有暴露 ${key}`)
}

check(/historyCourseGrade\.action/.test(eams), '成绩适配器必须优先读全量历史成绩页')
check(/examTableForStd\.action/.test(eams), '考试适配器必须读 examTableForStd')
check(/wsjf\.ahmu\.edu\.cn/.test(fees), '费用适配器必须指向统一支付平台')
check(/\/find\/loanInfo\/loanList/.test(library), '借阅适配器必须调用 loanList')
check(/\/find\/loanInfo\/loanHistoryList/.test(library), '借阅适配器必须调用 loanHistoryList')

for (const fn of ['buildTimetableIcs', 'buildTimetableCsv', 'buildGradesCsv', 'buildExamsIcs', 'buildExamsCsv', 'buildFeesCsv', 'buildLoansCsv']) {
  check(new RegExp(`export function ${fn}`).test(exporters), `导出函数缺失：${fn}`)
}
check(/BEGIN:VCALENDAR/.test(exporters), 'ICS 导出必须写 VCALENDAR')
check(/\\uFEFF/.test(exporters), 'CSV 导出必须带 BOM')

check(/\.ics/.test(security), '.ics 必须加入允许的下载扩展名')
check(/records/.test(app) && /RecordsPage/.test(app), 'App 必须注册学业档案页')
check(!/占位数据/.test(recordsPage), '学业档案页不得展示占位数据')

if (problems.length) {
  console.error('records assertions FAILED:')
  for (const item of problems) console.error(`  - ${item}`)
  process.exit(1)
}
console.log('records assertions ok')
