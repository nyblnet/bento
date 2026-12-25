// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The FORMAT STRIP — the top bar's icon group for the formats people reach for
// without opening a panel: bold, italic, underline, text colour, fill, align,
// wrap, currency, percent, thousands, decimals up and down, borders.
//
// WHY IT EXISTS. Formatting lived only in the properties panel, as checkboxes
// and selects, so "make this bold and money" was a trip to the side of the
// screen and back for every cell. Every spreadsheet people know has these
// fifteen controls one click away; the full panel stays for the rest.
//
// WHY IT LOOKS LIKE THIS. Slides is the chrome reference: icon-only buttons in
// the bar with the name in the tooltip, never a second ribbon row. It folds
// away on a phone, where the panel's Format button is the way in.
//
// ONE WRITER PER FIELD. Every command builds its patch with the functions the
// panel and ⌘B already use — `stylePatch` / `formatPatch` on a spreadsheet,
// `appearancePatch` / `overrideFormatPatch` on a dataset — so the strip cannot
// write a cell the panel would write differently, and every command is ONE
// patch, so ONE undo step however many cells are selected.
//
// This module does not import main.ts (which boots on evaluation), so a rig can
// mount a real Grid, click a real strip button and read the document.

import { t } from './i18n.ts'
import type { Patch, Store } from './store.ts'
import { canvasKey, type Grid } from './grid.ts'
import {
  buildPattern, classifyFormat, formatPatch, localeSymbol, rangeKeys, stylePatch,
  type CellRange, type FormatChoice,
} from './cellprops.ts'
import {
  appearancePatch, effectiveFormat, overrideFormatPatch, overrideKeys, ridAt, toggleTarget,
  type Appearance, type AppearanceEdit,
} from './cellfmt.ts'
import type { DashDoc, TableSheet } from './model.ts'
import { hiddenSet } from './rowcol.ts'
import { safeColor } from './color.ts'

export type StripCmd =
  | 'bold' | 'italic' | 'underline'
  | 'align-left' | 'align-center' | 'align-right' | 'wrap'
  | 'currency' | 'percent' | 'comma' | 'dec-up' | 'dec-down'
  | 'border-all' | 'border-bottom' | 'border-none'
  | 'color' | 'bg' | 'clear'

/** What a command acts on: the selection's keys on either kind of sheet. */
interface Target {
  keys: string[]
  /** the appearance each key carries now (undefined: an untouched cell) */
  cells: Array<(Appearance & Record<string, unknown>) | undefined>
  /** the cursor cell's pattern, own or inherited */
  cursorFormat: string | undefined
  cursorValue: unknown
  style(edit: AppearanceEdit): Patch | null
  format(fmt: string | undefined): { patch: Patch | null; refused: number }
}

/** The selection, as keys and cells, on whichever kind of sheet is open. */
function target(store: Store, grid: Grid): Target | null {
  const ranges = grid.sel.ranges() as CellRange[]
  const cursor = grid.sel.cursor
  const canvas = grid.canvas
  if (canvas) {
    const keys = rangeKeys(ranges)
    if (!keys.length) return null
    const ck = canvasKey(cursor.row, cursor.col)
    return {
      keys,
      cells: keys.map((k) => canvas.cells[k]),
      cursorFormat: typeof canvas.cells[ck]?.format === 'string' ? canvas.cells[ck]!.format : undefined,
      cursorValue: grid.cursorValue(),
      style: (edit) => stylePatch(canvas, keys, edit),
      format: (fmt) => formatPatch(canvas, keys, fmt),
    }
  }
  let sheet: TableSheet
  try { sheet = grid.sheet } catch { return null }
  if (sheet.kind !== 'table') return null
  const hidden = hiddenSet(sheet)
  const visible = sheet.columns.filter((c) => !hidden.has(c.id))
  const keys = overrideKeys(sheet, store.order[sheet.id], visible, ranges)
  if (!keys.length) return null
  const col = visible[cursor.col]
  const rid = ridAt(sheet, store.order[sheet.id], cursor.row)
  const ck = col && rid >= 0 ? `${col.id}:${rid}` : keys[0]
  return {
    keys,
    cells: keys.map((k) => sheet.cells?.[k]),
    cursorFormat: effectiveFormat(sheet, ck),
    cursorValue: grid.cursorValue(),
    style: (edit) => appearancePatch(sheet, keys, edit),
    format: (fmt) => ({ patch: overrideFormatPatch(sheet, keys, fmt), refused: 0 }),
  }
}

/** Decimal places a value shows with no format: what `dec-up` starts from. */
function shownDecimals(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0
  const s = String(v)
  if (/e/i.test(s)) return 2
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : Math.min(9, s.length - dot - 1)
}

/**
 * The currency a fresh ¤ click means: the one this WORKBOOK already uses most,
 * else the viewer's locale. A £ workbook opened in a US browser must not turn
 * its next cell into dollars. Bounded: the first few thousand formats decide.
 */
export function workbookSymbol(doc: DashDoc, loc?: string): string {
  const n = new Map<string, number>()
  let seen = 0
  const see = (f: unknown): void => {
    if (typeof f !== 'string' || !f || seen > 5000) return
    seen++
    const c = classifyFormat(f)
    if (c.kind === 'currency') n.set(c.symbol, (n.get(c.symbol) ?? 0) + 1)
  }
  for (const sh of doc.sheets) {
    const x = sh as { kind?: string; cells?: Record<string, { format?: unknown }>; columns?: Array<{ format?: unknown }> }
    for (const c of x.columns ?? []) see(c.format)
    for (const k in x.cells ?? {}) { see(x.cells![k]?.format); if (seen > 5000) break }
  }
  let best = ''
  let most = 0
  for (const [sym, k] of n) if (k > most) { best = sym; most = k }
  return best || localeSymbol(loc)
}

/** The pattern a number-format command writes, read against the cursor cell. */
export function stripFormat(cmd: StripCmd, cursorFormat: string | undefined, cursorValue: unknown, symbol: string): string | undefined {
  const cur = classifyFormat(cursorFormat)
  const numeric = cur.kind === 'number' || cur.kind === 'currency' || cur.kind === 'percent'
  if (cmd === 'currency') {
    // keep the symbol and decimals a currency cell already has; otherwise the
    // viewer's own currency, two places, grouped — Excel's button
    return buildPattern({
      kind: 'currency', dp: cur.kind === 'currency' ? cur.dp : 2, group: true,
      symbol: cur.kind === 'currency' ? cur.symbol : symbol,
    })
  }
  if (cmd === 'percent') return buildPattern({ ...cur, kind: 'percent', dp: cur.kind === 'percent' ? cur.dp : 0, group: false })
  if (cmd === 'comma') return buildPattern({ ...cur, kind: 'number', dp: numeric ? cur.dp : 2, group: true })
  if (cmd === 'dec-up' || cmd === 'dec-down') {
    const base: FormatChoice = numeric ? cur : { ...cur, kind: 'number', dp: shownDecimals(cursorValue), group: false }
    const dp = Math.max(0, Math.min(9, base.dp + (cmd === 'dec-up' ? 1 : -1)))
    return buildPattern({ ...base, dp })
  }
  return cursorFormat
}

export interface StripResult {
  patch: Patch | null
  /** cells a number format could not read — the panel's own count */
  refused: number
}

/**
 * The patch one command makes over the current selection. `arg` is the colour
 * for `color` / `bg` (null clears).
 */
export function stripPatch(store: Store, grid: Grid, cmd: StripCmd, arg?: string | null): StripResult {
  const none: StripResult = { patch: null, refused: 0 }
  if (store.readOnly) return none
  const tg = target(store, grid)
  if (!tg) return none
  const toggle = (field: 'bold' | 'italic' | 'underline' | 'wrap'): StripResult =>
    ({ patch: tg.style({ [field]: toggleTarget(tg.cells, field) ? true : null }), refused: 0 })
  switch (cmd) {
    case 'bold': case 'italic': case 'underline': case 'wrap':
      return toggle(cmd)
    case 'align-left': case 'align-center': case 'align-right': {
      const a = cmd.slice(6)
      // pressing the alignment every cell already has goes back to automatic
      // (numbers right, text left), as the panel's "Auto" does
      const all = tg.cells.every((c) => c?.align === a)
      return { patch: tg.style({ align: all ? null : a }), refused: 0 }
    }
    case 'border-all': return { patch: tg.style({ border: 'trbl' }), refused: 0 }
    case 'border-bottom': return { patch: tg.style({ border: 'b' }), refused: 0 }
    case 'border-none': return { patch: tg.style({ border: null, borderColor: null, borderStyle: null }), refused: 0 }
    case 'color': case 'bg': {
      const c = arg == null ? null : safeColor(arg)
      if (arg != null && !c) return none
      return { patch: tg.style({ [cmd]: c }), refused: 0 }
    }
    case 'clear': {
      const p = tg.style({
        bold: null, italic: null, underline: null, wrap: null, align: null,
        color: null, bg: null, border: null, borderColor: null, borderStyle: null,
      })
      return { patch: p, refused: 0 }
    }
    case 'currency': case 'percent': case 'comma': case 'dec-up': case 'dec-down': {
      const loc = typeof navigator === 'undefined' ? undefined : navigator.language
      const r = tg.format(stripFormat(cmd, tg.cursorFormat, tg.cursorValue, workbookSymbol(store.doc, loc)))
      return { patch: r.patch, refused: r.refused }
    }
  }
}

/** What the pressed buttons show: read off the cursor's cell. */
export interface StripState {
  enabled: boolean
  bold: boolean; italic: boolean; underline: boolean; wrap: boolean
  align: string
  color: string | null
  bg: string | null
  kind: string
}

export function stripState(store: Store, grid: Grid): StripState {
  const tg = target(store, grid)
  const off: StripState = {
    enabled: false, bold: false, italic: false, underline: false, wrap: false,
    align: '', color: null, bg: null, kind: 'general',
  }
  if (!tg) return off
  // pressed = every selected cell has it, which is what clicking would turn OFF
  const every = (f: 'bold' | 'italic' | 'underline' | 'wrap'): boolean => !toggleTarget(tg.cells, f)
  const first = tg.cells[0]
  return {
    enabled: !store.readOnly,
    bold: every('bold'), italic: every('italic'), underline: every('underline'), wrap: every('wrap'),
    align: tg.cells.every((c) => c?.align && c.align === first?.align) ? String(first?.align) : '',
    color: safeColor(first?.color),
    bg: safeColor(first?.bg),
    kind: classifyFormat(tg.cursorFormat).kind,
  }
}

// --- the strip ------------------------------------------------------------------

const SVG = (d: string): string =>
  `<svg class="dx-i" viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="none" ` +
  `stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`

const GLYPH = {
  bold: SVG('<path d="M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z" stroke-width="2"/>'),
  italic: SVG('<path d="M12.5 4H8.5M11.5 16h-4M11 4 9 16"/>'),
  underline: SVG('<path d="M6 3.5v5.5a4 4 0 0 0 8 0V3.5M5 16.5h10"/>'),
  color: SVG('<path d="M6 13 10 3.5 14 13M7.4 9.8h5.2"/>'),
  bg: SVG('<path d="m5 9 5.5-5.5L16 9l-5.5 5.5z"/><path d="M16 12.5s1.5 1.7 1.5 2.6a1.5 1.5 0 0 1-3 0c0-.9 1.5-2.6 1.5-2.6z"/>'),
  left: SVG('<path d="M4 5h12M4 8.5h8M4 12h12M4 15.5h8"/>'),
  center: SVG('<path d="M4 5h12M6 8.5h8M4 12h12M6 15.5h8"/>'),
  right: SVG('<path d="M4 5h12M8 8.5h8M4 12h12M8 15.5h8"/>'),
  wrap: SVG('<path d="M3.5 5h13M3.5 10h10.5a2.5 2.5 0 0 1 0 5H10"/><path d="m11.5 13-1.5 2 1.5 2M3.5 15h3.5"/>'),
  border: SVG('<rect x="3.5" y="3.5" width="13" height="13" rx="1"/><path d="M10 3.5v13M3.5 10h13" stroke-dasharray="1.6 2"/>'),
  clear: SVG('<path d="M5 15.5h10M7.5 12.5 13 4M5.5 6h9"/><path d="m4 4 12 12" stroke-width="1.4"/>'),
  caret: '<svg class="dx-i dx-caret-i" viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
}

/** Text glyphs read better than drawings for these three, as in every sheet app. */
const textGlyph = (s: string): string => `<b class="dx-fmt-txt" aria-hidden="true">${s}</b>`

/**
 * The swatches a colour menu offers. A short, deliberate palette — darks for
 * text, pale tints for fills — plus None and the system picker for anything
 * else. Every value still goes through `safeColor` before it is written.
 */
export const STRIP_PALETTE = {
  color: ['#1f2328', '#57606a', '#c0392b', '#d35400', '#b7950b', '#1e8449', '#1f6fb5', '#7d3c98'],
  bg: ['#fde2e1', '#fdebd3', '#fef6c8', '#dcf2e3', '#dbeafb', '#ece3f6', '#eef0f2', '#d0d7de'],
}

interface ButtonDef { cmd: StripCmd | 'color-menu' | 'bg-menu' | 'border-menu' | 'align-menu'; icon: string; tip: string }

function defs(): ButtonDef[][] {
  return [
    [
      { cmd: 'bold', icon: GLYPH.bold, tip: t('Bold (⌘B)') },
      { cmd: 'italic', icon: GLYPH.italic, tip: t('Italic (⌘I)') },
      { cmd: 'underline', icon: GLYPH.underline, tip: t('Underline (⌘U)') },
      { cmd: 'color-menu', icon: GLYPH.color, tip: t('Text colour') },
      { cmd: 'bg-menu', icon: GLYPH.bg, tip: t('Fill colour') },
    ],
    [
      // ONE alignment button with a menu, as Sheets has: three always-visible
      // alignment buttons and a wrap toggle cost the bar its wordmark at 1440px
      { cmd: 'align-menu', icon: GLYPH.left, tip: t('Align and wrap') },
      { cmd: 'border-menu', icon: GLYPH.border, tip: t('Borders') },
    ],
    [
      { cmd: 'currency', icon: textGlyph('¤'), tip: t('Currency') },
      { cmd: 'percent', icon: textGlyph('%'), tip: t('Percent') },
      { cmd: 'comma', icon: textGlyph('0,0'), tip: t('Thousands separator, two decimals') },
      { cmd: 'dec-down', icon: textGlyph('.0←'), tip: t('Fewer decimal places') },
      { cmd: 'dec-up', icon: textGlyph('.00→'), tip: t('More decimal places') },
      { cmd: 'clear', icon: GLYPH.clear, tip: t('Clear formatting') },
    ],
  ]
}

const escAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The strip's markup — a `.dx-group` the bar places after the history pair. */
export function formatStripHtml(): string {
  const groups = defs().map((g) => g.map((d) => {
    const pressable = ['bold', 'italic', 'underline'].includes(d.cmd)
    const menu = d.cmd.endsWith('-menu')
    const bar = d.cmd === 'color-menu' || d.cmd === 'bg-menu' ? '<span class="dx-fmt-bar" aria-hidden="true"></span>' : ''
    return `<button type="button" class="dx-btn dx-fmt-btn" data-fmt="${d.cmd}" title="${escAttr(d.tip)}" ` +
      `aria-label="${escAttr(d.tip.split('(')[0].trim())}"` +
      `${pressable ? ' aria-pressed="false"' : ''}${menu ? ' aria-haspopup="menu"' : ''}>` +
      `<span class="dx-fmt-ico">${d.icon}</span>${bar}${d.cmd === 'border-menu' || d.cmd === 'align-menu' ? GLYPH.caret : ''}</button>`
  }).join(''))
  return `<div class="dx-group dx-fmt" role="toolbar" aria-label="${escAttr(t('Format cells'))}">` +
    groups.join('<span class="dx-fmt-sep" aria-hidden="true"></span>') + `</div>`
}

export interface StripHooks {
  /** the notice strip, for a number format that could not read some cells */
  notice(messages: string[]): void
}

export interface FormatStrip {
  /** re-read the pressed state from the selection */
  refresh(): void
  /** run one command, as a click would */
  run(cmd: StripCmd, arg?: string | null): void
}

/** Wire the strip that `formatStripHtml` drew inside `root`. */
export function installFormatStrip(root: HTMLElement, store: Store, grid: Grid, hooks: StripHooks): FormatStrip {
  const strip = root.querySelector<HTMLElement>('.dx-fmt')
  const run = (cmd: StripCmd, arg?: string | null): void => {
    const r = stripPatch(store, grid, cmd, arg)
    if (r.patch) store.commit(r.patch)
    if (r.refused) {
      hooks.notice([t('{n} cells kept their value: the format could not read it.').replace('{n}', String(r.refused))])
    }
    refresh()
  }
  const refresh = (): void => {
    if (!strip) return
    const st = stripState(store, grid)
    for (const b of strip.querySelectorAll<HTMLButtonElement>('[data-fmt]')) {
      b.disabled = !st.enabled
      const c = b.dataset.fmt!
      const on = c === 'bold' ? st.bold : c === 'italic' ? st.italic : c === 'underline' ? st.underline : null
      if (on !== null) {
        b.setAttribute('aria-pressed', String(on))
        b.classList.toggle('dx-on', on)
      }
      const bar = b.querySelector<HTMLElement>('.dx-fmt-bar')
      if (bar) {
        const col = c === 'color-menu' ? st.color : st.bg
        bar.style.background = col ?? ''
        bar.classList.toggle('dx-fmt-bar-none', !col)
      }
      if (c === 'align-menu') {
        // the button wears the alignment in force, as Sheets' does
        const ico = b.querySelector<HTMLElement>('.dx-fmt-ico')
        const g = st.align === 'center' ? GLYPH.center : st.align === 'right' ? GLYPH.right : GLYPH.left
        if (ico && ico.innerHTML !== g) ico.innerHTML = g
        b.classList.toggle('dx-on', !!st.align || st.wrap)
      }
    }
  }
  if (strip) {
    strip.addEventListener('mousedown', (e) => {
      // keep the grid's focus and selection: a toolbar click is not a click
      // away from the sheet
      if ((e.target as Element).closest('[data-fmt]')) e.preventDefault()
    })
    strip.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-fmt]')
      if (!b || (b as HTMLButtonElement).disabled) return
      const cmd = b.dataset.fmt!
      if (cmd === 'color-menu' || cmd === 'bg-menu') { colourMenu(b, cmd === 'color-menu' ? 'color' : 'bg', run); return }
      if (cmd === 'border-menu') { borderMenu(b, run); return }
      if (cmd === 'align-menu') { alignMenu(b, stripState(store, grid), run); return }
      run(cmd as StripCmd)
    })
  }
  // The ¤ button wears the currency it will write — the workbook's own (£ in
  // a £ book), else the viewer's. Re-read when the document changes, not per
  // selection move: it is a scan, bounded, but a scan.
  const showSymbol = (): void => {
    const g = strip?.querySelector<HTMLElement>('[data-fmt="currency"] .dx-fmt-txt')
    if (!g) return
    const sym = workbookSymbol(store.doc, typeof navigator === 'undefined' ? undefined : navigator.language).trim()
    const face = sym.length <= 2 ? sym : sym.slice(0, 2)
    if (g.textContent !== face) g.textContent = face
  }
  store.on('doc', () => { showSymbol(); refresh() })
  showSymbol()
  refresh()
  return { refresh, run }
}

/** A small menu anchored under a strip button; Escape and an outside click close it. */
function anchoredMenu(b: HTMLElement, cls: string, html: string): HTMLElement {
  document.querySelector('.dx-fmt-menu')?.remove()
  const el = document.createElement('div')
  el.className = `dx-fmt-menu ${cls}`
  el.setAttribute('role', 'menu')
  el.innerHTML = html
  const r = b.getBoundingClientRect()
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 232))}px`
  el.style.top = `${r.bottom + 6}px`
  document.body.appendChild(el)
  const close = (): void => {
    el.remove()
    document.removeEventListener('mousedown', off, true)
    document.removeEventListener('keydown', key, true)
  }
  const off = (e: MouseEvent): void => { if (!el.contains(e.target as Node) && e.target !== b && !b.contains(e.target as Node)) close() }
  const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }
  document.addEventListener('mousedown', off, true)
  document.addEventListener('keydown', key, true)
  el.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-close]')) close() })
  return el
}

function colourMenu(b: HTMLElement, field: 'color' | 'bg', run: (c: StripCmd, arg?: string | null) => void): void {
  const sw = STRIP_PALETTE[field].map((c) =>
    `<button type="button" class="dx-fmt-sw" data-close data-c="${c}" style="background:${c}" title="${c}" aria-label="${c}"></button>`).join('')
  const el = anchoredMenu(b, 'dx-fmt-colours',
    `<div class="dx-fmt-sws">${sw}</div>` +
    `<button type="button" class="dx-btn dx-fmt-row" data-close data-c="">${escAttr(t('No colour'))}</button>` +
    `<label class="dx-btn dx-fmt-row dx-fmt-custom">${escAttr(t('Custom…'))}<input type="color" value="#1f6fb5"></label>`)
  el.addEventListener('click', (e) => {
    const s = (e.target as Element).closest<HTMLElement>('[data-c]')
    if (!s) return
    const c = s.dataset.c!
    run(field, c === '' ? null : c)
  })
  const input = el.querySelector<HTMLInputElement>('input[type=color]')!
  input.addEventListener('change', () => { run(field, input.value); el.remove() })
}

function alignMenu(b: HTMLElement, st: StripState, run: (c: StripCmd) => void): void {
  const row = (cmd: StripCmd, icon: string, label: string, on: boolean): string =>
    `<button type="button" class="dx-btn dx-fmt-row${on ? ' dx-on' : ''}" role="menuitemcheckbox" aria-checked="${on}" ` +
    `data-close data-b="${cmd}">${icon}<span>${escAttr(label)}</span></button>`
  const el = anchoredMenu(b, 'dx-fmt-align',
    row('align-left', GLYPH.left, t('Align left'), st.align === 'left') +
    row('align-center', GLYPH.center, t('Align centre'), st.align === 'center') +
    row('align-right', GLYPH.right, t('Align right'), st.align === 'right') +
    '<div class="dx-menu-sep"></div>' +
    row('wrap', GLYPH.wrap, t('Wrap text'), st.wrap))
  el.addEventListener('click', (e) => {
    const s = (e.target as Element).closest<HTMLElement>('[data-b]')
    if (s) run(s.dataset.b as StripCmd)
  })
}

function borderMenu(b: HTMLElement, run: (c: StripCmd) => void): void {
  const row = (cmd: StripCmd, label: string): string =>
    `<button type="button" class="dx-btn dx-fmt-row" data-close data-b="${cmd}">${escAttr(label)}</button>`
  const el = anchoredMenu(b, 'dx-fmt-borders',
    row('border-all', t('All borders')) + row('border-bottom', t('Bottom border')) + row('border-none', t('No borders')))
  el.addEventListener('click', (e) => {
    const s = (e.target as Element).closest<HTMLElement>('[data-b]')
    if (s) run(s.dataset.b as StripCmd)
  })
}
