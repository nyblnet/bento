// 1.3.2 opens, saves and rejoins with a file whose state has `wait`
import * as z from './lib/zz-common.ts'
console.warn = () => {}; console.info = () => {}
const from = process.argv[2] ?? 'now'
const kit = async (w: string) => { const dir = w === 'now' ? '../' : `./zz-${w}/`; return { Session: (await import(`${dir}slides/src/sync/session.ts`) as any).SyncSession, Transport: (await import(`${dir}kernel/src/sync/online.ts`) as any).OnlineTransport } }
const N = await kit(from), O = await kit('v132')
const { doc, ann, ben } = await z.files(), st = (z.relayOf(doc).state as any).storage
// Ann offline: a box; reopened, typed in; only the typing reaches the room (her snapshot does not)
const mine = z.edited(ann, (d: any) => d.slides[0].elements.push(z.textEl('n', 'box'))); const later = new z.Client(mine, N); let ops: any[] = []
later.session.addTransport(() => ({ send: (f: any) => { if (f.t === 'ops') ops.push(...f.ops) }, close() {} })); later.edit((d: any) => { d.slides[0].elements[2].html = 'box typed'; d.slides[0].elements[2].x = 77 }); later.session.flush(); await z.settle(200)
const annFile = later.file()
const B = new z.Client(ben, N).join(); await z.settle(800); B.session.applyRemote(z.copy(ops)); await z.settle(200); const bf = B.file()
console.log(from, `edits ${ops.length}, waits in Ben's file ${bf.collab.sync.wait?.length ?? 0}`)
z.write(B, 1, ' b'); B.session.tr; await B.tr.uploadSnapshot(B.tr.seq); await z.settle(1500); console.log('  room snap q', (await st.get('snap'))?.q)
const old = new z.Client(bf, O).join(); await z.settle(1500); z.write(old, 1, ' OLD'); await z.settle(1000); const of = old.file(); console.log('  1.3.2 sees', z.read(old), '| Ben sees', z.read(B), '| wait in its file', of.collab.sync.wait?.length ?? 0)
old.leave(); await z.settle(300); const off = z.copy(of), o2 = new z.Client(off, O); o2.edit((d: any) => { d.slides[0].elements[0].html += ' OFFLINE' }); const o3 = new z.Client(o2.file(), O).join(); await z.settle(2500)
console.log('  1.3.2 again, after an edit offline:', z.read(o3), '| Ben', z.read(B))
const A = new z.Client(annFile, N).join(); await z.settle(9000)
const x = (c: any) => c.doc.slides[0].elements[2]?.x
console.log('  Ann comes back. Ann:', z.read(A), x(A), '\n     Ben:', z.read(B), x(B), '\n     1.3.2:', z.read(o3), x(o3)); for (const c of [A, B, o3]) c.leave(); await z.settle(300)
const f = new z.Client(ann, O).join(); await z.settle(2500); console.log('     1.3.2, new from the room:', z.read(f), x(f)); process.exit()
