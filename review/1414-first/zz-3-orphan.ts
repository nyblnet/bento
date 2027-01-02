// Ann adds a box offline, reopens, types in it, and closes before her snapshot is there. She never comes back.
// Then Carl's offline edits, made in something else, and Dora.
import * as z from './lib/zz-common.ts'
const { doc, ann, ben } = await z.files()
const st = (z.relayOf(doc).state as any).storage
const mine = z.edited(z.heavy(ann, 500), (d: any) => d.slides[0].elements.push(z.textEl('n', 'new')))
const A = new z.Client(mine); A.join(); (async () => { while (!A.tr.ws) await z.settle(5); A.tr.ws.up = 200 })() // 200 KB/s
await z.settle(150); A.edit((d: any) => { d.slides[0].elements[2].html += ' typed'; d.slides[0].elements[2].x = 50 })
await z.settle(Number(process.argv[2] ?? 1500)); A.leave(); await z.settle(300)
console.log('room after Ann: seq', await st.get('seq'), 'snap q', (await st.get('snap'))?.q)
const carl = z.edited(ben, z.app(1, ' CARL'))
const C = new z.Client(carl).join(); await z.settle(20000)
console.log('Carl after 20 s:', z.read(C), '| gapped', (C.session as any).gapped, 'waiting', (C.session as any).state.waiting, '| snap q', (await st.get('snap'))?.q)
C.leave(); await z.settle(200)
const D = new z.Client(ben).join(); await z.settle(3000)
console.log('Dora:', z.read(D), z.read(D).includes('CARL') ? 'HAS Carl' : 'LACKS Carl')
// pruning
if (process.argv[3]) {
  ;(z.OnlineTransport as any).EDIT_GAP_MS = 0; z.Relay.unlimited = true
  const ops = async () => (await st.list({ prefix: 'op:' })).size
  z.lat.ms = 1; for (let i = 0; i < 420; i++) { D.edit((d: any) => { d.slides[0].elements[1].x = i }); D.session.flush(); await z.settle(30) }
  await z.settle(3000)
  console.log('after 420 more edits: seq', await st.get('seq'), 'edits kept in the room', await ops(), 'snap q', (await st.get('snap'))?.q)
}
process.exit()
