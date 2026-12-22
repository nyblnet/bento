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
//              and any field a newer build adds).
//   x          DELETED — `true`, or absent for a thread that is there. Not a
//              value of `b`: an edit crossing a delete is the later write half
//              the time, and brought the thread back when it was.
//   k          the RESOLUTION — `{resolved, resolvedBy, resolvedAt}`; absent
//              means open, exactly as the file spells it.
//   y␟<reply>  one REPLY, keyed by its id; absent = that reply was deleted.
//
// So the races a thread actually has resolve the way a person would expect:
//   reply  ∥ resolve      both survive (different registers)
//   reply  ∥ reply        both survive (different reply ids)
//   edit   ∥ resolve      both survive
//   edit   ∥ edit         the later edit wins (same register — honest LWW)
//   delete ∥ anything     the thread is deleted; the reply (or edit, or
//                         resolve) PARKS in the engine's stash and comes back if the delete is
//                         undone, but only while its register is still the
//                         winner — the rule the engine already applies to a
//                         dead row's cell values.
//
// No node is ever born or buried: liveness is the `x` register. A part that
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
import {
  CM_BODY, CM_GONE, CM_RES, bodyOf, buildThread, clone, cmReplyKey, idOf, isObj, keyComments, keyable, resOf, revertThread,
  slotFor, stableText, threadOf, threadParts,
} from '../commentparts.ts'

export { CM_BODY, CM_GONE, CM_RES, buildThread, cmReplyKey, slotFor, stableText, threadParts }

const NS = '\u001f'
type Reg = [number, string]

export const cmNode = (sheet: string, id: string): string => `m${NS}${sheet}${NS}${id}`
export const isCmNode = (n: string): boolean => n.charCodeAt(0) === 109 /* 'm' */ && n[1] === NS
const cmSheet = (n: string): string => n.slice(2, n.indexOf(NS, 2))
const cmId = (n: string): string => n.slice(n.indexOf(NS, 2) + 1)

const isReplyKey = (k: string): boolean => k.charCodeAt(0) === 121 /* 'y' */ && k[1] === NS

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
  doc: DashDoc, p: Extract<Patch, { op: 'setComment' }>, eng?: Engine,
): Array<[string, unknown]> | null {
  if (!keyable(p.id)) return null
  const sheet = doc.sheets.find((s) => s.id === p.sheet) as (Sheet & { comments?: unknown }) | undefined
  // An undo or redo: settle what it leaves NOW, against the thread as it is, so
  // the parts minted below are the ones it really changes.
  const held = new Map<string, unknown>()
  if (p.from !== undefined && sheet) {
    const now = threadOf(sheet, p.id)
    const next = revertThread(now, p.from, p.comment)
    if (now === undefined && next !== undefined && eng) {
      // UNDOING A DELETE. Parts written while the thread was gone (somebody
      // removed a reply, or added one) are parked here and on every replica;
      // they are newer than this copy of the thread, so they are what returns.
      const node = cmNode(p.sheet, p.id)
      for (const [k, ent] of Object.entries(eng.stash[node] ?? {})) {
        const r = eng.regs[node]?.[k]
        // (…not a part only the FILE vouches for: a replica that never needed a
        // register for it has nothing parked, so that one is sent.)
        if (k !== CM_GONE && r && r[1] !== '' && cmpReg(r, ent.r) === 0) held.set(k, 'v' in ent ? ent.v : undefined)
      }
      delete eng.stash[node]
    }
    p.comment = next
    delete p.from
    if (held.size && isObj(next)) p.comment = overlay(next, held)
  }
  const raw = sheet && Array.isArray(sheet.comments) ? sheet.comments as unknown[] : []
  const prev = raw.find((c) => idOf(c) === p.id)
  if (p.comment === undefined) return prev === undefined ? [] : [[CM_GONE, true]]
  // Two people may add a reply with no id at the same moment, so one minted
  // here is random. (By position, as for a file, both would get the same.)
  for (const x of isObj(p.comment) && Array.isArray(p.comment.replies) ? p.comment.replies as unknown[] : []) {
    if (isObj(x) && !keyable(x.id)) x.id = `cmt-${Math.random().toString(36).slice(2, 10)}`
  }
  keyComments({ comments: [p.comment] })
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
  const reps = prevReps.filter((r) => !isObj(r) || byId.has(idOf(r))).map((r) => (isObj(r) ? byId.get(idOf(r)) : r))
  for (const r of nextReps) if (isObj(r) && !had.has(idOf(r))) reps.splice(slotFor(reps, r), 0, r)
  p.comment = buildThread(bodyOf(nextObj), resOf(nextObj), reps)
  if (prev === undefined) p.at = slotFor(raw, p.comment)
  const out: Array<[string, unknown]> = []
  const keys = [...after.keys(), ...[...before.keys()].filter((k) => !after.has(k))]
  for (const k of keys) {
    if (held.has(k)) continue // every replica restores it from its own park
    const a = after.get(k)
    if (stableText(a) === stableText(before.get(k)) && (prev !== undefined || k !== CM_BODY)) continue
    out.push([k, a])
  }
  if (prev === undefined && eng) {
    // Added again without being an undo: THIS is the thread now. What a delete
    // parked would come back on every other replica the moment it is, so each
    // parked part this one lacks is written as absent, and nothing stays parked.
    const node = cmNode(p.sheet, p.id)
    for (const [k, ent] of Object.entries(eng.stash[node] ?? {})) if (k !== CM_GONE && 'v' in ent && !after.has(k)) out.push([k, undefined])
    delete eng.stash[node]
    if (eng.regs[node]?.[CM_GONE]) out.push([CM_GONE, undefined])
  }
  return out
}

/** `thread` with these parts in place of its own (undefined removes one). */
function overlay(thread: Record<string, unknown>, parts: Map<string, unknown>): Comment {
  const reps = (Array.isArray(thread.replies) ? thread.replies : []).filter((r) => !parts.has(cmReplyKey(String(idOf(r)))))
  for (const [k, v] of parts) if (isReplyKey(k) && isObj(v)) reps.splice(slotFor(reps, v), 0, clone(v))
  const res = parts.has(CM_RES) ? parts.get(CM_RES) : resOf(thread)
  const body = parts.get(CM_BODY)
  return buildThread(isObj(body) ? clone(body) : bodyOf(thread), isObj(res) ? clone(res) : undefined, reps)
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

const isGone = (eng: Engine, node: string): boolean => eng.stash[node]?.[CM_GONE]?.v === true

/** Below every list: what the file held before anybody wrote to it. */
const FILE_REG: Reg = [-Number.MAX_SAFE_INTEGER, '']

/** Park every part of a thread that is about to be removed. */
export function parkThread(eng: Engine, node: string, thread: unknown): void {
  const parts = threadParts(thread)
  if (!parts) return
  // EVERY registered part, present or absent: a reply someone deleted, or a
  // reopen, is a register too, and a replica that received it while the
  // thread was already gone parked it — so this one must as well, or the two
  // stashes differ for ever about a value neither can see.
  const regs = eng.regs[node] ?? {}
  for (const [k, r] of Object.entries(regs)) {
    if (k === CM_GONE) continue
    const v = parts.get(k)
    const st = (eng.stash[node] ??= {})
    if (st[k] && cmpReg(st[k].r, r) === 0) continue
    st[k] = v === undefined ? { r: [r[0], r[1]] } : { v: clone(v), r: [r[0], r[1]] }
  }
  // And what only this copy's FILE says: nobody else may have it to give back
  // when the delete is undone. Its register says so, and any write beats it.
  for (const [k, v] of parts) {
    if (k in regs || eng.stash[node]?.[k]) continue
    ;(eng.stash[node] ??= {})[k] = { v: clone(v), r: [...FILE_REG] }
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
  let same = false
  if (key === CM_GONE) {
    if (v !== true) {
      // Back, if its body is here or parked: reconcileComments rebuilds it.
      if (eng.stash[node]) delete eng.stash[node][CM_GONE]
      return false
    }
    if (cur) {
      parkThread(eng, node, cur)
      applyPatch(doc, { op: 'setComment', sheet: sh, id })
    }
    ;(eng.stash[node] ??= {})[CM_GONE] = { v: true, r: [r[0], r[1]] }
    return !!cur
  }
  if (key === CM_BODY) {
    if (!isObj(v)) return false
    const body: Record<string, unknown> = { ...v, id } // the node names the thread; a body cannot rename it
    if (!cur && isGone(eng, node)) {
      eng.stash[node][key] = { v: clone(body), r: [r[0], r[1]] }
      return false
    }
    if (!cur) {
      const c = buildThread(clone(body), undefined, [])
      applyPatch(doc, { op: 'setComment', sheet: sh, id, comment: c, at: slotFor(raw, c) })
      return true
    }
    same = stableText(bodyOf(cur)) === stableText(bodyOf(body))
    next = buildThread(clone(body), resOf(cur), Array.isArray(cur.replies) ? cur.replies : [])
  } else if (key === CM_RES || isReplyKey(key)) {
    if (!cur) {
      // Not here — not delivered yet, or deleted. Park under this register;
      // reconcileComments replays it the moment the thread exists.
      const st = (eng.stash[node] ??= {})
      st[key] = v === undefined ? { r: [r[0], r[1]] } : { v: clone(v), r: [r[0], r[1]] }
      return false
    }
    if (key === CM_RES) {
      same = stableText(resOf(cur)) === stableText(isObj(v) ? resOf(v) : undefined)
      next = buildThread(bodyOf(cur), isObj(v) ? clone(v) : undefined, Array.isArray(cur.replies) ? cur.replies : [])
    } else {
      const rid = key.slice(2)
      if (isObj(v)) v = { ...v, id: rid } // the key names the reply, as the node names the thread
      const reps = Array.isArray(cur.replies) ? [...cur.replies] : []
      const at = reps.findIndex((x) => idOf(x) === rid)
      same = at >= 0 && stableText(reps[at]) === stableText(v)
      if (v === undefined) {
        if (at < 0) return false
        reps.splice(at, 1)
      } else if (!isObj(v)) return false
      else if (at >= 0) reps[at] = clone(v)
      else reps.splice(slotFor(reps, v), 0, clone(v))
      next = buildThread(bodyOf(cur), resOf(cur), reps)
    }
  } else return false // a part kind a newer build writes: the register moved, nothing to draw
  // Compared by the part being written, never the whole thread: a thousand
  // replies arriving on one thread wrote it out two thousand times.
  if (cur && same) return false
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
    const st = eng.stash[node]
    if (!Object.keys(st).length) { delete eng.stash[node]; continue }
    if (isGone(eng, node)) continue
    // The body first: it is what makes the thread the other parts land on.
    if (!st[CM_BODY] && !commentsOf(sheet).some((c) => idOf(c) === id)) continue
    delete eng.stash[node]
    for (const [k, ent] of Object.entries(st).sort((a, b) => Number(b[0] === CM_BODY) - Number(a[0] === CM_BODY))) {
      const r = eng.regs[node]?.[k] ?? FILE_REG // no register: only the file speaks of it
      if (cmpReg(r, ent.r) !== 0) continue
      if (applyCommentPart(eng, doc, node, k, 'v' in ent ? ent.v : undefined, r)) changed = true
    }
  }
  return changed
}

// --- a build from before this file, in the same room ---------------------------
//
// Such a build writes the sheet's whole comment list as ONE register. It cannot
// see the parts above, so its list is a list of what IT knows: a thread missing
// from it may be one it was never told about, and a text in it may be older than
// an edit it never saw. Taking the list as "the comments now" therefore erased
// other people's replies, and did so on some replicas and not others, depending
// on which arrived first.
//
// THE RULE: an old list only ADDS. Each part in it is a write in a class BELOW
// every part write, ordered within the class by the list's own stamp:
//   - anything an up-to-date build has written about a part wins over any list;
//   - a part only lists speak of takes the newest list that has it;
//   - a part a list does not have says nothing.
// Parts are ordinary LWW registers, so this is order-independent for the same
// reason the rest is, and needs no new op and no new state.
//
// Since SYNC_V 3 a build that only knows lists is not in the room at all; what
// still arrives here is `setSheetProps {comments}` from a workbook that commits
// one (window.bento.commit), and it may not undo anybody's part either.
//
// THE COST, which is deliberate: up-to-date builds do not follow an old build's
// delete, or its reopen, or its Resolve on a thread one of them has already
// resolved or reopened. Losing somebody's reply is worse. (An old build can not
// edit text or delete a reply, so nothing else is lost.)

/** Below every real stamp: a lamport clock counts from 1. */
const OLD = 2 ** 52

const oldReg = (r: Reg): Reg => [Math.max(1, Math.min(r[0], OLD - 1)) - OLD, r[1]]

/** The stamp a register was really written with, whichever class it is in. */
export const trueReg = (r: Reg): Reg => (r[0] < 0 && r[1] !== '' ? [r[0] + OLD, r[1]] : r)

/**
 * Can this part op mean anything? A body and a reply must be objects, their ids
 * ones that can name a register, and a stamp at least 1. Asked before the register moves: an op that advanced it and drew
 * nothing would hide an older good one on some replicas and not others.
 */
export const isPartOp = (node: string, key: string, v: unknown, l: number): boolean => {
  if (!(l >= 1) || !keyable(cmId(node))) return false
  if (key === CM_BODY) return isObj(v)
  // absent = the reply was deleted; anything else must be a reply
  if (key[0] === 'y') return isReplyKey(key) && keyable(key.slice(2)) && (v === undefined || isObj(v))
  return true
}

/** The part writes in an old build's comment list, or [] for anything else. */
export function listParts(sheet: string, list: unknown): Array<{ node: string; key: string; v: unknown }> {
  const out: Array<{ node: string; key: string; v: unknown }> = []
  const seen = new Set<string>()
  for (const c of Array.isArray(list) ? list : []) {
    const id = idOf(c)
    if (!keyable(id) || seen.has(id)) continue
    seen.add(id)
    const reps = Array.isArray((c as Comment).replies) ? (c as Comment).replies! : []
    const parts = threadParts({ ...(c as object), replies: reps.filter((r) => keyable(idOf(r))) })
    for (const [key, v] of parts ?? []) out.push({ node: cmNode(sheet, id), key, v })
  }
  return out
}

/**
 * Merge an old build's list for one sheet, stamped `r`. `set` writes one part
 * the way the engine writes any part. Threads the file already held get a
 * register too: a copy of the file the old build saved after deleting one has
 * no other way to learn that this replica still has it.
 */
export function mergeOldList(
  regs: Engine['regs'], sh: string, have: unknown, list: unknown, r: Reg,
  set: (node: string, key: string, v: unknown, r: Reg) => void, skip: (node: string, key: string) => boolean = () => false,
): void {
  const at = oldReg(r)
  const held = listParts(sh, have)
  for (const p of listParts(sh, list)) {
    const cur = regs[p.node]?.[p.key]
    if (skip(p.node, p.key) || (cur && cmpReg(at, cur) <= 0)) continue
    set(p.node, p.key, p.v, at)
  }
  for (const p of held) if (!regs[p.node]?.[p.key]) set(p.node, p.key, p.v, [...FILE_REG])
}

/** The value of one part as a remote (doc, stash) pair holds it — for a
 *  snapshot merge, where the winning register's value lives on the other side. */
export function remotePart(
  rdoc: DashDoc, rstash: Record<string, Record<string, { v?: unknown; r: Reg }>> | undefined,
  node: string, key: string, r: Reg,
): { found: boolean; v?: unknown } {
  const sheet = rdoc.sheets.find((s) => s.id === cmSheet(node))
  const thread = sheet ? commentsOf(sheet).find((c) => idOf(c) === cmId(node)) : undefined
  if (key === CM_GONE) return { found: true, v: rstash?.[node]?.[CM_GONE]?.v === true ? true : undefined }
  if (thread !== undefined) {
    const parts = threadParts(thread)
    if (parts) return { found: true, v: parts.get(key) }
  }
  const ent = rstash?.[node]?.[key]
  if (ent && cmpReg(ent.r, r) === 0) return { found: true, v: ent.v }
  return { found: false }
}

/** Exposed for the rig. */
export const _cm = { cmSheet, cmId, bodyOf, resOf }
