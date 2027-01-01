#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PLACE THAT IS OPEN FOR TYPING WHILE OTHERS WRITE THERE: what goes in when it is left (slides/src/openplaces.ts). No DOM.
//
//   node --no-warnings scripts/test-slides-open-places.ts
//
// The same with real keys, two people and the built app: test-slides-open-places-browser.mjs.
import { register } from 'node:module'
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { caretIn, leftOut, mergeHeld, mergeJson, openAt, OpenTable, typedIn } = await import('../slides/src/openplaces.ts') as any
const { bringBack, isGone } = await import('../slides/src/ownplaces.ts') as any
const { nameGrid } = await import('../kernel/src/gridwords.ts') as any

let checks = 0, failures = 0
const J = JSON.stringify
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

console.log('\none small thing: a cell, a name, a number\n')
for (const [opened, typed, now, want] of [
  ['2', '2', 'BOB', 'BOB'], ['2', '2ANN', '2', '2ANN'], ['2', 'x', 'x', 'x'], ['', 'ANN', '', 'ANN'], ['', 'ANN', 'BOB', null], ['a', '', 'a', ''],
  ['Deck', 'Deck A', 'Deck by Bob', 'Deck A by Bob'], ['Deck', 'ANN', 'BOB', null], ['a', 'Ben', 'Anna', null],
  ['1', '12', '13', null], ['1', '12', '1.5', null], ['10 %', '12 %', '10 %', '12 %'], ['$5', '$56', '$57', null],
  ['Meet at 5 pm', 'Meet at 5 pm in Bern', 'Meet at 6 pm', 'Meet at 6 pm in Bern'],
] as Array<[string, string, string, string | null]>) ok(mergeHeld(opened, typed, now) === want, `${J(opened)} became ${J(typed)} here and ${J(now)} there: ${J(mergeHeld(opened, typed, now))}`)

console.log('\na longer text: nothing that either wrote goes\n')
for (const [opened, typed, now, want] of [
  ['one', 'one ANN', 'BOB one', 'BOB one ANN'], ['one', 'ANN', 'BOB', 'BOB ANN'], ['', 'ANN', 'BOB', 'BOB ANN'], ['one', '', 'one BOB', ' BOB'], ['one', 'on', 'BOB', 'BOB'],
  ['Hello world', 'Hello world ANN', 'Good morning', 'Good morning ANN'], ['<b>one</b> two', '<b>one</b> two ANN', '<b>one BOB</b> two', '<b>one BOB</b> two ANN'],
] as Array<[string, string, string, string]>) ok(mergeHeld(opened, typed, now, ' ') === want, `${J(opened)} became ${J(typed)} here and ${J(now)} there: ${J(mergeHeld(opened, typed, now, ' '))}`)
{
  let bad = ''
  for (let seed = 1; seed <= 3000 && !bad; seed++) {
    let s = seed * 7919; const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }
    const was = Array.from({ length: rnd(8) }, (_, i) => `w${i}`), edit = (w: string[]): string[] => { const l = was.slice(); for (let i = rnd(3); i >= 0; i--) { if (rnd(3) === 0 && l.length) l.splice(rnd(l.length), 1); else l.splice(rnd(l.length + 1), 0, w[i]) } return l }
    const a = edit(['P', 'Q', 'R']), b = edit(['X', 'Y', 'Z']), out = mergeHeld(was.join(' '), a.join(' '), b.join(' '), ' ')
    if ([...a, ...b].some((x) => /^[A-Z]/.test(x) && !out.includes(x))) bad = `${seed}: ${J([was, a, b, out])}`
  }
  ok(!bad, `3,000 texts changed on both sides at random: the letters of both are there ${bad}`)
}

console.log('\nthe caret\n')
for (const [was, now, at, want] of [['notes ANN', 'BOB notes ANN', 9, 13], ['notes ANN', 'notes ANN BOB', 9, 9], ['notes ANN', 'notes BOB ANN', 9, 13], ['notes ANN', 'notes BOB ANN', 2, 2], ['one two', 'two', 3, 0], ['', 'BOB', 0, 0], ['a 😀 b', 'x a 😀 b', 4, 6]] as Array<[string, string, number, number]>)
  ok(caretIn(was, now, at) === want, `${J(was)}, at ${at}, is ${J(now)} now: at ${caretIn(was, now, at)}`)

console.log('\nthe cell that is open, wherever its row and column went\n')
{
  const G = [['x', 'y', 'z'], ['1', '2', '3'], ['4', '5', '6']], E = [['', ''], ['', ''], ['', '']]
  const play = (grid: string[][], r: number, c: number, steps: string[][][], said: boolean): { r: number; c: number } | undefined => {
    const t = new OpenTable(grid, undefined), at = t.at(r, c)
    let was = grid, nm: string[] | undefined; const gone: unknown[] = []
    for (const g of steps) { nm = nameGrid(was, nm, g, gone); t.is(g, said ? nm : undefined); was = g }
    return t.find(at)
  }
  for (const said of [true, false]) {
    const by = said ? 'by the names that came' : 'by what the table says (a copy that says no names)'
    ok(J(play(G, 1, 1, [[G[0], ['n', 'BOB', ''], G[1], G[2]]], said)) === J({ r: 2, c: 1 }), `a row put in above it, ${by}`)
    ok(play(G, 1, 1, [[G[0], G[2]]], said) === undefined, `its row deleted, ${by}`)
    ok(J(play(G, 1, 1, [[G[0], G[2], G[1]], [G[0], G[2], ['1', 'BOB', '3']]], said)) === J({ r: 2, c: 1 }), `its row moved and then written in, ${by}`)
    ok(J(play(G, 1, 1, [G.map((r) => ['', ...r])], said)) === J({ r: 1, c: 2 }), `a column put in before it, ${by}`)
  }
  ok(play(E, 1, 1, [[E[0], ['', ''], E[1], E[2]]], true) !== undefined, 'a row put in an empty table: it is one of its rows')
}

console.log('\na chart as JSON\n')
{
  const was = { title: { text: 'T' }, series: [{ name: 'a', data: [1, 2] }, { name: 'b', data: [3, 4] }] }, C = <T,>(v: T): T => JSON.parse(J(v)), mine = C(was), now = C(was) as any
  mine.series[0].name = 'ANN'; now.series[0].data[1] = 9; now.legend = {}
  const lost: any[] = [], out = mergeJson(was, mine, now, lost)
  ok(out.series[0].name === 'ANN' && out.series[0].data[1] === 9 && out.legend && !lost.length, `her name, his number and his legend: ${J(out)}`)
  const both = C(was); both.title.text = 'BOB'; mine.title.text = 'ANNA'
  ok(mergeJson(was, mine, both, lost).title.text === 'BOB' && J(lost) === J([{ path: ['title', 'text'], mine: 'ANNA' }]), `both named it: his stands, hers is told (${J(lost)})`)
  const more = C(was), named = C(was); more.series.unshift({ name: 'BOB', data: [0] }); named.series[1].name = 'ANN'
  ok(mergeJson(was, named, more, []).series.map((s: any) => s.name).join() === 'BOB,a,ANN', 'he put a series in, she named one: both')
  const less = C(was) as any; delete less.title; ok(!('title' in mergeJson(was, less, now, [])), 'what she took out is out')
}

console.log('\nwhat was typed in a place that is gone\n')
{
  const el = (id: string, type: string, o: object): any => ({ id, type, x: 1, y: 1, w: 9, h: 9, ...o })
  const deck = (): any => ({ title: 'T', theme: {}, slides: [{ id: 's1', notes: 'n', elements: [el('t', 'text', { html: 'one' }), el('tb', 'table', { columns: [{}], rows: [{ cells: [{ html: 'a' }] }, { cells: [{ html: 'b' }] }] })] }, { id: 's2', notes: '', elements: [] }] })
  for (const [what, take] of [['the box', (d: any) => { d.slides[0].elements.shift() }], ['the slide', (d: any) => { d.slides.shift() }]] as Array<[string, (d: any) => void]>) {
    const d = deck(), o = openAt(d, 's1', 't'); take(d)
    const g = leftOut(d, o, typedIn('one', 'one ANNA').map((v: string) => ({ v })), (x: any) => { x.html = 'one ANNA' })
    ok(g.length === 1 && J(g[0].words) === '["ANNA"]' && isGone(d, g[0]), `${what}: told of ${J(g[0]?.words)}`)
    bringBack(d, g); ok(d.slides.length === 2 && d.slides[0].elements[0].html === 'one ANNA' && !isGone(d, g[0]), `…and back: ${J(d.slides[0].elements.map((e: any) => e.html ?? e.id))}`)
  }
  const d = deck(), o = openAt(d, 's1', 'tb'); d.slides[0].elements[1].rows.pop()
  const g = leftOut(d, o, [{ k: 'rows', v: 'bANNA' }], () => {}); bringBack(d, g)
  ok(d.slides[0].elements.some((e: any) => e.type === 'text' && e.html === 'bANNA') && d.slides[0].elements[1].rows.length === 1, 'a cell whose row is gone: her words in a text box')
  ok(!leftOut(d, o, typedIn('one', 'on').map((v: string) => ({ v })), () => {}).length, 'only letters taken out: nothing to tell')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
