import * as X from './lib.mjs'
// Ann, away, clears a column of a table that Bob and she filled together, and types one word; closes the file and opens it. Bob types in another cell meanwhile.
for (const [rows, cols] of [[100, 3], [200, 3], [300, 3], [350, 3], [390, 3], [390, 4]]) {
  const [net, ann, bob] = X.room(['Ann', 'Bob'], X.base(Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''))))
  X.step(bob, (t) => t.forEach((r, i) => { for (let k = 0; k < cols - 1; k++) r[k] = `v${i} ${k}` })); net.settle(X.first)
  net.leave(ann)
  X.step(ann, (t) => t.forEach((r) => { for (let k = 1; k < cols - 1; k++) r[k] = '' })); X.cell(ann, 0, cols - 1, 'HERS')
  const f = ann.file(); X.again(ann, f)
  for (let i = 0; i < 9; i++) X.cell(bob, 5, cols - 1, `Bob${i}`)
  X.back(net, ann); net.settle(X.first)
  const g = X.grid(bob)
  console.log(`${rows} rows, ${(cols - 2) * rows} cells cleared: note ${X.J(f.collab.own?.marks ?? '').length} characters; her word ${g.flat().includes('HERS') ? 'is there' : 'IS GONE'}, cleared cells back: ${g.filter((r) => r[1]).length}; told ${X.told(ann).length}`)
}
for (const fr of [500, 700, 760, 900]) { // words typed where a word stood before by somebody else, and typed again (not new there)
  const [net, ann, bob] = X.room(['Ann', 'Bob'], X.base(Array.from({ length: fr / 2 }, (_, i) => [`r${i}`, 'x', 'y'])))
  X.step(bob, (t) => t.forEach((r) => { r[1] = 'open'; r[2] = 'open' })); net.settle(X.first)
  net.leave(ann); X.step(ann, (t) => t.forEach((r) => { r[1] = 'x'; r[2] = 'y' }))
  const f = ann.file(); X.again(ann, f); for (let i = 0; i < 9; i++) X.cell(bob, 5, 0, `Bob${i}`)
  X.back(net, ann); net.settle(X.first)
  console.log(`${fr} cells set back to what stood there: note ${X.J(f.collab.own?.marks ?? '').length}; ${X.grid(bob).filter((r) => r[1] === 'x').length} of ${fr / 2} rows as she made them; told ${X.told(ann).length}`)
}
