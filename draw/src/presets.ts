// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Style presets: sizes S, M, L and XL, the fill styles, the Sketch look, and
// the style a viewer's NEW shapes get. Pure, so a node rig runs all of it.
//
// A SIZE IS NOT A KEY. S/M/L/XL write the two keys that already exist, `sw`
// (line width) and `size` (label size), together, scaled from what the
// item's kind says: M is the kind's own (both keys removed), so a sticky note
// and a rectangle each stay in proportion, and a kind with no line (a sticky
// note, free text) keeps none. An older build reads the same two numbers.
// Which preset an item is "in" is worked out by comparing; an item whose
// numbers match none (set by hand with A+ or by an import) is in none.
//
// `fillStyle` and `look` ARE keys, additive (DECISIONS 2026-12-21): an older
// build keeps them and draws the shape clean, filled as its `fill` says.

import type { Item } from './model.ts'
import { EDGE, FILL_STYLES, STYLE_FILL, filled, kindOf, lookOf, type FillStyle } from './kinds.ts'

export type SizePreset = 's' | 'm' | 'l' | 'xl'
export const SIZES: readonly SizePreset[] = ['s', 'm', 'l', 'xl']

/** How each size scales the kind's line width and label size. M is 1, 1. */
const SCALE: Readonly<Record<SizePreset, { sw: number; size: number }>> = {
  s: { sw: 2 / 3, size: 6 / 7 },
  m: { sw: 1, size: 1 },
  l: { sw: 2, size: 9 / 7 },
  xl: { sw: 10 / 3, size: 12 / 7 },
}

const defaultsOf = (it: Item): { sw: number; size: number } =>
  it.kind === 'edge' ? { sw: EDGE.sw, size: EDGE.size } : { sw: kindOf(it.kind).sw, size: kindOf(it.kind).size }

/** The line width and label size `p` gives an item of this kind: lines to the
 *  half pixel, labels to the pixel. */
export function sizeValues(it: Item, p: SizePreset): { sw: number; size: number } {
  const d = defaultsOf(it)
  const k = SCALE[p] ?? SCALE.m
  return { sw: Math.round(d.sw * k.sw * 2) / 2, size: Math.round(d.size * k.size) }
}

/** A kind drawn with no line (a sticky note, free text) has no line to scale:
 *  a size leaves alone a line its owner gave it by hand. */
const lineless = (it: Item): boolean => defaultsOf(it).sw === 0

/** The preset an item's numbers match, or null when they match none. */
export function sizeOf(it: Item): SizePreset | null {
  const look = lookOf(it)
  for (const p of SIZES) {
    const v = sizeValues(it, p)
    if ((lineless(it) || v.sw === look.sw) && v.size === look.size) return p
  }
  return null
}

/** Put `p` on an item: the two keys, or neither when it is the kind's own. */
export function applySize(it: Item, p: SizePreset): void {
  const v = sizeValues(it, p)
  const d = defaultsOf(it)
  const rec = it as Record<string, unknown>
  // a lineless kind keeps whatever line its owner gave it by hand
  if (!lineless(it)) {
    if (v.sw === d.sw) delete rec.sw
    else rec.sw = v.sw
  }
  if (v.size === d.size) delete rec.size
  else rec.size = v.size
}

/** Kinds a fill style is offered for: ones with an inside to paint. A sticky
 *  note is its colour, free text has no inside, a frame holds other things. */
// (integration) nor a picture (draw-images: it covers its inside) or a stroke (draw-ink: all line)
export const takesFill = (it: Item): boolean => it.kind !== 'edge' && !['sticky', 'text', 'frame', 'image', 'ink'].includes(it.kind)

/** Kinds the Sketch look is offered for: anything with a line. */
export const takesSketch = (it: Item): boolean => !['sticky', 'text', 'image', 'ink'].includes(it.kind)

/** The fill style an item shows. The fill colour wins over a solid or half
 *  style (kinds.ts filled): a shape with no fill colour shows "none". */
export function fillStyleOf(it: Item): FillStyle {
  const look = lookOf(it)
  if (look.fillStyle === 'hatch') return 'hatch'
  if (!filled(look)) return 'none'
  return look.fillStyle === 'semi' ? 'semi' : 'solid'
}

const bare = (c: unknown): boolean => typeof c !== 'string' || /^\s*(none|transparent)?\s*$/i.test(c)

/**
 * Put a fill style on a shape, so that what it shows is what was chosen and
 * the fill colour swatches go on working after it:
 *   - "none" is written as `fill: 'none'`, the key every build reads, so an
 *     older build draws it hollow too, and choosing a colour fills it again;
 *   - any other style on a shape with no fill colour gives it back its kind's
 *     colour (the shapes' grey for a kind with none), since the colour wins;
 *   - solid is what a filled shape already is, so it is not written.
 */
export function applyFillStyle(it: Item, f: FillStyle): void {
  if (!takesFill(it)) return
  const rec = it as Record<string, unknown>
  delete rec.fillStyle
  if (f === 'none') { rec.fill = 'none'; return }
  if (bare(lookOf(it).fill)) {
    delete rec.fill
    if (bare(lookOf(it).fill)) rec.fill = STYLE_FILL
  }
  if (f !== 'solid') rec.fillStyle = f
}

export function applySketch(it: Item, on: boolean): void {
  const rec = it as Record<string, unknown>
  if (on && takesSketch(it)) rec.look = 'sketch'
  else if (rec.look === 'sketch') delete rec.look
}

/** The style a viewer's new shapes and connectors get. Kept by this browser,
 *  never in a drawing. */
export interface NewStyle { size: SizePreset; fill: FillStyle | null; sketch: boolean }

export const PLAIN: NewStyle = { size: 'm', fill: null, sketch: false }

/** A stored value read back, whatever is there: anything unknown is plain. */
export function readStyle(v: unknown): NewStyle {
  const o = v && typeof v === 'object' ? v as Record<string, unknown> : {}
  return {
    size: (SIZES as readonly unknown[]).includes(o.size) ? o.size as SizePreset : 'm',
    fill: (FILL_STYLES as readonly unknown[]).includes(o.fill) ? o.fill as FillStyle : null,
    sketch: o.sketch === true,
  }
}

/** A new item, given the viewer's style. The plain style changes nothing. */
export function decorate(it: Item, st: NewStyle): void {
  if (st.size !== 'm') applySize(it, st.size)
  if (st.fill) applyFillStyle(it, st.fill)
  if (st.sketch) applySketch(it, true)
}
