// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE THEME GALLERY'S THEMES, and the one function that restyles a deck with
// one of them. DOM-free; the dialog is editor/themegallery.ts.
//
// A THEME IS APPLIED, NOT REFERENCED. There is no `theme.id` in the file: a
// theme is a set of values written into the fields the format already has
// (the palette, the faces, the chart palette, the table defaults), and the
// deck owns them from then on. An older shell opens the result as an ordinary
// deck of ordinary literals, and editing a slot afterwards is editing the
// deck, not "breaking" a theme. (docs/DECISIONS.md)
//
// WHAT FOLLOWS THE THEME, in applyTheme's order:
//   1. what the built-in layouts put on a slide before they carried refs
//      (their exact literals, on their exact ids) is bound as they are now;
//   2. ADOPTION, once, on a deck no gallery theme has styled yet
//      (galleryStyled): an unbound, fully opaque colour that is EXACTLY one
//      of the deck's current palette colours becomes a ref to that slot
//      (role-ordered: a surface prefers a background slot, ink a text slot).
//      Any other colour — a translucent veil included — is the author's and
//      stays put;
//   3. the theme's fields are written (the Background 1 / Text 1 pair swapped
//      for a deck whose slides sit on its ink, so a dark theme makes it dark);
//   4. charts still on the deck's chart palette take the new one, and their
//      type follows the body face;
//   5. text in the deck's heading or body face takes the new heading or body
//      face (headings by role or size);
//   6. the refs settle (palette, then tokens, then own-alpha marks), so the
//      editor's derive pass after the commit is a fixed point; text that read
//      well before and would not now takes the theme colour that reads best;
//   7. the shell's faces the theme names are declared, and a built-in face
//      nothing names any more is dropped.
// …and, between 3 and 6, the theme's BACKDROP (dressSlide): a theme that has
// one puts up to three locked, full-bleed shapes at the bottom of every slide
// on its page (or emphasis) colour — a soft gradient, a glow, a pattern —
// every colour a ref, so a later palette edit recolours them. A theme
// without one takes them away again. (docs/DECISIONS.md: theme backdrops)
// It never touches html, notes, comments, assets, code colours, colour tokens,
// brand, morph colours, states, hidden flags or ids. One call is one edit:
// the editor wraps it in ONE store.commit, so it is one undo step and an
// ordinary diff for collaborators.

import type { BentoDoc, ShapeElement, Slide, SlideElement, TextElement } from './model.ts'
import { BACKDROP_IDS, BACKDROP_LAYOUT_ID, builtinLayouts, chartColorsFor, deriveChartPalette, FONT_STACK, isBackdrop } from './model.ts'
import { canonicalAlphaRefs, formatThemeRef, keepAlpha, OWN_ALPHA, paletteOf, parseThemeRef, resolveRef, resolveThemeRefs, setColor, type Palette } from './palette.ts'
import { LIMITS } from './untrusted.ts'
import { syncTokenRefs } from './tokens.ts'
import { BUILTIN_FONTS } from './fonts.ts'

export interface DeckTheme {
  id: string
  /** a proper noun, shown as it is in every language */
  name: string
  dark: boolean
  palette: {
    bg1: string; tx1: string; bg2: string; tx2: string
    accent1: string; accent2: string; accent3: string
    accent4: string; accent5: string; accent6: string
  }
  heading: string
  body: string
  /** the shell's own faces (fonts.ts BUILTIN_FONTS) the stacks above name */
  faces?: Array<{ family: string; asset: `builtin:${string}`; weight?: string }>
  /** six series colours, the first accent1 */
  chart: string[]
  /** the soft backdrop it lays under every slide on its page colour, and on
   *  its emphasis colour (section slides); absent = flat slides */
  backdrop?: BackdropSpec
}

/**
 * One slide colour's backdrop. Every colour is a palette slot (the slide's
 * own, its ink, or accent 1), so it follows the deck's palette afterwards.
 *   base   a gradient from the slide's colour to that colour shifted by
 *          `shift` % lightness (palette.ts shiftLightness), along `angle`;
 *   glow   a radial wash of accent 1 at `alpha` (two hex digits) fading to
 *          nothing, centred at (cx, cy) with radius r, fractions of the slide;
 *   motif  a faint stroked pattern in accent 1 or the ink at `alpha`: arcs
 *          about the bottom-right corner, or an 80px grid.
 */
export interface BackdropLayer {
  base: { angle: number; shift: number }
  glow?: { cx: number; cy: number; r: number; alpha: string }
  motif?: { kind: 'arcs' | 'grid'; ink: 'accent1' | 'ink'; alpha: string }
}
export interface BackdropSpec {
  /** slides on the deck's page colour (Background 1, or Text 1 on an inverted deck) */
  page: BackdropLayer
  /** slides on Background 2; absent = those stay flat */
  emphasis?: BackdropLayer
}

const INSTRUMENT = { family: 'Instrument Sans', asset: 'builtin:instrument-sans', weight: '400 700' } as const
const FRAUNCES = { family: 'Fraunces', asset: 'builtin:fraunces-900', weight: '900' } as const
const INSTRUMENT_STACK = "'Instrument Sans', -apple-system, 'Segoe UI', Helvetica, sans-serif"
const FRAUNCES_STACK = "'Fraunces', Georgia, serif"
const HELVETICA_STACK = "'Helvetica Neue', Helvetica, Arial, sans-serif"
const PALATINO_STACK = "Palatino, 'Palatino Linotype', 'Book Antiqua', Georgia, serif"
const GEORGIA_STACK = "Georgia, 'Times New Roman', serif"
const MONO_STACK = "ui-monospace, 'SF Mono', Menlo, Consolas, 'Courier New', monospace"

const CLASSIC_CHART = deriveChartPalette('#F7A600')

/**
 * Twelve, each held by scripts/test-slides-themes.ts to: body ink on the
 * background ≥ 7:1; Background 2 dark and Text 2 light (the emphasis pair a
 * section slide and a table header use), ≥ 4.5:1, with white on Background 2
 * ≥ 4.5:1 too; accent 1 ≥ 3:1 on Background 2 (a kicker on a section slide);
 * the first chart colour ≥ 3:1 on the background (Classic excepted — it IS a
 * new deck's look, amber and all); every first family a system family or a
 * face the shell carries. The four with a backdrop are held to the same rules
 * on EVERY stop of it — each gradient stop with the glow and the pattern
 * composited over it at their strongest — and no two themes share the
 * fingerprint themeMatches reads (background, ink, accent 1, body face).
 */
export const BUILTIN_THEMES: readonly DeckTheme[] = [
  {
    id: 'classic', name: 'Classic', dark: false,
    palette: {
      bg1: '#FFFFFF', tx1: '#1E2A3A', bg2: '#1E2A3A', tx2: '#FFFFFF', accent1: '#F7A600',
      accent2: CLASSIC_CHART[1], accent3: CLASSIC_CHART[2], accent4: CLASSIC_CHART[3], accent5: CLASSIC_CHART[4], accent6: CLASSIC_CHART[5],
    },
    heading: FONT_STACK, body: FONT_STACK, chart: CLASSIC_CHART,
  },
  {
    id: 'bento', name: 'Bento', dark: false,
    palette: {
      bg1: '#F2F0EA', tx1: '#0D1B2E', bg2: '#16273E', tx2: '#DCE3EC', accent1: '#C25A43',
      accent2: '#5E7699', accent3: '#FF9E8A', accent4: '#8FA3BF', accent5: '#E0A458', accent6: '#41597A',
    },
    heading: FRAUNCES_STACK, body: INSTRUMENT_STACK, faces: [FRAUNCES, INSTRUMENT],
    chart: ['#C25A43', '#5E7699', '#FF9E8A', '#8FA3BF', '#E0A458', '#41597A'],
  },
  {
    id: 'paper', name: 'Paper', dark: false,
    palette: {
      bg1: '#FBF7F0', tx1: '#2B2118', bg2: '#2A2019', tx2: '#F6EEE3', accent1: '#C0502F',
      accent2: '#2F6F6A', accent3: '#C99A2E', accent4: '#6B4E9B', accent5: '#7A8B3A', accent6: '#8C5A3C',
    },
    heading: PALATINO_STACK, body: GEORGIA_STACK,
    chart: ['#C0502F', '#2F6F6A', '#C99A2E', '#6B4E9B', '#7A8B3A', '#8C5A3C'],
  },
  {
    id: 'swiss', name: 'Swiss', dark: false,
    palette: {
      bg1: '#FFFFFF', tx1: '#111111', bg2: '#111111', tx2: '#FFFFFF', accent1: '#E30613',
      accent2: '#1F1F1F', accent3: '#8C8C8C', accent4: '#F07F86', accent5: '#5A5A5A', accent6: '#B8000B',
    },
    heading: HELVETICA_STACK, body: HELVETICA_STACK,
    chart: ['#E30613', '#1F1F1F', '#8C8C8C', '#F07F86', '#5A5A5A', '#B8000B'],
  },
  {
    id: 'mint', name: 'Mint', dark: false,
    palette: {
      bg1: '#F4FBF8', tx1: '#0F2A24', bg2: '#0A2C25', tx2: '#E3F6EF', accent1: '#0B8F6B',
      accent2: '#3D7DD8', accent3: '#F2A541', accent4: '#7FC8B0', accent5: '#9B6FD0', accent6: '#E5686B',
    },
    heading: INSTRUMENT_STACK, body: INSTRUMENT_STACK, faces: [INSTRUMENT],
    chart: ['#0B8F6B', '#3D7DD8', '#F2A541', '#7FC8B0', '#9B6FD0', '#E5686B'],
  },
  {
    id: 'midnight', name: 'Midnight', dark: true,
    palette: {
      bg1: '#0E1525', tx1: '#E8EDF5', bg2: '#1E3A8A', tx2: '#FFFFFF', accent1: '#6EA8FF',
      accent2: '#F5B84B', accent3: '#4FD1C5', accent4: '#F27E9B', accent5: '#A78BFA', accent6: '#9AE66E',
    },
    heading: INSTRUMENT_STACK, body: INSTRUMENT_STACK, faces: [INSTRUMENT],
    chart: ['#6EA8FF', '#F5B84B', '#4FD1C5', '#F27E9B', '#A78BFA', '#9AE66E'],
  },
  {
    id: 'ember', name: 'Ember', dark: true,
    palette: {
      bg1: '#1A1210', tx1: '#F7EDE6', bg2: '#4A1D10', tx2: '#FFE9DC', accent1: '#FF7A45',
      accent2: '#F2C14E', accent3: '#E8505B', accent4: '#B3826B', accent5: '#FFB38A', accent6: '#8E6C8A',
    },
    heading: FRAUNCES_STACK, body: INSTRUMENT_STACK, faces: [FRAUNCES, INSTRUMENT],
    chart: ['#FF7A45', '#F2C14E', '#E8505B', '#B3826B', '#FFB38A', '#8E6C8A'],
  },
  {
    id: 'terminal', name: 'Terminal', dark: true,
    palette: {
      bg1: '#0B0F0C', tx1: '#D7F5DD', bg2: '#12301C', tx2: '#E9FFE9', accent1: '#39D353',
      accent2: '#56B6F7', accent3: '#F7C948', accent4: '#C678DD', accent5: '#FF7B72', accent6: '#7EE0C3',
    },
    heading: MONO_STACK, body: FONT_STACK,
    chart: ['#39D353', '#56B6F7', '#F7C948', '#C678DD', '#FF7B72', '#7EE0C3'],
  },
  {
    id: 'aurora', name: 'Aurora', dark: true,
    palette: {
      bg1: '#0B1022', tx1: '#EAF0FF', bg2: '#1C2B78', tx2: '#FFFFFF', accent1: '#8AA8FF',
      accent2: '#F7B267', accent3: '#5EE6C8', accent4: '#F28AB3', accent5: '#B79CFF', accent6: '#9BE7FF',
    },
    heading: INSTRUMENT_STACK, body: INSTRUMENT_STACK, faces: [INSTRUMENT],
    chart: ['#8AA8FF', '#F7B267', '#5EE6C8', '#F28AB3', '#B79CFF', '#9BE7FF'],
    backdrop: {
      page: { base: { angle: 160, shift: 7 }, glow: { cx: 0.85, cy: 0.12, r: 0.7, alpha: '40' } },
      emphasis: { base: { angle: 160, shift: -30 }, glow: { cx: 0.85, cy: 0.12, r: 0.7, alpha: '40' } },
    },
  },
  {
    id: 'dune', name: 'Dune', dark: false,
    palette: {
      bg1: '#FBF6EE', tx1: '#2B2016', bg2: '#22160E', tx2: '#F8EEDF', accent1: '#C2582B',
      accent2: '#2E6E73', accent3: '#B8862B', accent4: '#7A4E8C', accent5: '#6E7F3A', accent6: '#8C5A3C',
    },
    heading: FRAUNCES_STACK, body: INSTRUMENT_STACK, faces: [FRAUNCES, INSTRUMENT],
    chart: ['#C2582B', '#2E6E73', '#B8862B', '#7A4E8C', '#6E7F3A', '#8C5A3C'],
    backdrop: {
      page: { base: { angle: 180, shift: -5 }, motif: { kind: 'arcs', ink: 'accent1', alpha: '22' } },
      emphasis: { base: { angle: 180, shift: 8 } },
    },
  },
  {
    id: 'blueprint', name: 'Blueprint', dark: true,
    palette: {
      bg1: '#0E2A47', tx1: '#E8F1FA', bg2: '#08182B', tx2: '#DCEBFA', accent1: '#FFC857',
      accent2: '#6FD3FF', accent3: '#FF8A65', accent4: '#9CE37D', accent5: '#C9A7FF', accent6: '#7FB2E5',
    },
    heading: MONO_STACK, body: HELVETICA_STACK,
    chart: ['#FFC857', '#6FD3FF', '#FF8A65', '#9CE37D', '#C9A7FF', '#7FB2E5'],
    backdrop: {
      page: { base: { angle: 180, shift: -30 }, motif: { kind: 'grid', ink: 'ink', alpha: '14' } },
      emphasis: { base: { angle: 180, shift: 15 } },
    },
  },
  {
    id: 'bloom', name: 'Bloom', dark: false,
    palette: {
      bg1: '#FFFDFB', tx1: '#241B2F', bg2: '#1F1029', tx2: '#FBEFFF', accent1: '#D6457A',
      accent2: '#6C4AB6', accent3: '#B7791F', accent4: '#2E8C83', accent5: '#C2417F', accent6: '#8A6E5A',
    },
    heading: PALATINO_STACK, body: INSTRUMENT_STACK, faces: [INSTRUMENT],
    chart: ['#D6457A', '#6C4AB6', '#B7791F', '#2E8C83', '#C2417F', '#8A6E5A'],
    backdrop: {
      page: { base: { angle: 135, shift: -3 }, glow: { cx: 0.1, cy: 0.08, r: 0.75, alpha: '1F' } },
      emphasis: { base: { angle: 135, shift: 8 }, glow: { cx: 0.1, cy: 0.08, r: 0.75, alpha: '1F' } },
    },
  },
]

/** First family of a stack, unquoted and lowercased (validate.ts's rule). */
export function firstFamily(stack: string | undefined): string {
  return ((stack ?? '').split(',')[0] ?? '').trim().replace(/^['"]|['"]$/g, '').trim().toLowerCase()
}
const sameFace = (a: string | undefined, b: string | undefined) => !!a && !!b && firstFamily(a) === firstFamily(b)

/** Is this the deck's look now? Background, ink, accent and body face. */
export function themeMatches(doc: BentoDoc, th: DeckTheme): boolean {
  const t = doc.theme
  const [bg, tx] = [t.background.toLowerCase(), t.color.toLowerCase()]
  const [b1, t1] = [th.palette.bg1.toLowerCase(), th.palette.tx1.toLowerCase()]
  // either way round: an inverted deck holds the pair swapped (applyTheme)
  return ((bg === b1 && tx === t1) || (bg === t1 && tx === b1)) &&
    t.accent.toLowerCase() === th.palette.accent1.toLowerCase() &&
    sameFace(t.fontFamily, th.body)
}

/** The table defaults a theme writes (applyTheme step 4). */
const themeTable = (p: DeckTheme['palette']) =>
  ({ headerBg: p.bg2, headerColor: p.tx2, color: p.tx1, zebra: p.tx1 + '0D', borderColor: p.tx1 + '24' })

/**
 * Is the deck wearing a gallery theme now — its look, its chart palette and
 * its table defaults all exactly a built-in theme's? A fingerprint of what
 * applyTheme writes, read from fields the format already has.
 */
export function galleryStyled(doc: BentoDoc): DeckTheme | null {
  const t = doc.theme
  const lc = (a: readonly string[] | undefined) => (a ?? []).map((c) => c.toLowerCase()).join()
  for (const th of BUILTIN_THEMES) {
    if (!themeMatches(doc, th) || lc(t.chartPalette) !== lc(th.chart) || !t.table) continue
    const want = themeTable(th.palette) as Record<string, string>
    const have = t.table as Record<string, unknown>
    if (Object.entries(want).every(([k, v]) => typeof have[k] === 'string' && (have[k] as string).toLowerCase() === v.toLowerCase())) return th
  }
  return null
}

/** Do more of the deck's slides sit on its ink (Text 1) than on its
 *  background (Background 1)? By the slides' bindings, so the answer does
 *  not change from one theme to the next. */
function invertedDeck(doc: BentoDoc): boolean {
  let ink = 0, page = 0
  for (const s of doc.slides) {
    const ref = s.themeRefs?.background ? parseThemeRef(s.themeRefs.background) : null
    if (ref?.slot === 'tx1') ink++
    else if (ref?.slot === 'bg1') page++
  }
  return ink > page
}

/**
 * The colours the built-in layouts wrote before they carried refs. On a
 * built-in layout's own element id, a colour field still holding one of these
 * with no ref is the layout's, not the author's, and is bound as the layout
 * binds it today.
 */
export const LEGACY_LAYOUT_LITERALS: ReadonlySet<string> = new Set([
  '#ffffff', '#1e2a3a', '#f7a600', '#45566b', '#586a80', '#8a98ab', '#f3f0ea',
])
/** A built-in's literal now (ink at an opacity) → the grey it used to write. */
const LEGACY_GREYS: Readonly<Record<string, string>> = {
  '#1e2a3aca': '#45566b', '#1e2a3ab3': '#586a80', '#1e2a3a7a': '#8a98ab', '#1e2a3a13': '#f3f0ea',
}
/** What a pre-ref built-in wrote where it now writes `literal`. */
const legacyOf = (literal: string): string => {
  const l = literal.toLowerCase()
  return LEGACY_GREYS[l] ?? l
}

// --- colour matching -----------------------------------------------------------

/** RGB of a hex or rgb()/rgba() colour; null for anything else (a gradient, a name). */
function rgbOf(c: unknown): string | null {
  if (typeof c !== 'string') return null
  const s = c.trim()
  const h = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)
  if (h) {
    let x = h[1]
    if (x.length <= 4) x = x.split('').map((ch) => ch + ch).join('')
    return x.slice(0, 6).toLowerCase()
  }
  const m = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/i.exec(s)
  if (!m) return null
  return [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')
}

/** Is this colour fully transparent? Nothing to theme there. */
function transparent(c: string): boolean {
  const s = c.trim().toLowerCase()
  if (s === 'transparent') return true
  if (/^#[0-9a-f]{8}$/.test(s)) return s.endsWith('00')
  const m = /^rgba\(([^)]+)\)$/.exec(s)
  return !!m && Number(m[1].split(/[\s,/]+/)[3]) === 0
}

type Slot = keyof Omit<Palette, 'hlink' | 'folHlink'>
const SURFACE_ORDER: Slot[] = ['bg1', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'tx1', 'tx2']
const INK_ORDER: Slot[] = ['tx1', 'tx2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'bg1', 'bg2']
/** Paths whose colour is a surface (prefers a background slot); everything else is ink. */
const SURFACE = new Set(['background', 'fill', 'boxFill', 'style.headerBg'])

/** The slot a colour exactly is, in the order its role prefers. */
function slotFor(colour: string, path: string, palette: Palette): Slot | null {
  // only a fully opaque colour IS a palette colour: a translucent white veil
  // or a tinted wash is the author's own pick, alpha and all
  const rgb = rgbOf(colour)
  if (!rgb || transparent(colour) || !opaque(colour)) return null
  const last = path.split('.').pop()!
  const order = SURFACE.has(path) || last === 'background' ? SURFACE_ORDER : INK_ORDER
  for (const s of order) if (rgbOf(palette[s]) === rgb) return s
  return null
}

type Holder = Record<string, unknown> & { themeRefs?: Record<string, string> }

/** WCAG relative luminance of an `rrggbb` string. */
function lum(rgb6: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(rgb6.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrastOf = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
/** Is a colour fully opaque? (A translucent shape is not what text reads against.) */
function opaque(c: string): boolean {
  const s = c.trim().toLowerCase()
  if (/^#[0-9a-f]{8}$/.test(s)) return s.endsWith('ff')
  if (/^#[0-9a-f]{4}$/.test(s)) return s.endsWith('f')
  const m = /^rgba\(([^)]+)\)$/.exec(s)
  return !m || !(Number(m[1].split(/[\s,/]+/)[3]) < 1)
}

/**
 * What a text box reads against: its own opaque background, else the topmost
 * opaque shape under its centre, else its slide's background. As a colour (`rrggbb`), or null when that is
 * not a plain colour (a gradient string, an image).
 */
function surfaceUnder(s: Slide, i: number): string | null {
  const el = s.elements[i]
  if (el.type === 'text' && typeof el.boxFill === 'string' && rgbOf(el.boxFill) && !transparent(el.boxFill) && opaque(el.boxFill)) return rgbOf(el.boxFill)
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2
  for (let j = i - 1; j >= 0; j--) {
    const e = s.elements[j]
    if (e.type !== 'shape' || typeof e.fill !== 'string' || (e.opacity ?? 1) < 0.9) continue
    if (cx < e.x || cx > e.x + e.w || cy < e.y || cy > e.y + e.h) continue
    if (!rgbOf(e.fill) || transparent(e.fill) || !opaque(e.fill)) continue
    return rgbOf(e.fill)
  }
  return typeof s.background === 'string' ? rgbOf(s.background) : null
}
const MAX_REFS = 64 // untrusted.ts LIMITS.themeRefs

/** Every colour path on an element that adoption may bind. Never html, option, rows, markup or link. */
function colourPaths(el: Holder): string[] {
  const out: string[] = []
  if (typeof el.fill === 'string' && !Array.isArray(el.fills)) out.push('fill')
  if (typeof el.stroke === 'string' && !Array.isArray(el.strokes)) out.push('stroke')
  if (typeof el.color === 'string') out.push('color')
  if (typeof el.boxFill === 'string') out.push('boxFill')
  if (typeof el.boxStroke === 'string') out.push('boxStroke')
  for (const g of ['fillGradient', 'strokeGradient', 'colorGradient']) {
    const stops = (el[g] as { stops?: Array<{ color?: unknown }> } | undefined)?.stops
    if (Array.isArray(stops)) stops.forEach((st, i) => { if (typeof st?.color === 'string') out.push(`${g}.stops.${i}.color`) })
  }
  if (el.type === 'table' && el.style && typeof el.style === 'object') {
    const st = el.style as Record<string, unknown>
    for (const k of ['headerBg', 'headerColor', 'zebra', 'borderColor', 'color']) if (typeof st[k] === 'string') out.push(`style.${k}`)
  }
  return out
}

const isCopy = (el: SlideElement) => !!el.component && !el.component.main
const read = (h: Holder, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), h)

function adopt(h: Holder, path: string, palette: Palette, counts: { bound: number; kept: number }) {
  if (h.themeRefs?.[path]) return
  const v = read(h, path)
  if (typeof v !== 'string' || !rgbOf(v) || transparent(v)) return
  const slot = slotFor(v, path, palette)
  if (!slot || Object.keys(h.themeRefs ?? {}).length >= MAX_REFS) { counts.kept++; return }
  ;(h.themeRefs ??= {})[path] = slot // the literal stays; the settle pass writes the new colour
  counts.bound++
}

// --- the restyle -----------------------------------------------------------------

export interface ApplyResult {
  /** colours newly bound to a palette slot */
  bound: number
  /** layout colours from before layouts carried refs, now bound */
  upgraded: number
  /** colours left as the author set them */
  kept: number
  charts: number
  fonts: number
  /** backdrop layers laid (a theme without a backdrop lays none and takes any away) */
  backdrops: number
}

const HEADING_ROLES = new Set(['title', 'quote'])
const isHeading = (el: TextElement, doc: BentoDoc) =>
  HEADING_ROLES.has(el.role ?? '') || (el.fontSize ?? 0) >= 0.055 * doc.size.height

const isBackdropLayout = (l: Slide) => l.id === BACKDROP_LAYOUT_ID
/** Every slide-shaped holder: the slides, then the document's own layouts (the
 *  theme's own one apart: keepBackdropLayout makes it whole). */
const holdersOf = (doc: BentoDoc): Slide[] => [...doc.slides, ...(doc.layouts ?? []).filter((l) => !isBackdropLayout(l))]

/** The deck's heading face before the restyle: the theme's when it names one,
 *  else what most of its titles are set in when that is not the body face. */
function headingFaceOf(doc: BentoDoc, body: string): string {
  if (doc.theme.headingFamily) return doc.theme.headingFamily
  const n = new Map<string, number>()
  for (const s of holdersOf(doc)) for (const el of s.elements) {
    if (el.type !== 'text' || !HEADING_ROLES.has(el.role ?? '') || !el.fontFamily || sameFace(el.fontFamily, body)) continue
    n.set(el.fontFamily, (n.get(el.fontFamily) ?? 0) + 1)
  }
  let best = body, most = 0
  for (const [f, c] of n) if (c > most) { best = f; most = c }
  return best
}

/** Bind the colours a pre-ref built-in layout left on its own ids (step 1). */
function upgradeLegacyLayouts(doc: BentoDoc): number {
  const twins = new Map<string, SlideElement>()
  const layoutOfEl = new Map<string, Slide>()
  for (const ly of builtinLayouts(doc.size)) for (const el of ly.elements) { twins.set(el.id, el); layoutOfEl.set(el.id, ly) }
  let n = 0
  // exactly what that layout wrote there: an author's recolour stays theirs
  const legacy = (v: unknown, was: string) => typeof v === 'string' && LEGACY_LAYOUT_LITERALS.has(was) && v.trim().toLowerCase() === was
  for (const s of holdersOf(doc)) {
    let from: Slide | undefined
    for (const el of s.elements) {
      const twin = twins.get(el.id)
      if (!twin || isCopy(el)) continue
      from ??= layoutOfEl.get(el.id)
      const h = el as unknown as Holder
      const tw = twin as unknown as Holder
      for (const path of ['color', 'fill']) {
        const ref = tw.themeRefs?.[path]
        if (!ref || h.themeRefs?.[path] || typeof tw[path] !== 'string' || !legacy(h[path], legacyOf(tw[path] as string))) continue
        if (path === 'fill' && Array.isArray(h.fills)) continue
        setColor(h, path, tw[path] as string, ref)
        n++
      }
    }
    // the slide a built-in laid out keeps that layout's background
    const sh = s as unknown as Holder
    const bgRef = (from as unknown as Holder | undefined)?.themeRefs?.background
    if (from && bgRef && !sh.themeRefs?.background && legacy(s.background, from.background.toLowerCase())) {
      setColor(sh, 'background', from.background, bgRef)
      n++
    }
  }
  return n
}

/**
 * Restyle the whole deck with `th`, in place. Pure (no DOM) and deterministic:
 * applying the same theme twice changes nothing the second time, on any deck.
 * A → B → A comes back to the first A unless B had to rescue text (step 7):
 * that text keeps the readable colour it was rescued to, and the deck is
 * still A's fixed point. Returns what it did, for the toast and the rigs.
 */
export function applyTheme(doc: BentoDoc, th: DeckTheme): ApplyResult {
  const res: ApplyResult = { bound: 0, upgraded: 0, kept: 0, charts: 0, fonts: 0, backdrops: 0 }
  const t = doc.theme
  // 1. what the deck looks like now
  const before = paletteOf(doc)
  const oldChart = chartColorsFor(t).map((c) => c.toLowerCase())
  const oldBody = t.fontFamily
  const oldHead = headingFaceOf(doc, oldBody)

  // which unbound text reads well where it sits now (see step 7)
  const legible = new Set<SlideElement>()
  for (const s of holdersOf(doc)) s.elements.forEach((el, i) => {
    const ref = el.themeRefs?.color
    if (el.type !== 'text' || isBackdrop(el) || (ref && !parseThemeRef(ref))) return // a token's colour is the token's
    const ink = rgbOf(el.color), under = surfaceUnder(s, i)
    if (ink && under && contrastOf(ink, under) >= 3) legible.add(el)
  })

  // 2. layouts from before refs
  res.upgraded = upgradeLegacyLayouts(doc)

  // 3. adoption: a colour that IS one of the deck's colours becomes a ref to it.
  // Once, on a deck the gallery has not styled yet: on a deck that already
  // wears a gallery theme every colour that was the deck's is bound, and an
  // unbound one that happens to match the CURRENT theme's palette is a
  // colour the author kept — binding it now would make a second click on
  // the same tile (or A → B → A) recolour it.
  if (!galleryStyled(doc)) for (const s of holdersOf(doc)) {
    if (typeof s.background === 'string') adopt(s as unknown as Holder, 'background', before, res)
    for (const el of s.elements) {
      if (isCopy(el) || isBackdrop(el)) continue // a copy follows its main (components.ts); a backdrop is bound already
      const h = el as unknown as Holder
      for (const path of colourPaths(h)) adopt(h, path, before, res)
    }
  }

  // 4. the theme's own fields. A deck whose slides mostly sit on its INK
  // (the starter deck: navy slides bound to Text 1, paper ones the
  // exception) is inverted relative to the slots, so the theme goes in the
  // same way round: its background onto the slot those slides use. Then a
  // dark theme makes the deck dark and a light one light, as its tile shows.
  const p = th.palette
  const inverted = invertedDeck(doc)
  t.background = inverted ? p.tx1 : p.bg1
  t.color = inverted ? p.bg1 : p.tx1
  t.accent = p.accent1
  t.palette = { ...t.palette, bg2: p.bg2, tx2: p.tx2, accent2: p.accent2, accent3: p.accent3, accent4: p.accent4, accent5: p.accent5, accent6: p.accent6 }
  t.fontFamily = th.body
  if (sameFace(th.heading, th.body)) delete t.headingFamily
  else t.headingFamily = th.heading
  t.table = { ...t.table, ...themeTable(p) }
  t.chartPalette = th.chart.slice()

  // 4b. the theme's backdrop on every slide (and layout) on its page or
  // emphasis colour, now that the palette is the theme's; any other theme's
  // goes. Its literals are resolved already, so the settle below leaves them.
  for (const s of holdersOf(doc)) res.backdrops += dressSlide(doc, s, th, inverted)
  keepBackdropLayout(doc, th, inverted)

  // 5. charts still on the deck's palette, and their type
  const newChart = chartColorsFor(t)
  const oldFirst = firstFamily(oldBody)
  const newFirst = th.body.split(',')[0].trim().replace(/^['"]|['"]$/g, '')
  for (const s of holdersOf(doc)) for (const el of s.elements) {
    if (el.type !== 'chart' || isCopy(el) || !el.option || typeof el.option !== 'object') continue
    const opt = el.option as { color?: unknown; textStyle?: { fontFamily?: unknown } }
    let moved = false
    if (Array.isArray(opt.color) && opt.color.length === oldChart.length &&
      opt.color.every((c, i) => typeof c === 'string' && c.toLowerCase() === oldChart[i]) &&
      opt.color.some((c, i) => c !== newChart[i])) {
      opt.color = newChart.slice()
      moved = true
    }
    const ts = opt.textStyle
    if (ts && typeof ts === 'object' && typeof ts.fontFamily === 'string' &&
      firstFamily(ts.fontFamily) === oldFirst && ts.fontFamily !== newFirst) {
      ts.fontFamily = newFirst
      moved = true
    }
    if (moved) res.charts++
  }

  // 6. type: the deck's heading and body faces become the theme's
  const twoFaces = !sameFace(oldHead, oldBody)
  // a face that already IS the one it would take keeps its own stack (a
  // code box's longer monospace list stays when Terminal's heading is mono)
  const keepSame = (cur: string, next: string | null) => (next && !sameFace(cur, next) ? next : null)
  const faceFor = (cur: string, heading: boolean): string | null => {
    if (twoFaces && sameFace(cur, oldHead)) return keepSame(cur, th.heading)
    if (sameFace(cur, oldBody)) return keepSame(cur, heading ? th.heading : th.body)
    return null
  }
  for (const s of holdersOf(doc)) for (const el of s.elements) {
    if (isCopy(el) || el.themeRefs?.fontFamily) continue
    if (el.type === 'text') {
      if (!el.fontFamily) continue // '' inherits; it stays inheriting
      const next = faceFor(el.fontFamily, isHeading(el, doc))
      if (next && next !== el.fontFamily) { el.fontFamily = next; res.fonts++ }
    } else if (el.type === 'table' && el.style?.fontFamily && sameFace(el.style.fontFamily, oldBody) && el.style.fontFamily !== th.body) {
      el.style.fontFamily = th.body
      res.fonts++
    }
  }
  for (const tok of Object.values(t.tokens?.set ?? {})) {
    if (tok.type !== 'fontFamily') continue
    for (const [mode, v] of Object.entries(tok.values)) {
      if (typeof v !== 'string') continue
      const next = keepSame(v, twoFaces && sameFace(v, oldHead) ? th.heading : sameFace(v, oldBody) ? th.body : null)
      if (next && next !== v) tok.values[mode] = next
    }
  }
  // 7. settle: literals from the palette, tokens, then the own-alpha marks
  resolveThemeRefs(doc)
  syncTokenRefs(doc, true)
  canonicalAlphaRefs(doc)
  // …and keep it legible. Text that read well before and would now vanish
  // into what it sits on — white on a panel that took the theme's light ink,
  // an accent kicker on a page that turned dark — takes the theme colour that
  // reads best there: another accent if it was an accent (≥ 3:1), else the
  // ink or background pair (≥ 4.5:1 first), keeping its lightness shift where
  // that still reads. Only where the restyle broke it: an author's
  // low-contrast choice that was already so is theirs.
  const pal = paletteOf(doc)
  const mains = new Map<string, SlideElement>()
  for (const s of holdersOf(doc)) for (const el of s.elements) if (el.component?.main) mains.set(`${el.component.id}\u0000${el.component.key}`, el)
  const mainOf = (el: SlideElement) => mains.get(`${el.component!.id}\u0000${el.component!.key}`)
  let rescued = false
  for (const s of holdersOf(doc)) s.elements.forEach((el, i) => {
    if (!legible.has(el) || el.type !== 'text' || isBackdrop(el)) return
    // a component copy shows its main's colour unless it overrides it: what
    // derive will give it is the main's, now restyled
    const main = isCopy(el) && !el.component!.over?.includes('color') ? mainOf(el) : null
    if (isCopy(el) && !el.component!.over?.includes('color') && !main) return
    const src = (main ?? el) as SlideElement & { color: string }
    const ink = rgbOf(src.color), under = surfaceUnder(s, i)
    if (!ink || !under || contrastOf(ink, under) >= 3) return
    const was = src.themeRefs?.color ? parseThemeRef(src.themeRefs.color) : null
    if (!was && Object.keys(el.themeRefs ?? {}).length >= MAX_REFS) return
    const neutral: Slot[] = ['tx1', 'bg1', 'tx2', 'bg2']
    const accents: Slot[] = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']
    const tries: Array<{ slot: Slot; min: number }> = [
      ...(was?.slot.startsWith('accent') ? accents.map((slot) => ({ slot, min: 3 })) : []),
      ...neutral.map((slot) => ({ slot, min: 4.5 })),
    ]
    const score = (slot: Slot, shift: number) => {
      const c = rgbOf(resolveRef(formatThemeRef({ slot, shift }), pal) ?? '')
      return c ? contrastOf(c, under) : 0
    }
    let pick: { slot: Slot; shift: number } | null = null
    for (const { slot, min } of tries) {
      for (const shift of was?.shift ? [was.shift, 0] : [0]) {
        if (score(slot, shift) >= min) { pick = { slot, shift }; break }
      }
      if (pick) break
    }
    if (!pick) {
      const best = neutral.reduce((a, b) => (score(b, 0) > score(a, 0) ? b : a))
      pick = { slot: best, shift: 0 }
    }
    if (main) {
      // the copy keeps a colour of its own from now on (components.ts `over`)
      el.themeRefs = { ...structuredClone(main.themeRefs ?? {}), color: formatThemeRef(pick) }
      el.color = (main as TextElement).color
      el.component!.over = [...new Set([...(el.component!.over ?? []), 'color', 'themeRefs'])].sort()
    } else (el.themeRefs ??= {}).color = formatThemeRef(pick)
    if (!was) res.bound++
    rescued = true
  })
  if (rescued) { resolveThemeRefs(doc); canonicalAlphaRefs(doc) }
  // 8. the shell's faces the theme names, last and in the theme's order
  // (after the settle, so a literal bound to a font token already holds the
  // token's new face — and in a fixed order, so A → B → A lists them as A
  // did); a built-in face nothing names any more leaves (it is a name, not
  // bytes — nothing is lost). The deck's own entries keep their place.
  const fam = (f: { family: string }) => f.family.toLowerCase()
  const themeFams = new Set((th.faces ?? []).map(fam))
  const fonts = (doc.fonts ?? []).filter((x) => !(x.asset.startsWith('builtin:') && themeFams.has(fam(x))))
  for (const f of th.faces ?? []) {
    if (fonts.some((x) => fam(x) === fam(f))) continue // the deck's own file of that family
    fonts.push(doc.fonts?.find((x) => fam(x) === fam(f)) ?? { ...f })
  }
  const named = facesInUse(doc)
  const kept = fonts.filter((f) => !f.asset.startsWith('builtin:') || named(f.family))
  if (kept.length) doc.fonts = kept
  else delete doc.fonts

  return res
}

/** Does anything in the deck name this family? Stacks, tokens, charts and rich text. */
function facesInUse(doc: BentoDoc): (family: string) => boolean {
  const stacks: string[] = [doc.theme.fontFamily, doc.theme.headingFamily ?? '', doc.theme.codeFontFamily ?? '']
  const html: string[] = []
  for (const tok of Object.values(doc.theme.tokens?.set ?? {})) {
    if (tok.type === 'fontFamily') for (const v of Object.values(tok.values)) if (typeof v === 'string') stacks.push(v)
  }
  for (const s of holdersOf(doc)) for (const el of s.elements) {
    const e = el as unknown as { fontFamily?: unknown; html?: unknown; style?: { fontFamily?: unknown }; option?: { textStyle?: { fontFamily?: unknown } } }
    if (typeof e.fontFamily === 'string') stacks.push(e.fontFamily)
    if (typeof e.style?.fontFamily === 'string') stacks.push(e.style.fontFamily)
    if (typeof e.option?.textStyle?.fontFamily === 'string') stacks.push(e.option.textStyle.fontFamily)
    if (typeof e.html === 'string') html.push(e.html.toLowerCase())
    if (el.type === 'table') for (const r of el.rows) for (const c of r.cells) html.push((c.html ?? '').toLowerCase())
  }
  const families = new Set(stacks.flatMap((st) => st.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, '').toLowerCase())))
  return (family) => {
    const f = family.toLowerCase()
    return families.has(f) || html.some((h) => h.includes(f))
  }
}


// --- backdrops ---------------------------------------------------------------

type BackdropSlot = 'bg1' | 'tx1' | 'bg2'

/** The literal a ref gives in `pal`, at `alpha` (two hex digits) when one is asked for. */
function literalFor(token: string, pal: Palette, alpha?: string): string {
  const base = resolveRef(token, pal) ?? '#000000'
  return alpha ? keepAlpha('#000000' + alpha, base) : base
}
/** The ref as canonicalAlphaRefs leaves it for this literal: the own-alpha
 *  mark exactly where an older shell would lose the literal's alpha. */
function canonicalRef(token: string, literal: string, pal: Palette): string {
  const base = resolveRef(token, pal)
  return base !== null && keepAlpha(literal, base).toLowerCase() !== base.toLowerCase() ? token + OWN_ALPHA : token
}

/** A motif's path, in slide px over the whole slide. Integers only: the same
 *  size gives the same bytes on every replica. */
function motifPath(kind: 'arcs' | 'grid', W: number, H: number): string {
  const parts: string[] = []
  if (kind === 'grid') {
    for (let x = 80; x < W; x += 80) parts.push(`M${x} 0V${H}`)
    for (let y = 80; y < H; y += 80) parts.push(`M0 ${y}H${W}`)
  } else {
    // quarter circles about the bottom-right corner, like contour lines
    const step = Math.min(W, H) / 6
    for (let k = 1; k <= 8; k++) {
      const r = Math.round(k * step)
      parts.push(`M${W - r} ${H}A${r} ${r} 0 0 1 ${W} ${H - r}`)
    }
  }
  return parts.join('')
}

/**
 * The backdrop `th` lays on a slide whose background is `slot` ('page' for
 * the deck's page colour, 'emphasis' for Background 2): the base gradient,
 * then the glow and the motif when the theme has them. Pure: a function of
 * the deck's size and palette and the theme alone. Every colour carries a
 * ref (canonical, so the derive pass after it is a fixed point) and its
 * literal already resolved. Empty when the theme has no backdrop for it.
 */
export function backdropFor(doc: BentoDoc, slot: BackdropSlot, role: 'page' | 'emphasis', th: DeckTheme): ShapeElement[] {
  const spec = role === 'page' ? th.backdrop?.page : th.backdrop?.emphasis
  if (!spec) return []
  const pal = paletteOf(doc)
  const W = Math.round(doc.size.width), H = Math.round(doc.size.height)
  // the ink on this slide: Text 2 on emphasis, else the page's pair
  const ink = role === 'emphasis' ? 'tx2' : slot === 'tx1' ? 'bg1' : 'tx1'
  const colour = (token: string, alpha?: string) => {
    const lit = literalFor(token, pal, alpha)
    return { lit, ref: canonicalRef(token, lit, pal) }
  }
  const frame = (id: string, shape: 'rect' | 'path') => ({
    id, type: 'shape' as const, shape, x: 0, y: 0, w: W, h: H, rotation: 0, opacity: 1,
    fill: 'transparent', stroke: 'transparent', strokeWidth: 0, radius: 0, role: 'backdrop', locked: true,
  })
  const out: ShapeElement[] = []
  const shifted = formatThemeRef({ slot, shift: Math.max(-100, Math.min(100, Math.round(spec.base.shift))) })
  const from = colour(slot), to = colour(shifted)
  out.push({
    ...frame('theme-backdrop', 'rect'),
    // the flat colour under it: what an eye (and themes.ts surfaceUnder) reads
    fill: from.lit,
    fillGradient: { angle: spec.base.angle, stops: [{ at: 0, color: from.lit }, { at: 1, color: to.lit }] },
    themeRefs: { fill: from.ref, 'fillGradient.stops.0.color': from.ref, 'fillGradient.stops.1.color': to.ref },
  })
  if (spec.glow) {
    const g = spec.glow
    const a = colour('accent1', g.alpha), z = colour('accent1', '00')
    out.push({
      ...frame('theme-backdrop-glow', 'rect'),
      fillGradient: { angle: 0, kind: 'radial', cx: g.cx, cy: g.cy, r: g.r, stops: [{ at: 0, color: a.lit }, { at: 1, color: z.lit }] },
      themeRefs: { 'fillGradient.stops.0.color': a.ref, 'fillGradient.stops.1.color': z.ref },
    })
  }
  if (spec.motif) {
    const m = spec.motif
    const c = colour(m.ink === 'ink' ? ink : 'accent1', m.alpha)
    out.push({
      ...frame('theme-backdrop-motif', 'path'),
      stroke: c.lit, strokeWidth: m.kind === 'grid' ? 1 : 1.5,
      d: motifPath(m.kind, W, H), pathBox: [0, 0, W, H],
      themeRefs: { stroke: c.ref },
    })
  }
  return out
}

/** Take a slide's backdrop away (an author who sets the slide's own colour
 *  wants to see it). True if there was one. */
export function dropBackdrop(s: Slide): boolean {
  const n = s.elements.length
  s.elements = s.elements.filter((el) => !isBackdrop(el))
  return s.elements.length !== n
}

/**
 * Lay `th`'s backdrop on one slide, in place: the backdrop it had (any
 * theme's) goes, and one goes in at the bottom when the slide's background
 * is bound, unshifted, to the deck's page slot (Text 1 on an inverted deck)
 * or to Background 2 and the theme has a backdrop for it. A slide in an
 * author's own colour, a gradient or a picture gets none, and so does a
 * slide with no room under the element ceiling. Deterministic. Returns the
 * number of layers laid.
 */
export function dressSlide(doc: BentoDoc, s: Slide, th: DeckTheme | null, inverted: boolean): number {
  dropBackdrop(s)
  if (!th?.backdrop) return 0
  const ref = s.themeRefs?.background ? parseThemeRef(s.themeRefs.background) : null
  if (!ref || ref.shift !== 0 || ref.ownAlpha) return 0
  const page: BackdropSlot = inverted ? 'tx1' : 'bg1'
  const role = ref.slot === page ? 'page' : ref.slot === 'bg2' ? 'emphasis' : null
  if (!role) return 0
  // an element of the author's (a hand-made file) already holds a reserved
  // id: a second one with it would be a duplicate id, which replicas order
  // differently — the slide stays flat
  if (s.elements.some((el) => (BACKDROP_IDS as readonly string[]).includes(el.id))) return 0
  const layers = backdropFor(doc, ref.slot as BackdropSlot, role, th)
  if (!layers.length || s.elements.length + layers.length > LIMITS.elements) return 0
  s.elements.unshift(...layers)
  return layers.length
}

/**
 * After a slide's background was set by hand: the backdrop the deck's own
 * theme has for that colour when it is one of the theme's slide colours, and
 * none for any other. Which way round the deck goes is read off the theme's
 * fields, not counted off the slides: this edit may have tipped the count.
 */
export function redressSlide(doc: BentoDoc, s: Slide): number {
  const th = galleryStyled(doc)
  const inverted = !!th && rgbOf(doc.theme.background) === rgbOf(th.palette.tx1)
  const n = dressSlide(doc, s, th, inverted)
  // a deck themed before the layout existed (or that lost it) gets it here
  if (th && n && !doc.layouts?.some(isBackdropLayout)) keepBackdropLayout(doc, th, inverted)
  return n
}

/**
 * The layout that makes released builds treat the backdrop as a layout's own
 * (model.ts BACKDROP_LAYOUT_ID): one per deck, always last, rebuilt for each
 * theme and gone with a theme that has no backdrop, so switching never piles
 * them up. It holds EVERY backdrop id — a layer this theme's page does not
 * draw is there hidden — because a slide may carry the emphasis backdrop, or
 * two people's themes mixed. Those builds list it under This document, where
 * it is a blank slide in the theme; its name is in the file, so in English.
 */
function keepBackdropLayout(doc: BentoDoc, th: DeckTheme, inverted: boolean) {
  const own = (doc.layouts ?? []).filter((l) => !isBackdropLayout(l))
  if (!th.backdrop || own.length >= LIMITS.slides) {
    if (!doc.layouts?.some(isBackdropLayout)) return
    if (own.length) doc.layouts = own
    else delete doc.layouts
    return
  }
  const page: BackdropSlot = inverted ? 'tx1' : 'bg1'
  const drawn = backdropFor(doc, page, 'page', th)
  const elements = BACKDROP_IDS.map((id): ShapeElement => drawn.find((el) => el.id === id) ?? {
    id, type: 'shape', shape: 'rect', x: 0, y: 0, w: Math.round(doc.size.width), h: Math.round(doc.size.height),
    rotation: 0, opacity: 1, fill: 'transparent', stroke: 'transparent', strokeWidth: 0, radius: 0, role: 'backdrop', locked: true, hidden: true,
  })
  doc.layouts = [...own, {
    id: BACKDROP_LAYOUT_ID, name: 'Theme backdrop', background: doc.theme.background, themeRefs: { background: page },
    transition: 'fade', notes: '', elements,
  }]
}

/**
 * Layouts as the deck's theme would have them: the built-ins (or any) the
 * picker offers, each carrying the backdrop the deck's gallery theme lays on
 * its colour, so a slide inserted or re-laid from one wears it. The input is
 * returned as it is when the deck wears no theme with a backdrop. Pure.
 */
export function dressLayouts(doc: BentoDoc, layouts: Slide[]): Slide[] {
  const th = galleryStyled(doc)
  if (!th?.backdrop) return layouts
  const inverted = invertedDeck(doc)
  return layouts.map((ly) => {
    const copy = structuredClone(ly)
    dressSlide(doc, copy, th, inverted)
    return copy
  })
}

/**
 * After a page-size change: every slide that has a backdrop gets it again
 * at the new size (the theme's, re-laid, when the deck still wears one;
 * otherwise its layers are stretched to the new page). Run inside the edit
 * that changes the size, so it is the same undo step. True if anything changed.
 */
export function fitBackdrops(doc: BentoDoc): boolean {
  const th = galleryStyled(doc)
  const inverted = invertedDeck(doc)
  const W = Math.round(doc.size.width), H = Math.round(doc.size.height)
  let changed = false
  for (const s of [...doc.slides, ...(doc.layouts ?? [])]) {
    if (!s.elements.some(isBackdrop) || (th?.backdrop && isBackdropLayout(s))) continue
    const was = JSON.stringify(s.elements)
    if (th?.backdrop) dressSlide(doc, s, th, inverted)
    else for (const el of s.elements) {
      if (!isBackdrop(el)) continue
      el.x = 0; el.y = 0; el.w = W; el.h = H
    }
    if (JSON.stringify(s.elements) !== was) changed = true
  }
  if (th?.backdrop) {
    const was = JSON.stringify(doc.layouts)
    keepBackdropLayout(doc, th, inverted)
    if (JSON.stringify(doc.layouts) !== was) changed = true
  }
  return changed
}

/**
 * A one-slide document showing `slide` as `th` would restyle it, for a
 * gallery tile. It is exactly what the click gives that slide, because it IS
 * the click, on a copy of the whole deck: which way round the theme goes, a
 * component copy following a main on another slide, and the rescue are all
 * the whole deck's call, never one slide's. The input is not touched: every
 * slide, layout and the theme are cloned; the assets are shared read-only
 * (applyTheme never reads or writes them).
 */
export function previewDoc(doc: BentoDoc, slide: Slide, th: DeckTheme): BentoDoc {
  return tryTheme(doc, slide, th).preview
}

/** previewDoc, and whether the click would change the deck at all — both off
 *  ONE restyled copy. `was` is the deck as deckText gives it, when the caller
 *  (trying several themes) has it already. */
export function tryTheme(doc: BentoDoc, slide: Slide, th: DeckTheme, was = deckText(doc)): { changed: boolean; preview: BentoDoc } {
  const at = doc.slides.indexOf(slide)
  const whole = structuredClone({ ...doc, assets: undefined }) as BentoDoc
  applyTheme(whole, th)
  return { changed: deckText(whole) !== was, preview: {
    ...whole,
    assets: doc.assets,
    slides: [at >= 0 ? whole.slides[at] : structuredClone(slide)],
    layouts: undefined,
  } }
}

/** The deck as text without its assets (applyTheme never reads those). */
export const deckText = (doc: BentoDoc): string => JSON.stringify({ ...doc, assets: undefined })

/** The faces every theme names — injected while the gallery is open so each tile draws in its own type. */
export const ALL_THEME_FACES = (): NonNullable<BentoDoc['fonts']> => {
  const out: NonNullable<BentoDoc['fonts']> = []
  for (const th of BUILTIN_THEMES) for (const f of th.faces ?? []) {
    if (f.asset in BUILTIN_FONTS && !out.some((x) => x.family === f.family)) out.push({ ...f })
  }
  return out
}
