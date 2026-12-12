import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const service = readFileSync(resolve(root, 'src/main/services/jwgl.ts'), 'utf8')
const shared = readFileSync(resolve(root, 'src/shared/timetable.ts'), 'utf8')
for (const token of ['TaskActivity', 'unitCount', 'weekMask', 'courseTableForStd.action', 'semesterCalendar']) {
  if (!service.includes(token)) throw new Error(`jwgl service missing ${token}`)
}
for (const token of ['weeksFromMask', 'weekNumberFromStart', 'isWeekActive']) {
  if (!shared.includes(token)) throw new Error(`timetable helpers missing ${token}`)
}
if (!service.includes("unit + 1") || !service.includes('weeksFromMask')) {
  throw new Error('timetable parser must convert zero-based sections and week masks')
}
console.log('timetable contract ok')
