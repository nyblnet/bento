// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The one line of bento/id in the library: who is signed in here, and the
// button that opens the sign-in host. Text only (textContent): the library's
// policy requires Trusted Types and allows none, so no markup sink can run.
//
// The full pages (setup, add this browser, sign out everywhere, the setup
// text about this browser's storage) are a later change; this line is what
// the agent needs to be driven and to ask "Confirm it's you" each week.
//
// Nothing here runs until main-identity.ts calls startIdentity(), which it
// does only once the kill switch has answered that this build may run
// (offline.ts: 'current' or 'unreachable'). stopIdentity() ends it for good
// when the page stops: a withdrawn build checks in with no one.

import { Agent, indexedStore, onStoreChanged, SIGNIN_ORIGIN, CHECKIN_EVERY_MS, type Status } from './identity.ts'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

/** This page's one agent (idport.ts answers documents with it, in an identity-port build). */
export const agent = new Agent(indexedStore, (url, init) => fetch(url, init))

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

const ENDED: Record<string, string> = {
  expired: 'Your sign-in in this browser has ended. Confirm it’s you to sign in again.',
  revoked: 'bento/id ended this browser’s sign-in. Confirm it’s you to sign in again.',
  incident: 'bento/id asked every browser to sign in again after a security incident. Confirm it’s you to sign in again.',
  invalid: 'This browser’s sign-in could not be checked, so it was removed. Confirm it’s you to sign in again.',
  deleted: 'This bento/id account was deleted, so this browser is signed out.',
}

const FAILED: Record<string, string> = {
  blocked: 'The bento/id window could not open. Allow pop-ups for this page and try again.',
  account: 'That is a different bento/id account. Sign out here first to switch accounts.',
  incident: 'bento/id is handling a security incident. Try again later.',
  network: 'bento/id could not be reached. Try again later.',
  deleted: 'This bento/id account was deleted.',
}
const failed = (reason: string) =>
  FAILED[reason] ?? (UNFINISHED.includes(reason)
    ? 'Sign-in did not finish.'
    : 'bento/id’s answer could not be checked, so this browser was not signed in.')

let note = ''
let working = false
let started = false
let stopped = false
let timer: ReturnType<typeof setInterval> | null = null
let unlisten: (() => void) | null = null

/**
 * Told whenever this page has just re-read or changed the sign-in it holds: another tab signed
 * in or out (the store's change), this tab signed out or in, a check-in ended it. The identity
 * port uses it so an open's consent never outlives the account it was given for, whether or not
 * the document says anything (idport.ts).
 */
const changeHooks: (() => void)[] = []
export const onSignInChanged = (f: () => void): (() => void) => { changeHooks.push(f); return () => { const i = changeHooks.indexOf(f); if (i >= 0) changeHooks.splice(i, 1) } }
/** No sign-in to confirm: none here, or the account it belonged to was deleted. */
const fresh = (s: Status) => s.kind === 'none' || (s.kind === 'ended' && s.why === 'deleted')

/**
 * The person comes from the sign-in host, which has just made or found their account: its link carries `#id`, a
 * constant. It moves this line to the top of the page and changes its words, nothing else; it is read once and
 * taken out of the address.
 */
let first = false
function cameToSignIn() {
  if (location.hash !== '#id') return
  history.replaceState(null, '', location.pathname + location.search)
  first = true
}

/** To the top of the page and back: in the document too, so that a keyboard and a screen reader meet it first as well. */
let home: Comment | null = null
function firstPlace(box: HTMLElement, on: boolean) {
  const main = document.querySelector('main')!
  if (on === main.classList.contains('first')) return
  main.classList.toggle('first', on)
  if (!home) box.before(home = document.createComment(''))
  if (on) main.querySelector('h1')!.after(box)
  else home.after(box)
}

/** A sign-in that stands makes an unfinished one in another window beside the point. */
const UNFINISHED = ['cancelled', 'closed', 'failed', 'timeout']
let unfinished = false
const settle = (s: Status): Status => {
  if (unfinished && s.kind === 'signed-in' && !s.confirm) { note = ''; unfinished = false }
  return s
}

function render(s: Status) {
  for (const f of [...changeHooks]) { try { f() } catch { /* one hook never stops the line */ } }
  const box = $('id-box'), text = $('id-text'), act = $<HTMLButtonElement>('id-act'), out = $<HTMLButtonElement>('id-out')
  if (stopped) { box.hidden = true; return }
  box.hidden = false
  box.dataset.state = working ? 'working' : s.kind === 'signed-in' && s.confirm ? 'confirm' : s.kind
  if (s.kind === 'ended') box.dataset.why = s.why
  else delete box.dataset.why
  let line: string
  if (working) line = 'Finish signing in in the bento/id window.'
  else if (s.kind === 'signed-in') {
    line = `Signed in as ${s.address} (passkey sign-in).`
    if (s.confirm) line += ` This sign-in ends ${day(s.capAt)}: confirm it’s you to keep it.`
  } else if (s.kind === 'ended') line = ENDED[s.why] ?? ENDED.expired
  else line = first ? 'One more step: sign in this browser with your bento/id.' : 'bento/id: this browser is not signed in.'
  firstPlace(box, first && s.kind !== 'signed-in')
  text.textContent = note ? `${line} ${note}` : line
  act.hidden = s.kind === 'signed-in' && !s.confirm
  // a deleted account has no one to confirm: a plain Sign in (to any account), and only when the person asks
  act.textContent = fresh(s) ? 'Sign in' : 'Confirm it’s you'
  act.disabled = working
  out.hidden = s.kind === 'none' || working
}

/**
 * Open the sign-in host for a ceremony: "Sign in", or "Confirm it's you" for
 * the account signed in here. Call it synchronously inside the person's click
 * (a browser blocks a popup opened after an await). False when nothing started.
 */
export function confirmItsYou(): boolean {
  if (!started || working || stopped) return false
  const s = agent.status()
  const win = window.open(SIGNIN_ORIGIN + '/', `bento-id-${crypto.getRandomValues(new Uint32Array(1))[0]}`, 'popup,width=480,height=640')
  working = true
  note = ''
  render(s)
  void agent.signIn(win, !fresh(s)).then(async (r) => {
    // another tab may have signed in while this one waited: what the store holds is read again
    const now = r.ok ? agent.status() : await agent.load().catch(() => agent.status())
    working = false
    note = r.ok ? '' : failed(r.reason)
    unfinished = !r.ok && UNFINISHED.includes(r.reason)
    $('id-box').dataset.reason = r.ok ? '' : r.reason
    render(settle(now))
  })
  return true
}

function wire() {
  $('id-act').addEventListener('click', () => { confirmItsYou() })
  $('id-out').addEventListener('click', () => {
    if (working || stopped) return
    note = ''
    void agent.signOut().then(() => render(agent.status()))
  })
}

/**
 * Another tab signed in, signed out or ended its sign-in: take what the store
 * now holds at once, rather than showing the old address until the next
 * hourly check-in (security ruling 948, C5 residual). The same when this tab
 * becomes visible again, for a browser that has no BroadcastChannel.
 */
async function reread() {
  if (working || stopped) return
  render(settle(await agent.load()))
}
const onVisible = () => { if (document.visibilityState === 'visible') void reread() }

/**
 * What the kill switch says before a check-in (main-identity.ts wires it to
 * offline.ts). `onLoad`: the load's own status check got an answer, so the
 * check-in on load may run. `hourly`: ask the status again, now; true only
 * when it answered and this build may still run. A withdrawn or untrusted
 * answer stops the page (and with it stopIdentity) before it returns.
 */
export type Gate = { onLoad: () => boolean; hourly: () => Promise<boolean> }

let ticking: Promise<void> | null = null
/** The hourly check-in: the kill switch first, every time (security ruling 985, M2). One at a time; a second caller waits for the first. */
function tick(gate: Gate): Promise<void> {
  if (working || stopped) return Promise.resolve()
  return ticking ??= (async () => {
    try {
      if (!(await gate.hourly()) || stopped || working) return
      render(await agent.checkIn())
    } finally { ticking = null }
  })()
}

/** An asked-for check-in runs at most this often, whoever asks (a document can ask whoami again and again). */
export const CHECKIN_ASKED_EVERY_MS = 60_000
let gateOf: Gate | null = null
let askedAt = -Infinity
/**
 * A check-in now, not on the hour: for an open document whose countersign ran
 * out while the browser slept (idport.ts). Exactly the hourly path, kill switch
 * first; nothing before the load's own check-in has run, and at most one per
 * CHECKIN_ASKED_EVERY_MS. Resolves when it has finished (or was not run).
 */
export function checkInNow(): Promise<void> {
  const gate = gateOf
  if (!gate || stopped) return Promise.resolve()
  if (ticking) return ticking
  const t = Date.now()
  if (t >= askedAt && t - askedAt < CHECKIN_ASKED_EVERY_MS) return Promise.resolve()
  askedAt = t
  return tick(gate)
}

/** Start bento/id in this page: only after the kill switch has said this build may run. */
export function startIdentity(gate: Gate) {
  if (started || stopped) return
  started = true
  cameToSignIn()
  wire()
  unlisten = onStoreChanged(() => void reread())
  document.addEventListener('visibilitychange', onVisible)
  void (async () => {
    render(await agent.load())
    if (stopped) return
    if (gate.onLoad()) render(await agent.checkIn())
    if (stopped) return
    $('id-box').dataset.ready = '1'   // the first check-in is done (rigs wait for it)
    gateOf = gate
    timer = setInterval(() => void tick(gate), CHECKIN_EVERY_MS)
  })()
}

/**
 * Whether bento/id was stopped in this page: the kill switch answered that this build must not run
 * (here or in another tab). Once true, it stays true. A release channel that did not answer is NOT a
 * stop. A stop keeps the held sign-in (withdrawal is about code), so holding one proves nothing.
 */
export function identityStopped(): boolean { return stopped }

/** Stop bento/id in this page for good: no check-in, no line, no button (the page has stopped). */
export function stopIdentity() {
  stopped = true
  if (timer !== null) clearInterval(timer)
  timer = null
  unlisten?.()
  unlisten = null
  document.removeEventListener('visibilitychange', onVisible)
  const box = document.getElementById('id-box')
  if (box) { box.hidden = true; box.dataset.state = 'stopped' }
}
