// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Whole live dash sessions against the REAL relay, in one process: each window
// is dash's Store, SyncSession and OnlineTransport (real encryption and
// signatures), and its socket feeds the real `Room` (relay-harness.ts), one
// message at a time as a Durable Object takes them. Nothing here decides what a
// window or the relay does. NO NETWORK: WebSocket is replaced outright.

import { registerHooks } from 'node:module'
registerHooks({ load: (u, c, n) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) })

const g = globalThis as Record<string, any>
g.fetch = () => Promise.reject(new Error('no network in this rig'))
const ls = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) } })

/** Same-computer windows, only when asked for: `tabs` is off, so the relay is the only path. */
export const local = { tabs: false }
const channels = new Map<string, Set<any>>()
g.BroadcastChannel = class {
  onmessage: ((ev: { data: unknown }) => void) | null = null
  name: string
  constructor(name: string) { this.name = name; if (!channels.has(name)) channels.set(name, new Set()); channels.get(name)!.add(this) }
  postMessage(m: unknown) {
    if (!local.tabs) return
    const data = structuredClone(m)
    for (const c of channels.get(this.name)!) if (c !== this) setTimeout(() => c.onmessage?.({ data }), 0)
  }
  close() { channels.get(this.name)?.delete(this) }
}

const { Room, mkState, req, lastServer } = await import('./relay-harness.ts')

export class Relay {
  static rooms = new Map<string, Relay>()
  /** Lift the relay's per-connection rate limit (the windows still pace themselves). */
  static unlimited = false
  state = mkState()
  room = new Room(this.state as never, {} as never)
  tail: Promise<unknown> = Promise.resolve()
  refusals: Array<Record<string, any>> = []
  /** every frame windows sent: `ops` are the ones the relay stores in order */
  frames: Array<{ kind: 'ops' | 'snap' | 'other'; len: number }> = []
  /** a relay with a smaller frame limit */
  max = 0
  /** refuse the next stored frames with this code */
  refuse: Array<Record<string, unknown>> = []
  /** lose this many of the next stored frames without a word */
  swallow = 0
  turn<T>(f: () => Promise<T>): Promise<T> { const p = this.tail.then(f, f); this.tail = p.catch(() => {}); return p }
  /** the room as it is after its idle time: gone */
  expire() { this.state.store.clear() }
}
const roomName = (url: string) => new URL(url).pathname.replace(/^\/d\//, '')

export class RoomSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
  readyState = 0
  onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null
  server: any = null
  relay: Relay
  constructor(url: string) {
    this.relay = Relay.rooms.get(roomName(url)) ?? (() => { const r = new Relay(); Relay.rooms.set(roomName(url), r); return r })()
    void this.relay.turn(async () => {
      if (this.readyState === 3) return
      const res = await this.relay.room.fetch(req(url.replace(/^ws/, 'http'), { upgrade: 'websocket' }) as never) as { status: number }
      if (res.status !== 101) { this.readyState = 3; setTimeout(() => this.onclose?.({ code: 1006 }), 0); return }
      this.server = lastServer()
      const early = this.server.sent.splice(0)
      this.server.send = (t: string) => this.down(t)
      this.readyState = 1
      setTimeout(() => this.onopen?.({}), 0)
      for (const t of early) this.down(t)
    })
  }
  addEventListener() { /* net.ts keeps a list of open sockets; not under test */ }
  removeEventListener() {}
  down(t: string) {
    if (t.includes('"refused"')) this.relay.refusals.push(JSON.parse(t))
    setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data: t }) }, 0)
  }
  send(t: string) {
    if (this.readyState !== 1) throw new Error('closed')
    const head = t.slice(0, 80), stored = /"p":1/.test(head)
    if (t === 'ping') { this.down('pong'); return }
    this.relay.frames.push({ kind: /"snap":1/.test(head) ? 'snap' : stored ? 'ops' : 'other', len: t.length })
    void this.relay.turn(async () => {
      if (!this.server || this.server.closed) return
      const r = this.relay
      if (r.swallow && stored) { r.swallow--; return }
      if (r.max && t.length > r.max) { this.down(JSON.stringify({ ctl: 'refused', code: 'too-large', max: r.max, got: t.length, k: JSON.parse(t).k })); return }
      if (r.refuse.length && stored) { this.down(JSON.stringify({ ctl: 'refused', k: JSON.parse(t).k, ...r.refuse.shift() })); return }
      if (Relay.unlimited) this.server.serializeAttachment({ ...this.server.deserializeAttachment(), windowStart: 0 })
      await r.room.webSocketMessage(this.server, t)
    })
  }
  close() { this.cut() }
  cut() {
    if (this.readyState === 3) return
    this.readyState = 3
    void this.relay.turn(async () => { if (this.server) await this.relay.room.webSocketClose(this.server) })
    setTimeout(() => this.onclose?.({ code: 1006 }), 0)
  }
}
g.WebSocket = RoomSocket

export const online = await import('../../dash/src/sync/online.ts')
export const { SyncSession } = await import('../../dash/src/sync/session.ts')
export const { DashSync, SYNC_V } = await import('../../dash/src/sync/crdt.ts')
export const { Store } = await import('../../dash/src/store.ts')
export const { parseDoc } = await import('../../dash/src/model.ts')
const saving = await import('../../dash/src/saving.ts') as any

export const settle = (ms: number) => new Promise((r) => setTimeout(r, ms))
export const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
export async function until(f: () => boolean, ms: number): Promise<boolean> {
  for (const t = Date.now(); Date.now() - t < ms;) { if (f()) return true; await settle(15) }
  return f()
}
/** Text that does not repeat, `n` characters of it. */
export const words = (n: number, seed = 7): string => {
  let s = '', x = seed
  while (s.length < n) { x = (x * 1103515245 + 12345) % 2147483648; s += x.toString(36) }
  return s.slice(0, n)
}

let made = 0
/** A shared workbook with a room of its own: a spreadsheet `g` and a dataset `t`. */
export async function sharedBook(x: Record<string, unknown> = {}): Promise<any> {
  const collab = { ...(await online.mintCollab()), on: true }
  collab.room = collab.room.replace(/^wss?:\/\/[^/]+/, 'wss://relay.test')
  return {
    format: 'bento/dash', version: 1, docId: `live-${++made}-${Math.random().toString(36).slice(2, 8)}`, title: 'Book', collab,
    sheets: [
      { id: 'g', name: 'Grid', kind: 'canvas', cells: { A1: { v: 'base' } } },
      { id: 't', name: 'Table', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [],
        columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'b', name: 'B', type: 'number' }, { id: 'c', name: 'C', type: 'text' }],
        data: { a: { enc: 'dict', dict: ['x', 'y'], idx: [0, 1, 0, 1] }, b: { enc: 'raw', v: [1, 2, 3, 4] }, c: { enc: 'raw', v: ['p', 'q', 'r', 's'] } } },
    ],
    ...x,
  }
}
export const relayOf = (doc: any): Relay => Relay.rooms.get(roomName(doc.collab.room))!

const sorted = (_k: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)
/** What people see: every value in place, with storage encodings left out. */
export function content(doc: any): string {
  const { collab: _c, modified: _m, docId: _d, ...rest } = copy(doc)
  for (const s of rest.sheets) {
    if (s.kind !== 'table') continue
    for (const [k, d] of Object.entries(s.data) as any) s.data[k] = d.enc === 'dict' ? d.idx.map((i: any) => (i == null ? null : d.dict[i] ?? null)) : d.v
    s.rids = s.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, i) => a + i))
  }
  return JSON.stringify(rest, sorted)
}

/** One open window. */
export class Win {
  store: any; session: any; tr: any = null
  notices: any[] = []
  constructor(doc: any) {
    const r = parseDoc(JSON.stringify(doc)) as any
    if (!r.ok) throw new Error(`fixture: ${JSON.stringify(r).slice(0, 200)}`)
    this.store = new Store(r.doc)
    this.session = new SyncSession(this.store)
    saving.savingFor(this.store).stamp = (d: any) => this.session.stampInto(d, (this as any).noRoom ? { budget: 0 } : {}) // as main.ts does (`noRoom`: as if the state were too large for the file)
    this.session.onNotice((n: any) => this.notices.push(n))
  }
  get doc() { return this.store.doc }
  /** as `joinFromDoc` wires it; that one keeps a single connection per page */
  join() {
    const s = this.session, c = this.doc.collab
    this.tr = (online as any).connect?.(s, this.store) // a build from before it had one, wired as it was:
      ?? s.addTransport((docId: string, onFrame: any) => new online.OnlineTransport(c.room, c.key, docId, onFrame, {
        onSnap: (d: any, st: any) => s.applySnapshot(d, st), getSnapshot: () => s.snapshot(), onOpen: () => s.hello(),
        onReady: (seen: any) => s.onRelayReady(seen), onRefused: (code: any, ops: any) => s.refused(code, ops),
      } as never, { kind: 'direct', pub: c.owner, priv: c.ownerPriv }))
    return this
  }
  set(k: string, v: unknown) { this.store.commit({ op: 'setCanvasCells', sheet: 'g', cells: { [k]: v === null ? null : { v } } }) }
  /** the file ⌘S writes now (a build from before `stamp` leaves the state out) */
  file() { const f = saving.fileCopy ? saving.fileCopy(this.store) : copy(this.doc); this.session.wrote?.(f); return f }
  close() { this.leave(); clearInterval(this.session.heartbeat); this.session.transports.forEach((t: any) => t.close()) }
  cell(k: string) { return this.doc.sheets.find((s: any) => s.id === 'g')?.cells?.[k]?.v }
  commit(p: unknown) { this.store.commit(copy(p)) }
  cut() { this.tr.ws?.cut?.() }
  leave() { if (this.tr) this.session.removeTransport(this.tr); this.tr = null }
  see() { return content(this.doc) }
}
