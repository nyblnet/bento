import * as X from './lib.mjs'
// "Open". Ann makes it "Done", Cem makes it "Open" again. Bob was away meanwhile and typed in ANOTHER cell. All are back and have heard all.
// Then one more person writes in that cell, with everybody there.
for (const n of [1, 3]) for (const who of ['Ann', 'Bob']) for (const w of ['Done', 'Late']) {
  const [net, ann, bob, cem] = X.room(['Ann', 'Bob', 'Cem'], X.base([['Task', 'State', 'Who'], ['Rent', 'Open', ''], ['Food', 'Open', '']]))
  net.leave(bob); for (let i = 0; i < n; i++) X.cell(bob, 2, 2, `Bob${i || ''}`)
  X.cell(ann, 1, 1, 'Done'); net.settle(X.first); X.cell(cem, 1, 1, 'Open'); net.settle(X.first)
  X.back(net, bob); net.settle(X.first)
  const before = X.J(X.grid(ann)[1]) + ' ' + X.alike(net), t0 = net.people.map((p) => p.told.length)
  const p = { Ann: ann, Bob: bob }[who]
  X.cell(p, 1, 1, w); net.settle(X.first)
  console.log(`Bob typed ${n} times; then ${who} types “${w}”: there is ${X.J(X.grid(ann)[1][1])}  (before: ${before}) told: ${X.J(net.people.map((q, i) => [q.name, ...X.told(q).slice(t0[i])]))}`)
}
// the same with a title that Bob, away, empties as well
{
  const [net, ann, bob, cem] = X.room(['Ann', 'Bob', 'Cem'])
  const title = (p, t) => X.act(p, () => { X.page(p).title = t })
  net.leave(bob); title(bob, 'x'); title(bob, 'xy'); title(bob, '')
  title(ann, 'Plan'); net.settle(X.first); title(cem, ''); net.settle(X.first); X.back(net, bob); net.settle(X.first)
  title(ann, 'Plan'); net.settle(X.first)
  console.log(`title: Ann “Plan”, Cem empties it, Bob away emptied the old one; then Ann types “Plan” again: ${X.J(X.page(ann).title)} told ${X.J(net.people.map(X.told))}`)
}
if (X.errors.length) console.log(X.errors)
