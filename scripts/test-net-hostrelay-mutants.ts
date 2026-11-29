#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for the host-frame relay exception (kernel/src/net.ts hostRelay).
//
//   node scripts/test-net-hostrelay-mutants.ts
//
// Each mutant loosens ONE rule in a COPY of kernel/src; scripts/test-net-
// hostrelay.ts must then fail ON THE ROW that guards the rule (a FAIL line
// carrying that row's tag), not merely somewhere. The unmutated copy passes
// first (positive control), and every mutant must apply to exactly one place,
// so a refactor that moves the code turns this rig red instead of vacuous.
//
// Not mutated, on purpose (equivalent): dropping `'value' in d` (an accessor's
// descriptor has no value, so the object test after it refuses it anyway) and
// `'value' in rd` (likewise: undefined is not a string).

import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

type Mutant = { name: string; row: string; from: string; to: string; file?: string }
const MUTANTS: Mutant[] = [
  { name: 'a writable declaration is honoured', row: '[forge] writable',
    from: "    if (!d || !('value' in d) || d.writable || d.configurable) return null\n", to: "    if (!d || !('value' in d) || d.configurable) return null\n" },
  { name: 'a configurable declaration is honoured', row: '[forge] configurable',
    from: "    if (!d || !('value' in d) || d.writable || d.configurable) return null\n", to: "    if (!d || !('value' in d) || d.writable) return null\n" },
  { name: 'an unfrozen object is honoured', row: '[forge] an unfrozen object',
    from: "    if (!v || typeof v !== 'object' || !Object.isFrozen(v)) return null\n", to: "    if (!v || typeof v !== 'object') return null\n" },
  { name: 'any prototype', row: '[forge] a class instance',
    from: '    if (proto !== Object.prototype && proto !== null) return null\n', to: '' },
  { name: 'extra keys are accepted', row: '[forge] an extra key',
    from: "    if (keys.length !== 2 || !keys.includes('v') || !keys.includes('relay')) return null\n", to: "    if (!keys.includes('relay')) return null\n" },
  { name: 'any version', row: '[forge] version 2',
    from: "    if (!vd || !('value' in vd) || vd.value !== 1 || !rd || !('value' in rd)) return null\n", to: "    if (!rd || !('value' in rd)) return null\n" },
  { name: 'ws: to any host', row: '[forge] ws: off loopback',
    from: "    if (u.protocol !== 'wss:' && !(u.protocol === 'ws:' && LOOPBACK.test(u.hostname))) return null\n", to: "    if (u.protocol !== 'wss:' && u.protocol !== 'ws:') return null\n" },
  { name: 'the loopback test is unanchored at its end', row: '[forge] ws: to a host that starts with a loopback address',
    from: "const LOOPBACK = /^(?:127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|localhost|\\[::1\\])$/\n", to: "const LOOPBACK = /^(?:127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|localhost|\\[::1\\])/\n" },
  { name: 'the loopback test is unanchored', row: '[forge] ws: to a host that ends with localhost',
    from: "const LOOPBACK = /^(?:127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|localhost|\\[::1\\])$/\n", to: "const LOOPBACK = /(?:127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|localhost|\\[::1\\])/\n" },
  { name: 'a permitted relay fetch follows redirects', row: '[host] and it never follows a redirect',
    from: "    init = { ...init, redirect: 'error' }\n", to: '' },
  { name: 'a relay: key that is not literally true evades the scan', row: '[policy] update.ts never asks', file: 'update.ts',
    from: "  const res = await netFetch(release.url, { cache: 'no-store' })\n", to: "  const res = await netFetch(release.url, { cache: 'no-store' }, { relay: !0 })\n" },
  { name: 'every fetch refuses redirects', row: '[unframed] and a fetch keeps its own redirect mode',
    from: '  if (sandboxed()) {\n    if (!hostRelayPermits(', to: "  init = { ...init, redirect: 'error' }\n  if (sandboxed()) {\n    if (!hostRelayPermits(" },
  { name: 'any scheme', row: '[forge] an https: origin',
    from: "    if (u.protocol !== 'wss:' && !(u.protocol === 'ws:' && LOOPBACK.test(u.hostname))) return null\n", to: '' },
  { name: 'the declared relay need not be an exact origin', row: '[forge] a path',
    from: '    if (u.username || u.password || `${u.protocol}//${u.host}` !== r) return null\n', to: '    if (u.username || u.password) return null\n' },
  { name: 'a declared relay may carry userinfo', row: '[forge] userinfo',
    from: '    if (u.username || u.password || `${u.protocol}//${u.host}` !== r) return null\n', to: '    if (`${u.protocol}//${u.host}` !== r.replace(/\\/\\/[^@/]*@/, \'//\')) return null\n' },
  { name: 'a host may carry any character', row: '[forge] a wildcard host',
    from: '    if (!/^[a-z0-9.\\-[\\]:]+$/.test(u.host)) return null\n', to: '' },
  { name: 'read at every request, not once at load', row: '[late]',
    from: '  if (how.relay !== true || !hostRelayJoins || declaredRelay === null) return false\n',
    to: '  const declaredRelay = readHostRelay()\n  if (how.relay !== true || !hostRelayJoins || declaredRelay === null) return false\n' },
  { name: 'no opt-in needed', row: '[optin]',
    from: '  if (how.relay !== true || !hostRelayJoins || declaredRelay === null) return false\n', to: '  if (how.relay !== true || declaredRelay === null) return false\n' },
  { name: 'the origin alone is enough (no request need ask)', row: '[scope]',
    from: '  if (how.relay !== true || !hostRelayJoins || declaredRelay === null) return false\n', to: '  if (!hostRelayJoins || declaredRelay === null) return false\n' },
  { name: 'a truthy relay asks', row: '[scope] only relay: true asks',
    from: '  if (how.relay !== true || !hostRelayJoins || declaredRelay === null) return false\n', to: '  if (!how.relay || !hostRelayJoins || declaredRelay === null) return false\n' },
  { name: 'any url once declared', row: '[origin]',
    from: '    return `${u.protocol}//${u.host}` === want && !u.username && !u.password\n', to: '    return !!u && !!want\n' },
  { name: 'the port is ignored', row: '[origin] another port',
    from: '    return `${u.protocol}//${u.host}` === want && !u.username && !u.password\n', to: "    return `${u.protocol}//${u.hostname}` === want.replace(/:\\d+$/, '') && !u.username && !u.password\n" },
  { name: 'the scheme is ignored', row: '[origin] ws: for a wss: relay',
    from: '    return `${u.protocol}//${u.host}` === want && !u.username && !u.password\n', to: '    return u.host === new URL(want).host && !u.username && !u.password\n' },
  { name: 'dash asks for the exception', row: "[policy] dash's transport", file: '@dash',
    from: '      ws = netWebSocket(`${this.url}&since=${this.seq}`)\n', to: '      ws = netWebSocket(`${this.url}&since=${this.seq}`, { relay: true })\n' },
  { name: 'a request may carry userinfo', row: '[origin] userinfo',
    from: '    return `${u.protocol}//${u.host}` === want && !u.username && !u.password\n', to: '    return `${u.protocol}//${u.host}` === want\n' },
  { name: 'the blob fetch may go to the wss: origin as given', row: '[origin] fetch: to the wss: origin itself',
    from: "    const want = kind === 'ws' ? declaredRelay : declaredRelay.replace(/^ws(s?):/, 'http$1:')\n",
    to: "    const want = kind === 'ws' ? declaredRelay : declaredRelay\n    if (kind === 'http' && url.startsWith(declaredRelay)) return true\n" },
  { name: 'the declaration lifts sandboxed() itself', row: '[scope] sandboxed() still says true',
    from: '  sandboxFlag = framed && opaque && storageThrows\n', to: '  sandboxFlag = framed && opaque && storageThrows && readHostRelay() === null\n' },
  { name: 'the declaration lifts the offline switch', row: '[offline]',
    from: "  if (sandboxed() && !hostRelayPermits(url, 'ws', how)) throw new SandboxedError(url)\n  if (offlineEnabled()) throw new OfflineError(url)\n",
    to: "  if (sandboxed() && !hostRelayPermits(url, 'ws', how)) throw new SandboxedError(url)\n  if (offlineEnabled() && !hostRelayPermits(url, 'ws', how)) throw new OfflineError(url)\n" },
  { name: 'update checks ask for the exception', row: '[policy] update.ts never asks', file: 'update.ts',
    from: "  const res = await netFetch(release.url, { cache: 'no-store' })\n", to: "  const res = await netFetch(release.url, { cache: 'no-store' }, { relay: true })\n" },
  { name: 'the relay socket does not ask (fails closed: the row pins it)', row: '[policy] relay: true appears',
    file: 'sync/online.ts', from: '`${this.url}&since=${this.lastSeq()}`, { relay: true })', to: '`${this.url}&since=${this.lastSeq()}`)' },
  { name: 'one blob request does not ask (fails closed: the row pins all three)', row: '[policy] blobs.ts',
    file: 'sync/blobs.ts', from: '    const res = await netFetch(url(e, key), {}, RELAY)\n', to: '    const res = await netFetch(url(e, key))\n' },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
const target = (m: Mutant) => m.file === '@dash' ? 'dash/src/sync/online.ts' : `kernel/src/${m.file ?? 'net.ts'}`
anchors('scripts/test-net-hostrelay-mutants.ts', MUTANTS.map((m) => ({ name: m.name, edits: [{ file: target(m), from: m.from, to: m.to }] })))

function tree() {
  const d = mkdtempSync(join(tmpdir(), 'net-hostrelay-mut-'))
  cpSync(join(root, 'kernel/src'), join(d, 'kernel/src'), { recursive: true })
  mkdirSync(join(d, 'dash/src/sync'), { recursive: true })
  cpSync(join(root, 'dash/src/sync/online.ts'), join(d, 'dash/src/sync/online.ts'))
  return d
}
function run(d: string) {
  const r = spawnSync(process.execPath, [join(root, 'scripts/test-net-hostrelay.ts')], { encoding: 'utf8', env: { ...process.env, BENTO_KERNEL_SRC: join(d, 'kernel/src'), BENTO_DASH_ONLINE: join(d, 'dash/src/sync/online.ts') }, timeout: 300_000 })
  const out = r.stdout ?? ''
  const tail = (out.match(/\d+\/\d+ checks passed/g) ?? []).pop() ?? `(no count; exit ${r.status}) ${(r.stderr ?? '').split('\n')[0]}`
  return { status: r.status, tail, failLines: out.split('\n').filter((l) => /^ {2}FAIL/.test(l)) }
}

console.log('positive control: the unmutated copy passes the rig')
{
  const d = tree()
  const r = run(d)
  ok(r.status === 0 && r.failLines.length === 0, `test-net-hostrelay.ts: ${r.tail}`)
  rmSync(d, { recursive: true, force: true })
}

console.log(`\n${MUTANTS.length} mutants, each one loosened rule: every one must turn its own row red`)
for (const m of MUTANTS) {
  const d = tree()
  const p = join(d, target(m))
  const src = readFileSync(p, 'utf8')
  const n = src.split(m.from).length - 1
  ok(n === 1, `applies exactly once: ${m.name} (found ${n})`)
  if (n === 1) {
    writeFileSync(p, src.replace(m.from, () => m.to))
    const r = run(d)
    const onRow = r.failLines.filter((l) => l.includes(m.row))
    ok(r.status !== 0 && onRow.length > 0, `killed on ${m.row}: ${m.name} — ${r.status === 0 ? 'GREEN' : `${onRow.length} FAIL on its row, ${r.failLines.length} in all`}${onRow[0] ? ` (${onRow[0].trim().slice(6, 90)})` : ''}`)
  }
  rmSync(d, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
