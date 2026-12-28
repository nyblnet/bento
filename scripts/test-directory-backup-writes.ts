#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: when it writes its backup, and what waits for it (server/directory/src/backup.js), on the real
// worker and objects in memory (lib/directory-world.mjs) with a stand-in bucket (lib/s3-mock.mjs).
//
//   node scripts/test-directory-backup-writes.ts
//
//   W1  after every kind of change the backup holds the account exactly as it is stored; a check-in or a sign-in writes nothing
//   W2  a change that gives or takes: written before it exists; refused, it did not happen: no mail, no line, nothing kept
//   W3  what stops something, a sign-in and the due change's Cancel work while the backup is down, and are written later
//   W4  a write we gave up on, a stop at any moment: owed at once, put right, and the highest number wins
//   W5  the log: no checkpoint before its lines are in the backup
//   W7  while the write is under way nobody else gets in, and what waited is seen before the change goes on; what an app
//       key approves waits for the backup too; what must not cost a write or a wait does not
//   W6  BACKUP "off" owes everything; switched on, all of it is written; BACKUP_EPOCH; the list; the status
import { isDeepStrictEqual } from 'node:util'
// @ts-ignore: .js sources
import { openObject, openingKey, readHeader, readOpen } from '../server/directory/src/backupseal.js'
// @ts-ignore
import { BACKUP_LIMITS, NOT_SAVED } from '../server/directory/src/backup.js'
// @ts-ignore
import { parseLeaf } from '../server/directory/src/rosterlog.js'
// @ts-ignore
import { PUT_TIMEOUT_MS } from '../server/directory/src/backupstore.js'
// @ts-ignore
import { mintBackupKeys, nextSigner, reader } from '../server/directory/backup.mjs'
// @ts-ignore
import { checkRows, readBucket } from '../server/directory/restore.mjs'
// @ts-ignore
import { AppKey, directoryWorld, Passkey } from './lib/directory-world.mjs'
// @ts-ignore
import { s3Mock } from './lib/s3-mock.mjs'

let pass = 0, fail = 0
const ok = (c: unknown, m: string) => { if (c) pass++; else fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`) }
const quiet = console.log, noise: string[] = []
console.log = (...a: unknown[]) => { const s = a.join(' '); if (/^(ok  |FAIL|\n)/.test(s)) quiet(s); else noise.push(s) } // the directory's own lines

const K = await mintBackupKeys(), PUB = K.offline.signers[0].pub, priv = await openingKey(K.offline.open)
type W = Awaited<ReturnType<typeof directoryWorld>>
type Bucket = ReturnType<typeof s3Mock>
const varsFor = (b: Bucket) => ({ BACKUP: 'on', BACKUP_ENDPOINT: 'https://s3.example.eu', BACKUP_REGION: b.region, BACKUP_BUCKET: b.bucket, BACKUP_ACCESS_KEY_ID: b.write.keyId, BACKUP_SECRET_ACCESS_KEY: b.write.secret, BACKUP_KEY: K.vars.BACKUP_KEY, ...K.online })
async function start(vars: Record<string, string> = {}) {
  const b = s3Mock(), w = await directoryWorld({ vars: { ...varsFor(b), ...vars }, bucket: b })
  return { b, w }
}
type Opened = { name: string, n: number, at: number, value: { kind: string, key?: string, state?: Record<string, unknown>, from?: number, to?: number, leaves?: string[], note?: string, objects?: [string, number][] }, arrived: number }
/** Every version in the bucket, opened with the offline key. */
const all = async (b: Bucket): Promise<Opened[]> => (await Promise.all([...b.objects].flatMap(([k, vs]) => vs.map(async (v: { bytes: Uint8Array }, i: number) => ({ ...await openObject(v.bytes, PUB, k.slice(3), priv), arrived: i }))))) as Opened[]
/** The newest version of an account: the highest number. */
const account = async (b: Bucket, w: W, email: string) => { const key = await w.key(email); return (await all(b)).filter((o) => o.value.key === key).sort((x, y) => y.n - x.n)[0] }
const stored = async (w: W, email: string) => Object.fromEntries([...await w.store(email)].filter(([k]) => !NOT_SAVED.test(k)))
const same = async (b: Bucket, w: W, email: string) => { const a = await account(b, w, email); return !!a && isDeepStrictEqual(a.value.state, await stored(w, email)) }
const MIN = 60_000
const down = (b: Bucket, how: 'down' | 'refused' = 'down') => { b.fault = (async () => new Response(how === 'down' ? '' : '<Error><Code>AccessDenied</Code></Error>', { status: how === 'down' ? 503 : 403 })) as never }

// --- W1 ---
{
  const { b, w } = await start(), e = 'alice@example.com', a = await Passkey.make(), c = await Passkey.make(), d = await Passkey.make()
  let wrote = 0
  const step = async (what: string, r: { status: number, text: string }, want: number, waited: number) => {
    const during = b.requests.length - wrote
    await w.pass(2 * MIN)
    ok(r.status === want && during === waited && await same(b, w, e) && w.owed().length === 0, `W1 ${what}: ${waited} write(s) to wait for; two minutes later the backup is exactly what is stored, and nothing is owed (${r.status}, ${during}${r.status === want ? '' : ', ' + r.text})`)
    wrote = b.requests.length
  }
  await step('setup', await w.setup(e, a), 200, 1)
  const bytes = [...b.objects.values()].flat().map((v: { bytes: Uint8Array }) => Buffer.from(v.bytes).toString('latin1')).join('\n')
  ok(!bytes.includes('alice') && !bytes.includes(await w.key(e)) && [...b.objects.keys()].every((k: string) => /^v1\/[A-Za-z0-9_-]{43}$/.test(k)), 'W1 the bucket shows neither the address nor its storage name')
  await step('asking to add a passkey', await w.change(e, a, { add: c }), 202, 1)
  ok((await account(b, w, e)).value.state!.pend && (await w.head(e)).j.pending, 'W1 a waiting change is in it, with its time')
  await w.pass(73 * w.HOUR); wrote = b.requests.length
  ok((await w.head(e)).head.members.length === 2 && await same(b, w, e), 'W1 taken effect: the same')
  await step('the same, stopped by the asking passkey\'s removal', await w.change(e, c, { add: d }).then(() => { wrote++; return w.void(e, 'remove') }), 200, 0)
  await step('the suspended passkey put back', await w.void(e, 'undo'), 200, 0)
  await step('a reset asked for', await w.reset(e, d), 202, 1)
  await step('the reset stopped', await w.void(e, 'cancel'), 200, 0)
  await w.pass(73 * w.HOUR); wrote = b.requests.length
  await step('a passkey removing itself', await w.change(e, c, { remove: c.pub }), 200, 1)
  const quietly = b.requests.length
  const s = await w.signin(e, a)
  await w.pass(2 * MIN)
  ok(s.status === 200 && b.requests.length === quietly && w.owed().length === 0, 'W1 a sign-in writes nothing')
  await step('asking to delete the account', await w.remove(e, a), 202, 1)
  await w.pass(73 * w.HOUR)
  const gone = await account(b, w, e)
  ok(gone.value.state!.rdel && !gone.value.state!.head && !JSON.stringify(gone.value.state).includes('ros.') && await same(b, w, e), `W1 deleted: the deletion record stands in its place (${Object.keys(gone.value.state!)})`)
  const before = (await account(b, w, e)).n
  await w.pass(26 * w.HOUR)
  const later = await account(b, w, e), n = later.n
  await w.pass(100 * w.HOUR)
  ok(n > before && later.value.state!.rdel && (await account(b, w, e)).n === n, 'W1 a day later the record is written once more, and then no more')
  b.expire(w.now + 31 * 24 * w.HOUR)
  const left = (await all(b)).filter((o) => o.value.kind === 'account')
  ok(left.length === 1 && left[0].value.state!.rdel, 'W1 30 days on, the provider has nothing of the account but that record')
  const known = () => JSON.stringify([...w.objects.BACKUPS.get('backup').store]), id = await w.id(e)
  ok(known().includes(id) && !known().includes(await w.key(e)), 'W1 the list of accounts holds the platform\'s id, not the hash of the address')
  await w.pass(32 * 24 * w.HOUR)
  ok(!known().includes(id) && known().includes(left[0].name), 'W1 once the last version has run out, a deleted account is struck from it; the object\'s name stays')
  const f2 = 'again@example.com', p2 = await Passkey.make()
  await w.setup(f2, p2); await w.pass(2 * MIN); await w.remove(f2, p2); await w.pass(99 * w.HOUR); await w.setup(f2, p2); await w.pass(33 * 24 * w.HOUR)
  ok(known().includes(await w.id(f2)) && await same(b, w, f2), 'W1 one that was set up again meanwhile is not')
  const seen = (await all(b)).filter((o) => o.value.state).flatMap((o) => Object.keys(o.value.state!))
  ok(!seen.some((k) => NOT_SAVED.test(k)), 'W1 no challenge, unused link or hold is ever in it')
}

// --- W2 ---
{
  const kinds: [string, (w: W, e: string, a: Passkey, c: Passkey) => Promise<{ status: number, j: Record<string, unknown> }>, boolean][] = [
    ['setup', (w, _e, _a, c) => w.setup('new@example.com', c), false],
    ['asking to add', (w, e, a, c) => w.change(e, a, { add: c }), true],
    ['asking to remove', (w, e, a, c) => w.change(e, a, { remove: c.pub }), true],
    ['removing itself', (w, e, _a, c) => w.change(e, c, { remove: c.pub }), true],
    ['asking for a reset', async (w, e) => w.reset(e, await Passkey.make()), true],
    ['asking for a deletion', (w, e, a) => w.remove(e, a), true],
  ]
  for (const how of ['down', 'refused'] as const) for (const [what, f, has] of kinds) {
    const { b, w } = await start(), e = 'bob@example.com', a = await Passkey.make(), c = await Passkey.make()
    await w.setup(e, a)
    if (!what.includes('add')) { await w.change(e, a, { add: c }); await w.pass(73 * w.HOUR) }
    await w.pass(2 * MIN)
    const who = has ? e : 'new@example.com'
    const plain = (o: Record<string, unknown>) => JSON.stringify(o, (k, v) => (k === 'signCount' ? undefined : v))
    const was = plain(await stored(w, who)), leaves = w.leaves().length, mails = w.mails.length, puts = b.requests.length
    down(b, how)
    const links = (m: { kind: string }) => m.kind === 'setup' || m.kind === 'reset' && /link/i.test(JSON.stringify(m))
    const r = await f(w, e, a, c)
    const told = w.mails.slice(mails).filter((m: { subject: string }) => !/^(Set up|Reset|Finish)/i.test(m.subject) && !links(m as never))
    ok(r.status === 503 && r.j.error === 'backup' && b.requests.length === puts + 1, `W2 ${what}, the provider ${how}: 503 "backup" after one try (${r.status} ${r.j.error})`)
    ok(plain(await stored(w, who)) === was && w.leaves().length === leaves && told.length === 0, `W2 ... nothing is stored, no line is in the log, no mail says it happened (${told.map((m: { subject: string }) => m.subject)})`)
    ok(w.owed().includes(await w.id(who)), 'W2 ... and the account is owed')
    b.fault = null
    await w.pass(2 * MIN)
    ok(w.owed().length === 0 && await same(b, w, who), 'W2 ... the backup back, it holds what is really stored')
    const again = what === 'setup' ? await w.api('POST', '/v1/roster/setup/start', { email: who }) && null : await f(w, e, a, c)
    if (again) ok(again.status < 300, `W2 ... and the same request then works (${again.status} ${again.j.error ?? ''})`)
  }
}

// --- W3 ---
{
  const { b, w } = await start(), e = 'carol@example.com', a = await Passkey.make(), c = await Passkey.make(), d = await Passkey.make()
  await w.pass(7 * MIN) // not on the hour
  await w.setup(e, a); await w.change(e, a, { add: c })
  await w.pass(70 * w.HOUR)
  down(b)
  await w.pass(4 * w.HOUR)
  let h = await w.head(e)
  ok(h.head.members.length === 1 && h.j.pending, 'W3 a change that is due waits on while the backup is down')
  const tries = b.requests.length
  await w.signin(e, a); await w.signin(e, a); await w.head(e)
  const s = await w.signin(e, a)
  ok(s.status === 200 && s.j.passkeys.length === 1 && b.requests.length === tries, 'W3 signing in goes on, and does not wait for the backup each time')
  const st = await w.api('GET', '/v1/backup/status')
  ok(st.j.backup === 'on' && w.now - st.j.owedSince > 1.5 * w.HOUR && st.j.failedAt, 'W3 the status says since when something is owed')
  ok([st.j.owedSince, st.j.failedAt].every((t) => t % w.HOUR === 0), 'W3 ... to the hour, never the moment somebody changed something')
  const x = await w.void(e, 'cancel')
  ok(x.status === 200 && !(await w.head(e)).j.pending, 'W3 and the change can still be cancelled')
  b.fault = null
  await w.pass(2 * MIN)
  ok(await same(b, w, e) && w.owed().length === 0 && !(await account(b, w, e)).value.state!.pend, 'W3 the backup back: the account without that change')

  await w.pass(73 * w.HOUR); await w.change(e, a, { add: c })
  await w.pass(71 * w.HOUR); down(b); await w.pass(3 * w.HOUR); b.fault = null; await w.pass(2 * MIN)
  h = await w.head(e)
  ok(h.head.members.length === 2 && await same(b, w, e), 'W3 a due change that was not stopped takes effect once the backup is back')

  for (const [what, ask, stop] of [
    ['Cancel, and remove the passkey that asked', () => w.change(e, c, { add: d }), () => w.void(e, 'remove')],
    ['putting it back', null, () => w.void(e, 'undo')],
    ['stopping a reset by its link', () => w.reset(e, d), () => w.void(e, 'cancel')],
    ['stopping a deletion', () => w.remove(e, a), () => w.void(e, 'cancel')],
  ] as const) {
    if (ask) { await w.pass(73 * w.HOUR); const q = await ask(); if (q.status !== 202) ok(false, `W3 rig: ${what}: ${q.status} ${q.text}`) }
    down(b)
    const r = await stop(), left = b.requests.length
    ok(r.status === 200, `W3 ${what} works while the backup is down (${r.status} ${r.text.slice(0, 60)})`)
    w.down.add('BACKUPS')
    b.fault = null; w.down.delete('BACKUPS')
    await w.pass(2 * MIN)
    ok(left >= 0 && await same(b, w, e) && w.owed().length === 0, 'W3 ... and is in the backup two minutes after it is back')
  }
  // the owed list itself does not answer
  await w.pass(73 * w.HOUR); await w.change(e, a, { add: d }); await w.pass(2 * MIN)
  w.down.add('BACKUPS')
  const cx = await w.void(e, 'cancel'), ask = await w.change(e, c, { add: d })
  ok(cx.status === 200 && ask.status === 503 && ask.j.error === 'backup', 'W3 the owed list down: a cancel works, a new change is refused')
  w.down.delete('BACKUPS')
  await w.pass(3 * MIN)
  ok(await same(b, w, e) && w.owed().length === 0, 'W3 ... and the account itself remembers that it is owed')
  // one press asks an owed list that does not answer once, not at every step (each would wait 3 seconds)
  await w.pass(73 * w.HOUR); await w.change(e, c, { add: d }); await w.pass(2 * MIN)
  let asked = 0
  const list = w.env.BACKUPS, get = list.get.bind(list)
  list.get = (n: string) => ({ fetch: async (u: string, i: RequestInit) => { if (String(i?.body).includes('"owe"')) { asked++; throw new TypeError('no answer (rig)') } return get(n).fetch(u, i) } })
  const rm = await w.void(e, 'remove')
  list.get = get
  ok(rm.status === 200 && asked === 1, `W3 ... "Cancel, and remove" works, and asks it once (${asked})`)
}

// --- W4 ---
{
  const { b, w } = await start(), e = 'dave@example.com', a = await Passkey.make(), c = await Passkey.make(), key = await w.key(e)
  await w.setup(e, a); await w.pass(2 * MIN)
  // the write leaves, no answer comes in time, and it arrives after the ones that follow it
  let late: (() => void) | null = null
  const real = setTimeout
  b.fault = ((r: { path: string, body: Uint8Array }) => { late = () => b.store(r.path, r.body); b.fault = null; return new Promise(() => {}) }) as never
  globalThis.setTimeout = ((f: () => void, ms: number) => real(f, ms > 1000 ? 20 : ms)) as never // the 5 seconds, sooner
  const r = await w.change(e, a, { add: c })
  globalThis.setTimeout = real
  ok(r.status === 503 && r.j.error === 'backup' && !(await w.head(e)).j.pending && w.owed().join() === await w.id(e), 'W4 no answer from the provider in time: refused, nothing waits, and the account is owed at once')
  await w.pass(2 * MIN)
  const right = await account(b, w, e)
  late!()
  const newest = [...b.objects.get(`v1/${right.name}`)].at(-1)
  const arrived = await openObject(newest.bytes, PUB, right.name, priv) as Opened
  const top = await account(b, w, e)
  ok(arrived.value.state!.pend && arrived.n < right.n && top.n === right.n && !top.value.state!.pend, `W4 the late write arrives last, with the change that was refused; the higher number is the account as it is (${arrived.n} < ${right.n})`)
  await w.pass(25 * w.HOUR)
  const settled = await openObject([...b.objects.get(`v1/${right.name}`)].at(-1).bytes, PUB, right.name, priv) as Opened
  ok(settled.n > right.n && !settled.value.state!.pend && await same(b, w, e), 'W4 a day later it is written once more, so what the provider keeps for good is the right one')
  const n = settled.n; await w.pass(60 * w.HOUR)
  ok((await account(b, w, e)).n === n, 'W4 ... and only once')

  // the object stops right after the provider has it
  for (const [what, act] of [['a request', () => w.change(e, a, { add: c })], ['a change taking effect', null]] as const) {
    if (!act) { await w.pass(w.HOUR); const q = await w.change(e, a, { add: c }); if (q.status !== 202) ok(false, `W4 rig: ${q.text}`); await w.pass(71 * w.HOUR) }
    const members = (await w.head(e)).head.members.length, leaves = w.leaves().length
    b.fault = ((r: { path: string, body: Uint8Array }) => { b.fault = null; b.store(r.path, r.body); w.stop('ROSTER', key); return new Response(null, { status: 200 }) }) as never
    if (act) { const x = await act().then((r) => r.status, () => 500); ok(x >= 500, `W4 the object stops after the write and before storing, ${what}: the person is told it failed (${x})`) } else {
      w.now += 2 * w.HOUR
      await w.objects.ROSTER.get(key).fire().catch(() => {})
      ok((await stored(w, e)).pend && w.leaves().length === leaves, `W4 the same, ${what}: it still waits, and no line is in the log`)
    }
    const ahead = await account(b, w, e)
    ok(w.owed().includes(await w.id(e)) && (act ? (ahead.value.state!.pend as { mailed: boolean }).mailed === false : !isDeepStrictEqual(ahead.value.state, await stored(w, e))), `W4 ... the account is owed, and ${act ? 'the copy says that no notice went, so nobody would bring that change back' : 'the backup is ahead'}`)
    if (act) { await w.pass(2 * MIN); ok(await same(b, w, e) && !(await w.head(e)).j.pending && (await w.head(e)).head.members.length === members, 'W4 ... two minutes later it holds what is really stored') } else {
      await w.head(e); await w.pass(2 * MIN)
      ok((await w.head(e)).head.members.length === members + 1 && await same(b, w, e), 'W4 ... the change takes effect at the next chance, once, and the backup holds it')
    }
  }

  // two changes at once, on one account and on two
  const f = 'erin@example.com', x = await Passkey.make(), y = await Passkey.make(), z = await Passkey.make()
  await w.setup(f, x)
  const rs = await Promise.all([w.change(f, x, { add: y }), w.change(f, x, { add: z }), w.change(e, a, { remove: c.pub })])
  await w.pass(2 * MIN)
  ok(rs.slice(0, 2).map((r) => r.status).sort().join() === '202,409' && rs[2].status === 202 && await same(b, w, f) && await same(b, w, e), `W4 two changes at once: one waits, the other is refused, and the backup agrees (${rs.map((r) => r.status)})`)
  const ns = (await all(b)).filter((o) => o.value.kind === 'account')
  ok(new Set(ns.map((o) => `${o.name} ${o.n}`)).size === ns.length, 'W4 no number was used twice')
}

// --- W4b: the signing key is changed, then an account is deleted ---
{
  const { b, w } = await start(), e = 'gina@example.com', a = await Passkey.make(), s = 'stays@example.com'
  await w.setup(e, a); await w.setup(s, await Passkey.make()); await w.pass(2 * MIN)
  const next = await nextSigner(K.offline, w.now + 86_400_000), pubs = next.offline.signers.map((x: { pub: string }) => x.pub)
  await w.pass(3 * w.HOUR); await w.setup('more@example.com', await Passkey.make()); await w.pass(3 * w.HOUR)
  const runs = (await all(b)).filter((o) => o.value.kind === 'log')
  Object.assign(w.env, next.online, { BACKUP_EPOCH: '2' })
  await w.api('GET', '/v1/backup/status'); await w.pass(3 * MIN)
  const by = async () => Promise.all([...b.objects].map(async ([k, v]) => (await readHeader(v.at(-1).bytes, pubs, k.slice(3))).by))
  ok((await by()).every((x) => x === pubs[1]), `W4 the signing key changed, and a new epoch: every current object is signed by the new one, under the same names, the log's older runs and the list too (${b.objects.size}, ${new Set(runs.map((o) => o.name)).size} runs)`)
  await w.remove(e, a); await w.pass(99 * w.HOUR); await w.pass(31 * 24 * w.HOUR); b.expire(w.now)
  const now = await Promise.all([...b.objects].flatMap(([k, vs]) => vs.map((v: { bytes: Uint8Array }) => openObject(v.bytes, pubs, k.slice(3), priv) as Promise<Opened>)))
  const key = await w.key(e), hers = now.filter((o) => o.value.key === key)
  ok(hers.length > 0 && hers.every((o) => o.value.state!.rdel && !o.value.state!.head) && !now.some((o) => o.value.key !== key && JSON.stringify(o.value).includes(Buffer.from(e).toString('base64url'))), 'W4 an account deleted after that: once the versions have run out, the bucket has nothing of it but the record')
}

// --- W5 ---
{
  const { b, w } = await start(), people = ['f1', 'f2', 'f3'].map((x) => `${x}@example.com`)
  const covered = async () => { const runs = (await all(b)).filter((o) => o.value.kind === 'log'); const have = new Map(runs.flatMap((o) => o.value.leaves!.map((l, i) => [o.value.from! + i, l] as [number, string]))); let n = 0; while (have.has(n)) n++; return { n, right: [...have].every(([i, l]) => w.leaves()[i] === l) } }
  const published = async () => Number((await w.api('GET', '/v1/log/checkpoint')).text.split('\n')[1])
  await w.setup(people[0], await Passkey.make()); await w.pass(61 * MIN)
  let c = await covered()
  ok(c.n >= await published() && c.right && await published() === w.leaves().length, `W5 every line below the published size is in the backup (${c.n}, ${await published()})`)
  await w.pass(2 * w.HOUR)
  const size = await published()
  // the bucket refuses the log's writes only: accounts still go
  const logNames = new Set((await all(b)).filter((o) => ['log', 'checkpoint'].includes(o.value.kind)).map((o) => `v1/${o.name}`))
  let blocked = 0
  b.fault = (async (r: { path: string, body: Uint8Array }) => { const o = await openObject(r.body, PUB, r.path.slice(3), priv) as Opened; if (o.value.kind !== 'account') { blocked++; return new Response('', { status: 503 }) } }) as never
  await w.setup(people[1], await Passkey.make()); await w.pass(3 * w.HOUR)
  ok(w.leaves().length > size && await published() === size && blocked > 10, `W5 the log's lines cannot be written: they are taken, but nothing new is published, and it is tried again (${blocked} tries)`)
  b.fault = null
  await w.pass(3 * MIN)
  c = await covered()
  ok(await published() === w.leaves().length && c.n >= await published() && c.right && logNames.size > 0, 'W5 the backup back: published, with every line in it')
  await w.pass(2 * MIN)
  const note = (await all(b)).filter((o) => o.value.kind === 'checkpoint').sort((x, y) => y.n - x.n)[0]
  ok(note.value.note === (await w.api('GET', '/v1/log/checkpoint')).text || Number(note.value.note!.split('\n')[1]) === await published(), 'W5 the newest checkpoint is in it too')
  const quietly = b.requests.length
  await w.pass(5 * w.HOUR)
  ok(b.requests.length - quietly <= 2, `W5 an idle log writes nothing (${b.requests.length - quietly})`)
}

// --- W6 ---
{
  const { b, w } = await start({ BACKUP: 'off' })
  const ten = Array.from({ length: 10 }, (_, i) => `t${i}@example.com`)
  for (const e of ten) { const r = await w.setup(e, await Passkey.make()); if (r.status !== 200) ok(false, `W6 rig: ${r.status}`) }
  await w.pass(5 * w.HOUR)
  const off = await w.api('GET', '/v1/backup/status')
  ok(b.requests.length === 0 && off.j.backup === 'off' && off.j.owedSince && w.owed().length >= 10, 'W6 off: nothing is written, and ten accounts are owed')
  ok(!/10|t0/.test(JSON.stringify({ ...off.j, owedSince: 0, listed: 0, written: 0 })) && !('failed' in off.j), `W6 the public status gives no count (${off.text})`)
  // the status: one read of the object every change waits for, whatever is owed, and none for a minute after it
  const bk = w.objects.BACKUPS.get('backup'), ask = async (n: number) => { const r = bk.reads; for (let i = 0; i < n; i++) await w.api('GET', '/v1/backup/status'); return bk.reads - r }
  await w.pass(2 * MIN)
  const reads = [await ask(1), await ask(50)]
  await w.pass(2 * MIN); reads.push(await ask(3))
  ok(reads.join() === '1,0,1', `W6 the public status costs one read with ten accounts owed, and none for a minute after (${reads})`)
  ok([off.j.written, off.j.listed, off.j.failedAt, off.j.owedSince].every((t) => t === null || t % 3_600_000 === 0), 'W6 it gives strangers no exact time')
  await w.pass(2 * MIN)
  w.env.BACKUP = 'on'
  const on = await w.api('GET', '/v1/backup/status')
  ok(on.j.backup === 'on' && on.j.all === false && on.j.owedSince, 'W6 switched on: not content yet')
  await w.pass(2 * MIN)
  const got = await Promise.all(ten.map((e) => same(b, w, e)))
  await w.setup('eleven@example.com', await Passkey.make())
  const busy = await w.api('GET', '/v1/backup/status')
  ok(busy.j.owedSince === null && busy.j.written % 3_600_000 === 0, 'W6 an account changed this moment does not show in it')
  await w.pass(2 * MIN)
  const done = await w.api('GET', '/v1/backup/status')
  ok(got.every(Boolean) && done.j.all && done.j.owedSince === null && done.j.written, `W6 two minutes later all ten are in the backup as they are stored, and nothing is owed (${got.filter(Boolean).length})`)
  const kinds = (await all(b)).map((o) => o.value.kind)
  ok(kinds.includes('log') && kinds.includes('incidents') && kinds.includes('list'), 'W6 the log and the incident records too, though no change asked for them')
  const listed = [...b.objects].map(([k, v]) => [k.slice(3), v.at(-1).bytes] as [string, Uint8Array])
  let open: Opened['value'] | null = null
  for (const [name, bytes] of listed) { const h = await readHeader(bytes, PUB, name); if (h.open) open = readOpen(bytes, h) }
  const real = (await all(b)).filter((o) => o.value.kind !== 'list')
  await w.pass(25 * w.HOUR)
  for (const [k, v] of b.objects) { const h = await readHeader(v.at(-1).bytes, PUB, k.slice(3)); if (h.open) open = readOpen(v.at(-1).bytes, h) }
  ok(open && ['objects', 'part', 'parts', 'kind'].every((k) => k in open!) && new Set(real.map((o) => o.name)).size === open.objects!.length, `W6 the daily list names every object and its number, and is read without the offline key (${open?.objects?.length})`)
  const before = new Map(await Promise.all(ten.map(async (e) => [e, (await account(b, w, e)).n] as [string, number])))
  for (const k of [...b.objects.keys()]) b.store(k, new TextEncoder().encode('rubbish')) // the writing key in wrong hands
  w.env.BACKUP_EPOCH = '2'
  await w.api('GET', '/v1/backup/status'); await w.pass(3 * MIN)
  const last = await Promise.all([...b.objects].map(async ([k, v]) => { try { await readHeader(v.at(-1).bytes, PUB, k.slice(3)); return true } catch { return false } }))
  const fresh = (await Promise.all(ten.map(async (e) => { const name = [...b.objects.keys()].length && (await w.objects.BACKUPS.get('backup').store); const key = await w.id(e); const n = [...name].find(([k, v]: [string, { key?: string }]) => k.startsWith('w:') && v.key === key)![1].n; return n > before.get(e)! })))
  ok(fresh.every(Boolean) && last.filter(Boolean).length >= 11, `W6 a new BACKUP_EPOCH has everything written again, over whatever is there (${last.filter(Boolean).length} of ${last.length})`)
  w.env.BACKUP = 'yes'
  const bad = await w.setup('x@example.com', await Passkey.make()), st = await w.api('GET', '/v1/backup/status')
  ok(bad.status === 503 && st.j.backup === 'not set', 'W6 a misspelled BACKUP is not "off": changes are refused')
}

// --- W7 ---
{
  const { b, w } = await start(), e = 'heidi@example.com', a = await Passkey.make(), c = await Passkey.make(), d = await Passkey.make(), key = await w.key(e)
  /** `other` arrives while the next write is under way; was it answered before the write was? */
  const during = (other: () => Promise<unknown>) => {
    const x = { early: false, other: null as Promise<unknown> | null }
    b.fault = (async () => { b.fault = null; let done = false; x.other = other().then((r) => { done = true; return r }); await new Promise((r) => setTimeout(r, 60)); x.early = done; return null }) as never
    return x
  }
  const lines = () => w.leaves().filter((l: string) => parseLeaf(l)?.T === 'r').length
  // two setups with one link
  await w.api('POST', '/v1/roster/setup/start', { email: e })
  const token = w.lastTo(e).body.match(/https?:\/\/\S+/)[0]
  const { parseSetupLink } = await import('../server/directory/src/links.js' as string), { b64uDec } = await import('../kernel/src/statements.ts')
  const setup = async (p: Passkey) => { const ch = (await w.api('POST', '/v1/roster/challenge', { email: e })).j.challenge; return { email: e, token: parseSetupLink(token).token, dirNonce: ch, reg: await p.register(b64uDec(ch)!) } }
  const [s1, s2] = [await setup(a), await setup(c)]
  let x = during(() => w.api('POST', '/v1/roster/setup', s2))
  const r1 = await w.api('POST', '/v1/roster/setup', s1), r2 = await x.other as { status: number }
  ok(!x.early && [r1.status, r2.status].sort().join() === '200,409' && lines() === 1, `W7 a second setup while the first is written: it waits, and one of them is refused (${r1.status}, ${r2.status}; ${lines()} line)`)
  const mine = (await w.head(e)).head.members[0].pub === a.pub ? a : c, more = mine === a ? c : a
  // a change taking effect, and the same account asked for something meanwhile
  await w.change(e, mine, { add: more }); await w.pass(71.5 * w.HOUR)
  const before = lines()
  w.now += w.HOUR
  x = during(() => w.void(e, 'cancel'))
  await w.objects.ROSTER.get(key).fire(); const late = await x.other as { status: number }
  ok(!x.early && late.status === 409 && lines() === before + 1 && (await w.head(e)).head.members.length === 2, `W7 a cancel while a due change is written: it waits, comes too late and says so, and the change took effect once (${late.status}, ${lines() - before})`)
  // two passkeys remove themselves in the same moment
  await w.change(e, mine, { add: d }); await w.pass(73 * w.HOUR)
  const api = w.api, made: unknown[] = []
  w.api = async (m: string, path: string, body?: unknown, o?: string) => (path === '/v1/roster/request' ? (made.push(body), { status: 0, j: {}, text: '' }) : api(m, path, body, o))
  await w.change(e, d, { remove: d.pub }); w.api = api // made over the same head
  x = during(() => w.api('POST', '/v1/roster/request', made[0]))
  const m1 = await w.change(e, more, { remove: more.pub }), m2 = await x.other as { status: number }
  await w.pass(2 * MIN)
  ok(!x.early && [m1.status, m2.status].sort().join() === '200,409' && (await w.head(e)).head.members.length === 2 && await same(b, w, e), `W7 two passkeys removing themselves at once: one goes, the other is told to ask again (${m1.status}, ${m2.status})`)

  // an app key's word needs no 72 hours, and waits for the backup all the same
  const f = 'ivan@example.com', p = await Passkey.make(), k = await AppKey.make(), q = await Passkey.make()
  await w.setup(f, p); const add = await w.change(f, p, { add: k as never }); await w.pass(146 * w.HOUR)
  down(b)
  const was = w.leaves().length, no = await w.change(f, k as never, { add: q })
  ok(add.status === 202 && no.status === 503 && no.j.error === 'backup' && (await w.head(f)).head.members.length === 2 && w.leaves().length === was, `W7 approved by an app key, the backup down: refused, nothing changed (${add.status}, ${no.status} ${no.j.error})`)
  b.fault = null
  const yes = await w.change(f, k as never, { add: q })
  ok(yes.status === 200 && (await w.head(f)).head.members.length === 3, `W7 ... and asked again at once it works: the refused one holds nothing up (${yes.status} ${yes.j.error ?? ''})`)
  await w.pass(2 * MIN)

  // renewals are not worth a write
  const br = await w.browser(f, p); await w.pass(2 * MIN)
  const puts = b.requests.length, ci = await br.checkin(); await w.pass(2 * MIN)
  ok(br.enrolled.status === 200 && ci.status === 200 && b.requests.length === puts, 'W7 a browser renewing its sign-in writes nothing')
  // the object stops between its first store and the end: its alarm comes for the challenge it spent, and notes it
  {
    const h = 'mona@example.com', hp = await Passkey.make(), hk = await w.key(h); await w.setup(h, hp); await w.pass(2 * w.HOUR)
    const ix = w.env.OBINDEX, get = ix.get.bind(ix)
    let hit = 0
    ix.get = (n: string) => { const o = get(n); return { fetch: async (u: string, i: RequestInit) => { if (n.startsWith('ob:') && !hit++) { w.stop('ROSTER', hk); throw new TypeError('gone (rig)') } return o.fetch(u, i) } } }
    await w.browser(h, hp).catch(() => null)
    ix.get = get
    const day = [...await w.store(h)].some(([k]) => (k as string).startsWith('obday:'))
    await w.pass(26 * w.HOUR)
    ok(hit > 0 && day && await same(b, w, h) && w.owed().length === 0, 'W7 the object stops after its first store: with nobody coming back, it is in the backup all the same')
  }
  // a stop's link is owed before the log has its line
  await w.change(f, p, { remove: q.pub }); await w.void(f, 'remove'); await w.pass(2 * MIN)
  const log = w.env.ROSTER_LOG, get = log.get.bind(log), id = await w.id(f), seen: boolean[] = [], owed = w.objects.BACKUPS.get('backup').store
  log.get = (n: string) => { const o = get(n); return { fetch: async (u: string, i: RequestInit) => { if (String(i?.body).includes('"append"')) { seen.push(owed.has(`o:${id}`)); owed.delete(`o:${id}`) } return o.fetch(u, i) } } }
  const un = await w.void(f, 'undo')
  log.get = get
  ok(un.status === 200 && seen.length === 2 && seen.every(Boolean), `W7 putting a passkey back: owed before each of its two lines (${seen})`)
  await w.pass(2 * MIN)
  // the incident records go every day, whether or not anything changed
  const inc = async () => (await all(b)).filter((o) => o.value.kind === 'incidents').length, i0 = await inc()
  await w.pass(10 * 24 * w.HOUR)
  const got = await inc() - i0
  ok(got >= 9 && got <= 11, `W7 the incident records are written every day (${got} in ten)`)
  // closed: nobody writes, the log neither
  await w.setup('nina@example.com', await Passkey.make()) // the log has a line to publish
  w.env.CLOSED = 'pause-2027'; await w.pass(MIN)
  const at = b.requests.length, cp = JSON.stringify([...w.logStore()].filter(([k]: [string]) => !/^leaf:/.test(k)))
  await w.pass(5 * w.HOUR)
  ok(b.requests.length === at && JSON.stringify([...w.logStore()].filter(([k]: [string]) => !/^leaf:/.test(k))) === cp, 'W7 closed: nothing is written to the backup, and the log signs nothing')
  w.env.CLOSED = ''
  ok(BACKUP_LIMITS.OWE_TIMEOUT_MS === 3_000 && PUT_TIMEOUT_MS === 5_000, 'W7 what runs with an account\'s gate closed ends after 3 and 5 seconds: the platform ends an object whose gate stays closed for some 30')
}

// --- W8: another place, and another offline key ---
{
  const { b, w } = await start(), gone = 'judy@example.com', stays = 'karl@example.com', soon = 'lena@example.com', p = await Passkey.make()
  for (const e of [gone, stays, soon]) await w.setup(e, p)
  await w.remove(gone, p); await w.pass(40 * 24 * w.HOUR); await w.remove(soon, p); await w.pass(4 * 24 * w.HOUR)
  const whole = async (x: Bucket) => checkRows(await readBucket(reader(varsFor(x), x.read, x.fetch), [{ pub: PUB, last: null }]), w.now).filter((r: { state: string }) => r.state === 'FAIL').map((r: { text: string }) => r.text).join(' | ')
  const list = () => [...w.objects.BACKUPS.get('backup').store].filter(([k]) => k.startsWith('w:')).map(([k, v]) => [k.slice(2), v] as [string, { gone?: boolean, key?: string }])
  ok(await whole(b) === '' && list().some(([, v]) => v.gone && !v.key) && list().some(([, v]) => v.gone && v.key), 'W8 rig: one account deleted long ago and struck, one a few days ago')
  b.objects.clear(); w.env.BACKUP_EPOCH = '2'
  await w.api('GET', '/v1/backup/status'); await w.pass(3 * MIN)
  ok((await w.api('GET', '/v1/backup/status')).j.all && await whole(b) === '' && await same(b, w, soon) && await same(b, w, stays), `W8 the bucket emptied, a new epoch: check finds it whole, the one struck long ago is no longer expected (${await whole(b)})`)
  await w.pass(2 * MIN) // the public status is kept for a minute
  const b2 = s3Mock({ bucket: 'other-bucket' }), names = (await mintBackupKeys()).online.BACKUP_NAME_KEY
  w.env.BACKUP_FETCH = b2.fetch
  Object.assign(w.env, { BACKUP_BUCKET: b2.bucket, BACKUP_NAME_KEY: names, BACKUP_EPOCH: '3' })
  await w.api('GET', '/v1/backup/status'); await w.pass(3 * MIN)
  ok(await whole(b2) === '' && list().every(([n]) => b2.objects.has(`v1/${n}`)) && await same(b2, w, stays), `W8 another bucket with another names' key: the list holds the new names only, and check finds it whole (${await whole(b2)})`)
  await w.pass(32 * 24 * w.HOUR)
  ok(!list().some(([, v]) => v.gone && v.key) && list().some(([, v]) => v.gone), 'W8 ... and an account deleted before the move is still struck in its time')
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
