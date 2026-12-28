// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/draw — the Format panel: what the selection looks like, and where it
// is, in one column at the window's end edge.
//
// Laid out the way bento/slides lays out its inspector, measure for measure:
// a context line saying what is selected, then sections under small capital
// headings that fold, each row a caption and a control, 26 px fields, the
// numeric fields carrying their label inside. Descriptions are tooltips,
// never a second line.
//
// The panel reads the MODEL and edits it through the canvas commands, the same
// ones the keyboard and the phone's style bar use, so every control here is
// one undo step (a scrub or a colour dragged in the picker is one, by key).
// Nothing in it asks the DOM where a shape is.
//
// At phone width the panel is a drawer that boots shut, and the floating
// style bar in main.ts is the selection's controls instead.

import { createPanel, type Panel } from '../../kernel/src/ui/panel.ts'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { isEdge, isShape, type Item, type RouteKind, type Shape, type Tip } from './model.ts'
import { STICKY_COLORS, kindOf, lookOf } from './kinds.ts'
import { msg } from './msg.ts'
import { t } from './i18n.ts'
import { withKey } from './commands.ts'
import { safeColor } from './svg.ts'
import type { Store } from './store.ts'
import type { Canvas } from './canvas.ts'

export const FILLS: Array<[string, string]> = [
  ['none', msg('No fill')], ['#FFFFFF', msg('White')], ['#EEF2F8', msg('Grey')], ['#FFE08A', msg('Yellow')], ['#BFE8B2', msg('Green')],
  ['#B5D8FF', msg('Blue')], ['#FFC2D9', msg('Pink')], ['#FFCF9E', msg('Orange')], ['#D9C7FF', msg('Purple')],
]
export const STROKES: Array<[string, string]> = [
  ['none', msg('No outline')], ['#5B6B82', msg('Slate')], ['#1E2A3A', msg('Ink')], ['#2F6FED', msg('Blue')], ['#1C7A45', msg('Green')],
  ['#C0392B', msg('Red')], ['#D98200', msg('Orange')],
]
export const TIPS: Array<[Tip, string]> = [['none', msg('No tip')], ['arrow', msg('Arrow')], ['triangle', msg('Triangle')], ['dot', msg('Dot')], ['diamond', msg('Diamond')], ['bar', msg('Bar')]]
const INKS: Array<[string, string]> = [
  ['#1E2A3A', msg('Ink')], ['#5B6B82', msg('Slate')], ['#FFFFFF', msg('White')], ['#2F6FED', msg('Blue')], ['#1C7A45', msg('Green')], ['#C0392B', msg('Red')],
]
/** Page colours: the paper itself. Light, so the default ink reads on all of them. */
const PAPERS: Array<[string, string]> = [
  ['#F7F8FA', msg('Paper')], ['#FFFFFF', msg('White')], ['#FBF7EE', msg('Cream')], ['#EEF4FB', msg('Blue')], ['#F1F7EE', msg('Green')], ['#F4F1FA', msg('Purple')],
]
const PAPER = '#F7F8FA'

export interface FormatDeps {
  store: Store
  canvas: Canvas
  icons: Record<'front' | 'back' | 'copy' | 'trash' | 'bold' | 'turn' | 'waypoint' | 'alignL' | 'alignC' | 'alignR', string>
  /** The panel's frame persists its width and whether it is shut here. */
  storageKey: string
  /** Snap to grid is the reader's, kept beside the camera. */
  snapChanged(): void
  renamePage(name: string): void
  /** (integration) the size and fill-style presets (stylebar.ts) for these
   *  items, or with none selected for the shapes about to be drawn; null for none */
  presets?(items: readonly Item[]): HTMLElement | null
}

export interface Format {
  readonly panel: Panel
  paint(): void
}

const SECTIONS_KEY = 'bento-draw-format-shut'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** #rgb, #rrggbb or #rrggbbaa as the #rrggbb a colour field accepts. */
function hex6(v: string, fallback: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v)
  if (!m) return fallback
  const h = m[1]
  return ('#' + (h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6))).toLowerCase()
}

const round = (v: number): string => String(Math.round(v * 100) / 100)

export function createFormat(deps: FormatDeps): Format {
  const { store, canvas, icons } = deps
  const content = el('div', 'd-format')
  const panel = createPanel({
    content, side: 'end', defaultWidth: 264, minWidth: 232, maxWidth: 420, storageKey: deps.storageKey,
  })
  const shut = new Set<string>(lsJson<string[]>(SECTIONS_KEY, []).filter((k) => typeof k === 'string'))
  // A repaint replaces every control. While a scrub or a colour picker is in
  // a gesture its control must live on (it holds the pointer, or the picker
  // is open on it), so the repaint waits for the gesture to end.
  let hold = 0
  let pending = false
  let seq = 0
  const release = (): void => { hold = Math.max(0, hold - 1); if (!hold && pending) { pending = false; paint() } }

  // What the controls on show are for: the page, and what was selected on it.
  let shownFor = { page: '', ids: new Set<string>() }
  /** Is what a control was drawn for still what it would change? Not after its
   *  shape or its page was deleted: a value typed for it must reach no other.
   *  (One of several deleted: the rest still take it.) */
  const stillFor = (on: typeof shownFor): boolean => store.pageId === on.page && (on.ids.size
    ? store.selection.size > 0 && [...store.selection].every((id) => on.ids.has(id))
    : store.selection.size === 0)

  /**
   * A text field whose words are the person's until they confirm them.
   *
   * Half typed (or in the middle of a composition) it holds the repaint, or
   * somebody else's edit would replace the field under the typing. It is
   * confirmed by Enter or by leaving it, never by being taken off the page:
   * the browser fires `change` on a field that is REMOVED with something typed
   * in it, before it is gone, so the event alone cannot tell. The answer waits
   * for the end of the task (a microtask): a field that is no longer in the
   * page by then was not left, it was taken away, whatever took it.
   */
  let typing: HTMLInputElement | null = null
  const textField = (input: HTMLInputElement, take: () => void): { typed: () => boolean; drop: () => void } => {
    const on = shownFor
    let typed = false
    const busy = (): void => { typed = true; typing = input }
    /** typed and not wanted, or taken already */
    const drop = (): void => { typed = false; if (typing === input) typing = null }
    const left = (e: Event): void => {
      queueMicrotask(() => {
        // another window in front: the field is not left, it is waiting
        if (e.type === 'blur' && document.activeElement === input) return
        if (typing !== input && !typed) return
        const mine = typed && input.isConnected && stillFor(on)
        drop()
        if (mine) take()
        if (!hold && !typing && pending) { pending = false; paint() }
      })
    }
    input.addEventListener('input', busy)
    input.addEventListener('compositionstart', busy)
    input.addEventListener('change', left)
    input.addEventListener('blur', left)
    return { typed: () => typed, drop }
  }
  // Pressing anywhere else leaves the field BEFORE the press does its work: a
  // press on another shape selects it first and moves the focus after, and the
  // width would be that shape's.
  addEventListener('pointerdown', (e) => { if (typing && e.target !== typing) typing.blur() }, true)

  // ── builders

  const tool = (ico: string, tip: string, on: () => void, pressed?: boolean): HTMLButtonElement => {
    const b = el('button', 'd-tool')
    b.type = 'button'
    b.innerHTML = ico
    b.title = tip
    b.setAttribute('aria-label', tip)
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed))
    b.addEventListener('click', on)
    return b
  }

  /** A folding section: its heading is the toggle, its body what it folds. */
  const section = (key: string, title: string): HTMLElement => {
    const head = el('div', 'd-section d-sec-toggle', title)
    const body = el('div', 'd-section-body')
    const open = !shut.has(key)
    head.tabIndex = 0
    head.setAttribute('role', 'button')
    head.setAttribute('aria-expanded', String(open))
    head.classList.toggle('closed', !open)
    body.hidden = !open
    const flip = (): void => {
      if (shut.has(key)) shut.delete(key)
      else shut.add(key)
      lsSetJson(SECTIONS_KEY, [...shut])
      const now = !shut.has(key)
      head.setAttribute('aria-expanded', String(now))
      head.classList.toggle('closed', !now)
      body.hidden = !now
    }
    head.addEventListener('click', flip)
    head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip() } })
    body.dataset.key = key
    content.append(head, body)
    return body
  }

  /** caption | control */
  const row = (caption: string, control: HTMLElement): HTMLElement => {
    const r = el('div', 'd-frow')
    r.append(el('span', '', caption), control)
    return r
  }

  const swatches = (caption: string, list: Array<[string, string]>, current: string, ring: boolean, pick: (v: string) => void, custom?: (v: string, key: string) => void): HTMLElement => {
    const g = el('div', 'd-swatches')
    g.setAttribute('role', 'group')
    g.setAttribute('aria-label', caption)
    const cur = current.toLowerCase()
    for (const [v, name] of list) {
      const on = v.toLowerCase() === cur
      const b = el('button', 'd-swatch' + (v === 'none' ? ' none' : ring ? ' ring' : '') + (on ? ' on' : ''))
      b.type = 'button'
      // the NAME is the label: colour is never the only way to tell them apart
      b.title = t(name)
      b.setAttribute('aria-label', `${caption}: ${t(name)}`)
      b.setAttribute('aria-pressed', String(on))
      if (v !== 'none') { if (ring) b.style.borderColor = v; else b.style.background = v }
      b.addEventListener('click', () => pick(v))
      g.append(b)
    }
    if (custom) {
      // any colour at all, through the platform's own picker
      // mixed (cur is '') is neither a swatch nor a colour of its own
      const known = !cur || list.some(([v]) => v.toLowerCase() === cur)
      const wrap = el('label', 'd-swatch d-custom' + (known ? '' : ' on'))
      const tip = t('Other colour…')
      wrap.title = tip
      const input = el('input')
      input.type = 'color'
      input.value = hex6(current, '#ffffff')
      input.setAttribute('aria-label', `${caption}: ${tip}`)
      // only a colour, never what a file put there: a url() in a style would
      // be fetched (svg.ts safeColor, the renderer's own whitelist)
      const shown = safeColor(current, '')
      if (!known && cur !== 'none' && shown) wrap.style.background = shown
      // one undo step for the whole time the picker is open
      const key = `pick ${++seq}`
      let held = false
      const end = (): void => { if (held) { held = false; release() } }
      input.addEventListener('input', () => { if (!held) { held = true; hold++ } custom(input.value, key) })
      input.addEventListener('change', () => { custom(input.value, key); end() })
      input.addEventListener('blur', end)
      wrap.append(input)
      g.append(wrap)
    }
    return g
  }

  const select = <T extends string>(caption: string, list: Array<[T, string]>, current: T, pick: (v: T) => void): HTMLSelectElement => {
    const s = el('select', 'd-fselect')
    s.title = caption
    s.setAttribute('aria-label', caption)
    for (const [v, name] of list) {
      const o = el('option', '', t(name))
      o.value = v
      o.selected = v === current
      s.append(o)
    }
    s.addEventListener('change', () => pick(s.value as T))
    return s
  }

  /** Buttons that are one choice: the slides segmented control. */
  const seg = <T extends string>(caption: string, list: Array<[T, string, string?]>, current: T | null, pick: (v: T) => void): HTMLElement => {
    const g = el('div', 'd-seg')
    g.setAttribute('role', 'radiogroup')
    g.setAttribute('aria-label', caption)
    for (const [v, name, ico] of list) {
      const b = el('button')
      b.type = 'button'
      b.setAttribute('role', 'radio')
      b.setAttribute('aria-checked', String(v === current))
      b.title = t(name)
      b.setAttribute('aria-label', t(name))
      if (ico) b.innerHTML = ico
      else b.textContent = t(name)
      b.addEventListener('click', () => pick(v))
      g.append(b)
    }
    return g
  }

  /** A numeric field with its label inside, as slides draws X, Y, W and H.
   *  The label is a scrub handle: drag it sideways to change the value. */
  const mini = (label: string, tip: string, value: number | null, commit: (v: number, key?: string) => void, opts: { unit?: string; min?: number; max?: number; step?: (by: number, key: string) => void } = {}): HTMLElement => {
    const w = el('label', 'd-mini')
    w.title = tip
    const lab = el('span', 'd-scrub', label)
    const on = shownFor
    const input = el('input')
    input.type = 'text'
    input.inputMode = 'decimal'
    input.spellcheck = false
    input.setAttribute('aria-label', tip)
    const show = (v: number | null): void => { input.value = v === null ? '' : round(v) + (opts.unit ?? '') }
    show(value)
    if (value === null) input.placeholder = t('Mixed')
    const clampV = (v: number): number => Math.min(opts.max ?? Infinity, Math.max(opts.min ?? -Infinity, v))
    const read = (): number | null => {
      const v = parseFloat(input.value.replace(',', '.'))
      return Number.isFinite(v) ? clampV(v) : null
    }
    const words = textField(input, () => { const v = read(); if (v === null) show(value); else commit(v) })
    input.addEventListener('keydown', (e) => {
      // (integration) the key is the field's: once it blurs, the focus is on
      // <body>, where draw-commands' forward() would hand it to the canvas
      // (Enter would open the label, Escape drop the selection)
      // (an input method's own Enter and Escape are about its word)
      if (e.isComposing) return
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); return }
      if (e.key === 'Escape') { e.preventDefault(); words.drop(); show(value); input.blur(); if (!hold && pending) { pending = false; paint() } return }
      const k = e.key.toLowerCase()
      // typed and not committed yet: then undo is the field's own
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !words.typed() && (k === 'z' || k === 'y')) {
        e.preventDefault(); e.stopPropagation()
        if (k === 'y' || e.shiftKey) store.redo()
        else store.undo()
        return
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        words.drop() // what is typed is taken by the step
        if (!stillFor(on)) { if (!hold && pending) { pending = false; paint() } return }
        const by = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1)
        const from = read() ?? value
        // "Mixed" is no number to step from: each item steps from its own
        if (from === null) { opts.step?.(by, `field ${label}`); return }
        const v = clampV(from + by)
        show(v)
        commit(v, `field ${label}`)
      }
    })
    lab.addEventListener('pointerdown', (e) => {
      if (value === null || e.button !== 0) return
      e.preventDefault()
      const x0 = e.clientX
      const v0 = value
      const key = `scrub ${label} ${++seq}`
      const depth0 = store.undoDepth
      lab.setPointerCapture(e.pointerId)
      hold++
      document.body.classList.add('d-scrubbing')
      const move = (ev: PointerEvent): void => {
        const v = clampV(Math.round(v0 + (ev.clientX - x0) * (ev.shiftKey ? 10 : 1)))
        show(v)
        commit(v, key)
      }
      // Escape lets go of the scrub, and of what it changed, as it does a drag
      const esc = (ev: KeyboardEvent): void => {
        if (ev.key !== 'Escape') return
        ev.preventDefault(); ev.stopImmediatePropagation()
        while (store.undoDepth > depth0) store.undo()
        show(v0)
        up()
      }
      addEventListener('keydown', esc, true)
      const up = (): void => {
        removeEventListener('keydown', esc, true)
        lab.removeEventListener('pointermove', move)
        lab.removeEventListener('pointerup', up)
        lab.removeEventListener('pointercancel', up)
        document.body.classList.remove('d-scrubbing')
        release()
      }
      lab.addEventListener('pointermove', move)
      lab.addEventListener('pointerup', up)
      lab.addEventListener('pointercancel', up)
    })
    w.append(lab, input)
    return w
  }

  /** The value every item agrees on, or null when they differ. */
  const agreed = <T>(items: Item[], get: (it: Item) => T): T | null => {
    const first = get(items[0])
    return items.every((it) => get(it) === first) ? first : null
  }

  const turnable = (s: Shape): boolean => s.kind !== 'frame' && !s.locked
  const onlyShapes = (it: Item): boolean => isShape(it)
  const onlyEdges = (it: Item): boolean => isEdge(it)

  // ── paint

  function context(glyph: string, name: string, how: string): void {
    const c = el('div', 'd-context')
    const g = el('span', 'd-context-glyph')
    g.innerHTML = glyph
    const n = el('span', 'd-context-name', name)
    n.title = name
    const h = el('span', 'd-context-how', how)
    h.title = how
    c.append(g, n, h)
    content.append(c)
  }

  const GLYPH_PAGE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/></svg>'
  const GLYPH_MANY = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="11" height="11" rx="1.5"/><rect x="10" y="10" width="11" height="11" rx="1.5"/></svg>'
  const glyphOf = (it: Item): string => {
    if (isEdge(it)) return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="18" r="2"/><circle cx="19" cy="6" r="2"/><path d="M7 18h5V6h5"/></svg>'
    const k = kindOf(it.kind)
    const at = k.pic?.(k.w, k.h) ?? { x: 0, y: 0, w: k.w, h: k.h }
    const z = 14 / Math.max(at.w, at.h)
    const pad = 1.5 / z
    return `<svg viewBox="${at.x - pad} ${at.y - pad} ${at.w + pad * 2} ${at.h + pad * 2}" width="14" height="14" aria-hidden="true"><path d="${k.path(k.w, k.h)}" fill="none" stroke="currentColor" stroke-width="${1.8 / z}" stroke-linejoin="round"/></svg>`
  }

  function paintPage(): void {
    const page = store.page
    context(GLYPH_PAGE, page.name, t('Select something to style it'))
    const b = section('page', t('Page'))
    if (!store.readOnly) {
      const name = el('input', 'd-ffield')
      name.type = 'text'
      name.value = page.name
      name.dir = 'auto'
      name.setAttribute('aria-label', t('Page name'))
      const words = textField(name, () => { const v = name.value.trim(); if (v && v !== store.page.name) deps.renamePage(v) })
      name.addEventListener('keydown', (e) => {
        if (e.isComposing) return
        if (e.key === 'Enter') { e.preventDefault(); name.blur() }
        if (e.key === 'Escape') { e.preventDefault(); words.drop(); name.value = store.page.name; name.blur(); if (!hold && pending) { pending = false; paint() } }
      })
      b.append(row(t('Name'), name))
      const bg = page.bg ?? PAPER
      const paper = (v: string): void => {
        store.changeDoc(() => { if (v.toLowerCase() === PAPER.toLowerCase()) delete store.page.bg; else store.page.bg = v })
      }
      b.append(row(t('Background'), swatches(t('Background'), PAPERS, bg, false, paper)))
    }
    const v = section('view', t('View'))
    const snap = el('input', 'd-toggle')
    snap.type = 'checkbox'
    snap.checked = canvas.snap
    snap.setAttribute('aria-label', t('Snap to grid'))
    snap.addEventListener('change', () => { canvas.snap = snap.checked; deps.snapChanged() })
    const r = row(t('Snap to grid'), snap)
    r.classList.add('d-frow-switch')
    r.title = t('Alt suspends it while you drag')
    v.append(r)
  }

  function paintSelection(items: Item[]): void {
    const shapes = items.filter(isShape)
    const edges = items.filter(isEdge)
    const first = items[0]
    const name = items.length === 1
      ? (first.text?.trim().replace(/\s+/g, ' ') || t(isEdge(first) ? 'Connector' : kindOf(first.kind).name))
      : t('{n} items', { n: String(items.length) })
    const how = items.length === 1 ? t(isEdge(first) ? 'Connector' : kindOf(first.kind).name) : t('Changes apply to all of them')
    context(items.length === 1 ? glyphOf(first) : GLYPH_MANY, name, how)
    if (store.readOnly) return

    // ARRANGE: where it is, how big, how turned, and its place in the stack
    const a = section('arrange', t('Arrange'))
    const one = items.length === 1 && shapes.length === 1 ? shapes[0] : null
    if (one) {
      const locked = !!one.locked
      const grid = el('div', 'd-grid2')
      grid.append(
        mini('X', t('Position from the left'), one.x, (v, k) => canvas.setBox({ x: v }, k)),
        mini('Y', t('Position from the top'), one.y, (v, k) => canvas.setBox({ y: v }, k)),
        mini('W', t('Width'), one.w, (v, k) => canvas.setBox({ w: v }, k), { min: 16 }),
        mini('H', t('Height'), one.h, (v, k) => canvas.setBox({ h: v }, k), { min: 16 }),
      )
      if (locked) for (const i of grid.querySelectorAll('input')) i.disabled = true
      a.append(grid)
    }
    const turners = shapes.filter(turnable)
    const bar = el('div', 'd-toolbar')
    if (turners.length) {
      const rot = agreed(turners, (s) => (s as Shape).rot ?? 0)
      const r = mini('∠', t('Rotation'), rot, (v, k) => canvas.setRotation(v, k), { unit: '°', step: (by, k) => canvas.rotate(by, k) })
      r.classList.add('d-mini-rot')
      bar.append(r, tool(icons.turn, t('Turn 15° (. and , turn it back)'), () => { canvas.rotate(15); canvas.root.focus() }))
    }
    bar.append(
      tool(icons.front, t('Bring to front (])'), () => canvas.restackSelection('front')),
      tool(icons.back, t('Send to back ([)'), () => canvas.restackSelection('back')),
      tool(icons.copy, withKey(t('Duplicate'), 'Mod+D'), () => canvas.duplicateSelection()),
      tool(icons.trash, t('Delete'), () => { canvas.deleteSelection(); canvas.root.focus() }),
    )
    a.append(bar)

    // FILL: shapes only. (integration) A picture covers its fill (draw-images)
    // and a stroke is all line (draw-ink): neither is offered one
    const unfillable = (it: Item): boolean => it.kind === 'image' || it.kind === 'ink'
    const filled = shapes.filter((s) => !unfillable(s))
    const fillable = (it: Item): boolean => isShape(it) && !unfillable(it)
    if (filled.length) {
      const f = section('fill', t('Fill'))
      const stickies = filled.every((s) => s.kind === 'sticky')
      const list: Array<[string, string]> = stickies ? STICKY_COLORS.map((c) => [c.fill, c.name]) : FILLS
      const cur = agreed(filled, (s) => lookOf(s).fill.toLowerCase()) ?? ''
      f.append(swatches(t('Fill'), list, cur, false, (v) => canvas.setProps({ fill: v }, fillable),
        (v, key) => canvas.setProps({ fill: v }, fillable, key)))
    }

    // LINE: colour, pattern and weight
    const l = section('line', edges.length && !shapes.length ? t('Line') : t('Outline'))
    const look = lookOf(first)
    const stroke = agreed(items, (it) => lookOf(it).stroke.toLowerCase()) ?? ''
    const strokes = STROKES.filter(([v]) => v !== 'none' || !edges.length)
    l.append(swatches(t('Line'), strokes, stroke, true,
      (v) => canvas.setProps({ stroke: v, ...(v !== 'none' && look.sw === 0 ? { sw: 1.5 } : {}) }),
      (v, key) => canvas.setProps({ stroke: v, ...(look.sw === 0 ? { sw: 1.5 } : {}) }, undefined, key)))
    const lineRow = el('div', 'd-fline')
    lineRow.append(
      select(t('Line style'), [['solid', msg('Solid')], ['dashed', msg('Dashed')], ['dotted', msg('Dotted')]], look.dash,
        (v) => canvas.setProps({ dash: v === 'solid' ? undefined : v })),
      mini(t('Weight'), t('Line weight'), agreed(items, (it) => lookOf(it).sw), (v, k) => canvas.setProps({ sw: v }, undefined, k), { min: 0, max: 64, step: (by, k) => canvas.nudgeProp('sw', by, 0, 64, k) }),
    )
    l.append(lineRow)

    // CONNECTOR: how it runs, and its two ends
    if (edges.length) {
      const c = section('connector', t('Connector'))
      const route = agreed(edges, (e) => (e as typeof edges[number]).route ?? 'elbow') as RouteKind | null
      c.append(seg<RouteKind>(t('Route'), [['elbow', msg('Elbow')], ['straight', msg('Straight')], ['curve', msg('Curve')]], route,
        (v) => canvas.setProps({ route: v === 'elbow' ? undefined : v, pts: undefined }, onlyEdges)))
      const e = edges[0]
      const tips = el('div', 'd-grid2')
      tips.append(
        select<Tip>(t('Start tip'), TIPS, e.start ?? 'none', (v) => canvas.setProps({ start: v === 'none' ? undefined : v }, onlyEdges)),
        select<Tip>(t('End tip'), TIPS, e.end ?? 'arrow', (v) => canvas.setProps({ end: v === 'arrow' ? undefined : v }, onlyEdges)),
      )
      c.append(tips)
      if (items.length === 1) {
        const add = el('button', 'd-fbtn')
        add.type = 'button'
        add.innerHTML = icons.waypoint
        add.append(el('span', '', t('Add a waypoint')))
        add.title = t('Add a waypoint (Shift+W)')
        add.setAttribute('aria-label', t('Add a waypoint (Shift+W)'))
        add.addEventListener('click', () => { canvas.addWaypoint(); canvas.root.focus() })
        c.append(add)
      }
    }

    // TEXT: size, weight, alignment, colour; (integration) a picture's words
    // are a caption it may not have, and a stroke has none
    if (!items.some((it) => !unfillable(it) || !!it.text?.trim())) return
    const x = section('text', t('Text'))
    const sizeRow = el('div', 'd-fline')
    const size = agreed(items, (it) => lookOf(it).size)
    const bold = items.every((it) => lookOf(it).bold)
    sizeRow.append(
      mini(t('Size'), t('Text size'), size, (v, k) => canvas.setProps({ size: v }, undefined, k), { min: 4, max: 400, step: (by, k) => canvas.nudgeProp('size', by, 4, 400, k) }),
      tool(icons.bold, t('Bold'), () => canvas.setProps({ bold: bold ? undefined : true }), bold),
    )
    if (shapes.length) {
      const align = agreed(shapes, (s) => lookOf(s).align)
      sizeRow.append(seg(t('Text alignment'), [['left', msg('Left'), icons.alignL], ['center', msg('Centre'), icons.alignC], ['right', msg('Right'), icons.alignR]], align,
        (v) => canvas.setProps({ align: v }, onlyShapes)))
    }
    x.append(sizeRow)
    const ink = agreed(items, (it) => lookOf(it).color.toLowerCase()) ?? ''
    x.append(swatches(t('Text colour'), INKS, ink, false, (v) => canvas.setProps({ color: v }),
      (v, key) => canvas.setProps({ color: v }, undefined, key)))
  }

  function paint(): void {
    if (hold || typing?.isConnected) { pending = true; return }
    typing = null
    // a repaint must not take the focus from the control that caused it
    const at = document.activeElement
    const had = at && content.contains(at) ? at.getAttribute('aria-label') : null
    const caret = had && at instanceof HTMLInputElement && at.type === 'text' ? [at.selectionStart ?? 0, at.selectionEnd ?? 0, at.value.length] : null
    shownFor = { page: store.pageId, ids: new Set(store.selection) }
    const scroll = content.scrollTop
    content.replaceChildren()
    const items = store.page.shapes.filter((s) => store.selection.has(s.id))
    if (items.length) paintSelection(items)
    else paintPage()
    // the presets (draw-style-presets) go in Fill, or in Outline for what has
    // no fill; with nothing selected, in a section of their own
    const presets = deps.presets?.(items)
    if (presets) {
      const host = items.length ? content.querySelector<HTMLElement>('.d-section-body[data-key="fill"], .d-section-body[data-key="line"]') : section('presets', t('Style for new shapes'))
      host?.append(presets)
    }
    content.scrollTop = scroll
    const next = had ? [...content.querySelectorAll<HTMLElement>('[aria-label]')].find((n) => n.getAttribute('aria-label') === had) : undefined
    next?.focus()
    // and the caret stays where it was (all of it selected stays all of it)
    if (caret && next instanceof HTMLInputElement) next.setSelectionRange(caret[0], caret[1] === caret[2] ? next.value.length : caret[1])
  }

  return { panel, paint }
}
