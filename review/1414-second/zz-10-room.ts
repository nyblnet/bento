// a document that fits one frame, and waiting edits that do not fit beside it
import * as z from './lib/zz-common.ts'
console.warn = () => {}; console.info = () => {}
const which = process.argv[2] ?? 'now', KB = Number(process.argv[3] ?? 1150), W = Number(process.argv[4] ?? 380000), dir = which === 'now' ? '../' : `./zz-${which}/`
const K = { Session: (await import(`${dir}slides/src/sync/session.ts`) as any).SyncSession, Transport: (await import(`${dir}kernel/src/sync/online.ts`) as any).OnlineTransport }
const { doc, ann, ben } = await z.files(), big = z.heavy(ann, KB), st = (z.relayOf(doc).state as any).storage
const A = new z.Client(big, K).join(), B = new z.Client({ ...ben, slides: big.slides }, K).join(); await z.settle(9000)
const r0 = z.relayOf(doc).refusals.length, q0 = (await st.get('snap'))?.q
A.session.send({ t: 'ops', a: A.session.actor, ops: [{ a: 'gone', s: 1, l: 50, op: 'set', sl: 's1', el: 's1\u001fnever', k: 'alt', v: 'x'.repeat(W) }] }); await z.settle(1500)
A.leave(); await z.settle(300)
// Carl brings something only a snapshot can bring
const carl = z.edited({ ...ben, slides: big.slides }, z.app(1, ' CARL')); const t0 = performance.now(); const C = new z.Client(carl, K).join(); await z.settle(16000)
console.log(which, `document ${KB} KB, waiting ${W}: Ben has Carl's:`, z.read(B)?.includes('CARL'), '| snapshot in the room: q', q0, '→', (await st.get('snap'))?.q, '| refused:', z.relayOf(doc).refusals.slice(r0).map((r: any) => r.code).join() || 'none', '| Carl\'s notices', JSON.stringify(C.notices.map((n: any) => n.code ?? n.kind ?? n)).slice(0, 160)); B.leave(); C.leave(); await z.settle(300)
const D = new z.Client({ ...ben, slides: big.slides }, K).join(); await z.settle(5000); console.log('   Dora, later, alone:', z.read(D)?.includes('CARL') ? 'has Carl\'s words' : 'LACKS Carl\'s words'); process.exit()
