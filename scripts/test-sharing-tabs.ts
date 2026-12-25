#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Starting and stopping sharing, in every open tab of one document.
//
//   node --no-warnings scripts/test-sharing-tabs.ts
//
// "Stop sharing" told no other tab: they stayed live, and saved the file switched on.
// And after a stop, starting again reached none of them. The newest choice a person
// makes in any tab of this browser now holds in all of them, a stop on a tie. Each tab
// here is slides' Store and the kernel's session, on a BroadcastChannel of this process;
// nothing leaves it. In built apps: scripts/test-sharing-tabs-browser.mjs.
const g = globalThis as Record<string, any>
g.window = globalThis
g.document ??= { hidden: false, addEventListener() {} }
g.addEventListener ??= () => {}
const chans = new Map<string, Set<any>>(), wire: any[] = []
g.BroadcastChannel = class {
  onmessage: any = null; name: string
  constructor(name: string) { this.name = name; if (!chans.has(name)) chans.set(name, new Set()); chans.get(name)!.add(this) }
  addEventListener() {}
  postMessage(m: any) { wire.push(structuredClone(m)); for (const c of chans.get(this.name)!) if (c !== this) setTimeout(() => c.onmessage?.({ data: structuredClone(m) }), 0) }
  close() { chans.get(this.name)?.delete(this) }
}
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } })
g.WebSocket = class { static OPEN = 1; readyState = 0; addEventListener() {} send() {} close() {} }

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { mintCollab, startSharing, stopSharing, shareState, settleShare, rotateKeys, disconnectOnline } = await import('../kernel/src/sync/online.ts') as any
const { SYNC_V } = await import('../kernel/src/sync/crdt.ts') as any
const { Store } = await import('../slides/src/store.ts') as any
const { SyncSession } = await import('../slides/src/sync/session.ts') as any
const { newDoc } = await import('../slides/src/model.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = (x: any) => JSON.parse(JSON.stringify(x))
const settle = (ms = 25) => new Promise((r) => setTimeout(r, ms))

let made = 0
/** A saved file: never shared, unless `collab` says otherwise. */
async function file(collab: any = {}) {
  const d = newDoc(); d.docId = `tabs-${++made}`
  d.collab = { ...await mintCollab(), ...collab }
  for (const k of Object.keys(d.collab)) if (d.collab[k] === undefined) delete d.collab[k]
  return copy(d)
}
const live = { on: true, shared: undefined }, stopped = { on: false, shared: undefined }
const tabs: any[] = []
function open(f: any) {
  const store = new Store(copy(f)), s = new SyncSession(store), told: boolean[] = []
  s.onSharing?.((on: boolean) => told.push(on))
  const t = { store, s, told, get on() { return store.doc.collab.on !== false }, get never() { return store.doc.collab.shared === false } }
  tabs.push(t); return t
}
/** the connection is one per page, and all of these are one page: free it first */
const start = async (t: any) => { for (const x of tabs) disconnectOnline(x.s); t.s.enableSharing(); await startSharing(t.s, t.store); t.s.tellTabs(); await settle() }
const stop = async (t: any) => { stopSharing(t.s, t.store); await settle() }
/** what is written when this tab saves */
const saved = (t: any) => { t.s.stampInto(t.store.doc); return copy(t.store.doc) }
const done = async () => { for (const t of tabs.splice(0)) { disconnectOnline(t.s); clearInterval(t.s.heartbeat); for (const tr of t.s.transports) tr.close() } await settle(5) }
const is = (...t: any[]) => t.map((x) => (x.on ? 'on' : 'off')).join(' ')

console.log('\nstop, and start again')
{
  const f = await file(), A = open(f), B = open(f), other = open(await file()); await settle()
  await start(A)
  ok(is(A, B) === 'on on' && !B.never, `started in one: ${is(A, B)}`)
  B.store.setDirty(false)
  await stop(A)
  ok(is(A, B) === 'off off' && B.store.dirty && B.told.at(-1) === false, `stopped in one: ${is(A, B)}, and the other says so and has it to save`)
  await start(B)
  ok(is(A, B) === 'on on' && A.told.at(-1) === true, `started again, in the other: ${is(A, B)}`)
  await stop(B); await start(A); await stop(A)
  ok(is(A, B) === 'off off' && !other.on && other.never && !other.told.length, `and so on; another file is left alone: ${is(A, B)}`)
  for (const [n, t] of [['one', A], ['the other', B]] as const) {
    await done(); const again = open(saved(t)); await settle()
    ok(!again.on && !again.never, `saved from ${n} and opened again: stopped`)
  }
  await done()
}
{
  const f = await file(stopped), A = open(f), B = open(f); await settle()
  await start(A)
  ok(is(A, B) === 'on on', `a file with \`on: false\` and no \`shared\`: ${is(A, B)}`)
  await done(); const again = open(saved(B)); await settle()
  ok(again.on, 'the other tab saves it switched on')
  await done()
}
{
  const f = await file(live), A = open(f), B = open(f); await settle()
  B.store.commit(() => { B.store.doc.title = 'typed, not saved' }); B.s.flush(); await settle()
  await stop(A)
  ok(is(A, B) === 'off off' && B.store.doc.title === 'typed, not saved' && B.store.dirty, 'a tab with unsaved work: off, and the work is still there and unsaved')
  await done()
}

console.log('\nopened later')
{
  const f = await file(live), A = open(f); await settle(); await stop(A)
  const B = open(f); await settle()
  ok(is(A, B) === 'off off', `stopped in one while another opens from the file as it was: ${is(A, B)}`)
  const C = open(f), D = open(f); await settle()
  ok(is(A, B, C, D) === 'off off off off', `and two more: ${is(A, B, C, D)}`)
  await start(C); const E = open(await copy(saved(A))); await settle()
  ok(is(A, B, C, D, E) === 'on on on on on', `started again: all, one opened since included: ${is(A, B, C, D, E)}`)
  await done()
}
{
  // live because its file is; nobody chose anything
  const f = await file(), A = open({ ...copy(f), collab: { ...copy(f).collab, on: true, shared: undefined } }); await settle()
  const off = copy(f); delete off.collab.shared
  const never = open(f), was = open(off); await settle()
  ok(is(A, never, was) === 'on on off', `a tab that is live only because its file says so switches on one never shared, not one stopped: ${is(A, never, was)}`)
  await done()
}

console.log('\nat the same time')
{
  const f = await file(live), A = open(f), B = open(f); await settle()
  const at = Date.now(), now = Date.now; Date.now = () => at
  stopSharing(A.s, A.store); B.s.enableSharing(); await startSharing(B.s, B.store); B.s.tellTabs(); await settle()
  Date.now = now
  ok(is(A, B) === 'off off', `one stops and the other starts in the same moment: ${is(A, B)}`)
  await done()
}
{
  const f = await file(), A = open(f), B = open(f), r = { t: 'sharing', a: 'x', room: f.collab.room, pv: SYNC_V }; await settle()
  await start(A); const then = Date.now() - 1000; await stop(B)
  A.s.onTabFrame?.({ ...r, on: true, at: then }); A.s.onTabFrame?.({ t: 'shared', a: 'x', room: r.room, pv: SYNC_V }); await settle()
  ok(is(A, B) === 'off off', `what was said before a stop, or by an older version, arrives after it: ${is(A, B)}`)
  A.s.onFrame({ ...r, on: true, at: Date.now() }); await start(B); A.s.onFrame({ ...r, on: false, at: Date.now() + 1e6 }); await settle()
  ok(is(A, B) === 'on on', `and what a collaborator sends over the relay switches nothing: ${is(A, B)}`)
  await done()
}

{
  // the clock is set back after a choice
  const f = await file(live), A = open(f), B = open(f), now = Date.now; await settle(); await start(A)
  Date.now = () => now() - 60_000
  await stop(A); const one = is(A, B), C = open(f); await settle(); const late = is(A, B, C)
  await start(B); const two = is(A, B, C); await stop(C); Date.now = now
  ok(one === 'off off' && late === 'off off off' && two === 'on on on' && is(A, B, C) === 'off off off', `the clock is set back: what is pressed still counts, for a tab opened then too (${one}; ${late}; ${two}; ${is(A, B, C)})`)
  await done()
}
for (const [way, by] of [['back', -3600_000], ['forward', 3600_000]] as const) {
  // the clock is set by an hour, before a share action or in the middle of one. What an
  // app holds from before it is shareState's `at` (talk: shareMark), as here.
  const real = Date.now, set = (ms: number) => { Date.now = () => real() + ms }
  const share = async (t: any) => { for (const x of tabs) disconnectOnline(x.s); t.s.enableSharing(); await startSharing(t.s, t.store) }
  {
    const f = await file(live), A = open(f), B = open(f); await settle(); await start(A)
    set(by); await stop(A)
    const quiet = A.s.cancelled(shareState(A.store).at)
    await start(A); await stop(A); const again = A.s.cancelled(shareState(A.store).at)
    ok(!quiet && !again, `set ${way}, then stopped: nobody chose anything during an action that begins after that (${quiet}, ${again})`)
    const was = shareState(A.store); await share(A); settleShare(A.s, A.store, was, true); await settle()
    ok(is(A, B) === 'on on', `and a copy that is saved puts sharing on, in every tab: ${is(A, B)}`)
    set(0); await done()
  }
  {
    const f = await file(live), A = open(f), B = open(f); await settle(); set(by); await start(A); await stop(B); set(0)
    const was = shareState(A.store); await share(A); settleShare(A.s, A.store, was, true); await settle()
    ok(is(A, B) === 'on on', `set ${way} for a while, and right again: the same (${is(A, B)})`)
    await done()
  }
  {
    const f = await file(stopped), A = open(f), B = open(f); await settle()
    const mark = shareState(A.store).at; set(by); await start(B); await stop(B)
    const heard = A.s.cancelled(mark), was = shareState(A.store); await share(A); set(0)
    await start(B); await stop(B); settleShare(A.s, A.store, was, true); await settle()
    ok(heard && is(A, B) === 'off off', `set ${way} during one: a Stop pressed meanwhile in another tab stands (${heard}; ${is(A, B)})`)
    await done()
  }
}
{
  // the file as it was while live, loaded over a tab that stopped
  const f = await file(live), A = open(f), B = open(f); await settle(); const then = saved(A); await stop(A)
  A.store.replaceDoc(copy(then)); await settle()
  const same = is(A, B), other = await file(live)
  A.store.replaceDoc(copy(other)); await settle(); const away = A.on; A.store.replaceDoc(copy(then)); await settle()
  ok(same === 'off off' && away && is(A, B) === 'off off', `a copy saved while live, loaded over a tab that stopped: ${same}; and with another file in between: ${is(A, B)}`)
  await done()
}
{
  const f = await file(live), A = open(f), V = open({ ...copy(f), collab: { ...copy(f).collab, role: 'reader' } }); await settle()
  await stop(V); const mine = A.on; await start(A); await stop(A)
  ok(mine && !V.on, 'a view-only copy beside the owner\'s follows, and stops nobody else')
  await done()
}

console.log('\na share under way')
{
  const f = await file(), A = open(f); await settle()
  const before = shareState(A.store); A.s.enableSharing(); await startSharing(A.s, A.store)
  const B = open(f); await settle(); const during = is(A, B)
  settleShare(A.s, A.store, before, false); await settle()
  ok(during === 'on off' && is(A, B) === 'off off' && B.never, `a tab opened while the file dialog is up, which is then cancelled: it was never live (${during}; ${is(A, B)})`)
  await done()
}
{
  const f = await file(), A = open(f), B = open(f); await settle()
  const a = shareState(A.store); A.s.enableSharing(); await startSharing(A.s, A.store); await settle(5)
  const b = shareState(B.store); disconnectOnline(A.s); B.s.enableSharing(); await startSharing(B.s, B.store); await settle(5)
  settleShare(A.s, A.store, a, true); await settle(); settleShare(B.s, B.store, b, false); await settle()
  const both = is(A, B), C = open(f); await settle()
  ok(both === 'on on' && is(A, B, C) === 'on on on', `two dialogs up, the first finished and the second cancelled: ${both}, and it stays so (${is(A, B, C)})`)
  await done()
}
for (const [what, written, act, want] of [
  ['cancelled, with nothing heard', false, null, 'off off'],
  ['cancelled, and shared in another tab meanwhile', false, 'start', 'on on'],
  ['finished, but stopped in another tab meanwhile', true, 'stop', 'off off'],
  ['finished', true, null, 'on on'],
] as Array<[string, boolean, string | null, string]>) {
  const f = await file(), A = open(f), B = open(f); await settle()
  const before = shareState(A.store); await settle(3)
  A.s.enableSharing(); await startSharing(A.s, A.store); await settle()
  const quiet = !B.on
  if (act) await (act === 'start' ? start(B) : stop(B))
  settleShare(A.s, A.store, before, written); await settle()
  ok(quiet && is(A, B) === want && (want === 'on on' || act || (A.never && B.never)), `${what}: ${is(A, B)}`)
  await done()
}
{
  const f = await file(live), A = open(f), B = open(f); await settle(); wire.length = 0
  const room = f.collab.room
  await rotateKeys(A.s, A.store); await settle()
  const c = A.store.doc.collab, sent = JSON.stringify(wire)
  ok(A.on && c.room !== room && !B.on && ![c.key, c.ownerPriv, c.writerPriv, c.room].some((k) => k && sent.includes(k)), 'access reset: the other tab, which has the old keys, stops, and the new ones are not sent to it')
  const late = open(f); await settle()
  ok(!late.on, 'and so does one opened later from the old file')
  await done()
}
{
  const f = await file(live), A = open(f), B = open(f), did: string[] = []; await settle()
  A.s.show = { nav() {}, black() {}, laser() {} }; A.s.onShow((e: any) => did.push(e.t))
  A.s.transports.push({ kind: 'online', send() {}, close() { did.push('closed') }, setShowKey: async () => {}, sendVerb: async (k: string) => { did.push(k) } })
  await stop(B); await settle()
  ok(did.join(' ').startsWith('end stopped') || did.join(' ').startsWith('stopped end'), `a tab that is presenting ends its show for the audience, and is told (${did.join(', ') || 'nothing'})`)
  ok(!A.on && A.s.show === null, 'and is off')
  await done()
}
{
  // `end` takes its time: what holds when it is out counts
  const f = await file(live), A = open(f), B = open(f); await settle()
  let out = () => {}; const gate = new Promise<void>((r) => { out = r }), told = A.told
  A.s.show = { nav() {}, black() {}, laser() {} }
  A.s.transports.push({ kind: 'online', send() {}, close() {}, setShowKey: async () => {}, sendVerb: () => gate })
  await stop(B); const early = told.length; await start(B); out(); await settle()
  ok(early === 0 && is(A, B) === 'on on', `started again before its \`end\` is out: ${is(A, B)}`)
  await done()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
