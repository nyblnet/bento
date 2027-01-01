#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// Where does the launch of bento/id stand? One line per step of RUNBOOK.md
// that can be seen from here: this checkout's files, the release channel, and
// the hosts. It only reads (GET and DNS) and needs no login.
//
//   node server/directory/where.mjs [--frame https://<frame site>] [--log [--keep <file>]] [--backup-check <file>]
//
// --log also asks the roster log, and the first answer the log ever gives
// makes its configuration PERMANENT. So it is asked for only after step C4.
// --keep writes the log's newest checkpoint into <file>, only if the log has grown
// since the one in it: kept outside, it is what
// a restore is held against (backup.mjs restore --seen). --backup-check is the
// file backup.mjs check --log writes.
// In a rehearsal's copy (testnames.mjs) it looks at the rehearsal's names.
//
//   exit 0: every step it can see is done; 3: something is not done yet

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DIRECTORY_ORIGIN, HOME_ORIGIN, SIGNIN_ORIGIN } from '../../scripts/lib/id-origins.mjs'
import { checkRows, tomlVars } from './preflight.mjs'
import { JURISDICTION } from './src/stores.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const RELEASES = 'https://bento.page/releases/'

/** The rows: [{ step, state: 'done' | 'not yet' | 'look', text }]. fetchImpl and lookupImpl are seams for the rig. */
export async function whereRows({ root = ROOT, frame = null, log = false, keep = null, backupCheck = null, fetchImpl = fetch, lookupImpl = lookup, now = Date.now() } = {}) {
  const rows = []
  const add = (step, ok, text, why = '') => rows.push({ step, state: ok === null ? 'look' : ok ? 'done' : 'not yet', text: why && !ok ? `${text}: ${why}` : text })
  const get = async (url) => {
    try {
      const r = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
      return { status: r.status, headers: r.headers, body: await r.text() }
    } catch (e) { return { status: 0, headers: new Headers(), body: '', error: String(e?.cause?.code || e?.name || e) } }
  }
  const said = (r) => (r.status ? `answers ${r.status}` : `no answer (${r.error})`)

  const toml = readFileSync(join(root, 'server/directory/wrangler.toml'), 'utf8')
  const { vars } = tomlVars(toml)
  const wrong = (await checkRows({ toml, now })).filter((r) => r.state === 'FAIL').length
  add('C2', JURISDICTION === 'eu', `this checkout stores accounts and log in the jurisdiction "${JURISDICTION}"`, 'it is to be "eu"')
  add('C2', wrong === 0, "wrangler.toml's [vars] are filled in", `${wrong} missing or wrong (preflight.mjs check)`)
  for (const [step, k] of [['C2', 'LEVER_PUBKEY'], ['C2', 'DIR_PUBKEYS'], ['C5c', 'LOG_WITNESSES']]) add(step, !!vars[k] && vars[k] !== '[]', `${k} is filled in`, 'empty')

  const pins = join(root, 'kernel/src/directory-keys.ts')
  const mod = existsSync(pins) ? await import(pathToFileURL(pins).href) : null
  const kids = Object.keys(mod?.DIRECTORY_KEYS ?? {})
  add('C8', kids.length > 0, `the kernel pins the directory's keys (${kids.join(', ') || 'none'})`, existsSync(pins) ? 'the file pins none' : 'kernel/src/directory-keys.ts does not exist')
  if (mod?.DIRECTORY_PQ_KEYS && Object.keys(mod.DIRECTORY_PQ_KEYS).length) add('C8', null, 'the kernel pins a post-quantum key, so seals are REQUIRED: only once every host makes or accepts them (README)')

  for (const [step, path] of [['C6', 'id-signin/served.json'], ['C9', 'home-web/served.json'], ['C11', 'home/status.json']]) {
    const r = await get(RELEASES + path)
    add(step, r.status === 200, `releases/${path} is published`, said(r))
  }

  const hosts = [['C4', 'the directory', DIRECTORY_ORIGIN, '/v1/keys'], ['C7', 'the sign-in host', SIGNIN_ORIGIN, '/'], ['C10', 'bento/home', HOME_ORIGIN, '/']]
  if (frame) hosts.push(['C10', 'the frame site', frame.replace(/\/$/, ''), '/frame.html'])
  for (const [step, name, origin, path] of hosts) {
    let dns = true
    try { await lookupImpl(new URL(origin).hostname) } catch { dns = false }
    const r = dns ? await get(origin + path) : null
    // a static host may answer /frame.html with a redirect to /frame
    const up = !!r && (r.status === 200 || (path === '/frame.html' && [301, 302, 307, 308].includes(r.status)))
    add(step, up, `${name} answers (${origin})`, dns ? said(r) : 'the name does not resolve')
    if (!up) continue
    if (path === '/v1/keys') {
      let same = false
      try { same = JSON.stringify(JSON.parse(r.body).keys) === JSON.stringify(JSON.parse(vars.DIR_PUBKEYS)) } catch { /* not the same */ }
      add(step, same, 'the directory shows the public keys in wrangler.toml', 'they differ: another version is deployed, or this checkout is not the deployed one')
    } else if (r.status === 200) add(step, !!r.headers.get('content-security-policy'), `${name} sends its headers`, 'no Content-Security-Policy')
    // a setup ends at "sign in this browser" there (RUNBOOK.md, C7)
    if (origin === HOME_ORIGIN && r.status === 200) add(step, r.body.includes('id="id-box"'), 'bento/home has the sign-in on its page', 'it is a build without --identity: lead nobody to the sign-in host yet')
  }

  // the backup: from the directory itself, and from the owner's own check of the bucket
  const HOUR = 3_600_000, DAY = 24 * HOUR, since = (t) => { const h = Math.floor((now - t) / HOUR); return h < 48 ? `${h} h` : `${Math.floor(h / 24)} days` }
  if (rows.some((r) => r.step === 'C4' && r.state === 'done' && /answers/.test(r.text))) {
    const r = await get(DIRECTORY_ORIGIN + '/v1/backup/status')
    let b = null
    try { b = JSON.parse(r.body) } catch { /* below */ }
    if (r.status !== 200 || !b) add('C4b', false, 'the backup says how it is', said(r))
    else if (b.backup === 'off') add('C4b', null, 'the backup is "off": for the testers only. STOP before D3')
    else {
      add('C4b', b.backup === 'on', 'the backup is on', `BACKUP is ${b.backup}: every change is refused`)
      add('C4b', b.all === true, 'everything made before it was on is in it', 'not yet: look again in a few minutes')
      add('C4b', b.owedSince === null || now - b.owedSince < 2 * HOUR, `nothing is owed to the backup for longer than two hours${b.written ? ` (last written ${since(b.written)} ago)` : ''}`, `something is, for ${since(b.owedSince)}: STOP, and look at the provider (npx wrangler tail: "backup:")`)
    }
    if (!backupCheck) add('C4b', null, 'the bucket itself was not looked at: backup.mjs check --log <file>, then --backup-check <file> here')
    else {
      let at = null
      try { at = JSON.parse(readFileSync(backupCheck, 'utf8')).checked } catch { /* below */ }
      add('C4b', Number.isSafeInteger(at) && now - at < 14 * DAY, `the bucket was found whole less than 14 days ago${Number.isSafeInteger(at) ? ` (${since(at)})` : ''}`, 'STOP: run backup.mjs check. What somebody changed there can be brought back for 30 days only')
    }
  }

  if (!log) add('C5', null, 'the roster log was not asked (its first answer is permanent): pass --log, after step C4 only')
  else {
    const r = await get(DIRECTORY_ORIGIN + '/v1/log/info')
    let info = null
    try { info = JSON.parse(r.body) } catch { /* below */ }
    add('C5', r.status === 200 && !!info && String(info.minCountersignAt) === vars.MIN_COUNTERSIGN_AT && info.origin === vars.LOG_ORIGIN, 'the roster log answers, with the date and name in wrangler.toml', said(r))
    add('C5', info?.storedIn === JURISDICTION, `the log says it is stored in the jurisdiction "${JURISDICTION}"`, `it says ${JSON.stringify(info?.storedIn ?? null)}: STOP, before any account is made (RUNBOOK.md, C4, "Undo")`)
    const cp = await get(DIRECTORY_ORIGIN + '/v1/log/checkpoint')
    if (keep && cp.status === 200) {
      // the kept one is what a restore is held against: only a longer log of the same name takes its place
      const of = (t) => { const [origin, size, root] = String(t).split('\n'); return /^\d+$/.test(size ?? '') && root ? { origin, size: Number(size), root } : null }
      const was = existsSync(keep) ? readFileSync(keep, 'utf8') : null, a = was === null ? null : of(was), b = of(cp.body)
      const fits = !!b && (was === null || (!!a && a.origin === b.origin && (b.size > a.size || (b.size === a.size && b.root === a.root))))
      if (fits) writeFileSync(keep, cp.body)
      add('C5', fits, `the newest checkpoint is kept in ${keep}`, !b ? 'the log\'s answer does not read' : !a ? 'the file holds something else, and was left as it is' : `STOP: the kept one is over ${a.size} entries, and the log now answers ${b.size === a.size ? 'another one over as many' : b.origin === a.origin ? b.size : 'under another name'}. The file was left as it is: it is the proof. Ask before anything else`)
    }
    const lines = cp.body.split('\n'), signers = lines.filter((l) => l.startsWith('— ')).map((l) => l.split(' ')[1])
    add('C5', cp.status === 200 && signers.includes(vars.LOG_KEY_NAME), `the log published a checkpoint${signers.length ? ` (${lines[1]} entries)` : ''}`, said(cp))
    if (info) add('C5', null, `compare with what C1 printed: log vkey ${info.logKey}, VRF public key ${info.vrfPub}`)
    let names = []
    try { names = JSON.parse(vars.LOG_WITNESSES).map((w) => w.name) } catch { /* C5c is open */ }
    if (names.length) add('C5c', names.every((n) => signers.includes(n)), `every witness signed the checkpoint (${names.join(', ')})`, `missing: ${names.filter((n) => !signers.includes(n)).join(', ')} (the log publishes when it grows, at most once an hour)`)
  }
  add('C3', null, 'not to be seen from here: the secrets (npx wrangler secret list, names only), the mail account, the SNS subscription')
  return rows
}

export async function main(argv, log = console.log, seams = {}) {
  const i = argv.indexOf('--frame')
  const frame = i >= 0 ? argv[i + 1] : null
  const file = (o) => { const n = argv.indexOf(o); return n < 0 ? null : argv[n + 1] && !argv[n + 1].startsWith('--') ? argv[n + 1] : undefined }
  const keep = file('--keep'), backupCheck = file('--backup-check')
  // an option it does not know, --help included, asks nobody anything
  const known = argv.every((a, n) => ['--log', '--frame', '--keep', '--backup-check'].includes(a) || ['--frame', '--keep', '--backup-check'].includes(argv[n - 1]))
  if (!known || keep === undefined || backupCheck === undefined || (keep && !argv.includes('--log')) || i >= 0 && !/^https?:\/\/[^/]+\/?$/.test(frame ?? '')) { log('usage: where.mjs [--frame https://<frame site>] [--log [--keep <file>]] [--backup-check <file>]'); return 2 }
  const rows = await whereRows({ frame, log: argv.includes('--log'), keep, backupCheck, ...seams })
  const num = (s) => parseInt(s.slice(1), 10) + (/[a-z]$/.test(s) ? (s.charCodeAt(s.length - 1) - 96) / 100 : 0) // C5, C5b, C5c, C6
  rows.sort((a, b) => num(a.step) - num(b.step))
  for (const r of rows) log(`  ${r.step.padEnd(3)}  ${r.state.padEnd(7)}  ${r.text}`)
  const next = rows.find((r) => r.state === 'not yet')
  log(next ? `\nnot done yet: go on at RUNBOOK.md, step ${next.step}` : '\nevery step that can be seen from here is done')
  return next ? 3 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2))
