#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY WROTE IN A DECK STANDS, OR THEY ARE TOLD, with two to four people at random, and it comes to rest.
//
//   node --no-warnings scripts/test-slides-ownwords.ts [--lives N] [--from N] [--people N] [--parts | --alone] [--earlier] [--loud] [--count]
//
// As test-ownwords.ts does for a space: text boxes, tables, charts, code, speaker notes, remarks, the title, alt texts and the names
// of slides. Everybody writes, deletes, moves and takes back, is away for a while, closes the file and opens it again, here or in
// another browser; then all are there. The record (lib/people.ts) says of every word, and of every sign typed by itself, who wrote it
// and who took it out having seen it. A word that is gone otherwise, and whose writer was not told, is a loss.
// OLD_SLIDES=<root of a checkout of an earlier release>: Bob has that one.
// --count: only how many words go so, by the place they stood in; it is never red.
import { browsers, earlier, errors, find, lots, Net, pass, Person, read, Record, SIGNS, soon, swap, words, wordsIn } from './lib/own-deck.ts'
const { isGone } = await import('../slides/src/ownplaces.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const arg = (n: string, d: number): number => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : d }
const LIVES = arg('--lives', 300), FROM = arg('--from', 1), PEOPLE = arg('--people', 0), LOUD = process.argv.includes('--loud'), COUNT = process.argv.includes('--count')
const PARTS = process.argv.includes('--parts'), EARLIER = process.argv.includes('--earlier'), ALONE = process.argv.includes('--alone')
const noted = (f: any): any => (EARLIER ? earlier(f) : f)
console.warn = () => {}
browsers()
const J = JSON.stringify

/** a text everybody types in, each behind a sign of their own that no other has (test-ownwords.ts) */
const marks = (n: number): string => [0, 1, 2, 3].map((i) => String.fromCharCode(0x4e00 + n * 4 + i)).join(' ') + ' '
const cells = (r: string[][]): any[] => r.map((l) => ({ cells: l.map((html) => ({ html })) }))
const TABLES = [[['a', 'b', 'c'], ['1', '2', '3'], ['4', '5', '6']], [['Name', 'Day', ''], ['', '', ''], ['Ben', '', ''], ['', '', '']], [['', '']], [['x', 'x'], ['x', 'x'], ['x', 'x']], [['long '.repeat(40), 'b'], ['1', 'text '.repeat(30)], ['', '']]]
const box = (id: string, type: string, o: object): any => ({ id, type, x: 100, y: 100, w: 400, h: 80, rotation: 0, opacity: 1, ...o })
const slide = (id: string, notes: string, elements: any[], o = {}): any => ({ id, background: '#fff', transition: 'fade', notes, elements, ...o })
const text = (id: string, html: string): any => box(id, 'text', { html, fontSize: 20, fontFamily: 'x', color: '#000', align: 'left', valign: 'top' })
const base = (k: number): any => ({
  format: 'bento/slides', version: 1, docId: `deck-${k}`, title: 'Deck', size: { width: 1280, height: 720 }, theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'x' },
  collab: { room: 'wss://none.test/d/r', key: 'k', on: true, v: 2 },
  slides: [
    slide('s1', 'say', [text('b1', marks(0)), box('tb', 'table', { columns: TABLES[k % TABLES.length][0].map(() => ({ w: 1 })), rows: cells(TABLES[k % TABLES.length]), header: true, style: {} }), box('ch', 'chart', { option: { series: [{ type: 'bar', name: 'first', data: [1, 2] }] } }), box('cd', 'code', { content: 'let a', language: 'js' }), box('im', 'image', { src: '', alt: 'alt' })], { comments: [{ id: 'c1', author: 'x', at: 't', text: 'hm' }] }),
    slide('s2', '', [text('b2', marks(1))]), slide('s3', 'last', [text('b3', marks(2))]),
  ],
})
const KIND: { [k: string]: string } = { b: 'a text box', L: 'a text box', tb: 'a table', ch: 'a chart', cd: 'code', im: 'an alt text', deck: 'the title' }

/** `calm`: everybody hears everything after each act. Then nothing can go, nobody undoes what somebody just did, and there is
 *  nothing to tell anybody. */
export function life(seed: number, people = 2 + (seed % 3), calm = false): { lost: string[]; put: number; wrong: string[]; again: number; split: number; told: number; notes: number; idle: number; needless: number; back: number; words: number; story: string[]; edits: number; frames: number } {
  let s = (seed * 7919 + 11) & 0x7fffffff, next = 0, ids = 0
  const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }, pick = <T>(l: T[]): T => l[rnd(l.length)]
  const alone = ALONE || (!PARTS && !(seed & 2)), S = alone ? '' : ' ', one = words(alone, rnd), signs = SIGNS.slice(), story: string[] = [], rec = new Record(), net = new Net(), kind = new Map<string, string>()
  const word = (of?: string, longer?: boolean): string => { next++; return one(of, longer) }
  /** `was` with a sign typed at its end or its start, or a word */
  const on = (was: string): string => { if (!signs.length || rnd(5)) return `${was}${S}${word()}`; next++; const c = signs.splice(rnd(signs.length), 1)[0]; return rnd(2) ? `${was}${c}` : `${c}${was}` }
  lots(seed)
  net.relay = !!(seed & 1)
  const first = base(seed)
  net.people = Array.from({ length: people }, (_, i) => new Person(net, ['Ada', 'Bob', 'Cem', 'Dee'][i], first, i === 1))
  net.settle(rnd)
  const act = (p: Person): void => {
    const st = p.me().store, d = p.doc, k = rnd(100), before = wordsIn(d), id = (c: string): string => `${c}${p.name}${++ids}`, undo = k >= 86
    let what = '', where = ''
    const go = (i: number): any => { st.goTo(i); return d.slides[i] }, step = (f: () => void, ev = 'doc'): void => st.commit(f, ev)
    const all = (type: string): Array<[number, any]> => d.slides.flatMap((x: any, i: number) => x.elements.filter((e: any) => e.type === type).map((e: any) => [i, e]))
    const [ti, t] = all('table')[0] ?? [-1, null], sl = pick(d.slides as any[]), si = d.slides.indexOf(sl)
    if (k >= 34) p.session.flush()
    const flush = (): void => { p.session.flush(); if (calm) { net.hear(rnd); soon() } else for (let i = rnd(6); i > 0; i--) net.step(rnd) }
    const box = !undo && k < 86 && rnd(5) === 0 ? pick(all('text')) : undefined
    if (box) {
      const [i, b] = box, j = rnd(9), own = alone || rnd(2) ? undefined : find(b.html).find((x) => rec.wrote(x, p.name) && x.length > 1), w = j < 7 ? word(own, true) : ''
      go(i); where = 'a text box'
      if (j < 5 && own && w.includes(own)) { step(() => { b.html = swap(b.html, own, w) }); rec.grown.set(w, { was: own, line: b.id }); what = `makes ${own} ${w} in ${b.id}` }
      else if (j < 5) { step(() => { const n = ([...b.html.matchAll(/[\u4e00-\u9fff]/g)][net.people.indexOf(p)]?.index ?? -1) + 1; b.html = `${b.html.slice(0, n)}${w}${S}${b.html.slice(n)}` }); what = `types ${w} in ${b.id}` }
      else if (j < 7) { step(() => { d.slides[i].elements.push(text(id('L'), `${w}${S}${marks(++ids)}`)) }); what = `a text box ${w} on ${d.slides[i].id}` }
      else {
        p.session.flush()
        if (j === 7 && d.slides.length > 1) { step(() => { d.slides.splice(i, 1) }, 'slides'); what = `deletes the slide of ${b.id}, and takes it back` } else { step(() => { d.slides[i].elements = d.slides[i].elements.filter((e: any) => e !== b) }); what = `deletes ${b.id}, and takes it back` }
        flush(); p.me().store.undo()
      }
    }
    else if (k < 45 && t) {
      go(ti); where = 'a table'
      const rows = J(t.rows), g = JSON.parse(rows), r = rnd(g.length), c = rnd(g[0].cells.length), old = g[r].cells[c].html, was = alone || rnd(2) ? undefined : find(old).find((x) => x.length > 1)
      if (k < 30) { const w = was ? word(was) : ''; g[r].cells[c].html = rnd(5) === 0 ? '' : was ? swap(old, was, w) : rnd(3) ? word() : on(old); what = `cell ${r},${c}: ${J(old).slice(0, 20)} is ${J(g[r].cells[c].html).slice(0, 30)}` }
      else if (k < 36) { const at = rnd(g.length + 1), l = g[0].cells.map(() => ({ html: '' })); if (rnd(3)) l[rnd(l.length)].html = word(); g.splice(at, 0, { cells: l }); what = `puts in a row at ${at} ${J(l.map((x: any) => x.html))}` }
      else if (k < 38 && g.length > 1) { what = `deletes row ${r}`; g.splice(r, 1) }
      else if (k < 41) { for (const l of g) l.cells.splice(c, 0, { html: '' }); what = `puts in a column at ${c}` }
      else if (k < 42 && g[0].cells.length > 1) { for (const l of g) l.cells.splice(c, 1); what = `deletes column ${c}` }
      else { const [l] = g.splice(r, 1), at = rnd(g.length + 1); g.splice(at, 0, l); what = `moves row ${r} to ${at}` }
      step(() => { t.rows = g; t.columns = g[0].cells.map((_: any, i: number) => t.columns[i] ?? { w: 1 }) })
    }
    else if (k < 54) { go(si); where = 'speaker notes'; const v = rnd(6) === 0 ? '' : rnd(3) ? on(sl.notes) : word(); step(() => { sl.notes = v }); what = `the notes of ${sl.id} are ${J(v).slice(0, 40)}` }
    else if (k < 57) { where = 'the title'; const v = rnd(3) ? on(d.title) : word(); step(() => { d.title = v }); what = `the title is ${J(v).slice(0, 40)}` }
    else if (k < 61) { go(si); where = 'a remark'; const w = word(); step(() => { sl.comments = [...(sl.comments ?? []), { id: id('r'), author: p.name, at: 't', text: w }] }); what = `remarks ${w} on ${sl.id}` }
    else if (k < 66) {
      go(si); where = 'a remark'; const c = pick(sl.comments ?? []) as any, j = rnd(6), w = j < 3 ? word() : ''
      if (c) { step(() => { sl.comments = j === 5 ? sl.comments.filter((x: any) => x !== c) : sl.comments.map((x: any) => (x !== c ? x : j < 3 ? { ...x, replies: [...(x.replies ?? []), { id: id('r'), author: p.name, at: 't', text: w }] } : { ...x, resolved: !x.resolved })); if (!sl.comments.length) delete sl.comments }); what = `${j === 5 ? 'deletes' : j < 3 ? `replies ${w} to` : 'ticks'} remark ${c.id}` }
    }
    else if (k < 70) { const [i, c] = all('chart')[0] ?? []; if (c) { go(i!); where = 'a chart'; const o = JSON.parse(J(c.option)), w = word(); if (rnd(2)) o.series[0].name = w; else o.series.push({ type: 'bar', name: w, data: [rnd(9)] }); step(() => { c.option = o }); what = `a series of the chart is ${w}` } }
    else if (k < 73) { const [i, c] = all('code')[0] ?? []; if (c) { go(i!); where = 'code'; const v = on(c.content); step(() => { c.content = v }); what = `the code is ${J(v)}` } }
    else if (k < 75) { const [i, m] = all('image')[0] ?? []; if (m) { go(i!); where = 'an alt text'; const w = word(); step(() => { m.alt = w }); what = `the alt text is ${w}` } }
    else if (k < 77) { where = 'the name of a slide'; const w = word(); step(() => { sl.name = w }); what = `${sl.id} is called ${w}` }
    else if (k < 80) { const [i, e] = pick(d.slides.flatMap((x: any, i: number) => x.elements.map((e: any) => [i, e])) as Array<[number, any]>) ?? []; if (e) { go(i!); step(() => { d.slides[i!].elements = d.slides[i!].elements.filter((x: any) => x !== e) }); what = `deletes ${e.id}` } }
    else if (k < 82 && d.slides.length > 1) { step(() => { d.slides.splice(si, 1) }, 'slides'); what = `deletes the slide ${sl.id}` }
    else if (k < 84) { const at = rnd(d.slides.length); step(() => { d.slides.splice(si, 1); d.slides.splice(at, 0, sl) }, 'slides'); what = `moves the slide ${sl.id} to ${at}` }
    else if (k < 86) { const e = pick(sl.elements as any[]); if (e) { go(si); step(() => { e.x += 10 }); what = `moves ${e.id}` } }
    else if (k < 97) { const n = 1 + rnd(2); for (let i = 0; i < n; i++) st.undo(); what = `takes back ${n}` }
    else { st.redo(); what = 'does it again' }
    // the session sends after 90 ms: what is typed one after the other may go together
    if (k >= 34 || box || rnd(4)) p.session.flush()
    soon()
    rec.after(p, before, undo, what)
    for (const w of wordsIn(p.doc).keys()) if (!before.has(w) && !kind.has(w)) kind.set(w, where)
    story.push(`${p.name}${p.away ? ' (away)' : ''} ${what}`)
  }
  const n = 14 + rnd(26), wrongly: string[] = []
  for (let i = 0; i < n; i++) {
    const p = pick(net.people), k = rnd(100)
    if (calm) {
      if (k < 80) {
        act(p); p.session.flush(); soon()
        const did = p.body()
        net.hear(rnd)
        if (did !== p.body()) wrongly.push(`somebody undid what was just done: ${story.at(-1)}`)
      } else if (k < 88 && p.doc.slides.length > 1) {
        const st = p.me().store, sl = pick(p.doc.slides as any[])
        st.commit(() => { p.doc.slides = p.doc.slides.filter((x: any) => x !== sl) }, 'slides'); p.session.flush(); net.hear(rnd); soon()
        if (p.doc.slides.some((x: any) => x.id === sl.id)) wrongly.push('somebody put back a slide that was just deleted')
        p.me(); st.undo(); p.session.flush(); soon(); story.push(`${p.name} deletes the slide ${sl.id}, and takes it back`)
      } else { const f = noted(p.file()), moved = k > 97; p.close(); if (moved) p.kept = new Map(); p.open(f); p.me().session.hello(); net.live(25_000, rnd, 0); story.push(`== ${p.name} closes the file and opens it${moved ? ' in another browser' : ''}`) }
      net.hear(rnd)
    }
    else if (k < 62) act(p)
    else if (k < 70) { if (p.away) { net.back(p); story.push(`== ${p.name} is back`) } else { net.leave(p); story.push(`== ${p.name} is away`) } }
    else if (k < 75) { const f = noted(p.file()), was = p.away, moved = i % 3 === 0; p.close(); if (moved) p.kept = new Map(); p.open(f); if (!was) { net.live(3000, rnd); p.me().session.hello() } story.push(`== ${p.name} closes the file and opens it${moved ? ' in another browser' : ''}`) }
    else for (let j = rnd(12); j > 0; j--) net.step(rnd)
    if (!calm) net.live(1000 * (1 + rnd(4)), rnd)
  }
  for (const p of net.people) if (p.away) net.back(p)
  const sent = net.edits, frames = net.settle(rnd), wrong = [...rec.wrong, ...wrongly], notes = net.people.reduce((n, p) => n + p.told.length, 0)
  if (frames < 0) wrong.push('it does not come to rest')
  if (new Set(net.people.map((p) => p.body())).size > 1) wrong.push('the copies differ')
  if (errors.length) wrong.push(`inside: ${errors.splice(0)[0]}`)
  for (const x of net.people) if (x.unsent.length) wrong.push(`unsent: ${x.unsent[0]}`)
  // (what is told of a box or a slide goes from the page when that is back)
  for (const x of net.people) x.told = x.told.filter((l) => !l.gone || isGone(x.doc, l))
  const end = rec.end(net.people), doc = net.people[0].nodes()
  // a word that went with its box or slide, or by itself
  const lost = end.lost.map((x) => { const w = x.slice(0, x.lastIndexOf(' of ')), h = rec.home.get(w)!; return `${kind.get(w) || KIND[h] || h}${doc.has(h) ? '' : ', deleted with it'}: ${x}` })
  if (lost.length) wrong.push(`lost, and nobody told: ${lost.join('; ')}`)
  if (end.twice.length) wrong.push(`there twice: ${end.twice.join(', ')}`)
  // "you had written": only to whoever wrote it, and in the browser they wrote it in
  for (const x of net.people) for (const l of x.told) if (l.k && !l.other) { const w = read(l.mine); if (w.length && !w.some((y) => rec.wrote(y, x.name) && rec.place.get(y) === l.in)) wrong.push(`${x.name} is told that they wrote ${w}`) }
  // then one who was told puts theirs back (the notice's button), and that stands for everybody
  const p = net.people.find((x) => x.told.some((l) => l.k && x.session.lostNow(l)))
  if (p) {
    const open = p.told.filter((l) => { const w = read(l.mine), there = l.k ? read(p.session.lostNow(l)?.says) : w; return w.length && !w.every((x) => there.includes(x)) }), latest = [...new Map(open.map((l) => [`${l.node} ${l.k} ${l.part}`, l])).values()], count = net.people.map((x) => x.told.length)
    let back: any[] = []
    p.me().store.commit(() => { back = p.session.mendWords(latest) }); p.session.flush(); soon()
    if (net.settle(rnd) < 0) wrong.push('put back, it does not come to rest')
    const now = wordsIn(net.people[0].doc), gone = back.flatMap((l) => read(l.mine)).filter((w) => !now.has(w) && !rec.takenOut(w, p.name))
    if (gone.length) wrong.push(`put back, and not there: ${gone}`)
    if (new Set(net.people.map((x) => x.body())).size > 1) wrong.push('put back, and the copies differ')
    if (net.people.some((x, i) => x.told.length > count[i] && x === p)) wrong.push('put back, and told again')
    if (errors.length) wrong.push(`inside: ${errors.splice(0)[0]}`)
  }
  if (LOUD) for (const x of net.people) story.push(`   ${x.name} is told ${J(x.told.map((l) => [l.mine, l.theirs]))}`)
  story.push(J(net.people[0].doc.slides))
  return { lost, wrong, again: end.again.length, split: end.split.length, put: p ? 1 : 0, told: end.told, notes, idle: end.idle, needless: end.needless, back: end.back, words: next, story, edits: net.edits - sent, frames }
}

/** People who type at the same time, each into cells of their own, and put a row in: every letter is there. */
export function typing(seed: number, people: number, relay = true): string[] {
  let s = (seed * 7919 + 11) & 0x7fffffff
  const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }, net = new Net()
  lots(seed)
  net.relay = relay
  const first = base(0), names = ['Ann', 'Bob', 'Cem', 'Dee'], home = [['a', 'f'], ['b', 'g'], ['c', 'h'], ['d', 'e']]
  Object.assign(first.slides[0].elements[1], { columns: [1, 2, 3, 4].map(() => ({ w: 1 })), rows: cells([['T1', 'T2', 'T3', 'T4'], ['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h']]) })
  net.people = Array.from({ length: people }, (_, i) => new Person(net, names[i], first))
  net.settle(rnd)
  const typed = net.people.map(() => ['', '']), row = net.people.map(() => ''), table = (p: Person): any => p.doc.slides[0].elements.find((e: any) => e.id === 'tb')
  for (let n = 0; n < 40 * people; n++) {
    const i = rnd(people), p = net.people[i].me(), k = rnd(6)
    if (k < 2) { for (let j = rnd(4); j >= 0; j--) net.step(rnd); continue }
    const g = JSON.parse(J(table(p).rows))
    if (k === 2 && !row[i]) { row[i] = `R${i}w`; g.splice(1 + rnd(g.length), 0, ...cells([[row[i], '', '', '']])) } else {
      const q = rnd(2), c = String.fromCharCode(65 + rnd(26)), at = g.flatMap((l: any) => l.cells).find((x: any) => x.html.startsWith(home[i][q]))
      if (!at) return [`${p.name}'s cell is gone`]
      at.html += c; typed[i][q] += c
    }
    p.store.commit(() => { table(p).rows = g })
    if (rnd(3)) p.session.flush()
    soon()
  }
  if (net.settle(rnd) < 0) return ['it does not come to rest']
  const all: string[] = table(net.people[0]).rows.flatMap((r: any) => r.cells.map((c: any) => c.html))
  const told = (p: Person, w: string): boolean => !relay && p.told.some((l) => String(l.mine).includes(w) || w.startsWith(String(l.mine)))
  return [...(new Set(net.people.map((p) => p.body())).size > 1 ? ['the copies differ'] : []), ...net.people.flatMap((p, i) => [
    ...home[i].flatMap((h, q) => (all.filter((v) => v === h + typed[i][q]).length === 1 || told(p, h + typed[i][q]) ? [] : [`${p.name} typed ${h + typed[i][q]}: ${all.filter((v) => v.startsWith(h))}`])),
    ...(row[i] && all.filter((v) => v === row[i]).length !== 1 && !told(p, row[i]) ? [`${p.name}'s row`] : []), ...(relay && p.told.length ? [`${p.name} is told ${J(p.told[0])}`] : [])])]
}

/** Few values, so that people write the same, and what stood there before. Then, when all have heard all, one write after the other:
 *  each stands, and nobody is told of anything. */
export function few(seed: number): string {
  let s = (seed * 7919 + 11) & 0x7fffffff
  const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }, net = new Net()
  lots(seed)
  net.relay = !!(seed & 2)
  const first = base(0), values = ['', 'a', 'x', 'y']
  const l = net.people = ['Ann', 'Bob', 'Cem'].slice(0, 2 + (seed & 1)).map((x) => new Person(net, x, first))
  net.settle(rnd)
  const el = (p: Person, id: string): any => p.doc.slides[0].elements.find((e: any) => e.id === id), told = (): number => l.reduce((n, p) => n + p.told.length, 0)
  const put = (p: Person, k: number, v: string | null): void => {
    p.me().store.commit(() => {
      if (k === 1) p.doc.slides[0].notes = v; else if (k === 2) el(p, 'im').alt = v
      else { const r = JSON.parse(J(el(p, 'tb').rows)); if (v === null) r.push(...cells([r[0].cells.map((_: any, i: number) => (i ? String(rnd(99)) : 'n'))])); else r[0].cells[0].html = v; el(p, 'tb').rows = r }
    })
    p.session.flush(); soon()
  }
  const says = (p: Person, k: number): string => (k === 1 ? p.doc.slides[0].notes : k === 2 ? el(p, 'im').alt : el(p, 'tb').rows[0].cells[0].html) ?? ''
  for (let i = 0; i < 24; i++) {
    const p = l[rnd(l.length)], k = rnd(20)
    if (k < 9) put(p, rnd(3), values[rnd(4)])
    else if (k < 13) { if (k < 12) p.me().store.undo(); else p.me().store.redo(); p.session.flush(); soon() }
    else if (k < 14) put(p, 0, null)
    else if (k < 15) { const f = p.file(); p.close(); p.open(f); if (!p.away) { pass(60_000); p.me().session.hello() } }
    else if (k < 16) { if (p.away) net.back(p); else net.leave(p) }
    else for (let j = rnd(8); j; j--) net.step(rnd)
  }
  for (const p of l) if (p.away) net.back(p)
  const alike = (): boolean => net.settle(rnd) >= 0 && new Set(l.map((p) => p.body())).size === 1
  if (!alike()) return 'the copies differ, or it does not come to rest'
  for (let i = 0; i < 6; i++) {
    const p = l[rnd(l.length)], k = rnd(3), v = values[rnd(4)], n = told()
    put(p, k, v)
    if (!alike() || says(l[0], k) !== v) return `${p.name} wrote ${J(v)}, and there is ${J(says(l[0], k))}`
    if (told() !== n) return 'told of something, though nobody wrote at the same time'
  }
  return ''
}

if (process.argv[1]?.endsWith('test-slides-ownwords.ts')) {
  /** what a page left to be done later is done, and that life is let go of */
  const rest = (): Promise<void> => new Promise((f) => setImmediate(f))
  for (const n of [2, 3, 4]) {
    const N = Math.min(60, Math.max(20, LIVES / 10)), wrong = Array.from({ length: N }, (_, i) => typing(FROM + i, n, !(i & 1)).map((w) => `${FROM + i}: ${w}`)).flat()
    ok(COUNT || !wrong.length, `${n} people type at once in one table, ${N} times: every letter and every row is there once, and with one order for all nobody is told anything (${wrong.length} not)${wrong.slice(0, 4).map((w) => `\n      ${w}`).join('')}`)
  }
  {
    const l: string[] = []
    for (let n = FROM; n < FROM + LIVES; n++) { const w = few(n); if (w) l.push(`${n}: ${w}`); await rest() }
    ok(COUNT || l.length <= 1 + LIVES / 80, `${LIVES} times few values, the same by several people: then what one writes after the other stands, and nobody is told (${l.length} not, seldom)${l.slice(0, LOUD ? 9 : 3).map((w) => `\n      ${w}`).join('')}`)
  }
  {
    const undone: string[] = [], told: number[] = [], lost: string[] = [], other: string[] = [], N = LIVES
    let opened = 0
    for (let i = 0; i < N; i++) {
      const n = FROM + i, r = life(n, PEOPLE || undefined, true)
      await rest()
      opened += r.story.filter((x) => x.startsWith('==')).length
      if (r.notes) told.push(n)
      for (const w of r.wrong) (/^somebody/.test(w) ? undone : /^(lost|the copies|it does not|inside|put back)/.test(w) ? lost : other).push(`${n}: ${w}`)
    }
    const some = (l: Array<string | number>): string => l.slice(0, LOUD ? 20 : 3).map((w) => `\n      ${w}`).join('')
    ok(!undone.length, `${N} lives in which everybody hears everything after each act, with ${opened} files opened again, and slides, boxes and rows deleted and put back: nobody undoes what somebody just did (${undone.length})${some(undone)}`)
    ok(!told.length, `…nobody is told of anything (${told.length} lives)${some(told)}`)
    ok(!lost.length, `…nothing is missing, and the copies are the same (${lost.length})${some(lost)}`)
    ok(other.length <= 1 + N / 300, `…an undo past a slide that was put back takes letters out, or doubles them, seldom (${other.length})${some(other)}`)
  }
  const bad: string[] = [], kinds = new Map<string, number>(), places = new Map<string, number>(), plus = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1) }
  let again = 0, split = 0, put = 0, told = 0, idle = 0, needless = 0, back = 0, words = 0, most = 0, lossy = 0
  for (let i = 0; i < LIVES; i++) {
    await rest()
    let r
    try { r = life(FROM + i, PEOPLE || undefined) } catch (e) { r = { lost: [], put: 0, again: 0, split: 0, wrong: [`throws ${String(LOUD ? (e as Error).stack : e).slice(0, 600)}`], told: 0, notes: 0, idle: 0, needless: 0, back: 0, words: 0, story: [], edits: 0, frames: 0 } }
    again += r.again; split += r.split; put += r.put; told += r.told; idle += r.idle; needless += r.needless; back += r.back; words += r.words; most = Math.max(most, r.edits); lossy += r.lost.length ? 1 : 0
    for (const x of r.lost) plus(places, x.slice(0, x.indexOf(': ')))
    for (const w of r.wrong) plus(kinds, w.replace(/:.*|⟨.*/, ''))
    if (r.wrong.length) bad.push(`life ${FROM + i}: ${r.wrong.join('; ')}${LOUD ? `\n      ${r.story.join('\n      ')}` : ''}`)
  }
  const sum = [...places.values()].reduce((a, b) => a + b, 0)
  ok(words > LIVES * 4, `${LIVES} lives, ${words} words and signs written`)
  if (COUNT) console.log(`\n  words gone, and nobody told: ${sum} of ${words}, in ${lossy} of ${LIVES} lives\n${[...places].sort((a, b) => b[1] - a[1]).map(([k, n]) => `    ${String(n).padStart(6)}  ${k}`).join('\n')}\n`)
  ok(COUNT || !bad.length, `every word is there once, was taken out by somebody who had seen it, or its writer was told (${told} told; ${bad.length} lives not: ${J([...kinds])})${COUNT && !LOUD ? '' : bad.slice(0, LOUD ? 3 : 6).map((b) => `\n      ${b.slice(0, LOUD ? 9000 : 300)}`).join('')}`)
  ok(COUNT || again <= 2 + LIVES / 300, `an undo that brings a word back while somebody writes in the same place: it may go without a word, seldom (${again})`)
  ok(COUNT || split <= 2 + LIVES / 300, `every letter is there, but the word is in two places, or at another with no space between, seldom (${split})`)
  ok(idle <= told / 10, `few are told of a word that is there after all (${idle} of ${told})`)
  ok(COUNT || needless <= 3 + told / 3, `some are told of a word that somebody took out who had it before them: of what was deleted seconds after it was written (${needless} of ${told})`)
  ok(COUNT || back <= 4 + LIVES / 20, `what somebody took out who had it before them is there again though nobody took that back: seldom, where edits cross (${back})`)
  ok(COUNT || put > LIVES / 8, `in ${put} of them somebody who was told puts theirs back, and it stands for all`)
  ok(most <= 60, `it comes to rest: at most ${most} edits after everybody's last act`)
  console.log(`\n${checks - failures}/${checks} checks passed`)
  process.exit(failures ? 1 : 0)
}
