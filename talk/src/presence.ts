// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The People panel's decisions, as data: what is said when someone comes or
// goes, which role a person may be shown with, and which message rows may
// carry a ✓. No DOM, so scripts/test-talk-people.ts drives all of it in node.
// The painting is people.ts.

import { PresenceToasts, type PresencePeer } from './presencetoasts.ts'
import type { VouchState } from './vouchstate.ts'

// ─────────────────────────────────────────────────────── joined / left

/** Nobody already here is announced: what arrives this soon after opening (or
 *  after the live link comes back) is who was here, not who came. */
export const QUIET_MS = 4000
/** At most this many announcements in TOAST_WINDOW_MS; the rest are not said
 *  (the People panel still shows everyone). */
export const TOAST_CAP = 3
export const TOAST_WINDOW_MS = 20_000

export interface AnnouncerOpts {
  say: (kind: 'joined' | 'left', name: string) => void
  /** passed through to PresenceToasts */
  leaveGraceMs?: number
  rejoinQuietMs?: number
  maxRoom?: number
  quietMs?: number
  cap?: number
  windowMs?: number
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (id: unknown) => void
}

/**
 * "Ana joined" / "Ana left", said once per real arrival and departure
 * (PresenceToasts: a flap of a throttled tab is neither), never for the
 * people who were already here when this copy opened or reconnected, never
 * for this person's own other tabs (the caller leaves them out), and never
 * more than `cap` times in `windowMs`.
 */
export class Announcer {
  private inner: PresenceToasts
  private quietUntil: number
  private said: number[] = []
  private readonly o: AnnouncerOpts
  private readonly now: () => number

  constructor(o: AnnouncerOpts) {
    this.o = o
    this.now = o.now ?? (() => Date.now())
    this.quietUntil = this.now() + (o.quietMs ?? QUIET_MS)
    this.inner = this.make([])
  }

  private make(initial: PresencePeer[]): PresenceToasts {
    const o = this.o
    return new PresenceToasts({
      toast: (kind, name) => this.emit(kind, name),
      leaveGraceMs: o.leaveGraceMs, rejoinQuietMs: o.rejoinQuietMs, maxRoom: o.maxRoom,
      now: this.now, setTimer: o.setTimer, clearTimer: o.clearTimer,
    }, initial)
  }

  private emit(kind: 'joined' | 'left', name: string): void {
    const t = this.now(), win = this.o.windowMs ?? TOAST_WINDOW_MS
    this.said = this.said.filter((at) => t - at < win)
    if (this.said.length >= (this.o.cap ?? TOAST_CAP)) return
    this.said.push(t)
    this.o.say(kind, name)
  }

  /** Start a quiet window now: the live link has just (re)opened. */
  quiet(): void { this.quietUntil = this.now() + (this.o.quietMs ?? QUIET_MS) }

  /** The room as it is now (this person's own copies left out). */
  update(peers: PresencePeer[]): void {
    if (this.now() < this.quietUntil) {
      // whoever is here now was here: known, unannounced, nothing pending
      this.inner.dispose()
      this.inner = this.make(peers)
      return
    }
    this.inner.update(peers)
  }

  dispose(): void { this.inner.dispose() }
}

// ─────────────────────────────────────────────────────── roles

export type Role = 'owner' | 'editor' | 'viewer'

/**
 * The role a person may be shown with: only one their MEMBER key proves, in
 * this session, in a v2 room (session.keyProven). A role in presence is the
 * sender's own claim; unproven, it is not shown at all.
 */
export function provenRole(
  peer: { actor: string; pub?: string; role?: string },
  collabV: unknown,
  keyProven: (actor: string, pub: string) => boolean,
): Role | null {
  if (collabV !== 2 || typeof peer.pub !== 'string' || !peer.pub) return null
  if (peer.role !== 'owner' && peer.role !== 'editor' && peer.role !== 'viewer') return null
  let proven = false
  try { proven = keyProven(peer.actor, peer.pub) === true } catch { proven = false }
  return proven ? peer.role : null
}

// ─────────────────────────────────────────────────────── the ✓ on a message

/**
 * Which messages arrived while each person has been here, in this open.
 * History is a claim (anyone who can write can write any `by`), so a ✓ on a
 * message may only ever mean "someone verified is here, under this author,
 * and this message came while they are": never on what was already here when
 * they arrived, never on what says it was written before that.
 */
export class LiveRows {
  private before = new Map<string, { ids: Set<string>; at: number }>()

  /** `actor` is here: what is in the talk now is history for them. */
  arrived(actor: string, ids: Iterable<string>, at: number): void {
    if (!this.before.has(actor)) this.before.set(actor, { ids: new Set(ids), at })
  }

  /** `actor` has gone: a later return starts afresh. */
  left(actor: string): void { this.before.delete(actor) }

  isLive(actor: string, msg: { id: string; at: number }): boolean {
    const b = this.before.get(actor)
    return !!b && !b.ids.has(msg.id) && typeof msg.at === 'number' && msg.at >= b.at
  }
}

export interface TickPeer { actor: string; by?: string }

/**
 * The ✓ for a message row, or null. It needs a person here now who says they
 * write as `m.by`, whose identity is VERIFIED now, and the message to have
 * arrived while they are here. Two people here claiming the same author with
 * different verified names is no ✓ for either.
 *
 * `m.by` is only a claim: anyone who can write can post under any author id
 * while the verified person happens to be here. So the ✓ also needs the
 * message to have been CREATED by that very session (`writer`: the actor
 * of the op that inserted it, from the sync engine's births), and to be
 * unedited: an edit is a text change any writer can make, and nothing here
 * says whose it was. Unknown writer, no ✓.
 */
export function rowTick(
  m: { id: string; by: string; at: number; edited?: unknown },
  peers: TickPeer[],
  stateOf: (actor: string) => VouchState,
  live: LiveRows,
  writer: string | undefined,
): { name: string; via: string } | null {
  if (!writer || m.edited !== undefined) return null
  let tick: { name: string; via: string } | null = null
  for (const p of peers) {
    if (!p.by || p.by !== m.by) continue
    const s = stateOf(p.actor)
    if (s.kind !== 'verified') {
      // someone else here claims this author too and is not verified: the
      // author is not settled, so no ✓
      return null
    }
    if (tick && (tick.name !== s.name || tick.via !== s.via)) return null
    if (!live.isLive(p.actor, m)) return null
    tick = { name: s.name, via: s.via }
  }
  // the session that created it must be the verified one claiming this author
  if (tick && !peers.some((p) => p.actor === writer && p.by === m.by)) return null
  return tick
}
