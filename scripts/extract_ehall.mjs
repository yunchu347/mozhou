#!/usr/bin/env node
/**
 * Extract the ehall service guide content from the authenticated webview.
 *
 * The app's `persist:mozhou` session is already signed in. This script connects
 * to its CDP webview target, fetches every guide page same-origin, and writes a
 * compact structured JSON file used by the native service detail screen.
 *
 * Usage: CDP_ENDPOINT=http://127.0.0.1:9224 node scripts/extract_ehall.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const catalog = JSON.parse(readFileSync(resolve(root, 'src/shared/ehall_services.json'), 'utf8'))
const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9224'

async function getWebviewTarget() {
  const response = await fetch(`${endpoint}/json/list`)
  const targets = await response.json()
  const target = targets.find((item) => item.type === 'webview' && item.url.includes('ehall.ahmu.edu.cn'))
  if (!target) throw new Error('no authenticated ehall webview target; open 办事大厅 in the app first')
  return target
}

async function main() {
  const target = await getWebviewTarget()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })

  let counter = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (!message.id) return
    const item = pending.get(message.id)
    if (!item) return
    pending.delete(message.id)
    if (message.error) item.reject(new Error(message.error.message))
    else item.resolve(message.result)
  }

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++counter
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })

  const ids = catalog.services.map((service) => service.id)
  const expression = `(async () => {
    const ids = ${JSON.stringify(ids)};
    const out = [];
    for (const id of ids) {
      try {
        const response = await fetch('/ahmu_portal/guide.do?id=' + encodeURIComponent(id), { credentials: 'same-origin' });
        const html = await response.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const clean = (value) => (value || '').replace(/\\s+/g, ' ').trim();
        const title = clean(doc.querySelector('.title-h2')?.textContent);
        const meta = {};
        doc.querySelectorAll('.top-nav-box p').forEach((p) => {
          const text = clean(p.textContent);
          const index = text.indexOf('：');
          if (index > 0) meta[text.slice(0, index)] = text.slice(index + 1);
        });
        const sections = [];
        doc.querySelectorAll('.neu-guide-left .left-nav').forEach((li) => {
          const clone = li.cloneNode(true);
          clone.querySelector('h3')?.remove();
          sections.push({
            heading: clean(li.querySelector('h3')?.textContent),
            body: (clone.textContent || '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim()
          });
        });
        const info = {};
        doc.querySelectorAll('.neu-guide-right .right-nav').forEach((li) => {
          const heading = clean(li.querySelector('h3')?.textContent);
          if (heading) info[heading] = clean(li.querySelector('p')?.textContent);
        });
        const flows = [];
        doc.querySelectorAll('#cont_one_1 .flow li, #cont_one_1 .flow p').forEach((node) => {
          const text = clean(node.textContent);
          if (text) flows.push(text);
        });
        const materials = [];
        doc.querySelectorAll('#cont_one_2 table.data tr').forEach((row) => {
          const cells = [...row.querySelectorAll('th,td')].map((cell) => clean(cell.textContent));
          if (cells.some(Boolean)) materials.push(cells);
        });
        const faq = clean(doc.querySelector('#cont_one_3')?.textContent);
        const applyButton = [...doc.querySelectorAll('input[type=button]')].find((button) => (button.value || '').includes('办理'));
        const onclick = applyButton?.getAttribute('onclick') || '';
        const applyMatch = onclick.match(/jump_open\\('([^']+)'\\)/);
        out.push({
          id,
          status: response.status,
          title,
          meta,
          sections: sections.filter((section) => section.heading),
          info,
          flows,
          materials,
          faq: faq && faq !== '无' ? faq : '',
          applyUrl: applyMatch ? applyMatch[1] : ''
        });
      } catch (error) {
        out.push({ id, status: 0, error: String(error) });
      }
    }
    return out;
  })()`

  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true
  })
  ws.close()

  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  }
  const records = result.result?.value
  if (!Array.isArray(records)) throw new Error('unexpected extraction result')
  const output = { extractedAt: new Date().toISOString(), count: records.length, services: records }
  const targetPath = resolve(root, 'src/shared/ehall_details.json')
  writeFileSync(targetPath, JSON.stringify(output, null, 2), 'utf8')
  console.log(`wrote ${records.length} service guides to ${targetPath}`)
  console.log(`with details: ${records.filter((item) => item.title && item.sections?.length).length}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
