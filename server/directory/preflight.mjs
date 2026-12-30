#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// Before a deploy: is every value the directory needs there, and does it read?
// Nearly every one fails CLOSED when it is missing, so a directory deployed
// without it answers, and nobody can sign in. It runs the worker's own
// readers, contacts nobody and changes nothing. README, "The first deploy".
//
//   node server/directory/preflight.mjs secrets --dir-key <f> --log-keys <f> --pq-key <f> --backup-key <f> --out <f>
//       puts the four minted key files (of the backup's two, the ONLINE one) and a fresh CHALLENGE_KEY into one JSON
//       file (mode 0600, never over an existing file), for `wrangler deploy
//       --secrets-file`. The two SES values and the bucket's two are left empty
//       in it, to fill in ("none" for the bucket's while BACKUP is "off").
//   node server/directory/preflight.mjs check --secrets <f> [--toml wrangler.toml]
//       checks that file and wrangler.toml's [vars].
//   node server/directory/preflight.mjs check
//       wrangler.toml alone (a later deploy: the secrets are at the host, and
//       wrangler itself refuses a deploy while one of [secrets] required is missing)
//
//   check --open            before strangers may come (RUNBOOK, D1): BACKUP "off" is a FAIL
//   check --closed          for a deploy that closes the directory (RUNBOOK, part E): CLOSED has to be a word that reads
//
//   exit 0: every row held; 1: a row failed, do not deploy; 3: none failed but
//   the secrets were not checked; 2: a usage error.
//
// It names a value that does not read, and never prints one.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { RP_ID } from '../../scripts/lib/id-origins.mjs'
import { b64uDec, b64uEnc } from '../../kernel/src/statements.ts'
import { KID_RE } from './dirkey.mjs'
import { chainOpts } from './src/consent.js'
import { issueChallenge } from './src/challenge.js'
import { checkinSeals, PQ_ALG } from './src/pqseal.js'
import { floorOf } from './src/floor.js'
import { logConfig } from './src/rosterlog.js'
import { sesConfig } from './src/ses.js'
import { ourTopic } from './src/sns.js'
import { JURISDICTION } from './src/stores.js'
import { backupKey, signingKeys } from './src/backupseal.js'
import { backupMode, storeConfig } from './src/backupstore.js'
import { CLOSED_RE } from './src/closed.js'
import { tomlProblems } from './tomlrules.mjs'

/** Every secret the directory needs; wrangler.toml's [secrets] required is the same list. */
export const SECRETS = ['CHALLENGE_KEY', 'DIR_KEY_JWK', 'DIR_PQ_KEY', 'LOG_KEY_JWK', 'VRF_KEY', 'SES_ACCESS_KEY_ID', 'SES_SECRET_ACCESS_KEY', 'BACKUP_SIGN_KEY', 'BACKUP_NAME_KEY', 'BACKUP_ACCESS_KEY_ID', 'BACKUP_SECRET_ACCESS_KEY']
/** No bento/id directory existed before this: an earlier floor is seconds for milliseconds, or a slip. */
const FIRST_FLOOR = Date.parse('2026-01-01T00:00:00Z')
/** The roster log's name (wrangler.toml): permanent. */
const LOG_NAME = `${RP_ID}/roster-log/v1`
/** Throws unless `pub` is a raw P-256 point, base64url, on the curve. */
const point = (pub) => crypto.subtle.importKey('raw', b64uDec(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
const TOML = fileURLToPath(new URL('./wrangler.toml', import.meta.url))

/** wrangler.toml's [vars], strings only: { vars, bad } (`bad` = names whose value is not a quoted string). */
export function tomlVars(text) {
  const vars = {}, bad = []
  let on = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) { on = /^\s*\[vars\]\s*(#.*)?$/.test(line); continue }
    const m = on ? /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line) : null
    if (!m) continue
    const q = /^(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(m[2])
    let v
    try { v = q ? q[2] ?? JSON.parse(`"${q[1]}"`) : undefined } catch { /* below */ }
    if (v === undefined) bad.push(m[1]); else vars[m[1]] = v
  }
  return { vars, bad }
}

/** The rows for one configuration: [{ state: 'ok' | 'FAIL' | 'WARN' | 'NOT RUN', text }]. `secrets` null: not given. */
export async function checkRows({ toml, secrets = null, now = Date.now(), open = false, closed = false }) {
  const rows = []
  const add = (state, text) => rows.push({ state, text })
  const { vars, bad } = tomlVars(toml)
  const env = { ...vars, ...(secrets ?? {}) }
  /** One of the worker's own readers must not throw. Its message is dropped unless it is known to name fields only. */
  const reads = async (text, f, say = false) => {
    try { await f(); add('ok', text); return true } catch (e) { add('FAIL', `${text}: ${say ? e.message : 'missing, or does not read'}`); return false }
  }

  for (const k of bad) add('FAIL', `${k} in [vars] is not a quoted string: the directory reads strings only`)
  for (const k of ['DEV', 'DEV_CLOCK_SKEW_MS']) if (k in env) add('FAIL', `${k} is set: it is for a local directory only`)
  for (const k of SECRETS) if (k in vars) add('FAIL', `${k} is in wrangler.toml, which is public: it is a secret. Take it out, and mint a new one`)

  add(JURISDICTION === 'eu' ? 'ok' : 'FAIL', `accounts and log are stored in the jurisdiction "${JURISDICTION}" (src/stores.js): PERMANENT from the first request on, and it is to be "eu"`)
  const odd = tomlProblems(toml)
  for (const p of odd) add('FAIL', `wrangler.toml: ${p}`)
  if (!odd.length) add('ok', 'wrangler.toml: no other storage, and no Workers Logs')
  for (const k of ['workers_dev', 'preview_urls']) add(new RegExp(`^${k} = false$`, 'm').test(toml.split(/^\[/m)[0]) ? 'ok' : 'FAIL', `${k} is false: the directory has one name`)

  const top = toml.split(/^\[/m)[0], line = (k) => new RegExp(`^${k} = (.*?)\\s*(?:#.*)?$`, 'm').exec(top)?.[1]
  add(/^"bento-id-directory(-test)?(-r\d+)?"$/.test(line('name') ?? '') ? 'ok' : 'FAIL', 'name is bento-id-directory (-test in a rehearsal, -r2 and so on after a restore): under another name the directory starts empty')
  add(line('compatibility_flags') === '["webcrypto_modern_algorithms"]' ? 'ok' : 'FAIL', 'compatibility_flags has webcrypto_modern_algorithms: without it no seal can be made there')
  add(line('routes') === `[{ pattern = "${RP_ID}", custom_domain = true }]` ? 'ok' : 'FAIL', `routes is ${RP_ID}, as a custom domain, and nothing else`)
  const needed = /^\[secrets\]\s*\n(?:#.*\n)*required = (\[.*\])\s*$/m.exec(toml)?.[1]
  await reads('[secrets] required lists every secret, so wrangler refuses a deploy without one', () => { if (JSON.stringify(JSON.parse(needed)) !== JSON.stringify(SECRETS)) throw new Error() })

  // --- [vars] ---
  if (await reads('MIN_COUNTERSIGN_AT (without it nothing is signed or logged)', () => floorOf(env), true)) {
    const f = floorOf(env), at = new Date(Math.min(f, 8.64e15)).toISOString()
    if (f > now) add('FAIL', `MIN_COUNTERSIGN_AT is in the future (${at}): nothing can be signed before it`)
    else if (f < FIRST_FLOOR) add('FAIL', `MIN_COUNTERSIGN_AT is ${at}: it is milliseconds, not seconds`)
    else add('ok', `MIN_COUNTERSIGN_AT is ${at}: PERMANENT once the log has answered once`)
  }
  add(env.MAILER === 'ses' ? 'ok' : 'FAIL', 'MAILER is "ses"')
  add(ourTopic(env) ? 'ok' : 'FAIL', 'SES_EVENTS_TOPIC_ARN is a topic in SES_REGION (without it no bounce or complaint is taken)')
  for (const k of ['DIR_KID', 'DIR_PQ_KID']) add(KID_RE.test(env[k] ?? '') ? 'ok' : 'FAIL', `${k} is a key id bento/home can pin`)
  await reads('INCIDENTS is a list', () => { if (!Array.isArray(JSON.parse(env.INCIDENTS ?? '[]'))) throw new Error() })
  if (env.PQ_SEALS !== 'on') add('WARN', 'PQ_SEALS is not "on": check-ins carry no post-quantum seals (they are meant to from day one)')
  if (!env.LEVER_PUBKEY) add('WARN', 'LEVER_PUBKEY is empty: the incident lever is off and cannot be pulled')
  else await reads('LEVER_PUBKEY is a P-256 public key', () => point(env.LEVER_PUBKEY))
  let witnesses = null
  try { witnesses = JSON.parse(env.LOG_WITNESSES ?? '[]') } catch { /* logConfig says so */ }
  if (Array.isArray(witnesses) && !witnesses.length) add('WARN', 'LOG_WITNESSES is empty: right for the very first deploy, and a launch requirement after it')
  let listed = null
  try { listed = JSON.parse(env.DIR_PUBKEYS ?? '[]') } catch { /* below */ }
  if (!Array.isArray(listed)) add('FAIL', 'DIR_PUBKEYS is not a list: /v1/keys would answer 500')
  else if (!listed.length) add('WARN', 'DIR_PUBKEYS is empty: /v1/keys shows no key')
  else {
    await reads('DIR_PUBKEYS holds a key id and a P-256 public key in each entry', async () => { for (const k of listed) { if (!KID_RE.test(k.kid)) throw new Error(); await point(k.pub) } })
    if (listed.length < 2) add('WARN', 'DIR_PUBKEYS names one key: the next one is minted and pinned with it (dirkey.mjs --next)')
    if (env.LEVER_PUBKEY && listed.some((k) => k?.pub === env.LEVER_PUBKEY)) add('FAIL', 'LEVER_PUBKEY is one of the directory\'s own keys: the lever has a key of its own')
  }
  // both are permanent, and wrangler.toml ships them right
  for (const k of ['LOG_ORIGIN', 'LOG_KEY_NAME']) add(env[k] === LOG_NAME ? 'ok' : 'FAIL', `${k} is ${LOG_NAME}`)
  if (env.SES_REGION && !env.SES_REGION.startsWith('eu-')) add('WARN', 'SES_REGION is not in the EU')
  if (new RegExp(`@(?:[^@>]*\\.)?${RP_ID.replaceAll('.', '\\.')}>?$`, 'i').test(env.MAIL_FROM ?? '')) add('FAIL', `MAIL_FROM is under ${RP_ID}: no name but the sign-in host may be`)

  const mode = await reads('BACKUP is "on" or "off"', () => backupMode(env)) ? env.BACKUP : null
  if (mode === 'off') add(open ? 'FAIL' : 'WARN', 'BACKUP is "off": accounts and log are kept once only. It is for the testers, and it has to be on before anybody else comes')
  if (mode === 'on') {
    await reads('BACKUP_KEY is the public half of a backup key', () => backupKey(env.BACKUP_KEY))
    // the bucket's own two values are secrets: looked at below, so a stand-in is enough here
    await reads('the bucket: BACKUP_ENDPOINT, BACKUP_REGION, BACKUP_BUCKET', () => storeConfig({ ...env, BACKUP_ACCESS_KEY_ID: 'stand-in', BACKUP_SECRET_ACCESS_KEY: 'stand-in-stand-in' }), true)
  }

  const word = env.CLOSED ?? ''
  if (closed) add(CLOSED_RE.test(word) ? 'ok' : 'FAIL', 'CLOSED is "pause-…" or "restore-…" (4 to 32 more of a-z, 0-9 and -): the directory answers nothing, or only the restore')
  else add(word === '' ? 'ok' : 'FAIL', 'CLOSED is empty: anything in it closes the directory (--closed if that is meant)')
  if (mode === 'on' || word.startsWith('restore-')) await reads('RESTORE_PUBKEY is the offline restore key\'s public half', () => { if (b64uDec(env.RESTORE_PUBKEY)?.length !== 32) throw new Error() })

  // --- secrets ---
  if (!secrets) { add('NOT RUN', `the secrets (${SECRETS.join(', ')}): pass --secrets <file>`); return rows }
  for (const k of Object.keys(secrets)) if (!SECRETS.includes(k)) add('FAIL', `the secrets file holds ${/^[A-Za-z0-9_]{1,64}$/.test(k) ? k : 'a name'} that is no secret of the directory's`)
  await reads('CHALLENGE_KEY is 32 characters or more', () => issueChallenge(env.CHALLENGE_KEY, 'preflight', 'preflight', now))
  const dirKey = await reads('DIR_KEY_JWK is a private P-256 key', async () => {
    const jwk = JSON.parse(env.DIR_KEY_JWK)
    const alg = { name: 'ECDSA', namedCurve: 'P-256' }, how = { name: 'ECDSA', hash: 'SHA-256' }, msg = new Uint8Array(1)
    const sig = await crypto.subtle.sign(how, await crypto.subtle.importKey('jwk', jwk, alg, false, ['sign']), msg)
    const pub = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, alg, false, ['verify'])
    if (!(await crypto.subtle.verify(how, pub, sig, msg))) throw new Error()
  })
  if (dirKey && await reads('DIR_RETIRED_KEYS reads beside it', () => chainOpts(env, now)) && Array.isArray(listed) && listed.length) {
    const own = chainOpts(env, now).directoryKeys[env.DIR_KID]
    add(listed.some((k) => k?.kid === env.DIR_KID && k.pub === own) ? 'ok' : 'FAIL', 'DIR_PUBKEYS names DIR_KID with the public half of DIR_KEY_JWK')
  }
  await reads('DIR_PQ_KEY makes a seal (while PQ_SEALS is "on", every check-in fails without it)', () => checkinSeals({ ...env, PQ_SEALS: 'on' }, ['preflight'], 'preflight'))
  await reads('the roster log', async () => {
    // logConfig's own messages name the field and never quote it; anything else (a platform error) is not passed on
    try { await logConfig(env) } catch (e) { throw new Error(/^(LOG|VRF|MIN)_[A-Z_]+ [a-z0-9 -]+$/i.test(e.message) ? e.message : 'LOG_KEY_JWK or VRF_KEY is not a key') }
  }, true)
  await reads('mail: SES_REGION, MAIL_FROM, SES_CONFIGURATION_SET and the two SES secrets', () => sesConfig(env), true)
  const spare = b64uEnc(new Uint8Array(32))
  await reads('BACKUP_NAME_KEY is 32 bytes', async () => { if (b64uDec(env.BACKUP_NAME_KEY)?.length !== 32) throw new Error() })
  await reads('BACKUP_SIGN_KEY is an Ed25519 private key', () => signingKeys(env.BACKUP_SIGN_KEY, spare))
  if (mode === 'off') for (const k of ['BACKUP_ACCESS_KEY_ID', 'BACKUP_SECRET_ACCESS_KEY']) add(env[k] ? 'ok' : 'FAIL', `${k} is there ("none" while BACKUP is "off": wrangler asks for every secret)`)
  if (mode === 'on') await reads('the bucket\'s writing key: BACKUP_ACCESS_KEY_ID, BACKUP_SECRET_ACCESS_KEY', () => storeConfig({ BACKUP_ENDPOINT: 'https://a.example', BACKUP_REGION: 'x', BACKUP_BUCKET: 'xxx', BACKUP_ACCESS_KEY_ID: env.BACKUP_ACCESS_KEY_ID, BACKUP_SECRET_ACCESS_KEY: env.BACKUP_SECRET_ACCESS_KEY }), true)
  const priv = [env.DIR_PQ_KEY, env.VRF_KEY, env.BACKUP_NAME_KEY]
  for (const k of ['DIR_KEY_JWK', 'LOG_KEY_JWK', 'BACKUP_SIGN_KEY']) try { priv.push(JSON.parse(env[k]).d) } catch { /* reported above */ }
  const given = priv.filter((v) => typeof v === 'string' && v)
  add(new Set(given).size === given.length ? 'ok' : 'FAIL', 'no private key is used for two purposes')
  return rows
}

/** Can this Node make the post-quantum seals at all? */
const pqHere = () => crypto.subtle.generateKey({ name: PQ_ALG }, false, ['sign', 'verify']).then(() => true, () => false)

/** The secrets file, JSON (`secrets` below writes it): { NAME: string }. */
function readSecrets(path) {
  let o
  try { o = JSON.parse(readFileSync(path, 'utf8')) } catch { throw new Error(`${path} is not there, or is not JSON`) }
  if (!o || typeof o !== 'object' || Array.isArray(o) || !Object.values(o).every((v) => typeof v === 'string')) throw new Error(`${path} is not {"<name>": "<value>"} with text values only`)
  return o
}
/** A minted key file; its content never reaches a message. */
function keyFile(path, ok, tool) {
  let j = null
  try { j = JSON.parse(readFileSync(path, 'utf8')) } catch { /* refused below */ }
  if (!j || !ok(j)) throw new Error(`${path} is not a file ${tool} keygen wrote`)
  return j
}

export async function main(argv, log = console.log) {
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  try {
    if (!(await pqHere())) throw new Error(`this Node (${process.version}) has no ${PQ_ALG}, so the keys cannot be checked: use 24.7 or later (.nvmrc)`)
    const toml = readFileSync(opt('--toml') ?? TOML, 'utf8')
    if (argv[0] === 'secrets') {
      const [dk, lk, pk, bk, out] = ['--dir-key', '--log-keys', '--pq-key', '--backup-key', '--out'].map(opt)
      if (!dk || !lk || !pk || !bk || !out) { log('usage: preflight.mjs secrets --dir-key <file> --log-keys <file> --pq-key <file> --backup-key <the online file> --out <file>'); return 2 }
      const dir = keyFile(dk, (j) => j.jwk && typeof j.kid === 'string', 'dirkey.mjs')
      const logs = keyFile(lk, (j) => typeof j.LOG_KEY_JWK === 'string' && typeof j.VRF_KEY === 'string', 'logkeys.mjs')
      const pq = keyFile(pk, (j) => j.alg === PQ_ALG && typeof j.seed === 'string' && typeof j.kid === 'string', 'pqkeys.mjs')
      const back = keyFile(bk, (j) => typeof j.BACKUP_SIGN_KEY === 'string' && typeof j.BACKUP_NAME_KEY === 'string' && Object.keys(j).length === 2, 'backup.mjs (the ONLINE one: the other never leaves its place)')
      const { vars } = tomlVars(toml)
      for (const [k, kid] of [['DIR_KID', dir.kid], ['DIR_PQ_KID', pq.kid]]) if (vars[k] !== kid) throw new Error(`wrangler.toml's ${k} is not the kid in the key file`)
      const s = {
        CHALLENGE_KEY: b64uEnc(crypto.getRandomValues(new Uint8Array(32))), DIR_KEY_JWK: JSON.stringify(dir.jwk), DIR_PQ_KEY: pq.seed,
        LOG_KEY_JWK: logs.LOG_KEY_JWK, VRF_KEY: logs.VRF_KEY, SES_ACCESS_KEY_ID: '', SES_SECRET_ACCESS_KEY: '',
        BACKUP_SIGN_KEY: back.BACKUP_SIGN_KEY, BACKUP_NAME_KEY: back.BACKUP_NAME_KEY, BACKUP_ACCESS_KEY_ID: '', BACKUP_SECRET_ACCESS_KEY: '',
      }
      try { writeFileSync(out, JSON.stringify(s, null, 2) + '\n', { mode: 0o600, flag: 'wx' }) } catch { throw new Error(`${out} exists or cannot be created`) }
      log(`wrote ${out} (mode 0600). It holds every private key of the directory: fill in the empty values (SES's two, the bucket's two), and never put it in the repository`)
      return 0
    }
    if (argv[0] !== 'check' || (argv.includes('--secrets') && !opt('--secrets'))) { log('usage: preflight.mjs check [--open] [--closed] [--secrets <file>] [--toml <file>] | secrets …'); return 2 }
    const rows = await checkRows({ toml, secrets: opt('--secrets') ? readSecrets(opt('--secrets')) : null, open: argv.includes('--open'), closed: argv.includes('--closed') })
    for (const r of rows) log(`  ${r.state.padEnd(7)}  ${r.text}`)
    const n = (s) => rows.filter((r) => r.state === s).length
    if (n('FAIL')) { log(`\nDO NOT DEPLOY: ${n('FAIL')} value(s) missing or wrong (${n('WARN')} warnings)`); return 1 }
    if (n('NOT RUN')) { log(`\nwrangler.toml reads (${n('WARN')} warnings); the secrets were NOT checked`); return 3 }
    log(`\nevery needed value is there and reads (${n('WARN')} warnings)`)
    return 0
  } catch (e) { log(`refused: ${e.message}`); return 2 }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2))
