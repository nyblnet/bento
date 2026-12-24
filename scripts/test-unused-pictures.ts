#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A picture nothing names any more is not written into a file.
//
//   node --no-warnings scripts/test-unused-pictures.ts
//
// Deleting an item takes away its mention of the picture, not the picture: it stayed in
// the document's list, and went out with every save and every copy. slides has had the
// rule since #442 (test-slides-assets.ts). Here: spaces and draw, and that slides, spaces
// and draw keep the rule on every path that writes a file.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { readFileSync, readdirSync } = await import('node:fs')
const { withoutUnusedAssets } = await import('../spaces/src/assets.ts') as any
const { withoutUnusedPictures } = await import('../draw/src/images.ts') as any
const { inviteCopy, readerCopy } = await import('../draw/src/share.ts') as any
const { mintCollab } = await import('../kernel/src/sync/online.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const keys = (d: any) => Object.keys(d.assets ?? {}).sort().join(' ')

console.log('\nspaces')
{
  const doc: any = {
    title: 'd', home: 'p', fonts: [{ family: 'F', asset: 'face' }], designs: { mine: { fonts: { body: 'asset:designface' } } },
    pages: [{ id: 'p', title: 'P', cover: 'asset:cover', blocks: [
      { id: 'a', type: 'image', src: 'asset:pic' }, { id: 'b', type: 'video', src: 'asset:clip', poster: 'asset:poster' }, { id: 'c', type: 'later', of: { deep: ['asset:unknownfield'] } },
    ] }],
    revisions: [{ at: 1, pages: { p: { blocks: { z: { id: 'z', type: 'image', src: 'asset:earlier' } } } } }],
    collab: { room: 'r', sync: { regs: { '\u001fdoc assets/gone': [1, 'a'] }, stash: { z: { src: { v: 'asset:gone', r: [1, 'a'] } } } } },
    assets: Object.fromEntries(['face', 'designface', 'cover', 'pic', 'clip', 'poster', 'unknownfield', 'earlier', 'gone', 'q"uote'].map((k) => [k, `data:${k}`])),
  }
  const before = JSON.stringify(doc), out = withoutUnusedAssets(doc)
  ok(!('gone' in out.assets) && !('q"uote' in out.assets), 'a picture only the sync state knows is not written')
  ok(keys(out) === 'clip cover designface earlier face pic poster unknownfield', `everything that is named stays: ${keys(out)}`)
  ok(JSON.stringify(doc) === before, 'the open document is as it was: undo finds the picture')
  const { revisions: _r, ...copy } = doc
  ok(!('earlier' in withoutUnusedAssets(copy).assets), 'a copy without the version history has no picture only that history shows')
  ok(withoutUnusedAssets(out) === out && !('assets' in withoutUnusedAssets({ ...copy, pages: [], fonts: [], designs: {} })), 'nothing to leave out: the same document; nothing left: no list')
}

console.log('\ndraw')
{
  const key = (c: string) => `sha256-${c.repeat(64)}`, png = 'data:image/png;base64,iVBORw0KGgo='
  const doc: any = {
    format: 'bento/draw', title: 'd', docId: 'x', pages: [{ id: 'p', shapes: [{ id: 'a', kind: 'image', src: key('a') }] }],
    collab: { ...(await mintCollab()), on: true, sync: { stash: { z: { src: { v: key('b'), r: [1, 'a'] } } } } },
    assets: { [key('a')]: png, [key('b')]: png, later: 'kept: not a key of this version' },
  }
  const before = JSON.stringify(doc), out = withoutUnusedPictures(doc)
  ok(keys(out) === `later ${key('a')}`, 'a deleted picture is not written; one in use is, and so is what a later version keeps there')
  ok(JSON.stringify(doc) === before, 'the open drawing is as it was: undo finds the picture')
  for (const [name, c] of [['invite', inviteCopy(doc, { pub: 'p', priv: 'q', sig: 's' })], ['view-only', readerCopy(doc)]] as const)
    ok(c && key('a') in c.assets && !(key('b') in c.assets), `${name} copy: without it too`)
}

// A write path that takes the kernel's own function would leave the rule out.
console.log('\nevery path that writes a file')
const WRITES = /\b(saveFile|serializeAuto|serializeFile|applyUpdate|applyUpdateInPlace|buildUpdatedFile)\b/
for (const [app, own] of [['slides', ['save.ts', 'update.ts']], ['spaces', ['save.ts']]] as const) {
  const past: string[] = []
  const look = (dir: string) => { for (const f of readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
    if (f.isDirectory()) { look(`${dir}${f.name}/`); continue }
    if (!f.name.endsWith('.ts') || (dir === `../${app}/src/` && (own as readonly string[]).includes(f.name))) continue
    for (const m of readFileSync(new URL(dir + f.name, import.meta.url), 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'[^']*kernel\/src\/(?:save|update)\.ts'/g)) if (WRITES.test(m[1])) past.push(f.name)
  } }
  look(`../${app}/src/`)
  ok(!past.length, `${app}: none goes past the app's own (${past.join(', ') || 'none'})`)
}
{
  const main = readFileSync(new URL('../draw/src/main.ts', import.meta.url), 'utf8')
  const raw = [...main.matchAll(/\b(?:saveFile|serializeAuto|applyUpdate)\((?!withoutUnusedPictures\()(?!\w+, withoutUnusedPictures\()[^)]*\)/g)].map((m) => m[0])
  ok(!raw.length, `draw: none writes the drawing as it is (${raw.join(', ') || 'none'})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
