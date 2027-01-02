import * as X from './lib.mjs'
for (const windows of [30, 62]) for (const what of ['cell', 'row']) {
  const [net, ann, bob] = X.room(['Ann', 'Bob'], X.base([['Name', 'Day'], ['', ''], ['', '']]))
  if (what === 'cell') { X.cell(ann, 1, 0, 'Anna'); X.cell(ann, 2, 1, 'Monday') } else { X.step(ann, (t) => t.push(['Anna', ''])); X.cell(ann, 1, 1, 'Monday') }
  net.settle(X.first)
  for (let i = 0; i < windows; i++) { X.again(ann); X.act(ann, () => { X.block(ann, 'b1').html = `day ${i}` }); net.settle(X.first) }
  X.again(ann); net.settle(X.first)
  const said = []
  for (let k = 0; k < 8; k++) {
    X.step(bob, (t) => { const at = t.findIndex((r) => r[0] === 'Anna'); if (at < 0) return; if (what === 'cell') t[at][0] = ''; else t.splice(at, 1) }); net.settle(X.first)
    said.push(X.J(X.grid(bob)).includes('Anna') ? 'is back' : 'gone')
  }
  console.log(`${windows} windows: Bob, who has seen all, ${what === 'cell' ? 'empties her cell' : 'deletes her row'}, eight times if need be: ${said.join(', ')}; Ann told ${X.J(X.told(ann))} alike ${X.alike(net)}`, X.errors.splice(0))
}
