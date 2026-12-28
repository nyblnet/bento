// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// ACCOUNT DELETION, in the address's Roster object (roster.js hands these ops
// here, as it does the browser ones).
//
// A member asks with `adel.` (kernel/src/roster.ts), an assertion for a
// passkey, a raw signature for the recovery key, a `roster` co-sign for a
// consent key, over a single-use challenge of its own audience (`adel`). The
// deletion is QUEUED like any change: one at a time, 72 hours on the
// directory's clock (DELETE_WAIT_MS), and only once its waiting notice was
// accepted by the mailer, because that notice carries the void link that stops
// it. The rules security set for it (security's review of the kernel layout,
// D-A1 to D-A4):
//
// - D-A1. Cancel on the void page bars the member that asked from asking for
//   anything for 72 hours, whatever its kind (roster.js's void op), so a stolen
//   key cannot re-file the moment it is voided and keep the owner's removal of
//   it out of the one-change queue. Remove (offered only while another live
//   member stays) suspends the asker at once with a `q` link that carries the
//   adel. text and its proof, and queues its removal, as for a member change.
// - D-A2. A reset request DROPS a waiting deletion: never set aside, never
//   brought back by a stopped reset (roster.js's reset op; only a waiting
//   removal is set aside).
// - D-A3. No deletion while anything else waits, an undo window included
//   (the single-pend rule), nor while the roster is held (a Remove or a
//   reset's notice is going out). The way without a passkey is NOT built: whether it
//   is a mailed-link deletion (which would need a member's stop statement so it
//   is no faster or less stoppable than a reset) or "reset, then delete" is the
//   maintainer's call. Until then only a member can ask.
// - D-A4. When the wait ends the deletion is carried out only if it is still
//   the waiting change, the hold is off, and the head is still the one the
//   adel. named. The directory then signs and STORES the deletion record
//   (`rdel.`, kernel) FIRST: without the key nothing is removed. It then
//   removes everything the object holds for the account (the chain, the
//   passkeys, the browser certificates, the challenges, the tokens and the
//   event log; the waiting deletion and the head last, so a purge that fails
//   part way is finished by the next alarm) and keeps only the record, which it serves where peers fetch the chain: GET /v1/roster,
//   the browser head and check-in, and the certificate status all answer
//   "deleted" with it, never "unknown". A later setup at the address works; the
//   record stays beside the new chain.
// - An opener can never cause a deletion: a request that names one (`rq`) is
//   refused, and the sign-in host never sends one.
//
// How long the record (and anything else) is kept after a deletion is the
// maintainer's to decide; today the record is kept and everything else goes.

import { b64uEnc, sha256b64u, signStatement } from '../../../kernel/src/statements.ts'
import { accountNameOf, buildRdel, parseAdel, parseRos, verifyAdel, DELETE_WAIT_MS } from '../../../kernel/src/roster.ts'
import { PASSKEY } from './passkey.js'
import { unindexOb } from './obindex.js'
import { floor } from './floor.js'
import { LogError, accountLeaf } from './rosterlog.js'
import { saveAhead, saveState } from './backup.js'
import { BackupError } from './backupstore.js'

export const DELETION_OPS = Object.freeze(['deleteRequest'])

/** The kinds of void link a deletion's waiting notice carries (links.js): with Remove, or Cancel only. */
export const DELETION_VOID_KINDS = Object.freeze({ remove: 'd', cancelOnly: 'e' })

const when = (t) => new Date(t).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
const HOW = { setup: 'at setup', browser: 'from a browser', app: 'from an app' }
const hostClass = (origin) => PASSKEY.origins[origin] ?? 'browser'
const KIND_WORD = { pk: 'passkey', rk: 'recovery key', ck: 'app consent key' }

/** A passkey's signature counter, from its authenticatorData (bytes 33..36). */
function counterOf(ad) {
  if (typeof ad !== 'string') return null
  let b
  try { b = Uint8Array.from(atob(ad.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((ad.length + 3) % 4)), (c) => c.charCodeAt(0)) } catch { return null }
  return b.length >= 37 ? ((b[33] << 24) >>> 0) + (b[34] << 16) + (b[35] << 8) + b[36] : null
}

let dirSigner = null
/** The directory's signature over an rdel. text. Throws without the key. */
export async function signRdel(env, text) {
  if (typeof env.DIR_KEY_JWK !== 'string' || typeof env.DIR_KID !== 'string') throw new Error('DIR_KEY_JWK and DIR_KID are not configured')
  if (!dirSigner || dirSigner.jwk !== env.DIR_KEY_JWK) {
    dirSigner = { jwk: env.DIR_KEY_JWK, key: await crypto.subtle.importKey('jwk', JSON.parse(env.DIR_KEY_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) }
  }
  return signStatement(dirSigner.key, text)
}
/**
 * The directory's signature over the rdel. text, with its online key; throws
 * when it is not configured. The roster log takes the record (a d leaf) BEFORE
 * it is signed; its salt is returned to be kept in the retained record, which
 * is published anyway, so the d leaf still opens once the account's logSalt
 * is gone with the rest of it; so is the leaf's index, so a restore can tell
 * that the log has it. `dry`: the same record before it is logged and
 * signed (`sig` null), for the backup, which has it first.
 */
async function signRecord(env, state, address, rec, dry = false) {
  if (typeof env.DIR_KID !== 'string') throw new Error('DIR_KEY_JWK and DIR_KID are not configured')
  floor(env, rec.requestedAt, rec.deletedAt)
  const text = buildRdel({ ...rec, kid: env.DIR_KID })
  const { salt, idx } = await accountLeaf(env, state, address, 'd', rec.requestedAt, rec.deletedAt, text, null, dry)
  return { text, sig: dry ? null : await signRdel(env, text), rlSalt: salt, rlIdx: idx }
}

/** The stored deletion record, as peers get it: { text, sig }, or null. */
export async function deletionRecord(s) {
  const r = await s.get('rdel')
  return r && typeof r.text === 'string' && typeof r.sig === 'string' ? { text: r.text, sig: r.sig } : null
}

/** The roster state the kernel's verifyAdel reads: the stored head (the directory holds the whole chain). */
async function stateOf(obj, cur) {
  const address = (await parseRos(cur.ros)).value.address
  return {
    address, seq: cur.seq, headHash: cur.hash, ripenedAt: cur.ripenedAt, createdAt: await obj.createdAt(cur), lastResetAt: null, sinceExact: false, heads: [],
    members: cur.members.map((m) => ({ ...m, since: cur.ripenedAt })),
  }
}

/**
 * One deletion op on the Roster object `obj`. `h` carries roster.js's own
 * helpers: spend, out, origin, notify, fingerprint, named, rosterLines,
 * voidLines, mintToken.
 */
export async function deletionOp(obj, a, now, h) {
  const s = obj.state.storage
  const { spend, out } = h

  if (a.op === 'deleteRequest') {
    // a text that is not an adel. at all never spends the challenge (the kernel's grammar rule);
    // everything after it is checked only once the challenge is spent
    if (typeof a.text !== 'string' || !parseAdel(a.text)) return out(400, { error: 'grammar' })
    if (!(await spend())) return out(400, { error: 'nonce' })
    if (a.rq !== undefined && a.rq !== '') return out(400, { error: 'rq' }) // an opener never causes a deletion
    await obj.ripen(now)
    const cur = await s.get('head')
    if (!cur) return (await deletionRecord(s)) ? out(410, { error: 'deleted' }) : out(404, { error: 'not-found' })
    // one change at a time: nothing while a change, a reset, a removal (its undo window) or another deletion waits
    if (await s.get('pend')) return out(409, { error: 'pending' })
    if (await obj.held(now)) return out(409, { error: 'pending' })

    // the member who asked: a passkey by its credential, a recovery or consent key by its key
    const byCred = typeof a.credId === 'string' ? await s.get(`cid:${a.credId}`) : undefined
    const signerPub = byCred ?? (typeof a.signer === 'string' ? a.signer : undefined)
    const member = signerPub ? cur.members.find((m) => m.pub === signerPub) : undefined
    if (!member) return out(400, { error: 'signer' })
    if (member.kind === 'pk' && !byCred) return out(400, { error: 'signer' }) // a passkey is named by its credential
    // G4b, for every kind (D-A1): a member whose last request was cancelled from the void page waits 72 hours
    const coolUntil = await s.get(`cool:${member.pub}`)
    if (coolUntil && coolUntil > now) return out(403, { error: 'cooldown', until: coolUntil })
    const proof = member.kind === 'pk' ? { assertion: a.assertion } : member.kind === 'rk' ? { sig: a.sig } : { cns: a.cns, sig: a.sig }

    // the kernel's one verifier (the challenge is already spent: spend() => true)
    const v = await verifyAdel(a.text, member.pub, proof, {
      roster: await stateOf(obj, cur), challenge: a.challenge, spend: () => true, rpId: PASSKEY.rpId, origins: Object.keys(PASSKEY.origins),
      consentRp: 'bento', now,
    })
    if (!v.ok) return out(v.reason === 'roster-head' ? 409 : v.reason === 'quarantined' ? 403 : 400, { error: v.reason })
    // a passkey's counter, in order per credential (the kernel checks the signature, not the count)
    let co = ''
    if (member.kind === 'pk') {
      const rec = await s.get(`pk:${member.pub}`)
      const count = counterOf(a.assertion?.authenticatorData)
      if (!rec || count === null) return out(400, { error: 'assertion' })
      if ((count !== 0 || rec.signCount !== 0) && count <= rec.signCount) return out(400, { error: 'assertion-sign-count' })
      await s.put(`pk:${member.pub}`, { ...rec, signCount: count })
      try { co = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(a.assertion.clientDataJSON.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((a.assertion.clientDataJSON.length + 3) % 4)), (c) => c.charCodeAt(0)))).origin ?? '' } catch { co = '' }
    }

    const address = v.value.address
    const how = member.kind === 'pk' ? hostClass(co) : 'app'
    const vt = await h.mintToken('void')
    // Remove only while another live member would stay once the asker is suspended (G4c)
    const others = cur.members.some((m) => !m.quarantined && m.pub !== member.pub)
    const vk = others ? DELETION_VOID_KINDS.remove : DELETION_VOID_KINDS.cancelOnly
    const p = {
      kind: 'deletion', ros: a.text, hash: await sha256b64u(a.text), headHash: v.value.headHash, change: { op: 'delete', pub: member.pub },
      signer: member.pub, signerKind: member.kind, credId: byCred ? a.credId : null, assertion: proof.assertion, proof,
      requestedAt: now, ripensAt: now + DELETE_WAIT_MS, voidTok: vt.h, voidKind: vk, os: h.origin, rq: '', co, how,
    }
    // the slot first, marked unsent; the notice; then queued only if the mailer took it (D1, D1a)
    await s.put('pend', { ...p, mailed: false })
    const ours = async () => {
      const q = await s.get('pend')
      return !!q && q.mailed === false && q.ros === p.ros && q.requestedAt === p.requestedAt
    }
    // the roster log takes the request (q, over the head it names) before its notice goes: a refusal queues nothing
    // and the backup has it before the log does (backup.js)
    try {
      await saveAhead(obj, (o) => o.state.storage.put('pend', { ...p, mailed: false }))
      await accountLeaf(obj.env, obj.state, address, 'q', p.requestedAt, p.ripensAt, `deletion.${p.headHash}`)
    } catch (e) {
      if (!(e instanceof LogError) && !(e instanceof BackupError)) throw e
      if (await ours()) await s.delete('pend')
      return out(503, { error: e instanceof BackupError ? 'backup' : 'mail' })
    }
    const records = await obj.records(cur.members)
    const asker = member.kind === 'pk' ? await h.named(member.pub, records[member.pub])
      : `the ${KIND_WORD[member.kind]} ${await h.fingerprint(member.pub)}`
    const sent = await h.notify(address, 'Your bento/id account is about to be DELETED', [
      `At ${when(now)} someone asked to DELETE this bento/id account, ${HOW[how]}.`,
      `It was asked for by ${asker}.`,
      `The account will be deleted at ${when(p.ripensAt)}, 72 hours after it was asked for. Then every passkey on it stops working, and people can no longer check new work against it.`,
      '',
      'The passkeys on this account now:',
      ...(await h.rosterLines(cur.members, records, null)),
      '',
      ...h.voidLines(address, vt.token, vk, p.ripensAt),
    ], 'roster')
    if (!sent) {
      if (await ours()) await s.delete('pend')
      return out(503, { error: 'mail' })
    }
    if (!(await ours())) return out(409, { error: 'superseded' })
    await s.put('pend', { ...p, mailed: true })
    await obj.schedule(p.ripensAt)
    await obj.log({ k: 'delete-request', at: now, seq: cur.seq, op: 'delete', pub: member.pub, by: member.pub, os: h.origin, rq: '', co })
    return out(202, { requestedAt: now, ripensAt: p.ripensAt })
  }

  return out(400, { error: 'bad-op' })
}

/**
 * The waiting deletion `p` is due (roster.js apply, from ripen: the hold is
 * off and it is the waiting change). Carried out only if the head is still the
 * one it named; otherwise it is dropped and the address is told why.
 */
export async function executeDeletion(obj, p, now, h) {
  // ONE run at a time (security's M4 on #1018): the day-index calls below are subrequests, so the input gate opens
  // while they wait, and a request's ripen could otherwise start a second run that signs the record again, mails
  // again, or (after a new setup at the address) has its purge wipe the new account when the first run resumes.
  // A request that finds a run under way sees the account still standing and the deletion still waiting: the
  // roster's held() answers held while obj.deleting is set (M7), so a ripen stops before it gets here; this check
  // is for any other caller.
  if (obj.deleting) return false
  obj.deleting = true
  try { return await executeDeletionOnce(obj, p, now, h) } finally { obj.deleting = false }
}

async function executeDeletionOnce(obj, p, now, h) {
  const s = obj.state.storage
  // never on a clock read from a missing field: a deletion with no times, or one
  // that claims to be due before its 72 hours, is not carried out (it stays, so
  // a Cancel still finds it)
  if (!Number.isSafeInteger(p.ripensAt) || !Number.isSafeInteger(p.requestedAt) || now < p.ripensAt || now - p.requestedAt < DELETE_WAIT_MS) return false
  const cur = await s.get('head')
  const address = cur ? (await parseRos(cur.ros)).value.address : null
  if (!cur || cur.hash !== p.headHash) {
    // the account changed under it (a revert, any immediate link): it is not carried out
    await s.delete('pend')
    await obj.ended(p.voidTok, 'preempted', now)
    await obj.log({ k: 'delete-dropped', at: now, seq: cur?.seq ?? -1, op: 'delete', pub: p.signer, by: p.signer, why: 'head' })
    if (address) {
      await h.notify(address, 'Your bento/id account was NOT deleted', [
        `The deletion of this account asked for at ${when(p.requestedAt)} was not carried out: the account's passkeys changed while it waited.`,
        'Nothing was deleted. Ask again if you still want the account deleted.',
      ])
    }
    return false
  }
  const name = await accountNameOf(address)
  if (!name) throw new Error('an address with no storage name') // never: the head parsed
  // the record FIRST: without the key nothing is removed
  const fields = { accountName: b64uEnc(name), lastHeadHash: cur.hash, lastSeq: cur.seq, requestedAt: p.requestedAt, deletedAt: now, by: 'm' }
  // the backup before anything: there, the record takes the place of the account. Refused, the deletion goes on waiting
  await saveState(obj, new Map([['rdel', { ...await signRecord(obj.env, obj.state, address, fields, true), deletedAt: now }]]))
  const rec = await signRecord(obj.env, obj.state, address, fields)
  // From here the run holds the roster (security's M6 on #1018): the index calls below open the input gate, and the
  // one-run guard makes a ripen landing then skip, so without the hold the deletion still looks waiting and an
  // owner's Cancel or Remove, a reset or a request would be accepted and then overridden by this run. Every op that
  // could act on the waiting deletion refuses while held; the purge removes the hold with everything else. Taken
  // AFTER signing, which throws for a missing key or a log that did not take the d leaf: a deletion that cannot sign
  // leaves no hold. Signing calls the roster log, with the gate closed (rosterlog.js accountLeaf), so nothing lands
  // between the checks above and the hold.
  await obj.takeHold(now, 'delete')
  // ... and STORED first: a purge that fails part way must never leave the
  // address with neither its head nor its record (a bare 404)
  await s.put('rdel', { ...rec, deletedAt: now })
  await obj.schedule(now + 60_000) // the retry, if the purge below fails part way (cleared once it is done)
  // out of the incident lever's day index first: every day this account was filed under, as its obday: notes
  // name them (a failed write throws, and the retry finishes it while the notes are still here)
  const ak = await obj.addressKey()
  // listed again until no day is new: a request at bento/home's request while a call waits notes its day first
  const done = new Set()
  for (;;) {
    const days = [...(await s.list({ prefix: 'obday:' })).keys()].filter((k) => !done.has(k))
    if (!days.length) break
    for (const k of days) { await unindexOb(obj.env, k.slice(6), ak); done.add(k) }
  }
  // everything else the object holds for the account goes; the waiting change
  // and the head go LAST, in one batch, so a purge that fails part way leaves
  // the deletion waiting and the next alarm (or request) finishes it
  // vrf goes last too: a retry's d leaf still names the account by it, once the chain its generation comes from is gone
  const keep = new Set(['rdel', 'pend', 'head', 'vrf', 'bk', 'bkOwe'])
  for (;;) {
    const keys = [...(await s.list({ limit: 128 })).keys()].filter((k) => !keep.has(k))
    if (!keys.length) break
    await s.delete(keys)
  }
  await s.delete(['pend', 'head', 'vrf'])
  if (typeof s.deleteAlarm === 'function') await s.deleteAlarm() // the retry is not needed now
  // the deletion's own void link answers "deleted", not "unknown" (F2); ended() also sets the alarm that purges
  // that entry, on every path that carries a deletion out (the alarm's ripen, or any request's)
  await obj.ended(p.voidTok, 'deleted', now)
  await h.notify(address, 'Your bento/id account was deleted', [
    `At ${when(now)} this bento/id account was deleted, as asked for at ${when(p.requestedAt)}.`,
    'Its passkeys no longer work, and people can no longer check new work against it. Work signed before now still shows who signed it, marked "account deleted".',
    'You can set up a new account for this address at any time. It starts new: people who knew the old one see that it changed.',
  ])
  return true
}
