import * as X from './lib.mjs'
// A table with more in it than the note has room for. What is kept of it, and what comes back, when Ann clears or moves much at once, away, and closes the file.
for (const how of ['clears', 'moves a column', 'clears and types']) {
  const n = 390, k = 8, [net, ann, bob] = X.room(['Ann', 'Bob'], X.base(Array.from({ length: n }, () => Array.from({ length: k }, () => ''))))
  X.step(bob, (t) => t.forEach((r, i) => { for (let c = 0; c < k - 2; c++) r[c] = `v${i}.${c}` })); net.settle(X.first); net.leave(ann)
  X.step(ann, (t) => t.forEach((r, i) => { for (let c = 1; c < k - 2; c++) r[c] = how[0] === 'm' ? '' : ''; if (how[0] === 'm') r[k - 1] = `v${i}.1`; if (how.endsWith('types')) r[k - 1] = `n${i}` }))
  const f = ann.file(); X.again(ann, f); for (let i = 0; i < 9; i++) X.cell(bob, 5, k - 2, `B${i}`)
  X.back(net, ann); net.settle(X.first)
  const g = X.grid(bob), full = g.filter((r) => r.slice(1, k - 2).every(Boolean)).length, none = g.filter((r) => r.slice(1, k - 2).every((x) => !x)).length
  console.log(`${how}: note ${X.J(f.collab.own?.marks ?? '').length}; rows as Bob had them ${full}, as she made them ${none}, part of each ${n - full - none}; in the last column ${g.filter((r) => r[k - 1]).length}; twice ${g.filter((r) => r[1] && r[1] === r[k - 1]).length}; told ${ann.told.length}`)
}
