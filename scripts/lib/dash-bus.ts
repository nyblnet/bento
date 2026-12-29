// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Real sessions (sync/session.ts) without a network: windows on one computer joined by a bus that a
// script empties, and a pretend relay with its log and its snapshot.
import { twice, Store, book, canon, copy, diff, show1, type Any } from './dash-people.ts'
export class Chan { static all: Chan[] = []; name: string; onmessage: Any = null; box: Any[] = []; dead = false
  constructor(name: string) { this.name = name; Chan.all.push(this) }
  postMessage(d: unknown) { if (this.dead) return; for (const c of Chan.all) if (c !== this && c.name === this.name && !c.dead) c.box.push({ from: this, d: JSON.parse(JSON.stringify(d)) }) }
  close() { this.dead = true }
  one(): boolean { const m = this.box.shift(); if (!m) return false; this.onmessage?.({ data: m.d }); return true } }
;(globalThis as Any).BroadcastChannel = Chan
export const { SyncSession } = await import('../../dash/src/sync/session.ts') as Any
const { SYNC_V } = await import('../../dash/src/sync/crdt.ts') as Any
export const timers: Any[] = []
export class Copy { store: Any; ses: Any; ch: Any; notices: Any[] = []; notes: string[] = []; name: string
  constructor(name: string, doc: Any) { this.name = name; const n = Chan.all.length; const c0 = console.warn; this.store = new Store(doc); this.ses = new SyncSession(this.store); this.ch = Chan.all[n]; this.ses.onNotice((x: Any) => this.notices.push(x)); this.ses.onRefused = () => this.notes.push('refused'); this.ses.onApart = (l: Any) => this.notes.push(`apart ${l}`); void c0 }
  save(o?: Any): Any { const d = copy(this.store.doc); this.ses.stampInto(d, o); return JSON.parse(JSON.stringify(d)) }
  shut() { this.ch.close(); clearInterval(this.ses.heartbeat) } }
export const pump = (all: Copy[], max = 5000): void => { for (let i = 0; i < max; i++) { let any = false; for (const c of all) while (!c.ch.dead && c.ch.one()) any = true; if (!any) return } throw new Error('never quiet') }
export const COLLAB = { room: 'w-1', key: 'k', on: true, owner: 'o', ownerPriv: 'p', v: 2 }

/** `attic`: files leave out what is deleted, as when the state is too large with it */
export const mode = { attic: false, actors: 2 }
class Relay { log: Any[][] = []; snap: Any = null; snapHas: Record<string, number> = {}; on = new Set<One>()
  put(from: One, ops: Any[]) { this.log.push(Object.assign(copy(ops), { from: from.ses.actor })); from.ses.delivered(ops); for (const o of this.on) if (o !== from) o.box.push({ t: 'ops', a: from.ses.actor, ops: copy(ops), pv: SYNC_V }) } }
export class One { store: Any; ses: Any; box: Any[] = []; tr: Any = null; onframe: Any = null; name: string; relay: Relay
  constructor(name: string, doc: Any, relay: Relay) { this.name = name; this.relay = relay; const n = Chan.all.length; this.store = new Store(doc); this.ses = new SyncSession(this.store); clearInterval(this.ses.heartbeat); for (const c of Chan.all.slice(n)) c.dead = true }
  get live() { return !!this.tr }
  join() { const me = this, r = this.relay
    this.tr = this.ses.addTransport((_d: string, f: Any) => { me.onframe = f; return { kind: 'online', send: (fr: Any) => { if (!r.on.has(me)) return; if (fr.t === 'ops') r.put(me, fr.ops); else if (fr.t === 'snap') { for (const o of r.on) if (o !== me) o.box.push(copy(fr)) } else for (const o of r.on) if (o !== me) o.box.push(copy(fr)) }, close() {} } })
    this.ses.announce(); const seen = new Set<string>()
    if (r.snap) this.ses.applySnapshot(copy(r.snap.doc), copy(r.snap.state), true)
    for (const ops of r.log) { for (const o of ops) seen.add(`${o.a}:${o.s}`); this.onframe({ t: 'ops', a: (ops as Any).from, ops: copy(ops), pv: SYNC_V }) }
    r.on.add(this); this.ses.onRelayReady(seen, true) }
  leave() { if (!this.tr) return; while (this.hear()); this.relay.on.delete(this); this.ses.removeTransport(this.tr); this.tr = null }
  hear(): boolean { const f = this.box.shift(); if (!f) return false; this.onframe?.(f); return true }
  file(bare: boolean): Any { const d = copy(this.store.doc); this.ses.stampInto(d, bare ? { budget: 0 } : {}); return JSON.parse(JSON.stringify(d)) }
  upload() { if (this.box.length || this.ses.state.gappedActors.length || this.ses.state.missing?.length) return; const s = this.ses.snapshot(); this.relay.snap = copy(s); this.relay.log = this.relay.log.map((l) => Object.assign(l.filter((o: Any) => o.s > (s.state.vv[o.a] ?? 0)), { from: (l as Any).from })).filter((l) => l.length) } }
const shown = (o: One): string => { const { modified: _m, collab: _c, ...d } = o.store.doc; for (const k of ['names', 'measures']) if (d[k] && !Object.keys(d[k]).length) delete d[k]; return canon({ ...d, sheets: d.sheets.map((s: Any) => show1(s)) }) }
export const names = ['Ann', 'Bob', 'Cat', 'Dan']
export class World { ps: One[]; files: Any[]; relay = new Relay(); n = 0; o: Any
  constructor(o: Any) { this.o = o; this.ps = Array.from({ length: mode.actors }, (_, i) => new One(`p${i}`, this.base(), this.relay)); this.files = [this.base()]; this.ps[0].join() }
  base(): Any { return { ...book(this.o), collab: { ...COLLAB } } }
  act(a: Any): void { const p = this.ps[a.i]
    switch (a.k) {
      case 'net': if (p.live) p.leave(); else p.join(); break
      case 'up': if (p.live) p.upload(); break
      case 'save': this.files.push(p.file(!!a.bare && p.live && !p.box.length)); break
      case 'open': { const f = this.files[Math.min(a.f, this.files.length - 1)], live = p.live; p.leave(); this.ps[a.i] = new One(`p${a.i}x${this.n++}`, copy(f), this.relay); if (live) this.ps[a.i].join(); break }
      case 'u': p.store.undo(); break
      case 'r': p.store.redo(); break
      case 'hear': p.hear(); break
      case 'p': try { p.store.commit(copy(a.p)) } catch (e) { if (!/cannot be read as/.test(String(e))) throw e } } }
  // (what a session asks for it asks for again a few seconds later, and it is answered again by then: no time passes here)
  quiet(ps: One[]): void { for (let k = 0; k < 30; k++) { let any = false; for (const p of ps) while (p.hear()) any = true; for (const p of ps) p.ses.lendRest?.(); if (!any && k > 3) return; for (const p of ps) if (p.ses.state.gappedActors.length || p.ses.state.lacking.length) { for (const q of ps) q.ses.lentAt = 0; p.ses.askedAt = 0; p.ses.ask(true) } for (const p of ps) { if (p.ses.state.wants.length) for (const q of ps) q.ses.gaveAt = 0; p.ses.want(true) } } }
  end(): string | null { for (const p of this.ps) if (!p.live) p.join(); this.quiet(this.ps)
    if (mode.attic && this.ps.some((p) => Object.keys(p.ses.state.attic).length)) { for (let g = 0; g < 9; g++) { const p = this.ps.find((q) => Object.keys(q.ses.state.attic).length); if (!p) break; const id = Object.keys(p.ses.state.attic)[0], o = { a: 'zz', s: g + 1, l: p.ses.state.lamport + 50 + g, op: 'und', n: `s\u001f${id}` }; for (const q of this.ps) q.ses.applyRemote([copy(o)]); this.quiet(this.ps) } }
    for (const p of this.ps) { const w = twice(p.store.doc); if (w) return w }
    const s0 = shown(this.ps[0]); for (const p of this.ps.slice(1)) if (shown(p) !== s0) return `copies differ (${p.name} above, p0 below)${diff(shown(p), s0)}`
    const late = new One('late', this.base(), this.relay); late.join(); this.quiet([...this.ps, late])
    const s1 = shown(this.ps[0]) // (it may have brought a sheet that nobody else had left)
    return shown(late) === s1 ? null : `somebody who opens the first file at the end has something else (theirs above)${diff(shown(late), s1)}` } }
