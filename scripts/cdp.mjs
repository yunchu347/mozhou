#!/usr/bin/env node
/**
 * Minimal CDP helper for local Electron smoke tests.
 *
 *   node scripts/cdp.mjs eval "<expression>"
 *   node scripts/cdp.mjs click "<css selector>"
 *   node scripts/cdp.mjs shot "<output.png>"
 *   node scripts/cdp.mjs targets
 */
import { writeFileSync } from 'node:fs'

const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223'
const command = process.argv[2]
const arg = process.argv[3]

async function getPageTarget() {
  const response = await fetch(`${endpoint}/json/list`)
  const targets = await response.json()
  const wanted = process.env.CDP_TARGET_TYPE
  const wantedTitle = process.env.CDP_TARGET_TITLE
  const page = targets.find((item) => {
    if (item.url.startsWith('devtools://')) return false
    if (wantedTitle) return item.title === wantedTitle
    if (wanted) return item.type === wanted
    return item.type === 'page'
  })
  if (!page) throw new Error('no page target')
  return page
}

async function withSocket(fn) {
  const page = await getPageTarget()
  const ws = new WebSocket(page.webSocketDebuggerUrl)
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
  try {
    return await fn(send, page)
  } finally {
    ws.close()
  }
}

async function evaluate(expression) {
  return withSocket(async (send) => {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    }
    return result.result?.value
  })
}

if (command === 'eval') {
  const value = await evaluate(arg)
  console.log(JSON.stringify(value, null, 2))
} else if (command === 'click') {
  const value = await evaluate(`(function(){
    const el = document.querySelector(${JSON.stringify(arg)});
    if (!el) return { ok: false, reason: 'not found' };
    el.click();
    return { ok: true, tag: el.tagName, text: (el.textContent || '').trim().slice(0, 80) };
  })()`)
  console.log(JSON.stringify(value, null, 2))
} else if (command === 'shot') {
  await withSocket(async (send) => {
    const result = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(arg ?? 'shot.png', Buffer.from(result.data, 'base64'))
    console.log(arg ?? 'shot.png')
  })
} else if (command === 'targets') {
  const response = await fetch(`${endpoint}/json/list`)
  console.log(JSON.stringify(await response.json(), null, 2))
} else {
  console.error('usage: cdp.mjs eval|click|shot|targets <arg>')
  process.exit(2)
}
