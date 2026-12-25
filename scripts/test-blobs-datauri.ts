#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A malformed data URI in a shared file never throws out of the asset path.
//
//   node scripts/test-blobs-datauri.ts
//
// WHAT THIS PROVES. `dataUriToBytes` (kernel/src/sync/blobs.ts) is documented to
// return null for input it cannot read, and its callers all treat null as "skip
// this asset". It used to call atob and decodeURIComponent unguarded, and both
// throw: bad base64 (InvalidCharacterError) and a stray '%' (URIError). An asset
// is whatever a shared file carries. The live session's offload pass calls it
// on EVERY asset after EVERY flush (kernel/src/sync/session.ts offloadPass), so
// one malformed data URI aborted the whole pass each time: no asset in the deck
// was offloaded again, and each flush left an unhandled rejection behind.
//
// Part 1 holds the function total over hostile bodies, with positive controls.
// Part 2 drives a real SyncSession offload pass with a hostile asset beside a
// good one that must still be uploaded.

const listeners: Record<string, Array<() => void>> = {}
;(globalThis as unknown as { window: unknown }).window = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: number) => clearTimeout(h),
  setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
  clearInterval: (h: number) => clearInterval(h),
  addEventListener: (ev: string, fn: () => void) => { (listeners[ev] ??= []).push(fn) },
}
;(globalThis as unknown as { document: unknown }).document = { hidden: false, addEventListener: () => {} }

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const { dataUriToBytes, bytesToDataUri } = await import('../kernel/src/sync/blobs.ts')

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
/** null, or the error's name if it threw */
function attempt(uri: string): ReturnType<typeof dataUriToBytes> | { threw: string } {
  try { return dataUriToBytes(uri) } catch (e) { return { threw: (e as Error)?.name ?? String(e) } }
}
const show = (r: unknown) => (r && typeof r === 'object' && 'threw' in r ? `threw ${(r as { threw: string }).threw}` : r === null ? 'null' : 'bytes')

console.log('\n=== dataUriToBytes is total ===')
{
  const hostile: Array<[string, string]> = [
    ['bad base64', 'data:image/png;base64,@@not*base64@@'],
    ['base64 with a stray % (percent is not base64)', 'data:image/png;base64,iVBORw0K%GgoAAAANS'],
    ['a lone % in a plain body', 'data:text/plain,100%'],
    ['a truncated percent escape', 'data:text/plain,caf%C3%A'],
    ['a percent escape that is not UTF-8', 'data:text/plain,%E0%A4%A'],
    ['base64 of impossible length', 'data:image/png;base64,A'],
  ]
  for (const [what, uri] of hostile) {
    const r = attempt(uri)
    ok(r === null, `${what}: null, not a throw (${show(r)})`)
  }
  // huge but bounded: a 12 MB malformed body (over MAX_BLOB) is refused quietly
  const huge = 'data:image/png;base64,' + '!'.repeat(12 * 1024 * 1024)
  const rh = attempt(huge)
  ok(rh === null, `a 12 MB malformed base64 body: null, not a throw (${show(rh)})`)

  // positive controls: everything readable still reads
  const bytes = new Uint8Array(300).map((_, i) => (i * 37) & 0xff)
  const good = attempt(bytesToDataUri(bytes, 'image/png')) as { bytes: Uint8Array; mime: string } | null
  ok(!!good && good.mime === 'image/png' && good.bytes.length === 300 && good.bytes.every((b, i) => b === bytes[i]),
    'positive control: a valid base64 data URI round-trips byte for byte')
  const plain = attempt('data:text/plain,a%20b%E2%9C%93') as { bytes: Uint8Array; mime: string } | null
  ok(!!plain && new TextDecoder().decode(plain.bytes) === 'a b✓' && plain.mime === 'text/plain',
    'positive control: a percent-encoded plain body decodes')
  const bare = attempt('data:,hello') as { bytes: Uint8Array; mime: string } | null
  ok(!!bare && bare.mime === 'application/octet-stream' && new TextDecoder().decode(bare.bytes) === 'hello',
    'positive control: no mime defaults to application/octet-stream')
  ok(attempt('https://example.invalid/a.png') === null, 'positive control: not a data URI is null, as before')
  const bigGood = new Uint8Array(9 * 1024 * 1024).fill(7)
  const rbg = attempt(bytesToDataUri(bigGood, 'image/png')) as { bytes: Uint8Array } | null
  ok(!!rbg && rbg.bytes.length === bigGood.length, 'positive control: a valid 9 MB body still decodes in full')
}

console.log('\n=== the session offload pass survives a malformed asset ===')
{
  const { Store } = await import('../slides/src/store.ts')
  const { SyncSession } = await import('../slides/src/sync/session.ts')
  const { newDoc } = await import('../slides/src/model.ts')
  const settle = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const rejections: unknown[] = []
  const onRej = (e: unknown) => { rejections.push(e) }
  process.on('unhandledRejection', onRej)

  const puts: string[] = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const key = new URL(String(input)).pathname.split('/').pop()!
    if (init.method === 'HEAD') return new Response(null, { status: 404 })
    if (init.method === 'PUT') { puts.push(key); return new Response('{"stored":1}', { status: 200 }) }
    return new Response(null, { status: 404 })
  }) as typeof fetch

  const rawKey = new Uint8Array(32).fill(5)
  const good = bytesToDataUri(new Uint8Array(90 * 1024).map((_, i) => (i * 13) & 0xff), 'image/png') // over BLOB_INLINE_MAX: offloaded
  const assets: Record<string, string> = {
    // small malformed ones: not picked for upload, but the planning step reads every asset
    badB64: 'data:image/png;base64,@@@@',
    lonePct: 'data:text/plain,100%',
    // a large malformed one: over the inline limit, so planning sizes it as a candidate
    bigBad: 'data:image/png;base64,' + '%'.repeat(120 * 1024),
    hero: good,
  }
  const doc = newDoc()
  doc.docId = `datauri-${Math.random().toString(36).slice(2, 10)}`
  const store = new Store(doc)
  const sess = new SyncSession(store)
  sess.addTransport(() => ({ kind: 'fake', send() {}, close() {}, writeReady: () => Promise.resolve(),
    blobCreds: () => ({ base: 'http://relay.test', room: 'r', tok: 'tok_0123456789', rawKey }) } as never))
  store.commit(() => { (store.doc as unknown as { assets: Record<string, string> }).assets = assets })
  await settle(400)
  // a second edit: a second pass, which on base threw again
  store.commit(() => { store.doc.title = 'after' })
  await settle(400)

  const blobs = (store.doc as unknown as { blobs?: Record<string, { key: string }> }).blobs ?? {}
  ok(!!blobs.hero?.key, `the good asset beside the malformed ones is still offloaded (blob ref: ${blobs.hero?.key ? 'yes' : 'no'})`)
  ok(puts.length === 1, `exactly one upload, the good asset's (${puts.length})`)
  ok(!blobs.badB64 && !blobs.lonePct && !blobs.bigBad, 'nothing is uploaded or referenced for a malformed asset')
  const st = store.doc as unknown as { assets: Record<string, string> }
  ok(st.assets.badB64 === assets.badB64 && st.assets.lonePct === assets.lonePct && st.assets.bigBad === assets.bigBad,
    'the malformed assets stay inline, untouched')
  ok(rejections.length === 0, `no unhandled rejection from the offload pass (${rejections.length}: ${rejections.map((e) => (e as Error)?.name).join(', ')})`)
  sess.stop?.()
  globalThis.fetch = prevFetch
  process.off('unhandledRejection', onRej)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
