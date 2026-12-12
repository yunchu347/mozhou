import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = JSON.parse(readFileSync(resolve(root, 'src/shared/ehall_services.json'), 'utf8'))
if (data.count !== 54 || !Array.isArray(data.services) || data.services.length !== 54) {
  throw new Error(`expected 54 ehall services, got ${data.count}/${data.services?.length}`)
}
if (data.services.some((service) => !service.id || !service.title || !service.url)) {
  throw new Error('catalog has a service without id/title/url')
}
const details = JSON.parse(readFileSync(resolve(root, 'src/shared/ehall_details.json'), 'utf8'))
if (details.count !== data.count || !Array.isArray(details.services) || details.services.length !== data.count) {
  throw new Error(`expected ${data.count} ehall details, got ${details.count}/${details.services?.length}`)
}
const missing = data.services.filter((service) => {
  const detail = details.services.find((item) => item.id === service.id)
  return !detail || !detail.title || !detail.sections?.length
})
if (missing.length) throw new Error(`missing ehall details: ${missing.map((service) => service.title).join(', ')}`)
console.log(`catalog ok: ${data.services.length} services, ${details.services.length} native guides`)
