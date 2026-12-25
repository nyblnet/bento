// bento/talk: a timer, and what waits
const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const E = (await import((process.argv[2] ? './zz-main' : '..') + '/talk/src/sync/crdt.ts') as any).SyncState, M = await import((process.argv[2] ? './zz-main' : '..') + '/talk/src/model.ts') as any
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const msg = (id: string, text: string, at = Date.now()) => ({ id, by: 'x', name: 'A', at, text })
const base = () => ({ title: 'd', channels: [{ id: 'g', name: 'general', topic: '', ttl: 86400000, messages: [msg('m1', 'one')] }] }) as any
const open = (n: string) => { const c = { st: new E(n), doc: base() } as any; c.st.adopt(c.doc); return c }
const edit = (c: any, f: (d: any) => void) => { const was = copy(c.doc); f(c.doc); return copy(c.st.diff(was, c.doc, { text: true })) as any[] }
const save = (c: any, drop = true) => { const d = copy(c.doc); d.collab = { v: 2, room: 'w', key: 'k', on: true, sync: copy(c.st.toJSON()) }; if (drop) M.dropParked(d); return d }
const reopen = (d: any, n: string) => { const c = { st: E.fromJSON(n, copy(d.collab.sync)), doc: copy(d) } as any; delete c.doc.collab; c.st.adopt(c.doc); return c }
const say = (c: any) => c.doc.channels.map((x: any) => `${x.id}: ${x.messages.map((m: any) => m.text).join(' | ')}`).join(' // ')
{ // a message that came after a gap: Ben saves, opens again, and then everything arrives
  const a = open('a'), b = open('b'), x = open('x'), e1 = edit(a, (d) => { d.channels[0].topic = 't' }), e2 = edit(a, (d) => d.channels[0].messages.push(msg('m2', 'HELLO from Ann')))
  b.st.apply(b.doc, copy(e2)); const file = save(b), b2 = reopen(file, 'b2')
  for (const c of [x, b, b2]) c.st.apply(c.doc, copy([...e1, ...e2]))
  console.log('everybody:', say(x), '\nBen, who stayed:', say(b), '\nBen, from his file:', say(b2), '| waits', b2.st.toJSON().wait?.length ?? 0, 'vv', b2.st.vv.a)
  const dora = open('d'); dora.st.mergeSnapshot(dora.doc, copy(b2.doc), copy(b2.st.toJSON())); dora.st.apply(dora.doc, copy([...e1, ...e2])); console.log('Dora, from the snapshot Ben\'s copy stored:', say(dora))
}
{ // edits of a living message that waits for the message (its author wrote it offline), timer on
  const a = open('a'); const e0 = edit(a, (d) => d.channels[0].messages.push(msg('m2', 'offline'))); const a2 = reopen(save(a), 'a2'); const e1 = edit(a2, (d) => { d.channels[0].messages[1].text = 'offline, corrected'; d.channels[0].messages[1].edited = 5 })
  const b = open('b'); b.st.apply(b.doc, copy(e1)); let f = save(b); const n0 = f.collab.sync.wait?.length, b2 = reopen(f, 'b2'); f = save(b2); const n1 = f.collab.sync.wait?.length
  for (const c of [b, b2]) c.st.mergeSnapshot(c.doc, copy(a.doc), copy(a.st.toJSON())); for (const c of [b, b2]) c.st.apply(c.doc, copy([...e0, ...e1]))
  console.log('correction waits for its message. Ann:', say(a2), '| Ben stayed:', say(b), '| Ben from file:', say(b2), `| stand-ins in the file ${n0}, saved again ${n1}, after the message came ${save(b2).collab.sync.wait?.length ?? 0}`)
}
{ // a channel with messages, after a gap; the state for a snapshot
  const a = open('a'), b = open('b'); edit(a, (d) => { d.channels[0].topic = 't' }); const e = edit(a, (d) => d.channels.push({ id: 'h', name: 'secret', topic: '', ttl: 3600000, messages: [msg('m9', 'EXPIRED WORDS', Date.now() - 5e7)] }))
  b.st.apply(b.doc, copy(e)); console.log('a channel after a gap, its message long expired: in Ben\'s saved file', JSON.stringify(save(b)).includes('EXPIRED WORDS'), '| its timer in this talk:', true)
  const c = open('c'); c.st.apply(c.doc, [{ a: 'q', s: 1, l: 9, op: 'set', sl: 'g', el: 'g\u001fgone', k: 'text', v: 'EXPIRED WORDS' }]); console.log('edit of a message that expired before Ben had it: file', JSON.stringify(save(c)).includes('EXPIRED WORDS'), '| state for a stored snapshot', JSON.stringify(c.st.toJSON()).includes('EXPIRED WORDS'))
}
