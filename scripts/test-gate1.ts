#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The JavaScript reference (kernel/src/gate1.ts) against the gate-1 corpus,
// read from disk exactly as a native host's rig reads it.
//
//   node scripts/test-gate1.ts
//
// Every host's verifier must reach the same verdict on every row:
//   - served: one release matches every block, or UNKNOWN (security §36 and
//     the 2026-10-21 grammar);
//   - strict: the file:// fallback passes both genuine saves and refuses all
//     16 tampers (security §15);
//   - history: anti-rollback.
// The history's signature is checked first with the corpus's TEST key, as a
// host checks the real one with the release key.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPublicKey, verify } from 'node:crypto'
import { verifyServed, verifyServedHeld, verifyStrict, acceptHistory, hostPolicy, historyProblems, floorProblems, markOf, scanBlocks, parseStartTag, parseEndTag, type History, type StrictExpected } from '../kernel/src/gate1.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'home/fixtures/gate1')
const read = (p: string) => readFileSync(join(DIR, p), 'utf8')
const E = JSON.parse(read('expected.json'))

console.log('\nthe signed history (verified with the corpus TEST key, as hosts verify the release key)')
const envelope = JSON.parse(read('history.json'))
const pub = createPublicKey({ key: JSON.parse(read('test-public-key.json')), format: 'jwk' })
const sigOk = verify('sha256', Buffer.from(envelope.payload, 'utf8'), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(envelope.sig, 'base64'))
ok(sigOk, 'history.json verifies')
const tampered = envelope.payload.replace('1.0.0', '1.0.1')
ok(!verify('sha256', Buffer.from(tampered, 'utf8'), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(envelope.sig, 'base64')), 'a tampered payload does not')
const history: History = JSON.parse(envelope.payload)

console.log('\nserved: ONE release must match EVERY block')
const markedUnmarked: string[] = []
for (const row of E.served) {
  const v = await verifyServed(read(row.case), history)
  const got = v.verdict === 'genuine' ? `genuine ${v.release.version}` : 'unknown'
  const want = row.verdict === 'genuine' ? `genuine ${row.release}` : 'unknown'
  ok(got === want, `${row.case.replace('served/', '')}: ${want}${v.verdict === 'unknown' ? ` (${v.reason})` : ''}`)
  if (v.verdict === 'genuine') {
    if (v.unsafe !== null) markedUnmarked.push(row.case)
    const p = v.csp
    ok(p.includes(`'${v.release.pins.scriptSrc[0]}'`) && !/unsafe-eval|'unsafe-inline'[^;]*script|script-src[^;]*\*/.test(p) && p.startsWith("default-src 'none'"),
      `  …served under its own pins, with no unsafe-eval or wildcard script source`)
  }
}

ok(markedUnmarked.length === 0, `G1 every genuine served verdict is above the floor (unsafe: null) under a history with no marks${markedUnmarked.length ? ': ' + markedUnmarked.join(', ') : ''}`)

console.log('\nambiguous: two entries matching every block is UNKNOWN, never "the first"')
console.log('\nblock offsets: a host can splice a whole element without a second parser (home-webext, W2)')
{
  let blocks = 0, bad: string[] = []
  for (const row of E.served) {
    const html = read(row.case)
    let scanned
    try { scanned = scanBlocks(html) } catch { continue }
    for (const b of scanned) {
      blocks++
      const open = html.slice(b.tagStart, b.start), close = html.slice(b.start + b.text.length, b.end)
      const st = parseStartTag(html, b.tagStart), et = parseEndTag(html, b.start + b.text.length)
      if (open !== b.attrs || st?.end !== b.start || st?.name !== b.tag) bad.push(`${row.case} @${b.tagStart}: open tag`)
      if (et?.end !== b.end || et?.name !== b.tag || !close.endsWith('>')) bad.push(`${row.case} @${b.tagStart}: close tag ${JSON.stringify(close)}`)
    }
  }
  ok(blocks > 100 && bad.length === 0, `on every served row (${blocks} blocks): html.slice(tagStart, start) is the exact start tag and html.slice(start + text.length, end) the exact end tag${bad.length ? ' — ' + bad.slice(0, 3).join('; ') : ''}`)
}

console.log('\nthe frozen REAL release: bento.page\'s slides 1.2.10 shell and its signed history (vault)')
const heldHistories: Record<string, History> = {}
{
  const verifies = (name: string) => {
    const f = E.histories[name]
    const env = JSON.parse(read(f.history))
    heldHistories[name] = JSON.parse(env.payload)
    try {
      const k = createPublicKey({ key: JSON.parse(read(f.key)), format: 'jwk' })
      return verify('sha256', Buffer.from(env.payload, 'utf8'), { key: k, dsaEncoding: 'ieee-p1363' }, Buffer.from(env.sig, 'base64'))
    } catch { return false } // not even a key on the curve
  }
  ok(verifies('real'), 'the real history verifies with the real release key')
  ok(verifies('synthetic'), 'the synthetic history verifies with the corpus test key')
  // the frozen key must BE the key every shipped file trusts, not a copy that drifted
  const upd = readFileSync(join(DIR, '..', '..', '..', 'kernel/src/update.ts'), 'utf8')
  const jwk = JSON.parse(read(E.histories.real.key))
  ok(upd.includes(`x: '${jwk.x}'`) && upd.includes(`y: '${jwk.y}'`), 'the frozen release key is the one kernel/src/update.ts embeds')

  // the synthetic history must have the real one's SHAPE, so a host built against
  // the corpus can't be surprised by what is actually published
  const real = heldHistories.real, syn = heldHistories.synthetic
  const keys = (o: object) => Object.keys(o).sort().join(',')
  ok(keys(syn) === keys(real), `the history payloads have the same fields (${keys(real)})`)
  ok(keys(syn.releases[0]) === keys(real.releases[0]), `the release entries have the same fields (${keys(real.releases[0])})`)
  ok(keys(syn.releases[0].pins) === keys(real.releases[0].pins) && keys(syn.releases[0].pins.blocks) === keys(real.releases[0].pins.blocks), 'the pins have the same fields, block ids included')
  ok(syn.v === real.v && syn.releases[0].pins.v === real.releases[0].pins.v, 'the same format versions')
  const APP = /^bento-[a-z][a-z0-9-]*$/
  ok(APP.test(real.app) && APP.test(syn.app), `both apps have the published form "bento-<app>" (${real.app}, ${syn.app})`)
  ok(real.app !== 'slides' && !E.histories.real.history.split('/').includes(real.app), 'the real app id is not a directory name: compare against the history\'s app, never a path')
}

console.log('\nheld histories: a file that names no app is matched by trying EVERY history the host holds')
for (const row of E.held) {
  const v = await verifyServedHeld(read(row.case), row.held.map((n: string) => heldHistories[n]))
  const got = v.verdict === 'genuine' ? `genuine ${v.app} ${v.release.version}` : 'unknown'
  const want = row.verdict === 'genuine' ? `genuine ${row.app} ${row.release}` : 'unknown'
  ok(got === want, `${row.name} [${row.held.join(', ')}]: ${want}${got !== want ? ` (got ${got})` : ''} (${row.why})`)
  if (v.verdict === 'genuine') ok(v.unsafe === null, `  …and unsafe: null, as published histories carry no marks (G1)`)
}
{
  // the empty document block is real: the published shell carries no doc at all
  const doc = scanBlocks(read(E.histories.real.history.replace('history.json', 'Bento_Slides.bento.html'))).find((b) => b.id === 'bento-doc')
  ok(doc !== undefined && doc.text.trim() === '', 'the published 1.2.10 shell\'s document block is empty (a fresh shell)')
}

for (const row of E.ambiguous) ok((await verifyServed(read(row.case), row.history)).verdict === row.verdict, `${row.case.replace('served/', '')} under its own history: ${row.verdict} (${row.why})`)

console.log('\nstrict (file://): both genuine saves pass, all 16 tampers refuse')
const expected: StrictExpected = JSON.parse(read('strict-expected.json'))
let tampers = 0
for (const row of E.strict) {
  const v = verifyStrict(read(row.case), expected)
  if (!row.ok) tampers++
  ok(v.ok === row.ok, `${row.case.replace('strict/', '')}: ${row.ok ? 'pass' : `refuse (${v.ok ? 'PASSED' : v.reason})`}`)
}
ok(tampers === 16, 'the corpus carries exactly the 16 tamper rows')

console.log('\nhistory: anti-rollback')
for (const row of E.history) ok(acceptHistory(row.held, row.incoming, E.app).ok === row.ok, `${row.name}: ${row.ok ? 'accept' : 'refuse'} (${row.why})`)

console.log('\nthe CSP a host serves under (security §17 verifies the string)')
{
  const p = hostPolicy(history.releases[0].pins)
  ok(/script-src 'sha256-[A-Za-z0-9+/=]+' 'sha256-[A-Za-z0-9+/=]+' blob:;/.test(p), 'script-src is the two pins plus blob:, nothing else')
  ok(!p.includes('unsafe-eval') && !/script-src[^;]*unsafe-inline/.test(p), 'no unsafe-eval, no unsafe-inline scripts')
  ok(p.includes("object-src 'none'") && p.includes("base-uri 'none'") && p.includes("form-action 'none'"), "object-src, base-uri and form-action are 'none'")
}

console.log('\nthe security floor (B5): unsafe marks in the history (home/fixtures/gate1/floor, outside the K5 corpus)')
{
  // G1: shipped histories are untouched by the new grammar
  for (const [name, h] of Object.entries({ synthetic: history, ...heldHistories })) {
    ok(historyProblems(h).length === 0 && floorProblems(h).length === 0 && !('unsafe' in h), `G1 ${name}: the published shape (three keys, no marks) is well-formed`)
  }
  const F = JSON.parse(read('floor/cases.json'))
  const base: History = JSON.parse(JSON.parse(read(F.base.replace('../', ''))).payload)
  type Mark = NonNullable<History['unsafe']>[number]
  const withMarks = (unsafe: Mark[] | undefined, extra: object = {}): History => {
    const h: History = { ...base, ...extra }
    if (unsafe !== undefined) h.unsafe = unsafe
    return h
  }
  console.log('  grammar (G2)')
  for (const row of F.grammar) {
    const unsafe = row.repeat ? Array.from({ length: row.repeat }, () => row.unsafe[0]) : row.unsafe
    const p = historyProblems(withMarks(unsafe, row.extra))
    // a refusal must be for THIS row's rule, so dropping one rule can't hide behind another
    const right = row.ok ? p.length === 0 : p.some((x) => x.includes(row.problem))
    ok(right, `G2 ${row.name}: ${row.ok ? 'well-formed' : `refused: ${row.problem}`}${p.length ? ` (${p.join('; ')})` : ''} (${row.why})`)
  }
  console.log('  anti-rollback: a mark is permanent (G3)')
  for (const row of F.accept) {
    const r = acceptHistory(withMarks(row.held), withMarks(row.incoming), base.app)
    ok(r.ok === row.ok, `G3 ${row.name}: ${row.ok ? 'accept' : 'refuse'}${r.ok ? '' : ` (${r.reason})`} (${row.why})`)
  }
  console.log('  the genuine verdict carries the mark (G4)')
  for (const row of F.verdicts) {
    const h = withMarks(row.unsafe)
    const html = read(row.file.replace('../', ''))
    const v = await verifyServed(html, h)
    const got = v.verdict === 'genuine' ? (v.unsafe?.ref ?? null) : 'unknown'
    ok(v.verdict === row.verdict && got === row.mark, `G4 ${row.name}: genuine, mark ${row.mark}${got !== row.mark ? ` (got ${got})` : ''} (${row.why})`)
    const held = await verifyServedHeld(html, [h, heldHistories.real])
    ok(held.verdict === 'genuine' && held.unsafe?.ref === (row.mark ?? undefined) && (held.unsafe === null) === (row.mark === null), `G4 ${row.name}: verifyServedHeld carries the same mark`)
    if (v.verdict === 'genuine') ok(markOf(h, v.release.version)?.ref === (row.mark ?? undefined), `G4 ${row.name}: markOf agrees`)
  }
}

console.log('\nno shipped app imports gate 1 (G6): the floor changes hosts only, never a shipped shell')
{
  const ROOT = join(DIR, '..', '..', '..')
  const hits: string[] = []
  let files = 0
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const f = join(d, n)
      if (n === 'node_modules') continue
      if (statSync(f).isDirectory()) { walk(f); continue }
      if (!/\.(ts|tsx|js|mjs)$/.test(n)) continue
      files++
      if (f.endsWith(join('kernel', 'src', 'gate1.ts'))) continue
      if (/from\s+['"][^'"]*gate1(\.ts|\.js)?['"]|import\(\s*['"][^'"]*gate1/.test(readFileSync(f, 'utf8'))) hits.push(f.slice(ROOT.length + 1))
    }
  }
  for (const d of ['slides/src', 'spaces/src', 'dash/src', 'type/src', 'kernel/src']) { try { walk(join(ROOT, d)) } catch { /* an app not in this tree */ } }
  ok(files > 50 && hits.length === 0, `G6 no import of gate1 under slides/spaces/dash/type/kernel src (${files} files)${hits.length ? ': ' + hits.join(', ') : ''}`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
