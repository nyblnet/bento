import { Client, settle, watch, sharedDoc, textEl, RoomSocket, relayOf } from './lib/live-room.ts'
const { mintInvite, mintRoomKey } = await import('../kernel/src/sync/online.ts') as any
const { projectDoc, projectOp } = await import('../slides/src/audience.ts') as any
const by = new Map<any, string[]>(); const { send } = RoomSocket.prototype as any
RoomSocket.prototype.send = function (this: any, t: string) { by.set(this, [...(by.get(this) ?? []), t]); return send.call(this, t) }
const base = await sharedDoc(); base.collab.on = true; delete base.collab.shared; base.slides[0].elements = [textEl('a', 'x')]
const c0 = new Client(base); c0.edit((d: any) => { d.slides[0].elements[0].html = 'x offline' }); const file = c0.file()
const ticket = { invite: { ...await mintInvite(file.collab.ownerPriv, 'audience'), role: 'audience' }, key: mintRoomKey() }
const c = new Client(file).join() as any, co = new Client(base).join() as any; await settle(500)
await c.session.startShow({ showKey: ticket.key, projectOp, snapshot: () => ({ doc: projectDoc(c.doc, ticket).doc }) })
const d = projectDoc(c.doc, ticket).doc; d.docId = file.docId; const a = watch(d); await settle(300)
for (let i = 0; i < 20; i++) { co.edit((x: any) => { x.slides[0].elements[0].html += ' ' + i }); await settle(100) }
c.cut(); await settle(1500); co.edit((x: any) => { x.slides[0].elements[0].html += ' end' }); await settle(14000)
console.log('audience socket sent:', JSON.stringify([...by.get((a.tr as any).ws) ?? []].slice(0, 5)), '| shows', a.doc.slides[0].elements[0].html === c.doc.slides[0].elements[0].html)
const e = c0.file(); e.slides[0].elements[0].html += '!' // stop sharing while a store is waiting
const s = new Client(base).join() as any; await settle(300); s.session.applySnapshot(c.doc, c.session.snapshot().state); s.session.roomVV = {}; s.session.storeSoon(); console.log('store timer armed', !!s.session.storeTimer); s.leave()
const n = relayOf(base).frames.length; a.leave(); c.leave(); co.leave(); await settle(300); const m = relayOf(base).frames.length; await settle(13000)
console.log('frames after everybody stopped sharing:', relayOf(base).frames.length - m)
process.exit()
