#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The backup of accounts and log, on the OWNER's side (src/backup.js is the
// directory's; README, "The backup"). Needs a Node with ML-KEM-768 in
// WebCrypto (24.7 or later, .nvmrc).
//
//   node server/directory/backup.mjs keygen --out <offline dir>
//       mints three files (mode 0600, never over a file):
//         backup-offline.json  opens every backup and signs a restore. It is
//                              NEVER online, and there are two copies of it.
//         backup-online.json   the directory's signing key and the names' key, two secrets
//         backup-public.json   the signing keys' public halves, for `check`
//       and prints the lines for wrangler.toml. It never prints a private key.
//   node server/directory/backup.mjs newsign --offline <f> --last <YYYY-MM-DD> --out <new offline dir>
//       another signing key, for a directory whose secrets may be known: the
//       same three files, new. The offline one lists every signing key there was;
//       the one until now counts for nothing the bucket took after --last
//       (that day still counts, UTC). The names' key stays: another would leave
//       every object there is under its old name, deleted accounts too.
//   node server/directory/backup.mjs newoffline --public <f> --online <f> [--offline <old f>] --out <new offline dir>
//       another offline key (lost, or known to somebody); the signing keys and
//       the names' key stay. With --offline the new file keeps the old key
//       beside its own, and opens what was written before the change too.
//   node server/directory/backup.mjs probe --secrets <f> --read <f> [--toml wrangler.toml]
//       tests the REAL bucket before the deploy: what the provider has to
//       offer, tried with both keys. It writes one small object with nothing
//       in it, twice.
//   node server/directory/backup.mjs check --public <f> --read <f> [--log <f>]
//       reads the whole bucket and says whether every object is there, whole,
//       signed and new. No offline key. --log notes the day for where.mjs, which
//       says STOP once the last good check is more than 14 days old.
//   node server/directory/backup.mjs restore --offline <f> --read <f> --number <restore number>
//        (--seen <checkpoint file> | --unseen) [--day "YYYY-MM-DD HH:MM"] [--follow <name>] [--report <f>] [--go]
//       what a restore would write (nothing is sent without --go). README,
//       "Restore", has the order: the directory must be empty and closed first.
//       --seen is the newest checkpoint kept outside (where.mjs --log --keep);
//       --unseen says there is none. --report writes the accounts, by address,
//       to a file (mode 0600), never over one; the screen shows counts only.
//
// --read is the reading key's file: {"keyId": "...", "secret": "..."}; the
// place is wrangler.toml's. A key's value never reaches a message.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { b64uEnc } from '../../kernel/src/statements.ts'
import { backupKey, cat, openingKey, openObject, sealObject, signingKeys } from './src/backupseal.js'
import { errorCode, PREFIX, s3Request, storeConfig } from './src/backupstore.js'
import { tomlVars } from './preflight.mjs'
import { DIRECTORY_ORIGIN } from '../../scripts/lib/id-origins.mjs'
import { RESTORE_HEADER, RESTORE_NO, RESTORE_PATH, restoreText } from './src/restore.js'
import { checkRows, plan, readBucket } from './restore.mjs'

const TOML = fileURLToPath(new URL('./wrangler.toml', import.meta.url))
/** Replaced versions are kept this long: the backup's history, and how long a deleted account can still be in it. */
export const HISTORY_DAYS = 30

const ed = async () => {
  const p = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']), j = await crypto.subtle.exportKey('jwk', p.privateKey)
  return { kty: 'OKP', crv: 'Ed25519', d: j.d, x: j.x }
}
/** Fresh keys: { offline, online, vars }. */
export async function mintBackupKeys() {
  const x = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])
  const k = await crypto.subtle.generateKey({ name: 'ML-KEM-768' }, true, ['encapsulateBits', 'decapsulateBits'])
  const raw = async (f, key) => new Uint8Array(await crypto.subtle.exportKey(f, key))
  const restore = await ed(), sign = await ed(), names = b64uEnc(crypto.getRandomValues(new Uint8Array(32)))
  const vars = { BACKUP_KEY: b64uEnc(cat(await raw('raw', x.publicKey), await raw('raw-public', k.publicKey))), RESTORE_PUBKEY: restore.x }
  return {
    offline: { what: 'bento/id backup, OFFLINE key: opens every backup and signs a restore', open: { x: b64uEnc(await raw('pkcs8', x.privateKey)), k: b64uEnc(await raw('raw-seed', k.privateKey)) }, restore, signers: [{ pub: sign.x, last: null }], BACKUP_NAME_KEY: names, ...vars },
    online: { BACKUP_SIGN_KEY: JSON.stringify(sign), BACKUP_NAME_KEY: names },
    vars,
  }
}

const json = (path, ok, what) => {
  let j = null
  try { j = JSON.parse(readFileSync(path, 'utf8')) } catch { /* refused below */ }
  if (!j || !ok(j)) throw new Error(`${path} is not ${what}`)
  return j
}
export const readOffline = (path) => json(path, (j) => j.open && j.restore && Array.isArray(j.signers) && j.signers.length > 0 && j.signers.every((s) => typeof s?.pub === 'string' && (s.last === null || Number.isSafeInteger(s.last))) && typeof j.BACKUP_NAME_KEY === 'string' && typeof j.BACKUP_KEY === 'string', 'a file backup.mjs keygen wrote (the offline one)')

/** The bucket as the reading key sees it. `fetchFn` is a rig's. */
export function reader(vars, key, fetchFn = fetch) {
  const env = { ...vars, READ_ID: key.keyId, READ_SECRET: key.secret }
  const store = storeConfig(env, { keyId: 'READ_ID', secret: 'READ_SECRET' })
  const get = async (path, query) => {
    const r = await s3Request(store, { method: 'GET', path, query, fetchFn, signal: AbortSignal.timeout(60_000) })
    if (r.status !== 200) throw Object.assign(new Error(`reading the bucket: ${r.status} ${errorCode((await r.text()).slice(0, 4096))}`), { status: r.status })
    return r
  }
  return {
    store,
    /** Every version of every object, newest first within a name: [{ name, id, latest, at, size }]. */
    async versions() {
      const out = [], tag = (s, t) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(s)?.[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&')
      let next = {}
      for (;;) {
        const x = await (await get('', { versions: '', prefix: PREFIX, ...next })).text()
        for (const [, v] of x.matchAll(/<Version>([\s\S]*?)<\/Version>/g)) {
          const key = tag(v, 'Key')
          if (key?.startsWith(PREFIX)) out.push({ name: key.slice(PREFIX.length), id: tag(v, 'VersionId'), latest: tag(v, 'IsLatest') === 'true', at: Date.parse(tag(v, 'LastModified')), size: Number(tag(v, 'Size')) })
        }
        if (tag(x, 'IsTruncated') !== 'true') return out
        const km = tag(x, 'NextKeyMarker'), vm = tag(x, 'NextVersionIdMarker')
        // never a listing that quietly ends early: missing accounts would look like none
        if (!km || (km === next['key-marker'] && vm === next['version-id-marker'])) throw new Error('reading the bucket: the listing does not go on')
        next = { 'key-marker': km, ...(vm ? { 'version-id-marker': vm } : {}) }
      }
    },
    async read(name, id) { return new Uint8Array(await (await get(PREFIX + name, id ? { versionId: id } : {})).arrayBuffer()) },
    async lifecycle() { return (await get('', { lifecycle: '' })).text() },
  }
}

/** What the provider has to offer, each tried on the bucket: [{ state, text }]. */
export async function probeRows({ vars, secrets, read, fetchFn = fetch }) {
  const rows = [], add = (state, text) => rows.push({ state, text })
  const env = { ...vars, ...secrets }
  const w = storeConfig(env), r = reader(vars, read, fetchFn)
  if (w.keyId === r.store.keyId) add('FAIL', 'the write key and the reading key are one key')
  const key = await backupKey(env.BACKUP_KEY), signer = await signingKeys(env.BACKUP_SIGN_KEY, env.BACKUP_NAME_KEY)
  const name = await signer.name('probe', 'probe'), path = PREFIX + name
  const ask = async (store, method, bytes) => (await s3Request(store, { method, path, ...(bytes ? { body: bytes } : {}), fetchFn, signal: AbortSignal.timeout(20_000) })).status
  const one = await sealObject(key, signer, { name, n: 1, at: Date.now() }, { probe: 1 }), two = await sealObject(key, signer, { name, n: 2, at: Date.now() }, { probe: 2 })
  const took = []
  for (const b of [one, two]) { const t = performance.now(); const s = await ask(w, 'PUT', b); took.push(Math.round(performance.now() - t)); if (s !== 200) { add('FAIL', `the write key can write (${s})`); return rows } }
  add('ok', `the write key can write (${took.join(' and ')} ms from here)`)
  const of = async (n) => (await r.versions()).filter((v) => v.name === n)
  let vs
  try { vs = await of(name) } catch (e) { add('FAIL', `the reading key can list versions: ${e.message}`); return rows }
  add(vs.length >= 2 && new Set(vs.map((v) => v.id)).size === vs.length ? 'ok' : 'FAIL', `a replaced object stays as a version (${vs.length} versions)`)
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
  try {
    const back = await Promise.all(vs.slice(0, 2).map((v) => r.read(name, v.id)))
    add(back.length === 2 && back.some((b) => same(b, one)) && back.some((b) => same(b, two)) ? 'ok' : 'FAIL', 'both versions read back as they were written')
  } catch (e) { add('FAIL', `both versions read back: ${e.message}`) }
  const no = async (store, method, text, bytes) => { const s = await ask(store, method, bytes); add(s === 403 || s === 401 ? 'ok' : 'FAIL', `${text} (${s})`) }
  await no(r.store, 'PUT', 'the reading key cannot write', two)
  await no(w, 'GET', 'the write key cannot read')
  await no(w, 'DELETE', 'the write key cannot delete')
  try {
    const x = await r.lifecycle(), rules = [...x.matchAll(/<Rule>([\s\S]*?)<\/Rule>/g)].map((m) => m[1]).filter((s) => /<Status>Enabled<\/Status>/.test(s))
    const days = rules.map((s) => Number(/<NoncurrentVersionExpiration>[\s\S]*?<NoncurrentDays>(\d+)<\/NoncurrentDays>/.exec(s)?.[1])).filter(Boolean)
    add(days.length === 1 && days[0] === HISTORY_DAYS ? 'ok' : 'FAIL', `replaced versions go after ${HISTORY_DAYS} days (the bucket says ${days.join(', ') || 'never'})`)
    add(rules.some((s) => /<Expiration>/.test(s)) ? 'FAIL' : 'ok', 'no rule removes what is current')
  } catch (e) { add('NOT RUN', `the bucket's rule for replaced versions could not be read (${e.message}): look at it at the provider, ${HISTORY_DAYS} days for replaced versions, nothing for current ones`) }
  add('NOT RUN', 'that the provider keeps the bucket in the EU: no request can show it, the contract does')
  return rows
}

/** The same keys with another signing key; the one until now counts up to `last` (ms). */
export async function nextSigner(offline, last) {
  const sign = await ed(), vars = { BACKUP_KEY: offline.BACKUP_KEY, RESTORE_PUBKEY: offline.RESTORE_PUBKEY }
  return {
    offline: { ...offline, signers: [...offline.signers.map((s) => ({ ...s, last: s.last ?? last })), { pub: sign.x, last: null }] },
    online: { BACKUP_SIGN_KEY: JSON.stringify(sign), BACKUP_NAME_KEY: offline.BACKUP_NAME_KEY }, vars,
  }
}

/**
 * Another offline key for the same directory: `online` and `signers` stay. `old`, the offline file until now if there
 * is one, gives its key to `before`: what opens the versions from before the change.
 */
export async function nextOffline(online, signers, old = null) {
  const k = await mintBackupKeys(), sign = JSON.parse(online.BACKUP_SIGN_KEY)
  if (signers.at(-1)?.pub !== sign.x) throw new Error('the public file and the online one are not of one directory: the last signing key differs')
  if (old && old.signers.at(-1)?.pub !== sign.x) throw new Error('the old offline file and the online one are not of one directory: the last signing key differs')
  return { offline: { ...k.offline, signers, BACKUP_NAME_KEY: online.BACKUP_NAME_KEY, ...(old ? { before: [old.open, ...(old.before ?? [])] } : {}) }, online: { BACKUP_SIGN_KEY: online.BACKUP_SIGN_KEY, BACKUP_NAME_KEY: online.BACKUP_NAME_KEY }, vars: k.vars }
}

/** Write a plan into the directory at `origin`, the log first, each part signed. Can be run again: what is there already is answered so. */
export async function send(p, restoreKey, no, origin, fetchFn) {
  const key = await crypto.subtle.importKey('jwk', restoreKey, { name: 'Ed25519' }, false, ['sign']), te = new TextEncoder()
  let sent = 0
  const put = async (kind, id, data) => {
    const body = JSON.stringify(data)
    const sig = b64uEnc(new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, te.encode(await restoreText(no, kind, id, body)))))
    const r = await fetchFn(origin + RESTORE_PATH, { method: 'POST', body, headers: { 'content-type': 'text/plain', [RESTORE_HEADER]: `${kind}.${id}.${sig}` }, redirect: 'manual' })
    if (r.status !== 200) throw new Error(`the directory answered ${r.status} ${(await r.text()).slice(0, 100)} to ${kind} ${id.slice(0, 12)}, after ${sent} parts. ${r.status === 409 ? 'It is not empty' : r.status === 404 ? 'It is not closed for a restore' : 'The same command goes on where it stopped'}`)
    await r.arrayBuffer()
    sent++
  }
  const { leaves, genesis, vkey, notes, at, n } = p.log
  for (let i = 0; i < leaves.length; i += 1000) await put('log', String(i), { leaves: leaves.slice(i, i + 1000), genesis, vkey })
  await put('logend', 'end', { size: leaves.length, notes, cpAt: at, n })
  await put('incidents', 'all', p.incidents)
  await put('numbers', 'all', { listN: p.listN })
  for (let i = 0; i < p.accounts.length; i += 4) await Promise.all(p.accounts.slice(i, i + 4).map((a) => put('account', a.key, a)))
  return sent
}

async function writeKeys(k, dir, log) {
  // the pair opens what it sealed, before anybody relies on it
  const signer = await signingKeys(k.online.BACKUP_SIGN_KEY, k.online.BACKUP_NAME_KEY), name = await signer.name('probe', 'keygen')
  const back = await openObject(await sealObject(await backupKey(k.vars.BACKUP_KEY), signer, { name, n: 1, at: 1 }, 'keygen'), k.offline.signers.at(-1).pub, name, await openingKey(k.offline.open))
  if (back.value !== 'keygen') throw new Error('the new key does not open what it sealed')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [f, v] of [['backup-offline.json', k.offline], ['backup-online.json', k.online], ['backup-public.json', { signers: k.offline.signers }]]) {
    const path = join(dir, f)
    try { writeFileSync(path, JSON.stringify(v, null, 2) + '\n', { mode: 0o600, flag: 'wx' }) } catch { throw new Error(`${path} exists or cannot be created`) }
    log(`wrote ${path} (mode 0600)`)
  }
  log('backup-offline.json is the ONLY thing that opens a backup: two copies, two places, never online.')
  log('wrangler.toml, [vars]:')
  for (const [n, v] of Object.entries(k.vars)) log(`${n} = "${v}"`)
  return 0
}

export async function main(argv, log = console.log, io = {}) {
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const usage = () => { log('usage: backup.mjs keygen --out <offline dir> | newsign --offline <file> --last <YYYY-MM-DD> --out <new offline dir> | newoffline --public <file> --online <file> [--offline <old file>] --out <new offline dir> | probe --secrets <file> --read <file> [--toml <file>] | check --public <file> --read <file> [--log <file>] | restore --offline <file> --read <file> --number <n> (--seen <file> | --unseen) [--day <UTC>] [--follow <name>] [--report <file>] [--go]'); return 2 }
  try {
    if (argv[0] === 'keygen') {
      const dir = opt('--out')
      if (!dir || dir.startsWith('--')) return usage()
      return await writeKeys(await mintBackupKeys(), dir, log)
    }
    if (argv[0] === 'newsign') {
      const [f, last, dir] = [opt('--offline'), opt('--last'), opt('--out')]
      const day = /^\d{4}-\d\d-\d\d$/.test(last ?? '') ? Date.parse(`${last}T00:00:00Z`) : NaN
      if (!f || !dir || dir.startsWith('--') || Number.isNaN(day)) return usage()
      return await writeKeys(await nextSigner(readOffline(f), day + 86_400_000), dir, log)
    }
    if (argv[0] === 'newoffline') {
      const [p, o, f, dir] = [opt('--public'), opt('--online'), opt('--offline'), opt('--out')]
      if (!p || !o || !dir || dir.startsWith('--') || (argv.includes('--offline') && !f)) return usage()
      const code = await writeKeys(await nextOffline(json(o, (j) => typeof j.BACKUP_SIGN_KEY === 'string' && typeof j.BACKUP_NAME_KEY === 'string', 'the online file backup.mjs keygen wrote'), json(p, (j) => Array.isArray(j.signers) && j.signers.length > 0, 'the public file backup.mjs keygen wrote').signers, f ? readOffline(f) : null), dir, log)
      log(f ? 'It opens what the old key opened, too.' : 'Without --offline: what was written before the change is closed to it.')
      return code
    }
    if (argv[0] === 'probe') {
      const [s, r] = [opt('--secrets'), opt('--read')]
      if (!s || !r) return usage()
      const { vars } = tomlVars(readFileSync(opt('--toml') ?? TOML, 'utf8'))
      const rows = await probeRows({ vars: { ...vars, ...io.vars }, secrets: json(s, (j) => typeof j.BACKUP_SIGN_KEY === 'string', 'the secrets file (preflight.mjs secrets)'), read: json(r, (j) => typeof j.keyId === 'string' && typeof j.secret === 'string', 'a reading key file {"keyId", "secret"}'), fetchFn: io.fetchFn })
      for (const x of rows) log(`  ${x.state.padEnd(7)}  ${x.text}`)
      const bad = rows.filter((x) => x.state === 'FAIL').length
      log(bad ? `\nNOT FIT: ${bad} row(s) failed` : '\nthe bucket does what the backup needs, but for what is NOT RUN above')
      return bad ? 1 : 0
    }
    const readKey = (f) => json(f, (j) => typeof j.keyId === 'string' && typeof j.secret === 'string', 'a reading key file {"keyId", "secret"}')
    const vars = { ...tomlVars(readFileSync(opt('--toml') ?? TOML, 'utf8')).vars, ...io.vars }
    if (argv[0] === 'check') {
      const [p, r, l] = [opt('--public'), opt('--read'), opt('--log')]
      if (!p || !r) return usage()
      const { signers } = json(p, (j) => Array.isArray(j.signers) && j.signers.length > 0, 'the public file backup.mjs keygen wrote')
      const now = io.now ?? Date.now(), rows = checkRows(await readBucket(reader(vars, readKey(r), io.fetchFn), signers, { wait: io.wait }), now)
      for (const x of rows) log(`  ${x.state.padEnd(4)}  ${x.text}`)
      const good = !rows.some((x) => x.state === 'FAIL')
      if (l && good) writeFileSync(l, JSON.stringify({ checked: now }) + '\n')
      log(good ? '\nthe backup is whole' : '\nTHE BACKUP IS NOT WHOLE: RUNBOOK.md, "The backup", says what to do. Replaced versions are gone after 30 days')
      return good ? 0 : 1
    }
    if (argv[0] === 'restore') {
      const [f, r, no, seen, day, to] = ['--offline', '--read', '--number', '--seen', '--day', '--to'].map(opt), unseen = argv.includes('--unseen')
      const at = day === undefined ? Infinity : Date.parse(`${day.replace(' ', 'T')}Z`)
      if (!f || !r || !RESTORE_NO.test(no ?? '') || !!seen === unseen || Number.isNaN(at)) return usage()
      if (to !== undefined && !/^http:\/\/127\.0\.0\.1:\d+$/.test(to)) throw new Error('--to is for a directory on this computer only')
      const off = readOffline(f), bucket = await readBucket(reader(vars, readKey(r), io.fetchFn), off.signers, { follow: argv.flatMap((a, i) => (a === '--follow' ? [argv[i + 1]] : [])), wait: io.wait })
      const p = await plan(bucket, await Promise.all([off.open, ...(off.before ?? [])].map((k) => openingKey(k))), off.signers, { day: at, seen: seen ? readFileSync(seen, 'utf8') : null })
      const n = (s) => p.report.filter((x) => x.state === s).length
      log(`the log: ${p.log.leaves.length} lines, ${p.log.published} of them published; it gives every checkpoint known here${seen ? ', the kept one too' : ''}${p.log.added ? `. ${p.log.added} line(s) lost since the last checkpoint are put back` : ''}`)
      log(`accounts: ${n('restored')} as they were, ${n('LOCKED')} LOCKED (the log knows a later change: a reset by mail), ${n('deleted')} deleted, ${n('mail stop')} stopped addresses without an account`)
      if (n('passed over')) log(`copies passed over (a change on its way that never happened): ${n('passed over')}`)
      if (n('NOT RESTORED')) log(`NOT RESTORED, no copy agrees with the log: ${n('NOT RESTORED')} (--report names them)`)
      const bad = [...bucket].filter(([, e]) => e.bad.length)
      if (bad.length) log(`NOT COUNTED, broken or not the directory's: ${bad.reduce((n, [, e]) => n + e.bad.length, 0)} version(s) of ${bad.length} object(s) (backup.mjs check names them)`)
      if (p.shut.length) log(`NOT OPENED by this offline key: ${p.shut.length} version(s), of ${new Set(p.shut.map((x) => x.name)).size} object(s). Expected only of what was written before the key was changed`)
      const jumps = [...bucket].filter(([, e]) => e.jumps.length)
      for (const [name, e] of jumps) log(`NOT FOLLOWED: ${name} jumps from ${e.good[0].n} to ${e.jumps.join(', ')} (--follow ${name} takes it)`)
      log(`incident records: ${p.incidents.records.length + p.incidents.vars.length}`)
      if (opt('--report')) {
        // the command of the try, run again with --go: its report stays as it is
        if (argv.includes('--go') && existsSync(opt('--report'))) log(`${opt('--report')} is there already, and stays as it is`)
        else { writeFileSync(opt('--report'), JSON.stringify(p.report, null, 1) + '\n', { mode: 0o600, flag: 'wx' }); log(`wrote ${opt('--report')} (mode 0600): it holds addresses`) }
      }
      if (!argv.includes('--go')) { log('\nnothing was sent. The same command with --go writes this into the directory'); return 0 }
      const sent = await send(p, off.restore, no, to ?? DIRECTORY_ORIGIN, io.sendFetch ?? fetch)
      log(`\nwritten: ${sent} parts. Now empty CLOSED in wrangler.toml and deploy: README, "Restore"`)
      return 0
    }
    return usage()
  } catch (e) { log(`${/^STOP/.test(e.message) ? '' : 'refused: '}${e.message}`); return 2 }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2))
