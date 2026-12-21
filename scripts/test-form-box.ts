#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form collection-box rig.  node scripts/test-form-box.ts
//
// The client of a form's online collection box (form/src/box.ts) and the
// outbox beside it (form/src/outbox.ts), against an in-process MOCK of the
// relay route (scripts/lib/mock-mailbox.mjs). THE RELAY HAS NO SUCH ROUTE YET
// and the app does not import either module: this rig is what says the client
// is right before a server exists. No sockets, no ports, no browser.
//
// What this pins:
//
//   1. THE WHOLE LOOP. An owner mints a box and configures it, a respondent
//      seals and posts, the owner polls and opens exactly what was sealed;
//      purge; paging past one page.
//   2. EVERY REFUSAL THE WIRE NAMES, each beside its POSITIVE CONTROL: the
//      same request is shown succeeding before the one thing is changed, so a
//      refusal cannot be a row that never reached the check it is named for.
//   3. A HOSTILE RELAY GETS A REFUSAL AND NOTHING ELSE. Wrong shapes, huge or
//      endless bodies, numbers that are not counts, `next` going backwards,
//      "more" forever: poll, post, configure and drain never throw, never
//      loop, and never hand back something that is not an envelope.
//   4. THE OUTBOX HOLDS CIPHERTEXT ONLY, is bounded, and lets a response go
//      only when its fate is known.
//   5. A STAMP IS FOR ONE BODY AT ONE ADDRESS.

import { createHash } from 'node:crypto'
import type { Envelope, SealedPayload } from '../form/src/contract.ts'
import { mintCollectKey, seal, open, fromB64u, toB64u } from '../form/src/seal.ts'
import * as box from '../form/src/box.ts'
import { setOffline } from '../kernel/src/net.ts'
import { openOutbox, flush, outboxKey, MAX_QUEUED, MAX_BYTES } from '../form/src/outbox.ts'
import { createMockMailbox } from './lib/mock-mailbox.mjs'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string) => console.log(`\n=== ${s} ===`)
const J = (v: unknown) => JSON.stringify(v)
/** Resolves to what the call resolved to, or the string 'THREW'. */
const calm = async <T>(fn: () => Promise<T>): Promise<T | 'THREW'> => { try { return await fn() } catch { return 'THREW' } }
const enc = (s: string) => new TextEncoder().encode(s)
const why = (r: unknown): string => (r && typeof r === 'object' && 'ok' in r ? ((r as { ok: boolean; why?: string }).ok ? 'ok' : String((r as { why?: string }).why)) : String(r))

// ---- the rig's own arithmetic, from node's hash: nothing below trusts the
// client's SHA-256 or its stamp check to judge the client
const nodeSha = (b: Uint8Array | string) => new Uint8Array(createHash('sha256').update(b).digest())
const zeros = (d: Uint8Array): number => { let n = 0; for (const x of d) { if (x === 0) { n += 8; continue } return n + Math.clz32(x) - 24 } return n }
/** How many zero bits `nonce` earns for this body at this address. */
const bitsOf = (addr: string, body: string, nonce: string) => zeros(nodeSha(`mstamp.${addr}.${toB64u(nodeSha(enc(body)))}.${nonce}`))
const nonceOf = (stampHeader: string) => stampHeader.split('.')[2]

const R = 'https://relay.invalid'
const MARKER = 'PLAINTEXT-MARKER-ANSWER'
const DOC = 'doc-box-rig'
let clock = 1_800_000_000_000
const mock = createMockMailbox({ now: () => clock })

// box.ts reaches the relay only through the kernel's netFetch, which calls the
// global fetch. The stub routes each request by origin to the fake relay that
// origin was given, so one rig can run many relays side by side.
type FakeFetch = (input: RequestInfo | URL, init?: RequestInit) => unknown
const relays = new Map<string, FakeFetch>([[R, mock.fetch as FakeFetch]])
let fetches = 0
;(globalThis as { fetch: unknown }).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  fetches++
  const f = relays.get(new URL(String(input)).origin)
  if (!f) throw new TypeError(`no fake relay at ${String(input)}`)
  return f(input, init)
}
let relayN = 0
/** A Net whose requests reach `f`, at an origin of its own. */
const fakeAt = (f: FakeFetch, timeoutMs?: number): box.Net => {
  const relay = `https://r${++relayN}.relay.invalid`
  relays.set(relay, f)
  return timeoutMs === undefined ? { relay } : { relay, timeoutMs }
}
const net: box.Net = { relay: R }

const collect = await mintCollectKey()
let rid = 0
const payload = (text: string): SealedPayload => ({ rid: `r${++rid}`, at: clock, rev: 'rev-A', answers: { q1: text, q2: 4 } })
const sealed = (text = 'Ada') => seal(payload(text), { docId: DOC, pub: collect.pub })

/** A new configured box. Each refusal group gets its own, so one group's
 *  closed or full box cannot be why another group's row refuses. */
async function mkBox(c: Partial<box.BoxConfig> = {}) {
  const key = await box.mintBoxKey()
  const addr = (await box.boxAddress(key.pub))!
  const cfg = box.buildConfig({ at: clock, bits: 8, cap: 1000, ...c })!
  const made = await box.configure(net, key, cfg)
  if (!made.ok) throw new Error(`rig: could not configure a box (${made.why})`)
  return { key, addr, cfg }
}

// ---- raw requests, for the rows that send what the client never would
const rawAppend = async (addr: string, body: string, stampHeader?: string | null): Promise<number> =>
  (await mock.fetch(`${R}/m/${addr}`, { method: 'POST', body, headers: stampHeader == null ? {} : { 'x-bento-stamp': stampHeader } })).status
const stampFor = async (addr: string, body: string, bits: number) => (await box.stamp(addr, enc(body), bits))!
const rawCtl = async (addr: string, body: unknown): Promise<number> =>
  (await mock.fetch(`${R}/m/${addr}/ctl`, { method: 'POST', body: J(body) })).status
const challenge = async (addr: string): Promise<string> =>
  ((await (await mock.fetch(`${R}/m/${addr}/challenge`)).json()) as { nonce: string }).nonce
const rawPoll = async (addr: string, nonce: string, since: number, sig: string): Promise<number> =>
  (await mock.fetch(`${R}/m/${addr}?since=${since}&nonce=${nonce}&sig=${sig}`)).status
const pollSig = async (priv: string, addr: string, nonce: string, since: number) => (await box.sign(priv, `mpoll.${addr}.${nonce}.${since}`))!

// ═════════════════════════════════════════════════════════════════ keys

H('the box key and its address')
const owner = await box.mintBoxKey()
const ADDR = (await box.boxAddress(owner.pub))!
{
  ok(/^[A-Za-z0-9_-]{87}$/.test(owner.pub) && fromB64u(owner.pub)![0] === 4, 'pub is a raw P-256 point: 65 bytes, base64url')
  ok(/^[A-Za-z0-9_-]+$/.test(owner.priv) && owner.priv.length > 150, 'priv is PKCS#8, base64url')
  ok(/^f[A-Za-z0-9_-]{43}$/.test(ADDR), 'an address is "f" and 43 base64url characters')
  ok(ADDR === 'f' + toB64u(nodeSha(fromB64u(owner.pub)!)), 'the address is "f" + base64url(SHA-256(raw public point)), by node\'s hash')
  const other = await box.mintBoxKey()
  ok(other.pub !== owner.pub && (await box.boxAddress(other.pub)) !== ADDR, 'two mints give two keys and two addresses')
  ok(await box.boxAddress('') === null && await box.boxAddress('AAAA') === null && await box.boxAddress(collect.pub.slice(1) + 'A') === null,
    'what is not a raw point has no address')
  const sig = fromB64u((await box.sign(owner.priv, 'x'))!)!
  ok(sig.length === 64, 'a signature is raw r‖s, 64 bytes')
  ok(await box.sign('not-a-key', 'x') === null && await box.sign('', 'x') === null, 'signing with what is not a key gives null, not a throw')
}

H('SHA-256 in plain code is the platform\'s')
{
  // every length around the padding boundaries of one and two blocks
  const lens = [0, 1, 54, 55, 56, 57, 63, 64, 65, 118, 119, 120, 127, 128, 1000, 70_000]
  let same = true
  for (const n of lens) {
    const m = new Uint8Array(n)
    for (let i = 0; i < n; i++) m[i] = (i * 131 + n) & 0xff
    if (toB64u(box.sha256(m)) !== toB64u(nodeSha(m))) { same = false; console.log(`        differs at length ${n}`) }
  }
  ok(same, `box.sha256 equals node's SHA-256 at ${lens.length} lengths, the padding edges among them`)
  ok(toB64u(box.sha256(enc('abc'))) === 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0', 'and the published digest of "abc"')
}

// ═════════════════════════════════════════════════════════════════ the loop

H('the whole loop: configure, post, poll, open, purge')
{
  ok(why(await box.info(net, ADDR)) === 'no-box', 'before it is configured, the box does not exist: info says no-box')
  ok(why(await box.post(net, ADDR, await sealed())) === 'no-box', 'and a post says no-box')
  ok(why(await box.poll(net, owner, 0)) === 'no-box', 'and a poll says no-box')

  const cfg = box.buildConfig({ at: clock, bits: 8, cap: 1000 })!
  ok(J(cfg) === J({ at: clock, bits: 8, cap: 1000, closed: false, closesAt: 0, itemMax: 65536 }), 'buildConfig fills a whole config')
  ok((await box.configure(net, owner, cfg)).ok, 'the owner configures the box (its first config creates it)')
  ok(J(mock.config(ADDR)) === J(cfg), 'and the relay holds exactly that config')

  const i = await box.info(net, ADDR)
  ok(i.ok && J(i.info) === J({ bits: 8, closed: false, closesAt: 0, itemMax: 65536 }), 'info tells a poster the difficulty and that the box is open')
  const rawInfo = await (await mock.fetch(`${R}/m/${ADDR}/info`)).json() as object
  ok(J(Object.keys(rawInfo).sort()) === J(['bits', 'closed', 'closesAt', 'itemMax']), 'info carries those four fields and nothing else (never a count)')

  const p1 = payload(MARKER), p2 = payload('second')
  const e1 = await seal(p1, { docId: DOC, pub: collect.pub })
  const e2 = await seal(p2, { docId: DOC, pub: collect.pub })
  const r1 = await box.post(net, ADDR, e1)
  ok(r1.ok && r1.n === 1, 'a respondent posts a sealed response: accepted as number 1')
  const held = mock.items(ADDR)
  ok(mock.count(ADDR) === 1 && held[0].body === J(e1), 'the relay holds the envelope\'s JSON, byte for byte')
  ok(!J(held).includes(MARKER) && !mock.log.join('\n').includes(MARKER), 'and the answer is nowhere in what the relay holds or was asked')
  const r2 = await box.post(net, ADDR, e2)
  ok(r2.ok && r2.n === 2, 'a second response is number 2')

  const got = await box.poll(net, owner, 0)
  ok(got.ok && got.items.length === 2 && got.junk === 0 && got.next === 2 && got.more === false, 'the owner polls from 0: two envelopes, next 2, no more')
  if (got.ok) {
    const mine = { docId: DOC, priv: collect.priv }
    ok(J(await open(got.items[0], mine)) === J(p1) && J(await open(got.items[1], mine)) === J(p2), 'and opens them to the answers that were sealed, in order')
    ok(await open(got.items[0], { docId: DOC, priv: (await mintCollectKey()).priv }) === null, 'another collection key opens nothing (positive control above)')
  }
  const tail = await box.poll(net, owner, 2)
  ok(tail.ok && tail.items.length === 0 && tail.next === 2 && !tail.more, 'polling from 2 gives nothing new and next stays 2')
  const mid = await box.poll(net, owner, 1)
  ok(mid.ok && mid.items.length === 1 && J(mid.items[0]) === J(e2), 'polling from 1 gives only the second')

  ok((await box.purge(net, owner, 1, { at: clock })).ok && mock.count(ADDR) === 1, 'purge(1) deletes the first and keeps the second')
  const after = await box.poll(net, owner, 0)
  ok(after.ok && after.items.length === 1 && J(after.items[0]) === J(e2) && after.next === 2, 'a poll from 0 now gives only the second')
  ok((await box.purge(net, owner, 1, { at: clock })).ok && mock.count(ADDR) === 1, 'the same purge again deletes nothing more')
  const r3 = await box.post(net, ADDR, await sealed())
  ok(r3.ok && r3.n === 3, 'after a purge the next response is number 3: a sequence number is never reused')
  ok((await box.purge(net, owner, 3, { at: clock })).ok && mock.count(ADDR) === 0, 'purge(3) empties the box')
}

H('one way out: every relay call goes through the kernel\'s netFetch')
{
  const before = fetches
  ok((await box.info(net, ADDR)).ok && fetches === before + 1, 'control: with the offline switch off, info reaches the relay')
  setOffline(true)
  const at = fetches, held = mock.count(ADDR)
  const offInfo = why(await box.info(net, ADDR))
  const offPost = why(await box.post(net, ADDR, await sealed()))
  const offPoll = why(await box.poll(net, owner, 0))
  const offCfg = why(await box.configure(net, owner, box.buildConfig({ at: ++clock, bits: 8, cap: 1000 })!))
  const offPurge = why(await box.purge(net, owner, 99, { at: clock }))
  setOffline(false)
  ok([offInfo, offPost, offPoll, offCfg, offPurge].every((w) => w === 'network'),
    `with the offline switch on, info, post, poll, configure and purge all say network (${[offInfo, offPost, offPoll, offCfg, offPurge].join(', ')})`)
  ok(fetches === at && mock.count(ADDR) === held, 'and not one request left: the global fetch was never called')
  ok((await box.post(net, ADDR, await sealed())).ok, 'switched back off, the same post goes through')
  ok((await box.purge(net, owner, 99, { at: ++clock })).ok && mock.count(ADDR) === 0, 'and is purged again')
}

H('paging past one page')
{
  const b = await mkBox({ bits: 0 })
  const N = box.PAGE_ITEMS + 5
  const rids: string[] = []
  let posted = 0
  for (let i = 0; i < N; i++) {
    const p = payload(`answer ${i}`)
    rids.push(p.rid)
    const r = await box.post(net, b.addr, await seal(p, { docId: DOC, pub: collect.pub }))
    if (r.ok && r.n === i + 1) posted++
  }
  ok(posted === N && mock.count(b.addr) === N, `${N} responses posted, numbered 1 to ${N}`)
  const one = await box.poll(net, b.key, 0)
  ok(one.ok && one.items.length === 200 && one.more === true && one.next === 200, 'the first page is 200 envelopes, more, next 200')
  const two = await box.poll(net, b.key, 200)
  ok(two.ok && two.items.length === 5 && two.more === false && two.next === N, `the second is the last 5, no more, next ${N}`)

  const seen: Envelope[] = []
  const pages: number[] = []
  const d = await box.drain(net, b.key, 0, (items, next) => { seen.push(...items); pages.push(next) })
  ok(d.ok && d.count === N && d.next === N && d.more === false && d.junk === 0, `drain reads all ${N} and stops`)
  ok(J(pages) === J([200, N]), 'in two pages, telling the caller how far each brought it')
  const opened = await Promise.all(seen.map((e) => open(e, { docId: DOC, priv: collect.priv })))
  ok(J(opened.map((o) => (o as SealedPayload | null)?.rid)) === J(rids), 'every one opens, in the order posted')
  const stopped = await box.drain(net, b.key, 0, () => {}, { maxPages: 1 })
  ok(stopped.ok && stopped.count === 200 && stopped.more === true && stopped.next === 200, 'a drain held to one page stops there and says there is more')
}

// ═════════════════════════════════════════════════════════════════ refusals

H('refused: closed')
{
  const b = await mkBox()
  const body = J(await sealed())
  ok((await box.post(net, b.addr, await sealed())).ok, 'control: an open box takes a post')
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 8)) === 201, 'control: and a stamped raw append (201)')
  ok((await box.configure(net, b.key, { ...b.cfg, at: b.cfg.at + 1, closed: true })).ok, 'the owner closes it')
  const i = await box.info(net, b.addr)
  ok(i.ok && i.info.closed, 'info says closed')
  const before = mock.log.length
  ok(why(await box.post(net, b.addr, await sealed())) === 'closed', 'a post is refused: closed')
  ok(!mock.log.slice(before).some((l) => l.startsWith('POST')), 'without the client spending a stamp or sending the response')
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 8)) === 410, 'the relay itself refuses the same stamped append that passed above: 410')
  ok((await box.configure(net, b.key, { ...b.cfg, at: b.cfg.at + 2 })).ok && (await box.post(net, b.addr, await sealed())).ok, 'reopened by a newer config, it takes posts again')
}

H('refused: after closes-at, by the relay\'s clock')
{
  const b = await mkBox({ closesAt: clock + 60_000 })
  const body = J(await sealed())
  clock += 59_999
  ok((await box.post(net, b.addr, await sealed())).ok, 'control: one millisecond before closes-at, a post is taken')
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 8)) === 201, 'control: and a stamped raw append (201)')
  clock += 1
  ok(why(await box.post(net, b.addr, await sealed())) === 'closed', 'at closes-at, the same post is refused: closed')
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 8)) === 410, 'and the same raw append: 410')
  const i = await box.info(net, b.addr)
  ok(i.ok && i.info.closed && i.info.closesAt === b.cfg.closesAt, 'info says closed, and when')
}

H('refused: full')
{
  const b = await mkBox({ cap: 2 })
  const body = J(await sealed())
  ok((await box.post(net, b.addr, await sealed())).ok && (await box.post(net, b.addr, await sealed())).ok, 'control: a box that holds 2 takes 2')
  ok(why(await box.post(net, b.addr, await sealed())) === 'full', 'the third is refused: full')
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 8)) === 507 && mock.count(b.addr) === 2, 'the relay answers 507 and holds 2')
  ok((await box.purge(net, b.key, 1, { at: clock })).ok && (await box.post(net, b.addr, await sealed())).ok, 'a purge makes room: the same post is taken')
}

H('refused: too large')
{
  const b = await mkBox({ itemMax: 2000 })
  const small = await sealed('x'), big = await sealed('x'.repeat(3000))
  ok(J(small).length <= 2000 && J(big).length > 2000, 'the rig\'s two envelopes sit either side of this box\'s 2000-byte limit')
  ok((await box.post(net, b.addr, small)).ok, 'control: the small one is taken')
  ok(await rawAppend(b.addr, J(small), await stampFor(b.addr, J(small), 8)) === 201, 'control: and as a stamped raw append (201)')
  const before = mock.log.length
  ok(why(await box.post(net, b.addr, big)) === 'too-large', 'the large one is refused: too-large')
  ok(!mock.log.slice(before).some((l) => l.startsWith('POST')), 'by the client, from info, before any stamp')
  ok(await rawAppend(b.addr, J(big), await stampFor(b.addr, J(big), 8)) === 413, 'and by the relay when sent anyway: 413')

  const wide = await mkBox()
  const huge = await sealed('x'.repeat(70_000))
  ok(J(huge).length > box.MAX_ITEM_BYTES, 'an envelope over 64 KB')
  ok(why(await box.post(net, wide.addr, huge)) === 'too-large', 'is too-large for any box')
  ok(await rawAppend(wide.addr, J(huge), await stampFor(wide.addr, J(huge), 8)) === 413, 'and the relay answers 413 whatever the box\'s itemMax')
}

H('refused: a bad stamp')
{
  const b = await mkBox()
  const other = await mkBox()
  const body = J(await sealed()), body2 = J(await sealed())
  const good = await stampFor(b.addr, body, 8)
  ok(bitsOf(b.addr, body, nonceOf(good)) >= 8, 'control: by the rig\'s own arithmetic the stamp earns its 8 bits')
  ok(await rawAppend(b.addr, body, good) === 201, 'control: and the relay takes the append (201)')
  ok(await rawAppend(b.addr, body, null) === 400, 'no stamp: 400')
  for (const junk of ['', '1.8', '1.8.', '2.8.abc', '1.08.abc', '1.8.a.b', '1.8.a b', `1.8.${'a'.repeat(33)}`, '1.-8.abc', '1.8.5.abc']) {
    ok(await rawAppend(b.addr, body, junk) === 400, `a malformed stamp ${J(junk)}: 400`)
  }
  // Each wrong stamp is chosen so that, by the rig's arithmetic, it does NOT
  // earn 8 bits where it is used: one in 256 would by luck, and that would be
  // a valid stamp, not a refusal.
  let forOtherBody = good
  while (bitsOf(b.addr, body2, nonceOf(forOtherBody)) >= 8) forOtherBody = await stampFor(b.addr, body, 8)
  ok(await rawAppend(b.addr, body2, forOtherBody) === 400, 'a stamp made for another body: 400')
  let forOtherAddr = await stampFor(other.addr, body, 8)
  while (bitsOf(b.addr, body, nonceOf(forOtherAddr)) >= 8) forOtherAddr = await stampFor(other.addr, body, 8)
  ok(await rawAppend(other.addr, body, forOtherAddr) === 201, 'control: a stamp made for another box is good AT that box (201)')
  ok(await rawAppend(b.addr, body, forOtherAddr) === 400, 'and refused at this one: 400')
  let n = 0
  while (bitsOf(b.addr, body, `x${n}`) >= 8) n++
  ok(await rawAppend(b.addr, body, `1.8.x${n}`) === 400, 'a stamp claiming 8 bits its hash does not have: 400')
  ok(mock.count(b.addr) === 1, 'and none of them was stored')
}

H('refused: too few bits')
{
  const b = await mkBox({ bits: 8 })
  const body = J(await sealed())
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 8)) === 201, 'control: 8 bits for a box that asks 8 (201)')
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 9)) === 201, 'control: 9 bits is at least 8 (201)')
  const weak = await stampFor(b.addr, body, 7)
  ok(box.verifyStamp(b.addr, enc(body), weak, 7), 'a 7-bit stamp is a true stamp at its own claim')
  ok(await rawAppend(b.addr, body, weak) === 400, 'and is refused by a box that asks 8: 400')
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 0)) === 400, 'a 0-bit stamp: 400')
  // a nonce that DOES earn 8 bits, claimed as 7: the claim is what is compared
  ok(await rawAppend(b.addr, body, `1.7.${nonceOf(await stampFor(b.addr, body, 8))}`) === 400, 'an 8-bit hash claimed as 7: 400 (the claim must meet the box)')
  ok(mock.count(b.addr) === 2, 'only the two controls were stored')
}

H('refused: an unknown box')
{
  const b = await mkBox()
  const ghost = (await box.boxAddress((await box.mintBoxKey()).pub))!
  const body = J(await sealed())
  ok(await rawAppend(b.addr, body, await stampFor(b.addr, body, 8)) === 201, 'control: a box that exists takes the append (201)')
  ok(await rawAppend(ghost, body, await stampFor(ghost, body, 8)) === 404, 'the same append, stamped for a box that does not: 404')
  ok(why(await box.post(net, ghost, await sealed())) === 'no-box', 'the client says no-box')
  ok((await mock.fetch(`${R}/m/${ghost}/info`)).status === 404 && (await mock.fetch(`${R}/m/${ghost}/challenge`)).status === 404, 'info and challenge: 404')
  ok(why(await box.post(net, 'not-an-address', await sealed())) === 'no-box' && mock.count(ghost) === -1, 'what is not an address is no-box, and nothing was created')
}

H('refused: a config by another key, or not exactly a config')
{
  const b = await mkBox()
  const thief = await box.mintBoxKey()
  const next = (plus: number, c: Partial<box.BoxConfig> = {}) => ({ ...b.cfg, at: b.cfg.at + plus, ...c })
  const good = (await box.signConfig(b.key, next(1)))!
  ok(await rawCtl(b.addr, good) === 200, 'control: the owner\'s signed config is accepted (200)')

  const c2 = (await box.signConfig(b.key, next(2)))!
  ok(await rawCtl(b.addr, { ...c2, sig: (await box.sign(thief.priv, c2.text))! }) === 403, 'the same config signed by another key: 403')
  ok(await rawCtl(b.addr, { pub: thief.pub, text: c2.text, sig: (await box.sign(thief.priv, c2.text))! }) === 403, 'another key presenting itself as the box\'s (it does not hash to the address): 403')
  const theirs = (await box.signConfig(thief, next(2)))!
  ok(await rawCtl(b.addr, theirs) === 400, 'another box\'s whole signed config sent to this address: 400')
  ok(await rawCtl(b.addr, { ...c2, text: c2.text.replace('"cap":1000', '"cap":1') }) === 403, 'the owner\'s signature over a config that was then altered: 403')

  // the same signature with s moved to the upper half: valid arithmetic,
  // refused encoding
  const sig = fromB64u(c2.sig)!
  const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
  let s = 0n
  for (let i = 32; i < 64; i++) s = (s << 8n) | BigInt(sig[i])
  let hi = ORDER - s
  const high = sig.slice()
  for (let i = 63; i >= 32; i--) { high[i] = Number(hi & 0xffn); hi >>= 8n }
  ok(s <= ORDER >> 1n, 'the client signs with s in the lower half')
  ok(await rawCtl(b.addr, { ...c2, sig: toB64u(high) }) === 403, 'the same signature with a high s: 403')

  const signedText = async (json: string) => { const text = `mcfg.${b.addr}.${json}`; return { pub: b.key.pub, text, sig: (await box.sign(b.key.priv, text))! } }
  const canon = c2.text.slice(`mcfg.${b.addr}.`.length)
  ok(await rawCtl(b.addr, await signedText(canon.replace(',"bits"', ', "bits"'))) === 400, 'a properly signed config with a space in it (not canonical): 400')
  ok(await rawCtl(b.addr, await signedText(J({ bits: 8, at: b.cfg.at + 2, cap: 1000, closed: false, closesAt: 0, itemMax: 65536 }))) === 400, 'with its keys out of order: 400')
  ok(await rawCtl(b.addr, await signedText(canon.replace('}', ',"owner":"x"}'))) === 400, 'with an extra key: 400')
  ok(await rawCtl(b.addr, await signedText(canon.replace('"bits":8', '"bits":29'))) === 400, 'with bits 29: 400')
  ok(await rawCtl(b.addr, await signedText(canon.replace('"itemMax":65536', '"itemMax":65537'))) === 400, 'with itemMax over 64 KB: 400')
  ok(await rawCtl(b.addr, await signedText(canon.replace('"cap":1000', '"cap":1.5'))) === 400, 'with a fractional cap: 400')
  ok(J(mock.config(b.addr)) === J(next(1)), 'and the relay still holds the control\'s config')
  ok(await rawCtl(b.addr, c2) === 200, 'control: the untouched config those were made from is accepted (200)')

  ok(why(await box.configure(net, { pub: b.key.pub, priv: thief.priv }, next(3))) === 'refused', 'the client reports a config under the wrong private key as refused')
  ok(box.buildConfig({ at: 1, bits: 29 }) === null && box.buildConfig({ at: 1, cap: 0 }) === null && box.buildConfig({ at: -1 }) === null &&
    box.buildConfig({ at: 1, itemMax: 65537 }) === null && box.buildConfig({ at: 1.5 }) === null, 'buildConfig gives null for a config the wire does not allow')
  ok(why(await box.configure(net, b.key, { ...next(3), bits: 29 })) === 'bad-request', 'and configure sends nothing for one')
}

H('refused: a stale config, replayed')
{
  const b = await mkBox()
  const first = (await box.signConfig(b.key, { ...b.cfg, at: b.cfg.at + 1, closed: true }))!
  const second = (await box.signConfig(b.key, { ...b.cfg, at: b.cfg.at + 2 }))!
  ok(await rawCtl(b.addr, first) === 200, 'control: a config that closes the box is accepted (200)')
  ok(await rawCtl(b.addr, second) === 200, 'control: a newer one that reopens it is accepted (200)')
  ok(await rawCtl(b.addr, first) === 409, 'the first, replayed byte for byte: 409')
  ok(await rawCtl(b.addr, second) === 409, 'the current one, replayed (its time is not GREATER): 409')
  ok(mock.config(b.addr)!.closed === false && mock.config(b.addr)!.at === b.cfg.at + 2, 'and the box is still open under the newer config')
  ok(why(await box.configure(net, b.key, { ...b.cfg, at: b.cfg.at + 1 })) === 'stale', 'the client reports an older config as stale')
  ok((await box.configure(net, b.key, { ...b.cfg, at: b.cfg.at + 3 })).ok, 'control: a newer one is accepted')
}

H('refused: a nonce reused, unknown, expired, or another box\'s')
{
  const b = await mkBox(), other = await mkBox()
  await box.post(net, b.addr, await sealed())
  const n1 = await challenge(b.addr)
  const sig1 = await pollSig(b.key.priv, b.addr, n1, 0)
  ok(await rawPoll(b.addr, n1, 0, sig1) === 200, 'control: a signed poll with a fresh nonce (200)')
  ok(await rawPoll(b.addr, n1, 0, sig1) === 403, 'the same request again: 403 (a nonce is single use)')
  const made = toB64u(new Uint8Array(16).fill(7))
  ok(await rawPoll(b.addr, made, 0, await pollSig(b.key.priv, b.addr, made, 0)) === 403, 'a nonce the relay never issued, correctly signed: 403')
  const theirs = await challenge(other.addr)
  ok(await rawPoll(b.addr, theirs, 0, await pollSig(b.key.priv, b.addr, theirs, 0)) === 403, 'a nonce issued for another box: 403')
  const fresh = await challenge(b.addr), old = await challenge(b.addr)
  clock += 59_000
  ok(await rawPoll(b.addr, fresh, 0, await pollSig(b.key.priv, b.addr, fresh, 0)) === 200, 'control: a nonce 59 s old still works (200)')
  clock += 2_000
  ok(await rawPoll(b.addr, old, 0, await pollSig(b.key.priv, b.addr, old, 0)) === 403, 'its twin, 61 s old: 403')
}

H('refused: a poll or a purge by another key')
{
  const b = await mkBox()
  const thief = await box.mintBoxKey()
  await box.post(net, b.addr, await sealed())
  const n1 = await challenge(b.addr)
  ok(await rawPoll(b.addr, n1, 0, await pollSig(b.key.priv, b.addr, n1, 0)) === 200, 'control: the owner\'s signed poll (200)')
  const n2 = await challenge(b.addr)
  ok(await rawPoll(b.addr, n2, 0, await pollSig(thief.priv, b.addr, n2, 0)) === 403, 'the same poll signed by another key: 403')
  ok(await rawPoll(b.addr, n2, 0, await pollSig(b.key.priv, b.addr, n2, 0)) === 403, 'and that attempt spent the nonce: the owner\'s signature over it is now 403')
  const n3 = await challenge(b.addr)
  ok(await rawPoll(b.addr, n3, 1, await pollSig(b.key.priv, b.addr, n3, 0)) === 403, 'a signature over since=0 presented with since=1: 403')
  const n4 = await challenge(b.addr)
  ok((await mock.fetch(`${R}/m/${b.addr}?since=0&nonce=${n4}`)).status !== 200, 'no signature at all: refused')
  ok(why(await box.poll(net, { pub: b.key.pub, priv: thief.priv }, 0)) === 'refused', 'the client reports a poll under the wrong private key as refused')
  ok(why(await box.poll(net, { pub: 'junk', priv: b.key.priv }, 0)) === 'bad-request' && why(await box.poll(net, b.key, -1)) === 'bad-request' &&
    why(await box.poll(net, b.key, 1.5)) === 'bad-request', 'and what is not a key or not a count is bad-request, with nothing sent')

  const text = `mpurge.${b.addr}.1.${clock}`
  ok(await rawCtl(b.addr, { pub: b.key.pub, text, sig: (await box.sign(thief.priv, text))! }) === 403 && mock.count(b.addr) === 1, 'a purge signed by another key: 403, and nothing was deleted')
  ok(await rawCtl(b.addr, { pub: thief.pub, text, sig: (await box.sign(thief.priv, text))! }) === 403 && mock.count(b.addr) === 1, 'a purge by a key that does not hash to the address: 403')
  ok(await rawCtl(b.addr, { pub: b.key.pub, text, sig: (await box.sign(b.key.priv, text))! }) === 200 && mock.count(b.addr) === 0, 'control: the same purge signed by the owner deletes it (200)')
  ok(why(await box.purge(net, thief, 1, { at: clock })) === 'no-box', 'a purge of a box that was never made: no-box')
  ok(why(await box.purge(net, b.key, -1)) === 'bad-request', 'a purge to a number that is not a count: bad-request')
}

H('refused: rate')
{
  const b = await mkBox()
  mock.rateAfter(1)
  ok((await box.post(net, b.addr, await sealed())).ok, 'control: under the limit, a post is taken')
  ok(why(await box.post(net, b.addr, await sealed())) === 'rate', 'over it, the same post is refused: rate')
  mock.rateAfter(null)
  ok((await box.post(net, b.addr, await sealed())).ok, 'and taken again once the limit lifts')
  mock.failNext(429)
  ok(why(await box.post(net, b.addr, await sealed())) === 'rate', 'a 429 to info is rate too')
  mock.failNext(429)
  ok(why(await box.poll(net, b.key, 0)) === 'rate', 'and a 429 to a poll')
  mock.failNext(500)
  ok(why(await box.post(net, b.addr, await sealed())) === 'bad-response', 'a status the wire does not name is bad-response')
}

// ═════════════════════════════════════════════════════════════════ the retry

H('the difficulty rose between asking and posting')
{
  // a relay whose box is reconfigured right after it answers /info, `times` times
  const rising = (b: { key: box.BoxKey; addr: string; cfg: box.BoxConfig }, times: number) => {
    let bits = b.cfg.bits, at = b.cfg.at
    const f = async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await mock.fetch(input, init)
      if (String(input).endsWith('/info') && times-- > 0) {
        bits += 4
        await box.configure(net, b.key, { ...b.cfg, at: ++at, bits })
      }
      return res
    }
    return fakeAt(f)
  }
  const trace = (from: number, addr: string) => mock.log.slice(from).filter((l) => l === `POST /m/${addr}` || l.endsWith('/info')).map((l) => l.split(' ')[0])

  const b = await mkBox({ bits: 4 })
  let from = mock.log.length
  const r = await box.post(rising(b, 1), b.addr, await sealed())
  ok(r.ok && mock.count(b.addr) === 1, 'the post is accepted after all')
  ok(J(trace(from, b.addr)) === J(['GET', 'POST', 'GET', 'POST']), 'by asking again and stamping again, once: info, post (400), info, post (201)')
  ok(mock.config(b.addr)!.bits === 8, 'at the difficulty the box had risen to')

  const c = await mkBox({ bits: 4 })
  from = mock.log.length
  ok(why(await box.post(rising(c, 2), c.addr, await sealed())) === 'stamp', 'when it rises again under the retry, the post is refused: stamp')
  ok(J(trace(from, c.addr)) === J(['GET', 'POST', 'GET', 'POST']) && mock.count(c.addr) === 0, 'after exactly two attempts, with nothing stored')
  ok((await box.post(net, c.addr, await sealed())).ok, 'control: the same box takes a post once it holds still')

  const d = await mkBox({ bits: 12 })
  from = mock.log.length
  ok(why(await box.post(net, d.addr, await sealed(), { maxBits: 8 })) === 'stamp', 'a box asking more bits than the caller allows is refused: stamp')
  ok(J(trace(from, d.addr)) === J(['GET']), 'after info alone: no stamp was ground and nothing was sent')
  ok((await box.post(net, d.addr, await sealed())).ok, 'control: with the default allowance the same post is made at 12 bits')
}

// ═════════════════════════════════════════════════════════════════ stamps

H('a stamp is for one body at one address')
{
  const body = enc('{"some":"body"}'), body2 = enc('{"some":"other"}')
  const a2 = (await box.boxAddress((await box.mintBoxKey()).pub))!
  let s = (await box.stamp(ADDR, body, 12))!
  // keep one that, by the rig's arithmetic, earns nothing for the other body
  // or address: one stamp in 4096 would, and would be right to verify there
  const td = new TextDecoder()
  while (bitsOf(ADDR, td.decode(body2), nonceOf(s)) >= 12 || bitsOf(a2, td.decode(body), nonceOf(s)) >= 12) s = (await box.stamp(ADDR, body, 12))!
  ok(/^1\.12\.[A-Za-z0-9_-]{1,32}$/.test(s), 'a 12-bit stamp completes and reads 1.12.{nonce}')
  ok(bitsOf(ADDR, td.decode(body), nonceOf(s)) >= 12, 'by the rig\'s own arithmetic its hash begins with at least 12 zero bits')
  ok(box.verifyStamp(ADDR, body, s, 12) && box.verifyStamp(ADDR, body, s, 0), 'verifyStamp accepts it, at 12 and at any lower minimum')
  ok(!box.verifyStamp(ADDR, body, s, 13), 'and not when 13 are asked')
  ok(!box.verifyStamp(ADDR, body2, s, 12), 'it does not verify for another body')
  ok(!box.verifyStamp(a2, body, s, 12), 'nor for another address')
  ok(box.verifyStamp(ADDR, body, (await box.stamp(ADDR, body, 0))!, 0), 'a 0-bit stamp is still a stamp')
  for (const bad of ['', '1.12', '2.12.abc', '1.012.abc', '1.12.', '1.12.a.b', '1.29.abc', `1.0.${'a'.repeat(33)}`, 12, null, undefined, {}]) {
    ok(box.verifyStamp(ADDR, body, bad, 0) === false, `verifyStamp refuses ${J(bad) ?? 'undefined'}`)
  }
  ok(await box.stamp(ADDR, body, 29) === null, 'stamp refuses 29 bits: null, at once')
  ok(await box.stamp(ADDR, body, -1) === null && await box.stamp(ADDR, body, 1.5) === null && await box.stamp('nowhere', body, 4) === null,
    'and a negative or fractional difficulty, or what is not an address')
  const gone = new AbortController()
  gone.abort()
  ok(await box.stamp(ADDR, body, 28, { signal: gone.signal }) === null, 'an already aborted signal: null')
  // 28 bits cannot finish here, so only the abort ends it, and the abort is a
  // timer: it can fire only if the loop gives the event loop a turn
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 5)
  ok(await box.stamp(ADDR, body, 28, { signal: ac.signal, yieldEvery: 256 }) === null, 'a 28-bit stamp yields to the event loop and stops when its signal aborts')
}

// ═════════════════════════════════════════════════════════════════ hostile

H('a hostile relay: poll and drain')
{
  const key = await box.mintBoxKey()
  const env = J(await sealed())
  const res = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : J(body), { status })
  const NONCE = toB64u(new Uint8Array(16).fill(1))

  /** A relay that answers the challenge honestly (or as told) and the poll
   *  with whatever `poll` makes. Counts every request. */
  const relay = (poll: (since: number) => unknown, chal: () => unknown = () => res(200, { nonce: NONCE })) => {
    const seen = { n: 0 }
    const f = async (input: RequestInfo | URL) => {
      seen.n++
      const u = new URL(String(input))
      return u.pathname.endsWith('/challenge') ? chal() : poll(Number(u.searchParams.get('since')))
    }
    return { net: fakeAt(f, 150), seen }
  }
  const item = (n: number, body = env, at = 5) => ({ n, body, at })
  const page = (items: unknown, next: unknown, more: unknown = false) => res(200, { items, next, more })

  const good = await calm(() => box.poll(relay(() => page([item(1), item(2)], 2)).net, key, 0))
  ok(good !== 'THREW' && good.ok && good.items.length === 2 && good.junk === 0 && good.next === 2,
    'control: this fake relay\'s honest page is read as two envelopes')

  const refusals: [string, (since: number) => unknown][] = [
    ['not JSON', () => res(200, 'not json at all')],
    ['an empty body', () => res(200, '')],
    ['JSON null', () => res(200, 'null')],
    ['an array at the root', () => res(200, [item(1)])],
    ['a missing field', () => res(200, { items: [], next: 0 })],
    ['an extra field', () => res(200, { items: [], next: 0, more: false, total: 9 })],
    ['a __proto__ field', () => res(200, '{"items":[],"next":0,"more":false,"__proto__":{"ok":true}}')],
    ['items that are not an array', () => page({ length: 1 }, 1)],
    ['201 items in a page', () => page(Array.from({ length: 201 }, (_, i) => item(i + 1)), 201)],
    ['an array of 300,000 items', () => page(Array.from({ length: 300_000 }, (_, i) => item(i + 1, '{}')), 300_000)],
    ['a negative n', () => page([item(-1)], 1)],
    ['a fractional n', () => page([item(1.5)], 2)],
    ['n as a string', () => page([{ n: '1', body: env, at: 5 }], 1)],
    ['n beyond a safe integer', () => res(200, `{"items":[{"n":9007199254740993,"body":"x","at":5}],"next":9007199254740993,"more":false}`)],
    ['n of 1e999', () => res(200, `{"items":[{"n":1e999,"body":"x","at":5}],"next":1,"more":false}`)],
    ['a negative at', () => page([item(1, env, -5)], 1)],
    ['a body that is not a string', () => page([{ n: 1, body: { t: 'x' }, at: 5 }], 1)],
    ['an item with an extra field', () => page([{ ...item(1), from: 'someone' }], 1)],
    ['an item that is null', () => page([null], 1)],
    ['n not rising', () => page([item(2), item(1)], 2)],
    ['the same n twice', () => page([item(1), item(1)], 1)],
    ['an n past next', () => page([item(1), item(7)], 2)],
    ['a negative next', () => page([], -1)],
    ['a fractional next', () => page([], 0.5)],
    ['next as a string', () => page([], '3')],
    ['more as a string', () => page([], 0, 'yes')],
    ['more with no progress', () => page([], 0, true)],
    ['a body larger than a full page could be', () => new Response('x'.repeat(14_000_000), { status: 200 })],
    ['a body that never ends', () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(65536).fill(32)) } }), { status: 200 })],
    ['bytes that are not UTF-8', () => new Response(new Uint8Array([0xff, 0xfe, 0x7b]), { status: 200 })],
    ['a 200 with a lying content-length', () => new Response('{}', { status: 200, headers: { 'content-length': '99999999999' } })],
    ['status 500', () => res(500, { items: [], next: 0, more: false })],
    ['status 204', () => new Response(null, { status: 204 })],
    ['status 201 (not a poll\'s answer)', () => res(201, { items: [], next: 0, more: false })],
    ['a fetch that throws', () => { throw new TypeError('connection reset') }],
    ['a fetch that never answers', () => new Promise(() => {})],
    ['a fetch that resolves to null', () => null],
    ['a fetch that resolves to a plain object', () => ({ status: 200, json: async () => ({}) })],
  ]
  for (const [name, make] of refusals) {
    const r = await calm(() => box.poll(relay(make).net, key, 0))
    ok(r !== 'THREW' && r.ok === false && (r.why === 'bad-response' || r.why === 'network'), `${name}: refused (${why(r)}), no throw`)
  }
  const back = await calm(() => box.poll(relay(() => page([], 4)).net, key, 5))
  ok(back !== 'THREW' && !back.ok && back.why === 'bad-response', 'next going backwards (4, asked from 5): bad-response')
  const behind = await calm(() => box.poll(relay(() => page([item(5)], 5)).net, key, 5))
  ok(behind !== 'THREW' && !behind.ok, 'an item at or before `since` (replaying what was already read): refused')
  const ahead = await calm(() => box.poll(relay(() => page([item(6)], 6)).net, key, 5))
  ok(ahead !== 'THREW' && ahead.ok && ahead.next === 6, 'control: the same page one further on is read')

  for (const [name, chal] of [
    ['no nonce', () => res(200, {})],
    ['a nonce that is not base64url', () => res(200, { nonce: 'has spaces & things!' })],
    ['a nonce that would add a query parameter', () => res(200, { nonce: 'AAAAAAAAAAAAAAAA&since=9' })],
    ['a nonce that is a number', () => res(200, { nonce: 1234567890123456 })],
    ['a 5000-character nonce', () => res(200, { nonce: 'A'.repeat(5000) })],
    ['a challenge with an extra field', () => res(200, { nonce: NONCE, also: 1 })],
    ['a challenge that is not JSON', () => res(200, '<html>')],
    ['a challenge that never answers', () => new Promise(() => {})],
  ] as [string, () => unknown][]) {
    const h = relay(() => page([], 0), chal)
    const r = await calm(() => box.poll(h.net, key, 0))
    ok(r !== 'THREW' && !r.ok && h.seen.n === 1, `${name}: refused (${why(r)}) and nothing was signed or sent after it`)
  }

  // junk is what anyone may have appended: counted, never thrown on
  const two = `[${env},${J(await sealed())}]`
  const junkBodies = ['', 'hello', '{}', '[]', 'null', '{"t":"bento-form-response"}', env.replace('"v":1', '"v":2'), env.replace('{', '{"x":1,'),
    two, `{"envelopes":${two}}`, ` ${env}`, 'x'.repeat(70_000), env.slice(0, -1)]
  const mixed = await calm(() => box.poll(relay(() => page([item(1), ...junkBodies.map((b, i) => item(i + 2, b)), item(99)], 99)).net, key, 0))
  ok(mixed !== 'THREW' && mixed.ok && mixed.items.length === 2 && mixed.junk === junkBodies.length,
    `${junkBodies.length} bodies that are not exactly one envelope, between two that are: ${junkBodies.length} junk, 2 envelopes`)
  ok(mixed !== 'THREW' && mixed.ok && mixed.items.every((e) => J(e) === env), 'and what is handed back is only the envelopes')

  // "more" forever, with real progress each page: only the page limit ends it
  const endless = relay((since) => page([item(since + 1)], since + 1, true))
  let handed = 0
  const d = await calm(() => box.drain(endless.net, key, 0, (items) => { handed += items.length }))
  ok(d !== 'THREW' && d.ok && d.more === true && d.count === box.MAX_DRAIN_PAGES && d.next === box.MAX_DRAIN_PAGES && handed === box.MAX_DRAIN_PAGES,
    `a relay saying "more" forever: drain stops after ${box.MAX_DRAIN_PAGES} pages and says there was more`)
  ok(endless.seen.n === box.MAX_DRAIN_PAGES * 2, `having made exactly ${box.MAX_DRAIN_PAGES * 2} requests`)
  const capped = relay((since) => page([item(since + 1)], since + 1, true))
  const d3 = await calm(() => box.drain(capped.net, key, 0, () => {}, { maxPages: 1_000_000 }))
  ok(d3 !== 'THREW' && d3.ok && capped.seen.n === box.MAX_DRAIN_PAGES * 2, 'a caller cannot raise the page limit past the hard one')
  const stuck = relay(() => page([], 0, true))
  const d2 = await calm(() => box.drain(stuck.net, key, 0, () => {}))
  ok(d2 !== 'THREW' && !d2.ok && d2.why === 'bad-response' && d2.next === 0 && stuck.seen.n === 2, '"more" with no progress: drain stops at once, bad-response')
  let pageNo = 0
  const breaks = relay((since) => (++pageNo === 3 ? res(200, 'garbage') : page([item(since + 1)], since + 1, true)))
  const d4 = await calm(() => box.drain(breaks.net, key, 0, () => {}))
  ok(d4 !== 'THREW' && !d4.ok && d4.next === 2, 'a relay that turns to garbage on page 3: drain refuses and reports it got as far as 2')
}

H('a hostile relay: post and configure')
{
  const key = await box.mintBoxKey()
  const addr = (await box.boxAddress(key.pub))!
  const env = await sealed()
  const res = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : J(body), { status })
  const INFO = { bits: 0, closed: false, closesAt: 0, itemMax: 65536 }
  const relay = (info: () => unknown, append: () => unknown = () => res(201, { n: 1 })) => {
    const seen = { info: 0, append: 0, ctl: 0 }
    const f = async (input: RequestInfo | URL) => {
      const p = new URL(String(input)).pathname
      if (p.endsWith('/info')) { seen.info++; return info() }
      if (p.endsWith('/ctl')) { seen.ctl++; return append() }
      seen.append++
      return append()
    }
    return { net: fakeAt(f, 150), seen }
  }

  const fine = await calm(() => box.post(relay(() => res(200, INFO)).net, addr, env))
  ok(fine !== 'THREW' && fine.ok && fine.n === 1, 'control: this fake relay\'s honest answers are a successful post')

  for (const [name, info] of [
    ['info with a count in it', () => res(200, { ...INFO, count: 12 })],
    ['info missing a field', () => res(200, { bits: 0, closed: false, closesAt: 0 })],
    ['info with bits 29', () => res(200, { ...INFO, bits: 29 })],
    ['info with negative bits', () => res(200, { ...INFO, bits: -1 })],
    ['info with fractional bits', () => res(200, { ...INFO, bits: 0.5 })],
    ['info with bits as a string', () => res(200, { ...INFO, bits: '0' })],
    ['info with closed as a number', () => res(200, { ...INFO, closed: 0 })],
    ['info with itemMax 0', () => res(200, { ...INFO, itemMax: 0 })],
    ['info with itemMax over 64 KB', () => res(200, { ...INFO, itemMax: 10_000_000 })],
    ['info with a negative closesAt', () => res(200, { ...INFO, closesAt: -1 })],
    ['info that is not JSON', () => res(200, 'OK')],
    ['info that is an array', () => res(200, [INFO])],
    ['info of 5000 bytes', () => res(200, { ...INFO, pad: 'x'.repeat(5000) })],
    ['info that never ends', () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(4096).fill(32)) } }), { status: 200 })],
    ['info with status 302', () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.invalid/' } })],
    ['info that throws', () => { throw new Error('boom') }],
    ['info that never answers', () => new Promise(() => {})],
    ['info that resolves to undefined', () => undefined],
  ] as [string, () => unknown][]) {
    const h = relay(info)
    const r = await calm(() => box.post(h.net, addr, env))
    ok(r !== 'THREW' && !r.ok && (r.why === 'bad-response' || r.why === 'network') && h.seen.append === 0, `${name}: refused (${why(r)}), and the response was not sent`)
  }

  for (const [name, append] of [
    ['201 with a negative n', () => res(201, { n: -1 })],
    ['201 with n 0', () => res(201, { n: 0 })],
    ['201 with a fractional n', () => res(201, { n: 1.5 })],
    ['201 with n as a string', () => res(201, { n: '1' })],
    ['201 with no n', () => res(201, {})],
    ['201 with an extra field', () => res(201, { n: 1, ok: true })],
    ['201 that is not JSON', () => res(201, 'created')],
    ['200 where the wire says 201', () => res(200, { n: 1 })],
    ['status 500', () => res(500, {})],
    ['an append that throws', () => { throw new Error('boom') }],
    ['an append that never answers', () => new Promise(() => {})],
  ] as [string, () => unknown][]) {
    const h = relay(() => res(200, INFO), append)
    const r = await calm(() => box.post(h.net, addr, env))
    ok(r !== 'THREW' && !r.ok && (r.why === 'bad-response' || r.why === 'network') && h.seen.append === 1, `${name}: refused (${why(r)}), not taken as sent, not retried`)
  }

  const always400 = relay(() => res(200, INFO), () => res(400, {}))
  const r400 = await calm(() => box.post(always400.net, addr, env))
  ok(r400 !== 'THREW' && !r400.ok && r400.why === 'stamp' && always400.seen.append === 1 && always400.seen.info === 2,
    '400 with the difficulty unchanged: stamp, after one append and one second look (no retry without a reason)')
  let bits = 0
  const climbing = relay(() => res(200, { ...INFO, bits: bits++ }), () => res(400, {}))
  const rc = await calm(() => box.post(climbing.net, addr, env))
  ok(rc !== 'THREW' && !rc.ok && rc.why === 'stamp' && climbing.seen.append === 2 && climbing.seen.info === 2,
    'a difficulty that rises on every look, 400 every time: stamp after exactly two appends (no loop)')
  const t0 = Date.now()
  const greedy = relay(() => res(200, { ...INFO, bits: 28 }))
  const rg = await calm(() => box.post(greedy.net, addr, env))
  ok(rg !== 'THREW' && !rg.ok && rg.why === 'stamp' && greedy.seen.append === 0 && Date.now() - t0 < 1000,
    'a relay asking 28 bits: refused at once (stamp), the respondent\'s machine is not put to work')
  for (const [status, word] of [[404, 'no-box'], [410, 'closed'], [413, 'too-large'], [429, 'rate'], [507, 'full']] as [number, string][]) {
    const r = await calm(() => box.post(relay(() => res(200, INFO), () => res(status, 'whatever <html>')).net, addr, env))
    ok(why(r) === word, `status ${status} with a body that is not JSON is still ${word}: the status alone decides a refusal`)
  }

  const cfg = box.buildConfig({ at: clock })!
  const okCtl = await calm(() => box.configure(relay(() => null, () => res(200, { ok: true })).net, key, cfg))
  ok(okCtl !== 'THREW' && okCtl.ok, 'control: this fake relay\'s honest answer to a config is success')
  for (const [name, answer] of [
    ['{"ok": false}', () => res(200, { ok: false })],
    ['{"ok": 1}', () => res(200, { ok: 1 })],
    ['an extra field', () => res(200, { ok: true, owner: 'x' })],
    ['not JSON', () => res(200, 'ok')],
    ['status 201', () => res(201, { ok: true })],
    ['a config that never answers', () => new Promise(() => {})],
  ] as [string, () => unknown][]) {
    const r = await calm(() => box.configure(relay(() => null, answer).net, key, cfg))
    ok(r !== 'THREW' && !r.ok && (r.why === 'bad-response' || r.why === 'network'), `config answered with ${name}: refused (${why(r)}), not taken as done`)
  }
  const gone = new AbortController()
  gone.abort()
  const ab = relay(() => res(200, INFO))
  ok(why(await calm(() => box.post(ab.net, addr, env, { signal: gone.signal }))) === 'network' && ab.seen.info === 0, 'an aborted signal: network, and nothing is sent')
}

// ═════════════════════════════════════════════════════════════════ outbox

H('the outbox')
{
  const mem = new Map<string, string>()
  const storage = { get: (k: string) => mem.get(k) ?? null, set: (k: string, v: string) => { mem.set(k, v) } }
  const all = () => [...mem.values()].join('\n')
  const out = openOutbox(storage, DOC)
  const KEY = outboxKey(DOC)
  /** A different envelope of the same shape (the outbox only checks shape). */
  const variant = (e: Envelope, i: number): Envelope => {
    const tag = i.toString(36).padStart(8, 'A')
    return { ...e, iv: tag + e.iv.slice(8), ct: tag + e.ct.slice(8) }
  }

  const env = await seal(payload(MARKER), { docId: DOC, pub: collect.pub })
  const a = out.add(env)
  ok(a.ok && a.added && out.list().length === 1 && J(out.list()[0].env) === J(env), 'add stores a sealed envelope; list gives it back')
  ok(all().includes(env.ct), 'what is stored is the ciphertext')
  ok(!all().includes(MARKER) && !all().includes('answers') && !all().includes('"q1"'), 'and not the answer: no plaintext marker, no answers field')
  const again = out.add(env)
  ok(again.ok && !again.added && a.ok && again.id === a.id && out.list().length === 1, 'the same envelope again is not queued twice')
  ok(out.add({ ...env }).ok && out.list().length === 1, 'nor is an equal copy of it')

  const before = all()
  const leaky = out.add({ ...env, answers: { q1: MARKER } } as unknown as Envelope)
  ok(!leaky.ok && leaky.why === 'not-envelope' && all() === before, 'an envelope with a plaintext field riding along is refused, and storage is untouched')
  for (const junk of [null, undefined, 'text', 42, [], {}, [env], { ...env, v: 2 }, { ...env, ct: 'short' }]) {
    const r = (() => { try { return out.add(junk as unknown as Envelope) } catch { return 'THREW' as const } })()
    ok(r !== 'THREW' && !r.ok && r.why === 'not-envelope', `add(${(J(junk) ?? 'undefined').slice(0, 40)}) is refused without a throw`)
  }
  const foreign = await seal(payload('x'), { docId: 'doc-other', pub: collect.pub })
  ok(why(out.add(foreign)) === 'not-envelope', 'an envelope sealed for another form is refused by this form\'s outbox')
  const theirs = openOutbox(storage, 'doc-other')
  ok(theirs.add(foreign).ok && theirs.list().length === 1 && out.list().length === 1, 'control: that form\'s outbox takes it, and the two do not mix')

  ok(a.ok && out.remove('no-such-id') === false && out.remove(a.id) === true && out.list().length === 0, 'remove takes out the one named, and says false for an unknown id')

  // bounds: the count
  let added = 0
  for (let i = 0; i < MAX_QUEUED; i++) { const r = out.add(variant(env, i)); if (r.ok && r.added) added++ }
  ok(added === MAX_QUEUED && out.list().length === MAX_QUEUED, `control: ${MAX_QUEUED} different envelopes are queued`)
  const over = out.add(variant(env, MAX_QUEUED))
  ok(!over.ok && over.why === 'full' && out.list().length === MAX_QUEUED, `one more is refused: full, and the ${MAX_QUEUED} are kept`)
  ok(out.add(variant(env, 3)).ok, 'one already waiting is still recognised when the outbox is full')
  for (const q of out.list()) out.remove(q.id)
  ok(out.list().length === 0, 'emptied')

  // bounds: the bytes
  const big = await sealed('x'.repeat(100_000))
  let fit = 0
  for (let i = 0; i < 50; i++) { const r = out.add(variant(big, i)); if (!r.ok) { ok(r.why === 'full', `after ${fit} large envelopes the next is refused: full`); break } fit++ }
  ok(fit >= 1 && fit < 50 && out.list().length === fit && mem.get(KEY)!.length <= MAX_BYTES, `${fit} large envelopes fit and the stored text stays within ${MAX_BYTES} bytes`)
  ok(out.add(variant(env, 999)).ok || mem.get(KEY)!.length + J(env).length > MAX_BYTES, 'a small one still fits when the bytes allow it')
  for (const q of out.list()) out.remove(q.id)

  // storage is untrusted
  for (const bad of ['not json', '{"q":5}', '[1,2]', 'null', '{"v":1,"q":[null,{},"x",{"t":"bento-form-response"}]}', 'x'.repeat(MAX_BYTES + 1)]) {
    mem.set(KEY, bad)
    const r = (() => { try { return out.list() } catch { return 'THREW' as const } })()
    ok(r !== 'THREW' && r.length === 0, `stored ${J(bad.slice(0, 24))}${bad.length > 24 ? '…' : ''}: reads as empty, no throw`)
  }
  mem.set(KEY, J({ v: 1, q: [env, { ...env, secret: MARKER }, foreign, variant(env, 1)] }))
  ok(out.list().length === 2, 'a stored list holding two envelopes, one with an extra field and one for another form: two are read')
  ok(out.add(variant(env, 2)).ok && !mem.get(KEY)!.includes(MARKER), 'and the next write drops what was not an envelope')
  const failing = openOutbox({ get: () => null, set: () => { throw new Error('quota') } }, DOC)
  const f = (() => { try { return failing.add(env) } catch { return 'THREW' as const } })()
  ok(f !== 'THREW' && !f.ok && f.why === 'storage', 'storage that refuses the write: add says storage, no throw')
  mem.delete(KEY)

  // flush: one pass, scripted answers
  const es = [0, 1, 2, 3, 4].map((i) => variant(env, i))
  for (const e of es) out.add(e)
  const answers: box.PostResult[] = [{ ok: true, n: 1 }, { ok: false, why: 'closed' }, { ok: false, why: 'too-large' }, { ok: false, why: 'rate' }, { ok: true, n: 2 }]
  const sentTo: string[] = []
  const rep = await flush(out, async (e) => { sentTo.push(e.ct); return answers[sentTo.length - 1] })
  ok(rep.sent === 1 && rep.refused.length === 2 && rep.kept === 2 && rep.stopped === 'rate', 'flush: one sent, two permanently refused, and "rate" ends the pass with two kept')
  ok(J(rep.refused.map((r) => r.why)) === J(['closed', 'too-large']) && J(rep.refused.map((r) => r.env)) === J([es[1], es[2]]),
    'the refused are reported with their envelopes, so the respondent can still send them another way')
  ok(J(sentTo) === J(es.slice(0, 4).map((e) => e.ct)), 'in order, oldest first, and nothing was tried after the temporary refusal')
  ok(J(out.list().map((q) => q.env)) === J([es[3], es[4]]), 'what stays queued is the one refused for now and the one not tried')
  for (const q of out.list()) out.remove(q.id)

  // flush: each refusal, alone
  for (const [word, permanent] of [['closed', true], ['too-large', true], ['no-box', true], ['rate', false], ['network', false], ['full', false], ['stamp', false], ['bad-response', false]] as [box.PostWhy, boolean][]) {
    out.add(env)
    const r = await flush(out, async () => ({ ok: false, why: word }))
    ok(permanent
      ? r.refused.length === 1 && r.refused[0].why === word && r.kept === 0 && out.list().length === 0
      : r.refused.length === 0 && r.kept === 1 && r.stopped === word && out.list().length === 1,
    `${word} is ${permanent ? 'permanent: removed and reported' : 'not final: it stays queued'}`)
    for (const q of out.list()) out.remove(q.id)
  }
  out.add(env)
  const thrown = await calm(() => flush(out, async () => { throw new Error('offline') }))
  ok(thrown !== 'THREW' && thrown.kept === 1 && thrown.stopped === 'network', 'a send that throws keeps the response queued (as network)')
  const done = await flush(out, async () => ({ ok: true, n: 9 }))
  ok(done.sent === 1 && done.kept === 0 && out.list().length === 0, 'control: the same response leaves the outbox once it is accepted')

  // the outbox, the client and the mock together
  const b = await mkBox({ bits: 4 })
  const ps = [payload('one'), payload('two'), payload('three')]
  for (const p of ps) out.add(await seal(p, { docId: DOC, pub: collect.pub }))
  mock.failNext(503)
  const down = await flush(out, (e) => box.post(net, b.addr, e))
  ok(down.sent === 0 && down.kept === 3 && mock.count(b.addr) === 0, 'against a relay that is down, a flush sends nothing and keeps all three')
  const up = await flush(out, (e) => box.post(net, b.addr, e))
  ok(up.sent === 3 && up.kept === 0 && mock.count(b.addr) === 3 && out.list().length === 0, 'when it is back, the same flush posts all three and empties the outbox')
  const got: Envelope[] = []
  await box.drain(net, b.key, 0, (items) => { got.push(...items) })
  const opened = await Promise.all(got.map((e) => open(e, { docId: DOC, priv: collect.priv })))
  ok(J(opened) === J(ps), 'and the owner drains and opens exactly those three')
  await box.configure(net, b.key, { ...b.cfg, at: b.cfg.at + 1, closed: true })
  out.add(await sealed('late'))
  const late = await flush(out, (e) => box.post(net, b.addr, e))
  ok(late.refused.length === 1 && late.refused[0].why === 'closed' && late.kept === 0 && mock.count(b.addr) === 3, 'a response still waiting when the box closes is reported as refused, not kept forever')
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
