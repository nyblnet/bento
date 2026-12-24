// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Themes for fill mode: how a form looks to the people answering it.
//
// Rules this module holds:
//
//   1. A THEME IS DOCUMENT DATA FROM A STRANGER. Nothing in it reaches CSS
//      except through readTheme() (model.ts): a colour that is exactly
//      #rrggbb, or a word that picks one of this module's own font stacks,
//      radii or header styles. No string of the document is ever a CSS value.
//   2. CONTRAST IS CHECKED HERE, IN CODE. A background that the text on it
//      cannot be read against, or an accent that does not stand out from what
//      it sits on, is not used: the default is, and resolveTheme() says which
//      was refused so the owner's preview can say so. Text needs 4.5:1 (WCAG
//      AA), a mark that is not text (the chosen option's frame, the progress
//      bar, a focus ring) needs 3:1.
//   3. THE READER'S DARK SETTING WINS OVER A LIGHT THEME. A theme with a dark
//      background is dark for everybody; a light one yields to a reader who
//      asked for dark, keeping its accent if that still stands out.
//   4. ONLY THE FILL ROOT IS STYLED. applyTheme() sets custom properties on
//      the element it is given and nothing else: never the owner's chrome.

import { t } from './i18n.ts'
import { readTheme, type CleanTheme, type Theme, type ThemeCorners, type ThemeFont } from './model.ts'

export type Scheme = 'light' | 'dark'

/** The suite's palette (styles.css), the base a theme is laid over. */
const BASE = {
  light: {
    ink: '#1e2a3a', ink2: '#31445c', muted: '#5b6472', page: '#f5f7fa', card: '#ffffff',
    line: '#e3e8ef', field: '#ffffff', bad: '#c0392b', mark: '#3f6fd1', hover: 'rgb(30 42 58 / 0.06)',
  },
  dark: {
    ink: '#e7eaf0', ink2: '#b3bcca', muted: '#8b95a4', page: '#1b1f26', card: '#20252d',
    line: '#333a45', field: '#12151a', bad: '#e06c5c', mark: '#7aa5f5', hover: 'rgb(231 234 240 / 0.07)',
  },
} as const

/** The suite's primary button, used when a form has no accent of its own. */
const SUITE_BUTTON = '#f7a600'
const SUITE_ON_BUTTON = '#3a2a00'

const FONTS: Record<ThemeFont, string> = {
  system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  serif: "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, 'Times New Roman', serif",
  rounded: "ui-rounded, 'SF Pro Rounded', 'Hiragino Maru Gothic ProN', Quicksand, Nunito, 'Arial Rounded MT Bold', 'Segoe UI', sans-serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
}
const RADII: Record<ThemeCorners, string> = { square: '2px', soft: '12px', round: '22px' }

/** WCAG AA: text, and a mark that is not text. */
export const TEXT_CONTRAST = 4.5
export const MARK_CONTRAST = 3

// ───────────────────────────────────────────────────────────── colour sums

const rgb = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

const toHex = (c: number[]): string => `#${c.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('')}`

/** WCAG 2 relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2 contrast ratio of two #rrggbb colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** `a` laid over `b` at opacity `amount` (0..1). */
export function mix(a: string, b: string, amount: number): string {
  const x = rgb(a), y = rgb(b)
  return toHex(x.map((v, i) => v * amount + y[i] * (1 - amount)))
}

const isDark = (hex: string): boolean => contrast(hex, '#ffffff') > contrast(hex, '#000000')

/** Black-ish or white text, whichever reads better on `bg`. */
const inkOn = (bg: string): string => (contrast('#111111', bg) >= contrast('#ffffff', bg) ? '#111111' : '#ffffff')

// ───────────────────────────────────────────────────────────── resolving

export type Refused = 'accent' | 'background'

export interface ResolvedTheme {
  /** the palette the fill root ends up in */
  scheme: Scheme
  /** custom property -> value, for the fill root only */
  vars: Record<string, string>
  /** what the theme asked for and did not get, because of contrast */
  refused: Refused[]
  /** what was used of it */
  used: CleanTheme
}

/**
 * Work out what a theme comes to for a reader in `reader` mode. Pure: the
 * same inputs give the same answer, in node or a browser.
 */
export function resolveTheme(theme: unknown, reader: Scheme): ResolvedTheme {
  const want = readTheme(theme)
  const refused: Refused[] = []
  const used: CleanTheme = {}

  // ── the page and the cards (rule 3)
  let scheme: Scheme = reader
  let page: string = BASE[reader].page
  let card: string = BASE[reader].card
  let field: string = BASE[reader].field
  if (want.background) {
    const dark = isDark(want.background)
    if (dark || reader === 'light') {
      const s: Scheme = dark ? 'dark' : 'light'
      const p = BASE[s]
      const c = s === 'dark' ? mix('#ffffff', want.background, 0.06) : p.card
      const f = s === 'dark' ? mix('#000000', want.background, 0.25) : p.field
      // text sits on the page (the progress line, the note under the title)
      // and on the cards: every text colour of the palette must read on both
      const readable = [want.background, c].every((bg) => [p.ink, p.ink2, p.muted, p.bad].every((ink) => contrast(ink, bg) >= TEXT_CONTRAST))
      if (readable) {
        scheme = s
        page = want.background
        card = c
        field = f
        used.background = want.background
      } else refused.push('background')
    }
  }
  const p = BASE[scheme]

  // ── the accent: a mark on the page and on the cards, and a button with text on it
  let mark: string = p.mark
  let button = SUITE_BUTTON
  let onButton = SUITE_ON_BUTTON
  if (want.accent) {
    const fits = (a: string): boolean => contrast(a, page) >= MARK_CONTRAST && contrast(a, card) >= MARK_CONTRAST &&
      contrast(inkOn(a), a) >= TEXT_CONTRAST
    let a: string | null = fits(want.accent) ? want.accent : null
    // A light theme shown to a reader in dark mode (rule 3): its accent was
    // chosen for a light page, so it is lifted toward white until it stands
    // out, keeping its hue, rather than lost.
    if (!a && scheme === 'dark' && !used.background) {
      for (const amount of [0.2, 0.35, 0.5, 0.65]) {
        const lifted = mix('#ffffff', want.accent, amount)
        if (fits(lifted)) { a = lifted; break }
      }
    }
    if (a) {
      mark = button = a
      onButton = inkOn(a)
      used.accent = want.accent
    } else refused.push('accent')
  }

  // ── the header card
  let header = want.header ?? 'tint'
  let headBg = card
  let headInk: string = p.ink, headInk2: string = p.ink2, headMuted: string = p.muted
  if (header === 'solid' && used.accent) {
    headBg = button
    headInk = headInk2 = headMuted = onButton
  } else {
    if (header === 'solid') header = 'tint'
    if (header === 'tint') {
      const tint = mix(mark, card, scheme === 'dark' ? 0.14 : 0.09)
      if ([p.ink, p.ink2, p.muted].every((ink) => contrast(ink, tint) >= TEXT_CONTRAST)) headBg = tint
    }
  }
  if (want.header) used.header = want.header
  if (want.font) used.font = want.font
  if (want.corners) used.corners = want.corners

  const vars: Record<string, string> = {
    '--ink': p.ink, '--ink-2': p.ink2, '--muted': p.muted,
    '--surface': card, '--field': field, '--line': scheme === 'dark' ? mix('#ffffff', card, 0.12) : mix(p.ink, card, 0.13),
    '--bad': p.bad, '--hover': p.hover, '--blue': mark, '--chrome-2': mix(p.ink, card, 0.08),
    '--fm-bg': page, '--fm-card': card, '--fm-mark': mark,
    '--fm-sel': mix(mark, card, scheme === 'dark' ? 0.16 : 0.08),
    '--fm-btn': button, '--fm-on-btn': onButton,
    '--fm-head-bg': headBg, '--fm-head-ink': headInk, '--fm-head-ink-2': headInk2, '--fm-head-muted': headMuted,
    '--fm-font': FONTS[want.font ?? 'system'],
    '--fm-radius': RADII[want.corners ?? 'soft'],
  }
  return { scheme, vars, refused, used }
}

// ───────────────────────────────────────────────────────────── applying

/** The reader's palette, as the kernel's theme module set it on the page. */
export const readerScheme = (): Scheme =>
  (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

/**
 * Style `root` (the fill root, and nothing else) with `theme`, for the
 * reader's palette unless `scheme` says otherwise. Returns what was refused.
 * Called again whenever the reader's palette changes.
 */
export function applyTheme(root: HTMLElement, theme: Theme | unknown, scheme: Scheme = readerScheme()): ResolvedTheme {
  const r = resolveTheme(theme, scheme)
  for (const [k, v] of Object.entries(r.vars)) root.style.setProperty(k, v)
  // native controls (a date picker, a select's list) follow the palette in use
  root.style.colorScheme = r.scheme
  root.dataset.scheme = r.scheme
  const header = r.used.header === 'solid' && r.used.accent ? 'solid' : r.used.header === 'plain' ? 'plain' : 'tint'
  root.dataset.header = header
  return r
}

// ───────────────────────────────────────────────────────────── presets

export interface ThemePreset {
  /** stable: a builder may store it, never a translation */
  id: string
  theme: Readonly<Theme>
}

/**
 * The built-in themes. Each passes the contrast checks for a reader in light
 * mode, and the dark one for a reader in dark mode too (the model rig holds
 * them to it). A builder offers these by `themeName(id)`.
 */
export const THEMES: readonly ThemePreset[] = Object.freeze([
  { id: 'paper', theme: Object.freeze({ accent: '#8a4f12', background: '#f6f1e7', font: 'serif', corners: 'soft', header: 'tint' }) },
  { id: 'ocean', theme: Object.freeze({ accent: '#0a6a94', background: '#e8f2f8', font: 'system', corners: 'soft', header: 'solid' }) },
  { id: 'forest', theme: Object.freeze({ accent: '#2e6b3a', background: '#edf3ec', font: 'rounded', corners: 'round', header: 'tint' }) },
  { id: 'sunset', theme: Object.freeze({ accent: '#b0401c', background: '#fbefe7', font: 'system', corners: 'round', header: 'solid' }) },
  { id: 'ink', theme: Object.freeze({ accent: '#8fb3ff', background: '#14171d', font: 'system', corners: 'soft', header: 'tint' }) },
  { id: 'mono', theme: Object.freeze({ accent: '#222222', background: '#f2f2f2', font: 'mono', corners: 'square', header: 'plain' }) },
])

/** A preset's name in the reader's language; '' for an id that is not one. */
export function themeName(id: string): string {
  switch (id) {
    case 'paper': return t('Paper')
    case 'ocean': return t('Ocean')
    case 'forest': return t('Forest')
    case 'sunset': return t('Sunset')
    case 'ink': return t('Ink')
    case 'mono': return t('Mono')
    default: return ''
  }
}
