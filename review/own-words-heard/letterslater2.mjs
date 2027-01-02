import * as X from './lib.mjs'
// Ann types in a line, away [closes her file and opens it]. Bob, away, deletes the line and takes that back some times. Cem deletes the page.
// Ann and Cem meet, then Bob comes: his line goes to what is kept of the deleted page. Then Cem takes the deletion back.
for (const closed of [false, true]) for (const wait of ['', ' (the file saved before the letters went in)']) {
  if (wait && !closed) continue
  const [net, ann, bob, cem] = X.room(['Ann', 'Bob', 'Cem']), line = (p) => X.block(p, 'L')?.html
  net.leave(cem); X.act(bob, () => X.page(bob).blocks.push({ id: 'L', type: 'p', html: 'line' })); net.settle(X.first); net.leave(ann); net.leave(bob)
  X.act(ann, () => { X.block(ann, 'L').html = 'line HERS' }); if (closed) X.again(ann)
  for (let i = 0; i < 6; i++) { X.act(bob, () => { X.page(bob).blocks = X.page(bob).blocks.filter((b) => b.id !== 'L') }, 'page'); X.undo(bob) }
  X.delPage(cem)
  X.back(net, ann, cem); net.settle(X.first); net.back(bob); while (net.step(X.first)); if (wait) ann.file(); net.settle(X.first)
  const gone = net.people.every((p) => !X.page(p)), limbo = net.people.map((p) => p.session.state.limbo['p0\u001fL']?.html)
  X.undo(cem); net.settle(X.first)
  const now = net.people.map(line)
  X.act(bob, () => { X.page(bob).title = 'on' }); net.settle(X.first)
  console.log(`${closed ? 'closed and opened' : 'not closed'}${wait}: page gone ${gone}, kept of it ${X.J(limbo)}; page back ${X.J(now)}; alike ${X.alike(net)}; Ann told ${X.J(X.told(ann))}`, X.errors.splice(0))
}
