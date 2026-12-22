// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form, an accessibility audit of the packaged shell in Chromium: the
// builder, the preview, a form copy being filled in, its confirmation, the
// results of real sealed responses, the collector and the keyboard shortcuts
// sheet.
//
//   npm run build:single --prefix form && node scripts/test-form-a11y-browser.mjs
//
// WHAT THIS PROVES, view by view, measured in the rendered page (never by
// reading back a style or attribute the app just wrote):
//   1. every control has an accessible name, as Chromium's own accessibility
//      tree computes it (CDP Accessibility.getFullAXTree), not a re-derivation;
//   2. no id is used twice (a label or aria-* reference would hit the wrong one);
//   3. what is clickable is a button, link or form control: no element with a
//      pointer cursor that the keyboard cannot reach;
//   4. Tab reaches every control (one per radio group, one per tablist) and
//      leaves the last one: focus is never trapped outside a modal dialog, and
//      inside the shortcuts sheet it cycles within it;
//   5. on a 390x844 phone, every target in fill mode is at least 44x44 CSS
//      px, or has a 44 px square of its own that no other target enters;
//   6. at 320 px wide, fill mode and the results do not scroll sideways;
//   7. under forced colours (Windows High Contrast), focus is still drawn:
//      the focused control has a visible outline (box-shadow is dropped there);
//   8. in a right-to-left language the chrome is mirrored (the brand is at the
//      inline start, the right) while everything the author wrote resolves its
//      own direction (dir=auto on it or the element that holds it);
//   9. text contrast against its real background (alpha composited up the
//      ancestors) is at least 4.5:1, or 3:1 for large text, in light and dark.
//  10. the "?" sheet: opened by "?" outside a text field and by the menu, never
//      by "?" typed into a field; it lists the current mode's shortcuts with
//      the platform's modifier; Escape closes it and focus returns.
//
// Never skips: with no browser the import below throws and the rig fails.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.FORM_SHELL || new URL('../form/dist-single/Bento_Form.bento.html', import.meta.url).href
const VERBOSE = process.argv.includes('--verbose')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const show = (list, n = 6) => JSON.stringify(VERBOSE ? list : list.slice(0, n)) + (!VERBOSE && list.length > n ? ` …and ${list.length - n} more` : '')

// What the author wrote, every string of it: the RTL row looks for each one.
const TEA = [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }, { id: 'c', label: 'Water' }]
const SEED = {
  format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000a11a1', title: 'Team offsite',
  description: 'Tell us how you would like to spend the day.',
  pages: [
    { id: 'p1', items: [
      { id: 'q-name', type: 'text', label: 'Your name', required: true, help: 'As it should appear on your badge.' },
      { id: 'q-long', type: 'paragraph', label: 'Anything we should know' },
      { id: 'q-come', type: 'choice', label: 'Are you coming', required: true, other: true, options: [{ id: 'o1', label: 'In person' }, { id: 'o2', label: 'Remotely' }] },
      { id: 'q-food', type: 'multi', label: 'Food', options: [{ id: 'f1', label: 'Vegetarian' }, { id: 'f2', label: 'Vegan' }] },
      { id: 'q-room', type: 'dropdown', label: 'Room', options: [{ id: 'r1', label: 'North' }, { id: 'r2', label: 'South' }] },
      { id: 'q-n', type: 'number', label: 'Guests', min: 0, max: 4 },
      { id: 'q-d', type: 'date', label: 'Arrival' },
      { id: 'q-sc', type: 'scale', label: 'How excited', min: 1, max: 5, minLabel: 'Not at all', maxLabel: 'Very' },
      { id: 'q-note', type: 'note', label: 'About the day', help: 'Lunch is at noon.' },
    ] },
    { id: 'p2', title: 'Details', items: [
      { id: 't-yn', type: 'yesno', label: 'Staying the night' },
      { id: 't-rt', type: 'rating', label: 'Last year' },
      { id: 't-rk', type: 'ranking', label: 'Drinks', options: TEA },
      { id: 't-g', type: 'matrix', label: 'Sessions', rows: [{ id: 'g1', label: 'Venue' }, { id: 'g2', label: 'Talks' }], options: [{ id: 'c1', label: 'Poor' }, { id: 'c2', label: 'Good' }] },
      { id: 't-tm', type: 'time', label: 'Leaving at' },
      { id: 't-em', type: 'email', label: 'Your email' },
      { id: 't-ur', type: 'url', label: 'Website' },
      { id: 't-ph', type: 'phone', label: 'Your phone' },
      { id: 't-ok', type: 'consent', label: 'I agree to the photo policy', required: true },
      // the later types and recall (#1210, #1211): drawn, attached, filled in by the link, an answer recalled
      { id: 't-sig', type: 'signature', label: 'Your signature' },
      { id: 't-file', type: 'file', label: 'A photo of your badge', help: 'Thanks {{q-name}}, a small one will do.' },
      { id: 't-src', type: 'hidden', label: '', param: 'source' },
    ] },
  ],
}
const AUTHORED = []
;(function collect(v) {
  if (typeof v === 'string') { if (/\s/.test(v) || /^[A-Z][a-z]{3,}$/.test(v)) AUTHORED.push(v) }
  else if (Array.isArray(v)) v.forEach(collect)
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['id', 'type', 'format', 'docId'].includes(k)) collect(x)
})(SEED)

const tmp = mkdtempSync(join(tmpdir(), 'bento-form-a11y-'))
const browser = await engines.chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const engineName = `${browser.browserType().name()} ${browser.version()}`
const errors = []
const requests = []
const contexts = []
const newContext = async (opts = {}, lang) => {
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts })
  c.on('request', (r) => { if (!/^(?:file|blob|data):/.test(r.url())) requests.push(r.url()) })
  await c.route(/^https?:/, (r) => r.abort())
  if (lang) await c.addInitScript((l) => { try { localStorage.setItem('bento-lang', l) } catch { /* the rows below would show it */ } }, lang)
  contexts.push(c)
  return c
}
const open = async (context, url, name) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: console: ${m.text()}`) })
  await page.goto(url)
  await page.waitForFunction(() => window.bento?.doc)
  return page
}
const settle = (page) => page.evaluate(() => new Promise((r) => setTimeout(r, 60)))

// ───────────────────────────────────────────────────────────── the audits

/** Controls with no accessible name, from Chromium's own accessibility tree. */
async function unnamed(page) {
  const cdp = await page.context().newCDPSession(page)
  const { nodes } = await cdp.send('Accessibility.getFullAXTree')
  await cdp.detach()
  const ROLES = new Set(['button', 'checkbox', 'combobox', 'link', 'listbox', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'radio', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'textbox', 'option', 'tabpanel', 'dialog'])
  const bad = []
  let n = 0
  for (const node of nodes) {
    if (node.ignored) continue
    const role = node.role?.value
    if (!ROLES.has(role)) continue
    n++
    const name = String(node.name?.value ?? '').trim()
    if (!name) bad.push(`${role}#${node.backendDOMNodeId}${node.value?.value ? ` (value ${JSON.stringify(String(node.value.value).slice(0, 20))})` : ''}`)
  }
  // name them by their DOM for the failure message
  return { n, bad }
}

/** Ids used twice; elements with a pointer cursor no key reaches. */
const domAudit = (page) => page.evaluate(() => {
  const seen = new Map()
  for (const el of document.querySelectorAll('[id]')) seen.set(el.id, (seen.get(el.id) ?? 0) + 1)
  const dup = [...seen].filter(([, n]) => n > 1).map(([id, n]) => `${id}×${n}`)
  // a roving tree's rows, like a roving tablist's tabs, are reached by the
  // arrow keys from the widget's one tab stop (the builder's outline, #1141)
  const NATIVE = 'button, a[href], input, select, textarea, label, summary, [tabindex]:not([tabindex="-1"]), [role="button"][tabindex], [role="tab"], [role="treeitem"]'
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const clicky = []
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el) || getComputedStyle(el).cursor !== 'pointer') continue
    if (el.closest(NATIVE)) continue
    // the cursor inherited from a control's own label or button is that control's
    if (el.querySelector(NATIVE) && el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer') continue
    if (el.querySelector('input, button, select, textarea, a[href]')) continue
    clicky.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`)
  }
  const aAsButton = [...document.querySelectorAll('a:not([href])')].filter(visible).map((a) => a.textContent.trim())
  return { dup, clicky: [...new Set(clicky)], aAsButton }
})

/** Walk Tab from the top. What every control is, what Tab reached, and whether it got out. */
async function tabWalk(page, { scope = 'body', limit = 400, rings = false } = {}) {
  const noRing = []
  const want = await page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body
    let k = 0
    const out = []
    const radios = new Set()
    for (const el of root.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')) {
      if (el.disabled || el.closest('[inert], [hidden]') || !el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none') continue
      if (el.type === 'hidden') continue
      // a roving tablist and a radio group are one stop each
      if (el.getAttribute('role') === 'tab' && el.getAttribute('aria-selected') !== 'true') continue
      if (el.tabIndex < 0 && el.getAttribute('role') !== 'tab') continue
      if (el.type === 'radio') { const g = `${el.form?.id ?? ''}/${el.name}`; if (el.name && radios.has(g)) continue; radios.add(g) }
      el.dataset.a11yK = String(++k)
      out.push({ k, what: `${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ''} ${(el.getAttribute('aria-label') || el.textContent || el.name || '').trim().slice(0, 40)}`, radio: el.type === 'radio' ? `${el.name}` : '' })
    }
    return out
  }, scope)
  // Tab from the very top: a sentinel before everything is focused and taken
  // away, which moves the browser's sequential focus starting point there (a
  // blur alone leaves it at the last thing clicked)
  await page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body
    const s = document.createElement('span')
    s.tabIndex = -1
    root.prepend(s)
    s.focus()
    s.addEventListener('blur', () => s.remove(), { once: true })
  }, scope)
  const got = new Set()
  const order = []
  let left = false
  let stuck = 0
  let prev = null
  let firstK = null
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(() => {
      const a = document.activeElement
      if (!a || a === document.body) return { k: null, body: true }
      // a radio in a group stands for its group
      let k = a.dataset.a11yK ?? null
      if (!k && a.type === 'radio' && a.name) k = [...document.querySelectorAll(`input[type="radio"][name="${CSS.escape(a.name)}"]`)].map((r) => r.dataset.a11yK).find(Boolean) ?? null
      if (!k && a.getAttribute('role') === 'tab') k = a.parentElement?.querySelector('[role="tab"][data-a11y-k]')?.dataset.a11yK ?? null
      const cs = getComputedStyle(a)
      const ring = (parseFloat(cs.outlineWidth) || 0) > 0 && cs.outlineStyle !== 'none'
      return { k, ring, tag: `${a.tagName.toLowerCase()}${a.type ? `[${a.type}]` : ''}.${[...a.classList].join('.')}` }
    }, rings)
    if (rings && !at.body && !at.ring) noRing.push(at.tag)
    if (at.body) { left = true; break }
    const key = at.k ?? at.tag
    // a date or time field takes a Tab per part before it lets go: three for a
    // date, up to six for the closing time's datetime-local (#1180: day,
    // month, year, hour, minute, AM/PM)
    if (key === prev) { if (++stuck > 7) break } else stuck = 0
    prev = key
    // back round to the first stop, with every control seen: it wrapped, so nothing held it
    if (at.k) { if (got.size === want.length && at.k === firstK && key !== order[order.length - 1]) { left = true; break } got.add(at.k) }
    if (!firstK && at.k) firstK = at.k
    order.push(key)
  }
  await page.evaluate(() => { for (const el of document.querySelectorAll('[data-a11y-k]')) delete el.dataset.a11yK })
  const missed = want.filter((w) => !got.has(String(w.k))).map((w) => w.what)
  if (VERBOSE && missed.length) console.log('    tab order:', order.join(' > '))
  return { n: want.length, reached: got.size, missed, left, noRing: [...new Set(noRing)] }
}

/** Targets under 44x44 CSS px whose 44 px square another target enters. */
const smallTargets = (page) => page.evaluate(() => {
  const els = []
  for (const el of document.querySelectorAll('[data-fill] button, [data-fill] a[href], [data-fill] input, [data-fill] select, [data-fill] textarea, .fm-fillbar select, .fm-fillbar button')) {
    if (el.getClientRects().length === 0 || el.closest('[hidden]') || el.type === 'hidden') continue
    // a box or a radio's target is its label (a click there is a click on it)
    const target = (el.type === 'radio' || el.type === 'checkbox') ? (el.closest('label') ?? (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ?? el) : el
    const r = target.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    els.push({ el, target, r, what: `${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ''} ${(el.getAttribute('aria-label') || target.textContent || '').trim().slice(0, 30)}` })
  }
  const bad = []
  for (const a of els) {
    if (a.r.width >= 44 - 0.5 && a.r.height >= 44 - 0.5) continue
    // the spacing exception: a 44 px square centred on it that no other target enters
    const cx = a.r.left + a.r.width / 2, cy = a.r.top + a.r.height / 2
    const sq = { l: cx - 22, r: cx + 22, t: cy - 22, b: cy + 22 }
    const hit = els.some((b) => b !== a && b.target !== a.target && !a.target.contains(b.target) && !b.target.contains(a.target)
      && b.r.left < sq.r && b.r.right > sq.l && b.r.top < sq.b && b.r.bottom > sq.t)
    if (hit) bad.push(`${a.what} ${Math.round(a.r.width)}x${Math.round(a.r.height)}`)
  }
  return { n: els.length, bad: [...new Set(bad)] }
})

const sideways = (page) => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }))

/** Focus each kind of control and read the outline the browser draws. */
async function focusRings(page, selectors) {
  const bad = []
  let n = 0
  for (const sel of selectors) {
    const loc = page.locator(sel).first()
    if (!(await loc.count()) || !(await loc.isVisible())) { bad.push(`${sel}: not on the page`); continue }
    // keyboard focus, so :focus-visible applies
    await loc.focus()
    await page.keyboard.press('Shift')
    const ring = await loc.evaluate((el) => {
      const cs = getComputedStyle(el)
      return { w: parseFloat(cs.outlineWidth) || 0, style: cs.outlineStyle, focus: document.activeElement === el }
    })
    n++
    if (!ring.focus || ring.w <= 0 || ring.style === 'none') bad.push(`${sel}: ${JSON.stringify(ring)}`)
  }
  return { n, bad }
}

/** Text whose contrast with what is behind it is under 4.5:1 (3:1 when large). */
const contrast = (page) => page.evaluate(() => {
  const parse = (s) => {
    const m = s.match(/rgba?\(([^)]+)\)/)
    if (m) { const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
    const c = document.createElement('canvas').getContext('2d')
    c.fillStyle = s
    const f = c.fillStyle
    if (f.startsWith('#')) return [parseInt(f.slice(1, 3), 16), parseInt(f.slice(3, 5), 16), parseInt(f.slice(5, 7), 16), 1]
    const n = f.match(/rgba?\(([^)]+)\)/)?.[1].split(/[,\s/]+/).filter(Boolean).map(Number) ?? [0, 0, 0, 0]
    return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]
  }
  const over = (top, under) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) }
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const bgOf = (el) => {
    const layers = []
    for (let n = el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor)
      if (c[3] > 0) layers.push(c)
      if (c[3] >= 1) break
    }
    let bg = [255, 255, 255, 1]
    if (!layers.length || layers[layers.length - 1][3] < 1) bg = parse(getComputedStyle(document.documentElement).backgroundColor)[3] ? parse(getComputedStyle(document.documentElement).backgroundColor) : bg
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg)
    return bg
  }
  const bad = []
  let n = 0
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const done = new Set()
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const el = t.parentElement
    if (!el || done.has(el) || !t.nodeValue.trim()) continue
    done.add(el)
    if (el.closest('[hidden], [aria-hidden="true"], script, style, .fm-mark, option') || el.getClientRects().length === 0) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue
    // a disabled control is exempt (WCAG 1.4.3: inactive components)
    if (el.closest(':disabled, [aria-disabled="true"]')) continue
    // a background image under the text cannot be measured here
    let img = false
    for (let p = el; p; p = p.parentElement) if (getComputedStyle(p).backgroundImage !== 'none') { img = true; break }
    if (img) continue
    let fg = parse(cs.color)
    // opacity up the tree fades the text into what is behind it
    let op = 1
    for (let p = el; p; p = p.parentElement) op *= parseFloat(getComputedStyle(p).opacity)
    const bg = bgOf(el)
    fg = over([fg[0], fg[1], fg[2], fg[3] * op], bg)
    const size = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight) >= 700
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5
    const r = ratio(fg, bg)
    n++
    if (r < need - 0.005) bad.push(`"${t.nodeValue.trim().slice(0, 24)}" ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} ${r.toFixed(2)}:1 (${cs.color} on rgb(${bg.slice(0, 3).map(Math.round).join(',')}))`)
  }
  // a placeholder is text too
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    if (el.getClientRects().length === 0 || el.value || el.disabled) continue
    const cs = getComputedStyle(el, '::placeholder')
    const bg = bgOf(el)
    const fg = over(parse(cs.color), bg)
    const r = ratio(fg, bg)
    n++
    if (r < 4.5 - 0.005) bad.push(`placeholder "${el.placeholder.slice(0, 24)}" ${r.toFixed(2)}:1`)
  }
  return { n, bad: [...new Set(bad)] }
})

/** Each piece of authored text, and whether it resolves its own direction. */
const directions = (page, authored) => page.evaluate((authored) => {
  const bad = []
  let n = 0
  const own = (el) => el.closest('[dir]')
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const text = t.nodeValue.trim()
    const el = t.parentElement
    if (!text || !el || el.getClientRects().length === 0 || el.closest('[hidden], option, script, style')) continue
    if (!authored.some((a) => text === a || text.startsWith(a))) continue
    n++
    const d = own(el)
    if (!d || d.getAttribute('dir') !== 'auto') bad.push(`"${text.slice(0, 30)}" in ${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`)
  }
  for (const el of document.querySelectorAll('input, textarea')) {
    if (!el.value || el.getClientRects().length === 0 || !authored.includes(el.value)) continue
    n++
    if (el.dir !== 'auto') bad.push(`field holding "${el.value.slice(0, 30)}"`)
  }
  return { n, bad: [...new Set(bad)] }
}, authored)

// ───────────────────────────────────────────────────────────── the run

try {
  const context = await newContext()
  const owner = await open(context, SHELL, 'owner')
  await owner.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
  const loaded = await owner.evaluate((seed) => window.bento.loadDoc({ ...seed, collect: { ...window.bento.doc.collect } }), SEED)
  ok(loaded === true, 'the seed form, one of each question type on two pages, loads')
  const copyFile = join(tmp, 'offsite-form.bento.html')
  writeFileSync(copyFile, await owner.evaluate(() => window.bento.serializeCopy()))
  const copyUrl = pathToFileURL(copyFile).href

  /** Answer the copy through its controls and hand back the code. */
  const respond = async (name, come) => {
    const page = await open(context, copyUrl, `respondent ${name}`)
    await page.locator('[data-item="q-name"] input').fill(name)
    await page.locator('[data-item="q-come"] label', { hasText: come }).click()
    await page.locator('[data-item="q-food"] label', { hasText: 'Vegan' }).click()
    await page.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    await page.locator('[data-item="t-rt"] label', { hasText: /^4$/ }).click()
    await page.locator('[data-item="t-ok"] input[type="checkbox"]').check()
    await page.locator('[data-fill] button[type="submit"]').click()
    await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const code = await page.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    return { page, code }
  }
  const first = await respond('Ada Lovelace', 'In person')
  const second = await respond('Grace Hopper', 'Remotely')
  await second.page.close()
  const got = await owner.evaluate((codes) => window.bento.importResponses(codes), [first.code, second.code])
  ok(got.added === 2, `two responses answered through the real controls are imported (${JSON.stringify(got)})`)
  // the owner file itself, responses and all, for the windows opened below
  const ownerFile = join(tmp, 'offsite.bento.html')
  writeFileSync(ownerFile, await owner.evaluate(() => window.bento.serialize()))
  const ownerUrl = pathToFileURL(ownerFile).href

  const tab = async (name) => { await owner.locator(`[data-tab="${name}"]`).click(); await settle(owner) }
  const fill = await open(context, copyUrl, 'form copy')
  const colFile = join(tmp, 'offsite-collector.bento.html')
  writeFileSync(colFile, await owner.evaluate(() => window.bento.serializeCollector()))
  const collector = await open(context, pathToFileURL(colFile).href, 'collector')

  /** Every view, and how to get to it. */
  const VIEWS = [
    { name: 'builder', page: owner, go: () => tab('build') },
    { name: 'preview', page: owner, go: () => tab('preview') },
    { name: 'results summary', page: owner, go: () => tab('results') },
    { name: 'results responses', page: owner, go: async () => { await tab('results'); await owner.locator('[role="tab"]', { hasText: /^Responses$/ }).click(); await settle(owner) } },
    { name: 'form copy, page 1', page: fill, go: async () => {} },
    { name: 'form copy, page 2', page: fill, go: async () => { await fill.locator('[data-item="q-name"] input').fill('Someone'); await fill.locator('[data-item="q-come"] label', { hasText: 'Remotely' }).click(); await fill.locator('[data-fill] button', { hasText: /^Next$/ }).click(); await settle(fill) } },
    { name: 'confirmation', page: first.page, go: async () => {} },
    { name: 'collector', page: collector, go: async () => {} },
  ]

  // ---- 1-4, in every view
  for (const v of VIEWS) {
    await v.go()
    const names = await unnamed(v.page)
    ok(names.n > 0 && names.bad.length === 0, `${v.name}: every one of ${names.n} controls has an accessible name ${names.bad.length ? show(names.bad) : ''}`)
    const dom = await domAudit(v.page)
    ok(dom.dup.length === 0, `${v.name}: no id is used twice ${dom.dup.length ? show(dom.dup) : ''}`)
    ok(dom.clicky.length === 0 && dom.aAsButton.length === 0, `${v.name}: what looks clickable is a button, link or control ${show([...dom.clicky, ...dom.aAsButton])}`)
    const walk = await tabWalk(v.page, { rings: true })
    ok(walk.n > 0 && walk.missed.length === 0 && walk.left, `${v.name}: Tab reaches all ${walk.n} controls (${walk.reached}) and moves on past the last ${walk.missed.length ? show(walk.missed) : ''}${walk.left ? '' : ' (TRAPPED)'}`)
    ok(walk.noRing.length === 0, `${v.name}: every Tab stop draws a focus outline ${show(walk.noRing)}`)
  }
  await tab('build')

  // ---- 5 and 6. a phone, and the narrowest screen
  {
    const phone = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const p = await open(phone, copyUrl, 'phone')
    const one = await smallTargets(p)
    await p.locator('[data-item="q-name"] input').fill('Someone')
    await p.locator('[data-item="q-come"] label', { hasText: 'Remotely' }).click()
    await p.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    await settle(p)
    const two = await smallTargets(p)
    ok(one.n > 10 && one.bad.length === 0, `on a 390x844 phone every target on page 1 is 44x44 px or has that space (${one.n}) ${one.bad.length ? show(one.bad) : ''}`)
    ok(two.n > 10 && two.bad.length === 0, `and on page 2, the rating, ranking, grid and consent (${two.n}) ${two.bad.length ? show(two.bad) : ''}`)

    const narrow = await newContext({ viewport: { width: 320, height: 700 } })
    const f = await open(narrow, copyUrl, '320 fill')
    const s1 = await sideways(f)
    await f.locator('[data-item="q-name"] input').fill('Someone')
    await f.locator('[data-item="q-come"] label', { hasText: 'Remotely' }).click()
    await f.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    await settle(f)
    const s2 = await sideways(f)
    ok(s1.scroll <= s1.width && s2.scroll <= s2.width, `fill mode does not scroll sideways at 320 px (page 1 ${s1.scroll}, page 2 ${s2.scroll})`)
    await owner.setViewportSize({ width: 320, height: 700 })
    await tab('results')
    const r1 = await sideways(owner)
    await owner.locator('[role="tab"]', { hasText: /^Responses$/ }).click()
    await settle(owner)
    const r2 = await sideways(owner)
    await tab('build')
    const b = await sideways(owner)
    ok(r1.scroll <= r1.width && r2.scroll <= r2.width, `the results do not scroll sideways at 320 px (summary ${r1.scroll}, responses ${r2.scroll})`)
    ok(b.scroll <= b.width, `nor does the builder (${b.scroll})`)
    await owner.setViewportSize({ width: 1280, height: 900 })
  }

  // ---- 7. forced colours: Tab through every view, and read the ring on each stop
  {
    const hc = await newContext({ forcedColors: 'active' })
    const o = await open(hc, ownerUrl, 'forced colours owner')
    const f = await open(hc, copyUrl, 'forced colours fill')
    const seen = []
    let stops = 0
    const walkIn = async (page, name) => {
      const w = await tabWalk(page, { rings: true })
      stops += w.reached
      seen.push(...w.noRing.map((x) => `${name}: ${x}`))
    }
    for (const t of ['build', 'preview', 'results']) {
      await o.locator(`[data-tab="${t}"]`).click()
      await settle(o)
      await walkIn(o, t)
    }
    await o.locator('[role="tab"]', { hasText: /^Responses$/ }).click()
    await settle(o)
    await walkIn(o, 'responses')
    await walkIn(f, 'fill page 1')
    await f.locator('[data-item="q-name"] input').fill('Someone')
    await f.locator('[data-item="q-come"] label', { hasText: 'Remotely' }).click()
    await f.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    await settle(f)
    await walkIn(f, 'fill page 2')
    ok(stops > 100 && seen.length === 0, `under forced colours every one of ${stops} Tab stops, in every view, draws a focus outline ${show(seen, 12)}`)
  }

  // ---- 8. right to left
  {
    const ar = await newContext({}, 'ar')
    const o = await open(ar, ownerUrl, 'rtl owner')
    await settle(o)
    const mirror = await o.evaluate(() => {
      const mark = document.querySelector('.fm-mark')?.getBoundingClientRect()
      const more = document.querySelector('.fm-right')?.getBoundingClientRect()
      return { dir: document.documentElement.dir, markRight: mark ? Math.round(mark.right) : 0, moreRight: more ? Math.round(more.right) : 0, width: innerWidth }
    })
    ok(mirror.dir === 'rtl' && mirror.markRight > mirror.width - 80 && mirror.moreRight < mirror.width / 2,
      `in a right-to-left language the bar is mirrored: the brand at the right, the menu at the left (${JSON.stringify(mirror)})`)
    const b = await directions(o, AUTHORED)
    ok(b.n >= 10 && b.bad.length === 0, `the builder's ${b.n} pieces of authored text each resolve their own direction ${show(b.bad)}`)
    await o.locator('[data-tab="results"]').click()
    const res = await directions(o, AUTHORED)
    ok(res.n >= 1 && res.bad.length === 0, `so does the authored text in the results (${res.n}) ${show(res.bad)}`)
    const f = await open(ar, copyUrl, 'rtl fill')
    const fd = await directions(f, AUTHORED)
    const fillDir = await f.evaluate(() => document.documentElement.dir)
    ok(fillDir === 'rtl' && fd.n >= 10 && fd.bad.length === 0, `and in fill mode (${fd.n}, page ${fillDir}) ${show(fd.bad)}`)
  }

  // ---- 9. contrast, light and dark
  for (const scheme of ['light', 'dark']) {
    const c = await newContext({ colorScheme: scheme })
    const o = await open(c, ownerUrl, `${scheme} owner`)
    await settle(o)
    const theme = await o.evaluate(() => document.documentElement.dataset.theme)
    const found = []
    for (const t of ['build', 'preview', 'results']) {
      await o.locator(`[data-tab="${t}"]`).click()
      await settle(o)
      found.push(...(await contrast(o)).bad.map((b) => `${t}: ${b}`))
      if (t === 'results') {
        await o.locator('[role="tab"]', { hasText: /^Responses$/ }).click()
        await settle(o)
        found.push(...(await contrast(o)).bad.map((b) => `responses: ${b}`))
      }
    }
    const f = await open(c, copyUrl, `${scheme} fill`)
    const fc = await contrast(f)
    found.push(...fc.bad.map((b) => `fill: ${b}`))
    ok(theme === scheme && fc.n > 20 && found.length === 0, `${scheme}: text is at least 4.5:1 (3:1 when large) against its background in every view ${show([...new Set(found)], 10)}`)
  }

  // ---- 10. the keyboard shortcuts sheet
  {
    const sheet = () => owner.locator('.bkd-card[role="dialog"]', { has: owner.locator('[data-shortcuts]') })
    await tab('build')
    // "?" typed into a field is a question mark
    const field = owner.locator('[data-builder] input').first()
    await field.focus()
    const before = await field.inputValue()
    await owner.keyboard.type('?')
    const typed = { value: await field.inputValue(), sheet: await sheet().count() }
    await field.fill(before)
    ok(typed.value === `${before}?` && typed.sheet === 0, `"?" typed in a text field types a question mark and opens nothing (${JSON.stringify(typed)})`)
    // outside one it opens the sheet
    const opener = owner.locator('[data-tab="build"]')
    await opener.focus()
    await owner.keyboard.press('Shift+Slash')
    await owner.waitForTimeout(50)
    const s = await owner.evaluate(() => {
      const card = document.querySelector('.bkd-card[role="dialog"]')
      const rows = [...(card?.querySelectorAll('[data-shortcuts] [data-keys]') ?? [])]
      return {
        open: !!card?.querySelector('[data-shortcuts]'),
        label: card?.getAttribute('aria-labelledby') ? document.getElementById(card.getAttribute('aria-labelledby'))?.textContent : '',
        groups: [...(card?.querySelectorAll('[data-shortcuts] h3') ?? [])].map((h) => h.textContent),
        keys: rows.map((r) => r.dataset.keys),
        focusInside: !!card?.contains(document.activeElement),
      }
    })
    const mod = process.platform === 'darwin' ? '⌘' : 'Ctrl'
    ok(s.open && s.label === 'Keyboard shortcuts' && s.focusInside, `"?" outside a text field opens the Keyboard shortcuts sheet, focus inside it (${JSON.stringify({ open: s.open, label: s.label, focus: s.focusInside })})`)
    ok(s.groups.includes('General') && s.groups.includes('Building') && s.keys.some((k) => k === `${mod} S`) && s.keys.some((k) => k === `${mod} Z`) && s.keys.includes('?'),
      `it lists the builder's shortcuts, grouped, with this platform's modifier and "?" itself (${JSON.stringify(s.groups)}; ${s.keys.length} rows)`)
    const names = await unnamed(owner)
    ok(names.bad.length === 0, `every control in the sheet has a name ${show(names.bad)}`)
    const inside = await tabWalk(owner, { scope: '.bkd-card[role="dialog"]', limit: 20 })
    const stillIn = await owner.evaluate(() => !!document.querySelector('.bkd-card[role="dialog"]')?.contains(document.activeElement))
    ok(stillIn && inside.missed.length === 0, `Tab stays inside the open sheet, a modal (${inside.reached}/${inside.n})`)
    await owner.keyboard.press('Escape')
    const after = await owner.evaluate(() => ({ open: !!document.querySelector('[data-shortcuts]'), focus: document.activeElement?.dataset?.tab ?? document.activeElement?.tagName }))
    ok(!after.open && after.focus === 'build', `Escape closes it and focus goes back where it was (${JSON.stringify(after)})`)

    // the menu item, in the results
    await tab('results')
    await owner.locator('.fm-right [aria-haspopup]').click()
    const item = owner.locator('[role="menuitem"]', { hasText: 'Keyboard shortcuts' })
    ok(await item.count() === 1, 'the More menu has a "Keyboard shortcuts" item')
    if (await item.count()) await item.click()
    else await owner.keyboard.press('Escape')
    await owner.waitForTimeout(50)
    const rs = await owner.evaluate(() => [...document.querySelectorAll('[data-shortcuts] h3')].map((h) => h.textContent))
    ok(rs.includes('Results') && !rs.includes('Building'), `from the Results tab it lists the results' shortcuts (${JSON.stringify(rs)})`)
    await owner.keyboard.press('Escape')
    // the item that opened it went away with its menu: focus must land on More, not the page
    const back = await owner.evaluate(() => ({ more: document.activeElement === document.querySelector('.fm-right [aria-haspopup]'), at: document.activeElement?.tagName }))
    ok(back.more, `closed after the menu opened it, focus is back on More, not lost to the page (${JSON.stringify(back)})`)

    // fill mode, which has no menu: "?" is the way in
    await fill.reload()
    await fill.waitForFunction(() => window.bento?.doc)
    await fill.locator('[data-item="q-name"] input').focus()
    await fill.keyboard.type('?')
    const noSheet = await fill.locator('[data-shortcuts]').count()
    await fill.locator('[data-item="q-name"] input').fill('')
    const radio = fill.locator('[data-item="q-come"] input[type="radio"]').first()
    await radio.focus()
    const was = await fill.evaluate(() => [...document.querySelectorAll('[data-item="q-come"] input')].map((i) => i.checked).join())
    await fill.keyboard.press('Shift+Slash')
    await fill.waitForTimeout(50)
    const fs = await fill.evaluate(() => ({
      groups: [...document.querySelectorAll('[data-shortcuts] h3')].map((h) => h.textContent),
      text: document.querySelector('[data-shortcuts]')?.textContent ?? '',
      checked: [...document.querySelectorAll('[data-item="q-come"] input')].map((i) => i.checked).join(),
    }))
    fs.checked = fs.checked !== was
    ok(noSheet === 0 && fs.groups.includes('Filling in') && !fs.groups.includes('Building') && /Submit/.test(fs.text) && !/Undo/.test(fs.text) && !fs.checked,
      `in a form copy "?" on a radio opens the fill-in shortcuts only, and ticks nothing (${JSON.stringify({ noSheet, groups: fs.groups, checked: fs.checked })})`)
    await fill.keyboard.press('Escape')

    // a keycap is read out by name in the reader's language, not in English
    const de = await open(await newContext({}, 'de'), copyUrl, 'shortcuts de')
    await de.evaluate(() => document.activeElement?.blur())
    await de.keyboard.press('Shift+Slash')
    await de.waitForSelector('[data-shortcuts]')
    const cdp = await de.context().newCDPSession(de)
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const spoken = nodes.filter((n) => !n.ignored && n.role?.value === 'image').map((n) => n.name?.value ?? '')
    ok(spoken.includes('Fragezeichen') && spoken.includes('Pfeil nach oben') && !spoken.some((n) => /Question mark|^Up$|^Down$/.test(n)),
      `in German the keycaps are read as "Fragezeichen", "Pfeil nach oben", never in English (${JSON.stringify(spoken.slice(0, 8))})`)
    await de.close()

    // right to left the rows mirror, but a chord reads as it is pressed: Ctrl (or ⌘) left of S, measured
    const rtlSheet = await open(await newContext({}, 'ar'), copyUrl, 'shortcuts ar')
    await rtlSheet.evaluate(() => document.activeElement?.blur())
    await rtlSheet.keyboard.press('Shift+Slash')
    await rtlSheet.waitForSelector('[data-shortcuts]')
    const chord = await rtlSheet.evaluate(() => {
      const c = [...document.querySelectorAll('[data-shortcuts] [data-keys]')].find((n) => n.querySelectorAll('kbd').length > 1)
      const [a, b] = [...(c?.querySelectorAll('kbd') ?? [])].map((k) => k.getBoundingClientRect())
      const row = c?.closest('.fm-keys-row'), name = row?.querySelector('.fm-keys-name')?.getBoundingClientRect()
      return { keys: c?.dataset.keys, firstLeft: !!a && !!b && a.right <= b.left, nameRight: !!name && name.right > c.getBoundingClientRect().right, dir: getComputedStyle(row).direction }
    })
    ok(chord.dir === 'rtl' && chord.nameRight && chord.firstLeft,
      `right to left the sheet mirrors (name at the right) but a chord stays in pressing order, "${chord.keys}" left to right (${JSON.stringify(chord)})`)
    await rtlSheet.close()
  }

  // ---- 11. the controls: each audit above, shown a page that breaks its rule
  {
    const c = await newContext({ viewport: { width: 390, height: 844 } })
    const p = await open(c, copyUrl, 'controls')
    await p.evaluate(() => {
      const fill = document.querySelector('[data-fill]')
      const box = document.createElement('div')
      box.id = 'zz-dup'
      box.innerHTML = '<button class="zz-unnamed" style="width:40px;height:40px"></button>'
        + '<div id="zz-dup" class="zz-clicky" style="cursor:pointer">Click me</div>'
        + '<p class="zz-faint" style="color:#bbb;background:#fff">Faint words</p>'
        + '<button class="zz-small" aria-label="Small one" style="width:20px;height:20px;padding:0"></button><button class="zz-small" aria-label="Small two" style="width:20px;height:20px;padding:0"></button>'
        + '<input class="zz-ringless" aria-label="No ring" style="outline:none">'
        + '<p class="zz-dirless">Team offsite</p>'
        + '<div style="width:900px;height:4px"></div>'
      fill.prepend(box)
      // a control that keeps focus on Tab: a trap
      const trap = document.createElement('input')
      trap.setAttribute('aria-label', 'Trap')
      trap.addEventListener('keydown', (e) => { if (e.key === 'Tab') e.preventDefault() })
      fill.append(trap)
    })
    const names = await unnamed(p)
    const dom = await domAudit(p)
    const small = await smallTargets(p)
    const faint = await contrast(p)
    const walk = await tabWalk(p, { rings: true })
    const dirs = await directions(p, AUTHORED)
    const wide = await sideways(p)
    const caught = {
      unnamed: names.bad.length >= 1, dup: dom.dup.includes('zz-dup×2'), clicky: dom.clicky.some((x) => x.includes('zz-clicky')),
      small: small.bad.some((x) => x.includes('Small one')), faint: faint.bad.some((x) => x.includes('Faint words')),
      trapped: !walk.left, ringless: walk.noRing.some((x) => x.includes('zz-ringless')), dirless: dirs.bad.some((x) => x.includes('zz-dirless')),
      wide: wide.scroll > wide.width,
    }
    ok(Object.values(caught).every(Boolean), `each audit catches the rule broken on purpose (the controls): ${JSON.stringify(caught)}`)
  }

  ok(errors.length === 0, `no page or console error in any window ${show(errors)}`)
  ok(requests.length === 0, `no request left the file ${show(requests)}`)
  for (const c of contexts) await c.close()
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${engineName}`)
console.log(`${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
