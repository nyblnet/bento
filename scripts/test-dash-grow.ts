#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A TABLE ON A SPREADSHEET GROWS WHEN SOMEBODY TYPES BELOW IT, and others type there at that moment. Every text is typed once and has
// a name of its own; in the end it is seen once, in the table or beside it, and not under it. And all copies are equal.
//
//   node scripts/test-dash-grow.ts        (RUNS=n SEED=n for the random part; ONLY=hand|random; OLD=1: as before there was growth)

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const { Person, shown, copy, dice, diff, asked, failed, A } = await import('./lib/dash-people.ts') as Any
const { placedOn } = await import('../dash/src/placement.ts') as Any
const { readCell } = await import('../dash/src/store.ts') as Any
const { insertRowsAt, deleteRowsAt, setRidBlock } = await import('../dash/src/rowcol.ts') as Any
const { coerceForColumn } = await import('../dash/src/grid.ts').catch(() => ({ coerceForColumn: (s: string) => s })) as Any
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
  watch: Any = null; block: number; turn = 0 // (a row's number is used once: the app keeps count, here each turn has its own)
  /** texts of theirs that went with a row that somebody deleted, or undid: they were told */
  constructor(name: string, doc: Any, state?: Any, block = 1) { super(name, doc, state); this.block = block; this.sync.onTaken = (x: Any) => { for (const v of x.said) TOLD.add(v) }; if (G) this.watch = new G.Covers(this.store, this.sync) }
  on<T>(f: () => T): T { setRidBlock(this.block * 3 * 8_388_608 + this.turn++ * 1_000); try { return f() } finally { setRidBlock(null) } }
  hear(m: Any[]): void { this.on(() => { super.hear(m); this.watch?.look() }) }
  merge(o: Any): void { this.on(() => { super.merge(o); this.watch?.look() }) }
  /** what the screen does with cells that are written */
  write(cells: Any): void { this.on(() => { const g = G?.growDown(this.store.doc, 's', cells, coerceForColumn); this.c(g ? g.patches : { op: 'setCanvasCells', sheet: 's', cells }) }) }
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
const grew = (p: Any, id = 't'): number => { const j = p.at(id); return j ? j.rect.r1 - j.rect.r0 : -1 }
const right = (ps: Any[], want: Any[]): string | null => { const s = seen(ps[0]), d = ps.slice(1).map((p) => shown(p)).find((x) => x !== shown(ps[0])); if (d) return `copies differ${diff(d, shown(ps[0]))}`; for (const [v, w] of s) if (w.length > 1) return `${v} is there ${w.length} times: ${w}`; for (const v of want) { const w = s.get(v); if (!w && TOLD.has(v)) continue; if (!w) return `${v} is gone`; if (w[0].startsWith('under')) return `${v} is ${w[0]}` } return null }

if (process.env.ONLY !== 'random') {
  console.log('by hand')
  { const [a] = people(1), v = below(a, 0); ok(grew(a) === 4 && seen(a).get(v!)?.[0] === 'T.k3', 'typed right below a table: a row of it', [grew(a), [...seen(a)]]); a.store.undo(); ok(grew(a) === 3 && !seen(a).size, '…and one undo takes back both', [grew(a), [...seen(a)]]); a.store.redo(); ok(grew(a) === 4 && seen(a).get(v!)?.[0] === 'T.k3', '…and redo') }
  { const ps = people(2), [a, b] = ps, v = below(a, 0), w = below(b, 1); settle(ps); const y = right(ps, [v, w]); ok(!y && grew(a) === 5, 'two type below it at the same moment: two rows, one for each', y ?? grew(a)); a.store.undo(); settle(ps); const z = right(ps, [w]); ok(!z && grew(a) === 4 && !seen(a).has(v!), '…and one undoes theirs: the other row stays', z ?? [...seen(a)]) }
  { const ps = people(2), [a, b] = ps, v = below(a, 0), w = below(b, 1, 1), x = below(a, 0), y0 = below(a, 2); settle(ps); const y = right(ps, [v, w, x, y0]); ok(!y, 'one types some way below it while the table grows over that place: it becomes a row, once', y); b.store.undo(); settle(ps); const z = right(ps, [v, x, y0]); ok(!z && !seen(a).has(w!), '…and its author undoes it: that text goes, and nothing else', z ?? [...seen(a)]); b.store.redo(); settle(ps); const q = right(ps, [v, w, x, y0]); ok(!q, '…and redoes it', q) }
  if (G) {
    const { growDown, covered, putBelow, rowAtEnd } = G, id = (s: string): string => s, one = (doc: Any, cells: Any, typed?: string): Any => growDown(doc, 's', cells, id, typed)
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
    { // typed as people type: a name, then the number beside it
      const ps = people(2), [a, b] = ps, grow = (): void => { below(a, 0); below(a, 0) }; b.write({ B7: { v: 'name#n' } }); b.write({ C7: { v: '77#n' } }); grow(); settle(ps); const at = (v: string): string => seen(a).get(v)?.[0] ?? '-', one_ = [at('name#n'), at('77#n')]; b.store.undo(); settle(ps); const two_ = [at('name#n'), at('77#n')]; b.store.undo(); settle(ps); const three = [at('name#n'), at('77#n')]; b.store.redo(); b.store.redo(); settle(ps)
      ok(one_[0].startsWith('T.k') && one_[1] === one_[0].replace('.k', '.m') && two_.join() === `${one_[0]},-` && three.join() === '-,-' && right(ps, ['name#n', '77#n']) === null, 'two cells typed one after the other become one row, and undo takes them back one by one; and redo', [one_, two_, three, [...seen(a)]]) }
    { const ps = people(2), [a, b] = ps; b.write({ B7: { v: 'p#1' }, B9: { v: 'p#2' } }); below(a, 0); below(a, 0); settle(ps); below(a, 0); below(a, 0); settle(ps); const was = right(ps, ['p#1', 'p#2']); b.store.undo(); settle(ps); const gone = !seen(a).has('p#1') && !seen(a).has('p#2'); b.store.redo(); settle(ps); ok(!was && gone && right(ps, ['p#1', 'p#2']) === null, 'one step whose cells become rows at two moments: undone and done again as a whole', [was, gone, right(ps, ['p#1', 'p#2'])]) }
    { const d = book(); d.sheets[1].columns[0].type = 'date'; const g = growDown(d, 's', { B6: { v: '2026-12-25', format: 'd mmm yyyy' } }, id, '25 Dec 2026'), [p] = people(1, d); p.c(g.patches); const out = G.outOfTable(p.store.doc, 's', g.parts[0], { B6: { cell: { v: '2026-12-25', format: 'd mmm yyyy' }, made: g.parts[0].made.B6 } }); ok(JSON.stringify(out?.at(-1).cells) === '{"B6":{"v":"2026-12-25","format":"d mmm yyyy"}}', 'a day taken out of the table is a day', out) }
    { const j = book(); ok(G.rowOf(j, 's', 't', 1, '=1+1', id) === null && G.rowOf(j, 's', 't', 1, 'x', id)?.row === 5, 'a formula that was being typed below is no row, other text is') }
    { // corrected, and the correction undone, before the table grows over it
      const ps = people(2), [a, b] = ps; b.write({ C7: { v: '77#c' } }); b.write({ B7: { v: 'Jhon#c' } }); b.write({ B7: { v: 'John#c' } }); b.store.undo(); below(a, 0); below(a, 0); settle(ps); const one_ = right(ps, ['77#c', 'Jhon#c']); b.store.undo(); settle(ps); const two_ = [seen(a).has('Jhon#c'), right(ps, ['77#c'])]; b.store.undo(); settle(ps); ok(!one_ && !two_[0] && !two_[1] && !seen(a).has('77#c'), 'a correction that was undone first: undo takes the name, and then the number', [one_, two_, [...seen(a)]]) }
    { const d = book(), g = one(d, { B6: { v: 'Ada' } }), [p] = people(1, d); p.c(g.patches); const rid = g.parts[0].rids[0]; p.c({ op: 'setOverrides', sheet: 't', keys: [`n:${rid}`], v: [{ v: 99 }] }); const out = G.outOfTable(p.store.doc, 's', g.parts[0], { B6: { cell: { v: 'Ada', bold: true }, made: 'Ada' } }); ok(JSON.stringify(out?.at(-1).cells) === '{"B6":{"v":"Ada","bold":true},"D6":{"v":99}}', 'taken out of the table: with what was typed over a calculated cell, and as it looked', out) }
    { const [p] = people(1, book()); const cells: Any = {}; for (let i = 0; i < 900; i++) cells[`B${i + 100}`] = { v: `x${i}` }; p.write(cells); p.write(Object.fromEntries(Object.entries(cells).map(([k, v]) => [k.replace('B', 'C'), v]))); const t = performance.now(); for (let i = 0; i < 20; i++) p.write({ F1: { v: i } }); const ms = (performance.now() - t) / 20; ok(ms < 25, `an edit after 1,800 cells were written beside a table: ${ms.toFixed(1)} ms`) }
    for (const under of ['x', -1, NaN, {}, 1e99]) { const d = book(); d.sheets[1].placed.under = under; d.sheets[0].cells.B4 = x; ok(covered(d, 's').length === 1, `a file that says nonsense about them (${JSON.stringify(under)}): still found`) }
    { const cells: Any = {}, N = 20_000; for (let i = 0; i < N; i++) for (const c of 'BCD') cells[c + (i + 6)] = { v: c + i }; const [a, b] = people(2), t = performance.now(), g = one(a.store.doc, cells); a.c(g.patches); const m = a.mail(); b.hear(m); const ms = Math.round(performance.now() - t); ok(m.length === 1 && grew(b) === N + 3 && shown(a) === shown(b) && ms < 4_000, `${N} rows pasted below it: one edit, ${ms} ms with a colleague`, [m.length, grew(b), ms]); a.store.undo(); ok(grew(a) === 3, '…and one undo') }
  }
}

if (process.env.ONLY !== 'hand') {
  const RUNS = Number(process.env.RUNS ?? 300), SEED = Number(process.env.SEED ?? 1), bad: string[] = []
  const KINDS = ['under', 'under', 'under', 'low', 'low', 'pair', 'pair', 'in', 'row', 'hin', 'del', 'undo', 'redo', 'hear', 'hear', 'hear', 'hear', 'merge', 'reopen']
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
      asked(ps); for (let i = 0; i < 3; i++) { ps[i].watch?.look(); send(i) }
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
  ok(!bad.length, `in any order: ${RUNS - bad.length} of ${RUNS} end the same, no text twice; every text of those who undid nothing themselves is seen, or they were told (${quiet} without any undo or delete)`, bad.slice(0, 5).join('\n        '))
}
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
