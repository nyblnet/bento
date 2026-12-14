// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/home in your browser: open, present and save (stages 1 and 2).
//
// A person picks or drops a .bento.html file. This page reads its bytes
// locally (they are never uploaded), checks the file's code against the signed
// release history (verify.ts), and runs that verified shell in a sandboxed
// frame on a separate site (frame.ts). The page itself runs no document code
// and never puts document markup in its own DOM: the file name and the
// verdict are the only things from a file it shows, as text.
//
// Saving (stage 2): the document's own ⌘S reaches the frame's
// showSaveFilePicker, which posts the file on the session port. This page
// never writes that html: it puts the document's data back into the bytes it
// verified for this open and judges the result again (writeback.ts). A file
// whose own release runs, opened through this browser's file picker, is
// written in place through the handle that picker gave, held in this page's
// memory for the open only. Every other save (no handle, a copy, a file shown
// read-only in the newest release) waits for the person to save it from this
// page, and until then a chip says the changes are only in this tab.
//
// Nothing is written to this browser's storage for a document: its store (the
// recovery copy and member key, kernel/src/docstoreport.ts) lives in this
// page's memory, per tab. The recovery copy outlives the open only in memory,
// keyed by the hash of the bytes it was taken against, so reopening the SAME
// bytes offers it (never matched by docId). The one thing this page remembers
// on disk is the kill switch's: the highest status seq seen and the builds
// seen withdrawn (offline.ts). The only network this page uses is the
// signed release channel: once per load, to ask whether this build has been
// withdrawn; once per load, for every app's signed history (the security
// floor: a release marked as having a known security problem never runs
// here); and when the person asks to see a file read-only in the newest
// release. A service worker keeps the library's own files, never a
// document, so a returning visit opens offline (offline.ts, sw.ts).

import { startOffline } from './offline.ts'
import { serveDocStore, entryKey, type StoreSession, type StoredRecord, type DocStoreName } from '../../../kernel/src/docstoreport.ts'
import { markOf, type History, type UnsafeMark } from '../../../kernel/src/gate1.ts'
import { Histories, judge, judgeWithRefresh, decodeExact, extractDoc, spliceDoc, newestShell, isNewest, KNOWN, APPS, MAX_BYTES, type Jwk, type PlanStep } from './verify.ts'
import { resplice, parseSave, hashOf, type Purpose } from './writeback.ts'

declare const __FRAME_URL__: string
declare const __RELEASE_BASE__: string
declare const __SIGNED_BASE__: string
/** The largest save taken, if a development build lowered it (0 = MAX_BYTES; never above it). */
declare const __SAVE_CAP__: number
declare const __RELEASE_KEY__: Jwk
declare const __HISTORIES__: string[]
/** An identity-port build (build.mjs --identity); when false everything below that reads it is gone from the bytes. */
declare const __IDENTITY_PORT__: boolean

const FRAME_URL = __FRAME_URL__
const RELEASE_BASE = __RELEASE_BASE__
const KEY = __RELEASE_KEY__

const net = (url: string, init?: RequestInit) => fetch(url, init)
const histories = new Histories(KEY, RELEASE_BASE, net)
const bundled = (async () => {
  for (const raw of __HISTORIES__) {
    const why = await histories.take(raw)
    if (why) console.warn('[bento/home] a bundled history was refused:', why)
  }
})()
/** The held history of an app (idport.ts reads the security floor from it). */
export const heldHistory = (appId: string): History | undefined => histories.get(appId)

/** A signed URL names bento.page's release channel; fetch it from the configured one (trust is in the pins). */
const resolveSigned = (url: string): string | null =>
  url.startsWith(__SIGNED_BASE__) && !url.slice(__SIGNED_BASE__.length).includes('..') ? RELEASE_BASE + url.slice(__SIGNED_BASE__.length) : null

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const show = (id: string, on: boolean) => { $(id).hidden = !on }
const say = (id: string, text: string) => { $(id).textContent = text }

/**
 * The kill switch answers before any file opens. When this build is withdrawn
 * (or the answer cannot be trusted) the page stops, with a fixed message.
 */
/** Whatever else runs in this page and must stop with it (bento/id: main-identity.ts). */
const stopHooks: (() => void)[] = []
/** Run `f` when this page stops: its build withdrawn, its status untrusted, here or in another tab. */
export const onStopped = (f: () => void) => { stopHooks.push(f) }

export const ready = startOffline({
  releaseBase: RELEASE_BASE, key: KEY,
  onStop: (why) => {
    for (const f of stopHooks) { try { f() } catch { /* one hook never keeps the page from stopping */ } }
    closeDocument()
    say('withdrawn-text', why === 'withdrawn'
      ? 'This version of bento/home has been withdrawn. It has stopped, and removed itself from this browser. Reload to get the current version. Your files were not changed.'
      : 'bento/home could not confirm that this version is still safe to use, so it has stopped, and removed itself from this browser. Reload to try again. Your files were not changed.')
    document.body.classList.add('stopped')
  },
})


/** A file name as shown: no control, bidi or invisible format characters (they can reorder what the person reads). */
export const shownName = (name: string): string =>
  name.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').slice(0, 200) || 'document'

/** A download name from a file name: no path, no control or bidi characters, ends in .html. */
export function safeName(name: string): string {
  let n = shownName(name).replace(/[/\\:]/g, '').trim().slice(-120) || 'document.bento.html'
  if (!/\.html?$/i.test(n)) n += '.html'
  return n
}

/** A file handle, as the File System Access API gives one (Chromium). Held in memory for one open, never stored. */
interface FileHandle { kind: 'file'; getFile(): Promise<File>; createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> }
/** What this tab knows about an entry across opens: memory only. */
interface Kept { entry: string; opened: string; dirty: boolean; exported: string[]; noRetain: boolean }
/** How a file was served: its release, whether a save may write the file, the handle. */
interface Serving { release: { appId: string; version: string }; writable: boolean; handle: FileHandle | null; kept: Kept }
/**
 * bento/id for one open (an identity-port build only: idport.ts). Given the
 * entry this page minted, the docId of the verified bytes and the name this page
 * shows, it answers the port the frame turns into `__bentoIdentity`, or null for
 * no identity in this open. Closed with the open, never reused.
 */
export type IdentityHook = (o: { entry: string; docId: string | null; name: string; frame: HTMLIFrameElement; release: { appId: string; version: string } }) => { port: MessagePort; close(): void } | null
let identityHook: IdentityHook | null = null
export const setIdentityHook = (h: IdentityHook) => { identityHook = h }

interface Session extends Serving {
  frame: HTMLIFrameElement; port: MessagePort | null; pong: number; onReady: (e: MessageEvent) => void; entry: string; store: StoreSession | null
  identity: { close(): void } | null
  /** the frame sent bento-frame-ready (so notReady does not fire while awaiting a fresh history) */
  frameReady: boolean
  /** the frame lets a relay through (a --live build) */
  liveFrame: boolean
  /** the frame said it took the handshake (its 'booting'): a frame that never does refused it */
  booted: boolean
  /** the live notice's poll (liveNotice): its timer, the newest question, the newest one answered */
  liveTimer: ReturnType<typeof setInterval> | null; liveAsked: number; liveHeard: number
  /** periodic floor recheck for an open in a live frame, and when it last ran */
  floorTimer: ReturnType<typeof setInterval> | null; floorCheckedAt: number
  served: string; name: string; lastN: number; busy: boolean; window: number; inWindow: number; drops: number
  /** The hash of what the handle's file holds as far as this open knows: the opened bytes, then each write. */
  onDisk: string
  held: { html: string; name: string; purpose: Purpose } | null
}
/** How long a frame has to answer a ping after a load. */
const PING_MS = 5000
/** How long the frame page has to say it is ready, once it has loaded (or at all). */
const READY_AFTER_LOAD_MS = 2000
const READY_MS = 20000
let session: Session | null = null

/**
 * The security floor (B5): this visit's ONE refresh of every app's signed
 * history, started as soon as the kill switch has answered, so a release
 * marked after this build was made is known before a file of it runs. An open
 * waits for it at most FLOOR_WAIT_MS, then judges against what is held (the
 * bundled histories are the floor offline). A mark it lands BEFORE the
 * document's code starts stops that open (openFile and serve check again). One
 * that lands after does not stop code already running, nor a relay it joined:
 * the page says so, its file is never written again, and its next save is held
 * as a copy, so the edits are not trapped. Such an open has no identity port to
 * close: a port is made only once this refresh, the visit's only one, has been
 * taken.
 */
const FLOOR_WAIT_MS = 4000
/** How long a live/encrypted open waits for a fresh history before failing closed. */
const LIVE_FLOOR_WAIT_MS = 10_000
/** How often an open in a live frame rechecks the release channel for a new unsafe mark. */
const FLOOR_RECHECK_MS = 15 * 60_000
/** Minimum gap between visibility-triggered floor rechecks for a live-frame open. */
const FLOOR_VIS_GAP_MS = 60_000
// Text several messages share, defined once (the library's byte budget)
const UNCHANGED = 'Your file was not changed.'
const NO_START = 'This document could not start'
const KEEP_IT = 'Use Save a copy to keep your changes.'
const CHECK_NET = 'Check your connection and try again.'
const wait = (p: Promise<unknown>, ms: number) => Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))])
const isPlainApp = (f: string | null) => APPS.some((a) => a.format === f)
/** "<app> <version>" of a release */
const named = (r: { appId: string; version: string }) => `${appName(r.appId)} ${r.version}`
/** A writable open's label: its release, and whether saves go to the file */
const labelOf = (r: { appId: string; version: string }, h: unknown) => `${named(r)}${h ? ' · saves to this file' : ''}`
/**
 * M1: a file whose own release is marked, open read-only in the newest (or,
 * encrypted, not shown at all). What "Update this file" needs: the ORIGINAL
 * verified file, the handle this open came with, and the newest shell.
 */
interface Marked { html: string; appId: string; name: string; handle: FileHandle | null; newest: { html: string; version: string }; opened: string }
let marked: Marked | null = null
/** The mark on a release in the history held NOW (not when it was judged), or null. */
const markNow = (r: { appId: string; version: string }): UnsafeMark | null => { const h = histories.get(r.appId); return h ? markOf(h, r.version) : null }
const nowMarked = (r: { appId: string; version: string }) => `${named(r)}, which this file uses, now ${KNOWN}, so this page no longer saves to your file. To keep your changes, save, then use Save a copy and open the copy here.`
const isLiveOpen = (s: Session) => s.liveFrame && s.writable
/** React to a release becoming marked while an open is running: close a live-frame open, warn otherwise. */
function onMarkedOpen(s: Session) {
  const m = markNow(s.release)
  if (m) isLiveOpen(s) ? fail(`${named(s.release)} now ${KNOWN} (${m.ref}), so it was closed. Open it again to update.`) : tellSave(nowMarked(s.release))
}
async function checkLiveFloor(s: Session) {
  if (session !== s || !s.port || !isLiveOpen(s)) return
  s.floorCheckedAt = Date.now()
  await histories.recheck(s.release.appId)
  if (session === s && s.port) onMarkedOpen(s)
}
const floor = (async () => {
  await bundled // the build's own histories first: the refresh is taken on top of them
  if (!(await ready)) return
  await histories.refresh()
  const s = session as Session | null // set by an open while this was in flight
  // with a port, its code has started; before that, serve's own check stops it
  if (s?.port && markNow(s.release)) onMarkedOpen(s)
})()

/**
 * The document's store, in this page's memory (per tab: ruling 947 gates any
 * persistent backend). Each open is an ENTRY minted here; nothing the document
 * sends names one. At close the member key goes; a recovery copy stays, for
 * this tab only, under the hash of the bytes it was taken against, so the SAME
 * bytes reopened get the same entry back (S.1a). It goes when a save writes the
 * file through its handle, when the person says they have saved it, or when
 * bytes they exported are opened again (D12). Counts are on the root element
 * for the rigs: requests served, refused and dropped.
 */
const mem = new Map<string, StoredRecord>()
const kept = new Map<string, Kept>()
const RECOVERY: DocStoreName = 'recovery'
const memory = {
  get: async (k: string) => mem.get(k),
  put: async (k: string, r: StoredRecord) => {
    mem.set(k, r)
    for (const e of kept.values()) if (k === entryKey(e.entry, RECOVERY)) { e.dirty = true; chip() }
  },
  delete: async (k: string) => { mem.delete(k) },
  dropEntry: (entry: string) => { for (const n of ['recovery', 'memberkey'] as const) mem.delete(entryKey(entry, n)); kept.delete(entry) },
}
/** How many entries a tab keeps past their open (the oldest goes first). */
const KEEP_ENTRIES = 16
/** The recovery copy is gone: the file holds the changes, or the person says so. */
const settle = (k: Kept) => { mem.delete(entryKey(k.entry, RECOVERY)); k.dirty = false; chip() }
const storeCount = { served: 0, refused: 0, dropped: 0 }
const onStoreEvent = (e: { kind: string }) => {
  if (e.kind === 'served' || e.kind === 'refused' || e.kind === 'dropped') storeCount[e.kind]++
  document.documentElement.setAttribute('data-bento-store', `${storeCount.served} ${storeCount.refused} ${storeCount.dropped}`)
}
const mintEntry = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

/**
 * The docId of a file this page verified, or null. Only a body in a known
 * PLAINTEXT app format has one: an allowlist of the apps' formats, never "not
 * bento/enc", because an encrypted envelope may carry any extra field
 * (the shell's envelope parser ignores them), a docId included, and an
 * encrypted document never gets a store here.
 */
function docIdOf(html: string): string | null {
  const d = extractDoc(html)
  if (!('text' in d) || !isPlainApp(d.format)) return null
  try {
    const id = (JSON.parse(d.text) as { docId?: unknown }).docId
    return typeof id === 'string' && id.length > 0 && id.length <= 200 ? id : null
  } catch { return null }
}

/** Close the open document. With `ask`, a document with changes only in this tab asks first; false = the person kept it open. */
function closeDocument(ask = false): boolean {
  if (!session) { marked = null; return true }
  if (ask && session.kept.dirty && !confirm('Your changes to this document are only in this tab. Close it anyway?')) return false
  removeEventListener('message', session.onReady)
  session.store?.close()
  if (__IDENTITY_PORT__) session.identity?.close()
  mem.delete(entryKey(session.entry, 'memberkey'))
  // a recovery copy outlives the open, in memory, unless the document became encrypted
  if (!mem.has(entryKey(session.entry, RECOVERY)) || session.kept.noRetain) memory.dropEntry(session.entry)
  while (kept.size > KEEP_ENTRIES) memory.dropEntry(kept.keys().next().value!)
  if (session.liveTimer !== null) clearInterval(session.liveTimer)
  if (session.floorTimer !== null) clearInterval(session.floorTimer)
  session.port?.close()
  session.frame.remove()
  session = null
  marked = null
  show('update', false)
  document.body.classList.remove('viewing')
  show('notice', false)
  show('live-notice', false)
  chip()
  return true
}

/**
 * Run a VERIFIED file in a new sandboxed frame. One frame per open, never
 * reused; the session is the MessagePort handed over at boot, not the frame's
 * WindowProxy. Window messages are listened to only until that handshake.
 */
function serve(html: string, plan: PlanStep[], name: string, label: string, opts: { download: boolean; liveText: string | null; identity: boolean; liveRisk?: boolean; bytes?: ArrayBuffer } & Serving) {
  closeDocument()
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-modals')
  frame.setAttribute('allow', 'fullscreen; clipboard-write')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.title = shownName(name)
  frame.className = 'doc'
  const { release, writable, handle, kept: k } = opts
  const s: Session = { frame, port: null, pong: 0, onReady: () => {}, entry: k.entry, store: null, identity: null, frameReady: false, liveFrame: false, booted: false, liveTimer: null, liveAsked: 0, liveHeard: 0, floorTimer: null, floorCheckedAt: Date.now(), release, writable, handle, kept: k,
    served: html, name, lastN: 0, busy: false, window: 0, inWindow: 0, drops: 0, held: null, onDisk: k.opened }
  document.documentElement.setAttribute('data-bento-save-drops', '0')
  s.onReady = async (ev: MessageEvent) => {
    if (session !== s || ev.source !== frame.contentWindow || ev.origin !== 'null') return
    // The frame refused to boot because something ran in it before its own
    // script and planted a network declaration it cannot replace (frame.ts).
    // That is this browser, not the connection.
    if (ev.data && ev.data.kind === 'bento-frame-refused' && ev.data.why === 'declaration') {
      removeEventListener('message', s.onReady)
      fail(`${NO_START}: something in this browser, such as an extension, changed the page that runs it before it could start, so it was stopped. ${UNCHANGED}`)
      return
    }
    if (!ev.data || ev.data.kind !== 'bento-frame-ready') return
    removeEventListener('message', s.onReady) // one handshake per frame, ever
    s.frameReady = true
    s.liveFrame = ev.data.liveFrame === true
    if (isLiveOpen(s) && opts.liveRisk && !histories.fresh(release.appId)) {
      // Live (or encrypted) documents in a live frame wait for a fresh release
      // history before starting, and fail closed if the channel cannot be reached.
      say('status', 'Checking…')
      await wait(floor, LIVE_FLOOR_WAIT_MS)
      if (session === s && !histories.fresh(release.appId)) await wait(histories.recheck(release.appId), LIVE_FLOOR_WAIT_MS)
      say('status', '')
      if (session !== s) return
      const m = markNow(release)
      if (m) return void openMarked(html, opts.bytes!, name, handle, { ...release, ref: m.ref })
      if (!histories.fresh(release.appId)) return fail(`${NO_START}: could not check the release list for ${named(release)}. ${CHECK_NET} ${UNCHANGED}`)
    }
    // the security floor, last: a mark that landed while the frame page loaded. Nothing has run yet, so nothing does
    if (markNow(release)) return fail(`This file was not opened: ${named(release)}, which it uses, ${KNOWN}. Open it again. ${UNCHANGED}`)
    // the frame says whether it lets a relay through (before any document runs in it)
    liveNotice(s, opts.liveText, s.liveFrame)
    const { port1, port2 } = new MessageChannel()
    s.port = port1
    port1.onmessage = (e) => fromFrame(s, e.data)
    // the store: its own channel, bound to this open's entry and the docId of the verified bytes
    const sc = new MessageChannel()
    s.store = serveDocStore(sc.port1, { entry: s.entry, docId: docIdOf(html), backend: memory, onEvent: onStoreEvent })
    // bento/id, in an identity-port build only: its own channel, bound like the store's, the third port
    // ...and only for an open openFile judged eligible: writable, above the security floor, its history fresh this visit
    const id = __IDENTITY_PORT__ && identityHook && opts.identity && histories.fresh(release.appId) ? identityHook({ entry: s.entry, docId: docIdOf(html), name: shownName(name), frame, release }) : null
    s.identity = id
    if (isLiveOpen(s)) s.floorTimer = setInterval(() => void checkLiveFloor(s), FLOOR_RECHECK_MS)
    frame.contentWindow!.postMessage({ kind: 'bento-serve', html, plan, name }, '*', id ? [port2, sc.port2, id.port] : [port2, sc.port2])
  }
  addEventListener('message', s.onReady)
  // After the handshake, every load of the frame is either the document being
  // written (the realm that holds the port answers a ping) or the frame
  // navigating somewhere else (nothing answers): then it is no longer the
  // document served, and it is closed. Load counts differ by engine; a ping
  // over the port does not.
  let ping = 0
  // Before the handshake, a frame page that never says it is ready did not
  // load (offline: the frame site is not this page's to cache) or refused.
  const notReady = () => {
    if (session !== s || s.frameReady) return
    fail(navigator.onLine
      ? `${NO_START}: the page that runs it did not answer. ${CHECK_NET}`
      : `You are offline. Opening a document here needs a connection for now: the page that runs it could not be reached. ${UNCHANGED}`)
  }
  setTimeout(notReady, READY_MS)
  frame.addEventListener('load', () => {
    if (session !== s) return
    if (!s.port) { if (!s.frameReady) setTimeout(notReady, READY_AFTER_LOAD_MS); return }
    const n = ++ping
    s.port.postMessage({ kind: 'ping', n })
    setTimeout(() => {
      // pings are numbered upward, so a later answer also answers this one
      if (session !== s || s.pong >= n) return
      // a frame that never took the handshake did not leave anything: an older frame page refuses a
      // third port (an identity-port library served with a frame site not yet updated)
      if (__IDENTITY_PORT__ && s.identity && !s.booted) fail(`${NO_START}: the page that runs documents is a different version from this one. Reload this page; if it keeps happening, wait a little and try again. ${UNCHANGED}`)
      else fail('The document tried to leave its sandbox, so it was closed.')
    }, PING_MS)
  })
  frame.src = FRAME_URL
  session = s
  say('doc-name', shownName(name))
  say('doc-label', label)
  const dl = $<HTMLButtonElement>('download')
  dl.hidden = !opts.download
  dl.onclick = opts.download ? () => download(html, name) : null
  $('stage').appendChild(frame)
  document.body.classList.add('viewing')
  chip()
}

/** What the frame may say on its port. Anything else is ignored. */
function fromFrame(s: Session, d: unknown) {
  if (session !== s || !d || typeof d !== 'object') return
  const kind = (d as { kind?: unknown }).kind
  if (kind === 'pong') {
    const n = (d as { n?: unknown }).n
    if (typeof n === 'number' && n > s.pong) s.pong = n
  } else if (kind === 'live') {
    onLive(s, d)
  } else if (kind === 'save') {
    void onSave(s, d)
  } else if (kind === 'booting') {
    s.booted = true
  } else if (kind === 'boot-failed') {
    tellSave(`${NO_START}.`)
  }
}

/** Saves a document may send in a window, and how many refused before it is closed. */
const SAVE_WINDOW_MS = 10_000
const SAVES_PER_WINDOW = 8
const MAX_SAVE_DROPS = 16
const reply = (s: Session, n: number, why?: string) => s.port?.postMessage(why === undefined ? { kind: 'saved', n, ok: true } : { kind: 'saved', n, ok: false, why })
function tellSave(text: string) { say('notice', text); show('notice', true) }

const CHANGED = 'Your file changed on disk since it was opened here, so it was not '
/** The hash of what a handle's file holds now, or null if it can't be read. */
const diskHash = (h: FileHandle) => h.getFile().then((f) => f.arrayBuffer()).then(hashOf, () => null)
/** Write a handle's file. Answers the failure's name, or null. */
async function writeTo(h: FileHandle, html: string): Promise<string | null> {
  try {
    const w = await h.createWritable()
    await w.write(new Blob([html], { type: 'text/html' }))
    await w.close()
    return null
  } catch (e) { return String((e as Error)?.name ?? e) }
}

/**
 * A save from the document. Only on this open's session port (fromFrame), one
 * at a time, within a rate. The file written is never the posted html: it is
 * the served bytes with the posted data put back, judged again (writeback.ts).
 * In place only through this open's handle, and only for a file whose own
 * release runs; anything else is held for the person to save from this page.
 */
async function onSave(s: Session, d: unknown) {
  const now = Date.now()
  if (now - s.window >= SAVE_WINDOW_MS) { s.window = now; s.inWindow = 0 }
  const m = parseSave(d, s.lastN, __SAVE_CAP__ > 0 ? Math.min(__SAVE_CAP__, MAX_BYTES) : MAX_BYTES)
  const drop = () => {
    // for the rigs: how many saves this open refused unanswered (a count, never content)
    document.documentElement.setAttribute('data-bento-save-drops', String(s.drops + 1))
    if (++s.drops >= MAX_SAVE_DROPS) fail('The document sent saves this page does not accept, so it was closed.')
  }
  // not the frame's shape, or a second save while one is in flight (the frame never sends one): no answer
  if (!m || s.busy) return drop()
  s.lastN = m.n
  if (++s.inWindow > SAVES_PER_WINDOW) {
    reply(s, m.n, 'too many saves')
    tellSave('Saves are arriving faster than this page writes them. Wait a moment, then save again.')
    return drop()
  }
  s.busy = true
  /** Keep a save in this tab, for the person to save from this page. */
  const hold = (html: string) => {
    s.held = { html, name: m.name || s.name, purpose: m.purpose }
    if (m.purpose === 'bento-doc') s.kept.dirty = true
    chip()
  }
  try {
    const r = await resplice(s.served, m.html, histories.list(), s.release)
    if (session !== s) return
    if ('refuse' in r) {
      reply(s, m.n, 'not saved')
      // marked since it opened: never the file, but the changes are held, so they can leave as a copy (which
      // opens here by the floor's rules). Only the document's own save: a copy made to share stays refused
      if (r.unsafe && m.purpose === 'bento-doc') {
        if (r.unsafe.encrypted) { s.kept.noRetain = true; settle(s.kept) }
        hold(r.unsafe.html)
      }
      if (r.unsafe) return isLiveOpen(s) ? onMarkedOpen(s) : tellSave(`This save was not written: ${nowMarked(s.release)}`)
      return tellSave(`This save was not written: it could not be checked (${r.refuse}). Your file is unchanged.`)
    }
    // the document became encrypted: no plaintext copy of it stays in this tab (ruling 947, condition 4)
    if (r.encrypted) { s.kept.noRetain = true; settle(s.kept) }
    if (m.purpose === 'bento-doc' && s.writable && s.handle) {
      // never over a file something else changed since this open read or wrote it
      const now = await diskHash(s.handle)
      if (session !== s) return
      if (now !== s.onDisk) {
        hold(r.html)
        reply(s, m.n)
        return tellSave(`${CHANGED}written over. ${KEEP_IT}`)
      }
      const bad = await writeTo(s.handle, r.html)
      if (bad) {
        hold(r.html)
        reply(s, m.n)
        return tellSave(`Your file could not be written (${bad}). ${KEEP_IT}`)
      }
      s.held = null
      s.onDisk = await hashOf(r.html)
      settle(s.kept)
      return reply(s, m.n)
    }
    hold(r.html)
    if (!s.writable) tellSave('This file opened read-only in a newer release, so it is never changed. Your changes can be kept only as a new file.')
    reply(s, m.n)
  } finally { s.busy = false }
}

/** The save chip and the buttons beside it, from the open's state and the entries kept in this tab. */
function chip() {
  const s = session
  // for the rigs: how many recovery copies this tab holds (a count, never content)
  document.documentElement.setAttribute('data-bento-recovery', String([...kept.values()].filter((k) => mem.has(entryKey(k.entry, RECOVERY))).length))
  show('unsaved', !!s && s.kept.dirty)
  show('saved-it', !!s && s.kept.dirty)
  const b = $<HTMLButtonElement>('save-copy')
  b.hidden = !s?.held
  b.textContent = !s?.writable ? 'Save as a new file' : s.held?.purpose === 'bento-doc' ? 'Save a copy' : 'Save the copy'
  const away = [...kept.values()].filter((k) => k.dirty && k !== s?.kept).length
  say('away', away ? `${away === 1 ? 'A document' : `${away} documents`} you opened here ${away === 1 ? 'has' : 'have'} changes only in this tab. Open the same file again to get them back.` : '')
  show('away', away > 0)
}

/** Save what the document last sent, as a file the person chooses. The chip stays until the file is opened again or they say so. */
async function saveHeld() {
  const s = session
  if (!s?.held) return
  const { html, name } = s.held
  download(html, name)
  s.kept.exported.push(await hashOf(html))
}

/** Download the bytes that verified, exactly. Only for a file whose own code verified. */
function download(html: string, name: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  const a = document.createElement('a')
  a.href = url
  a.download = safeName(name)
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function fail(text: string) {
  closeDocument()
  say('problem', text)
  show('problem-box', true)
  show('readonly', false)
}

/**
 * THE LIVE NOTICE. A document that carries a live session is shown as it was
 * last saved, and this page says so, unless the document is CONNECTED here.
 * Which release joins is not a version this page knows. It asks the document,
 * over this open's own port, every LIVE_POLL_MS, and the frame answers whether
 * the document says its relay connection is open.
 *
 * The answer comes from the document's realm, so it is untrusted: it only
 * shows or hides this line, and decides nothing else. The line hides only for
 * the boolean true, answering this open's newest question. No answer by the
 * next question, or any other answer, and it is back.
 *
 * Nothing is asked unless the frame lets a relay through (a --live build;
 * production frames let none) and the open is writable. An AUDIENCE copy is
 * never asked: the relay refuses one by opening its socket and closing it, so
 * for that copy an open socket is not an accepted join. (A copy joins as one
 * by its invite's role, so both roles are read.) For any other copy the relay
 * checks any credentials it presents before the socket can open. Open means
 * the relay accepted the connection, not that the room has caught up or that
 * an edit has been saved.
 */
function collabOf(docText: string | null): { role?: unknown; invite?: { role?: unknown } | null } | null {
  if (docText === null) return null
  try {
    const c = (JSON.parse(docText) as { collab?: unknown }).collab
    return c && typeof c === 'object' && (c as { on?: unknown }).on !== false ? c as { role?: unknown; invite?: { role?: unknown } | null } : null
  } catch { return null }
}
const LIVE_POLL_MS = 2000
function liveNotice(s: Session, docText: string | null, liveFrame: boolean) {
  const c = collabOf(docText)
  if (!c) return
  show('live-notice', true)
  if (!liveFrame || !s.writable || c.role === 'audience' || c.invite?.role === 'audience') return
  const ask = () => {
    if (s.liveHeard !== s.liveAsked) show('live-notice', true)
    s.port?.postMessage({ kind: 'live?', n: ++s.liveAsked })
  }
  s.liveTimer = setInterval(ask, LIVE_POLL_MS)
}

/** The frame's answer to the newest `live?` (see liveNotice): it moves the notice, nothing else. */
function onLive(s: Session, d: { n?: unknown; live?: unknown }) {
  if (s.liveTimer === null || d.n !== s.liveAsked) return
  s.liveHeard = s.liveAsked
  show('live-notice', d.live !== true)
}

/**
 * A read-only open runs a document in a release that is not its own (the
 * newest), and must never join the live session: its credentials would let it
 * write there, from code the file did not choose. The
 * session is removed from the document it is given; nothing else changes, and
 * the shell, finding none, mints dormant ones that never connect.
 */
function withoutSession(text: string): string {
  let d: Record<string, unknown>
  try { d = JSON.parse(text) } catch { return text }
  if (!d || typeof d !== 'object' || Array.isArray(d) || !('collab' in d)) return text
  delete d.collab
  // the data block's own escaping (kernel save.ts): no '<' in the JSON
  return JSON.stringify(d).replace(/</g, '\\' + 'u003c')
}

/** Does a document carry an active live session, or an encrypted envelope that may hide one? */
const liveRiskOf = (html: string): boolean => {
  const d = extractDoc(html)
  return 'text' in d && (!isPlainApp(d.format) || !!collabOf(d.text))
}

/** The document text of a file's data block, or null. */
const docTextOf = (html: string): string | null => { const d = extractDoc(html); return 'text' in d ? d.text : null }
const appName = (appId: string) => APPS.find((a) => a.appId === appId)?.name ?? appId

/**
 * The entry for bytes being opened. Bytes someone exported from this tab and
 * now opened again settle that entry (D12); the SAME bytes as an entry's open
 * that still holds a recovery copy get that entry back (S.1a). Never by docId.
 */
async function entryFor(bytes: ArrayBuffer): Promise<Kept> {
  const opened = await hashOf(bytes)
  for (const k of [...kept.values()]) {
    if (!k.exported.includes(opened)) continue
    settle(k)
    memory.dropEntry(k.entry)
  }
  const again = [...kept.values()].find((k) => k.opened === opened && mem.has(entryKey(k.entry, RECOVERY)))
  if (again) return again
  const k: Kept = { entry: mintEntry(), opened, dirty: false, exported: [], noRetain: false }
  kept.set(k.entry, k)
  return k
}

async function openFile(file: File, handle: FileHandle | null = null) {
  if (!closeDocument(true)) return // a new file replaces the open one, before anything else happens
  show('problem-box', false)
  if (file.size > MAX_BYTES) return fail('This file is too large to open here.')
  say('status', 'Checking…')
  if (!(await ready)) return // withdrawn: the page has stopped
  const bytes = await file.arrayBuffer()
  const html = decodeExact(bytes)
  if (html === null) { say('status', ''); return fail('This is not a Bento document (it is not UTF-8 text).') }
  await bundled
  await wait(floor, FLOOR_WAIT_MS)
  const v = await judgeWithRefresh(html, histories)
  say('status', '')
  let mark = v.verdict === 'genuine' ? v.unsafe : null
  const k = v.verdict === 'genuine' && mark === null ? await entryFor(bytes) : null
  // The floor again, as held NOW, with no await between this and serve: a mark
  // may have landed while the file was judged or its entry was found.
  if (v.verdict === 'genuine') {
    const release = { appId: v.appId, version: v.release.version }
    mark = markNow(release)
    // the security floor (M1): a marked release's own code never runs
    if (mark !== null) return openMarked(html, bytes, file.name, handle, { ...release, ref: mark.ref })
    if (k) {
      serve(html, v.plan, file.name, labelOf(release, handle),
        // bento/id only where this visit's refresh reached the channel for the app (checked at handshake too)
        { download: true, liveText: docTextOf(html), release, writable: true, handle, kept: k, identity: true, liveRisk: liveRiskOf(html), bytes })
      return
    }
  }
  // Unverifiable: its code never runs. Offer the document read-only in the
  // newest signed release of its app, on request.
  fail(`This file's code is not a Bento release this page can verify, so it will not run here (${v.verdict === 'unknown' ? v.reason : ''}).`)
  const doc = extractDoc(html)
  const app = 'text' in doc ? APPS.find((a) => a.format === doc.format) : undefined
  if (!app || !('text' in doc)) return
  const btn = offer(`Show it read-only in the newest ${app.name}`, async () => {
    btn.disabled = true
    const shell = await fetchNewest(app.appId)
    btn.disabled = false
    if ('refuse' in shell) return fail(`The newest release could not be verified, so nothing was opened (${shell.refuse}).`)
    if (!(await readOnlyIn(shell, doc.text, app.appId, file.name, bytes))) return fail('The document could not be placed in the newest release.')
    show('problem-box', false)
  })
}

/** The problem box's one button: its text and what it does. */
function offer(text: string, onclick: () => void) {
  const b = $<HTMLButtonElement>('readonly')
  b.textContent = text
  b.onclick = onclick
  show('readonly', true)
  return b
}

/**
 * Show a document read-only in the newest release: its live session removed,
 * no identity, no handle, ever; a save is kept only as a new file, in that
 * release. False, with nothing opened, if the result isn't that app's, or is marked.
 */
async function readOnlyIn(newest: { html: string; version: string }, docText: string, appId: string, name: string, bytes: ArrayBuffer): Promise<boolean> {
  const spliced = spliceDoc(newest.html, withoutSession(docText))
  const v = spliced === null ? null : await judge(spliced, histories.list())
  if (!spliced || !v || v.verdict !== 'genuine' || v.appId !== appId || v.unsafe !== null) return false
  serve(spliced, v.plan, name, `Read-only in ${appName(appId)} ${newest.version}`,
    { download: false, liveText: docText, release: { appId, version: v.release.version }, writable: false, handle: null, kept: await entryFor(bytes), identity: false })
  return true
}

/**
 * M1 (the security floor): a genuine file whose release is MARKED. Its code
 * never runs. The person asked to open it, and it is ours, so with no button
 * to press its document opens read-only in the newest release (newestShell
 * refuses anything older, or marked), its live session removed, no handle, no
 * identity. "Update this file" is the only way to edit it.
 *
 * Only a body in the app's own PLAINTEXT format is shown (an allowlist, like
 * docIdOf's): an encrypted one holds its live session inside the ciphertext,
 * where it can't be removed, so the newest release would get the room and its
 * keys once unlocked. Nothing runs for it; the page offers only the update.
 */
/** The newest signed release of an app, verified (newestShell), with the status line while it is fetched. */
async function fetchNewest(appId: string) {
  say('status', 'Fetching the newest signed release…')
  const n = await newestShell(appId, histories, KEY, RELEASE_BASE, net, resolveSigned)
  say('status', '')
  return n
}

async function openMarked(html: string, bytes: ArrayBuffer, name: string, handle: FileHandle | null, m: { appId: string; version: string; ref: string }) {
  const saved = `This file was saved by ${named(m)}, which ${KNOWN} (${m.ref})`
  const stop = (why: string) => fail(`${saved}, and ${why}, so it was not opened. ${UNCHANGED}`)
  const doc = extractDoc(html)
  if (!('text' in doc)) return stop('it holds no document')
  const newest = await fetchNewest(m.appId)
  const refused = () => stop('the newer release could not be fetched')
  if ('refuse' in newest) return refused()
  const update: Marked = { html, appId: m.appId, name, handle, newest, opened: await hashOf(bytes) }
  if (!APPS.some((a) => a.appId === m.appId && a.format === doc.format)) {
    fail(`${saved}. Its document is encrypted or of another kind, so it can't be shown read-only here. Update this file to ${newest.version} to open it.`)
    marked = update
    return void offer('Update this file', () => void updateFile())
  }
  if (!(await readOnlyIn(newest, doc.text, m.appId, name, bytes))) return refused()
  marked = update
  tellSave(`${saved}. It is open read-only in ${newest.version}. Update this file to edit it.`)
  show('update', true)
}

/**
 * "Update this file" (M1): the ORIGINAL file's data put into the newest shell
 * by the write-back's own rules (writeback.ts): the document text exactly (its
 * live session included), every carried data block (language packs), and the
 * title, or the app's generic one for an encrypted body. Its first-page preview
 * is dropped, as every save here drops it. The result is judged: it must be
 * that release, unmarked, and still the newest held. Then it is written: in
 * place through the open's handle (the person asked, on this click; never over
 * a file that changed since it was read), else downloaded as a new file. Then
 * it opens as any genuine file of the newest release does.
 */
async function updateFile() {
  const m = marked
  if (!m) return
  // an encrypted file has no open document: its message stays beside its button
  const told = (text: string) => session ? tellSave(text) : say('problem', text)
  if (session?.kept.dirty && !confirm('The update drops your changes in this read-only view. To keep them, choose Cancel, then Save as a new file. Update anyway?')) return
  const r = await resplice(m.newest.html, m.html, histories.list(), { appId: m.appId, version: m.newest.version })
  if (marked !== m) return // closed, or another file opened, meanwhile
  // resplice judged it: that release, unmarked. And that release must still be the newest held
  if ('refuse' in r || !isNewest(histories, m.appId, m.newest.version)) return told('This file could not be updated to the newest release. It was not changed.')
  if (m.handle) {
    const now = await diskHash(m.handle)
    if (marked !== m) return
    if (now !== m.opened) return told(`${CHANGED}updated. Open it again to update it.`)
    const bad = await writeTo(m.handle, r.html)
    if (bad) return told(`Your file could not be updated (${bad}). It was not changed.`)
  } else download(r.html, m.name)
  if (marked !== m) return
  if (session) settle(session.kept)
  const bytes = new TextEncoder().encode(r.html).buffer as ArrayBuffer
  const k = await entryFor(bytes)
  if (marked !== m) return
  show('problem-box', false)
  const release = { appId: m.appId, version: m.newest.version }
  serve(r.html, r.plan, m.name, labelOf(release, m.handle),
    { download: true, liveText: r.docText, release, writable: true, handle: m.handle, kept: k, identity: true, liveRisk: liveRiskOf(r.html), bytes })
}

function pick() {
  const input = $<HTMLInputElement>('file')
  const f = input.files?.[0]
  input.value = ''
  if (f) void openFile(f)
}

$('file').addEventListener('change', pick)
// Where this browser has a file picker that gives a handle (Chromium), opening
// through it is what lets ⌘S write the file in place. The handle stays in this
// page's memory for that open only.
$('file').addEventListener('click', (e) => {
  const picker = (window as unknown as { showOpenFilePicker?: (o: unknown) => Promise<FileHandle[]> }).showOpenFilePicker
  if (typeof picker !== 'function') return
  e.preventDefault()
  picker({ id: 'bento-home-open', types: [{ description: 'Bento document', accept: { 'text/html': ['.html', '.htm'] } }] })
    .then(async ([h]) => openFile(await h.getFile(), h), () => { /* cancelled */ })
})
$('close').addEventListener('click', () => closeDocument(true))
$('save-copy').addEventListener('click', () => void saveHeld())
$('update').addEventListener('click', () => void updateFile())
$('saved-it').addEventListener('click', () => { if (session) settle(session.kept) })
addEventListener('beforeunload', (e) => { if ([...kept.values()].some((k) => k.dirty)) e.preventDefault() })
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && session && isLiveOpen(session) && Date.now() - session.floorCheckedAt >= FLOOR_VIS_GAP_MS) void checkLiveFloor(session)
})
$('reload').addEventListener('click', () => location.reload())
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging') })
addEventListener('dragleave', () => document.body.classList.remove('dragging'))
addEventListener('drop', (e) => {
  e.preventDefault()
  document.body.classList.remove('dragging')
  const f = e.dataTransfer?.files?.[0]
  if (f) void openFile(f)
})
