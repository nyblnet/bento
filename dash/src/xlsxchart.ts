// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Excel's charts, in and out. A chart in an .xlsx is a drawing on a worksheet, which
// names a chart part, which names CELLS, with a copy of their numbers beside them. dash
// keeps the cells (sheetchart.ts) and never the copy; going out it writes both, so a
// program that does not recalculate shows the right picture.
//
// What dash has no picture for is said, not guessed at: a stacked or sideways bar comes
// in as upright columns side by side, and goes back out as it was while it is still a
// bar chart.

import { heightsOf } from './fonts.ts'
import { chartTypeOf, onSecondary, optionFor, seriesTypeOf, type ChartBinding, type ChartType } from './chart.ts'
import { colToLetters } from './a1.ts'
import { safeColor } from './color.ts'
import { placementOf } from './placement.ts'
import type { CanvasSheet, DashDoc, Sheet, TableSheet } from './model.ts'
import { asColumns, boxesOf, boxRef, LAST_ROW, chartsOn, isTableData, putChart, DEFAULT_SIZE, type CellsData, type ChartAt, type ChartLook, type SheetChart, type SeriesRef } from './sheetchart.ts'
import { seenColumns } from './seencolumns.ts'
import { workbookReader } from './sheetchartread.ts'
import { attr, element, elements, escapeXml, relTargets, resolvePart, unescapeXml } from './xlsx.ts'
import { t } from './i18n.ts'

const EMU = 9525 // per px
/** more on one sheet, or a longer part, is not a file anybody made */
const MAX_FOUND = 200, MAX_XML = 8_000_000
const COL_W = 100, ROW_H = 20 // grid.ts's own, for a column or row with no size of its own
const XL_COL_W = 64
const colPx = (s: CanvasSheet, c: number): number => { const v = s.cols?.[colToLetters(c)]; return typeof v === 'number' && v > 0 ? v : COL_W }
const rowPx = (s: { rows?: Record<string, number> }, r: number): number => { const v = s.rows?.[String(r + 1)]; return typeof v === 'number' && v > 0 ? v : ROW_H }
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

// --- in ------------------------------------------------------------------------

/** 0-based */
export interface HiddenCells { rows: number[]; cols: Array<[number, number]> }

export interface FoundChart {
  /** hidden rows are left out of it (Excel's own setting for a new chart) */
  visibleOnly: boolean
  /** where in a group of drawings it sat, as parts of the group's box */
  part?: [number, number, number, number]
  look: ChartLook
  /** sheet names, not ids: the sheets are not read yet */
  series: Array<{ values?: string; name?: string; text?: string; color?: string; cats?: string }>
  anchor: { from?: [number, number, number, number]; to?: [number, number, number, number]; ext?: [number, number] }
  /** what is not as it was */
  lost: string[]
}

const val = (xml: string, name: string): string | undefined => { const e = element(xml, name); return e && attr(e.a, 'val') }
const textOf = (xml: string): string => [...elements(xml, 't')].map((e) => unescapeXml(e.body)).join('')

/** The charts of a worksheet's (or chartsheet's) drawing. `more`: how many are of a kind
 *  that is not read at all. */
export function readCharts(partPath: string, xml: string, text: (name: string) => string | undefined): { charts: FoundChart[]; more: number } {
  const charts: FoundChart[] = []
  let more = 0
  const relsOf = (p: string) => { const x = text(resolvePart(p, `_rels/${p.split('/').pop()}.rels`)); return x ? relTargets(x) : new Map<string, { target: string; type: string }>() }
  const d = element(xml, 'drawing'), drawing = d && relsOf(partPath).get(attr(d.a, 'id') ?? '')
  if (!drawing) return { charts, more }
  const path = resolvePart(partPath, drawing.target), dxml = text(path)
  if (!dxml) return { charts, more }
  const rels = relsOf(path)
  const four = (x: string, name: string): [number, number, number, number] | undefined => {
    const e = element(x, name)
    const n = (k: string): number => { const v = Number(element(e?.body ?? '', k)?.body); return Number.isFinite(v) ? v : 0 }
    return e && [n('row'), n('col'), n('rowOff') / EMU, n('colOff') / EMU]
  }
  const parsed = new Map<string, ReturnType<typeof readChart>>()
  const chartOf = (p: string): ReturnType<typeof readChart> => {
    if (!parsed.has(p)) { const x = text(p); parsed.set(p, x && x.length < MAX_XML ? readChart(x) : null) }
    return parsed.get(p)!
  }
  for (const kind of ['twoCellAnchor', 'oneCellAnchor', 'absoluteAnchor']) for (const an of elements(dxml, kind)) {
    if (!/graphicFrame[\s>]/.test(an.body)) continue
    const grp = element(an.body, 'grpSpPr')?.body
    const box = (x: string | undefined, off: string, ext: string): [number, number, number, number] | null => {
      const o = x && element(x, off), e = x && element(x, ext), n = o && e ? [attr(o.a, 'x'), attr(o.a, 'y'), attr(e.a, 'cx'), attr(e.a, 'cy')].map(Number) : []
      return n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0 ? n as [number, number, number, number] : null
    }
    const whole = box(grp, 'chOff', 'chExt')
    const ext = element(an.body.replace(/<(?:[\w.-]+:)?grpSp[\s>][\s\S]*$/, ''), 'ext'), size = ext && [Number(attr(ext.a, 'cx')) / EMU, Number(attr(ext.a, 'cy')) / EMU]
    const anchor = { from: four(an.body, 'from'), to: four(an.body, 'to'), ...(size && size.every((n) => n > 0) ? { ext: size as [number, number] } : {}) }
    // one drawing, or several grouped into one
    for (const frame of grp === undefined ? [an] : elements(an.body, 'graphicFrame')) {
      // (a slicer is drawn in a frame too, and is named as one: xlsx.ts leftBehind)
      if (/<(?:[\w.-]+:)?graphicData\s[^<>]*uri="[^"<>]*slicer"/i.test(frame.body)) continue
      if (charts.length >= MAX_FOUND) { more++; continue }
      const c = element(frame.body, 'chart'), rel = c && rels.get(attr(c.a, 'id') ?? '')
      const read = rel && /\/chart$/.test(rel.type) ? chartOf(resolvePart(path, rel.target)) : null
      if (!read) { more++; continue }
      const at = whole && box(element(frame.body, 'xfrm')?.body, 'off', 'ext')
      charts.push({ ...read, lost: [...read.lost], anchor, ...(whole && at ? { part: [(at[0] - whole[0]) / whole[2], (at[1] - whole[1]) / whole[3], at[2] / whole[2], at[3] / whole[3]] as [number, number, number, number] } : {}) })
    }
  }
  return { charts, more }
}

const GROUPS: Record<string, ChartType> = {
  barChart: 'bar', bar3DChart: 'bar', lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area',
  pieChart: 'pie', pie3DChart: 'pie', ofPieChart: 'pie', doughnutChart: 'donut', scatterChart: 'scatter',
}
/** drawn by their numbers, as the nearest kind */
const NEAREST: Record<string, ChartType> = { radarChart: 'line', bubbleChart: 'scatter', stockChart: 'line', surfaceChart: 'line', surface3DChart: 'line' }

/** The chart groups of a plot area, each with its name. By walking the tags once: a
 *  pattern with an end tag in it goes over the whole part again for every start tag. */
function* groupsOf(area: string): Generator<[string, string]> {
  let open: { name: string; at: number } | null = null
  for (const m of area.matchAll(/<(\/?)(?:[\w.-]+:)?(\w+Chart)\b[^<>]*>/g)) {
    if (!m[1]) open ??= m[0].endsWith('/>') ? null : { name: m[2], at: m.index + m[0].length }
    else if (open?.name === m[2]) { yield [open.name, area.slice(open.at, m.index)]; open = null }
  }
}

/** what comes before the first such element: a fill is written before its outline */
const before = (xml: string, name: string): string => { const i = xml.search(new RegExp(`<(?:[\\w.-]+:)?${name}[\\s/>]`)); return i < 0 ? xml : xml.slice(0, i) }

function readChart(xml: string): Omit<FoundChart, 'anchor'> | null {
  const area = element(xml, 'plotArea')?.body
  if (area === undefined) return null
  const lost: string[] = [], series: FoundChart['series'] = []
  const groups: Array<{ type: ChartType; from: number; to: number; ax: string }> = []
  const xl: Record<string, string> = {}
  for (const g of [...groupsOf(area)].map(([a, b]) => ['', a, b] as const)) {
    const type = GROUPS[g[1]] ?? NEAREST[g[1]]
    if (!type) { lost.push(t('a part of it is a kind of chart dash does not draw')); continue }
    if (NEAREST[g[1]]) lost.push(t('dash does not draw its kind, so it is shown as another'))
    if (/3D/.test(g[1])) lost.push(t('it is drawn flat, not in 3D'))
    if (type === 'bar') {
      const dir = val(g[2], 'barDir'), group = val(g[2], 'grouping')
      if (dir === 'bar') { xl.dir = 'bar'; lost.push(t('its bars stand upright')) }
      if (group === 'stacked' || group === 'percentStacked') { xl.grouping = group; lost.push(t('its bars are side by side, not stacked')) }
    } else if (type === 'line' || type === 'area') {
      const group = val(g[2], 'grouping')
      if (group === 'stacked' || group === 'percentStacked') { xl.grouping = group; lost.push(t('its series are not stacked')) }
    }
    if (type === 'scatter' && /line|smooth/i.test(val(g[2], 'scatterStyle') ?? '') && [...elements(g[2], 'ser')].some((x) => { const ln = element(x.body.split(/<(?:[\w.-]+:)?marker[\s>]/)[0], 'ln'); return !ln || !element(ln.body, 'noFill') })) lost.push(t('its points are not joined by lines'))
    const from = series.length
    for (const s of elements(g[2], 'ser')) {
      const tx = element(s.body, 'tx')?.body ?? '', name = element(tx, 'f')?.body, cached = element(tx, 'v')?.body
      const v = element(s.body, type === 'scatter' ? 'yVal' : 'val')?.body ?? '', k = element(s.body, type === 'scatter' ? 'xVal' : 'cat')?.body ?? ''
      const sp = element(s.body.split(/<(?:[\w.-]+:)?(?:marker|dPt|dLbls|cat|val|xVal|yVal)[\s>]/)[0], 'spPr')?.body
      const fill = sp && element(type === 'line' ? sp : before(sp, 'ln'), 'srgbClr')
      const hex = fill && attr(fill.a, 'val')
      series.push({
        values: element(v, 'f') && unescapeXml(element(v, 'f')!.body), ...(name ? { name: unescapeXml(name) } : {}), ...(cached !== undefined ? { text: unescapeXml(cached) } : {}),
        ...(element(k, 'f') ? { cats: unescapeXml(element(k, 'f')!.body) } : {}), ...(hex && /^[0-9a-f]{6}$/i.test(hex) ? { color: `#${hex.toLowerCase()}` } : {}),
      })
    }
    groups.push({ type, from, to: series.length, ax: [...elements(g[2], 'axId')].map((a) => attr(a.a, 'val')).join() })
  }
  if (!groups.length || !series.length) return null
  const types = new Set(groups.map((g) => g.type))
  const look: ChartLook = { kind: 'bar' }
  const id = (i: number): string => `s${i + 1}`
  if (groups.length > 1 && [...types].every((x) => x === 'bar' || x === 'line' || x === 'area')) {
    look.variant = 'combo'
    look.seriesType = Object.fromEntries(groups.flatMap((g) => series.slice(g.from, g.to).map((_, i) => [id(g.from + i), g.type === 'bar' ? 'bar' : 'line'] as const)))
    const second = groups.filter((g) => g.ax !== groups[0].ax).flatMap((g) => series.slice(g.from, g.to).map((_, i) => id(g.from + i)))
    if (second.length) look.secondary = second
  } else {
    const ty = groups[0].type
    if (types.size > 1) lost.push(t('it mixes kinds dash cannot draw together, so all of it is drawn as the first'))
    look.kind = ty === 'area' ? 'line' : ty === 'donut' ? 'pie' : ty as ChartLook['kind']
    if (ty === 'area' || ty === 'donut') look.variant = ty
  }
  if (Object.keys(xl).length) (look as Record<string, unknown>).xl = xl
  const head = xml.slice(0, xml.search(/<(?:[\w.-]+:)?plotArea[\s>]/)), title = element(head, 'title')
  const linked = title && element(title.body, 'strRef')
  const said = title && (textOf(title.body) || (linked && unescapeXml(element(linked.body, 'v')?.body ?? '')))
  if (linked && said) lost.push(t('its title no longer follows a cell'))
  const axes = ['catAx', 'valAx', 'dateAx', 'serAx'].flatMap((k) => [...elements(area, k)].map((e) => e.body))
  if (axes.some((x) => element(x, 'title'))) lost.push(t('its axes have no titles'))
  if (axes.some((x) => element(x, 'logBase'))) lost.push(t('its scale is not logarithmic'))
  if (axes.some((x) => { const c = element(x, 'scaling')?.body ?? ''; return element(c, 'min') || element(c, 'max') })) lost.push(t('its axes run from and to where dash puts them'))
  if (axes.some((x) => val(x, 'orientation') === 'maxMin')) lost.push(t('its axes are not reversed'))
  if (element(area, 'trendline')) lost.push(t('it has no trendline'))
  if (element(area, 'errBars')) lost.push(t('it has no error bars'))
  if ([...elements(area, 'dLbls')].some((e) => ['showVal', 'showPercent', 'showCatName', 'showSerName'].some((k) => /^(?:1|true)$/.test(val(e.body, k) ?? '')))) lost.push(t('its values are not written on it'))
  if (said) look.title = said
  else if (val(head, 'autoTitleDeleted') === '1') look.title = ''
  look.legend = !!element(xml.slice(head.length), 'legend')
  return { look, series, lost: [...new Set(lost)], visibleOnly: val(xml.slice(head.length), 'plotVisOnly') !== '0' }
}

/** `'My sheet'!$B$2:$B$9` → its sheet's name and `B2:B9`; undefined for what is not cells
 *  of this workbook (a name, another file). */
function cellsOf(f: string | undefined): { sheet: string; ref: string } | undefined {
  if (!f || f.length > 20_000) return undefined
  // cut at the commas that are not inside a quoted name
  const parts: string[] = []
  let quoted = false, from = 0
  const src = f.replace(/^\(|\)$/g, '')
  for (let i = 0; i <= src.length; i++) {
    if (src[i] === "'") quoted = !quoted
    if (i === src.length || (src[i] === ',' && !quoted)) { parts.push(src.slice(from, i)); from = i + 1 }
  }
  let sheet: string | undefined
  const refs: string[] = []
  for (const p of parts) {
    const bang = p.lastIndexOf('!'), raw = p.slice(0, bang).trim()
    const name = raw.startsWith("'") && raw.endsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw
    const boxes = bang > 0 ? boxesOf(p.slice(bang + 1)) : null
    if (!boxes || !name || /\[/.test(name) || (sheet !== undefined && name !== sheet)) return undefined
    sheet = name
    refs.push(...boxes.map(boxRef))
  }
  return sheet !== undefined && refs.length ? { sheet, ref: refs.join(',') } : undefined
}

/**
 * Put the charts found on worksheet `host` onto its sheet. `find` gives the sheet a name
 * became and how many rows its data moved up (a dataset has no header row). Returns what
 * to say about each.
 */
export function placeCharts(host: CanvasSheet, found: FoundChart[], find: (name: string) => { id: string; up: number; hid?: HiddenCells; sheet?: Sheet } | undefined): Array<{ title: string; lost: string[]; gone: boolean }> {
  const said: Array<{ title: string; lost: string[]; gone: boolean }> = []
  found.forEach((f, n) => {
    const lost = [...f.lost]
    let on: string | undefined, src: Sheet | undefined, hides = false
    const at = (ref: string | undefined): string | undefined => {
      const c = cellsOf(ref), s = c && find(c.sheet)
      if (!c || !s || (on !== undefined && s.id !== on)) return undefined
      const own = boxesOf(c.ref)!, boxes = own.map((b) => ({ ...b, top: Math.max(b.bottom > b.top + 100_000 ? 0 : -1, b.top - s.up), bottom: b.bottom - s.up }))
      if (boxes.some((b) => b.top < 0)) return undefined
      on = s.id; src = s.sheet
      if (s.hid && own.some((b) => s.hid!.rows.some((r) => r >= b.top && r <= b.bottom) || s.hid!.cols.some(([x, y]) => x <= b.right && y >= b.left))) hides = true
      return boxes.map(boxRef).join(',')
    }
    const series: SeriesRef[] = [], colors: Record<string, string> = {}
    let cats: string | undefined, dropped = 0
    f.series.forEach((s, i) => {
      const values = at(s.values)
      if (!values) { dropped++; return }
      const name = at(s.name), id = `s${i + 1}`
      series.push({ id, values, ...(name ? { name } : s.text !== undefined ? { text: s.text } : {}) })
      cats ??= at(s.cats)
      if (s.color) colors[id] = s.color
    })
    const title = f.look.title || series[0]?.text || t('Chart {n}', { n: n + 1 })
    if (!series.length) { said.push({ title, lost: [t('its numbers are not in cells of this workbook')], gone: true }); return }
    if (dropped) lost.push(t('{n} of its series are not cells of this workbook and are left out', { n: dropped }))
    const data: CellsData = { ...(on && on !== host.id ? { on } : {}), ...(cats ? { cats } : {}), series }
    if (hides && f.visibleOnly) lost.push(t('it draws cells that are hidden in Excel'))
    const look = { ...f.look, ...(Object.keys(colors).length ? { colors } : {}), z: n + 1 } as ChartLook
    const cols = src?.kind === 'table' ? asColumns(src as TableSheet, data, look) : null
    const p = putChart(host.id, `x${n + 1}`, { look: cols?.look ?? look, data: cols?.data ?? data, at: anchored(host, f) })
    if (p.op === 'setSheetProps') Object.assign(host, p.props)
    if (lost.length) said.push({ title, lost, gone: false })
  })
  return said
}

/** Over the same cells as in Excel, whose columns are narrower. */
function anchored(s: CanvasSheet, f: FoundChart): ChartAt {
  const a = f.anchor
  const high = heightsOf(s), cw = (c: number): number => colPx(s, c), rh = (r: number): number => rowPx(high, r)
  const wide = (c: number, dx: number): number => (s.cols?.[colToLetters(c)] ? dx : dx * COL_W / XL_COL_W)
  const [r, c, dy, dx0] = a.from ?? [0, 0, 0, 0], dx = wide(c, dx0)
  let [w, h] = a.ext ?? [DEFAULT_SIZE.w, DEFAULT_SIZE.h]
  if (a.to) {
    w = wide(a.to[1], a.to[3]) - dx; h = a.to[2] - dy
    for (let i = c; i < Math.min(a.to[1], c + 200); i++) w += cw(i)
    for (let i = r; i < Math.min(a.to[0], r + 500); i++) h += rh(i)
  }
  if (f.part) { // in a group: its own place in the group's box
    const [px, py, pw, ph] = f.part.map((v) => Math.max(0, Math.min(1, v)))
    let r1 = r, c1 = c, x = dx + px * w, y = dy + py * h
    while (x >= cw(c1) && c1 < 16383) x -= cw(c1++)
    while (y >= rh(r1) && r1 < 1048575) y -= rh(r1++)
    return { r: r1, c: c1, dx: Math.round(x), dy: Math.round(y), w: Math.round(Math.max(120, pw * w)), h: Math.round(Math.max(80, ph * h)) }
  }
  return { r, c, dx: Math.round(Math.min(dx, cw(c))), dy: Math.round(Math.min(dy, rh(r))), w: Math.round(Math.max(120, Math.min(4000, w))), h: Math.round(Math.max(80, Math.min(4000, h))) }
}

// --- out -----------------------------------------------------------------------

/** Numbers beyond this many are left for the program that opens the file to read. */
const CACHE_MAX = 20_000

export interface ChartParts { drawing: string; charts: string[]; fixed: string[]; dead: string[] }

/**
 * The drawing and chart parts of a sheet, or null when it has no chart. `doc` is the
 * workbook as it is (tables placed on the sheet are cells in the file, at the same
 * place); `nameOf` gives the name a sheet has in the file and how many rows it moves
 * down there (a dataset gains its header).
 */
export function chartParts(doc: DashDoc, sheet: CanvasSheet, nameOf: (id: string) => { name: string; down: number } | undefined): ChartParts | null {
  const list = chartsOn(sheet)
  if (!list.length) return null
  const read = workbookReader(doc, null), fixed: string[] = [], dead: string[] = []
  const charts: string[] = [], anchors: string[] = []
  const high = heightsOf(sheet)
  for (const ch of list) {
    const xml = chartXml(doc, sheet, ch, nameOf, read, fixed, dead)
    if (!xml) { dead.push(ch.look.title || t('Chart {n}', { n: list.indexOf(ch) + 1 })); continue }
    charts.push(xml)
    const n = charts.length, e = (px: number): number => Math.round(px * EMU)
    // By the cells it covers, not its size: Excel's own columns are narrower, and charts
    // that stood side by side would lie on top of each other.
    const point = (tag: string, r: number, c: number, dy: number, dx: number): string => `<xdr:${tag}><xdr:col>${c}</xdr:col><xdr:colOff>${e(dx)}</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>${e(dy)}</xdr:rowOff></xdr:${tag}>`
    const part = (v: number, i: number, col: boolean): number => (col ? sheet.cols?.[colToLetters(i)] ? v : v * XL_COL_W / COL_W : v)
    let c1 = ch.at.c, x = ch.at.dx + ch.at.w, r1 = ch.at.r, y = ch.at.dy + ch.at.h
    while (x > colPx(sheet, c1) && c1 < 16383) x -= colPx(sheet, c1++)
    while (y > rowPx(high, r1) && r1 < 1048575) y -= rowPx(high, r1++)
    anchors.push(`<xdr:twoCellAnchor editAs="oneCell">${point('from', ch.at.r, ch.at.c, ch.at.dy, part(ch.at.dx, ch.at.c, true))}${point('to', r1, c1, y, part(x, c1, true))}` +
      `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n + 1}" name="Chart ${n}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
      '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
      `<a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="rId${n}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`)
  }
  if (!charts.length && !dead.length) return null
  return { drawing: `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}" xmlns:r="${R}">${anchors.join('')}</xdr:wsDr>`, charts, fixed, dead }
}

interface OutSeries { n: number; id: string; name: string; tx: string; cat: string; val: string }

function chartXml(doc: DashDoc, sheet: CanvasSheet, ch: SheetChart, nameOf: (id: string) => { name: string; down: number } | undefined, read: ReturnType<typeof workbookReader>, fixed: string[], dead: string[]): string | null {
  const type = chartTypeOf(ch.look) ?? 'bar', scatter = type === 'scatter'
  const lit = (list: Array<string | number | null>, num: boolean, tag: 'Lit' | 'Cache'): string =>
    `<c:${num ? 'num' : 'str'}${tag}>${num ? '<c:formatCode>General</c:formatCode>' : ''}<c:ptCount val="${list.length}"/>` +
    list.map((v, i) => (v === null || v === '' ? '' : `<c:pt idx="${i}"><c:v>${escapeXml(String(v))}</c:v></c:pt>`)).join('') + `</c:${num ? 'num' : 'str'}${tag}>`
  const out: OutSeries[] = []
  let lost = false
  let bind: ChartBinding
  if (isTableData(ch.data)) {
    const id = ch.data.table, tb = doc.sheets.find((x): x is TableSheet => x.id === id && x.kind === 'table')
    if (!tb || !Array.isArray(ch.look.series)) return null
    bind = ch.look as ChartBinding
    const comp = seenColumns(doc, tb), p = placementOf(tb)
    const option = optionFor(tb, { ...bind, allowLine: true, kind: 'bar', variant: undefined, series: bind.series.filter((x) => tb.columns.some((q) => q.id === x)) }, comp)
    const cats = (option.xAxis as { data: string[] }).data, rows = tb.rids.reduce((n, [, k]) => n + k, 0)
    // summed by its labels, or a table that is not on this sheet: the numbers themselves
    // its cells in the file: where it is placed, or on a sheet of its own under its names
    const own = nameOf(tb.id), at = p?.on === sheet.id ? { name: nameOf(sheet.id)?.name ?? sheet.name, r: p.r, c: p.c } : own ? { name: own.name, r: 0, c: 0 } : null
    const live = !!at && rows > 0 && !tb.columns.some((x) => x.hidden) && (bind.aggregate === 'none' || new Set(cats).size === rows)
    const col = (cid: string): string => { const c = at!.c + tb.columns.findIndex((x) => x.id === cid); return absolute(at!.name, boxRef({ top: at!.r + 1, bottom: at!.r + rows, left: c, right: c })) }
    ;(option.series as Array<{ name: string; data: Array<number | null> }>).forEach((s, i) => {
      const cid = bind.series.filter((x) => tb.columns.some((q) => q.id === x))[i]
      out.push({
        n: s.data.length, id: cid, name: s.name, tx: `<c:v>${escapeXml(s.name)}</c:v>`,
        cat: live ? `<c:strRef><c:f>${escapeXml(col(bind.x))}</c:f>${lit(cats, false, 'Cache')}</c:strRef>` : lit(cats, false, 'Lit'),
        val: live ? `<c:numRef><c:f>${escapeXml(col(cid))}</c:f>${lit(s.data, true, 'Cache')}</c:numRef>` : lit(s.data, true, 'Lit'),
      })
    })
    if (!live) fixed.push(bind.title || out[0]?.name || '')
  } else {
    const data = ch.data, on = data.on ?? sheet.id, src = read(on), to = nameOf(on)
    if (!src || !to) return null
    // (a whole column of a dataset is one row down in Excel, and must not end below its last)
    const f = (ref: string): string | null => { const b = boxesOf(ref)?.filter((x) => x.top + to.down <= LAST_ROW); return b?.length ? b.map((x) => absolute(to.name, boxRef({ ...x, top: x.top + to.down, bottom: Math.min(LAST_ROW, x.bottom + to.down) }))).join(',') : null }
    const cells = (ref: string): unknown[] => { const l: unknown[] = []; for (const b of boxesOf(ref) ?? []) for (let r = b.top; r <= b.bottom; r++) for (let c = b.left; c <= b.right; c++) { if (l.length > CACHE_MAX) return []; l.push(src.rd.value(r, c)) } return l }
    const paren = (s: string): string => escapeXml(s.includes(',') ? `(${s})` : s)
    let cat = ''
    if (data.cats) {
      const c = f(data.cats), v = cells(data.cats)
      if (c) {
        const nums = v.length > 0 && v.every((x) => typeof x === 'number' || x === null || x === undefined || x === '')
        const cache = v.length ? lit(v.map((x) => (nums ? (typeof x === 'number' ? x : null) : x == null ? '' : String(x))), nums, 'Cache') : ''
        const box = boxesOf(data.cats)!, wide = box[0].right > box[0].left && box[0].bottom > box[0].top
        if (wide && !scatter) { // Region and City: Excel's own kind of label, the inner one first
          const at = boxesOf(data.series[0]?.values)?.[0], upright = !at || at.bottom - at.top >= at.right - at.left
          const w = (upright ? box[0].right - box[0].left : box[0].bottom - box[0].top) + 1, n = v.length / w
          if (!upright && box.length > 1) v.length = 0 // (each block is a grid of its own: Excel reads the cells)
          cat = `<c:multiLvlStrRef><c:f>${paren(c)}</c:f>${v.length ? `<c:multiLvlStrCache><c:ptCount val="${n}"/>${Array.from({ length: w }, (_, k) => `<c:lvl>${Array.from({ length: n }, (_, i) => { const x = v[upright ? i * w + (w - 1 - k) : (w - 1 - k) * n + i]; return x === null || x === undefined || x === '' ? '' : `<c:pt idx="${i}"><c:v>${escapeXml(String(x))}</c:v></c:pt>` }).join('')}</c:lvl>`).join('')}</c:multiLvlStrCache>` : ''}</c:multiLvlStrRef>`
        } else cat = nums ? `<c:numRef><c:f>${paren(c)}</c:f>${cache}</c:numRef>` : `<c:strRef><c:f>${paren(c)}</c:f>${cache}</c:strRef>`
      }
    }
    for (const s of data.series) {
      const v = f(s.values)
      if (!v) { lost = true; continue }
      const nf = s.name ? f(s.name) : null, at = s.name ? boxesOf(s.name)?.[0] : null, cached = at ? src.rd.value(at.top, at.left) : undefined
      const name = s.text ?? (cached == null ? '' : String(cached)), nums = cells(s.values)
      out.push({
        n: nums.length, id: s.id, name, tx: nf ? `<c:strRef><c:f>${escapeXml(nf)}</c:f>${lit([name], false, 'Cache')}</c:strRef>` : s.text !== undefined ? `<c:v>${escapeXml(s.text)}</c:v>` : '',
        cat, val: `<c:numRef><c:f>${paren(v)}</c:f>${nums.length ? lit(nums.map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)), true, 'Cache') : ''}</c:numRef>`,
      })
    }
    bind = { ...ch.look, x: 'x', series: data.series.map((s) => s.id) } as ChartBinding
  }
  if (!out.length) return null
  if (lost) dead.push(ch.look.title || out[0].name || t('Chart {n}', { n: 1 }))
  const PALETTE = ['#F7A600', '#5B8DEF', '#2FB47C', '#E1616C', '#8B6FD3', '#3FA9B8']
  const color = (id: string): string => (safeColor(bind.colors?.[id]) ?? PALETTE[bind.series.indexOf(id) % PALETTE.length])
  const hex = (id: string): string => { const m = /^#([0-9a-f]{6})$/i.exec(color(id)); return m ? m[1].toUpperCase() : 'F7A600' }
  const xl = ((ch.look as { xl?: Record<string, string> }).xl ?? {}) as Record<string, unknown>
  const grouping = xl.grouping === 'stacked' || xl.grouping === 'percentStacked' ? xl.grouping : undefined
  const ser = (s: OutSeries, plot: ChartType): string => {
    const i = out.indexOf(s), solid = `<a:solidFill><a:srgbClr val="${hex(s.id)}"/></a:solidFill>`
    const look = plot === 'pie' || plot === 'donut' ? '' : plot === 'line' ? `<c:spPr><a:ln w="28575" cap="rnd">${solid}<a:round/></a:ln></c:spPr>`
      : plot === 'scatter' ? '<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>' : `<c:spPr>${solid}</c:spPr>`
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${s.tx ? `<c:tx>${s.tx}</c:tx>` : ''}${look}` +
      (plot === 'pie' || plot === 'donut' ? Array.from({ length: Math.min(s.n, 200) }, (_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${PALETTE[k % PALETTE.length].slice(1)}"/></a:solidFill></c:spPr></c:dPt>`).join('')
        : plot === 'bar' ? '<c:invertIfNegative val="0"/>' : plot === 'scatter' ? `<c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr>${solid}</c:spPr></c:marker>` : '') +
      (plot === 'scatter' ? `${s.cat ? `<c:xVal>${s.cat}</c:xVal>` : ''}<c:yVal>${s.val}</c:yVal><c:smooth val="0"/>` : `${s.cat ? `<c:cat>${s.cat}</c:cat>` : ''}<c:val>${s.val}</c:val>${plot === 'line' ? '<c:smooth val="0"/>' : ''}`) + '</c:ser>'
  }
  const group = (list: OutSeries[], plot: ChartType, ax: [number, number]): string => {
    if (!list.length) return ''
    const body = list.map((s) => ser(s, plot)).join(''), axes = `<c:axId val="${ax[0]}"/><c:axId val="${ax[1]}"/>`
    switch (plot) {
      case 'pie': return `<c:pieChart><c:varyColors val="1"/>${body}<c:firstSliceAng val="0"/></c:pieChart>`
      case 'donut': return `<c:doughnutChart><c:varyColors val="1"/>${body}<c:firstSliceAng val="0"/><c:holeSize val="75"/></c:doughnutChart>`
      case 'line': return `<c:lineChart><c:grouping val="${grouping ?? 'standard'}"/><c:varyColors val="0"/>${body}<c:marker val="1"/>${axes}</c:lineChart>`
      case 'area': return `<c:areaChart><c:grouping val="${grouping ?? 'standard'}"/><c:varyColors val="0"/>${body}${axes}</c:areaChart>`
      case 'scatter': return `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${body}${axes}</c:scatterChart>`
      default: return `<c:barChart><c:barDir val="${xl.dir === 'bar' && type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${type === 'bar' && grouping ? grouping : 'clustered'}"/><c:varyColors val="0"/>${body}<c:gapWidth val="80"/>${type === 'bar' && grouping ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`
    }
  }
  const sideways = type === 'bar' && xl.dir === 'bar'
  const axis = (id: number, cross: number, cat: boolean, pos: string, second = false): string =>
    `<c:${cat && !scatter ? 'catAx' : 'valAx'}><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${second && cat ? 1 : 0}"/><c:axPos val="${pos}"/>` +
    `${!cat && !second ? '<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>' : ''}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:crossAx val="${cross}"/><c:crosses val="${second && !cat ? 'max' : 'autoZero'}"/></c:${cat && !scatter ? 'catAx' : 'valAx'}>`
  let plot = ''
  if (type === 'pie' || type === 'donut') plot = group(out, type, [0, 0])
  else {
    const right = out.filter((s) => onSecondary(bind, s.id)), left = out.filter((s) => !right.includes(s)), two = right.length > 0 && left.length > 0
    const parts = (l: OutSeries[], ax: [number, number]): string => (type === 'combo'
      ? group(l.filter((s) => seriesTypeOf(bind, s.id) === 'bar'), 'bar', ax) + group(l.filter((s) => seriesTypeOf(bind, s.id) === 'line'), 'line', ax) : group(l, type, ax))
    plot = parts(two ? left : out, [101, 102]) + (two ? parts(right, [103, 104]) : '') +
      axis(101, 102, true, sideways ? 'l' : 'b') + axis(102, 101, false, sideways ? 'b' : 'l') + (two ? axis(103, 104, true, 'b', true) + axis(104, 103, false, 'r', true) : '')
  }
  const title = ch.look.title, legend = ch.look.legend ?? (out.length > 1 || type === 'pie' || type === 'donut')
  return `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${R}"><c:roundedCorners val="0"/><c:chart>` +
    (title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="1300" b="1"/><a:t>${escapeXml(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '') +
    `<c:autoTitleDeleted val="${title === '' ? 1 : 0}"/><c:plotArea><c:layout/>${plot}</c:plotArea>` +
    (legend ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : '') +
    '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>'
}

/** `Sheet1!$B$2:$B$9` */
function absolute(sheet: string, ref: string): string {
  return `'${sheet.replace(/'/g, "''")}'!${ref.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`
}
