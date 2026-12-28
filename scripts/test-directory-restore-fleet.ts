#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: fifty accounts of every kind, changing by chance over some weeks, a provider that fails now and
// then and objects that stop; the directory is lost in the middle of what it was doing, restored, and compared entry by
// entry with what the lost one had stored (server/directory/src/backup.js, restore.mjs, src/restore.js).
//
//   node scripts/test-directory-restore-fleet.ts [--seed <n>] [--runs <n>]
//
// A run says its seed, and the same seed is the same run but for its keys.
import { isDeepStrictEqual } from 'node:util'
// @ts-ignore: .js sources
import { openingKey } from '../server/directory/src/backupseal.js'
// @ts-ignore
import { NOT_SAVED } from '../server/directory/src/backup.js'
// @ts-ignore
import { mintBackupKeys, reader, send } from '../server/directory/backup.mjs'
// @ts-ignore
import { checkRows, plan, readBucket } from '../server/directory/restore.mjs'
// @ts-ignore
import { verifyRosterChain } from '../kernel/src/roster.ts'
// @ts-ignore
import { directoryWorld, Passkey } from './lib/directory-world.mjs'
// @ts-ignore
import { s3Mock } from './lib/s3-mock.mjs'

let pass = 0, fail = 0
const quiet = console.log, noise: string[] = []
console.log = (...a: unknown[]) => { noise.push(a.join(" ")); if (process.env.NOISE) quiet(a.join(" ")) }
const ok = (c: unknown, m: string) => { if (c) pass++; else fail++; quiet(`${c ? 'ok  ' : 'FAIL'} ${m}`) }
const arg = (k: string, d: number) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d }
type W = Awaited<ReturnType<typeof directoryWorld>>
type Person = { email: string, keys: Passkey[] }
const MIN = 60_000, NO = 'restore-fleet-1'
const K = await mintBackupKeys(), priv = await openingKey(K.offline.open)

/** A small generator (mulberry32): the same seed, the same choices. */
const chance = (seed: number) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

async function run(seed: number) {
  const rnd = chance(seed), pick = <T>(l: T[]) => l[Math.floor(rnd() * l.length)]
  const b = s3Mock(), vars = { BACKUP: 'on', BACKUP_ENDPOINT: 'https://s3.example.eu', BACKUP_REGION: b.region, BACKUP_BUCKET: b.bucket, BACKUP_ACCESS_KEY_ID: b.write.keyId, BACKUP_SECRET_ACCESS_KEY: b.write.secret, BACKUP_KEY: K.vars.BACKUP_KEY, RESTORE_PUBKEY: K.vars.RESTORE_PUBKEY, ...K.online }
  const w: W = await directoryWorld({ vars, bucket: b })
  const people: Person[] = [], did: Record<string, number> = {}
  const count = (what: string, s: number) => { const k = `${what} ${s < 300 ? 'done' : 'refused'}`; did[k] = (did[k] ?? 0) + 1 }
  const newPerson = async () => { const p = { email: `p${people.length}@example.com`, keys: [await Passkey.make()] }; people.push(p); const r = await w.setup(p.email, p.keys[0]); count('setup', r.status); return p }
  const live = async (p: Person) => { const st = await w.store(p.email); return p.keys.filter((k) => (st.get('head') as { members?: { pub: string, quarantined: boolean }[] })?.members?.some((m) => m.pub === k.pub && !m.quarantined)) }
  const act = async (p: Person) => {
    const mine = await live(p), k = mine.length ? pick(mine) : null, x = rnd()
    const waits = (await w.store(p.email)).get('pend') as { kind?: string } | undefined
    if (!k) { const n = await Passkey.make(); p.keys.push(n); const r = await w.setup(p.email, n); return count('setup again', r.status) }
    if (waits && x < 0.35) { const r = await w.void(p.email, waits.kind === 'removal' ? 'undo' : rnd() < 0.5 ? 'cancel' : 'remove'); return count('stop', r.status) }
    if (x < 0.55) { const n = await Passkey.make(); p.keys.push(n); return count('add', (await w.change(p.email, k, { add: n })).status) }
    if (x < 0.7 && mine.length > 1) return count('remove', (await w.change(p.email, k, { remove: pick(mine).pub })).status)
    if (x < 0.78) { const n = await Passkey.make(); p.keys.push(n); return count('reset', (await w.reset(p.email, n)).status) }
    if (x < 0.84) return count('deletion', (await w.remove(p.email, k)).status)
    if (x < 0.92) return count('browser', (await w.browser(p.email, k)).enrolled.status)
    return count('sign-in', (await w.signin(p.email, k)).status)
  }
  for (let i = 0; i < 50; i++) { await newPerson(); if (rnd() < 0.3) await w.pass(rnd() * 3 * w.HOUR) }
  for (let step = 0; step < 260; step++) {
    const x = rnd()
    if (x < 0.05) b.fault = (async () => new Response('', { status: 503 })) as never
    else if (x < 0.08) b.fault = ((q: { method: string, path: string, body: Uint8Array }) => { if (q.method === 'PUT' && rnd() < 0.5) b.store(q.path, q.body); return new Response('', { status: 500 }) }) as never // some arrive all the same
    else if (x < 0.25) b.fault = null
    if (rnd() < 0.05) w.stop('ROSTER', await w.key(pick(people).email))
    await act(pick(people)).catch(() => count('stopped', 500))
    await w.pass(b.fault ? rnd() * 5 * MIN : rnd() * rnd() * 9 * w.HOUR)
  }
  b.fault = null
  await w.pass(rnd() < 0.5 ? 20 * MIN : 3 * w.HOUR)
  const ids = new Map(await Promise.all(people.map(async (p) => { await w.store(p.email); return [p.email, [await w.key(p.email), await w.id(p.email)]] as [string, string[]] })))
  // eight people at once, and in the middle of it everything is gone
  const some = Array.from({ length: 8 }, () => pick(people)), going = some.map((p) => act(p).catch(() => {}))
  for (let i = 0, n = 20 + Math.floor(rnd() * 400); i < n; i++) await new Promise((r) => setImmediate(r))
  w.stopAll()
  // what the lost one had stored and the provider had, in that instant: a request still on its way comes too late
  const inBucket = new Map([...b.objects].map(([k, v]) => [k, [...v]])), now = w.now
  const was = new Map(people.map((p) => [p.email, new Map(structuredClone(w.objects.ROSTER.get(ids.get(p.email)![0])!.store))] as [string, Map<string, unknown>]))
  const owed = new Set(w.owed()), leaves = w.leaves(), cp = w.logStore().get('cp:latest') as string
  const owedOf = new Set(people.filter((p) => owed.has(ids.get(p.email)![1]) || was.get(p.email)!.has('bkOwe')).map((p) => p.email))
  await Promise.all(going)
  b.objects.clear(); for (const [k, v] of inBucket) b.objects.set(k, v)

  const bucket = await readBucket(reader(vars, b.read, b.fetch), K.offline.signers), p = await plan(bucket, priv, K.offline.signers, { seen: cp })
  const n: W = await directoryWorld({ now, keys: w.keys, vars: { ...vars, CLOSED: NO }, bucket: b })
  await send(p, K.offline.restore, NO, 'https://id.bento.page', (u: string, i: RequestInit) => n.raw(u, i))
  const got = new Map(await Promise.all(people.map(async (q) => [q.email, new Map(await n.store(q.email))] as [string, Map<string, unknown>])))

  // --- entry by entry, before the new one does anything ---
  type Wd = { revokedAt: number | null, renewedAt: number }
  const shown = (m: Map<string, unknown>) => [...m].filter(([k]) => !NOT_SAVED.test(k) && k !== 'signoutAt').map(([k, v]) => {
    if (k.startsWith('wd:')) { const { revokedAt: _a, revokedBy: _b, renewedAt: _c, ...rest } = v as Wd & { revokedBy?: string }; return [k, rest] } // signed out by the restore
    if (k.startsWith('pk:')) { const { signCount: _s, ...rest } = v as { signCount?: number }; return [k, rest] } // counters are not saved each time
    if (k === 'pend') { // it waits on for what was left when the copy was made (closed.js)
      const one = (p: Record<string, unknown>) => { const { left: _l, asked: _a, ...rest } = p; return rest }, p = one(v as Record<string, unknown>)
      return [k, p.parked ? { ...p, parked: one(p.parked as Record<string, unknown>) } : p]
    }
    return [k, v]
  }).sort(([x], [y]) => (x! < y! ? -1 : 1)) as [string, unknown][]
  const states = new Map(p.report.map((r: { address?: string, state: string }) => [r.address, r.state]))
  const wrong: string[] = [], late: string[] = []
  let entries = 0
  for (const q of people) {
    const x = Object.fromEntries(shown(was.get(q.email)!)), y = Object.fromEntries(shown(got.get(q.email)!))
    if ((x.pend as { mailed?: boolean })?.mailed === false) delete x.pend // no notice went: never brought back
    const diff = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !isDeepStrictEqual(x[k], y[k]))
    entries += Object.keys(x).length
    if (diff.length) (owedOf.has(q.email) ? late : wrong).push(`${q.email}: ${diff.slice(0, 4)}`)
  }
  const kinds = [...states.values()].reduce((m: Record<string, number>, s) => ({ ...m, [s as string]: (m[s as string] ?? 0) + 1 }), {})
  ok(wrong.length === 0 && entries > 500, `seed ${seed}: ${entries} entries of ${people.length} accounts are what the lost directory had stored (${wrong.slice(0, 3).join(' | ') || JSON.stringify(did)})`)
  ok(late.length <= 8, `seed ${seed}: only accounts that were changing in the last seconds differ, ${late.length} of the 8 (${late.slice(0, 3).join(' | ')})`)
  // of those: never a passkey that was not on the account just before or just after, never an account somebody deleted
  const strange: string[] = []
  for (const q of people) {
    const x = was.get(q.email)!, y = got.get(q.email)!, m = (z: Map<string, unknown>) => (z.get('head') as { members: { pub: string }[], seq: number })
    if (m(x) && !m(y) || !m(x) && x.has('rdel') && m(y) && late.every((l) => !l.startsWith(q.email + ':'))) strange.push(q.email)
    if (m(x) && m(y) && Math.abs(m(x).seq - m(y).seq) > 1) strange.push(`${q.email} ${m(x).seq} ${m(y).seq}`)
  }
  ok(strange.length === 0, `seed ${seed}: nobody lost an account or got one back, and nobody is more than one step off (${strange})`)
  ok(!kinds.LOCKED && !kinds['NOT RESTORED'], `seed ${seed}: nobody is locked: the newest copy is as new as the log (${JSON.stringify(kinds)})`)
  const z = p.log.published
  ok(isDeepStrictEqual(n.leaves().slice(0, z), leaves.slice(0, z)) && z === Number(cp.split('\n')[1]), `seed ${seed}: every published line is in its place (${z} of ${leaves.length}, ${p.log.added} put back)`)
  n.env.CLOSED = ''
  await n.pass(5 * MIN)
  let chains = 0, signins = 0, tried = 0
  for (const q of people) {
    const st = await n.store(q.email), head = st.get('head') as { members: { pub: string, quarantined: boolean }[] } | undefined
    if (!head) continue
    const links = [...st].filter(([k]) => k.startsWith('link:')).sort(([x], [y]) => (x < y ? -1 : 1)).map(([, l]) => l as Record<string, unknown>)
    if (links.every((l) => l.ripSig)) chains++
    const k = q.keys.find((c) => head.members.some((m) => m.pub === c.pub && !m.quarantined))
    if (k) { tried++; if ((await n.signin(q.email, k)).status === 200) signins++ }
  }
  ok(signins === tried && tried > 20 && chains >= tried, `seed ${seed}: everybody signs in with a passkey of theirs (${signins} of ${tried})`)
  await n.pass(300 * n.HOUR)
  const left = (await Promise.all(people.map(async (q) => ((await n.store(q.email)).get('pend') ? q.email : '')))).filter(Boolean)
  ok(left.length === 0 && n.owed().length === 0, `seed ${seed}: what was waiting took effect or ran out, and nothing is owed (${left})`)
  const again = checkRows(await readBucket(reader(vars, b.read, b.fetch), K.offline.signers), n.now).filter((r: { state: string }) => r.state === 'FAIL')
  ok(again.length === 0, `seed ${seed}: and the backup is whole again (${again.map((r: { text: string }) => r.text).join(' | ')})`)
}
const first = arg('--seed', 1)
for (let i = 0; i < arg('--runs', 2); i++) await run(first + i)
quiet(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
