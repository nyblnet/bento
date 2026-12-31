import * as X from './lib.mjs'
// everybody hears everything after each act; pages, tables, pictures deleted, undone, redone, undone; files opened again; few values and many
const [from, n] = process.argv.slice(2).map(Number), LOUD = process.env.LOUD
const bad = {}; let i = from
const t0 = performance.now()
for (; i < from + n && performance.now() - t0 < 95000; i++) {
  X.lots(i); let s = (i * 7919 + 11) & 0x7fffffff; const rnd = (k) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % k }
  const pick = (l) => l[rnd(l.length)], few = i & 1, W = ['', 'a', 'x', 'y', 'cap', 'Page']; let c = 0; const word = () => (few ? pick(W) : `w${++c}`)
  const [net, ...ps] = X.room(['Ann', 'Bob', 'Cem'].slice(0, 2 + rnd(2)), X.base([['a', ''], ['', 'd'], ['', '']])), log = []
  const hear = () => { net.hear(() => 0); net.hear(() => 0) }
  const check = (what, p, did) => { log.push(what); hear(); const w = !X.alike(net) ? 'differ' : did && did !== p.body() ? 'undone' : net.people.some((q) => q.told.length) ? 'told' : ''; return w }
  let w = ''
  for (let k = 0; k < 30 && !w; k++) {
    const p = pick(ps), r = rnd(20), pg = X.page(p); p.me(); let what = p.name
    if (r < 2) { X.again(p); w = check(`${what} reopens`, p); continue }
    if (!pg) { X.undo(p); w = check(`${what} undo (no page)`, p); continue }
    if (r < 6) { // delete something, and undo/redo it some times, others writing in between
      const which = pick(['page', 'tb', 'im']), b = X.block(p, which)
      if (which === 'page') X.delPage(p); else if (b) X.act(p, () => { pg.blocks = pg.blocks.filter((x) => x !== b) }, 'page'); else continue
      w = check(`${what} deletes ${which}`, p, p.body()); let gone = true
      for (let m = 1 + rnd(4); m && !w; m--) { if (gone) X.undo(p); else X.redo(p); gone = !gone; w = check(`   ${gone ? 'redo' : 'undo'}`, p, p.body()) ; if (!w && !gone && rnd(3) === 0) { const q = pick(ps); if (q !== p) { const v = word(); X.act(q, () => { X.page(q).title = v }); w = check(`   ${q.name} title ${v}`, q, q.body()) } } }
      if (gone && !w) { X.undo(p); w = check('   undo', p, p.body()) }
      continue
    }
    const v = word(), tb = X.block(p, 'tb'), im = X.block(p, 'im')
    if (r < 12 && tb) { const g = X.grid(p), a = rnd(g.length), b = rnd(g[0].length), z = rnd(8); X.step(p, (t) => { if (z === 0) t.push([v, '']); else if (z === 1 && t.length > 1) t.splice(a, 1); else t[a][b] = v }); what += ` table ${z} ${a},${b} ${v}` }
    else if (r < 14) { X.act(p, () => { pg.title = v }); what += ` title ${v}` }
    else if (r < 16 && im) { X.act(p, () => { im.caption = v }); what += ` caption ${v}` }
    else if (r < 18) { X.act(p, () => { const l = pg.comments ?? []; if (l.length && rnd(2)) pg.comments = l.slice(1); else pg.comments = [...l, { id: `c${i}-${k}`, author: p.name, at: 't', text: v }]; if (!pg.comments.length) delete pg.comments }); what += ` remark ${v}` }
    else { X.undo(p); what += ' undo' }
    w = check(what, p, p.body())
  }
  if (X.errors.length) w = `inside ${X.errors.splice(0)[0]}`
  if (w) { bad[w.slice(0, 40)] = (bad[w.slice(0, 40)] ?? 0) + 1; if (LOUD) console.log(i, w, '\n   ' + log.slice(-9).join('\n   '), X.J(ps.map(X.told))) }
}
console.log(process.env.ROOT.slice(-5), i - from, 'lives', X.J(bad))
