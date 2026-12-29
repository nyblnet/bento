// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The pages of bento.page for the site rigs: built by scripts/build-site.mjs into a
// throwaway folder and served over http://localhost the way the host serves them
// (site-routing.mjs: /d/ is d/index.html, /d goes to /d/, /x is x.html). The apps' own
// files are stand-ins, because the rigs look at the pages, not at the apps; a rig that
// wants the real ones passes them.
import http from 'node:http'
import zlib from 'node:zlib'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { CONTENT_TYPES } from '../site-routing.mjs'
import { buildSite, SHOWN } from '../build-site.mjs'

/** An app's file that is only the document block and as heavy as the real one. */
export const standIn = (app, bytes = 850_000) => {
  const html = `<!doctype html><title>${app}</title><script type="application/bento+json" id="bento-doc">{}</script><p>${app}</p><!--${'x'.repeat(bytes)}-->`
  return { html, bytes: Buffer.byteLength(html), version: '9.9.9' }
}
export const STAND_INS = Object.fromEntries(SHOWN.map((k) => [k, standIn(k)]))

export async function builtSite(options = {}) {
  const out = mkdtempSync(join(tmpdir(), 'bento-site-'))
  const pages = await buildSite({ out, shells: STAND_INS, ...options })
  return { out, pages, done: () => rmSync(out, { recursive: true, force: true }) }
}

export async function serveSite(out, shells = STAND_INS) {
  const missing = []
  const server = http.createServer((q, r) => {
    const path = decodeURIComponent(q.url.split('?')[0])
    const app = /^\/releases\/(\w+)\/Bento_\w+\.bento\.html$/.exec(path)?.[1]
    let body, type
    if (app && shells[app]) { body = Buffer.from(shells[app].html); type = 'text/html; charset=utf-8' } else {
      const file = [path, `${path}index.html`, `${path}.html`].map((f) => join(out, f)).find((f) => existsSync(f) && statSync(f).isFile())
      if (!file) { missing.push(path); r.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }).end(existsSync(join(out, '404.html')) ? readFileSync(join(out, '404.html')) : 'not here'); return }
      body = readFileSync(file); type = extname(file) === '.html' ? 'text/html; charset=utf-8' : CONTENT_TYPES[extname(file).slice(1)]
    }
    const head = { 'content-type': type, 'cache-control': 'max-age=600' }
    if (/^text|json/.test(type)) { body = zlib.gzipSync(body); head['content-encoding'] = 'gzip' }
    r.writeHead(200, head).end(body)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { origin: `http://localhost:${server.address().port}`, missing, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r) }) }
}
