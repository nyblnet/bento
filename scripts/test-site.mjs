#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The pages of bento.page, read as text (scripts/build-site.mjs, site-src/):
//
//   - every link leads somewhere: to a page that is built here, to an address the site
//     has published before, or to one of the few other places the site may name; every
//     #anchor exists, and the anchors people have linked to for months still do;
//   - what is out is said in ONE place (site-src/suite.json): with every app in every
//     state the pages build, and an app that is not out has no download, no "out now"
//     and no way to be opened;
//   - no page asks anything of another site;
//   - pictures say what they show and how large they are, headings go down in steps;
//   - sizes stay inside their budgets;
//   - words the site must not use are not there.
//
//   node scripts/test-site.mjs
//
// Positive controls: each rule is also given a page that breaks it, so a run that finds
// nothing has looked. What needs a browser is in test-site-browser.mjs.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { KINDS, PAGES, SAY, SHOWN, SLIDES_PAGES, SRC, STATES, buildSite, readSuite, sitemap } from './build-site.mjs'
import { STAND_INS, builtSite } from './lib/site-served.mjs'
import { workersHeaders } from './site-routing.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
let checks = 0, failures = 0
const ok = (c, m, more = []) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`); if (!c) for (const l of more.slice(0, 12)) console.log(`          ${l}`) }

// ---- addresses ----------------------------------------------------------------
/** Published by other steps of a release, never by build-site.mjs. They must go on answering. */
const PUBLISHED = new Set(['/id/privacy/', '/id/delete/', '/slides/', '/spaces/', '/dash/', '/help/', '/help', '/convert/', '/import/', '/guestbook/', '/guestbook.bento.html', '/q', '/agents.md', '/spaces/agents.md', '/schema/slides.json', '/skills/bento-slides.zip', '/skills/bento-slides/SKILL.md', '/404.bento.html',
  ...['signal-editorial-type', 'terra-premium-product', 'orbital-dark-immersive', 'picnic-playful'].map((f) => `/gallery/${f}.bento.html`), ...['slides/Bento_Slides', 'spaces/Bento_Spaces', 'dash/Bento_Dash'].map((f) => `/releases/${f}.bento.html`)])
/** The pages those steps copy from site-src/, whose anchors can be read here. */
const COPIED = { '/convert/': 'convert.html' }
const ELSEWHERE = /^https:\/\/(?:github\.com\/nyblnet\/bento(?:\/|$)|signin\.id\.bento\.page\/|home\.bento\.page\/|id\.bento\.page\/)/
/** Anchors on the start page that have been linked to since its first version. */
const OLD_ANCHORS = ['get-skill', 'gallery']

const attrs = (html, names) => [...html.matchAll(new RegExp(`\\s(${names})="([^"]*)"`, 'g'))].map((m) => [m[1], m[2].replace(/&amp;/g, '&')])
const ids = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
const addressOf = (file) => `/${file.replace(/(^|\/)index\.html$/, '$1')}`

function links(pages, out) {
  const bad = [], at = new Map(Object.entries(pages).map(([f, h]) => [addressOf(f), h]))
  for (const [file, html] of Object.entries(pages)) for (const [, url] of attrs(html, 'href|src|srcset|data-src|data-srcset')) {
    if (url.startsWith('data:')) continue
    if (/^https?:/.test(url)) { if (!ELSEWHERE.test(url) && !/<link rel="canonical"/.test(html.slice(Math.max(0, html.indexOf(url) - 40), html.indexOf(url)))) bad.push(`${file}: ${url} is a place the site does not name`); else if (/github\.com\/nyblnet\/bento\/blob\/main\//.test(url) && !existsSync(join(root, url.split('/blob/main/')[1].split('#')[0]))) bad.push(`${file}: ${url} is not in the repository`); continue }
    const [path, hash] = url.split('#'), where = path === '' ? addressOf(file) : path.split('?')[0]
    if (where.startsWith('/assets/')) { if (!existsSync(join(out, where))) bad.push(`${file}: ${url} is not there`); continue }
    if (!at.has(where) && !PUBLISHED.has(where)) { bad.push(`${file}: ${url} leads nowhere`); continue }
    if (hash) { const html2 = at.get(where) ?? (COPIED[where] && readFileSync(join(SRC, COPIED[where]), 'utf8')); if (html2 && !ids(html2).includes(hash)) bad.push(`${file}: ${url} has no such anchor`) }
  }
  return bad
}

// ---- another site -------------------------------------------------------------
function foreign(text, name) {
  const bad = []
  for (const m of text.matchAll(/<(?:script|img|source|iframe|video|audio|embed|object)\b[^>]*\b(?:src|srcset|data-src|data-srcset|data)="((?:https?:)?\/\/[^"]*)"/g)) bad.push(`${name}: ${m[1]}`)
  for (const m of text.matchAll(/<link\b[^>]*>/g)) if (!/rel="canonical"/.test(m[0]) && /href="(?:https?:)?\/\//.test(m[0])) bad.push(`${name}: ${m[0].slice(0, 90)}`)
  for (const m of text.matchAll(/url\(\s*['"]?((?:https?:)?\/\/[^)'"]+)/g)) bad.push(`${name}: ${m[1]}`)
  for (const m of text.matchAll(/(?:fetch|sendBeacon|WebSocket|EventSource|import)\(\s*['"`]((?:https?:|wss?:)?\/\/[^'"`]*)/g)) bad.push(`${name}: ${m[1]}`)
  if (/document\.cookie|localStorage|sessionStorage|indexedDB/.test(text)) bad.push(`${name}: keeps something in the browser`)
  return bad
}

// ---- the page as a document ---------------------------------------------------
function document(html, name) {
  const bad = [], tag = (t) => [...html.matchAll(new RegExp(`<${t}\\b[^>]*>`, 'g'))].map((m) => m[0])
  if (!/^<!DOCTYPE html>\s*<html lang="en">/.test(html)) bad.push(`${name}: no doctype or language`)
  for (const [re, what] of [[/<title>[^<]{4,70}<\/title>/g, 'one title of a fitting length'], [/<meta name="description" content="[^"]{50,240}">/g, 'one description of a fitting length'], [/<link rel="canonical" href="https:\/\/bento\.page\/[^"]*">/g, 'one canonical address'], [/<h1\b/g, 'one h1'], [/<main id="main">/g, 'one main']]) if ((html.match(re) ?? []).length !== 1) bad.push(`${name}: not ${what}`)
  for (const i of tag('img')) { if (!/\salt="/.test(i)) bad.push(`${name}: no alt: ${i.slice(0, 100)}`); if (!/\swidth="\d+"/.test(i) && !/film|id="|class="|<img (?:data-)?src="[^"]*(?:edge|slide\d|space-light|book-light|slides-|night|day)/.test(i)) bad.push(`${name}: no size: ${i.slice(0, 100)}`) }
  const seen = ids(html), twice = seen.filter((x, i) => seen.indexOf(x) !== i); if (twice.length) bad.push(`${name}: id twice: ${twice.join(', ')}`)
  const h = [...html.matchAll(/<h([1-6])\b/g)].map((m) => +m[1]); h.reduce((a, b) => { if (b > a + 1) bad.push(`${name}: a heading goes from h${a} to h${b}`); return b }, 1)
  return bad
}

/** What the site must not say: docs/security.md is the measure, and the repository's own rules on words. */
const NEVER = [/unhackable/i, /zero[- ]knowledge/i, /military[- ]grade/i, /bank[- ]grade/i, /100 ?% secure/i, /unbreakable/i, /revolution/i, /seamless/i, /effortless/i, /game[- ]chang/i, /blazing/i, /supercharge/i, /—/]
const text = (html) => html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, ' ').replace(/<div class="src"[\s\S]*?<\/pre>\s*<\/div>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&\w+;/g, ' ').replace(/\s+/g, ' ')
const words = (html, name) => NEVER.filter((r) => r.test(text(html))).map((r) => `${name}: says ${r}: …${text(html).match(new RegExp(`.{0,40}${r.source}.{0,20}`, r.flags))?.[0]}…`)

const PLAIN_COPY = /\ba plain copy is\b|sending a plain file connects nobody/i
console.log('\n── the pages of the suite as it stands in suite.json')
const suite = readSuite(), site = await builtSite({ suite, slides: true }), ALL = { ...PAGES, ...SLIDES_PAGES }
{
  const n = Object.keys(site.pages).length
  ok(n === Object.keys(ALL).length, `${n} pages are built, the help and the guestbook with a release of slides`)
  const b = links(site.pages, site.out); ok(!b.length, 'every link leads somewhere, every anchor exists', b)
  ok(OLD_ANCHORS.every((a) => ids(site.pages['index.html']).includes(a)), `the start page still has ${OLD_ANCHORS.map((a) => `#${a}`).join(' and ')}`)
  const f = [...Object.entries(site.pages).flatMap(([k, h]) => foreign(h, k)), ...['css', 'js'].flatMap((d) => readdirSync(join(SRC, 'assets', d)).flatMap((x) => foreign(readFileSync(join(SRC, 'assets', d, x), 'utf8'), x)))]
  ok(!f.length, 'no page, style or script asks anything of another site or keeps anything', f)
  const d = Object.entries(site.pages).flatMap(([k, h]) => document(h, k)); ok(!d.length, 'title, description, language, one h1, headings in steps, pictures described and sized', d)
  // (the help and the guestbook are older texts, with the dash that new pages do without)
  const w = Object.entries(site.pages).flatMap(([k, h]) => words(/^(?:help|guestbook)\//.test(k) ? h.replaceAll('—', ',') : h, k)); ok(!w.length, 'none of the words the site must not use', w)
  // sharing, as the apps have it: only the copy that Share makes is for others, and the file it was made from is the owner's
  const t = Object.fromEntries(Object.entries(site.pages).map(([k, h]) => [k, text(h)])), plain = Object.keys(t).filter((k) => PLAIN_COPY.test(t[k]) || (/send the copy|a copy to send|send the copy it saves/i.test(t[k]) && !/keep your own/i.test(t[k])))
  ok(!plain.length && ['index.html', 'help/index.html', ...SHOWN.map((k) => `apps/${k}/index.html`)].every((k) => /keep your own/i.test(t[k])), 'every page that says how to share says to keep the own file, and none calls every plain copy a file of its own', plain)
  // the relay cannot read, and it does see that somebody is there (docs/security.md, "What the relay sees")
  const MORE = /learns nothing|only ever sees ciphertext/i, said = [...Object.entries(t), ...['scripts/build-announcement-deck.mjs', 'README.md'].map((f) => [f, readFileSync(join(SRC, '..', f), 'utf8')])].filter(([, x]) => MORE.test(x)).map(([f]) => f)
  ok(!said.length && MORE.test('stores ciphertext, learns nothing'), 'no page, deck or README says more of the relay than docs/security.md', said)
  ok(!/session and send the file|send the file[^.]{0,40}joins/i.test(readFileSync(join(SRC, '../scripts/build-announcement-deck.mjs'), 'utf8')), 'the announcement deck says to send the copy that Share makes')
  ok(/changed offline comes in when they are back\. Where two people changed the same number, colour or cell, one version stands/.test(t['index.html']), 'the start page says what becomes of two changes to one thing')
  const llms = readFileSync(join(site.out, 'llms.txt'), 'utf8').split('\n'), line = (n) => llms.find((l) => l.startsWith(`- [${n}]`)) ?? ''
  ok(['Bento Spaces', 'Bento Dash'].every((n) => /`collab\.sync`: change it through `window\.bento` in an open page|`collab\.sync`, shared or not: change it through `window\.bento` in an open page/.test(line(n))) && llms.some((l) => /bento-edit.*Bento Slides files only/.test(l)), 'llms.txt: a file that holds collab.sync is changed with bento-edit in Bento Slides, and in an open page in the others')
  const map = readFileSync(join(site.out, 'sitemap.xml'), 'utf8'), miss = Object.values(PAGES).filter((p) => p.endsWith('index.html') && !map.includes(`<loc>https://bento.page${addressOf(p)}</loc>`)); ok(!miss.length && map === sitemap(), 'the sitemap names every page', miss)
  const files = readdirSync(site.out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => posix.join(e.parentPath.slice(site.out.length + 1).split('\\').join('/'), e.name)), rules = workersHeaders(files).split('\n').filter((l) => l.startsWith('/')).length
  ok(rules <= 30, `every file has a type the host knows, in ${rules} rules (the host allows 100 for the whole site)`)
}

console.log('\n── sizes')
{
  const gz = (f) => gzipSync(readFileSync(join(site.out, f)), { level: 9 }).length, raw = (f) => statSync(join(site.out, f)).size, kb = (n) => `${(n / 1000).toFixed(1)} KB`
  for (const p of Object.keys(site.pages)) ok(gz(p) < 14_000, `${p}: ${kb(gz(p))} on the wire (14)`)
  for (const [f, max] of [['assets/css/site.css', 7_000], ['assets/css/film.css', 7_000], ['assets/js/site.js', 5_000], ['assets/js/film.js', 6_000], ['assets/css/page.css', 5_000], ['assets/css/text.css', 3_000]]) ok(gz(f) < max, `${f}: ${kb(gz(f))} (${max / 1000})`)
  const fonts = ['Fraunces-560', 'InstrumentSans'].reduce((a, f) => a + raw(`assets/fonts/${f}.woff2`), 0); ok(fonts < 60_000, `the two fonts of the first view: ${kb(fonts)} (60)`)
  const films = readdirSync(join(site.out, 'assets/films')), heavy = films.filter((f) => raw(`assets/films/${f}`) > 320_000); ok(films.length > 0 && !heavy.length, `no film over 320 KB (${films.length} films, ${kb(films.reduce((a, f) => a + raw(`assets/films/${f}`), 0))})`, heavy)
  const cards = [['og.png', 200_000], ...readdirSync(join(site.out, 'assets/og')).map((f) => [`assets/og/${f}`, 130_000])].filter(([f, max]) => raw(f) > max).map(([f]) => f); ok(!cards.length, 'no share card too heavy for a preview', cards)
  const big = readdirSync(join(site.out, 'assets/img')).filter((f) => raw(`assets/img/${f}`) > 130_000); ok(!big.length, 'no picture over 130 KB', big)
  const licence = readFileSync(join(SRC, 'assets/OFL.txt'), 'utf8'); ok(/Fraunces/.test(licence) && /instrument-?sans/i.test(licence) && /Fragment[- ]Mono/.test(licence) && /SIL OPEN FONT LICENSE/i.test(licence), 'the licence of the fonts lies beside them')
}

console.log('\n── every app in every state')
{
  const wrong = [], state = Object.keys(STATES)
  const tryOut = async (s) => {
    const shells = Object.fromEntries(SHOWN.map((k) => [k, s[k] === 'out' ? STAND_INS[k] : null])), b = await builtSite({ suite: s, shells }), name = Object.entries(s).map(([k, v]) => `${k}=${v}`).join(' ')
    const l = links(b.pages, b.out); if (l.length) wrong.push(`${name}: ${l[0]}`)
    for (const [f, h] of Object.entries(b.pages)) for (const k of SHOWN) if (s[k] !== 'out') {
      const t = text(h); if (h.includes(`/releases/${k}/`)) wrong.push(`${f} offers the file of ${k}: ${name}`)
      if (h.includes(`href="/${k}/"`) || h.includes(`data-live="${k}"`)) wrong.push(`${f} opens ${k}: ${name}`)
      if (new RegExp(`bento ?/ ?${k},? ${STATES.out}`, 'i').test(t)) wrong.push(`${f} says that ${k} is out: ${name}`)
    }
    if (s.id !== 'out' && Object.values(b.pages).some((h) => h.includes('href="https://signin.id.bento.page'))) wrong.push(`bento/id is offered: ${name}`)
    if (s.home !== 'out' && Object.values(b.pages).some((h) => h.includes('href="https://home.bento.page'))) wrong.push(`bento/home is offered: ${name}`)
    b.done(); return b.pages
  }
  const base = Object.fromEntries([...KINDS, 'id', 'home', 'homeapps', 'id_in_spaces', 'id_in_dash', 'id_backup'].map((k) => [k, 'later'])); base.site = 'out'; let n = 0
  for (const a of state) for (const b of state) for (const c of state) { await tryOut({ ...base, slides: 'out', spaces: a, dash: b, id: c, home: c }); n++ }
  await tryOut(Object.fromEntries(Object.keys(base).map((k) => [k, 'out']))); n++
  ok(!wrong.length, `${n} suites build, and none offers what is not out`, wrong)
  const told = async (state) => { const b = await builtSite({ suite: { ...base, slides: 'out', id: 'out', id_backup: state } }), t = text(b.pages['id/index.html']); b.done(); return /second company/.test(t) }
  ok(await told('out') && !(await told('next')) && !(await told('later')), 'the page of bento/id speaks of a second copy only while one is written')
  const seen = (sp, da) => SAY.seen({ id_in_spaces: sp, id_in_dash: da })
  ok(/bento\/spaces and bento\/dash do not show it yet/.test(seen('later', 'later')) && /in bento\/slides and bento\/spaces,.*bento\/dash does not show it yet/.test(seen('out', 'next')) && !/not show/.test(seen('out', 'out')), 'the page of bento/id says which apps show its ✓, and which do not yet')
  // the real tree: a line that says "out" is not enough, the release must be there
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs'), { tmpdir } = await import('node:os'), dir = mkdtempSync(join(tmpdir(), 'bento-tree-'))
  // held: the pages that are published stay as they are, whoever builds, and nothing new lies beside them
  { const was = { 'index.html': 'the start page of today', 'guestbook/index.html': 'its guestbook', 'releases/slides/Bento_Slides.bento.html': STAND_INS.slides.html }, held = mkdtempSync(join(tmpdir(), 'bento-held-')), said = []
    for (const [f, h] of Object.entries(was)) { mkdirSync(dirname(join(held, f)), { recursive: true }); writeFileSync(join(held, f), h) }
    const all = () => readdirSync(held, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(held.length + 1)).sort().join(' '), before = all()
    for (const more of [{}, { slides: true }, { only: 'guestbook.html' }]) await buildSite({ out: held, suite: { ...base, slides: 'out', site: 'next' }, log: (m) => said.push(m), ...more })
    ok(all() === before && Object.entries(was).every(([f, h]) => readFileSync(join(held, f), 'utf8') === h) && said.length === 3 && said.every((m) => /^pages: held/.test(m)), 'while the pages are held, a release and a guestbook roll leave the published ones alone', [all(), ...said])
    await buildSite({ out: held, suite: { ...base, slides: 'out' } }); ok(/<title>/.test(readFileSync(join(held, 'index.html'), 'utf8')) && existsSync(join(held, 'assets/css/site.css')), 'and with "site" out they are built'); rmSync(held, { recursive: true, force: true }) }
  let refused = ''; try { await buildSite({ out: dir, suite: { ...base, slides: 'out' } }) } catch (e) { refused = e.message }
  ok(/no release of slides/.test(refused), 'a tree without a release of slides is refused')
  mkdirSync(join(dir, 'releases/slides'), { recursive: true }); writeFileSync(join(dir, 'releases/slides/Bento_Slides.bento.html'), STAND_INS.slides.html); writeFileSync(join(dir, 'releases/slides/manifest.json'), JSON.stringify({ payload: JSON.stringify({ version: '7.8.9' }) }))
  const said = [], tree = await buildSite({ out: dir, suite: { ...base, slides: 'out', dash: 'out' }, log: (m) => said.push(m) })
  ok(!tree['index.html'].includes('/releases/dash/') && said.some((m) => /dash/.test(m)), 'an app whose line says out, but whose release is not in the tree, is shown as coming')
  ok(tree['index.html'].includes('7.8.9'), 'the version is read from the release')
  const both = { ...base, slides: 'out', id: 'out', home: 'out' }, early = await buildSite({ out: dir, suite: both }), offers = (b, u) => Object.values(b).some((h) => h.includes(`href="https://${u}`))
  mkdirSync(join(dir, 'id/privacy'), { recursive: true }); writeFileSync(join(dir, 'id/privacy/index.html'), 'x'); mkdirSync(join(dir, 'releases/home'), { recursive: true }); writeFileSync(join(dir, 'releases/home/status.json'), '{}')
  const late = await buildSite({ out: dir, suite: both })
  ok(!offers(early, 'signin.id.') && offers(late, 'signin.id.'), 'an account is offered only where its privacy notice is published')
  ok(!offers(early, 'home.bento') && offers(late, 'home.bento'), 'bento/home is offered only once its first status is published')
  rmSync(dir, { recursive: true, force: true })
  const typed = Object.keys(ALL).flatMap((p) => { const t = text(readFileSync(join(SRC, p), 'utf8').replace(/<!--#if[^>]*-->|<!--#e\w+-->/g, '')); return Object.values(STATES).slice(0, 2).filter((s) => new RegExp(`\\b${s}\\b`, 'i').test(t)).map((s) => `${p}: “${s}” is typed`) })
  ok(!typed.length, 'no page types a state itself', typed)
}

console.log('\n── the folder that opens from the disk')
{
  const b = await builtSite({ suite, preview: true }), bad = []
  for (const [f] of Object.entries(b.pages)) { const h = readFileSync(join(b.out, f), 'utf8'); for (const [, u] of attrs(h, 'href|src|srcset|data-src|data-srcset')) { if (/^(?:https:|data:|#)/.test(u)) continue; if (u.startsWith('/') || !existsSync(join(b.out, dirname(f), u.split(/[?#]/)[0]))) bad.push(`${f}: ${u}`) } }
  ok(!bad.length, 'every address in it is relative and there, or on bento.page', bad)
  ok(SHOWN.every((k) => existsSync(join(b.out, `try/${k}.html`))), 'the three documents lie ready in their apps'); b.done()
}

console.log('\n── controls: each rule finds what it looks for')
{
  const p = (body) => ({ 'index.html': `<!DOCTYPE html>\n<html lang="en"><title>bento</title><main id="main"><h1>x</h1>${body}</main>` })
  ok(links(p('<a href="/nowhere/">x</a>'), site.out).length === 1, 'a dead link'); ok(links(p('<a href="#gone">x</a>'), site.out).length === 1, 'a dead anchor'); ok(links(p('<a href="https://example.com/">x</a>'), site.out).length === 1, 'a place the site does not name'); ok(links(p('<a href="https://github.com/nyblnet/bento/blob/main/docs/nothing.md">x</a>'), site.out).length === 1, 'a file that is not in the repository')
  ok(foreign('<img src="https://example.com/x.png">', 'x').length === 1 && foreign('@import url(//example.com/a.css)', 'x').length === 1 && foreign("fetch('https://example.com')", 'x').length === 1 && foreign('localStorage.a = 1', 'x').length === 1, 'a foreign picture, style and request, and a kept value')
  ok(PLAIN_COPY.test('A plain copy is a space of its own.') && PLAIN_COPY.test('Sending a plain file connects nobody.') && !PLAIN_COPY.test('Until you share a deck, sending the file connects nobody.'), 'the two sentences that hold only before the first share')
  ok(document(p('<img src="/x.png"><h3>y</h3>')['index.html'], 'x').length >= 4, 'a picture without words and size, a skipped heading, a missing description')
  ok(words('<p>It is unhackable — and seamless.</p>', 'x').length === 3, 'words')
}
site.done()
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
