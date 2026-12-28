// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Whole live sessions against the REAL relay, in one process: each client is
// slides' Store and SyncSession with the kernel's OnlineTransport (real
// encryption, signatures and pacing), and its socket feeds the real `Room`
// (relay-harness.ts), one message at a time as a Durable Object takes them.
// Nothing here decides what a client or the relay does.

const g = globalThis as Record<string, any>
g.window ??= {
  setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (h: any) => clearTimeout(h),
  setInterval: (f: () => void, ms: number) => setInterval(f, ms), clearInterval: (h: any) => clearInterval(h),
  addEventListener() {},
}
g.document ??= { hidden: false, addEventListener() {} }
const ls = new Map<string, string>()
if (!g.localStorage) Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) } })

/** Same-machine tabs, only between clients that ask for it: `tabs` is off, so the relay is the only path. */
export const local = { tabs: false }
const channels = new Map<string, Set<any>>()
g.BroadcastChannel = class {
  onmessage: ((ev: { data: unknown }) => void) | null = null
  name: string
  constructor(name: string) { this.name = name; if (!channels.has(name)) channels.set(name, new Set()); channels.get(name)!.add(this) }
  addEventListener(_t: string, f: any) { this.onmessage = f }
  postMessage(m: unknown) {
    if (!local.tabs) return
    const data = structuredClone(m)
    for (const c of channels.get(this.name)!) if (c !== this) setTimeout(() => c.onmessage?.({ data }), 0)
  }
  close() { channels.get(this.name)?.delete(this) }
}

const { register } = await import('node:module')
register('./ts-resolve-hooks.mjs', import.meta.url)
const { Room, mkState, req, lastServer } = await import('./relay-harness.ts')

/** One relay room. `old` leaves out the frame id a refusal names, as relays before it did; `max` is a smaller frame limit. */
export class Relay {
  static rooms = new Map<string, Relay>()
  /** Lift the relay's per-socket rate limit, for a rig that also lifts the client's pacing. */
  static unlimited = false
  state = mkState()
  room = new Room(this.state as never, {} as never)
  tail: Promise<unknown> = Promise.resolve()
  refusals: Array<Record<string, unknown>> = []
  /** every frame clients sent: `ops` are the ones stored in order (`p`), `fork` a whole snapshot to the room */
  frames: Array<{ kind: 'ops' | 'snap' | 'fork' | 'other'; len: number }> = []
  old = false
  max = 0
  /** lose this many of the next stored edits */
  swallow = 0
  constructor(name: string) { Relay.rooms.set(name, this) }
  /** in turn, as a Durable Object's input gate does */
  turn<T>(f: () => Promise<T>): Promise<T> { const p = this.tail.then(f, f); this.tail = p.catch(() => {}); return p }
}

export class RoomSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
  static all = new Set<RoomSocket>()
  readyState = 0
  onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null
  server: any = null
  relay: Relay
  constructor(url: string) {
    RoomSocket.all.add(this)
    const u = new URL(url)
    this.relay = Relay.rooms.get(u.pathname.replace(/^\/d\//, ''))!
    void this.relay.turn(async () => {
      const res = await this.relay.room.fetch(req(url.replace(/^ws/, 'http'), { upgrade: 'websocket' }) as never) as { status: number }
      if (res.status !== 101) { this.readyState = 3; setTimeout(() => this.onclose?.({ code: 1006 }), 0); return }
      this.server = lastServer()
      const early = this.server.sent.splice(0)
      this.server.send = (t: string) => this.down(t)
      this.readyState = 1
      setTimeout(() => this.onopen?.({}), 0)
      for (const t of early) this.down(t)
      const shut = (code?: number, reason?: string) => setTimeout(() => { if (this.readyState === 1) { this.readyState = 3; RoomSocket.all.delete(this); this.onclose?.({ code, reason }) } }, 0)
      const { server } = this, close = server.close.bind(server)
      server.close = (code?: number, reason?: string) => { close(code, reason); shut(code, reason) }
      if (server.closed) shut(server.closeCode, server.closeReason) // refused at the door
    })
  }
  addEventListener() { /* net.ts keeps a list of open sockets; not under test */ }
  down(t: string) {
    if (t.includes('"refused"')) {
      const f = JSON.parse(t)
      this.relay.refusals.push(f)
      if (this.relay.old) { delete f.k; t = JSON.stringify(f) }
    }
    setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data: t }) }, 0)
  }
  send(t: string) {
    if (this.readyState !== 1) throw new Error('closed')
    const head = t.slice(0, 80)
    this.relay.frames.push({ kind: /"snap":1/.test(head) ? 'snap' : /"p":1/.test(head) ? 'ops' : /^\{"k"/.test(head) && /"g":/.test(t.slice(-120)) ? 'fork' : 'other', len: t.length })
    void this.relay.turn(async () => {
      if (!this.server || this.server.closed) return
      const { max } = this.relay
      if (this.relay.swallow && /"p":1/.test(head)) { this.relay.swallow--; return }
      if (max && t.length > max) { this.down(JSON.stringify({ ctl: 'refused', code: 'too-large', max, got: t.length, k: JSON.parse(t).k })); return }
      if (Relay.unlimited) this.server.serializeAttachment({ ...this.server.deserializeAttachment(), windowStart: 0 }) // a new window each time
      await this.relay.room.webSocketMessage(this.server, t)
    })
  }
  close() { this.cut() }
  cut() {
    if (this.readyState === 3) return
    this.readyState = 3
    RoomSocket.all.delete(this)
    void this.relay.turn(async () => { if (this.server) await this.relay.room.webSocketClose(this.server) })
    setTimeout(() => this.onclose?.({ code: 1006 }), 0)
  }
}
g.WebSocket = RoomSocket

export const { OnlineTransport, mintCollab } = await import('../../kernel/src/sync/online.ts') as any
const { Store } = await import('../../slides/src/store.ts')
const { SyncSession } = await import('../../slides/src/sync/session.ts')
const { newDoc } = await import('../../slides/src/model.ts')

export const settle = (ms: number) => new Promise((r) => setTimeout(r, ms))
export const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))

let made = 0
/** A shared deck: one slide `s1`, credentials for a fresh room of its own. */
export async function sharedDoc(old = false): Promise<any> {
  const doc = newDoc() as any
  doc.docId = `live-${++made}-${Math.random().toString(36).slice(2, 8)}`
  doc.slides = [{ id: 's1', background: '#fff', transition: 'fade', notes: '', elements: [] }]
  doc.collab = await mintCollab()
  doc.collab.room = doc.collab.room.replace(/^wss?:\/\/[^/]+/, 'wss://relay.test')
  new Relay(new URL(doc.collab.room).pathname.replace(/^\/d\//, '')).old = old
  return doc
}
export const relayOf = (doc: any) => Relay.rooms.get(new URL(doc.collab.room).pathname.replace(/^\/d\//, ''))!
export const textEl = (id: string, html: string) => ({ id, type: 'text', x: 0, y: 0, w: 100, h: 50, rotation: 0, opacity: 1, html, fontSize: 20, fontFamily: 'x', fontWeight: 400, color: '#000', align: 'left', valign: 'top', lineHeight: 1.2 })

export class Client {
  store: any; session: any; tr: any = null
  notices: any[] = []
  constructor(doc: any, { Session = SyncSession, Transport = OnlineTransport }: { Session?: any; Transport?: any } = {}) {
    this.store = new Store(copy(doc))
    this.session = new Session(this.store)
    this.session.onNotice?.((n: any) => this.notices.push(n))
    this.Transport = Transport
  }
  Transport: any
  get doc() { return this.store.doc }
  /** as online.ts joinFromDoc wires it */
  join() {
    const s = this.session, c = this.store.doc.collab
    const pub = c.owner ?? c.writerPub, priv = c.ownerPriv ?? c.writerPriv
    this.tr = s.addTransport((docId: string, onFrame: any) => new this.Transport(c.room, c.key, docId, onFrame, {
      onSnap: (d: any, st: any, q: any) => s.applySnapshot(d, st, true, q), onSnapStored: (st: any, code: any, q: any) => s.roomStored?.(st, code, q), getSnapshot: () => s.snapshot(), getWaiting: () => s.unplaced?.() ?? [], onOpen: () => s.hello(),
      onReady: (seen: any, q: any) => s.onRelayReady(seen, q), onRefused: (code: any, ops: any, o: any) => s.refused(code, ops, o),
      onShowCount: (n: any) => s.showCount?.(n), onLost: (heard: any) => s.showLost?.(heard), onShowCheckpoint: () => s.showCheckpoint?.(),
    }, { kind: 'direct', pub, priv }))
    return this
  }
  edit(f: (d: any) => void) { this.store.commit(() => f(this.store.doc)) }
  /** the file as saved now: what a reopened copy starts from */
  file() { const d = copy(this.store.doc); this.session.stampInto(d); return d }
  /** drop the connection; the transport reconnects by itself */
  cut() { this.tr.ws?.cut?.() }
  leave() { this.session.removeTransport(this.tr) }
  body() { const { collab: _c, modified: _m, ...rest } = this.store.doc; return JSON.stringify(rest, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) }
}
/** An audience copy of a live show, from the handout `file`, as online.ts joinFromDoc wires it. */
export function watch(file: any) {
  const store = new Store(copy(file)), s = new SyncSession(store) as any, c = file.collab, events: any[] = []
  s.onShow((e: any) => events.push(e))
  const tr = s.addTransport((docId: string, onFrame: any) => new OnlineTransport(c.room, c.key, docId, onFrame, {
    onSnap() {}, getSnapshot: () => s.snapshot(), onOpen() {}, onReady: () => false,
    onShowOps: (o: any, v: any) => s.applyShowOps(o, v), onShowSnap: (d: any, st: any) => s.applyShowSnap(d, st),
    onShowVerb: (k: any, p: any) => s.showVerb(k, p), onShowClosed: (n: any) => s.showClosed(n),
  }, { kind: 'chain', owner: c.owner, invite: c.invite, docId }))
  return { get doc(): any { return store.doc }, session: s, tr, events, leave: () => s.removeTransport(tr) }
}
/** Wait until `f` holds, or `ms` passes. */
export async function until(f: () => boolean, ms: number): Promise<boolean> {
  for (const t = Date.now(); Date.now() - t < ms;) { if (f()) return true; await settle(20) }
  return f()
}
