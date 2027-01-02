// one edit of a kind this version does not know, after a gap: can the person still save? (real sessions, real relay)
import * as z from './lib/zz-common.ts'
console.warn = () => {}; console.info = () => {}
const which = process.argv[2] ?? 'now', dir = which === 'now' ? '../' : `./zz-${which}/`
const K = { Session: (await import(`${dir}slides/src/sync/session.ts`) as any).SyncSession, Transport: (await import(`${dir}kernel/src/sync/online.ts`) as any).OnlineTransport }
const { doc, ann, ben } = await z.files()
const A = new z.Client(ann, K).join(), B = new z.Client(ben, K).join(); await z.settle(1000)
const t = (n: string, f: () => any) => { try { const x = f(); console.log(`  ${n}: ok ${x ?? ''}`) } catch (e: any) { console.log(`  ${n}: THROWS ${String(e).slice(0, 90)}`) } }
console.log(which); t('Ben saves', () => { B.file() })
for (const [name, op] of [['a newer kind of edit, in order', { a: 'newer', s: 1, l: 50, op: 'mark', at: 7 }], ['the same after a gap', { a: 'newer', s: 3, l: 52, op: 'mark', at: 7 }]] as any) {
  A.session.send({ t: 'ops', a: A.session.actor, ops: [op] }); await z.settle(1200)
  console.log(name); t('Ben saves', () => { B.file() }); t('Ben sends a snapshot', () => { B.session.snapshot() })
}
const typed = 'ben: more'; z.write(B, 1, ' more'); await z.settle(6000)
console.log('  Ann sees Ben\'s typing after that:', z.read(A).includes('more'), typed ? '' : '')
B.leave(); A.leave(); await z.settle(300)
const D = new z.Client(ann, K); D.join(); await z.settle(2500); t('Dora joins later, and saves', () => { D.file() }); console.log('  she sees', z.read(D))
process.exit()
