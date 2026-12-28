// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A comment thread as PARTS — its body, its resolution, and each reply — and
// what an undo of one of them means. Pure functions over plain data: the store
// (undo) and the sync engine (commentsync.ts) both read a thread this way, so
// neither can drift from the other.

import type { Comment, Sheet } from './model.ts'
import { isUnsafeKey } from './sync/safekey.ts'

const NS = '\u001f'

export const CM_BODY = 'b'
export const CM_RES = 'k'
/** true = the thread is deleted. Its own part, so no edit can undelete one. */
export const CM_GONE = 'x'
export const cmReplyKey = (rid: string): string => `y${NS}${rid}`

/** The resolution fields, in the order a thread spells them. */
export const RES_FIELDS = ['resolved', 'resolvedBy', 'resolvedAt'] as const

export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T)

/** Key-sorted JSON, so two equal parts compare equal whatever their key order. */
export function stableText(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableText).join(',')}]`
  if (isObj(v)) {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableText(v[k])}`).join(',')}}`
  }
  return v === undefined ? '' : JSON.stringify(v)
}

export const idOf = (c: unknown): string | undefined =>
  isObj(c) && typeof c.id === 'string' ? c.id : undefined

/** A thread id or reply id that can name a register: the engine refuses a
 *  prototype word in any of its keys, and a whole snapshot that holds one. */
export const keyable = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && !id.includes(NS) && !isUnsafeKey(id)

export function bodyOf(c: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(c)) {
    if (k === 'replies' || (RES_FIELDS as readonly string[]).includes(k)) continue
    out[k] = c[k]
  }
  return out
}

export function resOf(c: Record<string, unknown>): Record<string, unknown> | undefined {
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

/**
 * Give every reply of every thread an id of its own, and every thread one that
 * can name a register. A hand-written or agent-written file may leave a reply's
 * id out or repeat one; such a reply cannot be a part, so two copies of the file
 * could never agree about its thread again. The ids are a function of the list
 * alone: every copy of one file mints the same. Returns what was changed.
 */
export function keyComments(sheet: unknown): Array<{ id: string; became: string }> {
  const out: Array<{ id: string; became: string }> = []
  const list = isObj(sheet) ? sheet.comments : undefined
  if (!Array.isArray(list)) return out
  // `next` remembers where the search for a base stopped: starting over for each
  // of 40,000 replies sharing one id took over a minute.
  const mint = (item: Record<string, unknown>, stem: string, taken: Set<string>, next: Map<string, number>): void => {
    const was = typeof item.id === 'string' ? item.id : ''
    const plain = was.split(NS).join('')
    const base = keyable(plain) ? plain : stem
    let id = base
    let i = next.get(base) ?? 2
    while (taken.has(id)) id = `${base}~${i++}`
    next.set(base, i)
    taken.add(id)
    item.id = id
    out.push({ id: was, became: id })
  }
  const own = (items: unknown[]): Set<string> => new Set(items.map(idOf).filter((x): x is string => keyable(x)))
  const threads = own(list)
  const seenThreads = new Set<string>()
  const nextThread = new Map<string, number>()
  list.forEach((c, i) => {
    if (!isObj(c)) return
    // (a thread with no id at all is an entry nothing here can address: left as it is)
    if (typeof c.id === 'string') {
      if (!keyable(c.id) || seenThreads.has(c.id)) mint(c, `thread-${i + 1}`, threads, nextThread)
      seenThreads.add(c.id)
    }
    if (!Array.isArray(c.replies)) return
    const taken = own(c.replies)
    const seen = new Set<string>()
    const next = new Map<string, number>()
    c.replies.forEach((r, k) => {
      if (!isObj(r)) return
      if (!keyable(r.id) || seen.has(r.id)) mint(r, `reply-${k + 1}`, taken, next)
      seen.add(r.id as string)
    })
  })
  return out
}

/** The parts of a thread as register key → value, or null when a reply has no
 *  id this engine can key, which `keyComments` leaves none of. An entry that is
 *  no reply at all is not a part: it stays where it is in the file. */
export function threadParts(c: unknown): Map<string, unknown> | null {
  const m = new Map<string, unknown>()
  if (!isObj(c)) return m
  m.set(CM_BODY, bodyOf(c))
  const r = resOf(c)
  if (r) m.set(CM_RES, r)
  const reps = c.replies
  if (reps !== undefined) {
    if (!Array.isArray(reps)) return m
    for (const rep of reps) {
      if (!isObj(rep)) continue
      if (!keyable(rep.id)) return null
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

/** The thread `id` of `sheet` as it stands, or undefined. */
export const threadOf = (sheet: Sheet, id: string): Comment | undefined => {
  const raw = (sheet as { comments?: unknown }).comments
  return Array.isArray(raw) ? raw.find((c) => idOf(c) === id) as Comment | undefined : undefined
}

/**
 * What a `setComment` that REVERTS a step should leave, given the thread now.
 *
 * `from` is the thread as that step left it (null = it left none) and `to` is
 * the thread before it. Between the step and its undo a collaborator may have
 * replied, resolved, edited or deleted, and writing `to` back whole erased all
 * of that on every replica. So an undo takes back only what is still as the
 * person left it, one part at a time:
 *
 *   a part the step changed, and nobody has touched since   → goes back
 *   a part the step did not change, or somebody has touched → stays
 *   a thread somebody deleted                               → stays deleted
 *   undoing an ADD, when someone else has replied           → stays, their
 *                                                             reply with it
 *   undoing a DELETE, when the thread is back already       → stays as it is
 *
 * With nothing changed in between this is exactly `to`, byte for byte.
 */
export function revertThread(
  now: Comment | undefined, from: Comment | null, to: Comment | undefined,
): Comment | undefined {
  if (from === null) return now ?? to
  if (now === undefined) return undefined
  if (stableText(now) === stableText(from)) return to
  const n = threadParts(now)
  const f = threadParts(from)
  if (!n || !f) return now
  if (to === undefined) return [...n.keys()].some((k) => k[0] === 'y' && !f.has(k)) ? now : undefined
  const t = threadParts(to)
  if (!t) return now
  const part = (k: string): unknown => (stableText(n.get(k)) === stableText(f.get(k)) ? t.get(k) : n.get(k))
  const reps: unknown[] = []
  for (const r of (now.replies ?? [])) {
    const v = part(cmReplyKey(r.id))
    if (v !== undefined) reps.push(v)
  }
  for (const r of (to.replies ?? [])) {
    if (n.has(cmReplyKey(r.id))) continue
    const v = part(cmReplyKey(r.id))
    if (v !== undefined) reps.splice(slotFor(reps, v), 0, v)
  }
  return buildThread(part(CM_BODY) as Record<string, unknown>, part(CM_RES) as Record<string, unknown> | undefined, reps)
}
