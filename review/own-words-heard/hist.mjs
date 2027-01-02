// A file saved by one build, closed, and opened by another (n: the new version, a: a0ebd74cc, o: the parent)
import * as X from './lib.mjs'
const S = '/tmp/claude-0/s/728445215933/scratchpad', D = { n: 'rdnew', a: 'rda0', o: 'rdold' }, M = {}
for (const v in D) M[v] = { Store: (await import(`${S}/${D[v]}/spaces/src/store.ts`)).Store, Sync: (await import(`${S}/${D[v]}/spaces/src/sync/session.ts`)).SyncSession }
let V = 'n'
X.Person.prototype.open = function (file) { this.stood = new Map(); this.me(); const m = M[V]; this.store = new m.Store(JSON.parse(JSON.stringify(file))); this.session = new m.Sync(this.store); this.session.onWordsLost = (l) => this.told.push(...l); this.session.addTransport((_, on) => { this.send = on; return { kind: 'line', send: (f) => this.net.post(this, f), close() {} } }) }
for (const [a, b] of ['nn', 'aa', 'oo', 'an', 'on', 'na', 'no'].map((x) => [...x])) {
  const out = []
  for (const what of ['word', 'title', 'row', 'clear', 'toggle']) {
    V = a; const [net, ann, bob] = X.room(['Ann', 'Bob'])
    if (what === 'toggle') { X.cell(ann, 1, 1, 'Done'); net.settle(X.first) }
    net.leave(ann)
    if (what === 'word') X.cell(ann, 1, 1, 'HERS'); if (what === 'title') X.act(ann, () => { X.page(ann).title = 'HERS' }); if (what === 'row') X.step(ann, (t) => t.splice(1, 0, ['HERS', ''])); if (what === 'clear') X.cell(ann, 1, 0, ''); if (what === 'toggle') X.cell(ann, 1, 1, 'd')
    V = b; X.again(ann); V = a
    for (let i = 0; i < 9; i++) if (what === 'title') X.act(bob, () => { X.page(bob).title = i % 2 ? 'x' : 'Page' }); else X.cell(bob, 2, 1, `B${i}`)
    X.back(net, ann); net.settle(X.first)
    const j = X.J(bob.doc.pages[0]), g = X.grid(bob), fine = what === 'clear' ? g[1][0] === '' : what === 'toggle' ? g[1][1] === 'd' : what === 'title' ? X.page(bob).title === 'HERS' : g.flat().includes('HERS')
    out.push(`${what}: ${fine ? 'stands' : ann.told.length ? 'told' : 'GONE, not told'}`)
  }
  console.log(`saved by ${D[a]}, opened by ${D[b]}: ${out.join(' · ')}`, X.errors.splice(0))
}
