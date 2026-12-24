// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What the Design panel tells the owner about a theme, before anyone fills
// the form in. Pure: no DOM, the same answer in node and a browser.
//
// Rules this module holds:
//
//   1. THE VERDICT IS THEME.TS'S OWN. Whether a colour is used comes from
//      resolveTheme(); this module only adds the number to show beside it
//      (the ratio of the check that fails worst, or passes narrowest). The
//      model rig holds the two to each other over a sweep of colours.
//   2. JUDGED AS A LIGHT-MODE READER SEES IT. That is the theme as written;
//      a reader in dark mode gets it lifted (theme.ts rule 3), never refused.
//   3. A PRESET IS ITS FIVE FIELDS. Choosing one replaces those five and
//      keeps any key this build does not know (formats are additive).

import { readTheme, type Theme } from './model.ts'
import { contrast, mix, resolveTheme, THEMES, TEXT_CONTRAST, MARK_CONTRAST } from './theme.ts'

export interface Verdict {
  /** fill mode uses the colour */
  ok: boolean
  /** the contrast ratio of the check nearest to failing (or failing worst) */
  ratio: number
  /** what that check needs: 4.5 for text, 3 for a mark */
  need: number
}

const PRESET_KEYS = ['accent', 'background', 'font', 'corners', 'header'] as const

const isDark = (hex: string): boolean => contrast(hex, '#ffffff') > contrast(hex, '#000000')

/** The worst of a set of [ratio, need] checks, by how far each is from its need. */
function worst(checks: Array<[number, number]>): { ratio: number, need: number } {
  let w = checks[0]
  for (const c of checks) if (c[0] / c[1] < w[0] / w[1]) w = c
  return { ratio: w[0], need: w[1] }
}

/** Whether the theme's background is used, and the text contrast on it. */
export function backgroundVerdict(theme: unknown): Verdict | null {
  const bg = readTheme(theme).background
  if (!bg) return null
  const dark = isDark(bg)
  const p = resolveTheme({}, dark ? 'dark' : 'light').vars
  const card = dark ? mix('#ffffff', bg, 0.06) : p['--fm-card']
  const inks = [p['--ink'], p['--ink-2'], p['--muted'], p['--bad']]
  const checks: Array<[number, number]> = []
  for (const surface of [bg, card]) for (const ink of inks) checks.push([contrast(ink, surface), TEXT_CONTRAST])
  const ok = !resolveTheme({ background: bg }, 'light').refused.includes('background')
  return { ok, ...worst(checks) }
}

/** Whether the theme's accent is used, against the page and cards it would
 *  sit on (the theme's background when that is used), and with button text on it. */
export function accentVerdict(theme: unknown): Verdict | null {
  const clean = readTheme(theme)
  const a = clean.accent
  if (!a) return null
  const r = resolveTheme({ ...clean, header: undefined }, 'light')
  const page = r.vars['--fm-bg']
  const card = r.vars['--fm-card']
  const text = Math.max(contrast('#111111', a), contrast('#ffffff', a))
  const v = worst([[contrast(a, page), MARK_CONTRAST], [contrast(a, card), MARK_CONTRAST], [text, TEXT_CONTRAST]])
  return { ok: !r.refused.includes('accent'), ...v }
}

/** The id of the preset `theme` is exactly (its five fields), else null. */
export function presetOf(theme: unknown): string | null {
  const clean = readTheme(theme)
  for (const p of THEMES) {
    if (PRESET_KEYS.every((k) => clean[k] === p.theme[k])) return p.id
  }
  return null
}

/** `theme` with a preset's five fields, keeping every other key it has. */
export function withPreset(theme: Theme | undefined, id: string): Theme | undefined {
  const p = THEMES.find((x) => x.id === id)
  if (!p) return theme
  const out: Theme = {}
  if (theme && typeof theme === 'object' && !Array.isArray(theme)) {
    for (const [k, v] of Object.entries(theme)) if (!(PRESET_KEYS as readonly string[]).includes(k)) out[k] = v
  }
  for (const k of PRESET_KEYS) out[k] = p.theme[k]
  return out
}

/** What fill mode shows when a theme says nothing: for the colour pickers. */
export const DEFAULT_ACCENT = '#3f6fd1'
export const DEFAULT_BACKGROUND = '#f5f7fa'
