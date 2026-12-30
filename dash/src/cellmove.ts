// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CELLS THAT ARE CUT AND PASTED TAKE THEIR REFERENCES ALONG, as in Excel: whatever points at a cell that moved points at its new place.
//
// A formula that moves says the same cells as before, except those that moved with it. Everywhere else (every sheet, corrections in a
// dataset, names, checks on input, charts, the print area, the fixed cells of a conditional format) a reference to a moved cell follows
// it, with or without `$`. A range follows when all of it moved. Of one that moved in part, an edge that moved as a whole, straight
// along, takes its end of the range with it; else it stays. A reference to a cell that was written over is `#REF!`, never another
// cell's value without a word.
//
// addresses.ts has the same for rows and columns that are put in or taken out; there a place is a line, here it is a cell.

import { formatRef, formatSpan, mapRefs, qualify, REF_ERR, type RefUnit } from './a1.ts'
import { mapCell, mapName, sheetNames, type Reader, type SheetNames } from './addresses.ts'
import { boxesOf, boxText, CELL_RULE, without, type Box } from './cellrules.ts'
import type { CanvasCell, CellOverride, DashDoc, DefinedName, RangeValidation } from './model.ts'
import { fromRel, toRel } from './relform.ts'
import { whatGoesBack, type Patch } from './store.ts'

/** lines `lo` to `hi` (0-based) that begin at `to` now */
export type Run = [lo: number, hi: number, to: number]
/** `whole`: only what went as a whole follows, and no end of a range alone (a move that is taken back: what it had changed is known) */
export interface Move { from: string; to: string; rows: Run[]; cols: Run[]; whole?: true }

/** where lines lo to hi are now, if all of them moved together */
const place = (runs: readonly Run[], lo: number, hi: number): [number, number] | null => { const r = runs.find((x) => x[0] <= lo && x[1] >= hi); return r ? [lo + r[2] - r[0], hi + r[2] - r[0]] : null }
/** is all of lo to hi where something was put? */
const covered = (runs: readonly Run[], lo: number, hi: number): boolean => { for (const [a, b, to] of [...runs].sort((x, y) => x[2] - y[2])) if (to <= lo && to + b - a >= lo) { lo = to + b - a + 1; if (lo > hi) return true } return false }
/** …when lines are put in at `at`, or taken out (`count` < 0), between the cut and the paste */
export function shiftRuns(runs: readonly Run[], at: number, count: number, last: number): Run[] {
  return runs.flatMap(([lo, hi, to]): Run[] => {
    const cut = count < 0 ? at - count : at, out: Run[] = []
    if (lo < at) out.push([lo, Math.min(hi, at - 1), to])
    if (hi >= cut) { const a = Math.max(lo, cut), b = Math.min(hi + count, last); if (a + count <= b) out.push([a + count, b, to + a - lo]) }
    return out
  })
}

/** One reference. `self`: the sheet of the formula, `now`: the one it is on after the move. */
function unit(m: Move, names: SheetNames, u: RefUnit, self: string, now: string, dead: boolean): string {
  const on = u.sheet === undefined ? self : names.id(u.sheet)
  if (!on) return u.text
  const to = u.to ?? u.from
  let r: [number, number] = [Math.min(u.from.row, to.row), Math.max(u.from.row, to.row)], c: [number, number] = [Math.min(u.from.col, to.col), Math.max(u.from.col, to.col)], at = on, went = false
  if (on === m.from) {
    const R = place(m.rows, ...r), C = place(m.cols, ...c)
    if (R && C) { r = R; c = C; at = m.to; went = true } else if (u.to && !u.whole && m.from === m.to && !m.whole) {
      const edge = (runs: readonly Run[], x: [number, number]): [number, number] | null => {
        const a = place(runs, x[0], x[0]), b = place(runs, x[1], x[1])
        if (!a === !b) return null
        const n: [number, number] = a ? [a[0], x[1]] : [x[0], b![0]]
        return n[0] <= n[1] ? n : null
      }
      const down = C && C[0] === c[0] ? edge(m.rows, r) : null, across = R && R[0] === r[0] ? edge(m.cols, c) : null
      if (down) { r = down; went = true } else if (across) { c = across; went = true }
    }
  }
  if (!went && dead && on === m.to && covered(m.rows, ...r) && covered(m.cols, ...c)) return REF_ERR
  const name = at === on ? (u.sheet !== undefined ? u.sheet : self === now ? undefined : names.name(on)) : u.sheet === undefined && at === now ? undefined : names.name(at)
  if (!went && name === u.sheet) return u.text
  const back = [u.from.row > to.row, u.from.col > to.col]
  const a = { ...u.from, row: r[back[0] ? 1 : 0], col: c[back[1] ? 1 : 0] }
  return qualify(name, u.to ? formatSpan(a, { ...u.to, row: r[back[0] ? 0 : 1], col: c[back[1] ? 0 : 1] }, u.whole) : formatRef(a), u.to?.twice)
}

/** A formula of sheet `self` that is on sheet `now` after the move. `dead`: what names a cell that was written over is `#REF!`. */
export function movedText(m: Move, names: SheetNames, src: string, self: string, now = self, dead = true): string {
  if (self !== m.from && self !== m.to && src.indexOf('!') < 0) return src
  return mapRefs(src, (u) => unit(m, names, u, self, now, dead))
}

/** the cells that are pasted, with the formulas that they had where they were cut */
export function movedCells(doc: DashDoc, m: Move, cells: Record<string, CanvasCell | null>): Record<string, CanvasCell | null> {
  const names = sheetNames(doc.sheets)
  return Object.fromEntries(Object.entries(cells).map(([k, c]) => [k, typeof c?.f === 'string' ? { ...c, f: movedText(m, names, c.f, m.from, m.to) } : c]))
}

/** Does anything in the workbook count with these cells (0-based runs)? Asked once they are empty. */
export function pointedAt(doc: DashDoc, from: string, rows: Run[], cols: Run[]): boolean {
  return planMove(doc, { from, to: '', rows, cols }).some((p) => p.op !== 'setSheetProps' || Object.keys(p.props).some((k) => k.startsWith('chartData:')))
}
/**
 * A CUT IN ONE WINDOW AND THE PASTE IN ANOTHER. The other has the text only: it is a copy there and a deletion here, and nothing follows.
 * So the window that cuts leaves a note for the others in this browser, when something counted with the cells: a number made from the
 * text, never the text. The one that pastes the same text says it, once.
 */
const NOTE = 'bento-dash-cut'
const mark = (text: string): string => { let h = 5381; const t = text.replace(/\r/g, '').trimEnd(); for (let i = 0; i < t.length; i++) h = (Math.imul(h, 33) ^ t.charCodeAt(i)) >>> 0; return `${t.length}.${h}` }
export function noteCut(text: string | null): void { try { if (text === null) localStorage.removeItem(NOTE); else localStorage.setItem(NOTE, mark(text)) } catch { /* no storage: nothing is said */ } }
export function cutElsewhere(text: string): boolean { try { const is = localStorage.getItem(NOTE) === mark(text); if (is) localStorage.removeItem(NOTE); return is } catch { return false } }

type Rec = Record<string, unknown>
const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * What else in the workbook has to change when these cells move, besides the cells themselves (grid.ts writes those). `also`: patches that
 * go with it and change properties of sheets too; a value that both are about is changed there.
 */
export function planMove(doc: DashDoc, m: Move, also: Patch[] = [], dead = true): Patch[] {
  const names = sheetNames(doc.sheets), out: Patch[] = [], onto = m.cols.map((c) => m.rows.map((r): Box => ({ top: r[2], bottom: r[2] + r[1] - r[0], left: c[2], right: c[2] + c[1] - c[0] }))).flat()
  const gone = m.cols.map((c) => m.rows.map((r): Box => ({ top: r[0], bottom: r[1], left: c[0], right: c[1] }))).flat(), hit = (l: Box[], row: number, col: number): boolean => l.some((b) => row >= b.top && row <= b.bottom && col >= b.left && col <= b.right)
  const reader = { lost: 0, text: (s: string, self: string) => (self || s.indexOf('!') >= 0 ? movedText(m, names, s, self, self, dead) : s) } as unknown as Reader // (`mapCell` and `mapName` ask for no more)
  const props = new Map<string, Rec>()
  const put = (sheet: string, key: string, v: unknown): void => {
    const p = also.find((x) => x.op === 'setSheetProps' && x.sheet === sheet && key in x.props) as Extract<Patch, { op: 'setSheetProps' }> | undefined
    if (p) p.props = { ...p.props, [key]: v }; else (props.get(sheet) ?? props.set(sheet, {}).get(sheet)!)[key] = v
  }
  for (const s of doc.sheets) {
    const rec = s as unknown as Rec, cells = (s as { cells?: Record<string, CanvasCell> }).cells
    if (cells) {
      const next: Record<string, CanvasCell> = {}
      for (const k in cells) {
        const cell = cells[k]
        if (!cell || typeof cell !== 'object') continue
        const to = mapCell(cell, s.id, reader)
        if (to === cell) continue
        if (s.id === m.to) { const at = boxesOf(k)[0]; if (at && hit(onto, at.top, at.left)) continue }
        next[k] = to
      }
      const keys = Object.keys(next)
      if (keys.length) out.push(s.kind === 'canvas' ? { op: 'setCanvasCells', sheet: s.id, cells: next, along: true, whole: true } : { op: 'setOverrides', sheet: s.id, keys, v: Object.values(next) as CellOverride[], along: true, whole: true })
    }
    for (const c of (s as { columns?: Array<{ id: string; formula?: string }> }).columns ?? []) {
      const f = typeof c.formula === 'string' ? movedText(m, names, c.formula, s.id, s.id, dead) : undefined
      if (f !== undefined && f !== c.formula) out.push({ op: 'setColumn', sheet: s.id, col: c.id, patch: { formula: f }, along: true })
    }
    for (const k of Object.keys(rec)) {
      const v = also.reduce<unknown>((x, p) => (p.op === 'setSheetProps' && p.sheet === s.id && k in p.props ? p.props[k] : x), rec[k])
      if (!isObj(v)) continue
      if (m.whole && (k.startsWith('chartData:') || k === 'pageSetup')) continue // (an area, whatever is in it: nothing tells one from before the move)
      if (k.startsWith('chartData:')) {
        const to = chart(m, names, s.id, v)
        if (!same(to, v)) put(s.id, k, to)
      } else if (k === 'pageSetup' && m.from === m.to && s.id === m.from) {
        // (what is printed is an area, whatever is written over in it)
        const to = { ...v }
        for (const f of ['printArea', 'titleRows', 'titleCols']) if (typeof v[f] === 'string') to[f] = movedText(m, names, v[f], s.id, s.id, false)
        if (!same(to, v)) put(s.id, k, to)
      } else if (k.startsWith(CELL_RULE) && isObj(v.rule) && typeof v.rule.f === 'string') {
        // the cells that a rule names with both `$`: the others are a distance from the cell that asks (relform.ts)
        const f = mapRefs(v.rule.f, (u) => { const [a, b] = [u.from, u.to ?? u.from], text = (u.whole === 'col' || (a.absRow && b.absRow)) && (u.whole === 'row' || (a.absCol && b.absCol)) ? unit(m, names, u, s.id, s.id, dead) : u.text; return text !== REF_ERR && text.includes('!') ? u.text : text })
        if (f !== v.rule.f) put(s.id, k, { ...v, rule: { ...v.rule, f } })
      }
    }
  }
  checks(doc, m, names, gone, onto, put)
  for (const [sheet, p] of props) { const none = Array.isArray(p.validations) && !p.validations.length; if (none) delete p.validations; out.push({ op: 'setSheetProps', sheet, props: p, ...(none ? { drop: ['validations'] } : {}), along: true }) }
  if (doc.names) {
    let next: Record<string, DefinedName> | null = null
    for (const [k, d] of Object.entries(doc.names)) { const to = mapName(d, reader); if (to !== d) (next ??= { ...doc.names })[k] = to }
    if (next) out.push({ op: 'setDocProps', props: { names: next }, along: true })
  }
  return out
}

/** Undoing a move puts back what it changed (`step`). What has come to point at the cells since, whoever wrote it, goes back with them. */
function alsoBack(doc: DashDoc, m: Move, step: readonly Patch[]): Patch[] {
  const put = new Set(step.flatMap((p) => (p.op === 'setCanvasCells' ? Object.keys(p.cells).map((k) => `${p.sheet} ${k}`) : p.op === 'setOverrides' ? p.keys.map((k) => `${p.sheet} ${k}`) : p.op === 'setSheetProps' ? [...Object.keys(p.props), ...(p.drop ?? [])].map((k) => `${p.sheet} ${k}`) : p.op === 'setColumn' ? [`${p.sheet} ${p.col}`] : p.op === 'setDocProps' ? Object.keys(p.props) : [])))
  const less = <T,>(sheet: string, l: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(l).filter(([k]) => !put.has(`${sheet} ${k}`)))
  return planMove(doc, { ...m, whole: true }, [], false).flatMap((p): Patch[] => {
    if (p.op === 'setCanvasCells') { const cells = less(p.sheet, p.cells); return Object.keys(cells).length ? [{ ...p, cells }] : [] }
    if (p.op === 'setOverrides') { const l = Object.entries(less(p.sheet, Object.fromEntries(p.keys.map((k, i) => [k, p.v[i]])))); return l.length ? [{ ...p, keys: l.map(([k]) => k), v: l.map(([, v]) => v) }] : [] }
    if (p.op === 'setSheetProps') { const props = less(p.sheet, p.props), drop = (p.drop ?? []).filter((k) => !put.has(`${p.sheet} ${k}`)), { drop: _d, ...rest } = p; return Object.keys(props).length || drop.length ? [{ ...rest, props, ...(drop.length ? { drop } : {}) }] : [] }
    return p.op === 'setColumn' ? (put.has(`${p.sheet} ${p.col}`) ? [] : [p]) : p.op === 'setDocProps' ? (put.has('names') ? [] : [p]) : []
  })
}

/** What a chart is drawn from. It names one sheet for all of it (`on`): so to another sheet it goes when everything does. */
function chart(m: Move, names: SheetNames, sheet: string, v: Rec): Rec {
  if (!Array.isArray(v.series)) return v
  const on = typeof v.on === 'string' ? v.on : sheet
  if (on !== m.from) return v
  let stay = 0
  const ref = (x: unknown): unknown => { if (typeof x !== 'string') return x; const t = movedText(m, names, x, on, m.to, false); if (m.to !== on && t.includes('!')) stay++; return t }
  const to = { ...v, ...(typeof v.cats === 'string' ? { cats: ref(v.cats) } : {}), series: v.series.map((s) => (isObj(s) ? { ...s, ...(s.values === undefined ? {} : { values: ref(s.values) }), ...(s.name === undefined ? {} : { name: ref(s.name) }) } : s)) } as Rec
  if (stay) return v
  if (m.to !== on) { if (m.to === sheet) delete to.on; else to.on = m.to }
  return to
}

/** The checks on input: the cells that moved take theirs along, those that were written over have none of their own any more. */
function checks(doc: DashDoc, m: Move, names: SheetNames, gone: Box[], onto: Box[], put: (sheet: string, key: string, v: unknown) => void): void {
  const had = (id: string): unknown => (doc.sheets.find((s) => s.id === id) as { validations?: unknown } | undefined)?.validations
  const come: RangeValidation[] = [], now = new Map<string, unknown[]>()
  for (const s of doc.sheets) {
    const l = had(s.id)
    if (!Array.isArray(l) && s.id !== m.to) continue
    const next = (Array.isArray(l) ? l : []).flatMap((e: unknown): unknown[] => {
      if (!isObj(e) || !isObj(e.rule)) return [e]
      const f = e.rule.formula, box = typeof e.ref === 'string' ? boxesOf(e.ref)[0] : undefined
      if (!box) return [e]
      const form = typeof f === 'string' ? toRel(f, { row: box.top, col: box.left }) : null
      const one = (b: Box, now: string, go = b): unknown => ({ ...e, ref: boxText(go), ...(typeof f === 'string' ? { rule: { ...e.rule as Rec, formula: movedText(m, names, form ? fromRel(form, { row: b.top, col: b.left }) : f, s.id, now) } } : {}) })
      let rest = [box]
      if (s.id === m.from) for (const g of gone) {
        const b = { top: Math.max(box.top, g.top), bottom: Math.min(box.bottom, g.bottom), left: Math.max(box.left, g.left), right: Math.min(box.right, g.right) }
        if (b.top > b.bottom || b.left > b.right) continue
        const r = place(m.rows, b.top, b.bottom)!, c = place(m.cols, b.left, b.right)!
        come.push(one(b, m.to, { top: r[0], bottom: r[1], left: c[0], right: c[1] }) as RangeValidation)
        rest = rest.flatMap((x) => without(x, g))
      }
      if (s.id === m.to) rest = rest.flatMap((x) => onto.reduce((l, o) => l.flatMap((y) => without(y, o)), [x]))
      return rest.length === 1 && same(rest[0], box) ? [typeof f === 'string' ? { ...e, rule: { ...e.rule, formula: movedText(m, names, f, s.id) } } : e] : rest.map((b) => one(b, s.id))
    })
    if (!same(next, l ?? [])) now.set(s.id, next)
  }
  if (come.length) { const l = now.get(m.to) ?? had(m.to); now.set(m.to, [...(Array.isArray(l) ? l : []), ...come]) }
  for (const [id, l] of now) put(id, 'validations', l)
}
whatGoesBack(alsoBack)
