// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The command registry (spaces/src/commands.ts): complete, translated, unique,
// and ranked the way a person typing into the palette expects.
//
//   node scripts/test-spaces.mjs commands
//
// WHAT THIS HOLDS:
//   1. COMPLETENESS — every block type the / menu inserts has an Insert
//      command; every text type has a Turn into command; every row of Save ▾
//      (doccmds.ts SAVE_ORDER) has a Document command; and the commands the
//      palette is for (new / duplicate / move / delete page, the views, the
//      journal, find, help…) are all there.
//   2. EVERY LABEL IS TRANSLATED — each command's label, its section and the
//      reasons a command is off are keys in every catalogue in LOCALES
//      (scripts/build-spaces-i18n.mjs), with a non-empty translation, and are
//      in the packed table that ships. The list of locales is DERIVED from the
//      generated packed.ts (AGENTS.md rule 6), never restated here.
//   3. Ids are unique and stable in shape; every icon exists.
//   4. FUZZY RANKING — "h2" is Turn into › Heading 2 with a block in hand and
//      Insert › Heading 2 without one; word starts and runs beat scattered
//      letters; recent commands lead an empty list; an English habit still
//      finds a command in a translated interface.
//   5. OFF MEANS OFF — in reading view, a sealed copy or a read-only file every
//      editing command reports why, and an empty query lists none of them.
//   6. ONE COMMAND, ONE COMMIT — Duplicate page writes one commit with fresh
//      ids and no comments, journal date or archive flag; block moves step
//      past siblings only.
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  allCommands, rank, fuzzy, sectionLabel, offLabel, offReason, pagePath, rankItems, MATCH_MAX,
  type Command, type CommandHost, type Say, type OffWhy,
} from '../spaces/src/commands.ts'
import { insertItems } from '../spaces/src/inserts.ts'
import { SPEC } from '../spaces/src/blocks.ts'
import { ICONS } from '../spaces/src/icons.ts'
import { duplicatePages, subtreeIds } from '../spaces/src/pageops.ts'
import { PACKED, PACKED_LOCALES } from '../spaces/src/i18n/packed.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let checks = 0
let failures = 0
function ok(cond: unknown, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const en: Say = (k) => k
const cmds = allCommands()
const byId = new Map(cmds.map((c) => [c.id, c]))

// ---- 3. ids and icons
ok(cmds.length > 60, `the registry is populated (${cmds.length} commands)`)
ok(byId.size === cmds.length, 'every command id is unique')
const badId = cmds.filter((c) => !/^[a-z]+:[a-z0-9:-]+$/.test(c.id))
ok(!badId.length, `ids are section:name (${badId.map((c) => c.id).join(', ') || 'all'})`)
const badIcon = cmds.filter((c) => !(c.icon in ICONS))
ok(!badIcon.length, `every icon exists (${badIcon.map((c) => c.id).join(', ') || 'all'})`)

// ---- 1. completeness
const missingInsert = insertItems().filter((i) => !byId.has(`insert:${i.key}`))
ok(!missingInsert.length, `every / menu item has an Insert command (${missingInsert.map((i) => i.key).join(', ') || 'all'})`)
const textTypes = ['p', 'h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'toggle', 'callout', 'quote', 'code'].filter((t) => SPEC.get(t)?.text)
ok(textTypes.every((t) => byId.has(`turn:${t}`)), `every text type has a Turn into command (${textTypes.length})`)
const docSrc = readFileSync(join(root, 'spaces/src/doccmds.ts'), 'utf8')
const order = docSrc.match(/export const SAVE_ORDER = \[([\s\S]*?)\]/)
const saveLabels = order ? [...order[1].matchAll(/'((?:\\.|[^'])*)'/g)].map((m) => m[1]) : []
ok(saveLabels.length >= 10, `Save ▾'s row list is readable (${saveLabels.length} rows)`)
const labels = new Set(cmds.map((c) => c.label(en)))
const noCmd = saveLabels.filter((l) => !labels.has(l))
ok(!noCmd.length, `every Save ▾ row is a command (${noCmd.join(', ') || 'all'})`)
const WANT = [
  'page:types', 'page:favorite', 'page:unfavorite', 'view:present', 'go:trash', 'doc:export-html', 'doc:export-docx',
  'page:new', 'page:new-inside', 'page:duplicate', 'page:move', 'page:delete', 'page:rename', 'page:design',
  'width:normal', 'width:wide', 'width:full', 'view:reading', 'view:pages', 'view:properties', 'view:dark',
  'view:graph', 'go:page', 'go:search', 'go:back', 'go:forward', 'go:journal', 'edit:find', 'edit:undo',
  'edit:redo', 'help:keys', 'doc:save', 'doc:copy', 'doc:history', 'doc:encrypt', 'doc:import-md', 'doc:print',
  'block:duplicate', 'block:up', 'block:down', 'block:delete',
]
const absent = WANT.filter((id) => !byId.has(id))
ok(!absent.length, `the palette's promised commands are all there (${absent.join(', ') || WANT.length + ' of them'})`)

// ---- 2. every label in every catalogue, and in the packed table that ships
const i18nDir = join(root, 'spaces/src/i18n')
const readCatalog = (code: string): Record<string, string> => {
  const src = readFileSync(join(i18nDir, `${code}.ts`), 'utf8')
  const start = src.indexOf('{', src.indexOf('export const '))
  const end = src.lastIndexOf('}')
  return Function(`"use strict"; return (${src.slice(start, end + 1)})`)() as Record<string, string>
}
const locales = [...PACKED_LOCALES] as string[]
ok(locales.length >= 8, `locales come from the generated table (${locales.join(', ')})`)
const keys = new Set<string>()
for (const c of cmds) { keys.add(c.label(en)); keys.add(sectionLabel(c.section, en)) }
for (const why of ['reading', 'readonly', 'here'] as OffWhy[]) keys.add(offLabel(why, en))
for (const code of locales) {
  const cat = readCatalog(code)
  const miss = [...keys].filter((k) => typeof cat[k] !== 'string' || !cat[k].trim())
  ok(!miss.length, `${code}: every command label, section and reason is translated (${miss.join(' | ') || keys.size + ' keys'})`)
}
const unpacked = [...keys].filter((k) => !PACKED[k] || PACKED[k].some((v) => v === 0))
ok(!unpacked.length, `every key is in the packed table, complete (${unpacked.join(' | ') || 'all'})`)

// ---- a host to rank and run against
type Calls = Array<[string, ...unknown[]]>
function hostFor(o: { reading?: boolean; inTrash?: boolean; sealed?: boolean; readOnly?: boolean; block?: string | null; t?: Say } = {}) {
  const calls: Calls = []
  const pages = [
    { id: 'p1', title: 'Welcome', blocks: [
      { id: 'a', type: 'p', html: 'one' },
      { id: 'b', type: 'p', html: 'two', comments: [{ id: 'c1', by: 'x', at: '', text: 'hi' }] },
      { id: 'b1', type: 'p', html: 'kid', parent: 'b' },
      { id: 'c', type: 'h2', html: 'three' },
    ], comments: [{ id: 'pc', by: 'x', at: '', text: 'page' }], journal: '2026-12-21', archived: true },
    { id: 'p2', title: 'Child', parent: 'p1', blocks: [] },
    { id: 'p3', title: 'Grandchild', parent: 'p2', blocks: [] },
    { id: 'p4', title: 'Other', blocks: [] },
    { id: 'p5', title: 'Deleted', blocks: [], trashed: { at: '2026-12-01T00:00:00.000Z' } },
  ] as any[]
  const doc = { pages } as any
  let commits = 0
  const store = {
    doc, readOnly: !!o.readOnly, pageId: 'p1',
    get page() { return pages.find((p) => p.id === this.pageId) },
    tree: () => pages.filter((p) => !p.trashed).map((page) => ({ page, depth: 0 })),
    index: { get page() { return new Map(pages.map((p) => [p.id, p])) } },
    commit(fn: () => void) { if (this.readOnly) return; commits++; fn() },
    canUndo: true, canRedo: false,
    undo() { calls.push(['undo']) }, redo() { calls.push(['redo']) },
  }
  const rec = (name: string) => (...a: unknown[]) => { calls.push([name, ...a]) }
  const h = new Proxy({
    store, reading: !!o.reading || !!o.inTrash, readingMode: !!o.reading, isFavorite: () => false, sealed: !!o.sealed, blockId: o.block === undefined ? 'a' : o.block,
    t: o.t ?? en, pageLabel: (p: { title: string }) => p.title,
    doc: new Proxy({ encrypted: () => false } as any, { get: (t, k) => (k in t ? t[k] : rec(`doc.${String(k)}`)) }),
    languages: () => [{ code: 'en', label: 'English' }],
    pick: rec('pick'),
  } as any, { get: (t, k) => (k in t ? t[k] : rec(String(k))) }) as CommandHost
  return { h, calls, doc, store, commits: () => commits }
}
const top = (q: string, h: CommandHost, recent?: string[]) => rank(cmds, q, h, recent)[0]?.cmd.id

// ---- 4. ranking
{
  const { h } = hostFor()
  ok(top('h2', h) === 'turn:h2', `"h2" with a paragraph in hand → Turn into Heading 2 (${top('h2', h)})`)
  ok(rank(cmds, 'h2', h)[1]?.cmd.id === 'insert:h2', '…and Insert Heading 2 right after it')
  const { h: none } = hostFor({ block: null })
  ok(top('h2', none) === 'insert:h2', `"h2" with no block → Insert Heading 2 (${top('h2', none)})`)
  ok(top('dark', h) === 'view:dark', `"dark" → Toggle dark mode (${top('dark', h)})`)
  ok(top('save', h) === 'doc:save', `"save" → Save (${top('save', h)})`)
  ok(top('gtp', h) === 'go:page', `"gtp" → Go to page… (${top('gtp', h)})`)
  ok(top('graph', h) === 'view:graph', `"graph" → Graph (${top('graph', h)})`)
  ok(top('dup page', h) === 'page:duplicate', `"dup page" → Duplicate page (${top('dup page', h)})`)
  ok(top('subpage', h) === 'page:new-inside', `a keyword: "subpage" → New page inside (${top('subpage', h)})`)
  ok(top('pdf', h) === 'doc:print', `a keyword: "pdf" → Export PDF (${top('pdf', h)})`)
  ok(rank(cmds, 'zzqx', h).length === 0, 'nonsense matches nothing')
  // an empty query: recent first, in the order used, then the registry's order
  const empty = rank(cmds, '', h, ['view:graph', 'doc:save'])
  ok(empty[0]?.cmd.id === 'view:graph' && empty[1]?.cmd.id === 'doc:save', 'an empty query leads with the recent commands, most recent first')
  ok(empty.every((r) => !r.off), 'an empty query lists only what runs')
  ok(empty.findIndex((r) => r.cmd.id === 'turn:p') < 0, 'Turn into Text is not offered for a block that already is text')
  // the highlight is on the label the person sees
  const r = rank(cmds, 'tdm', h)[0]
  ok(r.cmd.id === 'view:dark' && r.labelHits.join() === '0,7,12', `"tdm" marks T·d·m in "Toggle dark mode" (${r.labelHits})`)
  const s = rank(cmds, 'turn h2', h)[0]
  ok(s.cmd.id === 'turn:h2' && s.sectionHits.length === 4, `"turn h2" marks the section's letters too (${s.sectionHits})`)
  // an English habit in a translated interface
  const pseudo: Say = (k) => `«${[...k].reverse().join('')}»`
  const { h: tr } = hostFor({ t: pseudo })
  ok(top('graph', tr) === 'view:graph', `English still finds a command when the labels are translated (${top('graph', tr)})`)
}

// fuzzy itself
{
  const a = fuzzy('h2', 'Heading 2')
  ok(a?.hits.join() === '0,8', `fuzzy("h2", "Heading 2") hits the word starts (${a?.hits})`)
  ok(fuzzy('xyz', 'Heading') === null, 'no subsequence, no match')
  ok(fuzzy('', 'anything')?.score === 0, 'an empty query matches with no score')
  const run = fuzzy('sav', 'Save a copy')!
  const far = fuzzy('sav', 'Search all versions')!
  ok(run.score > far.score, `a run beats scattered letters (${run.score.toFixed(1)} > ${far.score.toFixed(1)})`)
  const start = fuzzy('mu', 'Move up')!
  ok(start.hits.join() === '0,5', `word starts win over an earlier inner letter (${start.hits})`)
  ok(fuzzy('HEAD', 'heading')!.hits.join() === '0,1,2,3', 'case is ignored')
  const huge = 'x'.repeat(200_000) + 'needle'
  const t0 = performance.now()
  const hr = rankItems([{ id: 'h', label: huge }, { id: 'n', label: 'Needle' }], 'needle')
  ok(hr.map((x) => x.item.id).join() === 'n' && performance.now() - t0 < 200,
    `a 200k-character title is read to its first ${MATCH_MAX} characters, so a keystroke stays cheap (${Math.round(performance.now() - t0)} ms)`)
  const pi = rankItems([{ id: '1', label: 'Alpha' }, { id: '2', label: 'Beta', detail: 'Alpha' }, { id: '3', label: 'Gamma' }], 'alp')
  ok(pi.map((x) => x.item.id).join() === '1,2', `a pick step ranks by label, then by its place (${pi.map((x) => x.item.id)})`)
}

// ---- 5. off means off
for (const [name, o, why] of [
  ['reading view', { reading: true }, 'reading'],
  ['a sealed copy', { sealed: true, reading: true }, 'reading'],
  ['a read-only file', { readOnly: true }, 'readonly'],
] as Array<[string, Parameters<typeof hostFor>[0], OffWhy]>) {
  const { h } = hostFor(o)
  const edits = cmds.filter((c) => c.edits)
  ok(edits.every((c) => offReason(c, h) === why), `${name}: every editing command is off (${why})`)
  ok(rank(cmds, '', h).every((r) => !r.cmd.edits), `${name}: an empty query lists none of them`)
  const hit = rank(cmds, 'turn into heading 2', h).find((r) => r.cmd.id === 'turn:h2')
  ok(hit?.off === why, `${name}: a query still finds Turn into Heading 2, marked off`)
  ok(rank(cmds, 'go to page', h)[0]?.cmd.id === 'go:page' && !rank(cmds, 'go to page', h)[0].off, `${name}: Go to page… still runs`)
}
{
  const { h } = hostFor({ block: 'c' })
  ok(offReason(byId.get('turn:h2')!, h) === 'here', 'Turn into Heading 2 is off on a block that is already one')
  ok(offReason(byId.get('block:up')!, h) === null && offReason(byId.get('block:down')!, h) === 'here',
    'the last sibling can move up, not down')
}

// ---- 6. running
{
  const { h, calls } = hostFor()
  byId.get('turn:h2')!.run(h)
  ok(JSON.stringify(calls.at(-1)) === '["setType","a","h2"]', `Turn into Heading 2 sets the caret block's type (${JSON.stringify(calls.at(-1))})`)
  const { h: hb, calls: cb } = hostFor({ block: 'c' })
  byId.get('block:up')!.run(hb)
  ok(JSON.stringify(cb.at(-1)) === '["moveBlockBefore","c","b"]', `Move up steps past the previous SIBLING, not its child (${JSON.stringify(cb.at(-1))})`)
  const { h: hd, calls: cd } = hostFor({ block: 'a' })
  byId.get('block:down')!.run(hd)
  ok(JSON.stringify(cd.at(-1)) === '["moveBlockAfter","a","b"]', 'Move down steps past the next sibling')
  const { h: hp, calls: cp } = hostFor()
  byId.get('page:move')!.run(hp)
  const pk = cp.find((c) => c[0] === 'pick')?.[1] as { items: Array<{ id: string }> } | undefined
  ok(pk && !pk.items.some((i) => ['p1', 'p2', 'p3'].includes(i.id)) && pk.items.some((i) => i.id === 'p4') && !pk.items.some((i) => i.id === ''),
    'Move page to… offers every page outside its own subtree, and not the top level it is already at')
  ok(pk && !pk.items.some((i) => i.id === 'p5'), '…nor a page in the Trash')
  const { h: hk, calls: ck } = hostFor()
  ;(hk.store as any).pageId = 'p2'
  byId.get('page:move')!.run(hk)
  const kid = ck.find((c) => c[0] === 'pick')?.[1] as { items: Array<{ id: string }> } | undefined
  ok(kid?.items[0].id === '' && !kid.items.some((i) => i.id === 'p1'), 'a nested page is offered the top level, and not the parent it already has')
  const { h: hg, calls: cg } = hostFor()
  byId.get('go:page')!.run(hg)
  const go = cg.find((c) => c[0] === 'pick')?.[1] as { items: Array<{ id: string }> } | undefined
  ok(go && go.items.length === 4 && !go.items.some((i) => i.id === 'p5'), 'Go to page… leaves the Trash out')
  // a deleted page in view: undo and new pages still work, what would write on it does not
  const { h: ht } = hostFor({ inTrash: true })
  ok(offReason(byId.get('edit:undo')!, ht) === null && offReason(byId.get('page:new')!, ht) === null,
    'with a page in the Trash in view, Undo and New page still run')
  ok(offReason(byId.get('page:delete')!, ht) === 'here' && offReason(byId.get('turn:h2')!, ht) === 'here',
    '…and what would edit that page is off')
  const { h: hdoc, calls: cdoc } = hostFor()
  byId.get('doc:history')!.run(hdoc)
  ok(cdoc.at(-1)?.[0] === 'doc.history', 'a Document command runs the Save ▾ row it mirrors')
}
{
  const { h, commits, calls } = hostFor()
  byId.get('page:duplicate')!.run(h)
  ok(commits() === 0 && JSON.stringify(calls.at(-1)) === '["duplicatePage","p1"]',
    'Duplicate page is the page tree’s own Duplicate, not a second copy of it')
}
{
  const doc = { pages: [{ id: 'r', title: 'R', blocks: [] }, { id: 's', title: 'S', parent: 'r', blocks: [] }, { id: 'u', title: 'U', parent: 's', blocks: [] }] } as any
  ok([...subtreeIds(doc.pages, 'r')].sort().join() === 'r,s,u', 'a subtree is the page and everything under it')
  ok(pagePath(doc, doc.pages[2], (p: { title: string }) => p.title) === 'R › S', 'a page path reads top down')
  const loop = { pages: [{ id: 'x', title: 'X', parent: 'y', blocks: [] }, { id: 'y', title: 'Y', parent: 'x', blocks: [] }] } as any
  ok(pagePath(loop, loop.pages[0], (p: { title: string }) => p.title) === 'Y', 'a parent cycle in a hand-edited file does not hang the path')
  const dupOf = (p: any) => duplicatePages([p], p.id, { pageId: () => 'n', blockId: () => 'bn', title: (x) => x })[0]
  const page = { id: 'q', title: 'Q', blocks: [{ id: 'k', type: 'p', parent: 'gone' }] } as any
  ok(!('parent' in dupOf(page).blocks[0]), 'a parent outside the page is dropped, as parseDoc drops it')
  // what makes a page one of a kind does not come with the copy: a second
  // journal home splits the diary, a shared alias names two pages
  const home = { id: 'j', title: 'Journal', journalHome: true, aliases: ['Diary'], created: '2026-01-01', edited: '2026-02-02', icon: '📓', blocks: [] } as any
  const dup = dupOf(home)
  ok(!('journalHome' in dup) && !('aliases' in dup) && !('created' in dup) && !('edited' in dup) && dup.icon === '📓',
    `the copy is not a second journal home and answers to no alias of the original (${Object.keys(dup).join(',')})`)
}

// ---- 7. matching is not letter fishing (measured: "dup" listed ten Document rows)
{
  const { h } = hostFor()
  const ids = (q: string) => rank(cmds, q, h).map((r) => r.cmd.id)
  ok(ids('dup').join() === 'block:duplicate,page:duplicate,doc:duplicate',
    `"dup" lists the three duplicates and nothing strung across "Document …" (${ids('dup').join()})`)
  ok(fuzzy('dup', 'Document Export PDF (print)')?.loose.length === 1, 'fuzzy names the loose letter in "Document Export PDF"')
  ok(top('turn h2', h) === 'turn:h2' && top('tih2', h) === 'turn:h2', 'a section matched by its word starts still counts ("turn h2", "tih2")')
  ok(/^(page:move|block:down)$/.test(top('mv', h) ?? '') && ids('mv').includes('page:move'),
    `a label stays forgiving: "mv" finds the Move commands (${ids('mv').join()})`)
  ok(!ids('dup').some((id) => id.startsWith('insert:')), 'a sentence-long hint is not a pool of letters')
}

// ---- 8. Back stays in the space
{
  const { h } = hostFor()
  const back = byId.get('go:back')!
  const at = (v: boolean) => new Proxy(h, { get: (t, k) => (k === 'canGoBack' ? () => v : (t as any)[k]) }) as CommandHost
  ok(offReason(back, at(false)) === 'here', 'Back is off on the entry the file opened on — history.back() there leaves the document')
  ok(offReason(back, at(true)) === null, 'and runs once a page of this space is behind it')
}

void ({} as Command)
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
