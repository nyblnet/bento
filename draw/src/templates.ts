// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Templates: ready-made starting points, built by CODE inside the file.
//
// THREE RULES.
//
// 1. NOTHING IS FETCHED AND NOTHING IS STORED AS A BLOB. Each template is a
//    small function over a two-verb kit (`s` places a shape, `e` glues a
//    connector), so the whole gallery costs a few kilobytes of the shell and
//    works offline, like everything else in the file.
//
// 2. THE WORDS ARE THE READER'S. Every label goes through t() when the
//    template is BUILT, so it lands in the language the reader has chosen.
//    From then on the words are document content: switching the language later
//    does not rewrite a drawing.
//
// 3. FRESH IDS, FIXED LAYOUT. Each insert mints new ids (uid), so a template
//    can be inserted twice on one page; the coordinates are constants, so the
//    same template always looks the same. Connectors are glued at both ends,
//    with the fallback point an end would keep if its shape were deleted.
//
// Only kinds that exist in kinds.ts are used, and only plain hex colours:
// scripts/test-draw-templates.ts holds every template to that.

import { NEW_ROUTER, addPage, isShape, uid, type DrawDoc, type Edge, type Item, type Page, type Shape, type Side } from './model.ts'
import { msg } from './msg.ts'
import { t } from './i18n.ts'
import { routerFor } from './scene.ts'
import { pageSvg, type Measure } from './svg.ts'
import type { Store } from './store.ts'

type End = string | [string, Side]

/** What a template is built with. */
interface Kit {
  /** a shape; returns its id */
  s(kind: string, x: number, y: number, w: number, h: number, text?: string, more?: Partial<Shape>): string
  /** a connector glued to two shapes, each an id or [id, side] */
  e(from: End, to: End, text?: string, more?: Partial<Edge>): string
}

export interface Template {
  /** stable, for the rig and for scripting; never stored in a drawing */
  id: string
  /** English, marked with msg(); shown through t() */
  name: string
  blurb: string
  build(k: Kit): void
}

// the sticky and fill palettes of kinds.ts and main.ts, by name
const YELLOW = '#FFE08A', GREEN = '#BFE8B2', BLUE = '#B5D8FF', PINK = '#FFC2D9', ORANGE = '#FFCF9E', PURPLE = '#D9C7FF', GREY = '#EEF2F8'
const BOLD = { bold: true }
const LINE = { end: 'none' } as const
/** a heading over a template, as free text */
const heading = (k: Kit, x: number, y: number, w: number, text: string): void => { k.s('text', x, y, w, 40, text, { size: 24, bold: true }) }

export const TEMPLATES: readonly Template[] = [
  {
    id: 'flowchart', name: msg('Flowchart'), blurb: msg('Start, steps, a decision and an end, joined by connectors that follow.'),
    build(k) {
      const start = k.s('terminator', 40, 0, 160, 56, t('Start'))
      const a = k.s('process', 40, 104, 160, 72, t('First step'))
      const ask = k.s('decision', 40, 224, 160, 104, t('Is it right?'))
      const b = k.s('process', 40, 376, 160, 72, t('Next step'))
      const end = k.s('terminator', 40, 496, 160, 56, t('End'))
      const fix = k.s('process', 296, 240, 160, 72, t('Fix it'), { fill: '#FDECEA', stroke: '#C0392B' })
      k.e(start, a)
      k.e(a, ask)
      k.e([ask, 'bottom'], [b, 'top'], t('yes'))
      k.e([ask, 'right'], [fix, 'left'], t('no'))
      k.e([fix, 'top'], [a, 'right'])
      k.e(b, end)
    },
  },
  {
    id: 'swimlane', name: msg('Swimlane process'), blurb: msg('Who does what: one lane per role, and the handoffs between them.'),
    build(k) {
      const lanes = [t('Customer'), t('Sales'), t('Warehouse')]
      lanes.forEach((name, i) => k.s('frame', 0, i * 200, 1040, 160, name))
      const order = k.s('terminator', 40, 52, 150, 56, t('Place an order'))
      const got = k.s('terminator', 840, 52, 150, 56, t('Receive the parcel'))
      const check = k.s('process', 240, 244, 150, 72, t('Check the order'))
      const stock = k.s('decision', 440, 230, 150, 100, t('In stock?'))
      const later = k.s('process', 640, 244, 150, 72, t('Offer a back-order'))
      const ship = k.s('process', 840, 444, 150, 72, t('Pack and ship'))
      k.e([order, 'bottom'], [check, 'left'])
      k.e(check, stock)
      k.e([stock, 'right'], [later, 'left'], t('no'))
      k.e([stock, 'bottom'], [ship, 'left'], t('yes'))
      k.e([ship, 'top'], [got, 'bottom'])
    },
  },
  {
    id: 'org', name: msg('Org chart'), blurb: msg('A team as a tree: who leads, and who reports to whom.'),
    build(k) {
      const card = { fill: GREY }
      const top = k.s('round', 320, 0, 160, 64, t('Director'), { ...card, ...BOLD, fill: BLUE })
      const heads = [t('Design lead'), t('Engineering lead'), t('Operations lead')].map((v, i) => k.s('round', i * 320, 136, 160, 64, v, card))
      const people: Array<[number, number, string]> = [[0, 0, t('Designer')], [1, 220, t('Engineer')], [1, 420, t('Engineer')], [2, 640, t('Analyst')]]
      for (const h of heads) k.e([top, 'bottom'], [h, 'top'], undefined, LINE)
      for (const [boss, x, v] of people) k.e([heads[boss], 'bottom'], [k.s('round', x, 272, 160, 64, v, card), 'top'], undefined, LINE)
    },
  },
  {
    id: 'retro', name: msg('Retrospective'), blurb: msg('What went well, what to improve, and the actions to take.'),
    build(k) {
      heading(k, 0, -96, 600, t('Team retrospective'))
      const cols: Array<[string, string, string[]]> = [
        [t('Went well'), GREEN, [t('We shipped on time'), t('Clear goals')]],
        [t('To improve'), PINK, [t('Too many meetings'), t('Reviews came late')]],
        [t('Actions'), BLUE, [t('Review within a day'), t('One meeting-free day a week')]],
      ]
      cols.forEach(([name, fill, notes], i) => {
        const x = i * 400
        k.s('frame', x, 0, 360, 400, name)
        notes.forEach((v, j) => k.s('sticky', x + 20 + j * 170, 24, 150, 150, v, { fill }))
      })
    },
  },
  {
    id: 'kanban', name: msg('Kanban board'), blurb: msg('To do, Doing and Done, with cards to move along.'),
    build(k) {
      const cols: Array<[string, string, string[]]> = [
        [t('To do'), YELLOW, [t('Write the brief'), t('Book the room'), t('Order the prints')]],
        [t('Doing'), ORANGE, [t('Draft the slides'), t('Check the budget')]],
        [t('Done'), GREEN, [t('Pick a date')]],
      ]
      cols.forEach(([name, fill, cards], i) => {
        const x = i * 320
        k.s('frame', x, 0, 280, 520, name)
        cards.forEach((v, j) => k.s('sticky', x + 20, 20 + j * 120, 240, 100, v, { fill }))
      })
    },
  },
  {
    id: 'journey', name: msg('User journey'), blurb: msg('Stages across the top; what the person does, and how they feel.'),
    build(k) {
      // its own words, not the kanban's 'Doing' column: in most languages that
      // one reads "in progress", and this row is what the person does
      k.s('text', -160, 116, 136, 40, t('What they do'), BOLD)
      k.s('text', -160, 280, 136, 40, t('Feeling'), BOLD)
      const stages = [t('Discover'), t('Sign up'), t('First use'), t('Get help'), t('Come back')]
      const doing = [t('Hears about it from a friend'), t('Makes an account'), t('Makes a first drawing'), t('Asks how to share'), t('Opens it again next week')]
      // how each stage feels: a word, a colour, and how far down (the lower, the worse)
      const feel: Array<[string, string, number]> = [[t('Curious'), YELLOW, 40], [t('Impatient'), ORANGE, 96], [t('Proud'), GREEN, 0], [t('Stuck'), PINK, 120], [t('Happy'), GREEN, 0]]
      let was = ''
      stages.forEach((v, i) => {
        const x = i * 200
        k.s('blockarrow', x, 0, 184, 64, v, { fill: PURPLE, stroke: 'none', ...BOLD })
        k.s('sticky', x + 12, 96, 160, 100, doing[i], { fill: YELLOW, size: 14 })
        const [word, fill, down] = feel[i]
        const now = k.s('ellipse', x + 32, 232 + down, 120, 56, word, { fill, stroke: 'none' })
        if (was) k.e([was, 'right'], [now, 'left'], undefined, { route: 'straight', dash: 'dashed', ...LINE })
        was = now
      })
    },
  },
  {
    id: 'mindmap', name: msg('Mind map'), blurb: msg('One idea in the middle, with branches to grow in every direction.'),
    build(k) {
      const mid = k.s('ellipse', 340, 200, 220, 110, t('Central idea'), { fill: YELLOW, stroke: 'none', size: 18, ...BOLD })
      const arms: Array<[number, number, string, string, string]> = [
        [80, 80, BLUE, t('Goals'), t('Launch in spring')],
        [80, 380, GREEN, t('Stakeholders'), t('Who decides?')],
        [670, 80, PINK, t('Ideas'), t('Try a small pilot')],
        [670, 380, ORANGE, t('Questions'), t('What does it cost?')],
      ]
      for (const [x, y, fill, name, leaf] of arms) {
        const left = x < 340
        const arm = k.s('round', x, y, 150, 56, name, { fill, stroke: 'none', ...BOLD })
        const end = k.s('round', left ? x - 220 : x + 220, y + 6, 150, 44, leaf, { fill: '#FFFFFF', stroke: fill, sw: 2, size: 13 })
        k.e([mid, left ? 'left' : 'right'], [arm, left ? 'right' : 'left'], undefined, { route: 'curve', ...LINE, stroke: '#5B6B82', sw: 2 })
        k.e([arm, left ? 'left' : 'right'], [end, left ? 'right' : 'left'], undefined, { route: 'curve', ...LINE, stroke: '#5B6B82' })
      }
    },
  },
  {
    id: 'architecture', name: msg('System architecture'), blurb: msg('Users, the internet, a firewall, a balancer, servers and storage.'),
    build(k) {
      const phone = k.s('phone', 0, 40, 112, 96, t('Phone app'))
      const web = k.s('computer', 0, 184, 112, 96, t('Web browser'))
      const net = k.s('internet', 180, 112, 112, 96, t('Internet'))
      const wall = k.s('firewall', 360, 112, 112, 96, t('Firewall'))
      k.s('frame', 520, 0, 600, 320, t('Cloud'))
      const lb = k.s('balancer', 552, 112, 112, 96, t('Load balancer'))
      const app1 = k.s('server', 736, 40, 112, 96, t('App server'))
      const app2 = k.s('server', 736, 184, 112, 96, t('App server'))
      const db = k.s('database', 944, 24, 110, 120, t('Database'))
      const files = k.s('bucket', 944, 200, 112, 96, t('File storage'))
      k.e(phone, net)
      k.e(web, net)
      k.e(net, wall)
      k.e(wall, lb)
      k.e(lb, app1)
      k.e(lb, app2)
      k.e([app1, 'right'], [db, 'left'])
      k.e([app2, 'right'], [files, 'left'])
    },
  },
  {
    id: 'erd', name: msg('Database diagram'), blurb: msg('Tables and their fields, joined by labelled relationships.'),
    build(k) {
      const table = (x: number, y: number, name: string, keys: string, fields: string): string => {
        const id = k.s('entity', x, y, 200, 120, name, { fill: '#FFFFFF', ...BOLD })
        k.s('text', x + 2, y + 40, 30, 76, keys, { size: 13, bold: true, color: '#5B6B82' })
        k.s('text', x + 34, y + 40, 162, 76, fields, { size: 13 })
        return id
      }
      // field names are code, the same in every language: only the tables and
      // the relationships are words
      const customer = table(0, 0, t('Customer'), 'PK', 'id\nname\nemail')
      const order = table(340, 0, t('Order'), 'PK\nFK', 'id\ncustomer_id\nplaced_at')
      const line = table(340, 240, t('Order line'), 'PK\nFK\nFK', 'id\norder_id\nproduct_id\nquantity')
      const product = table(680, 240, t('Product'), 'PK', 'id\nname\nprice')
      k.e([customer, 'right'], [order, 'left'], t('places'))
      k.e([order, 'bottom'], [line, 'top'], t('contains'))
      k.e([product, 'left'], [line, 'right'], t('appears in'))
    },
  },
]

export const templateOf = (id: string): Template | undefined => TEMPLATES.find((x) => x.id === id)

const SIDE: Record<Side, [number, number]> = { top: [0.5, 0], right: [1, 0.5], bottom: [0.5, 1], left: [0, 0.5] }

/**
 * Build a template's items, in z-order, with fresh ids and words in the
 * current language. Frames come first in every template, so they sit behind
 * what they hold.
 */
export function buildTemplate(tpl: Template): Item[] {
  const items: Item[] = []
  const shapes = new Map<string, Shape>()
  const end = (v: End) => {
    const [el, side] = typeof v === 'string' ? [v, undefined] : v
    const s = shapes.get(el)!
    const [fx, fy] = side ? SIDE[side] : [0.5, 0.5]
    return { el, ...(side ? { side } : {}), x: s.x + s.w * fx, y: s.y + s.h * fy }
  }
  tpl.build({
    s(kind, x, y, w, h, text, more) {
      const s: Shape = { id: uid('s'), kind, x, y, w, h, ...more }
      if (text) s.text = text
      items.push(s)
      shapes.set(s.id, s)
      return s.id
    },
    e(from, to, text, more) {
      const e: Edge = { id: uid('e'), kind: 'edge', from: end(from), to: end(to), ...more }
      if (text) e.text = text
      items.push(e)
      return e.id
    },
  })
  // frames behind everything else, whatever order a template wrote them in
  return [...items.filter((i) => isShape(i) && i.kind === 'frame'), ...items.filter((i) => !(isShape(i) && i.kind === 'frame'))]
}

// ─────────────────────────────────────────────── pictures and inserting

/** The paper a thumbnail is drawn on: the canvas's, in every theme. */
const PAPER = '#F7F8FA'

/** A template as a standalone SVG, drawn by svg.ts like everything else: the
 *  gallery's live thumbnail. */
export function templateSvg(tpl: Template, measure: Measure, router = NEW_ROUTER): string {
  const shapes = buildTemplate(tpl)
  const page: Page = { id: 'tpl', name: tpl.id, shapes }
  return pageSvg(page, routerFor(shapes, router), measure, { pad: 32, bg: PAPER }).svg
}

/** A page name nothing in the drawing has yet: "Kanban board", then
 *  "Kanban board 2", and so on. */
function freshName(doc: DrawDoc, name: string): string {
  const taken = new Set(doc.pages.map((p) => p.name))
  let n = 1
  let v = name
  while (taken.has(v)) v = `${name} ${++n}`
  return v
}

/**
 * Put a template in the drawing as ONE undo step. On an empty page it goes on
 * that page, where it was laid out; anywhere else it gets a page of its own,
 * named after it, so nothing already drawn moves or is covered. Returns the
 * page it is on and its ids, or null on a locked drawing.
 */
export function insertTemplate(store: Store, tpl: Template): { pageId: string; ids: string[] } | null {
  if (store.readOnly) return null
  const items = buildTemplate(tpl)
  const ids = items.map((i) => i.id)
  if (!store.page.shapes.length) {
    const pageId = store.page.id
    return store.change(() => { store.page.shapes.push(...items) }) ? { pageId, ids } : null
  }
  let pageId = ''
  store.changeDoc(() => {
    const page = addPage(store.doc, freshName(store.doc, t(tpl.name)))
    page.shapes = items
    pageId = page.id
  })
  store.openPage(pageId)
  return { pageId, ids }
}
