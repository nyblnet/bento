#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Saving is not sharing: a document joins the relay only after someone shares it.
//
//   node --no-warnings scripts/test-share-opt-in.ts
//
// Credentials are minted at creation, switched off (`on: false, shared: false`).
// Real stores, sessions and transports of slides, spaces, type and talk; the
// WebSocket is a stand-in that only counts, so nothing can reach a relay. Held:
//   - new, edited, saved and opened again: no socket;
//   - sharing switches it on, in the document, before the copy is made;
//   - files from before go on as they were: on, off, or (v0.8) with no `on`;
//   - Reset access does not switch anything on or off;
//   - two copies of an unshared file edited apart still merge once live, and what
//     that state puts in a file is what these apps already put there: talk, and a
//     file whose sharing was stopped, get nothing new;
//   - a share that writes no copy leaves the document off; a second tab follows;
//   - pictures are not uploaded before sharing;
//   - invite and view-only copies are on, and carry no `shared` and no private key.

const g = globalThis as Record<string, any>
g.window ??= { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (h: any) => clearTimeout(h), setInterval: () => 0, clearInterval() {}, addEventListener() {} }
g.document ??= { hidden: false, addEventListener() {} }
g.addEventListener ??= () => {}
g.BroadcastChannel = class { onmessage = null; addEventListener() {} postMessage() {} close() {} }
const ls = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) } })
const sockets: string[] = []
g.WebSocket = class { static OPEN = 1; readyState = 0; constructor(url: string) { sockets.push(url) } addEventListener() {} send() {} close() {} }

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const online = await import('../kernel/src/sync/online.ts')
const { mintCollab, joinFromDoc, startSharing, stopSharing, rotateKeys, sharingOn, disconnectOnline } = online
const neverShared = (online as any).neverShared ?? (() => null)

let failures = 0, checks = 0
const ok = (cond: unknown, msg: string) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
/** a sync state as text, letters joined */
const spelled = (s: any) => JSON.stringify(s) + Object.values(s.txt ?? {}).map((t: any) => t.toks.map((x: any) => x.t).join('')).join('|')
let requests = 0
g.fetch = async () => { requests++; throw new Error('no network in this rig') }
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))

interface App { name: string; fresh: () => any; open: (doc: any) => { store: any; host: any; s: any }; text: (doc: any, t?: string) => string; edit: (o: any, f: (doc: any) => void) => void; keeps: boolean }
const { setEncryptionPassword, encodeDocBody, decryptEnvelope } = await import('../kernel/src/save.ts') as any
const slides = { S: await import('../slides/src/store.ts'), Y: await import('../slides/src/sync/session.ts'), M: await import('../slides/src/model.ts'), C: await import('../slides/src/share.ts') }
const spaces = { S: await import('../spaces/src/store.ts'), Y: await import('../spaces/src/sync/session.ts'), T: await import('../spaces/src/starter.ts'), C: await import('../spaces/src/share.ts') } as any
const type = { S: await import('../type/src/store.ts'), Y: await import('../type/src/sync/session.ts'), M: await import('../type/src/model.ts'), C: await import('../type/src/share.ts') } as any
const talk = { S: await import('../talk/src/store.ts'), Y: await import('../talk/src/sync/session.ts'), M: await import('../talk/src/model.ts'), C: await import('../talk/src/share.ts') } as any
const plain = (S: any, Y: any) => (doc: any) => { const store = new S.Store(copy(doc)); return { store, host: store, s: new Y.SyncSession(store) } }
const commit = (o: any, f: (d: any) => void) => { o.store.commit(() => f(o.store.doc)); o.s.flush() }
const set = (get: (d: any) => any, k: string) => (d: any, t?: string) => { const n = get(d); if (t !== undefined) n[k] = t; return n[k] }
const APPS: App[] = [
  { name: 'slides', keeps: true, open: plain(slides.S, slides.Y), edit: commit, text: set((d) => d.slides[0].elements[0], 'html'),
    fresh: () => { const d = slides.M.newDoc() as any; d.docId = 'd-slides'; d.slides[0].elements = [{ id: 'e', type: 'text', x: 0, y: 0, w: 9, h: 9, html: 'one' }, { id: 'f', type: 'text', x: 0, y: 0, w: 9, h: 9, html: 'two' }]; return d } },
  { name: 'spaces', keeps: true, open: plain(spaces.S, spaces.Y), edit: commit, text: set((d) => d.pages[0].blocks[0], 'html'),
    fresh: () => { const d = copy(spaces.T.starterDoc()); d.docId = 'd-spaces'; d.pages[0].blocks = [{ id: 'e', type: 'p', html: 'one' }, { id: 'f', type: 'p', html: 'two' }]; return d } },
  { name: 'type', keeps: true, text: set((d) => d.body[0], 'text'),
    open: (doc) => { const store = new type.S.Store(copy(doc)); return { store, host: type.Y.hostStore(store), s: new type.Y.SyncSession(store, () => ({ block: '' }), () => {}) } },
    edit: (o, f) => { o.host.commit(() => f(o.store.doc)); o.s.flush() },
    fresh: () => { const d = type.M.emptyDoc(); d.docId = 'd-type'; d.body = [{ id: 'e', kind: 'para', text: 'one' }, { id: 'f', kind: 'para', text: 'two' }]; return d } },
  { name: 'talk', keeps: false, open: plain(talk.S, talk.Y), edit: commit, text: set((d) => d.channels[0].messages[0], 'text'),
    fresh: () => { const d = copy((talk.M.starterDoc ?? talk.M.emptyDoc ?? talk.M.newDoc)()); d.docId = 'd-talk'; d.channels[0].messages = [{ id: 'e', by: 'a', at: 't', text: 'one' }, { id: 'f', by: 'a', at: 't', text: 'two' }]; return d } },
]
/** what every app does when it opens a document (tryJoin) */
const tryJoin = (o: any) => { if (sharingOn(o.host) && o.s.shareEligible()) joinFromDoc(o.s, o.host) }
const saved = (o: any) => { o.s.stampInto(o.store.doc); return copy(o.store.doc) }
const close = (o: any) => disconnectOnline(o.s)
/** a new document has its keys: they are made in the background, and a busy machine takes its time */
const opened = async (o: any) => { for (let i = 0; i < 500 && !o.store.doc.collab; i++) await settle(10); return o }
/** sockets opened while `f` runs: waits for the `want` expected, then a moment for any more */
const dialled = async (f: () => unknown, want = 0) => { const n = sockets.length; await f(); for (let i = 0; i < 500 && sockets.length - n < want; i++) await settle(10); await settle(); return sockets.length - n }

for (const app of APPS) {
  console.log(`\n${app.name}`)
  let file: any, n = 0
  {
    const o = await opened(app.open(app.fresh()))
    n = await dialled(async () => { tryJoin(o); app.edit(o, (d) => app.text(d, 'an edit')); file = saved(o); tryJoin(o); const p = app.open(file); tryJoin(p); app.edit(p, (d) => app.text(d, 'another')); file = saved(p); tryJoin(app.open(file)) })
    ok(n === 0 && file.collab?.on === false && file.collab.shared === false && neverShared(o.host) === true, `new, edited, saved, opened again, twice: ${n} sockets (on ${file.collab?.on}, shared ${file.collab?.shared})`)
  }
  {
    const o = app.open(file); let before: any
    n = await dialled(async () => { o.s.enableSharing(); const p = startSharing(o.s, o.host); await p; before = copy(o.store.doc.collab) }, 1)
    ok(n === 1 && before.on === true && !('shared' in before) && neverShared(o.host) === false, `shared: it connects, and the document says so at once (${n} socket, on ${before.on})`)
    const live = saved(o); close(o)
    const p = app.open(live)
    ok(await dialled(() => tryJoin(p), 1) === 1, 'a copy saved after that connects when it is opened')
    const room = p.store.doc.collab.room
    await rotateKeys(p.s, p.host)
    ok(p.store.doc.collab.on === true && !('shared' in p.store.doc.collab) && p.store.doc.collab.room !== room, 'Reset access on a live one: a new room, still on')
    app.edit(p, (d) => app.text(d, 'typed while it was shared'))
    const mailed = app.open(saved(p)) // a copy, edited apart before sharing is stopped
    app.edit(mailed, (d) => app.text(d, 'NEW typed while it was shared')); const apart = saved(mailed)
    stopSharing(p.s, p.host)
    app.edit(p, (d) => app.text(d, ''))
    const off = saved(p), none = copy(p.store.doc)
    delete none.collab.sync
    const bare = saved(app.open(none))
    ok(await dialled(() => tryJoin(app.open(off))) === 0 && off.collab.on === false && neverShared(p.host) === false, 'stopped, saved, opened again: no socket')
    ok(!!off.collab.sync && !/typed while/.test(spelled(off.collab.sync)) && !bare.collab.sync, 'its state is brought up to date, without what was deleted since; one that has none gets none')
    {
      const again = app.open(off), was = apart.collab.sync
      again.s.enableSharing(); again.store.doc.collab.on = true // started again
      again.s.applySnapshot(copy(apart), copy(was)); const other = app.open(apart); other.s.applySnapshot(copy(again.store.doc), copy(saved(again).collab.sync))
      ok(app.text(again.store.doc) === 'NEW ' && app.text(other.store.doc) === 'NEW ' && !/typed while/.test(spelled(saved(other).collab.sync)), `started again: a copy edited apart before the stop is merged, and what was deleted stays so (“${app.text(again.store.doc)}”)`)
    }
    {
      setEncryptionPassword('open sesame')
      const body = await encodeDocBody(off); setEncryptionPassword(null)
      const inside = JSON.parse(await decryptEnvelope(JSON.parse(body), 'open sesame') ?? '{}')
      ok(!body.includes('typed') && !!inside.collab?.sync && !/typed while/.test(spelled(inside.collab.sync)), 'a file with a password, unpacked: nothing of it either')
    }
    await rotateKeys(p.s, p.host)
    ok(p.store.doc.collab.on === false && p.store.doc.collab.shared === false, 'Reset access on a stopped one: still off, and nobody has a copy for the new room')
    // an older version switches `on` and does not know `shared`
    p.store.doc.collab.on = true; p.store.doc.collab.shared = false
    stopSharing(p.s, p.host)
    ok(neverShared(p.host) === false, 'switched on by an older version, then stopped here: stopped, not never shared')
  }
  {
    const o = app.open(file); await rotateKeys(o.s, o.host)
    ok(o.store.doc.collab.on === false && o.store.doc.collab.shared === false, 'Reset access on one nobody shared: still off, still unshared')
  }
  {
    // a share action that writes no copy, and one that does
    const o = app.open(file), { shareState, settleShare } = online as any
    for (const written of [false, true]) {
      const before = shareState?.(o.host)
      o.s.enableSharing(); await startSharing(o.s, o.host); settleShare?.(o.s, o.host, before, written)
      if (!written) ok(before && o.store.doc.collab.on === false && neverShared(o.host) === true, 'a share that wrote no copy: off again, and still unshared')
      else ok(o.store.doc.collab.on === true && !('shared' in o.store.doc.collab), 'one that did: on')
    }
    close(o)
  }
  {
    // two tabs of one browser on one unshared file
    const A = app.open(file), B = app.open(file), other = app.open({ ...copy(file), collab: { ...copy(file).collab, room: 'wss://sync.bento.page/d/wother' } })
    const wire: any[] = []; for (const t of A.s.transports) t.send = (f: any) => { wire.push(copy(f)) }
    const stopped = app.open(file); stopSharing(stopped.s, stopped.host); delete stopped.store.doc.collab.shared; await settle(5)
    A.s.enableSharing(); await startSharing(A.s, A.host); A.s.tellTabs?.(); close(A)
    n = await dialled(async () => { for (const f of wire.filter((f) => f.t === 'shared' || f.t === 'sharing')) for (const o of [B, other, stopped]) (o.s.onTabFrame ?? o.s.onFrame).call(o.s, f); await settle(); tryJoin(B); tryJoin(other); tryJoin(stopped) }, 1)
    ok(n === 1 && B.store.doc.collab.on === true && !('shared' in B.store.doc.collab) && other.store.doc.collab.on === false && stopped.store.doc.collab.on === true, `shared in one tab: other tabs of that file follow, one stopped before included; another file does not (${n})`)
    close(B)
  }
  {
    // files from before this change
    for (const [what, on, want] of [['on', true, 1], ['with no `on` (v0.8)', undefined, 1], ['off', false, 0]] as Array<[string, boolean | undefined, number]>) {
      const d = app.fresh(), c = { ...(await mintCollab()) } as any
      delete c.shared; delete c.on; if (on !== undefined) c.on = on
      d.collab = c
      const o = app.open(d), was = JSON.stringify(o.store.doc.collab)
      n = await dialled(() => tryJoin(o), want)
      const same = JSON.stringify(o.store.doc.collab) === was
      const s = saved(o), stamped = !!s.collab.sync; delete s.collab.sync; close(o)
      ok(n === want && same && JSON.stringify(s.collab) === was && stamped === (on !== false), `an older file that is ${what}: ${n} sockets, its sharing block unchanged`)
    }
  }
  {
    // two people edit copies of a file nobody shared, then go live
    const start = await opened(app.open(app.fresh())); const f = saved(start)
    const P = app.open(f), Q = app.open(f)
    app.edit(P, (d) => app.text(d, 'one, by P')); app.edit(Q, (d) => { d.title = 'by Q' })
    const p = app.open(saved(P)), q = app.open(saved(Q))
    const a = p.s.snapshot(), b = q.s.snapshot()
    p.s.applySnapshot(copy(b.doc), copy(b.state)); q.s.applySnapshot(copy(a.doc), copy(a.state))
    const both = [p, q].every((o) => app.text(o.store.doc) === 'one, by P' && o.store.doc.title === 'by Q')
    if (app.keeps) ok(both, 'two copies edited apart while unshared: both edits survive when they meet')
    // what that puts in the file
    const T = await opened(app.open(app.fresh()))
    app.edit(T, (d) => app.text(d, 'one SECRET DRAFT')); app.edit(T, (d) => app.text(d, 'one'))
    const now = saved(T)
    T.store.doc.collab.on = true; delete T.store.doc.collab.shared; const before = saved(T)
    if (app.keeps) ok(JSON.stringify(now.collab.sync) === JSON.stringify(before.collab.sync), `and its file holds exactly the state a saved file held before (${JSON.stringify(now.collab.sync).length} characters)`)
    else ok(!now.collab.sync && !JSON.stringify(now).includes('SECRET DRAFT'), 'a file nobody shared holds no sync state, as before: no text that was deleted')
  }
}

console.log('\nthe copies people send')
{
  const priv = (c: any, d: any) => [d.collab.ownerPriv, d.collab.writerPriv].filter(Boolean).every((k) => !JSON.stringify(c).includes(k))
  for (const [name, app, C] of [['slides', APPS[0], slides.C], ['spaces', APPS[1], spaces.C], ['type', APPS[2], type.C]] as Array<[string, App, any]>) {
    const o = await opened(app.open(app.fresh()))
    o.s.enableSharing(); await startSharing(o.s, o.host); o.s.stampInto(o.store.doc)
    const d = copy(o.store.doc)
    const invite = name === 'spaces' ? await C.inviteCopy(d, {}) : await C.inviteCopy(d, d.collab.ownerPriv), reader = C.readerCopy(copy(o.store.doc))
    close(o)
    for (const [what, c] of [['invite', invite], ['view-only copy', reader]] as Array<[string, any]>) {
      const p = app.open(c); const k = await dialled(() => tryJoin(p), 1); close(p)
      ok(k === 1 && c.collab.on === true && !('shared' in c.collab) && priv(c, d), `${name}, ${what}: it connects, and carries no owner key and no \`shared\``)
    }
  }
}

console.log('\npictures')
{
  const app = APPS[0], big = () => ({ pic: `data:image/png;base64,${'iVBORw0KGgo'.repeat(20_000)}` }), n = requests, k = sockets.length
  const o = await opened(app.open({ ...app.fresh(), assets: big() }))
  app.edit(o, (d) => app.text(d, 'beside a picture')); await settle(200)
  const p = app.open(saved(o)); tryJoin(p); app.edit(p, (d) => app.text(d, 'again')); await settle(200)
  ok(requests === n && sockets.length === k, `a large picture in a document nobody shared is not uploaded (${requests - n} requests)`)
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
