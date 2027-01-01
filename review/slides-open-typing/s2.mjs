import * as X from './slib.mjs'
const { J } = X
// what of a slide or an element is told when somebody deletes it unseen: each kind of word, file kept open or opened again
for (const again of [false, true]) for (const [name, f, target] of [
  ['name of a slide', (p) => { X.sl(p, 's2').name = 'ANNA' }, 's2'], ['notes', (p) => { X.sl(p, 's2').notes = 'ANNA' }, 's2'], ['remark', (p) => { X.sl(p, 's2').comments = [{ id: 'r1', author: 'Ann', at: 't', text: 'ANNA' }] }, 's2'],
  ['alt', (p) => { X.on(p, 'b3').alt = 'ANNA' }, 'b3'], ['name of a box', (p) => { X.on(p, 'b3').name = 'ANNA' }, 'b3'], ['name of a group', (p) => { X.on(p, 'b3').groupName = 'ANNA' }, 'b3'], ['section', (p) => { X.sl(p, 's2').section = 'ANNA' }, 's2'],
  ['link', (p) => { X.on(p, 'b3').link = 'https://anna.example' }, 'b3'], ['chart label', (p) => { const o = X.C(X.on(p, 'ch').option); o.title = { text: 'ANNA' }; X.on(p, 'ch').option = o }, 'ch'], ['colour of a chart', (p) => { const o = X.C(X.on(p, 'ch').option); o.color = ['#123']; X.on(p, 'ch').option = o }, 'ch'],
  ['colour of a cell', (p) => { const r = X.C(X.on(p, 'tb').rows); r[0].cells[0].bg = '#123'; X.on(p, 'tb').rows = r }, 'tb'], ['position only', (p) => { X.on(p, 'b3').x += 5 }, 'b3'], ['bold only', (p) => { X.on(p, 'b3').html = '<b>three</b>' }, 'b3'],
]) {
  const [net, ann, bob] = X.room(['Ann', 'Bob']); net.leave(ann); net.leave(bob)
  X.act(ann, () => f(ann)); if (again) X.again(ann)
  if (/^s/.test(target)) X.dropSlide(bob, target); else X.drop(bob, target)
  X.meet(net); X.report(`${again ? 'opened again, ' : ''}${name}`, net)
}
// the same word, changed by Bob apart (not deleted)
for (const [name, f] of [['name of a group', (p, w) => { X.on(p, 'b3').groupName = w }], ['section', (p, w) => { X.sl(p, 's2').section = w }], ['link', (p, w) => { X.on(p, 'b3').link = w }], ['status owner', (p, w) => { X.sl(p, 's2').owner = w }], ['name of a box', (p, w) => { X.on(p, 'b3').name = w }], ['docinfo', (p, w) => { p.doc.meta = { author: w } }]]) {
  const [net, ann, bob] = X.room(['Ann', 'Bob']); net.leave(ann); net.leave(bob)
  X.act(ann, () => f(ann, 'ANNA')); for (const w of ['1', '2', 'BOB']) X.act(bob, () => f(bob, w)); X.meet(net); X.report(`both write: ${name}`, net)
}
