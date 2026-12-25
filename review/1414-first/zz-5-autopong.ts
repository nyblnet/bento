// the runtime answers `ping` itself, before the relay's code has dealt with the snapshot sent ahead of it (setWebSocketAutoResponse)
import * as z from './lib/zz-common.ts'
console.warn = () => {}
const mode = process.argv[2] // 'auto' | 'plain'
z.lat.autopong = mode === 'auto'
const { doc, ann, ben } = await z.files()
const looked = await z.visit(ben)
const st = (z.relayOf(doc).state as any).storage, put = st.put
let refused = 0
st.put = async function (k: any, ...v: any[]) { if (k === 'snap' && !refused) { refused++; await z.settle(5); throw new Error('full') } return put.call(this, k, ...v) }
const B = new z.Client(looked).join(); await z.settle(600)
const heard: any[] = []; const of = (B.session as any).onFrame.bind(B.session)
;(B.session as any).onFrame = (f: any) => { if (f.stored !== undefined) heard.push(f.stored); of(f) }
const A = new z.Client(z.edited(ann, z.app(0, ' OFFLINE'))).join(); await z.settle(Number(process.argv[3] ?? 700)); A.leave(); await z.settle(300)
console.log(mode, 'refusals', refused, '| Ben has', z.read(B), '| Ben was told stored =', heard, '| snap q', (await st.get('snap'))?.q)
await z.settle(20000)
console.log(mode, '20 s later snap q', (await st.get('snap'))?.q); B.leave(); await z.settle(200)
const D = new z.Client(ben).join(); await z.settle(1500); console.log(mode, 'Dora, next in the room:', z.read(D)); process.exit()
