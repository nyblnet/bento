// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A look at every view of dash, for rigs that put the same text into values of a document and hold the page to "shown as text"
// (test-dash-values-browser.mjs, test-dash-values-from-browser.mjs).

/** ends an attribute, begins an element, and says so if it is ever one */
export const TEXT = `'"><img src=x onerror="window.ran=(window.ran||0)+1">`

/** Everything that can be opened without a second window. In the page; answers where something of the document's was found. */
export const tour = async () => {
  const w = (ms = 15) => new Promise((r) => setTimeout(r, ms)), q = (s, r = document) => [...r.querySelectorAll(s)], bad = [], threw = []
  const look = (n) => { const h = q('img[src="x"]').length + q('*').filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length; if (h && !bad.includes(n)) bad.push(n) }
  const go = async (n, f, ms) => { try { await f() } catch (e) { threw.push(`${n}: ${e.message}`) } await w(ms); look(n) }
  const click = (e) => { if (!e) return; const o = { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }; e.dispatchEvent(new MouseEvent('mousedown', o)); e.dispatchEvent(new MouseEvent('mouseup', o)); e.dispatchEvent(new MouseEvent('click', o)) }
  const vis = (e) => e.isConnected && e.offsetParent !== null
  const esc = () => { q('.dx-pop, .dx-ask-back, .dx-about-back, .dv-menu').forEach((e) => e.remove()); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) }
  const key = (k, x = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...x }))
  const context = (s) => document.querySelector(s)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 300 }))
  const panel = async (n) => { q('.dp-sec-toggle.closed').forEach((e) => e.click()); await w(5); look(n) }
  look('opened')
  const tabs = q('.dx-tab').length, drawn = []
  for (let i = 0; i < tabs; i++) {
    const kind = q('.dx-tab')[i]?.dataset.sheet
    await go(`tab ${kind}`, () => q('.dx-tab')[i].click(), 40); drawn.push(q('.dg-cell, .dx-pivot td').length)
    await go(`hover ${kind}`, () => q('.dg-cell').slice(0, 60).forEach((e) => { for (const t of ['mouseover', 'mouseenter', 'mousemove', 'pointerover']) e.dispatchEvent(new MouseEvent(t, { bubbles: true })) }))
    for (const k of ['A1', 'A3', 'A4', 'A5', 'B2', 'B4', 'D1', 'B21']) { const e = document.querySelector(`.dg-cell[data-key="${k}"]`); if (e) { click(e); await panel(`panel ${kind} ${k}`) } }
    for (const c of q('.dg-row[data-row="0"] .dg-cell[data-col]').slice(0, 13)) { if (c.isConnected) click(c); else click(document.querySelector(`.dg-row[data-row="0"] .dg-cell[data-col="${CSS.escape(c.dataset.col)}"]`)); await panel(`panel ${kind} ${c.dataset.col.slice(0, 3)}`) }
    for (const s of ['.dg-row .dg-cell:not(.dg-gutter)', '.dg-gutter[data-rowhead="0"]', '.dg-h[data-ci="1"]', '.dx-tab.active']) { await go(`context ${kind} ${s}`, () => context(s)); esc() }
    for (const s of ['.dg-filter', '.dg-type', '.dg-fbtn', '.dg-tot', '.dg-foot [data-tcol]', '.dxc-mark', '.dxc-hmark', '.dv-arrow', '.dg-pt-name', '.dg-pt-chip', '.dk-plus']) for (const e of q(s).slice(0, 3)) { await go(`${s} ${kind}`, () => click(e.isConnected ? e : document.querySelector(s))); esc() }
    for (let k = 0; k < q('.dx-viewbar [data-view]').length && k < 7; k++) { await go(`view ${k}`, () => q('.dx-viewbar [data-view]')[k].click(), 40); await go(`card ${k}`, () => click(document.querySelector('.dxv-card, .dxv-gcard'))); await go(`card menu ${k}`, () => context('.dxv-card')); esc() }
    if (q('.dx-viewbar [data-view]').length) { q('.dx-viewbar [data-view]')[0].click(); await go('record', () => { click(document.querySelector('.dg-row .dg-cell:not(.dg-gutter)')); key(' ') }, 40); esc() }
    await go(`print ${kind}`, () => window.dispatchEvent(new Event('beforeprint'))); q('#dx-print').forEach((e) => e.remove())
  }
  for (const m of q('.dx-sc').slice(0, 3)) await go('a chart on the sheet', () => { click(m); q('svg rect, svg path, svg circle', m).slice(0, 25).forEach((e) => e.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }))) })
  await go('the dataset again', () => q('.dx-tab')[1]?.click(), 40)
  for (const a of ['story', 'dashboard', 'sql', 'dedupe', 'print', 'about', 'pivot', 'chart', 'viz3d', 'formula', 'share']) {
    esc(); await go(a, () => { const e = document.querySelector(`[data-act="${a}"]`); if (e && !e.disabled) e.click() }, 50); await panel(`${a}, panel`)
    if (a === 'story') { await go('present', () => document.querySelector('.ds-editor [data-act="present"]')?.click(), 50); await go('present, next', () => document.querySelector('.ds-overlay [data-nav="next"]')?.click(), 50); await go('present, end', () => document.querySelector('.ds-overlay [data-nav="close"]')?.click()) }
    if (a === 'dashboard') await go('dashboard, picked', () => q('.dbx [data-tile]').slice(0, 2).forEach(click))
    if (a === 'chart' || a === 'dashboard') await go(`${a}, pointed at`, () => q('.dx-chart svg *, .dbx svg *').slice(0, 40).forEach((x) => x.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }))))
    if (a === 'chart') for (const s of q('.dp-panel select, .dx-chart select').filter(vis).slice(0, 8)) for (const o of [...s.options].slice(0, 9)) { if (!s.isConnected) break; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); await w(5); look('chart, chosen') }
  }
  esc()
  await go('comments', () => bento.commentsPanel?.()); for (const e of q('.dxc-panel .dxc-pitem').slice(0, 4)) await go('a comment', () => click(e))
  await go('names', () => document.querySelector('.dx-nb-trig')?.click()); esc()
  for (const [n, k, x] of [['find', 'f', { ctrlKey: true }], ['palette', 'k', { ctrlKey: true }], ['help', '?', { shiftKey: true }], ['names', 'F3', { ctrlKey: true }]]) { await go(n, () => key(k, x), 25); esc() }
  let saves = ''
  try {
    const d = new DOMParser().parseFromString(bento.serialize(), 'text/html')
    if ([...d.querySelectorAll('*')].some((e) => e.getAttribute('src') === 'x' || [...e.attributes].some((a) => /^on/i.test(a.name)))) bad.push('the saved file')
  } catch (e) { saves = String(e.message) }
  return { bad, threw, saves, ran: window.ran || 0, tabs, drawn }
}
