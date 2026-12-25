// more than 200 frames in 10 s on one socket: the relay drops the rest without a word, but still answers `ping`
import * as z from './lib/zz-common.ts'
const { doc, ann, ben } = await z.files()
const looked = await z.visit(ben), st = (z.relayOf(doc).state as any).storage
const B = new z.Client(looked).join(); await z.settle(600)
const A = new z.Client(z.edited(ann, z.app(0, ' OFFLINE')))
let sent = 0; const { uploadSnapshot } = z.OnlineTransport.prototype as any
;(z.OnlineTransport.prototype as any).uploadSnapshot = async function (q: number, o: boolean) { if (this === A.tr && !sent) { sent++; for (let i = 0; i < 200; i++) A.session.pushPresence(); await z.settle(200) } return uploadSnapshot.call(this, q, o) }
A.join(); await z.settle(3000)
console.log('Ann owes:', (A.session as any).roomLacks, 'forkPending', (A.session as any).forkPending, '| Ben believes q', (B.session as any).roomQ, '| in the room: snap q', (await st.get('snap'))?.q)
A.leave(); await z.settle(15000); console.log('15 s later: snap q', (await st.get('snap'))?.q); B.leave(); await z.settle(200)
const D = new z.Client(ben).join(); await z.settle(1500); console.log('Dora:', z.read(D)); process.exit()
