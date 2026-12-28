// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The backup's place: a bucket at a second provider in the EU, over the common
// S3 interface (path-style addresses, AWS Signature Version 4), with nothing of
// one provider's own. The directory only ever PUTs: its key needs no right to
// read, list or delete, so whoever has it can add versions but take none away.
//
// A PUT is DONE only on HTTP 200. Everything else is a BackupError: `refused`
// (the provider said no: a withdrawn key, a full bucket) or `unknown` (no
// answer in time, a broken connection, a 5xx: it may still arrive, which the
// object's number settles, backupseal.js). Nothing here logs, and an error
// names a status and the provider's error code only.

import { sigv4 } from './ses.js'
import { backupKey, signingKeys, NAME_RE } from './backupseal.js'

export const PUT_TIMEOUT_MS = 5_000
const HOST = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?'
const ENDPOINT_RE = new RegExp(`^https://${HOST}(?:\\.${HOST})+$`)
const LOCAL_RE = /^http:\/\/127\.0\.0\.1:\d{2,5}$/
const REGION_RE = /^[a-z0-9][a-z0-9-]{0,62}$/
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/
const KEY_ID_RE = /^[A-Za-z0-9_.-]{8,128}$/
const SECRET_RE = /^[\x21-\x7e]{16,256}$/
/** Where a name is in the bucket. */
export const PREFIX = 'v1/'

export class BackupError extends Error {
  constructor(message, unknown = false) { super(`backup: ${message}`); this.name = 'BackupError'; this.unknown = unknown }
}

const v = (env, k) => (typeof env[k] === 'string' ? env[k] : '')
const isLocal = (env) => env.DEV === '1' && env.MAILER === 'log'

/** 'on' or 'off', exactly as [vars] BACKUP says; anything else throws, so a slip never means off. */
export function backupMode(env) {
  if (env.BACKUP === 'on' || env.BACKUP === 'off') return env.BACKUP
  throw new BackupError('BACKUP is neither "on" nor "off"')
}

/** The place and the access key, or a BackupError naming the FIELD that does not read (never its value). */
export function storeConfig(env, names = { keyId: 'BACKUP_ACCESS_KEY_ID', secret: 'BACKUP_SECRET_ACCESS_KEY' }) {
  const bad = (k) => { throw new BackupError(`config ${k}`) }
  const endpoint = v(env, 'BACKUP_ENDPOINT')
  if (!ENDPOINT_RE.test(endpoint) && !(isLocal(env) && LOCAL_RE.test(endpoint))) bad('BACKUP_ENDPOINT')
  if (!REGION_RE.test(v(env, 'BACKUP_REGION'))) bad('BACKUP_REGION')
  if (!BUCKET_RE.test(v(env, 'BACKUP_BUCKET'))) bad('BACKUP_BUCKET')
  if (!KEY_ID_RE.test(v(env, names.keyId))) bad(names.keyId)
  if (!SECRET_RE.test(v(env, names.secret))) bad(names.secret)
  return { endpoint, region: env.BACKUP_REGION, bucket: env.BACKUP_BUCKET, keyId: env[names.keyId], secret: env[names.secret] }
}

let held = null
/** Everything a write needs, read once per value: { store, key, signer }. Throws a BackupError. */
export async function backupConfig(env) {
  const store = storeConfig(env)
  if (!held || held.k !== env.BACKUP_KEY || held.s !== env.BACKUP_SIGN_KEY || held.m !== env.BACKUP_NAME_KEY) {
    try { held = { k: env.BACKUP_KEY, s: env.BACKUP_SIGN_KEY, m: env.BACKUP_NAME_KEY, key: await backupKey(env.BACKUP_KEY), signer: await signingKeys(env.BACKUP_SIGN_KEY, env.BACKUP_NAME_KEY) } } catch (e) { throw new BackupError(`config: ${e.message}`) }
  }
  return { store, key: held.key, signer: held.signer }
}

/** "20261228T190000Z" */
const amzDateOf = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** One signed request. `path` is below the bucket ('' for the bucket), `query` name → value. */
export async function s3Request(store, { method, path = '', query = {}, body = new Uint8Array(0), now = Date.now(), fetchFn = fetch, signal }) {
  const q = Object.entries(query).map(([k, x]) => `${encodeURIComponent(k)}=${encodeURIComponent(x)}`).sort().join('&')
  const at = `/${store.bucket}${path ? `/${path}` : ''}`
  const headers = { host: new URL(store.endpoint).host, 'x-amz-content-sha256': hex(await crypto.subtle.digest('SHA-256', body)), 'x-amz-date': amzDateOf(now) }
  const { authorization } = await sigv4({ method, path: at, query: q, headers, body, amzDate: headers['x-amz-date'], region: store.region, service: 's3', keyId: store.keyId, secret: store.secret })
  const { host, ...sent } = headers
  return fetchFn(`${store.endpoint}${at}${q ? `?${q}` : ''}`, { method, headers: { ...sent, authorization }, redirect: 'manual', signal, ...(method === 'PUT' ? { body } : {}) })
}

/** The provider's error code from its XML answer, letters only, else 'unknown'. */
export const errorCode = (xml) => /<Code>([A-Za-z]{1,64})<\/Code>/.exec(xml)?.[1] ?? 'unknown'

/** The fetch: the platform's; a rig passes a FUNCTION, which no deployed setting can be. */
const fetchOf = (env) => (typeof env.BACKUP_FETCH === 'function' ? env.BACKUP_FETCH : fetch)

/** Write `bytes` under `name`. Resolves once the provider has it; throws a BackupError otherwise. */
export async function putObject(env, store, name, bytes, timeoutMs = PUT_TIMEOUT_MS) {
  if (!NAME_RE.test(name)) throw new BackupError('a name out of shape')
  const ac = new AbortController()
  let timer
  // the race ends the wait even if a connection ignores its abort
  const late = new Promise((_, no) => { timer = setTimeout(() => { no(new BackupError('no answer in time', true)); ac.abort() }, timeoutMs) })
  const sent = (async () => {
    let r
    try { r = await s3Request(store, { method: 'PUT', path: PREFIX + name, body: bytes, fetchFn: fetchOf(env), signal: ac.signal }) } catch { throw new BackupError('no connection', true) }
    if (r.status === 200) { await r.arrayBuffer().catch(() => {}); return }
    let code = 'unknown'
    try { code = errorCode((await r.text()).slice(0, 4096)) } catch { /* the status says enough */ }
    throw new BackupError(`${r.status} ${code}`, r.status >= 500)
  })()
  sent.catch(() => {}) // when the timer won, nobody waits for this one
  try { await Promise.race([sent, late]) } finally { clearTimeout(timer) }
}
