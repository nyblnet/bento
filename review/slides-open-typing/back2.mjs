import * as X from './slib.mjs'
const { J, P } = X
const put = (net, ann, g) => { X.act(ann, (x) => { P.bringBack(x, g) }, 'slides'); net.settle(X.first) }
{ const [net, ann, bob] = X.room(['Ann', 'Bob']); net.leave(ann); net.leave(bob)
  X.act(ann, () => { X.on(ann, 'b3').html = 'three ANNA' }); X.drop(bob, 'b3'); X.meet(net); const g = X.gone(ann), one = X.says(net)
  X.live(net, 20000); X.dropSlide(bob, 's2'); X.live(net, 20000); const two = X.says(net)
  put(net, ann, g); console.log('he deletes her box, she is told', one, '; later he deletes the slide, told', two, '; she puts her words back:', /ANNA/.test(J(ann.doc.slides)) ? 'there' : 'NOWHERE', 'still gone', g.filter((x) => P.isGone(ann.doc, x)).length) }
{ const [net, ann, bob] = X.room(['Ann', 'Bob']); net.leave(ann); net.leave(bob)
  X.act(ann, () => { X.on(ann, 'b3').html = 'three ANNA' }); X.drop(bob, 'b3'); X.meet(net); const g = X.gone(ann); put(net, ann, g); X.live(net, 20000); X.drop(bob, 'b3'); X.live(net, 20000)
  console.log('put back, and he deletes it again after 20 s: told of a second?', ann.told.filter((x) => x.gone).length - g.length, X.texts(ann)); const h = X.gone(ann); put(net, ann, h); put(net, ann, h); console.log('   put back twice in a row:', X.texts(ann), X.alike(net)) }
// Bob deletes one of two boxes that say the same; takes it back; meanwhile she deletes the other
{ const d = X.deck(); d.slides[0].elements[0].html = 'TODO'; const [net, ann, bob] = X.room(['Ann', 'Bob'], d); net.leave(ann); net.leave(bob)
  X.act(ann, () => { X.on(ann, 'b3').html = 'TODO' }); X.drop(bob, 'b3'); X.meet(net); const g = X.gone(ann); X.drop(ann, 'b1'); X.undo(bob); net.settle(X.first); X.live(net, 5000)
  console.log('two boxes say TODO: his deletion taken back, the other one deleted by her: notice stays', g.filter((x) => P.isGone(ann.doc, x)).length, X.on(ann, 'b3')?.html) }
// flaky: her file is opened again, and the line comes up twice for a moment
for (const moments of [1, 2]) { const [net, ann, bob] = X.room(['Ann', 'Bob']); net.leave(ann); X.act(ann, () => { X.sl(ann, 's2').notes = 'ANNA' }); X.again(ann)
  for (let i = 0; i < moments; i++) { net.back(ann); net.live(2000, X.first, 99999); if (!i) X.dropSlide(bob, 's2'); net.leave(ann); net.live(12000) }
  net.back(ann); net.settle(X.first); console.log(`her file opened again, the connection comes ${moments}x for 2 s, he deletes the slide meanwhile: told`, X.says(net), 'slide', !!X.sl(ann, 's2')) }
