import * as X from './lib.mjs'
// As limboclose (Ann's word in another cell / caption of a table Cem never heard of; Cem deletes the page), with every way of meeting:
// files opened again before they meet (whole states go over the wire), a fourth who comes later with an old file, the page put back before / after Dee comes, or Ann and Bob both lack something
const S = '/tmp/claude-0/s/728445215933/scratchpad', M = {}, O = (process.env.O ?? '').split(',')
for (const v of ['rdnew', 'rdold']) M[v] = { Store: (await import(`${S}/${v}/spaces/src/store.ts`)).Store, Sync: (await import(`${S}/${v}/spaces/src/sync/session.ts`)).SyncSession }
X.Person.prototype.open = function (file) { this.stood = new Map(); this.me(); const m = M[O.includes(this.name) ? 'rdold' : 'rdnew']; this.store = new m.Store(JSON.parse(JSON.stringify(file))); this.session = new m.Sync(this.store); this.session.onWordsLost = (l) => this.told.push(...l); this.session.addTransport((_, on) => { this.send = on; return { kind: 'line', send: (f) => this.net.post(this, f), close() {} } }) }
for (const reopen of ['', 'ann', 'bob', 'ann bob cem']) for (const dee of ['none', 'before', 'after']) for (const who of ['cem', 'all late']) {
  if (who === 'cem' && reopen.includes('cem')) continue
  const doc = X.base(), [net, ann, bob, cem] = X.room(['Ann', 'Bob', 'Cem'], doc), P = { ann, bob, cem }
  net.leave(cem)
  X.act(ann, () => X.page(ann).blocks.push({ id: 't2', type: 'table', rows: [['x', 'y', 'z'], ['', '', '']], html: '' }, { id: 'i2', type: 'image', src: '', caption: '' })); net.settle(X.first)
  const old = ann.file(); delete old.collab.own
  net.leave(ann); net.leave(bob)
  X.step(ann, (t) => { t[1][0] = 'ANN' }, 't2'); for (let i = 0; i < 4; i++) X.step(bob, (t) => { t[1][1] = `BOB${i}` }, 't2')
  X.act(ann, () => { X.block(ann, 'i2').comments = [{ id: 'ra', author: 'Ann', at: 't', text: 'ANN R' }] }); for (let i = 0; i < 3; i++) X.act(bob, () => { X.block(bob, 'i2').comments = [{ id: 'rb', author: 'Bob', at: 't', text: `BOB R${i}` }] })
  X.delPage(cem)
  for (const n of reopen.split(' ').filter(Boolean)) X.again(P[n])
  X.back(net, cem); X.back(net, ann); X.back(net, bob); net.settle(X.first)
  const join = () => { const d = new X.Person(net, 'Dee', old); net.people.push(d); X.pass(60000); d.me().session.hello(); net.settle(X.first) }
  if (dee === 'before') join()
  if (who === 'all late') { for (const p of [ann, bob, cem]) { X.again(p); net.settle(X.first) } X.act(cem, () => { cem.doc.pages.push({ id: 'pz', title: 'z', blocks: [] }) }) }
  // the page comes back: by Cem's undo, or, when his window was closed, put in once more as it was in the old file
  if (who === 'cem') X.undo(cem); else X.act(cem, () => { const p = JSON.parse(JSON.stringify(doc.pages[0])); cem.doc.pages.unshift(p) })
  net.settle(X.first); if (dee === 'after') join(); net.settle(X.first)
  const j = net.people.map((p) => X.J(X.page(p)?.blocks.filter((b) => b.id === 't2' || b.id === 'i2').map((b) => b.rows?.[1] ?? b.comments?.map((c) => c.text)))), ok = X.alike(net) && ['ANN', 'BOB3', 'ANN R', 'BOB R2'].every((w) => j[0].includes(`"${w}"`))
  console.log(ok ? 'ok ' : 'NOT', `[${reopen}] Dee ${dee}, ${who}: ${ok ? '' : `${[...new Set(j)].join(' | ')} alike ${X.alike(net)} told ${X.J(net.people.map(X.told))}`}`, X.errors.splice(0))
}
