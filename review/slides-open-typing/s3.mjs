import * as X from './slib.mjs'
const { J } = X
const T = (p) => p.doc.slides.map((s) => s.elements.find((e) => e.id === 'b1')?.html).filter((x) => x !== undefined)
for (const [name, hers, his] of [
  ['she retypes a box, he deletes it and takes that back', (a) => X.act(a, () => { X.on(a, 'b1').html = 'ANNA' }), (b) => { X.drop(b, 'b1'); X.undo(b) }],
  ['…she adds a word', (a) => X.act(a, () => { X.on(a, 'b1').html = 'one ANNA' }), (b) => { X.drop(b, 'b1'); X.undo(b) }],
  ['…he deletes and takes back twice', (a) => X.act(a, () => { X.on(a, 'b1').html = 'ANNA' }), (b) => { X.drop(b, 'b1'); X.undo(b); X.redo(b); X.undo(b) }],
  ['…he deletes the slide and takes that back', (a) => X.act(a, () => { X.on(a, 'b1').html = 'ANNA' }), (b) => { X.dropSlide(b, 's1'); X.undo(b) }],
  ['text made code (```) by him, she types in it', (a) => X.act(a, () => { X.on(a, 'b1').html = 'one ANNA' }), (b) => X.act(b, () => { const l = X.sl(b, 's1').elements, i = l.findIndex((e) => e.id === 'b1'); l[i] = X.M.defaultCode({ id: 'b1', content: 'one' }) })],
  ['…and she retypes it', (a) => X.act(a, () => { X.on(a, 'b1').html = 'ANNA' }), (b) => X.act(b, () => { const l = X.sl(b, 's1').elements, i = l.findIndex((e) => e.id === 'b1'); l[i] = X.M.defaultCode({ id: 'b1', content: 'one' }) })],
]) for (const bobAway of [true, false]) {
  const [net, ann, bob] = X.room(['Ann', 'Bob']); net.leave(ann); if (bobAway) net.leave(bob); hers(ann); his(bob); X.meet(net)
  X.report(`${name}${bobAway ? '' : ' (he is there)'}`, net, `b1 reads ${J(T(ann))} type ${X.on(ann, 'b1')?.type} content ${X.on(ann, 'b1')?.content ?? ''}`)
}
// a chart whose title she writes, and he changes its colour / a number apart
for (const [name, f] of [['colour', (o) => { o.color = ['#123'] }], ['a number', (o) => { o.series[0].data[0] = 7 }]]) {
  const [net, ann, bob] = X.room(['Ann', 'Bob']); net.leave(ann); net.leave(bob)
  X.act(ann, () => { const o = X.C(X.on(ann, 'ch').option); o.title = { text: 'ANNA' }; o.yAxis = { name: 'ANNA axis' }; X.on(ann, 'ch').option = o })
  for (let i = 0; i < 3; i++) X.act(bob, () => { const o = X.C(X.on(bob, 'ch').option); f(o); o.n = i; X.on(bob, 'ch').option = o }); X.meet(net)
  const l = ann.told.filter((x) => x.k === 'option')
  X.report(`she writes a chart's title, he changes ${name}`, net, `title now ${J(X.on(ann, 'ch').option.title)}; session says ${l.length}, the notice shows ${l.filter((x) => X.P.asText('option', x.mine).join() !== X.P.asText('option', ann.session.lostNow(x)?.says ?? '').join()).map((x) => J(X.P.asText('option', x.mine)))}`)
}
