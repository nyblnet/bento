#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE FIRST SHARE STARTS FROM WHAT THE WORKBOOK SHOWS. What a person deleted, emptied or made something else of before that is their own business: it is in no invitation, no
// file, no state and no edit. Their own undo may bring it back, and then what it shows goes out, and nothing else that was put away. Each thing has a word of its own here, and
// after every step the words in all that has left the window are among those that the open workbook has shown since it was shared. The real relay code, two people.
//
//   node scripts/test-dash-put-away.ts        (ONLY=<part of a name>)

import { Win, copy, local, online, settle, sharedBook, until } from './lib/dash-live-room.ts'
const { inviteCopy } = await import('../dash/src/share.ts') as any, { kindPatches } = await import('../dash/src/kinds.ts') as any, { withUsedWords } = await import('../dash/src/words.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string, more?: unknown): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}${c || more === undefined ? '' : `\n        ${JSON.stringify(more)?.slice(0, 700)}`}`) }
const T = (w: any): any => w.doc.sheets.find((s: any) => s.id === 't'), col = (w: any, id: string): any => T(w).columns.find((c: any) => c.id === id)
const words = (x: unknown): string[] => [...new Set(((typeof x === 'string' ? x : JSON.stringify(x)) ?? '').match(/\b(?:zq[a-z]+|0077001)\b/g) ?? [])].filter((w) => ALL.has(w)).sort()
const ALL = new Set<string>()
// (no names, and an empty list of names, are the same)
const bare = (w: any): string => { const d = JSON.parse(w.see()); for (const k of ['names', 'measures']) if (d[k] && !Object.keys(d[k]).length) delete d[k]; return JSON.stringify(d) }
const kind = (w: any, c: string, k: any): void => w.store.commit(kindPatches(w.doc, T(w), col(w, c), k, { via: 'a', field: 'x' }))
const cells = (w: any, c: string, v: unknown[]): void => w.commit({ op: 'setCells', sheet: 't', col: c, rids: v.map((_, i) => i + 1), v })

/** what there is before (`has`: in the file, or done by the person), what they do with it, and how many steps that is; `gone`: no undo gives it back */
interface Thing { say: string; words: string[]; has: (w: any) => void; away: (w: any) => void; keeps?: string[] }
const THINGS: Thing[] = [
  { say: 'a row', words: ['zqrow'], has: (w) => w.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [2], v: ['zqrow'] }), away: (w) => w.commit({ op: 'deleteRows', sheet: 't', rids: [2] }) },
  { say: 'a column', words: ['zqcol', 'zqhead'], has: (w) => { w.commit({ op: 'addColumn', sheet: 't', column: { id: 'n1', name: 'zqhead', type: 'text' }, data: { enc: 'raw', v: ['zqcol', null, 'zqcol', null] } }) }, away: (w) => w.commit({ op: 'removeColumn', sheet: 't', col: 'n1' }) },
  { say: 'a sheet', words: ['zqsheet', 'zqtab'], has: (w) => w.commit({ op: 'setSheet', id: 'g2', sheet: { id: 'g2', name: 'zqtab', kind: 'canvas', cells: { A1: { v: 'zqsheet' } } } }), away: (w) => w.commit({ op: 'setSheet', id: 'g2' }) },
  { say: 'a column made a lookup', words: ['zqlook'], has: (w) => cells(w, 'c', ['zqlook', 'zqlook']), away: (w) => kind(w, 'c', 'lookup') },
  { say: 'a lookup, and then its column', words: ['zqunder'], has: (w) => w.commit({ op: 'addColumn', sheet: 't', column: { id: 'n4', name: 'N4', type: 'text' }, data: { enc: 'raw', v: ['zqunder', null, 'zqunder', null] } }), away: (w) => { kind(w, 'n4', 'lookup'); w.commit({ op: 'removeColumn', sheet: 't', col: 'n4' }) } },
  { say: 'a lookup, and then a row of it', words: ['zqbelow'], has: (w) => { w.commit({ op: 'addColumn', sheet: 't', column: { id: 'n5', name: 'N5', type: 'text' }, data: { enc: 'raw', v: [null, null, null, null] } }); cells(w, 'n5', ['zqbelow', 'zqbelow', 'zqbelow']) }, away: (w) => { kind(w, 'n5', 'lookup'); w.commit({ op: 'deleteRows', sheet: 't', rids: [1] }) } },
  { say: 'a type', words: ['0077001'], has: (w) => { w.commit({ op: 'addColumn', sheet: 't', column: { id: 'n2', name: 'N2', type: 'text' }, data: { enc: 'raw', v: ['0077001', '5', null, null] } }) }, away: (w) => w.commit({ op: 'setColumn', sheet: 't', col: 'n2', patch: { type: 'number' }, data: { enc: 'raw', v: [77001, 5, null, null] } }) },
  { say: 'a choice', words: ['zqchoice'], has: (w) => { w.commit({ op: 'addColumn', sheet: 't', column: { id: 'n3', name: 'N3', type: 'text', kind: 'multi', options: ['zqchoice', 'x'] }, data: { enc: 'raw', v: [['zqchoice'], ['x'], null, null] } }) }, away: (w) => w.commit([{ op: 'setCells', sheet: 't', col: 'n3', rids: [1], v: [null] }, { op: 'setColumn', sheet: 't', col: 'n3', patch: { options: ['x'] } }]) },
  { say: 'an emptied cell of a dataset', words: ['zqcell'], has: (w) => w.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [3], v: ['zqcell'] }), away: (w) => w.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [3], v: [null] }) },
  { say: 'an emptied cell of a spreadsheet', words: ['zqgrid'], has: (w) => w.set('B2', 'zqgrid'), away: (w) => w.set('B2', null) },
  { say: 'a row of a spreadsheet', words: ['zqline'], has: (w) => w.set('C9', 'zqline'), away: (w) => w.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 8, count: -1 }) },
  { say: 'a note on a cell of a dataset', words: ['zqnote'], has: (w) => w.commit({ op: 'setOverrides', sheet: 't', keys: ['b:4'], v: [{ note: 'zqnote' }] }), away: (w) => w.commit({ op: 'setOverrides', sheet: 't', keys: ['b:4'], v: [null], dropEmpty: true }) },
  { say: 'a comment', words: ['zqsaid'], has: (w) => w.commit({ op: 'setComment', sheet: 'g', id: 'k1', comment: { id: 'k1', anchor: { cell: 'A1' }, author: 'x', at: 1, text: 'zqsaid', body: 'zqsaid' } }), away: (w) => w.commit({ op: 'setComment', sheet: 'g', id: 'k1' }) },
  { say: 'the name of a sheet', words: ['zqname'], has: (w) => w.commit({ op: 'setSheetProps', sheet: 'g', props: { name: 'zqname' } }), away: (w) => w.commit({ op: 'setSheetProps', sheet: 'g', props: { name: 'Grid' } }) },
  { say: 'the name of a column', words: ['zqtitle'], has: (w) => w.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { name: 'zqtitle' } }), away: (w) => w.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { name: 'B' } }) },
  { say: 'a defined name', words: ['zqdefined'], has: (w) => w.commit({ op: 'setDocProps', props: { names: { zqdefined: { ref: 'Grid!A1' } } } }), away: (w) => w.commit({ op: 'setDocProps', props: {}, drop: ['names'] }) },
  { say: 'a measure', words: ['zqmeasure'], has: (w) => w.commit({ op: 'setMeasure', name: 'zqmeasure', measure: { expr: 'SUM(b)' } }), away: (w) => w.commit({ op: 'setMeasure', name: 'zqmeasure', dropEmpty: true }) },
  { say: 'the title', words: ['zqbook'], has: (w) => w.commit({ op: 'setTitle', title: 'zqbook' }), away: (w) => w.commit({ op: 'setTitle', title: 'Book' }) },
]
const VERSION: Thing = { say: 'all that an earlier version did not have, by putting that back', words: ['zqlater'], has: (w) => { w.before = copy(w.doc); w.set('D4', 'zqlater'); cells(w, 'a', ['zqlater']) }, away: (w) => { const { collab: _c, ...was } = w.before; w.store.replaceDoc({ ...was, collab: w.doc.collab }) } }

for (const x of [...THINGS, VERSION]) for (const w of x.words) ALL.add(w)

const life = async (what: string, l: Thing[], file: boolean): Promise<void> => {
  if (process.env.ONLY && !what.includes(process.env.ONLY)) return
  let F: any = await sharedBook(); delete F.collab
  if (file) { const W: any = new Win(F); for (const x of l) x.has(W); F = copy(W.doc); delete F.collab; W.close() }
  const A: any = new Win(F); await until(() => !!A.doc.collab, 1000); if (!file) for (const x of l) x.has(A)
  const there = words(A.doc.sheets).concat(words(A.doc)), miss = l.flatMap((x) => x.words).filter((w) => !there.includes(w)); if (miss.length) { ok(false, `control: ${what}: each word was there`, miss); A.close(); return }
  for (const x of l) x.away(A)
  const is = (): any => { const { collab: _c, ...d } = withUsedWords(A.doc); return d }, left = words(is()); if (left.length) { ok(false, `control: ${what}: put away`, left); A.close(); return }
  // all that leaves this window
  const out: string[] = [], shown = new Set<string>(), look = (): void => { for (const w of words(is())) shown.add(w) }
  const wrap = (tr: any): void => { const send = tr.send.bind(tr); tr.send = (f: unknown, ...r: unknown[]) => { out.push(JSON.stringify(f)); return send(f, ...r) } }
  for (const tr of A.session.transports) wrap(tr); const add = A.session.addTransport.bind(A.session); A.session.addTransport = (mk: any) => add((...x: any[]) => { const tr = mk(...x); wrap(tr); return tr })
  A.tr = await online.startSharing(A.session, A.store); await until(() => A.tr?.status === 'open' && !A.tr.inReplay, 4000); await settle(100)
  const inv = await inviteCopy(withUsedWords(A.doc)); A.session.stampInto(inv, { edits: false }); out.push(JSON.stringify(inv)); const B: any = new Win(copy(inv)).join(); await until(() => B.tr.status === 'open' && !B.tr.inReplay, 4000); await settle(120)
  const bad: string[] = [], check = (when: string): void => { look(); const all = [...out, JSON.stringify(A.file()), JSON.stringify(A.session.snapshot()), JSON.stringify(B.file()), JSON.stringify(B.session.state.toJSON(true)), JSON.stringify(B.session.log)]
    const w = words(all.join('\n')).filter((x) => !shown.has(x)); if (w.length) bad.push(`${when}: ${w.join()} in ${['what was sent', 'the own file', 'the snapshot', 'their file', 'their state', 'their edits'].filter((_, i) => words(i ? all[out.length + i - 1] : out.join('\n')).some((x) => w.includes(x))).join(', ')}`) }
  check('shared'); let n = 0
  while (A.store.undoStack.length && n++ < 60) { A.store.undo(); look(); await until(() => A.see() === B.see(), 400); await settle(60); check(`undone ${n}`) }
  const same = bare(A) === bare(B); A.set('Z1', 'after'); const on = await until(() => B.cell('Z1') === 'after', 2000)
  ok(!bad.length && same && on, `${what} (${file ? 'in the file' : 'typed before'}): nothing of it leaves, but what an undo shows again${n ? '' : ' (nothing to undo)'}`, { bad: bad.slice(0, 4), same, on }); if (!same && process.env.ONLY) console.log(A.see(), '\n', B.see())
  for (const w of [A, B]) { online.disconnectOnline(w.session); w.close() }
}
for (const file of [true, false]) { for (const x of [...THINGS, ...(file ? [] : [VERSION])]) await life(x.say, [x], file); await life('all of these, one after the other', THINGS, file); await life('all of these, the other way round', THINGS.slice().reverse(), file) }
// TWO WINDOWS of one file on one computer: whichever of them shares, neither gives away what was put away in the other, nor does one that is opened later from the older file
const two = async (what: string, l: Thing[], who: 'the one who did it' | 'the other' | 'the one who did it, and the other is opened later'): Promise<void> => {
  const name = `two windows, ${what}: ${who} shares`; if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  const F: any = await sharedBook(); delete F.collab; const M: any = new Win(F); await until(() => !!M.doc.collab, 1000); const f = { ...copy(M.doc), collab: { ...copy(M.doc.collab), on: false, shared: false } }; M.close(); await settle(30); local.tabs = true
  // (as main.ts: a window goes live with another one)
  const open = (): any => { const w: any = new Win(copy(f)); w.session.onShared = () => { void (async () => { w.tr = await online.startSharing(w.session, w.store) })() }; return w }
  const A = open(); let W: any = who.includes('later') ? null : open(); await settle(60); for (const x of l) x.has(A); await settle(60); for (const x of l) x.away(A); await settle(80)
  const S = who === 'the other' ? W : A; S.tr = await online.startSharing(S.session, S.store); await until(() => S.tr?.status === 'open' && !S.tr.inReplay, 4000); await settle(150); W ??= open(); await settle(250)
  const all: Array<[string, unknown]> = []; for (const [n, w] of [['the one who did it', A], ['the other', W]] as const) { const inv = await inviteCopy(withUsedWords(w.doc)); if (!inv) { all.push([`no invitation from ${n}`, 'zqgrid']); continue } w.session.stampInto(inv, { edits: false }); all.push([`an invitation of ${n}`, inv], [`the edits of ${n}`, w.session.log], [`the file of ${n}`, w.file()], [`the snapshot of ${n}`, w.session.snapshot()]) }
  local.tabs = false; const inv = all.find(([n]) => n.startsWith('an invitation'))?.[1]; const B: any = inv ? new Win(copy(inv)).join() : null; if (B) { await until(() => B.tr.status === 'open' && !B.tr.inReplay, 4000); await settle(150); all.push(['their edits', B.session.log], ['their state', B.session.state.toJSON(true)], ['their file', B.file()]) }
  const bad = all.flatMap(([n, x]) => { const w = words(x); return w.length ? [`${n}: ${w.join()}`] : [] }), on = !!B && bare(A) === bare(W) && bare(B) === bare(A)
  ok(!bad.length && on, `${name}: nothing of it leaves`, { bad: bad.slice(0, 6), on }); online.disconnectOnline(S.session); for (const w of [A, W, B]) if (w) { online.disconnectOnline(w.session); w.close() }
}
for (const who of ['the one who did it', 'the other', 'the one who did it, and the other is opened later'] as const) { for (const x of THINGS.filter((x) => /lookup$|a sheet$|a type|a column$|of a spreadsheet|a measure|a comment/.test(x.say))) await two(x.say, [x], who); await two('all of these', THINGS, who) }
// live, the same for whoever comes later: a column that was deleted before they were invited, and a row of it that is put back
if (!process.env.ONLY) { const F: any = await sharedBook(), A: any = new Win(F).join(), D: any = new Win(F).join(); await until(() => [A, D].every((w) => w.tr.status === 'open' && !w.tr.inReplay), 4000); await settle(100)
  // (values of the file: `p`, `q`, `r`, `s` in C)
  A.commit({ op: 'removeColumn', sheet: 't', col: 'c' }); await until(() => A.see() === D.see(), 3000); await settle(150); const inv = await inviteCopy(withUsedWords(A.doc)); A.session.stampInto(inv, { edits: false }); const C: any = new Win(copy(inv)).join(); await until(() => C.tr.status === 'open' && !C.tr.inReplay, 4000); await settle(150)
  D.commit({ op: 'deleteRows', sheet: 't', rids: [2] }); await until(() => C.see() === D.see(), 3000); D.store.undo(); await until(() => C.see() === D.see(), 3000); await settle(200)
  const has = (x: unknown): boolean => /"q"/.test(JSON.stringify(x)), got = [C.session.log, C.session.state.toJSON(true), C.file()].map(has); A.store.undo(); await until(() => [C, D].every((w) => w.see() === A.see()), 3000); await settle(300)
  const v = (w: any): unknown => { const d = T(w).data.c; return d && JSON.stringify(d.enc === 'dict' ? d.idx.map((i: any) => d.dict[i]) : d.v) }
  ok(!got.includes(true) && [A, C, D].every((w) => v(w) === '["p","q","r","s"]'), 'live: a row put back says nothing of a column that is deleted, and once that is back too every value is there, for everybody', { got, is: [A, C, D].map(v) }); for (const w of [A, C, D]) w.close() }
console.log(failures ? `\nFAILED ${failures} of ${checks}` : `\nok: ${checks} checks`); process.exit(failures ? 1 : 0)
