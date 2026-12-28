// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Page setup — Excel's per-sheet print settings, as an additive sheet field.
//
// ═══ WHAT THIS IS ════════════════════════════════════════════════════════════
//
// `sheet.pageSetup` is OPTIONAL and every field in it is optional. Absent means
// "the reader's own Print dialog decides", which is exactly how every workbook
// written before this field existed prints today, so an older file is not
// reinterpreted. A field that IS present belongs to the WORKBOOK the way
// Excel's Page Setup does: the author decided this budget is landscape on
// Legal, fitted one page wide, with rows 1–2 repeated on every page — and that
// decision travels with the file, through a collaborator and through xlsx.
//
// Written ONLY through `setSheetProps` as one whole value (the same LWW
// register condfmt and validations use), so two replicas converge on one
// setup and an older build carries the key through untouched: it is an
// unknown sheet field to that build, and unknown fields are preserved
// (docs/PLATFORM.md, format additivity). `writePageSetup` spreads the previous
// raw value, so a field a NEWER build adds survives an edit made here.
//
// ═══ UNTRUSTED ═══════════════════════════════════════════════════════════════
//
// Every field is read through `readPageSetup`, which returns only values of
// the right type inside the right range. A setup is author data like any
// other: a `scale` of 1e9, a print area of A1:XFD1048576 or a header carrying
// `"}` must cost nothing and draw nothing but text. The header/footer text
// reaches CSS (`content:` in an `@page` margin box), so it is escaped there
// character by character (`cssString`) rather than trusted.

import { parseRange, colToLetters } from './a1.ts'

export type PageOrientation = 'portrait' | 'landscape'
export type PageMargins = 'normal' | 'narrow' | 'wide'

export interface PageSetup {
  orientation?: PageOrientation
  /** a paper id from print.ts `PAPERS` */
  paper?: string
  /** Excel "Adjust to N% normal size", 10–400 */
  scale?: number
  /** Excel "Fit to N page(s) wide" — 0 is "automatic" (unconstrained) */
  fitWidth?: number
  /** Excel "… by N tall" — 0 is "automatic" (unconstrained) */
  fitHeight?: number
  margins?: PageMargins
  /** SPREADSHEET sheets: the A1 range to print, `A1:F40` */
  printArea?: string
  /** SPREADSHEET sheets: Excel's "Rows to repeat at top", `1:2` (1-based) */
  titleRows?: string
  /** cell gridlines on paper. Absent = on, as dash has always printed */
  gridlines?: boolean
  /** row numbers and column letters. Absent = on */
  headings?: boolean
  centerH?: boolean
  centerV?: boolean
  /** Excel header/footer code strings: `&LLeft&CPage &P of &N&RRight` */
  header?: string
  footer?: string
  [extra: string]: unknown
}

export const PAPER_IDS = ['letter', 'a4', 'legal', 'a3'] as const

/** Excel's `paperSize` codes (ECMA-376 §18.3.1.63) for the papers dash has. */
export const XL_PAPER: Readonly<Record<string, number>> = { letter: 1, legal: 5, a3: 8, a4: 9 }

/** The longest title band repeated on every page. Past it the band IS the page. */
export const MAX_TITLE_ROWS = 50
/** Excel's own limit on a header or footer string. */
export const MAX_HF = 255

const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi

/** `1:2` / `$1:$2` → 0-based inclusive rows, or null. */
export function parseTitleRows(s: unknown): { top: number; bottom: number } | null {
  if (typeof s !== 'string') return null
  const m = /^\s*\$?(\d{1,7}):\$?(\d{1,7})\s*$/.exec(s)
  if (!m) return null
  const a = Number(m[1]) - 1
  const b = Number(m[2]) - 1
  if (a < 0 || b < 0 || a > 1_048_575 || b > 1_048_575) return null
  const top = Math.min(a, b)
  const bottom = Math.max(a, b)
  if (bottom - top + 1 > MAX_TITLE_ROWS) return null
  return { top, bottom }
}

export interface AreaBox { top: number; left: number; bottom: number; right: number }

/** `A1:F40` (any `$`, any case, either corner first) → 0-based box, or null. */
export function parseArea(s: unknown): AreaBox | null {
  if (typeof s !== 'string') return null
  const r = parseRange(s.trim())
  if (!r) return null
  if (r.from.col > 16_383 || r.to.col > 16_383 || r.from.row > 1_048_575 || r.to.row > 1_048_575) return null
  return {
    top: Math.min(r.from.row, r.to.row),
    bottom: Math.max(r.from.row, r.to.row),
    left: Math.min(r.from.col, r.to.col),
    right: Math.max(r.from.col, r.to.col),
  }
}

/** A selection's box as the field's canonical spelling. */
export const areaText = (b: AreaBox): string =>
  `${colToLetters(b.left)}${b.top + 1}:${colToLetters(b.right)}${b.bottom + 1}`

export const titleRowsText = (top: number, bottom: number): string => `${top + 1}:${bottom + 1}`

/**
 * The setup as far as this build can honour it: every known field type- and
 * range-checked, everything else dropped from the READ (never from the file —
 * see `writePageSetup`). Never throws.
 */
export function readPageSetup(raw: unknown): PageSetup {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const r = raw as Record<string, unknown>
  const out: PageSetup = {}
  if (r.orientation === 'portrait' || r.orientation === 'landscape') out.orientation = r.orientation
  if (typeof r.paper === 'string' && (PAPER_IDS as readonly string[]).includes(r.paper)) out.paper = r.paper
  if (isInt(r.scale, 10, 400)) out.scale = r.scale
  if (isInt(r.fitWidth, 0, 32767)) out.fitWidth = r.fitWidth
  if (isInt(r.fitHeight, 0, 32767)) out.fitHeight = r.fitHeight
  if (r.margins === 'normal' || r.margins === 'narrow' || r.margins === 'wide') out.margins = r.margins
  const area = parseArea(r.printArea)
  if (area) out.printArea = areaText(area)
  const titles = parseTitleRows(r.titleRows)
  if (titles) out.titleRows = titleRowsText(titles.top, titles.bottom)
  for (const k of ['gridlines', 'headings', 'centerH', 'centerV'] as const) {
    if (typeof r[k] === 'boolean') out[k] = r[k] as boolean
  }
  for (const k of ['header', 'footer'] as const) {
    if (typeof r[k] === 'string' && r[k] !== '') out[k] = (r[k] as string).slice(0, MAX_HF)
  }
  return out
}

/** Fit-to-pages is on when either dimension was given (Excel's `fitToPage`). */
export const fitsToPages = (ps: PageSetup): boolean =>
  ps.fitWidth !== undefined || ps.fitHeight !== undefined

/**
 * The next raw value for `sheet.pageSetup`, or `undefined` for "drop the key".
 *
 * `changes` maps a field to its new value, `undefined` meaning "remove". The
 * PREVIOUS RAW object is the base, not the read one, so a field this build
 * does not know is carried through an edit rather than erased by it.
 */
export function writePageSetup(
  prev: unknown, changes: Partial<Record<keyof PageSetup, unknown>>,
): Record<string, unknown> | undefined {
  const base: Record<string, unknown> =
    prev && typeof prev === 'object' && !Array.isArray(prev) ? { ...(prev as Record<string, unknown>) } : {}
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) delete base[k]
    else base[k] = v
  }
  return Object.keys(base).length ? base : undefined
}

/** The `setSheetProps` patch that stores `next` (or removes the key). */
export function pageSetupPatch(
  sheetId: string, next: Record<string, unknown> | undefined,
): { op: 'setSheetProps'; sheet: string; props: Record<string, unknown>; drop?: string[] } {
  return next
    ? { op: 'setSheetProps', sheet: sheetId, props: { pageSetup: next } }
    : { op: 'setSheetProps', sheet: sheetId, props: {}, drop: ['pageSetup'] }
}

// --- header and footer --------------------------------------------------------
//
// Excel's code language, kept VERBATIM in the file so an xlsx round trip is
// exact: `&L` `&C` `&R` open a section, `&P` is the page number, `&N` the page
// count, `&D` the date, `&T` the time, `&A` the sheet name, `&F` the file name,
// `&&` a literal ampersand. Font codes (`&"Arial,Bold"`, `&12`, `&B`, `&K00FF00`)
// are recognised and skipped — paper gets dash's one print face.

export type HfField = 'page' | 'pages' | 'date' | 'time' | 'sheet' | 'file'
export type HfToken = { text: string } | { field: HfField }
export interface HfSections { l: HfToken[]; c: HfToken[]; r: HfToken[] }

const FIELD: Readonly<Record<string, HfField>> = {
  P: 'page', N: 'pages', D: 'date', T: 'time', A: 'sheet', F: 'file',
}

export function parseHeaderFooter(s: unknown): HfSections {
  const out: HfSections = { l: [], c: [], r: [] }
  if (typeof s !== 'string') return out
  const src = s.slice(0, MAX_HF)
  let cur: HfToken[] = out.c
  let buf = ''
  const flush = (): void => { if (buf) { cur.push({ text: buf }); buf = '' } }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch !== '&') { buf += ch; continue }
    const n = src[i + 1]
    if (n === undefined) { buf += '&'; break }
    const up = n.toUpperCase()
    if (n === '&') { buf += '&'; i++; continue }
    if (up === 'L' || up === 'C' || up === 'R') {
      flush()
      cur = up === 'L' ? out.l : up === 'C' ? out.c : out.r
      i++
      continue
    }
    if (FIELD[up]) { flush(); cur.push({ field: FIELD[up] }); i++; continue }
    if (n === '"') {
      // &"Font,Style" — skip to the closing quote
      const end = src.indexOf('"', i + 2)
      i = end < 0 ? src.length : end
      continue
    }
    if (/[0-9]/.test(n)) {
      let j = i + 1
      while (j < src.length && /[0-9]/.test(src[j])) j++
      i = j - 1
      continue
    }
    if (up === 'K') {
      // &Krrggbb, or &KttSnnn theme colour: six characters either way
      i += 7
      continue
    }
    // &B &I &U &E &S &X &Y &G &Z and anything unknown: a formatting code with
    // no text of its own.
    i++
  }
  flush()
  return out
}

/** A CSS string literal that can hold ANY text: every character outside a
 *  conservative safe set becomes a hex escape, so `"`, `\`, `}` and a
 *  newline in an author's footer are characters, never syntax. */
export function cssString(s: string): string {
  let out = '"'
  for (const ch of s) {
    if (/[A-Za-z0-9 .,:;!?()\-_/+#%]/.test(ch) && ch !== ';') out += ch
    else out += `\\${ch.codePointAt(0)!.toString(16)} `
  }
  return out + '"'
}

export interface HfContext {
  sheet: string
  file: string
  date: string
  time: string
}

/** One section as a CSS `content` value, or '' when the section is empty. */
export function hfContent(tokens: HfToken[], ctx: HfContext): string {
  const parts: string[] = []
  for (const tk of tokens) {
    if ('text' in tk) { parts.push(cssString(tk.text)); continue }
    switch (tk.field) {
      case 'page': parts.push('counter(page)'); break
      case 'pages': parts.push('counter(pages)'); break
      case 'date': parts.push(cssString(ctx.date)); break
      case 'time': parts.push(cssString(ctx.time)); break
      case 'sheet': parts.push(cssString(ctx.sheet)); break
      case 'file': parts.push(cssString(ctx.file)); break
    }
  }
  return parts.join(' ')
}

/**
 * The `@page` margin-box rules for a header and a footer, to sit INSIDE an
 * `@page` block. Chromium paints margin boxes (with `counter(pages)`) since
 * M131; an engine that does not simply prints without them, which is what
 * every engine did before this.
 */
export function marginBoxCss(header: unknown, footer: unknown, ctx: HfContext): string {
  const font = 'font:9px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#000'
  const out: string[] = []
  const emit = (where: 'top' | 'bottom', s: unknown): void => {
    if (typeof s !== 'string' || !s) return
    const sec = parseHeaderFooter(s)
    const pos: Array<[keyof HfSections, string]> = [['l', 'left'], ['c', 'center'], ['r', 'right']]
    for (const [k, side] of pos) {
      const c = hfContent(sec[k], ctx)
      if (c) out.push(`@${where}-${side}{content:${c};${font}}`)
    }
  }
  emit('top', header)
  emit('bottom', footer)
  return out.join('')
}

/** The header/footer text with the codes resolved — what a preview line shows. */
export function hfPreview(s: unknown, ctx: HfContext & { page: number | string; pages: number | string }): string {
  const sec = parseHeaderFooter(s)
  const show = (tokens: HfToken[]): string => tokens.map((tk) => {
    if ('text' in tk) return tk.text
    switch (tk.field) {
      case 'page': return String(ctx.page)
      case 'pages': return String(ctx.pages)
      default: return ctx[tk.field]
    }
  }).join('')
  return [show(sec.l), show(sec.c), show(sec.r)].filter(Boolean).join('   ')
}

// --- xlsx mapping -------------------------------------------------------------
//
// PURE over plain attribute maps, so the FILE layer (xlsx.ts) keeps its own
// scanner and this module stays importable by the printout without dragging
// the zip reader in. Margins are classified into dash's three presets by the
// left margin, which is the one Excel's presets differ in; the exact inches
// are not carried (see dash/CHANGELOG.md, deferred).

/** Excel's preset margins, inches: [left/right, top/bottom, header/footer]. */
export const XL_MARGINS: Readonly<Record<PageMargins, [number, number, number]>> = {
  normal: [0.7, 0.75, 0.3],
  wide: [1, 1, 0.5],
  narrow: [0.25, 0.75, 0.3],
}

export interface XlPrintAttrs {
  pageSetup?: Record<string, string>
  printOptions?: Record<string, string>
  pageMargins?: Record<string, string>
  fitToPage?: boolean
  oddHeader?: string
  oddFooter?: string
}

const xlBool = (v: string | undefined): boolean | undefined =>
  v === undefined ? undefined : v === '1' || v === 'true'

/** A worksheet's print elements → a page setup (only the fields present). */
export function pageSetupFromXl(x: XlPrintAttrs): PageSetup {
  const out: Record<string, unknown> = {}
  const ps = x.pageSetup ?? {}
  if (ps.orientation === 'landscape' || ps.orientation === 'portrait') out.orientation = ps.orientation
  const size = Number(ps.paperSize)
  for (const [id, code] of Object.entries(XL_PAPER)) if (code === size) out.paper = id
  if (x.fitToPage) {
    // Excel's defaults when the attribute is absent are 1 and 1.
    out.fitWidth = ps.fitToWidth === undefined ? 1 : Number(ps.fitToWidth)
    out.fitHeight = ps.fitToHeight === undefined ? 1 : Number(ps.fitToHeight)
  } else if (ps.scale !== undefined && Number(ps.scale) !== 100) {
    out.scale = Number(ps.scale)
  }
  const po = x.printOptions
  if (po) {
    out.gridlines = xlBool(po.gridLines) ?? false
    out.headings = xlBool(po.headings) ?? false
    if (xlBool(po.horizontalCentered)) out.centerH = true
    if (xlBool(po.verticalCentered)) out.centerV = true
  }
  const pm = x.pageMargins
  if (pm && pm.left !== undefined) {
    const l = Number(pm.left)
    if (Number.isFinite(l)) out.margins = l <= 0.4 ? 'narrow' : l >= 0.95 ? 'wide' : 'normal'
  }
  if (x.oddHeader) out.header = x.oddHeader
  if (x.oddFooter) out.footer = x.oddFooter
  return readPageSetup(out)
}

const xmlEsc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface XlPrintXml {
  /** goes inside `<sheetPr>` — '' when not fitting to pages */
  sheetPr: string
  /** `<printOptions/><pageMargins/><pageSetup/><headerFooter/>`, in schema order */
  tail: string
}

/**
 * A page setup → the worksheet elements, in CT_Worksheet order (printOptions,
 * pageMargins, pageSetup, headerFooter all sit after dataValidations and
 * before tableParts). Empty strings when there is no setup, so a workbook
 * without one exports byte-for-byte as it did.
 */
export function pageSetupToXl(raw: unknown): XlPrintXml {
  const ps = readPageSetup(raw)
  if (!Object.keys(ps).length) return { sheetPr: '', tail: '' }
  const fit = fitsToPages(ps)
  const po: string[] = []
  // dash prints gridlines and headings unless told not to; Excel does not
  // unless told to. Writing the effective value keeps the paper the same.
  if (ps.gridlines !== false) po.push('gridLines="1"')
  if (ps.headings !== false) po.push('headings="1"')
  if (ps.centerH) po.push('horizontalCentered="1"')
  if (ps.centerV) po.push('verticalCentered="1"')
  const [lr, tb, hf] = XL_MARGINS[ps.margins ?? 'normal']
  const setup: string[] = []
  if (ps.paper && XL_PAPER[ps.paper]) setup.push(`paperSize="${XL_PAPER[ps.paper]}"`)
  if (ps.scale !== undefined && !fit) setup.push(`scale="${ps.scale}"`)
  if (fit) {
    setup.push(`fitToWidth="${ps.fitWidth ?? 0}"`)
    setup.push(`fitToHeight="${ps.fitHeight ?? 0}"`)
  }
  if (ps.orientation) setup.push(`orientation="${ps.orientation}"`)
  const hfx = (ps.header ? `<oddHeader>${xmlEsc(ps.header)}</oddHeader>` : '') +
    (ps.footer ? `<oddFooter>${xmlEsc(ps.footer)}</oddFooter>` : '')
  return {
    sheetPr: fit ? '<pageSetUpPr fitToPage="1"/>' : '',
    tail: (po.length ? `<printOptions ${po.join(' ')}/>` : '') +
      `<pageMargins left="${lr}" right="${lr}" top="${tb}" bottom="${tb}" header="${hf}" footer="${hf}"/>` +
      (setup.length ? `<pageSetup ${setup.join(' ')}/>` : '') +
      (hfx ? `<headerFooter>${hfx}</headerFooter>` : ''),
  }
}

/**
 * `_xlnm.Print_Area` / `_xlnm.Print_Titles` for one sheet, as `<definedName>`
 * elements with `localSheetId`. Print titles may name columns too in Excel
 * (`$A:$A,$1:$1`); dash carries the rows.
 */
export function printNamesXml(raw: unknown, sheetName: string, sheetIndex: number): string {
  const ps = readPageSetup(raw)
  const q = `'${sheetName.replace(/'/g, "''")}'`
  const out: string[] = []
  const area = parseArea(ps.printArea)
  if (area) {
    out.push(`<definedName name="_xlnm.Print_Area" localSheetId="${sheetIndex}">` +
      xmlEsc(`${q}!$${colToLetters(area.left)}$${area.top + 1}:$${colToLetters(area.right)}$${area.bottom + 1}`) +
      `</definedName>`)
  }
  const titles = parseTitleRows(ps.titleRows)
  if (titles) {
    out.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${sheetIndex}">` +
      xmlEsc(`${q}!$${titles.top + 1}:$${titles.bottom + 1}`) + `</definedName>`)
  }
  return out.join('')
}

/**
 * One `_xlnm.Print_Area` / `_xlnm.Print_Titles` body (already unescaped) →
 * the page-setup field it sets, or null. A body naming several areas
 * (`'S'!$A$1:$B$2,'S'!$D$1:$E$2`) keeps the first, which is the page Excel
 * prints first.
 */
export function printNameToField(
  name: string, body: string,
): { printArea: string } | { titleRows: string } | null {
  // (a sheet's name may have a comma, or a doubled quote, in it)
  const first = body.replace(/^=/, '').match(/(?:'(?:[^']|'')*'|[^,'])+/g) ?? []
  const lower = name.toLowerCase()
  if (lower === '_xlnm.print_area') {
    const ref = (first[0] ?? '').replace(/^.*!/, '').replace(/\$/g, '')
    const a = parseArea(ref)
    return a ? { printArea: areaText(a) } : null
  }
  if (lower === '_xlnm.print_titles') {
    for (const part of first) {
      const ref = part.replace(/^.*!/, '').trim()
      const rows = parseTitleRows(ref)
      if (rows) return { titleRows: titleRowsText(rows.top, rows.bottom) }
    }
  }
  return null
}
