/**
 * Spike harness: does Electron 45.6.2's bundled Chromium render a local PDF in a
 * BrowserWindow without pdf.js? It boots a headless-ish window pointed at a tiny
 * generated PDF, then probes the DOM to see whether the Chrome PDF viewer
 * (chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai, an <embed type="application/pdf">)
 * mounted. Prints a JSON verdict and exits non-zero on failure.
 *
 * Run: node scripts/spike-pdf-viewer.cjs  (from the project root)
 */
const { app, BrowserWindow, session } = require('electron')
const { writeFileSync, mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')

// A minimal, valid single-page PDF (no external resources).
const MINIMAL_PDF = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 62 >>
stream
BT /F1 24 Tf 40 120 Td (Mozhou PDF Spike) Tj ET
endstream
endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R /Size 6 >>
%%EOF
`

const dir = mkdtempSync(join(tmpdir(), 'mozhou-pdf-spike-'))
const pdfPath = join(dir, 'spike.pdf')
writeFileSync(pdfPath, MINIMAL_PDF)

app.commandLine.appendSwitch('disable-gpu')

app.whenReady().then(async () => {
  const verdict = { electron: process.versions.electron, chrome: process.versions.chrome, pluginsEnabled: true }
  session.defaultSession.setPermissionRequestHandler((_c, _p, cb) => cb(false))
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      plugins: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  let failed = null
  try {
    await win.loadURL('file://' + pdfPath.replace(/\\/g, '/'))
    // Give the PDF viewer a moment to mount its embed/frame.
    await new Promise((r) => setTimeout(r, 4000))
    // The built-in viewer swaps the top document for a chrome-extension frame
    // that hosts an <embed type="application/pdf">. Probe the top doc AND every
    // frame so we catch the viewer wherever it actually mounted.
    const frames = win.webContents.mainFrame.frames
    let frameProbe = []
    for (const f of frames) {
      try {
        const r = await f.executeJavaScript(`(() => {
          const embed = document.querySelector('embed[type="application/pdf"], embed#plugin')
          return {
            url: location.href,
            hasPdfEmbed: !!embed,
            embedType: embed ? embed.getAttribute('type') : null,
            bodyLen: document.body ? document.body.innerHTML.length : 0
          }
        })()`)
        frameProbe.push(r)
      } catch (_e) {
        frameProbe.push({ url: '(inaccessible)', error: true })
      }
    }
    const top = await win.webContents.executeJavaScript(`({
      url: location.href,
      contentType: document.contentType || null,
      hasPdfEmbed: !!document.querySelector('embed[type="application/pdf"]'),
      plugins: navigator.plugins ? navigator.plugins.length : 0,
      pdfPlugin: !!(navigator.plugins && Array.prototype.some.call(navigator.plugins, p => /pdf|chrome pdf/i.test(p.name)))
    })`)
    verdict.top = top
    verdict.frames = frameProbe
    verdict.rendersPdf = Boolean(
      top.hasPdfEmbed ||
      top.pdfPlugin ||
      frameProbe.some((f) => f && f.hasPdfEmbed) ||
      top.contentType === 'application/pdf'
    )
  } catch (error) {
    failed = String(error && error.stack ? error.stack : error)
  } finally {
    win.destroy()
  }
  verdict.error = failed
  console.log('SPIKE_RESULT ' + JSON.stringify(verdict))
  app.exit(verdict.rendersPdf && !failed ? 0 : 1)
})
