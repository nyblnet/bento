// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw commands rig.  node scripts/test-draw-commands.ts
//
// draw/src/commands.ts is the one list the keys, the right-click menu, the
// palette and the ? sheet read. What this rig holds:
//
//   1. A PRINTED KEY IS THE KEY. Every chord a command prints, pressed, runs
//      that command and no other; no two commands claim one chord; no command
//      claims a key the canvas decides by its state (Space, Escape, Tab, the
//      arrows). Shift counts for letters and named keys, and not for
//      punctuation, which a layout types as it likes.
//   2. WHERE A KEY APPLIES. A canvas command runs only with the canvas
//      focused; in a text field only Save does. A ⌘ chord whose command does
//      not apply now is still held back from the browser (⌘D is a bookmark).
//   3. THE KEYCAPS. Exact caps and hints, on a Mac and elsewhere.
//   4. THE PALETTE'S ORDER. Exact ranks for a few queries, in English and by
//      id; what does not apply is not offered; recent first when empty.
//   5. THE MENUS. Every row names a command that exists; what a right-click
//      on a shape, a connector, a selection and paper opens.
//   6. LOCK. Lock and Unlock are one command whose words follow the
//      selection; it is one undo step, and locked items are kept out of
//      what moves, copies and deletes.
//   7. ARRANGE. Its keys (Option+A on a Mac types å, so with Alt the key's
//      place counts), when each applies, one undo step each, and the
//      Arrange submenu of a selection.

import { Store } from '../draw/src/store.ts'
import { FORMAT, ROUTER, VERSION, isEdge, type DrawDoc, type Item, type Shape } from '../draw/src/model.ts'
import {
  GESTURES, MENUS, applies, caps, dispatch, drawCommands, fuzzy, hint, keyLabel, matches, menuFor, rank, withKey, type Command, type Env, type MenuRow,
} from '../draw/src/commands.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const J = (v: unknown): string => JSON.stringify(v)

const rect = (id: string, x: number, over: Record<string, unknown> = {}): Shape => ({ id, kind: 'rect', x, y: 0, w: 100, h: 60, ...over })
const mkDoc = (): DrawDoc => ({
  format: FORMAT, version: VERSION, docId: 'doc-cmd', title: 'T', router: ROUTER,
  pages: [{ id: 'p-1', name: 'Page 1', shapes: [
    rect('a', 0), rect('b', 300), rect('c', 600, { locked: true }),
    { id: 'ab', kind: 'edge', from: { el: 'a', x: 100, y: 30 }, to: { el: 'b', x: 300, y: 30 }, pts: [200, 100] } as Item,
  ] }],
})

/** A canvas that records what it was asked, and edits the store as the real
 *  one does where a row reads the result. */
function rig(): { store: Store; ran: string[]; cmds: Command[]; env: Env } {
  const store = new Store(mkDoc())
  const ran: string[] = []
  const note = (s: string) => (..._a: unknown[]): void => { ran.push(s) }
  const canvas = {
    root: { focus: () => {} }, tool: { t: 'select' }, snap: true, cam: { x: 0, y: 0, z: 1 },
    setTool: (tl: unknown) => ran.push(`tool ${J(tl)}`),
    duplicateSelection: note('duplicate'), deleteSelection: note('delete'), selectAll: note('select-all'),
    editText: (id: string) => ran.push(`edit ${id}`), walkConnectors: (b: boolean) => ran.push(`walk ${b}`),
    walkWaypoints: note('waypoints'), addWaypoint: note('add-waypoint'), restackSelection: (to: string) => ran.push(`restack ${to}`),
    rotate: (by: number) => ran.push(`rotate ${by}`), fit: () => ran.push('fit'), contentBounds: () => ({ x: 0, y: 0, w: 1, h: 1 }),
    zoomAt: (z: number) => ran.push(`zoom ${z}`), viewBox: () => ({ x: 0, y: 0, w: 800, h: 600 }),
    placeAt: (k: string, p: unknown) => ran.push(`place ${k} ${J(p)}`),
    setProps: (props: Record<string, unknown>, only?: (it: Item) => boolean) => {
      store.change(() => {
        for (const it of store.page.shapes) {
          if (!store.selection.has(it.id) || (only && !only(it))) continue
          for (const [k, v] of Object.entries(props)) { if (v === undefined) delete (it as Record<string, unknown>)[k]; else (it as Record<string, unknown>)[k] = v }
        }
      })
      ran.push(`props ${J(props)}`)
    },
  }
  const env: Env = {
    store, canvas: canvas as unknown as Env['canvas'],
    save: (p) => ran.push(`save ${p}`), exportSvg: note('svg'), importDrawio: note('import'), newPage: note('page'), renamePage: note('rename'),
    toggleOutline: note('outline'), outlineOpen: () => false, toggleSnap: note('snap'), copy: (cut) => ran.push(`copy ${cut}`),
    paste: (at) => ran.push(`paste ${J(at)}`), openPalette: note('palette'), openShortcuts: note('shortcuts'), openMenu: note('menu'), here: () => null,
    openKindPicker: note('kind-picker'), toast: (text) => ran.push(`toast ${text}`),
  }
  return { store, ran, cmds: drawCommands(env), env }
}

/** A key press, as a browser would make it for a chord. */
function press(chord: string, over: Partial<KeyboardEvent> = {}): KeyboardEvent & { prevented: boolean } {
  const parts = chord.split('+')
  let key = parts.pop()!
  if (key === 'Plus') key = '+'
  const e = {
    key, metaKey: false, ctrlKey: parts.includes('Mod'), shiftKey: parts.includes('Shift'), altKey: parts.includes('Alt'),
    isComposing: false, prevented: false, preventDefault() { e.prevented = true }, ...over,
  }
  return e as unknown as KeyboardEvent & { prevented: boolean }
}

H('1. a printed key is the key')
{
  const { cmds } = rig()
  const keyed = cmds.filter((c) => c.keys?.length && !c.native)
  ok(keyed.length >= 30, `most commands have keys (${keyed.length})`)
  const wrong: string[] = []
  for (const c of keyed) for (const k of c.keys!) {
    const first = cmds.find((x) => x.keys && !x.native && x.keys.some((kk) => matches(kk, press(k))))
    if (first !== c) wrong.push(`${k} → ${first?.id} (printed on ${c.id})`)
  }
  ok(wrong.length === 0, `every printed chord, pressed, reaches its own command first (${J(wrong)})`)
  const seen = new Map<string, string>()
  const twice: string[] = []
  for (const c of cmds) for (const k of c.keys ?? []) { if (seen.has(k)) twice.push(`${k}: ${seen.get(k)} and ${c.id}`); seen.set(k, c.id) }
  ok(twice.length === 0, `no chord is printed on two commands (${J(twice)})`)
  const canvasOwn = ['Escape', 'Tab', 'Shift+Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Shift+ArrowUp', ' ']
  const stolen = canvasOwn.filter((k) => cmds.some((c) => c.keys?.some((kk) => matches(kk, press(k)))))
  ok(stolen.length === 0, `no command claims a key the canvas decides by its state (${J(stolen)})`)
  ok(matches('E', press('E')) && !matches('E', press('Shift+E')) && matches('Shift+E', press('Shift+E')), 'Shift counts for a letter')
  ok(matches('?', press('?', { shiftKey: true })) && matches('?', press('?')) && matches('<', press('<', { shiftKey: true })), 'and not for punctuation')
  ok(matches('Mod+Z', press('Mod+Z', { ctrlKey: false, metaKey: true })) && matches('Mod+Z', press('Mod+z')) && !matches('Mod+Z', press('Z')), 'Mod is ⌘ or Ctrl, and is required')
  ok(matches('Mod+Shift+Z', { key: 'Z', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false }), '⇧⌘Z arrives as a capital Z and still matches')
  ok(!matches('R', press('Alt+R')) && !matches('Delete', press('Shift+Delete')), 'Alt, and Shift on a named key, make another chord')
  ok(matches('F5', press('F5')) && !matches('F5', press('Shift+F5')) && matches('Shift+F5', press('Shift+F5')) && !matches('F2', press('Shift+F2')), 'every function key is a named key: F5 and Shift+F5 are two chords')
  ok(matches('Mod+Plus', { key: '+', metaKey: false, ctrlKey: true, shiftKey: true, altKey: false }) && matches('Mod+=', press('Mod+=')), 'Plus is the + key')
  // a French keyboard types the digit row's digits with Shift: 1 must still fit the page there
  ok(matches('1', { key: '1', code: 'Digit1', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false } as KeyboardEvent) && matches('1', press('1'))
    && !matches('1', press('Mod+1')) && !matches('Shift+1', press('1')),
    'a digit chord without Shift takes the digit typed with Shift too (AZERTY), and one with Shift needs it')
  const tools = cmds.filter((c) => c.group === 'tools').map((c) => `${c.id}:${c.keys!.join('/')}`)
  ok(J(tools) === J(['tool-select:V', 'tool-pan:H', 'tool-rect:R', 'tool-ellipse:O', 'tool-diamond:D', 'tool-sticky:N', 'tool-text:T', 'tool-frame:F', 'tool-connector:C/A/L',
    // ink's tools (draw-ink), as its own keys had them before the list existed
    'tool-pen:P', 'tool-highlighter:M', 'tool-eraser:X', 'tool-lasso:Shift+V']),
    `the tool letters are the recorded scheme (${J(tools)})`)
  const digits = cmds.filter((c) => c.keys?.some((k) => /^\d$/.test(k))).map((c) => `${c.id}:${c.keys}`)
  ok(J(digits) === J(['fit:1', 'fit-selection:2']), `1 and 2 stay fit and fit the selection (${J(digits)})`)
}

H('2. where a key applies')
{
  const { store, ran, cmds } = rig()
  store.select(['a'])
  let e = press('Mod+D')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && e.prevented && ran.at(-1) === 'duplicate', '⌘D on the canvas duplicates')
  store.select([])
  const n = ran.length
  e = press('Mod+D')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && e.prevented && ran.length === n, '⌘D with nothing selected does nothing, and is still held back from the browser')
  store.select(['a'])
  e = press('Delete')
  ok(!dispatch(cmds, e, { canvas: false, typing: false }) && !e.prevented && ran.length === n, 'Delete away from the canvas is not taken')
  e = press('?')
  ok(dispatch(cmds, e, { canvas: false, typing: false }) && ran.at(-1) === 'shortcuts', '? opens the sheet from anywhere in the app')
  e = press('/')
  ok(!dispatch(cmds, e, { canvas: false, typing: true }) && !e.prevented, '/ typed in a field is a character')
  e = press('Mod+S')
  ok(dispatch(cmds, e, { canvas: false, typing: true }) && ran.at(-1) === 'save false', '⌘S saves from inside a field')
  e = press('Mod+Shift+S')
  ok(dispatch(cmds, e, { canvas: false, typing: true }) && ran.at(-1) === 'save true', '⇧⌘S saves a copy')
  e = press('Mod+K')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && e.prevented && ran.at(-1) === 'palette', '⌘K opens the palette (and not the browser\'s search)')
  e = press('E')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && ran.at(-1) === 'walk false', 'E walks the connectors')
  e = press('Shift+E')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && ran.at(-1) === 'walk true', 'Shift+E walks them back')
  e = press('A')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && ran.at(-1) === 'tool {"t":"edge"}', 'A takes the connector, as in Excalidraw')
  e = press('Shift+F10')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && ran.at(-1) === 'menu', 'Shift+F10 opens the menu')
  e = press('ContextMenu')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && ran.at(-1) === 'menu', 'so does the menu key')
  e = press('Mod+Z')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && e.prevented, '⌘Z with nothing to undo is still the app\'s')
  const composing = press('Mod+D', { isComposing: true })
  ok(!dispatch(cmds, composing, { canvas: true, typing: false }), 'a key that ends an IME composition is not a command')

  const ro = rig()
  ro.store.readOnly = true
  ro.store.select(['a'])
  const before = ro.ran.length
  for (const k of ['Mod+D', 'Delete', 'R', 'Mod+Shift+L', 'Mod+S']) dispatch(ro.cmds, press(k), { canvas: true, typing: false })
  ok(ro.ran.length === before, `a read-only drawing runs no edit by key (${J(ro.ran.slice(before))})`)
  dispatch(ro.cmds, press('V'), { canvas: true, typing: false })
  dispatch(ro.cmds, press('1'), { canvas: true, typing: false })
  ok(J(ro.ran.slice(before)) === J(['tool {"t":"select"}', 'fit']), 'but selects, pans and fits')
}

H('3. keycaps')
{
  ok(J(caps('Mod+Shift+Z', true)) === J(['⇧', '⌘', 'Z']) && J(caps('Mod+Shift+Z', false)) === J(['Ctrl', 'Shift', 'Z']), 'a chord as caps, on a Mac and elsewhere')
  ok(hint('Mod+Shift+L', true) === '⇧⌘L' && hint('Mod+Shift+L', false) === 'Ctrl+Shift+L', 'and as one hint')
  ok(keyLabel('Mod+K', true) === '⌘K' && keyLabel('Mod+K', false) === 'Ctrl+K' && keyLabel('Alt+Shift+T', false) === 'Shift+Alt+T' && keyLabel('?', false) === '?',
    'keyLabel: one way to write a key, ⌘ only on a Mac')
  ok(withKey('Undo', 'Mod+Z', false) === 'Undo (Ctrl+Z)' && withKey('Undo', 'Mod+Z', true) === 'Undo (⌘Z)', 'withKey: a tooltip with its key, Ctrl off a Mac')
  ok(J(['Delete', 'Backspace', 'Enter', 'ContextMenu', 'ArrowLeft', 'Mod+Plus', 'e', 'Shift+F10'].map((k) => caps(k, false).join(' ')))
    === J(['Del', '⌫', '↵', '☰', '←', 'Ctrl +', 'E', 'Shift F10']), 'named keys read as their caps')
  const bad = GESTURES.flatMap((g) => (g.keys ?? []).filter((k) => caps(k).some((c) => !c)))
  ok(bad.length === 0 && GESTURES.every((g) => (g.keys?.length ?? 0) + (g.words?.length ?? 0) > 0), 'every gesture row has keys or words')
}

H('4. the palette')
{
  const { store, cmds } = rig()
  ok(fuzzy('dup', 'Duplicate') > fuzzy('dup', 'Add a waypoint (update)') && fuzzy('xyz', 'Duplicate') === -1, 'a word start beats a run in the middle; a missing letter is no match')
  store.select(['a'])
  ok(rank(cmds, 'dup')[0]?.id === 'duplicate', `"dup" finds Duplicate first (${rank(cmds, 'dup')[0]?.id})`)
  ok(rank(cmds, 'bring front')[0]?.id === 'front', `"bring front" finds Bring to front (${rank(cmds, 'bring front')[0]?.id})`)
  ok(rank(cmds, 'zoom 100')[0]?.id === 'zoom-100', `"zoom 100" finds Zoom to 100% (${rank(cmds, 'zoom 100')[0]?.id})`)
  ok(rank(cmds, 'fit sel')[0]?.id === 'fit-selection', 'by words that are in the id too')
  store.select([])
  const empty = rank(cmds, '')
  ok(!empty.some((c) => c.id === 'duplicate' || c.id === 'delete' || c.menuOnly), 'with nothing selected, Duplicate and Delete are not offered, nor the menu\'s "here" rows')
  ok(rank(cmds, '', ['fit', 'save'])[0]?.id === 'fit' && rank(cmds, '', ['fit', 'save'])[1]?.id === 'save', 'recently run first when the field is empty')
  store.select(['ab'])
  const tips = rank(cmds, 'end tip diamond')
  ok(tips[0]?.id === 'end-diamond', `a connector's tips are found by name (${tips[0]?.id})`)
  ok(rank(cmds, 'route curve')[0]?.id === 'route-curve', 'and its route')
}

H('5. the menus')
{
  const { store, cmds } = rig()
  const ids = new Set(cmds.map((c) => c.id))
  // a submenu may hold submenus (Change shape › Basic › …): every level is read
  const flat = (rows: MenuRow[]): string[] => rows.flatMap((r) => (typeof r === 'string' ? [r] : flat(r.ids)))
  const missing = flat(Object.values(MENUS).flat()).filter((id) => id !== 'sep' && !ids.has(id))
  ok(missing.length === 0, `every row names a command (${J(missing)})`)
  const a = store.page.shapes.find((s) => s.id === 'a')!
  const ab = store.page.shapes.find((s) => s.id === 'ab')!
  ok(menuFor(null, new Set()) === 'paper' && menuFor(a, new Set(['a'])) === 'shape' && menuFor(ab, new Set(['ab'])) === 'edge'
    && menuFor(a, new Set(['a', 'b'])) === 'many' && menuFor(a, new Set(['b'])) === 'shape', 'paper, a shape, a connector, a selection of several')
  ok(MENUS.shape.at(-1) === 'delete' && MENUS.edge.at(-1) === 'delete' && MENUS.many.at(-1) === 'delete', 'Delete is last, where a menu keeps what cannot be taken back')
  store.select(['ab'])
  const route = cmds.find((c) => c.id === 'route-elbow')!
  const curve = cmds.find((c) => c.id === 'route-curve')!
  ok(route.checked!() && !curve.checked!(), 'an elbow connector shows Elbow as its route')
  curve.run()
  const e = store.page.shapes.find((s) => s.id === 'ab')!
  ok(isEdge(e) && e.route === 'curve' && e.pts === undefined && curve.checked!(), 'Curve sets the route and lets go of the waypoints, as the bar does')
  cmds.find((c) => c.id === 'end-none')!.run()
  cmds.find((c) => c.id === 'start-arrow')!.run()
  const e2 = store.page.shapes.find((s) => s.id === 'ab')!
  ok(isEdge(e2) && e2.end === 'none' && e2.start === 'arrow', 'tips are set; a default is not written')
  cmds.find((c) => c.id === 'end-arrow')!.run()
  ok(!('end' in store.page.shapes.find((s) => s.id === 'ab')!), 'the end\'s default arrow is the absence of `end`')
}

H('6. lock')
{
  const { store, cmds } = rig()
  const lock = cmds.find((c) => c.id === 'lock')!
  store.select(['a'])
  ok(lock.title() === 'Lock' && applies(lock), 'an unlocked selection offers Lock')
  const depth = store.undoDepth
  lock.run()
  ok(store.page.shapes.find((s) => s.id === 'a')!.locked === true && store.undoDepth === depth + 1, 'Lock is one undo step')
  ok(lock.title() === 'Unlock', 'and then offers Unlock')
  for (const id of ['duplicate', 'delete', 'cut', 'copy']) ok(!cmds.find((c) => c.id === id)!.enabled!(), `${id} cannot take a locked item`)
  ok(!applies(cmds.find((c) => c.id === 'turn-right')!), 'nor can a turn')
  store.select(['a', 'b'])
  ok(lock.title() === 'Lock' && cmds.find((c) => c.id === 'duplicate')!.enabled!(), 'a selection with something unlocked in it offers Lock, and copies what is free')
  lock.run()
  ok(['a', 'b'].every((id) => store.page.shapes.find((s) => s.id === id)!.locked === true), 'locking it locks all of it')
  lock.run()
  ok(['a', 'b'].every((id) => !('locked' in store.page.shapes.find((s) => s.id === id)!)), 'unlocking removes the key: unlocked is the default and is not written')
  store.undo()
  ok(['a', 'b'].every((id) => store.page.shapes.find((s) => s.id === id)!.locked === true), 'undo locks them again')
}

H('7. arrange')
{
  const { store, cmds } = rig()
  const cmd = (id: string): Command => cmds.find((c) => c.id === id)!
  const mac = { key: 'å', code: 'KeyA', metaKey: false, ctrlKey: false, shiftKey: false, altKey: true }
  ok(matches('Alt+A', mac) && !matches('A', mac) && !matches('Alt+A', { ...mac, code: 'KeyS' }), 'Option+A on a Mac (å) is Alt+A, by the key\'s place')
  ok(matches('Alt+Shift+H', { key: 'Ó', code: 'KeyH', metaKey: false, ctrlKey: false, shiftKey: true, altKey: true }), 'and Option+Shift+H is Alt+Shift+H')
  store.select(['a'])
  ok(!applies(cmd('align-left')) && !applies(cmd('distribute-x')) && !applies(cmd('group')), 'one shape outside a frame: nothing to align, distribute or group')
  store.select(['a', 'b'])
  ok(applies(cmd('align-left')) && !applies(cmd('distribute-x')) && applies(cmd('arrange-grid')) && applies(cmd('group')) && !applies(cmd('ungroup')), 'two: align, a grid, group; distribute needs three')
  store.select(['a', 'b', 'ab'])
  const depth = store.undoDepth
  // Alt alone is the browser's (Alt+D the address bar, Alt+H/V/S Firefox's menus)
  let e = press('Alt+D')
  ok(!dispatch(cmds, e, { canvas: true, typing: false }) && !e.prevented && store.undoDepth === depth, 'Alt+D is left to the browser: no align, not held back')
  ok(['A', 'H', 'D', 'W', 'V', 'S', 'X', 'Y', 'T'].every((k) => !cmds.some((c) => c.keys?.includes(`Alt+${k}`))), 'no command takes Alt and a letter alone')
  e = press('Alt+Shift+W')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && store.undoDepth === depth, 'Alt+Shift+W with everything already at the top changes nothing')
  e = press('Alt+Shift+D')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && e.prevented && J(store.page.shapes.filter((x) => x.kind === 'rect').map((x) => (x as Shape).x)) === J([300, 300, 600])
    && store.undoDepth === depth + 1, 'Alt+Shift+D aligns the selection right, in one undo step; the shape outside it stays')
  e = press('Mod+G')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && e.prevented, '⌘G groups')
  const g = store.page.shapes.find((x) => x.id === 'a')!.group
  ok(typeof g === 'string' && ['a', 'b', 'ab'].every((id) => store.page.shapes.find((x) => x.id === id)!.group === g) && !applies(cmd('group')) && applies(cmd('ungroup')),
    'all three share one new group; grouping again is not offered, ungrouping is')
  e = press('Mod+Shift+G')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && store.page.shapes.every((x) => !('group' in x)), '⇧⌘G ungroups, and the key goes')
  store.select([])
  e = press('Mod+G')
  ok(dispatch(cmds, e, { canvas: true, typing: false }) && e.prevented, '⌘G with nothing to group is still held back from the browser\'s Find')
  const arrange = MENUS.many.find((r): r is { sub: string; ids: string[] } => typeof r === 'object' && r.sub === 'Arrange')
  ok(!!arrange && ['align-left', 'align-bottom', 'distribute-x', 'distribute-y', 'arrange-grid', 'match-width', 'match-height', 'match-size'].every((id) => arrange.ids.includes(id))
    && MENUS.many.includes('group') && MENUS.many.includes('ungroup'), 'a selection\'s menu has Arrange, Group and Ungroup')
}

console.log(`\ntest-draw-commands: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`)
if (failures) process.exit(1)
