// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/home in your browser: the TRUSTED script of the frame page.
//
// The frame page is served from its own site, never the library's, with a
// header CSP whose `sandbox` directive makes it an opaque origin whoever loads
// it, `frame-ancestors` naming only the library, `worker-src 'none'`, and a
// script policy of this script's hash plus blob:. The library sends it a file
// whose code it has verified against the signed release history, with the plan
// of that file's executable elements, and TWO MessagePorts: the session (the
// library pings over it; only this script holds it) and the document's store
// (kernel/src/docstoreport.ts), which the document takes once through
// `window.__bentoDocStore.take()`. This script turns
// exactly those elements into blob: scripts and writes the document in. Any
// inline script the plan did not name stays inline and the CSP refuses it.
//
// It refuses to boot anywhere else: if this document is not opaque (the header
// was lost), if it is the top-level page, or if the message did not come from
// the library's origin through its parent.
//
// THE REALM IS SHARED with the document once it is written, so every built-in
// used after that is captured here first (the extension's sandbox.js does the
// same, for the reason its header gives). The port lives only in these closures.
//
// The store port is the document's only storage: the library answers it per
// open, bound to the docId of the file it verified, and checks every message
// (the document owns this realm, so nothing here can). A shell that predates
// the port never reads `__bentoDocStore` and keeps stage 1's behaviour. There
// is no identity and no file handle. Saving (stage 2): every release saves
// through showSaveFilePicker (kernel/src/save.ts), so the one below hands back
// a handle whose writable, on close(), posts {kind:'save', n, purpose, name,
// html} on the session port and settles on the library's answer. The purpose
// is the picker id the kernel passes (bento-doc is ⌘S; anything unknown is a
// copy, never the open file). The library never writes that html: it re-splices
// the document's DATA into the bytes it verified (writeback.ts). There is no
// getFile, so the kernel takes no disk stamp. Every other path the shell has
// to write a file is a download, and the frame has no allow-downloads:
// downloads go through the library only.
//
// bento/id (an identity-port build only: build.mjs, never production until the
// security floor exists). The library may send a THIRD port, the document's
// identity session (kernel/src/identityport.ts). This script, and only when that
// port came, defines `window.__bentoIdentity` BEFORE the document is written: a
// data property, non-writable and non-configurable, a frozen object whose
// methods are closures over the port and the built-ins captured above (never
// `this`), the shape kernel/src/identity.ts identityAgent() captures. The
// document never sees the port. Everything is decided on the library's end
// (consent, purposes, limits); this side only numbers requests and hands back
// answers. Exactly 2 ports or exactly 3: anything else is refused.

declare const __LIBRARY_ORIGIN__: string
declare const __IDENTITY_PORT__: boolean
declare const __HOST_RELAY__: string | null

(() => {
  'use strict'
  const FnCall = Function.prototype.call
  const FnBind = Function.prototype.bind
  const uncurry = <T extends (...a: any[]) => any>(f: T) => FnBind.call(FnCall, f) as (self: any, ...a: any[]) => any
  const gp = Object.getOwnPropertyDescriptor
  const defineProperty = Object.defineProperty
  const freeze = Object.freeze
  const isArray = Array.isArray
  const promiseResolve = Promise.resolve.bind(Promise)
  const PromiseCtor = Promise
  const then = uncurry(Promise.prototype.then)
  const blobText = uncurry(Blob.prototype.text)
  const portPost = uncurry(MessagePort.prototype.postMessage)
  const portStart = uncurry(MessagePort.prototype.start)
  const listen = uncurry(EventTarget.prototype.addEventListener)
  const unlisten = uncurry(EventTarget.prototype.removeEventListener)
  const evData = uncurry(gp(MessageEvent.prototype, 'data')!.get!)
  const evSource = uncurry(gp(MessageEvent.prototype, 'source')!.get!)
  const evOrigin = uncurry(gp(MessageEvent.prototype, 'origin')!.get!)
  const evPorts = uncurry(gp(MessageEvent.prototype, 'ports')!.get!)
  const docOpen = uncurry(Document.prototype.open)
  const docWrite = uncurry(Document.prototype.write)
  const docClose = uncurry(Document.prototype.close)
  const BlobCtor = Blob
  const createURL = URL.createObjectURL
  const strSlice = uncurry(String.prototype.slice)
  const DOMExceptionCtor = DOMException
  const win = window
  const doc = document
  const PARENT = window.parent
  const LIBRARY = __LIBRARY_ORIGIN__

  // data-bento-frame says what this script decided, for the rigs: 'refused'
  // or 'waiting' (for the library's handshake). The document replaces it.
  const mark = (state: string) => doc.documentElement.setAttribute('data-bento-frame', state)
  const refuse = (why: string) => {
    mark('refused')
    const p = doc.createElement('p')
    p.textContent = 'This page only runs inside bento/home. ' + why
    doc.body.appendChild(p)
  }
  // The host's network declaration (kernel/src/net.ts hostRelay), installed
  // FIRST, in every build, before any document can run in this realm: frozen,
  // non-writable, non-configurable, so it survives document.open (which keeps
  // the Window and its own properties) and no document can plant or replace
  // one. `relay` is the one relay this frame's CSP lets through in a --live
  // build, and null in every other build (so a plain frame cannot be talked
  // into one). It only lets the kernel stop suppressing its own relay socket
  // and blob fetch; the frame header's connect-src stays the bound.
  // Something that ran in this realm before this script (nothing a host
  // serves, so a hostile extension or embedder) may have planted one: a
  // non-configurable one cannot be replaced, so refuse rather than boot under
  // a declaration this host did not make. A configurable one is overwritten.
  const planted = gp(win, '__bentoHostNet')
  if (planted && !planted.configurable) {
    refuse('(network declaration taken)')
    // say why, so the library does not blame the connection (no data, only the kind)
    if (window.parent !== window) window.parent.postMessage(freeze({ kind: 'bento-frame-refused', why: 'declaration' }), LIBRARY)
    return
  }
  defineProperty(win, '__bentoHostNet', { value: freeze({ v: 1, relay: __HOST_RELAY__ }), writable: false, configurable: false, enumerable: false })

  // Opaque or nothing: a lost header must not leave document code running on
  // the frame site's real origin, which every library user shares.
  if (win.origin !== 'null') { refuse('(not sandboxed)'); return }
  // Opaque is not enough: the library's sandbox ATTRIBUTE makes this frame
  // opaque even when the header was lost (a host redirect or a rewritten
  // path), and then no script policy stands between a document's markup and
  // script. The header's policy refuses Function(); if it runs, there is none.
  try { Function('')(); refuse('(no script policy)'); return } catch { /* a policy is in force */ }
  if (PARENT === win) { refuse('(not framed)'); return }

  let done = false
  let port: MessagePort | null = null
  const tell = (kind: string, reason?: string) => { if (port) portPost(port, reason === undefined ? { kind } : { kind, reason: strSlice(String(reason), 0, 200) }) }

  // one save in flight: its number and how to settle it
  let n = 0
  let waiting: { n: number; ok: (v?: unknown) => void; no: (e: unknown) => void } | null = null
  const showSaveFilePicker = (o?: { id?: unknown; suggestedName?: unknown }) => {
    let purpose = 'bento-copy', name = ''
    try {
      const id = o && o.id
      if (id === 'bento-doc' || id === 'bento-share' || id === 'bento-backup') purpose = id
      if (o && typeof o.suggestedName === 'string') name = strSlice(o.suggestedName, 0, 255)
    } catch { /* a getter that throws: a copy, unnamed */ }
    return promiseResolve(freeze({ kind: 'file', name, createWritable: () => {
      let html = '', chain: Promise<unknown> = promiseResolve()
      return promiseResolve(freeze({
        write: (d: unknown) => (chain = then(chain, () => then(typeof d === 'string' ? promiseResolve(d) : blobText(d), (t: string) => { html += t }))),
        close: () => then(chain, () => new PromiseCtor((ok, no) => {
          if (!port || waiting) return no(new DOMExceptionCtor('Another save is in progress', 'InvalidStateError'))
          waiting = { n: ++n, ok, no }
          portPost(port, { kind: 'save', n, purpose, name, html })
        })),
      }))
    } }))
  }

  const onHandshake = (ev: MessageEvent) => {
    if (done) return
    if (evSource(ev) !== PARENT || evOrigin(ev) !== LIBRARY) return
    const d = evData(ev)
    const ports = evPorts(ev)
    if (!d || d.kind !== 'bento-serve' || typeof d.html !== 'string' || !isArray(d.plan) || !ports || !(ports.length === 2 || (__IDENTITY_PORT__ && ports.length === 3))) return
    done = true
    unlisten(win, 'message', onHandshake)
    port = ports[0]
    // the library pings after every load of this frame: only this realm, which
    // holds the port, can answer, so a frame that navigated away goes silent
    listen(port, 'message', (e: MessageEvent) => {
      const m = evData(e)
      if (m && m.kind === 'ping' && typeof m.n === 'number') portPost(port!, { kind: 'pong', n: m.n })
      // the live notice's question (library.ts): is the document connected to its
      // relay? Its own status, read afresh; anything but 'open', or no answer, is no
      if (m && m.kind === 'live?' && typeof m.n === 'number') {
        let live = false
        try { live = (win as unknown as { bento: { sync: { online(): unknown } } }).bento.sync.online() === 'open' } catch { /* it does not say */ }
        portPost(port!, { kind: 'live', n: m.n, live })
      }
      if (m && m.kind === 'saved' && waiting && m.n === waiting.n) {
        const w = waiting
        waiting = null
        if (m.ok === true) w.ok()
        else w.no(new DOMExceptionCtor(strSlice(String(m.why), 0, 200), 'AbortError'))
      }
    })
    portStart(port)

    // The splice by the plan's offsets: each planned element, and only those,
    // becomes a blob: script. The plan and the bytes must line up exactly.
    const html: string = d.html
    let out = ''
    let at = 0
    for (let i = 0; i < d.plan.length; i++) {
      const p = d.plan[i]
      const ok = p && typeof p.text === 'string' && Number.isInteger(p.tagStart) && Number.isInteger(p.start) && Number.isInteger(p.end) &&
        p.tagStart >= at && p.start > p.tagStart && p.start + p.text.length < p.end && p.end <= html.length &&
        strSlice(html, p.start, p.start + p.text.length) === p.text
      if (!ok) { tell('boot-failed', 'plan'); return }
      const url = createURL(new BlobCtor([p.text], { type: 'text/javascript' }))
      out += strSlice(html, at, p.tagStart) + '<script' + (p.module ? ' type="module"' : '') + ' src="' + url + '"></' + 'script>'
      at = p.end
    }
    out += strSlice(html, at)

    defineProperty(win, 'showSaveFilePicker', { value: showSaveFilePicker, writable: false, configurable: false, enumerable: false })
    let store: MessagePort | null = ports[1]
    defineProperty(win, '__bentoDocStore', { value: freeze({ v: 1, take: () => { const p = store; store = null; return p } }), writable: false, configurable: false, enumerable: false })
    if (__IDENTITY_PORT__ && ports.length === 3) {
      // Before the document is written, so these built-ins are still the realm's own.
      const idp: MessagePort = ports[2]
      const objectCreate = Object.create
      // The identity client: request ids only go up, each answer settles the one
      // request with its id. The pending table has no prototype, so nothing the
      // document does to Object.prototype reaches it.
      let nextId = 0
      const pending: Record<number, (v: unknown) => void> = objectCreate(null)
      listen(idp, 'message', (e: MessageEvent) => {
        const m = evData(e)
        if (!m || typeof m !== 'object' || m.t !== 'bento-id' || m.v !== 1 || typeof m.id !== 'number') return
        const settle = pending[m.id]
        if (!settle) return
        delete pending[m.id]
        settle(m)
      })
      portStart(idp)
      const ask = (req: Record<string, unknown>, pick: (m: Record<string, unknown>) => unknown, fallback: unknown) =>
        new PromiseCtor((ok) => {
          const id = ++nextId
          pending[id] = (m) => ok(pick(m as Record<string, unknown>))
          // an object literal: its keys are own data properties, whatever the document set on Object.prototype
          try { portPost(idp, { t: 'bento-id', v: 1, id, ...req }) } catch { delete pending[id]; ok(fallback) }
        })
      const UNAVAILABLE = freeze({ ok: false, reason: 'unavailable' })
      const whoami = () => ask({ op: 'whoami' }, (m) => m.identity ?? null, null)
      const sign = (purpose: unknown, payload: unknown) =>
        ask({ op: 'sign', purpose: String(purpose), payload: String(payload) }, (m) => m.result ?? UNAVAILABLE, UNAVAILABLE)
      const resolve = (q: unknown) => {
        let pub: unknown, proof: unknown
        try { pub = (q as { pub?: unknown })?.pub; proof = (q as { proof?: unknown })?.proof } catch { return promiseResolve(null) }
        // by address: phase 2, never asked here
        if (typeof pub !== 'string') return promiseResolve(null)
        return ask(proof === undefined ? { op: 'resolve', pub } : { op: 'resolve', pub, proof }, (m) => m.identity ?? null, null)
      }
      defineProperty(win, '__bentoIdentity', { value: freeze({ contract: 1, whoami, sign, resolve }), writable: false, configurable: false, enumerable: false })
    }
    tell('booting')
    docOpen(doc)
    docWrite(doc, out)
    docClose(doc)
  }
  listen(win, 'message', onHandshake)
  mark('waiting')
  // whether this frame lets a relay through (its own declaration, read back:
  // no second literal, so a live and a plain frame still differ in one place).
  // The library only uses it to decide whether to ask if a live document is live here.
  PARENT.postMessage(freeze({ kind: 'bento-frame-ready', liveFrame: gp(win, '__bentoHostNet')!.value.relay !== null }), LIBRARY)
})()
