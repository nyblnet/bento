// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// THE DIRECTORY CLOSED, on purpose: [vars] CLOSED holds a word (`restore-…`
// for a restore, restore.js; `pause-…` for anything else). Every request
// answers 503 "closed", and every alarm only looks again later: nothing takes
// effect, nothing is published, nothing is written to the backup.
//
// TIME WHILE IT IS CLOSED DOES NOT COUNT. A change waits 72 hours so that the
// person can stop it, by a link that answers nothing meanwhile. So a waiting
// change gets, after the opening, at least the time that was left when the
// directory closed (for a restore: when the copy was made), and never less
// than STRETCH_MIN_MS; and that begins only when a mail that says so, with a
// link that works, was accepted, as its first notice was (roster.js, D1). The
// links from before keep working too.
//
// A DELETION alone does not wait for that mail for ever: refused for
// DELETION_GIVE_UP_MS, it takes effect. The person asked for it, was mailed
// when they did, and the link in that mail has worked again all this time; an
// address that takes no mail any more must not keep an account from being
// deleted. A reset or a change of passkeys goes on waiting.
//
// How an account knows: while a change waits it wakes once an hour and notes
// that the directory was open (`seen`). Its first alarm in a closed one keeps
// that time (`shut`). A closure of less than an hour can pass unnoticed.

const HOUR = 3_600_000
export const STRETCH_MIN_MS = 24 * HOUR
export const DELETION_GIVE_UP_MS = 14 * 24 * HOUR
/** In a closed directory an alarm looks again this much later, and so soon after the opening things go on. */
export const CLOSED_LOOK_MS = 5 * 60_000
export const CLOSED_RE = /^(?:restore|pause)-[a-z0-9-]{4,32}$/
/** Anything in CLOSED closes it, a word that does not read too. */
export const isClosed = (env) => typeof env.CLOSED === 'string' && env.CLOSED !== ''
/** The alarm for a change due at `t`: never more than an hour away. */
export const wakeFor = (t, now) => Math.min(t, now + HOUR)
/** When to try a mail again after `tries` failures: 10 minutes, doubling to 6 hours, spread by half, so many accounts never ask at once again. */
export const tryAgainIn = (tries) => Math.round(Math.min(10 * 60_000 * 2 ** Math.min(tries, 10), 6 * HOUR) * (1 + Math.random() / 2))

/** The alarm of an account in a closed directory. */
export async function whileClosed(obj, now) {
  const s = obj.state.storage, p = await s.get('pend')
  if (p && (await s.get('shut')) === undefined) await s.put('shut', Math.max((await s.get('seen')) ?? 0, p.requestedAt))
  await s.setAlarm(now + CLOSED_LOOK_MS)
}

/** `p` with what was left of its waiting at `from`; `asked` keeps the time its line in the roster log names. */
export function stretched(p, from) {
  if (!p) return p
  const one = ({ mailFrom: _m, ...x }) => ({ ...x, left: Math.max(x.left ?? 0, x.ripensAt - from, STRETCH_MIN_MS), asked: x.asked ?? x.ripensAt })
  return { ...one(p), ...(p.parked ? { parked: one(p.parked) } : {}) }
}

/**
 * Is the waiting change `p` held up because the directory was closed? Then it
 * is not due, whatever its time says. The alarm sends the mail and sets the
 * new time. `h`: { notify, when, voidLines, parseRos, mintToken }.
 */
export async function heldUp(obj, p, now, fromAlarm, h) {
  const s = obj.state.storage, shut = await s.get('shut')
  if (shut !== undefined) {
    p = stretched(p, shut)
    await s.put('pend', p)
    await s.delete('shut')
  }
  if (p.left === undefined) return false
  if (!fromAlarm) { await obj.schedule(now + 1000); return true }
  if (obj.telling || now < (p.tellAt ?? 0) || (await obj.held(now))) return true
  obj.telling = true
  try {
    const address = (await h.parseRos((await s.get('head')).ros)).value.address, t = await h.mintToken('void'), at = now + p.left
    const what = { reset: 'The reset of this account', removal: 'The removal of the suspended passkey', deletion: 'THE DELETION of this account' }[p.kind] ?? 'The change to your passkeys'
    const sent = await h.notify(obj.env, address, 'What is waiting on your bento/id account waits longer', [
      `bento/id was closed for a while, and could not take a "stop" meanwhile. That time does not count.`,
      `${what} that was asked for at ${h.when(p.requestedAt)} is still waiting. It now takes effect at ${h.when(at)}.`,
      '',
      ...h.voidLines(address, t.token, p.voidKind, at),
    ], p.kind === 'reset' ? 'reset' : 'roster')
    const q = await s.get('pend')
    // stopped or replaced while the mail was out
    if (!q || q.left === undefined || q.voidTok !== p.voidTok || q.requestedAt !== p.requestedAt) return true
    const { left, tries: _n, tellAt: _t, mailFrom = now, ...rest } = q, from = Date.now()
    if (!sent) {
      if (p.kind === 'deletion' && from - mailFrom >= DELETION_GIVE_UP_MS) { await s.put('pend', { ...rest, ripensAt: from }); return false }
      const n = (q.tries ?? 0) + 1
      await s.put('pend', { ...q, mailFrom, tries: n, tellAt: from + tryAgainIn(n - 1) })
      return true
    }
    const was = await s.get('voidOld')
    await s.put('voidOld', { to: t.h, old: [...(was?.to === q.voidTok ? was.old : []), q.voidTok].slice(-10) })
    await s.put('pend', { ...rest, ripensAt: from + left, voidTok: t.h })
    await obj.log({ k: 'longer', at: from, op: p.change.op, pub: p.change.pub, until: from + left })
    return true
  } finally { obj.telling = false }
}

/** A void link's token hash, or the newer one that took its place. */
export async function currentLink(s, h) {
  const o = await s.get('voidOld')
  return o && o.old.includes(h) ? o.to : h
}
