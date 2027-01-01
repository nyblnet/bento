#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The bento/id pages' build rules (scripts/build-id-pages.mjs): the privacy
// notice and the account-deletion page.
//
//   node scripts/test-id-pages.mjs
//
// A publishing build refuses any page that still carries a __PLACEHOLDER__ (a
// privacy notice reading "__CONTROLLER__" must never go live), escapes every
// fact, refuses unknown facts and a deletion address off bento.page, and
// refuses any page that is more than text: external resources, script,
// forms, inputs, buttons, frames, event handlers. A part marked data-planned
// must open with its visible "Planned" label. The rest are content rows: the
// notice describes option G's records and none of the retired design's.
import { build as realBuild, checkPage, FACT_KEYS, PAGES } from './build-id-pages.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let fails = 0, passes = 0
const ok = (c, n) => { if (c) passes++; else { fails++; console.log('FAIL ' + n) } }
const build = (o) => realBuild({ deployed: { BACKUP: 'on' }, ...o })
const refusal = (f) => { try { f(); return '' } catch (e) { return String(e.message) } }
const FACTS = Object.fromEntries(FACT_KEYS.map((k) => [k, `fact-${k.toLowerCase()}`]))
FACTS.CONTACT_EMAIL = 'privacy@bento.page'
FACTS.DELETE_URL = 'https://signin.id.bento.page/delete'
FACTS.BACKUP = 'on'
const ON = { BACKUP: 'on' }, OFF = { BACKUP: 'off' } // what [vars] says, given here so the rows hold on whatever day they run
const SRC = Object.fromEntries(Object.entries(PAGES).map(([n, p]) => [n, readFileSync(join(root, p.src), 'utf8')]))

// --- placeholders and facts ---
const none = refusal(() => build({ facts: {} }))
ok(/BACKUP is missing/.test(none) && /__[A-Z_]+__/.test(refusal(() => build({ facts: ON }))), `a publishing build with no facts is refused (${none.slice(0, 60)})`)
for (const k of FACT_KEYS) {
  const partial = { ...FACTS }; delete partial[k]
  ok(refusal(() => build({ facts: partial })).includes(`__${k}__`), `missing ${k} → refused`)
}
ok(/CONTROLLER/.test(refusal(() => build({ facts: { ...FACTS, CONTROLLER: '__X__' } }))), 'a fact that is itself a placeholder → refused')
ok(/CHILDREN/.test(refusal(() => build({ facts: { ...FACTS, CHILDREN: '   ' } }))), 'a blank fact → refused')
ok(/unknown fact TOMBSTONE_RETENTION/.test(refusal(() => build({ facts: { ...FACTS, TOMBSTONE_RETENTION: 'x' } }))), 'an unknown fact (the retired tombstone one) → refused')
for (const bad of ['javascript:alert(1)', 'http://signin.id.bento.page/delete', 'https://evil.example/delete', 'https://bento.page.evil.example/x', 'https://signin.id.bento.page/de lete']) {
  ok(/DELETE_URL/.test(refusal(() => build({ facts: { ...FACTS, DELETE_URL: bad } }))), `DELETE_URL ${bad} → refused`)
}
const pages = build({ facts: FACTS })
ok(Object.keys(pages).sort().join() === 'delete,privacy', 'control: a complete build gives both pages')
for (const n of Object.keys(PAGES)) ok(!/__[A-Z0-9_]+__/.test(pages[n]), `control: the complete ${n} page has no placeholder`)
ok(pages.privacy.includes('privacy@bento.page') && pages.privacy.includes('fact-controller'), 'facts are substituted into the notice')
ok(pages.delete.includes('href="https://signin.id.bento.page/delete"') && pages.delete.includes('fact-deletion_retention'), 'facts are substituted into the deletion page')
ok(build({ facts: { ...FACTS, CONTROLLER: '<b>x</b>' } }).privacy.includes('&lt;b&gt;x&lt;/b&gt;'), 'facts are HTML-escaped')
const pv = build({ preview: true })
ok(pv.privacy.includes('__CONTROLLER__') && pv.delete.includes('__DELETE_URL__'), 'a preview build keeps placeholders visible')
const used = new Set(Object.values(SRC).flatMap((s) => [...s.matchAll(/__([A-Z0-9_]+)__/g)].map((m) => m[1])))
ok(FACT_KEYS.every((k) => used.has(k)), 'every fact key is used by a page (none is dead)')
ok([...used].every((k) => FACT_KEYS.includes(k)), `every placeholder in the sources is a fact key (${[...used].filter((k) => !FACT_KEYS.includes(k))})`)
for (const k of ['CONTROLLER', 'CONTACT_EMAIL', 'DELETION_RETENTION']) ok(SRC.delete.includes(`__${k}__`), `the deletion page carries __${k}__ too`)

// --- the backup: said as it is on the day ---
{
  const { BACKUP_PROVIDER: _p, ...planned } = { ...FACTS, BACKUP: 'off' }
  const off = build({ facts: planned, deployed: OFF }), flat = (h) => h.replace(/\s+/g, ' '), pOn = flat(pages.privacy), pOff = flat(off.privacy)
  ok(/<h2>The backup<\/h2>/.test(pOn) && /writes a copy of every account/.test(pOn) && pOn.includes('fact-backup_provider') && !/there is no such copy|will write a copy/.test(pOn), 'BACKUP on: the notice describes the backup as running, and names the provider')
  ok(/Planned<\/span> The backup<\/h2>/.test(pOff) && /will write a copy of every account/.test(pOff) && /Until then there is no such copy/.test(pOff), 'BACKUP off: it is planned, and the notice says that there is no copy yet')
  ok(!/directory writes a copy|If we ever have to restore it|BACKUP_PROVIDER/.test(pOff) && !/backup/i.test(off.delete) && /encrypted backup are gone 30 days later/.test(flat(pages.delete)), 'BACKUP off: nothing on either page speaks of a backup that runs, and the provider may be missing')
  ok([pOn, pOff].every((h) => /Whenever the directory was closed/.test(h) && !/<!--#/.test(h)) && /internal number and not by address/.test(pOff), 'both say what a closure does and that accounts are listed by number, and no mark of the choice is left')
  ok(/fact BACKUP is missing/.test(refusal(() => build({ facts: { ...FACTS, BACKUP: undefined } }))) && /must be on or off/.test(refusal(() => build({ facts: { ...FACTS, BACKUP: 'yes' } }))), 'without the fact, or with another word: refused')
  ok([[FACTS, OFF], [planned, ON], [planned, {}]].every(([facts, deployed]) => /the page would say what is not so/.test(refusal(() => build({ facts, deployed })))), 'the fact and [vars] BACKUP disagree: refused, either way')
  const toml = /^BACKUP = "(\w+)"/m.exec(readFileSync(join(root, 'server/directory/wrangler.toml'), 'utf8'))[1]
  ok(refusal(() => realBuild({ facts: { ...FACTS, BACKUP: toml } })) === '' && refusal(() => realBuild({ facts: { ...FACTS, BACKUP: toml === 'on' ? 'off' : 'on' } })) !== '', `and what counts is this checkout's wrangler.toml ("${toml}")`)
  const odd = (h) => refusal(() => build({ facts: FACTS, sources: { privacy: SRC.privacy.replace('</main>', h + '</main>') } }))
  ok(/names no switch/.test(odd('<!--#if BACKUP=maybe-->x<!--#end-->')) && /names no switch/.test(odd('<!--#if OTHER=on-->x<!--#end-->')) && /does not close/.test(odd('<!--#if BACKUP=on-->x')), 'a choice that does not read is refused')
}

// --- the pages are text ---
const inject = (name, html) => refusal(() => build({ facts: FACTS, sources: { [name]: html } }))
const into = (s, add) => s.replace('</main>', add + '</main>')
for (const [label, add, re] of [
  ['script', '<script>1</script>', /script/], ['form', '<form></form>', /form/], ['input', '<input name=c>', /input/],
  ['textarea', '<textarea></textarea>', /textarea/], ['button', '<button>x</button>', /button/], ['iframe', '<iframe></iframe>', /iframe/],
  ['img src', '<img src="https://x.example/p.png">', /external/], ['onclick', '<p onclick="x()">x</p>', /event-handler/],
]) {
  ok(re.test(inject('privacy', into(SRC.privacy, add))), `notice with ${label} → refused`)
  ok(re.test(inject('delete', into(SRC.delete, add))), `deletion page with ${label} → refused`)
}
ok(inject('privacy', into(SRC.privacy, '<p>Write <b>on</b> paper = fine</p>')) === '', 'control: prose with "on" and "=" is not an event handler')
// planned parts carry their label
ok(/Planned/.test(inject('privacy', into(SRC.privacy, '<p data-planned>Sign out everywhere.</p>'))), 'a data-planned part without its label → refused')
ok(/Planned/.test(inject('privacy', into(SRC.privacy, '<p data-planned><span class="planned">Soon</span> x</p>'))), 'a data-planned part with another label → refused')
ok(inject('privacy', into(SRC.privacy, '<p data-planned><span class="planned">Planned</span> x</p>')) === '', 'control: a labelled planned part builds')
const plannedN = (SRC.privacy.match(/\bdata-planned\b/g) || []).length
ok(plannedN >= 4, `control: the notice's planned parts (${plannedN}) pass the rule`)
let threw = ''
for (const [n, s] of Object.entries(SRC)) { try { checkPage(n, s) } catch (e) { threw += e.message } }
ok(threw === '', `the real sources meet every page rule ${threw}`)

// --- content: option G's records ---
const P = pages.privacy.replace(/\s+/g, ' ')
const D = pages.delete.replace(/\s+/g, ' ')
ok(SRC.privacy.includes('We keep that\nrecord __DELETION_RECORD_RETENTION__.'), 'the deletion record\'s retention is its own placeholder, the maintainer\'s (DELETION_RECORD_RETENTION)')
for (const [what, re] of [
  ['the passkey list', /list of <b>passkeys<\/b>/], ['every version is kept', /every version of the list/], ['the countersignature', /countersignature/],
  ['the list is public', /This list is public/], ['setup by emailed link', /Setting up, by emailed link/], ['no typed codes', /never type or paste a code/],
  ['setup link lives 20 min / 24 h', /20 minutes, or for 24 hours/], ['tokens kept only as a hash', /only a one-way hash/],
  ['the roster in every mail', /Each of these emails lists every passkey/], ['the 72-hour wait', /72 hours after it is asked for/],
  ['the void link\'s hash: 31 days after the change ends', /keep its hash for 31 more days only so that a late click is told what happened/],
  ['the reset', /If you lose every passkey: the reset/], ['the reset link lives 24 h', /A reset link works for 24 hours/],
  ['the record of changes', /The record of changes/], ['the opener (ob) in the record', /which page asked the sign-in page to act/],
  ['the record kept for the life of the account', /How long:<\/b> for the life of the account/],
  ['24-hour certificates', /valid for <b>24 hours<\/b>/], ['the 7-day cap', /never beyond <b>7 days<\/b>/],
  ['the sign-in host\'s storage', /<code>bento-id-account<\/code>/], ['no cookies on the sign-in host', /sets no cookies/],
  ['the yearly one-click', /once a year we will email you one link/], ['the admin flag', /administrators can ask us to check an address/],
  ['a lapse is only the label', /A lapse changes only the label/], ['"unconfirmed since"', /unconfirmed since/],
  ['IP fingerprints gone a minute after the day', /and that day's secret are deleted a minute after the day ends \(UTC\)\. IP addresses/],
  ['an expired setup link\'s hash goes at expiry', /The hash of a link that expired unused is deleted when it expires/],
  ['an expired reset link\'s hash goes at expiry', /It is deleted when a reset starts, or when the link expires/],
  ['the reset\'s stop link\'s hash: the same keep', /The link in the email that says a reset is waiting is kept the same way as a change's: only its hash, while the reset waits, and for 31 days after it takes effect or is stopped/],
  ['the undo link\'s hash: the same keep', /kept the same way: while the removal waits, and for 31 days after/],
  ['deletion asks with a passkey', /you ask on the sign-in page with one of\s+your passkeys/],
  ['deletion without a passkey is planned', /Planned<\/span> Deleting an account\s+when you no longer have any of its passkeys/],
  ['a reset cancels a waiting deletion', /A reset asked for while it waits cancels it/],
  ['the deletion record is open to anyone who asks about the address', /Anyone who asks us about your\s+address can see that record/],
  ['a guessed address can be confirmed', /The hash does not\s+hide the address from someone who already has it in mind/],
  ['the deletion record\'s retention is filled in', /We keep that record (?!__)\S/],
  ['the notice links the deletion page', /href="\/id\/delete"/],
]) ok(re.test(P), `notice says: ${what}`)
for (const [what, re] of [
  ['an expired link kept until the next is asked for', /can stay until the next/], ['a purge a day late', /at the latest a day and a minute/],
  ['the void link\'s hash only while waiting', /keep it only while the change is waiting/],
  ['lookups', /[Ll]ookups? match/], ['one-time codes', /one-time code/], ['the 13-month expiry', /13 months/],
  ['the recovery blob', /[Rr]ecovery data/], ['a tombstone', /tombstone/i], ['the `ever` key-hash', /\bever:/],
  ['a retained recovery verifier', /verifier/i], ['the record as anonymised', /not the address itself/], ['an account key', /account key/i], ['a code sent to the address', /code sent to/],
]) ok(!re.test(P), `notice no longer mentions ${what}`)
for (const [what, re] of [
  ['no app needed', /You don't need bento\/home or any other app/], ['no typed code', /never type a code/],
  ['72 hours', /<b>72 hours<\/b>/], ['the stop link', /carries a link that stops it/], ['the notice', /href="\/id\/privacy"/],
]) ok(re.test(D), `deletion page says: ${what}`)
ok(!/\/v1\//.test(D) && !/one-time code/.test(D), 'the deletion page names no directory route and no one-time code')

// --- retention: every sentence matches the code it describes (a constant changed without the notice turns a row red) ---
{
  const { ROSTER_LIMITS } = await import('../server/directory/src/roster.js')
  const workerSrc = readFileSync(join(root, 'server/directory/src/worker.js'), 'utf8')
  const DAY = 86_400_000, MIN = 60_000
  const days = (ms) => ms / DAY
  ok(days(ROSTER_LIMITS.endedKeepMs) === 31 && /keep its hash for 31 more days/.test(P) && /for 31 days after/.test(P) && /for 31 days after it takes effect or is stopped/.test(P),
    `the ended void link keep is the notice's 31 days (roster.js endedKeepMs = ${days(ROSTER_LIMITS.endedKeepMs)} d)`)
  ok(days(ROSTER_LIMITS.setupTimesKeepMs) === 31 && /ten in 31 days/.test(P), `the setup send times are kept for the budget's window, the notice's 31 days (setupTimesKeepMs = ${days(ROSTER_LIMITS.setupTimesKeepMs)} d)`)
  ok(ROSTER_LIMITS.setupTtlMs === 20 * MIN && ROSTER_LIMITS.setupBeyondTtlMs === DAY && /works for 20 minutes, or for 24 hours/.test(P), 'the setup link lives are the notice\'s 20 minutes and 24 hours')
  ok(ROSTER_LIMITS.resetTtlMs === DAY && /A reset link works for 24 hours/.test(P), 'the reset link life is the notice\'s 24 hours')
  ok(/const purgeAt = \(day\) => Date\.parse\(day\) \+ DAY \+ 60_000/.test(workerSrc) && /deleted a minute after the day ends/.test(P), 'the ledger purge is the notice\'s "a minute after the day ends" (worker.js purgeAt)')
  ok(/await this\.schedule\(purgeAt\(day\)\)\n    \}/.test(workerSrc) && !/setAlarm\(Date\.parse\(day\)/.test(workerSrc), 'the ledger never pushes a pending purge later (schedule, not setAlarm), which the notice\'s single minute relies on')
  ok(SRC.privacy.includes('__SETUP_TIMES_RETENTION__'), 'the setup-times sentence stays the maintainer\'s placeholder')
}

// --- the command line writes both pages, and never a preview into site/ ---
const tmp = mkdtempSync(join(tmpdir(), 'id-pages-'))
try {
  const said = /^BACKUP = "(\w+)"/m.exec(readFileSync(join(root, 'server/directory/wrangler.toml'), 'utf8'))[1]
  writeFileSync(join(tmp, 'facts.json'), JSON.stringify({ ...FACTS, BACKUP: said }))
  execFileSync(process.execPath, [join(root, 'scripts/build-id-pages.mjs'), '--facts', join(tmp, 'facts.json'), '--out', join(tmp, 'out')], { stdio: 'pipe' })
  for (const p of Object.values(PAGES)) ok(existsSync(join(tmp, 'out', p.out)), `the build writes ${p.out}`)
  let cli = ''
  try { execFileSync(process.execPath, [join(root, 'scripts/build-id-pages.mjs'), '--out', join(tmp, 'none')], { stdio: 'pipe' }) } catch (e) { cli = String(e.stderr) }
  ok(/fact BACKUP is missing/.test(cli) && !existsSync(join(tmp, 'none')), 'the command line refuses a build with placeholders and writes nothing')
  let site = ''
  try { execFileSync(process.execPath, [join(root, 'scripts/build-id-pages.mjs'), '--preview', join(tmp, 'site')], { stdio: 'pipe' }) } catch (e) { site = String(e.stderr) }
  ok(/never writes into site/.test(site), 'a preview never writes into a site/ directory')
} finally { rmSync(tmp, { recursive: true, force: true }) }

console.log(`${passes} passed, ${fails} failed`)
process.exit(fails)
