// the room is wiped (30 days idle, or a self-hosted relay started afresh) while copies are open
import * as z from './lib/zz-common.ts'
const { doc, ann, ben } = await z.files()
const B = new z.Client(ben).join(); await z.settle(800)
for (let i = 0; i < 60; i++) { z.write(B, 1, 'x'); await z.settle(100) }
await z.settle(500)
const st = (z.relayOf(doc).state as any).storage
console.log('seq before the wipe', await st.get('seq'), 'B roomQ', (B.session as any).roomQ)
// B stored once: somebody with offline edits was there
const A0 = new z.Client(z.edited(ann, z.app(0, ' OFF1'))).join(); await z.settle(3000)
console.log('A stored; B roomQ', (B.session as any).roomQ, z.read(B).slice(0, 30)); A0.leave()
const f0 = B.file()
const name = [...z.relayOf(doc).state.store.entries()].filter(([k]) => !/^(op:|seq|snap|bytes)/.test(k as string))
await st.deleteAll(); for (const [k, v] of name) await st.put(k, v)
B.cut(); await z.settle(2500)
const A = new z.Client(z.edited(ann, z.app(0, ' OFF2'))).join(); await z.settle(3000); A.leave()
console.log('B has', z.read(B).slice(0, 40))
const before = z.count(doc)
for (let i = 0; i < 3; i++) { await z.settle(10000); const c = z.count(doc); console.log(`${(i + 1) * 10} s: nobody else there, nobody types: snapshots +${(c.snap ?? 0) - (before.snap ?? 0)}, edit frames +${(c.ops ?? 0) - (before.ops ?? 0)}, seq ${await st.get('seq')}, B roomQ ${(B.session as any).roomQ}`) }
process.exit()
