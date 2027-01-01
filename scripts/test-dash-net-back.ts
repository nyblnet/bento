#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash: THE NETWORK IS BACK, AND THE BROWSER SAYS SO. It connects now, not after the pause before the next try
// (up to 30 s). dash has a connection of its own (dash/src/sync/online.ts); the kernel's is in test-net-back.ts.
// And where nothing was waiting, nothing happens: connected, connecting, closed, offline mode on, access reset.
// Whole sessions against the real relay code, no network (lib/dash-live-room.ts).
//
//   node scripts/test-dash-net-back.ts      (on a real page: test-dash-net-back-browser.mjs)
import { RoomSocket, Win, online, settle, sharedBook, until } from './lib/dash-live-room.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const { noteReset } = await import('../dash/src/sync/keys.ts'), { setOffline } = await import('../kernel/src/update.ts')
const page = new EventTarget(), g = globalThis as any, LONG = 20_000
const ears = new Set()
let tries = 0, net: 'up' | 'down' | 'hangs' = 'up'
g.addEventListener = (t: string, f: any) => { if (t === 'online') ears.add(f); page.addEventListener(t, f) }
g.removeEventListener = (t: string, f: any) => { if (t === 'online') ears.delete(f); page.removeEventListener(t, f) }
const dead = (): any => { const s: any = { readyState: 0, addEventListener() {}, removeEventListener() {}, send() {}, close() { s.readyState = 3 } }; if (net === 'down') setTimeout(() => { s.readyState = 3; s.onerror?.() }, 5); return s }
g.WebSocket = Object.assign(function (url: string) { tries++; return net === 'up' ? new RoomSocket(url) : dead() }, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })
const back = (): void => { page.dispatchEvent(new Event('online')) }
const live = (tr: any): Promise<boolean> => until(() => tr.status === 'open' && !tr.inReplay, 4000)
/** the connection is lost, and the next try is far away */
const lose = async (tr: any): Promise<void> => { tr.backoff = LONG; net = 'down'; tr.ws?.cut(); await until(() => !tr.ws, 1000) }
/** how many connections were tried by what `f` does */
const tried = async (f: () => void, ms = 40): Promise<number> => { const n = tries; f(); await settle(ms); return tries - n }

const doc = await sharedBook(), A = new Win(doc).join() as any, B = new Win(doc).join() as any
await live(A.tr); await live(B.tr)
ok(ears.size === 2, `each of two windows listens for it, once (${ears.size})`)
ok(await tried(back) === 0 && A.tr.status === 'open', 'connected: nothing happens')

console.log('the line is lost, and the next try is 20 s away')
await lose(A.tr); A.set('A2', 'typed meanwhile'); B.set('A3', 'theirs')
ok(await tried(() => {}, 300) === 0, 'control: by itself it waits')
net = 'up'; const t = Date.now(), n = await tried(back, 0)
ok(n === 1, `the browser says the network is back: it tries at once (${n})`)
ok(await until(() => A.tr.status === 'open', 2000), `and is connected (${Date.now() - t} ms)`)
ok(await until(() => B.cell('A2') === 'typed meanwhile' && A.cell('A3') === 'theirs', 2000), 'what both typed meanwhile is there and here')
await lose(A.tr); net = 'up'
ok(await tried(() => { back(); back() }) === 1 && await live(A.tr), 'said twice in a row: one connection')
await lose(A.tr)
ok(await tried(back) === 1 && A.tr.retryTimer && A.tr.backoff < 2000, 'not really back: the next tries are soon again, as after any loss')
net = 'hangs'; await until(() => !!A.tr.ws, 3000)
ok(A.tr.status === 'connecting' && await tried(() => { back(); back() }) === 0, 'a try is under way: no second one beside it')

console.log('where nobody may connect')
A.tr.ws.onerror(); net = 'up'; await live(A.tr); await lose(A.tr); net = 'up'
setOffline(true); await settle(20)
ok(await tried(back) === 0 && A.tr.status === 'closed' && !A.tr.ws, 'offline mode is on: nothing is tried')
ok(await tried(() => setOffline(false)) === 2 && await live(A.tr) && await live(B.tr), 'switched off: both windows connect, once each')
await lose(B.tr); net = 'up'; B.leave()
ok(ears.size === 1 && await tried(back) === 0, `closed: that one listens no more and does not come back (${ears.size} listening)`)
await lose(A.tr); net = 'up'; noteReset(doc.collab.room)
ok(await tried(back) === 0 && ears.size === 0 && A.tr.status === 'closed', `access was reset meanwhile: no connection, and it listens no more (${ears.size} listening)`)
A.close(); B.close()

console.log('stop sharing, and share again')
{
  const W = new Win(await sharedBook()) as any, { joinFromDoc, startSharing, stopSharing } = online as any
  let tr = joinFromDoc(W.session, W.store); await live(tr); ok(ears.size === 1, 'control: shared')
  stopSharing(W.session, W.store); ok(ears.size === 0 && await tried(back) === 0, 'stopped: nobody listens, nothing is tried')
  tr = await startSharing(W.session, W.store); await live(tr); await lose(tr); net = 'up'
  ok(ears.size === 1 && await tried(back) === 1 && await live(tr), 'shared again and lost: one connection, not two')
  stopSharing(W.session, W.store); W.close()
}

console.log('a browser that stores nothing: the other windows are asked first whether access was reset')
{
  const kept = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!, W = new Win(await sharedBook()) as any
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied') } })
  const before = tries; W.join(); await until(() => !!W.tr.url, 1000); back(); ok(tries === before, 'the event does not go before their answer')
  ok(await live(W.tr) && tries === before + 1, 'then it connects, once')
  Object.defineProperty(globalThis, 'localStorage', kept); W.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
