import * as X from './lib.mjs'
// Bob puts in a line while Cem is away. Ann types a word of hers in it. Cem comes back and is sent Bob's line (Ann gets that, too: she has it).
// Ann takes her own word out again. Then she deletes the page and takes that back (or the line, and then makes a new page).
for (const way of ['deletes the page, undo', 'deletes the line, undo, makes a new page', 'nothing']) {
  const [net, ann, bob, cem] = X.room(['Ann', 'Bob', 'Cem'])
  const line = (p) => X.block(p, 'L')?.html
  net.leave(cem)
  X.act(bob, () => X.page(bob).blocks.splice(1, 0, { id: 'L', type: 'p', html: 'Buy bread and milk' })); net.settle(X.first)
  X.act(ann, () => { X.block(ann, 'L').html = 'Buy bread and apples and milk' }); net.settle(X.first)
  net.back(cem); while (net.step(X.first)); X.pass(100); while (net.step(X.first));
  X.act(ann, () => { X.block(ann, 'L').html = 'Buy bread and milk' })
  if (way[12] === 'p') { X.delPage(ann); X.undo(ann) }
  if (way[12] === 'l') { X.act(ann, () => { const l = X.page(ann).blocks; l.splice(l.findIndex((b) => b.id === 'L'), 1) }, 'page'); X.undo(ann); X.act(ann, () => ann.doc.pages.push({ id: 'p9', title: 'New', blocks: [] })) }
  const at = line(ann); while (net.step(X.first)); net.settle(X.first)
  console.log(`${way}: she has “${at}”, in the end all “${line(bob)}” alike ${X.alike(net)} told ${X.J(net.people.map(X.told))}`, X.errors.splice(0))
}
