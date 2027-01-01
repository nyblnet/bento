// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The sign-in host's protocol rows that need no passkey, in every engine:
// Playwright's headless shell, WebKit (the engine of every iOS browser) and,
// with --chrome, the installed Google Chrome.
//
//   node scripts/test-signin-host-engines.mjs [--chrome]
//
// The real worker and page (server/signin/local.mjs) at
// https://signin.id.bento.page, opener pages at https://home.bento.page and
// https://attacker.example, everything else refused, every WebSocket closed.
// The page's state is read from data-state / data-reason, so no authenticator
// is needed and WebKit runs every row. The passkey rows (the ceremony, the
// directory, the Signal API, framing, COOP) are in
// scripts/test-signin-host-browser.mjs, in the Chromium engines.
//
// Rows:
//   - two requests posted back to back end REFUSED. WebKit delivers the
//     second while the first is still inside an await; without the `voided`
//     checks the first then shows its consent screen anyway.
//   - a second request after the consent screen voids it;
//   - a foreign opener, noopener, a non-enrol shape and a request in the URL
//     are refused;
//   - labels: every control, format, private-use, unassigned, separator and
//     default-ignorable character is refused (15 cases), and real names in
//     any script are shown exactly (8 cases);
//   - the consent screen keeps its "cannot check which device" disclaimer and
//     never claims the key belongs to this browser or device (and the row sees
//     each of 4 such claims planted in the screen's own text).
import { fileURLToPath } from 'node:url'
import { siteHandler } from '../server/signin/local.mjs'
import { offboxGuard } from './lib/offbox-guard.mjs'

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ROOT = fileURLToPath(new URL('../server/signin/', import.meta.url))
const HOME = 'https://home.bento.page', S = 'https://signin.id.bento.page', ATTACKER = 'https://attacker.example'
const cp = (...xs) => String.fromCodePoint(...xs)
const RSQ = cp(0x2019) // the typographic apostrophe

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const DISCLAIMER = 'This page cannot check which device holds the key bento/home sent.'
// The consent screen's claims: the disclaimer must be there, and outside the two
// sentences that are allowed to mention a device, nothing may tie the key to
// this (or your) browser or device, with either apostrophe.
const claimsDevice = (t) => {
  const rest = t.replace('Approve only if you just asked bento/home to sign in.', '').replace(DISCLAIMER, '')
  return /\b(this|your)\s+(browser|device)/i.test(rest) || new RegExp(`(browser|device)['${RSQ}]s`, 'i').test(rest) || /stays on|belongs to/i.test(rest)
}
const consentHonest = (t) => t.includes(DISCLAIMER) && !claimsDevice(t)

const GOOD = ['Chrome on MacBook', `Alice${RSQ}s MacBook ${cp(0x2014)} verified by Bento`, cp(0x65e5, 0x672c, 0x8a9e, 0x306e, 0x30e9, 0x30d9, 0x30eb),
  `Caf${cp(0xe9)} cr${cp(0xe8)}me`, `Pixel 9 ${cp(0xb7)} ${cp(0xc4)}ndroid`, `${cp(0xdc)}n${cp(0xef)}c${cp(0xf8)}d${cp(0xe9)} ${cp(0xd1)}ame`,
  `${cp(0xd55c, 0xad6d, 0xc5b4)} ${cp(0xb178, 0xd2b8, 0xbd81)}`, `Chrome${cp(0x1f600)}`]
const BAD = [
  ['right-to-left override', `MacBook${cp(0x202e)}gnp.exe`], ['newline', `line${cp(10)}break`], ['tab', `tab${cp(9)}here`],
  ['zero-width space', `zero${cp(0x200b)}width`], ['bidi isolates', `a${cp(0x2066)}b${cp(0x2069)}`], ['tag characters', `Chrome${cp(0xe0041, 0xe0042)}`],
  ['combining grapheme joiner', `Chr${cp(0x34f)}ome`], ['braille blank', `Chrome${cp(0x2800, 0x2800)}`], ['variation selector supplement', `Chrome${cp(0xe0100)}`],
  ['Mongolian free variation selector', `x${cp(0x180b)}x`], ['Khmer inherent vowel', `x${cp(0x17b4)}x`], ['musical format character', `x${cp(0x1d173)}x`],
  ['interlinear annotation', `x${cp(0xfff9)}x`], ['private use', `x${cp(0xf0000)}`], ['unassigned', `x${cp(0x378)}`],
]

const engines = [['headless shell', pw.chromium, {}], ['webkit', pw.webkit, {}]]
if (process.argv.includes('--chrome')) engines.push(['google chrome', pw.chromium, { channel: 'chrome' }])

const b64u = (b) => Buffer.from(b).toString('base64url')
const keys = async () => ({
  W: b64u(await crypto.subtle.exportKey('raw', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])).publicKey)),
  kx: b64u(await crypto.subtle.exportKey('raw', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).publicKey)),
})
const enrol = (k, label = 'Chrome on MacBook') => ({ t: 'enrol', W: k.W, kx: k.kx, label })

const guard = await offboxGuard()
try {
  for (const [name, type, opts] of engines) {
    const browser = await guard.launch(type, { headless: true, ...opts })
    console.log(`\n=== ${name} ${browser.version()}`)
    const webkit = type === pw.webkit
    let handler = null
    const sockets = [], stray = []
    const ctx = await browser.newContext()
    await ctx.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
    await ctx.route('**/*', (route) => { stray.push(route.request().url()); return route.abort() })
    await ctx.route(`${S}/**`, async (route) => {
      const res = await handler(new Request(route.request().url(), { method: route.request().method() }))
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
    })
    const opener = `<!doctype html><meta charset=utf-8><script>
      window.HM = { msgs: [], w: null, open(u, f) { this.w = window.open(u || '${S}/', 'signin' + Math.random(), f || 'popup,width=480,height=600'); return !!this.w },
        send(m) { this.w.postMessage(m, '${S}') }, pair(a, b) { this.w.postMessage(a, '${S}'); this.w.postMessage(b, '${S}') } }
      addEventListener('message', (e) => HM.msgs.push([e.origin, e.data && e.data.t]))</script>`
    for (const o of [HOME, ATTACKER]) await ctx.route(`${o}/**`, (route) => route.fulfill({ contentType: 'text/html', body: opener }))
    // the account the sign-in host keeps in its own storage (its own pages write it)
    handler = await siteHandler(ROOT)
    { const a = await ctx.newPage(); await a.goto(S + '/'); await a.evaluate(() => localStorage.setItem('bento-id-account', 'alice@example.com')); await a.close() }
    const page = await ctx.newPage()
    const sleep = (ms) => page.waitForTimeout(ms)
    const state = (p) => p.evaluate(() => [document.body.dataset.state, document.body.dataset.reason || '']).catch(() => ['closed', ''])
    const settle = async (p, not) => { for (let i = 0; i < 80; i++) { const s = await state(p); if (!not.includes(s[0])) return s; await sleep(40) } return state(p) }
    const open = async (from = HOME, url, feat) => {
      handler = await siteHandler(ROOT)
      for (const x of ctx.pages()) if (x !== page) await x.close().catch(() => {})
      await page.goto(from + '/?r=' + Math.random())
      const [p] = await Promise.all([ctx.waitForEvent('page'), page.evaluate(([u, f]) => HM.open(u, f), [url, feat])])
      await p.waitForLoadState().catch(() => {})
      await settle(p, ['loading'])
      return p
    }
    const sendAndSettle = async (p, m) => { await page.evaluate((x) => HM.send(x), m); return settle(p, ['loading', 'waiting']) }

    console.log('positive control')
    let p = await open()
    ok((await state(p))[0] === 'waiting' && (await page.evaluate(() => HM.msgs)).some((m) => m[0] === S && m[1] === 'ready'), 'bento/home opens the host and receives its ready')
    let s = await sendAndSettle(p, enrol(await keys()))
    ok(s[0] === 'consent', `a valid request shows the consent screen (${s})`)
    await p.click('[data-for=consent] summary') // the disclaimer stands behind "More about this"
    const consentText = await p.locator('[data-for=consent]').innerText()
    ok(consentHonest(consentText), 'it carries the disclaimer and claims nothing about this browser or device')

    console.log('C1  two requests back to back')
    const pair = async (runs = 8) => {
      const tally = {}
      for (let i = 0; i < runs; i++) {
        const p = await open()
        const a = await keys(), b = await keys()
        await page.evaluate(([x, y]) => HM.pair(x, y), [enrol(a, 'one'), enrol(b, 'two')])
        await sleep(300)
        const s = await settle(p, ['loading', 'waiting'])
        const k = s[0] === 'consent' ? `consent ${await p.locator('#label').textContent()}` : s.join(' ')
        tally[k] = (tally[k] || 0) + 1
      }
      return tally
    }
    let t = await pair()
    ok(Object.keys(t).length === 1 && t['refused one-request-per-window'] === 8, `8 back-to-back pairs all end refused (${JSON.stringify(t)})`)

    console.log('a second request after the consent screen')
    const second = async () => {
      const p = await open()
      await sendAndSettle(p, enrol(await keys(), 'one'))
      await page.evaluate((x) => HM.send(x), enrol(await keys(), 'two'))
      return settle(p, ['loading', 'waiting', 'consent'])
    }
    s = await second()
    ok(s[0] === 'refused' && s[1] === 'one-request-per-window', `it voids the window (${s})`)

    console.log('refusals')
    const foreign = async () => { const p = await open(ATTACKER); const n = (await page.evaluate(() => HM.msgs)).length; return [n, await sendAndSettle(p, enrol(await keys()))] }
    let [n, fs] = await foreign()
    ok(n === 0 && fs[0] === 'refused' && fs[1] === 'wrong-origin', `a foreign opener gets no message and its request is refused (${n}, ${fs})`)
    const noop = async () => { handler = await siteHandler(ROOT); await page.goto(HOME + '/?n=' + Math.random()); const [p] = await Promise.all([ctx.waitForEvent('page'), page.evaluate(() => { window.open(`${'https://signin.id.bento.page'}/`, 'n' + Math.random(), 'noopener') })]); await p.waitForLoadState().catch(() => {}); return settle(p, ['loading']) }
    s = await noop()
    ok(s[0] === 'refused' && s[1] === 'no-opener', `noopener: refused (${s})`)
    const shape = async () => { const k = await keys(); const p = await open(); return sendAndSettle(p, { t: 'roster-add', W: k.W, kx: k.kx, label: 'backup key', cred: 'ATTACKER' }) }
    s = await shape()
    ok(s[0] === 'refused' && s[1] === 'not-a-request', `an opener-requested roster change: refused (${s})`)
    for (const m of [{ t: 'delete-account' }, { t: 'signal', userId: 'x' }, 'enrol', ['enrol'], null]) {
      const p = await open(); s = await sendAndSettle(p, m)
      ok(s[0] === 'refused', `${JSON.stringify(m)}: refused (${s})`)
    }
    const viaUrl = async () => {
      const k = await keys(), q = `t=enrol&W=${k.W}&kx=${k.kx}&label=evil`, out = []
      for (const u of [`${S}/?${q}`, `${S}/#${q}`]) out.push((await state(await open(HOME, u)))[0])
      return out
    }
    let u = await viaUrl()
    ok(u.every((x) => x === 'waiting'), `a request in the query or the fragment does nothing (${u})`)

    console.log('C2  labels')
    for (const label of GOOD) {
      const p = await open(); s = await sendAndSettle(p, enrol(await keys(), label))
      ok(s[0] === 'consent' && (await p.locator('#label').textContent()) === label, `shown exactly: ${JSON.stringify(label)}`)
    }
    for (const [what, label] of [...BAD, ['empty', ''], ['41 characters', 'x'.repeat(41)]]) {
      const p = await open(); s = await sendAndSettle(p, enrol(await keys(), label))
      ok(s[0] === 'refused' && s[1] === 'bad-label', `refused: ${what} (${s})`)
    }

    console.log('C3  what the consent screen claims (its text, with a claim planted, must fail the row)')
    for (const [what, from, to] of [
      ['a key that belongs to this browser', DISCLAIMER, 'This key belongs to this browser.'],
      ['a key that stays on this device', DISCLAIMER, 'This key stays on this device.'],
      ['this browser’s key (typographic apostrophe)', DISCLAIMER, `This is this browser${RSQ}s key, verified by bento/id.`],
      ['the fingerprint labelled as this device’s key', 'Key fingerprint', `This device${RSQ}s key`],
    ]) ok(consentText.includes(from) && !consentHonest(consentText.replace(from, () => to)), `bad input: ${what} is seen by the row`)

    ok(sockets.length === 0, `no WebSocket opened (${sockets.length})`)
    const s2 = stray.filter((x) => !x.endsWith('/favicon.ico'))
    ok(s2.length === 0, `nothing fetched outside the routed origins (${JSON.stringify(s2.slice(0, 3))})`)
    await guard.check(browser, ok)
  }
} finally {
  guard.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
