// the 400,000 limit: what goes, and who can tell
const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const V: any = { now: (await import('../slides/src/sync/crdt.ts') as any).SyncState, main: (await import('./zz-main/slides/src/sync/crdt.ts') as any).SyncState }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)), box = (id: string, html: string) => ({ id, type: 'text', html })
const base = () => ({ title: 'd', theme: {}, slides: [{ id: 's', background: '#fff', notes: '', elements: [box('o', 'old')] }] }) as any
for (const [v, E] of Object.entries(V) as any) for (const [name, n, chunk] of [['3,000 typed letters', 3000, 'a'], ['4,500 typed letters', 4500, 'a'], ['one paste of 120,000 letters, then a word', 2, 'word '.repeat(24000)]] as any) {
  const open = (n: string) => { const c = { st: new E(n), doc: base() } as any; c.st.adopt(c.doc); return c }
  const edit = (c: any, f: (d: any) => void) => { const was = copy(c.doc); f(c.doc); return copy(c.st.diff(was, c.doc, { text: true })) as any[] }
  const again = (c: any, n: string) => { const x = { st: E.fromJSON(n, copy(c.st.toJSON())), doc: copy(c.doc) }; x.st.adopt(x.doc); return x }
  const T = (c: any) => c.doc.slides[0].elements[0].html
  const ann = open('a'); edit(ann, (d) => { d.slides[0].elements[0].html = 'old, offline' }); const file = again(ann, 'keep'), a2 = again(ann, 'a2'), ops: any[] = []
  for (let i = 0; i < n; i++) ops.push(...edit(a2, (d) => { d.slides[0].elements[0].html += i && n === 2 ? 'END' : chunk })) // live; she closes without saving
  const ben = open('b'); ben.st.apply(ben.doc, copy(ops)); const stored = again(ben, 'st') // what the room's snapshot and Ben's file hold; the room deletes the edits
  const both = open('r'); both.st.mergeSnapshot(both.doc, copy(stored.doc), copy(stored.st.toJSON())); both.st.mergeSnapshot(both.doc, copy(file.doc), copy(file.st.toJSON())) // Ann's saved file comes back
  const replay = open('y'); replay.st.apply(replay.doc, copy(ops)); replay.st.mergeSnapshot(replay.doc, copy(file.doc), copy(file.st.toJSON())) // had the room kept them
  console.log(`${v.padEnd(5)}${name}: edits ${JSON.stringify(ops).length} characters; Ann had ${T(a2).length}, edits kept in the room ${T(replay).length}, from the stored state ${T(both).length}; claims ${both.st.vv.a2} of ${ops.length} edits, gap: ${both.st.gappedActors.length}, still waiting ${both.st.toJSON().wait?.length ?? 0}`)
}
