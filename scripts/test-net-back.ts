#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE NETWORK IS BACK, AND THE BROWSER SAYS SO: connect now, not after the pause before the next try (up to 30 s).
//
//   node --no-warnings scripts/test-net-back.ts
import { Client, RoomSocket, sharedDoc, until } from './lib/live-room.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const page = new EventTarget(), g = globalThis as any
let heard = 0, tries = 0, down = false
g.addEventListener = (t: string, f: any) => { if (t === 'online') heard++; page.addEventListener(t, f) }
g.removeEventListener = (t: string, f: any) => { if (t === 'online') heard--; page.removeEventListener(t, f) }
g.WebSocket = class {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
  constructor(url: string) {
    tries++
    if (!down) return new RoomSocket(url) as any
    const dead: any = { readyState: 0, addEventListener() {}, send() {}, close() { dead.readyState = 3 } }
    setTimeout(() => { dead.readyState = 3; dead.onerror?.() }, 5)
    return dead
  }
}
const back = (): void => { page.dispatchEvent(new Event('online')) }

const c = new Client(await sharedDoc()) as any
c.join(); await until(() => c.tr.status === 'open' || c.tr.writeTicket, 3000)
ok(heard === 1, 'a shared document listens for it, once')
const one = tries; back(); await new Promise((r) => setTimeout(r, 30))
ok(tries === one, 'connected: it changes nothing')
down = true; c.tr.ws?.close(); await until(() => tries >= one + 2, 6000)
await new Promise((r) => setTimeout(r, 60)) // (failed, and waiting for the next try)
down = false
const waits = tries, t = Date.now(); back()
ok(tries === waits + 1, 'cut off and waiting: it tries at once')
await until(() => c.tr.status === 'open', 3000)
ok(c.tr.status === 'open' && Date.now() - t < 700, `and is connected (${Date.now() - t} ms)`)
c.tr.close()
ok(heard === 0, 'closed: it listens no more')
const last = tries; back(); await new Promise((r) => setTimeout(r, 30)); ok(tries === last, 'and does not come back by that')
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
