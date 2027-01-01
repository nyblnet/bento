#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The host-frame relay exception (kernel/src/net.ts hostRelay).
//
//   node scripts/test-net-hostrelay.ts
//
// WHAT THIS PROVES. sandboxed() keeps a document in an embedded view (a Teams
// pane, and the bento/home frame, which looks the same) off the network. A
// host that bounds its frame's network itself may DECLARE one relay, and then
// the kernel's relay socket and relay blob fetch, and nothing else, may reach
// that relay. Each rule below is a row, in a node realm dressed as a sandboxed
// frame (framed, opaque, storage throws SecurityError), with a fresh copy of
// net.ts per case (the declaration is read once, when the module is evaluated):
//
//   [host]     a well-formed declaration is honoured: the relay socket and
//              relay blob fetch pass, to that origin exactly;
//   [optin]    until the app calls allowHostRelay(), a declaration changes nothing;
//   [scope]    only a call that asks ({relay:true}) passes: an update check or
//              pack listing, even to the relay's own origin, stays refused, and
//              sandboxed() still says true;
//   [origin]   another host, port, scheme or userinfo is refused;
//   [forge]    anything that is not exactly the declaration is no declaration
//              (writable, configurable, accessor, unfrozen, extra keys, wrong
//              version, a class instance, a wildcard or ';' host, ws: off loopback,
//              a path, upper case): the Teams-pane case, where nobody declares;
//   [late]     a declaration installed after the kernel loaded is ignored;
//   [offline]  the offline switch still refuses a permitted relay request;
//   [unframed] a top-level document is unaffected (no declaration needed);
//   [policy]   in the source, only sync/online.ts (the socket) and sync/blobs.ts
//              (the blob fetch) ask for the exception, and only slides and spaces opt in.
//
// BENTO_KERNEL_SRC points this rig at another copy of kernel/src (a base
// tree, say).

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const KSRC = process.env.BENTO_KERNEL_SRC || join(root, 'kernel/src')
// dash keeps its own transport, which calls netWebSocket directly (another copy may stand in)
const DASH_ONLINE = process.env.BENTO_DASH_ONLINE || join(root, 'dash/src/sync/online.ts')
let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

// ---- a realm dressed as a frame, one per case ----------------------------------
// A non-configurable global can never be removed again, and the declaration is
// read once when net.ts is evaluated, so every case evaluates net.ts afresh
// (types stripped, its storage.ts import inlined) against its OWN global: a
// plain object passed in as globalThis/self (node's vm was tried first, and it
// does not run a getter on the sandbox, so storage could not throw there).
import { stripTypeScriptTypes } from 'node:module'
const unmodule = (f: string) => stripTypeScriptTypes(readFileSync(join(KSRC, f), 'utf8'))
  .replace(/^import [^\n]*\n/gm, '').replace(/^export (?=const|function|class|let|async)/gm, '')
const NET = `${unmodule('storage.ts')}\n${unmodule('net.ts')}\nreturn { netWebSocket, netFetch, hostRelay, allowHostRelay, sandboxed, setOffline }`
const GLOBALS = ['globalThis', 'self', 'top', 'WebSocket', 'fetch', 'addEventListener']

type Spec = { decl: string; realm: 'frame' | 'top'; join: boolean; late?: boolean; offline?: boolean; stored?: boolean; probes: Array<{ kind: string; url: string; how?: unknown }> }
type Res = { relay: string | null; sandboxed: boolean; out: string[]; redirects?: string[]; watching?: boolean[] }
async function run(spec: Spec): Promise<Res> {
  const sockets: string[] = [], fetches: string[] = [], redirects: string[] = [], watching: boolean[] = []
  let watched = 0
  const frame = spec.realm === 'frame'
  const G: Record<string, unknown> = {}
  Object.defineProperty(G, 'origin', { value: frame ? 'null' : 'https://x.example' })
  Object.defineProperty(G, 'localStorage', { get() {
    if (frame) { const e = new Error('denied'); e.name = 'SecurityError'; throw e }
    return { getItem: (k: string) => (spec.stored && k === 'bento-offline' ? 'on' : null), setItem() {}, removeItem() {} }
  } })
  const WS = class { constructor(u: unknown) { sockets.push(String(u)) } addEventListener() {} close() {} }
  const F = async (u: unknown, init?: { redirect?: string }) => { fetches.push(String(u)); redirects.push(init?.redirect ?? 'follow'); return new Response('') }
  const args = [G, G, frame ? {} : G, WS, F, (ev: string) => { if (ev === 'storage') watched++ }]
  const install = () => { if (spec.decl !== 'none') new Function('globalThis', spec.decl)(G) }
  try {
    if (!spec.late) install()
    const m = new Function(...GLOBALS, NET)(...args)
    if (spec.late) install()
    if (spec.join) m.allowHostRelay()
    if (spec.offline) m.setOffline(true)
    const out: string[] = []
    for (const p of spec.probes) {
      const before = p.kind === 'ws' ? sockets.length : fetches.length
      try {
        if (p.kind === 'ws') { m.netWebSocket(p.url, p.how); out.push(sockets.length > before ? 'open' : 'no socket') }
        else { await m.netFetch(p.url, {}, p.how); out.push(fetches.length > before ? 'sent' : 'not sent') }
      } catch (e) { out.push((e as Error).name) }
      watching.push(watched === 1)
    }
    return { relay: m.hostRelay(), sandboxed: m.sandboxed(), out, redirects, watching }
  } catch (e) {
    return { relay: `CRASH ${(e as Error).message}`, sandboxed: false, out: [] }
  }
}

const RELAY = 'wss://relay.example'
const SOCK = `${RELAY}/r/wABC?tok=t&since=0`
const BLOB = 'https://relay.example/b/wABC/KEY?tok=t'

// the declaration, as a host installs it, and forged variants
const decl = (value: string, desc = 'writable: false, configurable: false, enumerable: false') =>
  `Object.defineProperty(globalThis, '__bentoHostNet', { value: ${value}, ${desc} })`
const GOOD = decl(`Object.freeze({ v: 1, relay: ${JSON.stringify(RELAY)} })`)
const R = { relay: true }
const S = (url: string, how?: unknown) => ({ kind: 'ws', url, how })
const H = (url: string, how?: unknown) => ({ kind: 'http', url, how })

console.log('\n=== [host] a host-declared relay: the relay socket and blob fetch pass')
{
  const r = await run({ decl: GOOD, realm: 'frame', join: true, probes: [S(SOCK, R), H(BLOB, R)] })
  ok(r.relay === RELAY, `[host] the declaration is read: hostRelay() = ${r.relay}`)
  ok(r.out[0] === 'open', `[host] the relay socket opens (${r.out[0]})`)
  ok(r.out[1] === 'sent', `[host] the relay blob fetch to its https twin is sent (${r.out[1]})`)
  ok(r.redirects?.[0] === 'error', `[host] and it never follows a redirect: redirect 'error' (${r.redirects?.[0]})`)
  ok(r.sandboxed === true, `[scope] sandboxed() still says true in the host frame (${r.sandboxed})`)
}
{
  const LOCAL = 'ws://127.0.0.1:8787'
  const r = await run({ decl: decl(`Object.freeze({ v: 1, relay: '${LOCAL}' })`), realm: 'frame', join: true, probes: [S(`${LOCAL}/r/w?tok=t`, R), H('http://127.0.0.1:8787/b/w/K', R)] })
  ok(r.relay === LOCAL && r.out[0] === 'open' && r.out[1] === 'sent', `[host] a loopback ws: relay (a local relay) is honoured, socket and blob (${r.relay}; ${r.out})`)
}
{
  const r = await run({ decl: decl(`Object.freeze(Object.assign(Object.create(null), { v: 1, relay: ${JSON.stringify(RELAY)} }))`), realm: 'frame', join: true, probes: [S(SOCK, R)] })
  ok(r.relay === RELAY && r.out[0] === 'open', `[host] a null-prototype declaration is honoured too (${r.relay}; ${r.out})`)
}

console.log('\n=== [switch] the page hears another tab turn offline mode on, from its first request on')
{
  const X = 'https://example.com/x', W = 'wss://example.com/x', first: string[] = []
  const each = async (name: string, spec: Omit<Spec, 'probes'>, ws: unknown, http: unknown, says: string[], hears: boolean) => {
    for (const [p, say] of [[ws, says[0]], [http, says[1]]] as const) {
      const r = await run({ ...spec, probes: [p, p] as Spec['probes'] })
      if (r.out[0] !== say || r.watching?.[0] !== hears || r.watching?.[1] !== hears) first.push(`${name}: ${r.out[0]}, ${r.watching}`)
    }
  }
  await each('a page', { decl: 'none', realm: 'top', join: false }, S(W), H(X), ['open', 'sent'], true)
  await each('opened in offline mode', { decl: 'none', realm: 'top', join: false, stored: true }, S(W), H(X), ['OfflineError', 'OfflineError'], true)
  await each('a host frame with a relay', { decl: GOOD, realm: 'frame', join: true }, S(SOCK, R), H(BLOB, R), ['open', 'sent'], true)
  await each('an embedded view', { decl: 'none', realm: 'frame', join: false }, S(W), H(X), ['SandboxedError', 'SandboxedError'], false)
  ok(!first.length, `[switch] a page, one opened in offline mode, a host frame: once, by the first request or socket; an embedded view that may make none: not (${first.join('; ') || 'all four'})`)
  const r = await run({ decl: GOOD, realm: 'frame', join: true, probes: [H(X), S(SOCK, R)] })
  ok(r.out[0] === 'SandboxedError' && r.out[1] === 'open' && !r.watching?.[0] && !!r.watching?.[1], `[switch] a host frame whose first request was refused: by the first that passes (${r.out}; ${r.watching})`)
}

console.log('\n=== [optin] the app must opt in')
{
  const r = await run({ decl: GOOD, realm: 'frame', join: false, probes: [S(SOCK, R), H(BLOB, R)] })
  ok(r.relay === RELAY && r.out[0] === 'SandboxedError' && r.out[1] === 'SandboxedError',
    `[optin] with a declaration but no allowHostRelay(), the relay socket and blob fetch stay refused (${r.out})`)
}

console.log('\n=== [scope] only a request that asks for it')
{
  const UPDATE = 'https://relay.example/releases/manifest.json'
  const r = await run({ decl: GOOD, realm: 'frame', join: true, probes: [S(SOCK), H(BLOB), H(UPDATE), S(SOCK, { relay: 1 }), H(BLOB, { relay: 'yes' })] })
  ok(r.out[0] === 'SandboxedError', `[scope] the relay socket WITHOUT {relay:true} is refused (${r.out[0]})`)
  ok(r.out[1] === 'SandboxedError' && r.out[2] === 'SandboxedError',
    `[scope] a fetch to the relay's own https origin that does not ask (an update check, a pack listing) is refused (${r.out[1]}, ${r.out[2]})`)
  ok(r.out[3] === 'SandboxedError' && r.out[4] === 'SandboxedError', `[scope] only relay: true asks (1 and 'yes' do not) (${r.out[3]}, ${r.out[4]})`)
}

console.log('\n=== [origin] that relay exactly')
{
  const r = await run({ decl: GOOD, realm: 'frame', join: true, probes: [
    S('wss://other.example/r/w?tok=t', R), S('wss://relay.example:444/r/w', R), S('ws://relay.example/r/w', R),
    S('wss://u:p@relay.example/r/w', R), S('wss://relay.example.evil/r/w', R),
    H('https://other.example/b/w/K', R), H('http://relay.example/b/w/K', R), H('wss://relay.example/b/w/K', R),
    H('https://u@relay.example/b/w/K', R), S('not a url', R),
  ] })
  const names = ['another host', 'another port', 'ws: for a wss: relay', 'userinfo', 'a longer host', 'fetch: another host', 'fetch: http: for a wss: relay', 'fetch: to the wss: origin itself', 'fetch: userinfo', 'an unparseable url']
  r.out.forEach((o, i) => ok(o === 'SandboxedError', `[origin] ${names[i]} is refused (${o})`))
}

console.log('\n=== [forge] anything but the declaration is no declaration (the Teams-pane case)')
{
  const FORGED: Array<[string, string]> = [
    ['nothing declared', 'none'],
    ['a plain assignment (writable, configurable)', `globalThis.__bentoHostNet = Object.freeze({ v: 1, relay: ${JSON.stringify(RELAY)} })`],
    ['writable', decl(`Object.freeze({ v: 1, relay: ${JSON.stringify(RELAY)} })`, 'writable: true, configurable: false')],
    ['configurable', decl(`Object.freeze({ v: 1, relay: ${JSON.stringify(RELAY)} })`, 'writable: false, configurable: true')],
    ['an accessor', `Object.defineProperty(globalThis, '__bentoHostNet', { get: () => Object.freeze({ v: 1, relay: ${JSON.stringify(RELAY)} }), configurable: false })`],
    ['an unfrozen object', decl(`{ v: 1, relay: ${JSON.stringify(RELAY)} }`)],
    ['a sealed (not frozen) object', decl(`Object.seal({ v: 1, relay: ${JSON.stringify(RELAY)} })`)],
    ['an extra key', decl(`Object.freeze({ v: 1, relay: ${JSON.stringify(RELAY)}, any: true })`)],
    ['no version', decl(`Object.freeze({ relay: ${JSON.stringify(RELAY)}, w: 1 })`)],
    ['version 2', decl(`Object.freeze({ v: 2, relay: ${JSON.stringify(RELAY)} })`)],
    ['a getter for relay', decl(`Object.freeze(Object.defineProperty({ v: 1 }, 'relay', { get: () => ${JSON.stringify(RELAY)}, enumerable: true }))`)],
    ['a class instance', decl(`Object.freeze(Object.assign(new (class D {})(), { v: 1, relay: ${JSON.stringify(RELAY)} }))`)],
    ['an array', decl(`Object.freeze(Object.assign([], { v: 1, relay: ${JSON.stringify(RELAY)} }))`)],
    ['relay: true', decl(`Object.freeze({ v: 1, relay: true })`)],
    ['relay: null (a plain frame)', decl(`Object.freeze({ v: 1, relay: null })`)],
    ['a wildcard host', decl(`Object.freeze({ v: 1, relay: 'wss://*.example' })`)],
    ['a host carrying ";"', decl(`Object.freeze({ v: 1, relay: 'wss://x.example;script-src' })`)],
    ['a host carrying ","', decl(`Object.freeze({ v: 1, relay: 'wss://x.example,y.example' })`)],
    ['ws: off loopback', decl(`Object.freeze({ v: 1, relay: 'ws://relay.example' })`)],
    ['ws: to a host that starts with a loopback address', decl(`Object.freeze({ v: 1, relay: 'ws://127.0.0.1.evil.example' })`)],
    ['ws: to a host that starts with localhost', decl(`Object.freeze({ v: 1, relay: 'ws://localhost.evil.example' })`)],
    ['ws: to a host that ends with localhost', decl(`Object.freeze({ v: 1, relay: 'ws://evil-localhost' })`)],
    ['an https: origin', decl(`Object.freeze({ v: 1, relay: 'https://relay.example' })`)],
    ['a path', decl(`Object.freeze({ v: 1, relay: 'wss://relay.example/' })`)],
    ['userinfo', decl(`Object.freeze({ v: 1, relay: 'wss://u@relay.example' })`)],
    ['upper case', decl(`Object.freeze({ v: 1, relay: 'wss://RELAY.example' })`)],
  ]
  for (const [what, d] of FORGED) {
    // probe the socket at the host the forgery names (the wildcard/';' text as-is), and the usual relay
    const r = await run({ decl: d, realm: 'frame', join: true, probes: [S(SOCK, R), S('wss://*.example/r/w', R), S('wss://x.example;script-src/r', R), S('ws://relay.example/r', R)] })
    ok(r.relay === null && r.out.every((o) => o === 'SandboxedError') && r.sandboxed === true,
      `[forge] ${what}: no declaration, every relay request refused (${r.relay}; ${[...new Set(r.out)].join(',')})`)
  }
}

console.log('\n=== [late] decided once, when the kernel loads')
{
  const r = await run({ decl: GOOD, realm: 'frame', join: true, late: true, probes: [S(SOCK, R), H(BLOB, R)] })
  ok(r.relay === null && r.out.every((o) => o === 'SandboxedError'),
    `[late] a declaration installed after the kernel loaded is ignored (${r.relay}; ${r.out})`)
}

console.log('\n=== [offline] the switch still wins')
{
  const r = await run({ decl: GOOD, realm: 'frame', join: true, offline: true, probes: [S(SOCK, R), H(BLOB, R)] })
  ok(r.out.every((o) => o === 'OfflineError'), `[offline] offline mode refuses a permitted relay request (${r.out})`)
}

console.log('\n=== [unframed] a top-level document is unaffected')
{
  const r = await run({ decl: 'none', realm: 'top', join: false, probes: [S('wss://any.example/r', undefined), H('https://bento.page/releases/x', undefined)] })
  ok(r.sandboxed === false && r.out[0] === 'open' && r.out[1] === 'sent', `[unframed] no declaration needed and none consulted: socket and fetch as before (${r.out})`)
  ok(r.redirects?.[0] === 'follow', `[unframed] and a fetch keeps its own redirect mode (${r.redirects?.[0]})`)
}

// ---- [policy] who asks for the exception ----------------------------------------
console.log('\n=== [policy] the exception is asked for by the relay socket and the relay blob fetch only')
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (f === 'node_modules' || f.startsWith('.') || f === 'dist' || f === 'dist-single') continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|mts|js|mjs)$/.test(f) && !/\.d\.ts$/.test(f)) out.push(p)
  }
  return out
}
const files: Array<[string, string]> = [
  ...walk(KSRC).map((p) => [`kernel/src/${relative(KSRC, p)}`, p] as [string, string]),
  ...['slides/src', 'spaces/src', 'dash/src', 'type/src', 'home/web/src'].flatMap((d) => walk(join(root, d)).map((p) => [relative(root, p), p] as [string, string])),
].map(([rel, p]) => [rel, rel === 'dash/src/sync/online.ts' ? DASH_ONLINE : p] as [string, string])
// any `relay:` key, whatever its value (`{ relay: !0 }` asks too), outside comments
const ASKS = /\brelay\s*:/g
const asks: Record<string, number> = {}
const joins: string[] = []
for (const [rel, p] of files) {
  if (rel === 'kernel/src/net.ts') continue
  const t = strip(readFileSync(p, 'utf8'))
  const k = (t.match(ASKS) ?? []).length
  if (k) asks[rel] = k
  if (/\ballowHostRelay\s*\(/.test(t)) joins.push(rel)
}
// frame.ts's is the host's declaration itself ({ v: 1, relay: __HOST_RELAY__ }), not a request
const want = { 'kernel/src/sync/online.ts': 1, 'kernel/src/sync/blobs.ts': 1, 'home/web/src/frame.ts': 1 }
const sorted = (o: Record<string, number>) => JSON.stringify(Object.entries(o).sort())
ok(sorted(asks) === sorted(want), `[policy] relay: true appears in exactly sync/online.ts and sync/blobs.ts, once each (and the declaration in frame.ts) (${JSON.stringify(asks)})`)
{
  const b = strip(readFileSync(join(KSRC, 'sync/blobs.ts'), 'utf8'))
  const calls = b.match(/netFetch\([^\n]*\n?/g) ?? []
  ok(calls.length === 3 && (b.match(/\}, RELAY\)|, RELAY\)/g) ?? []).length === 3, `[policy] blobs.ts's three netFetch calls (HEAD, PUT, GET) each pass RELAY (${calls.length} calls)`)
  const u = strip(readFileSync(join(KSRC, 'update.ts'), 'utf8'))
  ok(!/RELAY|relay\s*:/.test(u), '[policy] update.ts never asks for the exception (update checks stay sandboxed)')
}
{
  // dash's transport: its socket must stay refused in a --live frame, so it must not ask
  const d = strip(readFileSync(DASH_ONLINE, 'utf8'))
  const calls = [...d.matchAll(/netWebSocket\(([^\n]*)\)\n/g)].map((m) => m[1])
  ok(calls.length === 1 && !/,\s*\{/.test(calls[0]),
    `[policy] dash's transport calls netWebSocket(url) alone, so its socket stays refused in a --live frame (${calls.join(' | ')})`)
}
// Slides and spaces opt in, once, at boot (their tryJoin then joins only when a host
// declared a relay: scripts/test-slides-host-relay.mjs, and for spaces
// scripts/test-id-local-e2e.mjs --app spaces). type follows in its own PR; dash stays out (above). A new caller must be added here on purpose.
ok(JSON.stringify(joins.sort()) === JSON.stringify(['slides/src/main.ts', 'spaces/src/main.ts']), `[policy] only slides and spaces call allowHostRelay() (${joins.join(', ') || 'none'})`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
