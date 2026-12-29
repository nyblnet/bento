#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Serve a home/web build locally: the library and the frame page on two
// different SITES (127.0.0.1 and localhost), each with the headers its
// generated _headers file declares, applied the way Cloudflare applies them
// (rules in file order; the first sets a header, a later match appends with a
// comma). Optionally a release channel from a directory (or set in memory by
// a rig), with Access-Control-Allow-Origin: * as bento.page sends it.
//
//   node home/web/build.mjs --dev --library-origin http://127.0.0.1:5310 \
//        --frame-origin http://localhost:5311 --release-base http://127.0.0.1:5312/releases/
//   node home/web/serve.mjs --dist home/web/dist --library 5310 --frame 5311 [--releases <dir> --release-port 5312]
//
// Any path not in the build answers 404: with the build's 404.html where the
// site has one (the library), else with no body (the frame site serves
// exactly one page).

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Cloudflare-style _headers: [{ pattern, headers: [[name, value]] }]. */
export function parseHeaders(text) {
  const rules = []
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    if (!/^\s/.test(line)) { rules.push({ pattern: line.trim(), headers: [] }); continue }
    const m = /^\s+([^:]+):\s*(.*)$/.exec(line)
    if (m && rules.length) rules[rules.length - 1].headers.push([m[1].trim(), m[2].trim()])
  }
  return rules
}
const matches = (pattern, p) => pattern.endsWith('*') ? p.startsWith(pattern.slice(0, -1)) : pattern === p

function headersFor(rules, p) {
  const out = {}
  for (const r of rules) {
    if (!matches(r.pattern, p)) continue
    for (const [k, v] of r.headers) {
      const key = k.toLowerCase()
      out[key] = out[key] === undefined ? v : `${out[key]}, ${v}`
    }
  }
  return out
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }

/**
 * A static site from `dir` with its _headers. `onRequest(req)` sees every
 * request first. Files and _headers are read per request, so a rig can deploy
 * a new build into the same directory while the server runs.
 */
function site(dir, { index = null, onRequest } = {}) {
  return http.createServer((req, res) => {
    onRequest?.(req)
    const rules = fs.existsSync(path.join(dir, '_headers')) ? parseHeaders(fs.readFileSync(path.join(dir, '_headers'), 'utf8')) : []
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = p === '/' && index ? index : p.slice(1)
    const full = path.join(dir, file)
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return }
    if (!file || file.startsWith('_') || file.includes('..') || !full.startsWith(dir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      // the build's 404 page with status 404, as the production host serves it (security ruling #956 D1);
      // with none (the frame site) an empty 404. Headers: only rules matching the asked path, as Cloudflare applies them.
      const notFound = path.join(dir, '404.html')
      if (fs.existsSync(notFound)) { res.writeHead(404, { 'content-type': TYPES['.html'], ...headersFor(rules, p) }); res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(notFound)); return }
      res.writeHead(404).end(); return
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(full)] ?? 'application/octet-stream', ...headersFor(rules, p) })
    res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(full))
  })
}

/**
 * The release channel: `files` maps a path under /releases/ to a body (string
 * or Buffer), or to an async function returning one (a slow answer). A rig
 * changes it between rows; null removes a path.
 */
function releases(files, onRequest) {
  return http.createServer(async (req, res) => {
    onRequest?.(req)
    const p = new URL(req.url, 'http://x').pathname
    let body = files.get(p)
    if (typeof body === 'function') body = await body(req)
    const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }
    if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return }
    if (body == null) { res.writeHead(404, cors).end(); return }
    res.writeHead(200, { ...cors, 'content-type': p.endsWith('.json') ? 'application/json' : 'text/html' })
    res.end(body)
  })
}

const listen = (server, port) => new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '::', () => ok(server.address().port)) })

/** Ports kept for this process (holdPorts): port -> the server that listens there and answers nothing yet. */
const held = new Map()
/** Serve `server`'s requests on `port`: on the listener that holds it, if one does. Answers the server that listens. */
async function serveOn(server, port) {
  const h = held.get(port)
  if (!h) { await listen(server, port); return server }
  held.delete(port)
  for (const f of server.listeners('request')) h.on('request', f)
  return h.ref()
}

/**
 * Start all three. Returns { library, frame, release (origins), files (the
 * release map), close() }. Port 0 picks free ports, but the build must name
 * the origins, so rigs keep ports first (holdPorts) and build against them.
 */
export async function startServers({ dist, ports, files = new Map(), onRequest }) {
  const lib = site(path.resolve(dist, 'library'), { index: 'index.html', onRequest })
  const frm = site(path.resolve(dist, 'frame'), { onRequest })
  const rel = releases(files, onRequest)
  const on = [await serveOn(lib, ports.library), await serveOn(frm, ports.frame), await serveOn(rel, ports.release ?? 0)]
  const [a, b, c] = on.map((s) => s.address().port)
  return {
    library: `http://127.0.0.1:${a}`, frame: `http://localhost:${b}`, release: `http://127.0.0.1:${c}`, files,
    close: () => Promise.all(on.map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(() => r()) }))),
  }
}

/** n TCP ports, kept until startServers serves on them (or letGo): a rig that starts at the same moment never gets one of them. */
export async function holdPorts(n) {
  return Promise.all(Array.from({ length: n }, async () => { const s = http.createServer().unref(), port = await listen(s, 0); held.set(port, s); return port }))
}
/** Give held ports up, for a server of the rig's own: call it right before that one listens. */
export const letGo = (...ports) => Promise.all(ports.map((p) => new Promise((r) => { const s = held.get(p); held.delete(p); if (s) s.close(r); else r() })))

/** Load a directory as release files: <dir>/<app>/<file> → /releases/<app>/<file>. */
export function releaseDir(dir, files = new Map()) {
  for (const app of fs.readdirSync(dir)) {
    const d = path.join(dir, app)
    if (!fs.statSync(d).isDirectory()) continue
    for (const f of fs.readdirSync(d)) files.set(`/releases/${app}/${f}`, fs.readFileSync(path.join(d, f)))
  }
  return files
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d }
  const dist = opt('dist', path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist'))
  const files = opt('releases') ? releaseDir(opt('releases')) : new Map()
  const s = await startServers({ dist, ports: { library: Number(opt('library', 5310)), frame: Number(opt('frame', 5311)), release: Number(opt('release-port', 5312)) }, files })
  console.log(`library ${s.library}/   frame ${s.frame}/frame.html   releases ${s.release}/releases/`)
}
