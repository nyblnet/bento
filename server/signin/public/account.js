// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The sign-in host's account page (/account): sign in on this host, ask for a
// setup or reset link, see the account's passkeys, add one, remove one, sign
// out every browser, stop a waiting reset, and ask for the account's deletion. It reads nothing from its URL and answers no
// message: everything here starts with the person's own button press on this
// page (account-client.js has the rules).

import {
  Refused, approvePasskey, askDeletion, isAddress, makePasskey, passkeysOf, removable, removePasskey, roomFor, savedAccount, signInHere, signOutEverywhere, startLink, stopReset,
  waitingReset, when,
} from './account-client.js'

const $ = (id) => document.getElementById(id)
let busy = false

/** The first view is not announced: the person has just opened the page. */
let opened = false

function show(state, reason) {
  document.body.dataset.state = state
  if (reason) document.body.dataset.reason = reason
  else delete document.body.dataset.reason
  for (const el of document.querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== state
  // the button that was pressed is gone now: a keyboard or a screen reader goes on at the new heading
  const h = document.querySelector(`[data-for="${state}"] h1`)
  if (opened && h) { h.tabIndex = -1; h.focus() }
}

/** What a refusal means, in words. Anything unnamed: nothing changed. */
const FAILED = {
  'not-member': 'That passkey is not on a bento/id account. Nothing changed.',
  'quarantined': 'That passkey is suspended on its account, so it cannot sign in. Nothing changed.',
  'cancelled': 'The passkey prompt was closed. Nothing changed.',
  'bad-address': 'That is not an email address bento/id can use.',
  'no-account': 'There is no bento/id account for that address any more.',
  'network': 'bento/id could not be reached. Nothing changed. Try again.',
  'busy': 'Too many tries from here. Wait a while, then try again.',
  'not-implemented': 'Signing every browser out is not available yet. Nothing changed.',
  'no-reset': 'No reset is waiting on this account. Nothing changed.',
  'new-account': 'This reset was asked for in the account’s first 14 days, so a passkey cannot stop it. The link in the email about the reset can. Nothing changed.',
  'signer': 'That passkey is not on this account. Nothing changed.',
  'signer-kind': 'Only a passkey can stop a reset here. Nothing changed.',
  'held': 'Another change to this account is being confirmed right now. Wait a moment, then try again. Nothing changed.',
  'reset-mismatch': 'The waiting reset changed while you were confirming. Nothing changed. Try again.',
  'deletion-not-live': 'Deleting an account is not available yet. Nothing changed.',
  'pending': 'Another change to this account is waiting. Nothing changed. Try again once it has taken effect or was stopped.',
  'cooldown': 'That passkey cannot ask for anything right now: a request it made was cancelled from the link in an email. Nothing changed.',
  'deleted': 'This account was already deleted.',
  'other-account': 'That passkey belongs to another bento/id account. Nothing changed.',
  'already-here': 'The device you chose already has a passkey of this account, so it needs no second one. Nothing changed. Try again and choose another device, a phone or a security key.',
  'nonce': 'That took too long, so the request ran out. Nothing changed. Try again.',
  'stale': 'Your account changed while you were confirming. Nothing changed by this. Look at your passkeys and try again.',
  'superseded': 'Another change to this account came first. Nothing changed by this. Look at your passkeys and try again.',
  'mail': 'We could not send the email about this, and without it nothing is changed. Try again in a few minutes.',
  'locked': 'bento/id was restored from a backup, and this account was changed after that copy was made. So that nobody can use an old passkey, none works here until the account is reset: go back, and ask for a reset link. It takes effect 72 hours later. Nothing changed.',
  'closed': 'bento/id is closed for a while, to repair something. Nothing changed, and what is waiting does not go on meanwhile: once it is open again you have at least a day to stop it, and an email tells you.',
  'backup': 'bento/id cannot save changes safely right now, so it refused this one. Nothing changed, and nothing is waiting because of it. Your passkeys keep working, and you can still stop what is waiting. Try again in a few minutes.',
  'no-answer': 'bento/id did not answer, so this may have gone through or not. Look at your account and your email before you try again, and delete no passkey until you know.',
  'old-browser': 'This browser is too old to add a passkey here. Nothing changed. Update it, or use another one.',
  'key': 'The new passkey is of a kind bento/id cannot use. Nothing changed on your account.',
  'members': 'This account has as many passkeys as it can hold. Nothing changed.',
  'incident': 'bento/id is looking into a security problem, so no passkey can be added right now. Your passkeys keep working. Nothing changed. Try again later.',
  'add-cancelled': 'You did not approve the new passkey. Nothing changed on your account.',
  'last': 'That is the only passkey that works on this account, so it can’t be removed. Nothing changed.',
}

/** The passkeys as last read, the new passkey made and not approved yet, and what goes on once a passkey was used. */
let view = null, made = null, target = null, afterProof = null

function fail(e) {
  const reason = e instanceof Refused ? e.reason : e && e.name === 'NotAllowedError' ? 'cancelled' : 'error'
  $('failed-text').textContent = FAILED[reason] || 'Nothing changed. Try again.'
  // never for a change that may have gone through: the new passkey may be the one that is waiting
  $('failed-unused').hidden = reason === 'no-answer' || (made === null && !(e instanceof Refused && e.unused))
  made = null
  show('failed', reason)
}

function home() {
  const account = savedAccount()
  if (!account) return show('signed-out')
  $('account').textContent = account
  for (const el of document.querySelectorAll('[data-account]')) el.textContent = account
  show('signed-in')
}

/**
 * The account this page names, while it is still the one this host holds. If
 * another tab signed in as somebody else, null: the page then goes home and
 * names the new one, and never acts on an account it does not show.
 */
const current = () => { const a = savedAccount(); return a !== null && a === $('account').textContent ? a : null }

async function run(job) {
  if (busy) return
  busy = true
  try { await job() } catch (e) { fail(e) } finally { busy = false }
}

const signIn = () => run(async () => {
  show('working')
  await signInHere()
  home()
})

const ask = (kind) => run(async () => {
  const input = $(kind === 'reset' ? 'reset-email' : 'setup-email')
  const address = input.value.trim()
  if (!isAddress(address)) throw new Refused('bad-address')
  await startLink(kind, address)
  input.value = ''
  $('mailed-to').textContent = address
  $('mailed-none').hidden = kind !== 'setup'
  show('mailed')
})

const signOutAll = () => run(async () => {
  const account = current()
  if (!account) return home()
  show('working')
  const at = await signOutEverywhere(account)
  $('signout-at').textContent = when(at)
  show('signed-out-all')
})

/** The reset this page showed and the person confirmed: what the passkey signs over. */
let shownReset = null

const askStop = () => run(async () => {
  const account = current()
  if (!account) return home()
  shownReset = null
  const reset = await waitingReset(account)
  if (!reset) throw new Refused('no-reset')
  shownReset = reset
  $('stop-asked').textContent = when(reset.requestedAt)
  $('stop-ripens').textContent = when(reset.ripensAt)
  show('confirm-stop')
})

const stopIt = () => run(async () => {
  const account = current()
  const reset = shownReset
  if (!account || !reset) return home()
  show('working')
  const r = await stopReset(account, reset)
  shownReset = null
  $('stop-back').hidden = r.removesAt === undefined
  if (r.removesAt !== undefined) $('stop-removes').textContent = when(r.removesAt)
  show('reset-stopped')
})

const deleteAccount = () => run(async () => {
  const account = current()
  if (!account) return home()
  show('working')
  const { ripensAt } = await askDeletion(account)
  $('delete-at').textContent = when(ripensAt)
  show('deletion-waiting')
})

// --- your passkeys ---

/** Where a passkey was added from, in the mails' words. */
const HOW = { setup: 'at setup', browser: 'from a browser', app: 'from an app' }
const HOW_TO_STOP = 'The link in the email about it stops it.'
/** A key in the mails' own words. */
const noun = (kind) => (kind === 'ck' ? 'app key' : kind === 'pk' ? 'passkey' : 'other key')
const Noun = (kind) => noun(kind).replace(/^./, (c) => c.toUpperCase())
const WAITS = {
  add: (w) => [`A new ${noun(w.member)}, ${w.fp}, is waiting. It is added at ${when(w.ripensAt)}.`, `Until then it can’t sign in or approve anything. ${HOW_TO_STOP}`],
  remove: (w) => [`The removal of the ${noun(w.member)} ${w.fp} is waiting. It is removed at ${when(w.ripensAt)}.`, `Until then it still works. ${HOW_TO_STOP}`],
  suspended: (w) => [`${Noun(w.member)} ${w.fp} is suspended. It is removed at ${when(w.ripensAt)}.`, 'It can’t sign in any more. The link in the email about it puts it back.'],
  reset: (w) => [`A reset is waiting. At ${when(w.ripensAt)} a new passkey, ${w.fp}, replaces every passkey below.`, 'If you did not ask for it, stop it now.'],
  deletion: (w) => [`This account is waiting to be deleted, at ${when(w.ripensAt)}.`, HOW_TO_STOP],
}

function row(name, fp, notes, button) {
  const li = document.createElement('li'), text = document.createElement('div'), c = document.createElement('span')
  c.className = 'fp'
  c.textContent = fp
  text.append(`${name} `, c)
  for (const n of notes) { const s = document.createElement('span'); s.className = 'note'; s.textContent = n; text.append(s) }
  li.append(text)
  if (button) li.append(button)
  return li
}

async function passkeys() {
  const account = current()
  if (!account) return home()
  view = await passkeysOf(account)
  const w = view.waiting
  const rows = view.members.map((m) => {
    const notes = []
    if (m.here) notes.push('You used this one here.')
    if (m.own) notes.push(m.own.addedAt === null && !m.own.how ? 'When it was added is not known.' : `Added ${m.own.addedAt === null ? '(when is not known)' : when(m.own.addedAt)} ${HOW[m.own.how] ?? '(from where is not known)'}.`)
    if (m.quarantined) notes.push('Suspended: it can’t sign in.')
    if (w?.kind === 'remove' && w.pub === m.pub) notes.push(`Waiting to be removed at ${when(w.ripensAt)}. It still works.`)
    let b = null
    if (removable(view, m)) {
      b = document.createElement('button')
      b.type = 'button'
      b.textContent = 'Remove…'
      b.setAttribute('aria-label', `Remove passkey ${m.fp}…`)
      b.addEventListener('click', () => { if (!busy) proven(() => askRemove(m.pub)) })
    }
    return row(Noun(m.kind), m.fp, notes, b)
  })
  if (w?.kind === 'add') rows.push(row(Noun(w.member), w.fp, [`Waiting: not added until ${when(w.ripensAt)}. It can’t sign in yet.`], null))
  $('pk-list').replaceChildren(...rows)
  $('pk-dates').hidden = view.told
  $('pk-waiting').hidden = !w
  if (w) [$('pk-waiting-what').textContent, $('pk-waiting-how').textContent] = WAITS[w.kind](w)
  $('pk-stop-reset').hidden = w?.kind !== 'reset'
  $('pk-reset-box').hidden = w?.kind === 'reset' // one waits already, and no second link is mailed under it
  $('pk-one-at-a-time').hidden = !w
  $('pk-last').hidden = !!w || view.live !== 1
  $('pk-full').hidden = !!w || roomFor(view)
  $('pk-add').hidden = $('pk-why-add').hidden = !roomFor(view)
  show('passkeys')
}

/** Go on with `next` once the person used a passkey of this account on this visit. */
function proven(next) {
  if (view.told && view.members.some((m) => m.here)) return next()
  afterProof = next
  show('prove')
}

const prove = () => run(async () => {
  const account = current(), next = afterProof
  if (!account || !next) return home()
  show('working')
  await signInHere({ expect: account })
  await passkeys()
  // the list may have moved on meanwhile: only what it still allows goes on
  if (!view.waiting && view.members.some((m) => m.here)) next()
})

function askRemove(pub) {
  const m = view.members.find((x) => x.pub === pub)
  if (!m || !removable(view, m)) return
  target = m
  $('remove-fp').textContent = m.fp
  $('remove-now').hidden = !m.here
  $('remove-later').hidden = m.here
  show('confirm-remove')
}

const removeIt = () => run(async () => {
  if (!target || current() !== view.address) return home()
  const m = target
  target = null
  show('working')
  const r = await removePasskey(view, m.pub)
  for (const el of document.querySelectorAll('[data-removed]')) el.textContent = m.fp
  if (r.inForce) return show('removed')
  for (const el of document.querySelectorAll('[data-ripens]')) el.textContent = when(r.ripensAt)
  show('remove-waiting')
})

const makeNew = () => run(async () => {
  if (!view || current() !== view.address) return home()
  made = null
  show('working')
  try { made = await makePasskey(view.address) } catch (e) {
    if (!(e instanceof Refused) || e.reason !== 'prove') throw e
    await passkeys()
    return proven(() => { if (roomFor(view)) show('add-make') })
  }
  $('approve-again').hidden = true
  show('add-approve')
})

const approveNew = () => run(async () => {
  if (!made) return home()
  if (current() !== made.view.address) throw new Refused('add-cancelled') // another tab holds another account: the new passkey stays unused
  show('working')
  let r
  try { r = await approvePasskey(made) } catch (e) {
    // a closed prompt sent nothing: the same new passkey can still be approved
    if (!(e instanceof Refused) && e?.name === 'NotAllowedError') { show('add-approve'); $('approve-again').hidden = false; return }
    throw e
  }
  made = null
  for (const el of document.querySelectorAll('[data-ripens]')) el.textContent = when(r.ripensAt)
  show('add-waiting')
})

const mailReset = () => run(async () => {
  const account = current()
  if (!account) return home()
  await startLink('reset', account)
  $('mailed-to').textContent = account
  $('mailed-none').hidden = true
  show('mailed')
})

function start() {
  $('passkeys-ask').addEventListener('click', () => run(passkeys))
  $('pk-add').addEventListener('click', () => { if (!busy) proven(() => { if (roomFor(view)) show('add-make') }) })
  $('pk-dates-go').addEventListener('click', () => { if (!busy) proven(() => {}) })
  $('pk-reset').addEventListener('click', mailReset)
  $('pk-stop-reset').addEventListener('click', askStop)
  $('prove-go').addEventListener('click', prove)
  $('add-make').addEventListener('click', makeNew)
  $('add-approve').addEventListener('click', approveNew)
  $('approve-cancel').addEventListener('click', () => { if (!busy && made) fail(new Refused('add-cancelled')) })
  $('remove').addEventListener('click', removeIt)
  for (const id of ['prove-back', 'add-cancel', 'add-done', 'remove-cancel', 'remove-done', 'removed-done']) $(id).addEventListener('click', () => run(passkeys))
  $('signin').addEventListener('click', signIn)
  $('switch').addEventListener('click', signIn)
  $('setup-start').addEventListener('click', () => ask('setup'))
  $('reset-start').addEventListener('click', () => ask('reset'))
  $('signout-ask').addEventListener('click', () => { if (!busy) current() ? show('confirm-signout') : home() })
  $('signout').addEventListener('click', signOutAll)
  $('stop-ask').addEventListener('click', askStop)
  $('stop').addEventListener('click', stopIt)
  $('delete-ask').addEventListener('click', () => { if (!busy) current() ? show('confirm-delete') : home() })
  $('delete').addEventListener('click', deleteAccount)
  for (const id of ['signout-cancel', 'mailed-back', 'signout-back', 'failed-back', 'stop-cancel', 'stopped-back', 'delete-cancel', 'delete-back', 'pk-back']) $(id).addEventListener('click', () => { if (!busy) home() })
  home()
  opened = true
}

start()
