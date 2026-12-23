// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A crash backup as edits. Design: docs/dash-collab.md §6.7.
//
// A backup is a whole workbook. Put on screen as one, it reached nobody else, took
// back what they had done since, and could be lost from the file again. What this
// person did is the DIFFERENCE between the backup and the file it was made from, so
// that is made again as edits, in the name of a one-off copy that opened the file
// and did nothing else. They then go where all edits go.
//
// THEY ARE OLD EDITS. They count from the file's own clock, not from now, and lose
// a tie (`restoreActor`): whatever anybody did to the same cell in the session since
// is later and stays, whichever of the two arrives first. `overlaps` finds those, so
// that the person is told.

import { diffDocs } from '../docdiff.ts'
import type { DashDoc, TableSheet } from '../model.ts'
import { Store, readCell, type Patch } from '../store.ts'
import { DOC_NODE, DashSync, colNode, committableList, rowNode, shNode, type Op, type SyncStateJSON } from './crdt.ts'
import { sameContent } from './origin.ts'

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** Of two writes with one clock the greater name wins; sessions' names are random. */
export const restoreActor = (): string => `0000${Math.random().toString(36).slice(2, 10)}`

const stateOf = (actor: string, state: SyncStateJSON | null): DashSync =>
  (state ? DashSync.fromJSON(actor, copy(state)) : new DashSync(actor))

/** What an op depends on having happened (`needs`), and what it settles (`does`). */
function touches(o: Op): { needs: string[]; does: string[] } {
  switch (o.op) {
    case 'set': return { needs: [o.n ?? DOC_NODE], does: [`${o.n ?? DOC_NODE} ${o.k}`] }
    case 'cell': return { needs: [shNode(o.sh), colNode(o.sh, o.col), ...o.rids.map((r) => rowNode(o.sh, r))], does: o.rids.map((r) => `${o.sh} ${o.col}:${r}`) }
    case 'ovr': {
      const at = o.keys.map((k) => [k.slice(0, k.indexOf(':')), Number(k.slice(k.indexOf(':') + 1))] as const)
      return { needs: [shNode(o.sh), ...at.flatMap(([c, r]) => [colNode(o.sh, c), rowNode(o.sh, r)])], does: o.keys.map((k) => `${o.sh} o${k}`) }
    }
    case 'cvc': case 'cvz': return { needs: [shNode(o.sh)], does: o.keys.map((k) => `${o.sh} ${o.op}${k}`) }
    case 'rins': return { needs: [shNode(o.sh), ...Object.keys(o.vals ?? {}).map((c) => colNode(o.sh, c))], does: o.rids.map((r) => rowNode(o.sh, r)) }
    case 'rdel': return { needs: [shNode(o.sh)], does: o.rids.map((r) => rowNode(o.sh, r)) }
    case 'ord': return { needs: [o.n], does: [`${o.n} ord`] }
    default: return { needs: o.n[0] === 'c' ? [shNode(o.n.split('\u001f')[1])] : [], does: [o.n, `${o.n} ord`] }
  }
}

/**
 * The edits that make `target` of `base`, or null when edits cannot say it. Each has
 * the earliest clock it can have after `clock`: one that builds on another of them (a
 * cell in a row they add) comes after that one, and the rest are all the same age.
 */
export function mintDiff(base: DashDoc, state: SyncStateJSON | null, clock: number, target: DashDoc): Op[] | null {
  const patches = diffDocs(base, target)
  if (!patches) return null
  const actor = restoreActor()
  const store = new Store(copy(base)), sync = stateOf(actor, state)
  sync.adopt(store.doc)
  const ops: Op[] = []
  for (const p of patches) {
    const p1 = copy(p) as Patch
    // JSON has no undefined, which is how a column's property is taken away
    if (p.op === 'setColumn') (p1 as typeof p).patch = { ...p.patch }
    if (committableList(store.doc, [p1]).length !== 1) return null
    ops.push(...sync.local(store.doc, [p1]))
    store.commit(p1)
    ops.push(...sync.untie(store.doc))
    sync.settle(store.doc)
    if (sync.unsynced) return null
  }
  const level = new Map<string, number>()
  for (const o of ops) {
    const { needs, does } = touches(o)
    let l = 0
    for (const k of needs) l = Math.max(l, level.get(k) ?? 0)
    for (const k of does) l = Math.max(l, level.get(k) ?? 0)
    for (const k of does) level.set(k, l + 1)
    o.l = clock + l + 1
  }
  // Not trusted: made on a second copy of the file, as everybody else will make them.
  const doc = copy(base), check = stateOf('check', state)
  check.adopt(doc)
  const sent = copy(ops)
  check.apply(doc, sent)
  check.settle(doc)
  return sameContent(doc, target) ? sent : null
}

/** A place in a workbook where the restored work is not what is on screen. */
export interface Overlap { where: string; yours?: string }

/** Each thing the patches change, by a name of its own. */
function places(patches: Patch[], to: DashDoc): Map<string, Overlap> {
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
        if (d) for (const [r, i] of at) if (said(readCell(d, i)) !== undefined) cell(p.sheet, p.column.id, r, at, readCell(d, i))
        break
      }
      case 'setOverrides': { const at = row(p.sheet); p.keys.forEach((k, i) => cell(p.sheet, k.slice(0, k.indexOf(':')), Number(k.slice(k.indexOf(':') + 1)), at, (p.v[i] as { v?: unknown } | null)?.v)); break }
      case 'deleteRows': for (const r of p.rids) out.set(`${p.sheet} -${r}`, { where: name(p.sheet) }); break
      case 'setTitle': out.set('title', { where: p.title }); break
      case 'reorderSheets': case 'reorderColumns': break // said by nothing on screen that is lost
      case 'setSheetProps': for (const k of [...Object.keys(p.props), ...(p.drop ?? [])]) out.set(`${p.sheet} .${k}`, { where: name(p.sheet) }); break
      case 'setDocProps': for (const k of [...Object.keys(p.props), ...(p.drop ?? [])]) out.set(`.${k}`, { where: to.title }); break
      case 'setColumn': for (const k of Object.keys(p.patch)) out.set(`${p.sheet} ${p.col}.${k}`, { where: name(p.sheet) }); break
      case 'removeColumn': out.set(`${p.sheet} -${p.col}`, { where: name(p.sheet) }); break
      case 'setSheet': {
        out.set(`sheet ${p.id}`, { where: name(p.id) })
        if (p.sheet?.kind === 'canvas') for (const [k, c] of Object.entries(p.sheet.cells ?? {})) out.set(`${p.id} ${k}`, { where: `${name(p.id)}!${k}`, yours: said((c as { f?: unknown }).f ?? c.v) })
        else if (p.sheet?.kind === 'table') {
          const at = row(p.id)
          for (const [c, d] of Object.entries(p.sheet.data)) for (const [r, i] of at) if (said(readCell(d, i)) !== undefined) cell(p.id, c, r, at, readCell(d, i))
        }
        break
      }
      case 'setComment': out.set(`${p.sheet} #${p.id}`, { where: name(p.sheet) }); break
      default: break
    }
  }
  return out
}

/** Where the restored work changed the file and `now` still says something else. */
export function overlaps(base: DashDoc, backup: DashDoc, now: DashDoc): Overlap[] {
  const mine = places(diffDocs(base, backup) ?? [], backup)
  const still = places(diffDocs(now, backup, true) ?? [], backup)
  const seen = new Set<string>(), out: Overlap[] = []
  for (const [k, o] of mine) {
    const id = `${o.where}\u0000${o.yours ?? ''}`
    if (still.has(k) && !seen.has(id)) { seen.add(id); out.push(o) }
  }
  return out
}
