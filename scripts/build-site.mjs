#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Build the pages of bento.page from site-src/.
//
//   node scripts/build-site.mjs --preview [dir]   a folder to open from the disk
//                                                 (default: working/site/index.html)
//   node scripts/build-site.mjs <dir>             the real tree (into site/; release.mjs
//                                                 calls this for every app's release)
//     --state id=next     in a preview: another state than suite.json has (id=next,dash=later)
//     --slides            the help and the guestbook too: with a release of slides
//     --only <page>       one page of site-src/ and nothing else
//
// WHAT IS OUT is held in ONE place, site-src/suite.json: one line per app, "out",
// "next" or "later" (id_in_spaces, id_in_dash: does that app show the ✓ of bento/id;
// id_backup: is the second copy of its directory being written).
// Its first line, "site", is for these pages themselves: until it says "out", a release or a
// publish leaves the pages of the tree as they are published. A preview is always built.
// Every page takes its words, its links and its buttons from
// there, so an app is announced by changing its line and building again. In the real
// tree an app is only shown as out once <dir>/releases/ holds its release: until then
// its pages say "coming next", whatever the line says.
//
// Pages share the files of site-src/assets/ (styles, scripts, fonts, pictures, the
// three example documents), addressed with a hash of their bytes. No page asks
// anything of another site. Numbers about an app's file (its size, its version)
// are measured on the file the page offers, never typed.
//
// In a page:
//   <!--#parts/x.html a="1"-->      put a part in; {{a}} in the part is 1
//   {{asset:css/site.css}}          /assets/css/site.css?v=<hash>
//   {{word:dash}} {{Word:dash}}     out now, Out now
//   {{kb:slides}} {{version:slides}} {{docmb:slides}}   measured
//   {{part:slides.words}} {{share:slides.app}}          what an example file is made of
//   {{say:today}}                   a sentence that depends on what is out
//   <!--#if dash=out--> … <!--#else--> … <!--#end-->

import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APPS } from './apps.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
export const SRC = join(root, 'site-src')
export const ORIGIN = 'https://bento.page'
export const STATES = { out: 'out now', next: 'coming next', later: 'later' }
/** The kinds of document, in the order they are shown. id and home are not documents, and
 *  homeapps are the apps of bento/home for phones and desktops. */
export const KINDS = ['slides', 'spaces', 'dash', 'type', 'draw', 'form', 'talk', 'mail']
/** The apps that have an example document in assets/docs/. */
export const SHOWN = ['slides', 'spaces', 'dash']

/** page source in site-src/ → where it is published */
export const PAGES = {
  'landing.html': 'index.html',
  'slides.html': 'apps/slides/index.html',
  'spaces.html': 'apps/spaces/index.html',
  'dash.html': 'apps/dash/index.html',
  'id.html': 'id/index.html',
  'home.html': 'home/index.html',
  '404.html': '404.html',
}
/** Pages that speak about bento/slides as it is in one release, so only its release builds them (--slides). */
export const SLIDES_PAGES = {
  'help.html': 'help/index.html',
  'guestbook.html': 'guestbook/index.html',
}
const COPIES = ['og.png', 'robots.txt']
/** Other addresses a search engine should know: path, how often it changes, weight. */
const ALSO = [['/convert', 'monthly', .7], ['/help', 'monthly', .7], ['/agents.md', 'monthly', .6], ['/guestbook/', 'daily', .5]]
export function sitemap(pages = PAGES) {
  const own = Object.values(pages).filter((f) => f.endsWith('index.html')).map((f) => [`/${f.slice(0, -'index.html'.length)}`, f === 'index.html' ? 'weekly' : 'monthly', f === 'index.html' ? 1 : .8])
  const row = ([path, often, weight]) => `  <url><loc>${ORIGIN}${path}</loc><changefreq>${often}</changefreq><priority>${weight.toFixed(1)}</priority></url>`
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...own, ...ALSO].map(row).join('\n')}\n</urlset>\n`
}

export function readSuite(text = readFileSync(join(SRC, 'suite.json'), 'utf8')) {
  const suite = JSON.parse(text)
  const known = [...KINDS, 'id', 'home', 'homeapps', 'id_in_spaces', 'id_in_dash', 'id_backup', 'site']
  for (const k of known) if (!(suite[k] in STATES)) throw new Error(`suite.json: ${k} must be one of ${Object.keys(STATES).join(', ')}`)
  for (const k of Object.keys(suite)) if (!known.includes(k)) throw new Error(`suite.json: unknown ${k}`)
  if (suite.slides !== 'out') throw new Error('suite.json: slides is released, and the pages offer its file')
  return suite
}

/** The pages of site-src/ wait for their day: what is published stays (release.mjs asks this for /convert and /q). */
export const siteHeld = (suite = readSuite()) => suite.site !== 'out'
/** What the hold is about: every file these pages consist of, and the two that release.mjs builds in the same look. */
export const isHeldPage = (path) => /^(?:assets|apps)\//.test(path) || [...Object.values(PAGES), ...Object.values(SLIDES_PAGES), ...COPIES, 'sitemap.xml', 'llms.txt', 'convert/index.html', 'q/index.html'].includes(path)

// ---- the files the pages talk about -----------------------------------------
const versionOf = (dir) => JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).version

function shellOf(app, out, preview) {
  const a = APPS[app]
  const file = [join(out, `releases/${a.dir}/${a.shell}`), ...(preview ? [join(root, `site/releases/${a.dir}/${a.shell}`), join(root, `${a.dir}/dist-single/${a.shell}`)] : [])].find(existsSync)
  if (!file) return null
  const html = readFileSync(file, 'utf8'), manifest = join(dirname(file), 'manifest.json')
  let version = versionOf(a.dir)
  try { version = JSON.parse(JSON.parse(readFileSync(manifest, 'utf8')).payload).version } catch {}
  return { html, bytes: Buffer.byteLength(html), version }
}

async function publishedShell(app) {
  const a = APPS[app], get = async (f) => { const r = await fetch(`${ORIGIN}/releases/${a.dir}/${f}`); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.text() }
  const html = await get(a.shell)
  return { html, bytes: Buffer.byteLength(html), version: JSON.parse(JSON.parse(await get('manifest.json')).payload).version }
}

const DOC = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
/** An app's file with a document in it, the way docs/PLATFORM.md says (the same splice assets/js/site.js makes). */
export function splice(shell, json) {
  if (!DOC.test(shell)) throw new Error('the shell has no document block')
  return shell.replace(DOC, () => `<script type="application/bento+json" id="bento-doc">\n${json.trim().replace(/</g, '\\u003c')}\n</script>`)
}

// ---- the words that depend on what is out -----------------------------------
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`)
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const NOUN = { slides: 'presentations', spaces: 'notes', dash: 'spreadsheets' }
const NUMBER = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
export const SAY = {
  /** "Presentations, notes and spreadsheets." or "Presentations today, notes and spreadsheets next." */
  today(suite) {
    const out = SHOWN.filter((k) => suite[k] === 'out').map((k) => NOUN[k]), rest = SHOWN.filter((k) => suite[k] !== 'out').map((k) => NOUN[k])
    return cap(rest.length ? `${list(out)} today, ${list(rest)} next.` : `${list(out)}.`)
  },
  /** "Three apps are out. Five more come later." */
  count(suite) {
    const n = (s) => KINDS.filter((k) => suite[k] === s).length, are = (k) => (k === 1 ? 'is' : 'are')
    const bits = [`${NUMBER[n('out')]} ${n('out') === 1 ? 'app' : 'apps'} ${are(n('out'))} out.`, n('next') && `${NUMBER[n('next')]} ${are(n('next'))} next.`, n('later') && `${NUMBER[n('later')]} more ${n('later') === 1 ? 'comes' : 'come'} later.`]
    return bits.filter(Boolean).map(cap).join(' ')
  },
  /** Where the ✓ of bento/id can be seen. */
  seen(suite) {
    const yes = ['spaces', 'dash'].filter((k) => suite[`id_in_${k}`] === 'out'), no = ['spaces', 'dash'].filter((k) => !yes.includes(k)), b = (k) => `bento/${k}`
    const where = `You see it in ${list(['slides', ...yes].map(b))}, in the People list of a shared ${yes.length ? 'document' : 'deck'}.`
    return no.length ? `${where} ${list(no.map(b))} ${no.length > 1 ? 'do' : 'does'} not show it yet.` : where
  },
}

// ---- parts, conditions, values ----------------------------------------------
const read = (f) => readFileSync(join(SRC, f), 'utf8')
export const hashOf = (f) => createHash('sha256').update(readFileSync(join(SRC, 'assets', f))).digest('hex').slice(0, 8)
const mb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1000)} KB`)

/** Thrown for a size that cannot be measured here; a preview then leaves the number out. */
const MISSING = new Error('not built here')
export function render(html, ctx) {
  const { suite, shells, loose = false } = ctx
  const PART = /<!--#(parts\/[\w-]+\.html)((?:\s+[\w-]+="[^"]*")*)\s*-->/
  for (let i = 0, m; (m = html.match(PART)); i++) {
    if (i > 200) throw new Error('parts never end')
    const args = Object.fromEntries([...m[2].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]))
    const part = read(m[1]).replace(/^<!--[^#][\s\S]*?-->\n/, '').replace(/\{\{([\w-]+)\}\}/g, (all, k) => args[k] ?? '')
    html = html.replace(m[0], () => part.trimEnd())
  }
  const IF = /<!--#if ([\w, ]+)=([\w|]+)-->((?:(?!<!--#if )[\s\S])*?)<!--#end-->/
  for (let m; (m = html.match(IF));) {
    const names = m[1].split(',').map((s) => s.trim())
    for (const k of names) if (!(k in suite)) throw new Error(`condition on unknown ${k}`)
    const [yes, no = ''] = m[3].split('<!--#else-->')
    html = html.replace(m[0], () => (names.every((k) => m[2].split('|').includes(suite[k])) ? yes : no))
  }
  const shell = (k) => { if (!shells[k]) throw loose ? MISSING : new Error(`no built or published file of ${k} to measure`); return shells[k] }
  /** What an example file is made of, in bytes: its app, its pictures and fonts, and everything a person wrote. */
  const weigh = (k) => { const json = read(`assets/docs/${k}.json`).trim(), doc = JSON.parse(json), all = Buffer.byteLength(splice(shell(k).html, json)), assets = Buffer.byteLength(JSON.stringify(doc.assets ?? {}).replace(/</g, '\\u003c')), words = Buffer.byteLength(JSON.stringify({ ...doc, assets: undefined }).replace(/</g, '\\u003c')); return { all, assets, words, app: all - assets - words } }
  const value = {
    asset: (f) => `/assets/${f}?v=${hashOf(f)}`,
    svg: (f) => read(`parts/${f}.svg`).trim(),
    word: (k) => STATES[suite[k]], Word: (k) => cap(STATES[suite[k]]), state: (k) => suite[k],
    file: (k) => `/releases/${APPS[k].dir}/${APPS[k].shell}`,
    kb: (k) => mb(shell(k).bytes), version: (k) => shell(k).version,
    docmb: (k) => mb(Buffer.byteLength(splice(shell(k).html, read(`assets/docs/${k}.json`)))),
    part: (k) => { const [a, p] = k.split('.'); return mb(weigh(a)[p]) }, share: (k) => { const [a, p] = k.split('.'), w = weigh(a); return (w[p] / w.all * 100).toFixed(1) },
    bytes: (k) => shell(k).bytes,
    say: (k) => SAY[k](suite), origin: () => ORIGIN,
  }
  return later(html.replace(/\{\{(\w+):([\w./-]*)\}\}/g, (all, f, k) => { if (!value[f]) throw new Error(`unknown value ${all}`); let v; try { v = value[f](k) } catch (e) { if (e !== MISSING) throw e; v = f === 'bytes' ? 1 : '' } if (v === undefined || v === null) throw new Error(`${all} has no value`); return v }))
}

/** Pictures marked loading="lazy" are fetched by assets/js/site.js when they are a screen away. How early a browser
 *  does it by itself is the browser's own rule, and it differs with the network. Without JavaScript nothing changes. */
export function later(html) {
  return html.replace(/<picture>(?:(?!<\/picture>)[\s\S])*<\/picture>|<img\b[^>]*>/g, (all) => {
    const img = all.match(/<img\b[^>]*>/)[0], [w, h] = ['width', 'height'].map((k) => img.match(new RegExp(`\\s${k}="(\\d+)"`))?.[1])
    if (!img.includes(' loading="lazy"') || !w || !h) return all
    const empty = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'/%3E`
    return `${all.replace(/\ssrcset="/g, ' data-srcset="').replace(/(<img\b[^>]*?)\ssrc="([^"]*)"/, (m, before, src) => `${before} src="${empty}" data-src="${src}"`).replace(' loading="lazy"', '')}<noscript>${all}</noscript>`
  })
}

/** For a folder opened from the disk: links inside the folder become relative, all others go to bento.page. */
export function forDisk(html, page, have) {
  const from = posix.dirname(page)
  const link = (url) => {
    const [, path, tail] = url.match(/^([^?#]*)([\s\S]*)$/)
    const file = [path.slice(1), posix.join(path.slice(1), 'index.html'), `${path.slice(1)}.html`].map((f) => f || 'index.html').find((f) => have.has(f))
    return file ? `${posix.relative(from, file) || posix.basename(file)}${tail.replace(/^\?v=\w+/, '')}` : ORIGIN + url
  }
  return html.replace(/(\s(?:href|src|srcset|data-src|data-srcset|data-film)=")(\/[^"]*)"/g, (all, pre, url) => `${pre}${link(url)}"`)
}

const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), base) : [relative(base, join(dir, e.name)).split('\\').join('/')]))

export async function buildSite({ out, preview = false, slides = preview, only = null, suite = readSuite(), shells = null, log = () => {} } = {}) {
  const all = { ...PAGES, ...SLIDES_PAGES }, pages = only ? { [only]: all[only] } : slides ? all : PAGES
  if (only && !all[only]) throw new Error(`no page ${only}: ${Object.keys(all).join(', ')}`)
  const given = !!shells // (a rig hands in its own files, and means the suite as it says)
  if (!preview && !given && siteHeld(suite)) { log(`pages: held ("site" in site-src/suite.json is "${suite.site}"), ${out} keeps the ones it has`); return {} }
  if (!shells) {
    shells = {}
    for (const k of SHOWN) {
      shells[k] = shellOf(k, out, preview)
      if (shells[k] || suite[k] !== 'out') continue
      if (preview) { shells[k] = await publishedShell(k).catch(() => null); log(shells[k] ? `no ${k} built here: using the published one` : `no ${k} built here: shown without its size (npm ci && npm run build:single in ${APPS[k].dir}/ builds it)`) }
      else if (k === 'slides') throw new Error(`${out}/releases/ holds no release of slides, and every page offers it`)
      else { log(`${out}/releases/ holds no release of ${k}: shown as ${STATES.next}`); suite = { ...suite, [k]: 'next' } }
    }
  }
  // An account is offered only beside its privacy notice (build-id-pages.mjs), and bento/home only once its first
  // status is published, which its first deploy does last (home/web/README.md): before that their buttons lead nowhere.
  if (!preview && !given) for (const [k, sign] of [['id', 'id/privacy/index.html'], ['home', 'releases/home/status.json']]) if (suite[k] === 'out' && !existsSync(join(out, sign))) { log(`${out}/${sign} is not there: ${k} is shown as ${STATES.next}`); suite = { ...suite, [k]: 'next' } }
  const built = {}
  for (const [src, to] of Object.entries(pages)) {
    const html = render(read(src), { suite, shells, loose: preview, page: to })
    const left = html.match(/\{\{[^}]*\}\}|<!--#[^>]*-->/)
    if (left) throw new Error(`${src}: ${left[0]} is left over`)
    const here = `<a href="/${to.replace(/index\.html$/, '')}">`
    built[to] = html.replace(/<nav aria-label="Main">.*?<\/nav>|<ul><li>.*?<\/ul><\/dialog>/gs, (m) => m.replace(here, here.replace('>', ' aria-current="page">')))
  }
  mkdirSync(out, { recursive: true })
  if (only && !existsSync(join(out, 'assets/css/site.css'))) throw new Error(`${out} has none of the files that ${only} needs (assets/): build the whole site there first`)
  if (only) { mkdirSync(dirname(join(out, all[only])), { recursive: true }); writeFileSync(join(out, all[only]), built[all[only]]); return built }
  const assets = walk(join(SRC, 'assets')).map((f) => `assets/${f}`)
  const have = new Set([...Object.keys(built), ...COPIES, ...assets])
  writeFileSync(join(out, 'sitemap.xml'), sitemap()); writeFileSync(join(out, 'llms.txt'), render(read('llms.txt'), { suite, shells, loose: preview }))
  if (preview) rmSync(join(out, 'assets'), { recursive: true, force: true })
  cpSync(join(SRC, 'assets'), join(out, 'assets'), { recursive: true })
  for (const [to, html] of Object.entries(built)) {
    mkdirSync(dirname(join(out, to)), { recursive: true })
    writeFileSync(join(out, to), preview ? forDisk(html, to, have) : html)
  }
  for (const f of COPIES) cpSync(join(SRC, f), join(out, f))
  // A page opened from the disk may not fetch, so the three documents lie ready in their apps.
  if (preview) for (const k of SHOWN) { mkdirSync(join(out, 'try'), { recursive: true }); writeFileSync(join(out, `try/${k}.html`), shells[k] ? splice(shells[k].html, JSON.stringify({ ...JSON.parse(read(`assets/docs/${k}.json`)), docId: randomUUID() })) : `<!doctype html><title>${k}</title><p style="font:18px/1.5 system-ui;padding:40px">bento/${k} is not built here. Run <code>npm ci && npm run build:single</code> in ${APPS[k].dir}/, then build this folder again.`) }
  return built
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), preview = args.includes('--preview'), only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null
  // --state id=next,home=next: look at another day than the one in suite.json
  const state = args.includes('--state') ? args[args.indexOf('--state') + 1] : null, suite = { ...readSuite(), ...(state ? Object.fromEntries(state.split(',').map((x) => x.split('='))) : {}) }
  if (state && !preview) { console.error('--state is for a preview: the real tree is what suite.json says'); process.exit(1) }
  // --site-state out: a rehearsal of the other day (release.mjs passes it on, only with --out), never for the tree that is published
  const day = args.includes('--site-state') ? args[args.indexOf('--site-state') + 1] : null; if (day) suite.site = day
  const dir = args.find((a) => !a.startsWith('--') && a !== only && a !== state && a !== day) ?? (preview ? join(root, 'working/site') : null)
  if (!dir) { console.error('usage: build-site.mjs --preview [dir] | build-site.mjs [--slides] [--only <page>] <dir>'); process.exit(1) }
  if (day && resolve(dir) === join(root, 'site')) { console.error('--site-state is for a rehearsal: site/ is what suite.json says'); process.exit(1) }
  try {
    const out = join(dir), built = await buildSite({ out, preview, only, suite: readSuite(JSON.stringify(suite)), slides: preview || args.includes('--slides'), log: (m) => console.log(m) })
    for (const [f, h] of Object.entries(built)) console.log(`${String(Math.round(Buffer.byteLength(h) / 1000)).padStart(5)} KB  ${join(dir, f)}`)
    if (preview) console.log(`\nOpen ${join(out, 'index.html')} in a browser.`)
  } catch (e) { console.error(`✗ ${e.message}`); process.exit(1) }
}
