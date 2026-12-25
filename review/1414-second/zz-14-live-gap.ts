// real sessions: a gap that a lost frame made; Ben saves meanwhile; everybody meets again. And: how long does the gap last?
import * as z from './lib/zz-common.ts'
console.warn = () => {}; console.info = () => {}
const which = process.argv[2] ?? 'now', dir = which === 'now' ? '../' : `./zz-${which}/`
const K = { Session: (await import(`${dir}slides/src/sync/session.ts`) as any).SyncSession, Transport: (await import(`${dir}kernel/src/sync/online.ts`) as any).OnlineTransport }
const { doc, ann, ben } = await z.files()
const A = new z.Client(ann, K).join(), B = new z.Client(ben, K).join(); await z.settle(1000)
// a slide that Ben deletes while Ann adds a box there; the frame before Ann's box is late for Ben
A.edit((d: any) => d.slides.push({ ...z.copy(d.slides[0]), id: 't', elements: [] })); await z.settle(800)
const real = B.session.applyRemote.bind(B.session), held: any[] = []; B.session.applyRemote = (ops: any[]) => { const now = ops.filter((o) => !(o.op === 'set' && o.k === 'title')); held.push(...ops.filter((o) => !now.includes(o))); if (now.length) real(now) }
A.edit((d: any) => { d.title = 'new title' }); A.session.flush(); A.edit((d: any) => d.slides[1].elements.push(z.textEl('k', 'ANN\'S BOX')))
await z.settle(60); for (let i = 0; i < 4; i++) B.edit((d: any) => { d.slides[0].elements[1].x = i + 1; }), B.session.flush(); let gone: any
B.edit((d: any) => { gone = d.slides.splice(1, 1)[0] }); B.session.flush(); await z.settle(1200)
const file = B.file(), w = file.collab.sync.wait; B.leave(); if (process.argv[3]) A.leave(); await z.settle(300)
const B2 = new z.Client(file, K).join(); await z.settle(1500); B2.edit((d: any) => d.slides.push(gone)); await z.settle(4000)
const s = (c: any) => c.doc.title + ' ' + c.doc.slides.map((x: any) => `${x.id}[${x.elements.map((e: any) => e.html).join('|')}]`).join(' ')
console.log(which, '| held', held.length, '| in Ben\'s file waits', JSON.stringify(w)?.slice(0, 150)); await B2.tr.uploadSnapshot(B2.tr.seq); await z.settle(1500); const D = new z.Client(ann, K).join(); await z.settle(3000); console.log('  Dora, from the room:', s(D)); if (process.argv[3]) { const A2 = new z.Client(A.file(), K).join(); await z.settle(9000); console.log('  Ann, back from her file:', s(A2), '\n  Ben then:', s(B2)) }
console.log('  Ann:', s(A), '\n  Ben:', s(B2)); process.exit()
