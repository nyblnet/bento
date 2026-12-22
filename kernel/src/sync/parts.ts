// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
import { DOC_NODE, SYNC_V, elKey, isOp, tooLargeForFrame } from './crdt.ts'
import type { DocShape, Op, Reg, SyncDoc, SyncStateJSON } from './crdt.ts'

type Obj = Record<string, unknown>
type Txt = NonNullable<SyncStateJSON['txt']>[string]
export interface SnapshotPart {
  doc: SyncDoc
  state: SyncStateJSON
  /** its nodes, and a hash of each with all its records (RoomHas) */
  ids: string[]
  hashes: string[]
}

/** The same JSON whatever order the keys were set in. */
const stable = (x: unknown): string =>
  JSON.stringify(x, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? ''

/** 106 bits, not for security: only this copy's own bookkeeping reads it. */
function hash(s: string): string {
  let a = 0x9e3779b9, b = 0x41c6ce57, c = 0x1b873593, d = 0x85ebca6b
  for (let i = 0; i < s.length; i++) {
    const x = s.charCodeAt(i)
    a = Math.imul(a ^ x, 2654435761); b = Math.imul(b ^ x, 1597334677)
    c = Math.imul(c ^ x, 3432918353); d = Math.imul(d ^ (x + i), 461845907)
    a ^= a >>> 15; b ^= b >>> 13; c ^= c >>> 16; d ^= d >>> 14
  }
  return [a, b, c, d].map((n) => (n >>> 0).toString(36)).join('.')
}

/**
 * What the relay has stored, as far as this copy has been shown it. A file that
 * is opened again owes the room what was done to it while it was away, and it
 * cannot tell what that was. Without this it would store the whole document again
 * at every opening, and the room holds 96 MB for good.
 */
export class RoomHas {
  /** nodes that went in a part, as they were then */
  readonly nodes = new Set<string>()
  /** text edits, by node */
  private readonly text = new Set<string>()

  ops(ops: Op[]) {
    for (const o of ops) {
      if (!isOp(o) || o.op !== 'txt') continue
      this.text.add(`${o.el} ${o.sd}`)
      if (o.ins) this.text.add(`${o.el} ${o.l}.${o.a}`)
      for (const id of o.del ?? []) this.text.add(`${o.el} -${id}`)
    }
  }

  part(S: DocShape, doc: SyncDoc, state: SyncStateJSON) {
    for (const p of splitSnapshot(S, doc, state, Infinity).parts) for (const h of p.hashes) this.nodes.add(h)
    for (const [el, t] of Object.entries(state.txt ?? {})) {
      this.text.add(`${el} ${t.sd}`)
      for (const k of t.toks) {
        if (k.id[0] !== 's') this.text.add(`${el} ${k.id.slice(0, k.id.lastIndexOf('.'))}`)
        if (k.d) this.text.add(`${el} -${k.id}`)
      }
    }
  }

  /** Did every addition and deletion in this text come from the room? */
  hasText(el: string, t: Txt): boolean {
    return this.text.has(`${el} ${t.sd}`) && t.toks.every((k) =>
      (k.id[0] === 's' || this.text.has(`${el} ${k.id.slice(0, k.id.lastIndexOf('.'))}`)) && (!k.d || this.text.has(`${el} -${k.id}`)))
  }
}

/**
 * A snapshot as several smaller ones, each of about `max` characters of JSON.
 *
 * mergeSnapshot takes a snapshot as what its sender KNOWS: a node it does not
 * mention is left alone, never deleted. So a snapshot of some nodes is a
 * snapshot, and every shipped client merges one as it merges a whole one, in any
 * order and as often as it comes. Each node goes with all of its own records. A
 * child travels in `limbo`, where a snapshot carries a child whose parent is not
 * in sight: the receiver files it under its parent, or keeps it until that comes.
 *
 * `vv` stays empty. It says "I have shown you every op up to here", which no
 * single part does; claimed early, it would make a receiver skip ops it lacks.
 *
 * `lamport` is the newest stamp the part itself carries, which is as far as it
 * needs to move a receiver's clock. So a part depends on its nodes alone, and one
 * whose nodes have not changed is the same part again.
 *
 * A node over `max` is a part of its own. The edit history of a long text can be
 * past what a frame carries when the text is not: that node goes without it, which
 * is only right when the room has it (see `longTexts`).
 * `left` names the nodes no frame can carry.
 *
 * `longTexts` names the texts whose history does not fit and the room was not seen
 * to have. Sent as they are, they would lose to what others type in the old
 * history, or it to them: SyncEngine.resetText them first, and split again.
 *
 * Nodes the room has as they are (`room`) are not in any part.
 */
export function splitSnapshot(S: DocShape, doc: SyncDoc, state: SyncStateJSON, max: number, room?: RoomHas): { parts: SnapshotPart[]; left: string[]; longTexts: string[] } {
  const parts: SnapshotPart[] = [], left: string[] = [], longTexts: string[] = []
  let part!: SnapshotPart, size = 0
  /** Make room for one node, unless the room has it or no frame can carry it. */
  const fit = (id: string, record: unknown[]): boolean => {
    const json = stable([id, ...record]), h = hash(json), need = json.length + 100
    if (room?.nodes.has(h)) return false
    if (tooLargeForFrame(json)) { left.push(id); return false }
    if (!part || size + need > max) {
      part = {
        doc: { [S.parents]: [] } as unknown as SyncDoc,
        state: { v: SYNC_V, lamport: 0, vv: {}, regs: {}, pos: {}, births: {}, tombs: {}, txt: {}, stash: {}, limbo: {} },
        ids: [],
        hashes: [],
      }
      parts.push(part)
      size = 0
    }
    size += need
    part.ids.push(id)
    part.hashes.push(h)
    return true
  }

  // registers by node: "<node> <key>"
  const regs = new Map<string, Array<[string, SyncStateJSON['regs'][string]]>>()
  for (const [rk, r] of Object.entries(state.regs)) {
    const node = rk.slice(0, rk.indexOf(' '))
    if (!regs.has(node)) regs.set(node, [])
    regs.get(node)!.push([rk, r])
  }

  // the document's own fields: only one with a register is ever read, so each goes with its register
  const from = doc as unknown as Obj
  for (const [rk, r] of regs.get(DOC_NODE) ?? []) {
    const key = rk.slice(DOC_NODE.length + 1), dot = key.indexOf('.')
    const map = dot > 0 && S.maps.has(key.slice(0, dot)) ? key.slice(0, dot) : null
    const value = map ? (from[map] as Obj | undefined)?.[key.slice(dot + 1)] : from[key]
    if (!fit(rk, [value, r])) continue
    part.state.regs[rk] = r
    if (value === undefined) continue // a removal: the register says it, the absence is the value
    const to = part.doc as unknown as Obj
    if (map) (to[map] ??= {}) && ((to[map] as Obj)[key.slice(dot + 1)] = value)
    else to[key] = value
  }

  const tables = ['pos', 'births', 'tombs', 'txt', 'stash'] as const
  const add = (id: string, node: unknown, put: () => void) => {
    const own = regs.get(id) ?? []
    const records: Obj = {}
    for (const t of tables) {
      const v = (state[t] as Obj | undefined)?.[id]
      if (v !== undefined) records[t] = v
    }
    const record = () => [node, Object.fromEntries(own), records]
    if (records.txt && tooLargeForFrame(stable([id, ...record()]))) {
      const t = records.txt as Txt
      delete records.txt
      if (!room?.hasText(id, t) && !tooLargeForFrame(stable([id, ...record()]))) longTexts.push(id)
    }
    if (!fit(id, record())) return
    put()
    for (const [rk, r] of own) part.state.regs[rk] = r
    for (const [t, v] of Object.entries(records)) (part.state[t as (typeof tables)[number]] as Obj)[id] = v
  }
  const done = new Set<string>([DOC_NODE])
  const parents = (from[S.parents] as Obj[]) ?? []
  const kids = (p: Obj) => (S.children === null ? [] : ((p[S.children] as Obj[]) ?? []))
  for (const p of parents) {
    const id = p.id as string, shell = S.children === null ? p : { ...p, [S.children]: [] }
    done.add(id)
    add(id, shell, () => { ((part.doc as unknown as Obj)[S.parents] as Obj[]).push(shell) })
  }
  const child = (key: string, el: unknown) => {
    if (done.has(key)) return
    done.add(key)
    add(key, el, () => { (part.state.limbo as Obj)[key] = el })
  }
  for (const p of parents) for (const c of kids(p)) child(elKey(p.id as string, c.id as string), c)
  for (const [key, el] of Object.entries(state.limbo ?? {})) child(key, el)
  // what is left has records and no node: the deleted
  for (const id of new Set([...tables.flatMap((t) => Object.keys((state[t] as Obj | undefined) ?? {})), ...regs.keys()])) {
    if (!done.has(id)) add(id, undefined, () => {})
  }
  for (const { state: s } of parts) {
    let top = 0
    const see = (r?: Reg) => { if (r && r[0] > top) top = r[0] }
    for (const t of [s.regs, s.births, s.tombs]) Object.values(t).forEach(see)
    for (const p of Object.values(s.pos)) see(p.r)
    for (const kept of Object.values(s.stash)) Object.values(kept).forEach((x) => see(x.r))
    for (const t of Object.values(s.txt ?? {})) {
      see(t.sd)
      for (const k of t.toks) { const l = parseInt(k.id.replace(/^s/, ''), 10); if (l > top) top = l }
    }
    s.lamport = top
  }
  return { parts, left, longTexts }
}
