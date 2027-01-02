import * as X from './lib.mjs'
// Ann and Bob have a table on the page that Cem, away, has not heard of. Each of them, away, writes in it; Cem deletes the page. All meet: the page is gone.
// [Ann closes her file and opens it.] Cem takes the deletion back.
for (const same of [true, false]) for (const closed of [0, 1]) for (const kind of ['table', 'caption']) {
  const [net, ann, bob, cem] = X.room(['Ann', 'Bob', 'Cem'])
  net.leave(cem)
  X.act(ann, () => X.page(ann).blocks.push({ id: 't2', type: 'table', rows: [['x', 'y'], ['', '']], html: '' }, { id: 'i2', type: 'image', src: '', caption: '' })); net.settle(X.first)
  net.leave(ann); net.leave(bob)
  const put = (p, v, c) => { if (kind === 'table') X.step(p, (t) => { t[1][c] = v }, 't2'); else X.act(p, () => { X.block(p, 'i2').caption = v }) }
  put(ann, 'ANN', 0); for (const w of ['1', '2', '3', 'BOB']) put(bob, w, same ? 0 : 1)
  X.delPage(cem); X.back(net, ann, cem); net.settle(X.first); X.back(net, bob); net.settle(X.first)
  const mid = X.J(X.told(ann)), gone = net.people.every((p) => !X.page(p))
  for (let i = 0; i < closed; i++) { X.again(ann); net.settle(X.first) }
  X.undo(cem); net.settle(X.first)
  const show = (p) => X.J(kind === 'table' ? X.grid(p, 't2')[1] : X.block(p, 'i2')?.caption)
  console.log(`${kind}, ${same ? 'same place' : 'another cell'}${closed ? ', Ann closed and opened' : ''}: ${gone ? 'page gone' : '??'}; told then ${mid}; page back: Ann ${show(ann)} Bob ${show(bob)} Cem ${show(cem)} alike ${X.alike(net)}; Ann told ${X.J(X.told(ann))}`, X.errors.splice(0))
}
