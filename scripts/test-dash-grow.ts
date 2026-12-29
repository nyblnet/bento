#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A TABLE ON A SPREADSHEET GROWS WHEN SOMEBODY TYPES BELOW OR BESIDE IT, and others type there at that moment. Every text is typed once and has
// a name of its own; in the end it is seen once, in the table or beside it, or it is under it and named. And all copies are equal.
//
//   node scripts/test-dash-grow.ts        (RUNS=n SEED=n for the random part; ONLY=hand|random; OLD=1: as before there was growth)

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const { Person, shown, copy, dice, diff, asked, failed, A } = await import('./lib/dash-people.ts') as Any
const { placedOn } = await import('../dash/src/placement.ts') as Any
const { readCell } = await import('../dash/src/store.ts') as Any
const { insertRowsAt, deleteRowsAt, setRidBlock } = await import('../dash/src/rowcol.ts') as Any
const { coerceForColumn } = await import('../dash/src/grid.ts').catch(() => ({ coerceForColumn: (s: string) => s })) as Any
const { placedHit, placedList, placedTextPatch } = await import('../dash/src/placedgrid.ts') as Any
const { formatValue } = await import('../dash/src/format.ts') as Any
const { readAs, coerceInput } = await import('../dash/src/cellprops.ts').catch(() => ({})) as Any
const { notThere } = await import('../dash/src/sync/crdt.ts').catch(() => ({})) as Any
const { setViewerLocale } = await import('../dash/src/format.ts') as Any
const G = process.env.OLD === '1' ? null : await import('../dash/src/growth.ts').catch(() => null) as Any

let checks = 0, failures = 0
const ok = (c: unknown, m: string, why?: unknown): void => { checks++; if (c) console.log(`  ok    ${m}`); else { failures++; console.log(`  FAIL  ${m}${why === undefined ? '' : `\n        ${(typeof why === 'string' ? why : JSON.stringify(why) ?? '').slice(0, 1800)}`}`) } }

/** Table T at B2 (header) with rows 3 to 5; `two`: another at B10, which T can grow into; text beside, and one line far below */
const book = (o: { two?: boolean; totals?: boolean; wide?: boolean } = {}): Any => {
  const ids = o.wide ? ['k', 'm', 'n', 'p', 'q', 'r'] : ['k', 'm', 'n']
  const table = (id: string, r: number, n: number, more = {}): Any => ({ id, name: id.toUpperCase(), kind: 'table', placed: { on: 's', r, c: 1 }, columns: ids.map((x) => ({ id: x, name: x.toUpperCase(), type: 'text' })), rids: [[1, n]], nextRid: n + 1, steps: [], data: Object.fromEntries(ids.map((c) => [c, { enc: 'raw', v: Array.from({ length: n }, (_, i) => `${id}${c}${i + 1}`) }])), ...more })
  return { format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'beside' }, I4: { v: 'beside too' } } }, table('t', 1, 3, o.totals ? { totals: { k: 'count' } } : {}), ...(o.two ? [table('u', 9, 2)] : [])] }
}
const TOLD = new Set<string>()
class Typist extends Person {
  block: number; turn = 0 // (a row's number is used once: the app keeps count, here each turn has its own)
  /** texts of theirs that went with a row that somebody deleted, or undid: they were told */
  constructor(name: string, doc: Any, state?: Any, block = 1) { super(name, doc, state); this.block = block; this.sync.onTaken = (x: Any) => { for (const v of x.said) TOLD.add(v) }; }
  on<T>(f: () => T): T { setRidBlock(this.block * 3 * 8_388_608 + this.turn++ * 1_000); try { return f() } finally { setRidBlock(null) } }
  /** what the screen does with cells that are written */
  write(cells: Any): void { this.on(() => { const g = G?.grow(this.store.doc, 's', cells, coerceForColumn); this.c(g ? g.patches : { op: 'setCanvasCells', sheet: 's', cells }) }) }
  at(id = 't'): Any { return placedOn(this.store.doc, 's').find((j: Any) => j.table.id === id) }
}
/** every text on the sheet and in its tables, and where: `T3`, `B7`, or `under B7` */
const seen = (p: Any): Map<string, string[]> => {
  const out = new Map<string, string[]>(), put = (v: unknown, w: string): void => { if (typeof v === 'string' && v.includes('#')) out.set(v, [...out.get(v) ?? [], w]) }, l = placedOn(p.store.doc, 's')
  for (const t of p.store.doc.sheets) if (t.kind === 'table') for (const [c, d] of Object.entries(t.data) as Any) for (let i = 0, n = t.rids.reduce((k: number, [, x]: Any) => k + x, 0); i < n; i++) put(readCell(d, i), `${t.name}.${c}${i}`)
  for (const [k, x] of Object.entries(p.sh().cells) as Any) { const m = /^([A-Z]+)(\d+)$/.exec(k)!, r = Number(m[2]) - 1, c = m[1].charCodeAt(0) - 65; put(x?.v, `${l.some((j: Any) => r >= j.rect.r0 && r <= j.rect.r1 && c >= j.rect.c0 && c <= j.rect.c1) ? 'under ' : ''}${k}`) }
  return out
}
let uid = 1
const people = (n = 2, doc = book()): Any[] => ['ann', 'bob', 'cat'].slice(0, n).map((x, i) => new Typist(x, copy(doc), undefined, i + 1))
const settle = (ps: Any[]): void => { for (let i = 0; i < 40; i++) { let any = false; for (const p of ps) { const m = p.mail(); if (!m.length) continue; any = true; for (const q of ps) if (q !== p) q.hear(copy(m)) } if (!any) break } asked(ps) }
/** in the first row below the table, which is empty, or `down` rows further */
const below = (p: Any, col: number, down = 0, id = 't'): string | null => { const j = p.at(id); if (!j) return null; const key = A(j.rect.r1 + 1 + down, 1 + col), v = `${p.name}#${uid++}`; if ((down ? p.sh().cells[key] : j.table.columns.some((_: Any, c: number) => p.sh().cells[A(j.rect.r1 + 1, 1 + c)])) || placedOn(p.store.doc, 's').some((x: Any) => j.rect.r1 + 1 + down >= x.rect.r0 && j.rect.r1 + 1 + down <= x.rect.r1)) return null; p.write({ [key]: { v } }); return v }
/** in the free column beside the table, in this record of it */
const beside = (p: Any, i: number, id = 't'): string | null => { const j = p.at(id); if (!j) return null; const n = j.rect.r1 - j.rect.r0, c = j.rect.c1 + 1, key = A(j.rect.r0 + 1 + (i % n), c), v = `${p.name}#${uid++}`; for (let r = j.rect.r0; r <= j.rect.r1; r++) if (p.sh().cells[A(r, c)]) return null; p.write({ [key]: { v } }); return v }
const grew = (p: Any, id = 't'): number => { const j = p.at(id); return j ? j.rect.r1 - j.rect.r0 : -1 }
const right = (ps: Any[], want: Any[]): string | null => { const s = seen(ps[0]), d = ps.slice(1).map((p) => shown(p)).find((x) => x !== shown(ps[0])); if (d) return `copies differ${diff(d, shown(ps[0]))}`; for (const [v, w] of s) if (w.length > 1) return `${v} is there ${w.length} times: ${w}`; for (const v of want) { const w = s.get(v); if (!w && TOLD.has(v)) continue; if (!w) return `${v} is gone`; if (w[0].startsWith('under') && !(G && G.covered(ps[0].store.doc, 's').some((c: Any) => c.keys.includes(w[0].slice(6))))) return `${v} is ${w[0]}, and nobody says so` } return null }

if (process.env.ONLY !== 'random') {
  console.log('by hand')
  { const [a] = people(1), v = below(a, 0); ok(grew(a) === 4 && seen(a).get(v!)?.[0] === 'T.k3', 'typed right below a table: a row of it', [grew(a), [...seen(a)]]); a.store.undo(); ok(grew(a) === 3 && !seen(a).size, '…and one undo takes back both', [grew(a), [...seen(a)]]); a.store.redo(); ok(grew(a) === 4 && seen(a).get(v!)?.[0] === 'T.k3', '…and redo') }
  { const ps = people(2), [a, b] = ps, v = below(a, 0), w = below(b, 1); settle(ps); const y = right(ps, [v, w]); ok(!y && grew(a) === 5, 'two type below it at the same moment: two rows, one for each', y ?? grew(a)); a.store.undo(); settle(ps); const z = right(ps, [w]); ok(!z && grew(a) === 4 && !seen(a).has(v!), '…and one undoes theirs: the other row stays', z ?? [...seen(a)]) }
  { const ps = people(2), [a, b] = ps, v = below(a, 0), w = below(b, 1, 1), x = below(a, 0), y0 = below(a, 2); settle(ps); const y = right(ps, [v, w, x, y0]); ok(!y && grew(a) === 6 && seen(a).get(w!)?.[0] === 'under C7', 'a table grows over a note some way below it: no record is made of it, and it is named', [y, seen(a).get(w!)]); b.store.undo(); settle(ps); const z = right(ps, [v, x, y0]); ok(!z && !seen(a).has(w!), '…and its author undoes it: that text goes, and nothing else', z) }
  { const [a] = people(1), v = beside(a, 1); const t = a.at().table; ok(t.columns.length === 4 && t.columns[3].name === 'Column 1' && seen(a).get(v!)?.[0].startsWith('T.c'), 'typed right beside a table: a column of it', [...seen(a)]); a.store.undo(); ok(a.at().table.columns.length === 3 && !seen(a).size, '…and one undo'); a.store.redo(); ok(seen(a).get(v!)?.[0].startsWith('T.c'), '…and redo') }
  { const ps = people(2), [a, b] = ps, v = beside(a, 0), w = beside(b, 0); settle(ps); const y = right(ps, [v, w]), n = a.at().table.columns.length; ok(!y && n === 5, 'two type beside it at the same moment: a column each', y ?? n); a.store.undo(); settle(ps); ok(!right(ps, [w]) && !seen(a).has(v!), '…and one undoes theirs: the other stays', right(ps, [w])) }
  if (G) {
    const { grow, growDown, growRight, covered, putBelow, rowAtEnd } = G, id = (s: string): string => s, one = (doc: Any, cells: Any, typed?: string): Any => growDown(doc, 's', cells, id, typed)
    const why = (doc: Any, cells: Any): number | null => one(doc, cells)?.parts[0].rids.length ?? null, x = { v: 'x' }
    ok([why(book(), { B6: x }), why(book(), { B6: x, C7: x, B9: x }), why(book({ totals: true }), { B7: x }), why(book(), { B7: x }), why(book(), { A6: x, E6: x }), why(book(), { B6: { f: '=1' } }), why(book(), { B6: null }), why(book(), { B6: { v: '' } }), why(book(), { B6: { bold: true } })].join() === '1,2,,,,,,,', 'below it: grows by the rows that follow without a gap; not below totals, further down, beside it, by a formula, an emptied or a coloured cell')
    { const d = book(); d.sheets[0].cells.D6 = x; ok(why(d, { B6: x }) === null, 'not into a row that is partly full') }
    { const d = book(); d.sheets[1].protect = { mode: 'block' }; ok(why(d, { B6: x }) === null && rowAtEnd(d, 's', 't') === null, 'a protected table does not grow'); const e = book(); e.sheets[1].steps = [{ kind: 'sort' }]; ok(why(e, { B6: x }) === null && rowAtEnd(e, 's', 't') === null, 'nor one whose rows are worked out') }
    { const d = book(); Object.assign(d.sheets[0].cells, { B4: x, D4: { f: '=B4' }, C7: x }); const [c] = covered(d, 's'), p = putBelow(d, 's', 't'), to = Object.entries(p.patch.cells) as Any; ok(c.keys.sort().join() === 'B4,D4' && to.filter(([, v]: Any) => !v).map(([k]: Any) => k).sort().join() === 'B4,D4' && to.filter(([, v]: Any) => v).map(([k, v]: Any) => `${k} ${v.v ?? v.f}`).sort().join() === 'B7 x,D7 =B4', 'cells under it are found, and put below it where nothing is', p) }
    // what a column does not take, or would not show, stays a cell (found by a reader)
    const bool = (v: unknown): unknown => { const d = book(); d.sheets[1].columns[0] = { id: 'k', name: 'K', type: 'bool' }; const g = growDown(d, 's', { B6: { v } }, (s: string, t: string) => (t === 'bool' ? /^(y|yes|true|1|✓)$/i.test(s) : s)); return g ? (g.patches[0].values.k[0]) : null }
    ok([bool('call back Monday'), bool('yes'), bool('No'), bool(true), bool('maybe')].join() === ',true,false,true,', 'below a yes/no column: yes and no are rows, other text stays a cell', [bool('call back Monday'), bool('yes'), bool('No'), bool(true)])
    ok(['link', 'lookup', 'rollup', 'multi', 'attachment', 'rating'].every((kind) => { const d = book(); d.sheets[1].columns[0].kind = kind; return why(d, { B6: x }) === null }) && ['url', 'email'].every((kind) => { const d = book(); d.sheets[1].columns[0].kind = kind; return why(d, { B6: x }) === 1 }), 'text below a link, a lookup, tags or a rating stays a cell; below an address it is a row')
    { const d = book(); d.sheets[0].merges = [{ r0: 5, c0: 1, r1: 5, c1: 3 }]; ok(why(d, { B6: x }) === null && rowAtEnd(d, 's', 't') === null, 'no growth into merged cells'); const e = book(); e.sheets[0].rowOutline = { hidden: [[5, 6]] }; ok(rowAtEnd(e, 's', 't') === null, 'Tab adds no row that would not show') }
    { const d = book(); d.sheets.push({ ...copy(d.sheets[1]), id: 'w', name: 'W', placed: { on: 's', r: 1, c: 6 } }); const g = one(d, { B6: x, G6: x }); ok(g.parts.length === 2 && g.patches.length === 2, 'pasted below two tables side by side: both grow') }
    { const d = book(); ok(growDown(d, 's', { B6: x }, id, undefined, { full: (row: number, c: number) => row === 5 && c === 2 }) === null && growDown(d, 's', { B6: x }, id, undefined, { may: () => false }) === null, 'nor over the result of a formula that fills several cells, nor by a value that the column refuses') }
    { const ps = people(2), [a, b] = ps; b.c({ op: 'setCanvasCells', sheet: 's', cells: { E3: { v: 'late payer#1' } } }); settle(ps); a.c({ op: 'addColumn', sheet: 't', column: { id: 'q', name: 'Q', type: 'text' } }); settle(ps); ok(grew(a) === 3 && covered(a.store.doc, 's')[0]?.keys.join() === 'E3', 'a table that got wider over a note beside it: the note is no new record, and it is named as covered', [grew(a), covered(a.store.doc, 's').map((c: Any) => c.keys)]) }
    { const d = book(); d.sheets[1].columns[0].type = 'date'; const g = growDown(d, 's', { B6: { v: '2026-12-25', format: 'd mmm yyyy' } }, id, '25 Dec 2026'), [p] = people(1, d); p.c(g.patches); const out = G.outOfTable(p.store.doc, 's', g.parts[0], { B6: { cell: { v: '2026-12-25', format: 'd mmm yyyy' }, made: g.parts[0].made.B6 } }); ok(JSON.stringify(out?.at(-1).cells) === '{"B6":{"v":"2026-12-25","format":"d mmm yyyy"}}', 'a day taken out of the table is a day', out) }
    { const d = book(), g = one(d, { B6: { v: 'Ada' } }), [p] = people(1, d); p.c(g.patches); const rid = g.parts[0].rids[0]; p.c({ op: 'setOverrides', sheet: 't', keys: [`n:${rid}`], v: [{ v: 99 }] }); const out = G.outOfTable(p.store.doc, 's', g.parts[0], { B6: { cell: { v: 'Ada', bold: true }, made: 'Ada' } }); ok(JSON.stringify(out?.at(-1).cells) === '{"B6":{"v":"Ada","bold":true},"D6":{"v":99}}', 'taken out of the table: with what was typed over a calculated cell, and as it looked', out) }
    { // to the right
      const col = (d: Any, cells: Any): Any => growRight(d, 's', cells)?.parts[0].cols.map((c: Any) => `${c.name} ${c.type}${c.format ? ` ${c.format}` : ''}`).join() ?? null, h = (d: Any, cells: Any): Any => (Object.assign(d.sheets[0].cells, cells), d), D = (v: Any, format?: string): Any => ({ v, ...(format ? { format } : {}) })
      const got = [col(book(), { E3: D(5) }), col(h(book(), { E2: D('Price') }), { E3: D(5, '$0.00') }), col(book(), { E2: D('Price') }), col(book(), { E2: D('Due'), E3: D('2026-12-25', 'd mmm'), E4: D('2026-12-26', 'd mmm') }), col(book(), { E3: D(true) }), col(book(), { E3: D(5), E4: D('x') }), col(book(), { E2: D('k'), E3: D('x') }), col(book(), { E2: D('P'), E3: D(1), F2: D('Q'), F4: D(2) })]
      ok(got.join(' | ') === 'Column 1 number | Price number $0.00 |  | Due date d mmm | Column 1 bool | Column 1 number | k 2 text | P number,Q number', 'what a new column is called and what it holds; a heading by itself waits for its first value', got)
      const no = [col(book(), { E3: { f: '=B3' } }), col(book(), { E3: D(1), E6: D(2) }), col(book(), { E1: D('x'), E3: D(1) }), col(book(), { F3: D(1) }), col(h(book(), { E4: D('note') }), { E3: D(1) }), col(book({ totals: true }), { E3: D(1), E6: D(2) }), (() => { const d = book(); d.sheets[0].merges = [{ r0: 2, c0: 4, r1: 3, c1: 5 }]; return col(d, { E3: D(1) }) })(), (() => { const d = book(); d.sheets[1].protect = { mode: 'block' }; return col(d, { E3: D(1) }) })(), (() => { const d = book(); d.sheets[1].steps = [{ kind: 'sort' }]; return col(d, { E3: D(1) }) })(), (() => { const d = book(); d.sheets.push({ ...copy(d.sheets[1]), id: 'w', name: 'W', placed: { on: 's', r: 1, c: 4 } }); return col(d, { E3: D(1) }) })()]
      ok(no.every((x) => x === null) && col(book({ totals: true }), { E3: D(1) }) === 'Column 1 number', 'no column: a formula, a block taller than the table, not right beside it, over a note, below totals, merged, protected, worked out, another table; but beside a table with totals', no)
      { const d = book(); d.sheets[1].columns[1].name = 'Qtr 1'; d.sheets[1].columns[2].name = 'Qtr 2'; ok(col(d, { E3: D(1) }) === 'Qtr 3 number', 'after Qtr 1 and Qtr 2 comes Qtr 3') }
      { const d = h(book(), { E2: D('Price', undefined) }); d.sheets[0].cells.E2.bold = true; const g = grow(d, 's', { E3: D(5, '$0.00') }, id), [p] = people(1, d); p.c(g.patches); const none = p.sh().cells.E2, c = g.parts[0].cols[0].id; p.c({ op: 'setCells', sheet: 't', col: c, rids: [2], v: [7] }); const out = G.outOfTable(p.store.doc, 's', g.parts[0], { E3: { cell: D(5, '$0.00'), made: 5 } }); p.c(out); ok(!none && JSON.stringify(['E2', 'E3', 'E4'].map((k) => p.sh().cells[k]?.v)) === '["Price",5,7]' && p.sh().cells.E4.format === '$0.00' && p.at().table.columns.length === 3, 'the heading that lay there is its name; and out of the table again, with what was typed since', [none, out]) }
      { const N = 20_000, d = book(); d.sheets[1].rids = [[1, N]]; d.sheets[1].nextRid = N + 1; for (const c of ['k', 'm', 'n']) d.sheets[1].data[c].v = Array.from({ length: N }, (_, i) => `${c}${i}`); const [a, b] = people(2, d), cells: Any = {}; for (let i = 0; i < N; i++) cells[`E${i + 3}`] = { v: i }; const t = performance.now(), g = grow(a.store.doc, 's', cells, id); a.c(g.patches); const m = a.mail(); b.hear(m); const ms = Math.round(performance.now() - t); ok(shown(a) === shown(b) && b.at().table.columns.length === 4 && ms < 4_000, `a column of ${N} values pasted beside it: ${ms} ms with a colleague`, ms) }
    }
    { // what a new column takes later, and what it grows past (found by a reader)
      const D = (v: Any, format?: string): Any => ({ v, ...(format ? { format } : {}) }), made = (first: Any, ...later: string[]): Any => {
        const [p] = people(1), g = growRight(p.store.doc, 's', { E3: first }); p.c(g.patches)
        for (const [i, x] of later.entries()) { const h = placedHit(placedList(p.store.doc, 's'), 3 + i, 4), q = placedTextPatch(h, x, coerceForColumn); p.c(q.patches) }
        const t = p.at().table, c = t.columns[3]; return [c.type, c.format ?? '', ...later.map((_, i) => { const v = readCell(t.data[c.id], i + 1); return [v, formatValue(v, c)] })]
      }
      const l = [made(D(true), 'maybe', 'no'), made(D(5, '$#,##0'), '$6.50', '7'), made(D(0.5, '0%'), '12.5%'), made(D('2026-12-25', 'd mmm yyyy'), '26 Dec 2026', 'soon'), made(D('12:30', 'hh:mm'), '13:45', '5'), made(D('n/a'), '5', '007'), made(D(5, '$0'), '1234.5678')]
      ok(JSON.stringify(l.map((x: Any) => x.slice(2).map((y: Any) => y[0]))) === '[["maybe",false],[6.5,7],[0.125],["2026-12-26","soon"],["13:45",5],[5,"007"],[1234.5678]]' && l[6][2][1] === '$1234.57' && l[0][2][1] === 'maybe' && l[1][2][1] === '$6.50' && l[2][2][1] === '12.5%', 'typed later into the new column: another word stays that word, a day is a day, a number after a word is a number, and the decimals show', l)
      { const [p] = people(1), g = growRight(p.store.doc, 's', { E3: D(5, '$#,##0') }); p.c(g.patches); const c = g.parts[0].cols[0].id; p.c({ op: 'setColumn', sheet: 't', col: c, patch: { format: '0' } }); const q = placedTextPatch(placedHit(placedList(p.store.doc, 's'), 3, 4), '6.5', coerceForColumn); ok(q.patches.every((x: Any) => x.op !== 'setColumn'), 'a format that somebody chose stays as it is', q) }
      { const d = book(); d.sheets[0].cells.E2 = D(9783161484100); ok(grow(d, 's', { E3: D(5) }, id).parts[0].cols[0].name === '9783161484100', 'a long number as a heading keeps its digits') }
      { const d = book(), b = d.sheets[0]; b.cells.E2 = D(0.5, '0%'); const g = grow(d, 's', { E3: D(5), E4: D('n/a'), E5: D(7) }, id), t = g.parts[0].cols[0]; ok(t.name === '50%' && t.type === 'number' && JSON.stringify(g.patches.at(-1).data.v) === '[5,"n/a",7]', 'a heading of 50% is called that, and numbers stay numbers beside an n/a', g)
        const [p] = people(1, d); p.c(g.patches); const out = G.outOfTable(p.store.doc, 's', g.parts[0], { E2: { cell: D(0.5, '0%'), made: t.name } }); ok(JSON.stringify(out?.at(-1).cells.E2) === '{"v":0.5,"format":"0%"}', '…and out of the table it is the cell that it was', out) }
      const no = (f: (d: Any) => void, cells: Any): boolean => { const d = book(); f(d); return grow(d, 's', cells, id) === null }
      ok(no((d) => { d.sheets[0].cells.E4 = { note: 'ask Kim' } }, { E3: D(1) }) && no((d) => { d.sheets[0].cells.C6 = { note: 'ask Kim' } }, { B6: D('x') }), 'no growth over a note on an empty cell')
      ok(no((d) => { d.sheets[0].protectedRanges = [{ id: 'r', ref: 'E1:E9', mode: 'block' }] }, { E3: D(1) }) && no((d) => { d.sheets[0].protectedRanges = [{ id: 'r', ref: 'B6:D6', mode: 'block' }] }, { B6: D('x') }), 'nor into protected cells')
      ok(no((d) => { d.sheets[0].filter = { ref: 'E2:F5', c0: 4, c1: 5, r0: 1, r1: 4, cols: {} }; d.sheets[0].cells.F2 = D('Task') }, { E3: D(1) }), 'nor into a list that has a filter of its own')
      ok([{ x: 1 }, [1], null].every((v) => { const d = book(); d.sheets[0].cells.E2 = { v }; const g = grow(d, 's', { E3: D(1) }, id); return !g || g.parts[0].cols[0].name === 'Column 1' }), 'a file with nonsense where the heading is: never a name')
      { const [p] = people(1), h = placedHit(placedList(p.store.doc, 's'), 1, 1), q = (x: string): Any => placedTextPatch(h, x, coerceForColumn); ok(q('Client').patches[0].patch.name === 'Client' && q('M').patches[0].patch.name === 'M 2' && !q('K').patches.length && q('').refused === 'header' && q('=1').refused === 'header', 'typing over a heading of a table names its column', [q('Client'), q('M'), q('K'), q('')]) }
      { const { setColumnType } = await import('../dash/src/store.ts') as Any, ps = people(2), [a, b] = ps; a.c(growRight(a.store.doc, 's', { E3: D('n/a'), E4: D('x') }).patches); settle(ps); const c = a.at().table.columns[3].id; b.c({ op: 'setCells', sheet: 't', col: c, rids: [2], v: ['$6'] }); settle(ps); const said: string[] = [], okd = setColumnType(a.store, 't', c, 'number', (m: string) => said.push(m), readAs); settle(ps); const v = [0, 1].map((i) => readCell(b.at().table.data[c], i)); a.store.undo(); settle(ps)
        ok(okd && said.length === 1 && JSON.stringify(v) === '["n/a",6]' && shown(a) === shown(b) && readCell(b.at().table.data[c], 1) === '$6', 'a column that dash called text by its first word can be made one of numbers: the word stays, for everybody, and one undo', [okd, said, v]); const own = people(1)[0]; ok(!setColumnType(own.store, 't', 'k', 'number', () => {}, readAs) || own.at().table.columns[0].type === 'number', 'a column whose type somebody chose is asked as before') }
      { const { setColumnType } = await import('../dash/src/store.ts') as Any, d = book(), said: string[] = []; Object.assign(d.sheets[1], { rids: [[1, 6]], nextRid: 7, columns: [{ id: 'k', name: 'K', type: 'text', seen: 'text' }, { id: 'm', name: 'M', type: 'text' }], data: { k: { enc: 'raw', v: ['n/a', '$6', '$6', '$7', '$6', '$7'] }, m: { enc: 'raw', v: ['Kim', 'Bo', 'yes', 'Al', 'Bo', 'no'] } } }); const [p] = people(1, d), to = (c: string, type: string): Any => { const y = setColumnType(p.store, 't', c, type, (m: string) => said.push(m), readAs), x = p.at().table; return [y, ...[0, 1, 2, 3, 4, 5].map((i) => readCell(x.data[c], i))] }
        const l = [to('k', 'number'), to('k', 'text'), to('k', 'number'), to('k', 'text'), to('k', 'bool')]; ok(JSON.stringify([l[0], l[2], l[4]]) === '[[true,"n/a",6,6,7,6,7],[true,"n/a",6,6,7,6,7],[true,"n/a","6","6","7","6","7"]]', 'a guessed column goes from one type to another and back, also when its texts repeat', l)
        const m = to('m', 'bool'); ok(m[0] === false && m[1] === 'Kim' && /Kim/.test(said.at(-1)!), 'names are not made FALSE: the change is refused, as for numbers', [m, said.at(-1)]) }
      { const { withDecimals, decimalsOf, plainDigits } = await import('../dash/src/placedgrid.ts') as Any, l = ['$#,##0', '#,##0.00', '0%', '0 kg', '0.00E+00', 'mm:ss.0', '# ?/?', '0;-0', '[h]:mm', '[$€-407] #,##0.00'].map((f) => plainDigits(f)), [p] = people(1), g = growRight(p.store.doc, 's', { E3: D(12000, '0.00E+00'), E4: D(12345.678, '0.00E+00') })
        ok(l.join() === 'true,true,true,true,false,false,false,false,false,true' && g.parts[0].cols[0].format === '0.00E+00' && withDecimals('$#,##0', decimalsOf([6.5], '$#,##0')) === '$#,##0.00', 'decimals are only added to a format that has room for them', [l, g.parts[0].cols[0].format]) }
      for (const own of [false, true]) { // somebody types in the column while somebody else, apart from them, gives it another type
        const { setColumnType } = await import('../dash/src/store.ts') as Any, d = book(); Object.assign(d.sheets[1], { columns: [{ id: 'k', name: 'K', type: 'text', ...(own ? {} : { seen: 'text' }) }], data: { k: { enc: 'raw', v: own ? ['1', '$6', '3'] : ['none', '$6', '3'] } } }); const ps = people(2, d), [a, b] = ps, told: Any[] = []; b.sync.onTaken = (x: Any) => told.push(x)
        const said: string[] = []; setColumnType(a.store, 't', 'k', 'number', (m: string) => said.push(m), readAs); b.on(() => b.c({ op: 'setCells', sheet: 't', col: 'k', rids: [1], v: [own ? '25' : 25] })); b.on(() => b.c({ op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['later'] })); settle(ps)
        const v = [0, 1, 2].map((i) => readCell(a.at().table.data.k, i)), there = v.map(String), lost = ['25', 'later'].filter((x) => !there.includes(x)), named = told.flatMap((x) => notThere(b.store.doc, x))
        ok(shown(a) === shown(b) && a.at().table.columns[0].type === 'number' && JSON.stringify(named.sort()) === JSON.stringify(own ? lost.sort() : []) && (own || (v[0] === 25 && v[1] === 'later')), own ? 'a colleague types while a column gets another type: what is told as lost is lost, and nothing else' : 'a colleague types while a guessed column gets another type: only what it reads otherwise is written, and theirs stays', [v, named, a.at().table.columns[0].type])
        if (!own) { a.store.undo(); settle(ps); ok(shown(a) === shown(b) && readCell(a.at().table.data.k, 0) === 25, '…and after an undo everybody has the same', [0, 1, 2].map((i) => readCell(a.at().table.data.k, i))) } }
      { const { setColumnType } = await import('../dash/src/store.ts') as Any, to = (type: string, v: Any[]): string => { const d = book(); Object.assign(d.sheets[1], { rids: [[1, v.length]], nextRid: v.length + 1, columns: [{ id: 'k', name: 'K', type: 'text', seen: 'text' }], data: { k: { enc: 'raw', v } } }); const [p] = people(1, d); setColumnType(p.store, 't', 'k', type, () => {}, readAs); const x = p.at().table.data.k; return JSON.stringify(v.map((_, i) => readCell(x, i))) }
        const l = [to('bool', ['maybe', 'yes', 'no', '0', true]), to('date', ['2026-01-05', '9 Jan 2026', '2026-01-05 14:30', 'to be confirmed', '24/12/2026', '3/4/2026']), to('number', ['n/a', '50%', '$6', '1,200', '007', true, 7, null])]
        ok(l.join() === '["maybe",true,false,false,true],["2026-01-05","2026-01-09","2026-01-05 14:30","to be confirmed","2026-12-24","2026-04-03"],["n/a",0.5,6,1200,7,"true",7,null]', 'made another type: what does not read as that stays the text it was (a yes among numbers is the text “true”, whatever the column was in between), and one day settles the order of the others', l)
        // the coordinator's list, in three languages
        const X = ['1.200 €', '1 200,50 €', '1\u00a0200,50 €', '1\u202f200,50 €', '$1,200', '(5)', '12 %', '12 34', '24 Dec 2026', 'offen'], want: Any = { 'de-DE': [1200, 0, 0, 0, 1.2, -5, 0.12, 0, 0, 0], 'fr-FR': [1200, 1200.5, 1200.5, 1200.5, 1.2, -5, 0.12, 0, 0, 0], 'en-US': [1.2, 0, 0, 0, 1200, -5, 0.12, 0, 0, 0] }
        for (const [lang, w] of Object.entries(want) as Any) { setViewerLocale(lang); const a = readAs('number', X), typed = X.map((x) => coerceInput(undefined, x)?.v), d = readAs('date', ['03/04/2026', '24 Dec 2026', 'offen']), y = readAs('bool', ['yes', 'offen']), us = lang === 'en-US'
          ok(JSON.stringify(a.v) === JSON.stringify(X.map((x, i) => w[i] || x)) && X.every((_, i) => !w[i] || typed[i] === w[i]) && new RegExp(`: ${w.filter((n: number) => !n).length}\\.`).test(a.said.join()) && JSON.stringify(d.v) === JSON.stringify([us ? '2026-03-04' : '2026-04-03', '2026-12-24', 'offen']) && d.said.length === 2 && d.said[1].includes(us ? 'month and day' : 'day and month') && JSON.stringify(y.v) === '[true,"offen"]', `amounts, a day and a word in ${lang}: read as typed there, the rest stays, and that is said`, [a, typed, d, y]) }
        setViewerLocale('en-US'); ok(JSON.stringify(readAs('date', ['13/4/2026', '4/13/2026', '3/4/2026', '31/2/2026']).v) === '["2026-04-13","2026-04-13","2026-03-04","31/2/2026"]', 'days that contradict each other, and one that does not exist') }
      { const d = book(); d.sheets[0].cells.C4 = { note: 'ask Kim' }; ok(covered(d, 's')[0]?.keys.join() === 'C4', 'a note under a table is named too') }
    }
    for (const under of ['x', -1, NaN, {}, 1e99]) { const d = book(); d.sheets[1].placed.under = under; d.sheets[0].cells.B4 = x; ok(covered(d, 's').length === 1, `a file that says nonsense about them (${JSON.stringify(under)}): still found`) }
    { const cells: Any = {}, N = 20_000; for (let i = 0; i < N; i++) for (const c of 'BCD') cells[c + (i + 6)] = { v: c + i }; const [a, b] = people(2), t = performance.now(), g = one(a.store.doc, cells); a.c(g.patches); const m = a.mail(); b.hear(m); const ms = Math.round(performance.now() - t); ok(m.length === 1 && grew(b) === N + 3 && shown(a) === shown(b) && ms < 4_000, `${N} rows pasted below it: one edit, ${ms} ms with a colleague`, [m.length, grew(b), ms]); a.store.undo(); ok(grew(a) === 3, '…and one undo') }
  }
}

if (process.env.ONLY !== 'hand') {
  const RUNS = Number(process.env.RUNS ?? 300), SEED = Number(process.env.SEED ?? 1), bad: string[] = []
  const KINDS = ['under', 'under', 'under', 'low', 'low', 'pair', 'pair', 'side', 'side', 'side', 'in', 'row', 'hin', 'del', 'undo', 'redo', 'hear', 'hear', 'hear', 'hear', 'merge', 'reopen']
  const play = (acts: Any[], two: boolean): string | null => {
    uid = 1; failed.length = 0; TOLD.clear()
    const ps = people(3, book({ two, wide: true })), box: Any[][][] = [[], [], []], calm = !acts.some((x) => x.k === 'del'), firm = [0, 1, 2].map((i) => !acts.some((x) => x.i === i && ['undo', 'redo', 'reopen'].includes(x.k))), said: string[] = []
    const send = (i: number): void => { const m = ps[i].mail(); if (m.length) box.forEach((b, j) => { if (j !== i) b.push(m) }) }
    const drain = (): boolean => { for (let q = 0; box.some((b) => b.length); q++) { if (q > 4000) return false; const m = box[q % 3].shift(); if (m) { ps[q % 3].hear(copy(m)); send(q % 3) } } return true }
    try {
      for (const { k, i, x, y } of acts) {
        const p = ps[i], id = two && x % 3 === 0 ? 'u' : 't', j = p.at(id), n = j ? j.rect.r1 - j.rect.r0 : 0
        // (each has a column of their own for what lies loose: two in one cell is another matter)
        const put = (v: string | null): void => { if (v && firm[i]) said.push(v) }
        if (k === 'under') put(below(p, y % 3, 0, id)); else if (k === 'low') put(below(p, i, 1 + (x % 3), id))
        else if (k === 'side') put(beside(p, x, id))
        // (a cell and then the one beside it, as people type: two steps)
        else if (k === 'pair') { put(below(p, i, 1 + (x % 3), id)); put(below(p, i + 3, 1 + (x % 3), id)) }
        else if (k === 'in' && j) { const key = A(j.rect.r0 + 1 + (x % n), 1 + i), t = j.table, d = t.data['kmn'[i]]; const v = readCell(d, x % n); if (v === null || v === undefined) { const w = `${p.name}#${uid++}`; void key; p.c({ op: 'setCells', sheet: id, col: 'kmn'[i], rids: [ridAt(t, x % n)], v: [w] }); put(w) } }
        // (from the menu: the row is there at once, and nobody has typed in it)
        else if (k === 'row' && j && j.table.columns.every((_: Any, c: number) => !p.sh().cells[A(j.rect.r1 + 1, 1 + c)]) && !placedOn(p.store.doc, 's').some((q: Any) => q.rect.r0 === j.rect.r1 + 1)) p.on(() => p.c(insertRowsAt(j.table, n, 1)))
        else if (k === 'hin' && j) p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: x % 2 ? 0 : j.rect.r1 + 1, count: 1 })
        else if (k === 'del' && j && n > 2) p.c(deleteRowsAt(j.table, x % n, 1))
        else if (k === 'undo') p.on(() => p.store.undo()); else if (k === 'redo') p.on(() => p.store.redo())
        else if (k === 'hear') { const m = box[i].shift(); if (m) p.hear(copy(m)) }
        else if (k === 'merge') p.merge(ps[(i + 1 + x % 2) % 3])
        else if (k === 'reopen') { send(i); ps[i] = new Typist(p.name, copy(p.store.doc), copy(p.sync.toJSON()), p.block + 3) }
        send(i)
      }
      if (!drain()) return 'they never stop'
      asked(ps); for (let i = 0; i < 3; i++) { send(i) }
      if (!drain()) return 'they never stop'
      if (failed.length) return `an edit threw: ${failed[0]}`
      return right(ps, calm ? said : [])
    } catch (e) { return `THREW ${String((e as Error).stack).slice(0, 600)}` }
  }
  const ridAt = (t: Any, i: number): number => { for (const [a, n] of t.rids) { if (i < n) return a + i; i -= n } return -1 }
  let quiet = 0
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    const d = dice(seed), two = d.R() < 0.3, wild = d.R() < 0.5; let acts: Any[] = Array.from({ length: 5 + d.I(14) }, () => ({ k: KINDS[d.I(KINDS.length)], i: d.I(3), x: d.I(8), y: d.I(6) })).filter((a: Any) => wild || !['del', 'undo', 'redo', 'reopen'].includes(a.k))
    if (!wild) quiet++
    let why = play(acts, two)
    if (!why) continue
    if (bad.length < 4) for (let more = true; more;) { more = false; for (let i = 0; i < acts.length; i++) { const l = acts.filter((_, j) => j !== i), w = play(l, two); if (w && w.replace(/[\w#]+/, '').slice(0, 9) === why!.replace(/[\w#]+/, '').slice(0, 9)) { acts = l; why = w; more = true; break } } }
    bad.push(`${seed}${two ? ' two' : ''}: ${acts.map((x) => `${'abc'[x.i]}:${x.k}${x.x}${x.y}`).join(' ')}  ${why!.slice(0, 420)}`)
  }
  ok(!bad.length, `in any order: ${RUNS - bad.length} of ${RUNS} end the same, no text twice; every text of those who undid nothing themselves is seen, or named as covered, or they were told (${quiet} without any undo or delete)`, bad.slice(0, 5).join('\n        '))
}
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
