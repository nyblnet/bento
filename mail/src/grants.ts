// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Token custody. An account in the file is a descriptor; the GRANT that lets
// this device act for it (a bearer token) is kept here, on the device, and
// nowhere else: never in the document, never in localStorage, never in a URL,
// never in a log line or an error message, never on `window`. A file copied to
// another device therefore shows its accounts as not signed in on that device.
//
// WHERE A GRANT IS KEPT depends on where the page runs (chooseBackend):
//
//   file: or a null origin   memory only. A reload asks again. Local files
//                            share storage with every other local file, so
//                            nothing is written.
//   https (http on loopback) IndexedDB, encrypted with AES-GCM under a
//                            NON-EXTRACTABLE CryptoKey that is generated once
//                            and kept, as a key object, in the same database.
//   a native host (later)    the operating system's keystore, behind the same
//                            GrantBackend interface.
//
// WHAT THE WRAPPED STORE BUYS, and what it does not. An export of the origin's
// storage, a copied profile backup read as bytes, or a debugging dump of the
// database does not show a token in the clear, and script cannot read the
// key's bytes (exportKey refuses). That is all. Script running on this origin
// can still ASK the key to decrypt, exactly as this module does, so the
// wrapping is no defence against code execution on the origin, and a whole
// browser profile restored into the same browser carries key and ciphertext
// together. It narrows what leaks by accident; it is not a vault.
//
// Each record is bound to its own key (document id plus account id) as
// additional authenticated data, so a ciphertext copied onto another record
// does not decrypt there. Every write uses a fresh random 96-bit IV.
//
// Nothing here ever falls back to storing a token in plaintext: the IndexedDB
// backend THROWS GrantStoreError, and the chooser's wrapper catches it and
// keeps the grant in memory for the session instead.
//
// Error messages in this module are fixed sentences. None quotes a grant, a
// stored record or an underlying exception's text.

export interface Grant { token: string; kind: 'bearer'; obtained: number; expires?: number; scope?: string }

export interface GrantBackend {
  get(key: string): Promise<Grant | null>
  put(key: string, g: Grant): Promise<void>
  delete(key: string): Promise<void>
  readonly persistent: boolean
  readonly name: 'memory' | 'indexeddb' | 'host'
}

/** Why a persistent store could not be used. `unavailable`: it cannot be
 *  opened at all (no IndexedDB, private mode, no WebCrypto, a key object that
 *  cannot be stored). `blocked`: another tab holds an older version open.
 *  `failed`: it opened, and a read or write then failed. */
export type GrantStoreErrorKind = 'unavailable' | 'blocked' | 'failed'

export class GrantStoreError extends Error {
  readonly kind: GrantStoreErrorKind
  constructor(kind: GrantStoreErrorKind) {
    super(`bento/mail: the sign-in store on this device is ${kind === 'failed' ? 'not answering' : kind}`)
    this.name = 'GrantStoreError'
    this.kind = kind
  }
}

const MAX_TOKEN = 16384
const MAX_SCOPE = 4096

/** A grant rebuilt from only the fields a grant has, or null when it is not
 *  one. Used on the way in and on the way out: what another build of the app
 *  (or anything else on the origin) wrote is never trusted to have the shape. */
export function cleanGrant(v: unknown): Grant | null {
  if (typeof v !== 'object' || v === null) return null
  const g = v as Record<string, unknown>
  if (typeof g.token !== 'string' || g.token.length === 0 || g.token.length > MAX_TOKEN) return null
  if (g.kind !== 'bearer') return null
  if (typeof g.obtained !== 'number' || !Number.isFinite(g.obtained)) return null
  const out: Grant = { token: g.token, kind: 'bearer', obtained: g.obtained }
  if (g.expires !== undefined) {
    if (typeof g.expires !== 'number' || !Number.isFinite(g.expires)) return null
    out.expires = g.expires
  }
  if (g.scope !== undefined) {
    if (typeof g.scope !== 'string' || g.scope.length > MAX_SCOPE) return null
    out.scope = g.scope
  }
  return out
}

function mustBeGrant(g: unknown): Grant {
  const c = cleanGrant(g)
  // A fixed sentence: the value that failed is never quoted.
  if (!c) throw new TypeError('bento/mail: not a grant')
  return c
}

// ───────────────────────────────────────────────────────────────── memory

export function memoryBackend(): GrantBackend {
  const held = new Map<string, Grant>()
  return {
    name: 'memory',
    persistent: false,
    async get(key) { const g = held.get(key); return g ? { ...g } : null },
    async put(key, g) { held.set(key, mustBeGrant(g)) },
    async delete(key) { held.delete(key) },
  }
}

// ────────────────────────────────────────────────── the wrap, as pure functions
//
// Pure over a CryptoKey so the node rig can run them: no storage in here.

/** What the store holds for one grant. No field of it is the token. */
export interface SealedGrant { v: 1; iv: Uint8Array; ct: ArrayBuffer }

const WRAP_ALG = 'AES-GCM'
const IV_BYTES = 12            // 96 bits, the size AES-GCM is specified for
const enc = new TextEncoder()

const aad = (recordKey: string) => enc.encode(`bento-mail/grant/v1\n${recordKey}`)

/** The key grants are wrapped under: AES-GCM 256, not extractable. */
export function newWrapKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: WRAP_ALG, length: 256 }, false, ['encrypt', 'decrypt'])
}

/** Is this the kind of key newWrapKey makes? A key that could be exported is
 *  refused: something else put it there, and wrapping under it protects nothing. */
export function isWrapKey(k: unknown): k is CryptoKey {
  if (typeof CryptoKey === 'undefined' || !(k instanceof CryptoKey)) return false
  return k.type === 'secret' && k.extractable === false && k.algorithm.name === WRAP_ALG
    && k.usages.includes('encrypt') && k.usages.includes('decrypt')
}

export async function sealGrant(key: CryptoKey, recordKey: string, g: Grant): Promise<SealedGrant> {
  const plain = enc.encode(JSON.stringify(mustBeGrant(g)))
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ct = await crypto.subtle.encrypt({ name: WRAP_ALG, iv, additionalData: aad(recordKey) }, key, plain)
  return { v: 1, iv, ct }
}

/** The grant inside a stored record, or null for anything that is not a record
 *  this key sealed for THIS record key: wrong shape, wrong key, tampered bytes,
 *  a ciphertext moved from another record. Never throws. */
export async function openGrant(key: CryptoKey, recordKey: string, rec: unknown): Promise<Grant | null> {
  if (typeof rec !== 'object' || rec === null) return null
  const r = rec as Record<string, unknown>
  if (r.v !== 1 || !(r.iv instanceof Uint8Array) || r.iv.byteLength !== IV_BYTES) return null
  if (!(r.ct instanceof ArrayBuffer) || r.ct.byteLength === 0) return null
  try {
    const iv = new Uint8Array(r.iv)        // a copy on a plain ArrayBuffer
    const plain = await crypto.subtle.decrypt({ name: WRAP_ALG, iv, additionalData: aad(recordKey) }, key, r.ct)
    return cleanGrant(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain)))
  } catch {
    return null
  }
}

// ──────────────────────────────────────────────────────────── IndexedDB

const DB_VERSION = 1
const KEYS = 'key'
const GRANTS = 'grants'
const WRAP_ID = 'wrap'
const OPEN_TIMEOUT_MS = 4000

/**
 * Grants in IndexedDB, wrapped as the header describes. Every failure is a
 * GrantStoreError; there is no path that stores a token unwrapped.
 */
export function indexedDbBackend(dbName = 'bento-mail-grants'): GrantBackend {
  let dbp: Promise<IDBDatabase> | null = null
  let keyp: Promise<CryptoKey> | null = null
  const reset = () => { dbp = null; keyp = null }

  function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined' || typeof crypto === 'undefined' || !crypto.subtle) {
        reject(new GrantStoreError('unavailable')); return
      }
      let req: IDBOpenDBRequest
      try { req = indexedDB.open(dbName, DB_VERSION) } catch { reject(new GrantStoreError('unavailable')); return }
      let settled = false
      const fail = (kind: GrantStoreErrorKind) => { if (!settled) { settled = true; clearTimeout(timer); reject(new GrantStoreError(kind)) } }
      // Some private modes never answer an open at all.
      const timer = setTimeout(() => fail('unavailable'), OPEN_TIMEOUT_MS)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS)
        if (!db.objectStoreNames.contains(GRANTS)) db.createObjectStore(GRANTS)
      }
      req.onblocked = () => fail('blocked')
      req.onerror = (e) => { e.preventDefault(); fail('unavailable') }
      req.onsuccess = () => {
        const db = req.result
        if (settled) { db.close(); return }
        settled = true
        clearTimeout(timer)
        // Another tab wants to upgrade or delete: let it, and reopen on the next call.
        db.onversionchange = () => { db.close(); reset() }
        // The browser closed it underneath us (storage cleared, database deleted).
        db.onclose = () => reset()
        // A database of this name without our stores is not ours to use.
        if (!db.objectStoreNames.contains(KEYS) || !db.objectStoreNames.contains(GRANTS)) {
          db.close(); reject(new GrantStoreError('unavailable')); return
        }
        resolve(db)
      }
    })
  }

  const db = (): Promise<IDBDatabase> => {
    if (!dbp) { const p = openDb(); dbp = p; p.catch(() => { if (dbp === p) reset() }) }
    return dbp
  }

  /** One transaction; resolves with whatever `fn` leaves in `out` once the
   *  transaction has COMMITTED, so a resolved write is a durable one. */
  async function tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction, out: { v?: T }) => void): Promise<T | undefined> {
    for (let attempt = 0; ; attempt++) {
      const d = await db()
      let t: IDBTransaction
      try { t = d.transaction(stores, mode) } catch {
        // A handle closed underneath us: open a fresh one, once.
        reset()
        if (attempt === 0) continue
        throw new GrantStoreError('failed')
      }
      return await new Promise<T | undefined>((resolve, reject) => {
        const out: { v?: T } = {}
        t.oncomplete = () => resolve(out.v)
        t.onabort = () => reject(new GrantStoreError('failed'))
        t.onerror = (e) => { e.preventDefault() }
        try { fn(t, out) } catch {
          // e.g. DataCloneError: this browser cannot store a key object.
          try { t.abort() } catch { /* already finished */ }
          reject(new GrantStoreError('unavailable'))
        }
      })
    }
  }

  /** The wrap key: the stored one, or a new one stored now. Generated OUTSIDE
   *  the transaction (a transaction does not wait for crypto) and then
   *  adopted-or-stored inside one, so two tabs racing end with the same key. */
  const wrapKey = (): Promise<CryptoKey> => {
    if (!keyp) {
      const p = (async () => {
        const have = await tx<unknown>([KEYS], 'readonly', (t, out) => {
          const r = t.objectStore(KEYS).get(WRAP_ID)
          r.onsuccess = () => { out.v = r.result }
        })
        if (isWrapKey(have)) return have
        let fresh: CryptoKey
        try { fresh = await newWrapKey() } catch { throw new GrantStoreError('unavailable') }
        const used = await tx<unknown>([KEYS], 'readwrite', (t, out) => {
          const s = t.objectStore(KEYS)
          const r = s.get(WRAP_ID)
          r.onsuccess = () => {
            if (isWrapKey(r.result)) { out.v = r.result; return }
            s.put(fresh, WRAP_ID)
            out.v = fresh
          }
        })
        if (!isWrapKey(used)) throw new GrantStoreError('unavailable')
        return used
      })()
      keyp = p
      p.catch(() => { if (keyp === p) keyp = null })
    }
    return keyp
  }

  const remove = (key: string) => tx<void>([GRANTS], 'readwrite', (t) => { t.objectStore(GRANTS).delete(key) }).then(() => undefined)

  return {
    name: 'indexeddb',
    persistent: true,
    async get(key) {
      const rec = await tx<unknown>([GRANTS], 'readonly', (t, out) => {
        const r = t.objectStore(GRANTS).get(key)
        r.onsuccess = () => { out.v = r.result }
      })
      if (rec === undefined) return null
      const g = await openGrant(await wrapKey(), key, rec)
      // A record that does not open (its key is gone, it was moved, it is not
      // ours) is useless and is removed: the account reads as not signed in.
      if (!g) await remove(key)
      return g
    },
    async put(key, g) {
      const sealed = await sealGrant(await wrapKey(), key, mustBeGrant(g)).catch((e) => {
        throw e instanceof GrantStoreError || e instanceof TypeError ? e : new GrantStoreError('unavailable')
      })
      await tx<void>([GRANTS], 'readwrite', (t) => { t.objectStore(GRANTS).put(sealed, key) })
    },
    delete: remove,
  }
}

// ──────────────────────────────────────────────────────────────── choosing

export interface BackendEnv { origin: string; protocol: string; hasIdb: boolean }

function ambientEnv(): BackendEnv {
  const loc = (globalThis as { location?: { origin?: string; protocol?: string } }).location
  return {
    origin: loc?.origin ?? 'null',
    protocol: loc?.protocol ?? '',
    hasIdb: typeof indexedDB !== 'undefined',
  }
}

function isLoopback(origin: string): boolean {
  let host: string
  try { host = new URL(origin).hostname } catch { return false }
  return host === 'localhost' || host.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/.test(host) || host === '[::1]'
}

/**
 * A persistent backend that degrades to memory. Reads look in memory first, so
 * a grant put after the store failed is still found this session. Once the
 * store has failed, the session stays in memory: `persistent` and `name` say so.
 */
function withMemoryFallback(primary: GrantBackend): GrantBackend {
  const mem = memoryBackend()
  let fell = false
  return {
    get name() { return fell ? 'memory' as const : primary.name },
    get persistent() { return !fell && primary.persistent },
    async get(key) {
      const m = await mem.get(key)
      if (m || fell) return m
      try { return await primary.get(key) } catch (e) {
        if (!(e instanceof GrantStoreError)) throw e
        fell = true
        return null
      }
    },
    async put(key, g) {
      if (!fell) {
        try {
          await primary.put(key, g)
          await mem.delete(key)
          return
        } catch (e) {
          if (!(e instanceof GrantStoreError)) throw e
          fell = true
        }
      }
      await mem.put(key, g)
    },
    async delete(key) {
      await mem.delete(key)
      try { await primary.delete(key) } catch (e) {
        if (!(e instanceof GrantStoreError)) throw e
        // A store that cannot be opened holds nothing this page could have
        // read back. One that opened and then refused the delete may still
        // hold the record: the caller must know "forget" did not finish.
        if (e.kind === 'failed' && !fell) throw e
        fell = true
      }
    },
  }
}

/** The backend for where this page runs. See the header for the table. */
export function chooseBackend(env: BackendEnv = ambientEnv()): GrantBackend {
  const { origin, protocol, hasIdb } = env
  if (protocol === 'file:' || !origin || origin === 'null') return memoryBackend()
  const secure = protocol === 'https:' || (protocol === 'http:' && isLoopback(origin))
  if (!secure || !hasIdb) return memoryBackend()
  return withMemoryFallback(indexedDbBackend())
}

// ─────────────────────────────────────────────────────────────── the API

/** One document's grants. The record key is the document id and the account
 *  id together, unambiguously, so two documents never share a grant. */
export class Grants {
  #docId: string
  #backend: GrantBackend
  constructor(docId: string, backend: GrantBackend) {
    this.#docId = docId
    this.#backend = backend
  }
  #key(accountId: string): string { return JSON.stringify([this.#docId, accountId]) }
  get persistent(): boolean { return this.#backend.persistent }
  get(accountId: string): Promise<Grant | null> { return this.#backend.get(this.#key(accountId)) }
  async put(accountId: string, g: Grant): Promise<void> { await this.#backend.put(this.#key(accountId), mustBeGrant(g)) }
  forget(accountId: string): Promise<void> { return this.#backend.delete(this.#key(accountId)) }
}

// ───────────────────────────────────────────────── nothing secret in a file
//
// A scan (model.ts forFile is what keeps a save clean): the paths of anything in a document that looks like
// a credential. Pure. It flags by KEY anywhere in the document, and by VALUE
// only inside `accounts[]`: a message's source may say "password" or quote a
// long opaque string, and that is mail, not a credential.

const KEY_ANY = /token|passw(?:or)?d|passphrase|secret|credential|apikey|bearer|privatekey|cookie/
const KEY_START = /^(?:refresh|access)/
const KEY_WHOLE = /^(?:authorization|auth|pwd|pass|sessionid|sid)$/

function credentialKey(key: string): boolean {
  const n = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  return KEY_ANY.test(n) || KEY_START.test(n) || KEY_WHOLE.test(n)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OPAQUE = /^[A-Za-z0-9_\-+/=.~]{32,}$/
const JWT = /(?:^|[^A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/
const SCHEME = /^\s*(?:bearer|basic|token)\s+\S{8,}/i
const KNOWN_PREFIX = /^(?:ya29\.|1\/\/|xox[a-z]-|gh[opsu]_|fmu1-)/

function opaqueSecret(s: string): boolean {
  return OPAQUE.test(s) && !UUID.test(s) && /[A-Za-z]/.test(s) && /[0-9]/.test(s)
}

/** Does a string inside an account look like a credential? `idKey` relaxes
 *  only the long-opaque-string test, since an id may be one honestly. */
function credentialValue(s: string, idKey: boolean): boolean {
  if (SCHEME.test(s) || JWT.test(s) || KNOWN_PREFIX.test(s)) return true
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    let u: URL
    try { u = new URL(s) } catch { return false }
    if (u.username || u.password) return true
    const params = [...u.searchParams, ...new URLSearchParams(u.hash.replace(/^#/, ''))]
    return params.some(([k, v]) => credentialKey(k) || opaqueSecret(v) || JWT.test(v))
  }
  return !idKey && opaqueSecret(s)
}

/** A URL that carries a credential: a user:password part, or a parameter that
 *  looks like a token. model.ts keeps such a session address out of the file. */
export const urlHoldsSecret = (s: string): boolean => credentialValue(s, false);

const present = (v: unknown): boolean => {
  if (v === undefined || v === null || v === '' || v === false) return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object') return Object.keys(v as object).length > 0
  return true
}

export function assertNoSecrets(doc: unknown): string[] {
  const found: string[] = []
  const seen = new Set<object>()
  const walk = (v: unknown, path: string, inAccount: boolean, key: string): void => {
    if (typeof v === 'string') {
      if (inAccount && credentialValue(v, key === 'id')) found.push(path)
      return
    }
    if (typeof v !== 'object' || v === null) return
    if (seen.has(v)) return
    seen.add(v)
    if (Array.isArray(v)) {
      // Each entry of the document's own `accounts` list is an account.
      const accounts = path === 'accounts'
      v.forEach((item, i) => walk(item, `${path}[${i}]`, inAccount || accounts, key))
      return
    }
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      const p = path ? `${path}.${k}` : k
      if (credentialKey(k) && present(child)) { found.push(p); continue }
      walk(child, p, inAccount, k)
    }
  }
  walk(doc, '', false, '')
  return found
}
