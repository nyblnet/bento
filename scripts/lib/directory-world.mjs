// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A whole directory in memory for the backup rigs: the real worker and every
// real object, the platform's storage, alarms and input gates, one clock that
// a rig moves (`w.now`), a mailbox and software passkeys. An object can STOP
// at any moment (`w.stop`): its memory is gone and whatever it was doing never
// stores another thing, as when the platform loses it.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import worker, { Backup, Ledger, ObIndex, Roster, RosterLog } from '../../server/directory/src/worker.js'
import { addressKey } from '../../server/directory/src/address.js'
import { CONSENT_RP } from '../../server/directory/src/consent.js'
import { STORES } from '../../server/directory/src/stores.js'
import { parseResetLink, parseSetupLink, parseVoidLink } from '../../server/directory/src/links.js'
import { mintLogKeys } from '../../server/directory/logkeys.mjs'
import { b64uDec, b64uEnc, buildConsent, consentTranscript, sha256b64u, signStatement } from '../../kernel/src/statements.ts'
import { buildAdel, buildRos, parseRos } from '../../kernel/src/roster.ts'
import { buildDeviceCert, buildWren } from '../../kernel/src/devices.ts'

const CLASSES = { Ledger, Roster, ObIndex, RosterLog, Backup }
const te = new TextEncoder()
const sha = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length } return o }
export const SIGNIN = 'https://signin.id.bento.page', HOME = 'https://home.bento.page'
const HOUR = 3_600_000

const realNow = Date.now.bind(Date)
let clock = null
Date.now = () => (clock ? clock.now : realNow())

const here = new AsyncLocalStorage()
/** The platform's own id of an object: nothing in it tells the name. */
const idOf = (binding, name) => createHash('sha256').update(`platform\n${binding}\n${name}`).digest('hex')
class Gate {
  busy = false; q = []
  async enter() { if (!this.busy) { this.busy = true; return } await new Promise((r) => this.q.push(r)) }
  leave() { const n = this.q.shift(); if (n) n(); else this.busy = false }
}
/** Outgoing I/O: the current object's gate is open meanwhile, unless it closed it. */
async function outgoing(f) {
  const c = here.getStore()
  if (!c) return f()
  // several at once from one handler: the gate opens with the first and is taken back after the last
  if (c.out++ === 0) c.gate.leave()
  try { return await here.run(undefined, f) } finally { if (--c.out === 0) await c.gate.enter() }
}

export async function directoryWorld({ now = Date.parse('2027-01-05T12:00:00Z'), vars = {}, keys = null, bucket = null } = {}) {
  const w = { now, mails: [], objects: {}, down: new Set() }
  clock = w
  const p256 = async () => { const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']); return { jwk: JSON.stringify(await crypto.subtle.exportKey('jwk', k.privateKey)), pub: b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))) } }
  w.keys = keys ?? { dir: await p256(), log: (await mintLogKeys('id.bento.test/roster-log/v1')).secrets }
  w.env = {
    DEV: '1', DIR_KID: 'dir-1', DIR_KEY_JWK: w.keys.dir.jwk, DIR_PUBKEYS: JSON.stringify([{ kid: 'dir-1', pub: w.keys.dir.pub }]), CHALLENGE_KEY: 'k'.repeat(48), INCIDENTS: '[]',
    MIN_COUNTERSIGN_AT: String(Date.parse('2026-01-01T00:00:00Z')), LOG_ORIGIN: 'id.bento.test/roster-log/v1', LOG_KEY_NAME: 'id.bento.test/roster-log/v1', LOG_WITNESSES: '[]', ...w.keys.log,
    MAILER: { send: (m) => outgoing(async () => { if (w.mailHook) await w.mailHook(m); if (w.mailDown) throw new Error('mailer down'); w.mails.push(m) }) },
    BACKUP: 'off', ...vars,
    ...(bucket ? { BACKUP_FETCH: (u, i) => outgoing(() => bucket.fetch(u, i)) } : {}),
  }
  for (const [binding, cls] of Object.entries(STORES)) w.env[binding] = namespace(binding, CLASSES[cls])

  function namespace(binding, Klass) {
    const objs = (w.objects[binding] = new Map())
    const make = (rec) => {
      const life = rec.life
      const alive = () => { if (rec.life !== life) throw new Error('this object was stopped (rig)') }
      const st = rec.store
      const list = async (o = {}) => { alive(); rec.reads++; return new Map([...st].filter(([k]) => (!o.prefix || k.startsWith(o.prefix)) && (!o.startAfter || k > o.startAfter)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, o.limit ?? Infinity).map(([k, v]) => [k, structuredClone(v)])) }
      return new Klass({
        id: { jurisdiction: 'eu', toString: () => idOf(rec.binding, rec.name) },
        blockConcurrencyWhile: (f) => here.run(undefined, f),
        storage: {
          list, get: async (k) => { alive(); rec.reads++; return structuredClone(st.get(k)) }, put: async (k, v) => { alive(); st.set(k, structuredClone(v)) },
          delete: async (k) => { alive(); for (const x of [].concat(k)) st.delete(x) },
          getAlarm: async () => { alive(); return rec.alarm }, setAlarm: async (t) => { alive(); rec.alarm = t }, deleteAlarm: async () => { alive(); rec.alarm = null },
        },
      }, w.env)
    }
    const run = async (rec, f) => { const g = rec.gate; await g.enter(); try { return await here.run({ gate: g, out: 0 }, () => f(rec.obj)) } finally { g.leave() } }
    return {
      jurisdiction() { return this }, idFromName: (n) => n, idFromString: (x) => { const n = [...objs.keys()].find((k) => idOf(binding, k) === x); if (n === undefined) throw new Error('no such id (rig)'); return n },
      get(name) {
        if (!objs.has(name)) { const rec = { name, binding, store: new Map(), alarm: null, gate: new Gate(), life: 0, reads: 0 }; rec.obj = make(rec); rec.make = () => make(rec); objs.set(name, rec) }
        const rec = objs.get(name)
        rec.fire = async () => { rec.alarm = null; await run(rec, (o) => o.alarm()) }
        return { fetch: (u, i) => outgoing(async () => { if (w.down.has(binding)) throw new TypeError(`${binding} is down (rig)`); return run(rec, (o) => o.fetch(new Request(u, i))) }) }
      },
    }
  }
  /** The platform loses the object: its memory goes, and what it was doing stores nothing more. */
  w.stop = (binding, name) => { const rec = w.objects[binding].get(name); rec.life++; rec.gate = new Gate(); rec.obj = rec.make() }
  /** The whole directory is lost in this instant. */
  w.stopAll = () => { for (const [binding, m] of Object.entries(w.objects)) for (const name of m.keys()) w.stop(binding, name) }
  /** Every alarm that is due by now, and what those set for now, in time order. */
  w.alarms = async () => {
    for (let i = 0; i < 500; i++) {
      const due = Object.values(w.objects).flatMap((m) => [...m.values()]).filter((r) => r.alarm !== null && r.alarm <= w.now).sort((a, b) => a.alarm - b.alarm)[0]
      if (!due) return
      await due.fire()
    }
    throw new Error(`alarms without an end (rig): ${Object.values(w.objects).flatMap((m) => [...m.values()]).filter((r) => r.alarm !== null && r.alarm <= w.now).map((r) => `${r.binding} ${r.name.slice(0, 8)} ${r.alarm - w.now}`)}`)
  }
  /** Move the clock by `ms`, firing alarms at their times. */
  w.pass = async (ms) => {
    const end = w.now + Math.round(ms)
    for (;;) {
      const next = Math.min(...Object.values(w.objects).flatMap((m) => [...m.values()]).map((r) => r.alarm ?? Infinity))
      if (next > end) break
      w.now = Math.max(w.now, next)
      await w.alarms()
    }
    w.now = end
  }
  w.key = addressKey
  /** Go on with this world after another one was made: the clock is one, and never goes back. */
  w.use = () => { w.now = Math.max(w.now, clock.now); clock = w }
  /** The platform's id of an account's object: what the owed list holds. */
  w.id = async (address) => idOf('ROSTER', await addressKey(address))
  w.store = async (address) => { w.env.ROSTER.get(await addressKey(address)); return w.objects.ROSTER.get(await addressKey(address)).store }
  w.logStore = () => w.objects.ROSTER_LOG.get('log')?.store
  w.leaves = () => [...(w.logStore() ?? [])].filter(([k]) => k.startsWith('leaf:')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v)
  w.owed = () => [...(w.objects.BACKUPS.get('backup')?.store.keys() ?? [])].filter((k) => k.startsWith('o:')).map((k) => k.slice(2))

  let ip = 0
  w.api = async (method, path, body, origin = SIGNIN) => {
    const r = await worker.fetch(new Request('https://id.bento.page' + path, { method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), headers: { 'cf-connecting-ip': `10.${++ip >> 16 & 255}.${ip >> 8 & 255}.${ip & 255}`, ...(origin ? { origin } : {}) } }), w.env)
    const text = await r.text()
    let j = {}
    try { j = JSON.parse(text) } catch { /* not JSON */ }
    return { status: r.status, j, text }
  }
  /** A request as it is, from outside a browser. */
  w.raw = (u, i) => worker.fetch(new Request(u, i), w.env)
  const lastTo = (address) => w.mails.filter((m) => m.to === address).at(-1)
  const links = (m, parse) => (m?.body.match(/https?:\/\/\S+/g) ?? []).map((u) => parse(u)).filter(Boolean)
  w.voidLink = (address) => w.mails.filter((m) => m.to === address).map((m) => links(m, parseVoidLink)[0]).filter(Boolean).at(-1)
  w.head = async (address) => { const r = await w.api('GET', `/v1/roster?e=${encodeURIComponent(address)}`); return { ...r, head: r.j.ros ? (await parseRos(r.j.ros)).value : null } }
  const challenge = async (email, path = '/v1/roster/challenge') => (await w.api('POST', path, { email })).j.challenge

  w.setup = async (email, a) => {
    const n = w.mails.length
    await w.api('POST', '/v1/roster/setup/start', { email })
    const token = links(w.mails.slice(n).find((m) => m.to === email), parseSetupLink)[0]?.token
    const ch = await challenge(email)
    w.lastSetup = { email, token }
    return w.api('POST', '/v1/roster/setup', { email, token, dirNonce: ch, reg: await a.register(b64uDec(ch)) })
  }
  w.change = async (email, signer, { add, remove, rq }) => {
    const h = await w.head(email), ch = await challenge(email)
    const members = add ? [...h.head.members, { kind: add instanceof AppKey ? 'ck' : 'pk', pub: add.pub, quarantined: false }] : h.head.members.filter((m) => m.pub !== remove)
    const ros = buildRos({ address: email, seq: h.head.seq + 1, prev: await sha256b64u(h.j.ros), members, dirNonce: ch, created: w.now })
    const by = signer instanceof AppKey ? { signer: signer.pub, ...await signer.consent(ros, ch, w.now) } : { credId: signer.cid, assertion: await signer.assert(ros) }
    const joins = add instanceof AppKey ? { newKey: await add.consent(ros, ch, w.now) } : { reg: add && await add.register(b64uDec(ch)) }
    return w.api('POST', '/v1/roster/request', { email, ros, ...by, ...joins, rq })
  }
  w.reset = async (email, a) => {
    const n = w.mails.length
    await w.api('POST', '/v1/roster/reset/start', { email })
    const token = links(w.mails.slice(n).find((m) => m.to === email), parseResetLink)[0]?.token ?? w.resetToken // one still unused is not mailed again
    w.resetToken = token
    const ch = await challenge(email)
    return w.api('POST', '/v1/roster/reset', { email, token, dirNonce: ch, reg: await a.register(b64uDec(ch)) })
  }
  w.remove = async (email, signer) => {
    const h = await w.head(email), ch = await challenge(email, '/v1/roster/delete/challenge')
    const text = buildAdel({ address: email, headHash: await sha256b64u(h.j.ros), dirNonce: ch, at: w.now })
    return w.api('POST', '/v1/roster/delete', { email, text, credId: signer.cid, assertion: await signer.assert(text) })
  }
  w.void = (email, choice, l = w.voidLink(email)) => w.api('POST', '/v1/void', { email, token: l?.token, choice })
  w.signin = async (email, a) => {
    const nonce = (await w.api('POST', '/v1/web/signin/challenge', {})).j.nonce
    return w.api('POST', '/v1/web/signin', { nonce, assertion: { id: a.cid, userHandle: b64uEnc(cat(Uint8Array.from(Buffer.from(await addressKey(email), 'hex')), new Uint8Array(16))), ...await a.assert(b64uDec(nonce)) } })
  }
  /** A browser signs in to bento/home with a passkey; then `proof()` is what it would show others, from a check-in. */
  w.browser = async (email, a) => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), kx = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const raw = async (k) => b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))), pub = await raw(kp)
    const c = (await w.api('POST', '/v1/web/challenge', { address: email })).j
    const cert = buildDeviceCert({ kind: 'wdev', devicePub: pub, consentPub: null, kx: await raw(kx), address: email, rosHash: c.rosHash, label: 'rig', via: 'passkey', ceremonyAt: c.at, dirNonce: c.nonce })
    const enrolled = await w.api('POST', '/v1/web/enrol', { text: cert, rq: HOME, assertion: { id: a.cid, userHandle: null, ...await a.assert(cert) } })
    const checkin = async (on = w) => { // `on`: another directory, after a restore
      const wren = buildWren({ devicePub: pub, address: email, challenge: (await on.api('POST', '/v1/home/challenge', { address: email }, HOME)).j.nonce })
      return on.api('POST', '/v1/home/checkin', { wren, sig: await signStatement(kp.privateKey, wren) }, HOME)
    }
    return { pub, enrolled, checkin, proof: async () => { const r = await checkin(); return r.status === 200 ? { pub, proof: { chain: r.j.roster, device: { cert, signer: r.j.signer, assertion: r.j.assertion, watt: r.j.watt, wattSig: r.j.wattSig } } } : null } }
  }
  w.lastTo = lastTo
  w.HOUR = HOUR
  return w
}

/** An app's key: on an account for 72 hours, what it asks for takes effect at once. */
export class AppKey {
  static async make() {
    const a = new AppKey()
    a.kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    a.pub = b64uEnc(new Uint8Array(await crypto.subtle.exportKey('raw', a.kp.publicKey)))
    return a
  }
  async consent(text, nonce, now) {
    const cns = buildConsent({ rp: CONSENT_RP, purpose: 'roster', docId: null, transcript: await consentTranscript('dir', nonce, text), exp: now + 120_000 })
    return { cns, sig: await signStatement(this.kp.privateKey, cns) }
  }
}

/** A software passkey. */
export class Passkey {
  static async make() {
    const a = new Passkey()
    a.kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    a.raw = new Uint8Array(await crypto.subtle.exportKey('raw', a.kp.publicKey)); a.pub = b64uEnc(a.raw)
    a.credId = crypto.getRandomValues(new Uint8Array(32)); a.cid = b64uEnc(a.credId); a.count = 0
    return a
  }
  async register(challenge) {
    const cose = cat(Uint8Array.of(0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 0x20), this.raw.slice(1, 33), Uint8Array.of(0x22, 0x58, 0x20), this.raw.slice(33))
    const ad = cat(await sha(te.encode('id.bento.page')), Uint8Array.of(0x45, 0, 0, 0, this.count), new Uint8Array(16), Uint8Array.of(0, 32), this.credId, cose)
    return { clientDataJSON: b64uEnc(te.encode(JSON.stringify({ type: 'webauthn.create', challenge: b64uEnc(challenge), origin: SIGNIN, crossOrigin: false }))), authenticatorData: b64uEnc(ad) }
  }
  /** Over a statement's text (its hash is the challenge), or over raw challenge bytes. */
  async assert(what) {
    const c = ++this.count, challenge = typeof what === 'string' ? await sha(te.encode(what)) : what
    const ad = cat(await sha(te.encode('id.bento.page')), Uint8Array.of(0x05, 0, 0, c >> 8 & 255, c & 255))
    const cdj = te.encode(JSON.stringify({ type: 'webauthn.get', challenge: b64uEnc(challenge), origin: SIGNIN, crossOrigin: false }))
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.kp.privateKey, cat(ad, await sha(cdj))))
    const int = (b) => { let i = 0; while (i < b.length - 1 && !b[i]) i++; let v = b.slice(i); if (v[0] & 0x80) v = cat(Uint8Array.of(0), v); return cat(Uint8Array.of(2, v.length), v) }
    const der = cat(int(sig.slice(0, 32)), int(sig.slice(32)))
    return { authenticatorData: b64uEnc(ad), clientDataJSON: b64uEnc(cdj), signature: b64uEnc(cat(Uint8Array.of(0x30, der.length), der)) }
  }
}
