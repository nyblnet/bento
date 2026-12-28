// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// TWO PAGES SIDE BY SIDE — the pure half. No DOM and no storage here, so
// scripts/test-spaces-split.ts asserts every rule in node; src/split.ts is the
// browser half that lays the panes out, routes focus and stores the layout.
//
// WHAT A SPLIT IS: two page ids, which of the two has the focus, and where the
// divider sits. Nothing else. Each pane is the ONE editor driving a different
// page (split.ts explains how), so there is no second copy of any page state
// to keep in step: both panes render from the store.
//
// IT BELONGS TO THE READER, never to the document. A space is a file you mail;
// "I had the spec open beside the plan" is a fact about one person at one
// screen, and a file that carried it would open everyone else's window split.
// So it lives beside the pane width and the theme — reader-local storage, one
// key per space (`bento-sp-split:<docId>`) — and holds page IDS only: a title
// in plaintext storage would outlive a password set on the space. A sealed
// space keeps it in memory and stores nothing (split.ts).

/** Where one space's layout is kept in reader storage. */
export const SPLIT_PREFIX = 'bento-sp-split:'
export const splitKey = (docId: string): string => `${SPLIT_PREFIX}${docId}`

/**
 * The narrowest a pane may be dragged, in CSS px. A page column narrower than
 * this wraps prose at a dozen words and pushes the block gutter off its edge;
 * a split that cannot give BOTH panes this much is shown as a peek instead.
 */
export const PANE_MIN = 340
/** The divider's own width — part of the arithmetic, not only the look. */
export const DIVIDER = 6
/** Where a new split puts the divider, and where a double-click puts it back. */
export const DEFAULT_RATIO = 0.5
/** One arrow-key step on the divider, as a share of the width. */
export const RATIO_STEP = 0.05
/** The ratio is never stored outside this, whatever the width was. */
const RATIO_FLOOR = 0.15

export type PaneIndex = 0 | 1

/**
 * Two pages, start to end. `pages[0]` is the pane the app had before the split
 * (the window's own `<main>`); `pages[1]` is the one that opened beside it.
 */
export interface SplitState {
  pages: [string, string]
  focus: PaneIndex
  /** the first pane's share of the width, 0–1 */
  ratio: number
}

/** A page id as storage may hold it: a non-empty string of sane length. */
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** The ratio a stored or computed number means, before any width applies. */
export function sanitizeRatio(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, RATIO_FLOOR, 1 - RATIO_FLOOR) : DEFAULT_RATIO
}

/**
 * Whatever storage handed back, as a split or none.
 *
 * Reader storage is shared by every file opened from the same origin — on
 * `file://` that is every file on the disk — and by every build that ever ran
 * there. So the value is UNTRUSTED: a wrong shape is no split (never a throw),
 * a ratio out of range is pulled back in, a focus that is not 0 or 1 is 0.
 */
export function parseSplit(raw: unknown): SplitState | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { pages?: unknown; focus?: unknown; ratio?: unknown }
  if (!Array.isArray(r.pages) || r.pages.length !== 2) return null
  const [a, b] = r.pages as unknown[]
  if (!isId(a) || !isId(b)) return null
  return { pages: [a, b], focus: r.focus === 1 ? 1 : 0, ratio: sanitizeRatio(r.ratio) }
}

/** The shape that goes to storage: ids, a focus and a ratio rounded to 0.1%. */
export function serializeSplit(s: SplitState): { pages: [string, string]; focus: PaneIndex; ratio: number } {
  return { pages: [s.pages[0], s.pages[1]], focus: s.focus, ratio: Math.round(sanitizeRatio(s.ratio) * 1000) / 1000 }
}

/**
 * Two panes cannot both have PANE_MIN in this width: show the second as a
 * full-width peek over the first (a phone, or a laptop with both side panels
 * open), with a way back, rather than two columns nobody can write in.
 */
export const isPeek = (width: number, min = PANE_MIN): boolean => !(width >= 2 * min + DIVIDER)

/**
 * The ratio as it can be drawn in `width`: each pane at least `min` wide. In a
 * width too narrow for that (a peek) the stored ratio is returned unchanged,
 * so leaving the narrow window gives back the split the reader chose.
 */
export function clampRatio(ratio: number, width: number, min = PANE_MIN): number {
  const r = sanitizeRatio(ratio)
  if (isPeek(width, min)) return r
  const usable = width - DIVIDER
  return clamp(r, min / usable, 1 - min / usable)
}

/** One keyboard step of the divider, toward the start (-1) or the end (+1). */
export function stepRatio(ratio: number, dir: -1 | 1, width: number, min = PANE_MIN): number {
  return clampRatio(sanitizeRatio(ratio) + dir * RATIO_STEP, width, min)
}

/** The ratio a drag to `x` px (from the split's start edge) means. */
export function ratioAt(x: number, width: number, min = PANE_MIN): number {
  const usable = width - DIVIDER
  if (usable <= 0) return DEFAULT_RATIO
  return clampRatio((x - DIVIDER / 2) / usable, width, min)
}

/**
 * Open `target` beside the page in focus.
 *
 * With no split there are two panes afterwards: the focused page where it
 * was, the target at the end. With a split the target replaces the page in
 * the OTHER pane — "beside" is relative to where you are, so ⌘-clicking a link
 * in either pane puts the page in the one you are not reading. Either way the
 * new page takes the focus, as a peek does: you opened it to look at it.
 *
 * IN A PEEK the first pane is under the second and cannot be seen, so "the
 * other pane" would be a page nobody can see taking the keyboard while the
 * peek still shows the old one. There the target replaces the PEEK's page.
 */
export function openBeside(s: SplitState | null, focused: string, target: string, peek = false): SplitState {
  if (!s) return { pages: [focused, target], focus: 1, ratio: DEFAULT_RATIO }
  if (peek) return { pages: [s.pages[0], target], focus: 1, ratio: s.ratio }
  const other: PaneIndex = s.focus === 0 ? 1 : 0
  const pages: [string, string] = [s.pages[0], s.pages[1]]
  pages[other] = target
  return { pages, focus: other, ratio: s.ratio }
}

/** The page that remains when pane `which` closes — the window's single page. */
export function closePane(s: SplitState, which: PaneIndex): string {
  return s.pages[which === 0 ? 1 : 0]
}

/** The focused pane now shows `pageId` (navigation happens where you are). */
export function navigate(s: SplitState, pageId: string): SplitState {
  if (s.pages[s.focus] === pageId) return s
  const pages: [string, string] = [s.pages[0], s.pages[1]]
  pages[s.focus] = pageId
  return { ...s, pages }
}

export function withFocus(s: SplitState, focus: PaneIndex): SplitState {
  return s.focus === focus ? s : { ...s, focus }
}

/**
 * The split to put back at boot, or none.
 *
 * A pane whose page has gone (deleted here, or by a collaborator while this
 * reader was away) is not restored as an empty column: a split that cannot
 * show two pages is no split. And THE ADDRESS WINS for the focused pane — a
 * `#p/<id>` link someone followed into the file names the page they asked
 * for, and the remembered layout only says what sits beside it.
 */
export function restoreSplit(
  saved: SplitState | null, addressed: string | null, exists: (id: string) => boolean,
): SplitState | null {
  if (!saved) return null
  if (!exists(saved.pages[0]) || !exists(saved.pages[1])) return null
  if (addressed && exists(addressed)) return navigate(saved, addressed)
  return saved
}

/** A click that means "open this to the side": ⌘-click (Ctrl elsewhere) or the middle button. */
export function isSideClick(
  e: { button: number; metaKey: boolean; ctrlKey: boolean; altKey: boolean },
  mac: boolean,
): boolean {
  if (e.button === 1) return true
  if (e.button !== 0 || e.altKey) return false
  return mac ? e.metaKey : e.ctrlKey
}

export type SplitKey = 'toggle' | 'left' | 'right'

/**
 * The split's keys, or null.
 *
 *   ⌘\        open this page to the side, or close the split — Obsidian's
 *             "split right" key; nothing in the app or the browser uses it
 *   ⌥⌘← / →   move the focus to the pane on that side (only while split)
 *
 * `code` as well as `key` for the backslash: on a German or French layout `\`
 * is typed with ⌥ (or AltGr), and the key's position is what ⌘\ names.
 */
export function splitKeyOf(
  e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  mac: boolean,
): SplitKey | null {
  const mod = mac ? e.metaKey : e.ctrlKey
  if (!mod || e.shiftKey) return null
  if (!e.altKey && (e.key === '\\' || e.code === 'Backslash')) return 'toggle'
  if (e.altKey && e.key === 'ArrowLeft') return 'left'
  if (e.altKey && e.key === 'ArrowRight') return 'right'
  return null
}

// ---- unique ids across two panes ---------------------------------------------

/** What the second pane appends to every id inside it. */
export const SIDE_SUFFIX = '--side'

/** Attributes that hold a list of ids (ARIA's IDREFS). */
export const IDREF_ATTRS = [
  'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-flowto',
  'aria-activedescendant', 'aria-details', 'aria-errormessage', 'for',
] as const

/** Attributes that can hold `url(#id)` (svg paint servers, clips, markers) or a `#id` link. */
export const URLREF_ATTRS = [
  'href', 'xlink:href', 'fill', 'stroke', 'clip-path', 'mask', 'filter',
  'marker-start', 'marker-mid', 'marker-end', 'style',
] as const

/**
 * An attribute value with every reference to a renamed id pointed at its new
 * name, or null when nothing in it changes.
 *
 * The SAME page can be open in both panes, and a page renders ids — footnote
 * rows and their back-links, procedural covers' gradients, a chart's hatching.
 * Two of one id is invalid HTML, and worse than invalid: `url(#g)` and
 * `href="#n"` resolve to the FIRST in the document, so the second pane would
 * paint the first pane's gradient and jump to the first pane's footnote. So
 * the second pane renames its ids and every reference to them, here.
 */
export function retarget(attr: string, value: string, renamed: ReadonlyMap<string, string>): string | null {
  if (!value || !renamed.size) return null
  let out = value
  if ((IDREF_ATTRS as readonly string[]).includes(attr)) {
    out = value.split(/(\s+)/).map((tok) => renamed.get(tok) ?? tok).join('')
  } else if (attr === 'href' || attr === 'xlink:href') {
    if (value.startsWith('#')) {
      const to = renamed.get(value.slice(1))
      if (to) out = `#${to}`
    }
  } else {
    out = value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (whole, q: string, id: string) => {
      const to = renamed.get(id)
      return to ? `url(${q}#${to}${q})` : whole
    })
  }
  return out === value ? null : out
}
