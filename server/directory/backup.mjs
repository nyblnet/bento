#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The backup of accounts and log, on the OWNER's side (src/backup.js is the
// directory's; README, "The backup"). Needs a Node with ML-KEM-768 in
// WebCrypto (24.7 or later, .nvmrc).
//
//   node server/directory/backup.mjs keygen --out <offline dir>
//       mints two files (mode 0600, never over a file):
//         backup-offline.json  opens every backup and signs a restore. It is
//                              NEVER online, and there are two copies of it.
//         backup-online.json   the directory's signing key and the names' key, two secrets
//       and prints the lines for wrangler.toml. It never prints a private key.
//   node server/directory/backup.mjs newsign --offline <f> --last <YYYY-MM-DD> --out <new offline dir>
//       another signing key, for a directory whose secrets may be known: the
//       same two files, new. The offline one lists every signing key there was;
//       the one until now counts for nothing the bucket took after --last
//       (that day still counts, UTC). The names' key stays: another would leave
//       every object there is under its old name, deleted accounts too.
//   node server/directory/backup.mjs probe --secrets <f> --read <f> [--toml wrangler.toml]
//       tests the REAL bucket before the deploy: what the provider has to
//       offer, tried with both keys. It writes one small object with nothing
//       in it, twice.
//
// --read is the reading key's file: {"keyId": "...", "secret": "..."}; the
// place is wrangler.toml's. A key's value never reaches a message.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { b64uEnc } from '../../kernel/src/statements.ts'
import { backupKey, cat, openingKey, openObject, sealObject, signingKeys } from './src/backupseal.js'
import { errorCode, PREFIX, s3Request, storeConfig } from './src/backupstore.js'
import { tomlVars } from './preflight.mjs'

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

async function writeKeys(k, dir, log) {
  // the pair opens what it sealed, before anybody relies on it
  const signer = await signingKeys(k.online.BACKUP_SIGN_KEY, k.online.BACKUP_NAME_KEY), name = await signer.name('probe', 'keygen')
  const back = await openObject(await sealObject(await backupKey(k.vars.BACKUP_KEY), signer, { name, n: 1, at: 1 }, 'keygen'), k.offline.signers.at(-1).pub, name, await openingKey(k.offline.open))
  if (back.value !== 'keygen') throw new Error('the new key does not open what it sealed')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [f, v] of [['backup-offline.json', k.offline], ['backup-online.json', k.online]]) {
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
  const usage = () => { log('usage: backup.mjs keygen --out <offline dir> | newsign --offline <file> --last <YYYY-MM-DD> --out <new offline dir> | probe --secrets <file> --read <file> [--toml <file>]'); return 2 }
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
    return usage()
  } catch (e) { log(`refused: ${e.message}`); return 2 }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2))
