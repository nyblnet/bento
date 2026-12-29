#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: the backup of accounts and log (server/directory/src/backup*.js, backup.mjs).
//
//   node scripts/test-directory-backup.ts
//
//   B1  one object: only the offline key opens it; whole, unchanged and under its own name, or refused; what a listing shows
//   B2  the S3 requests: AWS's published examples; the settings; every way a write can fail
//   B3  backup.mjs: keygen, and the probe of a bucket that is fit and of ones that are not
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-ignore: .js sources
import { backupKey, openObject, openingKey, readHeader, sealObject, signingKeys } from '../server/directory/src/backupseal.js'
// @ts-ignore
import { BackupError, backupMode, putObject, s3Request, storeConfig } from '../server/directory/src/backupstore.js'
// @ts-ignore
import { sigv4 } from '../server/directory/src/ses.js'
// @ts-ignore
import { main, mintBackupKeys, probeRows, reader } from '../server/directory/backup.mjs'
// @ts-ignore
import { s3Mock } from './lib/s3-mock.mjs'

let pass = 0, fail = 0
const ok = (c: unknown, m: string) => { if (c) pass++; else fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`) }
const thrown = async (f: () => unknown) => { try { await f(); return '' } catch (e) { return (e as Error).message || 'an error' } }
const text = (b: Uint8Array) => Buffer.from(b).toString('latin1')

const K = await mintBackupKeys(), other = await mintBackupKeys()
const key = await backupKey(K.vars.BACKUP_KEY), signer = await signingKeys(K.online.BACKUP_SIGN_KEY, K.online.BACKUP_NAME_KEY), priv = await openingKey(K.offline.open)
const name = await signer.name('account', 'k1')

// --- B1 ---
{
  const value = { head: { ros: 'ros.alice@example.com' }, n: [1, 2] }
  const o = await sealObject(key, signer, { name, n: 7, at: 1000 }, value)
  const back = await openObject(o, signer.pub, name, priv)
  ok(JSON.stringify(back) === JSON.stringify({ name, n: 7, at: 1000, value }), 'B1 the offline key opens it, with its number and time')
  const h = await readHeader(o, signer.pub, name)
  ok(h.n === 7 && h.at === 1000, 'B1 its number and time are read, and it is seen to be whole, without the offline key')
  ok((await thrown(async () => openObject(o, signer.pub, name, await openingKey(other.offline.open)))) === 'this key does not open it', 'B1 another offline key does not open it')
  for (const [half, mixed] of [['X25519', { x: K.offline.open.x, k: other.offline.open.k }], ['ML-KEM', { x: other.offline.open.x, k: K.offline.open.k }]] as const) {
    ok(await thrown(async () => openObject(o, signer.pub, name, await openingKey(mixed))), `B1 the ${half} half alone does not open it`)
  }
  ok(!/alice|example|ros\./.test(text(o)), 'B1 nothing of what is in it can be read off it')
  const bad: string[] = []
  for (const at of [0, 20, h.length + 5, o.length - 70, o.length - 1]) { const c = o.slice(); c[at] ^= 1; if (!(await thrown(() => readHeader(c, signer.pub, name)))) bad.push(`byte ${at}`) }
  for (const n of [0, 10, 900, o.length >> 1, o.length - 1]) if (!(await thrown(() => readHeader(o.slice(0, n), signer.pub, name)))) bad.push(`cut at ${n}`)
  ok(!bad.length, `B1 one changed byte, or half an object, is refused without the offline key (${bad.join(', ') || 'all 10'})`)
  ok((await thrown(() => readHeader(o, signer.pub, 'A'.repeat(43)))) === 'stored under another name', 'B1 an object moved to another name is refused')
  const forged = await sealObject(key, await signingKeys(other.online.BACKUP_SIGN_KEY, other.online.BACKUP_NAME_KEY), { name, n: 8, at: 1 }, value)
  ok(/not signed by this directory/.test(await thrown(() => readHeader(forged, signer.pub, name))), 'B1 anybody can encrypt to the public key, but not in this directory\'s name')
  const sizes = await Promise.all([10, 5000, 8000, 8300, 30000].map(async (n) => (await sealObject(key, signer, { name, n: 1, at: 1 }, 'x'.repeat(n))).length))
  ok(sizes[0] === sizes[1] && sizes[1] === sizes[2] && sizes[3] > sizes[2] && new Set(sizes).size === 3, `B1 a listing shows size steps, not sizes (${sizes.join(', ')})`)
  const again = await sealObject(key, signer, { name, n: 7, at: 1000 }, value)
  ok(text(again) !== text(o) && text(again.slice(h.length, h.length + 64)) !== text(o.slice(h.length, h.length + 64)), 'B1 the same state sealed twice is two different objects: a fresh key each')
  const s2 = await signingKeys(other.online.BACKUP_SIGN_KEY, other.online.BACKUP_NAME_KEY)
  ok(name === (await signer.name('account', 'k1')) && name !== (await signer.name('account', 'k2')) && name !== (await signer.name('log', 'k1')) && name !== (await s2.name('account', 'k1')), 'B1 a name is the same for the same account, and nobody without the key can work it out')
  const s3 = await signingKeys(other.online.BACKUP_SIGN_KEY, K.online.BACKUP_NAME_KEY)
  ok((await s3.name('account', 'k1')) === name && s3.pub !== signer.pub, 'B1 another signing key gives the same names')
  const by3 = await sealObject(key, s3, { name, n: 9, at: 1 }, value)
  ok((await readHeader(by3, [signer.pub, s3.pub], name)).by === s3.pub && (await thrown(() => readHeader(by3, [signer.pub], name))) !== '', 'B1 a list of signing keys: it says which one signed, and one that is not listed is refused')
  for (const x of [{ name: 'short', n: 1, at: 1 }, { name, n: 0, at: 1 }, { name, n: 1.5, at: 1 }, { name, n: 1, at: undefined }]) ok(await thrown(() => sealObject(key, signer, x as never, 1)), `B1 no object is made with ${JSON.stringify(x).slice(0, 40)}`)
  for (const t of ['', 'AAAA', undefined, K.vars.BACKUP_KEY.slice(0, -4)]) ok(await thrown(() => backupKey(t)), `B1 BACKUP_KEY ${JSON.stringify(t)?.slice(0, 12)} is refused`)
}

// --- B2 ---
{
  // docs.aws.amazon.com, "Signature Calculations for the Authorization Header (SigV4)", its three examples
  const ex = { region: 'us-east-1', service: 's3', keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', amzDate: '20130524T000000Z' }
  const empty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', host = 'examplebucket.s3.amazonaws.com'
  const sig = async (o: object) => (await sigv4({ ...ex, body: '', ...o })).signature
  ok((await sig({ method: 'GET', path: '/test.txt', headers: { host, range: 'bytes=0-9', 'x-amz-content-sha256': empty, 'x-amz-date': ex.amzDate } })) === 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41', 'B2 AWS\'s example for reading an object gives AWS\'s signature')
  ok((await sig({ method: 'GET', path: '/', query: 'max-keys=2&prefix=J', headers: { host, 'x-amz-content-sha256': empty, 'x-amz-date': ex.amzDate } })) === '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7', 'B2 AWS\'s example for a listing gives AWS\'s signature')

  const b = s3Mock()
  const env = { BACKUP_ENDPOINT: 'https://s3.example.eu', BACKUP_REGION: b.region, BACKUP_BUCKET: b.bucket, BACKUP_ACCESS_KEY_ID: b.write.keyId, BACKUP_SECRET_ACCESS_KEY: b.write.secret, BACKUP_FETCH: b.fetch }
  const store = storeConfig(env), bytes = new TextEncoder().encode('object')
  const put = async (ms?: number, e: object = env) => { const t = performance.now(); try { await putObject(e, storeConfig(e), name, bytes, ms); return { done: true, ms: performance.now() - t } } catch (x) { return { done: false, unknown: (x as { unknown: boolean }).unknown, is: x instanceof BackupError, text: (x as Error).message, ms: performance.now() - t } } }
  ok((await put()).done && text(b.objects.get(`v1/${name}`)[0].bytes) === 'object', 'B2 a write arrives, signed, under its name')
  const S = (s: number, c = 'X') => async () => new Response(`<Error><Code>${c}</Code><Message>secret text</Message></Error>`, { status: s })
  for (const [what, f, unknown] of [['the key was withdrawn', S(403, 'InvalidAccessKeyId'), false], ['the bucket is full', S(507, 'InsufficientStorage'), true], ['the provider is down', S(503, 'SlowDown'), true], ['a redirect', S(307, 'TemporaryRedirect'), false], ['201 is not 200', S(201), false], ['no connection', async () => { throw new Error('ECONNREFUSED') }, true]] as const) {
    b.fault = f as never
    const r = await put()
    ok(!r.done && r.is && r.unknown === unknown && !/secret/.test(r.text!), `B2 ${what}: not done, ${unknown ? 'it may still arrive' : 'refused'} ("${r.text}")`)
  }
  let aborted = false
  b.fault = ((_: unknown, i: RequestInit) => new Promise((_r, no) => { i.signal!.addEventListener('abort', () => { aborted = true; no(new Error('aborted')) }) })) as never
  const slow = await put(80)
  ok(!slow.done && slow.unknown && slow.ms < 1000 && aborted, `B2 no answer: given up at the limit, the request is cut (${Math.round(slow.ms)} ms, "${slow.text}")`)
  b.fault = (() => new Promise(() => {})) as never // a connection that ignores the abort
  ok(!(await put(80)).done, 'B2 a connection that ignores being cut does not hold anybody either')
  b.fault = null
  const wrong = { ...env, BACKUP_SECRET_ACCESS_KEY: 'another-secret-of-some-length' }
  ok(/403 SignatureDoesNotMatch/.test((await put(500, wrong)).text!), 'B2 the mock checks signatures: a wrong secret is refused')
  ok((await s3Request(store, { method: 'GET', path: `v1/${name}`, fetchFn: b.fetch })).status === 403 && (await s3Request(store, { method: 'DELETE', path: `v1/${name}`, fetchFn: b.fetch })).status === 403, 'B2 the write key can neither read nor delete')

  for (const [k, x] of [['BACKUP_ENDPOINT', 'http://s3.example.eu'], ['BACKUP_ENDPOINT', 'https://s3.example.eu/x'], ['BACKUP_ENDPOINT', 'https://a@s3.example.eu'], ['BACKUP_ENDPOINT', 'http://127.0.0.1:9000'], ['BACKUP_REGION', ''], ['BACKUP_BUCKET', 'a/b'], ['BACKUP_ACCESS_KEY_ID', ''], ['BACKUP_SECRET_ACCESS_KEY', 'kurz']]) {
    const m = await thrown(() => storeConfig({ ...env, [k]: x }))
    ok(m === `backup: config ${k}`, `B2 ${k} "${x}" is refused, and only the field is named`)
  }
  ok(!(await thrown(() => storeConfig({ ...env, BACKUP_ENDPOINT: 'http://127.0.0.1:9000', DEV: '1', MAILER: 'log' }))), 'B2 a bucket on this computer: only for a local directory')
  const modes = await Promise.all([undefined, '', 'On', 'true', 'no'].map((m) => thrown(() => backupMode({ BACKUP: m }))))
  ok(modes.every(Boolean) && backupMode({ BACKUP: 'on' }) === 'on' && backupMode({ BACKUP: 'off' }) === 'off', 'B2 only the exact words "on" and "off" count; a missing or misspelled BACKUP is an error, never off')

  // the reading side: every version, over more than one page
  const many = s3Mock({ page: 3 })
  for (let i = 0; i < 8; i++) many.store(`v1/${await signer.name('x', String(i % 5))}`, bytes)
  many.store('other/thing', bytes)
  const vs = await reader({ ...env, BACKUP_BUCKET: many.bucket }, many.read, many.fetch).versions()
  ok(vs.length === 8 && new Set(vs.map((v: { id: string }) => v.id)).size === 8 && vs.filter((v: { latest: boolean }) => v.latest).length === 5, `B2 the listing is read to its end, page by page (${vs.length} versions)`)
}

// --- B3 ---
const dir = mkdtempSync(join(tmpdir(), 'bento-backup-'))
try {
  const out: string[] = [], log = (s: string) => { out.push(s) }
  ok((await main(['keygen', '--out', join(dir, 'k')], log)) === 0, 'B3 keygen mints its files')
  const off = readFileSync(join(dir, 'k/backup-offline.json'), 'utf8'), on = readFileSync(join(dir, 'k/backup-online.json'), 'utf8')
  const o = JSON.parse(off), sk = JSON.parse(JSON.parse(on).BACKUP_SIGN_KEY)
  ok([o.open.x, o.open.k, o.restore.d, sk.d].every((s) => typeof s === 'string' && s.length > 40 && !out.join('\n').includes(s)), 'B3 no private key is printed')
  ok(!on.includes(o.open.x) && !on.includes(o.open.k) && !on.includes(o.restore.d) && !off.includes(sk.d), 'B3 the online file holds nothing that opens a backup or signs a restore, and the offline one not the online key')
  ok([0o600, 0o600].every((m, i) => (statSync(join(dir, ['k/backup-offline.json', 'k/backup-online.json'][i])).mode & 0o777) === m), 'B3 both files are for their owner only')
  ok((await main(['keygen', '--out', join(dir, 'k')], log)) === 2 && readFileSync(join(dir, 'k/backup-offline.json'), 'utf8') === off, 'B3 a second keygen never writes over a key')
  ok((await main(['keygen'], log)) === 2 && (await main([], log)) === 2 && (await main(['probe'], log)) === 2, 'B3 a wrong call says how, and does nothing')

  const nx = (last: string, to: string) => main(['newsign', '--offline', join(dir, 'k/backup-offline.json'), '--last', last, '--out', join(dir, to)], log)
  ok((await nx('gestern', 'x')) === 2 && (await nx('2027-03-01', 'k2')) === 0, 'B3 newsign wants a day, and writes new files')
  const o2 = JSON.parse(readFileSync(join(dir, 'k2/backup-offline.json'), 'utf8')), n2 = JSON.parse(readFileSync(join(dir, 'k2/backup-online.json'), 'utf8'))
  ok(o2.signers.length === 2 && o2.signers[0].pub === o.signers[0].pub && o2.signers[0].last === Date.parse('2027-03-02') && o2.signers[1].last === null && JSON.parse(n2.BACKUP_SIGN_KEY).x === o2.signers[1].pub, 'B3 the old signing key counts to the end of its last day, the new one from now on')
  ok(n2.BACKUP_NAME_KEY === JSON.parse(on).BACKUP_NAME_KEY && o2.BACKUP_NAME_KEY === n2.BACKUP_NAME_KEY && o2.BACKUP_KEY === o.BACKUP_KEY && JSON.stringify(o2.open) === JSON.stringify(o.open) && readFileSync(join(dir, 'k/backup-offline.json'), 'utf8') === off, 'B3 the names\' key and what opens the backups stay the same, and the old files are not touched')

  const no = (more: string[], to: string) => main(['newoffline', '--public', join(dir, 'k2/backup-public.json'), '--online', join(dir, 'k2/backup-online.json'), ...more, '--out', join(dir, to)], log)
  ok((await no(['--offline', join(dir, 'k2/backup-offline.json')], 'k3')) === 0 && (await no([], 'k4')) === 0 && (await main(['newoffline', '--out', join(dir, 'k5')], log)) === 2, 'B3 newoffline works with the old offline file and without it')
  const o3 = JSON.parse(readFileSync(join(dir, 'k3/backup-offline.json'), 'utf8')), o4 = JSON.parse(readFileSync(join(dir, 'k4/backup-offline.json'), 'utf8'))
  ok(JSON.stringify([o3.signers, o3.BACKUP_NAME_KEY, o4.signers, o4.BACKUP_NAME_KEY]) === JSON.stringify([o2.signers, o2.BACKUP_NAME_KEY, o2.signers, o2.BACKUP_NAME_KEY]) && readFileSync(join(dir, 'k3/backup-online.json'), 'utf8') === readFileSync(join(dir, 'k2/backup-online.json'), 'utf8') && new Set([o2, o3, o4].map((x) => x.BACKUP_KEY)).size === 3 && new Set([o2, o3, o4].map((x) => x.RESTORE_PUBKEY)).size === 3, 'B3 the signing keys and the names\' key stay, the offline key and the restore key are new')
  ok(JSON.stringify(o3.before) === JSON.stringify([o2.open]) && o4.before === undefined && !out.join('\n').includes(o3.open.x) && !out.join('\n').includes(o3.restore.d), 'B3 the old key is kept beside the new one only when it was given; none is printed')
  ok((await main(['newoffline', '--public', join(dir, 'k/backup-public.json'), '--online', join(dir, 'k2/backup-online.json'), '--out', join(dir, 'k6')], log)) === 2, 'B3 files of two states of the keys are refused')

  const b = s3Mock(), vars = { ...K.vars, BACKUP_ENDPOINT: 'https://s3.example.eu', BACKUP_REGION: b.region, BACKUP_BUCKET: b.bucket }
  const secretsOf = (m: ReturnType<typeof s3Mock>) => ({ ...K.online, BACKUP_ACCESS_KEY_ID: m.write.keyId, BACKUP_SECRET_ACCESS_KEY: m.write.secret })
  const probe = async (m: ReturnType<typeof s3Mock>) => probeRows({ vars, secrets: secretsOf(m), read: m.read, fetchFn: m.fetch }) as Promise<Array<{ state: string, text: string }>>
  const failed = async (m: ReturnType<typeof s3Mock>) => (await probe(m)).filter((r) => r.state === 'FAIL').map((r) => r.text).join(' | ')
  const good = await probe(b)
  ok(good.every((r) => r.state !== 'FAIL') && good.filter((r) => r.state === 'ok').length === 8 && good.some((r) => r.state === 'NOT RUN' && /in the EU/.test(r.text)), `B3 a fit bucket: 8 rows hold, and what no request can show is said (${good.map((r) => r.state).join(' ')})`)
  let m = s3Mock({ lifecycleDays: 0 }); const never = (await probe(m)).find((r) => /rule for replaced versions/.test(r.text))
  ok(never?.state === 'NOT RUN', 'B3 no rule for replaced versions: said, to be looked at')
  m = s3Mock({ lifecycleDays: 90 }); ok(/after 30 days \(the bucket says 90\)/.test(await failed(m)), 'B3 versions kept 90 days: not fit')
  m = s3Mock(); m.write.may.push('DELETE'); ok(/^the write key cannot delete/.test(await failed(m)), 'B3 a write key that can delete: not fit')
  m = s3Mock(); m.write.may.push('GET'); ok(/^the write key cannot read/.test(await failed(m)), 'B3 a write key that can read: not fit')
  m = s3Mock(); m.read.may.push('PUT'); ok(/^the reading key cannot write/.test(await failed(m)), 'B3 a reading key that can write: not fit')
  m = s3Mock(); { const st = m.store; m.store = (k: string, x: Uint8Array) => { m.objects.delete(k); st(k, x) } } ok(/stays as a version \(1 versions\)/.test(await failed(m)), 'B3 a bucket without versions: not fit')
  writeFileSync(join(dir, 's.json'), JSON.stringify(secretsOf(b))); writeFileSync(join(dir, 'r.json'), JSON.stringify(b.read)); out.length = 0
  ok((await main(['probe', '--secrets', join(dir, 's.json'), '--read', join(dir, 'r.json')], log, { vars, fetchFn: b.fetch })) === 0 && !out.join('\n').includes(b.write.secret) && !out.join('\n').includes(b.read.secret), 'B3 the command says so, and prints no key')
} finally { rmSync(dir, { recursive: true, force: true }) }

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
