// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Shrink text on overflow" — a text box that fits its content as you type.
//
// THE STORED VALUE IS THE FITTED ONE. `TextElement.autofit = { mode, base }`
// records that the box shrinks and the size its author chose; the size that
// fits is written into the ordinary `fontSize`. Renderers (render.ts,
// present.ts, measure.ts, print, export, thumbnails) never read `autofit`, so
// every build — older ones included — draws exactly what this one shows.
//
// ONLY THE ACTOR WRITES. Fitting depends on measuring rendered text, which
// depends on the fonts a machine has loaded: it is not deterministic across
// replicas, so it is NOT a derive pass (derive.ts). `wireAutofit` refits only
// while the store announces a LOCAL change (Store.announcingLocal: commit,
// touch, replaceDoc — never a remote op, never undo/redo), and its writes fold
// into that same undo step. Collaborators receive the result as ordinary
// `fontSize` / `autofit.base` ops and never refit on their own, so two replicas
// can never trade fits back and forth.
//
// IDEMPOTENT. A fit is a function of (base, floor, h, measurements) only, never
// of the current fontSize, on a fixed 0.5px grid: refitting a fitted box finds
// the same size and writes nothing.
//
// No DOM in here: the browser measures through measure.ts (editor/autofit.ts),
// node rigs inject a fake measurer (scripts/test-slides-autofit.ts).

import type { BentoDoc, Slide, TextElement } from './model.ts'
import type { Store } from './store.ts'

/** `TextElement.autofit` (model.ts): `base` is the size the author chose. */
export interface TextAutofit { mode: 'shrink'; base: number }
export type Autofit = TextAutofit

/** px grid the fitted size lands on: deterministic, and ≤ ~9 measuring rounds */
export const AUTOFIT_STEP = 0.5
/** px a box may overflow and still fit — validate()'s own `overflow <= 1` */
export const AUTOFIT_TOLERANCE = 1
/** the smallest body size at a 1280-wide slide; the a11y "small text" line */
export const AUTOFIT_MIN_PX = 12
/** the smallest title size at a 1280-wide slide */
export const AUTOFIT_MIN_TITLE_PX = 14

/** The deepest any fit goes: the body floor's share of the base (titles keep
 *  more). So a box this build fitted always has fontSize >= DEEPEST × base. */
export const AUTOFIT_DEEPEST = 0.6

/** Content height per element, measured at each element's OWN fontSize. */
export type MeasureBatch = (els: TextElement[]) => number[]

const TITLE_ROLES = new Set(['title', 'subtitle', 'kicker', 'attribution'])

/**
 * The smallest size a box shrinks to. Titles keep 70% (and 14px), body text
 * 60% (and 12px), both minima scaled with the slide's width — the outline
 * importer's fitFloor rule, so the two features never disagree. Never above
 * `base` (a box authored small does not shrink at all), and on the grid.
 */
export function autofitFloor(base: number, role: string | undefined, slideWidth: number): number {
  const k = (slideWidth > 0 ? slideWidth : 1280) / 1280
  const title = !!role && TITLE_ROLES.has(role)
  const raw = title ? Math.max(AUTOFIT_MIN_TITLE_PX * k, 0.7 * base) : Math.max(AUTOFIT_MIN_PX * k, 0.6 * base)
  const onGrid = Math.ceil(raw / AUTOFIT_STEP - 1e-9) * AUTOFIT_STEP
  return Math.min(base, onGrid)
}

/** Its size is someone else's to set: a token drives it, or it is a component
 *  copy (which follows its main's fontSize through derive). */
function sizeOwnedElsewhere(el: TextElement): boolean {
  return !!el.themeRefs?.fontSize || !!(el.component && !el.component.main)
}

/** On, and the size is ours to write. */
export function autofitActive(el: TextElement): el is TextElement & { autofit: Autofit } {
  return el.type === 'text' && el.autofit?.mode === 'shrink' && typeof el.autofit.base === 'number'
    && el.autofit.base > 0 && !sizeOwnedElsewhere(el)
}

/** Could be switched on (or off) by the author. */
export function autofitEligible(el: TextElement): boolean {
  return el.type === 'text' && !sizeOwnedElsewhere(el)
}

/**
 * The base a fit starts from. A box this build fitted can never sit below
 * DEEPEST × base, so a stored base above fontSize / DEEPEST did not come from
 * a fit: a stale or crafted file (or an older build that lowered the size).
 * Fitting from it would turn one keystroke into a jump to any size the file
 * names; it is held to the largest base the current size could be a fit of.
 * Computed, never written: a pure function of the stored fields.
 */
export function autofitBase(el: TextElement): number {
  const base = el.autofit?.base
  if (typeof base !== 'number' || !(base > 0)) return el.fontSize
  const most = el.fontSize / AUTOFIT_DEEPEST
  if (base <= most + 1e-6) return base
  // held to the grid below it, so a fit from it never writes an off-grid size
  return Math.max(el.fontSize, Math.floor(most / AUTOFIT_STEP + 1e-9) * AUTOFIT_STEP)
}

/** Switch on: the size the author sees now becomes the base. */
export function enableAutofit(el: TextElement): void {
  if (!autofitEligible(el) || el.autofit) return
  el.autofit = { mode: 'shrink', base: el.fontSize }
}

/** Switch off: back to the author's size (the text may overflow again, as
 *  PowerPoint's "Do not Autofit" leaves it). */
export function disableAutofit(el: TextElement): void {
  if (!el.autofit) return
  if (typeof el.autofit.base === 'number' && el.autofit.base > 0) el.fontSize = el.autofit.base
  delete el.autofit
}

/** No visible text: nothing to fit, so the author's size stands. (The editor
 *  draws a placeholder prompt in an empty box; that is not content.) */
export function autofitBlank(html: string): boolean {
  if (/<(img|svg)\b/i.test(html)) return false
  return !html.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;|\u00a0|\u200b/gi, ' ').trim()
}

/** The candidate sizes, floor first, base excluded unless it is the floor. */
export function autofitGrid(floor: number, base: number): number[] {
  const out: number[] = []
  for (let s = floor; s < base - 1e-9; s += AUTOFIT_STEP) out.push(Math.round(s * 2) / 2)
  if (!out.length) out.push(base)
  return out
}

/**
 * Largest grid size in [floor, base] whose content height ≤ h + tolerance —
 * base itself when the text fits at base. A batched binary search over every
 * element at once: one `measure` call per round. `over` is how far the text
 * still runs past the box at the returned size (> 0 only at the floor).
 */
export function fitSizes(els: TextElement[], doc: BentoDoc, measure: MeasureBatch): Array<{ size: number; over: number }> {
  const width = doc.size?.width ?? 1280
  const out: Array<{ size: number; over: number }> = els.map((el) => ({ size: el.autofit ? autofitBase(el) : el.fontSize, over: 0 }))
  const at = (el: TextElement, size: number): TextElement => ({ ...el, fontSize: size })
  // round 0: everything at its base
  const todo: number[] = []
  els.forEach((el, i) => { if (!autofitBlank(el.html ?? '')) todo.push(i) })
  if (!todo.length) return out
  const atBase = measure(todo.map((i) => at(els[i], out[i].size)))
  interface Search { i: number; sizes: number[]; lo: number; hi: number; needAtLo: number; needAtFloor: number }
  const open: Search[] = []
  todo.forEach((i, n) => {
    const el = els[i]
    const base = out[i].size
    if (atBase[n] <= el.h + AUTOFIT_TOLERANCE) return
    const floor = autofitFloor(base, el.role, width)
    if (floor >= base) { out[i] = { size: base, over: atBase[n] - el.h }; return }
    const sizes = autofitGrid(floor, base)
    // lo: largest index known to fit (-1 none); hi: smallest known not to (sizes.length = base)
    open.push({ i, sizes, lo: -1, hi: sizes.length, needAtLo: 0, needAtFloor: atBase[n] })
  })
  let live = open.filter((s) => s.hi - s.lo > 1)
  while (live.length) {
    const mids = live.map((s) => (s.lo + s.hi) >> 1)
    const need = measure(live.map((s, n) => at(els[s.i], s.sizes[mids[n]])))
    live.forEach((s, n) => {
      const mid = mids[n]
      if (need[n] <= els[s.i].h + AUTOFIT_TOLERANCE) { s.lo = mid; s.needAtLo = need[n] }
      else { s.hi = mid; if (mid === 0) s.needAtFloor = need[n] }
    })
    live = live.filter((s) => s.hi - s.lo > 1)
  }
  for (const s of open) {
    out[s.i] = s.lo >= 0
      ? { size: s.sizes[s.lo], over: 0 }
      : { size: s.sizes[0], over: Math.max(0, s.needAtFloor - els[s.i].h) }
  }
  return out
}

/** Keys that do not change how tall the text sets: paint, place, identity. A
 *  denylist, so a layout key (boxPadding, boxStrokeWidth) is an input by default. */
const NOT_INPUTS = new Set([
  'id', 'x', 'y', 'rotation', 'opacity', 'color', 'colorGradient', 'textStroke', 'fx', 'morph', 'morphId',
  'shadow', 'blur', 'backdropFilter', 'blend', 'name', 'groupName', 'group', 'groupId', 'locked', 'hidden',
  'link', 'alt', 'themeRefs', 'component', 'autofit', 'fontSize', 'showOnHover', 'flipX', 'flipY',
  'boxFill', 'boxRadius', 'fillHidden', 'strokeHidden', 'shadowHidden', 'blurHidden', 'parentId', 'sizing', 'placeholder',
])

function fnv(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

/** What a refit depends on — a change here (by this replica) refits the box. */
export function fitSignature(el: TextElement, doc: BentoDoc): string {
  const rec = el as unknown as Record<string, unknown>
  const parts: string[] = []
  for (const key of Object.keys(rec).sort()) {
    if (NOT_INPUTS.has(key)) continue
    const v = rec[key]
    parts.push(`${key}=${key === 'html' ? fnv(String(v ?? '')) : JSON.stringify(v)}`)
  }
  if (!el.fontFamily) parts.push(`theme=${doc.theme?.fontFamily ?? ''}`)
  // the theme's heading face (#1245 makes headings follow it): a deck-wide
  // heading font change refits the boxes it can reach
  if (!el.fontFamily || (!!el.role && TITLE_ROLES.has(el.role))) parts.push(`heading=${doc.theme?.headingFamily ?? ''}`)
  if (doc.fonts?.length) parts.push(`fonts=${fnv(JSON.stringify(doc.fonts.map((f) => [f.family, f.weight ?? '', f.style ?? ''])))}`)
  parts.push(`w=${doc.size?.width ?? 1280}`)
  return parts.join('|')
}

/** Every autofit box in the deck that this replica may size, with a stable key
 *  (element ids are unique per slide, not per deck). */
function activeBoxes(doc: BentoDoc): Array<{ key: string; el: TextElement & { autofit: Autofit } }> {
  const out: Array<{ key: string; el: TextElement & { autofit: Autofit } }> = []
  for (const s of doc.slides as Slide[]) {
    for (const el of s.elements) {
      if (el.type === 'text' && autofitActive(el)) out.push({ key: `${s.id}\u0000${el.id}`, el })
    }
  }
  return out
}

/**
 * The actor-only refit loop on a real Store. Returns the uninstaller.
 *
 * Memory is per replica: for each box, the signature of its fit inputs and the
 * fontSize it last had. A local fontSize that differs from memory is the
 * author choosing a size (the inspector's field, a paste): it becomes the new
 * base. Kept here rather than as a stored field, because a stored "fitted"
 * marker would be a register of its own, and a merge could pair one peer's
 * marker with the other's fontSize.
 */
export function wireAutofit(store: Store, measure: MeasureBatch, hooks: {
  /** the boxes whose fontSize or base this pass wrote */
  changed?: (ids: string[]) => void
  /** can this element be measured truthfully now (its font loaded)? */
  ready?: (el: TextElement) => boolean
  /** call `retry` once the fonts settle */
  settleLater?: (retry: () => void) => void
} = {}): () => void {
  const mem = new Map<string, { sig: string; size: number }>()
  /** boxes this replica changed while their font was still loading, with the
   *  signature they had then. Kept across remote ops (which re-record `mem`):
   *  the retry fits a box only while its inputs are still the ones this
   *  replica's own edit left — after an undo, or someone else's edit of that
   *  box, the signature differs and the pending fit is dropped. */
  const pendingFit = new Map<string, string>()
  const record = () => {
    mem.clear()
    for (const { key, el } of activeBoxes(store.doc)) mem.set(key, { sig: fitSignature(el, store.doc), size: el.fontSize })
  }
  record()
  // a whole document arrived (boot, Replace from JSON, a version restore, a
  // collab join snapshot): what it holds is what it is — remember, write nothing
  let replaced = false
  let waiting = false

  /**
   * One pass over the deck, writing into it in place. `settling`: the retry
   * after fonts settle measures whatever the browser has (a face that failed
   * to load must not keep the loop waiting forever). `force`: keys to refit
   * even though nothing they depend on moved (the inspector's "Fit now").
   * Returns the ids it wrote, and whether any box is waiting for its font.
   */
  const pass = (settling: boolean, force?: Set<string>): { ids: string[]; pending: boolean } => {
    const doc = store.doc
    const boxes = activeBoxes(doc)
    const seen = new Set<string>()
    const refit: Array<{ key: string; el: TextElement & { autofit: Autofit } }> = []
    const ids: string[] = []
    let pending = false
    for (const box of boxes) {
      const { key, el } = box
      seen.add(key)
      const prior = mem.get(key)
      const sig = fitSignature(el, doc)
      const sizeMoved = !!prior && el.fontSize !== prior.size
      const owed = pendingFit.get(key)
      if (owed !== undefined && owed !== sig) pendingFit.delete(key) // undone, or someone else edited it
      const forced = force?.has(key) || pendingFit.has(key)
      if (prior && !sizeMoved && prior.sig === sig && !forced) continue // nothing this box depends on moved
      if (!settling && hooks.ready && !hooks.ready(el)) { // measured later, memory untouched
        pending = true
        pendingFit.set(key, sig)
        continue
      }
      pendingFit.delete(key)
      // the author's own size (or an older build's larger one) is the new base
      if (sizeMoved || el.fontSize > el.autofit.base) {
        if (el.autofit.base !== el.fontSize) { el.autofit.base = el.fontSize; ids.push(el.id) }
      }
      refit.push(box)
      mem.set(key, { sig, size: el.fontSize })
    }
    for (const key of [...mem.keys()]) if (!seen.has(key)) mem.delete(key)
    for (const key of [...pendingFit.keys()]) if (!seen.has(key)) pendingFit.delete(key)
    if (refit.length) {
      const fits = fitSizes(refit.map((b) => b.el), doc, measure)
      refit.forEach(({ key, el }, n) => {
        const size = fits[n].size
        if (el.fontSize !== size) { el.fontSize = size; if (!ids.includes(el.id)) ids.push(el.id) }
        mem.set(key, { sig: mem.get(key)!.sig, size: el.fontSize })
      })
    }
    return { ids, pending }
  }

  const offReplace = store.on('replace', () => { record(); pendingFit.clear(); replaced = true })
  const offDoc = store.on('doc', () => {
    if (replaced || !store.announcingLocal || store.readOnly) {
      if (replaced) pendingFit.clear()
      replaced = false
      record()
      return
    }
    const { ids, pending } = pass(false)
    if (pending && hooks.settleLater && !waiting) {
      waiting = true
      hooks.settleLater(() => {
        waiting = false
        if (store.readOnly || !pendingFit.size) return
        // fit first, announce only what changed: a retry that writes nothing
        // must not bump `modified` or send a sync op
        const done = pass(true)
        if (done.ids.length) { store.touch(); hooks.changed?.(done.ids) }
      })
    }
    if (ids.length) hooks.changed?.(ids)
  })
  const refitter = (elementIds: string[]) => {
    const want = new Set(elementIds)
    const keys = new Set(activeBoxes(store.doc).filter(({ el }) => want.has(el.id) && store.slide?.elements.includes(el)).map((b) => b.key))
    if (!keys.size || store.readOnly) return
    let ids: string[] = []
    store.commit(() => { ids = pass(true, keys).ids })
    if (ids.length) hooks.changed?.(ids)
  }
  refitters.set(store, refitter)
  return () => { offReplace(); offDoc(); if (refitters.get(store) === refitter) refitters.delete(store) }
}

const refitters = new WeakMap<Store, (ids: string[]) => void>()

/**
 * Fit these boxes on the current slide now, as their own undo step — for a box
 * whose size no longer matches its text because two people changed it at once
 * (each merged field is last-writer-wins, and no replica refits on a remote
 * op). A local commit like any other edit, so the actor-only rule holds.
 */
export function refitNow(store: Store, elementIds: string[]): void {
  refitters.get(store)?.(elementIds)
}
