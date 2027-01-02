import * as X from './lib.mjs'
// Ann, away, types (or clears) cell by cell, closes and opens; Bob writes meanwhile.
for (const [n, k, how] of [[300, 4, 'types'], [390, 4, 'types'], [390, 5, 'types'], [390, 6, 'types'], [300, 7, 'clears'], [390, 9, 'clears']]) {
  const [net, ann, bob] = X.room(['Ann', 'Bob'], X.base(Array.from({ length: n }, () => Array.from({ length: k }, () => ''))))
  if (how === 'clears') { X.step(bob, (t) => t.forEach((r, i) => { for (let c = 0; c < k - 1; c++) r[c] = `v${i} ${c}` })); net.settle(X.first) }
  net.leave(ann)
  let c = 0; const t0 = performance.now()
  for (let i = 0; i < n; i++) for (let q = 0; q < k - 1; q++) { ann.me(); const b = X.block(ann, 'tb'), t = X.tableOf(b); t.rows[i][q] = how === 'types' ? `w${++c}` : ''; if (how === 'clears') c++; if (c % 1 === 0) { ann.store.goToPage('p0'); ann.store.commit(() => X.writeTable(b, t), { scope: 'page' }); ann.session.flush() } if (performance.now() - t0 > 25000) { i = n; break } }
  X.soon(); X.cell(ann, 5, k - 1, 'HERS')
  const f = ann.file(), size = X.J(f.collab.own?.marks ?? '').length; X.again(ann, f); const lam = ann.session.state.lamport; bob.session.state.lamport = lam + 50; X.cell(bob, 7, k - 1, 'BOB')
  X.back(net, ann); net.settle(X.first)
  const g = X.grid(bob).flat()
  console.log(`${n}x${k}, ${c} cells ${how} one by one: note ${size}; ${how === 'types' ? `words there ${g.filter((x) => /^w\d/.test(x)).length}` : `cleared cells full again ${g.filter((x) => /^v/.test(x)).length}`}; HERS ${g.includes('HERS')} told ${ann.told.length} (${Math.round(performance.now() - t0)} ms)`)
}
