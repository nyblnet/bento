// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Who vouched" for a collaborator in the People panel (bento/id P1, with the
// option-G tiers). What may be said is decided in vouchstate.ts; this file asks
// the identity agent and paints the answer.
//
// SHARED BY THE APPS (moved here from slides). It paints into elements the app's
// own panel made, with the class names `vouched`, `vouch-name`, `vouch`, `vouch-tag`
// and `vouch-flag`, which the app styles; the words come through the app's `t`. It
// is the one file that may ask the host for an agent (scripts/test-identity.ts).
//
// The panel never verifies anything itself. It asks the agent the host provides
// (kernel/src/identity.ts `resolve`) and shows the answer in one of these
// states, all honest about what is and is not known:
//
//   verified    "✓ via <voucher>", plus "unconfirmed since <date>",
//               "(passkey sign-in)", "new account" and "account changed on
//               <date>" where they apply
//   changed     the binding differs from the one this device saw before: no ✓
//   revoked     "this sign-in was revoked": no ✓; after an incident the room
//               owner also sees a flag on the row; "account deleted" when the
//               agent says its own account was deleted
//   unverified  the agent knows nobody by that key (or its proof forks,
//               or names another key: the resolver answers null)
//   unproven    the person has not proven, in this session, that they hold
//               the identity key they name
//   failed      the agent errored, was malformed, did not answer in time, or
//               its answer lacks the marker saying it carries every field
//   checking    waiting for the agent
//
// THE PROOF RULE (security-ruling ID3, A4). An identity proof is public
// certificates, so anyone in the room can copy one. A peer is looked up ONLY
// through the session (`session.resolvePeer(actor, agent)`), which asks the
// agent only about an identity that actor proved, in this session, it holds
// (idproof.ts), and answers 'unproven' without asking otherwise. Never a field
// of the peer: a peer's presence is whatever that peer sent. The one lookup beside
// it is this person's own row (decorateSelf): the identity the session itself carries.
//
// IDENTITY IS NOT MEMBERSHIP. The identity key is the person's bento/id device
// key, not the room member key. A ✓ says who the person is; it never says they
// may edit, and nothing here reads or grants a role: the role and the ✕ remove
// control still come from the member key (`session.keyProven`). A reader's ✓
// is shown like anyone else's (maintainer, 2026-11-29).
//
// ONE OPEN, ONE SET OF ANSWERS. Answers are kept only for the open they were
// given in (the session and the document), and all of them are forgotten as
// soon as a peer proves an identity or a proof the panel has not seen before:
// the host's resolver judges each device against the longest chain it holds
// (ruling A3), so a second device of the same account arriving can change the
// first one's answer.
//
// NO GRACE, NO FLASH. A row reads what the session reports at the moment it
// is built: a peer whose identity the session no longer proves is "not
// verified" at once. The session keeps an actor's previous verdict while it
// verifies the next beat and records the new one in a single step, so a panel
// rebuilt inside that window (by the same beat's member-key verdict) still sees
// a peer who keeps proving as proven.
//
// OUR OWN IDENTITY goes out through `session.useIdentity(agent)` (slides' editor.ts),
// once per open, only while the deck is live: whoami is the host's consent.
// The host resolves peers only after that consent in this open (ruling R3:
// before it, every answer is null), so until whoami has answered an identity
// the panel asks nothing and a proven peer reads "couldn't check" (why
// 'consent'), never "not verified": a null then would mean nothing. Nothing is
// ever sent while a whoami prompt is pending, so no answer waits behind it.
//
// ON WHERE THERE IS AN AGENT: nothing here runs unless the host exposes one
// (identityAgent() is null on file://, on bento.page and in every host that has
// none), so there the People panel is unchanged. localStorage
// `bento-people-vouch` = 'off' turns it off even then: a viewer's and QA's
// kill switch. Where an agent IS present, a ✓ still needs an answer carrying
// the completeness marker (vouchstate.ts), so a host whose relay drops fields
// shows "couldn't check", never a ✓ it cannot back.
import { identityAgent, type IdentityAgent, type IdentityProof, type ResolvedIdentity } from '../identity.ts'
import { lsGet } from '../storage.ts'
import type { OwnIdentity } from '../sync/session.ts'
import { claimedName, stateFromResolve, type VouchState } from './vouchstate.ts'

export type { VouchState } from './vouchstate.ts'

/** How long the agent gets to answer before the row says it could not check. */
export const RESOLVE_TIMEOUT_MS = 5000
/** A settled answer is reused this long; a failure is retried sooner. */
const TTL_OK_MS = 30_000
const TTL_FAIL_MS = 5_000

export function vouchEnabled(): boolean {
  try { return lsGet('bento-people-vouch') !== 'off' } catch { return false }
}

/** The agent to ask, or null when the kill switch is on or the host has none. */
export function vouchAgent(): IdentityAgent | null {
  return vouchEnabled() ? identityAgent() : null
}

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

/** The answers of one open: one session, one document, one agent. */
interface Open {
  src: PeerIdentities
  docId: string
  agent: IdentityAgent
  /** bumped whenever the answers are forgotten: a late answer of an older set is dropped */
  gen: number
  cache: Map<string, { at: number; state: VouchState }>
  inflight: Map<string, Promise<VouchState>>
  /** each actor's last proven identity (pub and proof fingerprint) the panel saw */
  seen: Map<string, string>
  /** whoami answered an identity in this open: the host will resolve peers */
  own: boolean
}
let open: Open | null = null

/**
 * The People panel's resolver for this open. Call it once per panel render
 * with every peer's actor; it starts afresh for another session, document or
 * agent, and forgets every answer when the proven identities changed.
 */
export function vouchOpen(src: PeerIdentities, docId: string, agent: IdentityAgent, actors: string[], own: boolean): void {
  if (!open || open.src !== src || open.docId !== docId || open.agent !== agent || open.own !== own) {
    open = { src, docId, agent, own, gen: 0, cache: new Map(), inflight: new Map(), seen: new Map() }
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
    if (open.seen.get(a) !== key) { open.seen.set(a, key); fresh = true }
  }
  if (fresh) {
    open.gen++
    open.cache.clear()
    open.inflight.clear()
  }
}

/** What to show right now for an actor, without waiting. */
function cachedState(o: Open, actor: string): VouchState | undefined {
  const c = o.cache.get(actor)
  if (!c) return undefined
  const ttl = c.state.kind === 'failed' ? TTL_FAIL_MS : TTL_OK_MS
  return Date.now() - c.at < ttl ? c.state : undefined
}

/** Ask, through the session, who `actor` is. Never rejects; a rejection, a
 *  malformed answer and a timeout are all `failed`. */
function resolveActor(o: Open, actor: string, ask: () => Promise<unknown> = () => o.src.resolvePeer(actor, o.agent)): Promise<VouchState> {
  const hit = cachedState(o, actor)
  if (hit) return Promise.resolve(hit)
  const pending = o.inflight.get(actor)
  if (pending) return pending
  const gen = o.gen
  const p = new Promise<VouchState>((done) => {
    const timer = setTimeout(() => done({ kind: 'failed' }), RESOLVE_TIMEOUT_MS)
    let call: Promise<unknown>
    try { call = Promise.resolve(ask()) } catch { call = Promise.reject(new Error('resolve threw')) }
    call.then((r) => done(stateFromResolve(r, Date.now())), () => done({ kind: 'failed' })).finally(() => clearTimeout(timer))
  }).then((state) => {
    // kept only for the set of identities it was given for; 'unproven' is
    // never kept (the next beat may prove it)
    if (open === o && o.gen === gen) {
      if (state.kind !== 'unproven') o.cache.set(actor, { at: Date.now(), state })
      o.inflight.delete(actor)
    }
    return state
  })
  o.inflight.set(actor, p)
  return p
}

type T = (key: string, vars?: Record<string, string | number>) => string

function day(at: number, loc: string): string {
  const d = new Date(at)
  try { return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric' }).format(d) }
  catch { return d.toDateString() }
}

export interface PaintOpts {
  t: T
  /** the UI locale, for dates */
  locale: string
  /** the row shows the ✏️ editing mark */
  editing?: boolean
  /** this person's own row */
  self?: boolean
  /** the name is their address, not one they typed (presence `unnamed`) */
  unnamed?: () => boolean
  /** the flag is a control of its own: pressed, the app says its sentence (the row must not be a button itself) */
  onFlag?: () => void
  /** the flag's sentence after an incident, where the document is no deck */
  incident?: string
  /** the row to flag for the room owner after an incident; null when the
   *  viewer is not the owner */
  ownerRow?: HTMLElement | null
}

/** Paint one state into the row's name element. `claimed` is what the person
 *  typed; a verified address (A5) replaces it, with the typed name kept in the tooltip. */
export function paintVouch(who: HTMLElement, claimed: string, state: VouchState, o: PaintOpts): void {
  const { t } = o
  const mark = document.createElement('span')
  mark.className = 'vouch'
  mark.dataset.vouch = state.kind
  const tags: HTMLElement[] = []
  const tag = (kind: string, text: string, tip: string) => {
    const s = document.createElement('span')
    s.className = 'vouch-tag'
    s.dataset.tag = kind
    s.textContent = text
    s.title = tip
    tags.push(s)
    return tip
  }
  const label = (txt: string) => { mark.textContent = txt }
  const tips: string[] = []
  // an address nobody confirmed is not what they typed, but it is no more than what their copy says
  const bare = o.unnamed?.() ? t('Nothing here confirms this address. It is only what their copy says.') : null
  const shown = (state.kind === 'verified' || state.kind === 'changed') ? state.name : claimed
  // The name sits in its own direction-isolated span that alone takes the
  // ellipsis, so no name (long, right-to-left, or one that reads like a voucher)
  // can push the mark or the tags out of sight: they wrap below it instead.
  const nameEl = document.createElement('span')
  nameEl.className = 'vouch-name'
  nameEl.dir = 'auto'
  nameEl.textContent = o.self ? `${shown} (${t('you')})` : o.editing ? `${shown} ✏️` : shown
  who.classList.add('vouched')
  who.replaceChildren(nameEl) // also clears any earlier mark
  switch (state.kind) {
    case 'checking': label(t('checking…')); break
    case 'verified':
      label(t('✓ via {via}', { via: state.via }))
      tips.push(o.self || state.name === claimed ? t('Verified by {via}', { via: state.via })
        : t('Verified by {via} — they call themselves “{claimed}” in this session', { via: state.via, claimed }))
      // the address part of the ✓ is qualified, first: it may no longer reach them
      if (state.unconfirmedOn !== null) {
        const date = day(state.unconfirmedOn, o.locale)
        tips.push(tag('unconfirmed', t('unconfirmed since {date}', { date }),
          t('Their email address hasn’t been confirmed since {date}, so it may no longer reach them. The sign-in itself is verified.', { date })))
      }
      if (state.tier === 'passkey') {
        tips.push(tag('passkey', t('(passkey sign-in)'),
          t('Signed in with a passkey only, in a browser or on a new device. This kind of sign-in lasts up to a week.')))
      }
      if (state.newAccount) tips.push(tag('new', t('new account'), t('This account was set up less than 14 days ago.')))
      if (state.changedOn !== null) {
        const date = day(state.changedOn, o.locale)
        tips.push(tag('changed', t('account changed on {date}', { date }),
          t('Who can sign in to this account changed on {date}. If you didn’t expect that, check with them.', { date })))
      }
      break
    case 'changed':
      label(t('⚠ changed'))
      tips.push(t('This person’s verified identity differs from the one this device saw before. Check with them before you trust it.'))
      break
    case 'revoked':
      label(state.deleted ? t('account deleted') : t('this sign-in was revoked'))
      tips.push(bare ?? t('This sign-in was revoked, so their name is only what they typed.'))
      break
    case 'unverified':
      label(t('not verified'))
      tips.push(bare ?? t('Nothing vouches for this person’s name — it is only what they typed.'))
      break
    case 'unproven':
      label(t('not verified'))
      tips.push(bare ?? t('This person’s key can’t be checked yet, so their name is only what they typed.'))
      break
    case 'failed':
      label(t('couldn’t check'))
      tips.push(state.why === 'incomplete'
        ? t('The app this file is open in didn’t pass on everything the identity service said, so nothing here is vouched for. Updating that app may fix it.')
        : state.why === 'consent'
          ? t('You haven’t chosen to use your own identity in this file, so nobody here can be checked.')
          : t('The identity service didn’t answer. Try again in a minute.'))
      break
  }
  mark.title = tips.join('\n')
  who.append(mark, ...tags)
  // the room owner's flag: a key revoked by the incident lever may have acted
  // here without its owner. One chip on the row, beside the remove control.
  const row = o.ownerRow
  if (row) {
    row.querySelector(':scope > .vouch-flag')?.remove()
    if (state.kind === 'revoked' && state.incident) {
      const flag = document.createElement(o.onFlag ? 'button' : 'span')
      flag.className = 'vouch-flag'
      flag.textContent = '!'
      flag.title = o.incident ?? t('This sign-in was revoked after a security incident. What this key did in this deck may not have been them: keep them, or remove this device with ✕.')
      if (o.onFlag) { (flag as HTMLButtonElement).type = 'button'; flag.setAttribute('aria-label', flag.title); flag.addEventListener('click', o.onFlag) }
      const kick = row.querySelector(':scope > .kick')
      if (kick) row.insertBefore(flag, kick)
      else row.appendChild(flag)
    }
  }
}

/** Decorate a People row: show what is known now, then upgrade it when the
 *  agent answers. Call vouchOpen for this render first. */
export function decoratePeer(who: HTMLElement, claimed: string, actor: string, o: PaintOpts): void {
  const name = claimedName(claimed)
  const op = open
  if (!op || !op.src.peerIdentity(actor)) {
    paintVouch(who, name, { kind: 'unproven' }, o)
    return
  }
  // our own consent first: before it the host answers every peer null
  if (!op.own) { paintVouch(who, name, { kind: 'failed', why: 'consent' }, o); return }
  const hit = cachedState(op, actor)
  paintVouch(who, name, hit ?? { kind: 'checking' }, o)
  if (hit) return
  void resolveActor(op, actor).then((s) => { if (who.isConnected) paintVouch(who, name, s, o) })
}

/** No actor's name begins so: our own answers are kept under it and our key. */
const SELF = 'self '

/** How often an open panel looks whether its own row still says what is so. */
const SELF_LOOK_MS = 500

/**
 * Decorate this person's OWN row with what the others see of them: the host is asked about the identity this copy
 * carries exactly as a peer's host is (key and proof), and the answer is painted by the same rules. Without one (no
 * agent, "Not here", sharing stopped) the row stays as it was; `lapsed` (the host wants them to confirm it's them, or
 * they stopped using it here) reads "not verified", as it does to everybody else. Call vouchOpen for this render first,
 * and this after the peers' rows: the host then knows what they brought when it answers about us.
 *
 * The row never asks whoami: to the host a whoami answered null is final for the open, so a question asked only to
 * paint a row could end the identity. The session holds the current key and proof, new ones after "Confirm it's you".
 *
 * Nobody else's beat repaints the panel when this person is alone, so the row looks again by itself while it is shown.
 */
export function decorateSelf(who: HTMLElement, claimed: () => string, mine: () => OwnIdentity | null, o: PaintOpts): void {
  const op = open
  if (!op || !op.own) return
  const own = { ...o, self: true }
  let shown = ''
  const paint = (id: string, state: VouchState) => { shown = id; paintVouch(who, claimedName(claimed()), state, own) }
  const look = () => {
    const me = mine()
    if (!me) { if (shown) { shown = ''; who.classList.remove('vouched'); who.textContent = `${claimed()} (${o.t('you')})` } return }
    if (me.beats !== 'proven') {
      // the name too: an old proof keeps the address, a refusal takes it away
      const id = `${me.beats} ${claimed()}`
      if (shown !== id) paint(id, { kind: me.beats === 'lapsed' ? 'unproven' : 'checking' })
      return
    }
    const key = SELF + me.pub, hit = cachedState(op, key)
    if (hit) { if (shown !== key) paint(key, hit); return }
    if (shown !== key) paint(key, { kind: 'checking' })
    // what is shown stays while it is asked again; an answer counts only if it is still about what this copy carries
    void resolveActor(op, key, () => op.agent.resolve({ pub: me.pub, proof: me.proof })).then((s) => { if (shown === key && mine()?.beats === 'proven') paint(key, s) })
  }
  look()
  const timer = setInterval(() => { if (!who.isConnected || open !== op) clearInterval(timer); else look() }, SELF_LOOK_MS)
}
