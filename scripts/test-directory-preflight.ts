#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: what the maintainer runs before the first deploy
// (server/directory/preflight.mjs, dirkey.mjs, and wrangler.toml's list of
// secrets). Throwaway keys in a temporary folder; no network.
//
//   node scripts/test-directory-preflight.ts        (Node >= 24.7: ML-DSA-65)
//
//   P1  the README's steps, with throwaway keys, end in "every needed value is there and reads"
//   P2  each value ABSENT, empty or malformed is a FAIL whose REASON names it, and no row about another value fails
//   P3  wrangler.toml before it is filled in is refused, naming what the maintainer fills in
//   P4  the list of secrets is one list: preflight, wrangler.toml, the directory's code
//   P6  where.mjs: nothing deployed, everything deployed, and never the log unless asked
//   P7  testnames.mjs renames every host name in code, both Workers, and refuses bento.page
//   P5  no message carries a secret; no tool writes over a file
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-ignore: .mjs tools
import { main as dirkey } from '../server/directory/dirkey.mjs'
// @ts-ignore
import { checkRows, main as preflight, SECRETS, tomlVars } from '../server/directory/preflight.mjs'
// @ts-ignore
import { mintLogKeys } from '../server/directory/logkeys.mjs'
// @ts-ignore
import { main as pqkeys } from '../server/directory/pqkeys.mjs'
// @ts-ignore
import { main as lever } from '../server/directory/lever.mjs'
// @ts-ignore
import { main as where, whereRows } from '../server/directory/where.mjs'
// @ts-ignore
import { domainProblem, renamed } from '../server/directory/testnames.mjs'
// @ts-ignore
import { main as backup } from '../server/directory/backup.mjs'
// @ts-ignore
import { directoryKeysShape } from './lib/directory-keys-pin.mjs'

let pass = 0, fail = 0
const ok = (c: unknown, m: string) => { if (c) pass++; else fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`) }
type Row = { state: string, text: string }
type Env = Record<string, string>

const dir = mkdtempSync(join(tmpdir(), 'directory-preflight-'))
const f = (n: string) => join(dir, n)
const D = fileURLToPath(new URL('../server/directory/', import.meta.url))
const shipped = readFileSync(join(D, 'wrangler.toml'), 'utf8')
const said: string[] = []
const run = async (tool: (a: string[], io: unknown) => Promise<unknown>, argv: string[], io?: unknown) => {
  const lines: string[] = []
  const log = (x: string) => { lines.push(x); said.push(x) }
  const code = await tool(argv, io ? { log } : log)
  return { code: typeof code === 'object' ? (code as { code: number }).code : code, out: lines.join('\n') }
}
try {
  // ---- P1: the README's steps ----
  await run(dirkey, ['keygen', '--out', f('dir-2.json'), '--kid', 'dir-2'])
  const dk = await run(dirkey, ['keygen', '--out', f('dir.json'), '--next', f('dir-2.json')])
  const log = await mintLogKeys()
  writeFileSync(f('log.json'), JSON.stringify(log.secrets))
  await run(pqkeys, ['keygen', '--out', f('pq.json')], true)
  const bk = await run(backup, ['keygen', '--out', f('bk')])
  const lv = await run(lever, ['keygen', '--out', f('lever.jwk')], true)
  const line = (re: RegExp, s: string) => re.exec(s)?.[1] ?? ''
  const pubkeys = line(/^DIR_PUBKEYS = '(.*)'$/m, dk.out)
  const pins = JSON.parse(line(/DIRECTORY_KEYS = (.*)$/m, dk.out) || '{}')
  ok(dk.code === 0 && directoryKeysShape(pins) && Object.keys(pins).join() === 'dir-1,dir-2', `P1 dirkey prints a pin of both keys that a production build accepts (${Object.keys(pins)})`)
  ok(JSON.stringify(JSON.parse(pubkeys)) === JSON.stringify(Object.entries(pins).map(([kid, pub]) => ({ kid, pub }))), 'P1 DIR_PUBKEYS lists the same two keys')

  const set = (toml: string, k: string, v: string) => {
    const re = new RegExp(`^${k} = .*$`, 'm')
    if (!re.test(toml)) throw new Error(`wrangler.toml has no ${k}`)
    return toml.replace(re, () => `${k} = ${v}`)
  }
  const now = Date.now(), FLOOR = String(now - 3_600_000)
  // the values the maintainer fills in, taken out again: these rows hold before and after wrangler.toml is filled
  let empty = shipped
  for (const k of ['SES_REGION', 'MAIL_FROM', 'SES_CONFIGURATION_SET', 'SES_EVENTS_TOPIC_ARN', 'MIN_COUNTERSIGN_AT', 'LEVER_PUBKEY', 'BACKUP_ENDPOINT', 'BACKUP_REGION', 'BACKUP_BUCKET', 'BACKUP_KEY', 'CLOSED', 'RESTORE_PUBKEY']) empty = set(empty, k, '""')
  empty = set(empty, 'BACKUP', '"off"')
  for (const k of ['DIR_PUBKEYS', 'LOG_WITNESSES']) empty = set(empty, k, '"[]"')
  let toml = empty
  for (const [k, v] of Object.entries({
    DIR_PUBKEYS: `'${pubkeys}'`, LEVER_PUBKEY: `"${line(/LEVER_PUBKEY = (\S+)/, lv.out)}"`, SES_REGION: '"eu-west-1"', MAIL_FROM: '"bento/id <id@mail.example.com>"',
    SES_CONFIGURATION_SET: '"bento-id"', SES_EVENTS_TOPIC_ARN: '"arn:aws:sns:eu-west-1:123456789012:bento-id"', MIN_COUNTERSIGN_AT: `"${FLOOR}"`,
    BACKUP: '"on"', BACKUP_ENDPOINT: '"https://s3.example.eu"', BACKUP_REGION: '"eu-1"', BACKUP_BUCKET: '"bento-id"', BACKUP_KEY: `"${line(/^BACKUP_KEY = "(\S+)"$/m, bk.out)}"`, RESTORE_PUBKEY: `"${line(/^RESTORE_PUBKEY = "(\S+)"$/m, bk.out)}"`,
  })) toml = set(toml, k, v)
  writeFileSync(f('wrangler.toml'), toml)
  const T = ['--toml', f('wrangler.toml')]
  const join1 = ['secrets', '--dir-key', f('dir.json'), '--log-keys', f('log.json'), '--pq-key', f('pq.json'), '--backup-key', f('bk/backup-online.json'), '--out', f('secrets.json'), ...T]
  const made = await run(preflight, join1)
  ok(made.code === 0 && (statSync(f('secrets.json')).mode & 0o777) === 0o600, 'P1 the secrets file is written, mode 0600')
  const half = await run(preflight, ['check', '--secrets', f('secrets.json'), ...T])
  ok(half.code === 1 && /DO NOT DEPLOY: 2 /.test(half.out) && /SES_ACCESS_KEY_ID/.test(half.out) && /config BACKUP_ACCESS_KEY_ID/.test(half.out), 'P1 with the SES and bucket values still empty: DO NOT DEPLOY, naming SES_ACCESS_KEY_ID and BACKUP_ACCESS_KEY_ID')
  const offline = await run(preflight, join1.map((a) => a.replace('backup-online', 'backup-offline').replace('secrets.json', 'never.json')))
  ok(offline.code === 2 && /the ONLINE one/.test(offline.out), 'P1 the backup\'s OFFLINE key is not taken into the secrets file')
  const good: Env = { ...JSON.parse(readFileSync(f('secrets.json'), 'utf8')), SES_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', SES_SECRET_ACCESS_KEY: 'throwaway-throwaway-throwaway', BACKUP_ACCESS_KEY_ID: 'TESTWRITEKEY', BACKUP_SECRET_ACCESS_KEY: 'bucket-throwaway-throwaway' }
  writeFileSync(f('full.json'), JSON.stringify(good))
  const full = await run(preflight, ['check', '--secrets', f('full.json'), ...T])
  ok(full.code === 0 && /every needed value is there and reads \(1 warnings\)/.test(full.out) && /WARN +LOG_WITNESSES is empty/.test(full.out), 'P1 filled in: exit 0, and the missing witness is still a warning')
  const later = await run(preflight, ['check', ...T])
  ok(later.code === 3 && /NOT checked/.test(later.out), 'P1 without the secrets: exit 3, never a pass')

  // ---- P2: one thing wrong at a time ----
  const failsOf = async (t: string, s: Env) => (await checkRows({ toml: t, secrets: s, now }) as Row[]).filter((r) => r.state === 'FAIL').map((r) => r.text)
  ok((await failsOf(toml, good)).length === 0, 'P2 control: nothing fails with every value right')
  // A row fails for `k` when it says so: in its reason where it gives one, and only else in its name
  const says = (t: string, k: string) => { const i = t.indexOf(': '); const why = i < 0 ? '' : t.slice(i + 2); return /^missing, or/.test(why) || !why ? t.includes(k) : why.includes(k) || t.startsWith(k) }
  const other = JSON.parse((await mintLogKeys()).secrets.LOG_KEY_JWK)
  const swapped = { ...JSON.parse(good.DIR_KEY_JWK), d: other.d }
  const wrongSecret: [string, string | undefined][] = [
    ...SECRETS.flatMap((k: string): [string, string | undefined][] => [[k, undefined], [k, '']]),
    ['CHALLENGE_KEY', 'short'], ['DIR_KEY_JWK', '{'], ['DIR_KEY_JWK', JSON.stringify(swapped)], ['DIR_PQ_KEY', 'AAAA'], ['LOG_KEY_JWK', JSON.stringify(swapped)], ['VRF_KEY', 'AAAA'], ['VRF_KEY', 'A'.repeat(43)],
    ['BACKUP_SIGN_KEY', JSON.stringify(swapped)], ['BACKUP_NAME_KEY', 'AAAA'], ['BACKUP_ACCESS_KEY_ID', 'a b'], ['BACKUP_SECRET_ACCESS_KEY', 'none'],
  ]
  for (const [k, v] of wrongSecret) {
    const s = { ...good }
    if (v === undefined) delete s[k]; else s[k] = v
    const bad = await failsOf(toml, s)
    ok(bad.length >= 1 && bad.every((t) => says(t, k)), `P2 ${k} ${v === undefined ? 'absent' : v === '' ? 'empty' : 'malformed'} is a FAIL naming it, and nothing else fails (${bad.join(' | ')})`)
  }
  const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url')
  const offCurve = new Uint8Array(65).fill(1); offCurve[0] = 4
  const wrongVar: [string, string, string][] = [
    ['MIN_COUNTERSIGN_AT', '""', 'empty'], ['MIN_COUNTERSIGN_AT', FLOOR, 'not quoted'], ['MIN_COUNTERSIGN_AT', `"${FLOOR.slice(0, 10)}"`, 'in seconds'],
    ['MIN_COUNTERSIGN_AT', `"${now + 86_400_000}"`, 'in the future'], ['MIN_COUNTERSIGN_AT', '"2026-12-28"', 'a date'],
    ['SES_REGION', '""', 'empty'], ['MAIL_FROM', '""', 'empty'], ['SES_CONFIGURATION_SET', '""', 'empty'], ['SES_EVENTS_TOPIC_ARN', '""', 'empty'],
    ['SES_EVENTS_TOPIC_ARN', '"arn:aws:sns:us-east-1:123456789012:bento-id"', 'in another region'], ['MAILER', '"log"', 'the local one'],
    ['DIR_KID', '"Dir 1"', 'a kid nobody can pin'], ['DIR_PQ_KID', '""', 'empty'], ['DIR_PUBKEYS', '"nonsense"', 'not a list'],
    ['DIR_KID', '"dir-2"', 'another key than DIR_KEY_JWK'], ['LEVER_PUBKEY', '"AAAA"', 'not a point'], ['LOG_WITNESSES', '"[{}]"', 'an entry that does not read'], ['LEVER_PUBKEY', `"${b64u(offCurve)}"`, 'not on the curve'], ['LEVER_PUBKEY', `"${pins['dir-1']}"`, 'the directory\'s own key'],
    ['DIR_PUBKEYS', `'${JSON.stringify([{ kid: 'dir-1', pub: pins['dir-1'] }, { kid: 'dir-2', pub: 'AAAA' }])}'`, 'with a second key that is none'],
    ['LOG_ORIGIN', '"example.com/x"', 'another name'], ['LOG_KEY_NAME', '""', 'empty'], ['MAIL_FROM', '"x@mail.id.bento.page"', 'under the passkeys\' name'], ['INCIDENTS', '"x"', 'not a list'],
    ['BACKUP', '""', 'empty'], ['BACKUP', '"On"', 'misspelled'], ['BACKUP_ENDPOINT', '"http://s3.example.eu"', 'not https'], ['BACKUP_REGION', '""', 'empty'], ['BACKUP_BUCKET', '""', 'empty'], ['BACKUP_KEY', '""', 'empty'], ['BACKUP_KEY', '"AAAA"', 'cut short'], ['RESTORE_PUBKEY', '""', 'empty'], ['CLOSED', '"restore-2027"', 'left from a restore'],
  ]
  // what one value decides about another: the topic is in the region, the list names the key id
  const also: Record<string, string[]> = { SES_REGION: ['SES_EVENTS_TOPIC_ARN'], DIR_KID: ['DIR_PUBKEYS'], DIR_PQ_KID: ['DIR_PQ_KEY'] }
  for (const [k, v, what] of wrongVar) {
    const bad = await failsOf(set(toml, k, v), good)
    ok(bad.length >= 1 && bad.every((t) => says(t, k) || (also[k] ?? []).some((o) => says(t, o))), `P2 ${k} ${what} is a FAIL naming it, and nothing else fails (${bad.join(' | ')})`)
  }
  ok((await failsOf(toml.replace('\n[vars]\n', '\n[vars]\nDEV = "1"'), good)).some((t) => /^DEV is set/.test(t)), 'P2 DEV set is a FAIL')
  ok((await failsOf(toml.replace('\n[vars]\n', '\n[vars]\nVRF_KEY = "x"'), good)).some((t) => /VRF_KEY is in wrangler.toml, which is public/.test(t)), 'P2 a secret put into wrangler.toml is a FAIL')
  for (const [what, t, re] of [['Workers Logs on', toml.replace('enabled = false', 'enabled = true'), /observability/], ['other storage', toml + '\n[[kv_namespaces]]\nbinding = "KV"\n', /kv_namespaces/],
    ["another Worker's name", toml.replace('name = "bento-id-directory"', 'name = "bento-directory"'), /^name is/], ['no compatibility flag', toml.replace('["webcrypto_modern_algorithms"]', '[]'), /compatibility_flags/],
    ['another host', toml.replace('pattern = "id.bento.page"', 'pattern = "id2.bento.page"'), /^routes/], ['no route', toml.replace(/^routes = .*$/m, ''), /^routes/],
    ['one secret not required', toml.replace('"VRF_KEY", ', ''), /\[secrets\]/], ['no [secrets]', toml.replace(/^\[secrets\]\nrequired.*$/m, ''), /\[secrets\]/],
    ['a second name', toml.replace('workers_dev = false', 'workers_dev = true'), /workers_dev/], ['preview URLs', toml.replace('preview_urls = false\n', ''), /preview_urls/]] as const)
    ok(t !== toml && (await failsOf(t, good)).some((x) => re.test(x)), `P2 ${what} is a FAIL naming it`)
  ok(!(await failsOf(toml.replace('name = "bento-id-directory"', 'name = "bento-id-directory-r2"'), good)).length, 'P2 the name a restored directory gets is taken')
  const one = { ...good, VRF_KEY: JSON.parse(good.DIR_KEY_JWK).d }
  ok((await failsOf(toml, one)).join() === 'no private key is used for two purposes', 'P2 one private key for two purposes is a FAIL')
  const off = (await checkRows({ toml: set(set(toml, 'PQ_SEALS', '"off"'), 'LEVER_PUBKEY', '""'), secrets: good, now }) as Row[]).filter((r) => r.state === 'WARN').map((r) => r.text)
  ok(off.some((t) => /^PQ_SEALS/.test(t)) && off.some((t) => /^LEVER_PUBKEY/.test(t)), 'P2 seals off, or no lever, is a warning')

  // the testers' phase: the backup is off, on purpose
  const noBackup = set(toml, 'BACKUP', '"off"'), none1 = { ...good, BACKUP_ACCESS_KEY_ID: 'none', BACKUP_SECRET_ACCESS_KEY: 'none' }
  const tester = await checkRows({ toml: noBackup, secrets: none1, now }) as Row[], opened = await checkRows({ toml: noBackup, secrets: none1, now, open: true }) as Row[]
  ok(!tester.some((r) => r.state === 'FAIL') && tester.some((r) => r.state === 'WARN' && /^BACKUP is "off"/.test(r.text)), 'P2 BACKUP "off" is a warning for the testers\' phase')
  ok(opened.filter((r) => r.state === 'FAIL').map((r) => r.text.slice(0, 15)).join() === 'BACKUP is "off"', 'P2 ... and a FAIL, the only one, with --open')
  ok(!(await checkRows({ toml, secrets: good, now, open: true }) as Row[]).some((r) => r.state === 'FAIL'), 'P2 with the backup on, --open passes')
  const forRestore = async (v: string) => (await checkRows({ toml: set(toml, 'CLOSED', v), secrets: good, now, closed: true }) as Row[]).filter((r) => r.state === 'FAIL').map((r) => r.text.slice(0, 7)).join()
  ok(await forRestore('"restore-2027"') === '' && await forRestore('""') === 'CLOSED ' && await forRestore('"x"') === 'CLOSED ', 'P2 --closed wants a word that reads instead')
  writeFileSync(f('off.toml'), noBackup)
  ok((await run(preflight, ['check', '--open', '--toml', f('off.toml')])).code === 1 && (await run(preflight, ['check', '--toml', f('off.toml')])).code === 3, 'P2 the command says the same')

  // ---- P3, P4 ----
  writeFileSync(f('shipped.toml'), empty)
  const raw = await run(preflight, ['check', '--secrets', f('full.json'), '--toml', f('shipped.toml')])
  ok(raw.code === 1 && ['MIN_COUNTERSIGN_AT', 'SES_EVENTS_TOPIC_ARN', 'SES_REGION'].every((k) => raw.out.split('\n').some((l) => /FAIL/.test(l) && l.includes(k))), 'P3 wrangler.toml before it is filled in is refused, naming the empty values')
  const required = JSON.parse(line(/^\[secrets\]\nrequired = (\[.*\])$/m, shipped) || '[]')
  ok(JSON.stringify(required) === JSON.stringify(SECRETS), 'P4 wrangler.toml requires exactly the secrets preflight checks')
  const code = readdirSync(join(D, 'src')).map((n) => readFileSync(join(D, 'src', n), 'utf8')).join('\n')
  const read = new Set([...code.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]))
  const bound = new Set([...Object.keys(tomlVars(shipped).vars), ...SECRETS, ...[...shipped.matchAll(/^name = "([A-Z_]+)"$/gm)].map((m) => m[1])])
  // a rig's seams (functions), a local directory's two, and the one that is there only after a rotation
  const known = new Set(['AWS_FETCH', 'BACKUP_FETCH', 'LOG_WITNESS_FETCH', 'DEV', 'DEV_CLOCK_SKEW_MS', 'DIR_RETIRED_KEYS'])
  const lost = [...read].filter((k) => !bound.has(k) && !known.has(k))
  ok(read.size > 20 && lost.length === 0, `P4 every name the directory reads is in wrangler.toml or is a listed secret (${read.size} read${lost.length ? '; missing: ' + lost : ''})`)

  // ---- P6 ----
  type Where = { step: string, state: string, text: string }
  const tree = f('tree')
  mkdirSync(join(tree, 'server/directory'), { recursive: true }); mkdirSync(join(tree, 'kernel/src'), { recursive: true })
  writeFileSync(join(tree, 'server/directory/wrangler.toml'), empty)
  const asked: string[] = []
  const down = { fetchImpl: async (u: string) => { asked.push(u); throw new Error('x') }, lookupImpl: async () => { throw new Error('x') } }
  const none = await whereRows({ root: tree, now, ...down }) as Where[]
  ok(none.length > 8 && none.filter((r) => r.state === 'done').map((r) => r.text).join() === 'this checkout stores accounts and log in the jurisdiction "eu"', 'P6 nothing filled in, nothing up: no step is done, and where the storage goes is said')
  ok(await where([], () => {}, { root: tree, ...down }) === 3 && await where(['--frame'], () => {}, down) === 2, 'P6 exit 3 while a step is open; a usage error is 2')
  const before = asked.length
  ok(await where(['--help'], () => {}, { root: tree, ...down }) === 2 && await where(['--logs'], () => {}, { root: tree, ...down }) === 2 && before > 0 && asked.length === before, 'P6 an option it does not know is a usage error, and nothing is asked')
  writeFileSync(join(tree, 'server/directory/wrangler.toml'), set(toml, 'LOG_WITNESSES', `'[{"name":"w"}]'`))
  writeFileSync(join(tree, 'kernel/src/directory-keys.ts'), line(/^(export const DIRECTORY_KEYS = .*)$/m, dk.out))
  let note = 'id.bento.page/roster-log/v1\n7\nAAAA\n\n— id.bento.page/roster-log/v1 AAAA\n— w AAAA\n'
  const answer = (u: string) => u.endsWith('/v1/keys') ? JSON.stringify({ keys: JSON.parse(pubkeys) })
    : u.endsWith('/v1/backup/status') ? JSON.stringify(kept)
    : u.endsWith('/v1/log/info') ? JSON.stringify({ origin: 'id.bento.page/roster-log/v1', minCountersignAt: Number(FLOOR), storedIn: place }) : u.endsWith('/checkpoint') ? note : u === 'https://home.bento.page/' ? page : 'x'
  let page = readFileSync(new URL('../home/web/identity.html', import.meta.url), 'utf8') // what an --identity build puts on the page
  let place: string | null = 'eu', kept: Record<string, unknown> = { backup: 'on', owedSince: null, written: now - 60_000, all: true, failedAt: null }
  const up = { fetchImpl: async (u: string) => { asked.push(u); return new Response(answer(u), { status: 200, headers: { 'content-security-policy': 'x' } }) }, lookupImpl: async () => ({}) }
  const all = (await whereRows({ root: tree, frame: 'https://frame.example', now, ...up }) as Where[]).filter((r) => !(r.step === 'C2' && /filled in: /.test(r.text)))
  ok(all.every((r) => r.state !== 'not yet') && all.some((r) => /frame site answers/.test(r.text)), `P6 everything up: no step is open (${all.filter((r) => r.state === 'not yet').map((r) => r.text)})`)
  ok(asked.length > 8 && !asked.some((u) => u.includes('/v1/log')), 'P6 without --log the roster log is never asked')
  page = '<main>bento/home</main>'
  const plain = (await whereRows({ root: tree, now, ...up }) as Where[]).filter((r) => r.step === 'C10' && r.state === 'not yet')
  ok(plain.length === 1 && /without --identity: lead nobody to the sign-in host yet/.test(plain[0].text), `P6 bento/home up without the identity: its step stays open, and says why (${plain.map((r) => r.text)})`)
  page = 'id="id-box"'
  const logged = await whereRows({ root: tree, log: true, now, ...up }) as Where[]
  ok(logged.some((r) => r.state === 'done' && /7 entries/.test(r.text)) && logged.some((r) => r.step === 'C5c' && r.state === 'done' && /signed the checkpoint \(w\)/.test(r.text)) && asked.some((u) => u.endsWith('/v1/log/info')), 'P6 with --log: the entries and the witness signatures')
  const book4 = async (k: Record<string, unknown>, check: string | null = null) => { const was = kept; kept = { ...kept, ...k }; const r = (await whereRows({ root: tree, now, backupCheck: check, ...up }) as Where[]).filter((x) => x.step === 'C4b'); kept = was; return r.map((x) => `${x.state}: ${x.text}`).join(' | ') }
  writeFileSync(f('checked.json'), JSON.stringify({ checked: now - 13 * 86_400_000 })); writeFileSync(f('old.json'), JSON.stringify({ checked: now - 15 * 86_400_000 }))
  ok(!/not yet|STOP/.test(await book4({ owedSince: now - 60_000 }, f('checked.json'))), 'P6 the backup on, something owed for a minute, the bucket checked 13 days ago: nothing to do')
  ok(/not yet: .*for 2 h: STOP/.test(await book4({ owedSince: now - 7_300_000 })), 'P6 something owed for two hours says STOP')
  ok(/not yet: .*14 days.*STOP/.test(await book4({}, f('old.json'))) && /not yet: .*STOP/.test(await book4({}, f('none.json'))), 'P6 the last good check of the bucket is 15 days old, or not there: STOP')
  ok(/look: the backup is "off".*STOP before D3/.test(await book4({ backup: 'off' })) && /not yet/.test(await book4({ backup: 'not set' })) && /not yet/.test(await book4({ all: false })), 'P6 off is said, a misspelled setting and an unfinished first run are steps not done')
  ok(await where(['--log', '--keep', f('kept.txt')], () => {}, { root: tree, now, ...up }) !== 2 && readFileSync(f('kept.txt'), 'utf8') === note && await where(['--keep', f('x.txt')], () => {}, down) === 2, 'P6 --log --keep writes the newest checkpoint into a file')
  const keepIt = async () => (await whereRows({ root: tree, log: true, keep: f('kept.txt'), now, ...up }) as Where[]).find((r) => /newest checkpoint is kept/.test(r.text))!, first = note
  const swap = async (t: string) => { note = t; const r = await keepIt(); note = first; return `${r.state} ${/STOP/.test(r.text) ? 'STOP ' : ''}${readFileSync(f('kept.txt'), 'utf8') === first}` }
  const kept4 = [await swap(first), await swap(first.replace('\n7\n', '\n1\n')), await swap(first.replace('\nAAAA\n', '\nBBBB\n')), await swap(first.replace('roster-log/v1\n', 'roster-log/v2\n'))]
  ok(kept4.join() === 'done true,not yet STOP true,not yet STOP true,not yet STOP true', `P6 a shorter log, another one as long, or another name: STOP, and the kept checkpoint stays (${kept4})`)
  ok(await swap(first.replace('\n7\n', '\n8\n')) === 'done false', 'P6 a longer one takes its place'); writeFileSync(f('kept.txt'), first)
  const stored = (rows: Where[]) => rows.find((r) => /is stored in the jurisdiction/.test(r.text))
  note = note.replace('— w ', '— someone-else ')
  ok((await whereRows({ root: tree, log: true, now, ...up }) as Where[]).some((r) => r.step === 'C5c' && r.state === 'not yet' && /missing: w/.test(r.text)), 'P6 with --log: a witness that has not signed is a step not done, whoever else signed')
  place = null
  const astray = stored(await whereRows({ root: tree, log: true, now, ...up }) as Where[])
  ok(stored(logged)?.state === 'done' && astray?.state === 'not yet' && /STOP/.test(astray.text), 'P6 with --log: the log is stored in eu, and one that is not says STOP')
  const book = readFileSync(join(D, 'RUNBOOK.md'), 'utf8')
  ok(new Set(none.map((r) => r.step)).size > 5 && none.every((r) => book.includes(`**${r.step} ·`)), 'P6 every step it names is a step of RUNBOOK.md')

  // ---- P7 ----
  const t2 = renamed(shipped, 'rehearsal.example') as string
  ok(/^name = "bento-id-directory-test"$/m.test(t2) && t2.includes('pattern = "id.rehearsal.example"') && t2.includes('LOG_ORIGIN = "id.rehearsal.example/roster-log/v1"') && !/(id|home)\.bento\.page/.test(t2), 'P7 the Worker, its host and the log get the rehearsal names')
  ok(renamed("'https://signin.id.bento.page' 'https://home.bento.page' 'https://bento.page/releases/'", 'r.example') === "'https://signin.id.r.example' 'https://home.r.example' 'https://bento.page/releases/'", 'P7 the sign-in host and bento/home too; the release channel stays')
  ok(['bento.page', 'test.bento.page', 'x.id.bento.page', 'https://a.example', 'A.example', ''].every((d) => domainProblem(d)) && domainProblem('r.example') === '', 'P7 bento.page and every name under it are refused')

  // ---- P5 ----
  const again = await Promise.all([run(preflight, join1), run(dirkey, ['keygen', '--out', f('dir.json')]), run(lever, ['keygen', '--out', f('lever.jwk')], true), run(pqkeys, ['keygen', '--out', f('pq.json')], true),
    { code: spawnSync(process.execPath, [join(D, 'logkeys.mjs'), 'keygen', '--out', f('log.json')]).status, out: '' }])
  ok(again.every((r) => r.code !== 0) && JSON.parse(readFileSync(f('secrets.json'), 'utf8')).CHALLENGE_KEY === good.CHALLENGE_KEY, `P5 no tool writes over a file that exists (${again.map((r) => r.code)})`)
  writeFileSync(f('broken.json'), `{"DIR_KEY_JWK": "${good.DIR_PQ_KEY}`)
  await run(preflight, ['check', '--secrets', f('broken.json'), ...T])
  writeFileSync(f('odd.json'), JSON.stringify({ ...good, DIR_KEY_JWK: good.DIR_KEY_JWK.slice(1) }))
  await run(preflight, ['check', '--secrets', f('odd.json'), ...T])
  const secret = [good.CHALLENGE_KEY, good.DIR_PQ_KEY, good.VRF_KEY, JSON.parse(good.DIR_KEY_JWK).d, JSON.parse(good.LOG_KEY_JWK).d, good.SES_SECRET_ACCESS_KEY, JSON.parse(readFileSync(f('lever.jwk'), 'utf8')).d, good.BACKUP_SECRET_ACCESS_KEY, JSON.parse(good.BACKUP_SIGN_KEY).d, good.BACKUP_NAME_KEY, JSON.parse(readFileSync(f('bk/backup-offline.json'), 'utf8')).restore.d, JSON.parse(readFileSync(f('dir-2.json'), 'utf8')).jwk.d]
  const text = said.join('\n')
  ok(text.length > 1000 && secret.every((s) => typeof s === 'string' && s.length > 15 && !text.includes(s) && !text.includes(s.slice(0, 12))), 'P5 nothing any tool said carries a secret, or the start of one')
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${pass}/${pass + fail} passed`)
if (fail) process.exit(1)
