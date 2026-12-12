import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const pkg = JSON.parse(read('package.json'))
const readme = read('README.md')
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error(`invalid package version: ${pkg.version}`)
if (!readme.includes(pkg.version)) throw new Error(`README must mention ${pkg.version}`)
if (/Mozhou-Setup-1\.2\.0\.exe/.test(readme)) throw new Error('README still points at the old 1.2.0 installer')
if (!readme.includes('Mozhou-Setup-<version>.exe') && !readme.includes('Mozhou-Setup-${version}.exe')) {
  throw new Error('README must describe versioned installer output')
}
console.log(`release metadata ok: ${pkg.version}`)
