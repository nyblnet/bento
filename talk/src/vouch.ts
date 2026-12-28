// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Who vouched" for a person here now: ask, through the live session, and keep
// the answers of one open. ADAPTED from slides/src/editor/vouch.ts (bento/id
// P1); the rules and their reasons are in that file's header and are not
// restated in full here. It should be lifted into kernel/src/ui with slides'
// copy rather than kept twice.
//
// What is the same as slides:
//   - THE PROOF RULE. A person is looked up ONLY through the session
//     (`resolvePeer(actor, agent)`), which asks about an identity that actor
//     proved, in this session, it holds, and answers 'unproven' otherwise.
//     Never a field of the peer's presence: that is whatever the peer sent.
//   - IDENTITY IS NOT MEMBERSHIP. A ✓ says who someone is, never what they
//     may do; the role comes from the member key (session.keyProven), in
//     people.ts, and nothing here reads or grants one.
//   - ONE OPEN, ONE SET OF ANSWERS, forgotten whenever a peer proves a new
//     identity or proof; a failure is retried sooner than a success is.
//   - NO GRACE, NO FLASH: a row reads what the session reports when it is built.
//
// What is different: THIS FILE NEVER ASKS FOR AN AGENT. `identityAgent()` is
// pinned by scripts/test-identity.ts to one caller, slides' People panel
// (docs/DECISIONS.md, bento/id P1), so whether talk may call it is the
// maintainer's to rule. Until then main.ts hands `null`, the session never
// carries this person's own identity (no useIdentity), and a person who
// proves one anyway (another build) reads "couldn't check" ('noagent'), never
// a ✓. Everything below works unchanged with an agent once one is handed in;
// scripts/test-talk-people.ts drives it with a fake.

import type { IdentityAgent, IdentityProof, ResolvedIdentity } from '../../kernel/src/identity.ts'
import { claimedName, stateFromResolve, type VouchState } from './vouchstate.ts'

export type { VouchState } from './vouchstate.ts'

/** How long the agent gets to answer before the row says it could not check. */
export const RESOLVE_TIMEOUT_MS = 5000
/** A settled answer is reused this long; a failure is retried sooner. */
const TTL_OK_MS = 30_000
const TTL_FAIL_MS = 5_000

/** What the panel needs from the live session (SyncSession). */
export interface PeerIdentities {
  peerIdentity(actor: string): { pub: string; proof: IdentityProof } | null
  resolvePeer(actor: string, agent: IdentityAgent): Promise<ResolvedIdentity | null | 'unproven'>
}

/** A short fingerprint of a proof, for noticing that one changed (not a security check). */
function fingerprint(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36) + ':' + s.length
}

/**
 * The answers of one open: one session, one document, one agent. A class, not
 * slides' module singleton, so the node rig can hold several side by side.
 */
export class Vouches {
  private src: PeerIdentities | null = null
  private docId = ''
  private agent: IdentityAgent | null = null
  /** whoami answered an identity in this open: the host will resolve peers */
  private own = false
  /** bumped whenever the answers are forgotten: a late answer of an older set is dropped */
  private gen = 0
  private cache = new Map<string, { at: number; state: VouchState }>()
  private inflight = new Map<string, Promise<VouchState>>()
  /** each actor's last proven identity (pub and proof fingerprint) seen */
  private seen = new Map<string, string>()
  private readonly now: () => number

  constructor(now: () => number = () => Date.now()) { this.now = now }

  /**
   * Call once per panel render with every peer's actor. Starts afresh for
   * another session, document, agent or consent, and forgets every answer when
   * the proven identities changed.
   */
  open(src: PeerIdentities, docId: string, agent: IdentityAgent | null, actors: string[], own: boolean): void {
    if (this.src !== src || this.docId !== docId || this.agent !== agent || this.own !== own) {
      this.src = src; this.docId = docId; this.agent = agent; this.own = own
      this.gen++
      this.cache = new Map(); this.inflight = new Map(); this.seen = new Map()
    }
    // a NEW identity or proof forgets every answer; one that drops out for a
    // moment (a beat being verified, a peer leaving) forgets nothing
    let fresh = false
    for (const a of actors) {
      const id = src.peerIdentity(a)
      if (!id) continue
      let p: string
      try { p = fingerprint(JSON.stringify(id.proof)) } catch { p = '?' }
      const key = `${id.pub}\u001f${p}`
      if (this.seen.get(a) !== key) { this.seen.set(a, key); fresh = true }
    }
    if (fresh) {
      this.gen++
      this.cache.clear()
      this.inflight.clear()
    }
  }

  private cached(actor: string): VouchState | undefined {
    const c = this.cache.get(actor)
    if (!c) return undefined
    const ttl = c.state.kind === 'failed' ? TTL_FAIL_MS : TTL_OK_MS
    return this.now() - c.at < ttl ? c.state : undefined
  }

  /**
   * What to show for `actor` right now, without waiting. When the answer is
   * not known yet this is 'checking', and `later` is called once with the
   * answer (never when the answer belongs to an older set).
   */
  stateOf(actor: string, later?: (s: VouchState) => void): VouchState {
    const src = this.src
    if (!src || !src.peerIdentity(actor)) return { kind: 'unproven' }
    if (!this.agent) return { kind: 'failed', why: 'noagent' }
    // our own consent first: before it the host answers every peer null
    if (!this.own) return { kind: 'failed', why: 'consent' }
    const hit = this.cached(actor)
    if (hit) return hit
    void this.resolve(actor).then((s) => later?.(s))
    return { kind: 'checking' }
  }

  /** Never rejects; a rejection, a malformed answer and a timeout are all `failed`. */
  private resolve(actor: string): Promise<VouchState> {
    const pending = this.inflight.get(actor)
    if (pending) return pending
    const src = this.src!, agent = this.agent!, gen = this.gen
    const p = new Promise<VouchState>((done) => {
      const timer = setTimeout(() => done({ kind: 'failed' }), RESOLVE_TIMEOUT_MS)
      let call: Promise<unknown>
      try { call = Promise.resolve(src.resolvePeer(actor, agent)) } catch { call = Promise.reject(new Error('resolve threw')) }
      call.then((r) => done(stateFromResolve(r, this.now())), () => done({ kind: 'failed' })).finally(() => clearTimeout(timer))
    }).then((state) => {
      // kept only for the set of identities it was asked for; 'unproven' is
      // never kept (the next beat may prove it)
      if (this.gen === gen) {
        if (state.kind !== 'unproven') this.cache.set(actor, { at: this.now(), state })
        this.inflight.delete(actor)
      }
      return state
    })
    this.inflight.set(actor, p)
    return p
  }
}

type T = (key: string, vars?: Record<string, string | number>) => string

function day(at: number, loc: string): string {
  const d = new Date(at)
  try { return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric' }).format(d) }
  catch { return d.toDateString() }
}

/** The words for one state: the short label, the tags beside it, and the
 *  explanation a tooltip gives. Every string is text, set with textContent. */
export interface VouchWords {
  label: string
  tags: { kind: string; text: string; tip: string }[]
  tip: string
}

/** What to say about a state. `claimed` is the name the person typed. */
export function vouchWords(claimed: string, state: VouchState, t: T, loc: string): VouchWords {
  const tags: VouchWords['tags'] = []
  const tips: string[] = []
  const tag = (kind: string, text: string, tip: string) => { tags.push({ kind, text, tip }); tips.push(tip) }
  let label = ''
  switch (state.kind) {
    case 'checking': label = t('checking…'); break
    case 'verified':
      label = t('✓ via {via}', { via: state.via })
      tips.push(state.name === claimed ? t('Verified by {via}', { via: state.via })
        : t('Verified by {via} — they call themselves “{claimed}” in this session', { via: state.via, claimed }))
      if (state.unconfirmedOn !== null) {
        const date = day(state.unconfirmedOn, loc)
        tag('unconfirmed', t('unconfirmed since {date}', { date }),
          t('Their email address hasn’t been confirmed since {date}, so it may no longer reach them. The sign-in itself is verified.', { date }))
      }
      if (state.tier === 'passkey') {
        tag('passkey', t('(passkey sign-in)'),
          t('Signed in with a passkey only, in a browser or on a new device. This kind of sign-in lasts up to a week.'))
      }
      if (state.newAccount) tag('new', t('new account'), t('This account was set up less than 14 days ago.'))
      if (state.changedOn !== null) {
        const date = day(state.changedOn, loc)
        tag('changed', t('account changed on {date}', { date }),
          t('Who can sign in to this account changed on {date}. If you didn’t expect that, check with them.', { date }))
      }
      break
    case 'changed':
      label = t('⚠ changed')
      tips.push(t('This person’s verified identity differs from the one this device saw before. Check with them before you trust it.'))
      break
    case 'revoked':
      label = state.deleted ? t('account deleted') : t('this sign-in was revoked')
      tips.push(t('This sign-in was revoked, so their name is only what they typed.'))
      break
    case 'unverified':
      label = t('not verified')
      tips.push(t('Nothing vouches for this person’s name — it is only what they typed.'))
      break
    case 'unproven':
      label = t('not verified')
      tips.push(t('This person’s key can’t be checked yet, so their name is only what they typed.'))
      break
    case 'failed':
      label = t('couldn’t check')
      tips.push(state.why === 'incomplete'
        ? t('The app this file is open in didn’t pass on everything the identity service said, so nothing here is vouched for. Updating that app may fix it.')
        : state.why === 'consent'
          ? t('You haven’t chosen to use your own identity in this file, so nobody here can be checked.')
          : state.why === 'noagent'
            ? t('This person proved an identity key, but bento/talk does not ask an identity service yet, so their name is only what they typed.')
            : t('The identity service didn’t answer. Try again in a minute.'))
      break
  }
  return { label, tags, tip: tips.join('\n') }
}

/** The name a row shows: a verified address replaces the typed name (A5). */
export function shownName(claimed: string, state: VouchState): string {
  return state.kind === 'verified' || state.kind === 'changed' ? state.name : claimedName(claimed)
}
