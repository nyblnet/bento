// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A proxy that writes down every request a browser makes and answers it here:
// nothing goes on to the network.
//
// Why a proxy and not Playwright's route(): full Chrome runs a sandboxed frame
// in a process of its own, and what such a frame loads while it is being drawn
// neither reaches route() nor is reported as a request. A rig that asks
// "did opening this message fetch anything?" there would always hear no. Every
// process uses the proxy.
//
//   const net = await startRecorder((q) => answer | undefined)
//   ENGINE.launch({ ...net.launch })
//   net.requests        every http(s) and WebSocket address asked for, in order
//   net.own             the browser's own, kept apart (OWN below) and never
//                       passed to the answer function
//   net.tunnels         every host:port a tunnel was opened to: a connection
//                       alone (preconnect) asks for no address, and still tells
//                       the host someone is there
//   await net.close()
//
// `q` is { url, method, headers, body }; `answer` is { status, type, body }, or
// { drop: true } to take the request and cut the connection.
// Without one the reply is an empty 404. It may be a promise: an answer held
// back until the rig has done something. `startRecorder(respond, { direct:
// ['127.0.0.1'] })` leaves those hosts to a server of the rig's own. https is answered with a certificate
// made for the run (openssl), which `launch` tells Chromium to accept; on
// another engine open the context with ignoreHTTPSErrors.
import { createServer } from 'node:http'
import { createServer as createTls } from 'node:https'
import { connect } from 'node:net'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Full Chrome asks this itself, once it has started: who is signed in to the
// browser. No page can be the cause. This one address and no other.
const OWN = /^https:\/\/accounts\.google\.com\/ListAccounts\?gpsia=1&source=ChromiumBrowser[A-Za-z]*&/

export async function startRecorder(respond = () => undefined, { direct = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bento-net-'))
  let key, cert
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=bento-rig',
      '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' })
    key = readFileSync(join(dir, 'k.pem')); cert = readFileSync(join(dir, 'c.pem'))
  } finally { rmSync(dir, { recursive: true, force: true }) }

  const requests = []
  const own = []
  const tunnels = []
  const sockets = new Set()
  const track = (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}) }
  const handler = (scheme) => (req, res) => {
    // through the proxy, plain http names the whole address
    const url = /^https?:/.test(req.url) ? req.url : `${scheme}://${req.headers.host}${req.url}`
    ;(OWN.test(url) ? own : requests).push(url)
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const a = OWN.test(url) ? undefined : await respond({ url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      if (a?.drop) { req.socket.destroy(); return }
      res.writeHead(a?.status ?? (a ? 200 : 404), { 'content-type': a?.type ?? 'text/plain', 'cache-control': 'no-store' })
      res.end(a?.body ?? '')
    })
  }
  const upgrade = (scheme) => (req, s) => { track(s); requests.push(`${scheme}://${req.headers.host}${req.url}`); s.destroy() }
  const inner = createTls({ key, cert }, handler('https'))
  const plain = createServer(handler('http'))
  inner.on('upgrade', upgrade('wss')); plain.on('upgrade', upgrade('ws'))
  inner.on('connection', track); plain.on('connection', track)
  const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)))
  const [tlsPort, port] = [await listen(inner), await listen(plain)]
  // Every tunnel ends here, whatever host it names. A first byte of 0x16 is a
  // TLS hello; anything else (ws: through a tunnel) is plain.
  plain.on('connect', (req, client, head) => {
    track(client)
    if (req.url !== 'accounts.google.com:443') tunnels.push(req.url)
    client.write('HTTP/1.1 200 Connection established\r\n\r\n')
    const start = (first) => {
      const up = connect(first[0] === 0x16 ? tlsPort : port, '127.0.0.1', () => { up.write(first); client.pipe(up); up.pipe(client) })
      track(up)
    }
    if (head.length) start(head); else client.once('data', (d) => { client.pause(); start(d) })
  })
  return {
    requests, own, tunnels,
    launch: { proxy: { server: `http://127.0.0.1:${port}`, ...(direct.length ? { bypass: direct.join(',') } : {}) } },
    chromiumArgs: ['--ignore-certificate-errors'],
    async close() { for (const s of sockets) s.destroy(); await Promise.all([inner, plain].map((s) => new Promise((r) => s.close(r)))) },
  }
}
