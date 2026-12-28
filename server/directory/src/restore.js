// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// THE WAY BACK IN: backup.mjs restore writes a backup into an EMPTY directory
// (README, "Restore"). This is the only route that writes whole accounts, so:
//
// - It exists only while [vars] CLOSED holds a restore number (closed.js). Then
//   the directory answers 503 "closed" to everything else: a stranger's first
//   request would otherwise start a new roster log. While CLOSED is empty the
//   path answers as any unknown one does (worker.js never comes here).
// - Every body is signed by the OFFLINE restore key (RESTORE_PUBKEY is its
//   public half) over this directory's origin, the restore number, what it is
//   for and its hash: nothing signed for one restore counts in another.
// - It writes only into an object that holds nothing, or that this very body
//   already went into (a restore that was interrupted goes on).
//
// Alarms wait too: nothing takes effect before the directory is open again, and
// what was waiting then waits longer (closed.js).
//
// What backup.mjs decided comes with the data; what only the directory can do
// is done here: a link that was on its way to the backup before it was
// countersigned is signed now, its line being in the restored log; every
// stored chain is put through the kernel's verifier; every browser is signed
// out, because a sign-out or an incident since the copy is not known here; and
// the account is filed again under the incident lever's days.
//
// A LOCKED account is one the log knows a later change of than the copy has.
// Its passkeys may have been removed since. It takes no sign-in, no change and
// no passkey's stop of a reset; a mail tells the person, and a reset by mailed
// link, with its 72 hours, unlocks it (roster.js).

import { b64uDec, b64uEnc, sha256b64u } from '../../../kernel/src/statements.ts'
import { parseRos, verifyRosterChain } from '../../../kernel/src/roster.ts'
import { addressKey } from './address.js'
import { NOT_SAVED } from './backup.js'
import { stretched } from './closed.js'
import { chainOpts } from './consent.js'
import { indexOb } from './obindex.js'
import { DIRECTORY_ORIGIN, SIGNIN_ORIGIN } from './passkey.js'
import { objectIn } from './stores.js'

export const RESTORE_PATH = '/v1/restore'
export const RESTORE_HEADER = 'x-bento-restore'
export const RESTORE_NO = /^restore-[a-z0-9-]{4,32}$/

/** What the offline key signs for one body. */
export const restoreText = async (no, kind, id, body) => `brst.v1.${DIRECTORY_ORIGIN}.${no}.${kind}.${id}.${await sha256b64u(body)}`
const ID = { log: /^\d{1,12}$/, logend: /^end$/, incidents: /^all$/, account: /^[0-9a-f]{64}$/, numbers: /^all$/ }

/** Every request while the directory is closed. `json` answers with this path's headers. */
export async function restoreRoute(req, env, path, json) {
  if (path !== RESTORE_PATH || req.method !== 'POST') return json(503, { error: 'closed' })
  const no = env.CLOSED, head = req.headers.get(RESTORE_HEADER) ?? '', m = /^([a-z]+)\.([0-9a-z]+)\.([A-Za-z0-9_-]{86})$/.exec(head)
  const pub = typeof env.RESTORE_PUBKEY === 'string' ? b64uDec(env.RESTORE_PUBKEY) : null
  if (!RESTORE_NO.test(no) || !pub || pub.length !== 32) return json(503, { error: 'closed' })
  const body = await req.text()
  if (!m || !Object.hasOwn(ID, m[1]) || !ID[m[1]].test(m[2])) return json(403, { error: 'signature' })
  const [, kind, id, sig] = m
  const key = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify'])
  if (!(await crypto.subtle.verify({ name: 'Ed25519' }, key, b64uDec(sig), new TextEncoder().encode(await restoreText(no, kind, id, body))))) return json(403, { error: 'signature' })
  const to = { log: ['ROSTER_LOG', 'log'], logend: ['ROSTER_LOG', 'log'], incidents: ['OBINDEX', 'incidents'], account: ['ROSTER', id], numbers: ['BACKUPS', 'backup'] }[kind]
  const r = await objectIn(env, ...to).fetch('https://restore/op', { method: 'POST', body: JSON.stringify({ op: 'restore', kind, id, no, hash: await sha256b64u(body), data: JSON.parse(body) }) })
  return json(r.status, await r.json())
}

/**
 * May this body go in? Empty, or begun with this same body: then it is written
 * (again). `rst` remembers which. Answers null to go on, else [status, body].
 */
export async function mayRestore(s, a) {
  const was = await s.get('rst')
  if (was) return was.no !== a.no || was.hash !== a.hash ? [409, { error: 'not-empty' }] : was.done ? [200, { ok: true, again: true }] : null
  if ((await s.list({ limit: 1 })).size) return [409, { error: 'not-empty' }]
  await s.put('rst', { no: a.no, hash: a.hash, done: false })
  return null
}
export const restored = (s, a) => s.put('rst', { no: a.no, hash: a.hash, done: true })

/**
 * One account, in its Roster object. `sign` countersigns a rip., `signRdel` a
 * deletion record (roster.js). data: { key, n, at, state, locked }, `at` when
 * the copy was made.
 */
export async function restoreAccount(obj, a, now, { sign, signRdel }) {
  const s = obj.state.storage, d = a.data
  const no = (error) => [400, { error }]
  if (!d || d.key !== a.id || !Number.isSafeInteger(d.n) || d.n < 1 || !Number.isSafeInteger(d.at) || !d.state || typeof d.state !== 'object') return no('data')
  const st = new Map(Object.entries(d.state))
  if ([...st.keys()].some((k) => NOT_SAVED.test(k)) || (d.locked !== null && !(Number.isSafeInteger(d.locked?.from) && Array.isArray(d.locked.later)))) return no('data')
  const head = st.get('head')
  if (head) {
    for (const [k, l] of st) if (k.startsWith('link:') && !l.ripSig) st.set(k, { ...l, ripSig: await sign(l.rip) })
    const links = [...st].filter(([k]) => k.startsWith('link:')).sort(([x], [y]) => (x < y ? -1 : 1)).map(([, l]) => l)
    const p = await parseRos(head.ros)
    if (!p.ok || (await addressKey(p.value.address)) !== a.id || links.at(-1)?.ros !== head.ros) return no('head')
    // the chain exactly as peers verify it, from the links as they are served
    const copy = Object.create(obj, { state: { value: { storage: { list: async () => new Map(links.map((l, i) => [String(i).padStart(8, '0'), l])) } } } })
    const v = await verifyRosterChain(await copy.storedChain(), chainOpts(obj.env, now))
    if (!v.ok) return no(`chain-${v.reason}`)
  } else if (st.has('rdel')) {
    const r = st.get('rdel')
    if (typeof r.text !== 'string') return no('rdel')
    if (!r.sig) st.set('rdel', { ...r, sig: await signRdel(r.text) })
  }
  const stop = await mayRestore(s, a)
  if (stop) return stop
  for (const [k, r] of st) if (k.startsWith('wd:') && !r.revokedAt) st.set(k, { ...r, revokedAt: now, revokedBy: 'signout' })
  if (head) st.set('signoutAt', Math.max(now, st.get('signoutAt') ?? 0))
  if (d.locked) { st.delete('pend'); st.set('locked', { from: d.locked.from, later: d.locked.later.filter(Number.isSafeInteger).slice(-20), told: false }) }
  if (st.has('pend')) st.set('pend', stretched(st.get('pend'), d.at))
  for (const [k, x] of st) await s.put(k, x)
  await s.put('bk', { key: a.id, n: d.n, late: false })
  for (const k of st.keys()) if (k.startsWith('obday:')) await indexOb(obj.env, Date.parse(`${k.slice(6)}T00:00:00Z`), a.id)
  await obj.schedule(now + 60_000) // a waiting change's time, the locked account's mail
  await restored(s, a)
  return [200, { ok: true }]
}

/** What a locked account's person reads (roster.js sends it once the directory is open). */
export const lockedMail = (locked, when) => ['Your bento/id account needs a reset', [
  `bento/id was restored from a backup. The copy of your account is from ${when(locked.from)}, and we can see that the account was changed after that${locked.later.length ? `, at ${locked.later.map(when).join(', ')}` : ''}. We no longer have those changes.`,
  'A passkey you removed since then could be on the account again, and one you added could be missing. So that nobody can use an old one, no passkey works on this account until you reset it.',
  '',
  `To reset it, open ${SIGNIN_ORIGIN}/account, enter this address and choose "Email me a reset link". The reset takes effect 72 hours later, with the new passkey you make.`,
  'Somebody who has had one of your documents open since before then may read "not verified" beside your name until they open it again.',
]]
