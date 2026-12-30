#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Autosave per-app database rig.
//
//   esbuild scripts/test-autosave.ts --bundle --platform=node --format=esm ...
//   BENTO_TEST_APP=bento-slides node <bundle>
//   BENTO_TEST_APP=bento-spaces node <bundle>
//
// (bundled so `fake-indexeddb` resolves from slides/node_modules, matching
// test-clipboard and test-validate)
//
// WHAT THIS PROVES. Every app used to share one IndexedDB database,
// `bento-autosave`, and one `DB_VERSION`. Two failures, one shared:
//
//   1. Snapshots from different apps piled into one store wherever they share
//      an origin — bento.page, or any local server. bento/spaces has been
//      writing into bento/slides' database since its scaffold landed.
//   2. Worse, and asymmetric: DB_VERSION was shared too. A new app bumping it
//      to 2 makes every ALREADY-SHIPPED shell of every other app throw
//      VersionError on open and lose autosave outright. Shipped shells are
//      frozen code — they go on opening version 1 forever, and 1.0.11 files
//      are in the world today.
//
// The rename alone would silently drop every user's recovery snapshot and
// their whole version timeline — a visible feature emptying itself, which is
// a bug report rather than a migration. So the properties tested here are:
// the database is named per app, the legacy contents are carried over ONCE,
// the legacy database is left intact for shells that still write to it, and a
// second run neither duplicates the timeline nor resurrects deleted rows.

import 'fake-indexeddb/auto'
import { configureApp } from '../kernel/src/app.ts'
import { setEncryptionPassword } from '../kernel/src/save.ts'
import * as autosave from '../kernel/src/autosave.ts'
import { putRecovery, getRecovery, clearRecovery, addVersion, listVersions, clearVersions, recoveryLooksOlder } from '../kernel/src/autosave.ts'

const APP = process.env.BENTO_TEST_APP || 'bento-slides'
const EXPECTED_DB = `${APP}-autosave`
const LEGACY = 'bento-autosave'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const open = (name: string, version?: number): Promise<IDBDatabase> =>
  new Promise((res, rej) => {
    const q = version ? indexedDB.open(name, version) : indexedDB.open(name)
    q.onupgradeneeded = () => {
      const d = q.result
      if (!d.objectStoreNames.contains('recovery')) d.createObjectStore('recovery', { keyPath: 'docId' })
      if (!d.objectStoreNames.contains('versions')) {
        const s = d.createObjectStore('versions', { keyPath: 'id', autoIncrement: true })
        s.createIndex('docId', 'docId', { unique: false })
      }
    }
    q.onsuccess = () => res(q.result)
    q.onerror = () => rej(q.error)
  })

const readAll = (db: IDBDatabase, store: string): Promise<any[]> =>
  new Promise((res) => {
    if (!db.objectStoreNames.contains(store)) return res([])
    const r = db.transaction(store, 'readonly').objectStore(store).getAll()
    r.onsuccess = () => res(r.result ?? [])
    r.onerror = () => res([])
  })

const dbNames = async () => (await indexedDB.databases()).map((d: any) => d.name).sort()

// ---- seed the shared legacy database, as a pre-upgrade user would have it ---
// Both apps' rows, because both wrote here.
const now = Date.now()
{
  const legacy = await open(LEGACY, 1)
  await new Promise<void>((res) => {
    const t = legacy.transaction(['recovery', 'versions'], 'readwrite')
    t.objectStore('recovery').put({ docId: 'deck-uuid-1', at: now, title: 'A deck', json: '{"a":1}' })
    t.objectStore('recovery').put({ docId: 'space-uuid-1', at: now, title: 'A space', json: '{"b":2}' })
    for (let i = 0; i < 3; i++) {
      t.objectStore('versions').add({ docId: 'deck-uuid-1', at: now - i * 1000, title: `v${i}`, json: '{}' })
    }
    t.oncomplete = () => res()
  })
  legacy.close()
}

configureApp({ appId: APP, appName: APP, manifestUrl: 'https://example.invalid/m.json' })

// ---- the shared database does not answer yet ---------------------------------
// A row written now would end the carrying over for good: the target is not empty any more.
{
  const factory = Object.getPrototypeOf(indexedDB), real = factory.open, timer = globalThis.setTimeout, clock = performance.now.bind(performance)
  factory.open = function (name: string, v?: number) { return name === LEGACY ? {} : real.call(this, name, v) }
  ;(globalThis as any).setTimeout = (f: () => void, ms = 0, ...a: any[]) => timer(f, ms === 5000 ? 30 : ms, ...a)
  const kept = await Promise.race([putRecovery({ docId: 'early', title: 'early', json: '' } as any), new Promise((r) => timer(() => r('waits'), 1500))])
  factory.open = real; globalThis.setTimeout = timer
  const db = await open(EXPECTED_DB), rows = await readAll(db, 'recovery'); db.close()
  ok(kept === false && rows.length === 0, `while the shared database does not answer, nothing is written (${kept}, ${rows.length} rows)`)
  performance.now = () => clock() + 5000 // the pause after a failed open
}

// ---- first use triggers open + migration -----------------------------------
const carried = await getRecovery('deck-uuid-1')
ok((await dbNames()).includes(EXPECTED_DB), `the database is named ${EXPECTED_DB}, not the shared ${LEGACY}`)
ok(carried !== null && carried.title === 'A deck',
  `a recovery snapshot written before the rename is still found (got ${carried ? carried.title : 'null'})`)
ok((await getRecovery('space-uuid-1')) !== null,
  'rows the OTHER app wrote are carried too — nothing records which app wrote a snapshot, and a uuid docId can never collide')
ok((await listVersions('deck-uuid-1')).length === 3,
  `the version timeline survives the rename (got ${(await listVersions('deck-uuid-1')).length}/3)`)

// ---- the legacy database is COPIED, never moved -----------------------------
// Shells already shipped keep writing to the old name; emptying it would break
// the copy of the app the user opens next.
{
  const legacy = await open(LEGACY)
  const rec = await readAll(legacy, 'recovery')
  const ver = await readAll(legacy, 'versions')
  legacy.close()
  ok(rec.length === 2 && ver.length === 3,
    `the legacy database is left intact for shipped shells (${rec.length} recovery, ${ver.length} versions)`)
}

// ---- the new database is live ----------------------------------------------
ok(await putRecovery({ docId: 'deck-uuid-1', title: 'A deck, edited', json: '' } as any),
  'putRecovery reports success against the per-app database')
ok((await getRecovery('deck-uuid-1'))!.title === 'A deck, edited', 'the newer snapshot wins')

// ---- migration runs ONCE ---------------------------------------------------
// A second pass would duplicate the timeline, and would resurrect any snapshot
// the user had deleted. Re-running the migration against a populated target
// must be a no-op.
await addVersion({ docId: 'deck-uuid-1', title: 'v3', json: '{}' } as any)
const after = await listVersions('deck-uuid-1')
ok(after.length === 4, `adding one version gives 4, not 7 — the legacy rows were not copied twice (got ${after.length})`)

// ---- a snapshot is CONTENT ONLY — it never carries doc.collab --------------
// Every autosave writes to IndexedDB, whose origin is shared across all local
// documents, so a snapshot must not carry the live-room secrets in doc.collab.
// Restore takes collab from the file that is open, not the snapshot, so content
// recovery is unaffected.
{
  const secretDoc = {
    docId: 'deck-collab', title: 'Shared deck',
    slides: [{ id: 's1', elements: [{ id: 'e1', html: 'CONTENT-STAYS' }] }],
    collab: {
      room: 'wROOMROOMROOM', key: 'READCAP-b64', on: true, v: 2, owner: 'OWNERPUB', role: 'writer',
      ownerPriv: 'OWNERPRIV-pkcs8', writerPriv: 'WRITERPRIV-pkcs8',
      invite: { pub: 'IPUB', priv: 'INVITEPRIV-pkcs8', role: 'writer', sig: 's', key: 'SHOWKEY-b64' },
      audience: 'AUDTICKET',
    },
  } as any
  await putRecovery(secretDoc)
  const snap = (await getRecovery('deck-collab'))!
  const parsed = JSON.parse(snap.json)
  ok(!('collab' in parsed), 'a recovery snapshot drops doc.collab entirely')
  for (const s of ['READCAP', 'OWNERPRIV', 'WRITERPRIV', 'INVITEPRIV', 'SHOWKEY', 'AUDTICKET', 'wROOMROOMROOM'])
    ok(!snap.json.includes(s), `no ${s} (key/priv/invite/room) in the recovery snapshot`)
  ok(snap.json.includes('CONTENT-STAYS'), 'but the document content is kept — recovery still restores it')

  await addVersion(secretDoc)
  const v = (await listVersions('deck-collab'))[0]
  ok(!('collab' in JSON.parse(v.json)), 'a version snapshot drops collab too')
  ok(!v.json.includes('OWNERPRIV') && v.json.includes('CONTENT-STAYS'), 'version keeps content, not secrets')
}

// recoveryLooksOlder — the WARN signal (maintainer ruling): snap.at (ms) vs
// doc.modified (ISO). A SIGNAL only; it never hides the offer.
{
  const snap = (at: number) => ({ docId: 'd', at, title: 't', json: '{}' })
  const iso = (s: string) => ({ modified: s })
  ok(recoveryLooksOlder(snap(Date.parse('2026-01-01T00:00:00Z')), iso('2026-02-01T00:00:00Z')) === true,
    'a snapshot older than the file is flagged (number ms vs ISO string, compared as ms)')
  ok(recoveryLooksOlder(snap(Date.parse('2026-03-01T00:00:00Z')), iso('2026-02-01T00:00:00Z')) === false,
    'a newer snapshot is not flagged')
  ok(recoveryLooksOlder(snap(Date.parse('2026-02-01T00:00:00Z')), iso('2026-02-01T00:00:00Z')) === false,
    'equal times are not "older"')
  ok(recoveryLooksOlder(snap(123), {}) === false, 'no modified on the file (old doc) → say nothing (false)')
  ok(recoveryLooksOlder(snap(123), iso('not a date')) === false, 'an unparseable modified → say nothing')
  ok(recoveryLooksOlder(snap(200), { modified: 100 }) === false && recoveryLooksOlder(snap(100), { modified: 200 }) === true,
    'a numeric modified is compared directly (both-ms path)')
}

// ---- every write settles, and "stored" means committed ----------------------
// Chromium refuses a value over 127 MiB by aborting the TRANSACTION, with no
// event on the request (measured in Chromium 158, with data kept in memory; 149,
// which the browser rigs use, has no such limit: transaction error, then abort,
// about 0.3 s after the put). Waiting on the request alone never settled, so an
// app that awaits its recovery write stopped there: no more copies, and in
// slides no write back to the file either. The faults are planted on the store's
// methods; each call is raced against a clock, so a hang fails its own row.
{
  const proto = IDBObjectStore.prototype as any
  const PENDING = 'never settled'
  const settle = (p: Promise<unknown>) => Promise.race([
    p.then((v) => v, (e) => `rejected: ${e?.name}`),
    new Promise((r) => setTimeout(() => r(PENDING), 400)),
  ])
  /** Run `f` with one store method replaced, then put the method back. */
  const planted = async (method: string, fault: (this: any, real: Function, args: any[]) => unknown, f: () => Promise<unknown>) => {
    const real = proto[method]
    proto[method] = function (...args: any[]) { return fault.call(this, real, args) }
    try { return await settle(f()) } finally { proto[method] = real }
  }
  // the transaction aborts and the request never hears of it
  const silentAbort = function (this: any) { const t = this.transaction; queueMicrotask(() => t.abort()); return {} }
  const throws = function () { throw new DOMException('planted', 'DataCloneError') }
  // the request succeeds, then the transaction aborts instead of completing
  const abortAfter = function (this: any, real: Function, args: any[]) {
    const q = real.apply(this, args)
    q.addEventListener('success', () => this.transaction.abort())
    return q
  }
  // a real request error: the key is already there
  const constraint = function (this: any, _real: Function, args: any[]) { return this.add(...args) }
  const doc = (title: string) => ({ docId: 'deck-tx', title }) as any
  const held = async () => (await settle(getRecovery('deck-tx')) as any)?.title

  ok(await settle(putRecovery(doc('first'))) === true && await held() === 'first', 'control: an ordinary write reports stored, and is')
  for (const [what, fault] of [
    ['a transaction that aborts with no request event', silentAbort],
    ['a put() that throws at once', throws],
    ['a request that succeeds in a transaction that then aborts', abortAfter],
    ['a request error, which reaches the request, the transaction and its abort', constraint],
  ] as const) {
    const got = await planted('put', fault, () => putRecovery(doc('lost')))
    ok(got === false, `${what}: not stored, and says so (got ${got})`)
    ok(await held() === 'first', `${what}: the copy already held is still there (${await held()})`)
    ok(await settle(putRecovery(doc('first'))) === true, `${what}: the next write stores`)
  }

  // the other calls that go through the same transaction, or their own
  ok(await planted('get', silentAbort, () => getRecovery('deck-tx')) === null, 'a read whose transaction aborts offers nothing')
  ok(await planted('get', throws, () => getRecovery('deck-tx')) === null, 'nor does a read that throws')
  ok(await planted('delete', silentAbort, () => clearRecovery('deck-tx')) === undefined, 'a delete whose transaction aborts still settles')
  ok(await planted('add', silentAbort, () => addVersion(doc('v'))) === undefined, 'so does adding a version')
  ok(await planted('add', throws, () => addVersion(doc('v'))) === undefined, 'and adding one that throws')
  ok((await settle(listVersions('deck-tx')) as any).length === 0, 'neither left a version behind')
  const cursor = IDBIndex.prototype as any, realCursor = cursor.openCursor
  cursor.openCursor = function () { const t = this.objectStore.transaction; queueMicrotask(() => t.abort()); return {} }
  const listed = await settle(listVersions('deck-tx'))
  cursor.openCursor = realCursor
  ok(Array.isArray(listed) && listed.length === 0, `listing versions settles when its transaction aborts (got ${JSON.stringify(listed)})`)

  // controls: the ordinary path of each, after all those faults
  await addVersion(doc('v1')); await addVersion(doc('v2'))
  ok((await listVersions('deck-tx')).length === 2, 'control: versions still add and list')
  await getRecovery('deck-tx') // (a read failed above: a copy nobody could read is not deleted by a save)
  await clearVersions('deck-tx'); await clearRecovery('deck-tx')
  ok((await listVersions('deck-tx')).length === 0 && await getRecovery('deck-tx') === null, 'control: and still delete')
}

// ---- a failed open, or a connection the browser closed, is not for good ------
// One of either turned recovery off until the page was loaded again, with no word.
// (the same for every app: once is enough)
if (APP === 'bento-slides') {
  const factory = Object.getPrototypeOf(indexedDB), real = factory.open, conns: any[] = []
  let opens = 0, plan: Array<'fail' | 'slow' | 'later' | 'silent'> = [], release = () => {}
  factory.open = function (name: string, v?: number) {
    if (name !== EXPECTED_DB) return real.call(this, name, v)
    opens++
    const how = plan.shift()
    if (how === 'fail') throw new DOMException('planted', 'UnknownError')
    if (how === 'silent') return {} // no answer, ever, as Chromium does when the site data are cleared just then
    const q = real.call(this, name, v)
    if (how === 'slow') {
      // the answer is held back until release()
      const held = new Promise<void>((r) => { release = r }); let fn: any
      Object.defineProperty(q, 'onsuccess', { configurable: true, set(x) { fn = x }, get() { return null } })
      q.addEventListener('success', (e: any) => { void held.then(() => { conns.push(q.result); fn?.call(q, e) }) })
    } else q.addEventListener('success', () => conns.push(q.result))
    return q
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  /** the page's clock goes on, without the wait */
  const clock = performance.now.bind(performance); let ahead = 0; performance.now = () => clock() + ahead; const pass = (ms: number) => { ahead += ms }
  // (nor for the second attempt to read a copy)
  const timer = globalThis.setTimeout; (globalThis as any).setTimeout = (f: () => void, ms = 0, ...a: any[]) => { const skip = ms > 900 && ms < 1100; if (skip) pass(ms); return timer(f, skip ? 0 : ms, ...a) }
  const doc = (docId: string, title: string) => ({ docId, title }) as any
  /** the browser closes what is open: site data cleared, a storage failure */
  const cut = async () => { for (const c of conns.splice(0)) { c.close(); c.onclose?.({}) } await sleep(5) }
  /** what is really there, over a connection of our own */
  const there = async (id: string) => { const db = await new Promise<any>((r) => { const q = real.call(indexedDB, EXPECTED_DB); q.onsuccess = () => r(q.result) }); const of = async (s: string) => (await readAll(db, s)).filter((x: any) => x.docId === id).map((x: any) => x.title); const out = [await of('recovery'), await of('versions')]; db.close(); return JSON.stringify(out) }
  const before = await putRecovery(doc('re-1', 'one'))
  // (an app's own connection is only known to us once it was opened here)
  const known = conns.length > 0
  ok(before && await there('re-1') === '[["one"],[]]', 'control: a copy is kept')
  if (!known) { const db = (IDBDatabase.prototype as any), tx = db.transaction; db.transaction = function (...a: any[]) { if (this.name === EXPECTED_DB && !conns.includes(this)) conns.push(this); return tx.apply(this, a) }; await putRecovery(doc('re-1', 'one')); db.transaction = tx }

  await cut(); opens = 0
  ok(await putRecovery(doc('re-1', 'two')) === true && opens === 1 && await there('re-1') === '[["two"],[]]', `the browser closed the connection: the next copy is kept, over a new one (${opens})`)
  // closed without a word, as a page sees it that was asleep
  for (const c of conns) c.close()
  ok(await putRecovery(doc('re-1', 'three')) === true && await there('re-1') === '[["three"],[]]', 'closed, and nobody said so: the copy is kept all the same')
  // another page wants a newer version, or to delete the database: this one is not in its way
  const c = conns.at(-1); c?.onversionchange?.({}); await sleep(5); let closed = false; try { c.transaction('recovery') } catch { closed = true }
  ok(closed && await putRecovery(doc('re-1', 'four')) === true, 'it closes when another page needs the database, and opens it again')

  // opens that fail
  await cut(); opens = 0; plan = ['fail', 'fail', 'fail']
  const one = await putRecovery(doc('re-1', 'five')); for (let i = 0; i < 20; i++) await putRecovery(doc('re-1', 'five'))
  ok(one === false && opens === 1, `an open that fails: not kept, and not tried again for each of 20 more writes (${opens} opens)`)
  pass(1050); await putRecovery(doc('re-1', 'five')); const second = opens; pass(1050); await putRecovery(doc('re-1', 'five'))
  ok(second === 2 && opens === 2, `a second later it is, and the pause after that is longer (${second}, ${opens})`)
  pass(1000); await putRecovery(doc('re-1', 'five')); pass(4050)
  ok(opens === 3 && await putRecovery(doc('re-1', 'six')) === true && await there('re-1') === '[["six"],[]]', 'and once it opens again, the next copy is kept')

  // an open that never answers (the 5 s it is given pass at once here)
  await cut(); opens = 0; plan = ['silent']; const slowly = globalThis.setTimeout; (globalThis as any).setTimeout = (f: () => void, ms = 0, ...a: any[]) => slowly(f, ms === 5000 ? 30 : ms, ...a)
  const mute = await Promise.race([putRecovery(doc('re-1', 'mute')), sleep(1500).then(() => 'waits')]); (globalThis as any).setTimeout = slowly
  pass(1050); const next6 = await Promise.race([putRecovery(doc('re-1', 'six')), sleep(1500).then(() => 'waits')])
  ok(mute === false && next6 === true && opens === 2 && await there('re-1') === '[["six"],[]]', `an open that never answers is a failed one, and the next copy is kept (${mute}, ${next6}, ${opens} opens)`)
  // one that opens after that is closed, or it would be in the way of another version
  await cut(); plan = ['slow']; (globalThis as any).setTimeout = (f: () => void, ms = 0, ...a: any[]) => slowly(f, ms === 5000 ? 30 : ms, ...a)
  const early = await putRecovery(doc('re-1', 'late')); (globalThis as any).setTimeout = slowly; release(); await sleep(20)
  let shut = false; try { conns.at(-1).transaction('recovery') } catch { shut = true }
  ok(early === false && shut, `one that opens too late is closed (${early}, ${shut})`); pass(5000); await putRecovery(doc('re-1', 'six'))

  // a copy from the visit before, which could not be read when the document was opened
  await cut(); opens = 0; plan = ['fail']
  ok((await getRecovery('re-1'))?.title === 'six', 'the open that fails is the one for the copy to offer: it is read a moment later')
  await cut(); plan = ['fail', 'fail']; const none = await getRecovery('re-1'); pass(2050)
  const alone = await putRecovery(doc('re-1', 'seven'))
  ok(none === null && alone === false && await there('re-1') === '[["six"],[]]', 'it cannot be read at all, and the app does not ask to hear later: it is not written over unseen')
  const { onLateRecovery = () => () => {} } = autosave as any, offered: any[] = []
  const quiet = onLateRecovery(async (snap: any) => { offered.push(snap.title); await sleep(50) })
  // (somebody else in the app reads it first: that is no offer)
  const read = (await getRecovery('re-1'))?.title, edited = doc('re-1', 'seven'), p1 = putRecovery(edited); edited.title = 'eight'; const p2 = putRecovery(edited)
  ok(read === 'six' && await p1 === true && await p2 === true && offered.join() === 'six' && await there('re-1') === '[["eight"],[]]', `an app that does is handed it, once, though another part of it read it and two copies come at the same moment; then the newest takes its place (${offered}, ${await there('re-1')})`)
  const put1 = (await getRecovery('re-1'))
  await clearRecovery('re-1', 5); const other5 = await there('re-1'); await clearRecovery('re-1', put1?.at)
  ok(other5 === '[["eight"],[]]' && await there('re-1') === '[[],[]]', `Discard takes the copy that was offered, not a newer one (${other5})`)
  // saved while the one from before is still unread
  await putRecovery(doc('re-1', 'EARLIER')); await cut(); plan = ['fail', 'fail', 'fail']; await getRecovery('re-1'); await clearRecovery('re-1'); await sleep(20); pass(70_000); plan = []
  await getRecovery('re-none'); await sleep(20); const survived = await there('re-1')
  offered.length = 0; await putRecovery(doc('re-1', 'later')); quiet()
  ok(survived === '[["EARLIER"],[]]' && offered.join() === 'EARLIER', `a save while it cannot be read does not delete it: it is still offered (${survived}, ${offered})`)
  // the app has another document open by then
  await putRecovery(doc('re-1', 'EARLIER')); await cut(); plan = ['fail', 'fail', 'fail']; await getRecovery('re-1'); pass(70_000); plan = []
  const not = onLateRecovery(() => false), kept0 = await putRecovery(doc('re-1', 'now')); not()
  ok(kept0 === false && await there('re-1') === '[["EARLIER"],[]]', `one that the app cannot offer stays for the next opening (${await there('re-1')})`)
  // the offer comes with the document as it was opened, and what is kept is what it is by the end of the offer
  await putRecovery(doc('re-1', 'EARLIER')); await cut(); plan = ['fail', 'fail', 'fail']; const open1: any = { ...doc('re-1', 'FILE'), collab: { k: 1 } }
  await getRecovery('re-1', open1); open1.title = 'typed'; pass(70_000); plan = ['slow']; let was: any; const quiet2 = onLateRecovery((_: any, opened: any) => { was = opened })
  const one1 = putRecovery(open1); await sleep(20); open1.title = 'typed more'; release(); const did1 = await one1; quiet2()
  ok(did1 && was?.title === 'FILE' && !was.collab && await there('re-1') === '[["typed more"],[]]', `the late offer brings the document as it was opened, and the newest text is kept after it (${was?.title}, ${await there('re-1')})`)

  // a document with a password: no plaintext, and what was there goes, whatever the database does
  await cut(); plan = ['fail']; setEncryptionPassword('pw')
  await clearRecovery('re-1'); await clearVersions('re-1'); await sleep(20)
  ok(await there('re-1') === '[[],[]]', 'a password is set and the first open fails: the copy is deleted')
  setEncryptionPassword(null); await putRecovery(doc('re-1', 'plain')); await addVersion(doc('re-1', 'plain')); await cut()
  plan = ['fail', 'fail']; setEncryptionPassword('pw'); await clearRecovery('re-1'); await clearVersions('re-1'); const left = await there('re-1')
  for (let i = 0; i < 100 && await there('re-1') !== '[[],[]]'; i++) await sleep(100)
  ok(left !== '[[],[]]' && await there('re-1') === '[[],[]]', `it does not open for a while: deleted as soon as it does, though nothing is written (${left})`)
  await cut(); opens = 0
  const refused = [await putRecovery(doc('re-1', 'SECRET')), await getRecovery('re-1')]; await addVersion(doc('re-1', 'SECRET'))
  ok(refused[0] === false && refused[1] === null && opens === 0 && await there('re-1') === '[[],[]]', 'sealed, after the connection was lost: nothing is written, read or opened')
  // everything is owed, and somebody presses Discard on a bar that is still up
  setEncryptionPassword(null); await putRecovery(doc('re-1', 'one')); const oneAt = (await getRecovery('re-1'))?.at ?? 0; await sleep(3); await putRecovery(doc('re-1', 'PLAIN'))
  await cut(); plan = ['fail', 'fail', 'fail']; setEncryptionPassword('pw'); await clearRecovery('re-1'); await clearRecovery('re-1', oneAt); await sleep(5); pass(70_000); plan = []
  await clearVersions('re-1'); await sleep(20)
  ok(await there('re-1') === '[[],[]]', `a password is set, and an older copy discarded, before either could be deleted: nothing stays (${await there('re-1')})`)
  // the same without a password at the end: the wider one still holds
  setEncryptionPassword(null); await putRecovery(doc('re-1', 'one')); const again1 = (await getRecovery('re-1'))?.at ?? 0; await sleep(3); await putRecovery(doc('re-1', 'SAVED'))
  await cut(); plan = ['fail', 'fail']; await clearRecovery('re-1'); await clearRecovery('re-1', again1); await sleep(5); pass(70_000); plan = []; await getRecovery('re-none'); await sleep(20)
  ok(await there('re-1') === '[[],[]]', `a deletion of everything is not made smaller by a later one of one copy (${await there('re-1')})`)
  // sealed, and the deletion comes late: what another window wrote since goes as well
  await putRecovery(doc('re-1', 'one')); await cut(); plan = ['fail', 'fail', 'fail']; setEncryptionPassword('pw'); await clearRecovery('re-1'); await sleep(5)
  await new Promise<void>((r) => { const q = real.call(indexedDB, EXPECTED_DB); q.onsuccess = () => { const d = q.result, t = d.transaction('recovery', 'readwrite'); t.objectStore('recovery').put({ docId: 're-1', at: Date.now(), title: 'SINCE', json: '{}' }); t.oncomplete = () => { d.close(); r() } } })
  const since = await there('re-1'); pass(70_000); plan = []; await clearVersions('re-1'); await sleep(20)
  ok(since === '[["SINCE"],[]]' && await there('re-1') === '[[],[]]', `sealed, a deletion that comes late takes what was written since (${since} → ${await there('re-1')})`)
  // written while the clock was wrong
  setEncryptionPassword(null); const now = Date.now; Date.now = () => now() + 3_600_000; await putRecovery(doc('re-1', 'FUTURE')); await addVersion(doc('re-1', 'FUTURE')); Date.now = now
  const future = await there('re-1'); setEncryptionPassword('pw'); await clearRecovery('re-1'); await clearVersions('re-1')
  ok(future === '[["FUTURE"],["FUTURE"]]' && await there('re-1') === '[[],[]]', `a password takes a copy from the future as well, from a clock that was wrong (${await there('re-1')})`)
  // carried over once: what was deleted here does not come back from the older shared database
  setEncryptionPassword(null); { const db = await new Promise<any>((r) => { const q = real.call(indexedDB, EXPECTED_DB); q.onsuccess = () => r(q.result) }); await new Promise<void>((r) => { const t = db.transaction(['recovery', 'versions'], 'readwrite'); t.oncomplete = () => r(); t.objectStore('recovery').clear(); t.objectStore('versions').clear() }); db.close() }
  await cut(); await getRecovery('re-none'); const back = await getRecovery('deck-uuid-1')
  ok(back === null, `emptied, and opened again: nothing is carried over a second time (${back?.title})`)
  // the deletion comes late: what was written since is not its business
  setEncryptionPassword(null); for (const id of ['re-1', 're-2']) { await putRecovery(doc(id, 'old')); await addVersion(doc(id, 'old')) }
  await cut(); plan = ['fail', 'fail', 'fail', 'fail']; setEncryptionPassword('pw'); for (const id of ['re-1', 're-2']) { await clearRecovery(id); await clearVersions(id) }
  setEncryptionPassword(null); await sleep(5)
  // another window of re-2 keeps a copy, and this one of re-1, before the deletion is made
  const other = await new Promise<any>((r) => { const q = real.call(indexedDB, EXPECTED_DB); q.onsuccess = () => r(q.result) })
  await new Promise<void>((r) => { const t = other.transaction(['recovery', 'versions'], 'readwrite'); t.oncomplete = () => r(); const row = { docId: 're-2', at: Date.now(), title: 'theirs', json: '{}' }; t.objectStore('recovery').put(row); t.objectStore('versions').add(row) }); other.close()
  pass(70_000); const mineKept = await putRecovery(doc('re-1', 'mine')); await putRecovery(doc('re-3', 'x')); await sleep(30); await addVersion(doc('re-1', 'mine')); await sleep(30)
  ok(mineKept === true && await there('re-1') === '[["mine"],["mine"]]' && await there('re-2') === '[["theirs"],["theirs"]]', `a deletion that comes late takes what was there when it was asked for, not a copy written since, here or in another window (${await there('re-1')} ${await there('re-2')})`)
  // deleted, and an edit at once whose copy is refused
  await putRecovery(doc('re-1', 'DELETED')); const p = IDBObjectStore.prototype as any, put = p.put
  p.put = function (...a: any[]) { const q = put.apply(this, a); q.addEventListener('success', () => this.transaction.abort()); return q }
  const gone = clearRecovery('re-1'), no = await putRecovery(doc('re-1', 'large')); await gone; p.put = put
  ok(no === false && await there('re-1') === '[[],["mine"]]', `a copy deleted, and the next one refused: the deleted one does not stay (${await there('re-1')})`)
  await clearRecovery('re-1'); await clearVersions('re-1')
  // the older shared database, while nothing opens
  setEncryptionPassword(null)
  const old = await new Promise<any>((r) => { const q = real.call(indexedDB, LEGACY); q.onsuccess = () => r(q.result) })
  await new Promise<void>((r) => { const t = old.transaction('recovery', 'readwrite'); t.oncomplete = () => r(); t.objectStore('recovery').put({ docId: 're-9', at: 1, title: 'PLAIN', json: '{}' }) })
  const shared = async () => (await readAll(old, 'recovery')).some((x: any) => x.docId === 're-9')
  let down = true; const opened = factory.open; factory.open = function (n: string, v?: number) { if (down) throw new DOMException('planted', 'UnknownError'); return opened.call(this, n, v) }
  await cut(); setEncryptionPassword('pw'); await clearRecovery('re-9'); const stays = await shared(); down = false
  for (let i = 0; i < 100 && await shared(); i++) await sleep(100)
  ok(stays && !await shared(), 'the older shared database could not be opened either: its copy is deleted a little later')
  // the same where it never answers
  await new Promise<void>((r) => { const t = old.transaction('recovery', 'readwrite'); t.oncomplete = () => r(); t.objectStore('recovery').put({ docId: 're-9', at: 1, title: 'PLAIN', json: '{}' }) })
  let dumb = true; factory.open = function (n: string, v?: number) { return dumb && n === LEGACY ? {} : opened.call(this, n, v) }
  const timed = globalThis.setTimeout; (globalThis as any).setTimeout = (f: () => void, ms = 0, ...a: any[]) => timed(f, ms === 5000 ? 30 : ms, ...a)
  const over = await Promise.race([clearRecovery('re-9').then(() => 'goes on'), sleep(1500).then(() => 'waits')]); const still = await shared(); dumb = false
  for (let i = 0; i < 100 && await shared(); i++) await sleep(100)
  ;(globalThis as any).setTimeout = timed
  ok(over === 'goes on' && still && !await shared(), `nor did it answer: the same (${over})`); old.close(); factory.open = opened
  // somebody sets the password while a copy is asked for the second time
  setEncryptionPassword(null); await putRecovery(doc('re-1', 'PLAIN')); await cut(); plan = ['fail']; const asking = getRecovery('re-1'); await sleep(0); setEncryptionPassword('pw')
  ok(await asking === null, 'the password is set while a copy is asked for again: it is not handed out')
  setEncryptionPassword(null); await clearRecovery('re-1')
  // no database at all: nothing to wait for
  await cut(); const idb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')!; Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined }); const t0 = clock()
  const nothing = [await getRecovery('re-1'), await putRecovery(doc('re-1', 'x')), await clearRecovery('re-1'), (await listVersions('re-1')).length]; const ms = clock() - t0; Object.defineProperty(globalThis, 'indexedDB', idb)
  ok(JSON.stringify(nothing) === '[null,false,null,0]' && ms < 200, `a browser without one: an answer at once (${JSON.stringify(nothing)}, ${Math.round(ms)} ms)`)
  setEncryptionPassword(null); await cut(); plan = ['slow']
  const w = putRecovery(doc('re-1', 'SECRET')), v = addVersion(doc('re-1', 'SECRET')); await sleep(20); setEncryptionPassword('pw'); release(); const during = await w; await v; await sleep(20)
  ok(during === false && await there('re-1') === '[[],[]]', 'the password is set while the database is opened again for a copy: it is not written')
  setEncryptionPassword(null); plan = []; factory.open = real; performance.now = clock; globalThis.setTimeout = timer
}

// ---- why a copy was not kept, and one quiet word about it --------------------
{
  const proto = IDBObjectStore.prototype as any, real = proto.put, { recoveryFault = () => 'unknown', noticeRecovery = () => () => {} } = autosave as any
  const doc = (docId: string, title = 't') => ({ docId, title }) as any
  const says: string[] = []; let open = 'why'; const off = noticeRecovery({ docId: () => open, show: (k: string) => says.push(k), hide: () => says.push('hide') })
  /** the transaction ends with this error, as Chromium 158 does it */
  const failing = async (name: string, message: string, d: any) => {
    proto.put = function (...a: any[]) { const t = this.transaction, q = real.apply(this, a); Object.defineProperty(t, 'error', { configurable: true, get: () => new DOMException(message, name) }); q.addEventListener('success', () => t.abort()); return q }
    try { return await putRecovery(d) } finally { proto.put = real }
  }
  const LARGE = 'The serialized keys and/or value are too large (size=134217787 bytes, max=133169152 bytes).'
  const a = [await failing('UnknownError', LARGE, doc('why')), recoveryFault('why')], b = [await failing('QuotaExceededError', '', doc('why2')), recoveryFault('why2')], c = [await failing('UnknownError', 'Internal error.', doc('why3')), recoveryFault('why3')]
  ok(JSON.stringify([a, b, c]) === '[[false,"too-large"],[false,"no-room"],[false,"unavailable"]]', `a caller still reads false, and can ask why (${JSON.stringify([a, b, c])})`)
  let threw = false; const d = await putRecovery({ docId: 'why4', title: 't', get big() { throw new RangeError('Invalid string length') } } as any).catch(() => { threw = true })
  ok(!threw && d === false && recoveryFault('why4') === 'too-large', 'a document no text can hold: false, not an error nobody catches')
  ok(says.join() === 'too-large', `said once, for the document that is open (${says})`)
  await failing('UnknownError', LARGE, doc('why')); await putRecovery(doc('why')); const kept = recoveryFault('why'); await failing('QuotaExceededError', '', doc('why'))
  ok(kept === null && says.join() === 'too-large,hide', `it goes when a later copy is kept, and is not said again in this visit (${says})`)
  open = 'why5'; await failing('QuotaExceededError', '', doc('why5')); open = 'why6'; await failing('UnknownError', 'Internal error.', doc('why6'))
  ok(says.join() === 'too-large,hide,no-room,hide', `another document has a word of its own; a store that is only away has none, and takes that word away (${says})`)
  // refused while another document is open, and again when this one is
  says.length = 0; open = 'why6'; await failing('UnknownError', LARGE, doc('why7')); open = 'why7'; await failing('UnknownError', LARGE, doc('why7'))
  ok(says.join() === 'too-large', `refused while another one was open, and once more: said then (${says})`)
  says.length = 0; open = 'why8'; const slow = failing('UnknownError', LARGE, doc('why8')); setEncryptionPassword('pw'); await slow; setEncryptionPassword(null)
  ok(!says.includes('too-large'), `never for a document with a password (${says})`)
  off()
}

console.log(`\n[${APP}] ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
