#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: a restore of its backup into an empty directory, and `check` (server/directory/restore.mjs,
// backup.mjs, src/restore.js), on the real worker in memory with a stand-in bucket. Test keys only.
//
//   node scripts/test-directory-restore.ts
//
//   R1  everything comes back: accounts, passkeys, waiting changes with their times and links, incidents, deletion records;
//       people sign in; the log goes on where it stood
//   R2  an older day: whoever changed something since is LOCKED until a mailed reset; the deleted stay deleted
//   R3  changes that never happened, or stopped half way, lock nobody
//   R4  STOP: a log that is not the published one
//   R5  the way in: closed, signed, for one restore and one object, into an empty directory only
//   R6  check: what is missing, broken, old, late or not the directory's
//   R7  the numbers go on above the highest
//   R10 what the log's last checkpoint does not know yet: a passkey removed or a change stopped minutes before the loss
//       is not brought back by an older day; an account set up after that day has its newest state
//   R11 the bucket cannot be read whole: nothing is decided; another offline key; the same command with --go
//   R9  time while the directory is closed does not count (src/closed.js): what was waiting waits on, with a link that
//       works, after a restore and after a pause
//   R8  what other people see: the kernel's own resolver, over a restore to an older day and the reset after it
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-ignore: .js sources
import { openObject, openingKey, sealObject, signingKeys, backupKey } from '../server/directory/src/backupseal.js'
// @ts-ignore
import { NOT_SAVED } from '../server/directory/src/backup.js'
// @ts-ignore
import { main, mintBackupKeys, nextOffline, nextSigner } from '../server/directory/backup.mjs'
// @ts-ignore
import { restoreText } from '../server/directory/src/restore.js'
// @ts-ignore
import { signIncident, putIncident } from '../server/directory/src/obindex.js'
// @ts-ignore
import { createProofResolver } from '../kernel/src/identityport.ts'
// @ts-ignore
import { directoryWorld, HOME, Passkey, SIGNIN } from './lib/directory-world.mjs'
// @ts-ignore
import { s3Mock } from './lib/s3-mock.mjs'

let pass = 0, fail = 0
const ok = (c: unknown, m: string) => { if (c) pass++; else fail++; quiet(`${c ? 'ok  ' : 'FAIL'} ${m}`) }
const quiet = console.log, noise: string[] = []
console.log = (...a: unknown[]) => { noise.push(a.join(' ')) } // the directory's own lines
type W = Awaited<ReturnType<typeof directoryWorld>>
type Bucket = ReturnType<typeof s3Mock>
const dir = mkdtempSync(join(tmpdir(), 'bento-restore-')), f = (n: string) => join(dir, n)
const MIN = 60_000, DAY = 86_400_000

const K = await mintBackupKeys(), priv = await openingKey(K.offline.open)
writeFileSync(f('offline.json'), JSON.stringify(K.offline)); writeFileSync(f('public.json'), JSON.stringify({ signers: K.offline.signers }))
const varsFor = (b: Bucket) => ({ BACKUP: 'on', BACKUP_ENDPOINT: 'https://s3.example.eu', BACKUP_REGION: b.region, BACKUP_BUCKET: b.bucket, BACKUP_ACCESS_KEY_ID: b.write.keyId, BACKUP_SECRET_ACCESS_KEY: b.write.secret, BACKUP_KEY: K.vars.BACKUP_KEY, RESTORE_PUBKEY: K.vars.RESTORE_PUBKEY, ...K.online })
async function start(now?: number) { const b = s3Mock(), w = await directoryWorld({ now, vars: varsFor(b), bucket: b }); return { b, w } }
const NO = 'restore-2027-01'
let runs = 0
/** The command, on this bucket, into `to` when --go is among `more`. */
async function restore(b: Bucket, to: W | null, more: string[] = [], offline = 'offline.json', extra: Record<string, string> = {}) {
  writeFileSync(f('read.json'), JSON.stringify(b.read))
  const out: string[] = [], own = more.indexOf('--report'), report = own >= 0 ? more[own + 1] : f(`report-${++runs}.json`)
  const code = await main(['restore', '--offline', f(offline), '--read', f('read.json'), '--number', NO, ...(more.includes('--seen') ? [] : ['--unseen']), ...(own >= 0 ? [] : ['--report', report]), ...more], (s: string) => out.push(s), {
    wait: 1, vars: { ...varsFor(b), ...extra }, fetchFn: b.fetch, sendFetch: async (u: string, i: RequestInit) => to!.raw(u, i),
  })
  let rows: { state: string, address?: string, why?: string, n?: number }[] = []
  try { rows = JSON.parse(readFileSync(report, 'utf8')) } catch { /* stopped before it */ }
  return { code, out: out.join('\n'), rows, state: (e: string) => rows.filter((r) => r.address === e).map((r) => r.state).join() }
}
/** A new, empty directory with the same keys, closed for the restore; then what is in the bucket goes in and it opens. */
async function empty(w: W, b: Bucket) { return directoryWorld({ now: w.now, keys: w.keys, vars: { ...varsFor(b), CLOSED: NO }, bucket: b }) }
async function open(w: W) { w.env.CLOSED = ''; await w.pass(2 * MIN) }
async function intoNew(w: W, b: Bucket, more: string[] = []) { const n = await empty(w, b); const r = await restore(b, n, ['--go', ...more]); await open(n); return { n, r } }
/** The same account; a waiting change has its new time, link and notes (R9). */
const MOVED = /^(voidOld|signoutAt|wd:.*|locked|log:.*|logN|ended)$/
const plain = async (w: W, e: string) => Object.fromEntries([...await w.store(e)].filter(([k]) => !NOT_SAVED.test(k) && !MOVED.test(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => {
  if (k !== 'pend') return [k, v]
  const one = (p: Record<string, unknown>) => { const { left: _l, asked: _a, ripensAt: _r, voidTok: _v, tries: _t, tellAt: _u, ...rest } = p; return rest }
  const p = one(v as Record<string, unknown>)
  return [k, p.parked ? { ...p, parked: one(p.parked as Record<string, unknown>) } : p]
}))
const size = async (w: W) => Number((await w.api('GET', '/v1/log/checkpoint')).text.split('\n')[1])

// --- R1 ---
const at = (n: string) => `${n}@example.com`
{
  const { b, w } = await start(), keys = new Map<string, Passkey[]>()
  const person = async (n: string, second = false) => {
    const a = [await Passkey.make(), await Passkey.make(), await Passkey.make()]
    keys.set(n, a)
    const r = await w.setup(at(n), a[0]); if (r.status !== 200) throw new Error(`rig: setup ${n} ${r.text}`)
    if (second) { await w.change(at(n), a[0], { add: a[1] }); await w.pass(73 * w.HOUR) }
    return a
  }
  await person('plain', true); await person('gone'); await person('again'); await person('suspended', true); await person('undo', true)
  for (const n of ['gone', 'again']) await w.remove(at(n), keys.get(n)![0])
  await w.pass(73 * w.HOUR)
  const again2 = await Passkey.make(); await w.setup(at('again'), again2)
  await person('adding'); await person('resetting'); await person('leaving'); await person('stopped')
  await w.change(at('adding'), keys.get('adding')![0], { add: keys.get('adding')![1] })
  await w.reset(at('resetting'), keys.get('resetting')![1])
  await w.remove(at('leaving'), keys.get('leaving')![0])
  for (const n of ['suspended', 'undo']) { const k = keys.get(n)!; await w.change(at(n), k[1], { add: k[2] }); const r = await w.void(at(n), 'remove'); if (r.status !== 200) throw new Error(`rig: ${r.text}`) }
  await w.change(at('stopped'), keys.get('stopped')![0], { add: keys.get('stopped')![1] }); await w.void(at('stopped'), 'cancel')
  const third = await Passkey.make(); await w.change(at('plain'), keys.get('plain')![0], { add: third, rq: HOME }); await w.void(at('plain'), 'cancel') // asked for at bento/home: filed under this day
  const filed = [...await w.store(at('plain'))].map(([k]) => k).find((k: string) => k.startsWith('obday:'))!.slice(6)
  await w.pass(3 * w.HOUR)
  const br = await w.browser(at('plain'), keys.get('plain')![1])
  if (br.enrolled.status !== 200 || (await br.checkin()).status !== 200) throw new Error(`rig: browser ${br.enrolled.text}`)
  await putIncident(w.env, await signIncident(w.env, { id: 'inc-1', from: w.now - w.HOUR, to: null, issuedAt: w.now }))
  await w.pass(2 * MIN)
  const seen = (await w.api('GET', '/v1/log/checkpoint')).text, leaves = w.leaves()
  writeFileSync(f('seen.txt'), seen)
  const undoLink = w.voidLink(at('undo'))
  const people = ['plain', 'again', 'suspended', 'undo', 'adding', 'resetting', 'leaving', 'stopped']
  const was = new Map(await Promise.all([...people, 'gone'].map(async (n) => [n, await plain(w, at(n))] as [string, Record<string, unknown>])))

  const n = await empty(w, b), puts = b.requests.length
  const dry = await restore(b, n, ['--seen', f('seen.txt')])
  ok(dry.code === 0 && /nothing was sent/.test(dry.out) && Object.values(n.objects).every((m) => (m as Map<string, unknown>).size === 0), 'R1 without --go nothing is sent')
  ok(/8 as they were, 0 LOCKED/.test(dry.out) && /1 deleted/.test(dry.out) && !dry.out.includes('@'), `R1 the screen shows counts and no address (${dry.out.split('\n')[1]})`)
  const rep = f(`report-${runs}.json`)
  ok((statSync(rep).mode & 0o777) === 0o600 && dry.state(at('plain')) === 'restored', 'R1 the report by address is a file for its owner only')
  const go = await restore(b, n, ['--seen', f('seen.txt'), '--go'])
  ok(go.code === 0 && /written: 13 parts/.test(go.out), `R1 --go writes it (${go.out.split('\n').at(-1)})`)
  ok(b.requests.slice(puts).every((q: { method: string }) => q.method === 'GET'), 'R1 the bucket is only read')
  const twice = await restore(b, n, ['--seen', f('seen.txt'), '--go'])
  ok(twice.code === 0, 'R1 the same command again changes nothing, so an interrupted restore can go on')
  await n.pass(3 * MIN)
  ok(!n.objects.ROSTER.get(await n.key(at('adding')))!.store.get('ended'), 'R1 closed: no change takes effect yet')
  await open(n)

  const diff: string[] = []
  for (const p of [...people, 'gone']) if (!isDeepStrictEqual(await plain(n, at(p)), was.get(p))) diff.push(p)
  ok(diff.length === 0, `R1 every account is stored exactly as it was (${diff.join() || people.length + 1 + ' accounts'})`)
  ok(isDeepStrictEqual(n.leaves().slice(0, leaves.length), leaves) && await size(n) >= Number(seen.split('\n')[1]), `R1 the log has every line it had, in its place (${leaves.length})`)
  ok((await n.signin(at('plain'), keys.get('plain')![1])).status === 200 && (await n.signin(at('again'), again2)).status === 200, 'R1 people sign in with the passkeys they had')
  const ci = await br.checkin(n), inc2 = await n.api('POST', '/v1/web/challenge', { address: at('plain') })
  ok(ci.status === 403 && ci.j.error === 'revoked', `R1 every browser is signed out (${ci.status} ${ci.j.error})`)
  ok(inc2.j.error === 'incident', `R1 the incident that was open is open: no new browser sign-in until it is closed (${inc2.j.error})`)
  const dead = await n.head(at('gone'))
  ok([404, 410].includes(dead.status) && (await n.store(at('gone'))).get('rdel') && (await n.signin(at('gone'), keys.get('gone')![0])).status === 403, `R1 the deleted account is still deleted (${dead.status} ${dead.j.error})`)
  const h = await n.head(at('adding'))
  const askedAt = h.j.pending?.requestedAt
  ok(h.j.pending?.ripensAt >= n.now + 60 * n.HOUR && askedAt < n.now, 'R1 a waiting change is still waiting, for no less than what was left of it')
  ok((await n.void(at('undo'), 'undo', undoLink)).status === 200 && (await n.head(at('undo'))).head.members.every((m: { quarantined: boolean }) => !m.quarantined), 'R1 the link in a mail from before the restore still works')
  await n.pass(74 * n.HOUR)
  ok((await n.head(at('adding'))).head.members.length === 2 && (await n.head(at('suspended'))).head.members.length === 1 && (await n.head(at('resetting'))).head.members[0].pub === keys.get('resetting')![1].pub && !(await n.store(at('leaving'))).get('head'),
    'R1 and then the addition, the removal, the reset and the deletion take effect')
  ok(n.leaves().length > leaves.length && await size(n) === n.leaves().length, 'R1 the log goes on, and publishes')
  // the checkpoint from before and the newest one are of ONE history: the old tree is a beginning of the new one
  const { MerkleStore, leafHash, noteHolds, parseVkey } = await import('../server/directory/src/rosterlog.js' as string)
  const m = new Map(), t = new MerkleStore({ get: async (k: string) => m.get(k), put: async (k: string, v: unknown) => { m.set(k, v) } })
  for (const [i, l] of n.leaves().entries()) await t.append(i, await leafHash(new TextEncoder().encode(l)))
  const v = await parseVkey(n.logStore().get('vkey')), key = { origin: seen.split('\n')[0], keyName: v.name, keyId: v.keyId, pub: v.pub }
  const z = Number(seen.split('\n')[1])
  ok(await noteHolds(key, z, await t.root(z), seen) && await noteHolds(key, await size(n), await t.root(await size(n)), (await n.api('GET', '/v1/log/checkpoint')).text), 'R1 the checkpoint signed before the loss and the newest one are both true of it')
  const inc = [...n.objects.OBINDEX.get('incidents')!.store].filter(([k]) => k === 'inc:inc-1')
  ok(inc.length === 1 && n.objects.OBINDEX.get(`ob:${filed}`)?.store.has(`a:${await n.key(at('plain'))}`), 'R1 the open incident is there, and the account is filed under its days again')
  ok(n.owed().length === 0 && (await n.api('GET', '/v1/backup/status')).j.all, 'R1 and everything is in the backup again')
}

// --- R2 ---
{
  const { b, w } = await start(), a = await Passkey.make(), c = await Passkey.make(), d = await Passkey.make(), x = await Passkey.make(), y = await Passkey.make()
  await w.setup(at('removed'), a); await w.change(at('removed'), a, { add: c }); await w.setup(at('same'), x); await w.setup(at('left'), y)
  await w.pass(74 * w.HOUR)
  await w.pass(3 * w.HOUR)
  const day = new Date(w.now).toISOString().slice(0, 16).replace('T', ' ')
  await w.pass(2 * w.HOUR)
  await w.change(at('removed'), a, { remove: c.pub }); await w.remove(at('left'), y); await w.setup(at('new'), d); await w.pass(75 * w.HOUR)
  const { n, r } = await intoNew(w, b, ['--day', day])
  ok(r.code === 0 && r.state(at('removed')) === 'LOCKED' && r.state(at('same')) === 'restored' && r.state(at('new')) === 'restored' && /1 LOCKED/.test(r.out) && /1 deleted/.test(r.out), `R2 back to a day before a removal: that account is locked, one that did not change is not (${r.rows.map((z) => z.state)})`)
  const old = await n.signin(at('removed'), c), good = await n.signin(at('removed'), a)
  ok(old.status === 403 && old.j.error === 'locked' && good.j.error === 'locked' && (await n.signin(at('same'), x)).status === 200, 'R2 neither the removed passkey nor the other one signs in; the unchanged account does')
  ok(!(await n.store(at('left'))).get('head') && (await n.store(at('left'))).get('rdel') && (await n.signin(at('new'), d)).status === 200, 'R2 who deleted the account after that day stays deleted; who set one up after it has it')
  const mail = n.lastTo(at('removed'))
  ok(/needs a reset/.test(mail?.subject) && /no passkey works on this account until you reset it/.test(mail.body) && mail.body.includes(day.slice(0, 10)) && mail.body.includes(`${SIGNIN}/account`) && n.mails.length === 1, 'R2 the person is told: of which day the copy is, when later changes were, and what to do; nobody else gets a mail')
  const no = [await n.change(at('removed'), a, { add: d }), await n.remove(at('removed'), a)].map((q) => q.j.error)
  ok(no.join() === 'locked,locked', 'R2 a locked account takes no change and no deletion from a passkey')
  const stop = await n.env.ROSTER.get(await n.key(at('removed'))).fetch('https://roster/op', { method: 'POST', body: JSON.stringify({ op: 'resetVoid' }) }), wb = await n.browser(at('removed'), a)
  ok((await stop.json()).error === 'locked' && wb.enrolled.status === 403 && wb.enrolled.j.error === 'locked', `R2 nor a passkey's stop of a reset, nor a browser (${wb.enrolled.j.error})`)
  const e = await Passkey.make(), rs = await n.reset(at('removed'), e)
  ok(rs.status === 202, 'R2 a reset by mailed link is taken')
  await n.pass(73 * n.HOUR)
  ok((await n.signin(at('removed'), e)).status === 200 && (await n.signin(at('removed'), c)).status === 403 && !(await n.store(at('removed'))).get('locked'), 'R2 72 hours later the account is unlocked, with the new passkey only')
  ok(n.mails.filter((q: { subject: string }) => /needs a reset/.test(q.subject)).length === 1, 'R2 the mail went once')

  // the bucket lost the newest versions of one account: noticed by the log, without anybody naming a day
  const key = await w.key(at('removed'))
  const w2 = await directoryWorld({ now: w.now, keys: w.keys, vars: varsFor(b), bucket: b }) // only its clock
  for (const [k, vs] of b.objects) { const o = await openObject(vs[0].bytes, K.offline.signers[0].pub, k.slice(3), priv); if (o.value.key === key) { const keep = []; for (const v of vs) { const q = await openObject(v.bytes, K.offline.signers[0].pub, k.slice(3), priv); if (Object.keys(q.value.state).filter((s) => s.startsWith('link:')).length < 3) keep.push(v) } b.objects.set(k, keep) } }
  ok((await restore(b, null)).state(at('removed')) === 'LOCKED' && w2, 'R2 newest versions lost at the provider: the log knows, and the account is locked')
}

// --- R3 ---
{
  const { b, w } = await start(), a = await Passkey.make(), c = await Passkey.make(), e = at('ahead')
  await w.setup(e, a); await w.pass(2 * w.HOUR)
  // refused, but the write arrived; the directory is lost before it could write again
  b.fault = ((r: { path: string, body: Uint8Array }) => { b.store(r.path, r.body); return new Response('', { status: 503 }) }) as never
  const r1 = await w.change(e, a, { add: c })
  b.fault = null
  const { n, r } = await intoNew(w, b)
  ok(r1.status === 503 && r.state(e) === 'restored' && !(await n.head(e)).j.pending && (await n.signin(e, a)).status === 200, 'R3 a request the backup refused although it arrived: not locked, and nothing waits')

}
{
  const { b, w } = await start(), a = await Passkey.make(), c = await Passkey.make(), e = at('ahead'), key = await w.key(e)
  await w.setup(e, a)
  // the same for a change taking effect. The first try arrives though it was refused, and no later one does
  const o = at('witness'), op = await Passkey.make()
  await w.setup(o, op); await w.change(o, op, { add: await Passkey.make() }); await w.pass(2 * w.HOUR)
  await w.change(e, a, { add: c }); await w.pass(69 * w.HOUR); await w.void(o, 'cancel'); await w.pass(2 * w.HOUR)
  let arrived = 0
  b.fault = (async (q: { method: string, path: string, body: Uint8Array }) => {
    if (q.method !== 'PUT') return null
    const x = await openObject(q.body, K.offline.signers[0].pub, q.path.slice(3), priv)
    if (x.value.key !== key) return null
    if (x.value.state.head?.members.length === 2 && !arrived++) b.store(q.path, q.body)
    return new Response('', { status: 503 })
  }) as never
  await w.pass(2 * w.HOUR)
  const during = b.fault
  b.fault = null
  const soon = await restore(b, null)
  ok(arrived > 0 && (await w.head(e)).head.members.length === 1 && soon.state(e) === 'restored', `R3 rig: a due change was refused by the backup, and its copy is there (${arrived} tries)`)
  b.fault = during
  const o2 = at('other'); await w.setup(o2, await Passkey.make()); await w.pass(2 * w.HOUR) // the log goes on, and is published without it
  b.fault = null
  const x = await restore(b, null), done = x.rows.filter((q) => q.state === 'passed over')
  ok(done.length === 1 && /never took/.test(done[0].why!) && x.state(e) === 'restored', `R3 and once the log was published without it, that copy is passed over: the account as it was, not locked (${done.map((q) => q.why)})`)
  const { n } = await intoNew(w, b)
  await n.pass(3 * MIN)
  const still = (await n.head(e)).j.pending
  await n.pass(73 * n.HOUR) // what was left when that older copy was made
  ok(still && (await n.head(e)).head.members.length === 2 && (await n.signin(e, a)).status === 200, 'R3 its change is still waiting there, and takes effect')
}
{
  // the log took the line, and the object stopped before storing
  const { b, w } = await start(), a = await Passkey.make(), c = await Passkey.make(), e = at('half'), key = await w.key(e)
  await w.setup(e, a); await w.change(e, a, { add: c }); await w.pass(71 * w.HOUR)
  const log = w.env.ROSTER_LOG, get = log.get.bind(log)
  let armed = true
  log.get = (n: string) => { const o = get(n); return { fetch: async (u: string, i: RequestInit) => { const r = await o.fetch(u, i); if (armed && String(i.body).includes('"append"')) { armed = false; w.stop('ROSTER', key) } return r } } }
  const before = w.leaves().length
  w.now += 2 * w.HOUR; await w.objects.ROSTER.get(key)!.fire().catch(() => {})
  log.get = get
  ok(w.leaves().length === before + 1 && (await w.store(e)).get('pend'), 'R3 rig: the log has the line of a change that is still waiting')
  await w.objects.BACKUPS.get('backup')!.fire(); await w.objects.ROSTER_LOG.get('log')!.fire()
  const { n, r } = await intoNew(w, b)
  await n.pass(25 * n.HOUR)
  ok(r.state(e) === 'restored' && (await n.head(e)).head.members.length === 2, 'R3 the log had taken its line, the account had not: not locked, and the change takes effect once')

}
{
  // the same, and then the person cancelled
  const { b, w } = await start(), log = w.env.ROSTER_LOG, get = log.get.bind(log)
  let armed = true
  const f2 = at('cancelled'), p = await Passkey.make(), q = await Passkey.make(), k2 = await w.key(f2)
  await w.setup(f2, p); await w.change(f2, p, { add: q }); await w.pass(71 * w.HOUR)
  log.get = (n: string) => { const o = get(n); return { fetch: async (u: string, i: RequestInit) => { const r = await o.fetch(u, i); if (armed && String(i.body).includes('"append"')) { armed = false; w.stop('ROSTER', k2); const s = w.objects.ROSTER.get(k2)!.store, pend = s.get('pend') as { ripensAt: number }; s.set('pend', { ...pend, ripensAt: pend.ripensAt + 5 * w.HOUR }) } return r } } }
  w.now += 2 * w.HOUR; await w.objects.ROSTER.get(k2)!.fire().catch(() => {})
  log.get = get
  const cx = await w.void(f2, 'cancel')
  await w.pass(2 * w.HOUR)
  const y = await restore(b, null)
  ok(cx.status === 200 && y.state(f2) === 'restored', `R3 the same, cancelled afterwards: not locked (${cx.status} ${y.state(f2)})`)

  // a stop the log knows and an old copy does not
  const g = at('late-stop'), gp = await Passkey.make()
  await w.setup(g, gp); await w.change(g, gp, { add: await Passkey.make() }); await w.pass(2 * w.HOUR)
  const day = new Date(w.now).toISOString().slice(0, 16).replace('T', ' ')
  await w.pass(w.HOUR); await w.void(g, 'cancel'); await w.pass(3 * w.HOUR)
  const { n: n3, r: r3 } = await intoNew(w, b, ['--day', day])
  ok(r3.state(g) === 'restored' && !(await n3.head(g)).j.pending, 'R3 a change that was waiting on that day and was stopped since is not brought back')
}

// --- R8 ---
{
  const { b, w } = await start(), e = at('seen'), a = await Passkey.make(), c = await Passkey.make(), other = at('calm'), oa = await Passkey.make()
  const resolver = () => createProofResolver({ directoryKeys: { 'dir-1': w.keys.dir.pub }, rpId: 'id.bento.page', origins: [SIGNIN], now: () => Date.now() } as never)
  await w.setup(e, a); await w.setup(other, oa); await w.change(e, a, { add: c }); await w.pass(74 * w.HOUR)
  const day = new Date(w.now).toISOString().slice(0, 16).replace('T', ' ')
  await w.pass(3 * w.HOUR); await w.change(e, a, { remove: c.pub }); await w.pass(76 * w.HOUR)
  const br = await w.browser(e, a), calm = await w.browser(other, oa)
  const open1 = resolver(), before = await open1.resolve(await br.proof()), calm1 = await open1.resolve(await calm.proof())
  ok(before?.email === e && calm1?.email === other, 'R8 rig: before the loss, somebody with a document open sees both people verified')
  const { n } = await intoNew(w, b, ['--day', day])
  const gone = [await br.checkin(), await calm.checkin()].map((r) => `${r.status}`)
  ok(gone.join() === '200,200', 'R8 rig: the old directory is still asked by those') // the browsers of the rig speak to the world they were made in
  const e2 = await Passkey.make(); await n.reset(e, e2); await n.pass(73 * n.HOUR)
  const br2 = await n.browser(e, e2), calm2 = await n.browser(other, oa)
  const same1 = await open1.resolve(await br2.proof()), sameCalm = await open1.resolve(await calm2.proof()), again = await resolver().resolve(await br2.proof())
  ok(br2.enrolled.status === 200 && again?.email === e, 'R8 after the reset, everybody who opens the document afresh sees the person verified')
  ok(same1 === null && open1.stats.nulls.fork === 1, 'R8 only in a document that has been open since before the loss does the person read "not verified", until it is opened again')
  ok(sameCalm?.email === other, 'R8 an account that did not change since the copy reads verified everywhere')
}

// --- R9 ---
{
  const kinds: [string, (w: W, e: string, a: Passkey, c: Passkey) => Promise<{ status: number }>, (w: W, e: string, c: Passkey) => Promise<boolean>][] = [
    ['a reset', (w, e, _a, c) => w.reset(e, c), async (w, e, c) => (await w.head(e)).head.members[0].pub === c.pub],
    ['a deletion', (w, e, a) => w.remove(e, a), async (w, e) => !(await w.store(e)).get('head')],
    ['an addition', (w, e, a, c) => w.change(e, a, { add: c }), async (w, e) => (await w.head(e)).head.members.length === 2],
  ]
  for (const how of ['restore', 'pause'] as const) {
    const { b, w } = await start(), all: { what: string, e: string, stop: string, c: Passkey, done: typeof kinds[0][2], link: { token: string } }[] = []
    for (const [what, ask, done] of kinds) for (const stop of ['new link', 'old link', 'no']) {
      const e = at(`${what.split(' ')[1]}-${stop.split(' ')[0]}`), a = await Passkey.make(), c = await Passkey.make()
      await w.setup(e, a); const r = await ask(w, e, a, c); if (r.status !== 202) throw new Error('rig: R9')
      all.push({ what, e, stop, c, done, link: w.voidLink(e) })
    }
    await w.pass(71 * w.HOUR) // one hour left
    let n = w
    if (how === 'restore') { n = await empty(w, b); await restore(b, n, ['--go']) } else w.env.CLOSED = 'pause-2027'
    await n.pass(3 * DAY)
    const shut = await n.api('POST', '/v1/void', { email: all[0].e, token: all[0].link.token, choice: 'cancel' })
    ok(shut.status === 503 && shut.j.error === 'closed', `R9 ${how}: closed for three days, no link can stop anything`)
    const mails = n.mails.length, opened = n.now
    n.env.CLOSED = ''
    const early = await Promise.all(all.map(async (x) => !(await x.done(n, x.e, x.c)))), pub = (await n.head(all[0].e)).j.pending
    ok(early.every(Boolean) && pub.ripensAt >= opened + 24 * n.HOUR, `R9 ${how}: opened, nothing has taken effect, and the public answer names a time a day or more away`)
    await n.pass(6 * MIN)
    const told = n.mails.slice(mails).filter((m: { subject: string }) => /waits longer/.test(m.subject))
    ok(told.length === all.length && told.every((m: { body: string, to: string }) => /could not take a "stop"/.test(m.body) && n.voidLink(m.to)), `R9 ${how}: everybody with something waiting is mailed, with a link (${told.length})`)
    for (const x of all) if (x.stop !== 'no') {
      const r = await n.void(x.e, 'cancel', x.stop === 'new link' ? n.voidLink(x.e) : x.link)
      const again = await n.void(x.e, 'cancel', x.stop === 'new link' ? x.link : n.voidLink(x.e))
      ok(r.status === 200 && !(await n.head(x.e)).j.pending && again.status === 409 && again.j.error === 'used', `R9 ${how}: ${x.what} with one hour left is stopped by its ${x.stop}, and the other link says so (${r.status}, ${again.j.error})`)
    }
    const when = (await n.head(all.at(-1)!.e)).j.pending.ripensAt
    await n.pass(when - n.now - 5 * MIN)
    const before = await Promise.all(all.filter((x) => x.stop === 'no').map((x) => x.done(n, x.e, x.c)))
    await n.pass(20 * MIN)
    const after = await Promise.all(all.map((x) => x.done(n, x.e, x.c).then((d) => d === (x.stop === 'no'))))
    ok(when - opened >= 24 * n.HOUR && !before.some(Boolean) && after.every(Boolean), `R9 ${how}: what nobody stopped takes effect at the new time and not before, what was stopped never does`)
  }
  // no mail, no effect; and a second closure before that
  const { w } = await start(), e = at('nomail'), a = await Passkey.make()
  await w.setup(e, a); await w.change(e, a, { add: await Passkey.make() }); await w.pass(60 * w.HOUR)
  w.env.CLOSED = 'pause-2027'; await w.pass(5 * w.HOUR); w.env.CLOSED = ''; w.mailDown = true
  await w.pass(100 * w.HOUR)
  ok((await w.head(e)).head.members.length === 1 && (await w.head(e)).j.pending, 'R9 the mail about it cannot be sent: the change waits on, however long')
  w.mailDown = false; await w.pass(10 * w.HOUR)
  const t = (await w.head(e)).j.pending.ripensAt
  ok(t > w.now + 13 * w.HOUR, 'R9 and once it is sent, the time begins')
  await w.pass(2 * w.HOUR); w.env.CLOSED = 'pause-2028'; await w.pass(30 * w.HOUR); w.env.CLOSED = ''; await w.pass(10 * MIN)
  ok((await w.head(e)).j.pending.ripensAt >= w.now + 23 * w.HOUR && (await w.void(e, 'cancel')).status === 200, 'R9 closed a second time: the same again')
  // a deletion alone does not wait for ever for a mailbox that is gone
  {
    const { w } = await start(), d = at('mailbox-gone'), r = at('reset-gone'), k = await Passkey.make(), c = await Passkey.make()
    await w.setup(d, k); await w.setup(r, k); await w.remove(d, k); await w.reset(r, c); const link = w.voidLink(d)
    await w.pass(50 * w.HOUR); w.env.CLOSED = 'pause-2027'; await w.pass(30 * w.HOUR); w.env.CLOSED = ''; w.mailDown = true
    await w.pass(13.5 * DAY)
    const waits = !!(await w.head(d)).j.pending
    await w.pass(DAY)
    ok(waits && !(await w.store(d)).get('head') && (await w.store(d)).get('rdel'), 'R9 a deletion whose mail is refused for 14 days takes effect, and not before')
    ok((await w.head(r)).j.pending && (await w.head(r)).head.members[0].pub === k.pub && !!link, 'R9 a reset in the same case goes on waiting')
  }
  // an account where nothing waits notices nothing
  const f1 = at('quiet'); await w.setup(f1, a); const m = w.mails.length
  w.env.CLOSED = 'pause-2029'; await w.pass(30 * w.HOUR); w.env.CLOSED = ''; await w.pass(w.HOUR)
  ok(w.mails.length === m && (await w.signin(f1, a)).status === 200, 'R9 where nothing waits, a pause changes nothing and mails nobody')
}

// --- R10 ---
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ')
{
  // the checkpoint of this hour is out; minutes later the person acts, and minutes after that everything is lost
  const { b, w } = await start(), rm = at('pressed'), self = at('itself'), cx = at('stopped'), calm = at('calm'), k = new Map<string, Passkey[]>()
  for (const e of [rm, self, cx, calm]) { const p = [await Passkey.make(), await Passkey.make(), await Passkey.make()]; k.set(e, p); await w.setup(e, p[0]); await w.change(e, p[0], { add: p[1] }) }
  await w.pass(75 * w.HOUR)
  for (const e of [rm, cx, calm]) await w.change(e, k.get(e)![1], { add: k.get(e)![2] })
  await w.pass(2 * w.HOUR)
  await w.setup(at('last'), await Passkey.make()); await w.pass(5 * MIN)
  const day = w.now, size0 = await size(w)
  await w.pass(2 * MIN)
  await w.void(rm, 'remove'); await w.void(cx, 'cancel'); await w.change(self, k.get(self)![1], { remove: k.get(self)![1].pub }); await w.pass(8 * MIN)
  const same = await size(w) === size0
  const { n, r } = await intoNew(w, b, ['--day', dayOf(day)])
  ok(same && r.state(rm) === 'LOCKED' && r.state(self) === 'LOCKED' && r.state(cx) === 'restored' && r.state(calm) === 'restored', `R10 back to a day minutes before "Cancel, and remove", in the same hour: that account is locked, and so is one whose passkey removed itself (${[rm, self, cx, calm].map((e) => r.state(e))})`)
  const old = [await n.signin(rm, k.get(rm)![1]), await n.signin(self, k.get(self)![1])]
  ok(old.every((q) => q.status === 403) && !(await n.head(rm)).j.pending && !(await n.head(cx)).j.pending && (await n.head(calm)).j.pending, 'R10 neither passkey signs in, and what was stopped waits no more; what nobody stopped does')
  const cool = await n.change(cx, k.get(cx)![1], { add: k.get(cx)![2] })
  ok(cool.status === 429 || cool.status === 403 || cool.status === 409, `R10 the passkey that asked cannot ask again at once (${cool.status} ${cool.j.error})`)
  await n.pass(80 * n.HOUR)
  ok((await n.head(rm)).head.members.length === 2 && (await n.head(cx)).head.members.length === 2 && (await n.head(calm)).head.members.length === 3, 'R10 and nothing of it takes effect later')
}
{
  // set up again after that day; and a setup that failed once before it
  const { b, w } = await start(), again = at('again'), once = at('once'), p = await Passkey.make(), p2 = await Passkey.make(), q = await Passkey.make()
  await w.setup(again, p); await w.remove(again, p); await w.pass(76 * w.HOUR)
  w.down.add('ROSTER_LOG'); const no = await w.setup(once, q); w.down.delete('ROSTER_LOG')
  await w.pass(3 * w.HOUR); await w.setup(at('other'), await Passkey.make()); await w.pass(3 * w.HOUR)
  const day = w.now
  await w.pass(2 * DAY); const s1 = await w.setup(again, p2), s2 = await w.setup(once, q); await w.pass(5 * w.HOUR)
  const { n, r } = await intoNew(w, b, ['--day', dayOf(day)])
  ok(no.status >= 500 && s1.status === 200 && s2.status === 200 && r.state(again) === 'restored' && (await n.signin(again, p2)).status === 200, `R10 deleted before that day and set up again after it: the new account is there (${r.state(again)})`)
  ok(r.state(once) === 'restored' && (await n.signin(once, q)).status === 200, `R10 a setup that failed before that day and worked after it: the account is there (${r.state(once)})`)
}

// --- R11 ---
{
  const { b, w } = await start(), e = at('read'), a = await Passkey.make(), g = at('left'), p = await Passkey.make()
  await w.setup(e, a); await w.setup(g, p); await w.remove(g, p); await w.pass(80 * w.HOUR)
  let left = 2
  b.fault = ((q: { method: string, path: string }) => { if (q.path && left-- > 0) throw new TypeError('fetch failed') }) as never
  const n = await empty(w, b)
  let r = await restore(b, n)
  ok(r.code === 0 && r.state(e) === 'restored', 'R11 a fault while reading the bucket is tried again')
  const some = [...b.objects.keys()][2]
  b.fault = ((q: { path: string }) => { if (q.path === some) throw new TypeError('fetch failed') }) as never
  r = await restore(b, n, ['--go'])
  ok(r.code === 2 && /could not be read whole, so nothing was decided/.test(r.out) && Object.values(n.objects).every((m) => (m as Map<string, unknown>).size === 0), `R11 what cannot be read is no missing version: the command ends, nothing is sent (${r.out})`)
  b.fault = ((q: { path: string }) => (q.path ? null : new Response('<ListVersionsResult><IsTruncated>true</IsTruncated></ListVersionsResult>'))) as never
  r = await restore(b, n)
  ok(r.code === 2 && /the listing does not go on/.test(r.out), 'R11 nor is a listing that ends early')
  b.fault = null
  b.store(some, new TextEncoder().encode('rubbish'))
  r = await restore(b, n)
  ok(r.code === 0 && /NOT COUNTED, broken or not the directory's: 1 version\(s\) of 1 object/.test(r.out), 'R11 a version that is broken is said')
  b.objects.get(some)!.pop()

  // step 3 and step 6 of the runbook: the same command, then with --go, then again
  const file = f('one-report.json')
  const dry = await restore(b, n, ['--report', file]), text = readFileSync(file, 'utf8'), over = await restore(b, n, ['--report', file])
  const go = await restore(b, n, ['--report', file, '--go']), more = await restore(b, n, ['--report', file, '--go'])
  ok(dry.code === 0 && over.code === 2 && go.code === 0 && more.code === 0 && /stays as it is/.test(go.out) && readFileSync(file, 'utf8') === text, `R11 the command of the try, again with --go: it writes, and the report stays (${[dry, over, go, more].map((x) => x.code)})`)
}
{
  // another offline key, and later a loss
  const { b, w } = await start(), stays = at('stays'), a = await Passkey.make(), long = at('long-gone'), p = await Passkey.make()
  await w.setup(stays, a); await w.setup(long, p); await w.remove(long, p); await w.pass(40 * DAY)
  const next = await nextOffline(K.online, K.offline.signers, K.offline), lost = await nextOffline(K.online, K.offline.signers)
  const move = async (x: { offline: unknown, vars: Record<string, string> }, epoch: string) => { Object.assign(w.env, x.vars, { BACKUP_EPOCH: epoch }); await w.api('GET', '/v1/backup/status'); await w.pass(10 * MIN) }
  writeFileSync(f('next.json'), JSON.stringify(next.offline)); writeFileSync(f('lost.json'), JSON.stringify(lost.offline))
  await move(next, '2')
  let r = await restore(b, null, [], 'next.json')
  ok(r.code === 0 && r.state(stays) === 'restored' && /1 deleted/.test(r.out) && !/NOT OPENED/.test(r.out), `R11 another offline key that keeps the old one beside it opens all, also what was written before (${r.out.split('\n')[1]})`)
  const old = await restore(b, null)
  ok(old.code === 2 && /^STOP: this offline key does not open the newest version/.test(old.out), 'R11 the old one by mistake: STOP, never quietly an older state')
  await w.pass(40 * DAY); b.expire(w.now)
  await move(lost, '3'); await w.pass(40 * DAY); b.expire(w.now)
  r = await restore(b, null, [], 'lost.json')
  ok(r.code === 0 && r.state(stays) === 'restored' && /NOT OPENED by this offline key: \d+ version/.test(r.out), 'R11 the old key lost: what was written since the change comes back, and what is closed for good is counted')
  const n = await directoryWorld({ now: w.now, keys: w.keys, vars: { ...varsFor(b), ...lost.vars, CLOSED: NO }, bucket: b })
  const go = await restore(b, n, ['--go'], 'lost.json'); await open(n)
  ok(go.code === 0 && (await n.signin(stays, a)).status === 200 && (await n.signin(long, p)).status === 403, 'R11 and it is written, signed with the new key')
  const none = await mintBackupKeys(); writeFileSync(f('none.json'), JSON.stringify({ ...none.offline, signers: K.offline.signers }))
  ok(/^STOP: this offline key opens nothing/.test((await restore(b, null, [], 'none.json')).out), 'R11 a key of another directory: STOP')
}

// --- R4 ---
{
  const { b, w } = await start()
  for (const p of ['a1', 'a2', 'a3']) { await w.setup(at(p), await Passkey.make()); await w.pass(90 * MIN) }
  const seen = (await w.api('GET', '/v1/log/checkpoint')).text
  writeFileSync(f('seen4.txt'), seen)
  const logs = []
  for (const [k, vs] of b.objects) { const o = await openObject(vs.at(-1).bytes, K.offline.signers[0].pub, k.slice(3), priv); if (o.value.kind === 'log') logs.push({ k, vs, from: o.value.from, value: o.value }) }
  logs.sort((x, y) => x.from - y.from)
  const last = logs.at(-1)!, n = await empty(w, b)
  b.objects.delete(last.k)
  let r = await restore(b, n, ['--seen', f('seen4.txt'), '--go'])
  ok(r.code === 2 && /^STOP: a checkpoint over \d+ lines/.test(r.out) && Object.values(n.objects).every((m) => (m as Map<string, unknown>).size === 0), `R4 the newest lines are missing: STOP, nothing sent (${r.out.slice(0, 70)})`)
  r = await restore(b, n)
  ok(r.code === 2 && /^STOP/.test(r.out), 'R4 the same without a kept checkpoint: the one in the backup says it')
  b.objects.set(last.k, last.vs)
  // a line exchanged, well signed: only the published checkpoint can tell
  const S = await signingKeys(K.online.BACKUP_SIGN_KEY, K.online.BACKUP_NAME_KEY), BK = await backupKey(K.vars.BACKUP_KEY)
  const other = { ...last.value, leaves: [last.value.leaves[0].replace(/\.[A-Za-z0-9_-]{43}$/, `.${'B'.repeat(42)}A`), ...last.value.leaves.slice(1)] }
  b.store(last.k, await sealObject(BK, S, { name: last.k.slice(3), n: 500, at: w.now }, other))
  r = await restore(b, n, ['--seen', f('seen4.txt')])
  ok(r.code === 2 && /this is not the log that was published/.test(r.out), 'R4 a line was exchanged by somebody with every online key: STOP')
}

// --- R5 ---
{
  const { b, w } = await start(), a = await Passkey.make(), e = at('r5')
  await w.setup(e, a); await w.pass(2 * w.HOUR)
  const unknown = await w.api('POST', '/v1/nothing', { a: 1 }), off = await w.api('POST', '/v1/restore', { a: 1 }), offGet = await w.api('GET', '/v1/restore')
  ok(off.status === unknown.status && off.text === unknown.text && offGet.text === (await w.api('GET', '/v1/nothing')).text, `R5 while CLOSED is empty the path answers as any unknown one (${off.status} ${off.text})`)
  const parts: { u: string, i: RequestInit }[] = []
  const n = await empty(w, b)
  const real = n.raw; n.raw = async (u: string, i: RequestInit) => { parts.push({ u, i }); return real(u, i) }
  const shut = await Promise.all([n.api('GET', '/v1/log/info'), n.api('GET', `/v1/roster?e=${e}`), n.api('POST', '/v1/roster/setup/start', { email: e }), n.api('GET', '/v1/restore'), n.api('POST', '/v1/roster/challenge', { email: e })])
  ok(shut.every((r) => r.status === 503 && r.j.error === 'closed') && Object.values(n.objects).every((m) => (m as Map<string, unknown>).size === 0), 'R5 closed: 503 to everything, and no log starts')
  await restore(b, n, ['--go'])
  n.raw = real
  const acc = parts.find((p) => String((p.i.headers as Record<string, string>)['x-bento-restore']).startsWith('account.'))!, sigOf = (h: string) => ({ ...(acc.i.headers as Record<string, string>), 'x-bento-restore': h }), H = (acc.i.headers as Record<string, string>)['x-bento-restore']
  const fresh = async (vars = {}) => { const x = await directoryWorld({ now: w.now, keys: w.keys, vars: { ...varsFor(b), CLOSED: NO, ...vars }, bucket: b }); return x }
  const tryIt = async (x: W, i: RequestInit) => { const r = await x.raw(acc.u, i); return `${r.status} ${(await r.json()).error ?? 'ok'}` }
  ok(await tryIt(await fresh(), acc.i) === '200 ok', 'R5 control: the same part goes into another empty directory of this restore')
  ok(await tryIt(await fresh({ CLOSED: 'restore-2027-02' }), acc.i) === '403 signature', 'R5 but counts for nothing under another restore number')
  const changed = { ...acc.i, body: String(acc.i.body).replace('"locked":null', '"locked":null ') }
  ok(await tryIt(await fresh(), changed) === '403 signature', 'R5 nor with one byte more')
  const otherId = 'a'.repeat(64)
  ok(await tryIt(await fresh(), { ...acc.i, headers: sigOf(H.replace(/^account\.[0-9a-f]{64}/, `account.${otherId}`)) }) === '403 signature', 'R5 nor for another object')
  ok(await tryIt(await fresh({ RESTORE_PUBKEY: (await mintBackupKeys()).vars.RESTORE_PUBKEY }), acc.i) === '403 signature' && await tryIt(await fresh({ RESTORE_PUBKEY: '' }), acc.i) === '503 closed', 'R5 nor by another key, nor without one')
  ok(await tryIt(await fresh({ CLOSED: '' }), acc.i) === '404 not-found', 'R5 nor once the directory is open')
  const lived = await fresh({ CLOSED: '' }); await lived.setup(e, await Passkey.make()); lived.env.CLOSED = NO
  const into = await restore(b, lived, ['--go'])
  ok(into.code === 2 && /It is not empty/.test(into.out) && (await lived.store(e)).get('head'), 'R5 a directory that has lived is refused, at its log')
  ok(await tryIt(lived, acc.i) === '409 not-empty', 'R5 and so is an account that is there')
  // what only the directory itself can refuse, well signed: a chain that does not hold, and a locked account with something waiting
  const signed = async (change: (d: { state: Record<string, unknown>, locked: unknown }) => void) => {
    const d = JSON.parse(String(acc.i.body)); change(d)
    const [, id] = H.split('.'), body = JSON.stringify(d), k = await crypto.subtle.importKey('jwk', K.offline.restore, { name: 'Ed25519' }, false, ['sign'])
    const sig = Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, k, new TextEncoder().encode(await restoreText(NO, 'account', id, body)))).toString('base64url')
    const x = await fresh(), r = await x.raw(acc.u, { ...acc.i, body, headers: sigOf(`account.${id}.${sig}`) })
    return { said: `${r.status} ${(await r.json()).error ?? 'ok'}`, store: await x.store(e) }
  }
  const forged = await signed((d) => { const l = d.state['link:00000000'] as { ripSig: string }; l.ripSig = (l.ripSig[0] === 'A' ? 'B' : 'A') + l.ripSig.slice(1) })
  ok(/^400 chain-/.test(forged.said) && !forged.store.get('head'), `R5 a chain that does not verify is not taken, whoever signed the part (${forged.said})`)
  const lk = await signed((d) => { d.locked = { from: w.now, later: [w.now] }; d.state.pend = { kind: 'member', mailed: true, hash: 'x', ros: 'x', requestedAt: w.now, ripensAt: w.now + DAY, voidTok: 'x' } })
  ok(lk.said === '200 ok' && lk.store.get('locked') && !lk.store.get('pend'), `R5 a locked account keeps nothing waiting (${lk.said})`)
  // half a log, opened by mistake
  const half = await fresh(), first = parts.find((p) => String((p.i.headers as Record<string, string>)['x-bento-restore']).startsWith('log.'))!
  await half.raw(first.u, first.i); half.env.CLOSED = ''
  const hs = await half.setup(at('x'), await Passkey.make())
  ok((await half.api('GET', '/v1/log/info')).status === 500 && hs.status >= 500, 'R5 opened after half a log: the log refuses to go on, and nobody can set up')
}

// --- R6 and R7 ---
{
  const { b, w } = await start()
  for (const p of ['c1', 'c2']) await w.setup(at(p), await Passkey.make())
  await w.pass(3 * w.HOUR)
  const check = async (signers = K.offline.signers) => {
    writeFileSync(f('read.json'), JSON.stringify(b.read)); writeFileSync(f('public.json'), JSON.stringify({ signers }))
    const out: string[] = [], code = await main(['check', '--public', f('public.json'), '--read', f('read.json'), '--log', f('checked.json')], (s: string) => out.push(s), { vars: varsFor(b), fetchFn: b.fetch, now: w.now })
    return { code, bad: out.filter((l) => /^ {2}(FAIL|WARN)/.test(l)).join(' | ') }
  }
  await w.pass(25 * w.HOUR)
  let c = await check()
  ok(c.code === 0 && c.bad === '' && JSON.parse(readFileSync(f('checked.json'), 'utf8')).checked === w.now, `R6 a whole backup: every row holds, and the day is noted (${c.bad})`)
  const keep = new Map([...b.objects].map(([k, v]) => [k, [...v]])), back = () => { b.objects.clear(); for (const [k, v] of keep) b.objects.set(k, [...v]) }
  const names: { k: string, kind: string, key?: string }[] = []
  for (const [k, vs] of b.objects) { const o = await openObject(vs.at(-1).bytes, K.offline.signers[0].pub, k.slice(3), priv); names.push({ k, kind: o.value.kind, key: o.value.key }) }
  const acc = names.find((x) => x.kind === 'account')!.k
  b.objects.delete(acc); c = await check()
  ok(c.code === 1 && /every object of the directory's list is there .*, but not:/.test(c.bad), `R6 an object is missing: named (${c.bad.slice(0, 120)})`)
  back(); b.store(acc, new TextEncoder().encode('rubbish')); c = await check()
  ok(c.code === 1 && /but not: .*not a whole backup object/.test(c.bad), 'R6 rubbish on top: named')
  back(); { const v = b.objects.get(acc).at(-1); b.store(acc, v.bytes.slice(0, v.bytes.length >> 1)) } c = await check()
  ok(c.code === 1 && /not whole, or not signed/.test(c.bad), 'R6 half an object: named')
  back(); { const vs = b.objects.get(acc); b.objects.set(acc, vs.slice(0, 1)) } c = await check()
  ok(c.code === 1 && /as new as the list says, but not:/.test(c.bad), 'R6 only an old version is left: named')
  back(); { const vs = b.objects.get(acc); b.store(acc, vs[0].bytes) } c = await check()
  ok(c.code === 1 && /keeps for good is the newest one, but not of:/.test(c.bad), 'R6 an old write arrived last: named')
  back(); { const S = await signingKeys(K.online.BACKUP_SIGN_KEY, K.online.BACKUP_NAME_KEY), top = await openObject(b.objects.get(acc).at(-1).bytes, K.offline.signers[0].pub, acc.slice(3), priv); b.objects.get(acc).splice(-1, 0); const x = await sealObject(await backupKey(K.vars.BACKUP_KEY), S, { name: acc.slice(3), n: top.n + 7, at: w.now - 9 * w.HOUR }, top.value); b.store(acc, x, w.now - 9 * w.HOUR) } c = await check()
  ok(c.code === 1 && /no newer than the directory wrote it, but:/.test(c.bad), 'R6 a number above the list, there since before the list: named')
  back(); { const n0 = names.find((x) => x.kind === 'list')?.k ?? names[0].k; void n0; await w.pass(0); b.objects.get(acc).at(-1).at -= 3 * DAY } c = await check()
  ok(c.code === 0 && /clock and the provider's agree to a day, but not for:/.test(c.bad), 'R6 the two clocks differ by more than a day: said')
  for (const v of b.objects.get(acc)) v.at = Math.max(v.at, w.now - 2 * DAY)
  back(); w.now += 5 * DAY; c = await check(); w.now -= 5 * DAY
  ok(c.code === 1 && /at most two days old/.test(c.bad), 'R6 the directory has stopped writing: said')

  // R7: somebody with every online key writes one enormous number
  const S = await signingKeys(K.online.BACKUP_SIGN_KEY, K.online.BACKUP_NAME_KEY), BK = await backupKey(K.vars.BACKUP_KEY)
  const p1 = await openObject(b.objects.get(acc).at(-1).bytes, K.offline.signers[0].pub, acc.slice(3), priv), email = p1.value.key === await w.key(at('c1')) ? at('c1') : at('c2')
  b.store(acc, await sealObject(BK, S, { name: acc.slice(3), n: Number.MAX_SAFE_INTEGER, at: w.now }, { ...p1.value, state: {} }))
  c = await check()
  ok(c.code === 1 && /but jump:/.test(c.bad), 'R7 a number far above the ones before it: check names it')
  let r = await restore(b, null)
  ok(/NOT FOLLOWED: .* jumps from \d+ to 9007199254740991/.test(r.out) && r.state(email) === 'restored', 'R7 and a restore does not follow it, and says so')
  r = await restore(b, null, ['--follow', acc.slice(3)])
  ok(r.state(email) === '' && !/NOT FOLLOWED/.test(r.out), 'R7 but for --follow')
  back()
  // an old signing key, after its last day: judged by when the provider got it
  const next = await nextSigner(K.offline, w.now - w.HOUR)
  b.store(acc, await sealObject(BK, S, { name: acc.slice(3), n: p1.n + 1, at: w.now - 9 * DAY }, { ...p1.value, state: {} }))
  c = await check(next.offline.signers)
  writeFileSync(f('offline2.json'), JSON.stringify(next.offline))
  r = await restore(b, null, [], 'offline2.json')
  ok(c.code === 1 && /no longer counted when it arrived/.test(c.bad) && r.state(email) === 'restored', 'R7 an old signing key after its last day, with an earlier time written in: not counted, whatever it says')
  back()
  await w.pass(2 * w.HOUR)
  const day = new Date(w.now).toISOString().slice(0, 16).replace('T', ' ')
  await w.pass(w.HOUR); const extra = await Passkey.make(); await w.setup(at('c3'), extra); await w.pass(3 * w.HOUR)
  const top = async () => { const m = new Map<string, number>(); for (const [k, vs] of b.objects) for (const v of vs) m.set(k, Math.max(m.get(k) ?? 0, (await openObject(v.bytes, K.offline.signers[0].pub, k.slice(3), priv)).n)); return m }
  const before = await top(), arrivals = b.seq
  const { n } = await intoNew(w, b, ['--day', day])
  await n.setup(at('c4'), await Passkey.make()); await n.pass(26 * n.HOUR)
  const after = await top()
  let written = 0, above = true
  for (const [k, vs] of b.objects) for (const v of vs) if (Number(v.id.slice(4)) > arrivals && before.has(k)) { written++; if ((await openObject(v.bytes, K.offline.signers[0].pub, k.slice(3), priv)).n <= before.get(k)!) above = false }
  ok(written > 5 && above && [...before].every(([k, x]) => after.get(k)! >= x), `R7 after a restore to an older day every new write has a number above the highest there was (${written} writes)`)
  ok((await check()).code === 0, 'R7 and check finds the backup whole')
}

rmSync(dir, { recursive: true, force: true })
quiet(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
