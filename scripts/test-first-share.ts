#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A document gets its keys when it is first shared.
//
//   node --no-warnings scripts/test-first-share.ts
//
// It is created with keys that are switched off (`shared: false`). The first share gives it
// others, for good: every tab of this browser goes on with them, a file that was not saved
// since finds them again here, and a share that wrote no copy leaves the document as it was.
// Files that were shared before, in any version, keep the keys they have.
// Real stores and sessions of the apps; a BroadcastChannel of this process, no network.
const g = globalThis as Record<string, any>
g.window = globalThis
g.document ??= { hidden: false, addEventListener() {} }
g.addEventListener ??= () => {}
const chans = new Map<string, Set<any>>(), wire: any[] = [], ls = new Map<string, string>()
let storing = true
g.BroadcastChannel = class {
  onmessage: any = null; name: string
  constructor(name: string) { this.name = name; if (!chans.has(name)) chans.set(name, new Set()); chans.get(name)!.add(this) }
  addEventListener() {}
  postMessage(m: any) { wire.push(structuredClone(m)); for (const c of chans.get(this.name)!) if (c !== this) setTimeout(() => c.onmessage?.({ data: structuredClone(m) }), 0) }
  close() { chans.get(this.name)?.delete(this) }
}
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => (storing ? ls.get(k) ?? null : null), setItem: (k: string, v: string) => { if (!storing) throw new Error('blocked'); ls.set(k, String(v)) }, removeItem: (k: string) => void ls.delete(k),
} })
g.WebSocket = class { static OPEN = 1; readyState = 0; addEventListener() {} send() {} close() {} }

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { mintCollab, startSharing, stopSharing, shareState, settleShare, rotateKeys, disconnectOnline, neverShared, mintInvite, nextKeys, openKeys, withKeys } = await import('../kernel/src/sync/online.ts') as any
const { setEncryptionPassword, encodeDocBody, decryptEnvelope } = await import('../kernel/src/save.ts') as any
const { setOffline } = await import('../kernel/src/net.ts') as any
const { SYNC_V } = await import('../kernel/src/sync/crdt.ts') as any
const from = async (app: string, ...ms: string[]) => Object.assign({}, ...await Promise.all(ms.map((m) => import(`../${app}/src/${m}.ts`)))) as any
const slides = await from('slides', 'store', 'sync/session', 'model', 'share'), spaces = await from('spaces', 'store', 'sync/session', 'starter', 'share')
const type = await from('type', 'store', 'sync/session', 'model', 'share'), talk = await from('talk', 'store', 'sync/session', 'model', 'share')

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = (x: any) => JSON.parse(JSON.stringify(x))
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms))
const APPS: Record<string, { fresh(): any; open(d: any): any }> = {
  slides: { fresh: () => slides.newDoc(), open: (d) => { const store = new slides.Store(d); return { store, host: store, s: new slides.SyncSession(store) } } },
  spaces: { fresh: () => spaces.starterDoc(), open: (d) => { const store = new spaces.Store(d); return { store, host: store, s: new spaces.SyncSession(store) } } },
  type: { fresh: () => type.emptyDoc(), open: (d) => { const store = new type.Store(d); return { store, host: type.hostStore(store), s: new type.SyncSession(store, () => ({ block: '' }), () => {}) } } },
  talk: { fresh: () => (talk.starterDoc ?? talk.emptyDoc)(), open: (d) => { const store = new talk.Store(d); return { store, host: store, s: new talk.SyncSession(store) } } },
}
let made = 0
const tabs: any[] = []
/** a saved file, never shared unless `collab` says otherwise */
async function file(app = 'slides', collab: any = {}) {
  const d = copy(APPS[app].fresh()); d.docId = `first-${++made}`; d.collab = copy({ ...await mintCollab(), ...collab })
  return d
}
function open(f: any, app = 'slides') {
  const t = APPS[app].open(copy(f)); tabs.push(t)
  Object.defineProperty(t, 'c', { get: () => t.store.doc.collab })
  return t
}
const free = () => { for (const x of tabs) disconnectOnline(x.s) } // one page, one connection
const start = async (t: any) => { free(); t.s.enableSharing(); await startSharing(t.s, t.host); t.s.tellTabs(); await settle() }
const saved = (t: any) => { t.s.stampInto(t.store.doc); return copy(t.store.doc) }
const done = async () => { free(); for (const t of tabs.splice(0)) { clearInterval(t.s.heartbeat); for (const tr of t.s.transports) tr.close() } wire.length = 0; await settle(5) }
const KEYS = ['room', 'key', 'owner', 'ownerPriv']
const keys = (c: any) => JSON.stringify(KEYS.map((k) => c?.[k]))
const none = (c: any, old: any) => KEYS.every((k) => c[k] && old[k] && c[k] !== old[k])
const lacks = (x: any, c: any) => !['key', 'ownerPriv'].some((k) => JSON.stringify(x).includes(c[k]))

for (const app of Object.keys(APPS)) {
  console.log(`\n${app}`)
  const f = await file(app, { links: [{ id: 'l' }] }), A = open(f, app), B = open(f, app); await settle()
  B.host.commit(() => { B.store.doc.title = 'typed, not saved' }); B.s.flush(); await settle()
  const state = !!saved(A).collab.sync, before = shareState(A.host)
  A.s.enableSharing(); await startSharing(A.s, A.host)
  ok(none(A.c, f.collab) && A.c.on === true && !('shared' in A.c) && neverShared(A.host) === false && JSON.stringify(A.c.links) === '[{"id":"l"}]' && !!saved(A).collab.sync, 'the first share gives it its keys, and it keeps the rest')
  const C = ({ slides, spaces, type, talk } as any)[app], priv = A.c.ownerPriv, d = copy(A.store.doc)
  const invite = app === 'spaces' ? await C.inviteCopy(d, {}) : app === 'talk' ? C.inviteCopy(d, { pub: 'p', priv: 'q', role: 'writer', sig: 's' }) : await C.inviteCopy(d, priv), reader = C.readerCopy(copy(d))
  ok([invite, reader].every((x) => x.collab.room === A.c.room && x.collab.key === A.c.key && lacks(x, f.collab) && !JSON.stringify(x).includes(priv)), 'an invite and a view-only copy have those, and nothing of the ones before')
  settleShare(A.s, A.host, before, true); await settle()
  ok(keys(B.c) === keys(A.c) && B.c.on === true && B.store.doc.title === 'typed, not saved' && (B.store.dirty ?? B.host.dirty) !== false, `the other tab goes on with them, and with what was typed in it${process.env.V ? ` ${B.c.on} ${B.store.doc.title} ${B.store.dirty} ${keys(B.c) === keys(A.c)}` : ''}`)
  await stopSharing(B.s, B.host); await settle(); const was = keys(A.c); await start(A)
  ok(keys(A.c) === was && keys(B.c) === was && B.c.on, 'stopped and started again: the same keys')
  const file2 = saved(B); await done(); const again = open(file2, app)
  ok(keys(again.c) === was && again.c.on === true && state === (app !== 'talk'), 'saved from the other tab and opened again: the same'); await done()
  {
    // no copy written
    const o = open(f, app), as = keys(o.c), mark = shareState(o.host); o.s.enableSharing(); await startSharing(o.s, o.host); const during = keys(o.c)
    settleShare(o.s, o.host, mark, false)
    ok(during !== as && keys(o.c) === as && o.c.on === false && neverShared(o.host) && o.c.links, 'a share that wrote no copy: the keys it had, off, never shared'); await done()
  }
  {
    // the step before the share must not come back with it
    const o = open(f, app); await settle(); o.host.commit(() => { o.store.doc.title = 'one' }); o.s.flush(); await start(o); const as = keys(o.c); o.store.undo?.(); o.s.flush(); await settle()
    ok(keys(o.c) === as && o.c.on === true, `undo of an edit made before: the keys stay (“${o.store.doc.title}”)`); await done()
  }
}

console.log('\nthe other tabs')
for (storing of [true, false]) {
  const how = storing ? '' : ', without site data'
  {
    const f = await file(), A = open(f), B = open(f), other = open(await file()); await settle(); await start(A)
    const D = open(f); await settle()
    ok(keys(B.c) === keys(A.c) && keys(D.c) === keys(A.c) && D.c.on && neverShared(other.host), `one opened later from the file as it was follows, another document does not${how}`)
    const sent = JSON.stringify(wire) + JSON.stringify([...ls])
    ok([A.c, f.collab].every((c) => lacks(sent, c)), `no key is sent or kept as it is${how}`)
    // the first is closed: the one that followed tells the next
    A.s.transports[0].close(); D.s.transports[0].close(); const E = open(f); await settle()
    ok(keys(E.c) === keys(B.c) && E.c.on, `and one opened after the first was closed${how}`)
    await stopSharing(B.s, B.host); await settle(); const F = open(f); await settle()
    ok(!E.c.on && keys(F.c) === keys(B.c) && F.c.on === false && !neverShared(F.host), `stopped: those too, and one opened later is stopped, not new${how}`)
    F.store.replaceDoc(copy(f)); await settle()
    ok(keys(F.c) === keys(B.c) && !F.c.on, `the old file loaded over it: the same${how}`)
    await done()
  }
  for (const [what, a, b] of [['the first is written and the second is not', true, false], ['the second is written and the first is not', false, true], ['both are', true, true]] as const) {
    const f = await file(), A = open(f), B = open(f); await settle()
    const x = shareState(A.host), one = startSharing(A.s, A.host); await one; free(); const y = shareState(B.host); await startSharing(B.s, B.host)
    const same = keys(A.c) === keys(B.c); settleShare(A.s, A.host, x, a); await settle(); settleShare(B.s, B.host, y, b); await settle()
    ok((same || !storing) && A.c.on && B.c.on && (keys(A.c) === keys(B.c) || !storing && a && b), `a file dialog in each of two tabs, ${what}: both tabs live${same ? ', with the same keys' : ''}${how}`)
    await done()
  }
}
storing = true

console.log('\na file from before, in this browser and in another')
{
  const f = await file(), A = open(f); await settle(); await start(A); const as = keys(A.c), now = saved(A); await done()
  const late = open(f); await settle(); const off = late.c.on; await start(late)
  ok(off === false && keys(late.c) === as, 'the file that was not saved after the first share: off, and when it is shared, where the first went'); await done()
  const live = open(now), old = open(f); await settle()
  ok(keys(old.c) === as && old.c.on, 'opened beside the saved one, which is live: it follows'); await done()
  const kept = new Map(ls); ls.clear(); const else_ = open(f); await start(else_)
  ok(none(else_.c, JSON.parse(`{${KEYS.map((k, i) => `"${k}":${JSON.stringify(JSON.parse(as)[i])}`)}}`)) && none(else_.c, f.collab), 'shared in another browser: a document of its own'); await done()
  for (const [k, v] of kept) ls.set(k, v)
}

console.log('\nthe saved file, and one from before beside it')
for (const app of Object.keys(APPS)) {
  const f = await file(app), A = open(f, app); await settle(); await start(A); await stopSharing(A.s, A.host); const now = saved(A), as = keys(A.c); await done()
  {
    // reopened, the saved one is on and stopped there; then the one from before is opened, and somebody goes live in it
    const S = open({ ...now, collab: { ...now.collab, on: true } }, app); await settle(); await stopSharing(S.s, S.host); const B = open(f, app); await settle()
    await start(B)
    ok(B.c.on && S.c.on && keys(B.c) === as && keys(S.c) === as, `${app}: stopped in the saved one, live in the one from before: one press, and both are`); await done()
  }
  {
    const S = open(now, app), B = open(f, app); await settle(); await start(S)
    ok(S.c.on && B.c.on && keys(B.c) === as, `${app}: live in the saved one: the one from before follows`); await done()
  }
}

console.log('\nwhile the keys are made')
{
  const f = await file(), A = open(f), B = open(f); await settle(); free(); ls.clear(); A.s.enableSharing(); B.s.enableSharing()
  await Promise.all([startSharing(A.s, A.host), startSharing(B.s, B.host)]); A.s.tellTabs(); B.s.tellTabs(); await settle()
  ok(keys(A.c) === keys(B.c) && A.c.on && B.c.on && none(A.c, f.collab), 'two tabs pressed in the same moment: the same keys'); await done()
  ls.clear(); const [x, y] = await Promise.all([nextKeys(f.collab), nextKeys(f.collab)]); ok(keys(x.creds) === keys(y.creds), 'and when both make some: those of the first')
}
for (const third of [false, true]) {
  // in two real tabs a record of one is not in the storage of the other at once: each makes its own
  // How often they do is chance, so it goes on until six did. A window opened right after such a
  // moment can still take the room that lost (one in a hundred: a known fault, DECISIONS), so
  // that one is judged only where there was one room; the others always are.
  let bad = 0, rooms = 0, i = 0, late1 = 0
  for (; i < 12 || rooms < 6; i++) {
    if (i === 200) { bad++; break } // they never do: then this proves nothing
    const f = await file(), A = open(f), B = open(f), C = third ? open(f) : null; await settle(); storing = i % 2 > 0
    for (const t of [A, B]) { free(); t.s.enableSharing(); ls.clear(); const k = await nextKeys(f.collab); await startSharing(t.s, t.host, k); if (i % 3) t.s.tellTabs() }
    const apart = keys(A.c) !== keys(B.c); if (apart) rooms++
    if (!(i % 3)) { B.s.tellTabs(); A.s.tellTabs() }
    storing = true; const all = [A, B, C].filter(Boolean), one = (): boolean => all.every((t: any) => t.c.on && keys(t.c) === keys(A.c))
    // (they open each other's keys first: how long that takes is this machine's matter)
    for (let n = 0; n < 100 && !one(); n++) await settle()
    await settle(60)
    if (!one() || A.c.room > B.c.room) bad++
    const late = open(f); await settle(); if (keys(late.c) !== keys(A.c)) { if (apart) late1++; else bad++ } await done()
  }
  ok(!bad, `two tabs at once, each with keys of its own: they end with the same${third ? ', and a third tab' : ''} (${bad} of ${i} do not; ${rooms} began apart${late1 ? `; NOTE: ${late1} opened right after took the other room` : ''})`)
}
{
  const f = await file(), g2 = await file(), A = open(f); await settle(); const p = startSharing(A.s, A.host); A.store.replaceDoc(copy(g2)); await p; await settle()
  ok(A.c.on === false && neverShared(A.host) && keys(A.c) === keys(g2.collab), 'another document opened meanwhile: it is not shared'); await done()
  const B = open(f); await settle(); const q = startSharing(B.s, B.host); B.store.doc.collab = copy(f.collab); await q; B.s.tellTabs(); await settle()
  ok(B.c.on && none(B.c, f.collab), 'its block put back meanwhile, by an undo or the same file loaded: new keys all the same'); await done()
  const other = await file(), C = open(f); await settle(); const r = startSharing(C.s, C.host); C.store.doc.collab = copy(other.collab); await r
  ok(C.c.on && none(C.c, f.collab) && none(C.c, other.collab), 'and with another block, never shared either'); await done()
}
{
  // a file that was shared, loaded over it while the dialog is up
  const f = await file(), was = await file('slides', { on: true, shared: undefined }), A = open(f); await settle(); const mark = shareState(A.host); await startSharing(A.s, A.host)
  A.store.doc.collab = copy(was.collab); settleShare(A.s, A.host, mark, false)
  ok(keys(A.c) === keys(was.collab) && !neverShared(A.host), 'a cancelled dialog leaves the keys of a file loaded meanwhile'); await done()
}
{
  const f = await file(), A = open(f), B = open(f); await settle(); B.store.setDirty(false); A.store.setDirty(false); await start(A)
  ok(A.store.dirty && B.store.dirty, 'both have something to save, though everything was saved a moment before'); await done()
}
{
  const f = await file(), A = open(f), B = open(f), g2 = await file(); await settle(); const p = start(A); await new Promise((r) => { const t = B.s.onTabFrame.bind(B.s); B.s.onTabFrame = (x: any) => { t(x); if (x.keys) { B.store.doc.collab = copy(g2.collab); r(0) } } }); await p
  ok(keys(B.c) === keys(g2.collab) && !B.c.on, 'a tab whose file was replaced while it opened the keys does not take them'); await done()
}

{
  // a stop is heard, and Go live pressed here before the keys it speaks of are open
  const f = await file(), A = open(f); await settle(); await start(A); const as = keys(A.c), room = A.c.room; await done()
  const B = open(f); await settle(); B.s.onTabFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room, on: false, at: Date.now() }); B.s.enableSharing(); await startSharing(B.s, B.host); B.s.tellTabs(); await settle()
  ok(B.c.on && keys(B.c) === as, 'Go live pressed right after a stop elsewhere: it is live'); await done()
  const C = open(f); await settle(); C.store.setDirty(false); C.s.onTabFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room, on: false, at: Date.now() }); await settle()
  ok(!C.c.on && keys(C.c) === as && C.store.dirty, 'a tab that only hears the stop has the keys, and has them to save'); await done()
}

console.log('\nReset access, and a dialog cancelled before')
{
  const f = await file('slides', { links: [{ id: 'l' }] }), A = open(f); await settle(); const mark = shareState(A.host); await startSharing(A.s, A.host); const during = keys(A.c); settleShare(A.s, A.host, mark, false)
  A.host.commit(() => { A.store.doc.title = 'edited since' }); A.s.flush(); await start(A)
  const inv = await slides.inviteCopy(copy(A.store.doc), A.c.ownerPriv)
  ok(keys(A.c) === during && inv.collab.room === A.c.room && JSON.stringify(A.c.links) === '[{"id":"l"}]' && !JSON.stringify(ls.get([...ls.keys()][0])).includes(A.c.key), 'an invite cancelled, an edit, then Go live: one set of keys, in the invite too, and the links are there')
  const B = open(f); await settle(); const first = keys(A.c)
  await rotateKeys(A.s, A.host); await settle(); const reset = keys(A.c)
  ok(reset !== first && !B.c.on && keys(B.c) !== reset, 'Reset access: the other tab stops, and does not get the new ones'); await done()
  const late = open(f); await settle(); await start(late)
  ok(late.c.on && ![first, reset, keys(f.collab)].includes(keys(late.c)), 'a file from before the first share, shared after that: neither the room that was reset nor the new one'); const own = keys(late.c); await done()
  const again = open(f); await start(again); ok(keys(again.c) === own, 'and there again the next time'); await done()
}

console.log('\nin offline mode')
{
  const f = await file(), A = open(f), B = open(f); await settle(); setOffline(true)
  const cancelled = shareState(A.host); await startSharing(A.s, A.host); settleShare(A.s, A.host, cancelled, false); await settle()
  const back = keys(A.c) === keys(f.collab) && neverShared(A.host), before = shareState(A.host); await startSharing(A.s, A.host)
  const invite = await slides.inviteCopy(copy(A.store.doc), A.c.ownerPriv); settleShare(A.s, A.host, before, true); await settle(); setOffline(false)
  const off = [A, B].every((t) => t.c.on === false && !neverShared(t.host) && t.c.room === invite.collab.room); await start(B)
  ok(back && none(A.c, f.collab) && off && [A, B].every((t) => t.c.on && t.c.room === invite.collab.room), 'an invite written then: nothing is live, and the deck is found where the invite says once somebody goes live; cancelled, it is as it was'); await done()
}

{
  // with a password: the block, keys and all, is inside
  const f = await file(), A = open(f); await settle(); await start(A); setEncryptionPassword('open sesame')
  const body = await encodeDocBody(saved(A)), back = JSON.parse(await decryptEnvelope(JSON.parse(body), 'open sesame')); setEncryptionPassword(null)
  const B = open(back); ok(lacks(body, A.c) && keys(B.c) === keys(A.c) && B.c.on, 'saved with a password and opened again: the same keys, and none outside'); await done()
}

console.log('\nwhat was shared before keeps its keys')
const pair = await mintCollab(), block = (c: any) => { const { on: _o, shared: _s, sync: _y, ...r } = c; return JSON.stringify(r) }
for (const [what, c] of [['on', { on: true, shared: undefined }], ['with no `on` (v0.8)', { on: undefined, shared: undefined }], ['stopped', { on: false, shared: undefined }], ['switched on by an older version', { on: true }],
  ['a member\'s', { ownerPriv: undefined, invite: await mintInvite((await mintCollab()).ownerPriv, 'writer') }], ['view-only', { ownerPriv: undefined, role: 'reader' }], ['shared by one key pair (v1)', { v: undefined, owner: undefined, ownerPriv: undefined, writerPub: pair.owner, writerPriv: pair.ownerPriv }]] as Array<[string, any]>) {
  const f = await file('slides', c), A = open(f), B = open(f); await settle(); const was = block(f.collab)
  await start(A)
  ok([A, B].every((t) => block(t.c) === was) && A.c.on !== false, `${what}: the same block`); await done()
}
{
  const f = await file(), A = open(f); await rotateKeys(A.s, A.host); const as = keys(A.c)
  ok(neverShared(A.host) && as !== keys(f.collab), 'Reset access on one never shared: new keys, still never shared'); await done()
}

console.log('\nrecords that do not fit')
{
  const f = await file(), next = await nextKeys(f.collab), other = await mintCollab(), text = (c: any) => new TextEncoder().encode(JSON.stringify(c))
  ok(keys(await openKeys(f.collab, next.sealed)) === keys(next.creds) && keys((await nextKeys(f.collab)).creds) === keys(next.creds), 'asked twice: the same')
  const b = (x: Uint8Array) => Buffer.from(x).toString('base64url'), seal = async (c: any, by = f.collab) => { const k = await crypto.subtle.importKey('raw', Buffer.from(by.key, 'base64url'), 'AES-GCM', false, ['encrypt']), iv = crypto.getRandomValues(new Uint8Array(12)); return { room: f.collab.room, i: b(iv), d: b(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, text(c)))) } }
  const bad = [null, 7, {}, { ...next.sealed, room: 'x' }, { ...next.sealed, d: 'AAAA' }, { ...next.sealed, i: 5 }, await seal(next.creds, other), await seal({ ...next.creds, owner: other.owner }), await seal({ room: next.creds.room }), await seal(null)]
  const kept = [...ls]; ls.clear() // what this browser has of its own would be taken, rightly
  const A = open(f); await settle(); let took = 0
  for (const k of bad) { if (await openKeys(f.collab, k)) took++; A.s.onTabFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room: next.creds.room, on: true, at: Date.now(), keys: k }) }
  await settle()
  ok(!took && keys(A.c) === keys(f.collab) && A.c.on === false, 'junk, one for other keys, one whose room is not its owner\'s: nothing is taken')
  A.s.onFrame({ t: 'sharing', a: 'x', pv: SYNC_V, room: next.creds.room, on: true, at: Date.now(), keys: next.sealed }); await settle()
  ok(keys(A.c) === keys(f.collab), 'nor anything that comes over the relay')
  for (const [k, v] of kept) ls.set(k, v)
  for (const k of ls.keys()) ls.set(k, '{"room":'); const again = await nextKeys(f.collab)
  ok(again && none(again.creds, f.collab), 'a record that cannot be read: new keys')
  ok(keys(withKeys({ ...f.collab, sync: 1, links: 2, audience: 3 }, again.creds)) === keys(again.creds) && !withKeys({ ...f.collab, audience: 3 }, again.creds).audience, 'tickets of the old keys do not go along'); await done()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
