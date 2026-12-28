// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Which of the "people" here are this same person, in another tab of this
// browser.
//
// THE PROBLEM. Two tabs of one file keep in step over BroadcastChannel, and
// the session reports every other tab as a peer, each with an actor id of its
// own. Without this, opening your own saved copy beside the original showed a
// coloured stranger ("G", for Guest), a "1" on Share and somebody else's
// selection ring: your own other tab, presented as a colleague.
//
// THE ANSWER, WITHOUT THE WIRE. Every tab writes its own actor id into this
// browser's localStorage (TABS_KEY), and a peer whose actor id is in that list
// is one of this browser's own tabs. Nothing is sent: a peer on another machine
// cannot write into this browser's storage, so it cannot pass itself off as
// "you" (a marker carried in presence could simply be copied by anybody in the
// room). Two browser profiles, or two people, have separate storage and stay
// people to each other. Without storage nothing is recognised, and every tab
// is shown as before: a person.
//
// The list is bounded: entries are refreshed while a tab is open and dropped
// when older than STALE_MS, and at most MAX_TABS are kept. Actor ids are
// random per tab and never reused, so an entry a closed tab left behind names
// nobody.

import { lsGet, lsSet } from '../../kernel/src/storage.ts'

export const TABS_KEY = 'bento-draw-tabs'
/** an entry not refreshed for this long is dropped */
export const STALE_MS = 60 * 60 * 1000
/** a tab refreshes its own entry this often (a hidden tab's timers are slowed
 *  to about once a minute, well inside STALE_MS) */
export const REFRESH_MS = 10 * 60 * 1000
export const MAX_TABS = 64

export interface TabStore { get(key: string): string | null; set(key: string, value: string): unknown }
const local: TabStore = { get: lsGet, set: lsSet }

const ACTOR = /^[A-Za-z0-9_-]{1,64}$/

/** The list as stored, read strictly: anything malformed is no entry. */
export function readTabs(store: TabStore = local, now = Date.now()): Map<string, number> {
  const out = new Map<string, number>()
  let raw: unknown
  try { raw = JSON.parse(store.get(TABS_KEY) ?? 'null') } catch { return out }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [actor, at] of Object.entries(raw as Record<string, unknown>)) {
    if (!ACTOR.test(actor) || typeof at !== 'number' || !Number.isFinite(at)) continue
    if (now - at > STALE_MS) continue
    out.set(actor, at)
  }
  return out
}

/** Write (or refresh) this tab's entry; stale entries go, the newest MAX_TABS stay. */
export function noteTab(actor: string, store: TabStore = local, now = Date.now()): Map<string, number> {
  const tabs = readTabs(store, now)
  if (ACTOR.test(actor)) tabs.set(actor, now)
  const kept = [...tabs].sort((a, b) => b[1] - a[1]).slice(0, MAX_TABS)
  try { store.set(TABS_KEY, JSON.stringify(Object.fromEntries(kept))) } catch { /* no storage: nothing is recognised */ }
  return new Map(kept)
}

/**
 * This browser's other tabs, as a live answer: `has(actor)` is true for a peer
 * that is one of them. Re-read when another tab writes the list (the
 * 'storage' event), so a tab that announced itself before it wrote its entry
 * is recognised a moment later; `onChange` repaints then.
 */
export class OwnTabs {
  private known = new Map<string, number>()
  private readonly me: string
  onChange: () => void = () => {}

  constructor(me: string) {
    this.me = me
    this.known = noteTab(me)
    setInterval(() => { this.known = noteTab(me) }, REFRESH_MS)
    addEventListener('storage', (e: StorageEvent) => {
      if (e.key !== TABS_KEY && e.key !== null) return
      this.known = readTabs()
      this.onChange()
    })
  }

  /** Read the list again (somebody new arrived: they may have written it
   *  after this tab last looked). */
  refresh(): void { this.known = readTabs() }

  /** Is `actor` one of this browser's own tabs (and not this one)? */
  has(actor: string): boolean {
    return actor !== this.me && this.known.has(actor)
  }
}
