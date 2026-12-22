// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Commands: ONE list for the keyboard, the right-click menu, the ⌘K palette
// and the ? sheet.
//
// Each command is declared once: its id, its words, its keys, when it applies
// and what it does. Four readers share the list (slides/src/editor/commands.ts
// is the same arrangement):
//
//   the keys     `dispatch` runs the command whose chord a key press is. The
//                chord is DATA (`keys`), and the same data is what the menu
//                and the sheet print, so a shortcut cannot say one key and do
//                another. scripts/test-draw-commands.ts presses every printed
//                chord and checks the command it names is the one that runs.
//   the menu     `MENUS` lists, by id, what a right-click on a shape, a
//                connector, a selection or empty paper offers (ctxmenu.ts).
//   the palette  searches every command that applies now (palette.ts).
//   the sheet    lists every command with keys, by group (shortcuts.ts).
//
// WHAT IS NOT HERE. Keys whose meaning depends on the canvas's state stay in
// canvas.ts onKey: Space (pan while held), Escape (cancel a drag, drop the
// tool, the waypoint, then the selection), Tab (walk the shapes), the arrows
// (nudge the waypoint, the selection or the camera), Delete on a chosen
// waypoint, Enter with a shape in hand, and quick-connect's Ctrl/Cmd+arrow
// and Alt+arrow. The sheet lists them as prose
// (`GESTURES`). ⌘C, ⌘X and ⌘V are the browser's own copy, cut and paste
// events (main.ts), so their commands are `native`: printed, never dispatched.
//
// LABELS. `en` is the English, through msg() so the i18n sweep collects it;
// `title()` is what is shown, translated when it is called (never at module
// scope). A command whose words depend on the drawing (Lock or Unlock) has a
// `title` of its own.

import type { Canvas, Tool } from './canvas.ts'
import type { Store } from './store.ts'
import type { Item, Pt, RouteKind, Tip } from './model.ts'
import { isEdge, isShape, itemOf, uid } from './model.ts'
import { kindOf } from './kinds.ts'
import { linkable } from './keylink.ts'
import {
  align, canAlign, canDistribute, canGroup, canArrangeGrid, canMatch, canUngroup, distribute, arrangeGrid, group, matchSize, ungroup,
  type AlignHow,
} from './arrange.ts'
import { SWAP_SETS, canSwap, canSwapNow, changeKind, kindIcon, swapCandidates, swapTargets } from './swap.ts'
import { msg } from './msg.ts'
import { t } from './i18n.ts'

export type Group = 'tools' | 'edit' | 'connector' | 'arrange' | 'view' | 'file' | 'help'

/** The groups of the sheet and the palette, in the order they are shown. */
export const GROUPS: Array<[Group, string]> = [
  ['tools', msg('Tools')], ['edit', msg('Edit')], ['connector', msg('Connectors')], ['arrange', msg('Arrange')],
  ['view', msg('View')], ['file', msg('File')], ['help', msg('Help')],
]

export interface Command {
  id: string
  group: Group
  /** English, for searching in English whatever the language */
  en: string
  /** what is shown, translated now */
  title: () => string
  /** a shorter name inside a submenu ("Straight" under "Route") */
  short?: () => string
  /** chords that run it, e.g. 'Mod+Shift+Z'; the first is the one printed in a menu */
  keys?: string[]
  /** keys the browser's own events handle (copy, cut, paste): printed, never dispatched */
  native?: boolean
  /** 'app': runs wherever focus is (not in a text field unless `inField`);
   *  'canvas' (default): only while the canvas has focus */
  scope?: 'app' | 'canvas'
  inField?: boolean
  /** applies right now: offered by the palette and the menu, and run by its keys */
  when?: () => boolean
  /** applies, but cannot run now: a menu shows it dimmed */
  enabled?: () => boolean
  /** the option in force, for a menu's radio rows */
  checked?: () => boolean
  /** shown in red, and last, in a menu */
  danger?: boolean
  /** not offered by the palette (a menu's "here" rows) */
  menuOnly?: boolean
  /** a small picture for a menu row (a kind's outline); our markup only */
  icon?: () => string
  run: () => void
}

export const applies = (c: Command): boolean => (c.when?.() ?? true) && (c.enabled?.() ?? true)

// ──────────────────────────────────────────────────────────────── chords

/** ⌘ on a Mac, Ctrl elsewhere. */
export const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')

const NAMED = new Set(['Delete', 'Backspace', 'Enter', 'Escape', 'Tab', 'ContextMenu', 'F2', 'F10', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])
/** chord words that stand for a character `+` would split */
const CHAR: Record<string, string> = { Plus: '+' }

interface Chord { mod: boolean; shift: boolean; alt: boolean; key: string }

export function parseChord(chord: string): Chord {
  const parts = chord.split('+')
  const key = parts.pop()!
  return { mod: parts.includes('Mod'), shift: parts.includes('Shift'), alt: parts.includes('Alt'), key: CHAR[key] ?? key }
}

/** Does this key press play `chord`? Shift counts for letters and named
 *  keys; for punctuation it is part of how the character is typed on a given
 *  layout ('?' is Shift+/ on one keyboard and not on another), so there it
 *  is ignored. A digit is between: on a French keyboard the digit row types
 *  digits only with Shift, so a chord without Shift takes the digit either
 *  way, and one with Shift needs it. */
export function matches(chord: string, e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'> & { code?: string }): boolean {
  const c = parseChord(chord)
  if ((e.metaKey || e.ctrlKey) !== c.mod || e.altKey !== c.alt) return false
  // every function key is a named key: F5 and Shift+F5 are two chords
  if (NAMED.has(c.key) || /^F\d{1,2}$/.test(c.key)) return e.key === c.key && e.shiftKey === c.shift
  if (/^[a-z0-9]$/i.test(c.key)) {
    const digit = /\d/.test(c.key)
    if (digit ? c.shift && !e.shiftKey : e.shiftKey !== c.shift) return false
    // Option+A on a Mac types å: with Alt, the key's place is what counts
    const code = digit ? `Digit${c.key}` : `Key${c.key.toUpperCase()}`
    return e.key.toLowerCase() === c.key.toLowerCase() || (c.alt && e.code === code)
  }
  return e.key === c.key
}

const GLYPH_MAC: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥' }
const WORD: Record<string, string> = {
  Delete: 'Del', Backspace: '⌫', Enter: '↵', Escape: 'Esc', ContextMenu: '☰', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Plus: '+',
}

/** A chord as keycaps, one per key: 'Mod+Shift+Z' → ['⇧', '⌘', 'Z'] on a Mac,
 *  ['Ctrl', 'Shift', 'Z'] elsewhere. */
export function caps(chord: string, mac = MAC): string[] {
  const parts = chord.split('+')
  const key = parts.pop()!
  const mods = mac ? ['Shift', 'Alt', 'Mod'].filter((m) => parts.includes(m)).map((m) => GLYPH_MAC[m])
    : ['Mod', 'Shift', 'Alt'].filter((m) => parts.includes(m)).map((m) => (m === 'Mod' ? 'Ctrl' : m))
  const k = WORD[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  return [...mods, k]
}

/** THE way a key is written anywhere in draw's chrome (a menu row, a
 *  tooltip, an aria-label): '⇧⌘Z' on a Mac, 'Ctrl+Shift+Z' elsewhere. Mod is
 *  ⌘ on a Mac and Ctrl everywhere else, so no label says ⌘ to a Windows or
 *  Linux reader. Every chord shown is written through this (or `caps`, its
 *  keycaps form); never type '⌘' into a string. */
export const keyLabel = (chord: string, mac = MAC): string => caps(chord, mac).join(mac ? '' : '+')
/** The old name of keyLabel. */
export const hint = keyLabel
/** A tooltip or an aria-label with its key: 'Undo (Ctrl+Z)', 'Undo (⌘Z)'. */
export const withKey = (label: string, chord: string, mac = MAC): string => `${label} (${keyLabel(chord, mac)})`

/**
 * Run the first command this key press is a chord of. `where` says whether
 * the canvas has focus and whether a text field does. A ⌘/Ctrl chord the app
 * declares stays the app's even when its command does not apply right now:
 * ⌘D with nothing selected must not become the browser's bookmark. True when
 * the press was the app's (it ran, or it was held back).
 */
export function dispatch(cmds: readonly Command[], e: KeyboardEvent, where: { canvas: boolean; typing: boolean }): boolean {
  if (e.isComposing) return false
  const mod = e.metaKey || e.ctrlKey
  let owned = false
  for (const c of cmds) {
    if (!c.keys || c.native) continue
    if (!where.canvas && c.scope !== 'app') continue
    if (where.typing && !c.inField) continue
    if (!c.keys.some((k) => matches(k, e))) continue
    if (!applies(c)) { owned ||= mod; continue }
    e.preventDefault()
    c.run()
    return true
  }
  if (owned) e.preventDefault()
  return owned
}

// ──────────────────────────────────────────────────────────────── search

/**
 * Subsequence score: every character of the query appears in order; runs and
 * word starts score higher. -1 = no match.
 */
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '')
  const s = text.toLowerCase()
  if (!q) return 0
  let score = 0, at = -1, run = 0
  for (const ch of q) {
    const i = s.indexOf(ch, at + 1)
    if (i < 0) return -1
    run = i === at + 1 ? run + 1 : 0
    score += 1 + run * 2 + (i === 0 || /[\s\-—·(:/]/.test(s[i - 1]) ? 3 : 0)
    at = i
  }
  return score - s.length * 0.01
}

/** What the palette lists for a query: every command that applies, best
 *  match first; with no query, the recently run first, then in list order.
 *  Matched on the shown words, the English and the id, so a habit from
 *  another tool ("bring to front", "z order") finds the command. */
export function rank(cmds: readonly Command[], query: string, recent: readonly string[] = []): Command[] {
  const live = cmds.filter((c) => !c.menuOnly && applies(c))
  if (!query.trim()) {
    const r = (c: Command): number => { const i = recent.indexOf(c.id); return i < 0 ? 1e9 : i }
    return live.map((c, i) => ({ c, i })).sort((a, b) => r(a.c) - r(b.c) || a.i - b.i).map((x) => x.c)
  }
  return live
    .map((c, i) => ({ c, i, s: Math.max(fuzzy(query, c.title()), fuzzy(query, c.en), fuzzy(query, c.id.replace(/-/g, ' ')) - 1) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.c)
}

// ──────────────────────────────────────────────────────────────── menus

/** A row of a context menu: a command id, a separator, or a submenu (whose
 *  rows may hold separators and submenus too). */
export type MenuRow = string | 'sep' | { sub: string; ids: MenuRow[] }

/** The Arrange submenu. */
const ARRANGE = [
  'align-left', 'align-center', 'align-right', 'sep', 'align-top', 'align-middle', 'align-bottom', 'sep',
  'distribute-x', 'distribute-y', 'arrange-grid', 'sep', 'match-width', 'match-height', 'match-size',
]

const TIPS: Array<[Tip, string]> = [['none', msg('No tip')], ['arrow', msg('Arrow')], ['triangle', msg('Triangle')], ['dot', msg('Dot')], ['diamond', msg('Diamond')], ['bar', msg('Bar')]]
const ROUTES: Array<[RouteKind, string]> = [['elbow', msg('Elbow')], ['straight', msg('Straight')], ['curve', msg('Curve')]]
/** What "Add here" offers: the kinds people reach for first. The rest are in
 *  the Shapes menu. */
const HERE = ['rect', 'round', 'ellipse', 'diamond', 'sticky', 'text', 'frame']

/** The Change shape submenu: the searchable picker first, then every kind a
 *  shape may become, by group (swap.ts). */
const CHANGE: MenuRow[] = ['change-shape', 'sep', ...SWAP_SETS.map(([set, en]) => ({ sub: en, ids: swapTargets(set).map((k) => `shape-${k}`) }))]

/** What a right-click offers, by what is under the pointer. A row whose
 *  command does not apply is left out, and so is a submenu left empty. */
export const MENUS: Record<'shape' | 'edge' | 'many' | 'paper', MenuRow[]> = {
  shape: ['edit-label', { sub: msg('Change shape'), ids: CHANGE }, 'sep', 'cut', 'copy', 'paste', 'duplicate', 'sep', { sub: msg('Arrange'), ids: ARRANGE }, 'front', 'back', 'ungroup', 'lock', 'sep', 'fit-selection', 'sep', 'delete'],
  edge: [
    'edit-label', 'add-waypoint',
    { sub: msg('Route'), ids: ROUTES.map(([r]) => `route-${r}`) },
    { sub: msg('Start tip'), ids: TIPS.map(([v]) => `start-${v}`) },
    { sub: msg('End tip'), ids: TIPS.map(([v]) => `end-${v}`) },
    'sep', 'cut', 'copy', 'duplicate', 'sep', 'front', 'back', 'ungroup', 'lock', 'sep', 'delete',
  ],
  many: [
    'cut', 'copy', 'paste', 'duplicate', 'sep',
    { sub: msg('Arrange'), ids: ARRANGE },
    { sub: msg('Change shape'), ids: CHANGE },
    { sub: msg('Route'), ids: ROUTES.map(([r]) => `route-${r}`) },
    'group', 'ungroup', 'front', 'back', 'lock', 'sep', 'fit-selection', 'sep', 'delete',
  ],
  paper: [
    'paste', 'select-all', 'sep',
    { sub: msg('Add here'), ids: HERE.map((k) => `add-${k}`) },
    'sep', 'fit', 'zoom-100', 'snap', 'sep', 'palette', 'shortcuts',
  ],
}

/** Which menu a right-click on `hit` (or, by keyboard, on the selection) opens. */
export function menuFor(hit: Item | null, selection: ReadonlySet<string>): keyof typeof MENUS {
  if (!hit) return 'paper'
  if (selection.size > 1 && selection.has(hit.id)) return 'many'
  return isEdge(hit) ? 'edge' : 'shape'
}

// ──────────────────────────────────────────────────────────────── the list

/** What the commands act through. main.ts supplies it. */
export interface Env {
  store: Store
  canvas: Canvas
  save(picker: boolean): void
  exportSvg(selectionOnly: boolean): void
  /** the PNG export dialog (exportimage.ts) */
  exportPng?(): void
  /** every page as a .drawio file (io/drawio-out.ts) */
  exportDrawio?(): void
  importDrawio(): void
  newPage(): void
  renamePage(): void
  toggleOutline(): void
  outlineOpen(): boolean
  toggleSnap(): void
  /** copy (or cut) the selection to the system clipboard */
  copy(cut: boolean): void
  /** paste what the clipboard holds, centred on `at` (default: the view) */
  paste(at?: Pt): void
  openPalette(): void
  openShortcuts(): void
  openMenu(): void
  /** where a right-click was, while its menu is open; else null */
  here(): Pt | null
  /** the kind picker for Change shape, at the selection (kindpicker.ts) */
  openKindPicker(): void
  /** a short note at the foot of the canvas */
  toast(text: string): void
}

/** Every command bento/draw has, in dispatch order. */
export function drawCommands(env: Env): Command[] {
  const { store, canvas } = env
  const sel = (): Item[] => store.page.shapes.filter((s) => store.selection.has(s.id))
  const one = (): Item | null => (store.selection.size === 1 ? itemOf(store.page, [...store.selection][0]) ?? null : null)
  const has = (): boolean => store.selection.size > 0
  const editable = (): boolean => !store.readOnly
  /** something selected that is not locked: what a move, a copy or a delete may take */
  const free = (): boolean => sel().some((s) => !s.locked)
  const edges = (): boolean => sel().some(isEdge)
  const out: Command[] = []
  const add = (c: Omit<Command, 'title'> & { title?: () => string }): void => {
    out.push({ title: () => t(c.en), ...c })
  }
  const back = (fn: () => void) => (): void => { fn(); canvas.root.focus({ preventScroll: true }) }

  // ── tools: the keys Excalidraw and tldraw use, where the letter was free
  const tool = (id: string, en: string, keys: string[], tl: Tool): void => add({
    id: `tool-${id}`, group: 'tools', en, keys,
    when: () => tl.t === 'select' || tl.t === 'pan' || editable(),
    checked: () => JSON.stringify(canvas.tool) === JSON.stringify(tl),
    run: back(() => canvas.setTool(tl)),
  })
  tool('select', msg('Select'), ['V'], { t: 'select' })
  tool('pan', msg('Pan'), ['H'], { t: 'pan' })
  tool('rect', msg('Rectangle'), ['R'], { t: 'place', kind: 'rect' })
  tool('ellipse', msg('Ellipse'), ['O'], { t: 'place', kind: 'ellipse' })
  tool('diamond', msg('Diamond'), ['D'], { t: 'place', kind: 'diamond' })
  tool('sticky', msg('Sticky note'), ['N'], { t: 'place', kind: 'sticky' })
  tool('text', msg('Text'), ['T'], { t: 'place', kind: 'text' })
  tool('frame', msg('Frame'), ['F'], { t: 'place', kind: 'frame' })
  tool('connector', msg('Connector'), ['C', 'A', 'L'], { t: 'edge' })
  // freehand ink (inktools.ts): P and M are the pen and highlighter, X the
  // eraser, Shift+V the lasso, select's free-form sibling
  tool('pen', msg('Pen'), ['P'], { t: 'ink', brush: 'pen' })
  tool('highlighter', msg('Highlighter'), ['M'], { t: 'ink', brush: 'highlighter' })
  tool('eraser', msg('Eraser'), ['X'], { t: 'erase' })
  tool('lasso', msg('Lasso select'), ['Shift+V'], { t: 'lasso' })

  // ── edit
  add({ id: 'undo', group: 'edit', en: msg('Undo'), keys: ['Mod+Z'], scope: 'app', when: editable, enabled: () => store.canUndo, run: () => store.undo() })
  add({ id: 'redo', group: 'edit', en: msg('Redo'), keys: ['Mod+Shift+Z', 'Mod+Y'], scope: 'app', when: editable, enabled: () => store.canRedo, run: () => store.redo() })
  add({ id: 'cut', group: 'edit', en: msg('Cut'), keys: ['Mod+X'], native: true, when: () => editable() && has(), enabled: free, run: () => env.copy(true) })
  add({ id: 'copy', group: 'edit', en: msg('Copy'), keys: ['Mod+C'], native: true, when: has, enabled: free, run: () => env.copy(false) })
  add({ id: 'paste', group: 'edit', en: msg('Paste'), keys: ['Mod+V'], native: true, when: editable, run: () => env.paste(env.here() ?? undefined) })
  add({ id: 'duplicate', group: 'edit', en: msg('Duplicate'), keys: ['Mod+D'], when: () => editable() && has(), enabled: free, run: back(() => canvas.duplicateSelection()) })
  add({ id: 'select-all', group: 'edit', en: msg('Select all'), keys: ['Mod+A'], when: () => store.page.shapes.some((s) => !s.locked), run: () => canvas.selectAll() })
  add({
    id: 'edit-label', group: 'edit', en: msg('Edit text'), keys: ['Enter', 'F2'],
    when: () => editable() && !!one(), enabled: () => !one()?.locked, run: () => { const it = one(); if (it) canvas.editText(it.id) },
  })
  add({
    id: 'delete', group: 'edit', en: msg('Delete'), keys: ['Delete', 'Backspace'], danger: true,
    when: () => editable() && has(), enabled: free, run: back(() => canvas.deleteSelection()),
  })

  // ── connectors
  add({ id: 'next-connector', group: 'connector', en: msg('Select the next connector'), keys: ['E'], when: () => store.page.shapes.some(isEdge), run: () => canvas.walkConnectors(false) })
  add({ id: 'previous-connector', group: 'connector', en: msg('Select the previous connector'), keys: ['Shift+E'], when: () => store.page.shapes.some(isEdge), run: () => canvas.walkConnectors(true) })
  const oneEdge = (): boolean => { const it = one(); return !!it && isEdge(it) }
  add({ id: 'next-waypoint', group: 'connector', en: msg('Select the next waypoint'), keys: ['W'], when: () => oneEdge() && !!(one() as { pts?: number[] }).pts?.length, run: () => canvas.walkWaypoints() })
  add({ id: 'add-waypoint', group: 'connector', en: msg('Add a waypoint'), keys: ['Shift+W'], when: () => editable() && oneEdge(), enabled: () => !one()?.locked, run: back(() => canvas.addWaypoint()) })
  const onlyEdges = (it: Item): boolean => isEdge(it) && !it.locked
  const firstEdge = () => sel().find(isEdge)
  for (const [r, name] of ROUTES) {
    add({
      id: `route-${r}`, group: 'connector', en: `Route: ${name}`,
      title: () => `${t('Route')}: ${t(name)}`, short: () => t(name),
      when: () => editable() && edges(), enabled: () => sel().some(onlyEdges),
      checked: () => (firstEdge()?.route ?? 'elbow') === r,
      run: back(() => canvas.setProps({ route: r === 'elbow' ? undefined : r, pts: undefined }, onlyEdges)),
    })
  }
  for (const [end, word, fallback] of [['start', msg('Start tip'), 'none'], ['end', msg('End tip'), 'arrow']] as const) {
    for (const [v, name] of TIPS) {
      add({
        id: `${end}-${v}`, group: 'connector', en: `${word}: ${name}`,
        title: () => `${t(word)}: ${t(name)}`, short: () => t(name),
        when: () => editable() && edges(), enabled: () => sel().some(onlyEdges),
        checked: () => ((firstEdge()?.[end] as Tip | undefined) ?? fallback) === v,
        run: back(() => canvas.setProps({ [end]: v === fallback ? undefined : v }, onlyEdges)),
      })
    }
  }

  // connecting by keyboard (keylink.ts): Shift+C from one selected shape
  add({
    id: 'connect-from', group: 'connector', en: msg('Connect from the selection'), keys: ['Shift+C'],
    when: () => { const it = one(); return editable() && !!it && isShape(it) && linkable(it) }, run: () => canvas.startLink(),
  })
  add({ id: 'say-links', group: 'connector', en: msg("Hear the selection's connections"), keys: ['I'], when: has, run: () => canvas.sayLinks() })

  // ── arrange
  add({ id: 'front', group: 'arrange', en: msg('Bring to front'), keys: [']'], when: () => editable() && has(), run: () => canvas.restackSelection('front') })
  add({ id: 'back', group: 'arrange', en: msg('Send to back'), keys: ['['], when: () => editable() && has(), run: () => canvas.restackSelection('back') })
  const turnable = (): boolean => editable() && sel().some((s) => isShape(s) && !s.locked && s.kind !== 'frame')
  add({ id: 'turn-right', group: 'arrange', en: msg('Turn 15° clockwise'), keys: ['.'], when: turnable, run: () => canvas.rotate(15) })
  add({ id: 'turn-left', group: 'arrange', en: msg('Turn 15° anticlockwise'), keys: [','], when: turnable, run: () => canvas.rotate(-15) })
  add({ id: 'turn-right-1', group: 'arrange', en: msg('Turn 1° clockwise'), keys: ['>'], when: turnable, run: () => canvas.rotate(1) })
  add({ id: 'turn-left-1', group: 'arrange', en: msg('Turn 1° anticlockwise'), keys: ['<'], when: turnable, run: () => canvas.rotate(-1) })
  const allLocked = (): boolean => has() && sel().every((s) => s.locked)
  add({
    id: 'lock', group: 'arrange', en: msg('Lock or unlock'), keys: ['Mod+Shift+L'],
    // the words follow what pressing it would do
    title: () => (allLocked() ? t('Unlock') : t('Lock')),
    when: () => editable() && has(),
    run: () => { const on = !allLocked(); canvas.setProps({ locked: on ? true : undefined }) },
  })

  // align, distribute, a grid, match: arrange.ts, each one undo step
  const page = () => store.page
  const arrange = (fn: () => boolean) => back(() => { store.change(() => { fn() }) })
  const aligns: Array<[AlignHow, string, string]> = [
    // Alt+Shift, never Alt alone: Alt+D is the address bar in Chrome and
    // Firefox on Windows and Linux, and Alt+H, V or S open Firefox's menus
    ['left', msg('Align left'), 'Alt+Shift+A'], ['center', msg('Align centres'), 'Alt+Shift+H'], ['right', msg('Align right'), 'Alt+Shift+D'],
    ['top', msg('Align top'), 'Alt+Shift+W'], ['middle', msg('Align middles'), 'Alt+Shift+V'], ['bottom', msg('Align bottom'), 'Alt+Shift+S'],
  ]
  for (const [how, en, key] of aligns) {
    add({ id: `align-${how}`, group: 'arrange', en, keys: [key], when: () => editable() && canAlign(page(), store.selection), run: arrange(() => align(page(), store.selection, how)) })
  }
  add({ id: 'distribute-x', group: 'arrange', en: msg('Distribute horizontally'), keys: ['Alt+Shift+X'], when: () => editable() && canDistribute(page(), store.selection), run: arrange(() => distribute(page(), store.selection, 'x')) })
  add({ id: 'distribute-y', group: 'arrange', en: msg('Distribute vertically'), keys: ['Alt+Shift+Y'], when: () => editable() && canDistribute(page(), store.selection), run: arrange(() => distribute(page(), store.selection, 'y')) })
  add({ id: 'arrange-grid', group: 'arrange', en: msg('Arrange in a grid'), keys: ['Alt+Shift+T'], when: () => editable() && canArrangeGrid(page(), store.selection), run: arrange(() => arrangeGrid(page(), store.selection)) })
  add({ id: 'match-width', group: 'arrange', en: msg('Match width'), when: () => editable() && canMatch(page(), store.selection), run: arrange(() => matchSize(page(), store.selection, 'width')) })
  add({ id: 'match-height', group: 'arrange', en: msg('Match height'), when: () => editable() && canMatch(page(), store.selection), run: arrange(() => matchSize(page(), store.selection, 'height')) })
  add({ id: 'match-size', group: 'arrange', en: msg('Match size'), when: () => editable() && canMatch(page(), store.selection), run: arrange(() => matchSize(page(), store.selection, 'size')) })
  add({
    id: 'group', group: 'arrange', en: msg('Group'), keys: ['Mod+G'], when: () => editable() && canGroup(page(), store.selection),
    run: arrange(() => group(page(), store.selection, uid('g')).length > 0),
  })
  add({ id: 'ungroup', group: 'arrange', en: msg('Ungroup'), keys: ['Mod+Shift+G'], when: () => editable() && canUngroup(page(), store.selection), run: arrange(() => ungroup(page(), store.selection)) })

  // change shape: every selected box becomes another kind, in one undo step
  // (swap.ts). Locked ones stay, and the person is told how many.
  const swapping = (): boolean => editable() && canSwap(page(), store.selection)
  const swapNow = (): boolean => canSwapNow(page(), store.selection)
  add({ id: 'change-shape', group: 'edit', en: msg('Change shape…'), short: () => t('Find a shape…'), when: swapping, enabled: swapNow, run: () => env.openKindPicker() })
  for (const kind of swapTargets()) {
    const name = kindOf(kind).name
    add({
      id: `shape-${kind}`, group: 'edit', en: `Change shape: ${name}`, menuOnly: true,
      title: () => `${t('Change shape')}: ${t(name)}`, short: () => t(name), icon: () => kindIcon(kind),
      when: swapping, enabled: swapNow,
      checked: () => { const c = swapCandidates(page(), store.selection); return c.length > 0 && c.every((s) => s.kind === kind) },
      run: back(() => {
        let left = { locked: 0, blank: 0 }
        store.change(() => { const r = changeKind(page(), store.selection, kind); left = { locked: r.locked.length, blank: r.blank.length } })
        const note = [
          left.locked ? t('Locked shapes stay as they were ({n}).', { n: String(left.locked) }) : '',
          left.blank ? t('Shapes without text stay as they were ({n}).', { n: String(left.blank) }) : '',
        ].filter(Boolean).join(' ')
        if (note) env.toast(note)
      }),
    })
  }

  // ── view
  add({ id: 'fit', group: 'view', en: msg('Fit the page'), keys: ['1'], scope: 'app', run: () => canvas.fit() })
  add({ id: 'fit-selection', group: 'view', en: msg('Fit the selection'), keys: ['2'], scope: 'app', when: has, run: () => canvas.fit(canvas.contentBounds(store.selection)) })
  add({ id: 'zoom-in', group: 'view', en: msg('Zoom in'), keys: ['Mod+=', 'Mod+Plus'], scope: 'app', run: () => canvas.zoomAt(canvas.cam.z * 1.25) })
  add({ id: 'zoom-out', group: 'view', en: msg('Zoom out'), keys: ['Mod+-'], scope: 'app', run: () => canvas.zoomAt(canvas.cam.z / 1.25) })
  add({ id: 'zoom-100', group: 'view', en: msg('Zoom to 100%'), keys: ['Mod+0'], scope: 'app', run: () => canvas.zoomAt(1) })
  add({ id: 'snap', group: 'view', en: msg('Snap to grid'), title: () => (canvas.snap ? t('Snap to grid: on') : t('Snap to grid: off')), run: () => env.toggleSnap() })
  add({ id: 'outline', group: 'view', en: msg('Outline: the page as a list'), checked: () => env.outlineOpen(), run: () => env.toggleOutline() })

  // ── add here: what a right-click on empty paper offers
  for (const kind of HERE) {
    add({
      id: `add-${kind}`, group: 'edit', en: kindOf(kind).name, menuOnly: true, when: editable,
      run: () => {
        const v = canvas.viewBox()
        canvas.placeAt(kind, env.here() ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 })
      },
    })
  }

  // ── file
  add({ id: 'save', group: 'file', en: msg('Save'), keys: ['Mod+S'], scope: 'app', inField: true, when: editable, run: () => env.save(false) })
  add({ id: 'save-copy', group: 'file', en: msg('Save a copy…'), keys: ['Mod+Shift+S'], scope: 'app', inField: true, when: editable, run: () => env.save(true) })
  add({ id: 'export-svg', group: 'file', en: msg('Export page as SVG'), run: () => env.exportSvg(false) })
  add({ id: 'export-selection-svg', group: 'file', en: msg('Export selection as SVG'), when: has, run: () => env.exportSvg(true) })
  add({ id: 'export-png', group: 'file', en: msg('Export PNG…'), when: () => !!env.exportPng, run: () => env.exportPng?.() })
  add({ id: 'export-drawio', group: 'file', en: msg('Export for draw.io'), when: () => !!env.exportDrawio, run: () => env.exportDrawio?.() })
  add({ id: 'import-drawio', group: 'file', en: msg('Import from draw.io…'), when: editable, run: () => env.importDrawio() })
  add({ id: 'add-page', group: 'file', en: msg('Add a page'), when: editable, run: () => env.newPage() })
  add({ id: 'rename-page', group: 'file', en: msg('Rename this page…'), when: editable, run: () => env.renamePage() })

  // ── help
  add({ id: 'palette', group: 'help', en: msg('Command palette'), keys: ['Mod+K', '/'], scope: 'app', run: () => env.openPalette() })
  add({ id: 'shortcuts', group: 'help', en: msg('Keyboard shortcuts'), keys: ['?'], scope: 'app', run: () => env.openShortcuts() })
  add({ id: 'context-menu', group: 'help', en: msg('Open the menu for the selection'), keys: ['Shift+F10', 'ContextMenu'], run: () => env.openMenu() })
  return out
}

/** What the sheet lists that is not a command: keys that depend on what the
 *  canvas is doing (chords, as in `Command.keys`), and gestures (words). */
export const GESTURES: Array<{ group: Group; en: string; keys?: string[]; words?: string[] }> = [
  { group: 'edit', en: msg('Move the selection (Shift: 1 px at a time)'), keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] },
  { group: 'edit', en: msg('Walk the shapes in reading order'), keys: ['Tab', 'Shift+Tab'] },
  { group: 'edit', en: msg('On a mind-map topic: add a child topic, or a sibling'), keys: ['Tab', 'Enter'] },
  { group: 'connector', en: msg('Add a connected copy that way'), keys: ['Mod+ArrowLeft', 'Mod+ArrowRight', 'Mod+ArrowUp', 'Mod+ArrowDown'] },
  { group: 'connector', en: msg('Go to the connected shape that way'), keys: ['Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+ArrowUp', 'Alt+ArrowDown'] },
  { group: 'edit', en: msg('Put back what a drag started, drop the tool, then the selection'), keys: ['Escape'] },
  { group: 'edit', en: msg('Add to the selection, or take out'), words: [msg('Shift-click')] },
  { group: 'arrange', en: msg('Pick one item of a group'), words: [msg('Ctrl-click'), msg('Double-click')] },
  { group: 'edit', en: msg('A new sticky note'), words: [msg('Double-click the paper')] },
  { group: 'edit', en: msg('Keep a drag to one direction'), words: [msg('Shift-drag')] },
  { group: 'edit', en: msg('Drag without the grid'), words: [msg('Alt-drag')] },
  { group: 'help', en: msg('The menu for what is under the pointer'), words: [msg('Right-click'), msg('Long press')] },
  { group: 'view', en: msg('Pan'), words: [msg('Space-drag'), msg('Right-drag')] },
  { group: 'view', en: msg('Zoom in and out'), words: [msg('Ctrl-scroll'), msg('Pinch')] },
]
