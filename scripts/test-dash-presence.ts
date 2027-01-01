#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Live presence, the node half: dash/src/sync/presence.ts and the session's
// use of it.
//
//   node scripts/test-dash-presence.ts
//
// WHAT IT PROVES
//   1. `cleanPresence` is the gate a hostile peer meets: every number finite,
//      integral and inside Excel's grid, every id a bounded string, the colour a
//      hex value (else the sender's derived colour), the name bounded with
//      control and bidi characters out, unknown fields NOT carried, a malformed
//      selection dropped while the peer still shows, a non-object refused;
//   2. the wire stays ADDITIVE: a presence with no `sel` (an older peer) is a
//      peer with no box, and our frame's new field is optional;
//   3. the throttle sends the first move at once and the last move of a burst
//      always, and the join/leave announcer is silent through a flap;
//   4. TWO REAL SyncSessions over node's BroadcastChannel (the same-machine
//      transport the app uses): A's selection reaches B, A's sheet change drops
//      A's old selection, hostile frames on the channel are cleaned — and
//      neither workbook nor either CRDT moves by one byte: presence is never
//      in the document;
//   5. THE KEY a beat names is proven only by a beat signed with it, for this
//      actor and room (kernel keyproof.ts): an owner's and an invited device's
//      own beats are, a claim, a copied proof and a stale one are not; a later
//      beat without one, a removal and a leave take it back; an older peer
//      without proofs stays a peer.

import { registerHooks } from 'node:module'
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const P = await import('../dash/src/sync/presence.ts')
const { cleanPresence, cleanSel, presenceColor, presenceName, isActor, throttle, PresenceToasts, MAX_NAME, MAX_ROW, MAX_COL } = P

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

console.log('1. cleanPresence: a hostile peer')
{
  const cv = { k: 'cv', r: 3, c: 2, r0: 1, c0: 1, r1: 5, c1: 4 }
  const tb = { k: 'tb', rid: 7, col: 'price', rid0: 7, col0: 'price', rid1: 9, col1: 'qty' }
  ok(JSON.stringify(cleanSel(cv)) === JSON.stringify(cv), 'a well-formed spreadsheet selection passes as is')
  ok(JSON.stringify(cleanSel(tb)) === JSON.stringify(tb), 'a well-formed dataset selection passes as is')
  ok(JSON.stringify(cleanSel({ ...cv, extra: '<x>' })) === JSON.stringify(cv), 'an unknown field in a selection is not carried')
  const badCv: Array<[string, unknown]> = [
    ['NaN', NaN], ['Infinity', Infinity], ['-1', -1], ['1.5', 1.5], ['a string', '3'], ['null', null],
    ['past the last row', MAX_ROW], ['1e300', 1e300], ['an object', { valueOf: () => 1 }],
  ]
  for (const [what, v] of badCv) ok(cleanSel({ ...cv, r1: v }) === null, `a spreadsheet row of ${what} drops the selection`)
  ok(cleanSel({ ...cv, c: MAX_COL }) === null, 'a column past XFD drops the selection')
  ok(cleanSel({ ...cv, r: MAX_ROW - 1, c: MAX_COL - 1, r1: MAX_ROW - 1, c1: MAX_COL - 1 }) !== null, 'control: the last cell, XFD1048576, is accepted')
  ok(cleanSel({ ...tb, rid: -3 }) === null, 'a negative rid drops a dataset selection')
  ok(cleanSel({ ...tb, rid: 2 ** 60 }) === null, 'an unsafe-integer rid drops it')
  ok(cleanSel({ ...tb, col: 'x'.repeat(129) }) === null, 'a 129-character column id drops it')
  ok(cleanSel({ ...tb, col0: '' }) === null, 'an empty column id drops it')
  ok(cleanSel({ ...tb, col1: 42 }) === null, 'a numeric column id drops it')
  for (const v of [null, 'cv', 7, [], { k: 'zz' }, { k: 'cv' }]) ok(cleanSel(v) === null, `${JSON.stringify(v)} is not a selection`)

  ok(presenceColor('#7FC8A9') === '#7FC8A9' && presenceColor('#abc') === '#abc', 'hex colours pass')
  for (const c of ['red', 'var(--x)', 'rgb(1,2,3)', '#7FC8A9;background:url(x)', '#12345', ' #7FC8A9', 'url(https://e/x)', 7, null])
    ok(presenceColor(c) === null, `${JSON.stringify(c)} is not a presence colour`)

  ok(presenceName('  Ana  ') === 'Ana', 'a name is trimmed')
  ok(presenceName('A\u0000n\u001b[31ma\u202e') === 'An[31ma', 'control and bidi-override characters are stripped')
  ok([...presenceName('😀'.repeat(200))].length === MAX_NAME, `a name is cut to ${MAX_NAME} characters, by code point`)
  ok(presenceName({ toString: () => 'x' }) === '' && presenceName(5) === '', 'a non-string name is empty')

  const hostile = JSON.parse('{"__proto__":{"polluted":1},"name":"<img src=x onerror=alert(1)>","color":"red;}body{display:none","sheet":"' + 'S'.repeat(500) + '","role":"god","pub":"<script>","sel":{"k":"cv","r":"1"},"html":"<b>","on":true}')
  const c = cleanPresence('abc123', hostile)!
  ok(!!c, 'a hostile but object-shaped presence still yields a peer')
  ok(c.name === '<img src=x onerror=alert(1)>', 'markup in a name is kept as TEXT (the UI draws it with textContent)')
  ok(/^#[0-9A-F]{6}$/.test(c.color), `a CSS-injection colour becomes the sender's derived hex colour (${c.color})`)
  ok(c.sheet === '', 'a 500-character sheet id is refused')
  ok(c.role === undefined && c.pub === undefined && c.sel === undefined, 'a bogus role, a markup pub and a bad sel are all dropped')
  ok(Object.keys(c).sort().join() === 'color,name,sheet', `only known fields are carried (${Object.keys(c).join(',')})`)
  ok(({} as Record<string, unknown>).polluted === undefined, 'a JSON __proto__ key pollutes nothing')
  for (const v of [null, undefined, 'p', 3, [], true]) ok(cleanPresence('a', v) === null, `${JSON.stringify(v)} is refused whole`)
  ok(isActor('k3j9x0ab') && !isActor('') && !isActor('<b>') && !isActor('x'.repeat(65)) && !isActor(7), 'sender ids are short printable tokens')
}

console.log('\n2. additive on the wire')
{
  const old = cleanPresence('old0001', { name: 'Old', color: '#8FA3BF', sheet: 's1' })!
  ok(old.sel === undefined && old.name === 'Old' && old.sheet === 's1', 'a pre-selection peer (no `sel`) is a peer with no box')
  const pinned = cleanPresence('new0001', { name: 'New', color: '#8FA3BF', sheet: 's1', role: 'editor', pub: 'AbC-_9=', sel: { k: 'cv', r: 0, c: 0, r0: 0, c0: 0, r1: 0, c1: 0 } })!
  ok(pinned.role === 'editor' && pinned.pub === 'AbC-_9=' && pinned.sel?.k === 'cv', 'the existing optional fields still pass beside the new one')
}

console.log('\n3. throttle and announcer')
{
  let now = 0
  const timers: Array<{ at: number; fn: () => void; id: number }> = []
  let seq = 0
  const clock = {
    now: () => now,
    set: (fn: () => void, ms: number) => { const id = ++seq; timers.push({ at: now + ms, fn, id }); return id },
    clear: (id: unknown) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1) },
  }
  const advance = (ms: number) => {
    now += ms
    for (const t of [...timers].sort((a, b) => a.at - b.at)) if (t.at <= now) { clock.clear(t.id); t.fn() }
  }
  let sent = 0
  const go = throttle(() => { sent++ }, 100, clock)
  go(); ok(sent === 1, 'the first move goes out at once')
  for (let i = 0; i < 10; i++) { advance(5); go() }
  ok(sent === 1, 'a burst inside the window sends nothing more yet')
  advance(100)
  ok(sent === 2, 'the last move of the burst goes out on the trailing edge')
  advance(500); go()
  ok(sent === 3, 'after a quiet spell the next move is immediate again')

  const said: string[] = []
  const ann = new PresenceToasts({
    toast: (k, n) => said.push(`${k}:${n}`), leaveGraceMs: 1000, rejoinQuietMs: 5000,
    now: () => now, setTimer: clock.set, clearTimer: clock.clear,
  })
  ann.update([{ actor: 'a', name: 'Ana' }])
  ok(said.join() === 'joined:Ana', 'an arrival is said')
  ann.update([]); advance(300); ann.update([{ actor: 'a', name: 'Ana' }]); advance(2000)
  ok(said.join() === 'joined:Ana', 'a heartbeat flap (gone 300ms) says nothing')
  ann.update([]); advance(1500)
  ok(said.join() === 'joined:Ana,left:Ana', 'a departure that lasts the grace is said once')
  ann.update([{ actor: 'a', name: 'Ana' }])
  ok(said.length === 2, 'a return soon after is a flap, not an arrival')
}

console.log('\n4. two live sessions over the same-machine channel')
{
  const { parseDoc } = await import('../dash/src/model.ts')
  const { Store } = await import('../dash/src/store.ts')
  const { SyncSession } = await import('../dash/src/sync/session.ts')
  const { SYNC_V } = await import('../dash/src/sync/crdt.ts')
  const docId = `presence-rig-${process.pid}-${Date.now()}`
  const json = JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId, title: 'Book',
    sheets: [
      { id: 'sh', kind: 'table', name: 'Data', rids: [[1, 3]], nextRid: 4,
        columns: [{ id: 'v', name: 'Value', type: 'number' }], data: { v: { enc: 'raw', v: [1, 2, 3] } }, steps: [] },
      { id: 'cv', kind: 'canvas', name: 'Scratch', cells: {} },
    ],
  })
  const mk = () => { const r = parseDoc(json); if (!r.ok) throw new Error(r.err); return new Store(r.doc) }
  const sa = mk(), sb = mk()
  const A = new SyncSession(sa), B = new SyncSession(sb)
  // collab minting (async) and the hello exchange. Wait for them, not for a
  // guess: on a loaded machine the ids arrived after the snapshots below.
  const met = () => !!sa.doc.collab && !!sb.doc.collab
    && A.peers().some((p) => p.actor === B.actor) && B.peers().some((p) => p.actor === A.actor)
  for (let i = 0; i < 200 && !met(); i++) await sleep(50)
  await sleep(150)
  ok(B.peers().some((p) => p.actor === A.actor) && A.peers().some((p) => p.actor === B.actor), 'control: the two sessions see each other')
  const snap = (s: InstanceType<typeof Store>, x: InstanceType<typeof SyncSession>) =>
    JSON.stringify(s.doc) + '|' + JSON.stringify(x.state.toJSON())
  const a0 = snap(sa, A), b0 = snap(sb, B)

  A.setSelection('sh', { k: 'tb', rid: 2, col: 'v', rid0: 2, col0: 'v', rid1: 3, col1: 'v' })
  await sleep(60)
  const pa = B.peers().find((p) => p.actor === A.actor)
  ok(pa?.sheet === 'sh' && pa.sel?.k === 'tb' && (pa.sel as { rid: number }).rid === 2, `A's sheet and dataset selection reach B (${JSON.stringify(pa?.sel)})`)
  for (let i = 0; i < 20; i++) A.setSelection('sh', { k: 'tb', rid: 3, col: 'v', rid0: 3, col0: 'v', rid1: 3, col1: 'v' })
  await sleep(200)
  ok((B.peers().find((p) => p.actor === A.actor)?.sel as { rid?: number })?.rid === 3, 'the last move of a burst is what B holds')
  A.setSelection('cv', { k: 'cv', r: 4, c: 1, r0: 4, c0: 1, r1: 6, c1: 2 })
  await sleep(60)
  const pa2 = B.peers().find((p) => p.actor === A.actor)
  ok(pa2?.sheet === 'cv' && pa2.sel?.k === 'cv', 'a move onto another sheet carries the sheet and the new selection together')
  A.setSheet('sh')
  await sleep(60)
  const pa3 = B.peers().find((p) => p.actor === A.actor)
  ok(pa3?.sheet === 'sh' && pa3.sel === undefined, 'switching sheet alone drops the old sheet\'s selection')

  // hostile frames on the channel, from a third party
  const ch = new BroadcastChannel(`bento-sync-${docId}`)
  ch.postMessage({ t: 'p', a: 'evil001', pv: SYNC_V, p: { name: 'E\u202eve', color: 'expression(alert(1))', sheet: 'cv', sel: { k: 'cv', r: -1, c: 0, r0: 0, c0: 0, r1: 0, c1: 0 } } })
  ch.postMessage({ t: 'p', a: 'evil002', pv: SYNC_V, p: null })
  ch.postMessage({ t: 'p', a: { id: 'x' }, pv: SYNC_V, p: { name: 'objactor' } })
  ch.postMessage(null)
  ch.postMessage('garbage')
  ch.postMessage({ t: 'p', a: 'evil003', pv: SYNC_V, p: { name: '', sheet: 'sh' } })
  await sleep(80)
  ch.close()
  const ev = B.peers().find((p) => p.actor === 'evil001')
  ok(!!ev && ev.name === 'Eve' && /^#[0-9A-F]{6}$/.test(ev.color) && ev.sel === undefined, `a hostile frame is cleaned, not believed (${JSON.stringify(ev)})`)
  ok(!B.peers().some((p) => p.actor === 'evil002' || p.name === 'objactor'), 'a null presence and an object sender are refused')
  ok(B.peers().find((p) => p.actor === 'evil003')?.name === 'Guest', 'an empty name shows as Guest')

  ok(snap(sa, A) === a0, 'A\'s workbook and CRDT state are byte-identical after every presence move')
  ok(snap(sb, B) === b0, 'B\'s workbook and CRDT state are byte-identical after receiving them all')
  const own = (A as unknown as { presence(): Record<string, unknown> }).presence()
  ok(!('sel' in sa.doc) && !JSON.stringify(sa.doc).includes('"sel"'), 'no `sel` anywhere in the document')
  ok(own.sheet === 'sh', 'control: the presence A sends does carry its sheet')
}

console.log('\n5. the key a beat names, and the key it proves')
{
  const mem = new Map<string, string>() // a device's own member key is kept in this browser
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } })
  const { parseDoc } = await import('../dash/src/model.ts'), { Store } = await import('../dash/src/store.ts'), { SyncSession } = await import('../dash/src/sync/session.ts')
  const { SYNC_V } = await import('../dash/src/sync/crdt.ts'), { mintCollab, mintInvite, deviceIdentity } = await import('../dash/src/sync/online.ts')
  const docId = `proof-rig-${process.pid}-${Date.now()}`, owner = { ...(await mintCollab()), on: true, shared: undefined }
  const invite = await mintInvite(owner.ownerPriv), member = await deviceIdentity(docId)
  const open = (collab: Record<string, unknown>) => { const r = parseDoc(JSON.stringify({ format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId, title: 'Book', collab, sheets: [{ id: 'cv', kind: 'canvas', name: 'Scratch', cells: {} }] })); if (!r.ok) throw new Error(r.err); return new SyncSession(new Store(r.doc)) }
  const heard: Array<Record<string, any>> = [], ch = new BroadcastChannel(`bento-sync-${docId}`); ch.onmessage = (e: MessageEvent) => { heard.push(e.data as Record<string, any>) }
  const O = open(owner), M = open({ room: owner.room, key: owner.key, on: true, v: 2, owner: owner.owner, invite, role: 'writer' })
  // (a build without it answers "no" to every question here, and the rows below say so)
  const asks = (w: unknown, actor: string, key: string): boolean => (w as { keyProven?: (a: string, k: string) => boolean }).keyProven?.(actor, key) === true
  const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await sleep(30); return f() }
  ok(await until(() => asks(M, O.actor, owner.owner) && asks(O, M.actor, member.pub)), 'an owner proves the owner key, an invited device its own')
  ok(heard.some((f) => f.t === 'hello' && !f.kp) && heard.some((f) => f.t === 'p' && f.a === O.actor && f.kp), 'the greeting goes at once, unsigned, and a beat with the proof follows')
  const good = heard.filter((f) => f.t === 'p' && f.a === M.actor && f.kp).at(-1)!
  const say = async (a: string, p: Record<string, unknown>, kp?: unknown) => { ch.postMessage({ t: 'p', a, pv: SYNC_V, p: { name: 'X', sheet: 'cv', ...p }, ...(kp ? { kp } : {}) }); await sleep(80) }
  await say('claims1', { pub: member.pub, role: 'editor' })
  ok(O.peers().some((p) => p.actor === 'claims1' && p.pub === member.pub) && !asks(O, 'claims1', member.pub), "somebody who only names that device's key is here, and has proven nothing")
  await say('copies1', { pub: member.pub }, good.kp)
  ok(!asks(O, 'copies1', member.pub), "nor does a copy of that device's own proof count for somebody else")
  await say(M.actor, { pub: member.pub }, good.kp)
  ok(!asks(O, M.actor, member.pub), 'nor the same proof a second time')
  M.setSelection('cv', { k: 'cv', r: 1, c: 1, r0: 1, c0: 1, r1: 1, c1: 1 })
  ok(await until(() => asks(O, M.actor, member.pub)), 'its own next beat proves it again')
  for (let i = 2; i < 40; i++) M.setSelection('cv', { k: 'cv', r: i, c: 1, r0: i, c0: 1, r1: i, c1: 1 })
  ok(await until(() => (O.peers().find((p) => p.actor === M.actor)?.sel as { r?: number })?.r === 39), 'and the last move of a burst is what the others hold')
  O.noteRevoked(member.pub); M.hello()
  await sleep(300)
  ok(!asks(O, M.actor, member.pub) && O.peers().some((p) => p.actor === M.actor), 'a removed key is never proven again in this session')
  ok(asks(M, O.actor, owner.owner), 'control: the other key still is')
  ch.postMessage({ t: 'bye', a: O.actor, pv: SYNC_V })
  ok(await until(() => !M.peers().some((p) => p.actor === O.actor)) && !asks(M, O.actor, owner.owner), 'who leaves is gone, and so is what they had proven')
  await say('bare1', { name: 'bare@example.com', unnamed: true }); await say('bare2', { name: 'y', unnamed: 'yes' })
  ok(O.peers().find((p) => p.actor === 'bare1')?.unnamed === true && O.peers().find((p) => p.actor === 'bare2')?.unnamed === undefined, 'the mark of an address that stands in for a name is true or nothing')
  ok(!JSON.stringify((O as unknown as { store: { doc: unknown } }).store.doc).includes('"kp"'), 'nothing of it is in the workbook')
  ch.close(); delete (globalThis as { localStorage?: unknown }).localStorage
}

console.log(`\ndash presence: ${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
