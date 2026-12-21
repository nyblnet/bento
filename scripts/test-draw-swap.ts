// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw Change shape rig.  node scripts/test-draw-swap.ts
//
// draw/src/swap.ts turns a shape into another kind in place, and commands.ts
// offers it as the right-click menu's Change shape and the palette's "Change
// shape…". What this rig holds:
//
//   1. WHICH KINDS. Every kind listed in a picker group, and no frame, no
//      kind this build does not know (a newer build's ink or image), no
//      connector; the groups are the Shapes menu's and the whiteboard's.
//   2. ONLY THE KIND CHANGES. Id, box, turn, text, every style key, a group,
//      a key this build does not know and the page order are kept, byte for
//      byte; every selected candidate changes, nothing else does.
//   3. WHAT IS REFUSED. Frames, connectors, unknown kinds and locked items
//      are left as they were; the locked ones are counted; a frame or an
//      unknown kind is never a target. A shape without words does not become
//      free text (an invisible box), and is counted.
//   4. ONE UNDO STEP, through the store and through the command: undo gives
//      the rectangle back. A read-only drawing offers nothing; a selection of
//      locked shapes dims it and the menu says what it left.
//   5. CONNECTORS ARE DERIVED. A glued end keeps its el, side and `at`; a
//      side-pinned end still leaves by that side, now from the diamond's
//      vertex; an end that rides the outline meets the diamond's edge, not
//      the old box.
//   6. THE MENUS. Change shape is on a shape's and a selection's menu,
//      picker first, then a submenu per group, each row a kind with its
//      outline; never on a connector's; the row of the kind in force is
//      checked. The saved file keeps the new kind and the unknown key.

import { Store } from '../draw/src/store.ts'
import { FORMAT, ROUTER, VERSION, parseDoc, type DrawDoc, type Edge, type Item, type Page, type Shape } from '../draw/src/model.ts'
import { KINDS } from '../draw/src/kinds.ts'
import { routeEdge } from '../draw/src/router.ts'
import {
  NO_SWAP, SWAP_SETS, canSwap, canSwapNow, changeKind, kindIcon, swapCandidates, swapCurrent, swapKind, swapTargets, swappable,
} from '../draw/src/swap.ts'
import { MENUS, applies, drawCommands, type Command, type Env, type MenuRow } from '../draw/src/commands.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const J = (v: unknown): string => JSON.stringify(v)
const S = (...ids: string[]): Set<string> => new Set(ids)

const R = (id: string, x: number, y: number, over: Record<string, unknown> = {}): Shape => ({ id, kind: 'rect', x, y, w: 140, h: 80, ...over })
const pg = (...shapes: Item[]): Page => ({ id: 'p', name: 'P', shapes: JSON.parse(JSON.stringify(shapes)) as Item[] })
const by = (p: Page, id: string): Item => p.shapes.find((s) => s.id === id)!

H('1. which kinds')
{
  const targets = swapTargets()
  const listed = Object.keys(KINDS).filter((k) => KINDS[k].set && k !== 'frame')
  ok(J(targets) === J(listed), `every kind in a picker group, in kinds.ts order, and no frame (${targets.length})`)
  ok(!swapKind('frame') && !swapKind('edge') && !swapKind('ink') && !swapKind('image') && !swapKind('hologram') && !swapKind('toString') && !swapKind('__proto__'),
    'never a frame, a connector, ink, an image, a kind this build does not know, or a name off Object\'s prototype')
  ok(['rect', 'diamond', 'decision', 'sticky', 'text', 'cloud', 'actor'].every(swapKind), 'basic, flowchart, UML, network, sticky notes and free text are boxes')
  ok(J(SWAP_SETS.map(([s]) => s)) === J(['basic', 'flow', 'uml', 'net', 'board']) && SWAP_SETS.every(([s]) => swapTargets(s).length > 0)
    && SWAP_SETS.reduce((n, [s]) => n + swapTargets(s).length, 0) === targets.length, 'five groups, none empty, and together every target once')
  ok(NO_SWAP.has('frame'), 'a frame is named as never swapped')
  const ico = kindIcon('decision')
  ok(/^<svg [^<>]*aria-hidden="true"><path d="M[^"<>]+" [^<>]*\/><\/svg>$/.test(ico) && kindIcon('nope') === kindIcon('rect'), 'an icon is one path of our own; an unknown name draws the rectangle')
}

H('2. only the kind changes')
{
  const full = R('a', 10, 20, {
    rot: 30, text: 'Approved?', fill: '#FFE08A', stroke: '#112233', sw: 3, dash: 'dashed', color: '#334455', size: 18,
    bold: true, align: 'left', opacity: 0.8, group: 'g1', future: { keep: [1, 2] }, labelAt: 0.3,
  })
  const p = pg(full, R('b', 300, 20), R('c', 600, 20))
  const before = J(p.shapes)
  const r = changeKind(p, S('a', 'b'), 'decision')
  ok(J(r) === J({ changed: ['a', 'b'], locked: [], blank: [] }), `both selected shapes change (${J(r)})`)
  const want = JSON.parse(before) as Shape[]
  want[0].kind = 'decision'
  want[1].kind = 'decision'
  ok(J(p.shapes) === J(want), 'id, box, turn, text, every style key, the group, an unknown key and the order are kept, byte for byte')
  ok(by(p, 'c').kind === 'rect', 'what is not selected is not touched')
  const again = changeKind(p, S('a', 'b'), 'decision')
  ok(again.changed.length === 0 && J(p.shapes) === J(want), 'the kind already in force changes nothing')
  ok(swapCurrent(p, S('a', 'b')) === 'decision' && swapCurrent(p, S('a', 'c')) === null && swapCurrent(p, S()) === null, 'the kind in force: one, or none when they differ')
}

H('3. what is refused')
{
  const p = pg(
    R('a', 0, 0), R('L', 200, 0, { locked: true }), { id: 'F', kind: 'frame', x: 0, y: 200, w: 400, h: 300 } as Shape,
    { id: 'I', kind: 'ink', x: 0, y: 600, w: 50, h: 50, pts: [0, 0, 5, 5] } as Shape,
    { id: 'e', kind: 'edge', from: { el: 'a', x: 140, y: 40 }, to: { el: 'L', x: 200, y: 40 } } as Edge,
  )
  const before = J(p.shapes)
  ok(J(swapCandidates(p, S('a', 'L', 'F', 'I', 'e')).map((s) => s.id)) === J(['a', 'L']), 'of a shape, a locked one, a frame, ink and a connector, only the two boxes are candidates')
  ok(!swappable(by(p, 'F')) && !swappable(by(p, 'I')) && !swappable(by(p, 'e')) && swappable(by(p, 'L')), 'frame, ink and connector are not swappable; locked is, and is then refused')
  ok(!canSwap(p, S('F', 'I', 'e')) && canSwap(p, S('L')) && !canSwapNow(p, S('L')) && canSwapNow(p, S('a', 'L')), 'applies to a locked box, but cannot run on locked boxes alone')
  const r = changeKind(p, S('a', 'L', 'F', 'I', 'e'), 'ellipse')
  ok(J(r) === J({ changed: ['a'], locked: ['L'], blank: [] }), `the shape changes, the locked one is counted (${J(r)})`)
  const after = JSON.parse(before) as Item[]
  after[0].kind = 'ellipse'
  ok(J(p.shapes) === J(after), 'the locked box, the frame, the ink and the connector are exactly as they were')
  const q = pg(R('a', 0, 0))
  ok(changeKind(q, S('a'), 'frame').changed.length === 0 && changeKind(q, S('a'), 'ink').changed.length === 0
    && changeKind(q, S('a'), 'edge').changed.length === 0 && changeKind(q, S('a'), 'constructor').changed.length === 0 && by(q, 'a').kind === 'rect',
  'a shape never becomes a frame, an unknown kind, a connector or a prototype name')
  // free text is only its words: a shape with none would be an invisible box
  const w = pg(R('a', 0, 0), R('b', 200, 0, { text: 'Hi' }), R('c', 400, 0, { text: '' }))
  const rt = changeKind(w, S('a', 'b', 'c'), 'text')
  ok(J(rt) === J({ changed: ['b'], locked: [], blank: ['a', 'c'] }) && by(w, 'a').kind === 'rect' && by(w, 'c').kind === 'rect' && by(w, 'b').kind === 'text',
    `a shape with words becomes free text; one without stays as it was, and is counted (${J(rt)})`)
  ok(changeKind(w, S('a'), 'sticky').changed.length === 1, 'and a shape without words may still become any box (a sticky note)')
}

/** A store and the command list, as test-draw-commands.ts builds them. */
function rig(doc: DrawDoc): { store: Store; ran: string[]; cmds: Command[]; cmd: (id: string) => Command } {
  const store = new Store(doc)
  const ran: string[] = []
  const note = (s: string) => (): void => { ran.push(s) }
  const canvas = { root: { focus: () => {} }, tool: { t: 'select' }, snap: true, cam: { x: 0, y: 0, z: 1 } }
  const env = {
    store, canvas, save: note('save'), exportSvg: note('svg'), importDrawio: note('import'), newPage: note('page'), renamePage: note('rename'),
    toggleOutline: note('outline'), outlineOpen: () => false, toggleSnap: note('snap'), copy: note('copy'), paste: note('paste'),
    openPalette: note('palette'), openShortcuts: note('shortcuts'), openMenu: note('menu'), here: () => null,
    openKindPicker: note('kind-picker'), toast: (text: string) => ran.push(`toast ${text}`),
  } as unknown as Env
  const cmds = drawCommands(env)
  return { store, ran, cmds, cmd: (id) => cmds.find((c) => c.id === id)! }
}
const mkDoc = (shapes: Item[], readonly = false): DrawDoc => ({
  format: FORMAT, version: VERSION, docId: 'doc-swap', title: 'T', router: ROUTER, ...(readonly ? { readonly: true } : {}),
  pages: [{ id: 'p-1', name: 'Page 1', shapes: JSON.parse(JSON.stringify(shapes)) as Item[] }],
})

H('4. one undo step')
{
  const { store, ran, cmd } = rig(mkDoc([R('a', 0, 0, { text: 'Approved?' }), R('b', 300, 0), R('L', 600, 0, { locked: true }), { id: 'F', kind: 'frame', x: 0, y: 300, w: 300, h: 200 } as Shape]))
  const before = J(store.page.shapes)
  store.select(['a', 'b', 'F'])
  const d0 = store.undoDepth
  const dec = cmd('shape-decision')
  ok(applies(dec) && applies(cmd('change-shape')) && !dec.checked!(), 'with shapes selected Change shape applies, and Decision is not yet checked')
  dec.run()
  ok(store.undoDepth === d0 + 1 && ['a', 'b'].every((id) => by(store.page, id).kind === 'decision') && by(store.page, 'F').kind === 'frame' && dec.checked!(),
    'two shapes become decisions in ONE undo step; the frame in the selection stays a frame; Decision is now checked')
  store.undo()
  ok(J(store.page.shapes) === before, 'one undo gives both rectangles back, exactly')
  store.redo()
  ok(by(store.page, 'a').kind === 'decision', 'and redo makes them decisions again')
  // a locked shape is left, and the person is told
  store.select(['b', 'L'])
  ran.length = 0
  cmd('shape-ellipse').run()
  ok(by(store.page, 'b').kind === 'ellipse' && by(store.page, 'L').kind === 'rect' && ran.some((r) => /^toast .*\(1\)/.test(r)),
    `the locked one stays a rectangle, and a note says one was left (${J(ran)})`)
  // a shape without words does not become free text, and the person is told
  store.select(['a', 'b'])
  ran.length = 0
  cmd('shape-text').run()
  ok(by(store.page, 'a').kind === 'text' && by(store.page, 'b').kind === 'ellipse' && ran.some((r) => /^toast Shapes without text .*\(1\)/.test(r)),
    `Text: the shape with words becomes free text, the one without stays, and a note says so (${J(ran)})`)
  store.undo()
  store.select(['L'])
  ok(cmd('change-shape').when!() && !applies(cmd('change-shape')) && !applies(cmd('shape-ellipse')), 'a locked shape alone: Change shape is shown, dimmed')
  store.select(['F'])
  ok(!cmd('change-shape').when!() && !cmd('shape-rect').when!(), 'a frame alone: no Change shape at all')
  store.select(['b'])
  cmd('change-shape').run()
  ok(ran.includes('kind-picker'), 'the palette\'s Change shape… opens the kind picker')
  ok(cmd('change-shape').menuOnly !== true && cmd('shape-rect').menuOnly === true, 'the palette offers the picker, not fifty rows of kinds')

  const ro = rig(mkDoc([R('a', 0, 0)], true))
  ro.store.select(['a'])
  ok(ro.store.readOnly && !applies(ro.cmd('change-shape')) && !applies(ro.cmd('shape-diamond')), 'a read-only drawing offers no Change shape')
  ro.cmd('shape-diamond').run()
  ok(by(ro.store.page, 'a').kind === 'rect', 'and run anyway, it changes nothing')
}

H('5. connectors are derived')
{
  const shapes: Item[] = [
    R('a', 0, 0), R('q', 300, 0),
    { id: 'pin', kind: 'edge', from: { el: 'a', side: 'right', x: 140, y: 40 }, to: { el: 'q', side: 'left', x: 300, y: 40 } } as Edge,
    { id: 'ride', kind: 'edge', route: 'straight', from: { el: 'q', x: 370, y: 40 }, to: { x: 600, y: 200 } } as Edge,
    { id: 'at', kind: 'edge', from: { el: 'q', at: [1, 0.25], x: 440, y: 20 }, to: { x: 700, y: 20 } } as Edge,
  ]
  const { store, cmd } = rig(mkDoc(shapes))
  const route = (id: string) => {
    const page = store.page
    const get = (sid: string): Shape | undefined => page.shapes.find((s): s is Shape => s.id === sid && s.kind !== 'edge')
    return routeEdge(page.shapes.find((s) => s.id === id) as Edge, get, ROUTER, () => page.shapes.filter((s): s is Shape => s.kind !== 'edge'))
  }
  const rideRect = route('ride').a
  const ends = J(store.page.shapes.filter((s) => s.kind === 'edge').map((e) => [(e as Edge).from, (e as Edge).to]))
  store.select(['q'])
  cmd('shape-decision').run()
  ok(J(store.page.shapes.filter((s) => s.kind === 'edge').map((e) => [(e as Edge).from, (e as Edge).to])) === ends, 'every connector end is stored as it was: el, side and at')
  const pin = route('pin')
  ok(pin.b.x === 300 && pin.b.y === 40 && pin.db.x > 0 && pin.db.y === 0, `the side-pinned end still arrives from the left, at the diamond's left vertex (${J(pin.b)})`)
  const ride = route('ride').a
  const onDiamond = Math.abs(ride.x - 370) / 70 + Math.abs(ride.y - 40) / 40
  const onBox = Math.abs(rideRect.y - 80) < 0.01
  ok(onBox && Math.abs(onDiamond - 1) < 0.02 && ride.x < rideRect.x, `the end that rides the outline moves from the box's bottom (${J(rideRect)}) onto the diamond's edge (${J(ride)}, |x|/a+|y|/b = ${onDiamond.toFixed(3)})`)
  const at = route('at').a
  ok(at.x === 440 && at.y === 20, `an end pinned at a point of the box keeps that point (${J(at)})`)
  const r1 = J(route('ride')), r2 = J(route('ride'))
  ok(r1 === r2, 'and the new route is the same bytes twice')
}

H('6. the menus')
{
  const flat = (rows: MenuRow[]): string[] => rows.flatMap((r) => (typeof r === 'string' ? [r] : flat(r.ids)))
  const sub = (rows: MenuRow[], name: string) => rows.find((r): r is { sub: string; ids: MenuRow[] } => typeof r === 'object' && r.sub === name)
  const shape = sub(MENUS.shape, 'Change shape'), many = sub(MENUS.many, 'Change shape')
  ok(!!shape && !!many && !sub(MENUS.edge, 'Change shape') && !sub(MENUS.paper, 'Change shape'), 'on a shape\'s and a selection\'s menu; not on a connector\'s or the paper\'s')
  ok(shape!.ids[0] === 'change-shape' && shape!.ids[1] === 'sep'
    && J(shape!.ids.slice(2).map((r) => (r as { sub: string }).sub)) === J(SWAP_SETS.map(([, en]) => en)),
  'the picker first, then a submenu per group')
  ok(J(flat(shape!.ids).filter((id) => id.startsWith('shape-'))) === J(swapTargets().map((k) => `shape-${k}`)), 'every target kind is a row, once')
  const { cmds, store } = rig(mkDoc([R('a', 0, 0)]))
  store.select(['a'])
  const ids = new Set(cmds.map((c) => c.id))
  ok(flat(shape!.ids).every((id) => id === 'sep' || ids.has(id)), 'every row names a command')
  ok(cmds.filter((c) => c.id.startsWith('shape-')).every((c) => /^<svg /.test(c.icon!()) && c.short!().length > 0), 'every kind row has its outline and its name')
  ok(cmds.find((c) => c.id === 'shape-rect')!.checked!() && !cmds.find((c) => c.id === 'shape-diamond')!.checked!(), 'the row of the kind in force is checked')
  // the saved file keeps the new kind, and what this build does not know
  const live = rig(mkDoc([R('a', 0, 0, { future: 'kept' })]))
  live.store.select(['a'])
  live.cmd('shape-cloud').run()
  const back = parseDoc(JSON.stringify(live.store.doc))
  const s = 'doc' in back ? back.doc.pages[0].shapes[0] : null
  ok(!!s && s.kind === 'cloud' && s.future === 'kept', `a save keeps the new kind and the unknown key (${J(s)})`)
}

console.log(`\ntest-draw-swap: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`)
if (failures) process.exit(1)
