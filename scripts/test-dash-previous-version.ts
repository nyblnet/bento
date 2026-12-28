#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// SYNC VERSIONS 3, 4 AND LATER. A build of version 3 knows no filter on a spreadsheet and does not move the rows that one hides;
// one of version 4 does not know that a sorted list is an order of records; one of version 6 may forget where a dataset's columns stand. They are in no room with this one, and this one says
// so; a FILE of theirs opens here with everything in it, what its
// author wrote and nobody has received included, and takes it to the others.
//
//   node scripts/test-dash-previous-version.ts
//
// The old build is the real one, `git archive` of the commit. One that cannot be had is a failure, never a skip.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { shallowFetch } from './lib/ci-fetch.mjs'
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const g = globalThis as Any; g.WebSocket = class { constructor() { throw new Error('no network') } }; g.fetch = () => { throw new Error('no network') }
let checks = 0, failures = 0
const ok = (c: unknown, m: string, why?: unknown): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}${c || why === undefined ? '' : `\n        ${(JSON.stringify(why) ?? '').slice(0, 700)}`}`) }

const ROOT = resolve(import.meta.dirname, '..'), OLDS = [[3, '054e90388efe04b28c5c69db4addc193391d5b6e'], [4, '45e8d4cdd492a4c3d83df1434320ef7b3c775d96'], [6, '6b202049b7f6a3d77e93794c504a922c4742c77b']] as Array<[number, string]>
const load = async (root: string): Promise<Any> => { const at = (f: string): string => pathToFileURL(join(root, 'dash/src', f)).href; return { ...(await import(at('store.ts'))), ...(await import(at('model.ts'))), ...(await import(at('sync/session.ts'))), V: (await import(at('sync/crdt.ts'))).SYNC_V } }
const NEW = await load(ROOT)
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T, wait = (ms = 1): Promise<void> => new Promise((r) => setTimeout(r, ms))
class Copy {
  store: Any; s: Any; out: Any[] = []; told: string[] = []; b: Any
  constructor(b: Any, text: string) {
    this.b = b; const r = b.parseDoc(text); if (!r.ok) throw new Error('it does not open'); this.store = new b.Store(r.doc); this.s = new b.SyncSession(this.store); this.s.onNotice((n: Any) => this.told.push(n.code))
    clearInterval(this.s.heartbeat); for (const x of this.s.transports) x.close(); this.s.transports = [{ kind: 'test', send: (f: Any) => this.out.push(clone(f)), close() {} }]
  }
  type(k: string, v: Any): void { this.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { [k]: { v } } }) }
  row(at: number): void { this.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at, count: 1 }) }
  save(): string { const d = clone(this.store.doc); this.s.stampInto(d); return JSON.stringify(d) }
  cells(): string { return Object.entries(this.store.doc.sheets[0].cells).map(([k, c]: Any) => `${k}=${c.v}`).sort().join(' ') }
}
const settle = async (l: Copy[]): Promise<void> => { for (let i = 0; i < 80; i++) { let any = false; for (const c of l) for (const f of c.out.splice(0)) { any = true; for (const o of l) if (o !== c) o.s.onFrame(clone(f)) } await wait(); if (!any) return } }
const FILE = JSON.stringify({ format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', collab: { on: true, room: 'r', key: 'k' }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'Name' }, A2: { v: 'Kim' }, A3: { v: 'Bo' } } }] })
const quit = (l: Copy[]): void => l.forEach((c) => c.s.destroy?.())

for (const [WAS, OLD] of OLDS) {
console.log(`\nversion ${WAS} and this one`)
const has = (OLD: string): boolean => { try { execFileSync('git', ['-C', ROOT, 'cat-file', '-e', `${OLD}^{commit}`], { stdio: 'ignore' }); return true } catch { return false } }
for (let i = 0; i < 6 && !has(OLD); i++) { if (i) execFileSync('sleep', [String(i)]); try { const why = shallowFetch(ROOT, ['origin', OLD]); if (why) { console.log(`  (not fetched: ${why})`); break } } catch (e) { console.log(`  (${String((e as Error).message).split('\n')[0]})`) } }
ok(has(OLD), `the build of version ${WAS} is here (${OLD.slice(0, 9)})`)
if (failures) break
const dir = mkdtempSync(join(tmpdir(), 'dash-v3-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
execFileSync('sh', ['-c', 'git -C "$1" archive "$2" dash/src kernel/src | tar -x -C "$3"', 'sh', ROOT, OLD, dir])
const PREV = await load(dir)
ok(NEW.V === 7 && PREV.V === WAS, `this build speaks version 7, that one ${WAS}`, [NEW.V, PREV.V])

{
  const a = new Copy(NEW, FILE), o = new Copy(PREV, FILE); a.s.hello(); o.s.hello(); await settle([a, o]); a.type('B1', 'new'); o.type('B2', 'old'); await settle([a, o]); a.s.hello(); o.s.hello(); await settle([a, o])
  ok(!a.cells().includes('old') && !o.cells().includes('new'), 'in one room neither takes what the other writes', [a.cells(), o.cells()])
  ok(a.told.join() === 'older-dash', 'and this one says that somebody is there with an older dash, once', a.told); const s = o.s.snapshot(), was = a.cells(); a.s.applySnapshot(clone(s.doc), clone(s.state)); ok(a.cells() === was, 'nor its snapshot of the room')
  a.s.onFrame({ t: 'hello', a: 'someone', pv: 8, vv: {} }); ok(a.told.join() === 'older-dash,newer-dash', '…and with a newer one'); for (const pv of [null, 'x', {}, 1e300, undefined, NaN]) a.s.onFrame({ t: 'hello', a: 'eve', pv, vv: {} }); ok(a.told.length === 2, 'nonsense for a version says nothing', a.told); quit([a, o])
}
{
  // two of the older version work together; one goes away, writes and saves; then everybody has the new one
  const o = new Copy(PREV, FILE), q = new Copy(PREV, FILE); o.s.hello(); q.s.hello(); await settle([o, q]); o.type('B1', 'together'); q.row(1); await settle([o, q])
  o.type('C1', 'alone'); o.row(2); o.type('B3', 'mine'); o.out.splice(0); const f1 = o.save(), want = o.cells(); q.type('D1', 'theirs'); const f2 = q.save()
  const a = new Copy(NEW, f1), b = new Copy(NEW, f2); ok(a.cells() === want, 'its file opens here with everything in it', [a.cells(), want]); ok(JSON.parse(a.save()).collab.sync.v === 7, 'and is saved as one of version 7')
  a.s.hello(); b.s.hello(); await settle([a, b]); a.s.hello(); b.s.hello(); await settle([a, b])
  ok(a.cells() === b.cells() && ['together', 'alone', 'mine', 'theirs'].every((x) => a.cells().includes(`=${x}`)), 'what was written alone reaches the other, and theirs comes here', [a.cells(), b.cells()]); quit([o, q, a, b])
}
{
  const bad = JSON.parse(new Copy(PREV, FILE).save()); bad.collab.sync = { ...bad.collab.sync, v: 2 }; const two = new Copy(NEW, JSON.stringify(bad)); ok(two.cells().includes('A2=Kim'), 'a state of version 2 is not read, and the file opens')
  const n = new Copy(NEW, FILE); n.type('B1', 'x'); const back = new Copy(PREV, n.save()); ok(back.cells() === n.cells(), 'a file of this version opens in the old one with everything in it'); quit([two, n, back])
}
{
  // the real relay: somebody with the old build was the only one there, and somebody with this one comes
  const L = await import('./lib/dash-live-room.ts') as Any, oldOnline = await import(pathToFileURL(join(dir, 'dash/src/sync/online.ts')).href) as Any, win = (b: Any, on: Any, doc: Any): Any => { const r = b.parseDoc(JSON.stringify(doc)), store = new b.Store(r.doc), ses = new b.SyncSession(store), told: string[] = []; ses.onNotice((n: Any) => told.push(n.code)); const tr = on.connect(ses, store); return { store, ses, told, tr, set: (k: string, v: string) => store.commit({ op: 'setCanvasCells', sheet: 'g', cells: { [k]: { v } } }), v: (k: string) => store.doc.sheets[0].cells[k]?.v, end: () => { ses.removeTransport(tr); clearInterval(ses.heartbeat) } } }
  L.Relay.unlimited = true
  for (const many of [false, true]) {
    const doc = await L.sharedBook(), o = win(PREV, oldOnline, doc); await L.settle(300); for (let i = 0; i < (many ? 205 : 3); i++) { o.set(`B${i + 1}`, `old ${i}`); if (i % 20 === 0) await L.settle(30) } await L.settle(many ? 1500 : 400)
    const snap = L.relayOf(doc).frames.some((f: Any) => f.kind === 'snap'), here = clone(o.store.doc); o.ses.stampInto(here)
    const a = win(NEW, L.online, doc); await L.settle(500); ok(a.told.join() === 'older-room' && a.v('A1') === 'base' && a.v('B1') === undefined && !a.ses.held, `the old window is the only one there${many ? ', with 200 edits' : ''}: the new one says so, takes nothing, and goes on`, [a.told, snap])
    o.ses.hello(); await L.settle(100); ok(snap && a.told.join() === 'older-room,older-dash', '(it has put its snapshot into the room, and is heard of itself with its next sign of life)', [snap, a.told]); a.set('C1', 'new'); await L.settle(200); ok(o.v('C1') === undefined && o.v('B1') === 'old 0', '…and the old one keeps what it has'); a.end(); o.end(); await L.settle(100)
    const c = win(NEW, L.online, doc); await L.settle(500); ok(c.told.join() === 'older-room' && c.v('B1') === undefined, 'nobody is there any more, and the room holds what the old one wrote: that is said, once', c.told); ok(c.v('C1') === 'new', '…and what this version wrote arrives', c.v('C1')); c.end()
    const f = win(NEW, L.online, here); await L.settle(500); ok(f.v('B1') === 'old 0' && f.v('C1') === 'new', 'the file of the old one opened here: all of both', [f.v('B1'), f.v('C1')]); ok(f.told.join() === '', '…and nothing is said, since nothing is missing', f.told); f.end()
  }
}
}
console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
