/**
 * Spike: can pdfjs-dist 6.x extract Chinese text inside Electron 45 main process?
 *
 * Run with the repo's Electron (NOT with node — the point is the Electron main
 * runtime):
 *
 *   Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 *   .\node_modules\electron\dist\electron.exe scripts\spike-pdf-text.mjs
 *
 * Fixtures are generated at runtime from Chromium itself:
 *   - normal.pdf: A4 page with Chinese text -> must return the text;
 *   - scan.pdf:   A4 page with only vector shapes -> no text layer;
 *   - broken.pdf: garbage bytes with a %PDF- header -> must fail cleanly.
 * If SPIKE_PYTHON points at a Python with pypdf, encrypted.pdf is also
 * produced and checked for a PasswordException.
 */
import { app, BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(tmpdir(), `mozhou-pdf-text-spike-${Date.now()}`)
mkdirSync(outDir, { recursive: true })
const traceFile = join(outDir, 'debug.log')
function trace(message) {
  try {
    writeFileSync(traceFile, `${new Date().toISOString()} ${message}\n`, { flag: 'a' })
  } catch {
    // best effort
  }
}

const report = {
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  outDir,
  steps: {},
  worker: {},
  limits: {},
  encrypted: { state: 'skipped' },
  errors: []
}

function fail(step, error) {
  report.errors.push(`${step}: ${error instanceof Error ? error.message : String(error)}`)
}

async function renderPdfs(fixtures) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  const files = []
  try {
    for (const [name, html] of fixtures) {
      const htmlFile = join(outDir, name.replace(/\.pdf$/, '.html'))
      writeFileSync(htmlFile, html, 'utf8')
      await win.loadURL(pathToFileURL(htmlFile).toString())
      const bytes = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
      const file = join(outDir, name)
      writeFileSync(file, bytes)
      files.push(file)
    }
    return files
  } finally {
    win.destroy()
  }
}

async function extract(file, { workerSrc } = {}) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerSrc).toString()
  const data = new Uint8Array(readFileSync(file))
  const loading = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true })
  const doc = await loading.promise
  const pages = []
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    const text = content.items.map((item) => ('str' in item ? item.str : '')).join('')
    pages.push({ page: i, chars: text.length, preview: text.slice(0, 120) })
    page.cleanup()
  }
  await loading.destroy()
  return { pages, totalChars: pages.reduce((sum, page) => sum + page.chars, 0) }
}

function classifyError(error) {
  return {
    name: error?.name ?? 'Error',
    message: error?.message ?? String(error)
  }
}

async function main() {
  trace('main start')
  // Electron quits by default when the last window closes; keep the process
  // alive so extraction can run after the fixture window is destroyed.
  app.on('window-all-closed', () => {})
  await app.whenReady()
  trace('app ready')

  // --- fixtures ---------------------------------------------------------
  const [normal, scan] = await renderPdfs([
    ['normal.pdf', `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
     <style>body{font-family:"Microsoft YaHei",sans-serif;font-size:18px;line-height:1.8}</style>
     <h1>墨舟 PDF 文本提取测试</h1>
     <p>这是一段用于验证中文文本提取的正文，包含标点符号与数字 2026。</p>
     <p>第二段：全文检索需要把 PDF 文本写入 SQLite FTS5 trigram 索引。</p></html>`],
    ['scan.pdf', `<!doctype html><html><meta charset="utf-8">
     <body style="margin:0"><svg width="794" height="1123" xmlns="http://www.w3.org/2000/svg">
     <rect width="100%" height="100%" fill="#fff"/>
     <rect x="80" y="80" width="600" height="120" fill="#333"/>
     <circle cx="400" cy="500" r="180" fill="#777"/>
     </svg></body></html>`]
  ])
  trace(`fixtures rendered: ${normal}, ${scan}`)
  const broken = join(outDir, 'broken.pdf')
  writeFileSync(broken, Buffer.from('%PDF-1.7\nthis is not a real pdf body\n%%EOF', 'utf8'))

  // --- normal Chinese PDF ----------------------------------------------
  try {
    const result = await extract(normal)
    report.steps.normal = {
      ok: result.totalChars > 0,
      totalChars: result.totalChars,
      pages: result.pages
    }
  } catch (error) {
    report.steps.normal = { ok: false, error: classifyError(error) }
  }

  // --- scanned / no text layer -----------------------------------------
  try {
    const result = await extract(scan)
    report.steps.scan = { ok: result.totalChars === 0, totalChars: result.totalChars, pages: result.pages }
  } catch (error) {
    report.steps.scan = { ok: false, error: classifyError(error) }
  }

  // --- corrupted --------------------------------------------------------
  try {
    const result = await extract(broken)
    report.steps.broken = { ok: false, unexpected: result }
  } catch (error) {
    report.steps.broken = { ok: true, rejected: classifyError(error) }
  }

  // --- encrypted (optional, pypdf) -------------------------------------
  const python = process.env.SPIKE_PYTHON
  if (python) {
    try {
      const encrypted = join(outDir, 'encrypted.pdf')
      execFileSync(python, [
        '-c',
        [
          'import sys',
          'from pypdf import PdfReader, PdfWriter',
          'reader = PdfReader(sys.argv[1])',
          'writer = PdfWriter()',
          '[writer.add_page(p) for p in reader.pages]',
          'writer.encrypt("secret")',
          'writer.write(sys.argv[2])'
        ].join('\n'),
        normal,
        encrypted
      ], { stdio: 'pipe' })
      try {
        const result = await extract(encrypted)
        report.encrypted = { state: 'unexpected-success', result }
      } catch (error) {
        report.encrypted = { state: 'rejected', error: classifyError(error) }
      }
    } catch (error) {
      report.encrypted = { state: 'fixture-failed', error: classifyError(error) }
    }
  }

  // --- explicit worker file --------------------------------------------
  try {
    const workerFile = resolve(root, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')
    const result = await extract(normal, { workerSrc: workerFile })
    report.worker = {
      workerSrc: workerFile,
      ok: result.totalChars > 0,
      totalChars: result.totalChars
    }
  } catch (error) {
    report.worker = { ok: false, error: classifyError(error) }
  }

  // --- runtime facts for packaging -------------------------------------
  try {
    const ts = (await import('typescript')).default
    const securitySource = readFileSync(resolve(root, 'src/main/security.ts'), 'utf8')
    const compiled = ts.transpileModule(securitySource, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
    }).outputText
    const securityModule = await import(
      `data:text/javascript;base64,${Buffer.from(compiled, 'utf8').toString('base64')}`
    )
    const { MAX_PDF_BYTES, isOversizedPdf, isAllowedPdfPath, isPdfPath } = securityModule
    const roots = [join(outDir, 'downloads'), join(outDir, 'downloads', 'Mozhou')]
    report.limits = {
      maxPdfBytes: MAX_PDF_BYTES,
      overBoundaryRejected: isOversizedPdf(MAX_PDF_BYTES + 1),
      atBoundaryAllowed: isOversizedPdf(MAX_PDF_BYTES) === false,
      nanRejected: isOversizedPdf(Number.NaN),
      pdfExtension: isPdfPath('a.PDF') && !isPdfPath('a.txt'),
      insideRoot: isAllowedPdfPath(join(roots[0], 'a.pdf'), roots),
      outsideRootRejected: !isAllowedPdfPath(join(outDir, 'a.pdf'), roots),
      traversalRejected: !isAllowedPdfPath(join(roots[0], '..', 'x.pdf'), roots)
    }
  } catch (error) {
    report.limits = { error: classifyError(error) }
  }

  report.runtime = {
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
    pdfjsEntry: fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')),
    pdfjsWorker: fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'))
  }

  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.error(`SPIKE_PDF_TEXT_RESULT ${JSON.stringify(report, null, 2)}`)
  trace('report written')
  app.quit()
}

process.on('uncaughtException', (error) => {
  trace(`uncaught: ${error?.stack ?? error}`)
})
process.on('unhandledRejection', (error) => {
  trace(`unhandled: ${error?.stack ?? error}`)
})

main().catch((error) => {
  fail('fatal', error)
  trace(`fatal: ${error?.stack ?? error}`)
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.error(`SPIKE_PDF_TEXT_RESULT ${JSON.stringify(report, null, 2)}`)
  app.exit(1)
})
