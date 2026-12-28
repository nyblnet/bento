// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The REAL relay (server/sync-worker's `Room`, driven through
// scripts/lib/relay-harness.ts) served to a Playwright browser context over
// `context.routeWebSocket`, so a browser rig can run live sessions with no
// network and no wrangler. One Room per room name, as the worker's
// idFromName does; frames in and out are recorded for the rig to inspect.
//
// `attachBlobs(ctx)` serves the relay's BLOB routes to the same context: the
// worker's real outer fetch (its CORS, token checks and quota, asked of the
// same Room) over an in-memory bucket in place of R2.
//
// What this is NOT: R2 itself, streaming, and the DO runtime's input gates.
// Each room handles one message at a time, in
// arrival order, which is the property the gates give the code under test.
//
// Importing relay-harness installs its globals (a Response shim the DO's 101
// needs); rigs that use undici's Response directly should not import this.

import { mkState, Room, req, lastServer } from './relay-harness.ts'
import worker from '../../server/sync-worker/src/worker.js'

/**
 * One relay; `attach(ctx, tag)` routes a browser context's sockets to it
 * (several contexts share its rooms, as peers on two machines would).
 * @param {{ origin?: string, onOther?: (url: string) => void }} [opts]
 *   origin: the relay origin to serve (default the shipped one). Every OTHER
 *   socket is closed and reported to onOther: a rig counts those.
 */
export function relayWorld(opts = {}) {
  const origin = (opts.origin ?? 'wss://sync.bento.page').replace(/\/$/, '')
  const rooms = new Map()
  const log = { sockets: [], frames: [], other: [], refused: [] }
  let gate = Promise.resolve()
  // WebSocketPair is a module global in the harness: one upgrade at a time,
  // so `lastServer()` is this upgrade's server half
  const serial = (fn) => { const p = gate.then(fn); gate = p.catch(() => {}); return p }

  const roomOf = (name) => {
    let r = rooms.get(name)
    if (!r) { const state = mkState(); r = { state, room: new Room(state, {}), queue: Promise.resolve() }; rooms.set(name, r) }
    return r
  }

  const attach = (ctx, tag = '') => ctx.routeWebSocket(/.*/, async (ws) => {
    const url = ws.url()
    if (!url.startsWith(origin + '/')) { log.other.push(url); opts.onOther?.(url); ws.close(); return }
    const name = new URL(url).pathname.match(/^\/d\/([A-Za-z0-9._-]{1,80})$/)?.[1]
    if (!name) { log.refused.push(url); ws.close({ code: 1008, reason: 'no room' }); return }
    if (world.unreachable?.(tag)) { ws.close({ code: 1001, reason: 'unreachable' }); return } // a rig's own lost network
    const r = roomOf(name)
    const entry = { url, name, tag, open: true, closedBy: null, server: null, cut: () => ws.close({ code: 1001, reason: 'cut' }) }
    log.sockets.push(entry)
    const run = (fn) => { const p = r.queue.then(fn); r.queue = p.catch(() => {}); return p }
    // messages that arrive while the upgrade is in flight wait for it
    let upgraded
    const ready = new Promise((res) => { upgraded = res })
    ws.onMessage((m) => {
      const text = typeof m === 'string' ? m : Buffer.from(m).toString('utf8')
      log.frames.push({ dir: 'in', name, text })
      void ready.then((server) => server && run(() => r.room.webSocketMessage(server, text)))
    })
    ws.onClose(() => {
      entry.open = false
      entry.closedBy = entry.closedBy ?? 'client'
      void ready.then((server) => server && run(() => r.room.webSocketClose(server)))
    })
    const server = await serial(async () => {
      const res = await run(() => r.room.fetch(req(url.replace(/^ws/, 'http'), { upgrade: 'websocket' })))
      return res.status === 101 ? lastServer() : (log.refused.push(`${url} ${res.status}`), null)
    })
    if (!server) { upgraded(null); ws.close({ code: 1008, reason: 'refused' }); entry.open = false; return }
    entry.server = server
    const send = (t) => { log.frames.push({ dir: 'out', name, text: t }); try { ws.send(t) } catch { /* closed */ } }
    for (const t of server.sent) send(t) // the ready frame, sent during the upgrade
    if (server.closed) { entry.open = false; ws.close({ code: server.closeCode ?? 1000, reason: server.closeReason ?? '' }); upgraded(server); return } // refused at the door
    server.send = function (t) { this.sent.push(t); send(t) }
    server.close = function (code, reason) {
      this.closed = true; this.closeCode = code ?? null; this.closeReason = reason ?? null
      entry.closedBy = entry.closedBy ?? 'relay'
      try { ws.close({ code: code ?? 1000, reason: reason ?? '' }) } catch { /* already closed */ }
    }
    upgraded(server)
  })
  // ---- blobs: worker.fetch over an in-memory bucket ------------------------
  const blobs = new Map() // "<room>/<key>" → bytes
  log.blobs = [] // { tag, method, path, status, size }
  const env = {
    ROOM: {
      idFromName: (name) => name,
      get: (name) => ({
        fetch: (request) => {
          const r = roomOf(name)
          const p = r.queue.then(() => r.room.fetch(request))
          r.queue = p.catch(() => {})
          return p
        },
      }),
    },
    BLOBS: {
      head: async (path) => (blobs.has(path) ? { size: blobs.get(path).length } : null),
      get: async (path) => (blobs.has(path) ? { body: blobs.get(path), size: blobs.get(path).length } : null),
      put: async (path, body) => { blobs.set(path, Buffer.from(body)) },
      delete: async (path) => { blobs.delete(path) },
    },
  }
  const httpOrigin = origin.replace(/^ws/, 'http')
  /** Serve the blob routes to a context. Register it AFTER any catch-all
   *  route: Playwright asks the newest route first. */
  const attachBlobs = (ctx, tag = '') => ctx.route((url) => url.origin === httpOrigin && url.pathname.startsWith('/b/'), async (route) => {
    const q = route.request()
    // a rig may hold a request here, to make something else happen meanwhile
    await world.beforeBlob?.({ tag, method: q.method(), path: new URL(q.url()).pathname })
    const body = q.postDataBuffer()
    const headers = { ...q.headers(), ...(body ? { 'content-length': String(body.length) } : {}) }
    const res = await worker.fetch({ url: q.url(), method: q.method(), body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } }, env)
    const out = res.body == null ? Buffer.alloc(0) : Buffer.from(res.body)
    log.blobs.push({ tag, method: q.method(), path: new URL(q.url()).pathname, status: res.status, size: (body ?? out).length })
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: out })
  })
  const world = { origin, rooms, log, blobs, attach, attachBlobs, beforeBlob: null, unreachable: null, open: () => log.sockets.filter((s) => s.open) }
  return world
}
