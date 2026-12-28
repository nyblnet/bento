// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The roster transparency log (launch slice: the directory WRITES it and
// publishes witnessed checkpoints; nothing reads it yet). One Durable Object,
// `RosterLog`, named "log".
//
// THE LEAF (permanent: a later client checks every one), one ASCII line:
//
//   rl1.<T>.<idx>.<t1>.<t2>.<commit>
//
//   T       g genesis, q request queued, r ripening (a chain link), v void or
//           cancel, d deletion record, i incident record
//   idx     43 chars base64url: the account's VRF index (vrf.js); 43 'A's
//           (zero bytes) for g and i, which are not per account
//   t1, t2  decimal ms, no leading zeros; t2 present for q r d, empty otherwise
//   commit  base64url(SHA-256("bento-rlog/1/commit\n" || salt || "\n" || payload))
//
// Strict grammar: an unknown type, a field out of shape, an extra field, a
// non-canonical base64url character or t1 > t2 is refused. at(leaf), the time
// that orders it, is t1 for g q v i and t2 for r d.
//
// THE TREE is RFC 6962 / 9162: leaf hash SHA-256(0x00 || leaf), node hash
// SHA-256(0x01 || left || right). Leaf 0 is the genesis leaf, written at boot
// from the configuration, so the log is never empty; a configuration that no
// longer matches it (origin, VRF key, log key, floor), or a log key NAME other
// than the one stored at boot (the published vkey), answers 500 to every op, so
// config drift never silently forks the log.
//
// CHECKPOINTS are C2SP tlog-checkpoint signed notes, signed with an Ed25519
// log key (signed-note type 0x01), built hourly while the log grows (and on the
// first append after an idle hour), stored, then sent to each configured
// witness (C2SP tlog-witness add-checkpoint). A witness's cosignature (type
// 0x04, timestamped) is kept only once it verifies and its time is within
// SKEW_MS of now (it is the outside time bound, so a witness's wrong clock must
// not become the log's). A witness that fails never blocks an append or the
// self-signed checkpoint.
//
// THE TIME RULES an append must meet: every time >= MIN_COUNTERSIGN_AT; at(leaf)
// no earlier than SKEW_MS before NOW, nor before the last checkpoint minus
// SKEW_MS (no leaf may claim a time a checkpoint already excluded: this is what
// later makes backdating visible; and judged against now too, because no
// checkpoint is made while the log is idle or down, so the last one can be
// hours old and would let a leaf claim any time since);
// nothing later than now + SKEW_MS except a queued request's t2 (when it
// ripens). An identical leaf already in the log is answered with its index,
// without the time rules: a retry after a crash adds nothing new.

import { b64uEnc, b64uDec } from '../../../kernel/src/statements.ts'
import { publicKey as vrfPublicKey, accountIndex } from './vrf.js'
import { devClock } from './devclock.js'
import { objectIn } from './stores.js'
import { owe, writeObject, BACKUP_LIMITS } from './backup.js'
import { BackupError, backupMode } from './backupstore.js'

const MIN = 60_000, HOUR = 60 * MIN
export const LOG_LIMITS = {
  /** clock skew allowed between the Roster objects and the log */
  SKEW_MS: 5 * MIN,
  /** checkpoint cadence while the log grows */
  CHECKPOINT_MS: HOUR,
  /** one witness call, bounded */
  WITNESS_TIMEOUT_MS: 10_000,
  /** one append from a Roster object, bounded: its gate is closed meanwhile, and the platform resets an object whose gate stays closed 30 s */
  APPEND_TIMEOUT_MS: 10_000,
  /** lines in one object of the backup */
  SAVE_RUN: 4_000,
  /** signed-note verifiers must accept 16 signatures; we never configure more */
  MAX_WITNESSES: 15,
}
export const LEAF_TYPES = 'gqrvdi'
export const ZERO_IDX = 'A'.repeat(43)
const COMMIT_DOMAIN = 'bento-rlog/1/commit\n'

const enc = new TextEncoder()
const B64U32 = '[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]' // 32 bytes, canonical (the last char carries 2 zero bits)
const NUM = '(?:0|[1-9][0-9]{0,15})'
const LEAF_RE = new RegExp(`^rl1\\.([${LEAF_TYPES}])\\.(${B64U32})\\.(${NUM})\\.(${NUM})?\\.(${B64U32})$`)

function cat(...parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
async function sha256(b) { return new Uint8Array(await crypto.subtle.digest('SHA-256', b)) }
/** Standard base64 with padding (signed notes and checkpoints use it, never base64url). */
export function b64(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s) }
/** Canonical standard base64 only, else null. */
export function b64d(s) {
  if (typeof s !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s)) return null
  let bin; try { bin = atob(s) } catch { return null }
  const out = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return b64(out) === s ? out : null
}
const pad12 = (n) => String(n).padStart(12, '0')

// ---------- leaves ----------

/** The leaf's fields, or null when it is not exactly the grammar. */
export function parseLeaf(text) {
  if (typeof text !== 'string' || text.length > 256) return null
  const m = LEAF_RE.exec(text)
  if (!m) return null
  const [, T, idx, s1, s2, commit] = m
  const t1 = Number(s1), t2 = s2 === undefined ? null : Number(s2)
  if (!Number.isSafeInteger(t1) || (t2 !== null && !Number.isSafeInteger(t2))) return null
  const two = T === 'q' || T === 'r' || T === 'd'
  if (two !== (t2 !== null)) return null
  if ((T === 'g' || T === 'i') !== (idx === ZERO_IDX)) return null
  if (t2 !== null && t1 > t2) return null
  return { T, idx, t1, t2, commit, at: T === 'r' || T === 'd' ? t2 : t1 }
}

/** commit = b64u(SHA-256("bento-rlog/1/commit\n" || salt || "\n" || payload)). */
export async function commitOf(salt, payload) {
  return b64uEnc(await sha256(cat(enc.encode(COMMIT_DOMAIN), salt, enc.encode('\n'), enc.encode(payload))))
}
/** A per-account leaf's salt: HMAC-SHA-256(logSalt, payload). Destroying logSalt makes every such leaf unopenable. */
export async function leafSalt(logSalt, payload) {
  const k = await crypto.subtle.importKey('raw', logSalt, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(payload)))
}
/** Build a leaf; throws unless the result is exactly the grammar. idx: 32 bytes or its base64url. */
export function buildLeaf({ T, idx, t1, t2 = null, commit }) {
  const i = idx instanceof Uint8Array ? b64uEnc(idx) : idx
  const text = `rl1.${T}.${i}.${t1}.${t2 ?? ''}.${commit}`
  if (!parseLeaf(text)) throw new Error('rosterlog: leaf out of grammar')
  return text
}

// ---------- the RFC 6962 tree over stored complete subtrees ----------

export async function leafHash(bytes) { return sha256(cat([0x00], bytes)) }
export async function nodeHash(l, r) { return sha256(cat([0x01], l, r)) }
const pow2below = (n) => { let k = 1; while (k * 2 < n) k *= 2; return k } // largest power of two < n (n >= 2)
const isPow2 = (n) => n > 0 && (n & (n - 1)) === 0

/**
 * The tree, kept as the hash of every COMPLETE aligned subtree
 * (`node:<level>:<index>`): an append writes at most log2(n) + 1 of them, and
 * any root, inclusion or consistency proof is assembled from them.
 */
export class MerkleStore {
  constructor(storage) { this.s = storage }
  async node(level, index) {
    const v = await this.s.get(`node:${level}:${index}`)
    const h = typeof v === 'string' ? b64d(v) : null
    if (!h || h.length !== 32) throw new Error(`rosterlog: node ${level}:${index} missing`)
    return h
  }
  /** Add leaf `index` (the current size) by its leaf hash. */
  async append(index, lh) {
    let h = lh, level = 0, i = index
    await this.s.put(`node:0:${i}`, b64(h))
    while (i & 1) {
      h = await nodeHash(await this.node(level, i - 1), h)
      level++; i >>= 1
      await this.s.put(`node:${level}:${i}`, b64(h))
    }
  }
  /** MTH(D[a:b]) for a range the RFC 6962 recursion can ask for. */
  async mth(a, b) {
    const n = b - a
    if (n === 1) return this.node(0, a)
    if (isPow2(n) && a % n === 0) return this.node(Math.log2(n), a / n)
    const k = pow2below(n)
    return nodeHash(await this.mth(a, a + k), await this.mth(a + k, b))
  }
  async root(size) { return size === 0 ? sha256(new Uint8Array(0)) : this.mth(0, size) }
  /** RFC 6962 2.1.1 PATH(m, D[n]). */
  async inclusion(m, n) {
    const path = async (m, a, b) => {
      const n = b - a
      if (n === 1) return []
      const k = pow2below(n)
      return m < k ? [...(await path(m, a, a + k)), await this.mth(a + k, b)] : [...(await path(m - k, a + k, b)), await this.mth(a, a + k)]
    }
    if (!(m >= 0 && m < n)) throw new Error('rosterlog: inclusion out of range')
    return path(m, 0, n)
  }
  /** RFC 6962 2.1.2 PROOF(m, D[n]); empty for m = 0 or m = n. */
  async consistency(m, n) {
    if (!(m >= 0 && m <= n)) throw new Error('rosterlog: consistency out of range')
    if (m === 0 || m === n) return []
    const sub = async (m, a, b, whole) => {
      const n = b - a
      if (m === n) return whole ? [] : [await this.mth(a, b)]
      const k = pow2below(n)
      return m <= k ? [...(await sub(m, a, a + k, whole)), await this.mth(a + k, b)] : [...(await sub(m - k, a + k, b, false)), await this.mth(a, a + k)]
    }
    return sub(m, 0, n, true)
  }
}

// ---------- signed notes ----------

/** signed-note key ID: SHA-256(name || 0x0A || type || pub)[:4]. */
export async function keyIdOf(name, type, pub) { return (await sha256(cat(enc.encode(name), [0x0a, type], pub))).subarray(0, 4) }
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
/** A vkey: name+hex(keyID)+base64(type || pub). */
export async function vkeyOf(name, type, pub) { return `${name}+${hex(await keyIdOf(name, type, pub))}+${b64(cat([type], pub))}` }
/** {name, keyId, type, pub} from a vkey, or null. */
export async function parseVkey(v) {
  const m = typeof v === 'string' ? /^([^\s+]+)\+([0-9a-f]{8})\+([A-Za-z0-9+/=]+)$/.exec(v) : null
  const raw = m ? b64d(m[3]) : null
  if (!raw || raw.length !== 33) return null
  const type = raw[0], pub = raw.subarray(1)
  const keyId = await keyIdOf(m[1], type, pub)
  return hex(keyId) === m[2] ? { name: m[1], keyId, type, pub } : null
}
const NAME_RE = /^[\x21-\x2a\x2c-\x7e]{1,255}$/ // non-empty, no space, no plus, no control
/** The checkpoint body: origin, size, root (standard base64), each line ending in a newline. */
export const checkpointBody = (origin, size, root) => `${origin}\n${size}\n${b64(root)}\n`
/** Is `note` the log's own checkpoint of this size and root? `key`: { origin, keyName, keyId, pub }. */
export async function noteHolds(key, size, root, note) {
  const body = checkpointBody(key.origin, size, root)
  if (typeof note !== 'string' || !note.startsWith(`${body}\n— ${key.keyName} `)) return false
  const raw = b64d(note.slice(body.length + `\n— ${key.keyName} `.length).split('\n')[0])
  if (!raw || raw.length !== 68 || hex(raw.subarray(0, 4)) !== hex(key.keyId)) return false
  const pub = await crypto.subtle.importKey('raw', key.pub, { name: 'Ed25519' }, false, ['verify'])
  return crypto.subtle.verify({ name: 'Ed25519' }, pub, raw.subarray(4), enc.encode(body))
}
/** The message a C2SP Ed25519 checkpoint cosignature (type 0x04) signs. */
export const cosignedMessage = (secs, body) => `cosignature/v1\ntime ${secs}\n${body}`

// ---------- configuration ----------

/**
 * The log's configuration, or a thrown Error naming what is wrong. Fails
 * closed: no default for a key, the origin, the floor or the witnesses' shape.
 */
export async function logConfig(env) {
  const origin = env.LOG_ORIGIN, keyName = env.LOG_KEY_NAME
  if (typeof origin !== 'string' || !NAME_RE.test(origin)) throw new Error('LOG_ORIGIN is not configured')
  if (typeof keyName !== 'string' || !NAME_RE.test(keyName)) throw new Error('LOG_KEY_NAME is not configured')
  const floor = typeof env.MIN_COUNTERSIGN_AT === 'string' && /^[1-9][0-9]{0,15}$/.test(env.MIN_COUNTERSIGN_AT) ? Number(env.MIN_COUNTERSIGN_AT) : NaN
  if (!Number.isSafeInteger(floor)) throw new Error('MIN_COUNTERSIGN_AT is not configured')
  let jwk
  try { jwk = JSON.parse(env.LOG_KEY_JWK) } catch { throw new Error('LOG_KEY_JWK is not configured') }
  if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.d !== 'string' || typeof jwk.x !== 'string') throw new Error('LOG_KEY_JWK is not an Ed25519 private key')
  const pub = b64uDec(jwk.x)
  if (!pub || pub.length !== 32) throw new Error('LOG_KEY_JWK is not an Ed25519 private key')
  const signKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', d: jwk.d, x: jwk.x }, { name: 'Ed25519' }, false, ['sign'])
  const vrfSk = typeof env.VRF_KEY === 'string' ? b64uDec(env.VRF_KEY) : null
  if (!vrfSk || vrfSk.length !== 32) throw new Error('VRF_KEY is not configured')
  const vrfPub = vrfPublicKey(vrfSk) // throws unless 1 <= x < q
  let list
  try { list = JSON.parse(env.LOG_WITNESSES ?? '[]') } catch { throw new Error('LOG_WITNESSES does not read') }
  if (!Array.isArray(list) || list.length > LOG_LIMITS.MAX_WITNESSES) throw new Error('LOG_WITNESSES is not a list')
  const witnesses = []
  for (const w of list) {
    const v = w && typeof w === 'object' ? await parseVkey(w.vkey) : null
    let url = null
    try { url = new URL(w.url) } catch { /* refused below */ }
    if (!v || v.type !== 0x04 || v.name !== w.name || !NAME_RE.test(w.name) || !url || url.protocol !== 'https:' && !env.DEV) throw new Error('LOG_WITNESSES has an entry that does not read')
    if (witnesses.some((x) => x.name === v.name)) throw new Error('LOG_WITNESSES names a witness twice')
    witnesses.push({ name: v.name, keyId: v.keyId, pub: v.pub, vkey: w.vkey, url: String(w.url).replace(/\/+$/, '') })
  }
  const kids = [env.DIR_KID, ...Object.keys(safeObj(env.DIR_RETIRED_KEYS))].filter((k) => typeof k === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(k)).sort()
  const vkey = await vkeyOf(keyName, 0x01, pub)
  const genesisPrefix = `rlg.${origin}.${b64uEnc(vrfPub)}.${b64uEnc(pub)}.`
  return { origin, keyName, floor, signKey, pub, keyId: await keyIdOf(keyName, 0x01, pub), vkey, vrfSk, vrfPub, witnesses, genesisPrefix, genesis: genesisPrefix + kids.join(',') }
}
function safeObj(s) { try { const o = JSON.parse(s ?? '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {} } catch { return {} } }

// ---------- the object ----------

const json = (status, body) => Response.json(body, { status })

export class RosterLog {
  constructor(state, env) { devClock(env); this.state = state; this.env = env; this.cfg = null; this.booted = false; this.tree = new MerkleStore(state.storage) }

  async fetch(req) {
    let cfg
    try { cfg = await this.config() } catch (e) { console.log(`roster log: ${e && e.message}`); return json(500, { error: 'config' }) }
    let b = null
    try { b = await req.json() } catch { /* below */ }
    // before boot, which would start a new log in an empty object
    if (b && b.op === 'restore') return this.restore(cfg, b)
    if (!(await this.boot(cfg))) return json(500, { error: 'drift' })
    if (!b) return json(400, { error: 'bad-request' })
    if (b && b.op === 'append') return this.append(cfg, b.leaf)
    if (b && b.op === 'checkpoint') return json(200, { note: (await this.state.storage.get('cp:latest')) ?? null })
    if (b && b.op === 'archived' && Number.isSafeInteger(b.size) && b.size > 0) return json(200, { note: (await this.state.storage.get(`cp:${pad12(b.size)}`)) ?? null })
    if (b && b.op === 'info') return json(200, { origin: cfg.origin, logKey: cfg.vkey, vrfPub: b64uEnc(cfg.vrfPub), minCountersignAt: cfg.floor, witnesses: cfg.witnesses.map((w) => w.vkey), genesis: await this.state.storage.get('genesis'), storedIn: this.state.id?.jurisdiction ?? null })
    if (b && b.op === 'backupWrite') {
      if (backupMode(this.env) !== 'on') return json(503, { error: 'backup', why: 'off' })
      try {
        await this.save(await this.state.storage.get('size'))
        const more = b.all !== undefined ? await this.saveAgain(b.all) : undefined
        await this.saveNote()
        return json(200, { more, wrote: [...(await this.state.storage.list({ prefix: 'bkw:' })).values()] })
      } catch (e) {
        if (!(e instanceof BackupError)) throw e
        return json(503, { error: 'backup', why: e.message })
      }
    }
    if (b && b.op === 'backupSeen' && Array.isArray(b.names)) {
      for (const n of b.names) await this.state.storage.delete(`bkw:${n}`)
      return json(200, { ok: true })
    }
    return json(400, { error: 'op' })
  }

  /**
   * THE BACKUP (backup.js): every line below `size` that is not in it yet, in
   * runs of at most SAVE_RUN lines. A run's bounds are kept before it is
   * written and a retry writes the same lines, so whichever try arrives last
   * holds the same. Each carries the checkpoints published since the run
   * before it. Throws a BackupError.
   */
  async save(size) {
    // one at a time: the hourly checkpoint and the owed list may both ask
    const run = (this.saving ?? Promise.resolve()).then(() => this.saveNow(size))
    this.saving = run.catch(() => {})
    return run
  }
  async saveNow(size) {
    const s = this.state.storage
    for (;;) {
      const from = (await s.get('bkSize')) ?? 0
      if (from >= size) return
      const to = (await s.get('bkTo')) ?? Math.min(size, from + LOG_LIMITS.SAVE_RUN)
      await s.put('bkTo', to)
      const seen = (await s.get('bkNote')) ?? 0, upTo = await this.saveRun(from, to, seen, to)
      await s.put(`bkr:${pad12(from)}`, [to, seen, upTo])
      await s.put('bkNote', upTo)
      await s.put('bkSize', to)
      await s.delete('bkTo')
    }
  }
  /** Write the run of lines [from, to), with the checkpoints of sizes in (seen, until]; answers the largest of those (or `seen`). */
  async saveRun(from, to, seen, until) {
    const s = this.state.storage, n = ((await s.get('bkN')) ?? 0) + 1, leaves = []
    await s.put('bkN', n)
    for (let i = from; i < to; i++) leaves.push(await s.get(`leaf:${pad12(i)}`))
    const notes = [...await s.list({ prefix: 'cp:0', startAfter: `cp:${pad12(seen)}` })].map(([k, v]) => [Number(k.slice(3)), v]).filter(([z]) => z > seen && z <= until)
    const w = await writeObject(this.env, 'log', String(from), n, { from, to, leaves, notes, genesis: await s.get('genesis'), vkey: await s.get('vkey') }, BACKUP_LIMITS.BACKGROUND_PUT_MS)
    await s.put(`bkw:${w.name}`, w) // for the owed list's record of what there is, until it says it has it
    return notes.length ? notes.at(-1)[0] : seen
  }
  /** Every run once more, under the bounds it had, for RUN_MS at a time: `after` is 1 or where the last time ended; answers where this one did, or null. */
  async saveAgain(after) {
    const start = Date.now()
    for (const [k, [to, seen, upTo]] of await this.state.storage.list({ prefix: 'bkr:', ...(after === 1 ? {} : { startAfter: after }) })) {
      await this.saveRun(Number(k.slice(4)), to, seen, upTo)
      if (Date.now() - start > BACKUP_LIMITS.RUN_MS) return k
    }
    return null
  }
  /** The newest checkpoint with its witnesses' signatures: a restore is held against it. */
  async saveNote() {
    const s = this.state.storage, note = await s.get('cp:latest')
    if (typeof note !== 'string') return
    const n = ((await s.get('bkN')) ?? 0) + 1
    await s.put('bkN', n)
    const w = await writeObject(this.env, 'checkpoint', 'latest', n, { note, at: await s.get('cpAt'), size: await s.get('cpSize') }, BACKUP_LIMITS.BACKGROUND_PUT_MS)
    await s.put(`bkw:${w.name}`, w)
  }

  /**
   * A restored log (restore.js): 'log' takes the lines from `id` on, in order;
   * 'logend' the published checkpoints, which must be over exactly these
   * lines. A log that started by itself is never written over.
   */
  async restore(cfg, a) {
    const s = this.state.storage, d = a.data, rst = await s.get('rst'), size = (await s.get('size')) ?? 0
    if (rst ? rst.no !== a.no : (await s.list({ limit: 1 })).size) return json(409, { error: 'not-empty' })
    if (a.kind === 'log') {
      const from = Number(a.id)
      if (!Array.isArray(d?.leaves) || !d.leaves.length || !d.leaves.every((l) => parseLeaf(l))) return json(400, { error: 'data' })
      if (rst?.done) return json(200, { ok: true, again: true })
      if (from > size) return json(409, { error: 'order', size })
      for (const [i, leaf] of d.leaves.entries()) if (from + i < size && (await s.get(`leaf:${pad12(from + i)}`)) !== leaf) return json(409, { error: 'not-empty' })
      if (!rst) {
        await s.put('rst', { no: a.no, done: false })
        await s.put('genesis', d.genesis)
        await s.put('vkey', d.vkey)
      }
      for (let i = size - from; i < d.leaves.length; i++) { await this.put(from + i, d.leaves[i]); await s.put('size', from + i + 1) }
      return json(200, { ok: true })
    }
    if (a.kind !== 'logend' || !rst || d?.size !== size || !Array.isArray(d.notes) || !Number.isSafeInteger(d.n)) return json(400, { error: 'data', size })
    if (rst.done) return json(200, { ok: true, again: true })
    for (const [z, note] of d.notes) {
      if (!Number.isSafeInteger(z) || z < 1 || z > size || !(await noteHolds(cfg, z, await this.tree.root(z), note))) return json(400, { error: 'checkpoint' })
      await s.put(`cp:${pad12(z)}`, note)
    }
    const last = d.notes.at(-1)
    if (last) {
      await s.put('cp:latest', last[1])
      await s.put('cpSize', last[0])
      await s.put('cpAt', d.cpAt)
    }
    await s.put('bkN', d.n)
    await s.put('rst', { no: a.no, done: true })
    if (!(await this.boot(cfg))) { await s.put('rst', { no: a.no, done: false }); return json(409, { error: 'drift' }) } // another log's keys or name
    await this.arm(Date.now() + BACKUP_LIMITS.EVERY_MS)
    await owe(this.env, 'log').catch(() => {})
    return json(200, { ok: true })
  }

  async config() { return (this.cfg ??= await logConfig(this.env).catch((e) => { this.cfg = null; throw e })) }

  /** Write the genesis leaf into an empty log, or check the stored one still matches the configuration. */
  async boot(cfg) {
    if (this.booted) return true
    const s = this.state.storage
    const rst = await s.get('rst')
    if (rst && !rst.done) { console.log('roster log: a restore did not reach its end'); return false } // half a log signs nothing
    const size = (await s.get('size')) ?? 0
    if (size === 0) {
      const leaf = buildLeaf({ T: 'g', idx: ZERO_IDX, t1: cfg.floor, commit: await commitOf(new Uint8Array(0), cfg.genesis) })
      await s.put('genesis', cfg.genesis)
      await s.put('vkey', cfg.vkey)
      await this.put(0, leaf)
      await s.put('size', 1)
      await this.arm(Date.now())
      this.booted = true
      return true
    }
    const g = parseLeaf(await s.get(`leaf:${pad12(0)}`)), payload = await s.get('genesis')
    // the key NAME is not in the genesis payload, so it is held to the vkey kept at boot: every checkpoint is signed under it
    const ok = !!g && g.T === 'g' && g.t1 === cfg.floor && (await s.get('vkey')) === cfg.vkey && typeof payload === 'string' && payload.startsWith(cfg.genesisPrefix) &&
      /^[A-Za-z0-9_,-]*$/.test(payload.slice(cfg.genesisPrefix.length)) && g.commit === (await commitOf(new Uint8Array(0), payload))
    if (!ok) { console.log('roster log: the configuration no longer matches the genesis leaf'); return false }
    this.booted = true
    return true
  }

  async put(index, leaf) {
    const s = this.state.storage, lh = await leafHash(enc.encode(leaf))
    await s.put(`leaf:${pad12(index)}`, leaf)
    await s.put(`lh:${b64uEnc(lh)}`, index)
    await this.tree.append(index, lh)
  }

  async append(cfg, text) {
    const L = parseLeaf(text)
    if (!L) return json(400, { error: 'grammar' })
    if (L.T === 'g') return json(400, { error: 'genesis' })
    const s = this.state.storage, now = Date.now()
    const size = await s.get('size')
    const seen = await s.get(`lh:${b64uEnc(await leafHash(enc.encode(text)))}`)
    if (Number.isSafeInteger(seen)) return json(200, { index: seen, size, again: true })
    if (L.t1 < cfg.floor || (L.t2 !== null && L.t2 < cfg.floor)) return json(400, { error: 'floor' })
    const cpAt = (await s.get('cpAt')) ?? 0
    // against now as well as the last checkpoint: an idle or unreachable log makes no checkpoint, and a clock moved back never lowers the bar
    if (L.at < Math.max(cpAt, now) - LOG_LIMITS.SKEW_MS) return json(409, { error: 'backdated' })
    if (L.at > now + LOG_LIMITS.SKEW_MS || L.t1 > now + LOG_LIMITS.SKEW_MS) return json(400, { error: 'future' })
    await this.put(size, text)
    await s.put('size', size + 1)
    // the first append after an idle hour checkpoints at once; otherwise the hourly alarm takes it
    await this.arm(Math.max(now, cpAt + LOG_LIMITS.CHECKPOINT_MS))
    return json(200, { index: size, size: size + 1 })
  }

  async arm(t) {
    const at = await this.state.storage.getAlarm()
    if (at === null || at === undefined) await this.state.storage.setAlarm(t)
  }

  async alarm() {
    let cfg
    try { cfg = await this.config() } catch (e) { console.log(`roster log: ${e && e.message}`); return }
    if (typeof this.env.RESTORE === 'string' && this.env.RESTORE !== '') return this.state.storage.setAlarm(Date.now() + BACKUP_LIMITS.EVERY_MS) // closed for a restore
    if (!(await this.boot(cfg))) return
    try { await this.checkpoint(cfg) } catch (e) {
      if (!(e instanceof BackupError)) throw e
      // nothing is published that the backup lacks: no checkpoint now, tried again in a minute; lines are still taken
      console.log(`roster log: no checkpoint: ${e.message}`)
      await this.state.storage.setAlarm(Date.now() + BACKUP_LIMITS.EVERY_MS)
      await owe(this.env, 'log').catch(() => {})
    }
  }

  /** Sign and publish a checkpoint at the current size, then ask each witness to cosign it. */
  async checkpoint(cfg) {
    const s = this.state.storage, now = Date.now()
    const size = await s.get('size'), before = (await s.get('cpSize')) ?? 0
    const saves = backupMode(this.env) === 'on'
    if (saves) await this.save(size) // first: what is about to be published is in the backup
    const body = checkpointBody(cfg.origin, size, await this.tree.root(size))
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, cfg.signKey, enc.encode(body)))
    const note = `${body}\n— ${cfg.keyName} ${b64(cat(cfg.keyId, sig))}\n`
    // published self-signed first: a witness that is down never holds it back
    await s.put(`cp:${pad12(size)}`, note)
    await s.put('cp:latest', note)
    await s.put('cpAt', now)
    await s.put('cpSize', size)
    if (size > before) await s.setAlarm(now + LOG_LIMITS.CHECKPOINT_MS)
    let cosigs = ''
    for (const w of cfg.witnesses) {
      try { cosigs += await this.witness(w, size, body, note) } catch (e) { console.log(`roster log: witness ${w.name}: ${e && e.message}`) }
    }
    if (cosigs) {
      const full = note + cosigs
      await s.put(`cp:${pad12(size)}`, full)
      if ((await s.get('cpSize')) === size) await s.put('cp:latest', full)
    }
    if (saves) await owe(this.env, 'log').catch(() => {}) // its note, and the objects' numbers for the list
    return size
  }

  /** C2SP tlog-witness add-checkpoint: the verified cosignature lines, or '' (one retry after a 409). */
  async witness(w, size, body, note) {
    const s = this.state.storage, f = typeof this.env.LOG_WITNESS_FETCH === 'function' ? this.env.LOG_WITNESS_FETCH : fetch
    let old = (await s.get(`w:${w.name}`)) ?? 0
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!(Number.isSafeInteger(old) && old >= 0 && old <= size)) return ''
      const proof = await this.tree.consistency(old, size)
      const req = `old ${old}\n${proof.map((h) => b64(h) + '\n').join('')}\n${note}`
      const r = await f(`${w.url}/add-checkpoint`, { method: 'POST', headers: { 'content-type': 'text/plain; charset=utf-8' }, body: req, signal: AbortSignal.timeout(LOG_LIMITS.WITNESS_TIMEOUT_MS) })
      const text = await r.text()
      if (r.status === 409 && /^text\/x\.tlog\.size\b/.test(r.headers.get('content-type') ?? '') && /^(0|[1-9][0-9]{0,15})\n$/.test(text)) { old = Number(text.trim()); continue }
      if (r.status !== 200) return ''
      const kept = await this.verifiedCosigs(w, body, text)
      if (kept) await s.put(`w:${w.name}`, size)
      return kept
    }
    return ''
  }

  /** The lines of a witness's answer that are its own valid cosignature over `body`. */
  async verifiedCosigs(w, body, text) {
    const key = await crypto.subtle.importKey('raw', w.pub, { name: 'Ed25519' }, false, ['verify'])
    let out = ''
    for (const line of text.split('\n')) {
      const m = /^— (\S+) ([A-Za-z0-9+/=]+)$/.exec(line)
      if (!m || m[1] !== w.name) continue
      const raw = b64d(m[2])
      if (!raw || raw.length !== 4 + 8 + 64 || hex(raw.subarray(0, 4)) !== hex(w.keyId)) continue
      const secs = new DataView(raw.buffer, raw.byteOffset + 4, 8).getBigUint64(0)
      if (Math.abs(Number(secs) * 1000 - Date.now()) > LOG_LIMITS.SKEW_MS) continue // it has just cosigned: any other time is a wrong clock or an old signature
      if (await crypto.subtle.verify({ name: 'Ed25519' }, key, raw.subarray(12), enc.encode(cosignedMessage(secs, body)))) out += line + '\n'
    }
    return out
  }
}

// ---------- the writers' side: what the Roster object and the lever call ----------

/**
 * The log refused a leaf or could not be reached. `reason` is the log's error
 * word, when it gave one; `unreachable` is true when no answer came, so the
 * leaf may have been taken all the same (a stop after the append).
 */
export class LogError extends Error {
  constructor(message, reason = null, unreachable = false) { super(message); this.name = 'LogError'; this.reason = reason; this.unreachable = unreachable }
}

/** Append one leaf to the log; its index, or a thrown LogError (never a quiet failure). */
export async function appendLeaf(env, leaf) {
  let log
  try { log = objectIn(env, 'ROSTER_LOG', 'log') } catch (e) { throw new LogError(e.message) }
  let r
  try { r = await log.fetch('https://log/op', { method: 'POST', body: JSON.stringify({ op: 'append', leaf }) }) } catch (e) { throw new LogError(`the log is unreachable: ${e && e.message}`, null, true) }
  let j = null
  try { j = await r.json() } catch { /* below */ }
  if (r.status !== 200 || !j || !Number.isSafeInteger(j.index)) throw new LogError(`the log refused a leaf (${r.status})`, j && typeof j.error === 'string' ? j.error : null)
  return j.index
}

const vrfPubs = new Map()
/** The VRF secret and its public key, or a thrown LogError when VRF_KEY is not configured. */
function vrfKeyOf(env) {
  const sk = typeof env.VRF_KEY === 'string' ? b64uDec(env.VRF_KEY) : null
  if (!sk || sk.length !== 32) throw new LogError('VRF_KEY is not configured')
  if (!vrfPubs.has(env.VRF_KEY)) vrfPubs.set(env.VRF_KEY, b64uEnc(vrfPublicKey(sk)))
  return { sk, pub: vrfPubs.get(env.VRF_KEY) }
}

/**
 * The account's generation (vrf.js accountAlpha): the base64url SHA-256 of
 * its first chain link, or `first` (the setup link's hash, logged before
 * anything is stored). Throws LogError when there is neither.
 */
async function generationOf(s, first) {
  if (first) return first
  const ros = (await s.get('link:00000000'))?.ros
  if (typeof ros !== 'string') throw new LogError('no chain link names the account\'s generation')
  return b64uEnc(await sha256(enc.encode(ros)))
}

/**
 * Append a per-account leaf (q r v d) from the account's Roster storage `s`:
 * its VRF index over the address and the account's generation (proved once,
 * cached under `vrf` with its proof and generation) and a salt
 * HMAC(logSalt, payload), where logSalt is 32 random bytes minted at the
 * account's first log event under `logSalt`. Deleting the account deletes
 * both keys and the chain the generation comes from, so with logSalt goes
 * every way to open its leaves, and a new account at the same address gets a
 * new index. `first`: the setup link's hash, for the leaf of the link that
 * starts the chain. Returns { index, salt (b64u), idx }; throws LogError.
 *
 * The append is a call to another object, and a call opens this object's input
 * gate: another op could act on the account while it waits (a Cancel answered
 * 200 that the ripening then overrides, or two setups that each sign a first
 * link). So it runs under `closed`, and to its caller it is as atomic as a
 * storage write.
 *
 * `dry` (backup.js, a change tried on a copy): everything but the append.
 */
export async function accountLeaf(env, state, address, T, t1, t2, payload, first = null, dry = false) {
  const s = state.storage
  const k = vrfKeyOf(env)
  let v = await s.get('vrf')
  if (!v || v.pub !== k.pub || (first && v.gen !== first)) {
    const gen = await generationOf(s, first)
    const { idx, pi } = await accountIndex(k.sk, address, gen)
    v = { idx: b64uEnc(idx), pi: b64uEnc(pi), pub: k.pub, gen }
    await s.put('vrf', v)
  }
  let ls = await s.get('logSalt')
  if (typeof ls !== 'string') { ls = b64uEnc(crypto.getRandomValues(new Uint8Array(32))); await s.put('logSalt', ls) }
  const salt = await leafSalt(b64uDec(ls), payload)
  const leaf = buildLeaf({ T, idx: v.idx, t1, t2, commit: await commitOf(salt, payload) })
  if (dry) return { index: null, salt: b64uEnc(salt), idx: v.idx }
  return { index: await closed(state, () => appendLeaf(env, leaf)), salt: b64uEnc(salt), idx: v.idx }
}

/**
 * Run `f` with the object's input gate closed: nothing else is delivered to
 * the object until it is done, at most APPEND_TIMEOUT_MS (then a LogError that
 * says no answer came). Its error never leaves the platform's callback, where
 * it would reset the object. A state without the call is refused, never run
 * with the gate open.
 */
async function closed(state, f) {
  if (typeof state.blockConcurrencyWhile !== 'function') throw new LogError('no blockConcurrencyWhile')
  let r
  await state.blockConcurrencyWhile(async () => {
    let t
    const late = new Promise((_, no) => { t = setTimeout(() => no(new LogError('the log did not answer in time', null, true)), LOG_LIMITS.APPEND_TIMEOUT_MS) })
    try { r = { v: await Promise.race([f(), late]) } } catch (e) { r = { e } } finally { clearTimeout(t) }
  })
  if ('e' in r) throw r.e
  return r.v
}

/** Append a public leaf (i: an incident record), unsalted and not per account. Throws LogError. */
export async function publicLeaf(env, T, t1, payload) {
  return appendLeaf(env, buildLeaf({ T, idx: ZERO_IDX, t1, commit: await commitOf(new Uint8Array(0), payload) }))
}

