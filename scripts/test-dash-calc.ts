#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ONE CALCULATION for everything that shows a workbook (dash/src/calc.ts), and never an old one.
//
//   node scripts/test-dash-calc.ts

import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { Store, applyPatch } = await import('../dash/src/store.ts')
const { DashSync, committableList } = await import('../dash/src/sync/crdt.ts')
const { calculated, calculateAll, different, editionOf, NOT_READ, READ, recalculate, tune } = await import('../dash/src/calc.ts')
const { cellKey, sameCell } = await import('../dash/src/cellformula.ts')
const { SHEET_FIELDS } = await import('../dash/src/addresses.ts')
const { setViewerLocale } = await import('../dash/src/format.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok   ' : 'FAIL '} ${m}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const book = (cells: Any): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: {}, modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] })
const at = (doc: Any, r: number, c: number, id = 's'): unknown => (calculated(doc).get(id) as Any)?.values.get(cellKey(r, c))

console.log('kept until the workbook changes, however it changes')
{
  const st = new Store(book({ A1: { v: 1 }, B1: { f: '=A1*2' } })) as Any
  const one = calculated(st.doc)
  ok(one === calculated(st.doc) && at(st.doc, 0, 1) === 2, 'asked twice, worked out once')
  const type = (v: number): Any => ({ op: 'setCanvasCells', sheet: 's', cells: { A1: { v } } })
  st.commit(type(5)); ok(at(st.doc, 0, 1) === 10, 'an edit')
  st.undo(); ok(at(st.doc, 0, 1) === 2, 'undo')
  st.redo(); ok(at(st.doc, 0, 1) === 10, 'redo')
  const e = editionOf(st.doc)
  st.doc.sheets[0].cells.A1 = { v: 7 }; st.changedRemotely()
  ok(at(st.doc, 0, 1) === 14 && editionOf(st.doc) !== e, 'somebody else’s edit (what a chart of a dataset is drawn from asks for the same number)')
  st.replaceDoc(book({ A1: { v: 9 }, B1: { f: '=A1*2' } })); ok(at(st.doc, 0, 1) === 18, 'another version of the file')
  const loose = book({ A1: { v: 1 }, B1: { f: '=A1*2' } })
  calculated(loose); loose.sheets[0].cells.A1.v = 4
  ok(at(loose, 0, 1) === 8 && editionOf(loose) === 0, 'of a copy that no store holds nothing is kept')
}

console.log('nobody draws a workbook that is half changed')
{
  const cells = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`A${i + 1}`, { v: i + 1 }])) as Any
  cells.C1 = { f: '=SUM(A1:A6)' }
  const person = (name: string): Any => {
    const sync = new DashSync(name) as Any, doc = copy(book(cells)), out: Any[] = []
    sync.adopt(doc)
    const store = new Store(doc) as Any
    store.beforePatch((l: Any[]) => { const k = committableList(store.doc, l); if (k.length) out.push(...copy(sync.local(store.doc, k))); return k }, { undo: true })
    store.afterPatch(() => sync.settle(store.doc))
    store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
    return { store, sync, out }
  }
  const ann = person('ann'), bob = person('bob')
  bob.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { A3: { v: 100 } } })
  ann.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 2, count: -1 })
  ann.sync.apply(ann.store.doc, copy(bob.out)); ann.store.changedRemotely() // typed in the row she has deleted
  const seen: unknown[] = []
  ann.store.on('doc', () => seen.push([ann.store.doc.sheets[0].cells.A3?.v, at(ann.store.doc, 0, 2)]))
  ann.store.undo()
  ok(JSON.stringify(seen) === '[[100,118]]' && at(ann.store.doc, 0, 2) === 118, `a row brought back holds what somebody typed in it when the screen is drawn, not one edit later (${JSON.stringify(seen)})`)
}

console.log('what a formula reads beside the cells')
{
  const worth = tune.worth
  tune.worth = -1
  const model = readFileSync(new URL('../dash/src/model.ts', import.meta.url), 'utf8')
  const fields = (name: string): string[] => {
    const i = model.indexOf(`export interface ${name} {`), body = model.slice(i, model.indexOf('\n}', i)).replace(/\/\*[\s\S]*?\*\//g, '')
    return [...body.matchAll(/^ {2}([a-zA-Z]+)\??:/gm)].map((m) => m[1])
  }
  const listed = (k: 'doc' | 'canvas'): Set<string> => new Set([...READ[k], ...NOT_READ[k]])
  const OF_DATASETS = ['condfmt', 'steps', 'formula:', 'columns', 'rids', 'nextRid', 'data', 'source', 'totals', 'tableName', 'tableViews', 'view', 'views', 'filters', 'sort', 'from', 'query', 'pivot', 'derived']
  const missing = [...fields('DashDoc').filter((k) => !listed('doc').has(k)), ...fields('CanvasSheet').filter((k) => !listed('canvas').has(k)), ...Object.keys(SHEET_FIELDS).filter((k) => !OF_DATASETS.includes(k) && !listed('canvas').has(k))]
  ok(fields('DashDoc').length > 15 && fields('CanvasSheet').length > 8 && !missing.length, `every field of a workbook and of a spreadsheet is on the list of what is read or on the list of what is not (edition.ts)${missing.length ? `: ${missing.join(', ')} on neither` : ''}`)
  const make = (): Any => {
    const st = new Store(book({ A1: { v: 1234.5 }, A2: { v: 2 }, A3: { v: 3 }, B1: { f: '=SUBTOTAL(109,A1:A3)' }, B2: { f: '=rate*2' }, B3: { f: '=TEXT(A1,"#,##0.0")' }, B4: { f: '=SUM(A1:A2)' }, B5: { f: '=A3' } })) as Any
    st.doc.names = { rate: { ref: 'S!$A$2' }, other: { ref: 'S!$A$3' } }
    calculated(st.doc)
    st.commit({ op: 'setCanvasCells', sheet: 's', cells: { F1: { v: 1 } } }); calculated(st.doc)
    return st
  }
  const all = (what: string, act: (st: Any) => void, changes = true): void => {
    const st = make(), before = JSON.stringify([...calculated(st.doc).get('s')!.values].sort()), n = tune.all + tune.carried
    act(st)
    const x = calculated(st.doc), y = calculateAll(st.doc), now = JSON.stringify([...x.get('s')!.values].sort())
    ok(tune.all + tune.carried > n && !different(x.get('s'), y.get('s')!).length && (now !== before) === changes, `${what}: seen, and not taken for an edit of cells${now === before || changes ? '' : ` (${before} ${now})`}`)
  }
  all('rows folded away, which SUBTOTAL leaves out', (st) => st.commit({ op: 'setSheetProps', sheet: 's', props: { rowOutline: { hidden: [[1, 1]] } } }))
  all('a name that stands for another cell', (st) => st.commit({ op: 'setDocProps', props: { names: { ...st.doc.names, rate: { ref: 'S!$A$3' } } } }))
  all('cells merged over a value', (st) => st.commit({ op: 'setSheetProps', sheet: 's', props: { merges: [{ r0: 0, c0: 0, r1: 1, c1: 0 }] } }))
  all('the way somebody writes numbers', () => setViewerLocale('de-DE'))
  setViewerLocale(undefined)
  { const zone = process.env.TZ; all('another time zone', () => { process.env.TZ = 'Asia/Tokyo' }, false); if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone }
  all('a sheet more', (st) => st.commit({ op: 'setSheet', id: 'n', sheet: { id: 'n', name: 'N', kind: 'canvas', cells: {} }, at: 1 }), false)
  all('a change nobody has described', (st) => { st.doc.sheets[0].cells.A3 = { v: 50 }; st.changedRemotely() })
  {
    const st = make(), n = tune.all
    st.commit({ op: 'setCanvasCells', sheet: 's', cells: { A3: { v: 50 } } })
    st.doc.sheets[0].cells.A2.v = 40 // (in place, and nobody said so)
    ok(at(st.doc, 1, 1) === 80 && at(st.doc, 4, 1) === 50 && tune.all === n, 'a cell changed in place is seen with the next edit, whoever forgot to say it')
  }
  {
    const st = new Store(book({ A1: { v: 5 }, A2: { f: '=SUBTOTAL(9,A1)' }, A4: { f: '=SUBTOTAL(9,A1:A2)' }, B1: { f: '=A4+1' } })) as Any
    calculated(st.doc)
    st.commit([{ op: 'setSheetProps', sheet: 's', props: { name: 'Else' } }, { op: 'setCanvasCells', sheet: 's', cells: { A2: { f: '=SUM(A1)' } } }])
    ok(at(st.doc, 3, 0) === 10 && at(st.doc, 0, 1) === 11, 'a subtotal that is an ordinary sum now, and comes to the same, counts in the subtotal over it')
  }
  {
    const st = new Store(book(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`A${i + 1}`, { v: 10 ** i }])))) as Any
    st.doc.sheets.push({ id: 'z', name: 'Z', kind: 'canvas', cells: { A1: { f: '=SUM(S!A3:A7)' } } })
    calculated(st.doc)
    st.commit([{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 4, count: 1 }, { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 5, count: -1 }])
    ok(st.doc.sheets[1].cells.A1.f === '=SUM(S!A3:A7)' && at(st.doc, 0, 0, 'z') === 1101100, `a row put in and another deleted: the formula reads as it did, and it is another sum (${String(at(st.doc, 0, 0, 'z'))})`)
  }
  {
    const st = new Store(book({ A1: { v: 1 }, A2: { v: 2 }, C1: { v: 0 } })) as Any
    st.doc.sheets.push({ id: 'z', name: 'Z', kind: 'canvas', cells: { A1: { f: '=SUM(S!A:A)' }, A2: { f: '=SUM(S!1:1)' } } })
    calculated(st.doc)
    st.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }); calculated(st.doc)
    st.commit({ op: 'shiftCanvas', sheet: 's', axis: 'col', at: 0, count: 1 }); calculated(st.doc)
    st.commit({ op: 'setCanvasCells', sheet: 's', cells: { A1: { v: 50 }, B1: { v: 7 } } })
    ok(at(st.doc, 0, 0, 'z') === 10, `a whole column has its first row still, once a row is put in above all (${String(at(st.doc, 0, 0, 'z'))})`)
  }
  {
    const run = (cells: Any, edits: Any[], want: unknown, what: string, more: (d: Any) => void = () => {}): void => {
      const st = new Store(book(cells)) as Any
      more(st.doc); calculated(st.doc)
      for (const e of edits) { st.commit(typeof e === 'function' ? e(st.doc) : e.op ? e : { op: 'setCanvasCells', sheet: 's', cells: e }); calculated(st.doc) }
      const got = at(st.doc, 0, 5) as Any, right = (calculateAll(st.doc).get('s') as Any).values.get(cellKey(0, 5))
      ok(sameCell(got, right) && (got?.code ?? got) === want, `${what} (${String(got)})`)
    }
    const col = { A1: { v: 'x' }, A2: { v: 'y' }, A3: { v: 'z' }, C1: { v: 'x' }, D1: { v: 5 }, C2: { v: 'q' }, D2: { v: 6 } }, look = '=SUM(XLOOKUP(A1:A9,C1:C2,D1:D2,1))'
    run({ ...col, F1: { f: look } }, [{ A20: { v: 'w' } }], 13, 'a cell far below a range lets more of the range in')
    run({ ...col, A20: { v: 'w' }, F1: { f: look } }, [{ A20: null }], 7, '…and less, once it is cleared')
    run({ ...col, A20: { v: 'w' }, F1: { f: look } }, [{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 19, count: -1 }], 7, '…or its row is deleted')
    run({ A1: { v: 1 }, D1: { f: '=A1:A5' }, F1: { f: '=SUM(D1:D9)' } }, [{ A12: { v: 'note' } }, { D4: { v: 3 } }], '#SPILL!', 'a range put down as it is needs its room, once there is a cell below it')
    const t = { id: 't', name: 'T', kind: 'table', columns: [{ id: 'm', name: 'Amount', type: 'number' }], rids: [[1, 3]], nextRid: 6, steps: [], cells: {}, data: { m: { enc: 'raw', v: [1, 2, 3] } } }
    run({ F1: { f: '="Total of "&hdr' } }, [{ op: 'setColumn', sheet: 't', col: 'm', patch: { name: 'AMOUNT' } }], 'Total of AMOUNT', 'a name for the heading of a column that is called otherwise now', (d) => { d.sheets.push(copy(t)); d.names = { hdr: { ref: 'T[[#Headers],[Amount]]' } } })
    run({ A1: { v: 1 }, A3: { v: 3 }, F1: { f: '=SUM(A3:A1)' } }, [{ A2: { v: 2 } }], 6, 'a range written from its last cell, on a sheet with a table', (d) => d.sheets.push({ ...copy(t), placed: { on: 's', r: 20, c: 5 } }))
    run({ ...col, F1: { f: look } }, [{ B1: { v: 1 } }, { op: 'setSheetProps', sheet: 's', props: { rowOutline: { hidden: [[30, 31]] } } }, { A20: { v: 'w' } }], 13, '…also after something else changed in between')
    run({ A1: { f: '=5' }, F1: { f: '=IF(ISFORMULA(A1),"worked out","typed")' } }, [{ A1: { v: 5 } }], 'typed', 'a formula that is its own value now: ISFORMULA says so, though the cell reads the same')
    run({ A1: { v: 5 }, F1: { f: '=SUM(--ISFORMULA(A1:A40))' } }, [{ A1: { f: '=5' } }, { A2: { f: '=5' } }], 2, '…and the other way round, in a range')
    run({ F1: { f: '=SHEET()*10+SHEET(T!A1)' } }, [{ A9: { v: 1 } }, { op: 'reorderSheets', order: ['t', 's'] }], 21, 'the number of a sheet, once the tabs are in another order', (d) => d.sheets.push(copy(t)))
    run({ F1: { f: '=B3' }, B3: { f: '=place' } }, [{ A9: { v: 1 } }, { op: 'reorderSheets', order: ['t', 's'] }], 2, '…also in a name for SHEET()', (d) => { d.sheets.push(copy(t)); d.names = { place: { ref: 'SHEET()' } } })
    run({ F1: { f: '=SHEET("New")' } }, [{ A9: { v: 1 } }, { op: 'setSheetProps', sheet: 't', props: { name: 'New' } }], 2, '…and by a name one has only now', (d) => d.sheets.push(copy(t)))
    run({ F1: { f: '=B3' }, B3: { f: '=r' } }, [{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: 1 }], 4, 'a name for ROW()', (d) => { d.names = { r: { ref: 'ROW()' } } })
    const st = new Store(book({ F1: { f: '=SUM(T!A1:A3)' } })) as Any
    st.doc.sheets.push(copy(t)); calculated(st.doc)
    st.commit({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [100] })
    const data = st.doc.sheets[1].data, m = data.m
    let once = true
    Object.defineProperty(data, 'm', { configurable: true, enumerable: true, get() { if (once) { once = false; throw new Error('once') } return m } })
    let threw = false; try { calculated(st.doc) } catch { threw = true }
    ok(threw && at(st.doc, 0, 5) === 105, `after a calculation that broke off the next one is not half an old one (${String(at(st.doc, 0, 5))})`)
    const ann = new DashSync('ann') as Any, bob = new DashSync('bob') as Any, mine = book({ A1: { v: 1 } }), his = book({ A1: { v: 1 } })
    for (const d of [mine, his]) d.sheets.push(copy(t))
    ann.adopt(mine); bob.adopt(his)
    const sent = (p: Any): Any[] => { const l = copy(ann.local(mine, [p])); applyPatch(mine, p); return l }
    const one = sent({ op: 'setCanvasCells', sheet: 's', cells: { A5: { v: 9 } } }), two = sent({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [1000] })
    const early = bob.apply(his, two), late = bob.apply(his, one)
    ok(!early.changed && late.more === true && his.sheets[1].data.m.v[0] === 1000, 'an edit of a dataset that waited for the one before it is told with that one')
  }
  {
    const st = make(), seen: unknown[] = []
    let more = true
    st.on('doc', () => { seen.push(at(st.doc, 4, 1)); if (more) { more = false; st.commit({ op: 'setCanvasCells', sheet: 's', cells: { A3: { v: 60 } } }) } seen.push(at(st.doc, 4, 1)) })
    st.commit({ op: 'setCanvasCells', sheet: 's', cells: { A3: { v: 50 } } })
    ok(JSON.stringify(seen) === '[50,60,60,60]' && at(st.doc, 4, 1) === 60, `an edit that comes while the one before is being drawn is not lost, and nothing is drawn from half of it (${JSON.stringify(seen)})`)
  }
  {
    const st = make()
    ok(!recalculate(st.doc).length, '“Recalculate everything” finds nothing to put right')
    const r = calculated(st.doc).get('s')! as Any
    r.values.set(cellKey(3, 1), -0); r.values.set(cellKey(4, 1), 'old')
    const said = recalculate(st.doc).sort().join()
    ok(said === 's 1,3,s 1,4' && at(st.doc, 4, 1) === 3 && !recalculate(st.doc).length, `…and where a result on the screen was wrong it says which, and it is right after it (${said})`)
    ok(!sameCell(0, -0) && !sameCell(1, '1') && sameCell(NaN, NaN) && !sameCell(at(new Store(book({ A1: { f: '=1/0' } })).doc, 0, 0), at(new Store(book({ A1: { f: '=nope' } })).doc, 0, 0)), '0 and -0, 1 and “1” and two different errors are not the same')
  }
  tune.worth = worth
}

console.log('after an edit only what hangs on it is worked out, and comes to what all of it comes to')
{
  const rng = (seed: number) => { let a = seed >>> 0; return (n: number): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n } }
  const A1 = (r: number, c: number): string => String.fromCharCode(65 + c) + (r + 1)
  const table = (): Any => ({ id: 't', name: 'Sales', kind: 'table', columns: [{ id: 'k', name: 'City', type: 'text' }, { id: 'n', name: 'Amount', type: 'number' }, { id: 'd', name: 'Twice', type: 'number', formula: 'Amount * 2' }], rids: [[1, 4]], nextRid: 5, steps: [], cells: {}, totals: { n: 'sum' }, placed: { on: 's', r: 12, c: 6 }, data: { k: { enc: 'dict', dict: ['Ulm', 'Bonn'], idx: [0, 1, 0, 1] }, n: { enc: 'raw', v: [3, 4, 5, 6] }, d: { enc: 'raw', v: [null, null, null, null] } } })
  const formula = (n: (x: number) => number, kinds: string[]): string => {
    const a = (): string => A1(n(9), n(6)), w = (): string => (n(4) ? a() : `Other!${A1(n(6), n(4))}`)
    const c = String.fromCharCode(65 + n(6)), r0 = n(6), q = `${A1(r0, n(3))}:${A1(r0 + n(12), 3 + n(3))}`
    switch (kinds[n(kinds.length)]) {
      case 'sum': return `=SUM(${q})`
      case 'col': return `=SUM(${c}:${c})+${w()}`
      case 'count': return `=COUNTA(${c}1:${c}400)`
      case 'if': return `=IF(${a()}>5,${w()},"no")`
      case 'text': return `=${a()}&"x"`
      case 'div': return `=${w()}/${a()}`
      case 'neg': return `=${a()}*-1`
      case 'name': return `=rate*${a()}+SUM(block)`
      case 'link': return `=HYPERLINK("https://example.com/"&${a()},${a()})`
      case 'sub': return `=SUBTOTAL(109,${q})`
      case 'spark': return `=SPARKLINE(${q})`
      case 'now': return `=NOW()*24+SUM(${a()})`
      case 'sumif': return `=SUMIF(${c}1:${c}20,">3",A1:A20)`
      case 'look': return `=IFERROR(VLOOKUP(${a()},A1:F20,3,FALSE),"none")`
      case 'table': return `=SUM(Sales[Amount])+SUM(Sales[Twice])+${a()}`
      case 'stock': return n(2) ? `=SUM(Stock[Amount])+${a()}` : `=IFERROR(Stock!C2,0)+SUM(Stock!B1:B3)`
      case 'match': return n(2) ? `=IFERROR(MATCH(${a()},${c}1:${c}9),"none")` : `=SUM(--ISNA(MATCH(${c}1:${c}9,A1:A2,0)))`
      case 'xlook': return `=SUM(IFERROR(XLOOKUP(${c}1:${c}14,A1:A4,B1:B4,1),1))`
      case 'back': return `=SUM(${c}9:${c}2)+COUNTA(${c}9:${c}9)`
      case 'named': return n(2) ? `=IFERROR(SUM(amt+0),"none")` : `="Total "&hdr`
      case 'placed': return `=H14+SUM(G13:I20)+${a()}`
      case 'row': return '=SUM(3:4)'
      case 'blank': return `=COUNTBLANK(${c}:${c})+COUNTBLANK(H:H)`
      case 'rows': return `=ROWS(${c}:${c})+COLUMNS(2:2)+ROW(${a()})`
      case 'dyn': return `=SUM(INDEX(A1:F20,${1 + n(9)},0))`
      case 'let': return `=LET(x,${a()},SUM(${q})+x)`
      case 'is': return n(2) ? `=IF(ISFORMULA(${w()}),1,2)+SUM(--ISFORMULA(${q}))` : `=SHEET(${w()})*100+SHEET()`
      case 'ind': return [`=INDIRECT("${w().replace(/^=/, '')}")`, `=SUM(INDIRECT("${c}${1 + r0}:${c}${3 + r0}"))+${a()}`, `=IFERROR(INDIRECT("${c}"&${a()}),"nowhere")`, `=COUNT(INDIRECT("${c}:${c}"))`, '=INDIRECT("rate")+1', '=SUM(INDIRECT("Sales[Amount]"))', `=SUMPRODUCT(SUMIF(INDIRECT({"${c}1:${c}4","A2:A5"}),">3"))+${a()}`, `=ROWS(UNIQUE(INDIRECT("${c}1:${c}40")))`][n(8)]
      case 'off': return [`=OFFSET(${w()},1,0)`, `=SUM(OFFSET(${A1(r0, n(3))},0,0,3,2))`, `=IFERROR(OFFSET(A1,${a()},0),"off")`, `=SUM(OFFSET(${A1(r0, n(3))},0,0,COUNT(${c}1:${c}9)+1,1))`, `=SUM(SUBTOTAL(9,OFFSET(${c}1,ROW(1:3)-1,0)))`, `=IFERROR(SUM(OFFSET(INDEX(${c}1:${c}9,${1 + n(5)}),0,0,40)),"off")`][n(6)]
      case 'rand': return n(2) ? `=RAND()+${a()}` : `=RANDBETWEEN(1,100)+RAND()`
      case 'order': return n(2) ? `=INDEX(SORTBY(A1:A9,${c}1:${c}9,-1),${1 + n(9)})` : `=INDEX(FREQUENCY(${q},A1:A3),1)`
      case 'arr': return `=SUMPRODUCT((${c}1:${c}9>2)*1)`
      case 'join': return `=TEXTJOIN(",",TRUE,${q})`
      case 'err': return `=IF(ISERROR(${a()}),1,2)`
      case 'spill': return n(2) ? `=SEQUENCE(${1 + n(3)})` : `=IF(SUM(${a()})>2,SEQUENCE(3),1)`
      case 'whole': return `=${c}1:${c}${2 + n(6)}`
      case 'sort': return `=SORT(${q})`
      default: return `=${a()}+${w()}`
    }
  }
  const CALM = ['sum', 'col', 'count', 'if', 'text', 'div', 'neg', 'name', 'link', 'sub', 'spark', 'now', 'sumif', 'look', 'match', 'match', 'xlook', 'xlook', 'back', 'named', 'table', 'stock', 'placed', 'row', 'err', 'blank', 'rows', 'dyn', 'let', 'arr', 'join', 'add', 'add', 'is', 'order', 'rand']
  /** …and those that say only when they are worked out what they read: whatever is not an edit of cells is then worked out whole */
  const POINT = ['ind', 'ind', 'ind', 'off', 'off', 'off'], pointing = (seed: number): boolean => seed % 3 === 1
  const VALUES = [0, -0, 1, 2, 3, 7, -4, 2.5, '', 'x', 'Ulm', true, false, null, '5']
  const wrong = (doc: Any): string[] => { const x = calculated(doc), y = calculateAll(doc); return [...y].flatMap(([id, r]) => different(x.get(id), r).map((k) => `${id} ${k}: ${String((x.get(id) as Any)?.values.get(k))} and not ${String((r as Any).values.get(k))}`)) }
  const RUNS = Number(process.env.RUNS ?? 60), SEED = Number(process.env.SEED ?? 1), STEPS = 25
  const worth = tune.worth, rates = new Map<string, [number, number, number]>(), bad: string[] = []
  const codes = new Map<string, number>()
  tune.worth = -1
  const run = (seed: number): string | null => {
    const n = rng(seed), kinds = seed % 5 === 0 ? [...CALM, 'spill', 'spill', 'whole', 'whole', 'sort'] : pointing(seed) ? [...CALM, ...POINT] : CALM
    // (a circle is worked out whole: most runs have none, as their formulas look only at what is above them)
    const loop = seed % 4 === 0
    const put = (r: number, c: number): Any => {
      if (n(3)) return { v: VALUES[n(VALUES.length)] }
      if (loop) return { f: formula(n, kinds) }
      for (let i = 0; i < 60; i++) {
        const f = formula(n, kinds), here = f.replace(/Other!\w+/g, '')
        if (/[A-F]:[A-F]\)|\(3:4|[GHI]1/.test(here)) { if (r > 24) return { f }; continue }
        if ([...here.matchAll(/([A-I])(\d+)/g)].every((m) => Number(m[2]) <= r)) return { f }
      }
      return { f: '=1+1' }
    }
    // (in some the second sheet has the name of the first, now and then; in some nobody has written an INDIRECT before the first edit)
    const twins = seed % 7 === 3, later = pointing(seed) && seed % 2 === 0, first = [...kinds]
    if (later) kinds.splice(0, kinds.length, ...CALM)
    // (`E6`, as dash writes it; some files say `4,5`, which moves with no row)
    const key = (r: number, c: number): string => (seed % 9 ? A1(r, c) : cellKey(r, c))
    const cells: Any = {}, other: Any = {}
    for (let i = 0; i < 40; i++) { const r = n(12), c = n(6); cells[key(r, c)] = put(r, c) }
    // (whole columns, rows and the table are read from a sheet that nobody reads)
    const far: Any = {}
    for (let i = 0; i < 12; i++) far[key(n(40), n(6))] = { f: formula(n, CALM).replace(/(^|[^!A-Za-z0-9."\[/])(\$?[A-I]\d+:[A-I]\d+|[A-I]:[A-I]|\d+:\d+|[A-I]\d+)(?![\w(])/g, '$1S!$2') }
    for (let i = 0; i < 10; i++) other[key(n(6), n(4))] = { v: VALUES[n(VALUES.length)] }
    const doc = book(cells)
    doc.sheets.push({ id: 'o', name: twins ? 'S' : 'Other', kind: 'canvas', cells: other }, { id: 'far', name: 'Far', kind: 'canvas', cells: far }, table(), { ...table(), id: 'k', name: 'Stock', placed: undefined })
    doc.names = { rate: { ref: 'Other!$A$1' }, block: { ref: 'S!$A$1:$B$2' }, amt: { ref: 'Stock[Amount]' }, hdr: { ref: 'Sales[[#Headers],[Amount]]' } }
    const person = (name: string): Any => {
      const sync = new DashSync(name) as Any, mine = copy(doc), out: Any[] = []
      sync.adopt(mine)
      const store = new Store(mine) as Any
      store.beforePatch((l: Any[]) => { const k = committableList(store.doc, l); if (k.length) out.push(...copy(sync.local(store.doc, k))); return k }, { undo: true })
      store.afterPatch(() => sync.settle(store.doc))
      store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
      return { store, sync, out }
    }
    const ann = person('ann'), bob = person('bob')
    calculated(ann.store.doc)
    if (later) kinds.splice(0, kinds.length, ...first)
    for (let i = 0; i < STEPS; i++) {
      const who = n(4) ? ann : bob, st = who.store, r = n(16), c = n(6), at = key(r, c)
      const cellsOf = (id: string, l: Any): Any => ({ op: 'setCanvasCells', sheet: id, cells: l })
      const acts: Array<[string, () => void]> = [
        ['a value', () => st.commit(cellsOf('s', { [at]: { v: VALUES[n(VALUES.length)] } }))],
        ['a value', () => st.runEdit(`s:${at}`, cellsOf('s', { [at]: { v: n(30) } }))],
        ['a formula', () => st.commit(cellsOf('s', { [at]: put(r, c) }))],
        ['emptied', () => st.commit(cellsOf('s', Object.fromEntries(Object.keys(st.doc.sheets.find((q: Any) => q.id === 's').cells).filter(() => !n(6)).map((k) => [k, null]))))],
        ['far below', () => st.commit(cellsOf('s', { [key(20 + n(300), c)]: n(3) ? { v: n(9) } : null }))],
        ['another sheet', () => st.commit(cellsOf('o', { [key(n(6), n(4))]: { v: VALUES[n(VALUES.length)] } }))],
        ['many at once', () => st.commit(Array.from({ length: 5 }, () => cellsOf('s', { [key(n(9), n(6))]: { v: n(9) } })))],
        ['colour', () => { const x = st.doc.sheets.find((q: Any) => q.id === 's')?.cells[at]; if (x) st.commit(cellsOf('s', { [at]: { ...x, bold: true } })) }],
        ['width', () => st.commit({ op: 'setCanvasSizes', sheet: 's', cols: { [c]: 90 + i } })],
        ['undo', () => st.undo()], ['undo', () => st.undo()], ['redo', () => st.redo()],
        ['a name', () => st.commit({ op: 'setDocProps', props: { names: { ...st.doc.names, rate: { ref: `Other!$A$${1 + n(5)}` } } } })],
        ['merged', () => st.commit({ op: 'setSheetProps', sheet: 's', props: { merges: n(2) ? [{ r0: r, c0: c, r1: r + 1, c1: c + 1 }] : [] } })],
        ['a dataset', () => st.commit({ op: 'setCells', sheet: n(2) ? 'k' : 't', col: 'n', rids: [1 + n(4)], v: [n(50)] })],
        ['rows', () => st.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: n(9), count: n(2) ? 1 + n(2) : -1 - n(2) })],
        ['rows', () => st.commit({ op: 'shiftCanvas', sheet: n(2) ? 'o' : 's', axis: n(2) ? 'row' : 'col', at: n(6), count: n(2) ? 1 : -1 })],
        ['rows in and out', () => { const x = n(9); st.commit([{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: x, count: 1 }, { op: 'shiftCanvas', sheet: 's', axis: 'row', at: Math.max(0, x + n(5) - 2), count: -1 }]) }],
        ['the table moved', () => st.commit({ op: 'setSheetProps', sheet: 't', props: { placed: { on: n(4) ? 's' : 'o', r: 10 + n(4), c: 6 + n(2) } } })],
        ['a tab and formulas', () => { const x = st.doc.sheets.find((q: Any) => q.id === 'far'); if (x) st.commit([{ op: 'setSheetProps', sheet: 'far', props: { name: `Far${i}` } }, { op: 'setCanvasCells', sheet: 'far', cells: Object.fromEntries(Object.entries(x.cells).filter(([, y]: Any) => y?.f && !n(3)).map(([k, y]: Any) => [k, { f: `${y.f}&"."` }])) }]) }],
        ['a column renamed', () => st.commit({ op: 'setColumn', sheet: n(2) ? 'k' : 't', col: 'n', patch: { name: n(2) ? 'Amount' : 'AMOUNT' } })],
        ['rows and a value', () => st.commit([{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 3, count: 1 }, cellsOf('s', { [key(3, c)]: { v: n(9) } })])],
        ['rows of the dataset', () => st.commit({ op: 'insertRows', sheet: 't', rids: [100 + i], at: [n(4)], values: { k: ['x'], n: [n(9)] } })],
        ['a tab', () => { const x = st.doc.sheets.find((q: Any) => q.id === (n(2) ? 'o' : 's')); if (x) st.commit({ op: 'setSheetProps', sheet: x.id, props: { name: twins && n(3) ? ['S', 'Other', 'Far'][n(3)] : `Tab${i}` } }) }],
        ['a tab', () => st.commit({ op: 'setSheet', id: `new${i}`, sheet: { id: `new${i}`, name: `New${i}`, kind: 'canvas', cells: { [key(0, 0)]: { f: '=SUM(S!A1:B4)' } } }, at: n(3) })],
        ['a tab gone', () => { if (st.doc.sheets.some((q: Any) => q.id === 'o')) st.commit({ op: 'setSheet', id: 'o' }) }],
        ['tabs in another order', () => st.commit({ op: 'reorderSheets', order: st.doc.sheets.map((q: Any) => q.id).reverse() })],
        ['folded', () => st.commit({ op: 'setSheetProps', sheet: 's', props: { rowOutline: { hidden: n(2) ? [[n(6), 7]] : [] } } })],
      ]
      const [what, act] = acts[n(seed % 3 === 0 ? 12 : acts.length)]
      act()
      const from = [tune.some, tune.carried, tune.all], kind = `${who === bob ? 'somebody else: ' : ''}${what}`
      if (who === bob) {
        // (what he does arrives later now and then, and the last of it first)
        if (n(3) === 0 && i < STEPS - 1) continue
        const ops = copy(bob.out.splice(0)), last = ops.length > 1 && n(2) ? ops.splice(-1) : []
        if (last.length) { const r = ann.sync.apply(ann.store.doc, last); if (r.changed) ann.store.changedRemotely(undefined, !r.more && !r.structure) }
        const res = ann.sync.apply(ann.store.doc, ops)
        if (res.changed) ann.store.changedRemotely(undefined, !res.more && (!res.structure || ops.every((o: Any) => o.op === 'cvz')))
      }
      ann.store.doc.modified = new Date(Date.UTC(2026, 0, 1) + i * 5_000_000).toISOString() // (time goes by)
      const w = wrong(ann.store.doc)
      if (i === STEPS - 1) for (const x of calculated(ann.store.doc).values()) for (const v of (x as Any).values.values()) { const k = v?.code ?? 'fine'; codes.set(k, (codes.get(k) ?? 0) + 1) }
      if (w.length) return `seed ${seed}, step ${i + 1} (${kind} ${at}): ${w.slice(0, 3).join('; ')}`
      if (seed % 4 && seed % 5) { const k = pointing(seed) ? `${kind}, with INDIRECT` : kind; const x = rates.get(k) ?? [0, 0, 0]; x[0] += tune.some - from[0]; x[1] += tune.carried - from[1]; x[2] += tune.all - from[2]; rates.set(k, x) }
      if (who === ann && ann.out.length) { bob.sync.apply(bob.store.doc, copy(ann.out.splice(0))); bob.store.changedRemotely() }
    }
    return null
  }
  for (let s = SEED; s < SEED + RUNS && bad.length < 3; s++) { const x = run(s); if (x) bad.push(x) }
  {
    // a sheet reads itself whatever it is called, and a reference written as text is the reference
    const off: string[] = []
    for (let s = SEED; s < SEED + RUNS * 4 && off.length < 3; s++) {
      const n = rng(s + 5_000_000), cells: Any = {}, text: Any = {}, first: Any = {}
      const NEAR = CALM.filter((k) => !['name', 'now', 'rand', 'look', 'table', 'stock', 'named', 'placed', 'row', 'is', 'blank', 'col', 'rows', 'xlook', 'match'].includes(k))
      const wrap = (f: string): string => f.replace(/([A-F]\d+(?::[A-F]\d+)?)(?![\w(])/g, (r) => (n(3) ? r : n(3) === 0 ? `OFFSET(${r},0,0)` : n(2) ? `INDIRECT("${r}")` : `LET(q,${r},OFFSET(q,0,0))`))
      for (let i = 0; i < 40; i++) {
        const r = n(60), c = n(6), k = A1(r, c)
        first[k] = { v: 1000 + n(50) }
        if (n(3) || r < 3) { cells[k] = text[k] = { v: VALUES[n(VALUES.length)] }; continue }
        let f = formula(n, NEAR); if (/Other/.test(f)) f = `=SUM(A1:C${r})+COUNTIF(INDEX(A1:A3,2),2)`
        f = f.replace(/([A-F])(\d+)/g, (_, l, d) => `${l}${1 + (Number(d) - 1) % r}`)
        cells[k] = { f }; text[k] = { f: wrap(f) }
      }
      const of = (name: string, own: Any): Any => { const d = book(copy(first)); d.sheets.push({ id: 'z', name, kind: 'canvas', cells: copy(own) }); return calculateAll(d).get('z') }
      const want = of('Twin', cells)
      for (const [what, got] of [['of the same name', of('S', cells)], ['by INDIRECT and OFFSET', of('Twin', text)], ['both', of('S', text)]] as [string, Any][]) for (const k of different(want, got)) if (off.length < 3) { const at = Object.keys(cells).find((x) => cellKey(...(((m) => [Number(m[2]) - 1, m[1].charCodeAt(0) - 65])(/([A-Z])(\d+)/.exec(x)!) as [number, number])) === k); off.push(`seed ${s} ${what} ${at}: ${JSON.stringify(cells[at!])} ${JSON.stringify(text[at!])}: ${String(want.values.get(k)?.code ?? want.values.get(k))} and ${String(got.values.get(k)?.code ?? got.values.get(k))}`) }
    }
    ok(!off.length, `${RUNS * 4} sheets under a name that is there twice, and with their references as text: the same numbers${off.length ? `: ${off.join(' | ')}` : ''}`)
  }
  ok(!bad.length, `${RUNS} workbooks changed ${STEPS} times each, by two people${bad.length ? `: ${bad.join(' | ')}` : ''}`)
  const rate = (k: string): number => { const x = rates.get(k) ?? [0, 0, 1]; return (x[0] + x[1]) / Math.max(1, x[0] + x[1] + x[2]) }
  if (process.env.RATES) for (const [k, [a, b, c]] of [...rates].sort()) console.log(`      ${k}: ${a} times what hangs on it, ${b} times most taken over, ${c} times all`)
  if (process.env.RATES) console.log('      results:', JSON.stringify([...codes]))
  ok(['a value', 'far below', 'another sheet', 'somebody else: a value', 'rows', 'a name', 'a dataset', 'merged', 'a tab'].every((k) => rate(k) > 0.9), 'and it is done in part, not all of it each time')
  ok(rate('a value, with INDIRECT') > 0.6, 'also after a value where INDIRECT and OFFSET are about')
  tune.worth = worth
}

console.log('how long it takes')
{
  const N = 60_000, L = (c: number): string => String.fromCharCode(65 + c)
  const make = (f: (r: number, c: number) => Any): Any => { const cells: Any = {}; for (let r = 1; r <= N / 10; r++) for (let c = 0; c < 10; c++) cells[L(c) + r] = f(r, c); return book(cells) }
  const time = (d: Any): number => { let best = Infinity; for (let i = 0; i < 3; i++) { const t = performance.now(); calculateAll(d); best = Math.min(best, performance.now() - t) } return best }
  const chains = time(make((r, c) => (c ? { f: `=${L(c - 1)}${r}+1` } : { v: r }))), all = time(make((r, c) => (r === 1 && !c ? { v: 2 } : { f: `=$A$1*${r + c}` })))
  {
    const st = new Store(make((r, c) => (c ? { f: `=${L(c - 1)}${r}+1` } : { v: r }))) as Any, worth = tune.worth, took = (act: () => void): number => { let best = Infinity; for (let i = 0; i < 4; i++) { act(); const t = performance.now(); calculated(st.doc); best = Math.min(best, performance.now() - t) } return best }
    tune.worth = 0
    calculated(st.doc)
    let i = 0
    const one = took(() => st.commit({ op: 'setCanvasCells', sheet: 's', cells: { A7: { v: ++i } } })), row = took(() => st.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: N / 10 - 20, count: 1 }))
    const many = took(() => st.commit(Array.from({ length: 60 }, () => ({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 9, count: 1 }))))
    ok(many < chains * 2.5, `…and sixty rows put in one by one take no longer than all of it: ${many.toFixed(0)} ms`)
    ok(one < chains / 2 && row < chains, `…an edit of one cell takes much less than all of it, and a row put in less: ${one.toFixed(0)} and ${row.toFixed(0)} ms`)
    tune.worth = worth
  }
  ok(all < chains * 1.6, `${N.toLocaleString('en-US')} formulas that all read one cell take no longer than as many in short chains: ${all.toFixed(0)} and ${chains.toFixed(0)} ms`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
