// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// THE BACKUP of accounts and log (README, "The backup"): what is written, when,
// and what a person's change waits for. backupseal.js makes one object,
// backupstore.js sends it, backup.mjs is the owner's side.
//
// A CHANGE THAT GIVES OR TAKES waits for the backup (saveAhead): setup, asking
// to add or remove a key, asking for a reset or a deletion, and each of them
// when it takes effect. Its order: noted as owed; worked out on a COPY of the
// account in memory (the same code, `dry`: nothing is logged, signed, mailed
// or stored); the copy written to the backup; and only then done for real, the
// roster log's line first. So a change the backup refused left no line, and a
// published line is never missing from the backup.
//
// WHAT STOPS SOMETHING never waits for it: every void link's choice, a reset
// stopped with a passkey, a sign-out everywhere, the incident lever. Neither
// does a sign-in or a check-in. They are stored first and owed.
//
// OWED. Every write to an account's storage goes through `tracked`, so an op
// that stored anything ends by noting the account in the one Backup object
// (settle), and that object has it written again, as it is really stored,
// within about a minute, until the provider has it. An account is struck off
// only by such a write. So a copy that ran AHEAD (we gave up on a write that
// then arrived, or the object stopped before storing) is put right, and each
// write takes a higher number than any before it: the highest number is the
// newest, whichever arrives last.
//
// LATE WRITES. The provider keeps replaced versions for 30 days and the last
// one to ARRIVE for good. After a write whose outcome is unknown, and after a
// deletion, the account is therefore written once more a day later, so what
// stays is the newest.
//
// BACKUP "off" (testers only) writes nothing and owes everything, from the
// first account on; switched on, all of it is written.

import { b64uEnc } from '../../../kernel/src/statements.ts'
import { sealObject, signOpen } from './backupseal.js'
import { BackupError, backupConfig, backupMode, putObject } from './backupstore.js'
import { isClosed } from './closed.js'
import { devClock, platformTime } from './devclock.js'
import { objectById, objectIn } from './stores.js'

const MIN = 60_000, DAY = 86_400_000
export const BACKUP_LIMITS = {
  /**
   * Noting an account as owed: a call to another object. This and
   * backupstore.js PUT_TIMEOUT_MS (5 s) run with the account's gate closed, one
   * after the other, up to 8 s; the log's append (rosterlog.js, 10 s) closes it
   * again. The platform ends an object whose gate stays closed for about 30 s,
   * and with it whatever it was doing: DO NOT RAISE either.
   */
  OWE_TIMEOUT_MS: 3_000,
  /** a write nobody waits for */
  BACKGROUND_PUT_MS: 20_000,
  /** how soon what is owed is written: a stop that waited for nothing is not in the backup for that long */
  SOON_MS: 5_000,
  /** and tried again */
  EVERY_MS: MIN,
  /** the public status names something owed only once it is this old */
  TELL_MS: 5 * MIN,
  /** while BACKUP is "off": how soon it is noticed that it is on */
  OFF_LOOK_MS: 60 * MIN,
  /** written once more this long after a write that may still arrive */
  AGAIN_MS: DAY,
  /** a deleted account's id is struck this long after its record stands: every version of the account has run out (30 days) */
  STRIKE_MS: 31 * DAY,
  /** the signed list of every object and its number */
  LIST_MS: DAY,
  /** writes at once, and how long one run goes on */
  AT_ONCE: 5, RUN_MS: 25_000, PAGE: 500,
  /** keys read at a time where all of them are gone through: never all in memory */
  READ_PAGE: 1_000,
  /** names in one object of the list */
  LIST_PAGE: 20_000,
}

/**
 * What an account's storage holds that is not saved: single-use challenges,
 * the links for a setup or reset not used yet (a day at most: ask again), how
 * often a setup link was mailed, a hold on a press under way, and this file's
 * own notes, the restore's and closed.js's.
 */
export const NOT_SAVED = /^(?:spent:.*|setupTok|resetTok|hold|mail|logged|bk|bkOwe|rst|seen|shut)$/
/** Third argument of a put that only moves a counter or a renewal time: not worth a write to the backup of its own. */
export const COUNT_ONLY = Object.freeze({ countOnly: true })
const KEY = /^[0-9a-f]{64}$/

/** The state of an account as it is saved: an object, storage key → value. */
export const savedState = (entries) => Object.fromEntries([...entries].filter(([k]) => !NOT_SAVED.test(k)))

/** `state` with every write to its storage noted on `obj.unsaved`. */
export function tracked(state, obj) {
  const s = () => state.storage
  // the first write of an op stores `bkOwe` with it, in the same turn, so either both are kept or neither: an object
  // that stops before the op is noted as owed (settle) finds it at its next request or alarm
  const note = (keys) => {
    if (![].concat(keys).some((k) => !NOT_SAVED.test(k))) return
    if (!obj.unsaved) Promise.resolve(s().put('bkOwe', 1)).catch(() => {}) // fails only with the object, and so does what follows
    obj.unsaved = true
  }
  const storage = {
    get: (...a) => s().get(...a), list: (...a) => s().list(...a),
    put(k, v, how) { if (how !== COUNT_ONLY) note(k); return s().put(k, v) },
    delete(k) { note(k); return s().delete(k) },
    getAlarm: () => s().getAlarm(), setAlarm: (t) => s().setAlarm(t),
    ...(typeof s().deleteAlarm === 'function' ? { deleteAlarm: () => s().deleteAlarm() } : {}),
  }
  return { id: state.id, storage, ...(typeof state.blockConcurrencyWhile === 'function' ? { blockConcurrencyWhile: (f) => state.blockConcurrencyWhile(f) } : {}) }
}

/** Storage in memory over what `base` (a Map) holds: a change is tried on it. */
function copyOf(base) {
  const m = new Map(base)
  return {
    entries: () => m,
    get: async (k) => structuredClone(m.get(k)),
    put: async (k, v) => { m.set(k, structuredClone(v)) },
    delete: async (k) => { for (const x of [].concat(k)) m.delete(x) },
    list: async (o = {}) => new Map([...m].filter(([k]) => !o.prefix || k.startsWith(o.prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, o.limit ?? Infinity).map(([k, v]) => [k, structuredClone(v)])),
    getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {},
  }
}

const within = (p, ms, message) => {
  let t
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new BackupError(message, true)), ms) })]).finally(() => clearTimeout(t))
}
/** Run `f` with the object's input gate closed (rosterlog.js `closed`): to its caller it is as atomic as a storage write. */
async function gated(state, f) {
  if (typeof state.blockConcurrencyWhile !== 'function') throw new BackupError('no blockConcurrencyWhile')
  let r
  await state.blockConcurrencyWhile(async () => { try { r = { v: await f() } } catch (e) { r = { e } } })
  if ('e' in r) throw r.e
  return r.v
}

/** Note `key` (the platform's id of an account's object, or 'log' or 'incidents') as owed. Throws a BackupError. */
export async function owe(env, key) {
  let r
  try {
    r = await within(objectIn(env, 'BACKUPS', 'backup').fetch('https://backup/op', { method: 'POST', body: JSON.stringify({ op: 'owe', key }) }), BACKUP_LIMITS.OWE_TIMEOUT_MS, 'the owed list did not answer')
  } catch (e) { throw e instanceof BackupError ? e : new BackupError(`the owed list: ${e && e.message}`) }
  if (r.status !== 200) throw new BackupError(`the owed list answered ${r.status}`)
}

/** Seal `value` as object (kind, id), number `n`, and write it. Answers { name, n, at }. */
export async function writeObject(env, kind, id, n, value, timeoutMs) {
  const cfg = await backupConfig(env), name = await cfg.signer.name(kind, id), at = Date.now()
  await putObject(env, cfg.store, name, await sealObject(cfg.key, cfg.signer, { name, n, at }, { kind, ...value }), timeoutMs)
  return { name, n, at }
}

// ---------- an account ----------

/** What the owed list calls this account: the platform's id of its object, from which nobody works out an address. */
const idOf = (obj) => { const id = obj.state.id && String(obj.state.id); if (!KEY.test(id)) throw new BackupError('an object without an id'); return id }
/** This account's storage name, which its name in the bucket is made from: as noted, else from its head, else `hint`. */
async function keyOf(obj, hint = null) {
  const key = (await obj.state.storage.get('bk'))?.key ?? (await obj.addressKey()) ?? hint
  return typeof key === 'string' && KEY.test(key) ? key : null
}

/** Take the next number for a write of this account. */
async function nextNumber(s, key, late) {
  const n = ((await s.get('bk'))?.n ?? 0) + 1
  await s.put('bk', { key, n, late })
  return n
}

/**
 * Before a change that waits for the backup: `change(o)` does everything the
 * change stores, on `o`, here a copy; what comes out is written. Throws a
 * BackupError when it is not, and the caller then changes nothing. `hint`: the
 * storage name, for an address without an account.
 */
export async function saveAhead(obj, change, hint = null) {
  const s = obj.state.storage, base = await s.list(), copy = copyOf(base)
  const o = Object.create(obj, {
    state: { value: { storage: copy, blockConcurrencyWhile: (f) => f() } },
    dry: { value: true }, unsaved: { value: false, writable: true }, logRetry: { value: 0, writable: true },
  })
  await change(o)
  await saveState(obj, copy.entries(), hint)
  // drawn while the change was tried, and in the backup now: the change itself must use the same
  for (const k of ['vrf', 'logSalt']) if (!base.has(k) && copy.entries().has(k)) await s.put(k, copy.entries().get(k))
}

/** The same with the state itself (`entries`, a Map). */
export async function saveState(obj, entries, hint = null) {
  const key = await keyOf(obj, hint)
  if (!key) throw new BackupError('no name for this account')
  const mode = backupMode(obj.env), s = obj.state.storage
  await gated(obj.state, async () => {
    await owe(obj.env, idOf(obj))
    if (mode === 'off') return
    // `late` until the write is known to have arrived: the object may stop meanwhile
    const late = (await s.get('bk'))?.late === true
    const n = await nextNumber(s, key, true)
    try { await writeObject(obj.env, 'account', key, n, { key, state: savedState(entries) }) } catch (e) {
      if (e instanceof BackupError && !e.unknown) await s.put('bk', { key, n, late }) // refused: it cannot arrive
      throw e
    }
    await s.put('bk', { key, n, late })
  })
}

/** Before something that never waits for the backup, best effort: noted first, so a stop right after it is stored is not forgotten. */
export async function oweFirst(obj) {
  if (obj.dry) return
  if (Date.now() < (obj.oweRetry ?? 0)) return // it did not answer a moment ago: one press must not wait for it several times
  try { const key = await keyOf(obj); if (key) await gated(obj.state, () => owe(obj.env, idOf(obj))) } catch (e) { oweLater(obj, e) }
}

const oweLater = (obj, e) => { obj.oweRetry = Date.now() + BACKUP_LIMITS.EVERY_MS - 1000; console.log(`roster: ${e && e.message}`) }

/** The end of every op: what it stored is owed. Never throws; an owed list that does not answer is asked again by the alarm. */
export async function settle(obj, hint = null) {
  if (!obj.unsaved) return
  obj.unsaved = false
  const s = obj.state.storage
  try {
    const key = await keyOf(obj, hint)
    if (!key) return void (await s.delete('bkOwe')) // nothing is stored for good under an address nobody has set up
    if (!(await s.get('bk'))) await s.put('bk', { key, n: 0, late: false }) // the name outlives the head (a deletion)
    if (Date.now() < (obj.oweRetry ?? 0)) throw new BackupError('the owed list did not answer a moment ago')
    await owe(obj.env, idOf(obj)).catch((e) => { oweLater(obj, e); throw e })
    if (!obj.unsaved && (await s.get('bkOwe'))) await s.delete('bkOwe')
  } catch (e) {
    console.log(`roster: ${e && e.message}`)
    await s.put('bkOwe', 1)
    await obj.schedule(Date.now() + BACKUP_LIMITS.EVERY_MS)
  }
}
/** At the start of an op or an alarm: what an earlier one stored and could not note is noted at the end of this one. */
export async function settleOwed(obj) { if (await obj.state.storage.get('bkOwe')) obj.unsaved = true }

/** The Backup object asks: write this account as it is stored. `last`: a day after a write that might still arrive. */
export async function writeAccount(obj, { last = false } = {}) {
  const s = obj.state.storage
  // read and numbered in one step: no change can come between, so a higher number is never an older state
  const all = await s.list(), bk = all.get('bk'), key = bk?.key ?? (await keyOf(obj))
  if (!key) return { none: true }
  const gone = !all.has('head') && all.has('rdel'), n = await nextNumber(s, key, bk?.late === true && !last)
  const late = () => s.get('bk').then((b) => s.put('bk', { ...b, late: true }))
  try {
    const w = await writeObject(obj.env, 'account', key, n, { key, state: savedState(all) }, BACKUP_LIMITS.BACKGROUND_PUT_MS)
    return { wrote: [w], again: !last && (gone || bk?.late === true), gone }
  } catch (e) {
    if (e instanceof BackupError && e.unknown) await late()
    throw e
  }
}

// ---------- the one Backup object ----------

const json = (status, body) => Response.json(body, { status })
/** For the owed list: a provider's or the platform's reason, in few words, never a value. */
const why = (e) => String((e && e.message) || 'unknown').replace(/[^\x20-\x7e]/g, '').slice(0, 120)

/**
 * What is owed, since when, and what was written: one object, "backup".
 *
 *   o:<key>    { since, t }          owed; `t` changes each time it is noted
 *   w:<name>   { n, at, key }        the newest write of each object; `gone` for a deleted account, and no `key` once it is struck
 *   again:<key> <time>               written once more then (LATE WRITES)
 *   strike:<key> { at, name }        a deleted account's key goes from its w: then
 *   sum        { oldest, last, listAt, failedAt, epoch, whole }   all the status needs, in ONE value: `oldest` since
 *              when something is owed (right after each run, never too young between), `epoch` the BACKUP_EPOCH
 *              everything is being written under, `whole` the one under which all of it was
 *   fail, after, noting   the last failure in words, where the next run goes on, how far a new epoch was noted
 *
 * It is the only list of accounts there is, by the platform's ids: they find an
 * account's object, and hold nothing an address could be tried against outside
 * this Cloudflare account. A deleted account's is struck once its last version
 * has run out.
 */
export class Backup {
  constructor(state, env) { devClock(env); this.state = state; this.env = env }

  async fetch(req) {
    const s = this.state.storage, now = Date.now()
    let a
    try { a = await req.json() } catch { return json(400, { error: 'bad-request' }) }
    if (a.op === 'owe') {
      if (a.key !== 'log' && a.key !== 'incidents' && !(typeof a.key === 'string' && KEY.test(a.key))) return json(400, { error: 'key' })
      await this.note(a.key, now)
      await this.arm(now + BACKUP_LIMITS.SOON_MS)
      return json(200, { ok: true })
    }
    if (a.op === 'restore' && a.kind === 'numbers') {
      // the list goes on above the one in the bucket (restore.js); what was restored notes itself as owed
      if (!Number.isSafeInteger(a.data?.listN) || a.data.listN < 0) return json(400, { error: 'data' })
      await s.put('listN', Math.max(a.data.listN, (await s.get('listN')) ?? 0))
      return json(200, { ok: true })
    }
    if (a.op === 'status') {
      // ONE read, however much is owed: every change waits for this object, and anybody may ask
      const mode = this.mode(), x = (await s.get('sum')) ?? {}
      // switched on, or a new epoch: looked at now, not at the next hour
      if (mode === 'on' && x.epoch !== this.epoch()) await this.arm(now)
      const hour = (t) => (Number.isSafeInteger(t) ? t - (t % 3_600_000) : null)
      // strangers read this: no exact time at which somebody changed something
      return json(200, {
        backup: mode ?? 'not set', owedSince: x.oldest !== undefined && now - x.oldest > BACKUP_LIMITS.TELL_MS ? hour(x.oldest) : null, written: hour(x.last), listed: hour(x.listAt),
        all: mode === 'on' && x.whole === this.epoch(), failedAt: hour(x.failedAt),
      })
    }
    return json(400, { error: 'op' })
  }

  mode() { try { return backupMode(this.env) } catch { return null } }
  epoch() { return `1.${typeof this.env.BACKUP_EPOCH === 'string' ? this.env.BACKUP_EPOCH : ''}` }
  async sum(more) { const s = this.state.storage; await s.put('sum', { ...(await s.get('sum')), ...more }) }
  /** Every entry under `prefix`, page by page. */
  async* pages(prefix) {
    let after
    for (;;) {
      const page = [...await this.state.storage.list({ prefix, limit: BACKUP_LIMITS.READ_PAGE, ...(after ? { startAfter: after } : {}) })]
      if (page.length) yield page
      if (page.length < BACKUP_LIMITS.READ_PAGE) return
      after = page.at(-1)[0]
    }
  }

  async note(key, now) {
    const s = this.state.storage, had = await s.get(`o:${key}`)
    if ((await s.get('sum'))?.oldest === undefined) await this.sum({ oldest: now })
    await s.put(`o:${key}`, { since: had?.since ?? now, t: b64uEnc(crypto.getRandomValues(new Uint8Array(9))) })
  }
  async arm(t) {
    const at = await this.state.storage.getAlarm()
    if (at === null || at === undefined || at > platformTime(t)) await this.state.storage.setAlarm(platformTime(t))
  }

  async alarm() {
    const s = this.state.storage
    let next = BACKUP_LIMITS.EVERY_MS
    try {
      // closed (closed.js): nothing is written before the directory is open again
      if (isClosed(this.env)) next = BACKUP_LIMITS.EVERY_MS
      else if (this.mode() === 'on') next = await this.run(Date.now())
      else next = BACKUP_LIMITS.OFF_LOOK_MS
    } catch (e) { await this.failed(e) }
    // an alarm that threw would be tried a few times and then never again
    await s.setAlarm(platformTime(Date.now() + next))
  }
  async failed(e) {
    console.log(`backup: ${why(e)}`)
    await this.state.storage.put('fail', { at: Date.now(), why: why(e) })
    await this.sum({ failedAt: Date.now() })
  }

  /** One run; answers how long until the next. */
  async run(start) {
    const s = this.state.storage, next = await this.owed(start)
    // since when, for the status: what was struck off may have been the oldest
    let oldest
    for await (const page of this.pages('o:')) for (const [, o] of page) if (oldest === undefined || o.since < oldest) oldest = o.since
    await this.sum({ oldest, ...(oldest === undefined && !(await s.get('noting')) ? { whole: this.epoch() } : {}) })
    return next
  }
  async owed(start) {
    const s = this.state.storage
    if ((await s.get('sum'))?.epoch !== this.epoch()) {
      // first time on, or BACKUP_EPOCH was changed: everything there is, the log and the incidents too
      for (const k of ['log', 'incidents']) if (!(await s.get(`o:${k}`))) await this.note(k, start)
      await s.put('logAll', 1)
      await s.put('noting', 'w:')
      await this.sum({ epoch: this.epoch(), listAt: undefined })
    }
    for (let from = await s.get('noting'); from;) {
      const page = [...await s.list({ prefix: 'w:', limit: BACKUP_LIMITS.READ_PAGE, startAfter: from })]
      // The list starts afresh: each write puts its entry back, under the name it has now. So another bucket or another
      // names' key leaves nothing in it that is not there; a struck one, which nothing can write again, leaves it.
      for (const [k, w] of page) { if (w.key && !(await s.get(`o:${w.key}`))) await this.note(w.key, start); await s.delete(k) }
      if (page.length < BACKUP_LIMITS.READ_PAGE) { await s.delete('noting'); break }
      await s.put('noting', (from = page.at(-1)[0]))
      if (Date.now() - start > BACKUP_LIMITS.RUN_MS) return 1000 // the rest at once after this
    }
    for (const [k, at] of await s.list({ prefix: 'again:' })) if (at <= start) { await this.note(k.slice(6), start); await s.put(`last:${k.slice(6)}`, 1); await s.delete(k) }

    for (const [k, x] of await s.list({ prefix: 'strike:' })) if (x.at <= start) {
      const w = await s.get(`w:${x.name}`)
      if (w?.gone) await s.put(`w:${x.name}`, { n: w.n, at: w.at, gone: true }) // set up again meanwhile: it is not gone, and stays
      await s.delete(k)
    }

    const after = await s.get('after')
    let page = [...await s.list({ prefix: 'o:', limit: BACKUP_LIMITS.PAGE, ...(after ? { startAfter: after } : {}) })]
    if (!page.length && after) page = [...await s.list({ prefix: 'o:', limit: BACKUP_LIMITS.PAGE })]
    let stopped = false
    for (let i = 0; i < page.length && !stopped; i += BACKUP_LIMITS.AT_ONCE) {
      const some = page.slice(i, i + BACKUP_LIMITS.AT_ONCE)
      const done = await Promise.all(some.map(([k, o]) => this.write(k.slice(2), o)))
      await s.put('after', some.at(-1)[0])
      // nothing went: the provider is down or refuses, and asking for everybody else would only tell us again
      stopped = done.every((d) => !d) || Date.now() - start > BACKUP_LIMITS.RUN_MS
      if (stopped && done.some((d) => d)) return 1000 // only the time was up
    }
    if (stopped) return BACKUP_LIMITS.EVERY_MS
    if (page.length === BACKUP_LIMITS.PAGE || (await s.get('logAll'))) { if (page.length < BACKUP_LIMITS.PAGE) await s.delete('after'); return 1000 }
    await s.delete('after')

    const listAt = (await s.get('sum'))?.listAt ?? 0
    if (start - listAt >= BACKUP_LIMITS.LIST_MS) { await this.list(start); await this.note('incidents', start) }
    const owed = (await s.list({ prefix: 'o:', limit: 1 })).size
    const soon = [...(await s.list({ prefix: 'again:' })).values(), ...[...(await s.list({ prefix: 'strike:' })).values()].map((x) => x.at)].map((t) => t - Date.now())
    return Math.max(1000, Math.min(owed ? BACKUP_LIMITS.EVERY_MS : Infinity, BACKUP_LIMITS.LIST_MS, ...soon))
  }

  /** Have one owed object written; true when it was. */
  async write(key, o) {
    const s = this.state.storage, last = (await s.get(`last:${key}`)) === 1
    try {
      const obj = key === 'log' ? objectIn(this.env, 'ROSTER_LOG', 'log') : key === 'incidents' ? objectIn(this.env, 'OBINDEX', 'incidents') : objectById(this.env, 'ROSTER', key)
      const r = await obj.fetch('https://backup/op', { method: 'POST', body: JSON.stringify({ op: 'backupWrite', last, ...(key === 'log' && (await s.get('logAll')) ? { all: await s.get('logAll') } : {}) }) })
      const j = await r.json()
      if (r.status !== 200) throw new BackupError(typeof j.why === 'string' ? j.why : `an object answered ${r.status}`)
      for (const w of j.wrote ?? []) {
        const had = await s.get(`w:${w.name}`)
        // struck already, and written once more for some note of its own that ran out: it stays struck
        const struck = j.gone && had?.gone && !had.key
        if (!had || had.n < w.n) await s.put(`w:${w.name}`, { n: w.n, at: w.at, ...(struck ? {} : { key }), ...(j.gone ? { gone: true } : {}) })
        const strike = j.gone && !struck ? await s.get(`strike:${key}`) : null
        if (j.gone && !struck && strike?.name !== w.name) await s.put(`strike:${key}`, { at: strike?.at ?? w.at + BACKUP_LIMITS.STRIKE_MS, name: w.name })
        await this.sum({ last: w.at })
      }
      if (key === 'log' && j.wrote?.length) await obj.fetch('https://backup/op', { method: 'POST', body: JSON.stringify({ op: 'backupSeen', names: j.wrote.map((w) => w.name) }) })
      if (j.more !== undefined) { if (j.more) { await s.put('logAll', j.more); return true } await s.delete('logAll') } // the log's older runs, some at a time: still owed
      if (last) await s.delete(`last:${key}`)
      if (j.again && !(await s.get(`again:${key}`))) await s.put(`again:${key}`, Date.now() + BACKUP_LIMITS.AGAIN_MS)
      // struck off only if nothing was noted while it was written
      if ((await s.get(`o:${key}`))?.t === o.t) await s.delete(`o:${key}`)
      return true
    } catch (e) { await this.failed(e); return false }
  }

  /** The signed list: every object's name and number, readable without the offline key (backup.mjs check). */
  async list(now) {
    const s = this.state.storage, cfg = await backupConfig(this.env)
    const n = ((await s.get('listN')) ?? 0) + 1
    let count = 0, i = 0, part = []
    for await (const page of this.pages('w:')) count += page.length
    const parts = Math.max(1, Math.ceil(count / BACKUP_LIMITS.LIST_PAGE))
    await s.put('listN', n)
    const write = async () => {
      const name = await cfg.signer.name('list', String(i))
      await putObject(this.env, cfg.store, name, await signOpen(cfg.signer, { name, n, at: now }, { kind: 'list', part: i, parts, objects: part }), BACKUP_LIMITS.BACKGROUND_PUT_MS)
      i++
      part = []
    }
    // one part in memory at a time; what comes in meanwhile is in the next list
    for await (const page of this.pages('w:')) for (const [k, w] of page) if (i < parts) { part.push([k.slice(2), w.n]); if (part.length === BACKUP_LIMITS.LIST_PAGE) await write() }
    while (i < parts) await write()
    await this.sum({ listAt: now })
  }
}

/** The public status (worker.js): on or off, since when something is owed, when something was last written. No counts. */
export async function backupStatus(env) {
  const r = await objectIn(env, 'BACKUPS', 'backup').fetch('https://backup/op', { method: 'POST', body: JSON.stringify({ op: 'status' }) })
  if (r.status !== 200) throw new Error('the backup status does not answer')
  return r.json()
}
