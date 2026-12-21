// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Comment threads under collaboration — the per-PART registers.
//
// THE PROBLEM THIS EXISTS FOR. Comments used to travel as `setSheetProps
// {comments: [...]}`: the WHOLE array as ONE last-writer-wins register on the
// sheet node. Two people acting on one thread at the same moment — Sam replies
// "checked with finance" while Andy clicks Resolve — kept exactly one of the
// two, on every replica, silently. The workbooks agreed; the reply was gone.
//
// THE SHAPE. Every thread is a VIRTUAL node `m␟<sheet>␟<thread id>` carrying
// three kinds of register, each an ordinary (lamport, actor) LWW register:
//
//   b          the thread's BODY — everything except its replies and its
//              resolution (anchor, author, at, text, edited, mentions, `was`,
//              and any field a newer build adds). Absent = the thread is
//              deleted.
//   k          the RESOLUTION — `{resolved, resolvedBy, resolvedAt}`; absent
//              means open, exactly as the file spells it.
//   y␟<reply>  one REPLY, keyed by its id; absent = that reply was deleted.
//
// So the races a thread actually has resolve the way a person would expect:
//   reply  ∥ resolve      both survive (different registers)
//   reply  ∥ reply        both survive (different reply ids)
//   edit   ∥ resolve      both survive
//   edit   ∥ edit         the later edit wins (same register — honest LWW)
//   delete ∥ reply        the thread is deleted; the reply PARKS in the
//                         engine's stash and comes back if the delete is
//                         undone, but only while its register is still the
//                         winner — the rule the engine already applies to a
//                         dead row's cell values.
//
// No node is ever born or buried: liveness is the `b` register. A part that
// arrives for a thread this replica does not hold (not yet delivered, or
// deleted) parks under its own register and `reconcileComments` replays it the
// moment the thread exists. Delivery order therefore cannot change the result.
//
// ORDER. A new thread (and a new reply) is inserted AFTER THE LAST ENTRY THAT
// SORTS AT OR BEFORE IT by (at, id). On an array already in that order — which
// is every array this app writes, since `at` is the creation time — the result
// is a pure function of the set, whatever order the inserts arrive in. A file
// whose array was hand-reordered can list concurrently added threads in a
// different ORDER on two replicas; no content differs, and every surface sorts
// for display anyway. Stated, not hidden.
//
// THE WIRE. Parts ride as ordinary `set` ops on the virtual node, so the frame
// format, the gap buffer, the version vector and the unsafe-key refusal are the
// engine's own. A build without this file parks them as ops for a column it
// cannot find — inert, never misapplied.

import { applyPatch, type Patch } from '../store.ts'
import type { Comment, DashDoc, Sheet } from '../model.ts'

const NS = '\u001f'
type Reg = [number, string]

export const cmNode = (sheet: string, id: string): string => `m${NS}${sheet}${NS}${id}`
export const isCmNode = (n: string): boolean => n.charCodeAt(0) === 109 /* 'm' */ && n[1] === NS
const cmSheet = (n: string): string => n.slice(2, n.indexOf(NS, 2))
const cmId = (n: string): string => n.slice(n.indexOf(NS, 2) + 1)

export const CM_BODY = 'b'
export const CM_RES = 'k'
export const cmReplyKey = (rid: string): string => `y${NS}${rid}`
const isReplyKey = (k: string): boolean => k.charCodeAt(0) === 121 /* 'y' */ && k[1] === NS

/** The resolution fields, in the order a thread spells them. */
export const RES_FIELDS = ['resolved', 'resolvedBy', 'resolvedAt'] as const

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T)

/** Key-sorted JSON, so two equal parts compare equal whatever their key order. */
export function stableText(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableText).join(',')}]`
  if (isObj(v)) {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableText(v[k])}`).join(',')}}`
  }
  return v === undefined ? '' : JSON.stringify(v)
}

const idOf = (c: unknown): string | undefined =>
  isObj(c) && typeof c.id === 'string' ? c.id : undefined

/** A thread id or reply id that can name a register. */
const keyable = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && !id.includes(NS)

function bodyOf(c: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(c)) {
    if (k === 'replies' || (RES_FIELDS as readonly string[]).includes(k)) continue
    out[k] = c[k]
  }
  return out
}

function resOf(c: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {}
  for (const k of RES_FIELDS) if (c[k] !== undefined) out[k] = c[k]
  return Object.keys(out).length ? out : undefined
}

/** One thread, assembled the same way on every replica: body keys in the
 *  body's own order, then the resolution fields, then the replies. */
export function buildThread(
  body: Record<string, unknown>, res: Record<string, unknown> | undefined, replies: unknown[],
): Comment {
  const out: Record<string, unknown> = { ...body }
  delete out.replies
  for (const k of RES_FIELDS) delete out[k]
  for (const k of RES_FIELDS) if (res && res[k] !== undefined) out[k] = res[k]
  if (replies.length) out.replies = replies
  return out as Comment
}

/** The parts of a thread as register key → value, or null when a reply has no
 *  id this engine can key (a hand edit) — the caller falls back to a snapshot. */
export function threadParts(c: unknown): Map<string, unknown> | null {
  const m = new Map<string, unknown>()
  if (!isObj(c)) return m
  m.set(CM_BODY, bodyOf(c))
  const r = resOf(c)
  if (r) m.set(CM_RES, r)
  const reps = c.replies
  if (reps !== undefined) {
    if (!Array.isArray(reps)) return null
    for (const rep of reps) {
      if (!isObj(rep) || !keyable(rep.id)) return null
      m.set(cmReplyKey(rep.id), rep)
    }
  }
  return m
}

const sortKey = (c: unknown): [string, string] => {
  if (!isObj(c)) return ['', '']
  return [typeof c.at === 'string' ? c.at : '', typeof c.id === 'string' ? c.id : '']
}
const leq = (a: [string, string], b: [string, string]): boolean =>
  a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1])

/** Where a new entry goes: after the last entry that sorts at or before it. */
export function slotFor(list: readonly unknown[], entry: unknown): number {
  const me = sortKey(entry)
  for (let i = list.length - 1; i >= 0; i--) if (leq(sortKey(list[i]), me)) return i + 1
  return 0
}

/**
 * Diff a local `setComment` into part writes, BEFORE the store applies it.
 *
 * Also DISARMS the patch, as `setCells` disarms `dictLen`: the thread is
 * rewritten in canonical key order and a NEW thread's position is the slot
 * rule's, so the author's copy is exactly what every receiver builds.
 * Returns null when the thread cannot be keyed (the session then ships a
 * snapshot, which is slower and always correct).
 */
export function mintComment(
  doc: DashDoc, p: Extract<Patch, { op: 'setComment' }>,
): Array<[string, unknown]> | null {
  if (!keyable(p.id)) return null
  const sheet = doc.sheets.find((s) => s.id === p.sheet) as (Sheet & { comments?: unknown }) | undefined
  const raw = sheet && Array.isArray(sheet.comments) ? sheet.comments as unknown[] : []
  const prev = raw.find((c) => idOf(c) === p.id)
  if (p.comment === undefined) return prev === undefined ? [] : [[CM_BODY, undefined]]
  const before = threadParts(prev)
  const after = threadParts(p.comment)
  if (!before || !after) return null
  // Replies the thread already had keep their places; NEW ones go where the
  // slot rule puts them — exactly what a receiver does with their `y` parts.
  const nextObj = p.comment as unknown as Record<string, unknown>
  const prevReps = isObj(prev) && Array.isArray(prev.replies) ? prev.replies : []
  const nextReps = Array.isArray(nextObj.replies) ? nextObj.replies : []
  const byId = new Map(nextReps.map((r) => [idOf(r), r]))
  const had = new Set(prevReps.map(idOf))
  const reps = prevReps.filter((r) => byId.has(idOf(r))).map((r) => byId.get(idOf(r)))
  for (const r of nextReps) if (!had.has(idOf(r))) reps.splice(slotFor(reps, r), 0, r)
  p.comment = buildThread(bodyOf(nextObj), resOf(nextObj), reps)
  if (prev === undefined) p.at = slotFor(raw, p.comment)
  const out: Array<[string, unknown]> = []
  const keys = [...after.keys(), ...[...before.keys()].filter((k) => !after.has(k))]
  for (const k of keys) {
    const a = after.get(k)
    if (stableText(a) === stableText(before.get(k)) && (prev !== undefined || k !== CM_BODY)) continue
    out.push([k, a])
  }
  return out
}

interface Engine {
  regs: Record<string, Record<string, Reg>>
  stash: Record<string, Record<string, { v?: unknown; r: Reg }>>
}

const cmpReg = (x: Reg, y: Reg): number => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)

const commentsOf = (sheet: Sheet): unknown[] => {
  const raw = (sheet as { comments?: unknown }).comments
  return Array.isArray(raw) ? raw : []
}

/** Park every registered part of a thread that is about to be removed. */
export function parkThread(eng: Engine, node: string, thread: unknown): void {
  const parts = threadParts(thread)
  if (!parts) return
  // EVERY registered part, present or absent: a reply someone deleted, or a
  // reopen, is a register too, and a replica that received it while the
  // thread was already gone parked it — so this one must as well, or the two
  // stashes differ for ever about a value neither can see.
  const regs = eng.regs[node] ?? {}
  for (const [k, r] of Object.entries(regs)) {
    if (k === CM_BODY) continue
    const v = parts.get(k)
    const st = (eng.stash[node] ??= {})
    if (st[k] && cmpReg(st[k].r, r) === 0) continue
    st[k] = v === undefined ? { r: [r[0], r[1]] } : { v: clone(v), r: [r[0], r[1]] }
  }
}

/**
 * Write ONE part whose register has already been advanced to `r`. The sheet
 * must exist. Returns whether the document changed.
 */
export function applyCommentPart(
  eng: Engine, doc: DashDoc, node: string, key: string, v: unknown, r: Reg,
): boolean {
  const sh = cmSheet(node)
  const id = cmId(node)
  const sheet = doc.sheets.find((s) => s.id === sh)
  if (!sheet) return false
  const raw = commentsOf(sheet)
  const cur = raw.find((c) => idOf(c) === id) as Record<string, unknown> | undefined
  let next: Comment
  if (key === CM_BODY) {
    if (v === undefined) {
      if (!cur) return false
      parkThread(eng, node, cur)
      applyPatch(doc, { op: 'setComment', sheet: sh, id })
      return true
    }
    if (!isObj(v)) return false
    if (!cur) {
      const c = buildThread(clone(v), undefined, [])
      applyPatch(doc, { op: 'setComment', sheet: sh, id, comment: c, at: slotFor(raw, c) })
      return true
    }
    next = buildThread(clone(v), resOf(cur), Array.isArray(cur.replies) ? cur.replies : [])
  } else if (key === CM_RES || isReplyKey(key)) {
    if (!cur) {
      // Not here — not delivered yet, or deleted. Park under this register;
      // reconcileComments replays it the moment the thread exists.
      const st = (eng.stash[node] ??= {})
      st[key] = v === undefined ? { r: [r[0], r[1]] } : { v: clone(v), r: [r[0], r[1]] }
      return false
    }
    if (key === CM_RES) {
      next = buildThread(bodyOf(cur), isObj(v) ? clone(v) : undefined, Array.isArray(cur.replies) ? cur.replies : [])
    } else {
      const rid = key.slice(2)
      const reps = Array.isArray(cur.replies) ? [...cur.replies] : []
      const at = reps.findIndex((x) => idOf(x) === rid)
      if (v === undefined) {
        if (at < 0) return false
        reps.splice(at, 1)
      } else if (!isObj(v)) return false
      else if (at >= 0) reps[at] = clone(v)
      else reps.splice(slotFor(reps, v), 0, clone(v))
      next = buildThread(bodyOf(cur), resOf(cur), reps)
    }
  } else return false // a part kind a newer build writes: the register moved, nothing to draw
  if (stableText(next) === stableText(cur)) return false
  applyPatch(doc, { op: 'setComment', sheet: sh, id, comment: next as Comment })
  return true
}

/**
 * Replay parked parts whose thread now exists and whose register they still
 * hold. A part something newer has overtaken is forgotten. O(parked).
 */
export function reconcileComments(eng: Engine, doc: DashDoc): boolean {
  let changed = false
  for (const node of Object.keys(eng.stash)) {
    if (!isCmNode(node)) continue
    const sheet = doc.sheets.find((s) => s.id === cmSheet(node))
    if (!sheet) continue
    const id = cmId(node)
    if (!commentsOf(sheet).some((c) => idOf(c) === id)) continue
    const st = eng.stash[node]
    delete eng.stash[node]
    for (const [k, ent] of Object.entries(st)) {
      const r = eng.regs[node]?.[k]
      if (!r || cmpReg(r, ent.r) !== 0) continue
      if (applyCommentPart(eng, doc, node, k, 'v' in ent ? ent.v : undefined, r)) changed = true
    }
  }
  return changed
}

/** The value of one part as a remote (doc, stash) pair holds it — for a
 *  snapshot merge, where the winning register's value lives on the other side. */
export function remotePart(
  rdoc: DashDoc, rstash: Record<string, Record<string, { v?: unknown; r: Reg }>> | undefined,
  node: string, key: string, r: Reg,
): { found: boolean; v?: unknown } {
  const sheet = rdoc.sheets.find((s) => s.id === cmSheet(node))
  const thread = sheet ? commentsOf(sheet).find((c) => idOf(c) === cmId(node)) : undefined
  if (thread !== undefined) {
    const parts = threadParts(thread)
    if (parts) return { found: true, v: parts.get(key) }
  }
  if (key === CM_BODY) return { found: true, v: undefined } // no thread over there: deleted
  const ent = rstash?.[node]?.[key]
  if (ent && cmpReg(ent.r, r) === 0) return { found: true, v: ent.v }
  return { found: false }
}

/** Exposed for the rig. */
export const _cm = { cmSheet, cmId, bodyOf, resOf }
