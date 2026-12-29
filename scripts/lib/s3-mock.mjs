// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A bucket with versions, for the directory's backup rigs: the common S3
// interface as far as server/directory uses it, with a write key that may only
// PUT and a reading key that may only read. It checks every request's
// signature against its own keys. `fault(request)` makes it fail as a provider
// can. In a rig it is a fetch (`bucket.fetch`); `listen()` serves it on 127.0.0.1.
import http from 'node:http'
import { createHash, createHmac } from 'node:crypto'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const mac = (k, s) => createHmac('sha256', k).update(s).digest()
const xml = (status, body) => new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, { status, headers: { 'content-type': 'application/xml' } })
const err = (status, code) => xml(status, `<Error><Code>${code}</Code></Error>`)

export function s3Mock({ bucket = 'test-bucket', region = 'eu-test-1', lifecycleDays = 30, page = 1000 } = {}) {
  const b = {
    bucket, region, now: () => Date.now(),
    write: { keyId: 'WRITEKEY00000001', secret: 'write-secret-for-tests-only-0001', may: ['PUT'] },
    read: { keyId: 'READKEY000000001', secret: 'read-secret-for-tests-only-00001', may: ['GET'] },
    /** key → versions, oldest first: { id, at, bytes } */
    objects: new Map(), requests: [], fault: null, seq: 0,
    store(key, bytes, at = b.now()) {
      const list = b.objects.get(key) ?? []
      list.push({ id: `ver-${String(++b.seq).padStart(6, '0')}`, at, bytes: new Uint8Array(bytes) })
      b.objects.set(key, list)
    },
    /** The provider's lifecycle rule: a REPLACED version goes `lifecycleDays` after it was replaced. */
    expire(now = b.now()) {
      for (const [k, list] of b.objects) b.objects.set(k, list.filter((v, i) => i === list.length - 1 || now - list[i + 1].at < lifecycleDays * 86_400_000))
    },
    async fetch(url, init = {}) {
      const u = new URL(url), method = init.method ?? 'GET', body = init.body ? new Uint8Array(init.body) : new Uint8Array(0)
      const h = new Headers(init.headers)
      const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(h.get('authorization') ?? '')
      const who = m && [b.write, b.read].find((k) => k.keyId === m[1])
      if (!who) return err(403, 'InvalidAccessKeyId')
      const date = h.get('x-amz-date'), named = m[4].split(';')
      const canonical = [method, u.pathname, u.search.slice(1), ...named.map((n) => `${n}:${n === 'host' ? u.host : h.get(n)}`), '', m[4], h.get('x-amz-content-sha256')].join('\n')
      const key = ['aws4_request'].reduce(mac, mac(mac(mac(`AWS4${who.secret}`, m[2]), m[3]), 's3'))
      if (m[3] !== region || !date.startsWith(m[2]) || mac(key, ['AWS4-HMAC-SHA256', date, `${m[2]}/${m[3]}/s3/aws4_request`, sha(canonical)].join('\n')).toString('hex') !== m[5]) return err(403, 'SignatureDoesNotMatch')
      if (h.get('x-amz-content-sha256') !== sha(body)) return err(400, 'XAmzContentSHA256Mismatch')
      const [, bk, ...rest] = u.pathname.split('/'), path = rest.join('/')
      const req = { method, path, body, who: who === b.write ? 'write' : 'read' }
      b.requests.push(req)
      const f = b.fault && (await b.fault(req, init))
      if (f) return f
      if (bk !== bucket) return err(404, 'NoSuchBucket')
      if (!who.may.includes(method)) return err(403, 'AccessDenied')
      if (method === 'PUT') { b.store(path, body); return new Response(null, { status: 200 }) }
      if (method === 'DELETE') { b.objects.delete(path); return new Response(null, { status: 204 }) }
      if (path) {
        const list = b.objects.get(path) ?? [], id = u.searchParams.get('versionId')
        const v = id ? list.find((x) => x.id === id) : list.at(-1)
        return v ? new Response(v.bytes) : err(404, 'NoSuchKey')
      }
      if (u.searchParams.has('lifecycle')) return lifecycleDays ? xml(200, `<LifecycleConfiguration><Rule><Status>Enabled</Status><Filter/><NoncurrentVersionExpiration><NoncurrentDays>${lifecycleDays}</NoncurrentDays></NoncurrentVersionExpiration></Rule></LifecycleConfiguration>`) : err(404, 'NoSuchLifecycleConfiguration')
      if (u.searchParams.has('versions')) {
        const all = [...b.objects].filter(([k]) => k.startsWith(u.searchParams.get('prefix') ?? '')).sort(([a], [c]) => (a < c ? -1 : 1))
          .flatMap(([k, list]) => [...list].reverse().map((v, i) => ({ k, v, latest: i === 0 })))
        const mk = u.searchParams.get('key-marker'), mv = u.searchParams.get('version-id-marker')
        const from = mk ? all.findIndex((x) => x.k === mk && x.v.id === mv) + 1 : 0, some = all.slice(from, from + page), last = some.at(-1), more = from + page < all.length
        return xml(200, `<ListVersionsResult><IsTruncated>${more}</IsTruncated>${more ? `<NextKeyMarker>${last.k}</NextKeyMarker><NextVersionIdMarker>${last.v.id}</NextVersionIdMarker>` : ''}` +
          some.map(({ k, v, latest }) => `<Version><Key>${k}</Key><VersionId>${v.id}</VersionId><IsLatest>${latest}</IsLatest><LastModified>${new Date(v.at).toISOString()}</LastModified><Size>${v.bytes.length}</Size></Version>`).join('') + '</ListVersionsResult>')
      }
      return err(400, 'InvalidRequest')
    },
    async listen(port = 0) {
      const srv = http.createServer(async (q, s) => {
        const parts = []; for await (const c of q) parts.push(c)
        const r = await b.fetch(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers, body: parts.length ? Buffer.concat(parts) : undefined }).catch(() => null)
        if (!r) return s.destroy()
        s.writeHead(r.status, Object.fromEntries(r.headers)); s.end(Buffer.from(await r.arrayBuffer()))
      })
      await new Promise((r) => srv.listen(port, '127.0.0.1', r))
      return { url: `http://127.0.0.1:${srv.address().port}`, close: () => { srv.closeAllConnections(); return new Promise((r) => srv.close(r)) } }
    },
  }
  return b
}
