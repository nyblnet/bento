// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The ONE place this app touches the network.
//
// WHY THIS EXISTS. Offline mode used to be a boolean that five call sites
// remembered to consult, and the ones that forgot were invisible from the
// inside: the switch looked sound in the docs AND in the code — an agent
// asked to audit it reported "secure" twice — and only watching real traffic
// showed otherwise. Reported 2026-08-09 (GHSA-5c3x-xqp6-g94r), reproduced on
// 802804b. With the switch ON:
//
//   - a manual "Check for updates" still called home (the gate sat on the
//     AUTO-check call site; checkForUpdates() itself fetched unconditionally)
//   - "Manage languages…" still downloaded packs.json and a 73KB pack
//   - a deck's remote <video src> still loaded — 4 requests, and NOT a fetch
//     at all, so no fetch-shaped gate could ever have caught it
//   - in-flight requests kept running (nothing in the codebase could abort:
//     there was no AbortController anywhere)
//   - a second tab's open socket kept carrying edits, because the toggle
//     disconnected only its own tab's session and nothing watched `storage`
//   - and with site data blocked, the checkbox showed ENABLED while the
//     preference never persisted, so the switch silently did nothing
//
// So the switch stops being a thing to remember. Every request goes through
// netFetch/netWebSocket, and `scripts/test-offline.ts` FAILS THE BUILD if any
// file outside this one calls `fetch(` or `new WebSocket` directly. That is
// the property worth having: not "the call sites are right today" but "a new
// call site cannot be wrong". Suggested by the reporter, and it is the right
// shape — an agent, or a person, can check a rule like that mechanically.
//
// What offline does NOT block, deliberately: BroadcastChannel. Same-machine
// tab sync is not networking, and nothing leaves the computer.

import { lsGet, lsSet } from './storage.ts'

/** Thrown by netFetch/netWebSocket when the offline switch is on. */
export class OfflineError extends Error {
  constructor(what = 'the network') {
    super(`Offline mode is on — refusing to reach ${what}.`)
    this.name = 'OfflineError'
  }
}

/** Thrown by netFetch/netWebSocket inside an embedded view (see sandboxed). */
export class SandboxedError extends Error {
  constructor(what = 'the network') {
    super(`This file is open inside an embedded view — not reaching ${what}.`)
    this.name = 'SandboxedError'
  }
}

/**
 * Is this document an EMBEDDED VIEW — the way Microsoft Teams / SharePoint
 * open an attachment: a sandboxed frame without allow-same-origin, whose
 * policy blocks every connection and whose preview pane treats a reported
 * violation as fatal? ALL THREE signs are required, because each alone is
 * something else:
 *
 *   · framed (`self !== top`; a cross-origin top throws on the read and
 *     counts as framed) — a Teams pane is always a frame: the B2 diagnostic
 *     panel, opened in Teams by the maintainer, printed `framed` alongside
 *     origin 'null' and the storage SecurityError;
 *   · an opaque DOCUMENT origin (`self.origin === 'null'`; `location.origin`
 *     is the URL's origin, a different thing — measured in Chromium 152, a
 *     sandboxed frame loaded by src reports its http origin there while
 *     self.origin is 'null'; the B2 panel in Teams printed location.origin
 *     'null', so that pane loads the file as srcdoc or a data: URL, where
 *     both agree) — BUT so are documents nobody embedded: Chromium 152
 *     reports self.origin 'null' for a top-level file:// deck (location
 *     origin 'file://'), and so do a data: URL, a WebView loaded from a
 *     string with no base URL, and a top-level response under CSP `sandbox`.
 *     On the origin alone those users would have lost updates and collab;
 *   · a storage read throwing SecurityError — BUT a normal tab with site
 *     data blocked throws there too, top-level, with a real origin (the
 *     offline-mode notes above treat that as survivable, and it is).
 *
 * A Teams pane is framed AND opaque AND storage-less; nothing else that
 * opens a deck is all three. Decided once; a frame's sandboxing does not
 * change while it lives. Inside one, no launch update check,
 * no language-pack listing, no relay socket. Remote media in the document
 * is loaded by the browser from a src attribute and is not ours to gate.
 */
let sandboxFlag: boolean | null = null
export const sandboxed = (): boolean => {
  if (sandboxFlag !== null) return sandboxFlag
  let framed = false
  try { framed = typeof self !== 'undefined' && typeof top !== 'undefined' && self !== top } catch { framed = true }
  let opaque = false
  try {
    const o = typeof self !== 'undefined' && typeof (self as { origin?: unknown }).origin === 'string' ? (self as { origin: string }).origin : location.origin
    opaque = o === 'null'
  } catch { opaque = false }
  let storageThrows = false
  try { void globalThis.localStorage } catch (e) { storageThrows = !!e && (e as { name?: string }).name === 'SecurityError' }
  sandboxFlag = framed && opaque && storageThrows
  return sandboxFlag
}

/**
 * THE HOST-FRAME RELAY EXCEPTION. bento/home in a browser runs a document in
 * a frame that is all three signs above (framed, opaque, storage-less), so
 * sandboxed() keeps it off the network, and a document with a live session
 * could not join it there the way the same file does from file://. A host
 * that bounds the frame's network itself (its frame CSP names exactly one
 * relay origin) says so by installing a DECLARATION before the document runs:
 *
 *   Object.defineProperty(window, '__bentoHostNet',
 *     { value: Object.freeze({ v: 1, relay: 'wss://sync.example' | null }) })
 *
 * (non-writable, non-configurable, non-enumerable). What it buys is narrow:
 * sandboxed() does not change, so update checks, language packs and every
 * other request stay refused; only a call that asks for it ({ relay: true },
 * made by the relay socket in sync/online.ts and the relay blob fetch in
 * sync/blobs.ts) to exactly the declared origin (wss:, or https: for blobs)
 * passes, and only once the app has opted in (allowHostRelay). The frame's
 * CSP stays the bound: the declaration only stops the kernel suppressing
 * itself. In a Teams-style pane nobody declares anything, so nothing changes.
 *
 * What makes a declaration honoured: an OWN data property of the global,
 * non-writable and non-configurable (a document's markup can only clobber a
 * NAMED property, which is never own; a sloppy `window.x = …` is writable),
 * holding a frozen plain object with exactly the keys `v` (1) and `relay`
 * (null, or an exact wss: origin; ws: only to a loopback host, for a local
 * relay). Anything else, and any read that throws, is no declaration. It is
 * read ONCE, when this module is evaluated, which is before any of the
 * document's content renders: a declaration that appears later is ignored.
 */
const HOST_NET = '__bentoHostNet'
const LOOPBACK = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\])$/
function readHostRelay(): string | null {
  try {
    const d = Object.getOwnPropertyDescriptor(globalThis, HOST_NET)
    if (!d || !('value' in d) || d.writable || d.configurable) return null
    const v: unknown = d.value
    if (!v || typeof v !== 'object' || !Object.isFrozen(v)) return null
    const proto = Object.getPrototypeOf(v)
    if (proto !== Object.prototype && proto !== null) return null
    const keys = Reflect.ownKeys(v)
    if (keys.length !== 2 || !keys.includes('v') || !keys.includes('relay')) return null
    // through descriptors, so no getter of a forged object ever runs
    const vd = Object.getOwnPropertyDescriptor(v, 'v')
    const rd = Object.getOwnPropertyDescriptor(v, 'relay')
    if (!vd || !('value' in vd) || vd.value !== 1 || !rd || !('value' in rd)) return null
    const r: unknown = rd.value
    if (typeof r !== 'string') return null
    const u = new URL(r)
    if (u.protocol !== 'wss:' && !(u.protocol === 'ws:' && LOOPBACK.test(u.hostname))) return null
    if (u.username || u.password || `${u.protocol}//${u.host}` !== r) return null
    if (!/^[a-z0-9.\-[\]:]+$/.test(u.host)) return null
    return r
  } catch {
    return null
  }
}
const declaredRelay: string | null = readHostRelay()
let hostRelayJoins = false

/** The relay origin this document's host declared (see above), or null. */
export const hostRelay = (): string | null => declaredRelay

/**
 * The app opts in to joining through a host's declared relay. Until an app
 * calls this, a declaration changes nothing at all.
 */
export function allowHostRelay(): void { hostRelayJoins = true }

/**
 * Can a live session on this relay be reached from here? Anywhere but in an
 * embedded view: yes. There only the relay its host declared can be, so a
 * session on any other one would close at once and read "Connecting…" for good.
 * `room` is the document's room address; without one, its relay's.
 */
export function relayReachable(room: string | undefined): boolean {
  if (!sandboxed()) return true
  try {
    const u = new URL(room ?? '')
    return declaredRelay !== null && `${u.protocol}//${u.host}` === declaredRelay
  } catch {
    return false
  }
}

/** How a request asks for the host-frame relay exception. */
export interface NetHow { relay?: boolean }

/** May this sandboxed document make THIS relay request? Socket: the declared
 *  origin itself. Fetch: its http(s) twin (the relay's blob store). */
function hostRelayPermits(url: string, kind: 'ws' | 'http', how: NetHow): boolean {
  if (how.relay !== true || !hostRelayJoins || declaredRelay === null) return false
  try {
    const u = new URL(url)
    const want = kind === 'ws' ? declaredRelay : declaredRelay.replace(/^ws(s?):/, 'http$1:')
    return `${u.protocol}//${u.host}` === want && !u.username && !u.password
  } catch {
    return false
  }
}

/**
 * Is this document's localStorage / IndexedDB SHARED with other local documents?
 *
 * Chrome gives every `file://` page ONE origin, so one deck's localStorage and
 * IndexedDB are readable and writable by any other local `.bento.html` the user
 * opens. An opaque origin (`self.origin === 'null'`) is untrusted the same way.
 * A real web origin (https, or http on localhost) has isolated per-origin
 * storage and is trusted.
 *
 * Boot-read DEV OVERRIDES (the release-manifest URL, the sync host, the pack
 * host) must NOT be honoured from shared storage: a malicious local deck could
 * plant one and steer the next deck the user opens to a hostile server. Read
 * them only when this returns false. Distinct from `sandboxed()` — a plain
 * file:// deck is not sandboxed (not framed) but its storage IS shared.
 * Fail safe: if the origin cannot be determined, treat storage as shared.
 */
export const sharedStorageOrigin = (): boolean => {
  try {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return true
    const o = typeof self !== 'undefined' && typeof (self as { origin?: unknown }).origin === 'string'
      ? (self as { origin: string }).origin
      : (typeof location !== 'undefined' ? location.origin : 'null')
    return o === 'null'
  } catch {
    return true
  }
}

/**
 * Set for THIS session once anyone flips the switch, so the guarantee holds
 * even where the preference cannot be stored. Storage-blocked contexts are
 * not an edge case here — they are private windows and locked-down browsers,
 * i.e. exactly the people most likely to want this switch on.
 */
let sessionOffline: boolean | null = null

/**
 * Offline mode: a hard, viewer-side switch that blocks EVERY network touch —
 * update checks, language packs, collaboration and remote media alike. The
 * guarantee it buys: with the switch on, nothing about you or a document ever
 * leaves this computer.
 */
export const offlineEnabled = (): boolean =>
  sessionOffline ?? lsGet('bento-offline') === 'on'

/**
 * Set the switch. Returns whether it actually PERSISTED — false where site
 * data is blocked or storage is full.
 *
 * The caller must not ignore this. It used to swallow the failure, so with
 * storage unavailable the checkbox showed "on" over a switch that was off:
 * measured — checkbox enabled, preference `off`, request went out anyway.
 * A privacy switch that lies is worse than one that is missing, because the
 * whole reason to touch it is to stop doing something.
 */
export const setOffline = (on: boolean): boolean => {
  sessionOffline = on
  const stuck = lsSet('bento-offline', on ? 'on' : 'off')
  startNetGuard()
  switched(on)
  return stuck
}

// ——— live connections, so "go offline" can mean NOW rather than "next time"

const inFlight = new Set<AbortController>()
const sockets = new Set<WebSocket>()

/**
 * Cut everything already running. Called when the switch goes on — in THIS
 * tab by setOffline, and in every OTHER tab by the `storage` listener below,
 * which is the half that was missing: `bento-offline` is shared across tabs,
 * so a second tab already believed it was offline while its socket kept
 * carrying edits both ways.
 */
export function enforceOffline(): void {
  for (const ac of [...inFlight]) {
    try { ac.abort(new OfflineError()) } catch { /* already settled */ }
  }
  inFlight.clear()
  for (const ws of [...sockets]) {
    try { ws.close(1000, 'offline mode') } catch { /* already closing */ }
  }
  sockets.clear()
}

const switchListeners = new Set<(offline: boolean) => void>()
/** Told when the switch is turned, in this tab or another one: a connection hangs up
 *  and says so at once, and comes back when it is off again. Returns the unsubscribe. */
export function onOfflineSwitch(fn: (offline: boolean) => void): () => void {
  startNetGuard()
  switchListeners.add(fn)
  return () => { switchListeners.delete(fn) }
}

function switched(on: boolean): void {
  if (on) enforceOffline()
  for (const fn of [...switchListeners]) try { fn(on) } catch (err) { console.error('[bento-net]', err) }
}

let guarding = false
/**
 * Watch the switch in other tabs. `storage` fires only in the tabs that did
 * NOT make the change, which is exactly the set that needs telling.
 *
 * Started by the first request or socket of the page (netFetch, netWebSocket), also one
 * that offline mode refuses, but not one that an embedded view may not make, so
 * that no app can forget it: while only slides called it, a live tab of any other app
 * stayed connected, and sent what was typed under the words "offline mode is on".
 */
export function startNetGuard(): void {
  if (guarding || typeof addEventListener !== 'function') return
  guarding = true
  addEventListener('storage', (e) => {
    if (e.key !== 'bento-offline') return
    // Mirror the other tab's decision into this one, or a session flag set
    // here would outrank it and keep letting requests out.
    sessionOffline = e.newValue === 'on'
    switched(sessionOffline)
  })
}

// ——— the primitives

/** fetch(), refused when offline and abortable the moment the switch flips.
 *  `how.relay` asks for the host-frame relay exception (relay blobs only). */
export async function netFetch(input: string | URL, init: RequestInit = {}, how: NetHow = {}): Promise<Response> {
  if (sandboxed()) {
    if (!hostRelayPermits(String(input), 'http', how)) throw new SandboxedError(String(input))
    // Let through by the host's declaration: never follow a redirect. The frame's
    // CSP refuses a hop off the relay anyway (measured); this does not lean on it.
    init = { ...init, redirect: 'error' }
  }
  startNetGuard()
  if (offlineEnabled()) throw new OfflineError(String(input))
  const ac = new AbortController(), theirs = init.signal
  inFlight.add(ac)
  // Honour a caller's own signal as well as ours.
  const passOn = () => ac.abort(theirs!.reason)
  if (theirs?.aborted) passOn()
  else theirs?.addEventListener('abort', passOn, { once: true })
  const done = () => { inFlight.delete(ac); theirs?.removeEventListener('abort', passOn) }
  try {
    return untilRead(await fetch(input, { ...init, signal: ac.signal }), done)
  } catch (err) {
    done()
    throw err
  }
}

const unread = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry<() => void>((done) => done()) : null

/**
 * fetch() answers when the headers are there; the body may be minutes of download. So a
 * request stays one the switch can cut until its body has been read or given up, and
 * reading it then fails with OfflineError. The response is the browser's own (its url,
 * type and redirected flag are read by callers); only its readers are watched. One that
 * nobody reads is let go with the response.
 */
function untilRead(res: Response, done: () => void): Response {
  if (!res?.body) { done(); return res }
  const token = {}
  unread?.register(res, done, token)
  // from the first read on, the reader says when it is over, not the response object
  const reading = () => { unread?.unregister(token) }
  for (const how of ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text'] as const) {
    const read = (res as unknown as Record<string, unknown>)[how]
    if (typeof read !== 'function') continue
    Object.defineProperty(res, how, { configurable: true, value: () => { reading(); return (read.call(res) as Promise<unknown>).finally(done) } })
  }
  const body = res.body, getReader = body.getReader?.bind(body) as ((o?: unknown) => ReadableStreamDefaultReader) | undefined
  if (getReader) Object.defineProperty(body, 'getReader', { configurable: true, value: (o?: unknown) => {
    const reader = getReader(o), release = reader.releaseLock?.bind(reader)
    reading()
    // released, the body can be read on by another reader: that is not the end of it
    let released = false
    if (release) Object.defineProperty(reader, 'releaseLock', { configurable: true, value: () => { released = true; release() } })
    reader.closed.then(done, () => { if (!released) done() })
    return reader
  } })
  if (typeof body.cancel === 'function') {
    const cancel = body.cancel.bind(body)
    Object.defineProperty(body, 'cancel', { configurable: true, value: (why?: unknown) => { reading(); return cancel(why).finally(done) } })
  }
  return res
}

/** new WebSocket(), refused when offline and closed the moment the switch flips.
 *  `how.relay` asks for the host-frame relay exception (the relay socket only). */
export function netWebSocket(url: string, how: NetHow = {}): WebSocket {
  if (sandboxed() && !hostRelayPermits(url, 'ws', how)) throw new SandboxedError(url)
  startNetGuard()
  if (offlineEnabled()) throw new OfflineError(url)
  const ws = new WebSocket(url)
  sockets.add(ws)
  ws.addEventListener('close', () => sockets.delete(ws), { once: true })
  return ws
}

// ——— the part no fetch wrapper can see

/**
 * Does this `src` reach the network when a browser loads it?
 *
 * Media and images are loaded by the BROWSER from a `src` attribute, not by
 * us from a fetch — which is why a remote <video> sailed through a switch
 * that gated every fetch in the app. The renderer asks this before it emits
 * one.
 *
 * `data:`, `blob:` and `asset:` are carried inside the file. Anything that
 * resolves to http(s) is a request leaving the machine — including a
 * same-origin relative path, because a deck opened from a web server still
 * reaches that server for it, and "nothing leaves this computer" has to mean
 * what it says.
 */
export function isRemoteUrl(src: string): boolean {
  const s = (src ?? '').trim()
  if (!s) return false
  if (/^(data|blob|asset|file):/i.test(s)) return false
  // Protocol-relative names a HOST whatever the page's scheme is. Judged
  // before resolution, so the answer does not depend on whether the deck was
  // opened from a web server or from a file:// path — a privacy switch that
  // changes its mind based on that is not one you can reason about.
  if (s.startsWith('//')) return true
  try {
    const base = typeof document !== 'undefined' ? document.baseURI : undefined
    return /^https?:$/i.test(new URL(s, base).protocol)
  } catch {
    return false // unparseable is not a URL a browser will reach either
  }
}

/** A `src` the renderer must not emit right now. */
export const remoteSrcBlocked = (src: string): boolean => offlineEnabled() && isRemoteUrl(src)
