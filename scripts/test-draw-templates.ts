// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: the templates and the welcome drawing.  node scripts/test-draw-templates.ts
//
// Templates are drawings built by code inside the file (draw/src/templates.ts).
// This rig holds every one of them to what a drawing from a file is held to,
// and to what a template promises besides:
//
//   1. THE CATALOGUE. The nine templates, each with a name and a line.
//   2. A READABLE DRAWING. Each builds a document parseDoc reads with no
//      repair, from kinds kinds.ts has, plain-text words and plain hex colours;
//      every connector is glued at both ends to a shape of the template.
//   3. A TIDY LAYOUT. No two shapes overlap, except free text placed wholly on
//      a shape; whatever touches a frame is wholly inside it; frames are drawn
//      behind everything.
//   4. FRESH IDS, FIXED LAYOUT. Two builds share no id and are otherwise the
//      same; every connector routes, the same way twice.
//   5. THE READER'S LANGUAGE. Built in German, the words are German; in
//      every language, a word with two meanings has two translations.
//   6. SMALL. What all of them build together is bounded.
//   7. THUMBNAILS. Each is drawn by svg.ts without throwing, and holds no
//      script, handler or address, even from hostile words and colours.
//   8. ONE UNDO STEP. On an empty page a template goes on it; elsewhere on a
//      new page named after it. Either way one undo takes it away and one redo
//      brings it back; a locked drawing takes none.
//   9. THE WELCOME DRAWING keeps the ids, counts and glue the other rigs name,
//      and is in the reader's language.
//
// Node 22+; no DOM.

import { TEMPLATES, buildTemplate, insertTemplate, templateSvg, type Template } from '../draw/src/templates.ts'
import { starterDoc } from '../draw/src/starter.ts'
import { NEW_ROUTER, emptyDoc, isEdge, isShape, parseDoc, type Box, type DrawDoc, type Edge, type Item, type Shape } from '../draw/src/model.ts'
import { KINDS } from '../draw/src/kinds.ts'
import { estimate, safeColor } from '../draw/src/svg.ts'
import { routerFor } from '../draw/src/scene.ts'
import { Store } from '../draw/src/store.ts'
import { setLocale } from '../draw/src/i18n.ts'
import { PACKED_LOCALES } from '../draw/src/i18n/packed.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const shapes = (items: Item[]): Shape[] => items.filter(isShape)
const edges = (items: Item[]): Edge[] => items.filter(isEdge)
const box = (s: Shape): Box => ({ x: s.x, y: s.y, w: s.w, h: s.h })
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const inside = (a: Box, b: Box): boolean => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h
const docWith = (items: Item[]): DrawDoc => { const d = emptyDoc('t'); d.pages[0].shapes = items; return d }
const HEX = /^#[0-9A-Fa-f]{6}$/
const COLOURS = ['fill', 'stroke', 'color'] as const

H('1. the catalogue')
{
  const ids = TEMPLATES.map((x) => x.id)
  ok(ids.join() === 'flowchart,swimlane,org,retro,kanban,journey,mindmap,architecture,erd', `the nine templates, in gallery order (${ids.join(', ')})`)
  ok(new Set(ids).size === ids.length && new Set(TEMPLATES.map((x) => x.name)).size === ids.length, 'ids and names are distinct')
  ok(TEMPLATES.every((x) => x.name.length > 2 && x.blurb.length > 20 && x.blurb.length < 90 && x.blurb.endsWith('.')), 'each has a name and a one-line description')
}

H('2. a readable drawing, from kinds this build has')
for (const tpl of TEMPLATES) {
  const items = buildTemplate(tpl)
  const parsed = parseDoc(JSON.stringify(docWith(items)))
  const bad: string[] = []
  if (!parsed.ok || parsed.repaired.length) bad.push(`parse ${parsed.ok ? parsed.repaired.join('; ') : parsed.err}`)
  const byId = new Map(shapes(items).map((s) => [s.id, s]))
  for (const it of items) {
    if (it.kind !== 'edge' && !Object.hasOwn(KINDS, it.kind)) bad.push(`kind ${it.kind}`)
    if (it.text !== undefined && (typeof it.text !== 'string' || !it.text.trim() || /[<>&\u0000-\u0009\u000b-\u001f]/.test(it.text))) bad.push(`text ${JSON.stringify(it.text)}`)
    for (const k of COLOURS) {
      const v = it[k]
      if (v !== undefined && v !== 'none' && !(typeof v === 'string' && HEX.test(v) && safeColor(v, 'X') !== 'X')) bad.push(`${k} ${String(v)}`)
    }
  }
  for (const e of edges(items)) {
    for (const end of [e.from, e.to]) {
      const s = end.el ? byId.get(end.el) : undefined
      if (!s) { bad.push(`${e.id} loose`); continue }
      // the fallback point is where the end meets its shape: on its box
      if (!(end.x! >= s.x && end.x! <= s.x + s.w && end.y! >= s.y && end.y! <= s.y + s.h)) bad.push(`${e.id} fallback off its shape`)
    }
    if (e.from.el === e.to.el) bad.push(`${e.id} joins a shape to itself`)
  }
  ok(!bad.length && shapes(items).length >= 5, `${tpl.id}: ${shapes(items).length} shapes and ${edges(items).length} connectors read back with no repair, all glued (${bad.slice(0, 4).join(' | ')})`)
}

H('3. a tidy layout')
for (const tpl of TEMPLATES) {
  const items = buildTemplate(tpl)
  const all = shapes(items)
  const frames = all.filter((s) => s.kind === 'frame')
  const solid = all.filter((s) => s.kind !== 'frame' && s.kind !== 'text')
  const texts = all.filter((s) => s.kind === 'text')
  const bad: string[] = []
  const pairs = <T>(list: T[], fn: (a: T, b: T) => void): void => { for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) fn(list[i], list[j]) }
  pairs(solid, (a, b) => { if (overlap(box(a), box(b))) bad.push(`${a.text} over ${b.text}`) })
  pairs(texts, (a, b) => { if (overlap(box(a), box(b))) bad.push(`${a.text} over ${b.text}`) })
  pairs(frames, (a, b) => { if (overlap(box(a), box(b))) bad.push(`frame ${a.text} over ${b.text}`) })
  for (const x of texts) for (const s of solid) if (overlap(box(x), box(s)) && !inside(box(x), box(s))) bad.push(`${x.text} half on ${s.text}`)
  for (const f of frames) for (const s of [...solid, ...texts]) if (overlap(box(s), box(f)) && !inside(box(s), box(f))) bad.push(`${s.text} across frame ${f.text}`)
  const firstOther = items.findIndex((i) => i.kind !== 'frame')
  if (items.slice(firstOther).some((i) => i.kind === 'frame')) bad.push('a frame in front')
  ok(!bad.length, `${tpl.id}: nothing overlaps that should not, and frames are behind (${bad.slice(0, 4).join(' | ')})`)
}

H('4. fresh ids, fixed layout, routes that hold')
for (const tpl of TEMPLATES) {
  const a = buildTemplate(tpl), b = buildTemplate(tpl)
  const idsA = new Set(a.map((i) => i.id))
  const shared = b.filter((i) => idsA.has(i.id)).length
  // the same drawing once ids are replaced by their position in the list
  const plain = (list: Item[]): string => {
    const at = new Map(list.map((i, n) => [i.id, `#${n}`]))
    return JSON.stringify(list, (k, v) => (k === 'id' || k === 'el' ? at.get(v) : v))
  }
  const routeAll = (list: Item[]): string => { const r = routerFor(list, NEW_ROUTER); return edges(list).map((e) => r(e).d).join('|') }
  let routes = '', again = '', threw = ''
  try { routes = routeAll(a); again = routeAll(a) } catch (e) { threw = (e as Error).message }
  ok(shared === 0 && idsA.size === a.length && plain(a) === plain(b), `${tpl.id}: two builds share no id (${shared}) and are otherwise identical`)
  ok(!threw && !/NaN|Infinity/.test(routes) && routes === again, `${tpl.id}: every connector routes, finitely and the same way twice${threw ? ` (${threw})` : ''}`)
}

H('5. the reader\'s language')
{
  setLocale('de')
  const retro = buildTemplate(TEMPLATES.find((x) => x.id === 'retro')!).map((i) => i.text).filter(Boolean)
  const flow = buildTemplate(TEMPLATES.find((x) => x.id === 'flowchart')!).map((i) => i.text).filter(Boolean)
  setLocale('en')
  const en = buildTemplate(TEMPLATES.find((x) => x.id === 'retro')!).map((i) => i.text)
  ok(retro.includes('Lief gut') && retro.includes('Maßnahmen') && !retro.includes('Went well'), `built in German, the retrospective is in German (${retro.slice(0, 3).join(', ')})`)
  ok(flow.includes('ja') && flow.includes('nein') && flow.includes('Start'), `and so are a flowchart's connector labels (${flow.join(', ')})`)
  ok(en.includes('Went well'), 'built again in English, it is in English')
  // one English word, two meanings, one translation: the journey's row of
  // what the person does once borrowed the kanban's "Doing" column, and read
  // "in progress" in every language
  const clash: string[] = []
  for (const loc of ['en', ...PACKED_LOCALES]) {
    setLocale(loc)
    const row = buildTemplate(TEMPLATES.find((x) => x.id === 'journey')!).find((i) => isShape(i) && i.kind === 'text')?.text
    const column = buildTemplate(TEMPLATES.find((x) => x.id === 'kanban')!).find((i) => isShape(i) && i.kind === 'frame' && i.x > 0 && i.x < 400)?.text
    if (!row || row === column) clash.push(`${loc} ${row}`)
  }
  setLocale('de')
  const people = buildTemplate(TEMPLATES.find((x) => x.id === 'org')!).map((i) => i.text).filter(Boolean).slice(4)
  setLocale('en')
  ok(!clash.length, `in every language the journey's "what they do" row is not the kanban's "Doing" column (${clash.join(', ')})`)
  ok(people.join() === 'Designer:in,Entwickler:in,Entwickler:in,Analyst:in', `the org chart's people are people in German, not departments (${people.join(', ')})`)
}

H('6. small')
{
  const all = TEMPLATES.map((x) => buildTemplate(x))
  const bytes = all.reduce((n, items) => n + JSON.stringify(items).length, 0)
  const most = Math.max(...all.map((x) => x.length))
  ok(bytes < 24_000 && most <= 60, `everything the nine build is ${bytes} bytes of JSON; the largest has ${most} items`)
}

H('7. thumbnails')
{
  const svgs = TEMPLATES.map((x) => { try { return templateSvg(x, estimate) } catch (e) { return `THREW ${(e as Error).message}` } })
  ok(svgs.every((s) => s.startsWith('<svg') && s.endsWith('</svg>') && (s.match(/<svg/g) ?? []).length === 1), 'each is one standalone svg, drawn without throwing')
  const unsafe = (s: string): boolean => /<script|<foreignObject|<image|<a[\s>]|\son[a-z]+\s*=|href|url\(|javascript:/i.test(s)
  ok(svgs.every((s) => !unsafe(s)), 'none holds a script, a handler, a link or an address')
  ok(svgs.every((s) => s.includes('#F7F8FA') && /<text/.test(s)), 'each is drawn on the paper, with its words')
  const hostile: Template = {
    id: 'x', name: 'x', blurb: 'x',
    build(k) {
      const a = k.s('rect', 0, 0, 100, 60, '<script>alert(1)</script><img src=x onerror=alert(2)>', { fill: 'url(https://evil.example/x)' })
      const b = k.s('sticky', 200, 0, 100, 100, '"><svg onload=alert(3)>', { stroke: 'red;background:url(https://evil.example/y)' })
      k.e(a, b, '</text><script>alert(4)</script>')
    },
  }
  const h = templateSvg(hostile, estimate)
  ok(!unsafe(h) && !h.includes('evil.example') && h.includes('&lt;script&gt;'), 'hostile words and colours become characters and nothing else')
}

H('8. one undo step')
{
  const retro = TEMPLATES.find((x) => x.id === 'retro')!
  const store = new Store(emptyDoc('x'))
  const page = store.pageId
  const depth = store.undoDepth
  const got = insertTemplate(store, retro)
  const n = buildTemplate(retro).length
  ok(got?.pageId === page && store.page.shapes.length === n && store.doc.pages.length === 1 && store.undoDepth === depth + 1,
    `on an empty page it goes on that page, as one undo step (${store.page.shapes.length} items, ${store.undoDepth - depth} step)`)
  ok(store.page.shapes.every((s, i) => s.id === got!.ids[i]), 'with the ids it reports, in z-order')
  store.undo()
  ok(store.page.shapes.length === 0, 'one undo takes it all away')
  store.redo()
  ok(store.page.shapes.length === n, 'one redo brings it back')

  const kanban = TEMPLATES.find((x) => x.id === 'kanban')!
  const before = JSON.stringify(store.page.shapes)
  const got2 = insertTemplate(store, kanban)
  const added = store.doc.pages.find((p) => p.id === got2?.pageId)
  ok(store.doc.pages.length === 2 && added?.name === 'Kanban board' && store.pageId === added.id && added.shapes.length === buildTemplate(kanban).length,
    `on a page with something on it, it gets a page of its own, named after it, and that page is opened (${added?.name})`)
  ok(JSON.stringify(store.doc.pages[0].shapes) === before, 'and nothing on the first page moved')
  const d2 = store.undoDepth
  store.undo()
  ok(store.doc.pages.length === 1 && d2 - store.undoDepth === 1, 'one undo takes the page away')
  store.redo()
  ok(store.doc.pages.length === 2 && store.doc.pages[1].shapes.length === buildTemplate(kanban).length, 'one redo brings the page back, with what is on it')
  insertTemplate(store, kanban)
  ok(store.doc.pages[2]?.name === 'Kanban board 2', `a second one is named so it can be told apart (${store.doc.pages[2]?.name})`)

  const locked = new Store({ ...emptyDoc('ro'), readonly: true })
  ok(insertTemplate(locked, retro) === null && locked.page.shapes.length === 0, 'a locked drawing takes none')
}

H('9. the welcome drawing')
{
  const en = starterDoc()
  const items = en.pages[0].shapes
  const ids = items.map((i) => i.id).join()
  ok(ids === 'frame,start,check,stock,pay,receipt,orders,sorry,done,e1,e2,e3,e4,e5,e6,e7,n1,n2,n3,n4,title' && shapes(items).length === 14 && en.pages.length === 1,
    `the ids, the 14 shapes and 21 items the other rigs name, on one page (${items.length})`)
  const byId = new Map(shapes(items).map((s) => [s.id, s]))
  ok(edges(items).every((e) => byId.has(e.from.el!) && byId.has(e.to.el!)), 'every connector is glued at both ends')
  const parsed = parseDoc(JSON.stringify(en))
  ok(parsed.ok && !parsed.repaired.length, 'it reads back with no repair')
  setLocale('de')
  const de = starterDoc()
  setLocale('en')
  const words = de.pages[0].shapes.map((i) => i.text).filter(Boolean) as string[]
  ok(de.title === 'Willkommen bei bento/draw' && de.pages[0].name === 'Willkommen' && words.includes('Warenkorb prüfen') && de.pages[0].shapes.map((i) => i.id).join() === ids,
    `made in German, its words are German and its ids the same (${de.title}; ${words[2]})`)
  const tour = (en.pages[0].shapes.filter((s) => /^n\d$/.test(s.id)).map((s) => s.text).join(' '))
  ok(['note', 'connect', 'Save', 'password', 'zoom', 'Pages', 'Templates'].every((w) => tour.includes(w)), 'its notes are the tour: notes, connectors, saving, the password, zoom, pages and templates')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
