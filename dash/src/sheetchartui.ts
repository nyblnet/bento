// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Charts on a spreadsheet: drawn over the cells, picked, moved, sized and edited.
// What a chart is, and how a selection is read, is sheetchart.ts's.
//
// The layer goes into the grid's sizer and is put back after every paint, which
// rebuilds the sizer (presenceui.ts does the same). A chart is redrawn only when what
// it would draw has changed. Every word from the document goes in as textContent.

import './sheetchart.css'
import { asColumns, boxRef, boxesOf, chartsOn, dataOf, DEFAULT_SIZE, dropChart, gridOf, isTableData, SHEET_CELLS, layoutOf, MIN_SIZE, mintChartId, newChart, newTableChart, putChart, rangeText, readLayout, viewOf, type Box, type CellsData, type ChartAt, type ChartLook, type SheetChart } from './sheetchart.ts'
import { chartHeading, mountPlot, optionFor, renderChart, type ChartBinding } from './chart.ts'
import { buildChartEditor } from './chartedit.ts'
import { titleOf } from './sheetcharttitle.ts'
import { seenColumns } from './seencolumns.ts'
import { workbookReader, type SheetRead } from './sheetchartread.ts'
import { currentRegion, type CanvasView } from './promote.ts'
import { placedOn } from './placement.ts'
import { normalize } from './select.ts'
import type { PanelKit } from './cellprops.ts'
import type { Panels } from './panels.ts'
import type { CanvasSheet, TableSheet } from './model.ts'
import type { Grid } from './grid.ts'
import type { Store } from './store.ts'
import { toast } from './saveui.ts'
import { t } from './i18n.ts'

export interface SheetChartsHost {
  store: Store
  grid: Grid
  panels: () => Panels | undefined
  /** the block a single cell stands in (main.ts owns the computed view) */
  view: (cv: CanvasSheet) => CanvasView
}

const NUDGE = 10
const PANEL_BESIDE = 900
/** a chart of more cells than this is redrawn when the typing pauses */
const SLOW = 20_000, PAUSE_MS = 250
const APP_KEYS = new Set(['z', 'y', 's', 'p', 'k', 'f', 'pageup', 'pagedown'])
const el = (cls: string, text = '', tag = 'div'): HTMLElement => { const n = document.createElement(tag); n.className = cls; if (text) n.textContent = text; return n }

export class SheetCharts {
  private layer = el('dx-sc-layer')
  private boxes = new Map<string, { box: HTMLElement; body: HTMLElement; title: HTMLElement; key: string; down: () => void }>()
  private picked: string | null = null
  private wantsFocus = false
  private drawnFor = ''
  private on: string | undefined
  private gen = 0
  private late: ReturnType<typeof setTimeout> | undefined
  private host: SheetChartsHost

  constructor(host: SheetChartsHost) {
    this.host = host
    const { grid, store } = host
    this.layer.setAttribute('role', 'group')
    this.layer.setAttribute('aria-label', t('Charts on this sheet'))
    const painted = grid.onPaint
    grid.onPaint = () => { painted?.(); this.attach() }
    store.on('doc', () => { this.gen++; this.draw() })
    store.on('view', () => { this.gen++; this.draw() })
    document.addEventListener('pointerdown', (e) => {
      if (e.target instanceof Node && !this.layer.contains(e.target)) {
        this.wantsFocus = false
        if (this.picked && (grid.sizerEl.closest('.dg-scroll')?.contains(e.target))) this.pick(null)
      }
    }, true)
    document.addEventListener('focusin', (e) => { if (e.target instanceof Node && e.target !== document.body && !this.layer.contains(e.target)) this.wantsFocus = false })
    document.addEventListener('keydown', (e) => {
      // (AltGr arrives as Ctrl+Alt, and AltGr+5 types a bracket on a French keyboard)
      const typing = e.target instanceof Element && !!e.target.closest('input, textarea, select, [contenteditable="true"]')
      if (e.code === 'Digit5' && (e.ctrlKey || e.metaKey) && e.altKey && !e.getModifierState('AltGraph') && !typing) { if (this.next()) { e.preventDefault(); e.stopPropagation() } }
    }, true)
    this.attach()
  }

  private get sheet(): CanvasSheet | null { return this.host.grid.canvas }
  private charts(): SheetChart[] { return chartsOn(this.sheet ?? undefined) }
  private find(id: string): SheetChart | undefined { return this.charts().find((c) => c.id === id) }

  // --- drawing ---------------------------------------------------------------

  private attach(): void {
    const sizer = this.host.grid.sizerEl
    if (this.layer.parentNode !== sizer) {
      sizer.appendChild(this.layer)
      if (this.wantsFocus && this.picked) this.boxes.get(this.picked)?.box.focus({ preventScroll: true })
    }
    this.draw()
  }

  private draw(): void {
    const s = this.sheet, key = `${s?.id ?? ''}|${this.gen}`
    if (key === this.drawnFor) return
    this.drawnFor = key
    if (s?.id !== this.on) { // another tab: its charts may have the same ids (a duplicated sheet)
      this.on = s?.id
      this.pick(null)
      for (const b of this.boxes.values()) { b.down(); b.box.remove() }
      this.boxes.clear()
    }
    const charts = this.charts(), here = new Set(charts.map((c) => c.id))
    for (const [id, b] of this.boxes) if (!here.has(id)) { b.down(); b.box.remove(); this.boxes.delete(id) }
    if (this.picked && !here.has(this.picked)) this.pick(null)
    if (!s || !charts.length) return
    const read = workbookReader(this.host.store.doc, { id: s.id, value: (r, c) => this.host.grid.cellValue(r, c) })
    this.left = { left: SHEET_CELLS }
    for (const ch of charts) this.drawOne(s, ch, read)
  }

  private now = false
  /** cells still to be read in this drawing of the sheet, all its charts together */
  private left = { left: SHEET_CELLS }
  private drawOne(s: CanvasSheet, ch: SheetChart, read: ReturnType<typeof workbookReader>, now = this.now): void {
    let b = this.boxes.get(ch.id)
    if (!b) {
      const box = el('dx-sc'), title = el('dx-sc-title'), body = el('dx-sc-body'), tools = el('dx-sc-tools')
      box.tabIndex = 0
      box.dataset.chart = ch.id
      box.setAttribute('role', 'group')
      box.setAttribute('aria-roledescription', t('chart'))
      const btn = (label: string, tip: string, run: () => void): void => {
        const x = el('', label, 'button') as HTMLButtonElement
        x.type = 'button'; x.title = tip; x.setAttribute('aria-label', tip)
        x.addEventListener('click', (e) => { e.stopPropagation(); run() })
        x.addEventListener('pointerdown', (e) => e.stopPropagation())
        tools.append(x)
      }
      btn(t('Edit'), t('Edit this chart'), () => this.edit(ch.id))
      if (!this.host.store.readOnly) btn('✕', t('Delete this chart'), () => this.remove(ch.id))
      box.append(title, body, tools)
      for (const h of ['nw', 'ne', 'sw', 'se']) { const x = el('dx-sc-h'); x.dataset.h = h; box.append(x) }
      this.wire(box, ch.id)
      this.layer.append(box)
      b = { box, body, title, key: '', down: () => {} }
      this.boxes.set(ch.id, b)
    }
    this.place(b.box, ch.at)
    b.box.classList.toggle('dx-sc-ro', this.host.store.readOnly)

    if (isTableData(ch.data)) {
      const id = ch.data.table, tb = this.host.store.doc.sheets.find((x): x is TableSheet => x.id === id && x.kind === 'table')
      const comp = tb && seenColumns(this.host.store.doc, tb)
      const bind = { ...ch.look, x: String(ch.look.x ?? ''), series: Array.isArray(ch.look.series) ? ch.look.series.filter((x) => typeof x === 'string') : [] } as ChartBinding
      const title = typeof bind.title === 'string' ? bind.title : tb ? chartHeading(tb, bind) : ''
      const key = JSON.stringify(['t', bind, ch.at.w, ch.at.h, tb ? [tb.data, tb.columns, tb.cells, tb.rids] : null, comp ? [...comp] : null])
      if (key === b.key) return
      b.key = key; b.down()
      this.name(b, title)
      if (tb) { b.body.className = 'dx-sc-body'; b.down = renderChart(b.body, tb, bind, comp, {}) } else { b.down = () => {}; this.dead(b.body, [t('The table this chart was drawn from has been deleted.')]) }
      return
    }
    const cells = ch.data.series.reduce((n, x) => n + (boxesOf(x.values) ?? []).reduce((m, q) => m + (q.bottom - q.top + 1) * (q.right - q.left + 1), 0), 0)
    if (Math.min(cells, SLOW * 50) > SLOW && b.key && !now) {
      clearTimeout(this.late)
      this.late = setTimeout(() => { this.now = true; this.gen++; this.draw(); this.now = false }, PAUSE_MS)
      return
    }
    const v = viewOf(ch, ch.data, read(ch.data.on ?? s.id), this.left), option = v.dead ? null : optionFor(v.sheet, v.bind)
    const title = titleOf(ch.look, v), key = JSON.stringify([option, v.notes, title, ch.at.w, ch.at.h])
    if (key === b.key) return
    b.key = key; b.down(); b.down = () => {}
    this.name(b, title)
    if (!option) { this.dead(b.body, v.notes); return }
    b.body.textContent = ''
    b.body.classList.remove('dx-sc-dead')
    for (const n of v.notes) b.body.append(el('dx-sc-note', n))
    const plot = el('dx-sc-plot')
    b.body.append(plot)
    b.down = mountPlot({ w: plot.clientWidth || ch.at.w, h: plot.clientHeight || ch.at.h, option }, plot)
  }

  private dead(body: HTMLElement, notes: string[]): void {
    body.textContent = ''
    body.classList.add('dx-sc-dead')
    for (const n of notes) body.append(el('dx-sc-note', n))
  }
  private name(b: { box: HTMLElement; title: HTMLElement }, title: string): void {
    b.title.textContent = title
    b.title.hidden = !title
    b.box.setAttribute('aria-label', title || t('Chart'))
  }
  private place(box: HTMLElement, at: ChartAt): void {
    const p = this.host.grid.chartPoint(at)
    box.style.left = `${p.left}px`; box.style.top = `${p.top}px`
    box.style.width = `${at.w}px`; box.style.height = `${at.h}px`
  }

  // --- picking, moving, sizing -------------------------------------------------

  private pick(id: string | null): void {
    if (this.picked === id) return
    this.picked = id
    for (const [k, b] of this.boxes) b.box.classList.toggle('dx-sc-on', k === id)
    const panels = this.host.panels()
    if (!id && panels?.override() === 'sheetchart') panels.setOverride(null)
    else if (id && panels) panels.setOverride({ key: 'sheetchart', build: (h, kit) => this.panel(h, kit) })
  }

  /** The next chart on the sheet, by the keyboard. */
  next(): boolean {
    const all = this.charts()
    if (!all.length) return false
    const i = all.findIndex((c) => c.id === this.picked)
    this.focus(all[(i + 1) % all.length].id)
    return true
  }
  private focus(id: string): void {
    const b = this.boxes.get(id)
    if (!b) return
    b.box.focus({ preventScroll: true })
    b.box.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  private edit(id: string): void {
    this.pick(id)
    this.host.panels()?.reveal(t('Chart'))
  }
  private remove(id: string): void {
    const s = this.sheet
    if (!s || this.host.store.readOnly) return
    this.host.store.commit(dropChart(s, id))
    if (!this.find(id)) this.toGrid()
  }
  private toGrid(): void {
    this.wantsFocus = false
    this.pick(null)
    this.host.grid.focusGrid()
  }
  private write(id: string, p: Parameters<typeof putChart>[2]): void {
    const s = this.sheet
    if (!s || this.host.store.readOnly) return
    this.host.store.commit(putChart(s.id, id, p))
    this.now = true; this.gen++; this.draw(); this.now = false // at once; a refused edit (a protected sheet) puts it back
  }

  private wire(box: HTMLElement, id: string): void {
    box.addEventListener('focusin', () => { this.wantsFocus = true; this.pick(id) })
    box.addEventListener('dblclick', (e) => { e.stopPropagation(); this.edit(id) })
    for (const ev of ['mousedown', 'click', 'contextmenu'] as const) box.addEventListener(ev, (e) => e.stopPropagation())
    box.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      const was = this.picked === id
      box.focus({ preventScroll: true })
      this.pick(id)
      const ch = this.find(id)
      // the first touch only picks: a finger on its way down the sheet is scrolling it
      if (!ch || e.button !== 0 || this.host.store.readOnly || (e.pointerType === 'touch' && !was)) return
      e.preventDefault()
      const h = (e.target as HTMLElement).dataset?.h, from = this.host.grid.chartPoint(ch.at), x0 = e.clientX, y0 = e.clientY
      let to: ChartAt | null = null
      box.setPointerCapture(e.pointerId)
      const move = (m: PointerEvent): void => {
        const dx = m.clientX - x0, dy = m.clientY - y0
        if (!to && Math.abs(dx) + Math.abs(dy) < 3) return
        let { left, top } = from, { w, h: hh } = ch.at
        if (!h) { left += dx; top += dy } else {
          const nw = Math.max(MIN_SIZE.w, w + (h.includes('w') ? -dx : dx)), nh = Math.max(MIN_SIZE.h, hh + (h.includes('n') ? -dy : dy))
          if (h.includes('w')) left += w - nw
          if (h.includes('n')) top += hh - nh
          w = nw; hh = nh
        }
        to = { ...this.host.grid.chartCell(left, top), w: Math.round(w), h: Math.round(hh) }
        this.place(box, to)
      }
      const end = (done: boolean): void => {
        box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', off)
        if (to && done) this.write(id, { at: to }); else this.place(box, ch.at)
      }
      const up = (): void => end(true), off = (): void => end(false)
      box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', off)
    })
    box.addEventListener('keydown', (e) => {
      if (e.target !== box) { // its buttons
        if (e.key === 'Escape') { box.focus({ preventScroll: true }); e.preventDefault() }
        e.stopPropagation()
        return
      }
      const ch = this.find(id), arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (e.key === 'Escape') this.toGrid()
      else if (e.key === 'Enter') { this.edit(id); (document.querySelector('.dce-type') as HTMLElement | null)?.focus() }
      else if (e.key === 'Delete' || e.key === 'Backspace') this.remove(id)
      else if (arrow && ch && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.shiftKey) this.write(id, { at: { ...ch.at, w: Math.max(MIN_SIZE.w, ch.at.w + arrow[0] * NUDGE), h: Math.max(MIN_SIZE.h, ch.at.h + arrow[1] * NUDGE) } })
        else { const p = this.host.grid.chartPoint(ch.at); this.write(id, { at: { ...this.host.grid.chartCell(p.left + arrow[0] * NUDGE, p.top + arrow[1] * NUDGE), w: ch.at.w, h: ch.at.h } }) }
      } else {
        // undo, save and the like are the app's; what would type into the cells, or copy
        // them, is not meant for them
        if (!((e.ctrlKey || e.metaKey) && APP_KEYS.has(e.key.toLowerCase()))) e.stopPropagation()
        return
      }
      e.preventDefault(); e.stopPropagation()
    })
  }

  // --- making one ----------------------------------------------------------------

  /** The Chart button on a spreadsheet: a chart of the selection, at once. */
  insert(): void {
    const { store, grid } = this.host, s = this.sheet
    if (!s) return
    if (store.readOnly) { toast(t('This workbook is read-only.')); return }
    let boxes: Box[] = grid.sel.ranges().map(normalize)
    const one = boxes.length === 1 && boxes[0].top === boxes[0].bottom && boxes[0].left === boxes[0].right
    const table = placedOn(store.doc, s.id).find((p) => boxes.every((b) => b.top >= p.rect.r0 && b.bottom <= p.rect.r1 && b.left >= p.rect.c0 && b.right <= p.rect.c1))
    let made: ReturnType<typeof newChart> | ReturnType<typeof newTableChart>
    let around = boxes[0]
    if (table) {
      const cols = new Set(boxes.flatMap((b) => table.table.columns.slice(b.left - table.rect.c0, b.right - table.rect.c0 + 1).map((c) => c.id)))
      made = newTableChart(table.table, one ? [] : [...cols])
      around = { top: table.rect.r0, bottom: table.rect.r1, left: table.rect.c0, right: table.rect.c1 }
      if (!made) { toast(t('This table has no numeric column to chart yet.')); return }
    } else {
      if (one) boxes = [around = currentRegion(this.host.view(s), { row: boxes[0].top, col: boxes[0].left })]
      const used = grid.usedCells()
      made = newChart(boxes, used, this.reader(s.id)!.rd)
      if ('problem' in made) {
        toast(made.problem === 'shape' ? t('The selected blocks do not line up. Choose blocks with the same rows, or the same columns.')
          : t('There are no numbers in the selection to chart.'))
        return
      }
      around = { ...around, bottom: Math.min(around.bottom, Math.max(around.top, used.rows - 1)), right: Math.max(...boxes.map((b) => Math.min(b.right, Math.max(b.left, used.cols - 1)))) }
    }
    const id = mintChartId()
    store.commit(putChart(s.id, id, { look: made.look, data: made.data, at: this.room(around) }))
    this.gen++; this.draw()
    if (!this.find(id)) return // refused: the sheet is protected, and it said so
    this.focus(id)
    if ('cut' in made && made.cut > 0) toast(t('A chart takes at most {n} series. {k} are left out.', { n: made.data.series.length, k: made.cut }))
    // on a phone the panel would cover the chart that was just made
    if (window.innerWidth >= PANEL_BESIDE) this.host.panels()?.reveal(t('Chart'))
    this.boxes.get(id)?.box.focus({ preventScroll: true })
  }
  /** Beside the cells if the window has room there, else under them. */
  private room(b: Box): ChartAt {
    const { grid } = this.host, sc = grid.sizerEl.closest('.dg-scroll') as HTMLElement | null, wide = sc?.clientWidth ?? 1000
    const w = Math.max(MIN_SIZE.w, Math.min(DEFAULT_SIZE.w, wide - 70)), size = { w, h: Math.round(w * DEFAULT_SIZE.h / DEFAULT_SIZE.w) }
    const beside = grid.chartPoint({ r: b.top, c: b.right + 1, dx: 20, dy: 0 })
    if (beside.left - (sc?.scrollLeft ?? 0) + w <= wide) return { r: b.top, c: b.right + 1, dx: 20, dy: 8, ...size }
    return { r: b.bottom + 1, c: b.left, dx: 0, dy: 12, ...size }
  }
  private reader(id: string): SheetRead | null {
    const s = this.sheet
    return workbookReader(this.host.store.doc, s ? { id: s.id, value: (r, c) => this.host.grid.cellValue(r, c) } : null)(id)
  }

  // --- the editor ------------------------------------------------------------------

  private panel(host: HTMLElement, kit: PanelKit): void {
    const id = this.picked, ch = id ? this.find(id) : undefined, s = this.sheet
    if (!id || !ch || !s) return
    const ro = this.host.store.readOnly
    if (isTableData(ch.data)) {
      const tid = ch.data.table, tb = this.host.store.doc.sheets.find((x): x is TableSheet => x.id === tid && x.kind === 'table')
      if (!tb || !Array.isArray(ch.look.series)) { kit.section(host, t('Chart')); kit.note(host, t('The table this chart was drawn from has been deleted.')); return }
      buildChartEditor({ host, kit, sheet: tb, binding: ch.look as ChartBinding, readOnly: ro, set: (next) => this.write(id, { look: next }) })
      return
    }
    const data = ch.data, on = data.on ?? s.id, src = this.reader(on), v = viewOf(ch, data, src)
    const names = new Map(v.sheet.columns.map((c) => [c.id, c.name]))
    // every series, the ones whose cells are gone too, so that they can be taken out
    const sheet = { ...v.sheet, columns: [{ id: 'x', name: '', type: 'text' }, ...data.series.map((x, i) => v.sheet.columns.find((c) => c.id === x.id) ?? { id: x.id, name: names.get(x.id) ?? x.text ?? t('Series {n}', { n: i + 1 }), type: 'number' })] } as TableSheet
    buildChartEditor({
      host, kit, sheet, readOnly: ro,
      binding: { ...ch.look, x: 'x', series: data.series.map((x) => x.id), aggregate: 'none', allowLine: true } as ChartBinding,
      set: (next) => { const { x: _x, series: _s, aggregate: _a, allowLine: _l, ...look } = next; this.write(id, { look: look as ChartLook }) },
      cells: {
        title: titleOf({ kind: ch.look.kind }, v),
        remove: (sid, look) => { const { x: _x, series: _s, aggregate: _a, allowLine: _l, ...rest } = look; this.write(id, { look: rest as ChartLook, data: { ...data, series: data.series.filter((x) => x.id !== sid) } }) },
        data: (h) => this.dataPanel(h, kit, id, data, src, ro),
      },
    })
  }

  private dataPanel(host: HTMLElement, kit: PanelKit, id: string, data: CellsData, src: SheetRead | null, ro: boolean): void {
    kit.section(host, t('Data'))
    const l = layoutOf(data), s = this.sheet!, doc = this.host.store.doc
    const q = data.on && src ? `'${src.sheet.name.replace(/'/g, "''")}'!` : ''
    const range = kit.text(l ? `${q}${rangeText(l)}` : '', (text) => {
      // `=Data!A1:B3, Data!D1:D3`: one sheet, named once or each time
      const parts = [...text.trim().replace(/^=/, '').matchAll(/(?:(?:'((?:[^']|'')+)'|([^'!,]+))!)?([^,]+)(?:,|$)/g)]
      const named = new Set(parts.map((m) => (m[1]?.replace(/''/g, "'") ?? m[2])?.trim().toLowerCase()).filter((x): x is string => !!x)), name = [...named][0]
      const on = named.size > 1 ? undefined : name ? doc.sheets.find((x) => x.name.toLowerCase() === name) : s
      const boxes = on && boxesOf(parts.map((m) => m[3]).join(',').toUpperCase()), from = on && this.reader(on.id)
      const g = boxes && from && gridOf(boxes, from.used)
      if (!on || !g || !from) { range.classList.add('dce-range-bad'); toast(t('That is not a range of cells. Try A1:D9.')); return }
      const { on: _on, ...own } = data
      const next = dataOf(readLayout(g.rows, g.cols, from.rd), on.id === s.id ? own : { ...own, on: on.id })
      const look = this.find(id)?.look
      if (on.kind === 'table' && look) {
        // whole columns of a dataset are the columns; of a part, the names are the columns'
        const cols = asColumns(on as TableSheet, next, look)
        if (cols) { this.write(id, cols); return }
        for (const x of next.series) { const c = boxesOf(x.values)?.[0].left; if (!x.name && c !== undefined) x.text = (on as TableSheet).columns[c]?.name }
      }
      this.write(id, { data: next })
    })
    range.disabled = ro
    range.placeholder = 'A1:D9'
    range.classList.add('dce-range')
    kit.row(host, t('Cells'), range)
    if (!l) {
      kit.note(host, t('Each series takes its cells from a place of its own. Type a range to draw one block instead.'))
      data.series.forEach((x, i) => kit.readonlyRow(host, x.text ?? t('Series {n}', { n: i + 1 }), x.values))
      return
    }
    const re = (p: Partial<typeof l>): void => this.write(id, { data: dataOf({ ...l, ...p }, data) })
    const box = (label: string, on: boolean, able: boolean, cls: string, set: (v: boolean) => void): void => {
      const c = kit.check(on, set)
      c.disabled = ro || !able
      c.classList.add(cls)
      kit.row(host, label, c)
    }
    box(t('First row has names'), l.head, l.rows.length > 1, 'dce-head', (v) => re({ head: v }))
    box(l.labels > 1 ? t('The first {n} columns have names', { n: l.labels }) : t('First column has names'), l.labels > 0, l.cols.length > 1, 'dce-labels', (v) => re({ labels: v ? 1 : 0 }))
    const swap = el('dx-btn dce-swap', t('Switch rows and columns'), 'button') as HTMLButtonElement
    swap.type = 'button'
    swap.disabled = ro
    swap.addEventListener('click', () => re({ byRow: !l.byRow }))
    host.append(swap)
    const names = l.byRow ? (l.labels ? boxRef({ top: l.rows[l.head ? 1 : 0] ?? l.rows[0], bottom: l.rows[l.rows.length - 1], left: l.cols[0], right: l.cols[l.labels - 1] }) : '') : l.head ? boxRef({ top: l.rows[0], bottom: l.rows[0], left: l.cols[l.labels] ?? l.cols[0], right: l.cols[l.cols.length - 1] }) : ''
    kit.note(host, `${l.byRow ? t('Each row is a series.') : t('Each column is a series.')} ${names ? t('Their names are in {range}.', { range: names }) : t('They have no names.')} ${data.cats ? t('The labels are in {range}.', { range: data.cats }) : t('The points are numbered.')}`)
  }
}
