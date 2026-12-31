import * as X from './lib.mjs'
for (const days of [5, 58, 62, 70]) for (const what of ['empties', 'writes another word in', 'deletes the row of']) {
  const [net, ann, bob] = X.room(['Ann', 'Bob'])
  X.cell(ann, 0, 0, 'Anna'); X.cell(ann, 2, 1, 'x'); net.settle(X.first)
  for (let i = 0; i < days; i++) { X.again(ann); X.act(ann, () => { X.block(ann, 'b1').html = `day ${i}` }); net.settle(X.first) }
  X.again(ann); net.settle(X.first)
  X.step(bob, (t) => { if (what[0] === 'd') t.splice(0, 1); else t[0][0] = what[0] === 'e' ? '' : 'Bob' }); net.settle(X.first)
  console.log(`${days} days: Bob, who has seen all, ${what} her cell: ${X.J(X.grid(bob))} alike ${X.alike(net)} Ann told ${X.J(X.told(ann))}`, X.errors.splice(0))
}
