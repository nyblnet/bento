// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A crash backup as edits. Design: docs/dash-collab.md §6.5a.
//
// A backup is a whole workbook. Put on screen as one, it reached nobody else, took
// back what they had done since, and could be lost from the file again. What this
// person did is the DIFFERENCE between the backup and the file it was made from, so
// that is made again as edits, in the name of a one-off copy that opened the file
// and did nothing else. They then go where all edits go.
//
// THEY ARE OLD EDITS. All have the one clock after the file's, and lose a tie to
// anybody (`restoreActor`): whatever was done to the same cell in the session since
// stays, whichever of the two arrives first. `overlaps` finds those, so that the person
// is told. Where one of them builds on another (a cell in a row they add), the NAME
// says which is later, not the clock: a later clock would beat somebody's first edit.

import { diffDocs } from '../docdiff.ts'
import type { DashDoc, Sheet, TableSheet } from '../model.ts'
import { Store, readCell, type Patch } from '../store.ts'
import { Lines, readLines } from './lines.ts'
import { DOC_NODE, DashSync, colNode, committableList, heard, rowNode, shNode, type Op, type SyncStateJSON } from './crdt.ts'
import { sameContent } from './origin.ts'

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** Of two writes with one clock the greater name wins. Sessions' names are random. */
const PRE = '000'
const restoreActor = (level: number, id: string): string => `${PRE}${level.toString(36).padStart(2, '0')}${id}`
const levelOf = (o: Op): number => parseInt(o.a.slice(PRE.length, PRE.length + 2), 36)
const LEVELS = 36 ** 2

const stateOf = (actor: string, state: SyncStateJSON | null): DashSync =>
  (state ? DashSync.fromJSON(actor, copy(state)) : new DashSync(actor))

/** What an op depends on having happened (`needs`), and what it settles (`does`). */
function touches(o: Op): { needs: string[]; does: string[] } {
  switch (o.op) {
    // (two spellings of one name are one name: crdt.ts foldNameCase)
    case 'set': return { needs: [o.n ?? DOC_NODE], does: [`${o.n ?? DOC_NODE} ${o.k.startsWith('names.') ? o.k.toLowerCase() : o.k}`] }
    case 'cell': return { needs: [shNode(o.sh), colNode(o.sh, o.col), ...o.rids.map((r) => rowNode(o.sh, r))], does: o.rids.map((r) => `${o.sh} ${o.col}:${r}`) }
    case 'ovr': {
      const at = o.keys.map((k) => [k.slice(0, k.indexOf(':')), Number(k.slice(k.indexOf(':') + 1))] as const)
      return { needs: [shNode(o.sh), ...at.flatMap(([c, r]) => [colNode(o.sh, c), rowNode(o.sh, r)])], does: o.keys.map((k) => `${o.sh} o${k}`) }
    }
    case 'cvc': case 'cvz': return { needs: [shNode(o.sh)], does: o.keys.map((k) => `${o.sh} ${o.op}${k}`) }
    case 'rins': return { needs: [shNode(o.sh), ...Object.keys(o.vals ?? {}).map((c) => colNode(o.sh, c))], does: o.rids.map((r) => rowNode(o.sh, r)) }
    case 'rdel': return { needs: [shNode(o.sh)], does: o.rids.map((r) => rowNode(o.sh, r)) }
    case 'lin': return { needs: [shNode(o.sh)], does: [o.id] }
    case 'hid': return { needs: [shNode(o.sh)], does: [...o.hide ?? [], ...o.show ?? []].map(([id]) => `${o.sh} hid${o.ax}${id}`) }
    case 'srt': return { needs: [shNode(o.sh)], does: [`${o.sh} srt`] }
    case 'lst': return { needs: [shNode(o.sh)], does: o.ids.map(([id]) => `${o.sh} ${o.ax}${id}`) }
    case 'ord': return { needs: [o.n], does: [`${o.n} ord`] }
    default: return { needs: o.n[0] === 'c' ? [shNode(o.n.split('\u001f')[1])] : [], does: [o.n, `${o.n} ord`] }
  }
}

/** the latest clock in the rows and columns of a document */
const rowsClock = (doc: DashDoc): number => {
  let l = new Lines()
  for (const s of doc.sheets) { const j = s.kind === 'canvas' && s.lines ? readLines(s.lines) : null; if (j) l = l.having(s.id, j) }
  return heard(l.clock)
}

/**
 * The edits that make `target` of `base`, all at `clock`, or null when edits cannot say
 * it. `after`: they take these back, and so come later than them and than nobody else's.
 */
export function mintDiff(base: DashDoc, state: SyncStateJSON | null, clock: number, target: DashDoc, after: Op[] = [], away: Record<string, Sheet> = {}): Op[] | null {
  // (a row that was put in comes back with the clock it had, and an edit is not older than what it brings)
  clock = Math.max(clock, rowsClock(target) + 1)
  const id = Math.random().toString(36).slice(2, 10), actor = `${PRE}${id}`
  const store = new Store(copy(base)), sync = stateOf(actor, state)
  sync.adopt(store.doc)
  // A sheet that was deleted, and that everybody has put away (`away`, crdt.ts `putAwaySheets`), is shown again as an undo of the delete does it, and then
  // changed where the target differs. Put in anew over a delete, it left copies with the columns in another order.
  const ops: Op[] = []
  for (const s of target.sheets) if (away[s.id]?.kind === s.kind && !store.doc.sheets.some((x) => x.id === s.id)) {
    const p = { op: 'setSheet', id: s.id, sheet: copy(away[s.id]), und: true } as Patch
    ops.push(...sync.local(store.doc, [p]))
    store.commit(p)
    ops.push(...sync.untie(store.doc))
    sync.settle(store.doc)
  }
  // rows and columns first, so that the rest is what was written in them
  ops.push(...sync.follow(store.doc, target))
  const patches = diffDocs(store.doc, target)
  if (!patches) return null
  const mint = (patches: Patch[]): boolean => {
    for (const p of patches) {
      const p1 = copy(p) as Patch
      // JSON has no undefined, which is how a column's property is taken away
      if (p.op === 'setColumn') (p1 as typeof p).patch = { ...p.patch }
      if (committableList(store.doc, [p1]).length !== 1) return false
      ops.push(...sync.local(store.doc, [p1]))
      store.commit(p1)
      ops.push(...sync.untie(store.doc))
      sync.settle(store.doc)
      if (sync.unsynced) return false
    }
    return true
  }
  if (!mint(patches)) return null
  const from = after.reduce((l, o) => Math.max(l, levelOf(o) + 1), 0)
  for (let again = false; ; again = true) {
    const level = new Map<string, number>(), seq = new Map<string, number>()
    for (const o of ops) {
      const { needs, does } = touches(o)
      needs.push(...(o.b ?? []))
      let l = 0
      for (const k of needs) l = Math.max(l, level.get(k) ?? 0)
      for (const k of does) l = Math.max(l, level.get(k) ?? 0)
      for (const k of does) level.set(k, l + 1)
      if (from + l >= LEVELS) return null
      o.l = clock
      o.a = restoreActor(from + l, id)
      o.s = (seq.get(o.a) ?? 0) + 1
      seq.set(o.a, o.s)
    }
    // Not trusted: made on a second copy of the file, as everybody else will make them.
    const doc = copy(base), check = stateOf('check', state)
    check.adopt(doc)
    const sent = copy(ops)
    check.apply(doc, sent)
    check.settle(doc)
    if (sameContent(doc, target)) return sent
    // (a row that was deleted comes back with what was last in it, also where the version has an empty cell: that is said, once)
    const left = again ? null : diffDocs(doc, target)
    if (!left?.length || !left.every((p) => p.op === 'setCells') || !mint(left)) return null
  }
}

/** A place in a workbook where the restored work is not what is on screen. */
export interface Overlap { where: string; yours?: string }

/** Each thing the patches change, by a name of its own. `all`: cells with nothing in them too. */
function places(patches: Patch[], from: DashDoc, to: DashDoc, all = false): Map<string, Overlap> {
  const out = new Map<string, Overlap>()
  const sheet = (id: string) => to.sheets.find((s) => s.id === id)
  const name = (id: string): string => sheet(id)?.name ?? id
  const said = (v: unknown): string | undefined => (v === null || v === undefined || v === '' ? undefined : String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 60))
  const row = (id: string): Map<number, number> => {
    const at = new Map<number, number>()
    for (const [a, n] of (sheet(id) as TableSheet | undefined)?.rids ?? []) for (let i = 0; i < n; i++) at.set(a + i, at.size)
    return at
  }
  const cell = (id: string, col: string, rid: number, at: Map<number, number>, v: unknown) => {
    const c = (sheet(id) as TableSheet | undefined)?.columns.find((x) => x.id === col)
    out.set(`${id} ${col}:${rid}`, { where: `${name(id)}!${c?.name ?? col} ${(at.get(rid) ?? 0) + 1}`, yours: said(v) })
  }
  for (const p of patches) {
    switch (p.op) {
      case 'setCanvasCells':
        for (const [k, c] of Object.entries(p.cells)) out.set(`${p.sheet} ${k}`, { where: `${name(p.sheet)}!${k}`, yours: said((c as { f?: unknown } | null)?.f ?? c?.v) })
        break
      case 'setCells': { const at = row(p.sheet); p.rids.forEach((r, i) => cell(p.sheet, p.col, r, at, p.v[i])); break }
      case 'insertRows': {
        for (const r of p.rids) out.set(`${p.sheet} +${r}`, { where: name(p.sheet) })
        break
      }
      case 'addColumn': {
        const d = (sheet(p.sheet) as TableSheet | undefined)?.data[p.column.id]
        out.set(`${p.sheet} +${p.column.id}`, { where: name(p.sheet) })
        const at = row(p.sheet)
        if (d) for (const [r, i] of at) if (all || said(readCell(d, i)) !== undefined) cell(p.sheet, p.column.id, r, at, readCell(d, i))
        break
      }
      case 'setOverrides': { const at = row(p.sheet); p.keys.forEach((k, i) => cell(p.sheet, k.slice(0, k.indexOf(':')), Number(k.slice(k.indexOf(':') + 1)), at, (p.v[i] as { v?: unknown } | null)?.v)); break }
      case 'deleteRows': for (const r of p.rids) out.set(`${p.sheet} -${r}`, { where: name(p.sheet) }); break
      case 'setTitle': out.set('title', { where: p.title }); break
      case 'reorderSheets': case 'reorderColumns': break // said by nothing on screen that is lost
      case 'setSheetProps': for (const k of [...Object.keys(p.props), ...(p.drop ?? [])]) out.set(`${p.sheet} .${k}`, { where: name(p.sheet) }); break
      case 'setDocProps': for (const k of [...Object.keys(p.props), ...(p.drop ?? [])]) out.set(`.${k}`, { where: to.title }); break
      case 'setColumn': {
        for (const k of Object.keys(p.patch)) out.set(`${p.sheet} ${p.col}.${k}`, { where: name(p.sheet) })
        const was = from.sheets.find((s) => s.id === p.sheet) as TableSheet | undefined, old = was?.data[p.col]
        if (!p.data || !old) break
        // a change of type rewrites the column: the cells it changed
        const at = row(p.sheet)
        let i = 0
        for (const [a, n] of was!.rids) for (let r = a; r < a + n; r++, i++) {
          const v = at.has(r) ? readCell(p.data, at.get(r)!) ?? null : null
          if (at.has(r) && v !== (readCell(old, i) ?? null)) cell(p.sheet, p.col, r, at, v)
        }
        break
      }
      case 'setMeasure': out.set(`measure ${p.name}`, { where: p.name }); break
      case 'setCanvasSizes':
        for (const k of [...Object.keys(p.cols ?? {}), ...Object.keys(p.rows ?? {})]) out.set(`${p.sheet} size ${k}`, { where: `${name(p.sheet)}!${k}` })
        break
      case 'removeColumn': out.set(`${p.sheet} -${p.col}`, { where: name(p.sheet) }); break
      case 'setSheet': {
        out.set(`sheet ${p.id}`, { where: name(p.id) })
        if (p.sheet?.kind === 'canvas') for (const [k, c] of Object.entries(p.sheet.cells ?? {})) out.set(`${p.id} ${k}`, { where: `${name(p.id)}!${k}`, yours: said((c as { f?: unknown }).f ?? c.v) })
        else if (p.sheet?.kind === 'table') {
          const at = row(p.id)
          for (const [c, d] of Object.entries(p.sheet.data)) for (const [r, i] of at) if (all || said(readCell(d, i)) !== undefined) cell(p.id, c, r, at, readCell(d, i))
        }
        break
      }
      case 'setComment': out.set(`${p.sheet} #${p.id}`, { where: name(p.sheet) }); break
      default: break
    }
  }
  return out
}

/** The same workbooks, each with every row and column that any of them has or took out. */
function aligned(docs: DashDoc[]): DashDoc[] {
  const out = docs.map(copy)
  return out.map((d) => {
    const s = new DashSync('look')
    s.adopt(d)
    for (const o of docs) s.learn(d, o)
    return d
  })
}

/** Where the restored work changed the file and `now` still says something else. */
export function overlaps(base: DashDoc, backup: DashDoc, now: DashDoc): Overlap[] {
  if ([base, backup, now].some((d) => d.sheets.some((s) => s.kind === 'canvas' && s.lines))) [base, backup, now] = aligned([base, backup, now])
  const mine = places(diffDocs(base, backup) ?? [], base, backup)
  const still = places(diffDocs(now, backup, true) ?? [], now, backup, true)
  const seen = new Set<string>(), out: Overlap[] = []
  for (const [k, o] of mine) {
    const id = `${o.where}\u0000${o.yours ?? ''}`
    if (still.has(k) && !seen.has(id)) { seen.add(id); out.push(o) }
  }
  return out
}
