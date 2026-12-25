#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A picture that is used again is there for everybody.
//
//   node --no-warnings scripts/test-missing-pictures.ts          the ways it was lost
//   node --no-warnings scripts/test-missing-pictures.ts --all    and asking for one, with its limits
//
// A deck is saved without the pictures nothing uses. Ann deletes one, saves and opens the file
// again. Ben's copy still has it; he puts it in again, and his app sent only the mention, as
// both know of the picture. Ann, and everybody who joined after that, had a broken picture for
// good. Real sessions, transport and relay code (lib/live-room.ts).
import { Client, relayOf, settle, sharedDoc, until } from './lib/live-room.ts'
const { pruneUnusedAssets } = await import('../slides/src/assets.ts') as any
const { namedAssets, assetsInUse } = await import('../kernel/src/sync/pictures.ts').catch(() => ({})) as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
console.warn = () => {}
const DATA = 'data:image/png;base64,AAAA'
const pic = (id: string, k = 'K') => ({ id, type: 'image', src: `asset:${k}`, x: 0, y: 0, w: 9, h: 9, rotation: 0, opacity: 1 })
const els = (c: any): any[] => c.doc.slides[0].elements
const sees = (c: any, id: string, k = 'K') => els(c).some((e) => e.id === id) && !!(c.doc.assets?.[k] || c.doc.blobs?.[k])
const all = (cs: any[], id: string, ms = 6000) => until(() => cs.every((c) => sees(c, id)), ms)
/** the file as slides writes it */
const saved = (c: any) => pruneUnusedAssets(c.file())
/** as an older version: it sends a mention and nothing more, and does not answer */
const older = (c: any) => { c.session.host.namesPictures = false; return c }
/** Ann and Ben share a deck with a picture; Ann deletes it, saves and opens the file again */
async function start(big = false) {
  const doc = await sharedDoc(); doc.collab.on = true; delete doc.collab.shared
  const a = new Client(doc).join(), b = new Client(doc).join(); await settle(350)
  a.edit((d: any) => { (d.assets ??= {}).K = big ? DATA + 'A'.repeat(200000) : DATA; if (big) (d.blobs ??= {}).K = { key: 'x'.repeat(43), mime: 'image/png', size: 9 }; els(a).push(pic('one')) })
  await until(() => sees(b, 'one'), 3000)
  const had = b.file() // a copy from when the picture was there
  a.edit(() => { els(a).length = 0 }); await until(() => !els(b).length, 3000); await settle(150)
  const file = saved(a); a.leave()
  return { doc, had, b, file, a: new Client(file).join() }
}

await Promise.all([
  async () => {
    const { doc, a, b, file } = await start()
    const gone = !file.assets?.K; await settle(300)
    b.edit(() => { els(b).push(pic('two')) })
    const n = new Client(doc).join()
    ok(gone && await all([a, b, n], 'two'), 'used again while both are there: whoever saved without it has it, and so has somebody new')
    for (const c of [a, b, n]) c.leave()
  },
  async () => {
    const { a, b } = await start(); await settle(300)
    const was = JSON.parse(JSON.stringify(pic('one'))); b.edit(() => { els(b).push(was) }) // what an undo of the delete does
    ok(await all([a, b], 'one'), 'the other takes the delete back: there too')
    a.leave(); b.leave()
  },
  async () => {
    const { doc, a, b } = await start(), f = b.file(); b.leave()
    const off = new Client(f); off.edit(() => { els(off).push(pic('two')) }); const g = off.file()
    const b2 = new Client(g).join(), n = new Client(doc).join()
    ok(await all([a, b2, n], 'two'), 'used again without a connection: there when that copy comes back')
    for (const c of [a, b2, n]) c.leave()
  },
  async () => {
    const { doc, a, b } = await start(true); await settle(300)
    b.edit(() => { els(b).push(pic('two')) })
    ok(await all([a], 'two') && !!a.doc.blobs?.K && b.session.log.every((o: any) => JSON.stringify(o).length < 70000), 'a large one: as the reference to its bytes, not the bytes')
    a.leave(); b.leave(); void doc
  },
  async () => {
    // Ann, without a connection, deletes the picture, takes that back and deletes it again. Ben puts it in a second place
    const doc = await sharedDoc(); doc.collab.on = true; delete doc.collab.shared; doc.assets = { K: DATA }; doc.slides[0].elements = [pic('one')]
    const a0 = new Client(doc).join(), b = new Client(doc).join(); await settle(400); const f = a0.file(); a0.leave()
    const off = new Client(f), was = JSON.parse(JSON.stringify(pic('one')))
    for (const go of [() => { els(off).length = 0 }, () => { els(off).push(was) }, () => { els(off).length = 0 }]) { off.edit(go); off.session.flush() }
    b.edit(() => { els(b).push(pic('two')) }); b.session.flush(); await settle(200)
    const a = new Client(saved(off)).join(); await settle(900); const n = new Client(doc).join()
    ok(await all([a, b, n], 'two') && !!saved(b).assets?.K, 'deleted twice in a file of its own, and used by somebody else meanwhile: it stays, for everybody')
    for (const c of [a, b, n]) c.leave()
  },
  async () => {
    // bytes of a compression that was taken back, beside the reference to the original
    const { a, b } = await start(true); await settle(300); b.doc.assets = { K: DATA + 'old' }; b.session.shadow = JSON.stringify(b.doc)
    const n = b.session.log.length; b.edit(() => { els(b).push(pic('two')) }); await all([a], 'two')
    ok(b.session.log.slice(n).every((o: any) => o.k !== 'assets.K') && a.doc.assets?.K !== DATA + 'old', 'beside a reference to others the bytes at hand are not sent: they are from before it')
    a.leave(); b.leave()
    // the bytes the reference names, small enough to go: what it points to may be gone
    const s = await start(); await settle(300); s.b.doc.blobs = { K: { key: 'x'.repeat(43), mime: 'image/png', size: 3 } }; s.b.session.shadow = JSON.stringify(s.b.doc)
    s.b.edit(() => { els(s.b).push(pic('two')) })
    ok(await until(() => s.a.doc.assets?.K === DATA, 4000), 'and if they are the ones it names, they are sent')
    s.a.leave(); s.b.leave()
  },
  ...(process.argv.includes('--all') ? [
  async () => {
    // 24 pictures asked for with five there who have them, and by a view-only copy without end
    const doc = await sharedDoc(); doc.collab.on = true; delete doc.collab.shared
    const keys = Array.from({ length: 24 }, (_, i) => `P${i}`), full = { ...doc, assets: Object.fromEntries(keys.map((k) => [k, DATA + k + 'A'.repeat(20000)])), slides: [{ ...doc.slides[0], elements: keys.map((k) => pic(k, k)) }] }
    const have = Array.from({ length: 5 }, () => new Client(full).join()); await settle(800)
    const lacks = new Client({ ...full, assets: {} }).join(), sent = () => have[0].session.log.filter((o: any) => /^assets\./.test(o.k ?? '')).length // edits made for it, by anybody
    const got = await until(() => keys.every((k) => lacks.doc.assets?.[k]), 40000); await settle(1500)
    const once = sent()
    const rd = { ...full, collab: { ...full.collab, role: 'reader' } }; delete rd.collab.ownerPriv; delete rd.collab.writerPriv
    const r = new Client(rd).join(); await settle(500)
    for (let i = 0; i < 40; i++) { r.session.send({ t: 'need', a: r.session.actor, vv: r.session.state.vv, pictures: keys.slice(i % 5, 20 + i % 5) }); await settle(700) }
    const more = sent()
    ok(got && once < 24 * 1.6 && more <= 24 * 4 + 8, `24 pictures, five who have them: sent little more than once (${once} edits), and about four times at most, however often a view-only copy asks (${more})`)
    for (const c of [...have, lacks, r]) c.leave()
  },
  async () => {
    const doc = await sharedDoc(); doc.collab.on = true; delete doc.collab.shared
    const names = [...Array.from({ length: 21 }, (_, i) => `Q${i}`), 'K'], file = { ...doc, slides: [{ ...doc.slides[0], elements: names.map((k) => pic(k, k)) }], fonts: [{ family: 'F', asset: 'builtin:face' }] }
    const b = new Client({ ...file, assets: { K: DATA } }).join(); await settle(400); older(b); const a = new Client(file); a.session.host.namesPictures = true; b.session.host.namesPictures = true; a.join()
    ok(await until(() => !!a.doc.assets?.K, 9000) && !a.session.missingPictures().includes('builtin:face'), 'twenty that nobody has do not keep the next from being asked for, and a built-in face is not missing')
    a.leave(); b.leave()
  },
  async () => {
    const doc = await sharedDoc(); doc.collab.on = true; delete doc.collab.shared; doc.slides[0].elements = []
    const b = new Client({ ...doc, assets: { K: DATA }, slides: [{ ...doc.slides[0], elements: [pic('one')] }] }).join(), a = new Client(doc).join(); await settle(2600)
    a.edit(() => { els(a).push(pic('mine')) })
    ok(await all([a], 'mine', 5000), 'named by an edit of its own: asked for as well')
    a.leave(); b.leave()
  },
  async () => {
    const { a, b, had } = await start(); older(b)
    const others = [had, had, had].map((f) => new Client(f).join()); await settle(1200)
    // each has told where the bytes are kept, as every copy of a big deck does: that is no answer to anybody
    for (const [i, c] of others.entries()) { c.edit((d: any) => { d.blobs = { K: { key: `${i}`.repeat(43), mime: 'image/png', size: 3 } } }); await settle(150) }
    for (const c of [a, ...others]) { delete c.doc.blobs; c.session.shadow = JSON.stringify(c.doc) }
    const n = others.map((c) => c.session.state.vv[c.session.actor] ?? 0)
    b.edit(() => { els(b).push(pic('two')) }); await until(() => els(a).length === 1, 3000)
    const lacked = !sees(a, 'two'), got = await all([a], 'two', 9000); await settle(1500)
    const answers = others.reduce((x, c, i) => x + (c.session.state.vv[c.session.actor] ?? 0) - n[i], 0)
    ok(lacked && got && answers === 1, `a mention from an older version: Ann's copy asks, and one of the three that have it answers (${answers})`)
    for (const c of [a, b, ...others]) c.leave()
  },
  async () => {
    const { doc, a, b } = await start(); older(b); await settle(300)
    b.edit(() => { els(b).push(pic('two')) }); await until(() => els(a).length === 1, 3000); b.leave(); await settle(2500)
    const n = relayOf(doc).frames.length; await settle(5000)
    ok(a.session.missingPictures?.().join() === 'K' && relayOf(doc).frames.length - n <= 3, `nobody there has it: the copy knows which, and does not go on asking (${relayOf(doc).frames.length - n} frames in 5 s)`)
    a.leave()
  },
  async () => {
    const { doc, a, b, had } = await start(); older(b)
    const file = { ...had, collab: { ...had.collab, role: 'reader' } }; delete file.collab.ownerPriv; delete file.collab.writerPriv
    const r = new Client(file).join(); await settle(1200)
    b.edit(() => { els(b).push(pic('two')) }); await until(() => els(a).length === 1, 3000)
    const n = relayOf(doc).frames.filter((f) => f.kind === 'ops').length; await settle(3500)
    ok(!sees(a, 'two') && relayOf(doc).frames.filter((f) => f.kind === 'ops').length === n && !r.session.state.vv[r.session.actor], 'a view-only copy that has it sends nothing')
    r.leave(); const stopped = new Client(had).join(); await settle(100); stopped.leave()
    const m = relayOf(doc).frames.filter((f) => f.kind === 'ops').length
    stopped.session.answerPictures?.(['K']); await settle(1200)
    ok(relayOf(doc).frames.filter((f) => f.kind === 'ops').length === m, 'nor does one whose sharing was stopped')
    a.leave(); b.leave()
  },
  async () => {
    const { doc, a, b } = await start(); await settle(300)
    b.edit((d: any) => { d.title = 'x' }); const n = new Client(doc).join(); await settle(2500)
    ok(!a.doc.assets?.K && a.session.missingPictures?.().length === 0, 'a deleted picture that nothing uses is not brought back')
    // asked for by hand, for something nobody uses
    a.session.send({ t: 'need', a: a.session.actor, vv: a.session.state.vv, pictures: ['K'] }); await settle(1500)
    ok(!a.doc.assets?.K, 'nor when somebody asks for it')
    for (const c of [a, b, n]) c.leave()
  },
  async () => {
    const { doc, a, b } = await start(); await settle(300)
    b.edit(() => { els(b).push(pic('two')) }); await all([a], 'two')
    const n = b.session.log.length, ask = (pictures: any) => a.session.send({ t: 'need', a: a.session.actor, vv: a.session.state.vv, pictures })
    for (let i = 0; i < 12; i++) { ask(['K']); await settle(450) }
    for (const bad of ['K', { length: 9 }, [null, 7, {}, 'x'.repeat(1e5), '__proto__', 'constructor'], Array(5000).fill('K')]) ask(bad)
    await settle(1200); b.edit((d: any) => { d.title = 'still works' })
    ok(b.session.log.length - n <= 5 && await until(() => a.doc.title === 'still works', 3000), `asked for over and over, and for nonsense: at most three times in all (${b.session.log.length - n - 1} edits)`)
    a.leave(); b.leave(); void doc
  },
  ] : []),
].map((f) => f()))
{
  const names = (v: unknown) => [...(namedAssets?.(JSON.stringify(v)) ?? [])].sort().join(' '), key = `sha256-${'a'.repeat(64)}`
  ok(names({ a: 'asset:one', b: { html: '<img src="asset:two">' }, c: { asset: 'three' }, d: { grammarAssetId: 'four' }, e: { src: key }, f: 'no asset here' }) === `four one ${key} three two`, 'every way a document names a picture is known')
  ok([...(assetsInUse?.({ assets: { x: 'asset:no' }, blobs: {}, collab: { sync: 'asset:no' }, revisions: ['asset:old'], pages: ['asset:yes'] }, new Set(['revisions', 'pages']), 'pages') ?? [])].join() === 'yes', 'the sync state and the version history do not count as use')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
