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
//   P2  each value ABSENT, empty or malformed is a FAIL naming it, and nothing else fails
//   P3  the shipped wrangler.toml is refused, naming what the maintainer fills in
//   P4  the list of secrets is one list: preflight, wrangler.toml, the directory's code
//   P5  no message carries a secret; no tool writes over a file
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
  let toml = shipped
  for (const [k, v] of Object.entries({
    DIR_PUBKEYS: `'${pubkeys}'`, LEVER_PUBKEY: `"${line(/LEVER_PUBKEY = (\S+)/, lv.out)}"`, SES_REGION: '"eu-west-1"', MAIL_FROM: '"bento/id <id@mail.example.com>"',
    SES_CONFIGURATION_SET: '"bento-id"', SES_EVENTS_TOPIC_ARN: '"arn:aws:sns:eu-west-1:123456789012:bento-id"', MIN_COUNTERSIGN_AT: `"${FLOOR}"`,
  })) toml = set(toml, k, v)
  writeFileSync(f('wrangler.toml'), toml)
  const T = ['--toml', f('wrangler.toml')]
  const join1 = ['secrets', '--dir-key', f('dir.json'), '--log-keys', f('log.json'), '--pq-key', f('pq.json'), '--out', f('secrets.json'), ...T]
  const made = await run(preflight, join1)
  ok(made.code === 0 && (statSync(f('secrets.json')).mode & 0o777) === 0o600, 'P1 the secrets file is written, mode 0600')
  const half = await run(preflight, ['check', '--secrets', f('secrets.json'), ...T])
  ok(half.code === 1 && /DO NOT DEPLOY: 1 /.test(half.out) && /SES_ACCESS_KEY_ID/.test(half.out), 'P1 with the SES values still empty: DO NOT DEPLOY, naming SES_ACCESS_KEY_ID')
  const good: Env = { ...JSON.parse(readFileSync(f('secrets.json'), 'utf8')), SES_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', SES_SECRET_ACCESS_KEY: 'throwaway-throwaway-throwaway' }
  writeFileSync(f('full.json'), JSON.stringify(good))
  const full = await run(preflight, ['check', '--secrets', f('full.json'), ...T])
  ok(full.code === 0 && /every needed value is there and reads \(1 warnings\)/.test(full.out) && /WARN +LOG_WITNESSES is empty/.test(full.out), 'P1 filled in: exit 0, and the missing witness is still a warning')
  const later = await run(preflight, ['check', ...T])
  ok(later.code === 3 && /NOT checked/.test(later.out), 'P1 without the secrets: exit 3, never a pass')

  // ---- P2: one thing wrong at a time ----
  const failsOf = async (t: string, s: Env) => (await checkRows({ toml: t, secrets: s, now }) as Row[]).filter((r) => r.state === 'FAIL').map((r) => r.text)
  ok((await failsOf(toml, good)).length === 0, 'P2 control: nothing fails with every value right')
  const other = JSON.parse((await mintLogKeys()).secrets.LOG_KEY_JWK)
  const swapped = { ...JSON.parse(good.DIR_KEY_JWK), d: other.d }
  const wrongSecret: [string, string | undefined][] = [
    ...SECRETS.flatMap((k: string): [string, string | undefined][] => [[k, undefined], [k, '']]),
    ['CHALLENGE_KEY', 'short'], ['DIR_KEY_JWK', '{'], ['DIR_KEY_JWK', JSON.stringify(swapped)], ['DIR_PQ_KEY', 'AAAA'], ['LOG_KEY_JWK', good.DIR_KEY_JWK], ['VRF_KEY', 'AAAA'], ['VRF_KEY', 'A'.repeat(43)],
  ]
  for (const [k, v] of wrongSecret) {
    const s = { ...good }
    if (v === undefined) delete s[k]; else s[k] = v
    const bad = await failsOf(toml, s)
    ok(bad.length >= 1 && bad.some((t) => t.includes(k) || (/^mail/.test(t) && /^SES_/.test(k))), `P2 ${k} ${v === undefined ? 'absent' : v === '' ? 'empty' : 'malformed'} is a FAIL naming it (${bad.length})`)
  }
  const wrongVar: [string, string, string][] = [
    ['MIN_COUNTERSIGN_AT', '""', 'empty'], ['MIN_COUNTERSIGN_AT', FLOOR, 'not quoted'], ['MIN_COUNTERSIGN_AT', `"${FLOOR.slice(0, 10)}"`, 'in seconds'],
    ['MIN_COUNTERSIGN_AT', `"${now + 86_400_000}"`, 'in the future'], ['MIN_COUNTERSIGN_AT', '"2026-12-28"', 'a date'],
    ['SES_REGION', '""', 'empty'], ['MAIL_FROM', '""', 'empty'], ['SES_CONFIGURATION_SET', '""', 'empty'], ['SES_EVENTS_TOPIC_ARN', '""', 'empty'],
    ['SES_EVENTS_TOPIC_ARN', '"arn:aws:sns:us-east-1:123456789012:bento-id"', 'in another region'], ['MAILER', '"log"', 'the local one'],
    ['DIR_KID', '"Dir 1"', 'a kid nobody can pin'], ['DIR_PQ_KID', '""', 'empty'], ['DIR_PUBKEYS', '"nonsense"', 'not a list'],
    ['DIR_KID', '"dir-2"', 'another key than DIR_KEY_JWK'], ['LEVER_PUBKEY', '"AAAA"', 'not a point'], ['LOG_WITNESSES', '"[{}]"', 'an entry that does not read'], ['INCIDENTS', '"x"', 'not a list'],
  ]
  for (const [k, v, what] of wrongVar) {
    const bad = await failsOf(set(toml, k, v), good)
    ok(bad.length >= 1 && bad.some((t) => t.includes(k)), `P2 ${k} ${what} is a FAIL naming it (${bad.length})`)
  }
  ok((await failsOf(toml.replace('\n[vars]\n', '\n[vars]\nDEV = "1"'), good)).some((t) => /^DEV is set/.test(t)), 'P2 DEV set is a FAIL')
  ok((await failsOf(toml.replace('\n[vars]\n', '\n[vars]\nVRF_KEY = "x"'), good)).some((t) => /VRF_KEY is in wrangler.toml, which is public/.test(t)), 'P2 a secret put into wrangler.toml is a FAIL')
  const one = { ...good, VRF_KEY: JSON.parse(good.DIR_KEY_JWK).d }
  ok((await failsOf(toml, one)).join() === 'no private key is used for two purposes', 'P2 one private key for two purposes is a FAIL')
  const off = (await checkRows({ toml: set(set(toml, 'PQ_SEALS', '"off"'), 'LEVER_PUBKEY', '""'), secrets: good, now }) as Row[]).filter((r) => r.state === 'WARN').map((r) => r.text)
  ok(off.some((t) => /^PQ_SEALS/.test(t)) && off.some((t) => /^LEVER_PUBKEY/.test(t)), 'P2 seals off, or no lever, is a warning')

  // ---- P3, P4 ----
  writeFileSync(f('shipped.toml'), shipped)
  const raw = await run(preflight, ['check', '--secrets', f('full.json'), '--toml', f('shipped.toml')])
  ok(raw.code === 1 && ['MIN_COUNTERSIGN_AT', 'SES_EVENTS_TOPIC_ARN', 'SES_REGION'].every((k) => raw.out.split('\n').some((l) => /FAIL/.test(l) && l.includes(k))), 'P3 wrangler.toml as shipped is refused, naming the empty values')
  const required = JSON.parse(line(/^\[secrets\]\nrequired = (\[.*\])$/m, shipped) || '[]')
  ok(JSON.stringify(required) === JSON.stringify(SECRETS), 'P4 wrangler.toml requires exactly the secrets preflight checks')
  const code = readdirSync(join(D, 'src')).map((n) => readFileSync(join(D, 'src', n), 'utf8')).join('\n')
  const read = new Set([...code.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]))
  const bound = new Set([...Object.keys(tomlVars(shipped).vars), ...SECRETS, ...[...shipped.matchAll(/^name = "([A-Z_]+)"$/gm)].map((m) => m[1])])
  // a rig's seams (functions), a local directory's two, and the one that is there only after a rotation
  const known = new Set(['AWS_FETCH', 'LOG_WITNESS_FETCH', 'DEV', 'DEV_CLOCK_SKEW_MS', 'DIR_RETIRED_KEYS'])
  const lost = [...read].filter((k) => !bound.has(k) && !known.has(k))
  ok(read.size > 20 && lost.length === 0, `P4 every name the directory reads is in wrangler.toml or is a listed secret (${read.size} read${lost.length ? '; missing: ' + lost : ''})`)

  // ---- P5 ----
  const again = await Promise.all([run(preflight, join1), run(dirkey, ['keygen', '--out', f('dir.json')]), run(lever, ['keygen', '--out', f('lever.jwk')], true), run(pqkeys, ['keygen', '--out', f('pq.json')], true)])
  ok(again.every((r) => r.code !== 0) && JSON.parse(readFileSync(f('secrets.json'), 'utf8')).CHALLENGE_KEY === good.CHALLENGE_KEY, `P5 no tool writes over a file that exists (${again.map((r) => r.code)})`)
  writeFileSync(f('broken.json'), `{"DIR_KEY_JWK": "${good.DIR_PQ_KEY}`)
  await run(preflight, ['check', '--secrets', f('broken.json'), ...T])
  writeFileSync(f('odd.json'), JSON.stringify({ ...good, DIR_KEY_JWK: good.DIR_KEY_JWK.slice(1) }))
  await run(preflight, ['check', '--secrets', f('odd.json'), ...T])
  const secret = [good.CHALLENGE_KEY, good.DIR_PQ_KEY, good.VRF_KEY, JSON.parse(good.DIR_KEY_JWK).d, JSON.parse(good.LOG_KEY_JWK).d, good.SES_SECRET_ACCESS_KEY, JSON.parse(readFileSync(f('lever.jwk'), 'utf8')).d, JSON.parse(readFileSync(f('dir-2.json'), 'utf8')).jwk.d]
  const text = said.join('\n')
  ok(text.length > 1000 && secret.every((s) => typeof s === 'string' && s.length > 15 && !text.includes(s) && !text.includes(s.slice(0, 12))), 'P5 nothing any tool said carries a secret, or the start of one')
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${pass}/${pass + fail} passed`)
if (fail) process.exit(1)
