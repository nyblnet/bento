#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// After “Reset access”, this browser's other windows and older files of the document stay off.
//
//   node --no-warnings scripts/test-reset-stays-off.ts
//
// Whatever is pressed there, and whatever another window says: no connection is made with the
// old keys, no copy is offered with them, the user is told once, and their edits stay. The
// window that reset goes on in the new room; copies made for others stay off as well. Real stores
// and sessions of the five apps, a BroadcastChannel of this process, and sockets that are only
// counted. What needs pages with a memory of their own, such as a browser that stores nothing,
// is in scripts/test-reset-stays-off-browser.mjs.
const g = globalThis as Record<string, any>
g.window = globalThis
g.document ??= { hidden: false, addEventListener() {} }
g.addEventListener ??= () => {}
const chans = new Map<string, Set<any>>(), wire: any[] = [], ls = new Map<string, string>(), sockets: any[] = []
g.BroadcastChannel = class {
  onmessage: any = null; name: string
  constructor(name: string) { this.name = name; if (!chans.has(name)) chans.set(name, new Set()); chans.get(name)!.add(this) }
  addEventListener() {}
  postMessage(m: any) { wire.push(structuredClone(m)); for (const c of chans.get(this.name)!) if (c !== this) setTimeout(() => c.onmessage?.({ data: structuredClone(m) }), 0) }
  close() { chans.get(this.name)?.delete(this) }
}
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, String(v)), removeItem: (k: string) => void ls.delete(k) } })
g.WebSocket = class { static OPEN = 1; readyState = 0; onclose: any; url: string; constructor(url: string) { this.url = url; sockets.push(this) } addEventListener() {} send() {} close() { this.readyState = 3 } }

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { mintCollab, startSharing, stopSharing, shareState, settleShare, rotateKeys, disconnectOnline, joinFromDoc, neverShared, mintInvite, nextKeys } = await import('../kernel/src/sync/online.ts') as any
const { SYNC_V } = await import('../kernel/src/sync/crdt.ts') as any
const from = async (app: string, ...ms: string[]) => Object.assign({}, ...await Promise.all(ms.map((m) => import(`../${app}/src/${m}.ts`)))) as any
const [slides, spaces, draw, talk] = await Promise.all([from('slides', 'store', 'sync/session', 'model'), from('spaces', 'store', 'sync/session', 'starter'), from('draw', 'store', 'sync/session', 'model'), from('talk', 'store', 'sync/session', 'model')])
const type = await from('type', 'store', 'sync/session', 'model')

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = (x: any) => JSON.parse(JSON.stringify(x))
const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms))
const plain = (m: any) => (d: any) => { const store = new m.Store(d); return { store, host: store, s: new m.SyncSession(store) } }
const APPS: Record<string, { fresh(): any; open(d: any): any }> = {
  slides: { fresh: () => slides.newDoc(), open: plain(slides) },
  spaces: { fresh: () => spaces.starterDoc(), open: plain(spaces) },
  type: { fresh: () => type.emptyDoc(), open: (d) => { const store = new type.Store(d); return { store, host: type.hostStore(store), s: new type.SyncSession(store, () => ({ block: '' }), () => {}) } } },
  draw: { fresh: () => (draw.emptyDoc ?? draw.newDoc ?? draw.blankDoc)(), open: (d) => { const store = new draw.Store(d); return { store, host: store, s: new draw.SyncSession(store, () => []) } } },
  talk: { fresh: () => (talk.starterDoc ?? talk.emptyDoc)(), open: plain(talk) },
}
let made = 0
const tabs: any[] = []
const free = () => { for (const x of tabs) disconnectOnline(x.s) } // one page, one connection
/** a file that is shared, unless `collab` says otherwise */
async function file(app = 'slides', collab: any = {}) {
  const d = copy(APPS[app].fresh()); d.docId = `reset-${++made}`; const { shared: _s, ...c } = await mintCollab()
  d.collab = copy({ ...c, on: true, ...collab }); return d
}
/** opened as an app opens it: it joins if it is on, then and at every change of the document */
function open(f: any, app = 'slides') {
  const t = APPS[app].open(copy(f)); tabs.push(t); t.said = 0
  Object.defineProperty(t, 'c', { get: () => t.store.doc.collab })
  t.s.onOldKeys?.((own: boolean) => { t.said++; t.own = own })
  if (t.store.setDirty) t.store.setDirty(false); else t.store.dirty = false
  t.join = () => { free(); return joinFromDoc(t.s, t.host) }
  t.join(); return t
}
const start = async (t: any) => { free(); t.s.enableSharing(); const r = await startSharing(t.s, t.host); t.s.tellTabs(); await settle(); return r }
const done = async () => { free(); for (const t of tabs.splice(0)) { clearInterval(t.s.heartbeat); for (const tr of t.s.transports) tr.close() } wire.length = 0; sockets.length = 0; await settle(5) }
const id = (room: string) => room.split('/').pop()!
/** connections tried to `room` since the last look */
const tried = (room: string) => sockets.splice(0).filter((s) => s.url.includes(id(room))).length
const dirty = (t: any) => t.store.dirty === true
/** a document that was shared, and reset in one window: that window, the file from before and the one after */
async function reset(app = 'slides', collab: any = {}) {
  const f1 = await file(app, collab), A = open(f1, app); await settle(); free(); await rotateKeys(A.s, A.host); await settle()
  A.s.stampInto(A.store.doc); const f2 = copy(A.store.doc); sockets.length = 0
  return { f1, f2, A, was: f1.collab.room, now: f2.collab.room }
}

for (const app of Object.keys(APPS)) {
  console.log(`\n${app}`)
  {
    const { f1, f2, was, now } = await reset(app); await done()
    for (const [how, files] of [['the older file first', [f1, f2]], ['the newer file first', [f2, f1]]] as const) {
      const [x, y] = files.map((f) => open(f, app)), [old, cur] = x.c.room === was ? [x, y] : [y, x]; await settle()
      const clean = !dirty(old); old.host.commit(() => { old.store.doc.title = 'ONE' }); old.s.flush(); old.join(); await settle()
      ok(old.c.on === false && !tried(was) && old.said === 1 && clean && cur.c.on === true && cur.c.room === now && cur.said === 0 && cur.store.doc.title === 'ONE',
        `all closed, then both opened, ${how}: the older is off, is not changed by that, and says so once; the newer is on, and they share edits`)
      const r = await start(old); const before = old.said; old.s.staysOff?.(true)
      ok(r === null && old.c.on === false && !tried(was) && old.s.staysOff?.() === true && old.said === before + 1 && cur.c.room === now && cur.c.on, `Go live there: refused, nothing is switched on, and it says why`)
      await done()
    }
  }
  {
    // open while it is reset: live, stopped, and with something typed
    const f = await file(app), A = open(f, app), live = open(f, app), off = open(f, app); await settle(); live.join()
    await settle(); off.c.on = false; live.host.commit(() => { live.store.doc.title = 'typed, not saved' }); live.s.flush(); await settle()
    const was = f.collab.room, was2 = sockets.length; await rotateKeys(A.s, A.host); await settle(); sockets.length = 0
    ok(was2 > 0 && [live, off].every((t) => t.c.on === false && t.c.room === was && t.said === 1 && t.store.doc.title === 'typed, not saved') && (dirty(live) || app === 'type') && A.said === 0, 'open meanwhile, one live and one stopped: both are off, said once, and what was typed is there and still to be saved')
    // what an older version, or a window that did not hear, may still say
    const says = (t: any, m: any) => t.s.onTabFrame({ a: 'other', pv: SYNC_V, room: was, ...m })
    for (const t of [live, off]) { says(t, { t: 'sharing', on: true, at: Date.now() + 9e6 }); says(t, { t: 'shared' }); delete t.c.shared; t.join() }
    off.c.shared = false; says(off, { t: 'shared' }); await settle()
    ok([live, off].every((t) => t.c.on === false && t.said === 1) && !tried(was), 'no later message switches them on')
    live.host.commit(() => { live.store.doc.title = 'and on' }); live.s.flush(); await settle()
    ok([A, off].every((t) => t.store.doc.title === 'and on'), 'they go on sharing edits with the windows here')
    // new keys for the copy that has the old ones
    const as = A.c.room; delete live.c.shared; await rotateKeys(live.s, live.host); await settle(); const own = live.c.room; const r = await start(live)
    ok(own !== was && r && live.c.on === true && ![was, as].includes(live.c.room) && live.s.staysOff?.() === false && A.c.room === as && tried(live.c.room) > 0, 'Reset access there: it can be shared again, in a room of its own')
    await done()
  }
}

console.log('\nthe window that reset')
{
  const { f1, A, was, now } = await reset(); A.join(); await settle()
  ok(A.c.on === true && now !== was && tried(now) === 1 && A.said === 0, 'goes on in the new room, and is told nothing')
  const { inviteCopy } = await import('../slides/src/share.ts') as any, inv = await inviteCopy(copy(A.store.doc), A.c.ownerPriv)
  const I = open({ ...inv, docId: 'elsewhere' }); for (let i = 0; i < 50 && !sockets.length; i++) await settle()
  ok(inv.collab.room === now && I.c.on !== false && tried(now) > 0, 'a new invite joins the new room'); await done()
  const again = open(f1); await settle(); ok(again.c.on === false && !tried(was), 'and the older file is off the next time, too'); await done()
}
{
  const f = await file(), A = open(f); await settle(); await rotateKeys(A.s, A.host); await settle()
  const said = wire.filter((m) => m.reset), text = JSON.stringify(said)
  ok(said.length === 1 && said[0].room === f.collab.room && said[0].on === false && Object.keys(said[0]).sort().join() === 'a,at,on,pv,reset,room,t' && !text.includes(f.collab.key) && !text.includes(id(A.c.room)), 'what the other windows are told: the room, and no key')
  wire.length = 0; const B = open(f); await settle(); ok(wire.some((m) => m.reset && m.a === A.s.actor), 'and every window opened since is told again')
  void B; await done()
}

console.log('\nwhile something is under way')
{
  const f = await file('slides', { on: false }), A = open(f), B = open(f); await settle()
  // the file dialog of an invite is up in the other window
  const before = shareState(B.host); await startSharing(B.s, B.host); free(); await rotateKeys(A.s, A.host); await settle(); settleShare(B.s, B.host, before, true); await settle()
  sockets.length = 0; B.join(); ok(B.c.on === false && !tried(f.collab.room), 'a share that was open in the other window: it is off afterwards, too'); await done()
}
{
  // the connection is lost, and comes back after the reset, which this window did not hear of
  const f = await file(), B = open(f); await settle(); const tr = B.join(); await settle(); sockets.length = 0
  ls.set(`bento-share-${id(f.collab.room)}`, '{"reset":true}'); (tr as any).connect(); await settle()
  ok(B.c.on === false && !tried(f.collab.room) && B.said === 1 && !B.s.transportKinds.includes('online'), 'a connection that is made again: not to a room that was reset meanwhile'); await done()
}
{
  // the oldest files have a room and a key, and nothing to sign with
  const f = await file('slides', { v: undefined, owner: undefined, ownerPriv: undefined }), B = open(f); await settle(); const tr = B.join(); await settle(); const had = sockets.length; sockets.length = 0
  ls.set(`bento-share-${id(f.collab.room)}`, '{"reset":true}'); (tr as any).connect(); await settle()
  ok(had > 0 && B.c.on === false && !tried(f.collab.room) && B.said === 1, 'nor one of the oldest files (v0.8)'); await done()
}
{
  // another file is loaded over the one that is live
  const { f1, A, was } = await reset(); A.join(); await settle(); sockets.length = 0; A.store.doc.collab = copy(f1.collab); A.store.emit('doc'); await settle(); A.join()
  ok(A.c.on === false && !tried(was) && A.said === 1, 'the older file loaded over the newer one: off'); await done()
}
{
  // a file from before the first share
  const f = await file('slides', { on: false, shared: false }), A = open(f), B = open(f); await settle(); await start(A); const room = A.c.room, b = B.c.room
  await rotateKeys(A.s, A.host); await settle(); const o = open(f); await settle()
  ok(b === room && B.c.on === false && B.said === 1 && neverShared(o.host) && o.said === 0, 'reset after a first share: the window that had followed is off; a file from before was never shared, and is as it was')
  await start(o); ok(o.c.on === true && ![room, A.c.room, f.collab.room].includes(o.c.room), 'and has a room of its own when it is shared'); await done()
  // the keys of the first share, on their way to this window when it is reset
  const h = await file('slides', { on: false, shared: false }), next = await nextKeys(h.collab), C = open(h); await settle()
  C.s.onTabFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room: next.creds.room, on: true, at: Date.now(), keys: next.sealed })
  C.s.onTabFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room: next.creds.room, on: false, at: Date.now(), reset: true }); await settle()
  ok(C.c.room === h.collab.room && C.c.on === false && !tried(next.creds.room), 'the new keys arrive, and the reset right behind them: they are not taken'); await done()
}

console.log('\ncopies made for others, opened in the same browser')
{
  const inv = async (role = 'writer') => mintInvite((await mintCollab()).ownerPriv, role)
  for (const [what, c, local] of [['an invited one', { ownerPriv: undefined, invite: await inv() }, true], ['a view-only one', { ownerPriv: undefined, role: 'reader' }, true], ['an audience\'s', { ownerPriv: undefined, role: 'audience', invite: await inv('audience') }, false]] as Array<[string, any, boolean]>) {
    const wait = async () => { for (let i = 0; i < 40 && !sockets.length; i++) await settle() }
    const f = await file(), was = f.collab.room, other = () => ({ ...f, collab: { ...f.collab, ...c } })
    const before = open(other()); await wait(); const joined = tried(was), A = open(f); await settle(); before.join(); await settle(); sockets.length = 0
    free(); await rotateKeys(A.s, A.host); await settle(); before.join(); const later = open(other()); await settle(60); await start(later); later.join(); await settle(60)
    // (an audience's hears no other window: it is asked the next time it connects)
    ok(joined > 0 && [before, later].every((t) => t.c.on === false && t.own === false && t.said > 0) && later.said === 1 && !tried(was), `${what}: it connects until access is reset, and then stays off, open or opened later, and says it is not one for new keys`)
    A.host.commit(() => { A.store.doc.title = 'ONE' }); A.s.flush(); await settle(60)
    ok(!tried(was) && (!local || later.store.doc.title === 'ONE'), local ? 'what is written in the new file is in it, too, and goes no further' : 'and hears nothing of what is written in the new file'); await done()
    // the room of another document, that nobody reset here
    const g2 = await file(), M = open({ ...g2, collab: { ...g2.collab, ...c } }); await wait()
    ok(M.c.on === true && tried(g2.collab.room) > 0 && M.said === 0, 'one whose room was not reset here: it connects as before'); await done()
  }
}
{
  // its own reset gives it a document of its own, and says nothing about the owner's room
  const f = await file(), mine = open(f), M = open({ ...f, collab: { ...f.collab, ownerPriv: undefined, invite: await mintInvite(f.collab.ownerPriv, 'writer') } }); await settle()
  await rotateKeys(M.s, M.host); await settle(); await start(mine); ok(mine.c.on === true && mine.said === 0 && tried(f.collab.room) > 0, 'an invited copy that takes new keys: the owner\'s file can be shared as before'); await done()
}
{
  const p = await mintCollab(), v1 = { v: undefined, owner: undefined, ownerPriv: undefined, writerPub: p.owner, writerPriv: p.ownerPriv }
  const { f1, was } = await reset('slides', v1); await done(); const o = open(f1); await settle()
  ok(o.c.on === false && !tried(was) && o.said === 1, 'a file from before there were owners (v1), reset here: off'); await done()
}
{
  const f = await file(), A = open(f); await settle()
  for (const m of [{ room: 7 }, { room: 'x y' }, { room: '' }, { at: 'x' }, { on: 1 }, { pv: 0 }]) A.s.onTabFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room: f.collab.room, on: false, at: Date.now(), reset: true, ...m })
  A.s.onFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room: f.collab.room, on: false, at: Date.now(), reset: true }); await settle()
  ok(A.c.on === true && A.said === 0, 'a message that is not whole, or that comes over the relay, switches nothing off'); await done()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
