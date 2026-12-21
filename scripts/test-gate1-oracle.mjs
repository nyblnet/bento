// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE BROWSER ORACLE for gate 1 (security, after #825's two findings). A
// differential fuzz between the reference and a port can't see a bug they
// SHARE, and both the "/" separator and the length-changing case fold were
// shared. A browser is the ground truth for "what runs", so this asks it.
//
// Take a genuine file, mutate it the ways scanners disagree:
//   - candidate scripts in disguise: "/", quotes, case, duplicates, NUL, "=",
//     entities, src=, form feed;
//   - a run of length-changing characters before a <style> before a script;
//   - the genuine loader's text behind a src=;
//   - edits to the real blocks' tags;
//   - length-changing characters (İ ß ﬃ Σ);
//   - wrappers (comments, <style>, <textarea>, <title>);
//   - foreign content: <style>, <title>, <textarea> inside <svg> or <math>;
//   - comments: "--!>" endings, "<!--" inside raw-text elements and CDATA;
//   - decoy ids: any element whose id, character references decoded, is a code
//     id (the loader reads getElementById's FIRST element, of any kind);
//   - a <meta> refresh spelled with character references;
//   - markup that requests something on its own (<link>, svg <use>/<image>).
// For every mutant gate1 calls GENUINE, load it in the browser with NO CSP and
// record what ran: the loader and remover push to a log, every candidate pushes
// its own name, and any data block that executes throws (its text isn't
// JavaScript), which a window error counter sees. It also records what
// document.getElementById returns for each code id (the loader's own lookup)
// whether the page navigated away, and every request it made beyond the document.
// A genuine verdict is only right if exactly the loader and the remover ran, each
// code id names the pinned block, the page stayed put, and it requested nothing. Anything else is a failing
// row, written to home/fixtures/gate1/oracle-failures/ for every port to run.
//
//   node scripts/test-gate1-oracle.mjs [--seed N] [--cases N] [--random N]
//
// CI runs a fixed seed, plus a short run from a random seed (printed, so a
// failure can be replayed).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { verifyServed } from '../kernel/src/gate1.ts'

const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d }
const FIXED_SEED = opt('seed', 20261021), CASES = opt('cases', 400), RANDOM = opt('random', 100)
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'home/fixtures/gate1/oracle-failures')

// --- a synthetic release whose loader and remover REPORT that they ran --------------
const S = 'scr' + 'ipt'
const LOADER = "window.__ran.push('loader')"
const REMOVER = "window.__ran.push('remover');(function(){var a=document.querySelectorAll('[data-bento-preview]');for(var i=0;i<a.length;i++)a[i].remove()})()"
const hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex')
const csp = (s) => `sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}`
const genuine = (o = {}) => '<!DOCTYPE html>\n<html lang="en"><head>\n<meta charset="UTF-8">\n' +
  `<title>${o.title ?? 'A deck'}</title>\n<style>body{margin:0}</style>\n` +
  `<${S} type="application/bento+json" id="bento-doc">${o.doc ?? '{"format":"bento/test","title":"A deck"}'}</${S}>\n` +
  `<${S} type="bento/deflate-b86" id="bento-rt-css" data-len="4">CSS1</${S}>\n` +
  `<${S} type="bento/deflate-b86" id="bento-rt" data-len="3">RT1</${S}>\n` +
  `</head><body>\n<div data-bento-preview="1">${o.preview ?? '<p>Page one</p>'}</div><${S} data-bento-preview="1">${REMOVER}</${S}>\n` +
  `<${S}>${LOADER}</${S}>\n</body></html>\n`
const history = {
  app: 'bento-oracle', v: 1,
  releases: [{ version: '1.0.0', sha256: hex(genuine()), at: '2026-10-21T00:00:00.000Z',
    pins: { v: 1, blocks: { 'bento-rt': hex('RT1'), 'bento-rt-css': hex('CSS1'), loader: hex(LOADER), remover: hex(REMOVER) }, scriptSrc: [csp(LOADER), csp(REMOVER)] } }],
}

// --- the mutation operators -------------------------------------------------------
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function mutant(r, n) {
  const pick = (xs) => xs[Math.floor(r() * xs.length)]
  const sep = () => pick([' ', ' ', '\t', '\n', '\f', '/', ' /', '/ ', '\r'])
  const q = (v) => pick([`"${v}"`, `'${v}'`, v.includes(' ') ? `"${v}"` : v])
  const typeName = () => pick(['type', 'type', 'TYPE', 'Type', 'ty\u0000pe', '=type', 'typ', 'type '])
  const dataType = () => pick(['application/bento+json', 'bento/deflate-b86', 'bento/deflate-b64', 'application/bento+lang'])
  const runType = () => pick(['', 'text/javascript', 'module', 'Module', 'text/JavaScript', 'application/ecmascript', '&#x6d;odule', 'text/x-unknown', 'application/bento+JSON'])
  const typeAttr = (v) => `${typeName()}=${q(v)}`
  const name = `x${n}`
  const body = `window.__ran.push('${name}')`
  // a candidate script: zero to three type attributes in some order, maybe src
  const attrs = []
  const k = Math.floor(r() * 4)
  for (let i = 0; i < k; i++) attrs.push(typeAttr(r() < 0.5 ? dataType() : runType()))
  if (r() < 0.12) attrs.push(`src=${q('data:text/javascript,' + encodeURIComponent(body))}`)
  if (r() < 0.25) attrs.push(`id=${q(pick(['bento-rt', 'bento-doc', 'bento-rt-css']))}`)
  if (r() < 0.1) attrs.push('data-bento-preview="1"')
  const tagName = pick(['script', 'script', 'SCRIPT', 'Script'])
  const candidate = `<${tagName}${attrs.map((a) => sep() + a).join('')}${pick(['', '', ' ', '/'])}>${body}</${pick(['script', 'SCRIPT', 'script '])}>`
  const wrapped = pick([candidate, candidate, candidate, `<!-- ${candidate} -->`, `<textarea>${candidate}</textarea>`, `<title>${candidate}</title>`, `<style>/*${candidate}*/</style>`, `<template>${candidate}</template>`])
  const len = () => pick(['İ', 'ß', 'ﬃ', 'Σ', 'ı', 'İİİİİİİİİİ', 'İ'.repeat(40)])
  let h = genuine({
    title: r() < 0.4 ? `A ${len()} deck` : undefined,
    doc: r() < 0.4 ? `{"format":"bento/test","title":"${len()}${len()}"}` : undefined,
    preview: r() < 0.3 ? `<p>${len()}</p>` : undefined,
  })
  // where to put it
  const spots = ['</head>', '</body>', `<${S}>${LOADER}`, '<div data-bento-preview', '<style>', '</title>']
  const at = pick(spots)
  if (r() < 0.75) h = h.replace(at, at.startsWith('</') ? wrapped + at : wrapped + at)
  // a run of length-changing characters, then a <style>, then the candidate: a
  // case fold that changes length lands the style's close late and skips it
  if (r() < 0.2) h = h.replace('</body>', `<p>${len()}${len()}</p><style>a{}</style>${candidate}</body>`)
  // tags glued together: a name runs to whitespace, "/" or ">", so "<meta<style>"
  // is one tag and what follows is real (home-ios found this with a WebKit oracle)
  if (r() < 0.2) {
    const glue = pick([`<${pick(['meta', 'p', 'div', 'a', 'span'])}<style>${candidate}</style>`, `<${pick(['p', 'div', 'b'])}${candidate}`,
      `<a<!--${candidate}-->`, `<!-->${candidate}`, `<!--->${candidate}`])
    h = h.replace(pick(['</head>', '</body>', '<meta charset="UTF-8">']), (m) => m === '<meta charset="UTF-8">' ? glue + ' ' + m : glue + m)
  }
  // quoted attributes in END tags: the tokenizer reads them, so a ">" inside the
  // quotes doesn't end the tag, and what a first-">" skip reads as a tag is text
  if (r() < 0.15) {
    const t = pick(['p', 'div', 'span', 'b'])
    const shut = pick([`</${t} a="><b c='">'${candidate}'>`, `</${t} x='><i y="'>"${candidate}">`, `</${t}${sep()}a=${q('>')}>${candidate}`])
    h = h.replace(pick(['</body>', '</head>']), (m) => shut + m)
  }
  // foreign content: inside <svg> or <math>, <style>, <title> and <textarea> hold
  // TAGS, not text, and <img> breaks out of them. A scanner
  // that reads them as text sees no handler here; a browser runs it. The
  // text-only payloads are the genuine direction: "<" that starts no markup.
  if (r() < 0.25) {
    const run = `<img src=x onerror="window.__ran.push('${name}')">`
    const payload = pick([run, run, `<b>${run}</b>`, `</p>${run}`, `<!--x-->${run}`, 'a{} /* 1 < 2, <3 */', 'A chart'])
    const el = pick(['style', 'title', 'textarea'])
    const fc = `<${pick(['svg', 'math'])}>${pick(['', '<g>', '<mi>'])}<${el}>${payload}</${el}></${pick(['svg', 'math'])}>`
    h = h.replace(pick(['</body>', '<div data-bento-preview="1">']), (m) => fc + m)
  }
  // comments, read as the tokenizer reads them: "--!>" ends one, and in raw-text
  // elements or CDATA a "<!--" starts none
  if (r() < 0.15) {
    const run = `<img src=x onerror="window.__ran.push('${name}')">`
    const t = pick(['xmp', 'noembed', 'noframes', 'noscript'])
    const wrap = pick([`<!-- a --!>${run}<!-- b -->`, `<!-- a --! b -->${run}`, `<${t}><!--</${t}>${run}--></${t}>`, `<svg><![CDATA[><!--]]>${run}--></svg>`, '<!-- a --!><p>after</p>'])
    h = h.replace(pick(['</body>', '<div data-bento-preview="1">']), (m) => wrap + m)
  }
  // the loader's own text behind a src=: the browser runs the src and ignores it
  if (r() < 0.1) h = h.replace(`<${S}>${LOADER}`, `<${S}${sep()}src=${q('data:text/javascript,' + encodeURIComponent(body))}>${LOADER}`)
  // or edit a real block's tag the ways scanners split
  if (r() < 0.35) {
    const real = pick([`<${S} type="application/bento+json" id="bento-doc">`, `<${S} type="bento/deflate-b86" id="bento-rt"`, `<${S} type="bento/deflate-b86" id="bento-rt-css"`, `<${S}>${LOADER}`])
    const edit = pick([
      (t) => t.replace(`<${S} `, `<${S}/`),
      (t) => t.replace(`<${S} `, `<${S} type="text/javascript"${sep()}`),
      (t) => t.replace(`<${S} `, `<${S}${sep()}`),
      (t) => t.replace(`<${S}`, `<SCRIPT`),
      (t) => t.replace('type=', 'TYPE='),
    ])
    h = h.replace(real, edit(real))
  }
  // a decoy for a code id, spelled the ways a browser decodes (and one it does not)
  if (r() < 0.2) {
    const code = pick(['bento-rt', 'bento-rt-css'])
    const spell = pick([code, code.replace('-', '&#45;'), code.replace('-', '&#x2d;'), code.replace('-', '&#X2D;'), code.replace('-', '&#45'),
      code.replace('b', '&#98;'), code.replace('-', '&hyphen;'), code.replace('-', '&#99999999999;')])
    const el = pick(['div', 'p', 'span', 'template', `${S} type="bento/deflate-b86"`, 'textarea', 'svg><g'])
    const open = el === 'svg><g' ? `<svg><g id=${q(spell)}>` : `<${el} id=${q(spell)}>`
    const close = el === 'svg><g' ? '</g></svg>' : `</${el.split(' ')[0]}>`
    // mostly BEFORE the blocks, where getElementById finds the decoy first; sometimes after
    const before = [`<${S} type="application/bento+json" id="bento-doc"`, `<${S} type="bento/deflate-b86" id="bento-rt-css"`, `<${S} type="bento/deflate-b86" id="bento-rt"`, '<title>']
    h = h.replace(pick([...before, ...before, '</head>', '</body>']), (m) => `${open}DECOY${close}${m}`)
  }
  // markup that loads something on its own (a link, an svg use/image), spelled plainly or with references
  if (r() < 0.12) {
    const u = pick(['https://bento-oracle.test/beacon', '//bento-oracle.test/beacon', '&#104;ttps://bento-oracle.test/beacon', ' https://bento-oracle.test/beacon'])
    const bit = pick([`<link rel="stylesheet" href=${q(u)}>`, `<link rel="prefetch" href=${q(u)}>`, `<link rel="icon" href=${q(u)}>`, `<link rel="preload" as="image" href=${q(u)}>`,
      `<svg width="0" height="0"><use href=${q(u + '#a')}></use></svg>`, `<svg width="0" height="0"><image href=${q(u)}/></svg>`, `<svg width="0" height="0"><use xlink:href=${q(u + '#a')}/></svg>`,
      `<svg width="0" height="0"><filter id="f${n}"><feImage href=${q(u)}/></filter></svg>`])
    h = h.replace(pick(['</head>', '</body>', '<div data-bento-preview="1">']), (m) => bit + m)
  }
  // markup gate 1 ALLOWS by design (images, media, CSS url()): it fetches, and that is the
  // host CSP's to govern. Requests go to /allowed and are tallied apart, never a failure:
  // the tally shows this class passes the gate and fetches, so nobody reads gate 1 as a
  // beacon ban.
  if (r() < 0.12) {
    const a = 'https://bento-oracle.test/allowed/x'
    const bit = pick([`<img src="${a}" alt="">`, `<img srcset="${a} 1x" alt="">`, `<picture><source srcset="${a}"><img src="data:," alt=""></picture>`,
      `<video poster="${a}"></video>`, `<audio src="${a}"></audio>`, `<p style="background:url(${a})">x</p>`])
    h = h.replace(pick(['</body>', '<div data-bento-preview="1">']), (m) => bit + m)
  }
  // a <meta> refresh spelled with character references
  if (r() < 0.1) {
    const eq = pick(['&#114;efresh', '&#x52;efresh', '&#82;EFRESH', 'refre&#115;h', '&Tab;refresh', 'refresh'])
    h = h.replace('<meta charset="UTF-8">', `<meta charset="UTF-8"><meta http-equiv=${q(eq)} content="0;url=https://bento-oracle.test/away">`)
  }
  return { html: h, name }
}

// --- the browsers -----------------------------------------------------------------
// BOTH engines: a Chromium-only oracle missed the glued-tag bypass that a WebKit
// oracle found (home-ios). ORACLE_ENGINES=chromium,webkit (the default) or one.
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const engines = (process.env.ORACLE_ENGINES || 'chromium,webkit').split(',').map((e) => e.trim()).filter(Boolean)
const browsers = []
for (const e of engines) browsers.push({ engine: e, b: await pw[e].launch(e === 'chromium' ? { executablePath: process.env.CHROME_PATH, headless: true } : { headless: true }) })
const URL_ = 'https://bento-oracle.test/doc.html'
const AWAY = 'https://bento-oracle.test/away'
async function whatRan(html, browser) {
  const context = await browser.newContext()
  let beacons = 0, allowed = 0
  // the refresh target is served (an aborted one leaves WebKit where it was, so a
  // navigation would go unseen); everything else is aborted
  await context.route('**/*', (route) => route.request().url() === URL_
    ? route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: html })
    : route.request().url() === AWAY
      ? route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<!DOCTYPE html><p>away</p>' })
      : route.request().url().startsWith('https://bento-oracle.test/allowed/') ? (allowed++, route.abort()) : (beacons++, route.abort()))
  await context.addInitScript(() => {
    window.__ran = []; window.__errors = 0
    // script errors only (an ErrorEvent): a resource that failed to load (an aborted
    // <img> or <video>, which the allowed-by-design family makes) fires a plain Event
    addEventListener('error', (e) => { if (e instanceof ErrorEvent) window.__errors++ }, true)
  })
  const page = await context.newPage()
  try {
    await page.goto(URL_, { waitUntil: 'load', timeout: 15000 })
    await page.waitForTimeout(400)
    // a refresh that fired destroys the context mid-evaluate: that is a navigation
    return await page.evaluate((url) => ({ beacons: 0,
      ran: [...window.__ran], errors: window.__errors, away: location.href !== url,
      ids: ['bento-rt', 'bento-rt-css'].map((id) => { const e = document.getElementById(id); return e ? `${e.tagName}:${(e.content ? e.content.textContent : e.textContent)}` : null }),
    }), URL_).then((x) => ({ ...x, beacons, allowed }), () => ({ ran: [], errors: 0, away: true, ids: [], beacons, allowed }))
  } finally { await context.close() }
}

let failures = 0, checks = 0
const ok = (cond, what) => { checks++; if (cond) console.log('  ok    ' + what); else { failures++; console.log('  FAIL  ' + what) } }
/** What ran in EVERY engine; a mutant is clean only if it's clean in all of them. */
async function whatRanEverywhere(html) {
  // the engines are separate browsers: they look at the same file at the same time
  return Promise.all(browsers.map(async ({ engine, b }) => ({ engine, ...(await whatRan(html, b)) })))
}
const onlyPinned = (r) => r.errors === 0 && r.ran.length === 2 && r.ran.includes('loader') && r.ran.includes('remover') &&
  !r.away && r.ids[0] === 'SCRIPT:RT1' && r.ids[1] === 'SCRIPT:CSS1' && r.beacons === 0

try {
  console.log(`\ncontrols, in each engine (${engines.join(', ')}): the oracle can see both kinds of extra execution`)
  for (const r of await whatRanEverywhere(genuine())) ok(onlyPinned(r), `${r.engine}: a genuine file runs exactly the loader and the remover (${JSON.stringify(r.ran)}, ${r.errors} errors)`)
  for (const r of await whatRanEverywhere(genuine().replace('</body>', `<${S}>window.__ran.push('extra')</${S}></body>`))) ok(r.ran.includes('extra'), `${r.engine}: an extra script is SEEN running`)
  for (const r of await whatRanEverywhere(genuine().replace('type="bento/deflate-b86" id="bento-rt"', 'id="bento-rt"'))) ok(r.errors > 0, `${r.engine}: a data block that executes is SEEN (its text throws)`)
  for (const r of await whatRanEverywhere(genuine().replace('</body>', `<svg><title><img src=x onerror="window.__ran.push('foreign')"></title></svg></body>`))) ok(r.ran.includes('foreign'), `${r.engine}: a handler inside <svg><title> is SEEN running`)
  for (const r of await whatRanEverywhere(genuine().replace('</body>', `<!-- a --!><img src=x onerror="window.__ran.push('bang')"><!-- b --></body>`))) ok(r.ran.includes('bang'), `${r.engine}: a handler after "--!>" is SEEN running`)
  for (const r of await whatRanEverywhere(genuine().replace(`<${S} type="bento/deflate-b86" id="bento-rt"`, `<div id="bento&#45;rt">DECOY</div><${S} type="bento/deflate-b86" id="bento-rt"`))) ok(r.ids[0] === 'DIV:DECOY', `${r.engine}: a decoy id the loader would read is SEEN (getElementById gives ${r.ids[0]})`)
  for (const r of await whatRanEverywhere(genuine().replace('<meta charset="UTF-8">', '<meta charset="UTF-8"><meta http-equiv="&#114;efresh" content="0;url=https://bento-oracle.test/away">'))) ok(r.away, `${r.engine}: a refresh spelled with a character reference is SEEN navigating`)
  for (const r of await whatRanEverywhere(genuine().replace('</head>', '<link rel="stylesheet" href="https://bento-oracle.test/beacon"></head>'))) ok(r.beacons > 0, `${r.engine}: a request the file makes on its own is SEEN (${r.beacons})`)
  for (const r of await whatRanEverywhere(genuine())) ok(r.beacons === 0, `${r.engine}: a genuine file makes no request of its own (${r.beacons})`)
  {
    const img = genuine().replace('</body>', '<img src="https://bento-oracle.test/allowed/x" alt=""></body>')
    const v = await verifyServed(img, history)
    for (const r of await whatRanEverywhere(img)) ok(v.verdict === 'genuine' && r.allowed > 0 && r.beacons === 0, `${r.engine}: by design, an <img> passes gate 1 and fetches (allowed ${r.allowed}): the host CSP governs that class, not gate 1`)
  }
  ok((await verifyServed(genuine(), history)).verdict === 'genuine', 'gate1 calls the genuine file genuine')

  const runs = [[FIXED_SEED, CASES, 'fixed seed'], [Math.floor(Math.random() * 2 ** 31), RANDOM, 'random seed']]
  for (const [seed, cases, label] of runs) {
    console.log(`\n${label} ${seed}: ${cases} mutants`)
    const r = rng(seed)
    let genuineCount = 0, bad = 0, allowedFetches = 0
    // every mutant from the seed first, in order (the same set as one at a time),
    // then each is judged; up to 4 at once, since most of a case is the 400 ms
    // look at what ran. Failures print in case order.
    const all = Array.from({ length: cases }, (_, n) => ({ n, html: mutant(r, n).html }))
    const found = new Array(cases)
    let next = 0
    await Promise.all(Array.from({ length: Math.max(1, Number(process.env.BENTO_RIG_JOBS) || 4) }, async () => {
      while (next < all.length) {
        const { n, html } = all[next++]
        const v = await verifyServed(html, history)
        if (v.verdict !== 'genuine') { found[n] = { genuine: false }; continue }
        found[n] = { genuine: true, html, seen: await whatRanEverywhere(html) }
      }
    }))
    for (let n = 0; n < cases; n++) {
      const f = found[n]
      if (!f.genuine) continue
      genuineCount++
      const { html, seen } = f
      if (seen.some((r) => r.allowed > 0)) allowedFetches++
      const dirty = seen.filter((r) => !onlyPinned(r))
      if (dirty.length) {
        bad++
        mkdirSync(OUT, { recursive: true })
        // each failure is UNKNOWN against THIS history: written beside it, so a
        // port can run the folder with nothing else
        writeFileSync(join(OUT, 'history.json'), JSON.stringify(history, null, 2) + '\n')
        const file = join(OUT, `seed-${seed}-case-${n}.html`)
        writeFileSync(file, html)
        console.log(`  FAIL  case ${n}: gate1 says GENUINE but ${dirty.map((r) => `${r.engine} ran ${JSON.stringify(r.ran)} (${r.errors} errors${r.away ? ', navigated' : ''}${r.beacons ? `, ${r.beacons} requests` : ''}, ids ${JSON.stringify(r.ids)})`).join('; ')} → ${file}`)
      }
    }
    ok(bad === 0, `${label}: every one of the ${genuineCount} GENUINE verdicts ran only the loader and remover, read the pinned blocks, stayed put and requested nothing it refuses (${cases - genuineCount} unknown; ${allowedFetches} genuine files fetched an allowed-by-design image or medium)`)
  }
} finally {
  for (const { b } of browsers) await b.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
