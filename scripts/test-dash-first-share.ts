#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A workbook gets its keys when it is first shared.
//
//   node --no-warnings scripts/test-dash-first-share.ts
//
// It is made with keys that are switched off (`shared: false`). The first share gives it others, for good: the other
// windows of this browser go on with them, and a file that was not saved since finds them again here. Workbooks that
// were shared before keep the keys they have. The record is the kernel's (test-first-share.ts): each side's is opened
// with the other here, as dash has a copy of those functions (dash/src/sync/keys.ts).
// Real stores and sessions; a BroadcastChannel of this process, no network.
const g = globalThis as Record<string, any>
g.window = globalThis
g.document ??= { hidden: false, addEventListener() {} }
g.addEventListener ??= () => {}
const chans = new Map<string, Set<any>>(), wire: any[] = [], ls = new Map<string, string>()
let storing = true, slow = 0
g.BroadcastChannel = class {
  onmessage: any = null; name: string
  constructor(name: string) { this.name = name; if (!chans.has(name)) chans.set(name, new Set()); chans.get(name)!.add(this) }
  addEventListener() {}
  postMessage(m: any) { wire.push(structuredClone(m)); for (const c of chans.get(this.name)!) if (c !== this) setTimeout(() => c.onmessage?.({ data: structuredClone(m) }), slow) }
  close() { chans.get(this.name)?.delete(this) }
}
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => (storing ? ls.get(k) ?? null : null), setItem: (k: string, v: string) => { if (!storing) throw new Error('blocked'); ls.set(k, String(v)) }, removeItem: (k: string) => { ls.delete(k) },
} })
const sockets: string[] = [], sockets_: any[] = []
g.WebSocket = class { static OPEN = 1; readyState = 0; constructor(u: string) { sockets.push(u); sockets_.push(this) } addEventListener() {} send() {} close() {} }
const lastSocket = (): any => sockets_.at(-1)

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { registerHooks } = await import('node:module') as any
registerHooks({ load: (u: string, c: unknown, n: any) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) })
const { joinFromDoc, mintCollab, startSharing, stopSharing, rotateKeys, disconnectOnline, neverShared } = await import('../dash/src/sync/online.ts') as any
const mine = await import('../dash/src/sync/keys.ts') as any, kernel = await import('../kernel/src/sync/online.ts') as any
const { Store } = await import('../dash/src/store.ts') as any, { SyncSession } = await import('../dash/src/sync/session.ts') as any
const { inviteCopy, readerCopy, readingCopy } = await import('../dash/src/share.ts') as any
const { setOffline } = await import('../kernel/src/net.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string, more?: unknown): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}${c || more === undefined ? '' : `\n        ${JSON.stringify(more)?.slice(0, 500)}`}`) }
const copy = (x: any): any => JSON.parse(JSON.stringify(x))
const settle = (ms = 40): Promise<unknown> => new Promise((r) => setTimeout(r, ms))
let made = 0
const tabs: any[] = []
const file = async (collab: any = {}): Promise<any> => ({ format: 'bento/dash', version: 1, docId: `first-${++made}`, title: 't', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 } } }], collab: copy({ ...await mintCollab(), ...collab }) })
const free = (): void => { for (const x of tabs) disconnectOnline(x.s) } // one page, one connection
const open = (f: any): any => {
  const store = new Store(copy(f)), s = new SyncSession(store), t: any = { store, s, unsaved: 0, reset: 0 }
  Object.defineProperty(t, 'c', { get: () => store.doc.collab })
  store.on('unsaved', () => t.unsaved++) // (main.ts: the dot, and what closing asks by)
  s.onShared = () => { free(); void startSharing(s, store) }; t.live = () => sockets.filter((u) => u.startsWith(t.c.room)).length; s.onReset = (own: boolean) => { t.reset++; t.own = own }
  tabs.push(t)
  return t
}
const start = async (t: any): Promise<void> => { free(); await startSharing(t.s, t.store); await settle() }
const saved = (t: any): any => { const d = copy(t.store.doc); t.s.stampInto(d); return d }
const type = (t: any, k: string, v: string): void => t.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { [k]: { v } } })
const cell = (t: any, k: string): any => t.store.doc.sheets[0].cells[k]?.v
const done = async (): Promise<void> => { free(); for (const t of tabs.splice(0)) { clearInterval(t.s.heartbeat); for (const tr of t.s.transports) tr.close() } wire.length = 0; await settle(5) }
const KEYS = ['room', 'key', 'owner', 'ownerPriv'], keys = (c: any): string => JSON.stringify(KEYS.map((k) => c?.[k]))
const none = (c: any, old: any): boolean => KEYS.every((k) => c[k] && old[k] && c[k] !== old[k]), lacks = (x: any, c: any): boolean => !['key', 'ownerPriv'].some((k) => JSON.stringify(x).includes(c[k]))

console.log('The first share')
{
  const f = await file({ links: [{ id: 'l' }] }), A = open(f), B = open(f); await settle(); type(B, 'B1', 'typed, not saved'); await settle()
  ok(f.collab.on === false && f.collab.shared === false && neverShared(A.store) && !sockets.length, 'a new workbook has keys that are switched off, and contacts nobody'); A.unsaved = B.unsaved = 0
  await start(A)
  ok(none(A.c, f.collab) && A.c.on === true && !('shared' in A.c) && JSON.stringify(A.c.links) === '[{"id":"l"}]', 'the first share gives it its keys, and it keeps the rest', A.c)
  ok(A.unsaved > 0 && B.unsaved > 0, 'and it is unsaved in both windows until its file has them: closing asks')
  ok(keys(B.c) === keys(A.c) && B.c.on === true && cell(B, 'B1') === 'typed, not saved' && cell(A, 'B1') === cell(B, 'B1'), 'the other window goes on with them, and with what was typed in it', B.c)
  const old = f.collab, inv = await inviteCopy(copy(A.store.doc)), rd = readerCopy(copy(A.store.doc)), locked = readingCopy(copy(A.store.doc))
  ok([inv, rd].every((x: any) => x.collab.room === A.c.room && x.collab.key === A.c.key && x.collab.on === true && !('shared' in x.collab) && lacks(x, old) && !JSON.stringify(x).includes(A.c.ownerPriv)) && !locked.collab, 'an invite and a view-only copy have those, and nothing of the ones before')
  ok(sockets.length > 0 && sockets.every((u) => u.startsWith(A.c.room) && !u.includes(old.room)), 'the room of before is never opened', sockets)
  const was = keys(A.c), f2 = saved(B); stopSharing(B.s, B.store); await settle(); ok(B.c.on === false && !('shared' in B.c) && A.c.on === true && keys(B.c) === was, 'stopped in one window: off there, and still with those keys'); await start(B); ok(keys(B.c) === was && B.c.on, 'and started again: the same')
  await done(); const again = open(f2); await settle(); ok(keys(again.c) === was && again.c.on === true, 'saved and opened again: the same'); await done()
}
for (const [what, c] of [['one that is shared', { on: true, shared: undefined }], ['one older than the switch', { on: undefined, shared: undefined }], ['one whose sharing was stopped', { shared: undefined }], ['one of the first kind', { v: 1 }], ['a colleague’s copy', { ownerPriv: undefined }]] as const) {
  const f = await file(c), A = open(f); await start(A); ok(keys(A.c) === keys(f.collab) && A.c.on === true && !('shared' in A.c), `${what} keeps the keys it has`); await done()
}
{
  const f = await file(), A = open(f); setOffline(true); await start(A); const was = keys(A.c) === keys(f.collab) && neverShared(A.store); setOffline(false); ok(was, 'in offline mode nothing is shared and nothing changes'); await done()
  const B = open(f), [x, y] = await Promise.all([startSharing(B.s, B.store), startSharing(B.s, B.store)]); void x; void y; ok(B.c.on && none(B.c, f.collab), 'Go live and an invite at once: one set of keys'); const k = keys(B.c); await start(B); ok(keys(B.c) === k, 'which stays'); await done()
  const other = await file(), C = open(await file()), p = startSharing(C.s, C.store); C.store.replaceDoc(copy(other)); await p; ok(keys(C.c) === keys(other.collab) && C.c.on === false, 'another workbook opened meanwhile is not shared'); await done()
}

console.log('\nThe other windows')
for (storing of [true, false]) {
  const how = storing ? '' : ', without site data'
  const f = await file(), A = open(f), B = open(f), other = open(await file()); await settle(); await start(A)
  const D = open(f); await settle(); ok(keys(B.c) === keys(A.c) && keys(D.c) === keys(A.c) && D.c.on && neverShared(other.store), `one opened later from the file as it was follows, another workbook does not${how}`)
  const sent = JSON.stringify(wire) + JSON.stringify([...ls]); ok([A.c, f.collab].every((c) => lacks(sent, c)), `no key is sent or kept as it is${how}`)
  stopSharing(D.s, D.store); await settle(); await start(A); ok(!D.c.on, `one that was stopped stays so${how}`)
  D.store.replaceDoc(copy(f)); await settle(); ok(keys(D.c) === keys(A.c) && !D.c.on && !neverShared(D.store), `the file from before loaded over it: its keys, and still stopped${how}`, D.c)
  B.store.replaceDoc(copy(f)); await settle(); ok(keys(B.c) === keys(A.c) && B.c.on, `and over a live one: live, with its keys${how}`, B.c)
  await done()
}
{
  // each makes keys before it hears of the other
  for (let i = 0; i < 6; i++) { // (which of the two is the lower is chance)
    storing = false; const f = await file(), A = open(f), B = open(f), C = open(f); await settle(); slow = 30; free(); await Promise.all([startSharing(A.s, A.store), startSharing(B.s, B.store)]); const rooms = [A.c.room, B.c.room].sort(); await settle(300); slow = 0
    storing = true; const right = rooms[0] !== rooms[1] && [A, B, C].every((t) => t.c.room === rooms[0] && t.c.on === true && keys(t.c) === keys(A.c)); if (i === 5 || !right) { ok(right, 'two windows that go live at the same moment: both in one room, and so is a third', [rooms, A.c.room, B.c.room, C.c.room, C.c.on]); if (!right) i = 9 }
    await done()
  }
  const f = await file(), A = open(f), B = open(f); await settle(); await start(A); const real = Date.now; storing = false; const C = open(await file()); C.c.room = f.collab.room; void C; storing = true
  B.s.sharedAt = 0; const w = keys(B.c); B.s.transports[0].send({ t: 'share', a: 'x', room: 'zzz', at: real() - 60_000, keys: { room: f.collab.room, i: 'a', d: 'b' }, pv: 4 }); await settle(); ok(keys(A.c) === w && A.c.on, 'word of a share long ago moves nobody'); await done()
}

console.log('\nWhat was typed before the first share')
{
  const f = await file({}), A = open(f); await settle(); type(A, 'B1', 'typed and removed'); type(A, 'B1', 'stays'); type(A, 'B2', 'not saved'); await start(A); type(A, 'B3', 'after')
  const C = open(f); await settle(900); ok(C.c.on === true && ['B1', 'B2', 'B3'].every((k) => cell(C, k) === cell(A, k)), 'another window of the older file, opened after it was shared, has all that stands', ['B1', 'B2', 'B3'].map((k) => cell(C, k)))
  type(C, 'B4', 'theirs'); await settle(300); ok(cell(A, 'B4') === 'theirs', '…and both go on together'); ok(!JSON.stringify([A.s.log, C.s.log, saved(A), saved(C)]).includes('typed and removed'), '…and what was typed and removed before is in no edit and no file')
  await done()
}
console.log('\nA file from before, and access that was reset')
{
  const f = await file(), A = open(f); await start(A); const was = keys(A.c), live = A.c; await done()
  const B = open(f); ok(neverShared(B.store) && keys(B.c) === keys(f.collab), 'closed without saving: the file opens as it was, off'); await start(B); ok(keys(B.c) === was, 'and shared again it is in the same room')
  const C = open(saved(B)); await settle(); const list = wire.length; await rotateKeys(B.s, B.store); await settle()
  ok(none(B.c, live) && B.c.on === true && !('shared' in B.c), 'Reset access: other keys, and still shared'); ok(C.c.on === false && C.reset === 1 && C.c.room === live.room, 'the other window switches off, and says so', C.c); ok(lacks(wire.slice(list), B.c), 'and is not told the new keys'); await done()
  const D = open(f); await start(D); ok(none(D.c, live) && none(D.c, f.collab) && none(D.c, B.c), 'the file from before the first share gets keys of its own'); await done()
  const E = open(await file()), k = copy(E.c); await rotateKeys(E.s, E.store); ok(none(E.c, k) && neverShared(E.store) && !ls.has(`bento-share-${k.room.split('/').pop()}`), 'Reset access where nobody shared: other keys, still never shared'); await done()
}

{ // a reset that this window was not told of is found when it connects again; and whose room is noted
  const A = open(await file({ on: true, shared: undefined })); free(); joinFromDoc(A.s, A.store); await settle(); const n = sockets.length, id = A.c.room.split('/').pop()
  ls.set(`bento-share-${id}`, '{"reset":true}'); lastSocket().onclose?.({ code: 1006 }); await settle(1500)
  ok(n > 0 && sockets.length === n && A.c.on === false && A.reset === 1 && A.unsaved > 0, 'a lost connection is not made again once access was reset, and the file has to learn it', [n, sockets.length, A.c.on, A.reset, A.unsaved]); await done()
  const f = await file({ on: true, shared: undefined }), G = open({ ...f, collab: { ...f.collab, ownerPriv: undefined, role: 'writer', invite: { pub: 'p', priv: 'q', role: 'writer', sig: 's' } } }); await rotateKeys(G.s, G.store)
  ok(!ls.has(`bento-share-${f.collab.room.split('/').pop()}`) && G.c.room !== f.collab.room, 'an invited copy that takes new keys notes nothing about its owner’s room'); await done()
}

for (storing of [true, false]) {
  // this browser's other windows and older files stay off
  const how = storing ? '' : ', without site data', f = await file({ on: true, shared: undefined }), A = open(f), B = open(f), C = open(f); stopSharing(C.s, C.store); await settle(); const old = saved(A), room = A.c.room
  await rotateKeys(A.s, A.store); await settle(); const n = sockets.length, now = keys(A.c)
  ok(!B.c.on && !C.c.on && B.reset === 1 && C.reset === 1 && B.own === true, `Reset access: a live window and a stopped one are told, once${how}`, [B.c.on, C.c.on, B.reset, C.reset])
  await start(B); await start(C); const D = open(old); await settle(); free(); joinFromDoc(D.s, D.store); await start(D); await settle()
  ok(sockets.slice(n).every((u) => !u.startsWith(room)) && ![B, C, D].some((t) => t.c.on), `and they stay off, by Go live too, and so does an older file opened now${how}`, [sockets.slice(n), B.c.on, C.c.on, D.c.on])
  B.s.staysOff(true)
  ok(B.reset === 2 && D.reset > 0 && !D.unsaved, `each says so once more when somebody presses Go live in it, and opening an old file is no edit${how}`, [B.reset, D.reset, D.unsaved])
  { // connects at once, before another window has answered
    free(); const m = sockets.length, W = open(old); joinFromDoc(W.s, W.store); await settle(450)
    ok(sockets.length === m && !W.c.on, `one that joins as it opens waits for the other windows’ word${how}`, sockets.slice(m)); free()
  }
  { // whoever the copy was made for, and nobody's connection that was made before
    const guest = (role: string, more: any): any => ({ ...copy(old), collab: { ...copy(old.collab), ownerPriv: undefined, role, on: true, ...more } }), m = sockets.length
    const G = open(guest('writer', { invite: { pub: 'p', priv: 'q', role: 'writer', sig: 's' } })), R = open(guest('reader', {})); await settle(); free(); joinFromDoc(G.s, G.store); free(); joinFromDoc(R.s, R.store); await settle()
    await settle(400); ok(sockets.length === m && !G.c.on && !R.c.on && G.own === false && R.own === false && !R.unsaved, `an invited and a view-only copy stay off too, and are told to ask for a new one${how}`, [sockets.slice(m), G.c.on, R.c.on, G.own, R.own])
  }
  await rotateKeys(D.s, D.store); await start(D); ok(D.c.on && D.c.room !== room && keys(A.c) === now, `Reset access there gives that one keys of its own, and it can be shared${how}`, D.c); await done()
}
storing = true
{
  const f = await file(), A = open(f), B = open(f); await settle(); await rotateKeys(A.s, A.store); await settle(); ok(keys(A.c) === keys(B.c) && keys(A.c) !== keys(f.collab) && neverShared(B.store), 'Reset access where nobody shared, with two windows: both have the same new keys'); await done()
  const C = open(f); await start(C); const g = saved(C); await done()
  const D = open(g); await settle(); D.store.replaceDoc(copy(f)); await settle(); ok(D.c.on === true && keys(D.c) === keys(g.collab), 'a copy from before the first share, loaded over a window opened from the shared file: live, with its keys', D.c)
  stopSharing(D.s, D.store); const F = open(g); await start(F); await settle(); D.store.replaceDoc(copy(f)); await settle(); ok(!D.c.on && keys(D.c) === keys(g.collab), 'over one that was stopped: it stays so, with another one live beside it', D.c); await done()
}
{
  const f = await file(), A = open(f); await settle(); await start(A); const was = keys(A.c), rec = JSON.stringify([...ls].filter(([k]) => k.startsWith('bento-share-') && !k.includes('-was-')))
  const X = open(f); A.s.toWindows; X.s.transports[0].send({ t: 'share', a: 'x', room: A.c.room.replace(/w[^/]*$/, 'w----------'), at: Date.now(), keys: { room: f.collab.room, i: 'a', d: 'b' }, pv: 4 }); await settle()
  ok(keys(A.c) === was && A.c.on && JSON.stringify([...ls].filter(([k]) => k.startsWith('bento-share-') && !k.includes('-was-'))) === rec, 'word of a lower room with keys that open nothing: this one stays, and so does the record'); await done()
  const B = open(f); await start(B); setOffline(true); const C = open(f); await settle(); const c = copy(C.c), u = C.unsaved; setOffline(false); ok(c.on === true && c.room === B.c.room && u > 0, 'a window opened from the old file in offline mode: shared as the other one is, and unsaved', c); await done()
  const bad = await file(); bad.collab.key = '!'; const D = open(bad); await start(D); ok(D.c.on === true && D.c.key !== '!' && D.c.room !== bad.collab.room, 'a file whose key is damaged, that nobody has shared: it gets good ones'); await done()
}
{
  // what is typed in a window where sharing was stopped shows in the live one beside it, and goes on from there
  const f = await file({ on: true, shared: undefined }), A = open(f), B = open(f); await settle(); const out: any[] = []; A.s.addTransport(() => ({ kind: 'online', send: (x: any) => out.push(x), close() {} })); type(B, 'C1', 'typed beside'); await settle()
  ok(cell(A, 'C1') === 'typed beside' && out.some((x) => x.t === 'ops' && JSON.stringify(x.ops).includes('typed beside')), 'what is typed in a window that is in no room is passed on by the live one beside it'); await done()
}

console.log('\nOne record, for dash and for the kernel')
{
  const old = await mintCollab(), kold = await kernel.mintCollab(), a = await mine.nextKeys(old), b = await kernel.nextKeys(kold), S = (x: any): string => JSON.stringify(Object.entries(x ?? {}).sort())
  ok(S(await kernel.openKeys(old, a.sealed)) === S(a.creds) && S(await mine.openKeys(kold, b.sealed)) === S(b.creds) && S((await kernel.nextKeys(old)).creds) === S(a.creds) && S((await mine.nextKeys(kold)).creds) === S(b.creds), 'each opens what the other wrote, and finds it in this browser')
  ok(JSON.stringify(Object.keys(old).sort()) === JSON.stringify(Object.keys(kold).sort()), 'and both make keys of the same shape')
  mine.noteReset(a.creds.room); ok(kernel.wasReset(a.creds.room) && mine.wasReset(a.creds.room) && !(await kernel.keptKeys(old)), 'a reset noted by one holds for the other')
  const junk = [null, 1, {}, { ...a.sealed, room: 'x' }, { ...a.sealed, d: a.sealed.d.slice(4) }, { ...b.sealed, room: old.room }, [], 'x']; ok((await Promise.all(junk.map((j) => mine.openKeys(old, j)))).every((x) => x === null), 'a record that is cut off, junk or for others opens nothing')
  const id = `bento-share-${kold.room.split('/').pop()}`; for (const j of ['{', '7', '"x"', 'null', '{"room":3}']) { ls.set(id, j); const n = await mine.nextKeys(kold); if (!n?.creds.room) { ok(false, `with ${j} stored`); break } } ok(true, 'and sharing works with one stored')
}
await done()
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
