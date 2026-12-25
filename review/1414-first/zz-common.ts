import { Client, OnlineTransport, RoomSocket, relayOf, settle, sharedDoc, textEl, until, copy, Relay } from './live-room.ts'
export { Client, OnlineTransport, RoomSocket, relayOf, settle, sharedDoc, textEl, until, copy, Relay }
export const lat = { ms: 40, autopong: false }
const { down, send } = RoomSocket.prototype as any
Object.assign(RoomSocket.prototype, {
  down(this: any, t: string) { setTimeout(() => down.call(this, t), lat.ms) },
  wait(this: any, t: string) { const now = Date.now(); this.free = Math.max(now, this.free ?? 0) + (this.up ? t.length / this.up : 0); return lat.ms + this.free - now },
  send(this: any, t: string) { if (this.readyState === 0) throw new Error('connecting'); if (this.readyState !== 1) return; setTimeout(() => { if (this.readyState !== 1) return; if (lat.autopong && t === 'ping') { (this as any).down('pong'); return } send.call(this, t) }, this.wait(t)) },
})
export const read = (c: any) => c.doc.slides[0]?.elements.map((e: any) => e.html ?? e.id).join(' | ')
export const write = (c: any, i: number, more: string) => c.edit((d: any) => { d.slides[0].elements[i].html += more })
export async function files() {
  const doc = await sharedDoc(); doc.collab.on = true; delete doc.collab.shared
  doc.slides[0].elements = [textEl('a', 'ann:'), textEl('b', 'ben:')]
  const a = new Client(doc).join(), b = new Client(doc).join(); await settle(500)
  write(a, 0, ' 1'); await until(() => read(b) === read(a), 3000); await settle(200)
  const out = { doc, ann: a.file(), ben: b.file() }; a.leave(); b.leave(); await settle(200); return out
}
export function edited(file: any, f: any) { const c = new Client(file); c.edit(f); const x = c.file(); c.session.stop?.(); return x }
export const app = (i: number, more: string) => (d: any) => { d.slides[0].elements[i].html += more }
export async function visit(file: any, ms = 3000) { const c = new Client(file).join(); await settle(ms); const f = c.file(); c.leave(); await settle(150); return f }
export const reader = (file: any) => { const r = copy(file); delete r.collab.ownerPriv; delete r.collab.writerPriv; r.collab.role = 'reader'; return r }
export const heavy = (file: any, kb: number) => ({ ...file, slides: [...file.slides, ...Array.from({ length: kb / 10 }, (_, i) => ({ ...file.slides[0], id: `z${i}`, elements: [textEl(`t${i}`, 'x'.repeat(10000))] }))] })
export const count = (doc: any) => { const f = relayOf(doc).frames; const o: any = {}; for (const x of f) { o[x.kind] = (o[x.kind] ?? 0) + 1; o[x.kind + 'KB'] = Math.round((o[x.kind + 'KB'] ?? 0) + x.len / 1000) } return o }
