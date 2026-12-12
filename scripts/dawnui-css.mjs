/* DawnUI CSS isolation.
   Upstream DawnUI ships global selectors (bare `.chip`, `button`, `svg`, `:root`, `@keyframes shimmer`…),
   which collide with Mozhou's own stylesheet. `scopeCss` rewrites a stylesheet so every rule lives under
   one root class and every keyframe gets a `dz-` prefix. The same function is inlined into the DawnUI
   bundle (scripts/build-dawnui.mjs) so the CSS that set 07 injects at runtime is isolated too. */

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
}

function scopeSelector(part, root) {
  let s = part.trim()
  if (!s) return ''
  if (s.includes(root)) return s
  // html / body / :root can never be descendants of the root, so they become the root itself.
  s = s.replace(/^(?:html|body|:root)(?:\[[^\]]*\])?/i, '').trim()
  if (!s) return root
  return `${root} ${s}`
}

function emitRule(prelude, body, root, names) {
  if (!prelude) return `{${body}}`
  if (prelude[0] === '@') {
    const head = prelude.slice(1).split(/[\s(]/)[0].toLowerCase()
    if (head === 'keyframes' || head === '-webkit-keyframes') {
      const m = prelude.match(/@(?:-webkit-)?keyframes\s+([\w-]+)/i)
      const name = m ? m[1] : ''
      return `@keyframes ${names.has(name) ? `dz-${name}` : name}{${body}}`
    }
    if (head === 'media' || head === 'supports' || head === 'container' || head === 'layer') {
      return `${prelude}{${transformBlock(body, root, names)}}`
    }
    return `${prelude}{${body}}`
  }
  const sels = prelude.split(',').map((p) => scopeSelector(p, root)).filter(Boolean)
  if (!sels.length) return ''
  return `${sels.join(',')}{${body}}`
}

function transformBlock(src, root, names) {
  let out = ''
  let buf = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const ch = src[i]
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      const stop = end === -1 ? n : end + 2
      buf += src.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === ch) { j++; break }
        j++
      }
      buf += src.slice(i, j)
      i = j
      continue
    }
    if (ch === '{') {
      const prelude = buf.trim()
      buf = ''
      let depth = 1
      let j = i + 1
      while (j < n && depth > 0) {
        const c = src[j]
        if (c === '"' || c === "'") {
          let k = j + 1
          while (k < n) {
            if (src[k] === '\\') { k += 2; continue }
            if (src[k] === c) { k++; break }
            k++
          }
          j = k
          continue
        }
        if (c === '/' && src[j + 1] === '*') {
          const e = src.indexOf('*/', j + 2)
          j = e === -1 ? n : e + 2
          continue
        }
        if (c === '{') depth++
        else if (c === '}') depth--
        j++
      }
      const body = src.slice(i + 1, j - 1)
      i = j
      out += emitRule(prelude, body, root, names)
      continue
    }
    if (ch === '}') { buf = ''; i++; continue }
    buf += ch
    i++
  }
  return out + buf
}

function renameAnimationRefs(css, names) {
  if (!names.size) return css
  return css.replace(/(animation(?:-name)?\s*:\s*)([^;}]+)/gi, (_m, head, value) => {
    let v = value
    for (const name of names) {
      v = v.replace(new RegExp(`(^|[\\s,])${escapeRe(name)}(?![\\w-])`, 'g'), `$1dz-${name}`)
    }
    return head + v
  })
}

export function scopeCss(src, root = '.dz-root') {
  /* Comments are dropped first: a comment sitting between two rules would otherwise end up inside the
     next selector prelude and break the at-rule detection. */
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const names = new Set()
  for (const m of clean.matchAll(/@keyframes\s+([\w-]+)/g)) names.add(m[1])
  return renameAnimationRefs(transformBlock(clean, root, names), names)
}
