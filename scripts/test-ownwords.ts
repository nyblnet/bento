#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY WROTE STANDS, OR THEY ARE TOLD, with two to four people at random, and it comes to rest.
//
//   node --no-warnings scripts/test-ownwords.ts [--lives N] [--from N] [--people N] [--parts | --alone] [--earlier] [--loud]
//
// Tables, properties, titles, remarks, other names, templates, notes: values that travel whole. Everybody writes, deletes,
// moves and takes back, is away for a while, closes the file and opens it again; then all are there. The record in
// lib/own-people.ts says of every word who wrote it and who took it out having seen it. A word that is gone otherwise, and
// whose writer was not told, is a loss (kernel/src/ownwords.ts, gridwords.ts; spaces/src/ownplaces.ts).
import { browsers, earlier, errors, find, lots, Net, Person, Record, soon, swap, words, wordsIn, pass } from './lib/own-people.ts'
const { tableOf, writeTable } = await import('../spaces/src/model.ts') as any
const { fieldByKey, propHtml } = await import('../spaces/src/fields.ts') as any
const { putTemplate, makeTemplate, removeTemplate } = await import('../spaces/src/templates.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const arg = (n: string, d: number): number => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : d }
const LIVES = arg('--lives', 300), FROM = arg('--from', 1), PEOPLE = arg('--people', 0), LOUD = process.argv.includes('--loud')
/** `EARLIER`: every file opened again has a note that does not say what others had seen (own-people.ts).
 *  Only words that are a part of others, or only such as are not; else half of the lives have the one, half the other */
const PARTS = process.argv.includes('--parts'), EARLIER = process.argv.includes('--earlier'), ALONE = process.argv.includes('--alone')
const noted = (f: any): any => (EARLIER ? earlier(f) : f)
console.warn = () => {}
browsers()
const J = JSON.stringify

/** A line everybody types in, each behind a sign of their own that no other line has: an undo compares texts, and two that are
 *  alike in many places can be compared in many ways. */
const signs = (n: number): string => [0, 1, 2, 3].map((i) => String.fromCharCode(0x4e00 + n * 4 + i)).join(' ') + ' '
/** Tables as people have them: full, with empty cells, an empty row at the end, one row, long texts. */
const TABLES = [[['a', 'b', 'c'], ['1', '2', '3'], ['4', '5', '6']], [['Name', 'Day', ''], ['', '', ''], ['Ben', '', ''], ['', '', '']], [['', '']], [['x', 'x'], ['x', 'x'], ['x', 'x']], [['long '.repeat(40), 'b'], ['1', 'text '.repeat(30)], ['', '']]]
const base = (k: number): any => ({
  format: 'bento/spaces', version: 1, docId: `own-${k}`, title: 'Space', home: 'p0', theme: {}, collab: { room: 'wss://none.test/d/r', key: 'k', on: true, v: 2 },
  footnotes: { n1: 'note' }, templates: [], pages: [
    { id: 'p0', title: 'Page', aliases: ['One'], blocks: [{ id: 'pr', type: 'prop', key: 'project', value: 'plan', html: 'Project: plan' }, { id: 'b1', type: 'p', html: signs(0), comments: [{ id: 'c1', author: 'x', at: 't', text: 'hm' }] },
      { id: 'tb', type: 'table', rows: TABLES[k % TABLES.length], html: 't' }, { id: 'im', type: 'image', src: '', caption: 'cap' }] },
    { id: 'p1', title: 'Other', blocks: [{ id: 'q', type: 'p', html: '<a href="#p/p0">Page</a>' }] }],
})

/** `calm`: everybody hears everything after each act. Then nothing can go, nobody undoes what somebody just did, and there is
 *  nothing to tell anybody. `pages`: pages and blocks are deleted and put back all the time. `windows`: one person opens the file more
 *  often than it keeps names. */
export function life(seed: number, people = 2 + (seed % 3), calm = false, way: 'pages' | 'windows' | '' = ''): { put: number; wrong: string[]; again: number; split: number; told: number; notes: number; idle: number; needless: number; back: number; words: number; story: string[]; edits: number; frames: number } {
  let s = (seed * 7919 + 11) & 0x7fffffff, next = 0, ids = 0
  const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }
  const pick = <T>(l: T[]): T => l[rnd(l.length)], alone = ALONE || (!PARTS && !(seed & 2)), S = alone ? '' : ' ', one = words(alone, rnd), word = (of?: string, longer?: boolean): string => { next++; return one(of, longer) }, story: string[] = [], rec = new Record(), net = new Net()
  lots(seed)
  net.relay = !!(seed & 1)
  const first = base(seed)
  net.people = Array.from({ length: people }, (_, i) => new Person(net, ['Ada', 'Bob', 'Cem', 'Dee'][i], first))
  net.settle(rnd)
  const act = (p: Person): void => {
    const st = p.me().store, d = p.doc, pg = d.pages.find((x: any) => x.id === 'p0'), t = pg?.blocks.find((b: any) => b.id === 'tb'), k = rnd(100), before = wordsIn(d)
    const id = (): string => `${p.name}${++ids}`, undo = k >= 86
    let what = ''
    const step = (f: () => void, scope: 'page' | 'doc' = 'page'): void => { st.goToPage('p0'); st.commit(f, { scope }) }
    const grid = (f: (g: any) => void): void => { const g = tableOf(t); f(g); step(() => writeTable(t, g)) }
    const host = (): any => { const l = [pg, ...pg.blocks.filter((b: any) => b.id === 'b1')]; return pick(l) }
    if (!undo && !pg) return
    if (k >= 34) p.session.flush()
    const line = rnd(5) === 0 && pg?.blocks.filter((b: any) => b.type === 'p')
    if (!undo && line?.length) {
      const b = pick(line as any[]), at = pg.blocks.indexOf(b), own = alone || rnd(2) ? undefined : find(b.html).find((x) => rec.wrote(x, p.name)), w = word(own, true), j = rnd(8)
      // (letters more in a word of their own: two people in one word make one word of two, and nobody can say whose. And more, not
      //  fewer: what somebody only took out of a line is not looked after, docs/DECISIONS.md)
      if (j < 5 && own && w.includes(own)) { step(() => { b.html = swap(b.html, own, w) }); rec.grown.set(w, { was: own, line: b.id }); what = `makes ${own} ${w} in the line ${b.id}` }
      else if (j < 5) { step(() => { const i = ([...b.html.matchAll(/[\u4e00-\u9fff]/g)][net.people.indexOf(p)]?.index ?? -1) + 1; b.html = `${b.html.slice(0, i)}${w}${S}${b.html.slice(i)}` }); what = `types ${w} in the line ${b.id}` }
      else if (j < 6) { step(() => { pg.blocks.splice(at + 1, 0, { id: `L${id()}`, type: 'p', html: `${w}${S}${signs(++ids)}` }) }); what = `a line ${w} under ${b.id}` }
      else {
        p.session.flush()
        if (j === 7 && at && pg.blocks[at - 1].type === 'p') { step(() => { pg.blocks[at - 1].html += b.html; pg.blocks.splice(at, 1) }); for (const x of find(String(b.html))) rec.joined.add(x); what = `joins ${b.id} to the line above, and takes it back` }
        else { step(() => { pg.blocks.splice(at, 1) }); what = `deletes the line ${b.id}, and takes it back` }
        p.session.flush(); if (calm) { net.hear(rnd); soon() } else for (let i = rnd(6); i > 0; i--) net.step(rnd)
        p.me().store.undo()
      }
    }
    else if (k < 34 && t) grid((g) => {
      const r = rnd(g.rows.length), c = rnd(g.rows[0].length), old = g.rows[r][c], was = alone || rnd(2) ? undefined : find(old)[0], w = word(was)
      g.rows[r][c] = was ? swap(old, was, w) : rnd(3) ? w : rnd(2) ? `${old} ${w}` : `${w}${S}${old}`; what = `types ${w} in cell ${r},${c} (was ${J(old).slice(0, 20)})`
      if (rnd(4) === 0) g.rows[r][c] = '', what = `empties cell ${r},${c} (was ${J(old).slice(0, 20)})`
    })
    else if (k < 42 && t) grid((g) => { const row = g.rows[0].map(() => ''), w = word(); if (rnd(3)) row[rnd(row.length)] = w; const at = rnd(3) ? g.rows.length : rnd(g.rows.length + 1); g.rows.splice(at, 0, row); what = `puts in a row at ${at} ${J(row)}` })
    else if (k < 45 && t) grid((g) => { if (g.rows.length < 2) return; const at = rnd(g.rows.length); what = `deletes row ${at} ${J(g.rows[at]).slice(0, 60)}`; g.rows.splice(at, 1) })
    else if (k < 48 && t) grid((g) => { const at = rnd(g.rows[0].length + 1); for (const r of g.rows) r.splice(at, 0, ''); g.cols.splice(at, 0, 1); g.colAlign.splice(at, 0, ''); what = `puts in a column at ${at}` })
    else if (k < 49 && t) grid((g) => { if (g.rows[0].length < 2) return; const at = rnd(g.rows[0].length); for (const r of g.rows) r.splice(at, 1); g.cols.splice(at, 1); g.colAlign.splice(at, 1); what = `deletes column ${at}` })
    else if (k < 52 && t) grid((g) => { const [r] = g.rows.splice(rnd(g.rows.length), 1), at = rnd(g.rows.length + 1); g.rows.splice(at, 0, r); what = `moves row ${J(r).slice(0, 40)} to ${at}` })
    else if (k < 58) { const b = pg.blocks.find((x: any) => x.id === 'pr'), w = word(alone ? undefined : b?.value); if (b) { step(() => { b.value = w; b.html = propHtml(fieldByKey(d, 'project'), w) }); what = `the property is ${w}` } }
    else if (k < 64) { const w = word(), at = pick([pg, d]); step(() => { at.title = rnd(2) ? w : `${at.title}${S}${w}` }, 'doc'); what = `a title has ${w}` }
    else if (k < 67) { const b = pg.blocks.find((x: any) => x.id === 'im'), w = word(); if (b) { step(() => { b.caption = w }); what = `the caption is ${w}` } }
    else if (k < 72) { const h = host(), w = word(); step(() => { h.comments = [...(h.comments ?? []), { id: id(), author: p.name, at: 't', text: w }] }); what = `remarks ${w} on ${h.id}` }
    else if (k < 76) { const h = host(), c = pick(h.comments ?? []) as any, w = word(); if (c) { step(() => { h.comments = h.comments.map((x: any) => (x === c ? { ...x, replies: [...(x.replies ?? []), { id: id(), author: p.name, at: 't', text: w }] } : x)) }); what = `replies ${w} to ${c.id}` } }
    else if (k < 78) { const h = host(), c = pick(h.comments ?? []) as any, del = rnd(3) === 0; if (c) { step(() => { h.comments = del ? h.comments.filter((x: any) => x !== c) : h.comments.map((x: any) => (x === c ? { ...x, resolved: !x.resolved } : x)); if (!h.comments.length) delete h.comments }); what = `${del ? 'deletes' : 'ticks'} remark ${c.id}` } }
    else if (k < 80) { const w = word(), l = pg.aliases ?? []; const drop = l.length && rnd(3) === 0; step(() => { pg.aliases = drop ? l.slice(1) : [...l, w]; if (!pg.aliases.length) delete pg.aliases }, 'doc'); what = drop ? `drops the name ${l[0]}` : `another name ${w}` }
    else if (k < 82) { const w = word(); if (rnd(4) || !d.templates?.length) { const x = { ...makeTemplate({ id: 'x', title: '', blocks: [] }, w), id: id() }; step(() => putTemplate(d, x), 'doc'); what = `a template ${w}` } else { const x = pick(d.templates as any[]); step(() => removeTemplate(d, x.id), 'doc'); what = `removes template ${x.name}` } }
    else if (k < 84) { const w = word(), key = `n${rnd(3)}`; step(() => { d.footnotes = { ...d.footnotes, [key]: w } }, 'doc'); what = `the note ${key} is ${w}` }
    else if (k < 86 && pg.blocks.length) { const b = pick(pg.blocks as any[]); step(() => { pg.blocks = pg.blocks.filter((x: any) => x !== b) }); what = `deletes ${b.id}` }
    else if (k < 97) { const n = 1 + rnd(2); for (let i = 0; i < n; i++) st.undo(); what = `takes back ${n}` }
    else { st.redo(); what = 'does it again' }
    // the session sends after 90 ms: words typed one after the other may go together, an undo and what comes after it by hand do not
    if (k >= 34 || line?.length || rnd(4)) p.session.flush()
    soon()
    if (k >= 34) p.check('after an act')
    rec.after(p, before, undo, what)
    story.push(`${p.name}${p.away ? ' (away)' : ''} ${what}`)
  }
  const n = 14 + rnd(26), wrongly: string[] = []
  for (let i = 0; i < n; i++) {
    const p = pick(net.people), k = rnd(100)
    if (way === 'windows' && i === 6) for (let k = 0; k < 64; k++) { // short ones, with a word or nothing written in each
      const q = net.people[0], f = noted(q.file()); if (q.away) net.back(q); q.close(); q.open(f); q.me().session.hello()
      if (k % 3) { const d = q.doc, pg = d.pages.find((x: any) => x.id === 'p1'); q.me().store.commit(() => { pg.title = `Other ${k}` }, { scope: 'doc' }); q.session.flush(); soon() }
      net.hear(rnd)
    }
    if (way === 'pages' && k < 14) {
      const st = p.me().store, before = wordsIn(p.doc), pg = p.doc.pages.find((x: any) => x.id === 'p0'), one = rnd(5), b = pg?.blocks.find((x: any) => x.id === ['tb', 'im', 'pr'][rnd(3)])
      let what = ''
      const later = (): void => { if (rnd(3)) { if (calm) { net.hear(rnd); soon() } else for (let i = rnd(6); i > 0; i--) net.step(rnd); p.me().store.undo(); p.session.flush(); what += ', and takes it back' } }
      p.session.flush()
      if (one < 2 && pg) { st.commit(() => { p.doc.pages = p.doc.pages.filter((x: any) => x.id !== 'p0') }, { scope: 'doc' }); p.session.flush(); what = 'deletes the page'; later() }
      else if (one < 4 && b) { st.goToPage('p0'); st.commit(() => { pg.blocks = pg.blocks.filter((x: any) => x !== b) }, { scope: 'page' }); p.session.flush(); what = `deletes ${b.id}`; later() }
      else { if (rnd(3)) st.undo(); else st.redo(); p.session.flush(); what = 'undo or redo' }
      soon(); rec.after(p, before, !what.startsWith('deletes'), what); story.push(`${p.name}${p.away ? ' (away)' : ''} ${what}`)
      if (calm) net.hear(rnd)
    }
    else if (calm) {
      if (k < 80) {
        act(p); p.session.flush(); soon()
        const did = p.body()
        net.hear(rnd)
        if (did !== p.body()) wrongly.push(`somebody undid what was just done: ${story.at(-1)}`)
      } else if (k < 88 && p.doc.pages.some((x: any) => x.id === 'p0')) {
        const st = p.me().store
        st.commit(() => { p.doc.pages = p.doc.pages.filter((x: any) => x.id !== 'p0') }, { scope: 'doc' }); p.session.flush(); net.hear(rnd); soon()
        if (p.doc.pages.some((x: any) => x.id === 'p0')) wrongly.push('somebody put back a page that was just deleted')
        p.me(); st.undo(); p.session.flush(); soon(); story.push(`${p.name} deletes the page, and takes it back`)
      } else { const f = noted(p.file()), moved = k > 97; p.close(); if (moved) p.kept = new Map(); p.open(f); pass(60_000); p.me().session.hello(); story.push(`== ${p.name} closes the file and opens it${moved ? ' in another browser' : ''}`) }
      net.hear(rnd)
    }
    else if (k < 62) act(p)
    else if (k < 70) { if (p.away) { net.back(p); story.push(`== ${p.name} is back`) } else { net.leave(p); story.push(`== ${p.name} is away`) } }
    else if (k < 75) { const f = noted(p.file()), was = p.away, moved = i % 3 === 0; p.close(); if (moved) p.kept = new Map(); p.open(f); if (!was) { pass(60_000); p.me().session.hello() } story.push(`== ${p.name} closes the file and opens it${moved ? ' in another browser' : ''}`) }
    else for (let j = rnd(12); j > 0; j--) net.step(rnd)
  }
  for (const p of net.people) if (p.away) net.back(p)
  const sent = net.edits, frames = net.settle(rnd), wrong = [...rec.wrong, ...wrongly]
  if (frames < 0) wrong.push('it does not come to rest')
  const bodies = new Set(net.people.map((p) => p.body()))
  if (bodies.size > 1) wrong.push('the copies differ')
  if (errors.length) wrong.push(`inside: ${errors.splice(0)[0]}`)
  for (const x of net.people) if (x.unsent.length) wrong.push(`unsent: ${x.unsent[0]}`)
  const end = rec.end(net.people), notes = net.people.reduce((n, p) => n + p.told.length, 0)
  // "you had written": only to whoever wrote it, and in the browser they wrote it in
  for (const x of net.people) for (const l of x.told) if (l.k && !l.other) { const w = find(String(l.mine)); if (w.length && !w.some((y) => rec.wrote(y, x.name) && rec.place.get(y) === l.in)) wrong.push(`${x.name} is told that they wrote ${w}`) }
  if (end.lost.length) wrong.push(`lost, and nobody told: ${end.lost.join(', ')}`)
  if (end.twice.length) wrong.push(`there twice: ${end.twice.join(', ')}`)
  // then one who was told puts theirs back (the notice's button), and that stands for everybody
  const p = net.people.find((x) => x.told.some((l) => l.k && x.session.lostNow(l)))
  if (p) {
    const open = p.told.filter((l) => { const w = find(String(l.mine)), there = l.k ? find(String(p.session.lostNow(l)?.says ?? '')) : w; return w.length && !w.every((x) => there.includes(x)) }), latest = [...new Map(open.map((l) => [`${l.node} ${l.k} ${l.part}`, l])).values()], count = net.people.map((x) => x.told.length)
    let back: any[] = []
    p.me().store.commit(() => { back = p.session.mendWords(latest) }, { scope: 'doc' }); p.session.flush(); soon()
    if (net.settle(rnd) < 0) wrong.push('put back, it does not come to rest')
    const now = wordsIn(net.people[0].doc), gone = back.flatMap((l) => find(String(l.mine))).filter((w) => !now.has(w) && !rec.takenOut(w, p.name)) // (somebody had read it and taken it out, and that was still on its way)
    if (gone.length) wrong.push(`put back, and not there: ${gone}`)
    if (new Set(net.people.map((x) => x.body())).size > 1) wrong.push('put back, and the copies differ')
    if (net.people.some((x, i) => x.told.length > count[i] && x === p)) wrong.push('put back, and told again')
    if (errors.length) wrong.push(`inside: ${errors.splice(0)[0]}`)
  }
  if (LOUD) for (const p of net.people) story.push(`   ${p.name} is told ${J(p.told.map((l) => [l.mine, l.theirs]))}`)
  story.push(J(net.people[0].doc.pages.find((x: any) => x.id === 'p0')))
  return { wrong, again: end.again.length, split: end.split.length, put: p ? 1 : 0, told: end.told, notes, idle: end.idle, needless: end.needless, back: end.back, words: next, story, edits: net.edits - sent, frames }
}

/** People who type at the same time, letter by letter, each into cells of their own, and put a row in: every letter is there. */
export function typing(seed: number, people: number, relay = true): string[] {
  let s = (seed * 7919 + 11) & 0x7fffffff
  const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }, net = new Net()
  lots(seed)
  net.relay = relay
  const first = base(0), names = ['Ann', 'Bob', 'Cem', 'Dee'], home = [['a', 'f'], ['b', 'g'], ['c', 'h'], ['d', 'e']]
  first.pages[0].blocks[2].rows = [['T1', 'T2', 'T3', 'T4'], ['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h']]
  net.people = Array.from({ length: people }, (_, i) => new Person(net, names[i], first))
  net.settle(rnd)
  const typed = net.people.map(() => ['', '']), row = net.people.map(() => '')
  for (let n = 0; n < 40 * people; n++) {
    const i = rnd(people), p = net.people[i].me(), t = p.doc.pages[0].blocks.find((b: any) => b.id === 'tb'), k = rnd(6)
    if (k < 2) { for (let j = rnd(4); j >= 0; j--) net.step(rnd); continue }
    p.store.goToPage('p0')
    const g = tableOf(t)
    if (k === 2 && !row[i]) { row[i] = `R${i}w`; g.rows.splice(1 + rnd(g.rows.length), 0, [row[i], '', '', '']) } else {
      const q = rnd(2), c = String.fromCharCode(65 + rnd(26)), r = g.rows.find((l: string[]) => l.some((v) => v.startsWith(home[i][q])))
      if (!r) return [`${p.name}'s cell is gone`]
      const at = r.findIndex((v: string) => v.startsWith(home[i][q]))
      r[at] += c; typed[i][q] += c
    }
    p.store.commit(() => writeTable(t, g), { scope: 'page' })
    if (rnd(3)) p.session.flush()
    soon()
  }
  if (net.settle(rnd) < 0) return ['it does not come to rest']
  const rows: string[][] = net.people[0].doc.pages[0].blocks.find((b: any) => b.id === 'tb').rows, all = rows.flat()
  // out of order an answer may come long before what it answers, and a guess is made six times only (mayGuess): then they are told, of what
  // they had typed by then
  const told = (p: Person, w: string): boolean => !relay && p.told.some((l) => String(l.mine).includes(w) || w.startsWith(String(l.mine)))
  return [...(new Set(net.people.map((p) => p.body())).size > 1 ? ['the copies differ'] : []), ...net.people.flatMap((p, i) => [
    ...home[i].flatMap((h, q) => (all.filter((v) => v === h + typed[i][q]).length === 1 || told(p, h + typed[i][q]) ? [] : [`${p.name} typed ${h + typed[i][q]}: ${all.filter((v) => v.startsWith(h))}`])),
    ...(row[i] && all.filter((v) => v === row[i]).length !== 1 && !told(p, row[i]) ? [`${p.name}'s row`] : []), ...(relay && p.told.length ? [`${p.name} is told ${J(p.told[0])}`] : [])])]
}

/** Few values, so that people write the same, and what stood there before. Then, when all have heard all, one write after the
 *  other: each stands, and nobody is told of anything. */
export function few(seed: number): string {
  let s = (seed * 7919 + 11) & 0x7fffffff
  const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }, net = new Net()
  lots(seed)
  net.relay = !!(seed & 2)
  const first = base(0), values = ['', 'a', 'x', 'y']
  first.pages[0].blocks[2].rows = [['a', 'b'], ['', 'd']]
  const l = net.people = ['Ann', 'Bob', 'Cem'].slice(0, 2 + (seed & 1)).map((x) => new Person(net, x, first))
  net.settle(rnd)
  const block = (p: Person, id: string): any => p.doc.pages[0].blocks.find((b: any) => b.id === id), told = (): number => l.reduce((n, p) => n + p.told.length, 0)
  const put = (p: Person, k: number, v: string | null): void => {
    p.me().store.goToPage('p0')
    p.store.commit(() => { if (k === 1) p.doc.pages[0].title = v; else if (k === 2) block(p, 'im').caption = v; else { const t = tableOf(block(p, 'tb')); if (v === null) t.rows.push(['n', String(rnd(99))]); else t.rows[0][0] = v; writeTable(block(p, 'tb'), t) } }, { scope: 'doc' })
    p.session.flush(); soon()
  }
  const says = (p: Person, k: number): string => (k === 1 ? p.doc.pages[0].title : k === 2 ? block(p, 'im').caption : tableOf(block(p, 'tb')).rows[0][0]) ?? ''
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

if (process.argv[1]?.endsWith('test-ownwords.ts')) {
  /** what a page left to be done later is done, and that life is let go of */
  const rest = (): Promise<void> => new Promise((f) => setImmediate(f))
  for (const n of [2, 3, 4]) {
    const N = Math.min(60, Math.max(20, LIVES / 10)), wrong = Array.from({ length: N }, (_, i) => typing(FROM + i, n, !(i & 1)).map((w) => `${FROM + i}: ${w}`)).flat()
    ok(!wrong.length, `${n} people type at once in one table, ${N} times: every letter and every row is there once, and with one order for all nobody is told anything${wrong.slice(0, 4).map((w) => `\n      ${w}`).join('')}`)
  }
  {
    const l: string[] = []
    for (let n = FROM; n < FROM + LIVES; n++) { const w = few(n); if (w) l.push(`${n}: ${w}`); await rest() }
    ok(l.length <= 1 + LIVES / 80, `${LIVES} times few values, the same by several people: then what one writes after the other stands, and nobody is told (${l.length} not, seldom)${l.slice(0, LOUD ? 9 : 3).map((w) => `\n      ${w}`).join('')}`)
  }
  {
    // what an undo does by itself to a line, past a page that was put back, is counted apart (docs/DECISIONS.md)
    const undone: string[] = [], told: number[] = [], lost: string[] = [], other: string[] = []
    let opened = 0
    for (let i = 0; i < LIVES; i++) {
      const n = FROM + i, r = life(n, PEOPLE || undefined, true)
      await rest()
      opened += r.story.filter((x) => x?.startsWith('==')).length
      if (r.notes) told.push(n)
      for (const w of r.wrong) (/^somebody/.test(w) ? undone : /^(lost|the copies|it does not|inside|put back)/.test(w) ? lost : other).push(`${n}: ${w}`)
    }
    const some = (l: Array<string | number>): string => l.slice(0, LOUD ? 20 : 3).map((w) => `\n      ${w}`).join('')
    ok(!undone.length, `${LIVES} lives in which everybody hears everything after each act, with ${opened} files opened again, and pages, lines and rows deleted and put back: nobody undoes what somebody just did (${undone.length})${some(undone)}`)
    ok(!told.length, `…nobody is told of anything (${told.length} lives)${some(told)}`)
    ok(!lost.length, `…nothing is missing, and the copies are the same (${lost.length})${some(lost)}`)
    ok(other.length <= 1 + LIVES / 300, `…an undo past a page that was put back takes letters out, or doubles them, seldom (${other.length})${some(other)}`)
  }
  for (const [way, say] of [['pages', 'pages and blocks are deleted and put back all the time'], ['windows', 'one person has opened the file 64 times and more']] as const) for (const calm of [false, true]) {
    const wrong: string[] = [], told: number[] = [], N = Math.ceil(way === 'pages' ? LIVES / 4 : Math.min(100, LIVES / 10))
    for (let i = 0; i < N; i++) { const n = FROM + i, r = life(n, PEOPLE || undefined, calm, way); await rest(); if (calm && r.notes) told.push(n); for (const w of r.wrong) if (!/took out|there twice/.test(w)) wrong.push(`${n}: ${w}`) }
    ok(wrong.length <= (calm ? 0 : 1 + N / 500) && !wrong.some((w) => /differ|unsent|rest|inside/.test(w)) && !told.length, `${N} lives in which ${say}${calm ? ', and everybody hears everything after each act' : ''}: the copies are the same, no page has anything it did not send, no word goes untold${calm ? ', nothing is undone, nobody is told' : ''} (${wrong.length + told.length})${[...wrong, ...told].slice(0, 3).map((w) => `\n      ${w}`).join('')}`)
  }
  const bad: string[] = [], kinds = new Map<string, number>()
  let again = 0, split = 0, put = 0, told = 0, idle = 0, needless = 0, back = 0, words = 0, most = 0
  for (let i = 0; i < LIVES; i++) {
    await rest()
    let r
    try { r = life(FROM + i, PEOPLE || undefined) } catch (e) { r = { put: 0, again: 0, split: 0, wrong: [`throws ${String(LOUD ? (e as Error).stack : e).slice(0, 600)}`], told: 0, notes: 0, idle: 0, needless: 0, back: 0, words: 0, story: [], edits: 0, frames: 0 } }
    again += r.again; split += r.split; put += r.put; told += r.told; idle += r.idle; needless += r.needless; back += r.back; words += r.words; most = Math.max(most, r.edits)
    for (const w of r.wrong) { const k = w.replace(/:.*|⟨.*/, ''); kinds.set(k, (kinds.get(k) ?? 0) + 1) }
    if (r.wrong.length) bad.push(`life ${FROM + i}: ${r.wrong.join('; ')}${LOUD ? `\n      ${r.story.join('\n      ')}` : ''}`)
  }
  ok(words > LIVES * 4, `${LIVES} lives, ${words} words written`)
  ok(!bad.length, `every word is there once, was taken out by somebody who had seen it, or its writer was told (${told} told; ${bad.length} lives not: ${J([...kinds])})${bad.slice(0, LOUD ? 3 : 6).map((b) => `\n      ${b}`).join('')}`)
  ok(again <= 2 + LIVES / 300, `an undo that brings a word back while somebody writes in the same place: it may go without a word, seldom (${again})`)
  ok(split <= 2 + LIVES / 300, `every letter is there, but the word is in two lines after a join taken back, or at another with no space between, seldom (${split})`)
  ok(idle <= told / 10, `few are told of a word that is there after all (${idle} of ${told})`)
  ok(needless <= told / 10, `few are told of a word that somebody took out who had it before them (${needless} of ${told})`)
  ok(back <= 4 + LIVES / 20, `what somebody took out who had it before them is there again though nobody took that back: seldom, where edits cross (${back})`)
  ok(put > LIVES / 5, `in ${put} of them somebody who was told puts theirs back, and it stands for all`)
  ok(most <= 60, `it comes to rest: at most ${most} edits after everybody's last act`)
  console.log(`\n${checks - failures}/${checks} checks passed`)
  process.exit(failures ? 1 : 0)
}
