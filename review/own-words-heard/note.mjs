import * as X from './lib.mjs'
const { GridWatch } = await import(`${X.ROOT}/kernel/src/gridwords.ts`)
const J = JSON.stringify
// tables full of marks: rows typed, one stamp for each row, or for each cell; in the room there is, and in less
for (const [n, k, per] of [[400, 20, 'cell'], [400, 20, 'row'], [900, 26, 'cell'], [60, 3, 'cell'], [400, 1, 'row']]) {
  const w = new GridWatch(Array.from({ length: n }, () => Array(k).fill('')), [1, 'someone1']), g = w.grid
  let l = 2
  if (per === 'row') for (let i = 0; i < n; i++) { for (let c = 0; c < k; c++) g[i][c] = `w${i}.${c}`; w.local(g.map((r) => [...r]), [l++, 'myname12']) }
  else { for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) g[i][c] = `w${i}.${c}`; w.local(g, [l++, 'myname12']); let m = 9; for (const r of w.rows) for (const c of r.cells) if (c.own) c.own.r = [m++, 'myname12'] }
  const all = J(w.save()).length, bad = []; let worst = 0, least = 1
  for (const most of [300, 1000, 5000, 20000, 64000, 128000, 255700, 255900]) { const t = performance.now(), s = J(w.save(false, most)).length; worst = Math.max(worst, performance.now() - t); if (s > most) bad.push([most, s]); else if (all > most) least = Math.min(least, s / most) }
  const t = performance.now(); const v = w.save(false, 255900); const t1 = performance.now()
  const w2 = new GridWatch(g, [l, 'x1']); w2.load(g, JSON.parse(J(v))); const t2 = performance.now()
  console.log(`${n}x${k}, a stamp for each ${per}: whole ${all}; too large at ${J(bad)}; least filled ${least.toFixed(2)}; slowest save ${Math.round(worst)} ms; at 255,900: save ${Math.round(t1 - t)}, read ${Math.round(t2 - t1)} ms; marks read ${w2.rows.flatMap((r) => r.cells).filter((c) => c.own).length} of ${v[0].length}`)
}
