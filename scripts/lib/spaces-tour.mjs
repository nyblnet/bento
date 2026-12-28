// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A look at every view of a space, for rigs that put other values into a document and hold the page to "shown as text"
// (test-spaces-values-browser.mjs). EVERY STEP SAYS WHAT IS SEEN AFTER IT: on the plain document an `unseen` step is a failure,
// or the tour would pass by not going anywhere.

/** ends an attribute, a style and a block of style, begins an element, and says so if it is ever one */
export const TEXT = `'"></style><img src=x onerror="window.ran=(window.ran||0)+1">`

/** Runs in the page, on lib/spaces-full-doc.mjs with values replaced. */
export const tour = async (brief) => {
  const w = (ms = 12) => new Promise((r) => setTimeout(r, ms)), q = (s, r = document) => [...r.querySelectorAll(s)], bad = [], threw = [], unseen = [], drawn = []
  const vis = (e) => { if (!e?.isConnected) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
  // an element or handler of the document's, an address in a style, a link that would run something
  const holes = (root) => [
    ...q('img[src="x"]', root).map(() => 'an element'), ...q('*', root).flatMap((e) => [...e.attributes].filter((a) => /^on/i.test(a.name) && !(root !== document && e.tagName === 'BODY')).map((a) => `${e.tagName} ${a.name}`)),
    ...q('[style*="127.0.0.1:9/"]', root).map((e) => `${e.tagName}.${String(e.className).slice(0, 30)} style`), ...q('[href], iframe[src], embed[src], object[data], script[src], [action], [xlink\\:href]', root).filter((e) => /^\s*(javascript|vbscript):|^\s*data:text\/html/i.test(e.getAttribute('href') ?? e.getAttribute('src') ?? e.getAttribute('action') ?? '')).map((e) => `${e.tagName} runs its address`),
    ...q('style', root).filter((e) => e.textContent.includes('127.0.0.1:9/')).map(() => 'a sheet of style'),
  ]
  const look = (n) => { for (const h of new Set(holes(document))) { const s = `${n}: ${h}`; if (!bad.some((x) => x.endsWith(h))) bad.push(s) } }
  const go = async (n, f, shows, ms) => { try { await f() } catch (e) { threw.push(`${n}: ${e.message}`) } await w(ms); look(n); if (shows && !q(shows).some(vis)) unseen.push(n) }
  const at = { bubbles: true, cancelable: true, clientX: 420, clientY: 300 }
  const click = (e, x = {}) => { if (!e) return; for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) e.dispatchEvent(new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, { ...at, ...x })); e.dispatchEvent(new MouseEvent('click', { ...at, ...x })) }
  const one = (s, r) => q(s, r).find(vis)
  const key = (k, x = {}, on = document.activeElement ?? document.body) => on.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }))
  const POP = '.bkm-open, [aria-modal="true"], .sp-pop, .sp-overlay, .sp-find-bar'
  const esc = async () => { for (let i = 0; i < 4; i++) { const had = q(POP).filter(vis).length; if (i && !had) break; key('Escape', {}, document.activeElement ?? document.body); key('Escape', {}, document.body); click(document.body); await w(6) } }
  const page = async (id) => { location.hash = `#p/${id}`; await w(60) }
  const command = async (n, label, shows, ms = 60) => {
    await esc()
    key('p', { ctrlKey: true, shiftKey: true }); await w(25)
    const item = q('.sp-pal-row').find((r) => r.querySelector('.sp-pal-name')?.textContent.startsWith(label))
    if (!item) { unseen.push(`${n} (no command)`); await esc(); return }
    await go(n, () => click(item), shows, ms)
  }
  window.print = () => {}; window.prompt = () => null; window.confirm = () => false; window.alert = () => {}
  // what would be written: every file the space makes is read again as a page
  const files = []
  const url = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { if (b instanceof Blob) files.push(b); return url(b) }
  HTMLAnchorElement.prototype.click = function () { if (!this.download) this.dispatchEvent(new MouseEvent('click', at)) }
  delete window.showSaveFilePicker
  try { Object.defineProperty(navigator, 'clipboard', { value: { write: async () => {}, writeText: async () => {}, read: async () => [], readText: async () => '' }, configurable: true }) } catch { /* as it is */ }
  look('opened')

  // --- every page, and what is pressed on it
  const ids = window.bento.doc.pages.map((p) => p.id)
  for (const [i, id] of ids.entries()) {
    await go(`page ${i}`, () => page(id)); drawn.push(q('.sp-page-inner .sp-b, .sp-page-inner [data-page-title]').filter(vis).length)
    for (const e of q('.sp-page-inner a, .sp-page-inner [title]').slice(0, 60)) for (const t of ['mouseover', 'mouseenter', 'pointerover']) e.dispatchEvent(new MouseEvent(t, { bubbles: true }))
  }
  await page(ids[0])
  key(']', {}, document.body); await w(20)
  if (!one('.sp-insp')) unseen.push('panel')
  const count = q('.sp-page-inner [data-block-id]').filter(vis).length
  for (let i = 0; i < count; i++) {
    if (location.hash !== `#p/${ids[0]}`) await page(ids[0]) // (a card that opens a page does so)
    const b = q('.sp-page-inner [data-block-id]').filter(vis)[i]
    if (!b) break
    await go(`block ${i}`, () => { const t = b.querySelector('[data-edit], [data-cell]') ?? b; click(t); t.focus?.() }, '', 8)
    if (brief && i > 6) continue
    await go(`menu of block ${i}`, () => click(b.querySelector(':scope > .sp-gutter > .sp-ghost[draggable], .sp-gutter .sp-ghost[draggable]')), '', 10); await esc()
    await go(`right click on block ${i}`, () => b.dispatchEvent(new MouseEvent('contextmenu', { ...at, button: 2 })), '', 10); await esc()
  }
  await page(ids[0])
  for (const s of ['.sp-cm-mark', '.sp-callout-chip', '.sp-code-lang', '.sp-page-icon', '[class*="sp-at"]']) for (const e of q(`.sp-main ${s}`).slice(0, 3)) { await go(s, () => click(e), '', 20); await esc() }
  await page(ids[0])
  if (!q('.sp-cm-mark').length) unseen.push('comments')
  await go('a comment', () => q('.sp-cm-mark').at(-1)?.click(), '.sp-cm-pop', 20); await esc()

  // --- a page with properties, and the views
  const issue = ids.indexOf('i1') < 0 ? 3 : ids.indexOf('i1')
  await page(ids[issue])
  for (let i = 0, n = q('[data-edit-field]').length; i < n; i++) { await go(`property ${i}`, () => click(q('[data-edit-field]')[i]), i ? '' : '.bkm-open .bkm-item, .sp-pop, [aria-modal="true"]', 15); await esc() }
  await page(ids[2])
  if (q('.sp-main table, .sp-main svg').length < 3) unseen.push('views')
  for (let i = 0, n = q('.sp-view-btn, .sp-main .sp-view-th button').length; i < Math.min(n, brief ? 8 : 40); i++) { await go(`button ${i} of a view`, () => click(q('.sp-view-btn, .sp-main .sp-view-th button')[i]), '', 15); await esc() }
  for (const e of q('.sp-main svg [data-tip], .sp-main svg rect, .sp-main svg path').slice(0, 30)) e.dispatchEvent(new MouseEvent('mousemove', at)); look('charts, pointed at')

  // --- the page list, and everything there is a command for
  await page(ids[0])
  for (const r of q('.sp-treelink').filter(vis).slice(0, 3)) { await go('right click on a page', () => { const c = r.getBoundingClientRect(); getSelection()?.removeAllRanges(); click(document.body); r.dispatchEvent(new MouseEvent('contextmenu', { ...at, clientX: c.x + 20, clientY: c.y + 8, button: 2 })) }, '.bkm-open .bkm-item', 15); await esc() }
  const D = '[aria-modal="true"], .bkm-open, .sp-pop, .sp-overlay'
  for (const [n, l, s, ms] of [['types', 'Types…', D], ['templates', 'Templates…', D], ['trash', 'Trash', D], ['upcoming', 'Upcoming…', D], ['design', 'Design…', D], ['versions', 'Versions in this file…', D], ['browser versions', 'Version history…', D], ['move to', 'Move page to…', D], ['about', 'About bento/spaces', D, 90], ['graph', 'Graph', 'svg, canvas', 200], ['search', 'Search all pages', D]]) {
    await command(n, l, s, ms)
    if (n === 'versions') { await go('changes of a version', () => q('.sp-hist-diff-btn').forEach((b) => b.click()), '.sp-hist-row', 20) }
    if (n === 'types' || n === 'templates' || n === 'trash') for (let i = 0; i < 4; i++) { const b = q(`${D} button`).filter((x) => vis(x) && !/delete|remove|empty|restore|×|✕/i.test(x.textContent + x.title + (x.getAttribute('aria-label') ?? '')))[i]; if (b?.closest(D)) await go(`${n}, button ${i}`, () => click(b), '', 15) }
    if (n === 'search') for (const v of ['o', '#', 'Up']) await go(`search ${v}`, () => { const i = one('.sp-find, [aria-modal="true"] input, .sp-search input') ?? document.activeElement; i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })) }, '', 60)
    await esc()
  }
  await page(ids[0])
  await go('find and replace', () => key('f', { ctrlKey: true }), '', 30); await go('found', () => { const i = document.activeElement; if (i?.tagName === 'INPUT') { i.value = 'a'; i.dispatchEvent(new Event('input', { bubbles: true })) } }, '', 60); await esc()
  await go('the / menu, a link and a mention', async () => {
    const e = one('.sp-main p [data-edit]'); if (!e) return
    for (const t of ['/', '[[', '@']) { e.focus(); const s = getSelection(); s.selectAllChildren(e); s.collapseToEnd(); document.execCommand('insertText', false, ` ${t}`); await w(40); look(`typed ${t}`); key('Escape'); await w(5) }
  })
  for (const [n, l] of [['page as HTML', 'Export page as HTML…'], ['page as Word', 'Export page as Word'], ['page as Markdown', 'Export page as Markdown…'], ['space as Markdown', 'Export as Markdown…'], ['page as slides', 'Export page as slides…'], ['page as a space', 'Export page as a space…'], ['reading copy', 'Save a reading copy…']]) {
    const had = files.length
    await command(n, l, '', 60)
    const b = q('[aria-modal="true"] button.sp-primary').filter(vis).at(-1)
    if (b) await go(`${n}, made`, () => click(b), '', 250)
    if (files.length === had) await w(400)
    if (files.length === had) unseen.push(n)
    await esc()
  }
  await command('print', 'Export PDF (print)', D, 60); await go('printed', () => { const b = q('[aria-modal="true"] button.sp-primary').filter(vis).at(-1); click(b); window.dispatchEvent(new Event('beforeprint')) }, '', 60); await esc()
  await command('split', 'Split this page, or close the split', '', 80); key('\\', { ctrlKey: true }); await w(20)
  await command('reading view', 'Reading view', '', 60); for (const id of ids.slice(0, 3)) { await page(id); look(`reading ${id}`) } key('Escape', {}, document.body); await command('reading view, left', 'Reading view', '', 40)
  await page(ids[0]); await command('show', 'Present', '.sp-present, [class*="sp-pres"]', 150); for (let i = 0; i < 6; i++) { key('ArrowRight', {}, document.body); await w(30); look(`show ${i}`) } key('Escape', {}, document.body); await w(60)

  // --- what is written
  let saves = ''
  const parse = (h) => new DOMParser().parseFromString(h, 'text/html')
  try { const d = parse(await window.bento.serializeAuto()); if (!JSON.parse(d.querySelector('#bento-doc').textContent).pages) saves = 'no pages'; for (const h of holes(d)) bad.push(`the saved file: ${h}`) } catch (e) { saves = e.message }
  for (const b of files) if (/html/.test(b.type)) for (const h of new Set(holes(parse(await b.text())))) bad.push(`a file made (${b.type}): ${h}`)
  return { bad, threw, unseen, drawn, saves, files: files.map((b) => b.type), ran: window.ran || 0 }
}
