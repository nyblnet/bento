// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The Page setup dialog — Excel's Page Setup, for the sheet on screen.
//
// Reached from the Print dialog's "Page setup…" button (and back to it on
// close), never from the top bar: page setup is a fact about paper, and the
// Print dialog is where somebody thinking about paper already is.
//
// It edits `sheet.pageSetup` (pagesetup.ts) and commits ONE `setSheetProps`
// patch on OK, so a whole Page Setup is one undo step and one LWW write to a
// collaborator. Every choice has a "From the Print dialog" option that leaves
// the field ABSENT, so a sheet can fix its orientation without also fixing a
// paper size the reader in another country has to print on.
//
// Every string reaching the DOM goes through textContent / option.text; the
// header and footer previews are computed text, never markup.

import './pagesetup.css'
import { t } from './i18n.ts'
import type { Store } from './store.ts'
import type { Sheet } from './model.ts'
import { PAPERS } from './print.ts'
import {
  areaText, hfPreview, pageSetupPatch, parseArea, parseTitleRows, readPageSetup,
  titleRowsText, writePageSetup, type AreaBox, type PageSetup,
} from './pagesetup.ts'

export interface PageSetupHost {
  store: Store
  /** the sheet the grid is showing */
  sheetId: () => string | null
  /** the grid's selection box, in sheet positions — null when none */
  selection: () => AreaBox | null
  /** called after OK or Cancel — reopens the Print dialog */
  back?: () => void
}

/** `fitPages` is any other Excel "Fit to W pages wide by H tall" — one the
 *  three presets cannot say. The dialog offers it only when the sheet already
 *  has one, and keeps the sheet's own W and H, so OK on a dialog opened over
 *  an imported "2 wide by 3 tall" never rewrites it to 1×1. */
type Scaling = '' | 'custom' | 'fitSheet' | 'fitCols' | 'fitRows' | 'fitPages'

const scalingOf = (ps: PageSetup): Scaling => {
  if (ps.fitWidth !== undefined || ps.fitHeight !== undefined) {
    const fw = ps.fitWidth ?? 0
    const fh = ps.fitHeight ?? 0
    if (fw === 1 && fh === 1) return 'fitSheet'
    if (fw === 1 && fh === 0) return 'fitCols'
    if (fw === 0 && fh === 1) return 'fitRows'
    return 'fitPages'
  }
  return ps.scale !== undefined ? 'custom' : ''
}

/** The edits the dialog's state makes to the previous raw setup. Pure — the
 *  rig drives it with the choices a reader would make. */
export interface SetupChoices {
  orientation: '' | 'portrait' | 'landscape'
  paper: string
  margins: '' | 'normal' | 'narrow' | 'wide'
  scaling: Scaling
  scale: number
  /** the sheet's own fit-to-pages W and H (0 = automatic), carried for
   *  `fitPages` */
  fitWidth: number
  fitHeight: number
  printArea: string
  titleRows: string
  gridlines: boolean
  headings: boolean
  centerH: boolean
  centerV: boolean
  header: string
  footer: string
}

export function choicesOf(raw: unknown): SetupChoices {
  const ps = readPageSetup(raw)
  return {
    orientation: ps.orientation ?? '',
    paper: ps.paper ?? '',
    margins: ps.margins ?? '',
    scaling: scalingOf(ps),
    scale: ps.scale ?? 100,
    fitWidth: ps.fitWidth ?? 0,
    fitHeight: ps.fitHeight ?? 0,
    printArea: ps.printArea ?? '',
    titleRows: ps.titleRows ?? '',
    gridlines: ps.gridlines !== false,
    headings: ps.headings !== false,
    centerH: ps.centerH === true,
    centerV: ps.centerV === true,
    header: ps.header ?? '',
    footer: ps.footer ?? '',
  }
}

/** The next raw `pageSetup` value (undefined = drop the key). */
export function applyChoices(prev: unknown, c: SetupChoices): Record<string, unknown> | undefined {
  const fit: Record<Exclude<Scaling, '' | 'custom'>, [number, number]> = {
    fitSheet: [1, 1], fitCols: [1, 0], fitRows: [0, 1],
    fitPages: [c.fitWidth, c.fitHeight],
  }
  const f = c.scaling && c.scaling !== 'custom' ? fit[c.scaling] : undefined
  const area = parseArea(c.printArea)
  const titles = parseTitleRows(c.titleRows)
  const scale = Math.round(c.scale)
  return writePageSetup(prev, {
    orientation: c.orientation || undefined,
    paper: c.paper || undefined,
    margins: c.margins || undefined,
    scale: c.scaling === 'custom' && scale >= 10 && scale <= 400 ? scale : undefined,
    fitWidth: f ? f[0] : undefined,
    fitHeight: f ? f[1] : undefined,
    printArea: area ? areaText(area) : undefined,
    titleRows: titles ? titleRowsText(titles.top, titles.bottom) : undefined,
    // Defaults are written as ABSENT, so a setup that only turns gridlines
    // off does not also pin every other switch.
    gridlines: c.gridlines ? undefined : false,
    headings: c.headings ? undefined : false,
    centerH: c.centerH || undefined,
    centerV: c.centerV || undefined,
    header: c.header || undefined,
    footer: c.footer || undefined,
  })
}

/** The Excel codes behind each header/footer preset. Built at call time: a
 *  `t()` in a module-level const would freeze the boot locale. */
const hfPresets = (): string[] => [
  '',
  '&C&A',
  `&C${t('Page &P')}`,
  `&C${t('Page &P of &N')}`,
  `&L&A&R${t('Page &P of &N')}`,
  '&C&F',
  '&L&F&C&A&R&D',
]

export function openPageSetup(host: PageSetupHost): void {
  document.querySelector('.dx-ask-back')?.remove()
  const id = host.sheetId()
  const sheet: Sheet | undefined = host.store.doc.sheets.find((s) => s.id === id)
  if (!sheet) return
  const raw = (sheet as unknown as Record<string, unknown>).pageSetup
  const c = choicesOf(raw)
  const spreadsheet = sheet.kind === 'canvas'

  const back = document.createElement('div')
  back.className = 'dx-ask-back'
  const card = document.createElement('div')
  card.className = 'dx-ask dx-pgs-card'
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  const h = document.createElement('h2')
  h.className = 'dx-ask-title'
  h.textContent = t('Page setup')
  card.setAttribute('aria-label', t('Page setup'))
  const sub = document.createElement('p')
  sub.className = 'dx-ask-hint'
  sub.textContent = t('Saved with this sheet, and exported to Excel. “From the Print dialog” leaves the choice to whoever prints.')
  card.append(h, sub)

  const grid = document.createElement('div')
  grid.className = 'dx-pgs-grid'
  card.append(grid)

  const select = (
    label: string, options: Array<[string, string]>, value: string,
    onChange: (v: string) => void, where: HTMLElement = grid,
  ): HTMLSelectElement => {
    const row = document.createElement('label')
    row.className = 'dx-ask-row'
    const lab = document.createElement('span')
    lab.textContent = label
    const sel = document.createElement('select')
    sel.className = 'dx-ask-in'
    for (const [v, text] of options) {
      const o = document.createElement('option')
      o.value = v
      o.textContent = text
      sel.append(o)
    }
    sel.value = value
    sel.addEventListener('change', () => onChange(sel.value))
    row.append(lab, sel)
    where.append(row)
    return sel
  }
  const dflt = t('From the Print dialog')

  const orient = select(t('Orientation'), [
    ['', dflt], ['portrait', t('Portrait')], ['landscape', t('Landscape')],
  ], c.orientation, (v) => { c.orientation = v as SetupChoices['orientation'] })
  orient.dataset.pgs = 'orientation'

  const paper = select(t('Paper'), [['', dflt], ...PAPERS.map((p) => [p.id, p.label] as [string, string])],
    c.paper, (v) => { c.paper = v })
  paper.dataset.pgs = 'paper'

  const margins = select(t('Margins'), [
    ['', dflt],
    ['normal', t('Normal — 12mm')],
    ['narrow', t('Narrow — 10mm, for one more column')],
    ['wide', t('Wide — 20mm, room to bind or annotate')],
  ], c.margins, (v) => { c.margins = v as SetupChoices['margins'] })
  margins.dataset.pgs = 'margins'

  // SCALING — Excel's four, plus "from the Print dialog".
  const scaleRow = document.createElement('label')
  scaleRow.className = 'dx-ask-row'
  const scaleLab = document.createElement('span')
  scaleLab.textContent = t('Custom scale (%)')
  const scaleIn = document.createElement('input')
  scaleIn.type = 'number'
  scaleIn.min = '10'
  scaleIn.max = '400'
  scaleIn.step = '5'
  scaleIn.className = 'dx-ask-in'
  scaleIn.value = String(c.scale)
  scaleIn.dataset.pgs = 'scale'
  scaleIn.addEventListener('input', () => { c.scale = Number(scaleIn.value) || 100 })
  scaleRow.append(scaleLab, scaleIn)
  const scaling = select(t('Scaling'), [
    ['', dflt],
    ['fitCols', t('Fit all columns on one page')],
    ['fitRows', t('Fit all rows on one page')],
    ['fitSheet', t('Fit sheet on one page')],
    ...(c.scaling === 'fitPages'
      ? [['fitPages', t('Fit to {w} page(s) wide by {h} tall', {
          w: c.fitWidth || t('Auto'), h: c.fitHeight || t('Auto'),
        })] as [string, string]]
      : []),
    ['custom', t('Custom scale')],
  ], c.scaling, (v) => { c.scaling = v as Scaling; showScale() })
  scaling.dataset.pgs = 'scaling'
  // `display`, not `hidden`: `.dx-ask-row` sets display:flex, which beats
  // the attribute's UA rule and would leave the field showing.
  const showScale = (): void => { scaleRow.style.display = c.scaling === 'custom' ? '' : 'none' }
  grid.append(scaleRow)
  showScale()

  // HEADER AND FOOTER — presets, previewed on page 1 of a job of "?" pages
  // (Excel's own spelling of a number not yet known). A value from a file
  // that is not a preset is kept as the "custom" entry rather than lost.
  const ctx = {
    sheet: sheet.name || t('(untitled sheet)'),
    file: host.store.doc.title || '',
    date: new Date().toLocaleDateString(),
    time: '',
    page: 1, pages: '?',
  }
  const hfSelect = (label: string, value: string, set: (v: string) => void, key: string): void => {
    const presets = hfPresets()
    const opts: Array<[string, string]> = presets.map((code) =>
      [code, code ? hfPreview(code, ctx) : t('(none)')])
    if (value && !presets.includes(value)) opts.push([value, hfPreview(value, ctx) || value])
    const sel = select(label, opts, value, set)
    sel.dataset.pgs = key
  }
  hfSelect(t('Header'), c.header, (v) => { c.header = v }, 'header')
  hfSelect(t('Footer'), c.footer, (v) => { c.footer = v }, 'footer')

  // SWITCHES
  const checks = document.createElement('div')
  checks.className = 'dx-pgs-checks'
  const check = (label: string, value: boolean, set: (v: boolean) => void, key: string): void => {
    const row = document.createElement('label')
    row.className = 'dx-pgs-check'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = value
    box.dataset.pgs = key
    box.addEventListener('change', () => set(box.checked))
    const span = document.createElement('span')
    span.textContent = label
    row.append(box, span)
    checks.append(row)
  }
  check(t('Gridlines'), c.gridlines, (v) => { c.gridlines = v }, 'gridlines')
  check(t('Row and column headings'), c.headings, (v) => { c.headings = v }, 'headings')
  check(t('Center horizontally'), c.centerH, (v) => { c.centerH = v }, 'centerH')
  check(t('Center vertically'), c.centerV, (v) => { c.centerV = v }, 'centerV')
  card.append(checks)

  // PRINT AREA and PRINT TITLES — spreadsheet sheets, where A1 means a cell.
  // A dataset's rows move with every sort and filter, so an A1 area over one
  // would print different records every time; its column headings already
  // repeat on every page.
  const err = document.createElement('p')
  err.className = 'dx-ask-err'
  err.hidden = true
  if (spreadsheet) {
    const rangeRow = (
      label: string, value: string, placeholder: string, key: string,
      fromSel: (b: AreaBox) => string, set: (v: string) => void,
    ): void => {
      const row = document.createElement('div')
      row.className = 'dx-ask-row'
      const lab = document.createElement('span')
      lab.textContent = label
      const line = document.createElement('div')
      line.className = 'dx-pgs-line'
      const input = document.createElement('input')
      input.type = 'text'
      input.className = 'dx-ask-in dx-ask-mono'
      input.placeholder = placeholder
      input.value = value
      input.dataset.pgs = key
      input.spellcheck = false
      input.addEventListener('input', () => set(input.value.trim()))
      const useSel = document.createElement('button')
      useSel.type = 'button'
      useSel.className = 'dx-btn'
      useSel.textContent = t('Use selection')
      useSel.dataset.pgs = `${key}-sel`
      useSel.addEventListener('click', () => {
        const b = host.selection()
        if (!b) return
        input.value = fromSel(b)
        set(input.value)
      })
      const clear = document.createElement('button')
      clear.type = 'button'
      clear.className = 'dx-btn'
      clear.textContent = t('Clear')
      clear.dataset.pgs = `${key}-clear`
      clear.addEventListener('click', () => { input.value = ''; set('') })
      line.append(input, useSel, clear)
      row.append(lab, line)
      card.append(row)
    }
    rangeRow(t('Print area'), c.printArea, t('Whole sheet'), 'printArea',
      (b) => areaText(b), (v) => { c.printArea = v })
    rangeRow(t('Rows to repeat at top'), c.titleRows, '1:1', 'titleRows',
      (b) => titleRowsText(b.top, b.bottom), (v) => { c.titleRows = v })
  }
  card.append(err)

  const foot = document.createElement('div')
  foot.className = 'dx-ask-foot'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'dx-btn'
  cancel.textContent = t('Cancel')
  const ok = document.createElement('button')
  ok.type = 'button'
  ok.className = 'dx-btn dx-ask-go'
  ok.textContent = t('OK')
  ok.dataset.pgs = 'ok'
  foot.append(cancel, ok)
  card.append(foot)

  const close = (): void => {
    back.remove()
    document.removeEventListener('keydown', onKey, true)
    host.back?.()
  }
  const go = (): void => {
    // Validate the two typed fields before anything is written: an area that
    // does not parse would otherwise be silently dropped, and the reader would
    // print the whole sheet believing they had narrowed it.
    if (c.printArea && !parseArea(c.printArea)) {
      err.hidden = false
      err.textContent = t('“{ref}” is not a range. Type one like A1:F40.', { ref: c.printArea })
      return
    }
    if (c.titleRows && !parseTitleRows(c.titleRows)) {
      err.hidden = false
      err.textContent = t('“{ref}” is not a row range. Type one like 1:2.', { ref: c.titleRows })
      return
    }
    const cur = host.store.doc.sheets.find((s) => s.id === sheet.id)
    if (cur) {
      const prev = (cur as unknown as Record<string, unknown>).pageSetup
      const next = applyChoices(prev, c)
      if (JSON.stringify(next) !== JSON.stringify(prev)) host.store.commit(pageSetupPatch(cur.id, next))
    }
    close()
  }
  const onKey = (e: KeyboardEvent): void => {
    if (!back.contains(e.target as Node)) return
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); go() }
  }
  document.addEventListener('keydown', onKey, true)
  cancel.addEventListener('click', close)
  ok.addEventListener('click', go)
  back.addEventListener('mousedown', (e) => { if (e.target === back) close() })
  back.append(card)
  document.body.append(back)
  orient.focus()
}
