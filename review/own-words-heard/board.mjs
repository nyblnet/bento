import * as X from './lib.mjs'
// A table with a State column (Open, Doing, Done, empty) and free cells. Each person is away now and then. When all are back and have heard all,
// six writes follow, one after the other, everybody hearing each: each must stand, and nobody be told.
const [from, n, people] = process.argv.slice(2).map(Number); let gone = 0, notices = 0, lives = 0, writes = 0; const ex = []
const t0 = performance.now()
for (let i = from; i < from + n && performance.now() - t0 < 50000; i++, lives++) {
  X.lots(i); let s = (i * 7919 + 11) & 0x7fffffff; const rnd = (k) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % k }, pick = (l) => l[rnd(l.length)]
  const ST = ['Open', 'Doing', 'Done', ''], [net, ...ps] = X.room(['Ann', 'Bob', 'Cem', 'Dee'].slice(0, people), X.base([['Task', 'State', 'Note'], ['Rent', 'Open', ''], ['Food', 'Open', ''], ['Gas', 'Doing', '']])); let c = 0
  const write = (p) => { const r = 1 + rnd(3), k = rnd(3) ? 1 : 2, v = k === 1 ? pick(ST.filter((x) => x !== X.grid(p)[r][1])) : `n${++c}`; X.cell(p, r, k, v); return [r, k, v] }
  const hears = () => { while (net.step(() => 0)); X.pass(100); while (net.step(() => 0)); }
  for (let k = 0; k < 14; k++) { const p = pick(ps), z = rnd(10); if (z < 2) { if (p.away) net.back(p); else net.leave(p) } else if (z < 3) X.again(p); else write(p); hears() }
  for (const p of ps) if (p.away) net.back(p)
  net.settle(X.first)
  for (let k = 0; k < 6; k++) { const p = pick(ps), t = ps.map((q) => q.told.length), [r, col, v] = write(p); writes++; net.settle(X.first)
    if (X.grid(ps[0])[r][col] !== v) { gone++; ex.push(i) } if (ps.some((q, j) => q.told.length > t[j])) { notices++; ex.push(-i) } }
}
console.log(process.env.ROOT.slice(-5), people, 'people:', lives, 'lives,', writes, 'writes with everybody there:', gone, 'did not stand,', notices, 'with a notice', ex.join())
