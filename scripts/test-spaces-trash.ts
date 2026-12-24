#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: the Trash (spaces/src/trash.ts), in node.
//
//   node scripts/test-spaces-trash.ts
//
// A deleted page stays in the file with ONE field on it (`trashed`), and every
// surface that walks the pages has to leave it out. That is the shape's known
// price (trash.ts says why it was paid), so this rig plants one deleted page —
// with a subpage, a tag, an issue, a journal entry, a picture, a footnote and a
// link into it — and asks every surface in turn whether it can see it:
//
//   · the verbs: trash takes the subtree; restore lands under the old parent,
//     or at the top level when that parent was deleted forever or is itself in
//     the Trash; delete forever keeps a separately deleted subpage as its own
//     entry; empty takes everything; each refuses rather than half-does.
//   · the derived index: no tree row, no backlink FROM it, a link TO it still
//     resolving; homePage never lands on it.
//   · every reader: the Store's tree and search set, name resolution, unlinked
//     mentions, tags, views and issues, the graph, journal, embeds, the agent's
//     outline / validate / stats / issues, and the agent verbs.
//   · the copies: a SEALED reading copy and a page exported as a space carry
//     no byte of it (a marker planted in its text, its picture and its
//     footnote is searched for in the serialized output), while a picture a
//     live page shares stays.
//   · undo: one action = one store commit = one ⌘Z.
//   · collaboration: trashing is a field write, so two replicas converge, and a
//     colleague typing in the page while it is deleted keeps every word.
//   · older builds: the field survives parseDoc, Copy JSON and a duplicate
//     untouched, and an index that ignores it (what an older build does) still
//     lists the page — lossless, and readable as an ordinary page.
//
// Mutations, each red here: buildIndex keeping trashed pages in `children`
// (tree rows), fields.ts viewRows on `doc.pages` (view rows), issuesOf on
// `doc.pages` (the board),
// mentions.ts nameIndex on `doc.pages` (name resolution), reading.ts without
// dropTrash (sealed marker), restorePage ignoring a deleted parent (lands in
// the Trash), entryPages counting separate entries (purge takes them).

// --- a browser, reduced to what the module graph touches at import time -----
const lsMap = new Map<string, string>()
const shim = {
  getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
  setItem: (k: string, v: string) => { lsMap.set(k, String(v)) },
  removeItem: (k: string) => { lsMap.delete(k) },
  clear: () => lsMap.clear(),
  key: (i: number) => [...lsMap.keys()][i] ?? null,
  get length() { return lsMap.size },
}
const g = globalThis as unknown as Record<string, unknown>
g.localStorage = shim
g.window = g.window ?? { localStorage: shim, addEventListener() {}, setTimeout, clearTimeout }

// store.ts imports './model' without an extension and the kernel transport
// (reached through share.ts) uses a parameter property: the app's own esbuild
// transform resolves and loads both, as the session rigs do. Registered before
// the dynamic imports below.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

import type { SpacesDoc, Page } from '../spaces/src/model.ts'
const { parseDoc, buildIndex, homePage, docForExport } = await import('../spaces/src/model.ts')
const {
  trashMark, trashedIds, livePages, trashPage, restorePage, purgePage, emptyTrash, trashEntries,
  entryPages, dropTrash, withoutTrash,
} = await import('../spaces/src/trash.ts')
const { Store } = await import('../spaces/src/store.ts')
const { nameIndex, mentionIndex, nameKey } = await import('../spaces/src/mentions.ts')
const { buildTagIndex } = await import('../spaces/src/tags.ts')
const { viewRows, issuesOf } = await import('../spaces/src/fields.ts')
const { journalFor, journalHome, journalsOf } = await import('../spaces/src/journal.ts')
const { viewEmbed } = await import('../spaces/src/embed.ts')
const { readingCopy, readingNeighbours } = await import('../spaces/src/reading.ts')
const { extractSpace } = await import('../spaces/src/portable.ts')
const { duplicateAsNew } = await import('../spaces/src/share.ts')
const {
  outlineDoc, validateDoc, statsDoc, issuesReport, trashReport,
  planTrashPage, planRestorePage, planPurgePage, planEmptyTrash, planUpdatePage, planRemovePage, planNewIssue,
} = await import('../spaces/src/agent.ts')
const { SyncEngine } = await import('../kernel/src/sync/crdt.ts')
const { SPACES_SHAPE } = await import('../spaces/src/sync/crdt.ts')

let failures = 0
let checks = 0
function ok(cond: unknown, msg: string) {
  checks++
  if (cond) console.log(`  ✓ ${msg}`)
  else { failures++; console.error(`  ✗ ${msg}`) }
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const MARK = 'ZZTRASHMARKER'
const PIXEL_GONE = 'data:image/png;base64,R0xHT05FTk9ORUdPTkU=' // only the deleted page uses it
const PIXEL_SHARED = 'data:image/png;base64,U0hBUkVEU0hBUkVE'   // a live page uses it too

/**
 * A space with something on every surface:
 *   Home ─ links (inline + card + embed) to B
 *   B "Project B" ─ C "Notes C" (subpage) ─ E "Deep E"
 *   D "Other"                    · B is an issue, tagged #plan, carries a picture
 *   Journal ─ 2026-12-01 entry      and a footnote only it uses
 */
function fixture(): SpacesDoc {
  const r = parseDoc(JSON.stringify({
    format: 'bento/spaces', version: 1, docId: 'trash-rig', title: 'Trash rig', home: 'p-home',
    assets: { gone: PIXEL_GONE, shared: PIXEL_SHARED },
    footnotes: { only: `${MARK} note`, both: 'a shared note' },
    pages: [
      { id: 'p-home', title: 'Home', blocks: [
        { id: 'h1', type: 'p', html: 'See <a href="#p/p-b">the plan</a> and <a href="#p/p-b/b-plan">its line</a>, mention Project B.[^both]' },
        { id: 'h2', type: 'pagelink', page: 'p-b' },
        { id: 'h3', type: 'embed', page: 'p-b' },
        { id: 'h4', type: 'image', src: 'asset:shared' },
        { id: 'h5', type: 'view', source: { tag: 'plan' } },
      ] },
      { id: 'p-b', title: 'Project B', aliases: ['Plan B'], blocks: [
        { id: 'b-status', type: 'prop', key: 'status', value: 'todo', html: 'Status: Todo' },
        { id: 'b-plan', type: 'p', html: `${MARK} the #plan, see Other.[^only][^both]` },
        { id: 'b-img', type: 'image', src: 'asset:gone' },
        { id: 'b-img2', type: 'image', src: 'asset:shared' },
      ] },
      { id: 'p-c', title: 'Notes C', parent: 'p-b', blocks: [{ id: 'c1', type: 'p', html: 'Under B. Home.' }] },
      { id: 'p-e', title: 'Deep E', parent: 'p-c', blocks: [{ id: 'e1', type: 'p', html: 'Deeper.' }] },
      { id: 'p-d', title: 'Other', blocks: [{ id: 'd1', type: 'p', html: 'Links back to <a href="#p/p-home">Home</a>.' }] },
      { id: 'p-j', title: 'Journal', journalHome: true, blocks: [{ id: 'j1', type: 'p', html: '' }] },
      { id: 'p-day', title: '2026-12-01', parent: 'p-j', journal: '2026-12-01', blocks: [{ id: 'day1', type: 'p', html: 'A day.' }] },
    ],
  }))
  if (!r.ok) throw new Error('fixture did not parse')
  return r.doc
}
const ids = (pages: Page[]) => pages.map((p) => p.id)
const AT = { at: '2026-12-21T10:00:00.000Z', by: 'Ana' }

console.log('the mark')
{
  const p = (trashed: unknown) => ({ id: 'x', title: 'x', blocks: [], trashed }) as unknown as Page
  ok(trashMark(p({ at: 'T', by: 'Ana' }))?.by === 'Ana', 'the canonical { at, by } is read')
  ok(trashMark(p('2026-01-01'))?.at === '2026-01-01', 'a bare ISO string means deleted then')
  ok(trashMark(p(true)) !== null, 'a hand-written `true` means deleted')
  ok([false, null, '', 0, undefined].every((v) => trashMark(p(v)) === null), 'false, null, "", 0 and absent mean not deleted')
  ok(trashMark(p({ at: 'T', by: 'x'.repeat(500) }))!.by!.length === 80, 'a name out of a file is capped')
}

console.log('trash, with subpages')
{
  const doc = fixture()
  const r = trashPage(doc, 'p-b', AT)
  ok(r.ok && r.pages === 3, `B goes with C and E (${JSON.stringify(r)})`)
  ok(JSON.stringify(doc.pages.find((p) => p.id === 'p-b')!.trashed) === JSON.stringify(AT), 'one field on B: { at, by }')
  ok(!('trashed' in doc.pages.find((p) => p.id === 'p-c')!), 'the subpages carry nothing of their own')
  ok(doc.pages.find((p) => p.id === 'p-c')!.parent === 'p-b', 'nothing moved: parent untouched')
  ok(ids(doc.pages).join() === 'p-home,p-b,p-c,p-e,p-d,p-j,p-day', 'nothing moved: document order untouched')
  ok([...trashedIds(doc)].sort().join() === 'p-b,p-c,p-e', 'trashedIds: B and everything under it')
  ok(ids(livePages(doc)).join() === 'p-home,p-d,p-j,p-day', 'livePages: the rest, in order')
  const again = trashPage(doc, 'p-c', AT)
  ok(!again.ok && again.err === 'in-trash', 'a page already in the Trash is refused')
  const dry = clone(fixture())
  trashPage(dry, 'p-b', AT, true)
  ok(!trashedIds(dry).size, 'dry: answers without writing')
  ok(!trashPage(doc, 'nope', AT).ok, 'an unknown page is refused')
}

console.log('the last page outside the Trash')
{
  const doc = fixture()
  for (const id of ['p-b', 'p-d', 'p-j']) trashPage(doc, id, AT)
  const r = trashPage(doc, 'p-home', AT)
  ok(!r.ok && r.err === 'last-page', 'trashing the last live page is refused')
  ok(homePage(doc)?.id === 'p-home', 'and home is still home')
  const d2 = fixture(); d2.home = 'p-b'; trashPage(d2, 'p-b', AT)
  ok(homePage(d2)?.id === 'p-home', 'home naming a deleted page lands on the first live page instead')
}

console.log('the index')
{
  const doc = fixture()
  trashPage(doc, 'p-b', AT)
  const ix = buildIndex(doc)
  const inTree = [...ix.children.values()].flat().map((p) => p.id)
  ok(!inTree.some((id) => ['p-b', 'p-c', 'p-e'].includes(id)), `no tree row for B, C or E (${inTree.join()})`)
  ok(ix.page.has('p-b') && ix.block.has('b-plan'), 'B still resolves — a link to it can open it')
  ok(!(ix.backlinks.get('p-d') ?? []).length && !(ix.backlinks.get('p-home') ?? []).some((r) => r.pageId === 'p-c'),
    'a deleted page links to nothing: no backlink FROM B or C')
  ok((ix.backlinks.get('p-b') ?? []).length >= 2, 'links TO B are still known (the Trash counts them before Delete forever)')
  ok(ix.trashed.size === 3, 'index.trashed holds the whole entry')
  const s = new Store(doc)
  ok(s.tree().map((n) => n.page.id).join() === 'p-home,p-d,p-j,p-day', `Store.tree(): the sidebar, without the Trash (${s.tree().map((n) => n.page.id)})`)
  ok(ids(s.live()).join() === 'p-home,p-d,p-j,p-day', 'Store.live(): what ⌘K, ⌘F, the pickers and bento.search walk')
  // a cycle in the deleted part ends, and leaves the live part alone
  const cyc = fixture()
  cyc.pages.find((p) => p.id === 'p-b')!.parent = 'p-e'
  trashPage(cyc, 'p-c', AT)
  ok([...trashedIds(cyc)].sort().join() === 'p-b,p-c,p-e', 'a parent cycle through a deleted page terminates, and takes the cycle')
}

console.log('every reader leaves it out')
{
  // CONTROLS first: each surface DOES see the page before it is deleted, so a
  // pass below is a surface leaving it out rather than never having seen it
  const live = fixture()
  const binned = new Set(['p-b', 'p-c', 'p-e'])
  const sees = (men: Map<string, Array<{ pageId: string; fromPage: string }>>) =>
    [...men.values()].flat().some((m) => binned.has(m.pageId) || binned.has(m.fromPage))
  ok(nameIndex(live).byName.get(nameKey('Project B')) === 'p-b' && nameIndex(live).byName.get(nameKey('Plan B')) === 'p-b',
    'control: [[Project B]] and its alias resolve while it is live')
  ok(sees(mentionIndex(live)), 'control: mentions of it and from its subpage are found while it is live')
  ok(buildTagIndex(live).tags.has('plan') && viewRows(live, { tag: 'plan' }).length === 1 && issuesOf(live).some((r) => r.page.id === 'p-b'),
    'control: its tag, its view row and its issue are there while it is live')

  const doc = fixture()
  trashPage(doc, 'p-b', AT)
  ok(!nameIndex(doc).byName.has(nameKey('Project B')) && !nameIndex(doc).byName.has(nameKey('Plan B')),
    '[[Project B]] and its alias resolve to nothing')
  ok(!sees(mentionIndex(doc)), 'unlinked mentions: none FROM a deleted page, none OF one')
  ok(!buildTagIndex(doc).tags.has('plan'), '#plan is gone with the only page carrying it')
  ok(viewRows(live, { has: 'status' }).some((r) => r.page.id === 'p-b') && viewRows(live, { under: 'p-b' }).length === 2,
    'control: a view by field and a view of B\'s subtree see it while it is live')
  ok(viewRows(doc, { tag: 'plan' }).length === 0 && !viewRows(doc).some((r) => r.page.id === 'p-b'), 'views: no row for it')
  ok(!viewRows(doc, { has: 'status' }).some((r) => r.page.id === 'p-b') && viewRows(doc, { under: 'p-b' }).length === 0,
    'views by field or by subtree: no row for it or its subpages either')
  ok(!issuesOf(doc).some((r) => r.page.id === 'p-b'), 'issuesOf: a deleted issue is on no board')
  const v = viewEmbed(doc.pages[0].blocks.find((b) => b.id === 'h3')!, doc)
  ok(!v.ok && v.why === 'trashed' && v.page?.id === 'p-b', 'an embed of it shows a placeholder, not its content')
  const nb = readingNeighbours(doc, 'p-home')
  ok(nb.next?.id === 'p-d', 'reading order skips it')
  const j = fixture()
  trashPage(j, 'p-day', AT)
  ok(!journalFor(j, '2026-12-01') && !journalsOf(j).length, 'journal: a deleted entry is not that day\'s entry')
  trashPage(j, 'p-j', AT)
  ok(!journalHome(j), 'journal: a deleted Journal page is not where new days go')
}

console.log('the agent surface')
{
  const doc = fixture()
  trashPage(doc, 'p-b', AT)
  const o = outlineDoc(doc)
  ok(!o.tree.some((n) => ['p-b', 'p-c', 'p-e'].includes(n.id)) && o.inTrash === 3 && o.pages === 4,
    `outline() leaves the Trash out and counts it apart (${o.pages} pages, ${o.inTrash} in Trash)`)
  const o2 = outlineDoc(doc, { trashed: true })
  const b = o2.tree.find((n) => n.id === 'p-b')
  ok(b?.trashed === true && b.depth === 0 && o2.tree.find((n) => n.id === 'p-e')?.depth === 2,
    'outline({ trashed: true }) lists the entry, marked, with its subpages under it')
  const v = validateDoc(doc)
  const codes = v.findings.map((f) => f.code)
  ok(codes.includes('in-trash') && codes.filter((c) => c === 'link-to-trash').length === 3,
    `validate(): the entry (info) and the three live links into it (${codes.filter((c) => c.includes('trash')).join()})`)
  ok(!codes.includes('broken-link'), 'a link to a deleted page is not reported as broken: it still resolves')
  ok(statsDoc(doc).trashed === 3 && statsDoc(doc).pages === 7, 'stats(): the Trash still weighs, and says how much of it there is')
  ok(issuesReport(fixture()).some((r) => r.id === 'p-b') && !issuesReport(doc).some((r) => r.id === 'p-b'),
    'issues(): on the backlog while live (control), not once deleted')
  const rep = trashReport(doc)
  ok(rep.length === 1 && rep[0].id === 'p-b' && rep[0].subpages === 2 && rep[0].by === 'Ana' && rep[0].bytes > PIXEL_GONE.length,
    `bento.trash(): the entry, who, how many, and what it weighs (${JSON.stringify(rep[0])})`)

  const d = fixture()
  const p1 = planTrashPage(d, 'p-b', { by: 'Bo' })
  ok(p1.ok && !trashedIds(d).size, 'planTrashPage: plans without writing')
  if (p1.ok) p1.apply()
  ok(trashMark(d.pages[1])?.by === 'Bo' && trashedIds(d).size === 3, 'and applies as the editor does')
  const up = planUpdatePage(d, 'p-d', { parent: 'p-c' })
  ok(!up.ok && up.err === 'in-trash', 'updatePage refuses to move a page under a deleted one')
  const raw = planUpdatePage(d, 'p-d', { trashed: true })
  ok(!raw.ok, 'updatePage refuses `trashed`: the verbs keep the rules')
  const ni = planNewIssue(d, { parent: 'p-c', title: 'x' })
  ok(!ni.ok, 'newIssue refuses a parent in the Trash')
  const p2 = planRestorePage(d, 'p-c')
  ok(!p2.ok && p2.err === 'not-in-trash', 'restorePage on a subpage says to restore the entry')
  const p3 = planRestorePage(d, 'p-b')
  ok(p3.ok && p3.parent === '' && p3.pages === 3, 'restorePage plans the whole entry back')
  if (p3.ok) p3.apply()
  ok(!trashedIds(d).size, 'and applies')
  for (const id of ['p-b', 'p-d', 'p-j']) { const p = planTrashPage(d, id); if (p.ok) p.apply() }
  // removePage on an entry re-homed its subpages a level up — out of the
  // Trash, back into the space — unless it was told to take them
  const back = planRemovePage(d, 'p-b')
  ok(!back.ok && back.err === 'in-trash', 'removePage on a Trash entry refuses to bring its subpages back out')
  ok(trashedIds(d).has('p-c') && trashedIds(d).has('p-e'), '…and they are still in the Trash')
  const alive = planRemovePage(d, 'p-c')
  ok(alive.ok, 'control: removePage on a page that is in the Trash only by its parent still plans')
  const rm = planRemovePage(d, 'p-home')
  ok(!rm.ok && rm.err === 'last-page', 'removePage refuses to leave only the Trash')
  const pp = planPurgePage(d, 'p-d')
  ok(pp.ok && pp.removed.join() === 'p-d', 'purgePage plans one entry')
  if (pp.ok) pp.apply()
  const pe = planEmptyTrash(d)
  ok(pe.ok && pe.removed.length === 5, `emptyTrash plans every page in the Trash (${pe.ok ? pe.removed.join() : ''})`)
  if (pe.ok) pe.apply()
  ok(ids(d.pages).join() === 'p-home', 'and empties it')
}

console.log('restore: back where it was, or the top level')
{
  const doc = fixture()
  trashPage(doc, 'p-c', AT)
  ok(trashEntries(doc)[0].restoresUnder === 'p-b', 'the panel says it goes back under B')
  const r = restorePage(doc, 'p-c')
  ok(r.ok && r.parent === 'p-b' && doc.pages.find((p) => p.id === 'p-c')!.parent === 'p-b' && !trashedIds(doc).size,
    'back under its old parent, with E, in its old place')
  // the parent is gone for good
  const d2 = fixture()
  trashPage(d2, 'p-c', AT)
  trashPage(d2, 'p-b', { at: '2026-12-21T11:00:00.000Z' })
  ok(trashEntries(d2).map((e) => e.page.id).join() === 'p-b,p-c', 'two entries, newest first')
  ok(trashEntries(d2).find((e) => e.page.id === 'p-b')!.subpages === 0, 'B\'s count leaves out C, deleted on its own')
  ok(trashEntries(d2).find((e) => e.page.id === 'p-c')!.restoresUnder === '', 'C would land at the top: its parent is in the Trash')
  const pr = purgePage(d2, 'p-b')
  ok(pr.ok && pr.removed.join() === 'p-b', 'Delete forever takes B only — C is its own entry')
  ok(trashMark(d2.pages.find((p) => p.id === 'p-c')) && !d2.pages.find((p) => p.id === 'p-c')!.parent,
    'C stays in the Trash, at the top level now')
  const r2 = restorePage(d2, 'p-c')
  ok(r2.ok && r2.parent === '' && !d2.pages.find((p) => p.id === 'p-c')!.parent && d2.pages.find((p) => p.id === 'p-e')!.parent === 'p-c',
    'restored with nowhere to go back to: top level, its own subpage with it')
  // the parent still in the Trash
  const d3 = fixture()
  trashPage(d3, 'p-c', AT); trashPage(d3, 'p-b', AT)
  const r3 = restorePage(d3, 'p-c')
  ok(r3.ok && r3.parent === '' && !trashedIds(d3).has('p-c'), 'a parent still in the Trash: top level, not back into the Trash')
  ok(!restorePage(d3, 'p-d').ok, 'restoring a page that is not deleted is refused')
  // home
  const d4 = fixture(); d4.home = 'p-b'
  trashPage(d4, 'p-b', AT); emptyTrash(d4)
  ok(!d4.home && !d4.pages.some((p) => ['p-b', 'p-c', 'p-e'].includes(p.id)), 'empty: the pages and a home naming them go')
  ok(emptyTrash(d4).ok && (emptyTrash(d4) as { removed: string[] }).removed.length === 0, 'emptying an empty Trash is a no-op')
}

console.log('a SEALED reading copy carries no byte of it')
{
  const doc = fixture()
  doc.pages[1].comments = [{ id: 'cm', author: 'x', at: 'T', text: 'x' }]
  trashPage(doc, 'p-b', AT)
  const before = JSON.stringify(doc)
  const copy = readingCopy(doc)
  const text = JSON.stringify(copy)
  ok(JSON.stringify(doc) === before, 'the open document is untouched')
  ok(!text.includes(MARK), 'the marker in its text and its footnote is nowhere in the copy')
  ok(!text.includes(PIXEL_GONE) && !text.includes('"gone"'), 'a picture only it used is gone')
  ok(text.includes(PIXEL_SHARED), 'a picture a live page shares stays')
  ok(!copy.footnotes?.only && copy.footnotes?.both === 'a shared note', 'a footnote only it used is gone, a shared one stays')
  ok(!copy.pages.some((p) => ['p-b', 'p-c', 'p-e'].includes(p.id)), 'no page of the entry')
  ok(!text.includes('p-b'), 'not even its id: links are unwrapped to their words, a card and an embed dropped')
  const home = copy.pages.find((p) => p.id === 'p-home')!
  ok(home.blocks[0].html!.startsWith('See the plan and its line'), `a link becomes its own words (${home.blocks[0].html})`)
  ok(!home.blocks.some((b) => b.type === 'pagelink' || b.type === 'embed'), 'the card and the embed are dropped')
  ok(copy.readonly === true, 'still a reading copy')
}

console.log('export page as a space leaves it behind')
{
  const doc = fixture()
  doc.pages.find((p) => p.id === 'p-c')!.parent = 'p-home'
  doc.pages.find((p) => p.id === 'p-e')!.parent = 'p-c'
  trashPage(doc, 'p-c', AT)
  const out = extractSpace(doc, 'p-home', { subtree: true, docId: 'x' }).doc
  ok(!out.pages.some((p) => p.id === 'p-c' || p.id === 'p-e'), 'a deleted subpage does not travel')
  trashPage(doc, 'p-b', AT)
  const out2 = JSON.stringify(extractSpace(doc, 'p-home', { subtree: true, docId: 'y' }).doc)
  ok(!out2.includes(MARK) && !out2.includes(PIXEL_GONE), 'nor anything only a deleted page held')
  const own = extractSpace(doc, 'p-b', { subtree: true, docId: 'z' }).doc
  ok(own.pages.some((p) => p.id === 'p-b'), 'exporting the deleted page itself, on purpose, still works')
  // …and arrives as an ORDINARY page: carrying the mark across handed over a
  // file whose every page was deleted, with an empty tree
  ok(!trashedIds(own).size && own.pages.every((p) => !('trashed' in p)), `…as a live page, not a file of Trash (${[...trashedIds(own)].join()})`)
  ok(buildIndex(own).children.get('')?.[0]?.id === 'p-b', '…the root of its own tree')
  // a subpage deleted on its OWN stays behind, as it would from a live page
  const sep = fixture()
  trashPage(sep, 'p-e', AT)
  trashPage(sep, 'p-b', AT)
  const sepOut = extractSpace(sep, 'p-b', { subtree: true, docId: 'w' })
  ok(sepOut.doc.pages.map((p) => p.id).join() === 'p-b,p-c' && sepOut.stats.pages === 2,
    `…without a subpage that was deleted on its own (${sepOut.doc.pages.map((p) => p.id).join()})`)
  const w = withoutTrash(doc)
  ok(w !== doc && doc.pages.length === 7 && w.pages.length === 4, 'withoutTrash copies; the document keeps its Trash')
  ok(withoutTrash(fixture()).pages.length === 7, 'and costs nothing when the Trash is empty')
  const d = clone(doc)
  const got = dropTrash(d)
  ok(got.pages === 3 && got.assets === 1 && got.notes === 1, `dropTrash reports what it took (${JSON.stringify(got)})`)
}

console.log('one action, one undo')
{
  const s = new Store(fixture())
  const at = () => [...s.index.trashed].sort().join()
  s.commit(() => { trashPage(s.doc, 'p-b', AT) })
  ok(at() === 'p-b,p-c,p-e', 'trash: one commit')
  s.undo()
  ok(at() === '' && s.tree().some((n) => n.page.id === 'p-b'), '⌘Z: back in the tree')
  s.redo()
  s.commit(() => { restorePage(s.doc, 'p-b') })
  ok(at() === '', 'restore: one commit')
  s.undo()
  ok(at() === 'p-b,p-c,p-e', '⌘Z: back in the Trash')
  s.commit(() => { purgePage(s.doc, 'p-b') })
  ok(!s.doc.pages.some((p) => p.id === 'p-b'), 'delete forever: one commit')
  s.undo()
  ok(s.doc.pages.some((p) => p.id === 'p-b') && at() === 'p-b,p-c,p-e', '⌘Z: back, still in the Trash')
  s.commit(() => { emptyTrash(s.doc) })
  s.undo()
  ok(at() === 'p-b,p-c,p-e', 'empty trash: one ⌘Z brings it all back')
  ok(entryPages(s.doc, 'p-b').join() === 'p-b,p-c,p-e', 'entryPages: the entry, in document order')
}

console.log('collaboration: a field write, so it converges')
{
  type Doc = SpacesDoc
  class Replica {
    doc: Doc; state: InstanceType<typeof SyncEngine>; shadow: string
    constructor(actor: string, doc: Doc) {
      this.doc = doc; this.state = new SyncEngine(actor, SPACES_SHAPE); this.state.adopt(this.doc as never)
      this.shadow = JSON.stringify(this.doc)
    }
    mutate(fn: (d: Doc) => void) {
      fn(this.doc)
      const ops = this.state.diff(JSON.parse(this.shadow), this.doc as never, { text: true })
      this.shadow = JSON.stringify(this.doc)
      return ops
    }
    receive(ops: unknown) { this.state.apply(this.doc as never, ops as never); this.shadow = JSON.stringify(this.doc) }
  }
  const base = fixture()
  const a = new Replica('aaaa', clone(base))
  const b = new Replica('bbbb', clone(base))
  // A deletes Project B while B types in it
  const opsA = a.mutate((d) => { trashPage(d, 'p-b', AT) })
  const opsB = b.mutate((d) => {
    const blk = d.pages.find((p) => p.id === 'p-b')!.blocks.find((x) => x.id === 'b-plan')!
    blk.html = blk.html + ' Added while it was being deleted.'
  })
  a.receive(opsB); b.receive(opsA)
  const strip = (d: Doc) => JSON.stringify(d.pages)
  ok(strip(a.doc) === strip(b.doc), 'both replicas converge')
  ok(trashedIds(a.doc).has('p-b') && trashedIds(b.doc).has('p-b'), 'the page is in the Trash on both')
  ok(a.doc.pages.find((p) => p.id === 'p-b')!.blocks.find((x) => x.id === 'b-plan')!.html!.includes('Added while it was being deleted.'),
    'and the colleague\'s words are in it, on both — Restore brings them back')
  // concurrent restore and delete-again from two sides still converge
  const o1 = a.mutate((d) => { restorePage(d, 'p-b') })
  const o2 = b.mutate((d) => { const p = d.pages.find((x) => x.id === 'p-b')!; p.trashed = { at: '2026-12-21T12:00:00.000Z', by: 'Bo' } })
  a.receive(o2); b.receive(o1)
  ok(strip(a.doc) === strip(b.doc), 'a concurrent restore and re-delete converge on one answer')
}

console.log('older builds: lossless, and readable as an ordinary page')
{
  const doc = fixture()
  trashPage(doc, 'p-b', AT)
  const reparsed = parseDoc(JSON.stringify(doc))
  ok(reparsed.ok && JSON.stringify(reparsed.doc.pages[1].trashed) === JSON.stringify(AT),
    'parseDoc keeps the field — the same unknown-key path every older build runs')
  ok(JSON.stringify(docForExport(doc).pages[1].trashed) === JSON.stringify(AT), 'Copy document JSON keeps it')
  ok(JSON.stringify(duplicateAsNew(doc, 'dup').pages[1].trashed) === JSON.stringify(AT), 'a duplicate (the owner\'s own copy) keeps it')
  // What an older build's index is: the tree by `parent`, the field unread.
  const older = new Map<string, string[]>()
  for (const p of doc.pages) {
    const k = p.parent ?? ''
    older.set(k, [...(older.get(k) ?? []), p.id])
  }
  ok((older.get('') ?? []).includes('p-b') && (older.get('p-b') ?? []).includes('p-c'),
    'an index that ignores the field shows B where it always was, with C under it')
  const restored = clone(doc); restorePage(restored, 'p-b')
  const plain = fixture()
  ok(JSON.stringify(restored.pages) === JSON.stringify(plain.pages), 'restore is deleting the key: byte-identical to never having been deleted')
}

// ---- a deleted page named outside a link: relations, views, types, templates
{
  const { planGraft } = await import('../spaces/src/portable.ts')
  const { pageToDeck } = await import('../spaces/src/todeck.ts')
  const { withoutTrash } = await import('../spaces/src/trash.ts')
  const r = parseDoc(JSON.stringify({
    format: 'bento/spaces', version: 1, docId: 'd-x', title: 'T', home: 'home',
    fields: [{ key: 'rel', label: 'Rel', vt: 'relation' }, { key: 'rs', label: 'Scoped', vt: 'relation', to: { under: 'secret' } }],
    types: { 'ty-a': { name: 'A', overview: 'secret', parent: 'secret' } },
    templates: [{ id: 't1', name: 'T1', blocks: [{ id: 'tb', type: 'pagelink', page: 'secret', html: '<a href="#p/secret">ZZSECRET</a>' }] }],
    footnotes: { 1: 'note <a href="#p/secret">its words</a>' },
    pages: [
      { id: 'secret', title: 'ZZSECRET', trashed: { at: '2026-12-01T00:00:00Z' }, blocks: [{ id: 's1', type: 'p', html: 'ZZBODY' }] },
      { id: 'home', title: 'Home', blocks: [
        { id: 'pr', type: 'prop', key: 'rel', value: ['secret', 'other'], html: 'Rel: [[ZZSECRET]], [[Other]]' },
        { id: 'b1', type: 'p', html: 'see[^1]' },
        { id: 'b4', type: 'view', html: 'v', source: { under: 'secret' }, filter: { where: [{ key: 'rel', op: 'is', v: 'secret' }] } },
      ] },
      { id: 'other', title: 'Other', blocks: [] },
    ],
  }))
  const doc = (r as { doc: SpacesDoc }).doc
  const before = JSON.stringify(doc)
  for (const [name, out] of [['a reading copy', readingCopy(doc)], ['a page exported as a space', extractSpace(doc, 'home', { docId: 'n' }).doc]] as const) {
    const json = JSON.stringify(out)
    ok(!/ZZ|"secret|p\/secret/.test(json), `${name} names a deleted page nowhere: relation, view, filter, scope, type, template or footnote`)
    const prop = out.pages.find((p) => p.id === 'home')!.blocks.find((b) => b.id === 'pr') as { value?: unknown; html?: string }
    ok(json.includes('note its words') && prop.html!.startsWith('Rel: ') && !prop.html!.includes('ZZ'), `…and ${name} keeps a link's own words and the relation's other pages`)
    ok(JSON.stringify((out.pages.find((p) => p.id === 'home')!.blocks.find((b) => b.id === 'b4') as { source?: unknown }).source) !== '{}', '…a view scoped to it shows nothing, rather than every page')
  }
  ok(JSON.stringify(readingCopy(doc).pages.find((p) => p.id === 'home')!.blocks.find((b) => b.id === 'pr')) === JSON.stringify({ id: 'pr', type: 'prop', key: 'rel', value: ['other'], html: 'Rel: [[Other]]' }), 'the relation keeps the page that is still there, by id and by title')
  ok(JSON.stringify(doc) === before, 'the space itself is untouched')
  const renamed = clone(doc); renamed.pages.find((p) => p.id === 'other')!.title = 'New name'
  const deck = JSON.stringify(pageToDeck(withoutTrash(renamed), 'home').doc)
  ok(deck.includes('New name') && !deck.includes('ZZ') && !deck.includes('[['), 'a page as slides says a relation as its pages are called now')
  const plan = planGraft(doc, { ...clone(doc), docId: 'd-y' })
  ok(plan.pages.length === 2 && plan.pages[0].title === 'Home' && !JSON.stringify(plan).includes('ZZ'), 'an imported space leaves its Trash behind, and opens on a live page')
}

// ---- the second review: names that outlive the page, and the odd corners
{
  const load = (extra: Record<string, unknown>, blocks: unknown[], more: unknown[] = []): SpacesDoc => (parseDoc(JSON.stringify({
    format: 'bento/spaces', version: 1, docId: 'd-z', title: 'T', home: 'home', fields: [{ key: 'rel', label: 'Rel', vt: 'relation' }], ...extra,
    pages: [{ id: 'home', title: 'Home', blocks }, { id: 'other', title: 'Other', blocks: [] },
      { id: 'secret', title: 'ZZSECRET', trashed: { at: '2026-12-01T00:00:00Z' }, blocks: [{ id: 's1', type: 'p', html: 'ZZBODY[^s]' }, { id: 's2', type: 'image', src: 'asset:pic' }] }, ...more],
  })) as { doc: SpacesDoc }).doc
  const names = (d: SpacesDoc) => JSON.stringify([readingCopy(d), extractSpace(d, 'home', { docId: 'n' }).doc])
  const rel = { id: 'r', type: 'prop', key: 'rel', value: ['secret', 'other'], html: 'Rel: [[ZZSECRET]], [[Other]]' }
  const card = { id: 'c', type: 'pagelink', page: 'secret', html: '<a href="#p/secret">ZZSECRET</a>' }

  const purged = load({}, [rel, card, { id: 'l', type: 'p', html: '<a href="#p/secret">words</a>' }]); emptyTrash(purged)
  ok(!/ZZ|secret/.test(names(purged)) && names(purged).includes('words'), 'a page deleted FOREVER is named in no copy either: relation, card or link')
  ok(!/"secret"/.test(names(load({}, [{ id: 'v', type: 'view', html: 'v', filter: { is: { rel: ['secret'] } } }]))), 'a filter by value (`filter.is`) names it no longer')
  const per = load({ periods: { p1: { label: 'P', from: '2026-01-01', to: '2026-01-14', source: { under: 'secret' }, filter: { where: [{ key: 'rel', op: 'is', v: 'secret' }] } } } }, [])
  const was = JSON.stringify(per)
  ok(!/"secret"/.test(names(per)) && JSON.stringify(per) === was, 'nor does a period, and the space keeps its own')
  ok(!!readingCopy(load({ templates: [{ id: 't', name: 'n', blocks: [null, 7] }] }, [])), 'a malformed template block does not stop a copy')
  const tpl = readingCopy(load({ assets: { pic: 'data:image/png;base64,AA==', cov: 'data:image/png;base64,AB==' }, footnotes: { s: 'note' }, templates: [{ id: 't', name: 'n', cover: 'asset:cov', blocks: [{ id: 'x', type: 'image', src: 'asset:pic' }, { id: 'y', type: 'p', html: 'a[^s]' }] }] }, []))
  ok(!!tpl.assets?.pic && !!tpl.assets?.cov && !!tpl.footnotes?.s, 'a template keeps the picture and the note it shares with a deleted page')
  const two = load({}, [], [{ id: 'sec2', title: 'ZZSEC2', trashed: { at: '2026-12-01T00:00:00Z' }, blocks: [] }])
  two.pages.find((p) => p.id === 'secret')!.blocks.push({ id: 'q', type: 'prop', key: 'rel', value: ['sec2'], html: 'Rel: [[ZZSEC2]]' } as never)
  const out = extractSpace(two, 'secret', { docId: 'n' }).doc
  ok(out.pages.length === 1 && !out.pages[0].trashed && JSON.stringify(out).includes('ZZBODY') && !/ZZSEC2|sec2/.test(JSON.stringify(out)), 'a deleted page exported on purpose names no other deleted page')
  ok(!/ZZ|"secret"/.test(names(load({ fields: [] }, [rel]))), 'a relation whose field is no longer declared')
  ok(!/p\/secret/.test(names(load({}, [{ id: 'l', type: 'p', html: "<A class=x HREF='#p/secret/s1'>a</A> <a href=\"#p/secret\">b</a>" }]))), 'a link, however its tag is spelled')
  const clash = readingCopy(load({}, [{ id: 'v', type: 'view', html: 'v', source: { under: 'secret' } }], [{ id: 'gone', title: 'Real', blocks: [] }]))
  const under = (clash.pages[0].blocks[0] as { source?: { under?: string } }).source?.under
  ok(!!under && !clash.pages.some((p) => p.id === under), `the scope that stands for "no page" is never a real one (${under})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
// explicit: the resolve hooks keep an esbuild service alive behind us
process.exit(failures ? 1 : 0)
