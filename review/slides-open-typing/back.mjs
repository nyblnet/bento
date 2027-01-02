import * as X from './slib.mjs'
const { J, P } = X
const parked = async () => {}
const show = (p, ids) => J(p.doc.slides.map((s) => `${s.id}${s.stateOf ? `<${s.stateOf}` : ''}[${s.elements.map((e) => `${e.id}${e.parentId ? `^${e.parentId}` : ''}${e.component ? (e.component.main ? '*' : '+') : ''}${/ANNA/.test(J(e)) ? '!' : ''}`)}]${/ANNA/.test(s.notes) ? 'n!' : ''}`))
const run = (name, d, hers, his, between = () => {}, names = ['Ann', 'Bob']) => {
  const [net, ann, bob] = X.room(names, d); const before = show(ann); net.leave(ann); net.leave(bob); hers(ann); const wanted = show(ann); his(bob); X.meet(net)
  const g = X.gone(ann), said = X.says(net); between(net, ann, bob)
  const un = ann.store.undoStack.length
  X.act(ann, (x) => { P.bringBack(x, g) }, 'slides'); net.settle(X.first)
  const got = show(bob), ok = X.alike(net), steps = ann.store.undoStack.length - un, open = g.filter((x) => P.isGone(ann.doc, x)).length
  X.undo(ann); net.settle(X.first)
  console.log(`${name}\n   told ${said}\n   she had  ${wanted}\n   put back ${got} ${ok ? '' : 'DIFFER'} steps ${steps} still gone ${open}\n   undone   ${show(bob)} ${X.alike(net) ? '' : 'DIFFER'}`, X.errors.splice(0))
  return { net, ann, bob, g }
}
const S = X.slide, T = X.text
const states = () => X.deck([S('s1', '', [T('b1', 'one')]), S('s2', '', [T('b3', 'three')]), S('s3', '', [T('b4', 'state')], { stateOf: 's2' }), S('s4', '', [T('b5', 'last')])])
run('a slide and its state, she wrote in the state and then in the slide', states(), (p) => { X.act(p, () => { X.on(p, 'b4').html = 'state ANNA1' }); X.act(p, () => { X.on(p, 'b3').html = 'three ANNA2' }) }, (p) => X.dropSlide(p, 's2'))
run('…in the slide and then in the state', states(), (p) => { X.act(p, () => { X.on(p, 'b3').html = 'three ANNA2' }); X.act(p, () => { X.on(p, 'b4').html = 'state ANNA1' }) }, (p) => X.dropSlide(p, 's2'))
const F = { shape: 'rect', fill: '#fff', stroke: '#000', strokeWidth: 0, radius: 0, layout: { dir: 'col', gap: 10, pad: [10, 10, 10, 10] } }
const frames = () => X.deck([S('s1', '', [X.el('f', 'shape', F), T('b1', 'one', { parentId: 'f' }), T('b2', 'two', { parentId: 'f' })]), S('s2', '', [T('b3', 'three')])])
run('two boxes in a frame, he deletes the frame with what is in it', frames(), (p) => X.act(p, () => { X.on(p, 'b1').html = 'one ANNA'; X.on(p, 'b2').html = 'two ANNA' }), (p) => X.act(p, () => { X.sl(p, 's1').elements = [] }))
run('…and she named the frame', frames(), (p) => { X.act(p, () => { X.on(p, 'b1').html = 'one ANNA' }); X.act(p, () => { X.on(p, 'f').name = 'ANNA frame' }) }, (p) => X.act(p, () => { X.sl(p, 's1').elements = [] }))
run('he moves the slide\'s other box to another slide and deletes the slide', frames(), (p) => X.act(p, () => { X.on(p, 'b1').html = 'one ANNA' }), (p) => { X.act(p, () => { const b = X.C(X.on(p, 'b2')); b.id = 'moved'; delete b.parentId; X.sl(p, 's2').elements.push(b) }); X.dropSlide(p, 's1') })
const comps = () => { const main = [T('m1', 'main', { component: { id: 'c', key: 'k0', main: true }, groupId: 'g' })]; const d = X.deck([S('s1', '', main), S('s2', '', [T('b3', 'three')]), S('s3', '', [])]); let n = 0; d.slides[2].elements.push(...X.Comp.instanceOf({ id: 'c', name: '', slideId: 's1', main }, () => `i${n++}`, 10, 10)); return d }
run('a component\'s main, its slide deleted; the copy made the main', comps(), (p) => X.act(p, () => { X.on(p, 'm1').html = 'main ANNA' }), (p) => { X.dropSlide(p, 's1'); X.act(p, (d) => X.Comp.promoteCopy(d, 'c')) })
run('a component\'s main, deleted, the copy left without one', comps(), (p) => X.act(p, () => { X.on(p, 'm1').html = 'main ANNA' }), (p) => X.drop(p, 'm1'))
run('a copy with her own words', comps(), (p) => X.act(p, () => { const e = p.doc.slides[2].elements[0]; e.html = 'copy ANNA' }), (p) => X.act(p, () => { X.sl(p, 's3').elements = [] }))
run('a remark and notes on a slide that is there again without them', X.deck(), (p) => X.act(p, () => { X.sl(p, 's2').notes = 'notes two ANNA'; X.sl(p, 's2').comments = [{ id: 'r1', author: 'Ann', at: 't', text: 'ANNA r' }] }), (p) => X.dropSlide(p, 's2'), (net, a, b) => { X.undo(b); net.settle(X.first) })
run('a cell of a table, deleted, and he draws another table there', X.deck(), (p) => X.cell(p, 1, 0, 'ANNA'), (p) => X.drop(p, 'tb'), (net, a, b) => { X.act(b, () => X.sl(b, 's1').elements.push(X.table('tb9', [['a', 'b']]))); net.settle(X.first) })
