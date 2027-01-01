#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE NOTE OF WHAT A PERSON WROTE, and where it goes: into that person's own file, and nowhere else.
//
//   node --no-warnings scripts/test-ownwords-file.ts
//
// kernel/src/ownwords.ts keeps marks of a person's own words, and a saved file has them (`collab.own`), so that words typed
// away are looked after when the file is opened again. A row for each way a document leaves: an invite, a view-only copy, a
// new space, a template, an export, the JSON, what goes over the wire. Then its size; a large table; and the ways a file
// comes back that no random run takes (test-ownwords.ts has the random ones).
import { earlier, errors, Net, Person, soon, pass } from './lib/own-people.ts'
const g = globalThis as Record<string, any>
// nothing here may reach a relay
g.WebSocket = class { constructor() { throw new Error('no socket in this rig') } }
g.fetch = async () => { throw new Error('no network in this rig') }
const keep = new Map<string, string>()
g.localStorage = g.window.localStorage = { getItem: (k: string) => keep.get(k) ?? null, setItem: (k: string, v: string) => { keep.set(k, String(v)) }, removeItem: (k: string) => { keep.delete(k) }, key: () => null, length: 0 }
const { inviteCopy, readerCopy, duplicateAsNew } = await import('../spaces/src/share.ts') as any
const { tableOf, writeTable, docForExport } = await import('../spaces/src/model.ts') as any
const { makeTemplate } = await import('../spaces/src/templates.ts') as any
const { pageToHtml } = await import('../spaces/src/exporthtml.ts') as any
const { docxParts } = await import('../spaces/src/exportdocx.ts') as any
const { recordRevision, restoredDoc } = await import('../spaces/src/history.ts') as any
const { restoreVersion } = await import('../spaces/src/restoregate.ts') as any
const { wordsOf } = await import('../spaces/src/lostwords.ts') as any
const { GridWatch } = await import('../kernel/src/gridwords.ts')
const { knewOf, mark, NamedWatch, byKey, single } = await import('../kernel/src/ownwords.ts')
const { mintCollab, rotateKeys, stopSharing } = await import('../kernel/src/sync/online.ts') as any

let checks = 0, failures = 0, back1: Array<[string, string]> = [], undo = (): void => {}
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
console.warn = () => {}
const J = JSON.stringify, first = (n: number): number => (n, 0)
const KEYS = { ...await mintCollab(), on: true }, PLAIN = { room: 'wss://none.test/d/r', key: 'k', on: true, v: 2 }
const base = (rows = [['a', 'b'], ['c', 'd'], ['e', 'f']], collab: object = PLAIN): any => ({
  format: 'bento/spaces', version: 1, docId: `own-${Math.random()}`, title: 'Space', home: 'p0', theme: {}, collab: { ...collab }, footnotes: {}, templates: [],
  pages: [{ id: 'p0', title: 'Page', blocks: [{ id: 'b1', type: 'p', html: 'line' }, { id: 'tb', type: 'table', rows, html: '' }] }],
})
const table = (p: Person): any => p.doc.pages[0].blocks.find((b: any) => b.id === 'tb')
const grid = (p: Person): string[][] => tableOf(table(p)).rows
const step = (p: Person, f: (rows: string[][]) => void): void => {
  p.me().store.goToPage('p0')
  const t = tableOf(table(p)); f(t.rows)
  p.store.commit(() => writeTable(table(p), t), { scope: 'page' })
  p.session.flush(); soon()
}
const cell = (p: Person, r: number, c: number, v: string): void => step(p, (t) => { t[r][c] = v })
const two = (doc = base()): { net: Net; ann: Person; bob: Person } => {
  const net = new Net(), ann = new Person(net, 'Ann', doc), bob = new Person(net, 'Bob', doc)
  net.people = [ann, bob]; net.settle(first)
  return { net, ann, bob }
}
/** all are there and have heard all: a greeting with keys is signed first, which takes a moment */
const settle = async (net: Net): Promise<void> => { for (let i = 0; i < 4; i++) { net.settle(first); for (let k = 0; k < (net.people[0].doc.collab.ownerPriv ? 1500 : 1); k++) await new Promise((r) => setImmediate(r)); soon() } net.settle(first) }
const meet = async (net: Net): Promise<void> => { for (const p of net.people) if (p.away) net.back(p); await settle(net) }
/** one of those who are away is back, the others are not */
const meet2 = async (net: Net, p: Person): Promise<void> => { net.back(p); net.settle(first) }
const alike = (net: Net): boolean => new Set(net.people.map((p) => p.body())).size === 1

console.log('\nwho gets the note\n')
{
  const { net, ann, bob } = two(base(undefined, KEYS)), wire: string[] = [], post = net.post.bind(net)
  net.post = (from, f) => { wire.push(J(f)); post(from, f) }
  net.leave(ann)
  cell(ann, 1, 1, 'SECRETIVE'); ann.me().store.commit(() => { ann.doc.pages[0].title = 'SECRETIVE too' }, { scope: 'doc' })
  const file = ann.file(), own = file.collab.own
  ok(own?.marks?.length >= 2, `Ann's own file has it (${J(own).length} characters for two changes)`)
  ok(!/SECRETIVE|Page|"d"/.test(J(own)), 'it has none of the words in it, hers or anybody else\'s')
  const has = (x: unknown): boolean => /"own"\s*:/.test(typeof x === 'string' ? x : J(x))
  ok(has(file), '(and this rig can see it)')
  const live = ann.doc // as it is after a save: the note is still in the document
  ok(has(live), '(the document has it after a save, too)')
  ok(!has(await inviteCopy(live)) && !!(await inviteCopy(live)), 'an invite has none')
  ok(!has(await inviteCopy(live, { withHistory: false })), 'nor one without the history')
  ok(!has(readerCopy(live)) && !!readerCopy(live), 'a view-only copy has none')
  ok(!has(duplicateAsNew(live, 'new')), 'a new space made of it has none')
  ok(!has(docForExport(live)), 'the JSON has none')
  ok(!has(makeTemplate(live.pages[0], 'T')), 'a template has none')
  ok(!has(pageToHtml(live, 'p0', { subtree: false }).html ?? J(pageToHtml(live, 'p0', { subtree: false }))), 'an HTML export has none')
  ok(!docxParts(live, 'p0').parts.some((p: any) => has(typeof p.data === 'string' ? p.data : new TextDecoder().decode(p.data ?? new Uint8Array()))), 'a Word export has none')
  recordRevision(live)
  ok(!has(live.revisions ?? []), 'a version kept in the file has none')
  await meet(net); cell(bob, 0, 0, 'x'); ann.session.stampInto(ann.doc); await settle(net)
  const kept = bob.file(); bob.close(); bob.open(kept); await settle(net) // (one who opens a file sends all of it)
  ok(wire.length > 4 && wire.some((f) => f.includes('"snap"')) && !wire.some(has), `nothing that went over the wire has it (${wire.length} messages, with whole copies)`)
  ok(grid(bob)[1][1] === 'SECRETIVE' && alike(net), '(and the words themselves arrived)')
}

console.log('\nthe same browser, or another\n')
{
  // a file with words of hers, opened again: in her browser, or in one that is not the one it was made in
  const life = async (move: () => void, more?: (p: Person) => void, his = ['q', 'r', 'his']): Promise<{ told: any[]; own: any; ann: Person; bob: Person }> => {
    keep.clear()
    const { net, ann, bob } = two()
    net.leave(ann); cell(ann, 1, 1, 'HERS'); cell(ann, 0, 0, 'NEW')
    const f = ann.file(); move(); ann.close(); ann.open(f); more?.(ann)
    for (const w of his) cell(bob, 1, 1, w)
    const own = ann.file().collab.own
    await meet(net)
    return { told: ann.told, own, ann, bob }
  }
  const away = (): void => { keep.clear() }, others = (l: any[]): unknown[] => l.map((x) => [x.mine, !!x.other])
  const same = await life(() => {}), moved = await life(away)
  ok(J(others(same.told)) === '[["HERS",false]]' && !same.ann.session.fromElsewhere, `opened in the browser it was written in: she is told as the one who wrote it (${J(others(same.told))})`)
  ok(J(others(moved.told)) === '[["HERS",true]]' && moved.ann.session.fromElsewhere, `opened in another: told, and as somebody who may not have written it (${J(others(moved.told))})`)
  ok(grid(moved.ann)[0][0] === 'NEW' && grid(moved.bob)[0][0] === 'NEW' && grid(moved.bob)[1][1] === 'his', 'what nobody meant to take out is put back there as well')
  // (who wrote more often has the later one: as often as each other, and the names of the copies would decide)
  const wrote = await life(away, (p) => cell(p, 1, 1, 'HERS TOO'), ['p', 'q', 'r', 'his'])
  ok(J(others(wrote.told)) === '[["HERS TOO",false]]' && grid(wrote.ann)[1][1] === 'his' && grid(wrote.bob)[1][1] === 'his', `written in again there, and his stands: it is theirs who wrote it there (${J(others(wrote.told))})`)
  const stands = await life(away, (p) => { for (const w of ['1', '2', '3', 'HERS TOO']) cell(p, 1, 1, w) })
  ok(!stands.told.length && grid(stands.ann)[1][1] === 'HERS TOO' && grid(stands.bob)[1][1] === 'HERS TOO', `…and hers stands: she is told nothing (${J(others(stands.told))})`)
  const back = await life(() => { const was = [...keep]; away(); back1 = was }, (p) => { const f = p.file(); for (const [k, v] of back1) keep.set(k, v); p.close(); p.open(f) })
  ok(J(others(back.told)) === '[["HERS",true]]', 'saved by another in between, it stays so: the sentence is true for both')
  const none = await life(() => { const s = g.localStorage.setItem; g.localStorage.setItem = () => { throw new Error('none') }; away(); undo = () => { g.localStorage.setItem = s } })
  undo(); ok(J(others(none.told)) === '[["HERS",true]]' && !none.own.by, 'a browser that keeps nothing: it does not claim to know')
  keep.clear(); const a = two(), b = two(); cell(a.ann, 1, 1, 'x'); cell(b.ann, 1, 1, 'x')
  const [x, y] = [a.ann.file().collab.own.by, b.ann.file().collab.own.by]
  ok(!!x && !!y && x !== y && keep.size >= 2 && new Set([...keep.values()]).size === keep.size, 'two files made in one browser each have a number drawn for them alone')
}

console.log('\nwritten, and taken back\n')
{
  const back = (p: Person): void => { p.me().store.undo(); soon() }
  for (const how of ['by hand', 'by undo']) {
    const { net, ann, bob } = two(base([['Rent', '100'], ['Food', '50']]))
    cell(ann, 0, 1, '200'); net.settle(first); net.leave(bob)
    if (how === 'by undo') back(ann); else cell(ann, 0, 1, '100')
    step(bob, (t) => { t.push(['Gas', '9']) }); step(bob, (t) => { t.push(['Tax', '7']) })
    await meet(net)
    ok(grid(bob)[0][1] === '100' && grid(ann).length === 4 && alike(net) && !ann.told.length && !bob.told.length, `100, then 200, then 100 again ${how}, while he adds rows to the 200: ${J(grid(ann))}`)
  }
  {
    const { net, ann, bob } = two(base([['Rent', '100'], ['Food', '50']]))
    net.leave(bob); cell(ann, 0, 1, '200'); back(ann); for (const w of ['1', '2', '200']) cell(bob, 0, 1, w)
    await meet(net)
    ok(grid(ann)[0][1] === '200' && alike(net), 'he writes 200 himself, and has not seen that she took hers back: his stands')
  }
  for (const last of ['y', 'Q']) {
    // x, then y, then x again by another who had not seen the first; a third has seen the first x and changes it
    const { net, ann, bob } = two(base([['x0', 'b']])), cem = new Person(net, 'Cem', ann.file()), dan = new Person(net, 'Dan', ann.file())
    net.people.push(cem, dan); net.settle(first)
    cell(ann, 0, 0, 'x'); net.settle(first); net.leave(cem); cell(bob, 0, 0, 'y'); net.settle(first); cell(ann, 0, 0, 'x'); net.settle(first)
    for (const n of ['1', '2', '3', '4', '5', '6']) step(cem, (t) => { t.push([n, '']) })
    net.leave(dan); await meet2(net, cem); for (let i = 0; i < 9; i++) cell(dan, 0, 0, `${last}${i}`); cell(dan, 0, 0, last)
    await meet(net)
    ok(grid(ann)[0][0] === last && alike(net) && !ann.told.length, `one who had seen her “x” makes it “${last}”, while a third brings an “x” of before: “${grid(ann)[0][0]}”, and she is told nothing (${ann.told.length})`)
  }
  {
    // a slip taken back, beside more words than a few
    const { net, ann, bob } = two(base([['Rent', '100', ''], ...Array.from({ length: 300 }, (_, i) => [`r${i}`, 'x', ''])]))
    cell(ann, 0, 1, '200'); net.settle(first); net.leave(bob); cell(ann, 0, 1, '100'); step(ann, (t) => { t.slice(1).forEach((r, i) => { r[2] = `w${i}` }) })
    const f = ann.file(); ann.close(); ann.open(f); for (const x of ['a', 'b', 'c', 'd', 'e']) step(bob, (t) => { t.push([x, '', '']) })
    await meet(net)
    ok(grid(bob)[0][1] === '100' && alike(net), 'a slip taken back stays so beside 300 words of hers, after the file was closed')
  }
  for (const last of ['', 'Open', 'd']) for (const closed of [false, true]) {
    const { net, ann, bob } = two(), cem = new Person(net, 'Cem', ann.file()); net.people.push(cem); net.settle(first)
    cell(ann, 1, 1, 'Done'); cell(bob, 1, 1, 'Done'); await settle(net)
    if (closed) { for (const p of [ann, bob]) { const f = p.file(); p.close(); p.open(f) } pass(60_000); for (const p of net.people) p.me().session.hello(); await settle(net) }
    cell(cem, 1, 1, last); await settle(net)
    ok(net.people.every((p) => grid(p)[1][1] === last && !p.told.length), `two write “Done” at once, and then a third makes it “${last}”: so it is, and nobody is told${closed ? ', also after both closed and opened the file' : ''} (${grid(ann)[1][1]})`)
  }
  {
    const { net, ann, bob } = two(base([['Rent', '100'], ['Food', '50']]))
    cell(ann, 0, 1, '150'); net.settle(first); net.leave(bob); cell(ann, 0, 1, '200')
    const f = ann.file(); ann.close(); ann.open(f); cell(ann, 0, 1, '100')
    for (const x of ['Gas', 'Tax', 'Tea', 'Pen', 'Ink']) step(bob, (t) => { t.push([x, '9']) })
    await meet(net)
    ok(grid(bob)[0][1] === '100' && alike(net), 'taken back after the file was closed and opened: it stays so as well')
  }
  {
    const { net, ann, bob } = two(base(Array.from({ length: 300 }, (_, i) => [`r${i}`, 'x', 'y'])))
    net.leave(ann); cell(ann, 0, 1, 'HERS'); step(ann, (t) => { for (const r of t.slice(1)) { r[1] += '1'; r[2] += '1' } }); back(ann)
    const f = ann.file(), n = J(f.collab.own).length; ann.close(); ann.open(f); step(bob, (t) => { t.push(['a', '', '']) }); step(bob, (t) => { t.push(['b', '', '']) }); step(bob, (t) => { t.push(['c', '', '']) })
    await meet(net)
    ok(grid(bob)[0][1] === 'HERS' && n < 4000, `600 cells changed and taken back: her one word is still in the note (${n} characters)`)
  }
  {
    // his words, in a row she takes out and puts back; somebody who had seen neither writes there
    const { net, ann, bob } = two(), cem = new Person(net, 'Cem', ann.file()); net.people.push(cem); net.settle(first)
    net.leave(cem); cell(bob, 1, 1, 'HIS'); net.settle(first); step(ann, (t) => { t.splice(1, 1) }); back(ann); net.settle(first)
    for (const w of ['1', '2', '3', '4', '5', 'CEM']) cell(cem, 1, 1, w)
    await meet(net)
    ok(ann.told.every((l) => l.other) && bob.told.some((l) => l.mine === 'HIS' && !l.other), `a row taken out and put back: its words are not called hers, and who wrote them is told (${J([ann.told.map((l) => l.other), bob.told.map((l) => l.mine)])})`)
  }
  {
    const w = new NamedWatch(byKey, { n: 'x' }, [1, 'x'])
    w.local({ n: 'alpha' }, [2, 'me']); w.meet({ n: 'alpha beta' }, [4, 'b'], () => true)
    ok(w.meet({ n: 'gamma' }, [6, 'c'], () => false).clash[0]?.mine === '"alpha"', 'a note he wrote on in, and somebody puts another there who had seen neither: she is told, too')
  }
  {
    // many words in one table, and more taken back in another
    const rows = (x: string): string[][] => Array.from({ length: 380 }, (_, i) => [`r${i}`, x, x]), d = base(rows('x')); d.pages[0].blocks.push({ id: 't2', type: 'table', rows: rows('y'), html: '' })
    const { net, ann, bob } = two(d), t2 = (f: (r: string[], i: number) => void): void => { ann.me().store.goToPage('p0'); const b = ann.doc.pages[0].blocks.find((x: any) => x.id === 't2'), t = tableOf(b); t.rows.forEach(f); ann.store.commit(() => writeTable(b, t), { scope: 'page' }); ann.session.flush(); soon() }
    net.leave(ann); step(ann, (t) => { t.forEach((r, i) => { r[1] = `WORD ${i}`; r[2] = `MORE ${i}` }) })
    t2((r, i) => { r[1] = `slip ${i}` }); t2((r) => { r[1] = 'y' })
    const f = ann.file(); ann.close(); ann.open(f); for (let i = 0; i < 6; i++) cell(bob, 0, 1, `BOB${i}`)
    await meet(net)
    ok(grid(bob)[5][1] === 'WORD 5' && ann.told.length === 1 && alike(net), `760 words in one table and 380 cells taken back in another: the words are in the note (${J(f.collab.own.marks).length} characters)`)
  }
  {
    // more words than half the note holds, in another table: one slip taken back is still in it
    const d = base([['Rent', '100', ''], ['Food', '50', '']]); d.pages[0].blocks.push({ id: 't2', type: 'table', rows: Array.from({ length: 450 }, (_, i) => [`r${i}`, 'x', 'x']), html: '' })
    const { net, ann, bob } = two(d)
    ann.me().store.goToPage('p0'); const b = ann.doc.pages[0].blocks.find((x: any) => x.id === 't2'), t = tableOf(b); t.rows.forEach((r: string[], i: number) => { r[1] = `w${i}`; r[2] = `m${i}` }); ann.store.commit(() => writeTable(b, t), { scope: 'page' }); ann.session.flush(); soon()
    net.settle(first); cell(ann, 0, 1, '200'); net.settle(first); net.leave(bob); cell(ann, 0, 1, '100')
    const f = ann.file(); ann.close(); ann.open(f); for (const x of ['a', 'b', 'c', 'd', 'e']) step(bob, (l) => { l.push([x, '', '']) })
    await meet(net)
    ok(grid(bob)[0][1] === '100' && alike(net), `a slip taken back, beside 900 words in another table: it stays so (${J(f.collab.own.marks).length} characters)`)
  }
  for (const [a, b] of [['5', '15'], ['Ann', 'Annex'], ['Ann', 'Bea']]) for (const state of [false, true]) {
    const { net, ann, bob } = two(base([['No', 'Note', 'State'], ['8', 'y', 'done'], state && a === '5' ? ['2026-01-05', '', a] : [a, '', 'open']]))
    net.leave(bob); cell(bob, 2, 1, 'HIS'); step(ann, (t) => { t.splice(2, 1) }); step(ann, (t) => { t.push(state && a === '5' ? ['2026-01-05', '', b] : [b, '', 'open']) })
    await meet(net)
    ok(grid(ann)[2][1] === '' && bob.told[0]?.mine === 'HIS', `the row “${a}” deleted, a row “${b}” put in: what he wrote in the one is not in the other`)
  }
  {
    const { net, ann, bob } = two(), line = (p: Person): string => p.doc.pages[0].blocks.find((b: any) => b.id === 'b1')?.html, del = (p: Person): void => { p.me().store.goToPage('p0'); p.store.commit(() => { p.doc.pages[0].blocks = p.doc.pages[0].blocks.filter((b: any) => b.id !== 'b1') }, { scope: 'doc' }); p.session.flush(); soon() }
    net.leave(ann); net.leave(bob); del(ann); back(ann); ann.store.commit(() => { ann.doc.pages[0].blocks.find((b: any) => b.id === 'b1').html = 'line HERS' }, { scope: 'doc' }); ann.session.flush(); soon()
    for (let i = 0; i < 4; i++) { del(bob); back(bob); bob.session.flush(); soon() }
    await meet(net)
    ok(line(ann) === 'line HERS' && line(bob) === 'line HERS', `she takes a deletion back and types on at once: “${line(bob)}”`)
  }
}

console.log('\na line typed in, deleted and put back, and typed in again\n')
{
  {
    // another's line stands in place of hers, and then it goes, too: his words are not called hers for a letter they share
    const d = base(); d.pages[0].blocks[0].html = 'Buy bread '
    const net = new Net(), [ann, cem, bob] = net.people = ['Ann', 'Cem', 'Bob'].map((x) => new Person(net, x, d)), told: string[] = []
    const hook = (): void => { ann.session.onLettersLost = (l: any[]) => { for (const m of l) told.push(...wordsOf(m.letters)) } }
    const line = (p: Person): any => p.doc.pages[0].blocks.find((b: any) => b.id === 'b1'), act = (p: Person, f: () => void): void => { p.me().store.goToPage('p0'); p.store.commit(f, { scope: 'page' }); p.session.flush(); soon() }
    const again = (p: Person): void => { act(p, () => { p.doc.pages[0].blocks = p.doc.pages[0].blocks.filter((b: any) => b.id !== 'b1') }); p.me().store.undo(); soon() }
    net.settle(first); hook(); net.leave(ann); net.leave(bob)
    act(ann, () => { line(ann).html += 'apples ' }); act(cem, () => { line(cem).html += 'and milk ' }); again(cem); again(cem); act(cem, () => { line(cem).html += 'today ' })
    net.back(ann); net.settle(first); { const f = ann.file(); ann.close(); ann.open(f); hook(); pass(60_000); ann.me().session.hello(); net.settle(first) }
    net.leave(cem); for (let i = 0; i < 6; i++) again(bob)
    net.back(bob); net.settle(first)
    ok(line(ann).html === 'Buy bread ' && told.join().trim() === 'apples', `she typed “apples”, he “and milk”, and both are gone: she is told of hers and not of his (${J(told)})`)
  }
  {
    // what she typed is a sign, or a few letters in a word: Cem puts the line back with it, and then Bob, who was away, without
    const scene = (start: string, f: (w: { net: Net; ann: Person; bob: Person; cem: Person; type: (p: Person, f: (h: string) => string) => void; again: (p: Person) => void }) => void): { html: string; told: string[] } => {
      const d = base(); d.pages[0].blocks[0].html = start
      const net = new Net(), [ann, bob, cem] = net.people = ['Ann', 'Bob', 'Cem'].map((x) => new Person(net, x, d)), told: string[] = [], line = (p: Person): any => p.doc.pages[0].blocks.find((b: any) => b.id === 'b1')
      const act = (p: Person, g: () => void): void => { p.me().store.goToPage('p0'); p.store.commit(g, { scope: 'page' }); p.session.flush(); soon() }
      const again = (p: Person): void => { act(p, () => { p.doc.pages[0].blocks = p.doc.pages[0].blocks.filter((b: any) => b.id !== 'b1') }); p.me().store.undo(); soon() }
      net.settle(first); ann.session.onLettersLost = (l: any[]) => { for (const m of l) told.push(...wordsOf(m.letters)) }
      net.leave(bob); f({ net, ann, bob, cem, type: (p, g) => act(p, () => { line(p).html = g(line(p).html) }), again }); net.settle(first)
      net.leave(ann); net.leave(cem); for (let i = 0; i < 9; i++) again(bob)
      net.back(bob); net.back(ann); net.settle(first); net.back(cem); net.settle(first)
      return { html: line(ann).html, told }
    }
    for (const [was, is] of [['15', '1.5'], ['1000', '10.00'], ['5', '-5'], ['5', '5%'], ['done', 'done?'], ['a b', 'a, b'], ['12', '1 2']]) {
      const r = scene(`Pay ${was} now `, ({ net, ann, cem, type, again }) => { type(ann, (h) => h.replace(was, is)); net.settle(first); again(cem) })
      ok(r.html === `Pay ${is} now ` || r.told.length > 0, `“${was}” made “${is}”, and the line put back by two: “${r.html.trim()}” ${J(r.told)}`)
    }
    const r = scene('Buy bread ', ({ net, ann, cem, type, again }) => {
      type(ann, (h) => `${h}apples `); net.settle(first); net.leave(cem); type(cem, (h) => `and 1 loaf ${h}`); again(cem); net.back(cem); net.settle(first)
      type(ann, (h) => h.replace('1 loaf', '17 loaf')); net.settle(first); again(cem)
    })
    ok(['17', 'apples'].every((w) => r.html.includes(w) || r.told.join(' ').includes(w)), `letters she typed in a word of a line Cem had brought: there, or told (“${r.html.trim()}” ${J(r.told)})`)
    const q = scene('We need 1 loaf ', ({ net, ann, cem, type, again }) => { net.leave(cem); type(ann, (h) => h.replace('1', '17')); type(cem, (h) => h.replace('1', '15')); again(cem); net.back(cem) })
    ok(q.html.includes('17') || q.told.join(' ').includes('7'), `two typed in one word: there, or told (“${q.html.trim()}” ${J(q.told)})`)
  }
  // Cem puts the same line back at the same time, and Ada types in his: which of the two lines stands is by their texts, so ten of them
  const said: string[][] = []
  for (let i = 0; i < 10; i++) {
    const d = base(); d.pages[0].blocks[0].html = `line ${i} `
    const net = new Net(), [ann, ada, cem] = net.people = ['Ann', 'Ada', 'Cem'].map((x) => new Person(net, x, d)), lost: string[] = []
    net.settle(first)
    ann.session.onLettersLost = (l: any[]) => { for (const m of l) lost.push(m.letters.filter((k: any) => k.mine).map((k: any) => k.t).join('')) }
    const line = (p: Person): any => p.doc.pages[0].blocks.find((b: any) => b.id === 'b1')
    const act = (p: Person, f: () => void): void => { p.me().store.goToPage('p0'); p.store.commit(f, { scope: 'page' }); p.session.flush(); soon() }
    const again = (p: Person): void => { act(p, () => { p.doc.pages[0].blocks = p.doc.pages[0].blocks.filter((b: any) => b.id !== 'b1') }); p.me().store.undo(); soon() }
    net.leave(ann); act(ann, () => { line(ann).html += 'FIRST ' }); again(ann); act(ann, () => { line(ann).html += 'SECOND ' })
    act(cem, () => { cem.doc.pages[0].title = 'x' }); again(cem); net.settle(first)
    net.leave(ada); act(ada, () => { line(ada).html = line(ada).html.replace('line', 'row') })
    net.back(ann); net.settle(first); net.back(ada); net.settle(first)
    said.push(['FIRST', 'SECOND'].filter((w) => !line(ann).html.includes(w) && !lost.some((l) => l.includes(w))), lost)
  }
  ok(said.every((x, i) => i % 2 || !x.length) && said.some((x, i) => i % 2 && x.length), `where the other line stands, she is told of all she had typed in hers, before and after (${J(said.filter((x, i) => i % 2 && x.length)[0])}; not: ${J(said.filter((x, i) => !(i % 2) && x.length))})`)
}

console.log('\nhad they seen it? the chain of what stands on what\n')
{
  type R = [number, string]
  const mine: R = [4, 'me'], chain = (l: Array<[R, R | null]>) => (r: R): R | null | undefined => l.find(([x]) => J(x) === J(r))?.[1]
  const asks = (from: R, l: Array<[R, R | null]>): unknown => knewOf(from, mine, chain(l))
  ok(asks([7, 'b'], [[[7, 'b'], [6, 'c']], [[6, 'c'], [4, 'me']]]) === true, 'over two others, back to mine: they had')
  ok(asks([7, 'b'], [[[7, 'b'], [6, 'c']], [[6, 'c'], [3, 'd']]]) === false, 'past mine to an older one: they had not')
  ok(asks([7, 'b'], [[[7, 'b'], [6, 'c']]]) === null && asks([7, 'b'], [[[7, 'b'], [6, 'c']], [[6, 'c'], null]]) === undefined, 'a link that is not here, and one that says nothing: not known, and which of the two')
  ok(knewOf([9, 'me2'], mine, () => undefined, ['me', 'me2', 'me3']) === true && knewOf([9, 'me'], [4, 'me2'], () => undefined, ['me', 'me2']) === null, 'a later one of mine, of the window this file was opened in after that one: they had; of the one before, which may be open still: not known')
  // then mine goes in again where the place reads as before I wrote: once against one that says nothing, and then I am told
  const w = new NamedWatch(single, 'old', [1, 'x'])
  w.local('MINE', [4, 'me'])
  const first = w.meet('old', [7, 'b'], () => undefined), again = w.meet('old', [9, 'b'], () => undefined)
  ok(first.value === 'MINE' && !first.clash.length && !('value' in again) && again.clash[0]?.mine === 'MINE', 'not known: once it goes in again, the next time its writer is told, and never neither')
  const v = new NamedWatch(single, 'old', [1, 'x']); v.local('MINE', [4, 'me'])
  const other = v.meet('theirs', [7, 'b'], () => undefined)
  ok(!('value' in other) && other.clash[0]?.theirs === 'theirs', 'not known, and another person\'s words are there: theirs stand, and I am told')
}

console.log('\nput away before anybody shared it\n')
{
  const net = new Net(), ann = new Person(net, 'Ann', base(undefined, { ...KEYS, on: false, shared: false })); net.people = [ann]
  cell(ann, 1, 0, 'PUTAWAY'); cell(ann, 1, 0, ''); step(ann, (t) => { t.push(['PUTAWAY', 'x']) }); const names = J(ann.session.state.regs).match(/"nm"|\b[a-z0-9]{5}x\b/g) ?? []
  step(ann, (t) => { t.pop() }); step(ann, (t) => { t.forEach((r, i) => r.push(i ? '' : 'PUTAWAY')) }); step(ann, (t) => { t.forEach((r) => r.pop()) })
  ann.me().store.commit(() => { ann.doc.pages[0].title = 'PUTAWAY' }, { scope: 'doc' }); ann.session.flush(); ann.me().store.commit(() => { ann.doc.pages[0].title = 'Page' }, { scope: 'doc' }); ann.session.flush(); soon()
  // saved, closed and opened, as the changelog asks for; then she goes live and invites somebody
  const kept = ann.file(); ann.close(); ann.open(kept); ann.doc.collab.on = true; delete ann.doc.collab.shared
  const wire: string[] = [], post = net.post.bind(net); net.post = (from, f) => { wire.push(J(f)); post(from, f) }
  cell(ann, 0, 0, 'open'); ann.session.stampInto(ann.doc)
  const invite = await inviteCopy(ann.doc), bob = new Person(net, 'Bob', invite); net.people.push(bob); await settle(net)
  const out = [J(invite), J(readerCopy(ann.doc)), ...wire], hash = mark('PUTAWAY')
  ok(names.length > 0 && wire.length > 2 && out.every((x) => !x.includes('PUTAWAY') && !x.includes(hash) && !names.some((n) => x.includes(n))), `neither the word, nor its hash, nor the names of the row it stood in go to anybody (${out.length} copies and messages)`)
  ok(grid(bob)[0][0] === 'open' && alike(net), '(and they are together)')
}

console.log('\nshort words, that are a part of others\n')
{
  const say = (p: Person): string[] => p.told.map((l) => String(l.mine))
  const doc = (blocks: any[], x = {}): any => { const d = base(); d.pages[0].blocks = [...blocks]; return { ...d, ...x } }
  const act = (p: Person, f: (b: (id: string) => any, d: any) => void): void => { p.me().store.goToPage('p0'); p.store.commit(() => f((id) => p.doc.pages[0].blocks.find((b: any) => b.id === id), p.doc), { scope: 'doc' }); p.session.flush(); soon() }
  const html = (p: Person): string => p.doc.pages[0].blocks.find((b: any) => b.id === 'b1').html
  for (const [mine, theirs] of [['5', '15'], ['No', 'Not decided'], ['Plan', 'Planet trip']]) {
    const { net, ann, bob } = two()
    net.leave(ann); cell(ann, 1, 1, mine); for (const w of ['q', 'r', theirs]) cell(bob, 1, 1, w)
    await meet(net)
    ok(grid(ann)[1][1] === theirs && say(ann).includes(mine) && ann.told.every((l) => ann.session.lostNow(l).says !== l.mine && !ann.session.lostNow(l).own), `she wrote “${mine}”, he “${theirs}”: she is told, and the notice stays`)
  }
  {
    // a row with a word of hers is taken out, and then stands there again with a longer one in the same cell
    const w = new GridWatch([['h', ''], ['', '']], [1, 'x'])
    w.local([['h', ''], ['Plan', '']], [2, 'me'])
    const row = w.names([['h', ''], ['Plan', '']])!, gone = w.meet([['h', '']], [5, 'b'], () => false, [row[0].split(' ')[0], row[1]]), again = w.meet([['h', ''], ['Planets okay', '']], [7, 'b'], () => false, row)
    const back = w.mend([{ part: `${row[0].split(' ')[1]} `, mine: 'Plan', theirs: null, line: [[row[1].split(' ')[0], 'Plan']] }]) as string[][]
    ok(back[1]?.[0] === 'Planets okay Plan', `“Plan” put back in a cell that says “Planets okay”: ${J(back)} (${gone.clash.length + again.clash.length})`)
  }
  for (const [was, hers] of [['Pay 15 now, 20 later', 'Pay 150 now, 20 later'], ['We can do it, not them', 'We cannot do it, not them'], ['a b', 'a 😀 b'], ['ab ab', 'ab ab ab'], ['مرحبا', 'مرحبا بك'], ['今日は', '今日は雨']]) {
    const { net, ann, bob } = two(doc([{ id: 'b1', type: 'p', html: was }]))
    net.leave(ann); act(ann, (b) => { b('b1').html = hers }); act(bob, (_, d) => { d.pages[0].blocks = [] }); bob.me().store.undo(); bob.session.flush(); soon()
    await meet(net)
    ok(html(ann) === hers && html(bob) === hers, `“${was}”, she makes it “${hers}”, he deletes the line and takes that back: “${html(bob)}”`)
  }
  {
    // a table that is a line of text again, and a title in the same arrival
    const { net, ann, bob } = two(doc([{ id: 'tb', type: 'table', rows: [['a', 'b']], html: '' }]))
    net.leave(bob); cell(bob, 0, 1, 'BOB'); act(bob, (_, d) => { d.pages[0].title = 'bobs' })
    for (const t of ['1', '2', '3', 'hers']) act(ann, (b, d) => { d.pages[0].title = t; const x = b('tb'); x.type = 'p'; x.html = 'text'; delete x.rows })
    await meet(net)
    ok(alike(net) && say(bob).includes('bobs') && say(bob).includes('BOB') && !errors.length, `the writer in the table is told, and of the title as well (${J(say(bob))}${errors.splice(0)})`)
  }
  {
    const { net, ann, bob } = two(doc([{ id: 'tb', type: 'table', rows: [['h'], ['x', 'y', 'z']], html: '' }]))
    net.leave(ann); cell(ann, 1, 0, 'ANN'); for (const w of ['q', 'r', 'BOB']) act(bob, (b) => { b('tb').rows = [['h'], ['x', w, 'z']] })
    await meet(net)
    ok(alike(net) && ['ANN', 'BOB', 'z'].every((w) => grid(ann).flat().includes(w)), `a table whose rows are not equally long: ${J(grid(ann))}`)
  }
  {
    const remark = { id: 'c1', author: 'Bob', at: 't', text: 'his own' }, { net, ann, bob } = two(doc([{ id: 'b1', type: 'p', html: 'x', comments: [remark] }]))
    net.leave(ann); act(ann, (b) => { b('b1').comments = [{ ...remark, resolved: true }] }); for (const w of ['1', '2', '3']) act(bob, (b) => { b('b1').html = w }); act(bob, (b) => { delete b('b1').comments })
    await meet(net)
    ok(!ann.told.some((l) => String(l.mine).includes('his own')) && !ann.doc.pages[0].blocks[0].comments, 'she ticked his remark and he deleted it: it is gone, and not called hers')
  }
  for (const bad of [[[['length', 0, 'x']], [], [], []], [[], [['length', [[1, 'a']]]], [], []], [[['__proto__', '__proto__', 'x']], [['__proto__', [[1, 'a']]]], 7, null]]) {
    const { ann } = two(); cell(ann, 0, 0, 'q'); const f = ann.file(); f.collab.own.marks[0][4] = bad
    let threw = ''; try { ann.close(); ann.open(f) } catch (e) { threw = String(e) }
    ok(!threw && grid(ann)[0][0] === 'q', `a damaged note is no note, and the file opens (${J(bad).slice(0, 40)}${threw})`)
  }
}

console.log('\nits size\n')
{
  const { ann, net } = two(base(Array.from({ length: 200 }, (_, i) => Array.from({ length: 10 }, (_, k) => `${i} ${k}`))))
  net.leave(ann)
  step(ann, (t) => { for (const r of t) for (let k = 0; k < r.length; k++) r[k] += ' mine' })
  for (let i = 0; i < 300; i++) ann.me().store.commit(() => { ann.doc.pages[0].blocks.push({ id: `im${i}`, type: 'image', src: '', caption: '' }) }, { scope: 'page' })
  ann.session.flush()
  for (let i = 0; i < 300; i++) { ann.me().store.commit(() => { ann.doc.pages[0].blocks.find((b: any) => b.id === `im${i}`).caption = `caption ${i}` }, { scope: 'page' }); ann.session.flush() }
  const own = ann.file().collab.own?.marks ?? []
  ok(J(own).length <= 258_000 && own.length >= 300, `2,000 cells and 300 captions of hers: ${J(own).length} characters of note, ${own.length} values in it`)
}

{
  const { ann, net } = two()
  net.leave(ann); cell(ann, 1, 1, 'mine'); const DAY = 86_400_000
  pass(360 * DAY); const soonEnough = ann.file().collab.own; pass(10 * DAY); const late = ann.file().collab.own
  ok(!!soonEnough?.marks && !late?.marks, 'it is kept for a year, as the changelog says')
}

console.log('\na large table\n')
{
  const rows = Array.from({ length: 250 }, (_, i) => Array.from({ length: 6 }, (_, k) => (i % 7 === 3 ? '' : `r${i} c${k}`)))
  const { net, ann, bob } = two(base(rows.map((r) => [...r])))
  net.leave(ann); net.leave(bob)
  let worst = 0
  const timed = (f: () => void): void => { const t = performance.now(); f(); worst = Math.max(worst, performance.now() - t) }
  timed(() => step(ann, (t) => { for (let i = 100; i < 140; i++) t[i] = t[i].map((_, k) => `pasted ${i} ${k}`) }))
  timed(() => step(ann, (t) => { t.splice(200, 0, ...Array.from({ length: 100 }, (_, i) => [`new ${i}`, '', '', '', '', ''])) }))
  timed(() => step(ann, (t) => { t.push(...Array.from({ length: 40 }, () => ['', '', '', '', '', ''])) }))
  timed(() => { ann.me().store.undo(); ann.session.flush(); soon() })
  timed(() => cell(bob, 240, 2, 'BOB')); timed(() => cell(bob, 3, 0, 'BOB in an empty row')); timed(() => step(bob, (t) => { t.splice(0, 1) })); timed(() => step(bob, (t) => { t.forEach((r) => r.splice(3, 1)) }))
  await meet(net)
  const all = grid(ann).map((r) => r.join('|')), at = (s: string): number => all.filter((r) => r.includes(s)).length
  ok(alike(net) && all.length === 349, `both have the same ${all.length} rows`)
  ok(at('pasted') === 40 && at('new ') === 100 && at('BOB') === 2 && at('r0 c0') === 0, 'what was pasted, put in, typed and taken out on both sides is so, each once')
  // a space's table has 400 rows at most: both fill it up apart
  net.leave(ann); net.leave(bob)
  step(ann, (t) => { t.push(...Array.from({ length: 45 }, (_, i) => [`ANN${i}.`, '', '', '', '', ''].slice(0, t[0].length))) })
  step(bob, (t) => { t.push(...Array.from({ length: 45 }, (_, i) => [`BOB${i}.`, '', '', '', '', ''].slice(0, t[0].length))) })
  await meet(net)
  const full = grid(ann).map((r) => r.join('|')), said = [...ann.told, ...bob.told].map((l) => String(l.mine)).join(' ')
  const gone = ['ANN', 'BOB'].flatMap((w) => Array.from({ length: 45 }, (_, i) => `${w}${i}.`)).filter((w) => !full.some((r) => r.includes(w)))
  ok(alike(net) && full.length === 400 && gone.length === 39 && gone.every((w) => said.includes(w)), `both fill it up to its 400 rows: ${full.length}, and the writers of the ${gone.length} that find no room are told`)
  ok(worst < 4000, `the slowest of it took ${Math.round(worst)} ms`)
}

console.log('\nways a file comes back\n')
/** Ann typed away, and Bob, in another cell; then `door`. Her word and his are there, once, or whoever wrote it is told. */
const door = async (name: string, f: (x: { net: Net; ann: Person; bob: Person }) => void | Promise<void>, lost = false, keys: object = PLAIN): Promise<void> => {
  const x = two(base(undefined, keys))
  net0 = x.net
  await f(x)
  await meet(x.net)
  const flat = x.net.people.map((p) => grid(p).flat()), once = (w: string): boolean => flat.every((l) => l.filter((v) => v === w).length === 1)
  const told = (w: string): boolean => x.net.people.some((p) => p.told.some((l) => String(l.mine).includes(w)))
  const words = ['ANN', 'BOB', ...(flat[0].includes('LATER') || !lost ? ['LATER'] : [])]
  ok(alike(x.net) && words.every((w) => once(w) || told(w)), `${name}${words.every(once) ? '' : ` (told: ${words.filter((w) => !once(w))}; ${J(grid(x.net.people[0]))})`}`)
}
let net0: Net
const reopen = (p: Person, f: any): void => { const was = p.away; p.close(); p.open(f); p.away = was }

console.log('\nshe opens her file again, and what others had seen before them is theirs to change')
{
  const page = (p: Person): any => p.doc.pages[0], act = (p: Person, f: () => void): void => { p.me().store.goToPage('p0'); p.store.commit(f, { scope: 'doc' }); p.session.flush(); soon() }
  const again = (p: Person, f = p.file()): void => { reopen(p, f); pass(60_000); p.me().session.hello() }
  const pageBack = async (net: Net, p: Person): Promise<void> => {
    act(p, () => { const l = p.doc.pages, at = l.findIndex((x: any) => x.id === 'p0'); l.splice(at, 1) }); await settle(net)
    p.me().store.undo(); p.session.flush(); soon(); await settle(net)
  }
  const three = (): { net: Net; ann: Person; bob: Person; cem: Person } => {
    const d = base(); d.pages.push({ id: 'p1', title: 'Other', blocks: [{ id: 'q', type: 'p', html: 'q' }] })
    const net = new Net(), [ann, bob, cem] = ['Ann', 'Bob', 'Cem'].map((n) => new Person(net, n, d)); net.people = [ann, bob, cem]; net.settle(first)
    return { net, ann, bob, cem }
  }
  const quiet = (net: Net): boolean => net.people.every((p) => !p.told.length)
  for (const [name, way] of [['', async () => {}], [', somebody having written elsewhere in the table since', async (net: Net, bob: Person) => { cell(bob, 2, 1, 'x'); await settle(net) }], [', the page having been deleted and put back', pageBack]] as Array<[string, (net: Net, bob: Person) => Promise<void>]>) {
    const { net, ann, bob, cem } = three()
    cell(ann, 0, 0, 'ANN'); act(ann, () => { page(ann).title = 'ANN'; page(ann).blocks[0].comments = [{ id: 'r1', author: 'Ann', at: 't', text: 'ANN' }] })
    step(ann, (r) => { r.splice(1, 0, ['ROW', '']) }); await settle(net)
    await way(net, bob); again(ann); await settle(net)
    cell(bob, 0, 0, 'BOB'); await settle(net); act(cem, () => { page(cem).title = 'CEM' }); await settle(net)
    ok(grid(ann)[0][0] === 'BOB' && page(ann).title === 'CEM' && alike(net) && quiet(net), `they change a cell and a title of hers${name}: it stands, and she is told nothing (${J([grid(ann)[0][0], page(ann).title, ann.told.map((l) => l.mine)])})`)
    step(cem, (r) => { r.splice(1, 1) }); await settle(net); act(bob, () => { delete page(bob).blocks[0].comments }); await settle(net)
    ok(!J(ann.doc.pages).includes('ROW') && !page(ann).blocks[0].comments && alike(net) && quiet(net), `they delete a row and a remark of hers${name}: both stay deleted`)
  }
  { // whoever had not seen it is still one who had not
    const { net, ann, bob, cem } = three()
    cell(ann, 0, 0, 'one'); await settle(net); cell(cem, 2, 1, 'x'); await settle(net); net.leave(cem)
    cell(ann, 0, 0, 'ANN'); step(ann, (r) => { r.push(['ROW', '']) }); await settle(net); cell(bob, 1, 1, 'BOB'); await settle(net)
    again(ann); await settle(net); cell(cem, 1, 0, 'CEM'); cell(cem, 2, 1, 'y'); await meet(net)
    const g = grid(bob).flat()
    ok(['ANN', 'ROW', 'BOB', 'CEM', 'y'].every((w) => g.includes(w)) && alike(net), `one who had seen an earlier word of hers and not this one wrote away: hers is there (${J(g)})`)
  }
  // Bob had never seen it, comes back, and somebody else puts theirs in again on top of his before they hear what Ann did
  const cross = async (theirs: (p: Person) => void, hers: (p: Person) => void, his: (net: Net, p: Person) => Promise<void> = async () => {}): Promise<{ net: Net; ann: Person; bob: Person; cem: Person }> => {
    const l = three(), { net, ann, bob, cem } = l, q = (net as any).q as Map<string, unknown[]>
    const line = (a: Person, b: Person): void => { const k = `${net.people.indexOf(a)}>${net.people.indexOf(b)}`; while (q.get(k)?.length) net.step(() => [...q].filter(([, v]) => v.length).findIndex(([x]) => x === k)) }
    net.relay = false // each line between two of them has a pace of its own
    net.leave(bob); for (const w of ['q', 'r', 's', 't', 'u', 'BOB']) cell(bob, 2, 1, w)
    await his(net, bob)
    theirs(cem); net.settle(first); net.back(bob)
    hers(ann)
    for (const p of [cem, ann]) { line(bob, p); line(p, bob); line(bob, p) }
    await settle(net)
    return l
  }
  const back = async (_: Net, p: Person): Promise<void> => { act(p, () => { const at = p.doc.pages.findIndex((x: any) => x.id === 'p0'); p.doc.pages.splice(at, 1) }); p.me().store.undo(); p.session.flush(); soon() }
  for (const [name, his] of [['', async () => {}], [' and put the page back', back]] as Array<[string, (net: Net, p: Person) => Promise<void>]>) {
    const rows = await cross((p) => step(p, (r) => { r.push(['ROW', '']) }), (p) => step(p, (r) => { const at = r.findIndex((x) => x[0] === 'ROW'); if (at >= 0) r.splice(at, 1) }), his)
    ok(alike(rows.net) && !J(grid(rows.bob)).includes('ROW') && J(grid(rows.bob)).includes('BOB'), `a row of Cem's that she deleted, while Bob, who had never seen it, wrote elsewhere${name}: it stays deleted (${J(grid(rows.bob))})`)
    const cols = await cross((p) => step(p, (r) => r.forEach((x, i) => x.push(i ? '' : 'COL'))), (p) => step(p, (r) => { const at = r[0].indexOf('COL'); if (at >= 0) for (const x of r) x.splice(at, 1) }), his)
    ok(alike(cols.net) && !J(grid(cols.bob)).includes('COL') && J(grid(cols.bob)).includes('BOB'), `a column, the same${name} (${J(grid(cols.bob))})`)
    const word = await cross((p) => cell(p, 0, 0, 'open'), (p) => cell(p, 0, 0, 'a'), his)
    ok(alike(word.net) && (grid(word.bob)[0][0] === 'a' || word.ann.told.length > 0), `she types again what stood there before Cem wrote, and Bob had only that${name}: hers stands, or she is told (${J([grid(word.bob)[0][0], word.ann.told.map((l) => l.mine)])})`)
  }
  for (const what of ['cell', 'row']) { // the file keeps the names of 60 windows; what was written before those is hers all the same
    const { net, ann, bob } = two(base([['Name', 'Day'], ['', ''], ['', '']]))
    if (what === 'cell') { cell(ann, 1, 0, 'Anna'); cell(ann, 2, 1, 'Monday') } else { step(ann, (t) => { t.push(['Anna', '']) }); cell(ann, 1, 1, 'Monday') }
    await settle(net)
    for (let i = 0; i < 62; i++) { again(ann); act(ann, () => { page(ann).blocks[0].html = `day ${i}` }); net.settle(first) }
    again(ann); await settle(net)
    step(bob, (t) => { const at = t.findIndex((r) => r[0] === 'Anna'); if (what === 'cell') t[at][0] = ''; else t.splice(at, 1) }); await settle(net)
    ok(!J(grid(ann)).includes('Anna') && alike(net) && quiet(net), `her file opened 62 times since, and he ${what === 'cell' ? 'empties a cell' : 'deletes a row'} of hers that he had seen: it stands, and nobody is told`)
  }
  for (const [n, k] of [[390, 4], [900, 9]] as const) { // a table whose note is large
    const { net, ann, bob } = two(base(Array.from({ length: n }, () => Array.from({ length: k }, () => ''))))
    step(bob, (t) => { t.forEach((r, i) => { for (let c = 0; c < k - 1; c++) r[c] = `v${i} ${c}` }) }); await settle(net); net.leave(ann)
    step(ann, (t) => { for (const r of t) for (let c = 1; c < k - 1; c++) r[c] = '' }); cell(ann, 0, k - 1, 'HERS')
    const f = ann.file(); again(ann, f); for (let i = 0; i < 9; i++) cell(bob, 5, k - 1, `Bob${i}`)
    await meet(net)
    const g = grid(bob), size = J(f.collab.own?.marks ?? '').length
    ok(g.flat().includes('HERS') && alike(net) && size < 258_000 && g.every((r) => !r[1]), `${n} x ${k} cells, most of them cleared by her, one word typed, closed and opened: her word is there, and what she cleared is (${size} characters, ${g.filter((r) => r[1]).length} rows filled again)`)
  }
  { // in less room: whatever it is, what is newest is there, its stamps counted
    const { ann } = two(base(Array.from({ length: 60 }, () => ['', '', ''])))
    for (let i = 0; i < 60; i++) cell(ann, i, i % 3, `w${i}`)
    const w = [...ann.session.own.kept.values()].find((x: any) => x.k === 'rows' || x.watch.rows) as any, all = J(w.watch.save()).length, bad: string[] = []
    for (let most = 400; most < all + 100; most += 37) { const n = w.watch.save(true, most), size = J(n).length; if (size > most || !n[0].length || (size < most - 200 && size < all)) bad.push(`${most}: ${size}`) }
    ok(all > 2500 && !bad.length, `cells typed one by one, each with a stamp of its own (${all} characters), in less and less room: as many as fit (${bad.slice(0, 4).join(', ')})`)
  }
  for (const way of ['the page', 'the line']) { // what she took out herself stays out, whatever came in between that changed nothing
    const { net, ann, bob, cem } = three(), line = (p: Person): any => page(p).blocks.find((b: any) => b.id === 'L'), all = (): void => { while (net.step(first)); }
    net.leave(cem); act(bob, () => { page(bob).blocks.splice(1, 0, { id: 'L', type: 'p', html: 'Buy bread and milk' }) }); net.settle(first)
    act(ann, () => { line(ann).html = 'Buy bread and apples and milk' }); net.settle(first)
    net.back(cem); all(); pass(100); all()
    act(ann, () => { line(ann).html = 'Buy bread and milk' })
    act(ann, () => { if (way === 'the page') ann.doc.pages = ann.doc.pages.filter((x: any) => x.id !== 'p0'); else page(ann).blocks = page(ann).blocks.filter((b: any) => b.id !== 'L') }); ann.me().store.undo(); ann.session.flush(); soon()
    act(ann, () => { ann.doc.pages.push({ id: 'pn', title: 'new', blocks: [] }) }); await settle(net)
    ok(alike(net) && line(bob).html === 'Buy bread and milk', `words she took out of a line, then ${way} deleted and put back: they stay out (${line(bob).html})`)
  }
  for (const what of ['cell', 'caption']) for (const shut of [false, true]) { // somebody writes over her word, and the page is deleted before they meet
    const { net, ann, bob, cem } = three(), put = (p: Person, v: string): void => { if (what === 'cell') act(p, () => { const t = page(p).blocks.find((b: any) => b.id === 't2'); t.rows = [t.rows[0], [v, '']] }); else act(p, () => { page(p).blocks.find((b: any) => b.id === 'i2').caption = v }) }
    net.leave(cem); act(ann, () => { page(ann).blocks.push({ id: 't2', type: 'table', rows: [['x', 'y'], ['', '']], html: '' }, { id: 'i2', type: 'image', src: '', caption: '' }) }); net.settle(first)
    net.leave(ann); net.leave(bob); put(ann, 'ANN'); for (const w of ['1', '2', '3', 'BOB']) put(bob, w)
    act(cem, () => { cem.doc.pages = cem.doc.pages.filter((x: any) => x.id !== 'p0') }); net.back(ann); net.back(cem); net.settle(first); net.back(bob); net.settle(first)
    const told = ann.told.map((l) => l.mine), notices = [...ann.told], open = notices.filter((l) => l.k && ann.session.lostNow(l)).length; if (shut) { again(ann); net.settle(first) }
    cem.me().store.undo(); cem.session.flush(); soon(); net.settle(first)
    const has = J(page(ann)).includes('ANN')
    if (!shut) { // (and "put mine back" is for a place that is there)
      const l = notices.filter((x) => x.k && ann.session.lostNow(x)); act(ann, () => { ann.session.mendWords(l) }); await settle(net)
      ok(!open && l.length === 1 && net.people.every((p) => J(page(p)).includes('ANN')), `a ${what} of hers: what she is told of can be put back when the page is there again, not before (${J([open, l.length])})`)
    }
    ok(alike(net) && (has || told.includes('ANN') || ann.told.some((l) => l.mine === 'ANN')), `a ${what} of hers written over while the page is deleted${shut ? ', her file closed before it is back' : ''}: it is there, or she is told (${J([has, told])})`)
  }
  for (const saved of [false, true]) { // letters of an earlier window go in when it is their turn, or when the file is saved: by an edit as well, where the page is deleted
    const { net, ann, bob, cem } = three(), line = (p: Person): any => page(p)?.blocks.find((b: any) => b.id === 'L')
    net.leave(cem); act(bob, () => { page(bob).blocks.push({ id: 'L', type: 'p', html: 'line' }) }); net.settle(first); net.leave(ann); net.leave(bob)
    act(ann, () => { line(ann).html = 'line HERS' }); again(ann)
    for (let i = 0; i < 6; i++) { act(bob, () => { page(bob).blocks = page(bob).blocks.filter((b: any) => b.id !== 'L') }); bob.me().store.undo(); bob.session.flush(); soon() }
    act(cem, () => { cem.doc.pages = cem.doc.pages.filter((x: any) => x.id !== 'p0') })
    net.back(ann); net.back(cem); net.settle(first); net.back(bob); while (net.step(first)); if (saved) ann.file(); net.settle(first)
    const gone = net.people.every((p) => !p.doc.pages.some((x: any) => x.id === 'p0'))
    cem.me().store.undo(); cem.session.flush(); soon(); net.settle(first)
    ok(gone && alike(net) && net.people.every((p) => !p.unsent.length && line(p)?.html === 'line HERS'), `letters of an earlier window, ${saved ? 'the file saved' : 'their turn come'} while the page is deleted: all have them (${J(net.people.map((p) => [line(p)?.html, p.unsent[0]]))})`)
  }
  { // what a page that is deleted lacks of hers goes in there by an edit, so all have it when the page is back
    const { net, ann, bob, cem } = three()
    net.leave(ann); cell(ann, 0, 0, 'ANN'); net.leave(bob); act(cem, () => { cem.doc.pages = cem.doc.pages.filter((x: any) => x.id !== 'p0') })
    for (const w of ['1', '2', '3', 'BOB']) cell(bob, 1, 1, w)
    await meet(net); cem.me().store.undo(); cem.session.flush(); soon(); await settle(net)
    ok(alike(net) && net.people.every((p) => !p.unsent.length), `two write in a table while its page is deleted, and it is taken back: the copies are the same, and nothing is there that was not sent (${J(net.people.map((p) => page(p) && grid(p).flat()))})`)
  }
  { // both wrote the same, and Bob changes his without having heard what came after
    const { net, ann, bob, cem } = three()
    net.leave(bob); net.leave(ann); cell(ann, 0, 0, 'yes'); cell(bob, 1, 1, 'x'); cell(bob, 0, 0, 'yes'); await meet(net)
    net.leave(bob); cell(cem, 2, 1, 'CEM'); await settle(net); again(ann); await settle(net)
    for (const [r, c, w] of [[0, 0, 'no'], [1, 0, 'k'], [1, 0, 'kk']] as const) cell(bob, r, c, w)
    await meet(net)
    ok(alike(net) && grid(ann)[0][0] === 'no' && !ann.told.length, `both typed "yes", her file is opened again, he makes it a "no" away: it stands, and she is told nothing (${J([grid(ann)[0][0], ann.told.map((l) => l.mine)])})`)
  }
  for (const seen of [true, false]) {
    const { net, ann, bob } = two()
    if (!seen) net.leave(bob)
    cell(ann, 0, 0, 'ANN'); if (seen) { await settle(net); cell(bob, 2, 1, 'x'); await settle(net) }
    again(ann, earlier(ann.file())); await settle(net); cell(bob, seen ? 0 : 1, seen ? 0 : 1, 'BOB'); await meet(net)
    const g = grid(ann).flat(), told = ann.told.map((l) => String(l.mine))
    ok(alike(net) && g.includes('BOB') && (seen ? !told.length : g.includes('ANN')), `a file saved before its note said so, ${seen ? 'and he had seen hers' : 'and he had not: hers is there'} (${J([g, told])})`)
  }
}
await door('closed and opened again while away', async ({ net, ann, bob }) => {
  net.leave(ann); cell(ann, 0, 0, 'ANN'); cell(bob, 1, 1, 'BOB'); reopen(ann, ann.file()); cell(ann, 2, 0, 'LATER')
})
await door('an older file of her own is opened, twice', async ({ net, ann, bob }) => {
  net.leave(ann); cell(ann, 0, 0, 'ANN'); const old = ann.file(); cell(ann, 2, 0, 'LATER')
  const again = new Person(net, 'Ann', old); again.away = true; net.people.push(again)
  cell(bob, 1, 1, 'BOB'); net.back(ann); await settle(net); net.back(again); await settle(net)
  reopen(again, old); again.session.hello(); await settle(net)
})
await door('the same file open twice, typing in both', async ({ net, ann, bob }) => {
  cell(ann, 0, 1, 'seen'); await settle(net); net.leave(ann)
  const f = ann.file(), second = new Person(net, 'Ann', f); second.away = true; net.people.push(second)
  cell(ann, 0, 0, 'ANN'); cell(second, 2, 0, 'LATER'); cell(bob, 1, 1, 'BOB')
})
await door('a copy recovered after a crash', async ({ net, ann, bob }) => {
  net.leave(ann); cell(ann, 0, 0, 'ANN'); const kept = ann.file(); cell(ann, 0, 0, 'ANN 2'); cell(ann, 0, 0, 'ANN')
  cell(bob, 1, 1, 'BOB'); net.leave(bob); reopen(ann, kept); cell(ann, 2, 0, 'LATER')
})
await door('an earlier version is put back while away, and she types on', async ({ net, ann, bob }) => {
  recordRevision(ann.doc); net.leave(ann); cell(ann, 2, 1, 'gone with the version')
  ok(restoreVersion(ann.store, J(restoredDoc(ann.doc, 0))), '(the version is back)'); ann.session.flush(); soon()
  cell(ann, 0, 0, 'ANN'); cell(ann, 2, 0, 'LATER'); cell(bob, 1, 1, 'BOB')
})
await door('sharing stopped and started, with a close in between', async ({ net, ann, bob }) => {
  ann.file() // (going live writes a copy)
  cell(ann, 0, 0, 'ANN'); net.leave(ann); stopSharing(ann.session, ann.store)
  cell(ann, 2, 0, 'LATER'); const f = ann.file(); reopen(ann, f); ann.doc.collab.on = true
  cell(bob, 1, 1, 'BOB')
})
await door('typed away, sharing stopped, saved, opened, and shared again; and he wrote more often', async ({ net, ann, bob }) => {
  ann.file(); net.leave(ann); cell(ann, 0, 0, 'ANN'); cell(ann, 2, 0, 'LATER'); stopSharing(ann.session, ann.store)
  reopen(ann, ann.file()); ann.doc.collab.on = true
  for (const w of ['q', 'r', 's', 't', 'BOB']) cell(bob, 1, 1, w)
})
await door('access reset just after she typed', async ({ net, ann, bob }) => {
  net.leave(ann); cell(ann, 0, 0, 'ANN'); cell(bob, 1, 1, 'BOB'); net.leave(bob)
  const room = ann.doc.collab.room
  await rotateKeys(ann.session, ann.store).catch(() => {})
  soon(); pass(1000)
  ok(ann.doc.collab.room !== room, '(it is another room)')
  ok(!ann.file().collab.own, 'the file saved then has no note')
  cell(ann, 2, 0, 'LATER'); reopen(ann, ann.file())
  bob.doc.collab = { ...ann.doc.collab, sync: undefined } // he has the new file's keys
}, false, KEYS)
ok(!errors.length, `nothing went wrong inside${errors.length ? `: ${errors[0]}` : ''}`)
void net0!
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
