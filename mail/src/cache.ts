// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The mail cache: what this device holds of a provider account so the app
// works offline. Mailboxes, message summaries, message sources, the sync
// cursors, and the outbox of operations waiting to be replayed.
//
// The provider is the record; this is a working copy, and it is disposable:
// `clear()` removes everything for one account, `dropDocument()` everything
// for a document.
//
// PLAINTEXT, AND WHERE. The cache holds mail in plaintext in IndexedDB, as
// every local mail client keeps mail on disk; the device's own disk
// encryption is the protection. A document that is password-protected must
// not gain a plaintext copy beside it, so the caller says whether the
// document is `sealed`, and a sealed document's cache lives in memory only
// (and whatever an earlier, unsealed session left in IndexedDB for that
// account is deleted). Memory is also where it lives when IndexedDB cannot be
// used. The interface is the same either way; `persistent` says which.
//
// ONE DATABASE, `bento-mail-cache`, shared by every document on the origin.
// Every record's key starts with [docId, accountId], so one account's rows
// are a key range: listed, counted and deleted without touching another's.
//
// NOTHING READ BACK IS TRUSTED. Another build of the app, or anything else
// running on the origin, may have written these stores. Every read rebuilds
// what it returns from the fields it knows and drops a record that does not
// fit; it never throws on a bad record.
//
// A grant (token) is never stored here: see grants.ts.

import { bytesToBinary, type Summary } from './mime.ts'
import type { FolderRole, MessageFlags } from './model.ts'

export interface CachedMailbox { id: string; name: string; role: FolderRole | ''; parentId: string | null; total: number; unread: number; sort: number }
export interface CachedMessage { id: string; blobId: string; threadId: string; mailboxIds: string[]; flags: MessageFlags; sum: Summary; size: number; receivedAt: number }
export type OutboxOp =
  | { kind: 'flags'; ids: string[]; flags: Partial<MessageFlags> }
  | { kind: 'move'; ids: string[]; to: string; from?: string }
  | { kind: 'destroy'; ids: string[] }
  | { kind: 'send'; raw: string; identityId: string; sendAt?: number }
export interface OutboxEntry { seq: number; op: OutboxOp; added: number; tries: number; error?: string }

export interface AccountCache {
  /** True while writes reach IndexedDB; false while they stay in memory. */
  readonly persistent: boolean
  /** Sorted by `sort`, then name. */
  mailboxes(): Promise<CachedMailbox[]>
  /** Adds or replaces the listed mailboxes and records the sync state, together. */
  putMailboxes(list: CachedMailbox[], state: string): Promise<void>
  /** Also takes the mailbox off its messages; a message left in no mailbox goes, with its source. */
  removeMailboxes(ids: string[]): Promise<void>
  /** Newest first by receivedAt (ties: id, descending). `before` is exclusive. */
  messages(o: { mailboxId?: string; limit?: number; before?: number }): Promise<CachedMessage[]>
  message(id: string): Promise<CachedMessage | null>
  putMessages(list: CachedMessage[]): Promise<void>
  /** Removes the messages and their sources. */
  removeMessages(ids: string[]): Promise<void>
  /** The RFC 5322 source as a binary string; reading it marks it recently read. */
  source(id: string): Promise<string | null>
  /** Stores a source and evicts the least recently read ones over the budget.
   *  A source larger than the whole budget is not kept. */
  putSource(id: string, raw: string): Promise<void>
  state(type: 'mailbox' | 'email'): Promise<string>
  setState(type: 'mailbox' | 'email', s: string): Promise<void>
  /** In `seq` order. */
  outbox(): Promise<OutboxEntry[]>
  enqueue(op: OutboxOp): Promise<OutboxEntry>
  done(seq: number): Promise<void>
  failed(seq: number, error: string): Promise<void>
  /** The effect of an op on the cached messages, before the server answers. */
  applyLocal(op: OutboxOp): Promise<void>
  counts(): Promise<{ messages: number; bytes: number; outbox: number }>
  clear(): Promise<void>
}

/** `unavailable`: IndexedDB cannot be opened. `blocked`: another tab holds an
 *  older version. `quota`: the device is full even after sources were evicted.
 *  `invalid`: the caller passed something that is not what the method stores.
 *  `failed`: a read or write failed for another reason. */
export type CacheErrorKind = 'unavailable' | 'blocked' | 'quota' | 'invalid' | 'failed'

const SENTENCE: Record<CacheErrorKind, string> = {
  unavailable: 'the mail cache cannot be opened on this device',
  blocked: 'the mail cache is held open by another tab',
  quota: 'this device is out of space for the mail cache',
  invalid: 'that is not something the mail cache stores',
  failed: 'the mail cache did not answer',
}

export class CacheError extends Error {
  readonly kind: CacheErrorKind
  constructor(kind: CacheErrorKind) {
    // A fixed sentence: never the record, never the underlying exception's text.
    super(`bento/mail: ${SENTENCE[kind]}`)
    this.name = 'CacheError'
    this.kind = kind
  }
}

export const DEFAULT_SOURCE_BUDGET = 500 * 1024 * 1024
const MAX_ID = 1024
const MAX_ERROR = 500

// ─────────────────────────────────────────────────────────────── validation

type Rec = Record<string, unknown>
const isObj = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isCount = (v: unknown): v is number => isNum(v) && v >= 0
const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every(isId)
const ROLES = new Set<string>(['', 'inbox', 'archive', 'sent', 'drafts', 'trash', 'spam'])
const FLAGS = ['seen', 'star', 'answered', 'draft'] as const

function readFlags(v: unknown): MessageFlags | null {
  if (!isObj(v)) return null
  const out: MessageFlags = {}
  for (const k of FLAGS) {
    if (v[k] === undefined) continue
    if (typeof v[k] !== 'boolean') return null
    out[k] = v[k]
  }
  return out
}

function readSummary(v: unknown): Summary | null {
  if (!isObj(v)) return null
  const { from, fromName, to, subject, date, snippet, msgid, refs, att, cal } = v
  if (typeof from !== 'string' || typeof fromName !== 'string' || !isStrs(to)) return null
  if (typeof subject !== 'string' || !isNum(date) || typeof snippet !== 'string') return null
  if (typeof msgid !== 'string' || !isStrs(refs) || !isCount(att) || typeof cal !== 'boolean') return null
  return { from, fromName, to: [...to], subject, date, snippet, msgid, refs: [...refs], att, cal }
}

function readMailbox(v: unknown): CachedMailbox | null {
  if (!isObj(v)) return null
  const { id, name, role, parentId, total, unread, sort } = v
  if (!isId(id) || typeof name !== 'string' || typeof role !== 'string' || !ROLES.has(role)) return null
  if (parentId !== null && !isId(parentId)) return null
  if (!isCount(total) || !isCount(unread) || !isNum(sort)) return null
  return { id, name, role: role as FolderRole | '', parentId, total, unread, sort }
}

function readMessage(v: unknown): CachedMessage | null {
  if (!isObj(v)) return null
  const { id, blobId, threadId, mailboxIds, size, receivedAt } = v
  if (!isId(id) || typeof blobId !== 'string' || typeof threadId !== 'string' || !isIds(mailboxIds)) return null
  if (!isCount(size) || !isNum(receivedAt)) return null
  const flags = readFlags(v.flags)
  const sum = readSummary(v.sum)
  if (!flags || !sum) return null
  return { id, blobId, threadId, mailboxIds: [...new Set(mailboxIds)], flags, sum, size, receivedAt }
}

function readOp(v: unknown): OutboxOp | null {
  if (!isObj(v)) return null
  if (v.kind === 'flags') {
    const flags = readFlags(v.flags)
    return isIds(v.ids) && flags ? { kind: 'flags', ids: [...v.ids], flags } : null
  }
  if (v.kind === 'move') {
    if (!isIds(v.ids) || !isId(v.to)) return null
    if (v.from !== undefined && !isId(v.from)) return null
    return v.from === undefined ? { kind: 'move', ids: [...v.ids], to: v.to } : { kind: 'move', ids: [...v.ids], to: v.to, from: v.from }
  }
  if (v.kind === 'destroy') return isIds(v.ids) ? { kind: 'destroy', ids: [...v.ids] } : null
  if (v.kind === 'send') {
    if (typeof v.raw !== 'string' || typeof v.identityId !== 'string') return null
    if (v.sendAt !== undefined && !isNum(v.sendAt)) return null
    return v.sendAt === undefined ? { kind: 'send', raw: v.raw, identityId: v.identityId } : { kind: 'send', raw: v.raw, identityId: v.identityId, sendAt: v.sendAt }
  }
  return null
}

function readEntry(v: unknown): OutboxEntry | null {
  if (!isObj(v)) return null
  const op = readOp(v.op)
  if (!op || !Number.isSafeInteger(v.seq) || (v.seq as number) < 1 || !isNum(v.added) || !isCount(v.tries)) return null
  const e: OutboxEntry = { seq: v.seq as number, op, added: v.added, tries: v.tries }
  if (typeof v.error === 'string') e.error = v.error.slice(0, MAX_ERROR)
  return e
}

/** What a caller hands in must be the real thing: a write of something else is
 *  the caller's bug, and saying so beats storing a record no read will return. */
function must<T>(v: T | null): T {
  if (v === null) throw new CacheError('invalid')
  return v
}

const byNewest = (a: CachedMessage, b: CachedMessage) =>
  b.receivedAt - a.receivedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
const byOrder = (a: CachedMailbox, b: CachedMailbox) =>
  a.sort - b.sort || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

function moved(m: CachedMessage, to: string, from?: string): string[] {
  const rest = from === undefined ? [] : m.mailboxIds.filter((x) => x !== from && x !== to)
  return [...rest, to]
}

/** A binary string to bytes; null if a character is not a byte. */
function toBytes(raw: string): Uint8Array<ArrayBuffer> | null {
  const u8 = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i)
    if (c > 0xff) return null
    u8[i] = c
  }
  return u8
}

// A clock that never repeats, so "least recently read" has no ties in a session.
let lastTick = 0
const tick = () => (lastTick = Math.max(Date.now(), lastTick + 1))

// ──────────────────────────────────────────────────────────────── in memory

class MemoryCache implements AccountCache {
  readonly persistent = false
  #budget: number
  #boxes = new Map<string, CachedMailbox>()
  #msgs = new Map<string, CachedMessage>()
  #srcs = new Map<string, { raw: string; t: number }>()
  #bytes = 0
  #states = new Map<string, string>()
  #out = new Map<number, OutboxEntry>()
  #seq = 0
  constructor(budget: number) { this.#budget = budget }

  async mailboxes() { return [...this.#boxes.values()].map((b) => ({ ...b })).sort(byOrder) }
  async putMailboxes(list: CachedMailbox[], state: string) {
    const clean = list.map((b) => must(readMailbox(b)))
    if (typeof state !== 'string') throw new CacheError('invalid')
    for (const b of clean) this.#boxes.set(b.id, b)
    this.#states.set('mailbox', state)
  }
  async removeMailboxes(ids: string[]) {
    const gone = new Set(must(isIds(ids) ? ids : null))
    for (const id of gone) this.#boxes.delete(id)
    for (const m of [...this.#msgs.values()]) {
      if (!m.mailboxIds.some((x) => gone.has(x))) continue
      const left = m.mailboxIds.filter((x) => !gone.has(x))
      if (left.length) this.#msgs.set(m.id, { ...m, mailboxIds: left })
      else this.#drop(m.id)
    }
  }
  async messages(o: { mailboxId?: string; limit?: number; before?: number } = {}) {
    let list = [...this.#msgs.values()]
    if (o.mailboxId !== undefined) list = list.filter((m) => m.mailboxIds.includes(o.mailboxId as string))
    if (isNum(o.before)) list = list.filter((m) => m.receivedAt < (o.before as number))
    list.sort(byNewest)
    if (isCount(o.limit)) list = list.slice(0, o.limit)
    return list.map((m) => must(readMessage(m)))
  }
  async message(id: string) { const m = this.#msgs.get(id); return m ? readMessage(m) : null }
  async putMessages(list: CachedMessage[]) {
    const clean = list.map((m) => must(readMessage(m)))
    for (const m of clean) this.#msgs.set(m.id, m)
  }
  #drop(id: string) {
    this.#msgs.delete(id)
    const s = this.#srcs.get(id)
    if (s) { this.#bytes -= s.raw.length; this.#srcs.delete(id) }
  }
  async removeMessages(ids: string[]) { for (const id of must(isIds(ids) ? ids : null)) this.#drop(id) }
  async source(id: string) {
    const s = this.#srcs.get(id)
    if (!s) return null
    s.t = tick()
    return s.raw
  }
  async putSource(id: string, raw: string) {
    if (!isId(id) || typeof raw !== 'string' || !toBytes(raw)) throw new CacheError('invalid')
    const old = this.#srcs.get(id)
    if (old) { this.#bytes -= old.raw.length; this.#srcs.delete(id) }
    if (raw.length > this.#budget) return
    this.#srcs.set(id, { raw, t: tick() })
    this.#bytes += raw.length
    if (this.#bytes <= this.#budget) return
    for (const [k, s] of [...this.#srcs].sort((a, b) => a[1].t - b[1].t)) {
      if (this.#bytes <= this.#budget) break
      if (k === id) continue
      this.#bytes -= s.raw.length
      this.#srcs.delete(k)
    }
  }
  async state(type: 'mailbox' | 'email') { return this.#states.get(type) ?? '' }
  async setState(type: 'mailbox' | 'email', s: string) {
    if ((type !== 'mailbox' && type !== 'email') || typeof s !== 'string') throw new CacheError('invalid')
    this.#states.set(type, s)
  }
  async outbox() { return [...this.#out.values()].sort((a, b) => a.seq - b.seq).map((e) => must(readEntry(e))) }
  async enqueue(op: OutboxOp) {
    const e: OutboxEntry = { seq: ++this.#seq, op: must(readOp(op)), added: Date.now(), tries: 0 }
    this.#out.set(e.seq, e)
    return must(readEntry(e))
  }
  async done(seq: number) { this.#out.delete(seq) }
  async failed(seq: number, error: string) {
    const e = this.#out.get(seq)
    if (e) this.#out.set(seq, { ...e, tries: e.tries + 1, error: String(error).slice(0, MAX_ERROR) })
  }
  async applyLocal(op: OutboxOp) {
    const o = must(readOp(op))
    if (o.kind === 'destroy') { for (const id of o.ids) this.#drop(id); return }
    if (o.kind === 'send') return
    for (const id of o.ids) {
      const m = this.#msgs.get(id)
      if (!m) continue
      if (o.kind === 'flags') this.#msgs.set(id, { ...m, flags: { ...m.flags, ...o.flags } })
      else this.#msgs.set(id, { ...m, mailboxIds: moved(m, o.to, o.from) })
    }
  }
  async counts() { return { messages: this.#msgs.size, bytes: this.#bytes, outbox: this.#out.size } }
  async clear() {
    this.#boxes.clear(); this.#msgs.clear(); this.#srcs.clear(); this.#states.clear(); this.#out.clear()
    this.#bytes = 0
    // #seq is kept: a sequence number is never handed out twice in a session.
  }
}

// ─────────────────────────────────────────────────────────────── IndexedDB

const DB_NAME = 'bento-mail-cache'
const DB_VERSION = 1
const BOXES = 'mailboxes'
const MSGS = 'messages'
const SRCS = 'sources'
const SRCMETA = 'sourceMeta'
const META = 'meta'
const OUTBOX = 'outbox'
const ALL = [BOXES, MSGS, SRCS, SRCMETA, META, OUTBOX]
const OPEN_TIMEOUT_MS = 4000

let dbp: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new CacheError('unavailable')); return }
    let req: IDBOpenDBRequest
    try { req = indexedDB.open(DB_NAME, DB_VERSION) } catch { reject(new CacheError('unavailable')); return }
    let settled = false
    const fail = (kind: CacheErrorKind) => { if (!settled) { settled = true; clearTimeout(timer); reject(new CacheError(kind)) } }
    // Some private modes never answer an open at all.
    const timer = setTimeout(() => fail('unavailable'), OPEN_TIMEOUT_MS)
    req.onupgradeneeded = () => {
      const db = req.result
      const make = (name: string, keyPath: string[]) =>
        db.objectStoreNames.contains(name) ? null : db.createObjectStore(name, { keyPath })
      make(BOXES, ['d', 'a', 'id'])
      const msgs = make(MSGS, ['d', 'a', 'id'])
      // `bx` is a list of [docId, accountId, mailboxId, receivedAt], one per
      // mailbox the message is in. A multi-entry index over it gives every
      // mailbox its own run of entries in time order: a mailbox's newest
      // messages are one bounded walk of the index, never a scan.
      msgs?.createIndex('box', 'bx', { multiEntry: true })
      msgs?.createIndex('time', ['d', 'a', 'r'])
      make(SRCS, ['d', 'a', 'id'])
      make(SRCMETA, ['d', 'a', 'id'])?.createIndex('lru', ['d', 'a', 't'])
      make(META, ['d', 'a', 'k'])
      make(OUTBOX, ['d', 'a', 'seq'])
    }
    req.onblocked = () => fail('blocked')
    req.onerror = (e) => { e.preventDefault(); fail('unavailable') }
    req.onsuccess = () => {
      const db = req.result
      if (settled) { db.close(); return }
      settled = true
      clearTimeout(timer)
      const forget = () => { dbp = null }
      // Another tab wants to upgrade or delete the database: step aside. The
      // next call opens it again (and recreates it, empty, if it was deleted).
      db.onversionchange = () => { db.close(); forget() }
      // Closed underneath us: storage cleared, or the database deleted.
      db.onclose = forget
      if (ALL.some((s) => !db.objectStoreNames.contains(s))) { db.close(); reject(new CacheError('unavailable')); return }
      resolve(db)
    }
  })
}

function getDb(): Promise<IDBDatabase> {
  if (!dbp) {
    const p = openDb()
    dbp = p
    p.catch(() => { if (dbp === p) dbp = null })
  }
  return dbp
}

const rq = <T>(r: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})

const isQuota = (e: unknown) => e instanceof DOMException && e.name === 'QuotaExceededError'
const asCacheError = (e: unknown): CacheError =>
  e instanceof CacheError ? e
    : isQuota(e) ? new CacheError('quota')
      : e instanceof DOMException && (e.name === 'DataError' || e.name === 'DataCloneError') ? new CacheError('invalid')
        : new CacheError('failed')

/**
 * One transaction. `fn` may await requests of this transaction and nothing
 * else (awaiting anything else lets the transaction commit early). Resolves
 * only once the transaction has COMMITTED, so one call is all-or-nothing.
 */
async function tx<T>(db: () => Promise<IDBDatabase>, stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T>, relaxed = false): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const d = await db()
    let t: IDBTransaction
    try {
      t = d.transaction(stores, mode, relaxed ? { durability: 'relaxed' } : undefined)
    } catch {
      // The handle was closed (or the database deleted) underneath us.
      if (db === getDb) dbp = null
      if (attempt === 0) continue
      throw new CacheError('failed')
    }
    return await new Promise<T>((resolve, reject) => {
      let result: T
      let thrown: unknown
      t.oncomplete = () => resolve(result)
      t.onabort = () => reject(asCacheError(thrown ?? t.error))
      t.onerror = (e) => { thrown ??= (e.target as IDBRequest | null)?.error }
      fn(t).then((v) => { result = v }, (e) => {
        thrown ??= e
        try { t.abort() } catch { reject(asCacheError(thrown)) }
      })
    })
  }
}

interface SourceMeta { n: number; t: number }
const readSourceMeta = (v: unknown): SourceMeta | null =>
  isObj(v) && isCount(v.n) && isNum(v.t) ? { n: v.n, t: v.t } : null

class IdbCache implements AccountCache {
  readonly persistent = true
  #d: string
  #a: string
  #budget: number
  constructor(d: string, a: string, budget: number) { this.#d = d; this.#a = a; this.#budget = budget }

  #key(x: IDBValidKey): IDBValidKey[] { return [this.#d, this.#a, x] }
  /** Every key of this account in a store keyed [d, a, …]: an array sorts above any other key. */
  #all(): IDBKeyRange { return IDBKeyRange.bound([this.#d, this.#a], [this.#d, this.#a, []]) }
  #tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T>, relaxed = false): Promise<T> {
    return tx(getDb, stores, mode, fn, relaxed)
  }
  #record(m: CachedMessage) {
    return { d: this.#d, a: this.#a, id: m.id, r: m.receivedAt, bx: m.mailboxIds.map((b) => [this.#d, this.#a, b, m.receivedAt]), m }
  }
  /** A stored record's message, if the record is this account's and fits. */
  #message(rec: unknown): CachedMessage | null {
    if (!isObj(rec) || rec.d !== this.#d || rec.a !== this.#a) return null
    const m = readMessage(rec.m)
    return m && m.id === rec.id ? m : null
  }

  /**
   * A write that meets a full device: message sources are the bulk of the
   * cache and can be fetched again, so half of them go and the write is tried
   * again, then all of them, and only then is the caller told.
   */
  async #write<T>(fn: () => Promise<T>): Promise<T> {
    for (const keep of [0.5, 0]) {
      try { return await fn() } catch (e) {
        if (!(e instanceof CacheError) || e.kind !== 'quota') throw e
      }
      try { await this.#evictTo(keep) } catch { /* the retry will say */ }
    }
    return fn()
  }

  /** Evict least-recently-read sources until `fraction` of the bytes are left. */
  #evictTo(fraction: number): Promise<void> {
    return this.#tx([SRCS, SRCMETA, META], 'readwrite', async (t) => {
      const metas = (await rq(t.objectStore(SRCMETA).getAll(this.#all()))) as unknown[]
      const rows = metas.flatMap((v) => {
        const sm = readSourceMeta(v)
        return sm && isObj(v) && isId(v.id) ? [{ id: v.id, ...sm }] : []
      }).sort((x, y) => x.t - y.t)
      let total = rows.reduce((s, r) => s + r.n, 0)
      const target = total * fraction
      if (fraction === 0) {
        // Everything, including records too malformed to list.
        t.objectStore(SRCS).delete(this.#all())
        t.objectStore(SRCMETA).delete(this.#all())
        total = 0
      } else {
        for (const r of rows) {
          if (total <= target) break
          t.objectStore(SRCS).delete(this.#key(r.id))
          t.objectStore(SRCMETA).delete(this.#key(r.id))
          total -= r.n
        }
      }
      this.#setBytes(t, total)
    })
  }

  /** The bytes of sources held, from the running total; recounted if that is not a number. */
  async #srcBytes(t: IDBTransaction): Promise<number> {
    const rec = (await rq(t.objectStore(META).get(this.#key('srcBytes')))) as unknown
    if (isObj(rec) && isCount(rec.v)) return rec.v
    return this.#recount(t)
  }
  /** Record the running total; an account holding no sources keeps no record of it. */
  #setBytes(t: IDBTransaction, total: number): void {
    if (total > 0) t.objectStore(META).put({ d: this.#d, a: this.#a, k: 'srcBytes', v: total })
    else t.objectStore(META).delete(this.#key('srcBytes'))
  }
  async #recount(t: IDBTransaction): Promise<number> {
    const metas = (await rq(t.objectStore(SRCMETA).getAll(this.#all()))) as unknown[]
    return metas.reduce<number>((s, v) => s + (readSourceMeta(v)?.n ?? 0), 0)
  }
  /** Delete sources inside a transaction over SRCS, SRCMETA and META, keeping the total right. */
  async #dropSources(t: IDBTransaction, ids: string[]): Promise<void> {
    if (!ids.length) return
    let total = await this.#srcBytes(t)
    const metas = await Promise.all(ids.map((id) => rq(t.objectStore(SRCMETA).get(this.#key(id))) as Promise<unknown>))
    ids.forEach((id, i) => {
      total -= readSourceMeta(metas[i])?.n ?? 0
      t.objectStore(SRCS).delete(this.#key(id))
      t.objectStore(SRCMETA).delete(this.#key(id))
    })
    this.#setBytes(t, total)
  }

  async mailboxes() {
    const recs = await this.#tx([BOXES], 'readonly', (t) => rq(t.objectStore(BOXES).getAll(this.#all())) as Promise<unknown[]>)
    return recs.flatMap((r) => {
      const b = isObj(r) ? readMailbox(r.v) : null
      return b && isObj(r) && b.id === r.id ? [b] : []
    }).sort(byOrder)
  }

  async putMailboxes(list: CachedMailbox[], state: string) {
    const clean = list.map((b) => must(readMailbox(b)))
    if (typeof state !== 'string') throw new CacheError('invalid')
    return this.#write(() => this.#tx([BOXES, META], 'readwrite', async (t) => {
      const s = t.objectStore(BOXES)
      for (const b of clean) s.put({ d: this.#d, a: this.#a, id: b.id, v: b })
      t.objectStore(META).put({ d: this.#d, a: this.#a, k: 'state:mailbox', v: state })
    }))
  }

  async removeMailboxes(ids: string[]) {
    const gone = [...new Set(must(isIds(ids) ? ids : null))]
    return this.#tx([BOXES, MSGS, SRCS, SRCMETA, META], 'readwrite', async (t) => {
      const msgs = t.objectStore(MSGS)
      const goneSet = new Set(gone)
      const orphans: string[] = []
      for (const id of gone) {
        t.objectStore(BOXES).delete(this.#key(id))
        const range = IDBKeyRange.bound([this.#d, this.#a, id, -Infinity], [this.#d, this.#a, id, Infinity])
        // Read the mailbox's records first, then rewrite: no cursor walks an
        // index whose entries it is changing.
        const recs = (await rq(msgs.index('box').getAll(range))) as unknown[]
        for (const rec of recs) {
          const m = this.#message(rec)
          if (!m) { if (isObj(rec) && isId(rec.id)) { msgs.delete(this.#key(rec.id)); orphans.push(rec.id) } continue }
          const left = m.mailboxIds.filter((x) => !goneSet.has(x))
          if (left.length) msgs.put(this.#record({ ...m, mailboxIds: left }))
          else { msgs.delete(this.#key(m.id)); orphans.push(m.id) }
        }
      }
      await this.#dropSources(t, [...new Set(orphans)])
    })
  }

  async messages(o: { mailboxId?: string; limit?: number; before?: number } = {}) {
    const hi = isNum(o.before) ? o.before : Infinity
    const open = isNum(o.before)
    const byBox = o.mailboxId !== undefined
    const range = byBox
      ? IDBKeyRange.bound([this.#d, this.#a, o.mailboxId as string, -Infinity], [this.#d, this.#a, o.mailboxId as string, hi], false, open)
      : IDBKeyRange.bound([this.#d, this.#a, -Infinity], [this.#d, this.#a, hi], false, open)
    const limit = isCount(o.limit) ? Math.floor(o.limit) : undefined
    if (limit === 0) return []
    const recs = await this.#tx([MSGS], 'readonly', (t) => {
      const index = t.objectStore(MSGS).index(byBox ? 'box' : 'time')
      // No limit: one bulk read of the range, turned newest first.
      if (limit === undefined) return (rq(index.getAll(range)) as Promise<unknown[]>).then((all) => all.reverse())
      // A limit: walk the index backwards from the newest and stop.
      return new Promise<unknown[]>((resolve, reject) => {
        const out: unknown[] = []
        const c = index.openCursor(range, 'prev')
        c.onerror = () => reject(c.error)
        c.onsuccess = () => {
          const cur = c.result
          if (!cur) { resolve(out); return }
          out.push(cur.value)
          if (out.length >= limit) resolve(out)
          else cur.continue()
        }
      })
    })
    return recs.flatMap((r) => { const m = this.#message(r); return m ? [m] : [] })
  }

  async message(id: string) {
    if (!isId(id)) return null
    return this.#message(await this.#tx([MSGS], 'readonly', (t) => rq(t.objectStore(MSGS).get(this.#key(id))) as Promise<unknown>))
  }

  async putMessages(list: CachedMessage[]) {
    const recs = list.map((m) => this.#record(must(readMessage(m))))
    return this.#write(() => this.#tx([MSGS], 'readwrite', async (t) => {
      const s = t.objectStore(MSGS)
      // No await per record: the transaction's commit answers for all of them.
      for (const r of recs) s.put(r)
    }, true))
  }

  async removeMessages(ids: string[]) {
    const gone = [...new Set(must(isIds(ids) ? ids : null))]
    return this.#tx([MSGS, SRCS, SRCMETA, META], 'readwrite', async (t) => {
      for (const id of gone) t.objectStore(MSGS).delete(this.#key(id))
      await this.#dropSources(t, gone)
    })
  }

  async source(id: string) {
    if (!isId(id)) return null
    const buf = await this.#tx([SRCS, SRCMETA], 'readwrite', async (t) => {
      const rec = (await rq(t.objectStore(SRCS).get(this.#key(id)))) as unknown
      const b = isObj(rec) ? rec.b : null
      if (!(b instanceof ArrayBuffer)) return null
      t.objectStore(SRCMETA).put({ d: this.#d, a: this.#a, id, n: b.byteLength, t: tick() })
      return b
    }, true)
    return buf ? bytesToBinary(new Uint8Array(buf)) : null
  }

  async putSource(id: string, raw: string) {
    const bytes = isId(id) && typeof raw === 'string' ? toBytes(raw) : null
    if (!bytes) throw new CacheError('invalid')
    const n = bytes.byteLength
    return this.#write(() => this.#tx([SRCS, SRCMETA, META], 'readwrite', async (t) => {
      const srcs = t.objectStore(SRCS)
      const metas = t.objectStore(SRCMETA)
      let total = await this.#srcBytes(t)
      total -= readSourceMeta(await rq(metas.get(this.#key(id))))?.n ?? 0
      if (n > this.#budget) {
        // Larger than everything the account may hold: not kept at all.
        srcs.delete(this.#key(id))
        metas.delete(this.#key(id))
      } else {
        srcs.put({ d: this.#d, a: this.#a, id, b: bytes.buffer })
        metas.put({ d: this.#d, a: this.#a, id, n, t: tick() })
        total += n
        if (total > this.#budget) {
          // Oldest read first, through the index, until the account fits again.
          const range = IDBKeyRange.bound([this.#d, this.#a, -Infinity], [this.#d, this.#a, Infinity])
          const lru = (await rq(metas.index('lru').getAll(range))) as unknown[]
          for (const v of lru) {
            if (total <= this.#budget) break
            const sm = readSourceMeta(v)
            if (!sm || !isObj(v) || !isId(v.id) || v.id === id) continue
            srcs.delete(this.#key(v.id))
            metas.delete(this.#key(v.id))
            total -= sm.n
          }
        }
      }
      this.#setBytes(t, total)
    }, true))
  }

  async state(type: 'mailbox' | 'email') {
    const rec = await this.#tx([META], 'readonly', (t) => rq(t.objectStore(META).get(this.#key(`state:${type}`))) as Promise<unknown>)
    return isObj(rec) && typeof rec.v === 'string' ? rec.v : ''
  }

  async setState(type: 'mailbox' | 'email', s: string) {
    if ((type !== 'mailbox' && type !== 'email') || typeof s !== 'string') throw new CacheError('invalid')
    return this.#write(() => this.#tx([META], 'readwrite', async (t) => {
      t.objectStore(META).put({ d: this.#d, a: this.#a, k: `state:${type}`, v: s })
    }))
  }

  async outbox() {
    const recs = await this.#tx([OUTBOX], 'readonly', (t) => rq(t.objectStore(OUTBOX).getAll(this.#all())) as Promise<unknown[]>)
    // getAll answers in key order, and the key ends in seq.
    return recs.flatMap((r) => {
      const e = isObj(r) ? readEntry(r.e) : null
      return e && isObj(r) && e.seq === r.seq ? [e] : []
    })
  }

  async enqueue(op: OutboxOp) {
    const clean = must(readOp(op))
    return this.#write(() => this.#tx([OUTBOX, META], 'readwrite', async (t) => {
      const out = t.objectStore(OUTBOX)
      // The next number is above both the counter and anything still queued,
      // so a number is never reused, whichever of the two went missing.
      const counter = (await rq(t.objectStore(META).get(this.#key('seq')))) as unknown
      const lastKey = await new Promise<number>((resolve, reject) => {
        const c = out.openKeyCursor(IDBKeyRange.bound([this.#d, this.#a, -Infinity], [this.#d, this.#a, Infinity]), 'prev')
        c.onerror = () => reject(c.error)
        c.onsuccess = () => {
          const k = c.result?.key
          const n = Array.isArray(k) ? k[2] : 0
          resolve(typeof n === 'number' && Number.isSafeInteger(n) ? n : 0)
        }
      })
      const had = isObj(counter) && Number.isSafeInteger(counter.v) && (counter.v as number) > 0 ? counter.v as number : 0
      const e: OutboxEntry = { seq: Math.max(had, lastKey) + 1, op: clean, added: Date.now(), tries: 0 }
      out.put({ d: this.#d, a: this.#a, seq: e.seq, e })
      t.objectStore(META).put({ d: this.#d, a: this.#a, k: 'seq', v: e.seq })
      return e
    }))
  }

  async done(seq: number) {
    if (!Number.isSafeInteger(seq)) return
    await this.#tx([OUTBOX], 'readwrite', async (t) => { t.objectStore(OUTBOX).delete(this.#key(seq)) })
  }

  async failed(seq: number, error: string) {
    if (!Number.isSafeInteger(seq)) return
    await this.#tx([OUTBOX], 'readwrite', async (t) => {
      const s = t.objectStore(OUTBOX)
      const rec = (await rq(s.get(this.#key(seq)))) as unknown
      const e = isObj(rec) ? readEntry(rec.e) : null
      if (e) s.put({ d: this.#d, a: this.#a, seq, e: { ...e, tries: e.tries + 1, error: String(error).slice(0, MAX_ERROR) } })
    })
  }

  async applyLocal(op: OutboxOp) {
    const o = must(readOp(op))
    if (o.kind === 'send') return
    if (o.kind === 'destroy') return this.removeMessages(o.ids)
    await this.#write(() => this.#tx([MSGS], 'readwrite', async (t) => {
      const s = t.objectStore(MSGS)
      const recs = await Promise.all(o.ids.map((id) => rq(s.get(this.#key(id))) as Promise<unknown>))
      for (const rec of recs) {
        const m = this.#message(rec)
        if (!m) continue
        s.put(this.#record(o.kind === 'flags' ? { ...m, flags: { ...m.flags, ...o.flags } } : { ...m, mailboxIds: moved(m, o.to, o.from) }))
      }
    }))
  }

  counts() {
    return this.#tx([MSGS, SRCMETA, META, OUTBOX], 'readwrite', async (t) => {
      const [messages, outbox, bytes] = await Promise.all([
        rq(t.objectStore(MSGS).count(this.#all())),
        rq(t.objectStore(OUTBOX).count(this.#all())),
        this.#recount(t),
      ])
      // The recount is the truth; leave it as the running total.
      this.#setBytes(t, bytes)
      return { messages, bytes, outbox }
    })
  }

  clear() {
    return this.#tx(ALL, 'readwrite', async (t) => { for (const s of ALL) t.objectStore(s).delete(this.#all()) })
  }
}

// ──────────────────────────────────────────────────────── opening, dropping

/** Memory caches by account, so a second open in the same page finds the same one. */
const held = new Map<string, MemoryCache>()

/** Open the database only if it already exists; never create one to delete from. */
function openExisting(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return }
    let req: IDBOpenDBRequest
    try { req = indexedDB.open(DB_NAME) } catch { resolve(null); return }
    let created = false
    const timer = setTimeout(() => resolve(null), OPEN_TIMEOUT_MS)
    req.onupgradeneeded = (e) => { if (e.oldVersion === 0) { created = true; req.transaction?.abort() } }
    req.onsuccess = () => {
      clearTimeout(timer)
      if (created) { req.result.close(); resolve(null) } else resolve(req.result)
    }
    req.onerror = (e) => { e.preventDefault(); clearTimeout(timer); resolve(null) }   // the abort lands here
    req.onblocked = () => { clearTimeout(timer); resolve(null) }
  })
}

/** Delete a key range from every store of the persisted cache, if there is one. */
async function purge(range: () => IDBKeyRange): Promise<void> {
  const db = await openExisting()
  if (!db) return
  try {
    const stores = ALL.filter((s) => db.objectStoreNames.contains(s))
    if (!stores.length) return
    await tx(async () => db, stores, 'readwrite', async (t) => { for (const s of stores) t.objectStore(s).delete(range()) })
  } finally {
    db.close()
  }
}

export interface OpenCacheOptions {
  docId: string
  accountId: string
  /** Is the document password-protected (now)? A function is asked again
   *  before every call, so a document sealed mid-session stops writing. */
  sealed: boolean | (() => boolean)
  /** Bytes of message sources kept per account. */
  sourceBudget?: number
}

export async function openCache(o: OpenCacheOptions): Promise<AccountCache> {
  if (!isId(o.docId) || !isId(o.accountId)) throw new CacheError('invalid')
  const { docId: d, accountId: a } = o
  const budget = isCount(o.sourceBudget) ? o.sourceBudget : DEFAULT_SOURCE_BUDGET
  const sealed = typeof o.sealed === 'function' ? o.sealed : () => o.sealed as boolean
  const memKey = JSON.stringify([d, a])
  const memory = (): MemoryCache => {
    let m = held.get(memKey)
    if (!m) { m = new MemoryCache(budget); held.set(memKey, m) }
    return m
  }
  const forgetPersisted = () => purge(() => IDBKeyRange.bound([d, a], [d, a, []])).catch(() => undefined)

  let idb: IdbCache | null = null
  let wasSealed = sealed()
  if (wasSealed) {
    // A sealed document keeps nothing in the clear on disk, including what an
    // earlier unsealed session cached for this account.
    await forgetPersisted()
  } else {
    try { await getDb(); idb = new IdbCache(d, a, budget) } catch { idb = null }
  }

  const pick = (): AccountCache => {
    const now = sealed()
    if (now && !wasSealed) void forgetPersisted()
    wasSealed = now
    if (now) return memory()
    // Unsealed after a sealed start: the persistent store is tried on the next open.
    return idb ?? memory()
  }
  // Every call goes to whichever store the document's state allows NOW.
  return new Proxy({} as AccountCache, {
    get(_t, prop) {
      const c = pick() as unknown as Record<PropertyKey, unknown>
      const v = c[prop]
      return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(c) : v
    },
  })
}

/** Remove every account of a document: memory and IndexedDB. */
export async function dropDocument(docId: string): Promise<void> {
  if (!isId(docId)) throw new CacheError('invalid')
  for (const k of [...held.keys()]) {
    if ((JSON.parse(k) as string[])[0] === docId) held.delete(k)
  }
  await purge(() => IDBKeyRange.bound([docId], [docId, []]))
}
