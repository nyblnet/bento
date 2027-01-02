// 1.3.2 left it like this: Ann (main's code) adds a box offline; her snapshot is dropped (Ben had looked since), she types in the box, saves, closes.
// Everybody after that has the new code. argv 2: 'big': instead, Ann (new code) adds a box too large for the relay (limit 60 KB here), then moves it.
import * as z from './lib/zz-common.ts'
console.warn = () => {}
const isBase = import.meta.url.includes('zz-base')
const old = isBase ? {} : { Session: (await import('./zz-base/slides/src/sync/session.ts') as any).SyncSession, Transport: (await import('./zz-base/kernel/src/sync/online.ts') as any).OnlineTransport }
const { doc, ann, ben } = await z.files(), st = (z.relayOf(doc).state as any).storage
let saved = await z.visit(ben)
{ const x = new z.Client(saved, old as any).join(); await z.settle(1500); saved = x.file(); x.leave(); await z.settle(200) }
if (process.argv[2] === 'big') {
  z.relayOf(doc).max = 60000
  const A = new z.Client(ann).join(); await z.settle(800)
  A.edit((d: any) => d.slides[0].elements.push(z.textEl('n', 'y'.repeat(80000)))); await z.settle(1000)
  A.edit((d: any) => { d.slides[0].elements[2].x = 77 }); await z.settle(1000); console.log('Ann was told:', JSON.stringify(A.notices)); A.leave()
} else {
  const f = z.edited(ann, (d: any) => d.slides[0].elements.push(z.textEl('n', 'new')))
  const A = new z.Client(f, old as any).join(); await z.settle(1500); A.edit((d: any) => { d.slides[0].elements[2].html += ' typed'; d.slides[0].elements[2].x = 50 }); await z.settle(1500); A.leave()
}
await z.settle(300); console.log('room: seq', await st.get('seq'), 'snap q', (await st.get('snap'))?.q)
const C = new z.Client(z.edited(ben, z.app(1, ' CARL'))).join(); await z.settle(20000); console.log('Carl gapped', (C.session as any).gapped, '| snap q', (await st.get('snap'))?.q); C.leave(); await z.settle(200)
const D = new z.Client(ben).join(); await z.settle(2000); console.log('Dora:', z.read(D).slice(0, 60), z.read(D).includes('CARL') ? 'HAS Carl' : 'LACKS Carl')
z.Relay.unlimited = true; (z.OnlineTransport as any).EDIT_GAP_MS = 0; z.lat.ms = 1
for (let i = 0; i < 230; i++) { D.edit((d: any) => { d.slides[0].elements[1].x = i }); D.session.flush(); await z.settle(30) }
await z.settle(1000); console.log('after 230 more edits: seq', await st.get('seq'), 'kept', (await st.list({ prefix: 'op:' })).size, 'snap q', (await st.get('snap'))?.q)
process.exit()
