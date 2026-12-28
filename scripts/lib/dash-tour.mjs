// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A look at every view of dash, for rigs that put the same text into values of a document and hold the page to "shown as text"
// (test-dash-values-browser.mjs, test-dash-values-from-browser.mjs).
//
// EVERY STEP SAYS WHAT IS SEEN AFTER IT. The first tour had steps that did nothing: the chart button is off on a pivot, and a hole
// planted in the chart editor was not found. What is not seen comes back in `unseen`, and on the plain document that is a failure.

/** ends an attribute, a style and a block of style, begins an element, and says so if it is ever one */
export const TEXT = `'"></style><img src=x onerror="window.ran=(window.ran||0)+1">`

/** Everything that can be opened without a second window. Runs in the page. */
export const tour = async () => {
  const w = (ms = 15) => new Promise((r) => setTimeout(r, ms)), q = (s, r = document) => [...r.querySelectorAll(s)], bad = [], threw = [], unseen = []
  const vis = (e) => { if (!e?.isConnected) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
  const look = (n) => { const h = q('img[src="x"]').length + q('*').filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length + q(`[style*="127.0.0.1:9/f"]`).length; if (h && !bad.includes(n)) bad.push(n) }
  const go = async (n, f, shows, ms) => { try { await f() } catch (e) { threw.push(`${n}: ${e.message}`) } await w(ms); look(n); if (shows && !q(shows).some(vis)) unseen.push(n) }
  const at = { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }
  const click = (e, x = {}) => { if (!e) return; for (const t of ['mousedown', 'mouseup', 'click']) e.dispatchEvent(new MouseEvent(t, { ...at, ...x })) }
  const one = (s, r) => q(s, r).find(vis)
  const key = (k, x = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }))
  const esc = () => { q('.dx-pop, .dx-ask-back, .dx-about-back, .dv-menu, .dx-cmdk-overlay, .dx-tab-menu, .drc').forEach((e) => e.remove()); document.body.focus?.(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) }
  const context = (e) => e?.dispatchEvent(new MouseEvent('contextmenu', { ...at, clientX: 200 }))
  const open = async (n) => { q('.dp-sec-toggle.closed').forEach((e) => e.click()); await w(5); look(n) }
  const tab = async (id) => { const e = q('.dx-tab').find((x) => x.dataset.sheet === id) ?? q('.dx-tab')[{ g: 0, d: 1, pv: 2 }[id]]; click(e); e?.click(); await w(40) }
  const act = (a) => { const e = document.querySelector(`[data-act="${a}"]`); if (e && !e.disabled) e.click() }
  const point = (s) => q(s).slice(0, 40).forEach((x) => x.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 })))
  const each = async (n, s, max, shows) => { const k = q(s).filter(vis).length; if (!k) unseen.push(n); for (let i = 0; i < Math.min(k, max); i++) { await go(`${n} ${i}`, () => click(q(s).filter(vis)[i]), i ? '' : shows); esc() } }
  Element.prototype.setPointerCapture = () => {} // (there is no real pointer here)
  look('opened')
  const tabs = q('.dx-tab').length, drawn = [], seen = (s) => q(s).filter(vis).length

  // --- the spreadsheet
  await tab('g'); drawn.push(seen('.dg-cell')); look('sheet')
  for (const e of q('.dg-cell').slice(0, 60)) for (const t of ['mouseover', 'mouseenter', 'mousemove', 'pointerover']) e.dispatchEvent(new MouseEvent(t, { bubbles: true }))
  await w(30); look('sheet, pointed at')
  for (const k of ['A1', 'A3', 'A4', 'A5', 'B2', 'B4', 'C3', 'C4', 'D1', 'B21', 'B22']) { await go(`cell ${k}`, () => click(document.querySelector(`.dg-cell[data-key="${k}"]`))); await open(`cell ${k}, panel`) }
  await go('note on a cell', () => { const c = document.querySelector('.dg-cell[data-key="A1"]'); click(c); c?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) }, '.dn-card', 30)
  await go('note being written', () => bento.editNote?.(), '.dn-box textarea', 30); q('.dn-box').forEach((e) => e.remove()); esc()
  await go('panel of a cell', () => click(document.querySelector('.dg-cell[data-key="C3"]')), '.dp-panel')
  for (const [n, s] of [['cell', '.dg-cell[data-key="C3"]'], ['row', '.dg-gutter[data-rowhead="0"]'], ['column', '.dg-h[data-ci="1"]']]) { await go(`menu of a ${n}`, () => context(document.querySelector(s)), '.dx-pop'); esc() }
  await each('list of choices', '.dv-arrow', 1, '.dv-menu, .dx-pop'); await each('filter of a sheet', '.dg-fbtn', 2, '.dx-pop'); await each('column of a placed table', '.dg-pt-chip, .dg-pt-name', 2)
  await go('chart on a sheet', () => { const m = one('.dx-sc'); click(m); point('.dx-sc svg rect, .dx-sc svg path') }, '.dx-sc svg')
  await go('tools of that chart', () => { const m = one('.dx-sc'); for (const t of ['pointerdown', 'pointerup']) m?.dispatchEvent(new PointerEvent(t, at)); click(m) }, '.dx-sc-tools button', 40); await open('chart on a sheet, panel'); for (let i = 0; i < 4; i++) { const b = q('.dx-sc-tools button').filter(vis)[i]; if (!b || /delete|remove|✕/i.test(b.title + b.textContent)) continue; await go(`tool ${i}`, () => click(b)); esc() }
  await go('page setup and print', () => act('print'), '[role=dialog], .dx-ask-back, .dx-pop', 40); esc()
  await go('printed', () => window.dispatchEvent(new Event('beforeprint'))); if (!q('#dx-print td, #dx-print svg').length) unseen.push('printed'); q('#dx-print').forEach((e) => e.remove())
  await go('goal seek', () => { click(document.querySelector('.dg-cell[data-key="A3"]')); act('goalseek') }, '.dx-ask-back, .dx-about-back, [role=dialog]', 30); esc()

  // --- the dataset
  await tab('d'); drawn.push(seen('.dg-cell')); look('dataset')
  for (const c of q('.dg-h[data-col]').filter(vis).map((e) => e.dataset.col)) { await go(`column ${c.slice(0, 3)}`, () => click(document.querySelector(`.dg-row[data-row="0"] .dg-cell[data-col="${CSS.escape(c)}"]`))); await open(`column ${c.slice(0, 3)}, panel`) }
  await each('filter of a column', '.dg-filter', 6, '.dx-pop'); await each('type of a column', '.dg-type', 3, '.dx-pop'); await each('total', '[data-tcol]', 2, '.dx-pop')
  for (const [n, s] of [['cell', '.dg-row[data-row="0"] .dg-cell[data-col]'], ['row', '.dg-row .dg-gutter[data-rowhead]'], ['column', '.dg-h[data-col]']]) { await go(`menu of a ${n}, dataset`, () => context(one(s)), '.dx-pop'); esc() }
  await each('mark of a comment', '.dxc-mark, .dxc-hmark', 2, '.dx-pop, .dxc-pill, [class*="dxc-"]')
  await go('record', () => { click(document.querySelector('.dg-row[data-row="0"] .dg-cell[data-col]')); key(' ') }, '.drc', 50); await open('record, open'); esc()
  await go('a cell being typed in', () => { click(document.querySelector('.dg-row[data-row="0"] .dg-cell[data-col]')); key('F2') }, '.dg-editing', 25); key('Escape'); await w(10)
  for (let k = 1, n = q('.dx-viewbar [data-view]').length; k <= n && k < 8; k++) {
    await go(`view ${k}`, () => q('.dx-viewbar [data-view]')[k - 1].click(), '', 45); await go(`card of view ${k}`, () => click(one('.dxv-card, .dxv-gcard'))); await go(`menu of a card, view ${k}`, () => context(one('.dxv-card, .dxv-gcard'))); esc()
    await go(`menu of view ${k}`, () => context(q('.dx-viewbar [data-view]')[k - 1])); esc()
    for (const b of q('.dx-viewbar button:not([data-view])').filter(vis).slice(0, 5)) { if (b.isConnected && !/delete|new|\+/i.test(b.title + b.textContent)) await go(`view ${k}, ${b.title.slice(0, 12)}`, () => click(b)); esc() }
  }
  if (!q('.dxv-form, .dxv-card, .dxv-gcard, .dxv-cal, [class^="dxv-"]').length) unseen.push('boards')
  q('.dx-viewbar [data-view]')[0]?.click(); await w(30)
  await go('comments', () => { bento.commentsPanel?.() }, '.dxc-panel', 30); for (let i = 0; i < 4; i++) await go(`comment ${i}`, () => click(q('.dxc-panel .dxc-pitem').filter(vis)[i])); for (const b of q('.dxc-panel .dxc-pfilters button, .dxc-tools button').filter(vis).slice(0, 6)) if (b.isConnected && !/delete/i.test(b.title + b.textContent)) await go('comment, button', () => click(b)); await go('comments closed', () => click(one('.dxc-pclose')))
  esc()

  // --- what a dataset opens. The dataset again before each: some go to another sheet
  const from = async (n, a, shows, ms = 60) => { esc(); await tab('d'); click(document.querySelector('.dg-row[data-row="0"] .dg-cell[data-col]')); await w(5); await go(n, () => act(a), shows, ms); await open(`${n}, panel`) }
  await from('chart', 'chart', '.dx-chart svg'); if (!q('.dce-series-name').some(vis)) unseen.push('chart editor'); point('.dx-chart svg *'); await w(20); look('chart, pointed at')
  for (const s of q('.dp-panel select').filter(vis).slice(0, 8)) for (const o of [...s.options].slice(0, 9)) { if (!s.isConnected) break; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); await w(5); look('chart, chosen') }
  await go('chart, its button', () => click(one('.dx-chart-kind'))); esc()
  await from('dashboard', 'dashboard', '.dbx-tile, .dbx-grid'); point('.dbx svg *, .dbx-svg *'); await w(20); look('dashboard, pointed at'); await go('dashboard, picked', () => q('.dbx [data-tile]').slice(0, 2).forEach((e) => click(e))); act('dashboard'); await w(20)
  await from('story', 'story', '.ds-editor .ds-step'); await go('show', () => document.querySelector('.ds-editor [data-act="present"]')?.click(), '.ds-overlay', 70); await go('show, next', () => document.querySelector('.ds-overlay [data-nav="next"]')?.click(), '', 70); await go('show, end', () => document.querySelector('.ds-overlay [data-nav="close"]')?.click()); q('.ds-editor, .ds-overlay').forEach((e) => e.remove())
  await from('3D', 'viz3d', '.dash-viz3d, canvas, .dx-chart svg'); act('viz3d'); await w(20)
  await from('query', 'sql', '.dx-sql-input, .dx-sql-edit'); await go('query, typed', () => { const i = one('.dx-sql-input, textarea'); if (i) { i.value = 'SELECT * FROM Data WHERE '; i.dispatchEvent(new Event('input', { bubbles: true })) } }, '', 60)
  await from('new column', 'formula', '.dx-ask'); await from('duplicates', 'dedupe', '.dx-ask, .dx-about-back, [role=dialog]'); await from('about', 'about', '.dx-about-back')
  await from('find', '', ''); await go('find, typed', async () => { key('f', { ctrlKey: true }); await w(30); const i = document.querySelector('.dx-find input'); if (i) { i.value = 'a'; i.dispatchEvent(new Event('input', { bubbles: true })) } }, '.dx-find', 60); esc()
  await from('names', '', ''); await go('names, open', () => click(document.querySelector('.dx-nb-trig')), '[class*="dx-nb"]', 25); esc()
  await go('palette', () => { key('k', { ctrlKey: true }) }, '.dx-cmdk', 30); await go('palette, typed', () => { const i = document.querySelector('.dx-cmdk-input'); if (i) { i.value = 'a'; i.dispatchEvent(new Event('input', { bubbles: true })) } }, '', 20); esc()
  await go('list of tabs', () => click(one('.dx-tab-btn'))); esc(); await go('menu of a tab', () => context(q('.dx-tab')[1]), '.dx-tab-menu, .dx-pop'); esc(); await go('another name for a tab', () => q('.dx-tab')[1]?.dispatchEvent(new MouseEvent('dblclick', at))); key('Escape')
  await go('a formula being typed', () => { const i = document.querySelector('.dx-fx-input'); i.focus(); i.value = '=SU'; i.setSelectionRange(3, 3); i.dispatchEvent(new Event('input', { bubbles: true })) }, '.dx-ac', 30); await go('and away', () => { const i = document.querySelector('.dx-fx-input'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })

  // --- the pivot, last: its button makes a sheet
  esc(); await tab('pv'); drawn.push(seen('.dx-pivot td, [class*="pv"] td, table td')); look('pivot'); await open('pivot, fields')
  if (!q('[class^="dpf-"]').some(vis)) unseen.push('pivot fields')
  await go('behind a number', () => { const c = q('.dx-pivot td, [class*="pv"] td, table td').filter(vis).at(-1); click(c); c?.dispatchEvent(new MouseEvent('dblclick', at)) }, '', 40); esc()
  await from('new pivot', 'pivot', '')
  let saves = ''
  try {
    const s = bento.serialize(), d = new DOMParser().parseFromString(s, 'text/html')
    if (q('*', d).some((e) => e.getAttribute('src') === 'x' || [...e.attributes].some((a) => /^on/i.test(a.name)))) bad.push('the saved file')
    // (its preview is drawn before dash is there: what it fetches is asked for in a frame)
    const st = q('style, [style]', d).filter((e) => !e.closest('#bento-doc')).map((e) => (e.tagName === 'STYLE' ? e.textContent : e.getAttribute('style'))).join('\n'); if (st.includes('127.0.0.1:9/f')) bad.push('a style of the saved file')
  } catch (e) { saves = String(e.message) }
  return { bad, threw, unseen, saves, ran: window.ran || 0, tabs, drawn }
}
