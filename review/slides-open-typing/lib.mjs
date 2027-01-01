// ROOT=<worktree> node --no-warnings x.mjs
export const ROOT = process.env.ROOT
const L = await import(`${ROOT}/scripts/lib/own-people.ts`)
export const { errors, find, lots, Net, Person, Record, soon, pass, wordsIn, browsers } = L
export const { tableOf, writeTable } = await import(`${ROOT}/spaces/src/model.ts`)
console.warn = () => {}
browsers()
export const J = JSON.stringify, first = () => 0
export const base = (rows = [['a', 'b'], ['c', 'd'], ['e', 'f']], blocks = []) => ({
  format: 'bento/spaces', version: 1, docId: `own-${Math.random()}`, title: 'Space', home: 'p0', theme: {}, collab: { room: 'wss://none.test/d/r', key: 'k', on: true, v: 2 }, footnotes: {}, templates: [],
  pages: [{ id: 'p0', title: 'Page', blocks: [{ id: 'b1', type: 'p', html: 'line' }, { id: 'tb', type: 'table', rows, html: '' }, { id: 'im', type: 'image', src: '', caption: 'cap' }, ...blocks] }, { id: 'p1', title: 'Other', blocks: [{ id: 'q', type: 'p', html: 'q' }] }],
})
export const page = (p) => p.doc.pages.find((x) => x.id === 'p0')
export const block = (p, id) => page(p)?.blocks.find((b) => b.id === id)
export const grid = (p, id = 'tb') => tableOf(block(p, id)).rows
export const act = (p, f, scope = 'doc') => { p.me().store.goToPage('p0'); p.store.commit(f, { scope }); p.session.flush(); soon() }
export const step = (p, f, id = 'tb') => { const t = tableOf(block(p, id)); f(t.rows); act(p, () => writeTable(block(p, id), t), 'page') }
export const cell = (p, r, c, v) => step(p, (t) => { t[r][c] = v })
export const undo = (p) => { p.me().store.undo(); p.session.flush(); soon() }
export const redo = (p) => { p.me().store.redo(); p.session.flush(); soon() }
export const delPage = (p) => act(p, () => { p.doc.pages = p.doc.pages.filter((x) => x.id !== 'p0') })
export const again = (p, f = p.file()) => { const was = p.away; p.close(); p.open(f); p.away = was; if (!was) { pass(60_000); p.me().session.hello() } }
export const room = (names, doc = base()) => { const net = new Net(); net.people = names.map((n) => new Person(net, n, doc)); net.settle(first); return [net, ...net.people] }
export const back = (net, ...ps) => { for (const p of ps) net.back(p); net.settle(first) }
export const alike = (net) => new Set(net.people.map((p) => p.body())).size === 1
export const told = (p) => p.told.map((l) => [l.mine, l.theirs])
