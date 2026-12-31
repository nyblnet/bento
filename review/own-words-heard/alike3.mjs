import * as X from './lib.mjs'
// as alike.mjs, and Ann and Bob have typed elsewhere in the table as well; and as a property / a caption, that Bob changed there and back
for (const other of ['none', 'Ann typed elsewhere', 'Cem typed elsewhere']) {
  const [net, ann, bob, cem] = X.room(['Ann', 'Bob', 'Cem'], X.base([['Task', 'State', 'Who'], ['Rent', 'Open', ''], ['Food', 'Open', '']]))
  net.leave(bob); for (let i = 0; i < 9; i++) X.cell(bob, 2, 2, `Bob${i}`)
  X.cell(ann, 1, 1, 'Done'); net.settle(X.first); X.cell(cem, 1, 1, 'Open'); if (other[0] === 'A') X.cell(ann, 1, 2, 'A'); if (other[0] === 'C') X.cell(cem, 1, 2, 'C'); net.settle(X.first)
  X.back(net, bob); net.settle(X.first)
  X.cell(ann, 1, 1, 'Done'); net.settle(X.first); const one = X.grid(ann)[1][1]
  X.cell(ann, 1, 1, 'Done'); net.settle(X.first)
  console.log(`${other}: Ann types “Done”: ${one}; and once more: ${X.grid(ann)[1][1]}; told ${X.J(net.people.map(X.told))}`)
}
