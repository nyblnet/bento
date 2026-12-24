// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Who vouched" for a person in the People panel, as data. COPIED from
// slides/src/editor/vouchstate.ts (bento/id P1, option-G tiers) with two
// changes only: the kernel's two pure bindings are copied below instead of
// imported, and `failed` has one more reason, 'noagent'. The decision itself,
// every rule and its reasons, is slides'; read the header there. It belongs in
// kernel/src/ui, shared by every app, and should be lifted there (a kernel
// change, serialized) rather than copied a third time.
//
// In short: NO ✓ WITHOUT THE MARKER (the answer's own `fields === 'g1'`); a
// revocation or a changed binding only ever takes the ✓ away, so it is shown
// with or without it; malformed time fields are "couldn't check"; the name a
// verified row shows is the answer's `email`, never its `name`; and
// 'unproven' (SyncSession.resolvePeer) is its own state.
//
// No DOM: scripts/test-talk-people.ts runs it under plain node.

// The kernel's two pure bindings, COPIED rather than imported: an app importing
// identity.ts is pinned by scripts/test-identity.ts to slides' People panel
// alone (docs/DECISIONS.md, the bento/id P1 entry), and this copy must not
// widen that pin. scripts/test-talk-people.ts holds both copies equal to the
// kernel's, so they cannot drift.
/** kernel/src/identity.ts RESOLVED_FIELDS: the completeness marker */
export const RESOLVED_FIELDS = 'g1'
/** kernel/src/identity.ts VOUCHED_BY_MAX */
const VOUCHED_BY_MAX = 80
const VOUCHER_RE = /^[a-z0-9](?:[a-z0-9.:-]*[a-z0-9])?$/
/** kernel/src/identity.ts isVoucher: a bare voucher, no qualifier text */
export function isVoucher(v: unknown): v is string {
  return typeof v === 'string' && v.length <= VOUCHED_BY_MAX && VOUCHER_RE.test(v)
}

export type Tier = 'passkey' | 'native'

export type VouchState =
  | { kind: 'checking' }
  | {
      kind: 'verified'
      name: string
      /** vouchedBy, a bare voucher (isVoucher) */
      via: string
      tier: Tier
      newAccount: boolean
      /** when the account last changed, if the panel should say so */
      changedOn: number | null
      /** since when the address is unconfirmed, while the agent says so */
      unconfirmedOn: number | null
    }
  | { kind: 'changed'; name: string; via: string }
  | { kind: 'revoked'; incident: boolean; deleted?: true }
  | { kind: 'unverified' }
  | { kind: 'unproven' }
  /** 'incomplete': the answer lacks the marker, so it may have lost fields;
   *  'consent': our own whoami has not answered an identity in this open, so
   *  the host checks nobody (vouch.ts); 'noagent' (talk only): the person
   *  proved an identity key, but this app asks no identity agent (vouch.ts) */
  | { kind: 'failed'; why?: 'incomplete' | 'consent' | 'noagent' }

const DAY = 86_400_000
/** "new account" is shown for this long after setup (G5). */
export const NEW_ACCOUNT_MS = 14 * DAY
/** "account changed on <date>" is shown for this long after a roster change. */
export const CHANGED_SHOWN_MS = 7 * DAY
/** ... and this long after a reset by the directory (maintainer, 2026-11-12). */
export const RESET_SHOWN_MS = 30 * DAY
/** The longest name the panel shows. */
export const NAME_MAX = 80

// Nothing shown may reorder, hide or blank out text: by Unicode category, not a
// list of known characters. Controls (Cc), format characters (Cf: bidi marks,
// zero-width, soft hyphen, tag characters), private use (Co), unassigned (Cn),
// line and paragraph separators, every default-ignorable code point, and the
// Hangul fillers, letters that render as blank space (default-ignorable
// already; listed so the intent survives a change to that property), and the
// Braille blank, which renders blank too.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u115F\u1160\u3164\uFFA0\u2800]/gu
// tick-like marks (escaped, so they survive editing): no name, typed or verified, may draw its own
const TICKS = /[\u2713\u2714\u2705\u2611\u2612\u2757\u221A\u237B\u{1F5F8}\u{1F5F9}\u{10102}\u{1FBB1}]/gu

const tidy = (s: string) => s.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()

/** Agent-supplied text made safe to show: no invisible or bidi characters, bounded. */
export function cleanText(s: unknown, max: number): string {
  if (typeof s !== 'string') return ''
  const c = tidy(s)
  return c.length > max ? c.slice(0, max - 1) + '…' : c
}

/** A name, typed or the account's own display name, with any tick marks
 *  removed so it can't pose as a ✓. */
export function claimedName(s: unknown): string {
  return typeof s === 'string' ? cleanText(s.replace(TICKS, ''), NAME_MAX) : ''
}

/** the latest instant a Date can hold; a larger number would render "Invalid Date" */
const MAX_TIME = 8.64e15
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_TIME
/** present and not a time: a field whose absence is the stronger claim cannot
 *  be read as absent when it holds something else */
const malformed = (v: unknown) => v !== undefined && !isTime(v)

/** the marker, read as the answer's own data property: an inherited one (a
 *  polluted Object.prototype, an answer built on a prototype that carries it)
 *  or an accessor never counts, since this is the one gate meant to fail closed */
const ownMarker = (a: object) => { const d = Object.getOwnPropertyDescriptor(a, 'fields'); return d !== undefined && 'value' in d && d.value === RESOLVED_FIELDS }

/**
 * Validate an agent answer: anything malformed is a failure, never a ✓.
 * `now` is this device's clock (the windows are display windows; the agent
 * already enforced every validity rule on the directory's clock).
 */
export function stateFromAnswer(r: unknown, now: number): VouchState {
  // an answer whose field read throws (a getter, a Proxy) is a failure, never
  // a row stuck on "checking…"
  try { return decide(r, now) } catch { return { kind: 'failed' } }
}

/** What SyncSession.resolvePeer said, as a state: 'unproven' is never looked up. */
export function stateFromResolve(r: unknown, now: number): VouchState {
  return r === 'unproven' ? { kind: 'unproven' } : stateFromAnswer(r, now)
}

function decide(r: unknown, now: number): VouchState {
  if (r === null) return { kind: 'unverified' }
  if (!r || typeof r !== 'object') return { kind: 'failed' }
  const a = r as Record<string, unknown>
  // revocation outranks everything: a revoked sign-in never shows a ✓
  // `revoked` is typed here and nowhere else (the kernel passes the host's
  // answer through), so anything but absent or false, null and 0 included, is
  // read as present: a known value is a revocation, anything else couldn't check
  const rv = a.revoked
  if (rv !== undefined && rv !== false) {
    if (rv === true || rv === 'signout') return { kind: 'revoked', incident: false }
    if (rv === 'incident') return { kind: 'revoked', incident: true }
    if (rv === 'deleted') return { kind: 'revoked', incident: false, deleted: true }
    return { kind: 'failed' }
  }
  // the address from the verified chain (A5), never `name`
  const name = claimedName(a.email)
  const via = a.vouchedBy
  // a changed binding is one of the original six fields and only ever takes
  // the ✓ away, so like a revocation it is shown with or without the marker
  if (a.changed === true) return name && isVoucher(via) ? { kind: 'changed', name, via } : { kind: 'failed' }
  // a ✓ needs an answer that says it carries every field that applies, as its
  // OWN data property: never inherited, never a getter
  if (!ownMarker(a)) return { kind: 'failed', why: 'incomplete' }
  if (!name || !isVoucher(via) || a.changed !== false) return { kind: 'failed' }
  if (malformed(a.resetAt) || malformed(a.rosterChangedAt) || malformed(a.unconfirmedSince)) return { kind: 'failed' }
  const tier: Tier = a.tier === 'native' ? 'native' : 'passkey'
  const since = a.accountSince
  const newAccount = !isTime(since) || now - since < NEW_ACCOUNT_MS
  let changedOn: number | null = null
  if (isTime(a.resetAt) && now - a.resetAt < RESET_SHOWN_MS) changedOn = a.resetAt
  if (isTime(a.rosterChangedAt) && now - a.rosterChangedAt < CHANGED_SHOWN_MS &&
    (changedOn === null || a.rosterChangedAt > changedOn)) changedOn = a.rosterChangedAt
  const unconfirmedOn = isTime(a.unconfirmedSince) ? a.unconfirmedSince : null
  return { kind: 'verified', name, via, tier, newAccount, changedOn, unconfirmedOn }
}
