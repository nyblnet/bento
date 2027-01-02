// Real sessions + relay. Ann made a box offline; reopens the file on a slow line, takes a word out of it, closes before her snapshot is there.
import * as z from './lib/zz-common.ts'
console.warn = () => {}; console.info = () => {}
const which = process.argv[2] ?? 'now', dir = which === 'now' ? '../' : `./zz-${which}/`
const K = { Session: (await import(`${dir}slides/src/sync/session.ts`) as any).SyncSession, Transport: (await import(`${dir}kernel/src/sync/online.ts`) as any).OnlineTransport }
const holds = (x: any) => { const j = JSON.stringify(x), t = Object.values(x?.collab?.sync?.txt ?? x?.state?.txt ?? {}).map((s: any) => s.toks.map((k: any) => k.t).join('')).join('|'); return /SECRET/.test(j + t) || /S","E","C","R","E","T/.test(j) }
const { doc, ann, ben } = await z.files()
const KB = Number(process.argv[3] ?? 500), big = z.heavy(ann, KB), annH = big, benH = { ...ben, slides: big.slides }
const off = new z.Client(annH, K); off.edit((d: any) => d.slides[0].elements.push(z.textEl('n', 'plan SECRET 1'))); const mine = off.file(); off.session.stop?.()
const B = new z.Client(benH, K).join(); await z.settle(600)
const A = new z.Client(mine, K); A.join(); (async () => { while (!A.tr.ws) await z.settle(5); A.tr.ws.up = Number(process.argv[4] ?? 200) })()
await z.settle(150); A.edit((d: any) => { d.slides[0].elements[2].html = 'plan 1' }); await z.settle(Number(process.argv[5] ?? 1500))
console.log(which, '| Ann now holds it:', holds(A.file())); A.leave(); await z.settle(300)
const bf = B.file()
console.log('  Ben sees:', z.read(B), '| Ben\'s saved file holds SECRET:', holds(bf), '| waits', bf.collab.sync.wait?.length ?? 0)
await z.settle(20000)
z.write(B, 1, ' more'); await z.settle(8000)
console.log('  Ben 28 s later, his file:', holds(B.file()), 'snapshot he sends:', holds(B.session.snapshot()), '| room snap q', (await (z.relayOf(doc).state as any).storage.get('snap'))?.q); B.leave(); await z.settle(200)
const D = new z.Client(annH, K).join(); await z.settle(4000)
console.log('  Dora joins from the room; her file holds SECRET:', holds(D.file()), '| she sees', z.read(D)); D.leave()
// Ann comes back
const file = A.file(), A2 = new z.Client(file, K).join(), B2 = new z.Client(bf, K).join(); await z.settle(9000)
console.log('  Ann back:', z.read(A2) === z.read(B2) ? 'same' : 'DIFFER', '| Ben\'s file:', holds(B2.file()), z.read(B2))
process.exit()
