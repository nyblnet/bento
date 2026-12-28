#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A picture nothing names any more is not written into a file.
//
//   node --no-warnings scripts/test-unused-pictures.ts
//
// Deleting an item takes away its mention of the picture, not the picture: it stayed in
// the document's list, and went out with every save and every copy. slides has had the
// rule since #442 (test-slides-assets.ts). Here: spaces and draw, on every path that
// writes a file.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { readFileSync, readdirSync } = await import('node:fs')
// (before the rule there was nothing between the document and the file)
const asItIs = (d: any) => d
const { withoutUnusedAssets = asItIs } = await import('../spaces/src/usedassets.ts').catch(() => ({})) as any
const { withoutUnusedPictures = asItIs } = await import('../draw/src/images.ts') as any
const { inviteCopy, readerCopy: drawReader } = await import('../draw/src/share.ts') as any
const { contentKey } = await import('../draw/src/autosave.ts') as any
const { readerCopy, inviteCopy: inviteTo } = await import('../spaces/src/share.ts') as any
const { docForExport, parseDoc } = await import('../spaces/src/model.ts') as any
const { recoveryOffered } = await import('../spaces/src/restoregate.ts') as any
const { mintCollab } = await import('../kernel/src/sync/online.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const keys = (d: any) => Object.keys(d.assets ?? {}).sort().join(' ')

const png = (n: string) => `data:image/png;base64,iVBORw0KGgo${n}`
/** a copy as the other side reads it */
const copy = (x: any) => JSON.parse(JSON.stringify(x))

console.log('\nspaces: every place that can name one')
{
  const img = (k: string) => ({ id: `b${k}`, type: 'image', src: `asset:${k}` })
  const named: Record<string, (d: any, k: string) => void> = {
    'a picture': (d, k) => d.pages[0].blocks.push(img(k)), 'on another page': (d, k) => d.pages[1].blocks.push(img(k)),
    'a page cover': (d, k) => { d.pages[0].cover = `asset:${k}` }, 'a page icon': (d, k) => { d.pages[0].icon = `asset:${k}` },
    'a clip and its still': (d, k) => d.pages[0].blocks.push({ id: 'v', type: 'video', src: 'https://x.example/v.mp4', poster: `asset:${k}` }),
    'a card of a gallery': (d, k) => d.pages[0].blocks.push({ id: 'c', type: 'columns', cols: [[{ card: { image: `asset:${k}` } }]] }),
    'a page property': (d, k) => { d.pages[0].props = { photo: [`asset:${k}`] } },
    'a template': (d, k) => { d.templates = [{ id: 't', title: 'T', blocks: [img(k)] }] }, 'a page in the Trash': (d, k) => { d.pages.push({ id: 'z', title: 'Z', trashed: { at: 1 }, blocks: [img(k)] }) },
    'a comment': (d, k) => { d.comments = [{ id: 'c', html: `see <img src="asset:${k}">` }] }, 'a footnote': (d, k) => { d.footnotes = { n: { html: `<img src='asset:${k}'>` } } },
    'pasted html': (d, k) => d.pages[0].blocks.push({ id: 'h', type: 'p', html: `<p><img alt="a" src="asset:${k}"></p>` }),
    'html, its signs written as entities': (d, k) => d.pages[0].blocks.push({ id: 'h', type: 'p', html: `&lt;img src=&quot;asset:${k.replace(/&/g, '&amp;')}&quot;&gt;` }),
    'an address in html': (d, k) => d.pages[0].blocks.push({ id: 'h', type: 'p', html: `<a href="#asset:${encodeURIComponent(k)}">` }),
    'a document inside': (d, k) => d.pages[0].blocks.push({ id: 'e', type: 'embed', doc: JSON.stringify({ pages: [{ blocks: [img(k)] }] }) }),
    'a font': (d, k) => { d.fonts = [{ family: 'F', asset: k }] }, 'a design\'s font': (d, k) => { d.designs = { mine: { fonts: { body: `asset:${k}` } } } },
    'a field of a later version': (d, k) => { d.later = { deep: [{ er: { picture: k } }] } }, 'another asset': (d, k) => { d.assets.board = JSON.stringify({ uses: k }) },
    'an earlier version of the space': (d, k) => { d.revisions = [{ at: 1, pages: { p: { blocks: { z: img(k) } } } }] },
  }
  const lost: string[] = [], kept: string[] = []
  for (const key of ['f1abc~2', 'a "q&b" <c> ä/%20']) for (const [where, put] of Object.entries(named)) {
    const d: any = { title: 'd', home: 'p', pages: [{ id: 'p', title: 'P', blocks: [] }, { id: 'q', title: 'Q', blocks: [] }], collab: { room: 'r', sync: { stash: { z: { src: { v: 'asset:gone', r: [1, 'a'] } } }, regs: { '\u001fdoc assets.gone': [1, 'a'] } } }, assets: { [key]: png('used'), gone: png('gone') } }
    put(d, key); const was = JSON.stringify(d), out = copy(withoutUnusedAssets(d))
    if (out.assets?.[key] !== png('used') || JSON.stringify(d) !== was) lost.push(where)
    if (out.assets?.gone) kept.push(where)
    // its bytes are on their way: only a reference is there
    const w = { ...d, assets: { ...d.assets }, blobs: { [key]: { key: 'x', size: 1 }, gone: { key: 'y', size: 1 } } }; delete w.assets[key]
    const o2 = copy(withoutUnusedAssets(w)); if (!o2.blobs?.[key] || o2.blobs.gone) lost.push(`${where}, on its way`)
  }
  const n = Object.keys(named).length
  ok(!lost.length, `named in ${n} places, by two kinds of key, there or on its way: it stays (${lost.join('; ') || 'all'})`)
  ok(!kept.length, `one that only the sync state knows is not written, whatever else there is (${kept.length} times it was)`)
  const doc: any = { title: 'd', home: 'p', pages: [{ id: 'p', title: 'P', blocks: [img('pic')] }], revisions: [{ at: 1, pages: { p: { blocks: { z: img('earlier') } } } }], assets: { pic: png('1'), earlier: png('2'), gone: png('3') } }
  ok(keys(docForExport(doc)) === 'pic' && keys(withoutUnusedAssets(readerCopy({ ...doc, collab: { room: 'r', key: 'k' } }))) === 'pic', 'the document as JSON, and a view-only copy as it is written, have no picture only the history shows')
  ok(withoutUnusedAssets(withoutUnusedAssets(doc)) !== doc && withoutUnusedAssets({ ...doc, assets: { pic: png('1') } }).assets.pic && !('assets' in withoutUnusedAssets({ ...doc, revisions: [], pages: [] })), 'nothing left: no list')
  // a page in the Trash, and one under it: there for whoever can bring it back
  const creds = await mintCollab(), trash: any = { ...doc, revisions: undefined, collab: creds, pages: [doc.pages[0], { id: 'z', title: 'Z', trashed: { at: '2026-01-01T00:00:00Z' }, blocks: [img('earlier'), img('pic')] }, { id: 'y', title: 'Y', parent: 'z', blocks: [img('under')] }], assets: { ...doc.assets, under: png('4') } }
  const inv = await inviteTo(trash, { withHistory: false }), got = [withoutUnusedAssets(trash), withoutUnusedAssets(inv ?? {}), withoutUnusedAssets(readerCopy(trash)), docForExport(trash)].map(keys)
  ok(got.join(' | ') === 'earlier pic under | earlier pic under | pic | pic', `pictures only the Trash shows: in the file and an invite, not in a view-only copy or the document as JSON (${got.join(' | ')})`)
  // a copy of others that was live and has everything now; and a name that is part of another
  const live = { ...readerCopy(trash), assets: { ...trash.assets } }
  ok(keys(withoutUnusedAssets(live)) === 'pic' && keys(withoutUnusedAssets({ ...live, collab: { ...live.collab, role: undefined } })) === 'pic' && keys(withoutUnusedAssets({ ...live, readonly: undefined })) === 'pic', 'nor when somebody who follows live saves their view-only copy')
  const near: any = { ...trash, pages: [{ id: 'p', title: 'P', blocks: [img('img10'), { id: 'h', type: 'p', html: '<a href="#asset%3Aenc">\n<img src="asset:sp.1">' }] }, { ...trash.pages[1], blocks: [img('img1')] }], assets: { img1: png('1'), img10: png('2'), enc: png('3'), 'sp.1': png('4') } }
  ok(keys(docForExport(near)) === 'enc img10 sp.1' && keys(withoutUnusedAssets(near)) === 'enc img1 img10 sp.1', `for others, a name inside a longer one does not count (${keys(docForExport(near))})`)
  const newer = { ...doc, version: 99 }
  ok(withoutUnusedAssets(newer) === newer && withoutUnusedAssets({ ...doc, policy: 'other' }).assets.gone, 'a space of a newer version is written whole')
  const { doc: rec } = parseDoc(JSON.stringify({ ...doc, docId: 'x', format: 'bento/spaces' })) as any, file = parseDoc(JSON.stringify(withoutUnusedAssets(rec))).doc
  ok(!recoveryOffered(JSON.stringify(rec), file) && recoveryOffered(JSON.stringify({ ...rec, title: 'edited' }), file), 'a recovery copy that only has the unused picture more is not offered; one with an edit is')
  // the file was saved after the history was cleared, or its oldest versions were folded
  const { recordRevision } = await import('../spaces/src/history.ts') as any
  const past = parseDoc(JSON.stringify({ ...doc, revisions: undefined, docId: 'x', format: 'bento/spaces', pages: [{ id: 'p', title: 'P', blocks: [img('pic'), img('earlier')] }] })).doc
  recordRevision(past); past.pages[0].blocks.pop(); recordRevision(past)
  const cleared = parseDoc(JSON.stringify(withoutUnusedAssets({ ...past, revisions: undefined }))).doc
  ok(withoutUnusedAssets(past).assets.earlier && !recoveryOffered(JSON.stringify(past), cleared), 'nor is one that still has a history, and the pictures only it shows')
  const half: any = { ...doc, assets: { pic: png('1'), 'a\ud800': png('h'), gone: png('3') } }
  let o: any; try { o = withoutUnusedAssets(half) } catch { /* it cannot be saved */ }
  ok(o?.assets.pic && o.assets['a\ud800'] && !o.assets.gone, 'a key that cannot be written in an address stays, and the space can be saved')
}

console.log('\ndraw: every place that can name one')
{
  const key = (c: string) => `sha256-${c.repeat(64)}`, K = key('a'), G = key('b'), img = (k: string) => ({ id: 'a', kind: 'image', src: k })
  const nest = (k: string, n: number): any => (n ? { id: `g${n}`, kind: 'group', items: [nest(k, n - 1)] } : img(k))
  const named: Record<string, (d: any) => void> = {
    'a picture': (d) => d.pages[0].shapes.push(img(K)), 'on another page': (d) => d.pages[1].shapes.push(img(K)),
    'in a frame in a group, a hundred deep': (d) => d.pages[0].shapes.push(nest(K, 100)),
    'a comment': (d) => { d.comments = { c: { text: `<img src="${K}">` } } }, 'the shape library': (d) => { d.library = { items: [{ shapes: [img(K)] }] } },
    'a field of a later version': (d) => { d.later = { at: `asset:${K}?x` } }, 'another asset': (d) => { d.assets.later = `{"uses":"${K}"}` },
  }
  const lost: string[] = [], kept: string[] = []
  for (const [where, put] of Object.entries(named)) {
    const d: any = { format: 'bento/draw', version: 1, router: 1, title: 'd', docId: 'x', pages: [{ id: 'p', shapes: [] }, { id: 'q', shapes: [] }], assets: { [K]: png('used'), [G]: png('gone') }, collab: { ...(await mintCollab()), on: true, sync: { stash: { z: { src: { v: G, r: [1, 'a'] } } } } } }
    put(d); const was = JSON.stringify(d), files = [withoutUnusedPictures(d), inviteCopy(d, { pub: 'p', priv: 'q', sig: 's' }), drawReader(d)].map(copy)
    // (what a copy for others leaves out by itself, such as comments, takes its picture along)
    if (files[0].assets?.[K] !== png('used') || JSON.stringify(d) !== was) lost.push(where)
    if (files.some((f) => f.assets?.[G])) kept.push(where)
    const o2 = copy(withoutUnusedPictures({ ...d, assets: { later: d.assets.later }, blobs: { [K]: { key: 'x' }, [G]: { key: 'y' } } })); if (!o2.blobs?.[K] || o2.blobs[G]) lost.push(`${where}, on its way`)
  }
  ok(!lost.length && !kept.length, `named in ${Object.keys(named).length} places, there or on its way: it stays (${lost.join('; ') || 'all'}); one nothing names is in no file, invite or view-only copy (${kept.length} times it was)`)
  const d: any = { version: 1, router: 1, pages: [], assets: { [G]: png('gone'), 'font-later': 'kept' } }
  ok(keys(withoutUnusedPictures(d)) === 'font-later' && withoutUnusedPictures({ ...d, version: 99 }).assets[G], 'a key this version does not own stays, and a drawing of a newer version is written whole')
  ok(contentKey({ ...d, modified: 1 } as never) === contentKey(withoutUnusedPictures(d) as never), 'a recovery copy that only has the unused picture more is not offered')
}

console.log('\nleaving it out is no edit')
for (const [app, doc, k, drop] of [
  ['spaces', { docId: 'u1', title: 'd', home: 'p', pages: [{ id: 'p', title: 'P', blocks: [{ id: 'g', type: 'image', src: 'asset:gone' }] }], assets: { gone: png('gone') } }, 'gone', (d: any) => { d.pages[0].blocks = [] }],
  ['draw', { format: 'bento/draw', version: 1, router: 1, docId: 'u2', title: 'd', pages: [{ id: 'p', name: 'P', shapes: [{ id: 'g', kind: 'image', src: `sha256-${'b'.repeat(64)}`, x: 0, y: 0, w: 9, h: 9 }] }], assets: { [`sha256-${'b'.repeat(64)}`]: png('gone') } }, `sha256-${'b'.repeat(64)}`, (d: any) => { d.pages[0].shapes = [] }],
] as Array<[string, any, string, (d: any) => void]>) {
  const { SyncState } = await import(`../${app}/src/sync/crdt.ts`) as any, less = app === 'spaces' ? withoutUnusedAssets : withoutUnusedPictures
  const open = (n: string, d: any, j?: any) => { const c = { d: copy(d), st: j ? SyncState.fromJSON(n, copy(j)) : new SyncState(n) }; c.st.adopt(c.d); return c }
  const edit = (c: any, f: (d: any) => void) => { const was = copy(c.d); f(c.d); return copy(c.st.diff(was, c.d, { text: true })) }
  const A = open('a', doc), B = open('b', doc), del = edit(A, drop); B.st.apply(B.d, del)
  const was = copy(A.d), file = less(A.d); const after = A.st.diff(was, A.d, { text: true }).length
  // the file, opened again: it knows of the picture and lacks it. That is not a delete either
  const R = open('r', file, A.st.toJSON()), first = R.st.diff(copy(R.d), R.d, { text: true }).length; B.st.mergeSnapshot(B.d, copy(R.d), copy(R.st.toJSON()))
  ok(!after && !first && !file.assets && A.d.assets[k] && B.d.assets[k] === png('gone'), `${app}: no edit goes out by saving, nor by opening that file, and a colleague's copy keeps the picture`)
}

console.log('\nrestoring')
{
  const img = (k: string) => ({ id: `b${k}`, type: 'image', src: `asset:${k}` })
  const { Store } = await import('../spaces/src/store.ts') as any, { recordRevision, restoredDoc } = await import('../spaces/src/history.ts') as any, { restoreInto } = await import('../spaces/src/restoregate.ts') as any
  const made = (blocks: any[], assets: any, more = {}) => parseDoc(JSON.stringify({ format: 'bento/spaces', docId: 'r', title: 'd', home: 'p', pages: [{ id: 'p', title: 'P', blocks }], assets, ...more })).doc
  // two versions; the second lacks a picture; saved, opened again, and the first is restored
  const d = made([img('pic'), img('earlier')], { pic: png('1'), earlier: png('2') }); recordRevision(d); d.pages[0].blocks.pop(); recordRevision(d)
  const file = parseDoc(JSON.stringify(withoutUnusedAssets(d))).doc, first = restoredDoc(file, 0)
  ok(first?.pages[0].blocks.length === 2 && keys(withoutUnusedAssets(first)) === 'earlier pic', `spaces: an earlier version, restored from the saved file, has its picture (${keys(first ?? {})})`)
  // a copy kept in this browser, or pasted JSON, that lacks a picture the history here still shows
  const s = new Store(file); restoreInto(s, JSON.stringify(made([img('pic'), img('own')], { pic: png('1'), own: png('9') })), 'back')
  const then = keys(withoutUnusedAssets(s.doc)); s.undo()
  ok(then === 'earlier own pic' && keys(withoutUnusedAssets(s.doc)) === 'earlier pic', `spaces: restoring something without it takes it neither from the history nor from undo (${then})`)
  const K = `sha256-${'a'.repeat(64)}`, G = `sha256-${'b'.repeat(64)}`, { Store: Draw } = await import('../draw/src/store.ts') as any
  const drawing = (k: string) => ({ format: 'bento/draw', version: 1, router: 1, docId: 'r', title: 'd', pages: [{ id: 'p', name: 'P', shapes: [{ id: 'a', kind: 'image', src: k, x: 0, y: 0, w: 9, h: 9 }] }], assets: { [k]: png(k[8]) } })
  const refs = (o: any) => Object.keys(o.blobs ?? {}).sort().join(' ')
  const l = new Store(made([img('hero'), img('big')], { hero: png('old'), big: png('5') }, { blobs: { hero: { key: 'x' }, big: { key: 'y' }, far: { key: 'z' } } })); restoreInto(l, JSON.stringify(made([img('hero')], { hero: png('new'), big: png('5') })), 'back')
  ok(l.doc.assets.hero === png('new') && refs(l.doc) === 'big far', `spaces: a picture changed under its name is the new one, without the reference to the old (${refs(l.doc)})`)
  const over = (on: boolean) => { const w = new Draw({ ...drawing(K), blobs: { [K]: { key: 'x' } }, collab: { on } }); w.replaceDoc({ ...drawing(G), collab: { on } }); return w.doc }
  ok(keys(over(true)) === `${K} ${G}` && refs(over(true)) === K && keys(withoutUnusedPictures(over(true))) === G && !refs(withoutUnusedPictures(over(true))), 'draw, shared: the same; the file has only the one that is shown')
  ok(keys(over(false)) === G && !refs(over(false)), 'draw, not shared: the pictures of the drawing that was replaced are gone, also for whoever joins later')
}

// A write path that takes the kernel's own function would leave the rule out.
console.log('\nevery path that writes a file')
const WRITES = /\b(saveFile|serializeAuto|serializeFile|applyUpdate|applyUpdateInPlace|buildUpdatedFile)\b/
for (const [app, own] of [['spaces', ['save.ts']]] as const) {
  const past: string[] = []
  const look = (dir: string) => { for (const f of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
    if (f.isDirectory()) { look(`${dir}${f.name}/`); continue }
    if (!f.name.endsWith('.ts') || (dir === `../${app}/src/` && (own as readonly string[]).includes(f.name))) continue
    for (const m of readFileSync(new URL(dir + f.name, import.meta.url), 'utf8').matchAll(/import\s*(\*|\{[^}]*\})[^;'"{}]*from\s*'[^']*kernel\/src\/(?:save|update)\.ts'/g)) if (m[1] === '*' || WRITES.test(m[1])) past.push(f.name)
  } }
  look(`../${app}/src/`)
  ok(!past.length, `${app}: none goes past the app's own (${past.join(', ') || 'none'})`)
}
{
  const main = readFileSync(new URL('../draw/src/main.ts', import.meta.url), 'utf8')
  const raw = [...main.matchAll(/\b(?:saveFile|serializeAuto|applyUpdate)\((?!withoutUnusedPictures\()(?!\w+, withoutUnusedPictures\()[^)]*\)/g)].map((m) => m[0])
  if (/JSON\.stringify\((?:store\.doc|shown\(\))/.test(main) || /\} = store\.doc;/.test(main)) raw.push('as JSON')
  const share = readFileSync(new URL('../draw/src/collab.ts', import.meta.url), 'utf8')
  if (/serializeAuto\((?!copy\))|writeCopy\((?!copy\b|inviteCopy\(|readerCopy\()/.test(share)) raw.push('a copy for others')
  ok(!raw.length, `draw: none writes the drawing as it is (${raw.join(', ') || 'none'})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
