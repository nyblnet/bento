#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The signed release history (K4, security §36): append-only, anti-rollback,
// and a file matches a release only if ONE entry matches EVERY block.
//
//   node scripts/test-release-history.ts
//
// Synthetic shells and saved files (tiny, deterministic) stand in for real
// releases, so this runs in CI without a browser. sign-history.mjs is driven
// end to end with a throwaway TEST key, never the release key.

import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { derivePins } from './lib/release-pins.mjs'
import { nextHistory, acceptHistory, matchRelease, historyProblems, liveHistoryProblem } from './lib/release-history.mjs'
import { signPayload, verifyEnvelope } from './sign-payload.mjs'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const throws = (f: () => unknown, re?: RegExp) => { try { f(); return false } catch (e) { return !re || re.test((e as Error).message) } }

const S = 'scr' + 'ipt'
const html = (o: { rt?: string; css?: string; loader?: string; remover?: string | null; extra?: string }) =>
  `<!DOCTYPE html><html><head><${S} type="application/bento+json" id="bento-doc">{}</${S}>` +
  `<${S} type="bento/deflate-b86" id="bento-rt-css">${o.css ?? 'CSS1'}</${S}>` +
  `<${S} type="bento/deflate-b86" id="bento-rt">${o.rt ?? 'RT1'}</${S}>` +
  `<${S}>${o.loader ?? 'load1()'}</${S}>${o.extra ?? ''}</head><body>` +
  (o.remover === null ? '' : `<div data-bento-preview="1">p</div><${S} data-bento-preview="1">${o.remover ?? 'rm()'}</${S}>`) +
  '</body></html>'
const release = (version: string, o: Parameters<typeof html>[0] = {}) => {
  const shell = html({ ...o, remover: null }), saved = html(o)
  return { entry: { version, sha256: version.replace(/\./g, '').padEnd(64, 'a'), at: '2026-10-21T00:00:00.000Z', pins: derivePins(shell, saved) }, saved }
}

const r1 = release('1.0.0'), r2 = release('1.1.0', { loader: 'load2()' }), r3 = release('1.2.0', { rt: 'RT3', loader: 'load3()' })

console.log('\nthe history only grows (nextHistory)')
const h1 = nextHistory('bento-test', null, r1.entry)
ok(h1.releases.length === 1 && historyProblems(h1).length === 0, 'the first history holds the first release')
const h2 = nextHistory('bento-test', h1, r2.entry)
ok(h2.releases.map((e) => e.version).join() === '1.1.0,1.0.0', 'a newer release is added, newest first')
ok(nextHistory('bento-test', h2, r2.entry).releases.length === 2, 're-signing the same release is a no-op')
ok(throws(() => nextHistory('bento-test', h2, release('1.0.5').entry), /not newer/), 'a release older than the newest held is refused')
ok(throws(() => nextHistory('bento-test', h2, { ...r2.entry, sha256: 'b'.repeat(64) }), /different bytes/), 'a changed entry for a held version is refused')
ok(throws(() => nextHistory('bento-other', h2, release('2.0.0').entry), /is for bento-test/), "a history held for another app is refused")

console.log('\nthe security floor: nextHistory signs unsafe marks (G5)')
// the rows run against a nextHistory passed in, so the in-rig mutant below can run them again
const AT = '2026-12-04T10:00:00.000Z'
async function floorRows(next: typeof nextHistory, say: (c: boolean, m: string) => void) {
  const a = next('bento-test', null, r1.entry), b = next('bento-test', a, r2.entry)
  say(!('unsafe' in b) && JSON.stringify(b) === JSON.stringify(h2), 'G5 no marks: the history is byte-for-byte what it was before marks existed (no unsafe key)')
  const c = next('bento-test', b, r3.entry, [{ version: '1.0.0', ref: 'BSA-2026-01', at: AT }])
  say(JSON.stringify(c.unsafe) === JSON.stringify([{ version: '1.0.0', fixed: '1.2.0', at: AT, ref: 'BSA-2026-01' }]), 'G5 a mark is signed as {version, fixed: this release, at, ref}')
  say(historyProblems(c).length === 0, 'G5 and the hosts\' grammar accepts it')
  const r4 = release('1.3.0', { rt: 'RT4', loader: 'load4()' })
  const d = next('bento-test', c, r4.entry)
  say(JSON.stringify(d.unsafe) === JSON.stringify(c.unsafe), 'G5 the next release carries the held marks verbatim')
  say(acceptHistory(c, d, 'bento-test').ok, 'G5 and a host holding the marked history accepts it')
  const e = next('bento-test', c, r4.entry, [{ version: '1.1.0', ref: 'BSA-2026-02', at: AT }])
  say(e.unsafe?.map((m) => m.version).join() === '1.1.0,1.0.0', 'G5 a new mark is added beside the held ones, newest first')
  say(JSON.stringify(next('bento-test', c, r3.entry, [{ version: '1.0.0', ref: 'BSA-2026-01', at: '2027-01-01T00:00:00.000Z' }])) === JSON.stringify(c), 'G5 re-signing the same release with the same mark is a no-op (the held time is kept)')
  say(throws(() => next('bento-test', c, r3.entry, [{ version: '1.0.0', ref: 'BSA-2026-09', at: AT }]), /never changed/), 'G5 changing a held mark is refused')
  say(throws(() => next('bento-test', b, r3.entry, [{ version: '1.2.0', ref: 'A', at: AT }]), /hosts refuse/), 'G5 the release being signed can\'t mark itself (the newest is never marked)')
  say(throws(() => next('bento-test', b, r3.entry, [{ version: '1.0.5', ref: 'A', at: AT }]), /not in the history/), 'G5 a mark on a release not in the history is refused')
  say(throws(() => next('bento-test', b, r3.entry, [{ version: '1.0.0', ref: 'not an id', at: AT }]), /malformed ref/), 'G5 a malformed ref is refused')
  say(throws(() => next('bento-test', b, r3.entry, [{ version: '1.0.0', ref: 'A', at: 'yesterday' }]), /malformed time/), 'G5 a malformed time is refused')
  const f = next('bento-test', c, r4.entry, [{ version: '1.2.0', ref: 'BSA-2026-03', at: AT }])
  say(JSON.stringify(f.unsafe) === JSON.stringify([{ version: '1.2.0', fixed: '1.3.0', at: AT, ref: 'BSA-2026-03' }, ...c.unsafe!]) && acceptHistory(c, f, 'bento-test').ok,
    'G5 the release a held mark names as its fix can be marked later: the held mark is unchanged, and a host holding it accepts the result')
}
await floorRows(nextHistory, ok)

console.log('\n  in-rig mutant: a nextHistory that drops the held marks must turn the G5 rows red')
{
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'lib/release-history.mjs'), 'utf8')
  const FROM = '  const unsafe = [...(held?.unsafe ?? [])]'
  const n = src.split(FROM).length - 1
  ok(n === 1, `the mutant's anchor occurs exactly once (${n})`)
  const mutDir = mkdtempSync(join(tmpdir(), 'bento-history-mutant-'))
  try {
    const abs = new URL('../../kernel/src/gate1.ts', new URL('lib/', import.meta.url)).href
    writeFileSync(join(mutDir, 'release-history.mjs'), src.replace(FROM, '  const unsafe = []').replace("'../../kernel/src/gate1.ts'", JSON.stringify(abs)))
    const mut = (await import(join(mutDir, 'release-history.mjs'))).nextHistory as typeof nextHistory
    let red = 0
    await floorRows(mut, (c) => { if (!c) red++ })
    ok(red > 0, `the mutant is killed by ${red} G5 row(s)`)
  } finally { rmSync(mutDir, { recursive: true, force: true }) }
}

console.log('\na host accepts a history only forward (acceptHistory)')
const h3 = nextHistory('bento-test', h2, r3.entry)
ok(acceptHistory(null, h1, 'bento-test').ok, 'the first history a host sees is accepted')
ok(acceptHistory(h2, h3, 'bento-test').ok, 'a newer history that keeps every held entry is accepted')
ok(acceptHistory(h2, h2, 'bento-test').ok, 'the same history again is accepted')
const lacks = { ...h3, releases: h3.releases.filter((e) => e.version !== '1.0.0') }
ok(!acceptHistory(h2, lacks, 'bento-test').ok && /lacks 1\.0\.0/.test(acceptHistory(h2, lacks, 'bento-test').reason ?? ''), 'ROLLBACK refused: a history lacking an entry the host holds')
ok(!acceptHistory(h3, h2, 'bento-test').ok && /older/.test(acceptHistory(h3, h2, 'bento-test').reason ?? ''), 'ROLLBACK refused: a replayed older history (lower newest version)')
const changed = { ...h3, releases: h3.releases.map((e) => (e.version === '1.0.0' ? { ...e, sha256: 'c'.repeat(64) } : e)) }
ok(!acceptHistory(h3, changed, 'bento-test').ok, 'a history that changes a held entry is refused')
ok(!acceptHistory(null, h3, 'bento-other').ok, "another app's history is refused")
ok(!acceptHistory(null, { ...h3, releases: [h3.releases[1], h3.releases[0]] }, 'bento-test').ok, 'a history not newest-first is refused')

console.log('\na file matches ONE release on EVERY block, or is UNKNOWN (matchRelease)')
ok((await matchRelease(h3, r1.saved))?.version === '1.0.0', 'a 1.0.0 file matches 1.0.0')
ok((await matchRelease(h3, r2.saved))?.version === '1.1.0', '1.0.0 and 1.1.0 share a runtime; the loader tells them apart')
ok((await matchRelease(h3, html({ loader: 'loadX()' }))) === null, 'a known runtime with an unknown loader is UNKNOWN (a partial match)')
ok((await matchRelease(h3, html({ remover: 'rmX()' }))) === null, 'an unknown remover is UNKNOWN')
ok((await matchRelease(h3, html({ css: 'CSSX' }))) === null, 'an unknown stylesheet block is UNKNOWN')
ok((await matchRelease(h3, html({ extra: `<${S}>evil()</${S}>` }))) === null, 'an extra executable script is UNKNOWN')
ok((await matchRelease(h3, html({ extra: `<${S} type="bento/deflate-b86" id="bento-rt">RT1</${S}>` }))) === null, 'two bento-rt blocks are UNKNOWN (exactly one per id)')
ok((await matchRelease(h3, html({ rt: 'RTX' }))) === null, 'an unknown runtime is UNKNOWN')
const twin = { ...h3, releases: [{ ...r1.entry, version: '1.3.0' }, ...h3.releases] }
ok((await matchRelease(twin, r1.saved)) === null, 'two entries with identical blocks are ambiguous: UNKNOWN')

console.log('\nthe grammar (security, 2026-10-21): only Bento data types are inert; foreign markup is UNKNOWN')
{
  const genuine = r1.saved
  ok((await matchRelease(h3, genuine))?.version === '1.0.0', 'control: the genuine file matches')
  const head = (extra: string) => genuine.replace('</head>', extra + '</head>')
  const body = (extra: string) => genuine.replace('</body>', extra + '</body>')
  const rows: Array<[string, string]> = [
    ['an external <script src=…>', head(`<${S} src="https://evil.example/x.js"></${S}>`)],
    ['a script of an unknown type', head(`<${S} type="text/x-template">x</${S}>`)],
    ['an inline type="module" script', head(`<${S} type="module">x</${S}>`)],
    ['type="Module" (another case)', head(`<${S} type="Module">x</${S}>`)],
    ['type="text/JavaScript" (a JS type, mixed case)', head(`<${S} type="text/JavaScript">x</${S}>`)],
    ['a data type in different case', genuine.replace('type="application/bento+json"', 'type="Application/Bento+JSON"')],
    ['an uppercase <SCRIPT>', head(`<SCRIPT>x</SCRIPT>`)],
    ['a NUL inside the type attribute name', genuine.replace('type="bento/deflate-b86" id="bento-rt"', 'ty\u0000pe="bento/deflate-b86" id="bento-rt"')],
    ['an <iframe>', body('<iframe src="https://evil.example/"></iframe>')],
    ['an <object>', body('<object data="x"></object>')],
    ['an <embed>', body('<embed src="x">')],
    ['a <base>', head('<base href="https://evil.example/">')],
    ['a <meta> refresh', head('<meta http-equiv="refresh" content="0;url=https://evil.example/">')],
    ['a <meta> CSP', head(`<meta http-equiv='Content-Security-Policy' content="script-src *">`)],
    ['an on*= attribute', genuine.replace('<body>', '<body onload="evil()">')],
    ['a comment holding a <script>, before the loader', head(`<!-- <${S}>evil()</${S}> -->`)],
    ['a <script> inside <textarea>', body(`<textarea><${S}>x</${S}></textarea>`)],
    ['a <script> inside <title>', head(`<title><${S}>x</${S}></title>`)],
    ['a <script> inside <style>', head(`<style>/* <${S}>x</${S}> */</style>`)],
    // the DOCUMENT block isn't hashed (it holds the user's content), so only
    // the "<" rule can catch these: Bento always writes it <-escaped
    ['the document block holding a raw "<"', genuine.replace('id="bento-doc">{}<', 'id="bento-doc">{"x":"<b>"}<')],
    ['"<!--<script" inside the document block', genuine.replace('id="bento-doc">{}<', `id="bento-doc">{"x":"<!--<${S}>"}<`)],
  ]
  for (const [name, html] of rows) ok((await matchRelease(h3, html)) === null, `UNKNOWN: ${name}`)
  ok((await matchRelease(h3, genuine.replace(/type="bento\/deflate-b86"/g, "type='bento/deflate-b86'")))?.version === '1.0.0', 'single-quoted attributes parse the same (still matches)')
  ok((await matchRelease(h3, genuine.replace(/type="bento\/deflate-b86"/g, 'type=bento/deflate-b86')))?.version === '1.0.0', 'unquoted attributes parse the same (still matches)')
  ok((await matchRelease(h3, genuine.replace(`id="bento-rt">RT1</${S}>`, `id="bento-rt">RT1</${S} >`)))?.version === '1.0.0', '"</script >" closes a block like "</script>"')
}

console.log('\nsign-history.mjs, end to end with a TEST key')
{
  const dir = mkdtempSync(join(tmpdir(), 'bento-history-'))
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pub = publicKey.export({ format: 'jwk' })
  writeFileSync(join(dir, 'key.json'), JSON.stringify({ private: privateKey.export({ format: 'jwk' }), public: pub }))
  writeFileSync(join(dir, 'public.json'), JSON.stringify(pub))
  const script = join(dirname(fileURLToPath(import.meta.url)), 'sign-history.mjs')
  const shell = join(dir, 'shell.html'); writeFileSync(shell, html({ remover: null }))
  const pins = join(dir, 'pins.json'); writeFileSync(pins, JSON.stringify(r1.entry.pins))
  const sign = (version: string, held: string | null, out: string, extra: string[] = []) => {
    try {
      execFileSync('node', [script, '--app', 'bento-test', '--version', version, '--shell', shell, '--pins', pins,
        ...(held ? ['--held', held] : []), '--key', join(dir, 'key.json'), '--public', join(dir, 'public.json'), '--out', out, ...extra], { stdio: 'pipe' })
      return true
    } catch { return false }
  }
  ok(sign('1.0.0', null, join(dir, 'h1.json')), 'the first history is signed')
  const first = verifyEnvelope(readFileSync(join(dir, 'h1.json'), 'utf8'), pub)
  ok(first.releases.length === 1 && first.releases[0].version === '1.0.0', 'and verifies, with the release in it')
  ok(sign('1.1.0', join(dir, 'h1.json'), join(dir, 'h2.json')), 'a newer release is appended to the held history')
  ok(verifyEnvelope(readFileSync(join(dir, 'h2.json'), 'utf8'), pub).releases.length === 2, 'and the new history holds both')
  ok(!sign('1.0.5', join(dir, 'h2.json'), join(dir, 'bad.json')), 'an older release is refused by the CLI')
  const tampered = JSON.parse(readFileSync(join(dir, 'h2.json'), 'utf8'))
  tampered.payload = tampered.payload.replace('1.0.0', '0.9.0')
  writeFileSync(join(dir, 'tampered.json'), JSON.stringify(tampered))
  ok(!sign('1.2.0', join(dir, 'tampered.json'), join(dir, 'bad2.json')), 'a held history with a broken signature is refused, never re-signed')
  // the security floor, end to end (G5): the CLI signs a mark, and refuses one without an advisory id
  ok(!sign('1.2.0', join(dir, 'h2.json'), join(dir, 'bad3.json'), ['--mark-unsafe', '1.0.0']), 'G5 --mark-unsafe without --ref is refused')
  ok(!sign('1.2.0', join(dir, 'h2.json'), join(dir, 'bad4.json'), ['--mark-unsafe', '1.2.0', '--ref', 'BSA-2026-01']), 'G5 the CLI refuses to mark the release it signs')
  ok(sign('1.2.0', join(dir, 'h2.json'), join(dir, 'h3.json'), ['--mark-unsafe', '1.0.0', '--ref', 'BSA-2026-01']), 'G5 --mark-unsafe 1.0.0 --ref BSA-2026-01 signs')
  const marked = verifyEnvelope(readFileSync(join(dir, 'h3.json'), 'utf8'), pub)
  const m = marked.unsafe?.[0]
  ok(marked.unsafe?.length === 1 && m.version === '1.0.0' && m.fixed === '1.2.0' && m.ref === 'BSA-2026-01' && historyProblems(marked).length === 0,
    'G5 and the signed history verifies with the mark on 1.0.0, fixed by 1.2.0')
  ok(sign('1.3.0', join(dir, 'h3.json'), join(dir, 'h4.json')) && JSON.stringify(verifyEnvelope(readFileSync(join(dir, 'h4.json'), 'utf8'), pub).unsafe) === JSON.stringify(marked.unsafe),
    'G5 the next release, signed with no flags, keeps the mark')
  // release.mjs passes the flags through, and refuses a mark with no advisory id before it builds anything
  const rel = (extra: string[]) => { try { execFileSync('node', [join(dirname(script), 'release.mjs'), ...extra], { stdio: 'pipe' }); return '' } catch (e) { return String((e as { stderr?: Buffer }).stderr ?? '') } }
  ok(/--mark-unsafe needs --ref/.test(rel(['--mark-unsafe', '1.0.0'])), 'G5 release.mjs refuses --mark-unsafe without --ref, before building')
  ok(/each take a value/.test(rel(['--mark-unsafe', '--ref', 'A'])), 'G5 release.mjs refuses a flag with no value')

  // a mark is never dropped quietly: a missing --held, an argument nobody reads
  let n5 = 0
  const run = (cli: string, extra: string[]) => {
    const out = join(dir, `g5-${n5++}.json`)
    try {
      execFileSync('node', [cli, '--app', 'bento-test', '--version', '1.3.0', '--shell', shell, '--pins', pins,
        '--key', join(dir, 'key.json'), '--public', join(dir, 'public.json'), '--out', out, ...extra], { stdio: 'pipe' })
      return { signed: existsSync(out), err: '' }
    } catch (e) { return { signed: existsSync(out), err: String((e as { stderr?: Buffer }).stderr ?? e) } }
  }
  const seed = join(dir, 'seed.json'); writeFileSync(seed, JSON.stringify(first.releases))
  const h3file = join(dir, 'h3.json')
  const cliRows = (cli: string): Array<[string, boolean, string]> => {
    const control = run(cli, ['--held', h3file]), seeded = run(cli, ['--seed', seed])
    const missing = run(cli, ['--held', join(dir, 'nope.json'), '--seed', seed])
    const eq = run(cli, ['--held', h3file, '--mark-unsafe=1.1.0', '--ref=T-2'])
    return [
      ['control', control.signed && seeded.signed, `G5 positive control: --held alone, and --seed alone, each sign ${control.err}${seeded.err}`],
      ['held-missing', !missing.signed && /does not exist/.test(missing.err), `G5 a --held file that does not exist is refused, even with --seed (${missing.err.trim().split('\n').find((l) => l.startsWith('sign-history')) ?? 'it signed'})`],
      ['equals', !eq.signed && /after a space/.test(eq.err), `G5 --mark-unsafe=1.1.0 is refused, never signed without its mark (${eq.err.trim().split('\n').find((l) => l.startsWith('sign-history')) ?? 'it signed'})`],
    ]
  }
  for (const [, c, m] of cliRows(script)) ok(c, m)
  ok(/unknown argument --mark-unsfe/.test(run(script, ['--held', h3file, '--mark-unsfe', '1.1.0']).err), 'G5 a misspelt flag is refused')
  ok(/unknown argument 1\.0\.0/.test(run(script, ['--held', h3file, '--mark-unsafe', '1.1.0', '1.0.0', '--ref', 'A']).err), 'G5 a second version after one --mark-unsafe is refused, never ignored')
  ok(/after a space/.test(rel(['--mark-unsafe=1.0.0', '--ref=A'])), 'G5 release.mjs refuses the "=" form, before building')
  ok(/unknown argument --mark-unsfe/.test(rel(['--mark-unsfe', '1.0.0'])) && /unknown argument 1\.0\.1/.test(rel(['--mark-unsafe', '1.0.0', '1.0.1', '--ref', 'A'])), 'G5 release.mjs refuses a misspelt flag and a stray word')

  console.log('\n  in-rig mutants of the two scripts, each red on its own row')
  const here = dirname(script)
  /** A copy of a script with its edits, its relative imports made absolute. */
  const mutantOf = (name: string, ...edits: Array<[string, string]>) => {
    let src = readFileSync(join(here, name), 'utf8')
    for (const [from, to] of edits) {
      ok(src.split(from).length === 2, `the mutant's anchor in ${name} occurs exactly once (${from.slice(0, 40)})`)
      src = src.replace(from, to)
    }
    const copy = join(dir, `mutant-${n5++}-${name}`)
    writeFileSync(copy, src.replace(/from '(\.\/[^']+)'/g, (_m, p: string) => `from ${JSON.stringify(new URL(p, import.meta.url).href)}`))
    return copy
  }
  const onlyRed = (rows: Array<[string, boolean, string]>) => rows.filter(([, c]) => !c).map(([k]) => k).join()
  const m1 = onlyRed(cliRows(mutantOf('sign-history.mjs',
    ['if (heldPath && !existsSync(heldPath)) {', 'if (false) {'], ['if (heldPath) {\n', 'if (heldPath && existsSync(heldPath)) {\n'])))
  ok(m1 === 'held-missing', `mutant "a missing --held is not refused" is red on exactly held-missing (${m1})`)
  const m2 = onlyRed(cliRows(mutantOf('sign-history.mjs', ['if (stray) {', 'if (false) {'])))
  ok(m2 === 'equals', `mutant "sign-history ignores arguments it does not read" is red on exactly equals (${m2})`)

  {
    // without the refusal this call stops at the next one ("--ref needs --mark-unsafe"), so nothing is built
    const copy = mutantOf('release.mjs', ['if (stray) {', 'if (false) {'])
    let err = ''
    try { execFileSync('node', [copy, '--mark-unsafe=1.0.0', '--ref', 'A'], { stdio: 'pipe' }) } catch (e) { err = String((e as { stderr?: Buffer }).stderr ?? '') }
    ok(/after a space/.test(rel(['--mark-unsafe=1.0.0', '--ref', 'A'])) && !/after a space/.test(err) && /--mark-unsafe needs --ref/.test(err),
      'mutant "release.mjs ignores arguments it does not read" turns the "=" row red (it stops at a later refusal instead)')
  }

  console.log('\nthe published tree\'s history must hold everything the live one does (liveHistoryProblem, G5)')
  const text = (f: string) => readFileSync(join(dir, f), 'utf8')
  // h2: 1.0.0 and 1.1.0, no mark. h3: adds 1.2.0 and a mark. m2: h2 plus a mark, so the SAME newest release
  writeFileSync(join(dir, 'm2.json'), JSON.stringify(signPayload(JSON.stringify({ ...verifyEnvelope(text('h2.json'), pub),
    unsafe: [{ version: '1.0.0', fixed: '1.1.0', at: AT, ref: 'BSA-2026-01' }] }), join(dir, 'key.json'))))
  const liveRows = async (check: typeof liveHistoryProblem): Promise<Array<[string, boolean, string]>> => {
    const at200 = (f: string) => ({ status: 200, text: text(f) })
    const cases: Array<[string, string | null, { status: number; text: string } | null, boolean, string]> = [
      ['same', 'h3.json', at200('h3.json'), true, 'the same history passes'],
      ['ahead', 'h3.json', at200('h2.json'), true, 'a tree ahead of the live site (signed, not yet published) passes'],
      ['first', null, { status: 404, text: '' }, true, 'no history anywhere (an app\'s first) passes'],
      ['behind', 'h2.json', at200('h3.json'), false, 'a tree missing a live release is refused'],
      ['mark', 'h2.json', at200('m2.json'), false, 'a tree missing only a live MARK, at the same newest release, is refused'],
      ['none', null, at200('h3.json'), false, 'a tree with no history, while the live site has one, is refused'],
      ['gone', 'h3.json', { status: 404, text: '' }, false, 'a held history the live site does not serve is refused'],
      ['http', 'h3.json', { status: 503, text: '' }, false, 'a live answer of 503 is refused'],
      ['down', 'h3.json', null, false, 'an unreachable live site is refused'],
      ['bad', 'h3.json', at200('tampered.json'), false, 'a live history that does not verify is refused'],
    ]
    const rows: Array<[string, boolean, string]> = []
    for (const [k, held, live, pass, why] of cases) {
      const p = await check({ app: 'bento-test', heldText: held === null ? null : text(held), verify: (raw: string) => verifyEnvelope(raw, pub),
        fetchLive: async () => { if (!live) throw new Error('offline'); return live } })
      rows.push([k, pass === (p === null), `G5 live ${k}: ${why} (${p ?? 'no problem'})`])
    }
    return rows
  }
  for (const [, c, m] of await liveRows(liveHistoryProblem)) ok(c, m)
  {
    const lib = readFileSync(join(here, 'lib/release-history.mjs'), 'utf8')
    const FROM = '  return r.ok ? null : `the published tree'
    ok(lib.split(FROM).length === 2, "the live mutant's anchor occurs exactly once")
    const copy = join(dir, 'live-mutant.mjs')
    writeFileSync(copy, lib.replace(FROM, '  return true ? null : `the published tree').replace("'../../kernel/src/gate1.ts'", JSON.stringify(new URL('../kernel/src/gate1.ts', import.meta.url).href)))
    const red = onlyRed(await liveRows((await import(copy)).liveHistoryProblem))
    ok(red === 'behind,mark', `mutant "the live history is not compared" is red on exactly behind and mark (${red})`)
  }
  {
    // the wiring, READ IN THE SOURCE (a real release never runs in a rig)
    const src = readFileSync(join(here, 'release.mjs'), 'utf8')
    const gate = src.indexOf('// LIVE HISTORY GATE')
    ok(gate > src.indexOf('cpSync(published, site') && gate < src.indexOf("'scripts/sign-release.mjs'") && gate < src.indexOf("'scripts/sign-history.mjs'") &&
      /if \(!args\.includes\('--out'\)\) \{[\s\S]*?await liveHistoryProblem\([\s\S]*?if \(problem\) \{[\s\S]*?process\.exit\(1\)/.test(src.slice(gate, gate + 1600)),
    'G5 release.mjs, by its source (not run): it makes this check after seeding the site and before it signs, and exits on a problem')
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
