// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Local auto-save + lightweight version history, backed by IndexedDB.
//
// Two concerns, one store:
//   · recovery  — a single latest snapshot per docId, overwritten each cycle.
//     On reopen, if it differs from the file we loaded, we offer to restore
//     (the safety net for a crash / tab-close before a save, and the ONLY net
//     on browsers without the File System Access API).
//   · versions  — a capped, throttled timeline of snapshots per docId, for the
//     "Version history" restore UI.
//
// Snapshots hold the plain document JSON (a few KB–tens of KB), NOT the ~430KB
// HTML shell — restore re-injects via store.replaceDoc. Encrypted decks are
// never snapshotted here (that would write plaintext to disk); their file
// write-back stays encrypted.

import type { KernelDoc } from './doc.ts'
import { appConfig } from './app.ts'
import { docStore, getJSON, setJSON } from './docstore.ts'
import { openLimit } from './openlimit.ts'
import { isBodySealed, noteStoreRefusal } from './save.ts'

/**
 * The BACKSTOP (security): while the body is sealed, by a password or the
 * identity seal, this store neither keeps nor offers a plaintext copy. Every app
 * already guards its own calls; this is the one place they all go through, so an
 * app that misses one of its sites still cannot write or offer plaintext.
 * Deleting stays allowed (clearRecovery, clearVersions): the purge of copies left
 * from an earlier unsealed session depends on it. Each refusal is counted
 * (save.ts noteStoreRefusal), and the sealed-test rigs fail on any, so an app
 * that relies on this instead of its own guard still fails its own rig.
 */
function sealedRefusal(): boolean {
  if (!isBodySealed()) return false
  noteStoreRefusal()
  return true
}

/**
 * One database PER APP.
 *
 * Every app used to share `bento-autosave`, which is two problems, not one.
 * The visible one is that two apps' snapshots pile into one store wherever
 * they share an origin — `bento.page`, or any local server. The dangerous one
 * is `DB_VERSION`: it was shared too, so a new app bumping it to 2 would make
 * every ALREADY-SHIPPED shell of every other app throw `VersionError` on open
 * and lose autosave entirely. Files in the world are frozen code; they would
 * go on opening version 1 forever and there is no way to reach them.
 *
 * `appId` is already `bento-slides` / `bento-spaces`, so this reads
 * `bento-slides-autosave` — no doubled prefix, and no special case for the
 * app that happened to be first. Each app now owns its own version line.
 *
 * Called lazily rather than at module scope: `appConfig()` throws before
 * `configureApp()` runs, and a kernel module that explodes at import time
 * depending on evaluation order is the import-order trap app.ts exists to
 * avoid.
 */
const dbName = () => `${appConfig().appId}-autosave`

/** The shared name every app wrote to before scoping. Read once, then left alone. */
const LEGACY_DB_NAME = 'bento-autosave'
const DB_VERSION = 1
const RECOVERY = 'recovery'
const VERSIONS = 'versions'
const MAX_VERSIONS = 20 // per doc
const PRUNE_DAYS = 30

export interface Snapshot {
  id?: number
  docId: string
  at: number
  title: string
  json: string
}

/** Open a database by name, creating this build's stores. `failed` hears why there is none. */
function open(name: string, failed: (error: unknown) => void = () => {}): Promise<IDBDatabase | null> {
  return new Promise((settle) => {
    let over = false
    // one that opens after we gave up on it is closed, or it would block others for good
    const resolve = (db: IDBDatabase | null) => { inTime(); if (over) db?.close(); else { over = true; settle(db) } }
    const inTime = openLimit(() => { failed(new DOMException('no answer', 'TimeoutError')); resolve(null) })
    if (typeof indexedDB === 'undefined') { resolve(null); return }
    let req: IDBOpenDBRequest
    try { req = indexedDB.open(name, DB_VERSION) } catch (e) { failed(e); resolve(null); return }
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(RECOVERY)) db.createObjectStore(RECOVERY, { keyPath: 'docId' })
      if (!db.objectStoreNames.contains(VERSIONS)) {
        const s = db.createObjectStore(VERSIONS, { keyPath: 'id', autoIncrement: true })
        s.createIndex('docId', 'docId', { unique: false })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => { failed(req.error); resolve(null) }
    req.onblocked = () => resolve(null)
  })
}

/**
 * Open a database ONLY if it already exists. indexedDB.open() creates a
 * missing one, and the sealed purge runs on every sealed boot: in a browser
 * that never had the legacy database it would leave an empty one behind, a new
 * side effect whose name alone says something (security). So when the open has
 * to create it (an upgrade from version 0), abort that upgrade: the browser
 * then discards the database it was creating, and this resolves null.
 */
function openExisting(name: string, failed: () => void): Promise<IDBDatabase | null> {
  return new Promise((settle) => {
    let over = false
    const resolve = (db: IDBDatabase | null) => { inTime(); if (over) db?.close(); else { over = true; settle(db) } }
    const inTime = openLimit(() => { failed(); resolve(null) })
    if (typeof indexedDB === 'undefined') { resolve(null); return }
    let req: IDBOpenDBRequest
    try { req = indexedDB.open(name) } catch { failed(); resolve(null); return }
    let created = false
    req.onupgradeneeded = (e) => {
      if (e.oldVersion === 0) { created = true; req.transaction?.abort() }
    }
    req.onsuccess = () => { if (created) { req.result.close(); resolve(null) } else resolve(req.result) }
    req.onerror = (e) => { e.preventDefault(); if (!created) failed(); resolve(null) } // the abort lands here
    req.onblocked = () => { failed(); resolve(null) }
  })
}

/**
 * One request in its own transaction. ALWAYS settles, never rejects: the
 * request's result, or null if anything failed.
 *
 * The TRANSACTION decides, not the request. Chromium's newer IndexedDB engine (153
 * and 158 use it for private windows, not yet for a profile on disk; 149 not at all)
 * refuses a value over 127 MiB, two bytes a character as soon as one is outside
 * Latin-1, by aborting the transaction with no event on the request at all, so
 * waiting for the request alone waited forever, and the app awaiting it with it.
 * And a write whose request succeeded is not stored until its transaction
 * completes: one that aborts after that (quota, disk) stored nothing.
 */
function run<T>(
  db: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>,
  why: (error: unknown) => void = () => {},
): Promise<T | null> {
  return new Promise((resolve) => {
    let t: IDBTransaction | undefined
    try {
      t = db.transaction(store, mode)
      t.onabort = () => { why(t!.error); resolve(null) }
      t.onerror = (e) => { why((e?.target as IDBRequest | null)?.error ?? t!.error); resolve(null) } // a request's error bubbles here
      const req = fn(t.objectStore(store))
      if (mode === 'readonly') req.onsuccess = () => resolve(req.result)
      else t.oncomplete = () => resolve(req.result)
    } catch (e) {
      why(e)
      resolve(null)
      try { t?.abort() } catch { /* already finished */ }
    }
  })
}

/** Everything in one store of a database, or [] on any failure. */
async function readAll(db: IDBDatabase, store: string): Promise<Snapshot[]> {
  return (await run<Snapshot[]>(db, store, 'readonly', (s) => s.getAll())) ?? []
}

/**
 * Carry snapshots over from the shared database, ONCE, on first open.
 *
 * Renaming without this would silently drop every user's recovery snapshot and
 * their whole version timeline — a visible feature quietly emptying itself,
 * which is a bug report, not a migration.
 *
 * It COPIES rather than moves: shells already shipped go on writing to the old
 * name forever, and deleting the source would break the copy of the app the
 * user might open next. The cost is that the old database lingers; `pruneOld`
 * ages its contents out on its own schedule.
 *
 * Everything is copied, not just this app's rows. Nothing in a snapshot records
 * which app wrote it — and it does not need to: `docId` is a uuid, so another
 * app's rows can never match a lookup here. Filtering would mean guessing.
 *
 * False: the old database did not answer in time. Nothing may be written then: the
 * first row here would end the carrying over for good.
 */
async function migrateLegacy(target: IDBDatabase, targetName: string): Promise<boolean> {
  if (targetName === LEGACY_DB_NAME) return true
  // Only ever migrate INTO an empty database — a second pass would duplicate
  // the version timeline, and a user who deleted a snapshot would see it return.
  const existing = await readAll(target, RECOVERY)
  if (existing.length) return true
  let late = false
  const legacy = await open(LEGACY_DB_NAME, (e) => { late = (e as DOMException | null)?.name === 'TimeoutError' })
  if (!legacy) return !late
  try {
    const [recovery, versions] = await Promise.all([
      readAll(legacy, RECOVERY),
      readAll(legacy, VERSIONS),
    ])
    if (!recovery.length && !versions.length) return true
    await new Promise<void>((resolve) => {
      let t: IDBTransaction
      try { t = target.transaction([RECOVERY, VERSIONS], 'readwrite') } catch { resolve(); return }
      const rs = t.objectStore(RECOVERY)
      const vs = t.objectStore(VERSIONS)
      for (const r of recovery) rs.put(r)
      // drop the old autoIncrement key so the target mints its own
      for (const v of versions) { const { id: _id, ...rest } = v; vs.add(rest as Snapshot) }
      t.oncomplete = () => resolve()
      t.onerror = () => resolve()
      t.onabort = () => resolve()
    })
    return true
  } finally {
    legacy.close()
  }
}

/** The open connection, or the attempt under way. Never a failure: that is not remembered. */
let dbPromise: Promise<IDBDatabase | null> | null = null
/** After a failed open: not before this time (performance.now()), and how long the next pause is.
 *  Shorter than an app's pause between two copies, so that the next one tries again. */
let notBefore = 0
const FIRST_PAUSE_MS = 1000, LONGEST_PAUSE_MS = 60_000
let pause = FIRST_PAUSE_MS
let openError: unknown
/** Carried over once in a page: a second pass, into a database that was emptied since, would
 *  bring back what somebody deleted. */
let migrated = false

/** The connection. It is opened again when the last attempt failed, though not at once, and when
 *  the browser has closed it (site data cleared, a storage failure, another version waiting).
 *  `now`: a deletion does not wait for the pause. */
function openDb(now = false): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!now && performance.now() < notBefore) return Promise.resolve(null)
  let name: string
  try { name = dbName() } catch { return Promise.resolve(null) } // configureApp() never ran
  let mine: Promise<IDBDatabase | null> | null = null
  mine = (async () => {
    await null // `mine` is set
    openError = undefined
    let db = await open(name, (e) => { openError = e })
    const gone = () => { if (dbPromise === mine) dbPromise = null }
    if (db) {
      const conn = db
      conn.onclose = gone
      conn.onversionchange = () => { gone(); conn.close() }
    }
    if (db && !migrated) {
      migrated = true
      try { migrated = await migrateLegacy(db, name) } catch { /* best effort, never fatal */ }
      if (!migrated) { db.close(); db = null } // as if it had not opened: the next attempt carries over
    }
    if (!db) {
      notBefore = performance.now() + pause
      pause = Math.min(pause * 2, LONGEST_PAUSE_MS)
      gone()
      return null
    }
    pause = FIRST_PAUSE_MS
    notBefore = 0
    for (const [store, ids] of owed) for (const docId of [...ids.keys()]) await erase(db, store, docId)
    return db
  })()
  dbPromise = mine
  return mine
}

/** One request, or null. A connection that turns out to be closed is replaced, once. */
async function tx<T>(
  store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>,
  { now = false, may = () => true, why = () => {} }: { now?: boolean; may?: () => boolean; why?: (error: unknown) => void } = {},
): Promise<T | null> {
  for (let again = true; ; again = false) {
    const opened = openDb(now), db = await opened
    if (!db) { why(openError); return null }
    if (!may()) return null // asked right before the write: opening took a while
    let error: unknown
    const out = await run(db, store, mode, fn, (e) => { error ??= e })
    if (out !== null || error === undefined) return out
    if (!again || (error as DOMException)?.name !== 'InvalidStateError') { why(error); return null }
    if (dbPromise === opened) dbPromise = null
  }
}

/** A deletion that was asked for. It is usually made at once, and takes everything there is. Made
 *  late, as there was no connection, it takes only what was there at `asked`: this window or another
 *  one may have written since. (A row from the future is from a clock that was wrong.) While the
 *  document is sealed it always takes everything. `only`: the one copy written at that time. */
interface Debt { asked: number; late: boolean; only?: number }
const owed = new Map<string, Map<string, Debt>>([[RECOVERY, new Map()], [VERSIONS, new Map()]]) // store → docId
let owedTimer: ReturnType<typeof setTimeout> | null = null

/** Make the deletion that is owed. True if there is none any more. */
function erase(db: IDBDatabase, store: string, docId: string): Promise<boolean> {
  return new Promise((resolve) => {
    const debts = owed.get(store)!, debt = debts.get(docId)
    if (!debt) { resolve(true); return }
    const goes = ({ at }: Snapshot) => isBodySealed() || (debt.only !== undefined ? at === debt.only
      : !debt.late || !(at > debt.asked) || at > Date.now())
    try {
      const t = db.transaction(store, 'readwrite'), os = t.objectStore(store)
      // (asked for again meanwhile: that one is still owed)
      t.oncomplete = () => { if (debts.get(docId) === debt) debts.delete(docId); resolve(true) }
      t.onerror = t.onabort = () => resolve(false)
      const mine = IDBKeyRange.only(docId), cur = store === RECOVERY ? os.openCursor(mine) : os.index('docId').openCursor(mine)
      cur.onsuccess = () => { const c = cur.result; if (c) { if (goes(c.value as Snapshot)) c.delete(); c.continue() } }
    } catch { resolve(false) }
  })
}

async function eraseAll(store: string, docId: string, only?: number): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  // one copy never takes the place of everything that is still owed
  const wider = only === undefined ? undefined : owed.get(store)!.get(docId)
  const debt: Debt = wider && wider.only === undefined ? wider : { asked: Date.now(), late: false, only }
  owed.get(store)!.set(docId, debt)
  tries = 0
  for (let i = 0; i < 2; i++) {
    const opened = openDb(true), db = await opened // it makes what is owed when it opens
    if (!owed.get(store)!.has(docId) || (db && await erase(db, store, docId))) return
    if (!db) break
    if (dbPromise === opened) dbPromise = null
  }
  debt.late = true
  eraseLater()
}

/** What the older shared database still has of a sealed document, if it could not be reached. */
const owedLegacy = new Map<string, () => Promise<boolean>>()

/** Nothing else may open the database again: a sealed document writes no copies. After ten
 *  tries, some seven minutes, it is left to the next opening, which deletes them as well. */
let tries = 0
function eraseLater(): void {
  if (owedTimer) return
  if (!owedLegacy.size && ![...owed.values()].some((ids) => ids.size)) { tries = 0; return }
  if (tries >= 10) return
  owedTimer = setTimeout(() => {
    owedTimer = null
    tries++
    void (async () => {
      const db = await openDb(true)
      if (db) for (const [store, ids] of owed) for (const docId of [...ids.keys()]) await erase(db, store, docId)
      // (one whose password was removed again is no longer anybody's to purge there)
      for (const [key, purge] of [...owedLegacy]) if (!isBodySealed() || await purge()) owedLegacy.delete(key)
      eraseLater()
    })()
  }, Math.max(pause, FIRST_PAUSE_MS))
}

/** The time of a copy written now: later than any deletion asked for before it. */
const timeOf = (store: string, docId: string): number => Math.max(Date.now(), (owed.get(store)!.get(docId)?.asked ?? 0) + 1)

/**
 * A recovery/version snapshot is CONTENT ONLY — `doc.collab` is dropped.
 *
 * Every autosave writes to IndexedDB, and Chrome gives every `file://` document
 * ONE shared origin, so an IndexedDB record is readable by any other local
 * document. `doc.collab` carries the live-room secrets — the read key, the owner
 * and writer private keys, the invite, the audience key — and content recovery
 * has no use for them: restore takes `collab` from the file that is actually
 * open, never from the snapshot (see the editor's restore path), so a snapshot
 * that keeps collab would only be a place for those secrets to leak. A deck that
 * was never saved has no file to re-read and re-mints its collab, as it does
 * today. `collab` is a top-level field, so omitting it here removes it whole.
 */
function contentOnly(doc: KernelDoc): string {
  const { collab: _collab, ...rest } = doc as KernelDoc & { collab?: unknown }
  return JSON.stringify(rest)
}

/**
 * Write the single latest recovery snapshot for this doc.
 *
 * Returns whether it ACTUALLY stored: the write is committed, not merely
 * accepted. `tx()` resolves null on every failure rather than throwing — no
 * IndexedDB at all, a blocked open, a failed transaction, a document too large
 * for the browser to keep — which is right for a best-effort backstop but means a caller
 * cannot assume success. That distinction is load-bearing now that the editor
 * tells the author their work is "backed up in this browser": Safari in private
 * browsing and some `file://` contexts have no usable IndexedDB, and on iOS
 * that is exactly where a shared deck tends to be opened. Claiming a backstop
 * that isn't there would be worse than saying nothing.
 */
/** Documents whose recovery copy the host refused (e.g. too large) in this page. */
const recoveryRefused = new Set<string>()
const recoveryOffListeners = new Set<(docId: string, reason: string) => void>()

/** Has crash recovery been switched off for this document in this page? True
 *  after the per-document store refused its recovery copy (too large, say). */
export function recoveryOff(docId: string): boolean {
  return recoveryRefused.has(docId)
}

/** Be told, once per document, that its crash recovery is off — so the app can
 *  say so instead of implying a backstop that isn't there. Returns unsubscribe. */
export function onRecoveryOff(fn: (docId: string, reason: string) => void): () => void {
  recoveryOffListeners.add(fn)
  return () => { recoveryOffListeners.delete(fn) }
}

/**
 * Why the last recovery copy of a document was not kept.
 *   too-large    the browser does not keep a value of this size
 *   no-room      the disk, or what the browser gives this origin, is full
 *   unavailable  no usable database just now, or not at all (private browsing)
 *   refused      a host with a store of its own declined it (onRecoveryOff)
 */
export type RecoveryFault = 'too-large' | 'no-room' | 'unavailable' | 'refused'
const faults = new Map<string, RecoveryFault>()
const faultListeners = new Set<(docId: string, fault: RecoveryFault | null) => void>()

/** The last answer for this document; null when its copy was kept, or none was tried. */
export const recoveryFault = (docId: string): RecoveryFault | null => faults.get(docId) ?? null

function fault(docId: string, now: RecoveryFault | null): void {
  if (now) faults.set(docId, now); else faults.delete(docId)
  for (const fn of faultListeners) { try { fn(docId, now) } catch { /* a listener's problem */ } }
}

/** What a failed write says. Chromium has no error of its own for a value it finds too large, only
 *  words; a text over the engine's own limit (about 512 MB) is a RangeError before any write. */
function faultOf(error: unknown): RecoveryFault {
  const { name = '', message = '' } = (error ?? {}) as { name?: string; message?: string }
  if (name === 'QuotaExceededError') return 'no-room'
  return name === 'RangeError' || name === 'DataCloneError' || /too large/i.test(message) ? 'too-large' : 'unavailable'
}

export interface RecoveryNotice {
  /** the document open now */
  docId: () => string
  /** say that there is no room for its copy; `kind` picks the words */
  show: (kind: 'too-large' | 'no-room') => void
  /** a later copy was kept, or another document is open: take it away */
  hide: () => void
}

/** Tell a person, quietly and once for each document and visit, that this browser does not keep
 *  a recovery copy of it. Returns unsubscribe. */
export function noticeRecovery(w: RecoveryNotice): () => void {
  const said = new Set<string>()
  let up: string | null = null
  const hear = (docId: string, now: RecoveryFault | null): void => {
    if (docId !== w.docId()) return
    if (up && up !== docId) { up = null; w.hide() } // it was about another document
    if (now === null) { up = null; w.hide(); return }
    if ((now !== 'too-large' && now !== 'no-room') || isBodySealed() || said.has(docId)) return
    said.add(docId)
    up = docId
    w.show(now)
  }
  faultListeners.add(hear)
  return () => { faultListeners.delete(hear) }
}

export async function putRecovery(doc: KernelDoc): Promise<boolean> {
  if (sealedRefusal()) return false
  let json: string
  try { json = contentOnly(doc) } catch (e) { fault(doc.docId, faultOf(e)); return false }
  let snap: Snapshot = { docId: doc.docId, at: timeOf(RECOVERY, doc.docId), title: doc.title, json }
  // Under a host with a per-document store (docstore.ts), the recovery copy
  // lives THERE — out of the storage origin every local file shares — and any
  // copy this origin still holds is removed. While that host is present the
  // copy NEVER falls back to this origin: a host that doesn't answer in time
  // may still be writing (the next autosave cycle writes again), and one that
  // refuses (too large) turns recovery off for the document, said once.
  const ds = docStore()
  if (ds) {
    if (recoveryRefused.has(doc.docId)) return false
    const out = await setJSON(ds, 'recovery', snap)
    if (out !== 'stored') fault(doc.docId, out === 'refused' ? 'refused' : 'unavailable')
    if (out === 'stored') {
      // (one here that could not be read is offered first)
      void (async () => { if (!unread.has(doc.docId) || await offerUnread(doc.docId, json)) await eraseAll(RECOVERY, doc.docId) })()
      fault(doc.docId, null)
      return true
    }
    if (out === 'refused') {
      recoveryRefused.add(doc.docId)
      const reason = 'the extension declined to keep a recovery copy of this document'
      console.info('[bento] crash recovery is off for this document:', reason)
      for (const fn of recoveryOffListeners) { try { fn(doc.docId, reason) } catch { /* a listener's problem */ } }
    }
    return false
  }
  let error: unknown
  // a password may be set while the database opens
  const may = () => !isBodySealed(), how = { may, why: (e: unknown) => { error = e ?? 'closed' } }
  const failed = (): false => { if (may()) fault(doc.docId, faultOf(error)); return false }
  if (unread.has(doc.docId)) {
    // Nobody could be offered the copy from before this page. It is not written over unseen: the app
    // offers it now, and every copy waits for that. An app that does not listen keeps it for the next
    // opening, and gets no new one.
    if (!await offerUnread(doc.docId, json, how)) return failed()
    try { json = contentOnly(doc) } catch (e) { error = e; return failed() } // as it is by now
    snap = { docId: doc.docId, at: timeOf(RECOVERY, doc.docId), title: doc.title, json }
  }
  if (await tx(RECOVERY, 'readwrite', (s) => s.put(snap), how) == null) return failed()
  fault(doc.docId, null)
  return true
}

/** Documents whose copy could not be read in this page, as the database did not open. */
const unread = new Set<string>()
/** … and what those documents were like when they were opened: the late offer is about that. */
const openedAs = new Map<string, string>()
const lateListeners = new Set<(snap: Snapshot, opened?: KernelDoc) => unknown>()
const offering = new Map<string, Promise<boolean>>()

/** One offer for a document, however many copies wait for it. */
function offerUnread(docId: string, json: string, how?: Parameters<typeof tx>[3]): Promise<boolean> {
  let offer = offering.get(docId)
  if (!offer) offering.set(docId, offer = offerOnce(docId, json, how).finally(() => offering.delete(docId)))
  return offer
}

/** Be handed the copy from an earlier visit, which could not be read when the document opened, as
 *  soon as it can be: offer it. A new copy takes its place in the store right after, so `snap` is
 *  the only one, unless `fn` returns false: that document is not open any more, and the old copy
 *  stays for its next opening. It comes in the middle of somebody's work: do not take the focus. Compare it with
 *  `opened`, the document as it was then (given to getRecovery, here without `collab`): the one on
 *  screen has been edited, so it is never the same, and its `modified` is from just now. */
export function onLateRecovery(fn: (snap: Snapshot, opened?: KernelDoc) => unknown): () => void {
  lateListeners.add(fn)
  return () => { lateListeners.delete(fn) }
}

const seen = (docId: string): void => { unread.delete(docId); openedAs.delete(docId) }

/** May the copy that nobody has seen be replaced now? */
async function offerOnce(docId: string, json: string, how?: Parameters<typeof tx>[3]): Promise<boolean> {
  const old = await tx<Snapshot>(RECOVERY, 'readonly', (s) => s.get(docId), how)
  if (old === null) return false
  if (old && old.json !== json) {
    if (!lateListeners.size) return false
    const was = openedAs.get(docId)
    let taken = false
    for (const fn of lateListeners) {
      try {
        const out = fn(old, was ? JSON.parse(was) : undefined)
        if (out === false) continue
        taken = true
        void Promise.resolve(out).catch(() => {})
      } catch { taken = true /* a listener's problem */ }
    }
    if (!taken) return false // another document is open by now: it is kept for the next opening
  }
  seen(docId)
  return true
}

/** The copy to offer. `doc`: the document, for an app that hears of a late one (onLateRecovery). */
export async function getRecovery(docId: string, doc?: KernelDoc): Promise<Snapshot | null> {
  if (sealedRefusal()) return null
  const ds = docStore()
  if (ds) {
    try {
      // the entry is per FILE, so check it is this document's before using it
      const held = await getJSON<Snapshot>(ds, 'recovery')
      if (held && held.docId === docId) return held
    } catch { /* host unavailable: fall back to this origin's store */ }
  }
  let snap = await tx<Snapshot>(RECOVERY, 'readonly', (s) => s.get(docId))
  if (snap === null && typeof indexedDB !== 'undefined') {
    if (doc && !openedAs.has(docId)) try { openedAs.set(docId, contentOnly(doc)) } catch { /* over the engine's limit */ }
    // It is asked for once, when the document opens: worth a second attempt.
    await new Promise((r) => setTimeout(r, Math.max(0, Math.min(notBefore - performance.now(), FIRST_PAUSE_MS)) + 20))
    if (sealedRefusal()) return null
    snap = await tx<Snapshot>(RECOVERY, 'readonly', (s) => s.get(docId))
  }
  if (snap === null) unread.add(docId)
  else if (!lateListeners.size) seen(docId) // (else it is still to be offered: others read it, too)
  if (!unread.has(docId)) openedAs.delete(docId)
  return snap ?? null
}

/** Does the recovery snapshot look OLDER than the file now open? A SIGNAL for
 *  the app's banner, never a reason to HIDE the offer (maintainer ruling,
 *  2026-10-15): the banner warns ("This recovered copy looks older than the
 *  file. Restore anyway?") and keeping the file is the default, but the snapshot
 *  is always offered. The two times come from different clocks — `snap.at` is
 *  this device's ms (`Date.now()`), `doc.modified` is whichever device last
 *  saved (an ISO string) — so a false "older" under skew must only soften copy,
 *  never suppress. Returns true ONLY when both times are known and the snapshot
 *  is the older; unknown either side → false (say nothing). */
export function recoveryLooksOlder(snap: Snapshot, doc: { modified?: string | number }): boolean {
  const ms = (t: string | number | undefined): number | undefined => {
    if (typeof t === 'number') return Number.isFinite(t) ? t : undefined
    if (typeof t === 'string') { const n = Date.parse(t); return Number.isNaN(n) ? undefined : n }
    return undefined
  }
  const s = ms(snap.at), m = ms(doc.modified)
  return s !== undefined && m !== undefined && s < m
}

/** Delete the recovery copy: after a save, or as the document is sealed now. `at`: only the one of
 *  that time, for somebody who discards the copy that was offered; a newer one stays. */
export async function clearRecovery(docId: string, at?: number): Promise<void> {
  const ds = docStore()
  if (ds) {
    try {
      const held = await getJSON<Snapshot>(ds, 'recovery')
      if (!held || (held.docId === docId && (at === undefined || held.at === at))) await ds.delete('recovery')
    } catch { /* host unavailable: nothing to clear there */ }
  }
  // a save makes up for the copy of this visit, not for one that nobody has seen
  if (at === undefined && unread.has(docId) && !isBodySealed()) return
  seen(docId)
  await eraseAll(RECOVERY, docId, at)
  if (isBodySealed()) await purgeLegacyOrOwe(docId, RECOVERY)
}

/** Delete every version-history snapshot for a docId. Used when a deck is
 *  encrypted: the plaintext snapshots written before encryption was enabled must
 *  not linger in IndexedDB (they'd defeat the encryption the user just turned on). */
export async function clearVersions(docId: string): Promise<void> {
  await eraseAll(VERSIONS, docId)
  if (isBodySealed()) await purgeLegacyOrOwe(docId, VERSIONS)
}

/**
 * The sealed purge reaches the LEGACY shared database too (security). Shells
 * shipped before the per-app scoping go on writing to 'bento-autosave' forever,
 * so a document's plaintext from before it was sealed can sit there long after
 * this app's own copy is gone, until pruneOld ages it out. While the body is
 * sealed, purging a document deletes its rows there as well: that document
 * only, by docId. Outside a seal, clearRecovery/clearVersions leave the legacy
 * database alone, as before.
 */
async function purgeLegacy(docId: string, store: typeof RECOVERY | typeof VERSIONS): Promise<boolean> {
  let ok = true
  let name: string
  try { name = dbName() } catch { return true }
  if (name === LEGACY_DB_NAME) return true // already purged above
  const legacy = await openExisting(LEGACY_DB_NAME, () => { ok = false })
  if (!legacy) return ok
  try {
    await new Promise<void>((resolve) => {
      try {
        const t = legacy.transaction(store, 'readwrite')
        t.oncomplete = () => resolve()
        t.onerror = t.onabort = () => { ok = false; resolve() }
        const os = t.objectStore(store)
        if (store === RECOVERY) os.delete(docId)
        else {
          const cur = os.index('docId').openCursor(IDBKeyRange.only(docId))
          cur.onsuccess = () => { const c = cur.result; if (c) { c.delete(); c.continue() } }
        }
      } catch { ok = false; resolve() }
    })
  } finally {
    legacy.close()
  }
  return ok
}

async function purgeLegacyOrOwe(docId: string, store: typeof RECOVERY | typeof VERSIONS): Promise<void> {
  if (typeof indexedDB === 'undefined' || await purgeLegacy(docId, store)) return
  owedLegacy.set(`${store} ${docId}`, () => purgeLegacy(docId, store))
  eraseLater()
}

export async function addVersion(doc: KernelDoc): Promise<void> {
  if (sealedRefusal()) return
  let snap: Snapshot
  try { snap = { docId: doc.docId, at: timeOf(VERSIONS, doc.docId), title: doc.title, json: contentOnly(doc) } } catch { return } // over the engine's limit
  await tx(VERSIONS, 'readwrite', (s) => s.add(snap), { may: () => !isBodySealed() })
  await pruneVersions(doc.docId)
}

/** Keep the newest MAX_VERSIONS of a document. */
async function pruneVersions(docId: string): Promise<void> {
  const doomed = (await versionsOf(docId)).slice(MAX_VERSIONS)
  await Promise.all(doomed.map((v) => tx(VERSIONS, 'readwrite', (s) => s.delete(v.id!))))
}

export async function listVersions(docId: string): Promise<Snapshot[]> {
  if (sealedRefusal()) return []
  return versionsOf(docId)
}

/** Every version snapshot for a docId, newest first, whatever the seal: for
 *  this module's own pruning and purging, never handed to an app. */
async function versionsOf(docId: string): Promise<Snapshot[]> {
  const db = await openDb()
  if (!db) return []
  return new Promise((resolve) => {
    let req: IDBRequest<IDBCursorWithValue | null>
    try {
      const t = db.transaction(VERSIONS, 'readonly')
      t.onabort = () => resolve([]) // no request event need come first (see run)
      req = t.objectStore(VERSIONS).index('docId').openCursor(IDBKeyRange.only(docId))
    } catch { resolve([]); return }
    const out: Snapshot[] = []
    req.onsuccess = () => {
      const cur = req.result
      if (cur) { out.push(cur.value as Snapshot); cur.continue() }
      else resolve(out.sort((a, b) => b.at - a.at)) // newest first
    }
    req.onerror = () => resolve([])
  })
}

/** Drop snapshots older than PRUNE_DAYS across all docs (housekeeping). */
export async function pruneOld(): Promise<void> {
  const cutoff = Date.now() - PRUNE_DAYS * 24 * 60 * 60 * 1000
  const db = await openDb()
  if (!db) return
  for (const store of [VERSIONS, RECOVERY]) {
    try {
      const t = db.transaction(store, 'readwrite')
      const req = t.objectStore(store).openCursor()
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) return
        if ((cur.value as Snapshot).at < cutoff) cur.delete()
        cur.continue()
      }
    } catch { /* best effort */ }
  }
}
