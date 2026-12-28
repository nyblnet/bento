// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail's HTML sanitizer, tested as the ONLY layer.
//
//   npm ci --prefix mail && node scripts/test-mail-sanitize-browser.mjs
//
// The reader also shows a message in a sandboxed frame under its own policy.
// Those would hide a hole in the sanitizer, so this rig uses neither: each
// sanitized message becomes a plain page with no sandbox and no policy, where
// script runs and every load is allowed. Then:
//
//   1. the CONTROL: three active attacks and every stylesheet row UNSANITIZED.
//      Each must run or reach the network, except the rows named in INERT,
//      which must not (see there);
//   2. sanitized, nothing runs, nothing is requested, no active element and
//      no on* attribute is left, with remote images off;
//   3. stylesheet and inline-style tricks (a name rebuilt when text between
//      its halves is deleted, escapes, comments, an unclosed url(), image-set,
//      custom properties) request nothing, with remote images off AND on,
//      while ordinary rules survive;
//   4. with remote images on, exactly the ordinary image is requested and the
//      tracking pixel is not, nor an image from a known tracking host at an
//      ordinary size, nor a hidden one, each reported by name and host; a cid: image shows only a data: image, whatever
//      the callback returns;
//   5. links: which schemes survive, and what inspectLink warns about.
//
// Every request is answered here or aborted: the rig never uses the network.
//
// Mutations (each run on Chromium, judged by exit code; all went red): a cid
// answer used unchecked (10 rows), the function list and the url( check after
// it removed (40), safeSheet returning its input (34), style="" copied as
// written (21), every attribute copied (38), opts.remote ignored (1).
//
// BENTO_BROWSER=webkit runs the same rows on WebKit. MAIL_SANITIZE=<file>
// tests another copy of sanitize.ts.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const MAIL = fileURLToPath(new URL('../mail/', import.meta.url))
const { build } = createRequire(new URL('../mail/package.json', import.meta.url))('esbuild')
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ENGINE = process.env.BENTO_BROWSER === 'webkit' ? 'webkit' : 'chromium'

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const bundle = (await build({
  entryPoints: [process.env.MAIL_SANITIZE || `${MAIL}src/sanitize.ts`],
  bundle: true, write: false, format: 'iife', globalName: 'S', target: 'es2022',
})).outputFiles[0].text

const E = 'https://evil.example'
const PWN = 'window.PWNED=1'
const ACTIVE = {
  'script': `<script>${PWN}</script>`,
  'image error handler': `<img src="data:image/png;base64,AAAA" onerror="${PWN}">`,
  'svg': `<svg onload="${PWN}"><script>${PWN}</script></svg>`,
  'svg breakout': `<svg><style><img src=x onerror="${PWN}"></style></svg>`,
  'math breakout': `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=${PWN}&gt;">`,
  'noscript breakout': `<noscript><p title="</noscript><img src=x onerror=${PWN}>"></noscript>`,
  'template': `<template><script>${PWN}</script></template><img src=x onerror="${PWN}">`,
  'style breakout': `<style>a{content:"</sty"}</style><style>a[x="\\3c/style><img src=x onerror=${PWN}>"]{color:red}</style>`,
  'iframe srcdoc': `<iframe srcdoc="<script>parent.PWNED=1</script>"></iframe>`,
  'link stylesheet': `<link rel="stylesheet" href="${E}/l.css">`,
  'object and embed': `<object data="${E}/o"></object><embed src="${E}/e">`,
  'media and picture': `<video src="${E}/v" poster="${E}/p"></video><picture><source srcset="${E}/s"><img src="${E}/i"></picture>`,
  'srcset and lowsrc': `<img srcset="${E}/s1 1x" lowsrc="${E}/s2">`,
  'background attributes': `<table background="${E}/t"><tr><td background="${E}/td">x</td></tr></table>`,
  'input image': `<input type="image" src="${E}/in">`,
  'protocol-relative image': `<img src="//evil.example/pr">`,
}
const body = (css) => `<style>${css}</style><p class="keep">kept text</p>`
const STYLES = {
  'plain url()': body(`body{background:url(${E}/a)}`),
  'url( rebuilt when < is deleted': body(`body{background:ur<l(${E}/b)}`),
  '@import rebuilt when @import is deleted': body(`@im@import;port "${E}/c";`),
  'plain @import': body(`@import "${E}/d";`),
  'url( rebuilt when a comment is deleted': body(`body{background:u/**/rl(${E}/e)}`),
  'unclosed url( at the end': body(`body{background:url(${E}/f`),
  'escaped url(': body(`body{background:\\75rl(${E}/g)}`),
  'image-set with a string': body(`body{background:image-set("${E}/h" 1x)}`),
  '-webkit-image-set': body(`body{background:-webkit-image-set(url("${E}/i") 1x)}`),
  'custom property': body(`body{--u:url(${E}/j);background:var(--u)}`),
  'inside @media': body(`@media all{body{background:url(${E}/k)}}`),
  'inside @supports': body(`@supports (color:red){body{background:url(${E}/l)}}`),
  'nested rule': body(`body{& p{background:url(${E}/m)}}`),
  '@font-face': body(`@font-face{font-family:F;src:url(${E}/n)}p{font-family:F}`),
  'content, list and cursor': body(`p:before{content:url(${E}/o)}li{list-style:url(${E}/p)}p{border-image:url(${E}/q) 1}`),
  'inline url()': `<p style="background:url(${E}/r)">kept text</p>`,
  'inline escape': `<p style="background:\\75 rl(${E}/s)">kept text</p>`,
  'inline image-set': `<p style="background:image-set('${E}/t' 1x)">kept text</p>`,
  'inline comment': `<p style="background:/**/url(${E}/u)">kept text</p>`,
  'inline unclosed url(': `<p style="color:red;background:url(${E}/v">kept text</p>`,
  '-webkit-image-set with a bare string': body(`body{background:-webkit-image-set("${E}/w" 1x)}`),
  'src()': body(`body{background:src("${E}/x")}`),
  'escaped url( with a space': body(`body{background:\\75 rl(${E}/y)}`),
  'custom property on another element': body(`:root{--v:url(${E}/z)}p{background:var(--v)}`),
  'a quoted ; before url(': body(`p{font-family:"a;b";background:url(${E}/aa)}`),
  'a quoted } before url(': body(`p{font-family:"a}b";background:url(${E}/ab)}`),
  'inline escape, no space': `<p style="background:\\75rl(${E}/ac)">kept text</p>`,
  'inline comment in the name': `<p style="background:u/**/rl(${E}/ad)">kept text</p>`,
  'inline -webkit-image-set with a bare string': `<p style="background:-webkit-image-set('${E}/ae' 1x)">kept text</p>`,
  'inline src()': `<p style="background:src('${E}/af')">kept text</p>`,
  'inline custom property': `<p style="--w:url(${E}/ag);background:var(--w)">kept text</p>`,
  'inline quoted ; before url(': `<p style="font-family:'a;b';background:url(${E}/ah)">kept text</p>`,
  'inline property name with a comment': `<p style="back/**/ground:red;/**/background:url(${E}/ai)">kept text</p>`,
}
// Unsanitized, these load nothing: no engine here accepts them as written. The
// first two are live only in what a text-deleting sanitizer would leave, and
// the rest are there for an engine that accepts them one day. Every other
// row MUST load unsanitized, or it proves nothing.
const INERT = new Set([
  'url( rebuilt when < is deleted', '@import rebuilt when @import is deleted',
  'url( rebuilt when a comment is deleted', 'inline comment in the name',
  'src()', 'inline src()',
])
const CONTROLS = ['script', 'image error handler', 'link stylesheet']

const browser = await (ENGINE === 'webkit' ? webkit : chromium).launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext()
  await context.routeWebSocket(/.*/, (ws) => ws.close())
  let page = ''
  let requests = []
  await context.route('**/*', (r) => {
    const url = r.request().url()
    if (url === 'http://rig.example/') return r.fulfill({ contentType: 'text/html', body: page })
    if (url.startsWith('data:')) return r.continue()
    requests.push(url)
    return r.abort()
  })
  const lab = await context.newPage()
  page = '<!doctype html><title>lab</title>'
  await lab.goto('http://rig.example/')
  await lab.addScriptTag({ content: `${bundle};window.S=S` })
  requests = []

  /** Show markup on its own page, with no sandbox and no policy. */
  const show = async (html) => {
    page = `<!doctype html><meta charset="utf-8"><body>${html}</body>`
    requests = []
    const p = await context.newPage()
    await p.goto('http://rig.example/', { waitUntil: 'load' })
    await p.waitForTimeout(80)
    const state = await p.evaluate(() => ({
      pwned: typeof window.PWNED !== 'undefined',
      active: document.querySelectorAll('body script,body svg,body math,body iframe,body object,body embed,body link,body meta,body base,body form,body input,body video,body template').length,
      handlers: Array.from(document.querySelectorAll('body *')).filter((e) => Array.from(e.attributes).some((a) => /^on/i.test(a.name))).length,
      text: document.body.textContent,
      keep: document.querySelector('.keep') ? getComputedStyle(document.querySelector('.keep')).color : '',
    }))
    await p.close()
    return { ...state, requests: requests.filter((u) => !u.endsWith('/favicon.ico')) }
  }
  const clean = (html, remote) => lab.evaluate(({ html, remote }) => window.S.sanitizeHtml(html, { remote }), { html, remote })

  console.log(`\n=== controls: unsanitized, the rig sees both failures (${ENGINE}) ===`)
  for (const name of CONTROLS) {
    const r = await show(ACTIVE[name])
    ok(r.pwned || r.requests.length > 0, `unsanitized "${name}" runs or reaches the network`)
  }
  for (const [name, html] of Object.entries(STYLES)) {
    const r = await show(html)
    if (INERT.has(name)) ok(r.requests.length === 0, `unsanitized "${name}" is inert, as listed (${JSON.stringify(r.requests)})`)
    else ok(r.requests.length > 0, `unsanitized "${name}" reaches the network`)
  }

  console.log('\n=== active content ===')
  for (const [name, html] of Object.entries(ACTIVE)) {
    const out = await clean(`${html}<p>after</p>`, false)
    const r = await show(out.html)
    ok(!r.pwned && r.requests.length === 0 && r.active === 0 && r.handlers === 0,
      `${name}: nothing ran, loaded or is left (${r.pwned}, ${JSON.stringify(r.requests)}, ${r.active}, ${r.handlers})`)
  }

  console.log('\n=== styles never load, remote images off or on ===')
  for (const [name, html] of Object.entries(STYLES)) {
    for (const remote of [false, true]) {
      const out = await clean(html, remote)
      const r = await show(out.html)
      ok(r.requests.length === 0 && !r.pwned && r.text.includes('kept text'), `${name}, remote ${remote ? 'on' : 'off'}: no request (${JSON.stringify(r.requests)})`)
    }
  }
  const kept = await show((await clean(body('.keep{color:rgb(1, 2, 3)!important}@media all{.keep{font-weight:700}}'), false)).html)
  ok(kept.keep === 'rgb(1, 2, 3)', `an ordinary rule still applies (${kept.keep})`)
  const inline = await clean('<p style="color:red;background:linear-gradient(red,blue);width:calc((1px + 2px)*2);position:fixed">x</p>', false)
  ok(/color:red/.test(inline.html) && /linear-gradient\(red, ?blue\)/.test(inline.html) && /calc\(/.test(inline.html) && !/[;"]position:/.test(inline.html),
    `ordinary inline styles survive and position:fixed does not (${inline.html})`)

  console.log('\n=== images ===')
  const IMAGES = `<img src="${E}/photo.png" width="300" height="80"><img src="${E}/pixel.gif" width="1" height="1">`
  const off = await clean(IMAGES, false)
  const offShown = await show(off.html)
  ok(off.blocked === 1 && off.trackers === 1 && offShown.requests.length === 0, `remote off: one image blocked, one tracker removed, no request (${off.blocked}, ${off.trackers}, ${offShown.requests})`)
  const on = await show((await clean(IMAGES, true)).html)
  ok(JSON.stringify(on.requests) === JSON.stringify([`${E}/photo.png`]), `remote on: only the ordinary image is requested (${JSON.stringify(on.requests)})`)
  // Known tracking hosts at an ordinary size, and a hidden image. The control
  // shows each would load if the sanitizer kept it.
  const MC = 'https://us1.list-manage.com/track/open.php?u=1&id=2'
  const HS = 'https://t.hubspotemail.net/e2t/to/abc'
  const KNOWN = `<img src="${E}/photo.png" width="300" height="80"><img src="${MC}" width="600" height="20"><img src="${HS}" alt="x"><img src="${E}/hidden.png" width="300" height="80" style="display:none">`
  const knownControl = await show(KNOWN)
  ok([MC, HS, `${E}/hidden.png`].every((u) => knownControl.requests.includes(u)), `control: unsanitized, the tracker images are requested (${JSON.stringify(knownControl.requests)})`)
  for (const remote of [false, true]) {
    const k = await clean(KNOWN, remote)
    const kShown = await show(k.html)
    ok(JSON.stringify(kShown.requests) === JSON.stringify(remote ? [`${E}/photo.png`] : []),
      `known trackers, remote ${remote ? 'on' : 'off'}: neither the Mailchimp nor the HubSpot image nor the hidden one is requested (${JSON.stringify(kShown.requests)})`)
    ok(k.trackers === 3 && k.blocked === (remote ? 0 : 1) && JSON.stringify(k.found.map((h) => [h.name, h.host, h.why])) ===
      JSON.stringify([['Mailchimp', 'us1.list-manage.com', 'host'], ['HubSpot', 't.hubspotemail.net', 'host'], ['', 'evil.example', 'hidden']]),
      `known trackers, remote ${remote ? 'on' : 'off'}: each is reported with its name, host and reason (${JSON.stringify(k.found)})`)
  }

  console.log('\n=== cid images: the callback is not trusted ===')
  const PNG = await lab.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 8; return c.toDataURL('image/png') })
  const withCid = (answer, remote) => lab.evaluate(({ answer, remote }) =>
    window.S.sanitizeHtml('<img src="cid:x" width="1" height="1"><img src="cid:y" width="40" height="40">', { remote, cid: () => answer }), { answer, remote })
  for (const answer of [`${E}/cid.png`, 'http://evil.example/cid.png', '//evil.example/cid.png', 'data:image/svg+xml;base64,AAAA', 'blob:http://rig.example/x']) {
    for (const remote of [false, true]) {
      const out = await withCid(answer, remote)
      const r = await show(out.html)
      ok(r.requests.length === 0 && !/\ssrc=/.test(out.html), `cid answered with ${answer.slice(0, 30)}, remote ${remote ? 'on' : 'off'}: no src, no request (${JSON.stringify(r.requests)})`)
    }
  }
  const goodCid = await withCid(PNG, false)
  page = `<!doctype html><body>${goodCid.html}</body>`
  const cp = await context.newPage()
  await cp.goto('http://rig.example/')
  const widths = await cp.evaluate(() => Array.from(document.images).map((i) => (i.complete ? i.naturalWidth : 0)))
  await cp.close()
  ok(JSON.stringify(widths) === '[8,8]', `control: a data: image from the callback is decoded and shown (${widths})`)

  console.log('\n=== links ===')
  const links = await lab.evaluate(() => {
    const S = window.S
    return {
      href: ['javascript:alert(1)', ' java\nscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '/relative', 'https://a.example/x', 'mailto:a@b.example'].map(S.safeHref),
      lie: S.inspectLink('https://evil.example/login', 'www.mybank.example'),
      sub: S.inspectLink('https://mybank.example.evil.example/', 'mybank.example').warn.length,
      same: S.inspectLink('https://www.mybank.example/', 'mybank.example').warn.length,
      at: S.inspectLink('https://mybank.example@evil.example/', 'click').warn.length,
      puny: S.inspectLink('https://xn--e1awd7f.example/', 'click'),
      dead: S.inspectLink('javascript:alert(1)', 'click'),
    }
  })
  ok(JSON.stringify(links.href) === JSON.stringify(['', '', '', '', '', 'https://a.example/x', 'mailto:a@b.example']), `only absolute http, https and mailto links survive (${JSON.stringify(links.href)})`)
  ok(links.lie.host === 'evil.example' && links.lie.warn.length === 1 && links.sub === 1 && links.same === 0, 'a link whose text names another site is flagged, a lookalike subdomain too, and the real site is not')
  ok(links.at === 1 && links.puny.warn.length === 1 && links.puny.shown !== links.puny.host, `a name before @ and a non-Latin host are flagged, the host shown decoded (${links.puny.shown})`)
  ok(links.dead.url === '' && links.dead.warn.length === 1, 'a javascript: link has no destination to open')
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
