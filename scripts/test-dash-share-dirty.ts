#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash SHARING STATE rig — two gates in dash/src/sync/online.ts.
//
//   node scripts/test-dash-share-dirty.ts
//
// 1. STARTING, STOPPING OR ROTATING SHARING MARKS THE WORKBOOK UNSAVED. They
//    write `doc.collab` directly — not data edits, so not patches and not undo
//    entries — and nothing told the unsaved dot. A key ROTATION is revocation:
//    closed without saving, the file kept the keys meant to be dead, with no
//    warning and no automatic save to the file. Minting credentials for a new
//    workbook stays silent, or every untouched starter would warn on close.
//
// 2. ONLY A WRITER COPY OFFERS WRITE AUTH. Both gates asked
//    `role !== 'reader'`, so the kernel's newer 'audience' role (a live-show
//    member, receive-only) presented its show ticket as write auth and called
//    itself an Editor in presence. Now an allowlist that fails closed —
//    `copyCanWrite`, the same rule as type's (#588).

import { registerHooks } from 'node:module'
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

// No network, ever: a socket that records what it was asked for and stays shut.
const opened: string[] = []
class FakeSocket {
  readyState = 0
  constructor(url: string) { opened.push(url) }
  addEventListener() {}
  removeEventListener() {}
  send() {}
  close() {}
}
;(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket

const { parseDoc } = await import('../dash/src/model.ts')
const { Store } = await import('../dash/src/store.ts')
const online = await import('../dash/src/sync/online.ts')
const { SyncSession } = await import('../dash/src/sync/session.ts')
const { SYNC_V } = await import('../dash/src/sync/crdt.ts')
const { startSharing, stopSharing, rotateKeys, copyCanWrite, joinFromDoc, collabOf, mintCollab, disconnectOnline, readerCopy, inviteCopy } = online
type DashDoc = import('../dash/src/model.ts').DashDoc

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const fresh = (collab?: object): DashDoc => {
  const r = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 'Book',
    ...(collab ? { collab } : {}),
    sheets: [{
      id: 'sh', kind: 'table', name: 'Data', rids: [[1, 1]], nextRid: 2,
      columns: [{ id: 'v', name: 'Value', type: 'number' }],
      data: { v: { enc: 'raw', v: [1] } }, steps: [],
    }],
  }))
  if (!r.ok) throw new Error('fixture')
  return r.doc
}

/** A session that records the transport it is handed, and connects nothing. */
function fakeSession() {
  const made: unknown[] = []
  return {
    made,
    enableSharing() {}, staysOff: () => false, announceSharing() {}, announceReset() {}, declineSharing() {}, forgetRoom() {}, takeKeys() {},
    addTransport(factory: (docId: string, onFrame: () => void) => unknown) { made.push(factory('d', () => {})) },
    removeTransport() {},
    applySnapshot() {}, snapshot() { return null }, hello() {}, onRelayReady() {}, refused() {}, keepBack() {},
  }
}
const watch = (s: InstanceType<typeof Store>) => {
  const n = { unsaved: 0 }
  s.on('unsaved', () => { n.unsaved++ })
  return n
}

console.log('starting, stopping and rotating sharing mark the workbook unsaved')
{
  // A new workbook, as minted: its sharing is OFF until somebody shares it.
  const s = new Store(fresh({ ...(await mintCollab()) })), n = watch(s), sess = fakeSession()
  ok(collabOf(s.doc)?.on === false, 'a new workbook\'s credentials are minted switched off')
  await startSharing(sess as never, s)
  ok(collabOf(s.doc)?.on === true, 'sharing is on in the document')
  ok(n.unsaved === 1, `starting marks it unsaved — the file must learn it is shared (${n.unsaved})`)
  await startSharing(sess as never, s)
  ok(n.unsaved === 1, 'starting again when already on changes nothing and says nothing')
  stopSharing(sess as never, s)
  ok(collabOf(s.doc)?.on === false && n.unsaved === 2, 'stopping marks it unsaved')
  stopSharing(sess as never, s)
  ok(n.unsaved === 2, 'stopping when already off says nothing')
  const room = collabOf(s.doc)?.room
  await rotateKeys(sess as never, s)
  ok(collabOf(s.doc)?.room !== room, 'rotation minted a new room')
  ok(n.unsaved >= 3, `ROTATION marks it unsaved — revocation is only real once the file holds the new keys (${n.unsaved})`)
  ok(!s.canUndo, 'and none of it entered the undo history — it is not an edit to the data')
  disconnectOnline(sess as never)
}

console.log('\nrotation keeps the CRDT stamp and published links (shared kernel helper)')
{
  const s = new Store(fresh({ ...(await mintCollab()), on: true })), sess = fakeSession()
  const before = collabOf(s.doc) as Record<string, unknown>
  before.sync = { v: 2, tag: 'keepme' } // set on the live block (parseDoc wouldn't carry unknowns)
  before.links = [{ url: 'https://pub/x' }]
  const oldPriv = before.ownerPriv
  await rotateKeys(sess as never, s)
  const after = collabOf(s.doc) as Record<string, unknown>
  ok((after.sync as { tag?: string })?.tag === 'keepme', 'the CRDT sync stamp survived the rotation')
  ok(JSON.stringify(after.links) === JSON.stringify([{ url: 'https://pub/x' }]), 'published links survived the rotation (dash uses the kernel COLLAB_ROTATE_KEEP)')
  ok(after.ownerPriv !== oldPriv, 'the owner private key is fresh — access was revoked')
  ok(after.on === true, 'a shared workbook stays shared, under its new room')
  for (const [what, on, want] of [['a workbook older than the switch', undefined, true], ['one whose sharing was stopped', false, false]] as const) {
    const c = { ...(await mintCollab()) } as Record<string, unknown>
    if (on === undefined) delete c.on; else c.on = on
    const x = new Store(fresh(c))
    await rotateKeys(fakeSession() as never, x)
    ok(collabOf(x.doc)?.on === want, `${what} is ${want ? 'still shared' : 'still off'} after a reset`)
  }
  disconnectOnline(sess as never)
}

console.log('\nonly a window on this computer can turn sharing on here, and only if it was not stopped here')
{
  const at = async () => {
    const s = new Store(fresh({ ...(await mintCollab()) }))
    const sess = new SyncSession(s); let asked = 0
    sess.onShared = () => { asked++ }
    const room = collabOf(s.doc)!.room
    const frame = (x = {}) => ({ t: 'share', a: 'aaaaaaaa', room, pv: SYNC_V, ...x })
    const p = sess as unknown as { onFrame(f: unknown): void; onLocalFrame(f: unknown): void }
    return { sess, p, frame, asked: () => asked }
  }
  const w = await at()
  w.p.onFrame(w.frame())
  ok(w.asked() === 0, 'the same frame off the relay is ignored')
  w.p.onLocalFrame(w.frame({ room: 'another-room' }))
  ok(w.asked() === 0, 'one about another room is ignored')
  w.p.onLocalFrame(w.frame())
  ok(w.asked() === 1, 'control: from another window, about this room, it asks to go live')
  w.sess.declineSharing()
  w.p.onLocalFrame(w.frame())
  ok(w.asked() === 1, 'and not once sharing was stopped in this window')
}

console.log('\na frame still being decrypted when the room is left never lands')
{
  const c = await mintCollab()
  const got: unknown[] = []
  const bytes = Uint8Array.from(atob(c.key.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('{"t":"bye","a":"aaaaaaaa","pv":4}')))
  const text = JSON.stringify({ q: 1, i: b64(iv), d: b64(ct) })
  const make = () => {
    const tr = new online.OnlineTransport(c.room, c.key, 'd', (f) => { got.push(f) }, {} as never) as unknown as { key: unknown; onEnvelope(t: string): Promise<void>; close(): void }
    tr.key = key
    return tr
  }
  const a = make(); await a.onEnvelope(text); a.close()
  ok(got.length === 1, `control: on an open connection it lands (${got.length})`)
  const b = make(), landing = b.onEnvelope(text); b.close(); await landing
  ok(got.length === 1, `hung up while it was being decrypted: dropped (${got.length})`)
}

console.log('\nminting credentials for a NEW workbook stays silent')
{
  // and so does starting one that already says on:true: `startSharing` changes
  // no byte of the document
  const s0 = new Store(fresh({ ...(await mintCollab()), on: true })), n0 = watch(s0), sess0 = fakeSession()
  await startSharing(sess0 as never, s0)
  ok(n0.unsaved === 0, 'opting in a workbook already marked on changes nothing in it, and says nothing')
  disconnectOnline(sess0 as never)

  const s = new Store(fresh()), n = watch(s)
  new SyncSession(s)
  // making keys takes as long as the machine lets it
  for (let i = 0; i < 500 && !collabOf(s.doc)?.room; i++) await new Promise((r) => setTimeout(r, 10))
  await new Promise((r) => setTimeout(r, 50))
  ok(!!collabOf(s.doc)?.room && collabOf(s.doc)?.on === false, 'the session minted credentials at creation, switched off')
  ok(n.unsaved === 0, 'and did NOT mark the workbook unsaved — an untouched starter must close without a warning')
}

console.log('\na session belongs to one workbook')
{
  const book = (docId: string, room?: string): DashDoc => ({ ...fresh(room ? { room, key: 'k', on: true } : undefined), docId }) as DashDoc
  const live = (doc: DashDoc) => {
    const s = new Store(doc), sess = new SyncSession(s)
    clearInterval((sess as unknown as { heartbeat: ReturnType<typeof setInterval> }).heartbeat)
    const sent: string[] = []
    let open = true
    sess.addTransport((docId) => (docId === doc.docId
      ? { kind: 'online', send: (f: { t: string }) => { if (open) sent.push(f.t) }, close: () => { open = false } }
      : { kind: 'off', send: () => {}, close: () => {} }) as never)
    const edit = (v: number): number => { const n = sent.length; s.commit({ op: 'setCells', sheet: 'sh', col: 'v', rids: [1], v: [v] }); return sent.length - n }
    const stop = (): void => { clearInterval((sess as unknown as { heartbeat: ReturnType<typeof setInterval> }).heartbeat); for (const x of (sess as unknown as { transports: Array<{ close(): void }> }).transports) x.close() }
    return { s, sess, edit, stop, isOpen: () => open }
  }
  {
    const x = live(book('a', 'wss://r/d/wA'))
    ok(x.edit(2) > 0, 'control: an edit leaves for the room')
    x.s.replaceDoc(book('a', 'wss://r/d/wA'))
    ok(x.isOpen() && x.edit(3) > 0, 'the same workbook replaced (a restored version, a JSON round trip) stays in its session')
    x.s.replaceDoc(book('b'))
    ok(!x.isOpen() && x.edit(4) === 0, 'another one in its place hangs up, and its edits reach nobody')
    await new Promise((r) => setTimeout(r, 50))
    ok(!!collabOf(x.s.doc)?.room && collabOf(x.s.doc)?.room !== 'wss://r/d/wA' && collabOf(x.s.doc)?.on === false && !x.sess.shareEligible(), 'it has a room of its own, switched off')
    x.stop()
  }
}

console.log('\ncopyCanWrite is an allowlist that fails closed')
for (const [role, want] of [
  [undefined, true], ['writer', true], ['reader', false], ['audience', false], ['commenter', false], ['owner', false],
] as const) {
  ok(copyCanWrite({ room: 'r', key: 'k', ...(role ? { role } : {}) } as never) === want,
    `role ${role ?? '(absent — every file older than the field)'} → ${want ? 'writes' : 'does not write'}`)
}
ok(copyCanWrite(undefined) === false, 'no collab block → does not write')

console.log('\nonly a writer copy offers write auth to the relay')
{
  const creds = await mintCollab()
  for (const [role, wantAuth] of [[undefined, true], ['reader', false], ['audience', false]] as const) {
    const s = new Store(fresh({ ...creds, on: true, ...(role ? { role } : {}) }))
    const sess = fakeSession()
    disconnectOnline(sess as never)
    joinFromDoc(sess as never, s)
    const t = sess.made[0] as { auth?: unknown } | undefined
    ok(!!t, `a transport was built for role ${role ?? '(absent)'}`)
    ok(!!t?.auth === wantAuth, `role ${role ?? '(absent)'} ${wantAuth ? 'signs as a writer' : 'offers NO write auth'}`)
    ;(t as { close?: () => void } | undefined)?.close?.()
    disconnectOnline(sess as never)
  }
}

console.log('\nan audience copy is a Viewer in presence, not an Editor')
{
  const creds = await mintCollab()
  for (const [role, want] of [['audience', 'viewer'], ['reader', 'viewer'], [undefined, 'owner']] as const) {
    const s = new Store(fresh({ ...creds, ...(role ? { role } : {}) }))
    const sess = new SyncSession(s) as unknown as { presence?: () => { role?: string }; selfPresence?: () => { role?: string } }
    const p = (sess.presence ?? sess.selfPresence)?.call(sess)
    ok(p?.role === want, `role ${role ?? '(absent, owner keys)'} → ${want} — got ${p?.role}`)
  }
}

// The allowlist bar (security, 2026-10-05): dash's save-a-copy builders go through
// the kernel allowlist now (online.ts readerCopy/inviteCopy). Build each from ONE
// collab carrying every known secret, an unknown field and a JSON own __proto__
// key, and prove only the allowlist survives.
console.log('\nshare copies, from one poisoned collab (the allowlist bar)')
{
  const base = await mintCollab() // a real ownerPriv, so inviteCopy can sign
  const pc = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>
  Object.assign(pc, base, {
    writerPriv: 'WPRIV',
    invite: { pub: 'SRC', priv: 'SRCPRIV', role: 'writer', sig: 's' },
    audience: { invite: { priv: 'APRIV' } },
    sync: { v: 2, tag: 'stamp' }, links: [{ url: 'https://pub' }], futureSecret: 'LEAK',
  })

  const READER_KEYS = ['room', 'key', 'owner', 'writerPub', 'on', 'v', 'role']
  const INVITE_KEYS = ['room', 'key', 'owner', 'writerPub', 'on', 'v', 'sync', 'invite', 'role']
  const POISON = ['writerPriv', 'ownerPriv', 'audience', 'futureSecret', 'links']

  const rc = readerCopy(pc as never) as unknown as Record<string, unknown>
  const ic = (await inviteCopy(pc as never)) as unknown as Record<string, unknown>

  ok(Object.keys(rc).every((k) => READER_KEYS.includes(k)),
    `reader copy: ONLY reader-allowlist keys survive (${Object.keys(rc).sort().join(',')})`)
  ok(rc.role === 'reader' && rc.sync === undefined, 'reader: role forced reader, no sync stamp (dash used to keep it)')
  ok(Object.keys(ic).every((k) => INVITE_KEYS.includes(k)),
    `invite copy: ONLY invite-allowlist keys survive (${Object.keys(ic).sort().join(',')})`)
  ok(ic.sync !== undefined && (ic.invite as { pub: string }).pub !== 'SRC',
    'invite: keeps sync, carries a FRESH invite not the source’s')
  ok(ic.role === 'writer', 'invite: top-level role from the fresh writer invite')
  for (const f of POISON) { ok(!(f in rc), `reader drops ${f}`); ok(!(f in ic), `invite drops ${f}`) }
  ok(!Object.hasOwn(rc, '__proto__') && !Object.hasOwn(ic, '__proto__'), 'neither copy carries a __proto__ own key')
  ok(({} as Record<string, unknown>).polluted === undefined, 'and the __proto__ source key polluted nothing (Object.hasOwn)')

  // the planted bypass: the old destructure-rest kept writerPriv (dash's bug) and
  // sync; spreading the source keeps every secret. The key-set check turns it red.
  const bypass = { ...pc, role: 'reader' } as Record<string, unknown>
  ok('writerPriv' in bypass && !Object.keys(bypass).every((k) => READER_KEYS.includes(k)),
    'a spread-the-source bypass FAILS the reader key-set check (not vacuous)')

  // a NON-owner source holds no key to root a chain in; inviteCopy must REFUSE,
  // never hand back the un-projected source block (which would leak every secret).
  const nonOwner = { ...pc } as Record<string, unknown>
  delete nonOwner.ownerPriv
  ok((await inviteCopy(nonOwner as never)) === null,
    'inviteCopy on a non-owner source returns null, never the source block')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
// A SyncSession keeps heartbeat timers, and they would hold the process open
// after a clean run — which a CI runner reports as a hang, not a pass.
process.exit(failures ? 1 : 0)
