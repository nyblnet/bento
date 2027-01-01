// People in one deck with slides' own Store, SyncSession and the values every copy derives (derive.ts), as the editor does.
// OLD=1: all of them on main (34930f1fb)
const S = '/tmp/claude-0/s/728445215933/scratchpad', R = `${S}/rdnew`
export const OLD = !!process.env.OLD
process.env.OLD_SLIDES = `${S}/rdold`
const D = await import(`${R}/scripts/lib/own-deck.ts`)
export const { errors, lots, Net, Person, soon, pass, browsers } = D
const T = OLD ? `${S}/rdold` : R
export const { derive, deriveMemory } = await import(`${T}/slides/src/derive.ts`)
export const M = await import(`${T}/slides/src/model.ts`), Comp = await import(`${T}/slides/src/components.ts`), Lay = await import(`${T}/slides/src/layout.ts`)
export const P = await import(`${R}/slides/src/ownplaces.ts`), G = await import(`${R}/kernel/src/gonewords.ts`)
console.warn = () => {}
browsers()
export const J = JSON.stringify, C = (v) => JSON.parse(J(v)), first = () => 0
const open = Person.prototype.open
Person.prototype.open = function (file) {
  open.call(this, file)
  const mem = deriveMemory(this.store.doc); if (process.env.NODERIVE) return
  derive(this.store.doc, mem); this.store.on('doc', () => derive(this.store.doc, mem))
}
export const el = (id, type, o = {}) => ({ id, type, x: 100, y: 100, w: 400, h: 80, rotation: 0, opacity: 1, ...o })
export const text = (id, html, o = {}) => el(id, 'text', { html, fontSize: 20, fontFamily: 'x', color: '#000', align: 'left', valign: 'top', ...o })
export const rows = (r) => r.map((l) => ({ cells: l.map((html) => ({ html })) }))
export const table = (id, r, o = {}) => el(id, 'table', { columns: r[0].map(() => ({ w: 1 })), rows: rows(r), header: true, style: {}, ...o })
export const chart = (id, name = 'x', o = {}) => el(id, 'chart', { option: { xAxis: { data: ['q1', 'q2'] }, series: [{ type: 'bar', name, data: [1, 2] }] }, ...o })
export const slide = (id, notes, elements, o = {}) => ({ id, background: '#fff', transition: 'fade', notes, elements, ...o })
export const deck = (slides) => ({ format: 'bento/slides', version: 1, docId: `deck-${Math.random()}`, title: 'Deck', size: { width: 1280, height: 720 }, theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'x' }, collab: { room: 'wss://none.test/d/r', key: 'k', on: true, v: 2 },
  slides: slides ?? [slide('s1', 'say', [text('b1', 'one'), text('b2', 'two'), table('tb', [['a', 'b'], ['c', 'd'], ['e', 'f']]), chart('ch')]), slide('s2', 'notes two', [text('b3', 'three')]), slide('s3', '', [text('b4', 'four')])] })
export const room = (names = ['Ann', 'Bob', 'Cem'], d = deck()) => { const net = new Net(); net.people = names.map((n) => new Person(net, n, d, OLD)); net.settle(first); net.live(20000); return [net, ...net.people] }
export const act = (p, f, ev = 'doc') => { p.me().store.commit(() => f(p.doc), ev); p.session.flush(); soon() }
export const undo = (p, n = 1) => { p.me(); for (let i = 0; i < n; i++) p.store.undo(); p.session.flush(); soon() }
export const redo = (p) => { p.me().store.redo(); p.session.flush(); soon() }
export const sl = (p, id) => p.doc.slides.find((s) => s.id === id)
export const on = (p, id, s) => p.doc.slides.filter((x) => !s || x.id === s).flatMap((x) => x.elements).find((e) => e.id === id)
export const cell = (p, r, c, v, id = 'tb') => act(p, () => { const t = C(on(p, id).rows); t[r].cells[c].html = v; on(p, id).rows = t })
export const drop = (p, id) => act(p, (d) => { for (const s of d.slides) s.elements = s.elements.filter((e) => e.id !== id) })
export const dropSlide = (p, id) => act(p, (d) => { d.slides = d.slides.filter((s) => s.id !== id && s.stateOf !== id) }, 'slides')
export const live = (net, ms = 15000) => { net.live(ms) ; soon() }
export const meet = (net, ...ps) => { for (const p of ps.length ? ps : net.people.filter((x) => x.away)) net.back(p); net.settle(first) }
export const again = (p, f = p.file()) => { const was = p.away; p.close(); p.open(f); p.away = was; if (!was) p.me().session.hello() }
export const alike = (net) => new Set(net.people.map((p) => p.body())).size === 1
// what the notices say: as wordsbar.ts filters them
export const clashes = (p) => p.told.filter((l) => l.k && P.asText(l.k, l.mine).length).map((l) => [l.k, l.mine.slice(0, 60), (l.theirs ?? '-').slice(0, 60)])
export const gone = (p) => p.told.filter((l) => l.gone && P.isGone(p.doc, l))
export const says = (net) => J(net.people.map((p) => [p.name, ...clashes(p), ...gone(p).map((g) => ['GONE', ...g.words]), ...p.told.filter((l) => !l.k && !l.gone && l.mine).map((l) => ['LETTERS', l.mine])]).filter((x) => x.length > 1))
export const texts = (p) => J(p.doc.slides.map((s) => [s.id, s.stateOf ?? '', s.notes, ...s.elements.map((e) => `${e.id}:${P.textsOf(e).join('/')}${e.parentId ? `^${e.parentId}` : ''}`)]))
export const report = (name, net, more = '') => console.log(`${name}: ${alike(net) ? 'alike' : 'DIFFER'}; told ${says(net)} ${more}`, errors.splice(0).slice(0, 2))
export const differ = (net) => { const out = [], d = (a, b, at) => { if (J(a) === J(b)) return; if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) d(a[k], b[k], `${at}.${k}`) } else out.push(`${at}: ${J(a)?.slice(0, 80)} | ${J(b)?.slice(0, 80)}`) }; const l = net.people.map((p) => JSON.parse(p.body())); for (let i = 1; i < l.length; i++) d(l[0], l[i], `${net.people[i].name}`); return out.slice(0, 8) }
