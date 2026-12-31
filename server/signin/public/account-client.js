// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The account pages' seam with the bento/id directory: everything the sign-in
// host's OWN pages (/setup, /reset, /account) know about the directory's API,
// and the one place this host writes which account it is signed in to.
// (directory-client.js is the popup's seam: the enrolment bento/home asks for.)
//
// The pages' rules, each pinned by a rig row
// (scripts/test-signin-host.mjs, scripts/test-signin-host-pages.mjs):
//
// - `bento-id-account` is written in ONE place, remember(), and only with the
//   address the directory answered: after verifying a passkey assertion made on
//   this page (signInHere), or after a setup this page completed with a new
//   passkey (setUpAccount: its answer must be the first head of the account the
//   link was for, over the challenge of this very request). Never from a URL, a
//   message, a typed address or a link.
// - A reset writes nothing: its new passkey is not on the account until the
//   reset takes effect, 72 hours later.
// - These pages answer no message and post none. Account changes start here,
//   by the person, never because another page asked.
// - A member stops a waiting reset only after a confirmation screen that says
//   when the reset was asked for, over the kernel's `vrs.` text for the reset
//   the directory showed (vrsText is the kernel's buildVrs, byte for byte).
// - A passkey is added or removed only from the person's own press, one change
//   at a time, over the kernel's `ros.` text for the next head (rosText is the
//   kernel's buildRos, byte for byte). The directory decides everything; the
//   page asks for nothing that would leave the account without a passkey.
// - Which passkey the person used on this visit is kept in this page's memory
//   only (usedHere), never stored.
// - No WebAuthn Signal API call, and no recovery code: the web never makes one.
//
// The directory's routes (`/v1/roster/*`, `/v1/web/signin*`, `/v1/web/signout*`,
// server/directory) are used as they are; their contract is in
// scripts/lib/id-signin-directory-stub.mjs, which the rigs run against. The
// `wout.` text below is the kernel's layout (kernel/src/roster.ts buildWout).

import { DIRECTORY, b64u, challengeFor } from './directory-client.js'

export const RP_ID = 'id.bento.page'
export const ACCOUNT_KEY = 'bento-id-account'
const TIMEOUT = 120000

export const ROUTES = Object.freeze({
  /** POST {email} → 202, always the same answer: mails a setup link if the address can have one. */
  setupStart: '/v1/roster/setup/start',
  /** POST {email} → 202, always the same answer: mails a reset link if the address has an account. */
  resetStart: '/v1/roster/reset/start',
  /** POST {email} → 200 {challenge}: a sealed single-use 40-byte challenge for that address. */
  rosterChallenge: '/v1/roster/challenge',
  /** POST {email, ros, credId, assertion, reg?} → 202 {requestedAt, ripensAt}: the change waits; 200 {inForce: true}: a passkey removed itself. */
  rosterRequest: '/v1/roster/request',
  /** POST {email, token, dirNonce, reg} → 200 {ros}. */
  setup: '/v1/roster/setup',
  /** POST {email, token, dirNonce, reg} → 202 {ros, requestedAt, ripensAt}. */
  reset: '/v1/roster/reset',
  /** POST {} → 200 {nonce}: a sealed single-use 40-byte challenge for a sign-in. */
  signinChallenge: '/v1/web/signin/challenge',
  /** POST {nonce, assertion} → 200 {address, passkeys}: the account whose live passkey made the assertion, and its passkeys, for the person. */
  signin: '/v1/web/signin',
  /** GET ?e=<address> → 200 {…, pending: null | {kind, ros, requestedAt, ripensAt}}: the head and any waiting change. */
  roster: '/v1/roster',
  /** POST {email, text, credId, assertion} → 200 {done: 'stopped', removesAt?}: a member's passkey stops the waiting reset. */
  resetStop: '/v1/roster/reset/void',
  /** POST {address} → 200 {nonce, at}: a challenge bound to that account (501 from a directory that cannot sign browsers out yet). */
  signoutChallenge: '/v1/web/signout/challenge',
  /** POST {text, assertion} → 200 {ok: true, at}: every browser key of the account is revoked. */
  signout: '/v1/web/signout',
  /** GET ?e=<address> → 200 {ros, pending}: the account's current head (404 none, 410 deleted). */
  roster: '/v1/roster',
  /** POST {email} → 200 {challenge}: a sealed challenge of the deletion audience. */
  deleteChallenge: '/v1/roster/delete/challenge',
  /** POST {email, text, credId, assertion} → 202 {requestedAt, ripensAt}: the deletion waits 72 hours. */
  deleteRequest: '/v1/roster/delete',
})

/** A sealed directory challenge: 40 bytes, base64url. Never 32: a statement's challenge is a 32-byte hash. */
const SEALED = /^[A-Za-z0-9_-]{54}$/

/** A refusal the page can name. `reason` is shown to the rigs as data-reason. */
export class Refused extends Error {
  constructor(reason) { super(reason); this.reason = reason }
}

export const unb64u = (s) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** An address as the directory stores it, as far as this page can tell: printable ASCII, one @. */
export function isAddress(s) {
  return typeof s === 'string' && s.length >= 3 && s.length <= 254 && /^[!-~]+$/.test(s) && s.indexOf('@') > 0 && s.indexOf('@') === s.lastIndexOf('@') && !s.endsWith('@')
}

/** POST JSON as text/plain (a simple request, no preflight). Answers {status, body}; never throws for a status. */
async function post(route, body) {
  let r
  try {
    r = await fetch(DIRECTORY + route, {
      method: 'POST', body: JSON.stringify(body), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    })
  } catch {
    throw new Refused('network')
  }
  let j = null
  try { j = await r.json() } catch { j = null }
  if (r.status === 503 && j?.error === 'closed') throw new Refused('closed') // closed: whatever was asked, nothing happened
  return { status: r.status, body: j && typeof j === 'object' && !Array.isArray(j) ? j : {} }
}

/** The account this host is signed in to, from its own storage, or null. */
export function savedAccount() {
  try {
    const a = localStorage.getItem(ACCOUNT_KEY)
    return isAddress(a) ? a : null
  } catch {
    return null
  }
}

/** THE ONLY WRITE of ACCOUNT_KEY on this host. False when this browser keeps nothing for it. */
function remember(address) {
  try { localStorage.setItem(ACCOUNT_KEY, address); return true } catch { return false }
}

/**
 * The passkey's user handle: SHA-256("bento-dir/1/addr\n" + address), the name
 * of the account's storage in the directory, then 16 random bytes. A
 * discoverable sign-in returns it, which is how the directory finds the
 * account; the random tail makes every passkey's handle distinct, so making a
 * new one (a reset) never overwrites an older one on the same authenticator.
 */
async function userHandle(address) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bento-dir/1/addr\n' + address)))
  const out = new Uint8Array(48)
  out.set(h, 0)
  out.set(crypto.getRandomValues(new Uint8Array(16)), 32)
  return out
}

const assertionOf = (cred) => {
  const res = cred.response
  return {
    id: b64u(cred.rawId),
    userHandle: res.userHandle ? b64u(res.userHandle) : '',
    authenticatorData: b64u(res.authenticatorData),
    clientDataJSON: b64u(res.clientDataJSON),
    signature: b64u(res.signature),
  }
}

/** Mails a setup link (kind 'setup') or a reset link (kind 'reset'). The directory answers 202 whatever happened. */
export async function startLink(kind, address) {
  const r = await post(kind === 'reset' ? ROUTES.resetStart : ROUTES.setupStart, { email: address })
  if (r.status !== 202) throw new Refused(r.status === 400 ? 'bad-address' : 'directory')
}

/** THE ONLY `create` on this host: a new passkey for `address` over a sealed challenge, never on a device that holds one of `exclude`. */
async function newPasskey(address, nonce, exclude) {
  return navigator.credentials.create({
    publicKey: {
      rp: { id: RP_ID, name: 'bento/id' },
      user: { id: await userHandle(address), name: address, displayName: address },
      challenge: unb64u(nonce),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      excludeCredentials: exclude.map((id) => ({ type: 'public-key', id })),
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      attestation: 'none',
      timeout: TIMEOUT,
    },
  })
}

/**
 * A mailed link completed with a new passkey (G13): a fresh challenge for the
 * address, `create` for rp id.bento.page over it, then the link's route.
 * Answers {status, body}; the page decides what a status means. A completed
 * setup also has {account, kept}: the address the directory's answer names, now
 * remembered here, and whether this browser kept it.
 */
export async function completeLink(kind, address, token) {
  const c = await post(ROUTES.rosterChallenge, { email: address })
  const dirNonce = c.body.challenge
  if (c.status !== 200 || typeof dirNonce !== 'string' || !SEALED.test(dirNonce)) throw new Refused('directory')
  const cred = await newPasskey(address, dirNonce, [])
  const reg = { clientDataJSON: b64u(cred.response.clientDataJSON), authenticatorData: b64u(cred.response.getAuthenticatorData()) }
  const r = await send(kind === 'reset' ? ROUTES.reset : ROUTES.setup, { email: address, token, dirNonce, reg })
  if (kind === 'reset' || r.status !== 200) return r
  const account = setUpAccount(r.body.ros, dirNonce)
  if (account === null || account !== address) throw new Refused('no-answer')
  return { ...r, account, kept: remember(account) }
}

/**
 * The account a setup's answer names, or null: `ros` is the first head of an account, with one passkey, over the
 * challenge this page had for this request, so an answer to anything else names nobody.
 */
export function setUpAccount(ros, dirNonce) {
  const members = membersOf(ros), p = members ? ros.split('.') : []
  if (members?.length !== 1 || members[0].kind !== 'pk' || members[0].quarantined || p[2] !== '0' || p[3] !== '' || p[5] !== dirNonce) return null
  try {
    const a = new TextDecoder('utf-8', { fatal: true }).decode(unb64u(p[1]))
    return isAddress(a) ? a : null
  } catch { return null }
}

/**
 * What this page's last sign-in proved and was told: the account, the
 * credential used, and the person's own passkeys (key → {credId, addedAt, how}).
 * In memory, for this visit: never in this browser's storage, never in a URL.
 */
let used = null

/** The directory's list of the person's own passkeys, each field what it should be or null. */
function ownList(list) {
  const out = new Map()
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || typeof p.pub !== 'string') continue
    out.set(p.pub, {
      credId: typeof p.credId === 'string' && /^[A-Za-z0-9_-]{1,1400}$/.test(p.credId) ? p.credId : null,
      addedAt: Number.isSafeInteger(p.addedAt) && p.addedAt > 0 ? p.addedAt : null, how: ['setup', 'browser', 'app'].includes(p.how) ? p.how : null,
    })
  }
  return out
}

/**
 * Proves an account on this host and remembers it. One `get` (discoverable,
 * so the person chooses it) over a fresh directory challenge; the directory verifies the assertion against the
 * account's live passkeys and answers the account's address. Only that answer
 * is remembered, and only when it is `expect` (when given).
 */
export async function signInHere({ expect } = {}) {
  const c = await post(ROUTES.signinChallenge, {})
  const nonce = c.body.nonce
  if (c.status !== 200 || typeof nonce !== 'string' || !SEALED.test(nonce)) throw new Refused('directory')
  const cred = await navigator.credentials.get({
    publicKey: {
      rpId: RP_ID,
      challenge: unb64u(nonce),
      userVerification: 'required',
      allowCredentials: [],
      timeout: TIMEOUT,
    },
  })
  const assertion = assertionOf(cred)
  const r = await post(ROUTES.signin, { nonce, assertion })
  if (r.status !== 200) throw new Refused(typeof r.body.error === 'string' && /^[a-z-]{1,40}$/.test(r.body.error) ? r.body.error : 'refused')
  const a = r.body
  if (!isAddress(a.address)) throw new Refused('directory')
  if (expect !== undefined && a.address !== expect) throw new Refused('other-account')
  if (!remember(a.address)) throw new Refused('storage')
  used = { address: a.address, credId: assertion.id, own: ownList(a.passkeys) }
  return a.address
}

/**
 * The text a member's passkey signs to sign every browser out of the account:
 * the kernel's `wout.` (kernel/src/roster.ts buildWout), byte for byte.
 */
export function woutText({ address, at, nonce }) {
  return ['wout', b64u(new TextEncoder().encode(address)), String(at), nonce].join('.')
}

/** Sign out everywhere: a member's assertion over `wout.` for the account this host is signed in to. */
export async function signOutEverywhere(address) {
  const c = await post(ROUTES.signoutChallenge, { address })
  // a directory that cannot sign browsers out yet answers 501 here, before any passkey prompt
  if (c.status === 501) throw new Refused('not-implemented')
  const { nonce, at } = c.body
  if (c.status !== 200 || typeof nonce !== 'string' || !SEALED.test(nonce) || !Number.isSafeInteger(at) || at <= 0) {
    throw new Refused(c.status === 404 ? 'no-account' : 'directory')
  }
  const text = woutText({ address, at, nonce })
  const cred = await navigator.credentials.get({
    publicKey: { rpId: RP_ID, challenge: await challengeFor(text), userVerification: 'required', allowCredentials: [], timeout: TIMEOUT },
  })
  const r = await send(ROUTES.signout, { text, assertion: assertionOf(cred) })
  if (r.status !== 200 || r.body.ok !== true || !Number.isSafeInteger(r.body.at)) throw refusalOf(r)
  return r.body.at
}

/**
 * The text a member's passkey signs to stop a waiting reset: the kernel's
 * `vrs.` layout (kernel/src/roster.ts buildVrs), the address, the SHA-256 of
 * the reset's `ros.` text, and a fresh roster challenge.
 */
export function vrsText({ address, resetHash, nonce }) {
  return ['vrs', b64u(new TextEncoder().encode(address)), resetHash, nonce].join('.')
}

/**
 * Sends a request a passkey has signed. From here on the directory may have
 * acted, so only its own refusal means that nothing changed: a lost or broken
 * answer is `no-answer` (refusalOf), never "nothing changed".
 */
const send = (route, body) => post(route, body).catch((e) => { if (e.reason === 'closed') throw e; return { status: 0, body: {} } })
const refusalOf = (r) => new Refused(r.status === 429 ? named(r, 'busy') : r.status >= 400 && r.status < 500 || r.status === 503 && ['mail', 'mail-timeout', 'incident', 'backup'].includes(r.body.error) ? named(r, 'refused') : 'no-answer')

const named = (r, fallback) => (typeof r.body.error === 'string' && /^[a-z-]{1,40}$/.test(r.body.error) ? r.body.error : fallback)

/** A fresh sealed challenge for a change to `address`. */
async function rosterNonce(address) {
  const c = await post(ROUTES.rosterChallenge, { email: address })
  const nonce = c.body.challenge
  if (c.status !== 200 || typeof nonce !== 'string' || !SEALED.test(nonce)) throw new Refused(c.status === 429 ? 'busy' : 'directory')
  return nonce
}

/**
 * The reset waiting on `address`, as the directory shows it, or null when
 * none waits. Reading it changes nothing (the lookup's per-network limit).
 */
export async function waitingReset(address) {
  let r
  try {
    r = await fetch(DIRECTORY + ROUTES.roster + '?e=' + encodeURIComponent(address), { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
  } catch {
    throw new Refused('network')
  }
  let j = null
  try { j = await r.json() } catch { j = null }
  if (r.status === 404) throw new Refused('no-account')
  if (r.status === 429) throw new Refused('busy')
  if (r.status !== 200 || !j || typeof j !== 'object') throw new Refused('directory')
  const p = j.pending
  if (!p || p.kind !== 'reset') return null
  if (typeof p.ros !== 'string' || !Number.isSafeInteger(p.requestedAt) || !Number.isSafeInteger(p.ripensAt)) throw new Refused('directory')
  return { ros: p.ros, requestedAt: p.requestedAt, ripensAt: p.ripensAt }
}

/**
 * Stop `reset` (from waitingReset) with a member's passkey: a fresh roster
 * challenge, the `vrs.` text over that reset's `ros.` text, one `get`, then
 * the directory, which judges everything (the account's age when the reset
 * was first asked for, the signer, the kernel's verifier). Answers
 * {removesAt} (a removal the reset had set aside, waiting again) or {}.
 */
export async function stopReset(address, reset) {
  const nonce = await rosterNonce(address)
  const resetHash = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reset.ros))))
  const text = vrsText({ address, resetHash, nonce })
  const cred = await navigator.credentials.get({
    publicKey: { rpId: RP_ID, allowCredentials: [], challenge: await challengeFor(text), userVerification: 'required', timeout: TIMEOUT },
  })
  const assertion = assertionOf(cred)
  const r = await send(ROUTES.resetStop, { email: address, text, credId: assertion.id, assertion })
  if (r.status === 429) throw new Refused('busy')
  if (r.status === 409 && r.body.error === 'busy') throw new Refused('held')
  if (r.status !== 200 || r.body.done !== 'stopped') throw refusalOf(r)
  return Number.isSafeInteger(r.body.removesAt) ? { removesAt: r.body.removesAt } : {}
}

/**
 * The text a member signs to ask for the account's deletion: the kernel's
 * `adel.<b64u(address)>.<headHash>.<dirNonce>` (kernel/src/roster.ts
 * buildAdel). This page is static and cannot import the kernel, so this is a
 * copy, and the directory rig checks it writes exactly what buildAdel writes.
 */
export function adelText({ address, headHash, nonce }) {
  return ['adel', b64u(new TextEncoder().encode(address)), headHash, nonce].join('.')
}

/**
 * Ask for the account's deletion: the current head, a deletion challenge, one
 * passkey assertion over `adel.`, then the request. Every refusal the
 * directory can give before the passkey prompt is given before it: no account,
 * already deleted, a change already waiting, or the route not live (404/501:
 * no ceremony for a request that cannot be taken). The deletion then waits 72
 * hours, and the mail it sends can stop it. Answers {requestedAt, ripensAt}.
 */
export async function askDeletion(address) {
  let h
  try {
    const r = await fetch(`${DIRECTORY}${ROUTES.roster}?e=${encodeURIComponent(address)}`, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
    h = { status: r.status, body: await r.json().catch(() => ({})) }
  } catch {
    throw new Refused('network')
  }
  if (h.status === 404) throw new Refused('no-account')
  if (h.status === 410) throw new Refused('deleted')
  if (h.status !== 200 || typeof h.body.ros !== 'string') throw new Refused('directory')
  if (h.body.pending) throw new Refused('pending')
  const headHash = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(h.body.ros))))
  const c = await post(ROUTES.deleteChallenge, { email: address })
  if (c.status === 404 || c.status === 501) throw new Refused('deletion-not-live')
  const nonce = c.body.challenge
  if (c.status !== 200 || typeof nonce !== 'string' || !SEALED.test(nonce)) throw new Refused('directory')
  const text = adelText({ address, headHash, nonce })
  const cred = await navigator.credentials.get({
    publicKey: { rpId: RP_ID, challenge: await challengeFor(text), userVerification: 'required', allowCredentials: [], timeout: TIMEOUT },
  })
  const a = assertionOf(cred)
  const r = await send(ROUTES.deleteRequest, { email: address, text, credId: a.id, assertion: a })
  if (r.status !== 202 || !Number.isSafeInteger(r.body.ripensAt)) throw refusalOf(r)
  return { requestedAt: r.body.requestedAt, ripensAt: r.body.ripensAt }
}

// --- the passkeys on the account: the list, one more, one less ----------------------

/** The most members a roster holds (kernel/src/roster.ts MAX_MEMBERS). */
export const MAX_MEMBERS = 16

const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
const hashOf = async (text) => b64u(await sha256(new TextEncoder().encode(text)))
const PUB = /^[A-Za-z0-9_-]{87}$/

/** The short name the mails give a key: the first 8 hex digits of SHA-256 of its point. */
export async function fingerprint(pub) {
  return [...(await sha256(unb64u(pub))).slice(0, 4)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** The members a `ros.` text names, or null when it does not read. */
export function membersOf(ros) {
  const p = typeof ros === 'string' ? ros.split('.') : []
  if (p.length !== 7 || p[0] !== 'ros' || !/^\d{1,15}$/.test(p[2])) return null
  const members = p[4].split(',').map((t) => t.split('~')).map(([kind, pub, q, ...more]) => ({ kind, pub, quarantined: q === 'q', bad: more.length > 0 || (q !== undefined && q !== 'q') || !['pk', 'ck', 'rk'].includes(kind) || !PUB.test(pub) }))
  return members.some((m) => m.bad) ? null : members.map(({ kind, pub, quarantined }) => ({ kind, pub, quarantined }))
}

/**
 * The next head a member signs: the kernel's `ros.` layout
 * (kernel/src/roster.ts buildRos), members in its one order.
 */
export function rosText({ address, seq, prev, members, nonce, created }) {
  const list = members.map((m) => `${m.kind}~${m.pub}${m.quarantined ? '~q' : ''}`).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(',')
  return ['ros', b64u(new TextEncoder().encode(address)), String(seq), prev ?? '', list, nonce, String(created)].join('.')
}

/**
 * What the directory says about the account's passkeys, read afresh:
 * { address, seq, hash, members: [{kind, pub, quarantined, fp, here, own}], live, told, waiting }.
 * THE ONE PLACE the page's list comes from: the public answer says which keys
 * are on the account now; `own` adds what the last sign-in on this visit told
 * the person ({credId, addedAt, how}), and is null before one or for a key that
 * joined since. `told`: it named every passkey now on the account; else the
 * page asks for one again before it goes on. `here` is the passkey used on this visit. `live`
 * counts the passkeys that can sign. `waiting` is { kind: 'add' | 'remove' | 'reset' |
 * 'deletion' | 'suspended', member: the kind of key it is about, pub, fp,
 * requestedAt, ripensAt } or null.
 */
export async function passkeysOf(address) {
  let r, j = null
  try {
    r = await fetch(DIRECTORY + ROUTES.roster + '?e=' + encodeURIComponent(address), { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
  } catch {
    throw new Refused('network')
  }
  try { j = await r.json() } catch { j = null }
  if (r.status !== 200) throw new Refused({ 404: 'no-account', 410: 'deleted', 429: 'busy' }[r.status] ?? 'directory')
  const list = membersOf(j?.ros)
  if (!list || !Number.isSafeInteger(j.seq)) throw new Refused('directory')
  const members = []
  for (const m of list) {
    const own = m.kind === 'pk' && used?.address === address ? used.own.get(m.pub) ?? null : null
    members.push({ ...m, fp: await fingerprint(m.pub), here: !m.quarantined && !!own && own.credId === used.credId, own })
  }
  let waiting = null
  const p = j.pending
  if (p) {
    if (!Number.isSafeInteger(p.requestedAt) || !Number.isSafeInteger(p.ripensAt)) throw new Refused('directory')
    const next = p.kind === 'deletion' ? [] : membersOf(p.ros)
    if (!next) throw new Refused('directory')
    const added = next.filter((m) => !list.some((x) => x.pub === m.pub)), gone = list.filter((m) => !next.some((x) => x.pub === m.pub))
    const kind = p.kind === 'reset' || p.kind === 'deletion' ? p.kind : p.kind === 'removal' ? 'suspended' : added.length ? 'add' : 'remove'
    const which = kind === 'reset' || kind === 'add' ? added[0] : kind === 'deletion' ? null : gone[0]
    waiting = { kind, member: which?.kind ?? null, pub: which?.pub ?? null, fp: which ? await fingerprint(which.pub) : '', requestedAt: p.requestedAt, ripensAt: p.ripensAt }
  }
  return {
    address, seq: j.seq, hash: await hashOf(j.ros), members, waiting,
    live: members.filter((m) => m.kind === 'pk' && !m.quarantined).length,
    told: members.every((m) => m.kind !== 'pk' || m.own),
  }
}

/** May this passkey be taken off? Never the last one that can sign. */
export const removable = (view, m) => m.kind === 'pk' && !m.quarantined && !view.waiting && view.live > 1
/** May one be added? */
export const roomFor = (view) => !view.waiting && view.members.length < MAX_MEMBERS

/**
 * The new passkey, made and not yet on any account: { view, nonce, pub, reg },
 * `view` being the account as it was read for it. Every
 * passkey of the account is excluded, so a device that holds one is not offered
 * again. Nothing about it is sent anywhere until approvePasskey.
 */
export async function makePasskey(address) {
  if (used?.address !== address) throw new Refused('prove')
  if (typeof globalThis.AuthenticatorAttestationResponse?.prototype?.getPublicKey !== 'function') throw new Refused('old-browser')
  // read afresh: a change that began to wait meanwhile must not cost a passkey nobody can use
  const [view, nonce] = await Promise.all([passkeysOf(address), rosterNonce(address)])
  if (!roomFor(view)) throw new Refused(view.waiting ? 'pending' : 'members')
  if (!view.told) throw new Refused('prove') // a passkey joined since: its device must be excluded too
  let cred
  try {
    cred = await newPasskey(address, nonce, view.members.flatMap((m) => (m.own?.credId ? [unb64u(m.own.credId)] : [])))
  } catch (e) {
    throw e && e.name === 'InvalidStateError' ? new Refused('already-here') : e
  }
  // an ES256 key's SubjectPublicKeyInfo ends in the 65-byte point
  let spki, reg
  try {
    spki = new Uint8Array(cred.response.getPublicKey() ?? 0)
    reg = { clientDataJSON: b64u(cred.response.clientDataJSON), authenticatorData: b64u(cred.response.getAuthenticatorData()) }
  } catch { spki = null }
  if (!spki || spki.length < 65 || spki[spki.length - 65] !== 4) throw Object.assign(new Refused('key'), { unused: true })
  return { view, nonce, pub: b64u(spki.slice(-65)), reg }
}

/** The one request both changes make: the passkey used on this visit signs the next head. */
async function askChange(view, members, nonce, extra) {
  if (used?.address !== view.address) throw new Refused('prove')
  const ros = rosText({ address: view.address, seq: view.seq + 1, prev: view.hash, members, nonce, created: Date.now() })
  const cred = await navigator.credentials.get({
    publicKey: { rpId: RP_ID, challenge: await challengeFor(ros), userVerification: 'required', allowCredentials: [{ type: 'public-key', id: unb64u(used.credId) }], timeout: TIMEOUT },
  })
  const assertion = assertionOf(cred)
  const r = await send(ROUTES.rosterRequest, { email: view.address, ros, credId: assertion.id, assertion, ...extra })
  if (r.status === 200 && r.body.inForce === true) return { inForce: true }
  if (r.status === 202 && Number.isSafeInteger(r.body.ripensAt)) return { ripensAt: r.body.ripensAt }
  if (r.status === 429) throw new Refused('busy')
  throw refusalOf(r)
}

/** A passkey already on the account approves the new one. It then waits; answers {ripensAt}. */
export const approvePasskey = (made) => askChange(made.view, [...made.view.members, { kind: 'pk', pub: made.pub, quarantined: false }], made.nonce, { reg: made.reg })

/** Take one passkey off. The one used on this visit goes at once ({inForce: true}); any other waits ({ripensAt}). */
export async function removePasskey(view, pub) {
  const m = view.members.find((x) => x.pub === pub)
  if (!m || !removable(view, m)) throw new Refused('last')
  const r = await askChange(view, view.members.filter((x) => x.pub !== pub), await rosterNonce(view.address), {})
  if (r.inForce) used = null
  return r
}

/** A directory time as the mails write it: "2026-11-12 14:03 UTC". */
export const when = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
