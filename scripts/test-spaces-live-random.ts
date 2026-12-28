#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// SEVERAL PEOPLE IN ONE SPACE, AT RANDOM, FOR LONG: typing, blocks and pages added, moved and deleted, properties, undo and
// redo, lines dropped, somebody away for a while and working on, a file closed and opened again. Then everybody is back, and
// all have the same space with everything in it.
//
//   node --no-warnings scripts/test-spaces-live-random.ts [--rounds N] [--seeds a,b,c] [--people N] [--batched]
//
// `--batched`: what one person does between two pauses travels in one batch, as in the app. Two changes in one line do then:
// they were sent as one, with everything between them written anew, and with two people at it those letters were there twice
// now and then (kernel/src/sync/crdt.ts diffText, test-sync-two-places.ts). Without it, each act goes by itself.
//
// Spaces' own Store and SyncSession, the kernel's transport and the real relay code (lib/live-room.ts), in one process. Every
// letter typed is a character of its own, so a row can say WHOSE letter is gone and not only that two copies agree: copies
// that all lost the same line agree too. A letter may go when somebody deletes it or its line, or its writer takes it back.
import { Client as Base, OnlineTransport, Relay, relayOf, settle, sharedDoc, until } from './lib/live-room.ts'
const { Store } = await import('../spaces/src/store.ts')
const { SyncSession } = await import('../spaces/src/sync/session.ts')
const { parseDoc } = await import('../spaces/src/model.ts')

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const arg = (n: string, d: string): string => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d }
const ROUNDS = Number(arg('--rounds', '60')), PEOPLE = Number(arg('--people', '3')), SEEDS = arg('--seeds', '1,2').split(',').map(Number), LOUD = process.argv.includes('--loud'), BATCHED = process.argv.includes('--batched')
Relay.unlimited = true
console.warn = () => {}

const FIRST = 0x4e00, LETTER = /[\u4e00-\u9fff]/g
const TEXTS = ['p', 'h2', 'bullet', 'todo', 'quote', 'callout']
const lettersOf = (d: any): string[] => d.pages.flatMap((p: any) => p.blocks.flatMap((b: any) => typeof b.html === 'string' && TEXTS.includes(b.type) ? b.html.match(LETTER) ?? [] : []))

async function run(seedAt: number): Promise<string[]> {
  let seed = seedAt * 7919 + 17, next = FIRST, ids = 0
  const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
  const pick = <T>(l: T[]): T => l[rnd(l.length)]
  const wrong: string[] = [], did: Record<string, number> = {}
  const by = new Map<string, number>(), home = new Map<string, string>() // a letter: who wrote it, and in which line
  const on = new Map<string, string>() // a line: its page
  const killed = new Map<string, Set<number>>(), deleted = new Set<string>() // who took it away; lines and pages that somebody deleted
  const story: string[] = []
  const base = await sharedDoc() as any
  for (const k of ['slides', 'theme', 'size', 'layouts']) delete base[k]
  Object.assign(base, {
    format: 'bento/spaces', version: 1, title: 'Together', home: 'p0', theme: { measure: 720 }, footnotes: { 1: 'n' },
    fields: [{ key: 'status', label: 'Status', vt: 'select', options: [{ id: 'open', label: 'Open' }, { id: 'done', label: 'Done' }] }],
    pages: ['p0', 'p1', 'p2'].map((id) => ({ id, title: id, blocks: [{ id: `${id}s`, type: 'prop', key: 'status', value: 'open', html: 'Status: Open' }, ...[0, 1, 2, 3].map((i) => ({ id: `${id}b${i}`, type: 'p', html: 'line' })), { id: `${id}t`, type: 'table', rows: [['a', 'b'], ['c', 'd']], html: 'a b' }] })),
  })
  base.collab.on = true; delete base.collab.shared
  const relay = relayOf(base)
  const client = (doc: any): any => {
    const store = new Store(JSON.parse(JSON.stringify(doc))) as any, c = Object.assign(Object.create(Base.prototype), { store, session: new SyncSession(store), tr: null, notices: [], Transport: OnlineTransport })
    c.refused = 0; store.onRefused = () => { c.refused++ }
    return c
  }
  const all: any[] = Array.from({ length: PEOPLE }, () => ({ c: client(base).join(), away: 0 }))
  await settle(600)

  /** one thing somebody does, and what letters it took away */
  const act = (who: number): void => {
    const { c } = all[who], s = c.store, d = s.doc, was = new Set(lettersOf(d)), lines = new Map<string, any>(d.pages.flatMap((p: any) => p.blocks.map((b: any) => [b.id, b])))
    const pages = d.pages.map((p: any) => p.id as string), page = pick(d.pages as any[]), texts = page.blocks.filter((b: any) => TEXTS.includes(b.type)), k = rnd(100)
    let what = 'type'
    s.goToPage(page.id)
    const id = (p: string): string => `${p}${who}x${++ids}`
    const word = (line: string): string => { const l = String.fromCharCode(next++); by.set(l, who); home.set(l, line); on.set(line, page.id); return l }
    if (k < 50 && texts.length) {
      const b = pick(texts as any[]), n = 1 + rnd(6)
      let at = rnd(b.html.length + 1)
      for (let i = 0; i < n; i++) s.runEdit(b.id, () => { const x = s.block(b.id); x.html = x.html.slice(0, at) + word(b.id) + x.html.slice(at); at++ })
      if (rnd(3)) s.endRun()
    } else if (k < 58 && texts.length) { what = 'delete letters'; const b = pick(texts as any[]), at = rnd(b.html.length + 1), n = 1 + rnd(3); s.runEdit(b.id, () => { const x = s.block(b.id); x.html = x.html.slice(0, at) + x.html.slice(at + n) }) }
    else if (k < 66) { what = 'new line'; const nid = id('n'), b: any = { id: nid, type: pick(TEXTS), html: word(nid) + word(nid) }; s.commit(() => { page.blocks.splice(rnd(page.blocks.length + 1), 0, b) }) }
    else if (k < 70 && page.blocks.length > 3) { what = 'delete a line'; s.commit(() => { page.blocks.splice(rnd(page.blocks.length), 1) }) }
    else if (k < 75 && page.blocks.length > 1) { what = 'move a line'; s.commit(() => { const [b] = page.blocks.splice(rnd(page.blocks.length), 1); page.blocks.splice(rnd(page.blocks.length + 1), 0, b) }) }
    else if (k < 78 && texts.length) { what = 'another kind'; const b = pick(texts as any[]); s.commit(() => { b.type = pick(TEXTS) }) }
    else if (k < 80) { what = 'new page'; const pid = id('p'), nid = id('n'); s.commit(() => { d.pages.push({ id: pid, title: 'New', ...(rnd(2) ? { parent: page.id } : {}), blocks: [{ id: nid, type: 'p', html: word(nid) }] }) }) }
    else if (k < 82) { what = 'a page to the Trash, or back'; s.commit(() => { if (page.trashed) delete page.trashed; else page.trashed = { at: '2026-12-28T00:00:00Z' } }) }
    else if (k < 85) { what = 'a property'; s.commit(() => { const b = page.blocks.find((x: any) => x.type === 'prop'); if (b) { b.value = pick(['open', 'done']); b.html = `Status: ${b.value}` } }) }
    else if (k < 87) { what = 'a cell'; s.commit(() => { const b = page.blocks.find((x: any) => x.type === 'table'); if (b) { const r = JSON.parse(JSON.stringify(b.rows)); r[rnd(r.length)][0] += 'z'; b.rows = r } }) }
    else if (k < 89) { what = 'a title or a note'; s.commit(() => { if (rnd(2)) page.title += '!'; else (d.footnotes ??= {})[`f${rnd(4)}`] = `note ${rnd(99)}` }) }
    else if (k < 97) { what = 'undo'; for (let i = 0; i <= rnd(3); i++) { s.undo(); if (!BATCHED) c.session.flush() } }
    else { what = 'redo'; s.redo() }
    did[what] = (did[what] ?? 0) + 1
    story.push(`${who}${all[who].away ? ' (away)' : ''} ${what} on ${page.id}`)
    if (!BATCHED) { s.endRun(); c.session.flush() }
    // what is gone here by this act (an act of one person on their own copy: nothing arrives meanwhile)
    const now = new Set(lettersOf(s.doc)), still = new Set(s.doc.pages.flatMap((p: any) => p.blocks.map((b: any) => b.id)))
    for (const l of lines.keys()) if (!still.has(l)) deleted.add(l)
    for (const p of pages) if (!s.doc.pages.some((x: any) => x.id === p)) deleted.add(p) // its maker took it back
    for (const l of was) if (!now.has(l)) {
      if ((what === 'undo' || what === 'redo') && by.get(l) !== who && !killed.get(l)?.has(who)) wrong.push(`${what} of ${who} took away a letter of ${by.get(l)}`)
      if (!killed.has(l)) killed.set(l, new Set()); killed.get(l)!.add(who)
    }
  }
  /** everybody is there, nothing is under way: the same space for all, with all of it in it */
  const quiet = async (when: string): Promise<void> => {
    for (const p of all) { if (p.away) { p.c.join(); p.away = 0 } p.c.store.endRun() }
    const same = (): boolean => all.every((p) => p.c.body() === all[0].c.body())
    const apart = (): string => {
      const flat = (p: any): Map<string, string> => new Map([...p.c.store.doc.pages.map((x: any, i: number) => [`page ${x.id}`, `${i} ${JSON.stringify({ ...x, blocks: x.blocks.map((b: any) => b.id) })}`]), ...p.c.store.doc.pages.flatMap((x: any) => x.blocks.map((b: any) => [`${x.id}/${b.id}`, JSON.stringify(b)])), ['rest', JSON.stringify({ ...p.c.store.doc, pages: 0, collab: 0, modified: 0 })]] as any)
      const all4 = all.map(flat), keys = new Set(all4.flatMap((m) => [...m.keys()])), out: string[] = []
      for (const k of keys) if (new Set(all4.map((m) => m.get(k))).size > 1) out.push(`${k}: ${all4.map((m) => m.get(k)?.slice(0, 260) ?? '(none)').join(' ## ')}`)
      return `; ${out.length} differ: ${out.slice(0, 3).join('\n          ')}; under way: ${all.map((p) => `${p.c.tr?.ws?.readyState}/${p.c.session.forkPending}`).join(' ')}`
    }
    if (!await until(() => same(), 40_000)) { wrong.push(`${when}: not the same everywhere${apart()}`); return }
    await settle(250)
    if (!await until(() => same(), 4000)) { wrong.push(`${when}: apart again${apart()}`); return }
    const d = all[0].c.store.doc, have = lettersOf(d), once = new Set(have)
    // (two people who both deleted a letter, and both take that back, each put it back)
    const twice = new Set(have.filter((l, i) => have.indexOf(l) !== i && !((killed.get(l)?.size ?? 0) > 1)))
    if (twice.size) {
      const where = d.pages.flatMap((p: any) => p.blocks.filter((b: any) => (String(b.html ?? '').match(LETTER) ?? []).some((l: string) => twice.has(l))).map((b: any) => `${p.id}/${b.id}: ${b.html}`))
      wrong.push(`${when}: ${twice.size} letters are there twice, in ${where.slice(0, 4).join(' and ')}`)
      if (LOUD) console.log(story.slice(-90).join('\n'))
    }
    const lost = [...by.keys()].filter((l) => !once.has(l) && !killed.has(l) && !deleted.has(home.get(l)!) && !deleted.has(on.get(home.get(l)!)!))
    if (lost.length) wrong.push(`${when}: ${lost.length} letters that nobody deleted are gone (of ${[...new Set(lost.map((l) => by.get(l)))]}, in ${[...new Set(lost.map((l) => home.get(l)))].slice(0, 3)})`)
    if (LOUD && lost.length) { const n = home.get(lost[0])!; console.log(`        ${n}: ${d.pages.some((p: any) => p.blocks.some((b: any) => b.id === n)) ? 'line is there' : 'line is not there'}; ${story.filter((x) => x.includes(on.get(n)!)).slice(-12).join(' | ')}; page ${on.get(n)} ${d.pages.some((p: any) => p.id === on.get(n)) ? 'is there' : 'is not there'}`) }
    const back = parseDoc(JSON.stringify(all[0].c.file()))
    if (!back.ok || back.repaired.length) wrong.push(`${when}: the saved file needs ${back.ok ? `${back.repaired.length} repairs` : 'more than repair'}`)
  }
  for (let r = 1; r <= ROUNDS && !wrong.length; r++) {
    for (let w = 0; w < all.length; w++) {
      const p = all[w]
      for (let i = rnd(4); i > 0; i--) act(w)
      const k = rnd(100)
      if (!p.away ? k < 13 : p.away === 1) story.push(`== ${w} ${p.away ? 'comes back' : k < 5 ? 'line dropped' : k < 10 ? 'leaves' : 'closes and opens'}`)
      if (p.away) { if (--p.away === 0) { did.back = (did.back ?? 0) + 1; p.c.join() } }
      else if (k < 5) { did['line dropped'] = (did['line dropped'] ?? 0) + 1; p.c.cut() }
      else if (k < 10) { did.away = (did.away ?? 0) + 1; p.c.leave(); p.away = 2 + rnd(6) }
      else if (k < 13) { did['closed and opened'] = (did['closed and opened'] ?? 0) + 1; p.c.store.endRun(); await settle(60); const f = p.c.file(); p.c.leave(); p.c.session.stop?.(); p.c = client(f); p.away = rnd(4); if (!p.away) p.c.join() }
    }
    await settle(rnd(4) * 40)
    if (r % 15 === 0 || r === ROUNDS) await quiet(`round ${r}`)
  }
  const refused = all.reduce((n, p) => n + p.c.refused, 0)
  for (const p of all) { p.c.leave(); p.c.session.stop?.() }
  if (LOUD) console.log(`        ${JSON.stringify(did)}, refused ${refused}, letters ${by.size}, relay refusals ${relay.refusals.length}`)
  return wrong
}
for (const s of SEEDS) {
  const wrong = await run(s)
  ok(!wrong.length, `${PEOPLE} people, ${ROUNDS} rounds, seed ${s}: the same space everywhere, every letter nobody deleted, and undo only takes one's own${wrong.length ? `\n        ${wrong.slice(0, 5).join('\n        ')}` : ''}`)
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
