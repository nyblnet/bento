import * as X from './lib.mjs'
// Two people. Bob is away and types in another cell. Ann makes "Open" "Done", types elsewhere in the table, [closes the file and opens it], makes it "Open" again. Both meet, all heard. Then Bob writes there.
for (const closed of [false, true]) for (const w of ['Done', 'Late']) {
  const [net, ann, bob] = X.room(['Ann', 'Bob'], X.base([['Task', 'State', 'Who'], ['Rent', 'Open', ''], ['Food', 'Open', '']]))
  net.leave(bob); for (let i = 0; i < 6; i++) X.cell(bob, 2, 2, `Bob${i}`)
  X.cell(ann, 1, 1, 'Done'); X.cell(ann, 1, 2, 'Ann'); if (closed) X.again(ann); X.cell(ann, 1, 1, 'Open')
  X.back(net, bob); net.settle(X.first)
  const before = X.J(X.grid(ann)) + X.alike(net), t = ann.told.length
  X.cell(bob, 1, 1, w); net.settle(X.first)
  console.log(`${closed ? 'opened again' : 'not closed  '} Bob types “${w}”: there is ${X.J(X.grid(ann)[1][1])}; Ann told ${X.J(X.told(ann).slice(t))} Bob told ${X.J(X.told(bob))}   before ${before}`)
}
