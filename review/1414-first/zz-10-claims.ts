// what a view-only copy can do with `need`: (a) a claim that the room holds everything, for good, sent while Ann is there;
// (b) `vv: {}` over and over: the whole document again and again, from everybody
import * as z from './lib/zz-common.ts'
console.warn = () => {}
const { doc, ann, ben } = await z.files(), st = (z.relayOf(doc).state as any).storage, put = st.put
const looked = await z.visit(ben)
if (process.argv[2] === 'claim') {
  const B = new z.Client(looked).join(), R = new z.Client(z.reader(ben)).join(); await z.settle(800)
  const vv: any = {}; for (const a of Object.keys((B.session as any).state.vv)) vv[a] = 1e15
  // it learns the names of new copies from their hello, as any copy does
  const s = R.session as any, of = s.onFrame.bind(s); s.onFrame = (f: any) => { of(f); if (f.vv) for (const a of Object.keys(f.vv)) vv[a] = 1e15; if (f.t === 'hello') s.send({ t: 'need', a: 'evil', vv, stored: 1e300 }) }
  const A = new z.Client(z.edited(ann, z.app(0, ' OFFLINE'))).join(); await z.settle(300); A.leave() // before hers is stored
  await z.settle(16000)
  console.log('Ben has', z.read(B), '| believes the room keeps number', (B.session as any).roomQ, '| lacks', (B.session as any).roomLacks, '| snap q', (await st.get('snap'))?.q)
  B.cut(); await z.settle(16000); console.log('after a new connection too: snap q', (await st.get('snap'))?.q)
  const bf = B.file(); B.leave(); R.leave(); await z.settle(300)
  let D = new z.Client(ben).join(); await z.settle(1200); console.log('Dora:', z.read(D)); D.leave()
  await z.visit(bf); D = new z.Client(ben).join(); await z.settle(1200); console.log('after Ben opened his file again, the reader gone:', z.read(D))
} else if (process.argv[2] === 'hello') {
  const f = z.heavy(ann, 1000), cs = Array.from({ length: 4 }, () => new z.Client(z.edited(f, z.app(0, 'x'))).join()), R = new z.Client(z.reader(ben)).join()
  await z.settle(14000); const b = z.count(doc)
  const t = setInterval(() => (R.session as any).send({ t: 'hello', a: 'evil' + Math.random(), vv: {}, p: { name: 'x', color: '#000' } }), 2000)
  await z.settle(20000); clearInterval(t); const c = z.count(doc)
  console.log(`4 copies, 1 MB, 10 made-up greetings in 20 s: ${c.fork - b.fork} whole documents sent, ${c.forkKB - b.forkKB} KB up`)
} else {
  const f = z.heavy(ann, 1000), cs = Array.from({ length: 4 }, () => new z.Client(z.edited(f, z.app(0, 'x'))).join()), R = new z.Client(z.reader(ben)).join()
  await z.settle(14000); const b = z.count(doc)
  const t = setInterval(() => (R.session as any).send({ t: 'need', a: 'evil' + Math.random(), vv: {} }), 1000)
  await z.settle(40000); clearInterval(t); const c = z.count(doc)
  console.log(`4 copies, 1 MB, 40 small frames of a view-only copy in 40 s: ${c.fork - b.fork} whole documents sent, ${c.forkKB - b.forkKB} KB up, ${3 + 1} times that down`)
}
process.exit()
