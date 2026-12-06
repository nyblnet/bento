// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Keeps a browser rig on this machine. Playwright's routing only sees requests a
// page makes; the engines also open connections it never sees (system Chrome
// preconnects TLS to a routed host with no request, WebKit opens a proxy tunnel
// per navigation, Chrome's own services call Google). Before a routed hostname
// has DNS those fail harmlessly; after it, they would reach the real host.
//
// So every browser a rig launches through this guard gets:
//   - a proxy on 127.0.0.1 that records each connection and refuses it (403,
//     closed; it has no code that dials out), so a connection opened outside
//     Playwright's routing ends here instead of on the network;
//   - in Chromium, a net log, read after the browser closes, that proves no
//     name was looked up (no resolver job started): under a proxy the engine
//     hands the name to the proxy instead of resolving it.
// --host-resolver-rules (MAP * ~NOTFOUND) was tried beside the proxy and
// dropped: measured, it changes nothing while the proxy is there, so turning it
// off changed no row. If a later Chromium starts resolving under a proxy, the net
// log row goes red, and the rule is the fix.
// Requests Playwright routes are fulfilled before the proxy is consulted, so
// routed rows are unchanged.
//
// check(browser, ok) adds the rows: an unrouted request to the sign-in host
// and the directory reaches only the loopback proxy, and (Chromium) the net
// log holds no lookup. WebKit has no net log, so its lookups are not measured;
// its connections are (the proxy row).
//
// POSITIVE CONTROL: BENTO_OFFBOX_GUARD=off launches without the guard; the rows must go
// red. Only the sign-in host is asked first: the directory is asked only once
// the sign-in host reached the proxy, so a run without the guard does not reach
// id.bento.page either.
import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LOOKUP = /^HOST_RESOLVER_(MANAGER_JOB_STARTED|SYSTEM_TASK|DNS_TASK)$/

export async function offboxGuard(hosts = ['https://signin.id.bento.page', 'https://id.bento.page']) {
  const off = process.env.BENTO_OFFBOX_GUARD === 'off'
  const hits = []
  const server = http.createServer((q, r) => { hits.push(new URL(q.url, 'http://x').host || String(q.headers.host)); r.writeHead(403); r.end() })
  server.on('connect', (q, sock) => { hits.push(q.url); sock.on('error', () => {}); sock.end('HTTP/1.1 403 Forbidden\r\n\r\n') })
  server.on('upgrade', (q, sock) => { hits.push(String(q.headers.host)); sock.destroy() })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const proxy = `http://127.0.0.1:${server.address().port}`
  const dir = mkdtempSync(join(tmpdir(), 'offbox-'))
  const logs = new Map()
  let n = 0

  return {
    off, hits,
    /** type.launch(opts) with the guard. */
    async launch(type, opts = {}) {
      hits.length = 0 // per browser: check() reports what this one opened
      const chromium = type.name() === 'chromium'
      const log = chromium ? join(dir, `net-${n++}.json`) : null
      const args = [...(opts.args || [])]
      if (log) args.push(`--log-net-log=${log}`)
      const browser = await type.launch({ ...opts, args, ...(off ? {} : { proxy: { server: proxy } }) })
      logs.set(browser, log)
      return browser
    },
    /** The rows. Closes the browser (the net log is written on close). */
    async check(browser, ok) {
      const ctx = await browser.newContext()
      const page = await ctx.newPage()
      const asked = []
      for (const origin of hosts) {
        const host = new URL(origin).host
        const before = hits.length
        let failed = false
        try { await page.goto(origin + '/', { timeout: 15_000 }) } catch { failed = true }
        const reached = hits.slice(before).some((h) => h === host + ':443' || h === host)
        asked.push({ host, failed, reached })
        if (!reached) break
      }
      await ctx.close()
      ok(asked.length === hosts.length && asked.every((a) => a.failed && a.reached),
        `off-box: an unrouted request reaches only the loopback proxy, which refuses it (${asked.map((a) => `${a.host} ${a.reached ? 'proxy' : 'NOT proxy'}${a.failed ? ' refused' : ' LOADED'}`).join(', ')})`)
      await browser.close()
      const log = logs.get(browser)
      const seen = new Set(hits.map((h) => h.replace(/:443$/, '')))
      if (!log) {
        console.log(`  · off-box: this engine has no net log, so lookups are not measured; ${hits.length} connection(s) outside routing reached the proxy and were refused (${[...seen].join(', ')})`)
        return
      }
      let lookups = null
      try {
        const j = JSON.parse(readFileSync(log, 'utf8').replace(/,\s*$/, ']}'))
        const name = Object.fromEntries(Object.entries(j.constants.logEventTypes).map(([k, v]) => [v, k]))
        const ids = new Set(j.events.filter((e) => LOOKUP.test(name[e.type])).map((e) => e.source.id))
        lookups = [...new Set(j.events.filter((e) => ids.has(e.source.id) && e.params?.host).map((e) => e.params.host))]
        if (ids.size && !lookups.length) lookups = [`${ids.size} unnamed`]
      } catch (e) { lookups = null; console.log(`  · off-box: net log unreadable (${e.message})`) }
      ok(Array.isArray(lookups) && lookups.length === 0,
        `off-box: the net log shows no name looked up (${lookups ? JSON.stringify(lookups.slice(0, 4)) : 'no log'}); ${hits.length} connection(s) outside routing reached the proxy and were refused (${[...seen].join(', ')})`)
    },
    close() { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }) },
  }
}
