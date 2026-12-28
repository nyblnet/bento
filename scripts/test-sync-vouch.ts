#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE CLIENT HALF OF READ-ONLY — a real OnlineTransport, driven through a fake
// socket, in both transports that speak to the relay.
//
//   slides/node_modules/.bin/esbuild scripts/test-sync-vouch.ts --bundle --platform=node --format=esm \
//     --outfile="$TMPDIR/test-sync-vouch.mjs" && node "$TMPDIR/test-sync-vouch.mjs"
//
// Bundled, not run directly: kernel/src/sync/online.ts uses constructor
// parameter properties, which node's strip-only loader rejects — the reason
// dash's twin avoids that syntax, and the reason no rig had ever driven the
// kernel transport before this one. Same pattern as test-sanitize.ts.
//
// WHAT THIS PROVES, and why it exists as its own rig. The relay stamps a
// fanned-out frame with exactly what it verified (scripts/test-relay-auth.ts
// proves that half). But every copy of a file holds the room key, so a
// read-only copy can encrypt a well-formed op batch and the blind relay — which
// cannot tell that ciphertext from a presence beat's — fans it out unstamped.
// The ONLY thing between that frame and every live editor applying it is the
// client's `vouched()` check. Before this rig, setting `vouched` to
// `return true` left every rig in the tree green: the relay rig cannot see a
// client decision, and the session rigs never drive the online transport.
// Security found that by mutation, which is the correct way to find it, and
// this file is the answer: each check below must go red under that mutation.
//
// The same check lives in TWO transports — kernel/src/sync/online.ts and
// dash's deliberate twin — so this drives both, with the same frames.

import { webcrypto } from 'node:crypto'
import { execFileSync } from 'node:child_process'

// ——— SANDBOXED EMBED: the transport must not reconnect-flap (own process) ———
// A sandboxed embed (Teams/SharePoint preview) refuses every socket at the net
// chokepoint (kernel/src/net.ts sandboxed()). connect() must treat that
// SandboxedError as TERMINAL — no retry — exactly as drop() treats close codes
// 4001/1008. net.ts memoises the sandboxed() decision ONCE per process, so this
// case cannot share a process with the connect-normally cases below: the rig
// RE-SPAWNS ITSELF under sandboxed globals and reports what the transport did.
if (process.env.BENTO_SYNC_SANDBOXED === '1') {
  const g = globalThis as unknown as Record<string, unknown>
  g.self = globalThis; g.top = {}                          // self !== top → framed
  g.location = { origin: 'null' }                          // opaque origin
  Object.defineProperty(globalThis, 'localStorage', {      // a storage read throws
    configurable: true,
    get() { const e = new Error('blocked') as Error & { name: string }; e.name = 'SecurityError'; throw e },
  })
  let built = 0
  g.WebSocket = class { constructor() { built++ } close() {} addEventListener() {} removeEventListener() {} send() {} }
  const { OnlineTransport } = await import('../kernel/src/sync/online.ts')
  const raw = webcrypto.getRandomValues(new Uint8Array(32))
  const kb = Buffer.from(raw).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  let connecting = 0
  const tr = new OnlineTransport(
    'wss://relay.test/d/rSANDBOXSANDBOXSANDBOXSANDBOXSANDBOXSANDBO', kb, 'doc-sbx',
    () => {},
    { onSnap() {}, getSnapshot: () => ({ doc: { docId: 'doc-sbx' }, state: { v: 2 } as never }), onOpen() {}, onReady: () => false },
    undefined,
  )
  ;(tr as unknown as { onStatus: (s: string) => void }).onStatus = (s) => { if (s === 'connecting') connecting++ }
  await new Promise((r) => setTimeout(r, 2600))  // past the 800ms + 1440ms backoff steps
  console.log(JSON.stringify({ connecting, built }))
  process.exit(0)  // a buggy retry timer would otherwise keep this child alive
}

// --- the world the transport expects ---------------------------------------
// A WebSocket constructor the kernel's net chokepoint will `new`. Each instance
// records what the client sent and lets the rig deliver frames as the relay.
type Listener = (ev: unknown) => void
class FakeSocket {
  static last: FakeSocket | null = null
  /** every socket made, in order (the pacing rows count reconnects) */
  static all: FakeSocket[] = []
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readyState = 0
  sent: string[] = []
  private ls = new Map<string, Listener[]>()
  onopen: Listener | null = null
  onmessage: Listener | null = null
  onclose: Listener | null = null
  onerror: Listener | null = null
  url: string
  constructor(url: string) { this.url = url; FakeSocket.last = this; FakeSocket.all.push(this) }
  addEventListener(t: string, fn: Listener) { this.ls.set(t, [...(this.ls.get(t) ?? []), fn]) }
  removeEventListener(t: string, fn: Listener) { this.ls.set(t, (this.ls.get(t) ?? []).filter((f) => f !== fn)) }
  send(s: string) {
    if (s === 'ping') { setTimeout(() => this.onmessage?.({ data: 'pong' } as never), 0); return } // as the relay answers it
    this.sent.push(s); FakeSocket.relay?.(this, s)
  }
  /** a fake relay's answer to each frame the client sends */
  static relay: ((ws: FakeSocket, text: string) => void) | null = null
  close() { this.readyState = 3; this.fire('close', {}) }
  serverClose(code: number) { this.readyState = 3; this.fire('close', { code }) }
  fire(t: string, ev: Record<string, unknown>) {
    const h = (this as unknown as Record<string, Listener | null>)[`on${t}`]
    if (h) h(ev)
    for (const fn of this.ls.get(t) ?? []) fn(ev)
  }
  open() { this.readyState = 1; this.fire('open', {}) }
  /** the relay speaks: deliver one envelope */
  deliver(env: Record<string, unknown>) { this.fire('message', { data: JSON.stringify(env) }) }
}
;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket
// A browser that stores. One that does not makes a copy wait before it connects, which has a row
// of its own at the end.
const stored = new Map<string, string>()
let storing = true
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => stored.get(k) ?? null, removeItem: (k: string) => void stored.delete(k),
  setItem: (k: string, v: string) => { if (!storing) throw new Error('blocked'); stored.set(k, String(v)) },
} })

const { OnlineTransport: KernelTransport } = await import('../kernel/src/sync/online.ts')
const { OnlineTransport: DashTransport } = await import('../dash/src/sync/online.ts')

// --- key material -------------------------------------------------------------
const b64u = {
  enc(bytes: Uint8Array): string {
    let s = ''
    for (const b of bytes) s += String.fromCharCode(b)
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  },
}
const rawKey = new Uint8Array(32)
webcrypto.getRandomValues(rawKey)
const keyB64 = b64u.enc(rawKey)
const aes = await webcrypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt', 'decrypt'])

/** Encrypt a frame the way a peer holding the room key would — which is the
 *  whole point: a READER holds this key too. */
async function seal(frame: unknown): Promise<{ i: string; d: string }> {
  const iv = new Uint8Array(12)
  webcrypto.getRandomValues(iv)
  const ct = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode(JSON.stringify(frame)))
  return { i: b64u.enc(iv), d: b64u.enc(new Uint8Array(ct)) }
}

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.error(`  ✗ ${msg}`) }
}

const OPS = { t: 'ops', a: 'reader', ops: [{ a: 'reader', s: 1, k: 'set', n: 'x', v: 1 }] }
const SNAP = { t: 'snap', a: 'fork', doc: { docId: 'd' }, state: { v: 2 } }
const PRESENCE = { t: 'p', a: 'reader', p: { name: 'r' } }

/** Build a transport in `room`, open its socket, replay nothing, and return the
 *  socket plus what the transport applied. */
async function boot(
  Transport: typeof KernelTransport | typeof DashTransport,
  room: string,
  replay: unknown[] = [],
) {
  const applied: string[] = []
  let snaps = 0
  FakeSocket.last = null
  const tr = new (Transport as typeof KernelTransport)(
    room, keyB64, 'doc-1',
    (f) => { applied.push((f as { t: string }).t) },
    {
      onSnap: () => { snaps++ },
      getSnapshot: () => ({ doc: { docId: 'doc-1' }, state: { v: 2 } as never }),
      onOpen: () => {},
      onReady: () => false,
    },
    // no auth: a READER transport. vouched() is about what we ACCEPT, and a
    // reader is the copy most likely to be on the receiving end.
    undefined,
  )
  // init() is async (key import, URL parse) and only then constructs the socket
  for (let i = 0; i < 50 && !FakeSocket.last; i++) await new Promise((r) => setTimeout(r, 2))
  const ws = FakeSocket.last!
  ok(!!ws, `${Transport.name}: the transport opened a socket`)
  ws.open()
  for (const f of replay) ws.deliver({ q: 1, ...(await seal(f)) })
  if (replay.length) await tick()
  ws.deliver({ ctl: 'ready', q: replay.length })
  await new Promise((r) => setTimeout(r, 5))
  return { tr, ws, applied, snaps: () => snaps }
}

const tick = () => new Promise((r) => setTimeout(r, 10))

for (const [name, Transport] of [['kernel', KernelTransport], ['dash', DashTransport]] as const) {
  console.log(`${name} transport — a signed room accepts only what the relay vouched for…`)
  const W_ROOM = 'wss://relay.test/d/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  const { ws, applied, snaps } = await boot(Transport, W_ROOM)

  // 1. an unstamped op batch — exactly what a reader can send and a blind
  //    relay will fan out — must NOT be applied
  ws.deliver({ ...(await seal(OPS)) })
  await tick()
  ok(!applied.includes('ops'), `${name}: an UNSTAMPED op batch is refused`)

  // 2. the same batch, carrying the relay's persisted-frame stamp, is applied
  ws.deliver({ q: 1, ...(await seal(OPS)) })
  await tick()
  ok(applied.filter((t) => t === 'ops').length === 1, `${name}: a q-stamped op batch is applied`)

  // 3. a fork snapshot (ephemeral t:'snap') with the relay's echoed signature
  //    is applied; without it, refused. `g` is opaque to the client — it is
  //    the relay's mark that it verified the sender, not something the
  //    client re-checks.
  ws.deliver({ ...(await seal(SNAP)) })
  await tick()
  ok(!applied.includes('snap'), `${name}: an UNSTAMPED fork snapshot is refused`)
  ws.deliver({ g: 'cmVsYXktdmVyaWZpZWQ', ...(await seal(SNAP)) })
  await tick()
  ok(applied.includes('snap'), `${name}: a g-stamped fork snapshot is applied`)

  // 4. a persisted snapshot frame ({snap:1}) follows the same rule
  const before = snaps()
  ws.deliver({ snap: 1, ...(await seal({ doc: { docId: 'doc-1' }, state: { v: 2 } })) })
  await tick()
  ok(snaps() === before, `${name}: an unstamped {snap:1} is refused`)
  ws.deliver({ snap: 1, q: 5, ...(await seal({ doc: { docId: 'doc-1' }, state: { v: 2 } })) })
  await tick()
  ok(snaps() === before + 1, `${name}: a q-stamped {snap:1} is applied`)

  // 5. presence is not content and must keep flowing unstamped — otherwise
  //    every reader vanishes from the People panel
  ws.deliver({ ...(await seal(PRESENCE)) })
  await tick()
  ok(applied.includes('p'), `${name}: an unstamped PRESENCE frame still flows`)

  // 6. a legacy r-room has no signatures to check and stays permissive
  console.log(`${name} transport — a legacy r-room stays on the older model…`)
  const R_ROOM = 'wss://relay.test/d/rLEGACYROOM'
  const r = await boot(Transport, R_ROOM)
  r.ws.deliver({ ...(await seal(OPS)) })
  r.ws.deliver({ ...(await seal(SNAP)) })
  await tick()
  ok(r.applied.includes('ops') && r.applied.includes('snap'), `${name}: an r-room applies unstamped ops and snapshots`)
}

{
  console.log('a batch replayed on joining survives an entry that is not an op…')
  for (const bad of [null, { a: { toString: 1 }, s: 1 }, { a: 'reader', s: { toString: 1 } }]) {
    const r = await boot(KernelTransport, 'wss://relay.test/d/wREPLAYROOM', [{ ...OPS, ops: [bad, ...OPS.ops] }])
    ok(r.applied.includes('ops'), `the batch still reaches the session (${JSON.stringify(bad)})`)
  }
}

// ————— the audience transport: receive-only, and close codes mean things —————
//
// An audience socket connects on the chain with role 'audience'. It must put NO
// protocol frame on the wire (the relay drops them, but not sending is the
// guarantee), decrypt s:'aud' frames under its own key (which IS the show key),
// and act on the relay's deliberate close codes: 4001/1008 are terminal (do not
// reconnect into a wall), 4002/4003 are transient (reconnect — that is the
// "waiting for the presenter" state).
{
  console.log('the audience transport is receive-only and reads close codes…')
  const kp = (await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const priv = b64u.enc(new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', kp.privateKey)))
  const pub = b64u.enc(new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey)))

  const showOps: unknown[][] = []
  let closedCode: number | null = null
  FakeSocket.last = null
  const tr = new KernelTransport(
    'wss://relay.test/d/wAUDIENCEROOMwAUDIENCEROOMwAUDIENCEROOMwAUD', keyB64, 'doc-1',
    () => {},
    {
      onSnap: () => {}, getSnapshot: () => ({ doc: { docId: 'doc-1' }, state: { v: 2 } as never }),
      onOpen: () => {}, onReady: () => false,
      onShowOps: (ops) => { showOps.push(ops) },
      onShowClosed: (code) => { closedCode = code },
    },
    { kind: 'chain', owner: pub, invite: { pub, priv, role: 'audience', sig: 'x' }, docId: 'doc-1' },
  )
  for (let i = 0; i < 50 && !FakeSocket.last; i++) await new Promise((r) => setTimeout(r, 2))
  const ws = FakeSocket.last!
  ok(!!ws, 'the audience transport opened a socket')
  ok(ws.url.includes('ivr=audience'), 'it connected on the audience path (ivr=audience)')
  ok(!ws.url.includes('bt=1'), 'and did not ask for a write ticket (it never proves)')
  ws.open()
  ws.deliver({ ctl: 'ready', bc: 1, v: 2 })
  await tick()

  // receive-only, as a CONTRAST against a normal reader: the same send() on a
  // non-audience transport reaches the wire, on the audience it does not — so
  // the assertion isolates the gate, not write()'s buffering.
  {
    FakeSocket.last = null
    const reader = new KernelTransport(
      'wss://relay.test/d/wREADERREADERREADERREADERREADERREADERREADE', keyB64, 'doc-1',
      () => {}, { onSnap: () => {}, getSnapshot: () => ({ doc: { docId: 'doc-1' }, state: { v: 2 } as never }), onOpen: () => {}, onReady: () => false }, undefined,
    )
    for (let i = 0; i < 50 && !FakeSocket.last; i++) await new Promise((r) => setTimeout(r, 2))
    const rws = FakeSocket.last!
    rws.open()
    const rBefore = rws.sent.length
    reader.send({ t: 'p', a: 'x', p: { name: 'x' } } as never)
    await tick()
    ok(rws.sent.length > rBefore, 'a normal reader transport DOES put a sent frame on the wire (the gate is observable)')
    reader.close()
  }
  const before = ws.sent.length
  tr.send({ t: 'p', a: 'x', p: { name: 'x' } } as never)
  tr.send({ t: 'ops', a: 'x', ops: [] } as never)
  await tick()
  ok(ws.sent.length === before, 'but nothing the session sends leaves an AUDIENCE socket')

  // the SHOW senders are guarded too, not just send(). Security probed exactly
  // this: on an audience transport, setShowKey + the three senders put five
  // frames (live/nav/laser/aud/audsnap) on the wire. Unreachable from the
  // shipped boot and the relay drops them, but "not sending is the guarantee"
  // must hold for all four senders, not one of four.
  ok(tr.audience === true, 'the transport reports itself as an audience socket')
  await tr.setShowKey(keyB64)
  const b2 = ws.sent.length
  await tr.sendVerb('live')
  await tr.sendVerb('nav', { id: 's1' })
  await tr.sendVerb('laser', { x: 1, y: 2 })
  await tr.sendAud([{ a: 'p', s: 1, l: 1, op: 'set', sl: 's1', el: 's1x', k: 'x', v: 1 } as never])
  await tr.sendAudSnap({ docId: 'd' } as never, { v: 2 } as never)
  await tick()
  ok(ws.sent.length === b2, 'an audience transport puts NO show frame on the wire either (all four senders guarded)')

  // an aud op frame (sealed under the show key = this.key) applies via onShowOps
  ws.deliver({ s: 'aud', ...(await seal({ t: 'ops', a: 'pres', ops: [{ a: 'pres', s: 1, l: 1, op: 'set', sl: 's1', el: 's1x', k: 'x', v: 1 }] })) })
  await tick()
  ok(showOps.length === 1, 'an s:aud op frame is delivered to onShowOps')

  // 4002 not-live: transient — surface the code AND reconnect
  const sock1 = FakeSocket.last
  ws.serverClose(4002)
  ok(closedCode === 4002, 'a 4002 close surfaces its code')
  await new Promise((r) => setTimeout(r, 950))
  ok(FakeSocket.last !== sock1, '4002 reconnects (waiting for the presenter)')

  // 4001 end: terminal — surface the code and do NOT reconnect
  const ws2 = FakeSocket.last!
  ws2.open()
  closedCode = null
  const sock2 = FakeSocket.last
  ws2.serverClose(4001)
  ok(closedCode === 4001, 'a 4001 close surfaces its code')
  await new Promise((r) => setTimeout(r, 950))
  ok(FakeSocket.last === sock2, '4001 does NOT reconnect (the show is over)')
  tr.close()
}

// ——— a refused edit stays in the log without an endless re-send ———
//
// A full room ('room-full') or failed storage refuses edits that are fine in
// themselves, so they stay in the session's log and go again later. That must not
// bring back the old loop: a peer asks (`need`), the copy re-sends, the relay
// refuses, and again. Here a real session and transport face a relay that
// refuses every edit frame. A re-send may follow only an outside event: a
// reconnect, or a `need` this copy has not just answered. A same-machine channel
// would be two tabs, so it is an inert stub: nothing here crosses it.
{
  console.log('a refused edit stays in the log, and is not re-sent without end…')
  const g = globalThis as unknown as Record<string, unknown>
  g.window ??= { setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, addEventListener() {} }
  g.document ??= { hidden: false, addEventListener() {} }
  g.BroadcastChannel = class { onmessage = null; postMessage() {} close() {} }
  const { Store } = await import('../slides/src/store.ts')
  const { SyncSession } = await import('../slides/src/sync/session.ts')
  const { newDoc } = await import('../slides/src/model.ts')
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const b64d = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  const open = async (text: string) => {
    const env = JSON.parse(text) as { i: string; d: string }
    const pt = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(env.i) }, aes, b64d(env.d))
    return JSON.parse(new TextDecoder().decode(pt)) as { ops: Array<{ s: number }> }
  }
  // what the relay does with an edit frame (p: 1): refuse it with `code`, or store and ack it
  let answer: string = 'room-full', q = 0, ackAfter = 5
  FakeSocket.relay = (ws, text) => {
    const env = JSON.parse(text) as { p?: number; k?: string }
    if (env.p !== 1) return
    setTimeout(() => ws.deliver(answer === 'ack' ? { ctl: 'ack', q: ++q } : { ctl: 'refused', code: answer, k: env.k }), answer === 'ack' ? ackAfter : 5)
  }
  const ackWait = KernelTransport.ACK_WAIT_MS
  KernelTransport.ACK_WAIT_MS = 300 // a refusal is an answer: no wait for an ack may run out after it
  const world = async (code: string) => {
    answer = code
    const doc = newDoc() as unknown as { docId: string; title: string }
    doc.docId = `loop-${code}`
    const store = new Store(doc as never) as unknown as { doc: { title: string }; commit: (f: () => void) => void }
    const s = new SyncSession(store as never) as unknown as {
      flush(): void; onRelayReady(seen: Set<string>): boolean; refused(c: string, o: unknown, x?: unknown): void
      onFrame(f: unknown): void; onNotice(fn: (n: { code: string; permanent: boolean }) => void): void; log: Array<{ s: number }>; actor: string
    }
    const notices: Array<{ code: string; permanent: boolean }> = []
    s.onNotice((n) => { notices.push(n) })
    const sockets: FakeSocket[] = []
    FakeSocket.last = null
    ;(s as unknown as { addTransport: (mk: (d: string, f: (x: unknown) => void) => unknown) => unknown }).addTransport((docId, onFrame) => new KernelTransport(
      'wss://relay.test/d/rLOOPLOOPLOOPLOOPLOOPLOOPLOOPLOOPLOOPLOOPLO', keyB64, docId, onFrame as never,
      { onSnap() {}, getSnapshot: () => ({ doc: { docId }, state: { v: 2 } as never }), onOpen() {},
        onReady: (seen) => s.onRelayReady(seen), onRefused: (c, o, x) => s.refused(c, o, x) } as never, undefined))
    const edit = (t: string) => { store.commit(() => { store.doc.title = t }); s.flush() }
    const connect = async () => {
      for (let i = 0; i < 100 && (!FakeSocket.last || sockets.includes(FakeSocket.last)); i++) await wait(10)
      const ws = FakeSocket.last!
      sockets.push(ws)
      ws.open(); ws.deliver({ ctl: 'ready', q }); await wait(20)
      return ws
    }
    // edit frames sent on every socket so far, and the ops in each
    // (without the empty ones, which say that a snapshot sent before them arrived: `proofs`)
    const frames = async () => (await sentFrames()).flat().filter((f) => f.length)
    const proofs = async () => (await sentFrames()).map((f) => f.filter((o) => !o.length).length)
    const sentFrames = async () => Promise.all(sockets.map(async (ws) => {
      const out: number[][] = []
      for (const t of ws.sent) if ((JSON.parse(t) as { p?: number }).p === 1) out.push((await open(t)).ops.map((o) => o.s))
      return out
    }))
    return { s, notices, sockets, edit, connect, frames, proofs }
  }
  const need = (w: Awaited<ReturnType<typeof world>>, a: string, vv: Record<string, number>) => w.s.onFrame({ t: 'need', a, vv, pv: 2 })

  {
    const label = 'a full room'
    const w = await world('room-full')
    w.edit('one'); w.edit('two'); w.edit('three') // made before the connection is up
    await w.connect()
    await wait(600)
    const first = await w.frames()
    ok(first.length === 1 && first[0].join() === '1,2,3', `${label}: the waiting edits go once, in one frame (${JSON.stringify(first)})`)
    ok(w.s.log.length === 3, `${label}: they stay in the log (${w.s.log.length})`)
    ok(w.notices.length === 1 && w.notices[0].code === 'room-full' && w.notices[0].permanent === false, `${label}: the notice says they are kept (${JSON.stringify(w.notices)})`)
    await wait(1200)
    // the transport opens any new socket itself, so look at the last one made
    ok((await w.frames()).length === 1 && FakeSocket.last === w.sockets[0], `${label}: with nothing else happening, nothing more is sent and there is no reconnect`)
    // spaced out, so the transport cannot fold them into one frame by itself
    for (let i = 0; i < 20; i++) { need(w, 'new-copy', {}); await wait(100) }
    await wait(600)
    ok((await w.frames()).length === 2, `${label}: the same request 20 times is answered once (${(await w.frames()).length - 1})`)
    // an older copy asks again each time it gets something, with what it has by then
    for (let i = 1; i <= 20; i++) { need(w, 'old-copy', { other: i }); await wait(i % 5 ? 0 : 150) }
    await wait(700)
    const asked = (await w.frames()).length - 2
    ok(asked >= 1 && asked <= 20, `${label}: 20 different requests: at most one frame each (${asked})`)
    const after = (await w.frames()).length
    await wait(1500)
    ok((await w.frames()).length === after && FakeSocket.last === w.sockets[0], `${label}: once the requests stop, so do the frames`)
    w.sockets[0].serverClose(1006)
    await w.connect()
    await wait(600)
    const re = (await w.frames()).slice(after)
    ok(re.length === 1 && re[0].join() === '1,2,3', `${label}: a reconnect sends them once more (${JSON.stringify(re)})`)
    await wait(1500)
    ok((await w.frames()).length === after + 1 && w.sockets.length === 2, `${label}: and then nothing more`)
    ok(w.notices.length === 1, `${label}: every one of those frames was refused, and the notice was shown once (${w.notices.length})`)
    // the room has space again: the next reconnect stores them, and new edits follow
    answer = 'ack'
    w.sockets[1].serverClose(1006)
    await w.connect()
    await wait(600)
    w.edit('four')
    await wait(400)
    const last = (await w.frames()).slice(after + 1)
    ok(last.length === 2 && last[0].join() === '1,2,3' && last[1].join() === '4', `${label}, then room again: all four arrive (${JSON.stringify(last)})`)
    await wait(1200)
    ok((await w.frames()).length === after + 3, `${label}, then room again: and nothing is sent twice after that`)
    ok((await w.proofs()).every((n) => n <= 1), `${label}: at most one empty frame on each connection (${await w.proofs()})`)
  }
  {
    // one edit frame at a time: the next waits for this one's ack
    const label = 'a slow ack'
    const w = await world('ack')
    await w.connect()
    ackAfter = 250
    w.edit('one')
    await wait(150)
    w.edit('two')
    await wait(60)
    const before = (await w.frames()).length
    await wait(500)
    const after = await w.frames()
    ok(before === 1 && after.length === 2 && after[1].join() === '2', `${label}: the second edit waits for the first frame's ack (${before}, then ${JSON.stringify(after)})`)
    ackAfter = 5
  }
  {
    const label = 'failed storage'
    const w = await world('storage-failed')
    w.edit('one')
    await w.connect()
    await wait(1200)
    ok((await w.frames()).length === 1 && w.s.log.length === 1 && w.notices[0]?.permanent === false && FakeSocket.last === w.sockets[0], `${label}: kept in the log, sent once, no reconnect`)
    for (let i = 0; i < 5; i++) { need(w, 'old-copy', { other: i }); await wait(100) }
    await wait(300)
    const sent = (await w.frames()).length
    ok(sent > 1 && w.notices.length === 1, `${label}: refused again ${sent - 1} times, and the notice was shown once (${w.notices.length})`)
    // a minute on, the next refusal is told again
    const now = Date.now
    Date.now = () => now() + 61_000
    need(w, 'old-copy', { other: 99 })
    await wait(300)
    Date.now = now
    ok(w.notices.length === 2, `${label}: a minute later, the next refusal is told again (${w.notices.length})`)
  }
  {
    // a hello asks for what the sender lacks, like a `need`, and is answered like one
    const label = 'a full room, asked by hello'
    const w = await world('room-full')
    w.edit('one')
    await w.connect()
    await wait(600)
    const before = (await w.frames()).length
    const hello = (a: string) => w.s.onFrame({ t: 'hello', a, vv: {}, p: { name: a }, pv: 2 })
    for (let i = 0; i < 20; i++) { hello('new-copy'); await wait(100) }
    await wait(600)
    const n = (await w.frames()).length - before
    ok(before === 1 && n === 1, `${label}: the same hello 20 times is answered once (${n})`)
    const mid = (await w.frames()).length
    hello('other-copy')
    await wait(400)
    ok((await w.frames()).length === mid + 1, `${label}: another copy's hello is answered (${(await w.frames()).length - mid})`)
  }
  {
    // this relay refuses everything, so also the small stand-in sent in the edit's place (test-sync-large.ts has the real one)
    const label = 'one edit too large on its own'
    const w = await world('too-large')
    w.edit('one')
    await w.connect()
    await wait(600)
    ok(w.s.log.length === 0 && w.notices.length === 1 && w.notices[0]?.code === 'too-large' && w.notices[0].permanent === true, `${label}: it leaves the log, and the notice says it won't be shared`)
    for (let i = 0; i < 5; i++) need(w, 'new-copy', { other: i })
    await wait(1200)
    const sent = (await Promise.all(w.sockets.flatMap((ws) => ws.sent).filter((t) => (JSON.parse(t) as { p?: number }).p === 1).map(open))).flatMap((f) => f.ops)
    ok(sent.length === 2 && sent[0].op === 'set' && sent[1].op === 'del' && sent[1].s === sent[0].s, `${label}: it is never sent again, nor is its stand-in (${sent.map((o) => o.op)})`)
    // what its notice says: later changes in this session wait behind it for
    // everyone else; a reopened deck (a new session) goes through
    const { SyncState } = await import('../slides/src/sync/crdt.ts')
    const peer = new SyncState('peer') as unknown as { apply(d: unknown, o: unknown[]): void; gappedActors: string[] }
    const seen = newDoc() as unknown as { docId: string; title: string }
    seen.docId = 'loop-too-large'
    answer = 'ack'
    w.edit('two')
    await wait(400)
    // every edit frame after the refused one, as the relay stored it
    const edits = async (x: typeof w) => (await Promise.all(x.sockets.flatMap((ws) => ws.sent).filter((t) => (JSON.parse(t) as { p?: number }).p === 1).map(open))).flatMap((f) => f.ops)
    peer.apply(seen, (await edits(w)).filter((o) => o.s > 1))
    ok(seen.title !== 'two' && peer.gappedActors.includes(w.s.actor), `${label}: a later change in the same session waits behind it`)
    const again = await world('ack')
    again.edit('three')
    await again.connect()
    await wait(400)
    peer.apply(seen, await edits(again))
    ok(seen.title === 'three', `${label}: a reopened deck's changes go through (${seen.title})`)
  }
  KernelTransport.ACK_WAIT_MS = ackWait
  FakeSocket.relay = null
}

// ——— edit pacing: the transport alone, against a fake relay ———
//
// The rows above drive a session. These drive the transport by itself, one
// rule each: how often a missing ack reconnects, a too-large frame of several
// edits sent again smaller, a rate limit that names another frame, and what
// waits while the socket is away.
{
  console.log('edit pacing: reconnects, smaller frames, rate limits, frames held while away…')
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const b64d = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  const opened = async (text: string) => {
    const env = JSON.parse(text) as { i: string; d: string }
    const pt = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(env.i) }, aes, b64d(env.d))
    return JSON.parse(new TextDecoder().decode(pt)) as { t?: string; ops?: Array<{ s: number }> }
  }
  const editOp = (s: number) => ({ a: 'me', s, l: s, op: 'set', k: 'title', v: 'x' })
  const sendEdits = (tr: InstanceType<typeof KernelTransport>, ...s: number[]) => tr.send({ t: 'ops', a: 'me', ops: s.map(editOp), pv: 2 } as never)
  const isEdit = (t: string) => (JSON.parse(t) as { p?: number }).p === 1
  // the ops of every edit frame on these sockets, frame by frame
  const editFrames = async (socks: FakeSocket[]) => {
    const out: number[][] = []
    for (const ws of socks) for (const t of ws.sent) if (isEdit(t)) out.push((await opened(t)).ops!.map((o) => o.s))
    return out
  }
  const refusals: string[] = []
  const make = async () => {
    FakeSocket.all = []
    const tr = new KernelTransport(
      'wss://relay.test/d/rPACEPACEPACEPACEPACEPACEPACEPACEPACEPACEPA', keyB64, 'doc-pace', () => {},
      { onSnap() {}, getSnapshot: () => ({ doc: { docId: 'doc-pace' }, state: { v: 2 } as never }), onOpen() {}, onReady: () => false,
        onRefused: (c: string) => { refusals.push(c) } } as never, undefined)
    for (let i = 0; i < 50 && !FakeSocket.all.length; i++) await wait(2)
    return tr
  }
  const ready = async (ws: FakeSocket) => { ws.open(); ws.deliver({ ctl: 'ready', q: 0 }); await wait(5) }
  const ackWait = KernelTransport.ACK_WAIT_MS, maxStalls = KernelTransport.MAX_STALLS

  {
    // the relay never acks: a missing ack reconnects up to MAX_STALLS times,
    // then the copy stays on the socket it has, and edits still go out on it
    KernelTransport.ACK_WAIT_MS = 100
    KernelTransport.MAX_STALLS = 1
    FakeSocket.relay = null
    const tr = await make()
    let seen = 0
    const watch = setInterval(() => {
      for (const ws of FakeSocket.all.slice(seen)) void ready(ws).then(() => sendEdits(tr, FakeSocket.all.indexOf(ws) + 1))
      seen = FakeSocket.all.length
    }, 5)
    await wait(2000)
    clearInterval(watch)
    const socks = FakeSocket.all.length
    sendEdits(tr, 9)
    await wait(150)
    const onLast = (await editFrames([FakeSocket.all.at(-1)!])).flat()
    ok(socks === 2, `a missing ack reconnects at most MAX_STALLS times (${socks - 1} reconnects)`)
    ok(onLast.includes(9), `after that, edits still go out on the socket it has (${JSON.stringify(onLast)})`)
    tr.close()
    KernelTransport.ACK_WAIT_MS = ackWait
    KernelTransport.MAX_STALLS = maxStalls
  }
  {
    // a relay with a smaller frame limit refuses a frame of several edits as
    // too-large: they go again in smaller frames, and nothing is lost
    let acked = 0
    const stored: number[] = []
    refusals.length = 0
    FakeSocket.relay = (ws, t) => {
      if (!isEdit(t)) return
      setTimeout(async () => {
        const s = (await opened(t)).ops!.map((o) => o.s)
        if (s.length > 1) ws.deliver({ ctl: 'refused', code: 'too-large', k: (JSON.parse(t) as { k: string }).k, got: t.length })
        else { stored.push(...s); ws.deliver({ ctl: 'ack', q: ++acked }) }
      }, 5)
    }
    const tr = await make()
    await ready(FakeSocket.all[0])
    sendEdits(tr, 1, 2, 3, 4)
    await wait(700)
    ok(stored.sort().join() === '1,2,3,4' && FakeSocket.all.length === 1, `a too-large frame of several edits: each goes again, smaller, and is stored (${JSON.stringify(await editFrames(FakeSocket.all))})`)
    ok(!refusals.length, `and the session is not told a change was refused (${JSON.stringify(refusals)})`)
    tr.close()
    FakeSocket.relay = null
  }
  {
    // a rate limit that names another frame: ours still waits for its own ack,
    // and is not sent again when the pause ends
    let first: FakeSocket | null = null, acks = 0
    FakeSocket.relay = (ws, t) => {
      if (!isEdit(t)) return
      if (!first) { first = ws; setTimeout(() => ws.deliver({ ctl: 'ack', q: ++acks }), 300) } else setTimeout(() => ws.deliver({ ctl: 'ack', q: ++acks }), 5)
    }
    const tr = await make()
    await ready(FakeSocket.all[0])
    sendEdits(tr, 1)
    await wait(50)
    first!.deliver({ ctl: 'refused', code: 'rate-limited', retryInMs: 1000, k: 'not-our-frame' })
    await wait(1250)
    const f = await editFrames(FakeSocket.all)
    ok(f.length === 1 && acks === 1, `a rate limit naming another frame does not send ours again (${JSON.stringify(f)})`)
    tr.close()
    FakeSocket.relay = null
  }
  {
    // presence sent while the socket is away is out of date by the time it
    // is back: none of it goes out on the new socket
    const tr = await make()
    await ready(FakeSocket.all[0])
    FakeSocket.all[0].serverClose(1006)
    for (let i = 0; i < 50 && FakeSocket.all.length < 2; i++) await wait(20)
    for (let i = 0; i < 300; i++) tr.send({ t: 'p', a: 'me', p: { i }, pv: 2 } as never)
    await wait(50)
    const ws2 = FakeSocket.all[1]
    await ready(ws2)
    await wait(50)
    const kinds = await Promise.all(ws2.sent.filter((t) => t !== 'ping').map(async (t) => (await opened(t)).t))
    ok(!!ws2 && !kinds.includes('p'), `presence held while away is dropped on reconnect (${kinds.length} frames sent: ${[...new Set(kinds)].join(',')})`)
    tr.close()
  }
  {
    // An edit frame held by the transport (as a rate limit holds one) comes out
    // while another is still waiting for its ack: it waits for that ack, and
    // only one ack wait runs, so no wait is left over to reconnect later.
    KernelTransport.ACK_WAIT_MS = 1500
    let acks = 0
    const sentAt: number[] = [], ackedAt: number[] = []
    const t0 = Date.now()
    FakeSocket.relay = (ws, t) => {
      if (!isEdit(t)) return
      sentAt.push(Date.now() - t0)
      setTimeout(() => { ackedAt.push(Date.now() - t0); ws.deliver({ ctl: 'ack', q: ++acks }) }, 1200)
    }
    const tr = await make()
    await ready(FakeSocket.all[0])
    const inner = tr as unknown as { edits: Map<string, unknown>; queue: unknown[]; buildEdits(): Promise<unknown> }
    inner.edits = new Map([['me:2', editOp(2)]])
    const held = await inner.buildEdits()
    inner.edits.clear()
    sendEdits(tr, 1)
    await wait(50)
    inner.queue.push(held)
    FakeSocket.all[0].deliver({ ctl: 'refused', code: 'rate-limited', retryInMs: 1000, k: 'not-our-frame' })
    await wait(2900)
    const f = await editFrames(FakeSocket.all)
    ok(f.length === 2 && sentAt[1] >= ackedAt[0], `a held edit frame waits for the ack of the one in flight (${JSON.stringify(f)} sent at ${sentAt}, acked at ${ackedAt})`)
    ok(FakeSocket.all.length === 1, `no ack wait is left over to reconnect after both are acked (${FakeSocket.all.length - 1} reconnects)`)
    tr.close()
    FakeSocket.relay = null
    KernelTransport.ACK_WAIT_MS = ackWait
  }
}

// ——— a sandboxed embed opens no socket and does not reconnect-flap ———
// Runs in its own process (the guard at the top of this file) because
// net.ts memoises sandboxed() once per process. Without the terminal handling
// in connect(), the bare catch retries and `connecting` climbs past 1.
{
  console.log('a sandboxed embed opens no socket and does not reconnect-flap…')
  let out = ''
  try {
    out = execFileSync(process.execPath, [process.argv[1]], {
      env: { ...process.env, BENTO_SYNC_SANDBOXED: '1' }, encoding: 'utf8', timeout: 15000,
    })
  } catch (e) { out = String((e as { stdout?: string }).stdout ?? '') }
  const line = out.trim().split('\n').filter(Boolean).pop() ?? '{}'
  const r = JSON.parse(line) as { connecting: number; built: number }
  ok(r.built === 0, `no socket is constructed in a sandboxed embed — netWebSocket refuses first (built=${r.built})`)
  ok(r.connecting === 1, `connect() runs once then stops — SandboxedError is terminal, no retry flap (connecting=${r.connecting}; a retry loop climbs past 1)`)
}

// ——— where nothing can be stored, a copy asks the other windows before it connects ———
{
  console.log('a browser that stores nothing: a copy waits for the other windows before it connects…')
  const connects = async () => {
    FakeSocket.last = null
    const t0 = performance.now()
    const tr = new KernelTransport('wss://relay.test/d/rWAITWAITWAITWAITWAITWAITWAITWAITWAITWAITWAI', keyB64, 'doc-1', () => {},
      { onSnap() {}, getSnapshot: () => ({ doc: { docId: 'doc-1' }, state: { v: 2 } as never }), onOpen() {}, onReady: () => false }, undefined)
    while (!FakeSocket.last && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 5))
    const ms = FakeSocket.last ? performance.now() - t0 : Infinity
    tr.close()
    return ms
  }
  const at = await connects()
  storing = false
  const later = await connects()
  storing = true
  // (a timer may fire a moment early, never late enough to matter here)
  ok(at < later && later >= 290 && later < 5000, `it connects after 0.3 s there, and does not wait where it can store (${Math.round(later)} ms, ${Math.round(at)} ms)`)
}

console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
