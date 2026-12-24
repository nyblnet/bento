#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// OPEN FAULTS of withoutGone (crdt.ts), the reason why it is not merged: RED ON PURPOSE.
//
//   node --no-warnings scripts/test-late-edits-open.ts
//
// Found by the second reader. Each row must be green before late edits are emptied, and
// the first three are green when the edits go out as they were made.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { SyncState } = await import('../slides/src/sync/crdt.ts') as any
let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const el = (id: string, html: string, more = {}) => ({ id, type: 'text', x: 1, html, ...more })
class Copy {
  doc: any = { title: 'd', theme: {}, slides: [{ id: 's1', background: '#fff', notes: '', elements: [el('t', 'one two')] }] }
  st: any; log: any[] = []
  constructor(name: string) { this.st = new SyncState(name); this.st.adopt(this.doc) }
  edit(f: (d: any) => void) { const was = copy(this.doc); f(this.doc); const ops = copy(this.st.diff(was, this.doc, { text: true })); this.log.push(...ops); return ops }
  get(ops: any[]) { for (const o of ops) if (!this.log.some((x) => x.a === o.a && x.s === o.s)) this.log.push(copy(o)); this.st.apply(this.doc, copy(ops)) }
  late(emptied = true) { return copy(emptied ? this.st.withoutGone(this.doc, this.log) : this.log) }
  /** saved, closed and opened again */
  again(name: string) { const c = new Copy(name); c.doc = copy(this.doc); c.st = SyncState.fromJSON(name, copy(this.st.toJSON())); c.st.adopt(c.doc); return c }
  at(id: string) { return this.doc.slides[0].elements.find((e: any) => e.id === id) }
}
const add = (e: any) => (d: any) => { d.slides[0].elements.push(e) }
for (const emptied of [false, true]) {
  const how = emptied ? 'emptied' : 'as made'
  {
    let lost = 0
    for (let i = 0; i < 40; i++) {
      const a = new Copy('a'), j = new Copy('j')
      a.edit(add(el('n', `Hello${i}`))); a.edit(() => { a.at('n').html = `Hell${i} brave world` })
      const ops = a.late(emptied); j.get(ops.slice(0, 1))
      const mine = j.edit(() => { j.at('n').html += ' JOINER' }); j.get(ops.slice(1)); a.get(mine)
      if (![a, j].every((c) => /JOINER/.test(c.at('n').html) && /brave/.test(c.at('n').html))) lost++
    }
    ok(!lost, `${how}: whoever types before the later edits have come loses nothing, and nobody else does (${lost} of 40 lost)`)
  }
  {
    const a = new Copy('a')
    a.edit(add(el('n', 'p'.repeat(100000)))); a.edit(() => { a.at('n').html += ' KEEP' }); a.edit(() => { a.at('n').html = ' KEEP' })
    const most = (ops: any[]) => Math.max(...ops.map((o) => JSON.stringify(o).length)), made = most(a.log), sent = most(a.late(emptied))
    ok(sent <= made, `${how}: no edit is larger than it was made (${made} characters made, ${sent} sent)`)
  }
  {
    const a = new Copy('a'), b = new Copy('b'), c = new Copy('c'), text = 'a long alternative text that somebody wrote for this picture'
    const first = a.edit(add(el('n', 'note', { alt: 's' }))); b.get(first); c.get(first)
    for (let i = 0; i < 6; i++) c.edit((d) => { d.title = `t${i}` })
    c.edit(() => { c.at('n').alt = text })
    const was = copy(a.at('n')), gone = a.edit((d) => { d.slides[0].elements.pop() }), back = a.edit(add(was))
    b.get(c.log); b.get(gone); b.get(back)
    const ops = b.late(emptied), upTo = ops.findIndex((o: any) => o.a === 'c' && o.k === 'alt') + 1
    let j = new Copy('j'); j.get(ops.slice(0, upTo)); j = j.again('j2'); j.get(ops.slice(upTo))
    ok(j.at('n')?.alt === text, `${how}: a file saved while edits are still arriving misses nothing (“${j.at('n')?.alt}”)`)
  }
}
{
  const a = new Copy('a'), b = new Copy('b')
  a.edit(add(el('n', 'x SECRET'))); a.edit(() => { a.at('n').html = ' SECRET' })
  b.get(a.late()); b.edit(() => { b.at('n').html = ' ' })
  ok(!/SECRET/.test(JSON.stringify(b.late())), 'emptied: passed on by a second copy that deleted more, nothing of it is left')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
