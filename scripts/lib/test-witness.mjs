// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A LOCAL TEST WITNESS for the roster log rigs: C2SP tlog-witness
// add-checkpoint, in process, with a test Ed25519 key it mints itself.
//
//   const w = await testWitness({ origin, logVkey })
//   w.vkey                       // the witness's verifier key (type 0x04)
//   await w.fetch(url, init)     // a fetch-shaped handler for POST <url>/add-checkpoint
//   w.size, w.down = true, w.restore(size)   // its state, an outage, a restored backup
//
// It is written apart from server/directory/src/rosterlog.js on purpose (its
// own base64, note parsing, key IDs and RFC 9162 consistency check), so a
// mistake in the log's encoding cannot pass by agreeing with itself.
// Everything it refuses, it refuses with the status the C2SP text names: 404
// unknown origin, 403 no valid log signature, 400 old size above the
// checkpoint, 409 (text/x.tlog.size) old size not its own, 422 a proof that
// does not verify or a root that differs at the same size.

import { webcrypto as wc } from 'node:crypto'
const subtle = wc.subtle
const te = new TextEncoder()

const b64e = (b) => Buffer.from(b).toString('base64')
const b64dec = (s) => { const b = Buffer.from(s, 'base64'); return b64e(b) === s ? new Uint8Array(b) : null }
const sha = async (...parts) => new Uint8Array(await subtle.digest('SHA-256', Buffer.concat(parts.map((p) => Buffer.from(p)))))
const hashChildren = (l, r) => sha([1], l, r)
const hexOf = (b) => Buffer.from(b).toString('hex')

/** RFC 9162 2.1.4.2: verify a consistency proof from (first, firstHash) to (second, secondHash). */
export async function verifyConsistency(first, second, firstHash, secondHash, proof) {
  if (first === second) return proof.length === 0 && hexOf(firstHash) === hexOf(secondHash)
  if (first === 0) return proof.length === 0
  if (first > second || proof.length === 0) return false
  let path = proof
  if ((first & (first - 1)) === 0) path = [firstHash, ...proof]
  let fn = first - 1, sn = second - 1
  while (fn & 1) { fn >>= 1; sn >>= 1 }
  let fr = path[0], sr = path[0]
  for (const c of path.slice(1)) {
    if (sn === 0) return false
    if ((fn & 1) || fn === sn) {
      fr = await hashChildren(c, fr); sr = await hashChildren(c, sr)
      while (!(fn & 1) && fn !== 0) { fn >>= 1; sn >>= 1 }
    } else sr = await hashChildren(sr, c)
    fn >>= 1; sn >>= 1
  }
  return hexOf(fr) === hexOf(firstHash) && hexOf(sr) === hexOf(secondHash) && sn === 0
}

async function keyId(name, type, pub) { return (await sha(te.encode(name), [0x0a, type], pub)).subarray(0, 4) }

/** Split a signed note into {text, sigs:[{name, raw}]}, or null. */
export function splitNote(note) {
  const at = note.lastIndexOf('\n\n')
  if (at < 0 || !note.endsWith('\n')) return null
  const text = note.slice(0, at + 1), sigs = []
  for (const line of note.slice(at + 2, -1).split('\n')) {
    const m = /^— (\S+) (\S+)$/.exec(line)
    const raw = m ? b64dec(m[2]) : null
    if (!raw) return null
    sigs.push({ name: m[1], raw })
  }
  return sigs.length ? { text, sigs } : null
}

export async function testWitness({ name = 'witness.test/w1', origin, logVkey }) {
  const kp = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey))
  const myId = await keyId(name, 0x04, pub)
  const vkey = `${name}+${hexOf(myId)}+${b64e(Buffer.concat([Buffer.from([0x04]), pub]))}`
  const [, lname, lid, lkey] = /^([^+]+)\+([0-9a-f]{8})\+(.+)$/.exec(logVkey)
  const lraw = b64dec(lkey)
  const logPub = await subtle.importKey('raw', lraw.subarray(1), { name: 'Ed25519' }, false, ['verify'])
  const state = { size: 0, root: await sha(new Uint8Array(0)) }
  const w = {
    name, vkey, pub, down: false, skewSecs: 0, calls: 0, cosigned: [],
    get size() { return state.size },
    /** a witness restored from an older backup: it forgets everything after `size` (root given) */
    restore(size, root) { state.size = size; state.root = root },
    async handle(body) {
      const lines = body.split('\n')
      const m = /^old (0|[1-9][0-9]*)$/.exec(lines[0] ?? '')
      if (!m) return [400, 'bad old line']
      const old = Number(m[1]), proof = []
      let i = 1
      for (; i < lines.length && lines[i] !== ''; i++) { const h = b64dec(lines[i]); if (!h || h.length !== 32) return [400, 'bad proof line']; proof.push(h) }
      if (proof.length > 63) return [400, 'too many proof lines']
      const note = splitNote(lines.slice(i + 1).join('\n'))
      if (!note) return [400, 'not a note']
      const cp = /^([^\n]+)\n(0|[1-9][0-9]*)\n([A-Za-z0-9+/=]+)\n$/.exec(note.text)
      if (!cp) return [400, 'not a checkpoint']
      if (cp[1] !== origin) return [404, 'unknown origin']
      let good = false
      for (const s of note.sigs) {
        if (s.name !== lname || hexOf(s.raw.subarray(0, 4)) !== lid) continue
        if (!(await subtle.verify({ name: 'Ed25519' }, logPub, s.raw.subarray(4), te.encode(note.text)))) return [403, 'bad log signature']
        good = true
      }
      if (!good) return [403, 'no log signature']
      const size = Number(cp[2]), root = b64dec(cp[3])
      if (!root || root.length !== 32) return [400, 'bad root']
      if (old > size) return [400, 'old above size']
      if (old !== state.size) return [409, `${state.size}\n`]
      if (old === 0 && proof.length) return [422, 'proof from zero']
      if (old === size && hexOf(root) !== hexOf(state.root)) return [422, 'root differs']
      if (old !== 0 && old !== size && !(await verifyConsistency(old, size, state.root, root, proof))) return [422, 'inconsistent']
      state.size = size; state.root = root
      const secs = Math.floor(Date.now() / 1000) + w.skewSecs
      const ts = Buffer.alloc(8); ts.writeBigUInt64BE(BigInt(secs))
      const sig = new Uint8Array(await subtle.sign({ name: 'Ed25519' }, kp.privateKey, te.encode(`cosignature/v1\ntime ${secs}\n${note.text}`)))
      const line = `— ${name} ${b64e(Buffer.concat([myId, ts, sig]))}\n`
      w.cosigned.push({ size, secs })
      return [200, line]
    },
    /** fetch-shaped: POST <anything>/add-checkpoint */
    async fetch(url, init = {}) {
      w.calls++
      if (w.down) throw new TypeError('fetch failed (test witness down)')
      if (!String(url).endsWith('/add-checkpoint') || init.method !== 'POST') return new Response('not found', { status: 404 })
      const [status, text] = await w.handle(String(init.body))
      return new Response(text, { status, headers: { 'content-type': status === 409 ? 'text/x.tlog.size' : 'text/plain; charset=utf-8' } })
    },
  }
  return w
}
