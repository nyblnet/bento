// spaces holds edits back while a menu is open; snapshot() takes them in, after `mayStore` was asked
import './lib/live-room.ts'
const { Store } = await import('../spaces/src/store.ts') as any
const { SyncSession } = await import('../spaces/src/sync/session.ts') as any
const doc: any = { format: 'bento/spaces', version: 1, title: 't', home: 'p', docId: 'zz', theme: {}, pages: [{ id: 'p', title: 'P', blocks: [{ id: 'b', type: 'p', html: 'hello' }] }] }
const s = new SyncSession(new Store(doc))
const { elKey } = await import('../spaces/src/sync/crdt.ts') as any
s.mayApply = () => false // a menu is open
s.applyRemote([{ a: 'ann', s: 1, l: 50, op: 'set', el: elKey('p', 'offlineblock'), k: 'html', v: 'typed in a block nobody has' }])
console.log('mayStore (= !gapped) says', !s.gapped)
const snap = s.snapshot()
console.log('the snapshot claims ann:', snap.state.vv.ann, '| holds the words:', JSON.stringify(snap).includes('typed in'), '| gapped now', s.gapped)
process.exit()
