#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/spaces — bringing a Notion export and Obsidian properties in.
//
//   node scripts/test-spaces-import-notion.ts
//
// The plan is pure (spaces/src/migrate.ts, notion.ts, frontprops.ts) and so is
// the zip reader's bookkeeping (zipin.ts), so nearly everything that decides
// whether a workspace survives the trip is asserted here, in node, on the
// checked-in fixture tree scripts/fixtures/spaces-notion/:
//
//   notion/  a Notion "Markdown & CSV" export: ids on every name, a page and
//            the folder of its children, %20-encoded relative links, a
//            database as CSV (+ the `_all` CSV newer exports add) with a
//            folder of row pages, an image, an attachment, two siblings that
//            only differ by id, and hostile names, cells and columns;
//   vault/   an Obsidian vault whose frontmatter covers every mapping rule:
//            select across notes, date, ambiguous → text, nested → kept,
//            config keys → kept, aliases, tags (valid and not), hostile keys.
//
// The browser half (a .zip dropped on the BUILT shell, the report, one undo)
// is scripts/test-spaces-import-browser.mjs.
//
// FORMAT ADDITIVITY is asserted, not argued: every block an import writes is
// a type this build already registers, every `prop` carries readable html
// (what an older build renders through render.ts's default branch), and no
// new key is invented on a page or the document — so a build that predates
// this importer opens an imported space with nothing missing.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planMigration, mergeFields, type Migration } from '../spaces/src/migrate.ts'
import { stripNotionId, isNotionExport, parseCsv, planNotion } from '../spaces/src/notion.ts'
import { readFrontmatter, classifyColumn, parseDate, slashOrder, FieldPlanner, MAX_FRONT_FIELDS } from '../spaces/src/frontprops.ts'
import { DEFAULT_FIELDS, type FieldSpec } from '../spaces/src/fields.ts'
import { SPECS } from '../spaces/src/blocks.ts'
import { listZip, safeEntryPath, ZipRefused, ZIP_LIMITS } from '../spaces/src/zipin.ts'
import { writeZip } from '../kernel/src/convert/zip.ts'
import type { SourceFile } from '../spaces/src/markdown.ts'
import type { Page, Block } from '../spaces/src/model.ts'

let failed = 0
let ran = 0
const ok = (cond: unknown, what: string) => {
  ran++
  if (cond) return
  failed++
  console.error(`  FAIL  ${what}`)
}
const eq = (a: unknown, b: unknown, what: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${what}\n        got ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`)
const section = (s: string) => console.log(`--- ${s}`)

const FIX = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures/spaces-notion')
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)])
function load(dir: string): { texts: SourceFile[]; media: string[] } {
  const texts: SourceFile[] = []
  const media: string[] = []
  for (const f of walk(dir).sort()) {
    const p = relative(join(dir, '..'), f).split('\\').join('/')
    if (/\.(md|csv)$/i.test(p)) texts.push({ path: p, text: readFileSync(f, 'utf8') })
    else media.push(p)
  }
  return { texts, media }
}
const plan = (texts: SourceFile[], media: string[] = [], fields: FieldSpec[] = DEFAULT_FIELDS): Migration =>
  planMigration(texts, media, { rootTitle: 'Imported notes', fields })
const byTitle = (m: Migration, t: string): Page | undefined => m.plan.pages.find((p) => p.title === t)
const props = (p: Page | undefined): Record<string, unknown> =>
  Object.fromEntries((p?.blocks ?? []).filter((b) => b.type === 'prop').map((b) => [String(b.key), b.value]))
const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(',')

// ---- names ----------------------------------------------------------------------
section('Notion names')
eq(stripNotionId('Home 0123456789abcdef0123456789abcdef.md'), 'Home.md', 'the id comes off a note')
eq(stripNotionId('Home 0123456789abcdef0123456789abcdef'), 'Home', 'the id comes off a folder')
eq(stripNotionId('Tasks 11112222333344445555666677778888_all.csv'), 'Tasks.csv', '`_all` goes with the id')
eq(stripNotionId('Q3 plan 0123456789ABCDEF0123456789ABCDEF.md'), 'Q3 plan.md', 'upper-case hex is an id too')
eq(stripNotionId('0123456789abcdef0123456789abcdef.md'), '0123456789abcdef0123456789abcdef.md', 'a name that is only an id keeps it rather than becoming empty')
eq(stripNotionId('Notes 0123.md'), 'Notes 0123.md', 'a short number is not an id')
eq(stripNotionId('image.png'), 'image.png', 'a name with no id is untouched')
ok(isNotionExport(['a/Home 0123456789abcdef0123456789abcdef.md']), 'one id suffix marks a Notion export')
ok(!isNotionExport(['vault/Alpha.md', 'vault/Projects/Gamma.md']), 'a vault is not a Notion export')

section('CSV')
{
  const { rows } = parseCsv('\uFEFFName,Note\r\n"Comma, inside","Line one\nline two"\r\n"She said ""hi""",x\r\n\r\n')
  eq(rows, [['Name', 'Note'], ['Comma, inside', 'Line one\nline two'], ['She said "hi"', 'x']], 'quotes, commas, newlines in a cell, a BOM and CRLF')
  const big = parseCsv('a,b\n' + 'x,y\n'.repeat(50), { rows: 10, cols: 1, cell: 4 })
  eq([big.rows.length, big.rows[0], big.dropped > 0], [11, ['a'], true], 'rows and columns past the bounds are dropped and COUNTED')
  eq(parseCsv('a\n' + 'z'.repeat(100), { rows: 10, cols: 5, cell: 8 }).rows[1], ['zzzzzzzz'], 'a cell past the bound is cut, not grown without limit')
}

section('cell types')
{
  eq(parseDate('December 1, 2023'), '2023-12-01', 'Notion\'s default date')
  eq(parseDate('Sep 30, 2024'), '2024-09-30', 'a short month')
  eq(parseDate('2023/12/01'), '2023-12-01', 'year/month/day')
  eq(parseDate('February 30, 2023'), null, 'a date that does not exist is not a date')
  eq(parseDate('December 1, 2023 10:00 AM'), null, 'a date with a TIME is not a date (the field has no time)')
  eq(parseDate('03/04/2024'), null, 'a slash date with no column to say which way round is not read')
  eq(slashOrder(['03/04/2024', '25/04/2024']), 'dmy', 'a day past 12 settles the column: day first')
  eq(slashOrder(['03/04/2024', '04/25/2024']), 'mdy', '…or month first')
  eq(slashOrder(['03/04/2024', '04/05/2024']), undefined, 'a column that never says stays unread')
  const c = classifyColumn(['1,234', '5', ''])
  eq(c.map((r) => r && r.k), ['num', 'num', null], 'thousands separators are a number, not a list')
  eq(classifyColumn(['design, urgent', 'urgent']).map((r) => r && r.k), ['list', 'list'], 'short comma items are a multi-select')
  eq(classifyColumn(['Hello, world. This is prose.', 'x']).map((r) => r && r.k), ['str', 'str'], 'a sentence with a comma is text')
  const rel = classifyColumn(['Notes (../Notes%20aaaa.md), Home (Home%20bbbb.md)'])[0]
  eq(rel?.k === 'list' ? rel.items : rel, ['Notes', 'Home'], 'a relation keeps the titles and drops Notion\'s paths')
  const range = classifyColumn(['December 1, 2023 → December 5, 2023'])[0]
  eq(range?.k === 'date' ? [range.iso, range.end] : range, ['2023-12-01', '2023-12-05'], 'a date range has two ends')
}

section('YAML subset')
{
  const r = readFrontmatter([
    'tags: [a, "b, c", \'d\']', 'list:', '  - x', '  - "y"', 'quoted: "a # not a comment"',
    'plain: words # a comment', 'block: |', '  multi', 'anchor: &a 1', 'nested:', '  k: v',
    'flow: {a: 1}', 'empty:', 'num: 42', 'bool: True', 'when: 2024-02-29', 'notdate: 2023-02-29',
  ].join('\n'))
  const kinds = Object.fromEntries(r.entries.map((e) => [e.key, e.raw ? e.raw.k : null]))
  eq(kinds, {
    tags: 'list', list: 'list', quoted: 'str', plain: 'str', block: 'other', anchor: 'other', nested: 'other',
    flow: 'other', empty: null, num: 'num', bool: 'bool', when: 'date', notdate: 'str',
  }, 'each top-level key classified; nothing unusual is guessed at')
  const get = (k: string) => r.entries.find((e) => e.key === k)?.raw
  const t = get('tags'), l = get('list'), q = get('quoted'), p = get('plain')
  eq(t?.k === 'list' ? t.items : t, ['a', 'b, c', 'd'], 'a flow list, quotes respected')
  eq(l?.k === 'list' ? l.items : l, ['x', 'y'], 'a block list')
  eq([q?.text, p?.text], ['a # not a comment', 'words'], 'a quoted # is text; an unquoted one starts a comment')
  eq(r.entries.find((e) => e.key === 'nested') && [r.entries.find((e) => e.key === 'nested')!.from, r.entries.find((e) => e.key === 'nested')!.to], [9, 11], 'a key owns its continuation lines')
}

// ---- the Notion export ------------------------------------------------------------
section('Notion export: hierarchy, names, links')
const notion = load(join(FIX, 'notion/Export-1a2b3c4d-0000-1111-2222-333344445555'))
const before = JSON.stringify(DEFAULT_FIELDS)
const n = plan(notion.texts, notion.media)
eq(JSON.stringify(DEFAULT_FIELDS), before, 'the fields passed in are not mutated — the plan works on a copy')
ok(n.report.notion, 'recognised as a Notion export')
const titles = n.plan.pages.map((p) => p.title)
ok(!titles.some((t) => /[0-9a-f]{32}/i.test(t)), `no title keeps an id (${titles.join(' · ')})`)
const home = byTitle(n, 'Home')!, notes = byTitle(n, 'Notes')!, tasks = byTitle(n, 'Tasks')!
const spec = byTitle(n, 'Write spec')!, ship = byTitle(n, 'Ship it')!, nopage = byTitle(n, 'No page, yet')!
ok(home && !home.parent, 'the top page is the root — the `Export-…` folder is not a page')
ok(notes?.parent === home.id && tasks?.parent === home.id, 'Page.md + Page/ is ONE page, with its children under it')
ok([spec, ship, nopage].every((p) => p?.parent === tasks.id), 'every row page sits under the database page')
eq(n.plan.pages.filter((p) => p.title === 'Untitled').length, 2, 'two siblings that only differed by id both arrive')
ok(home.icon === undefined, 'a Notion page with children keeps the page icon, not a folder')
const homeHtml = home.blocks.map((b) => b.html ?? '').join('\n')
ok(homeHtml.includes(`#p/${notes.id}`), 'a %20-encoded relative link to a page is a page link')
ok(homeHtml.includes(`#p/${tasks.id}`), 'a link to the database CSV goes to the database page')
ok(homeHtml.includes(`#p/${spec.id}`), 'a link deep into the database reaches the row page')
ok(notes.blocks.some((b) => (b.html ?? '').includes(`#p/${home.id}`)), 'a `../` link climbs to its parent page')
ok(homeHtml.includes('[[Gone page]]'), 'a page missing from the export stays as [[Its title]] text')
eq(n.report.danglingNames, ['Gone page'], 'and the report names it')
ok(homeHtml.includes('<code>[Notes](Notes%20aaaabbbbccccddddeeeeffff00001111.md)</code>'), 'a link inside inline code is left exactly as written')
ok(homeHtml.includes('the report is <code>Home/report.pdf</code>.'), 'an attachment link becomes its file name, id-free, in code — not raw [x](y) text')
ok(!homeHtml.includes('](Home/report.pdf)'), '…and no Markdown punctuation is left in the prose')
const img = home.blocks.find((b) => b.type === 'image')
// `diagram (1).png`: Notion leaves parentheses unencoded in a link, and the
// link has to survive them (the `(1)` is how Notion names a second image)
eq(img?.src, '/Home/diagram%20%281%29.png', 'an image points at its new path, parentheses and all')
eq(n.mediaPath('Export-1a2b3c4d-0000-1111-2222-333344445555/Home 0123456789abcdef0123456789abcdef/diagram (1).png'), 'Home/diagram (1).png',
  '…and the media file is renamed to match, so the browser half finds it')

section('Notion export: parentheses in a linked name')
{
  // Notion encodes spaces as %20 and leaves ( ) alone, so a page called
  // "Meeting (Q3)" is linked as `Meeting%20(Q3)%20<id>.md` — a link that
  // stopped at the first `)` was left as raw Markdown with half a path
  const H = (k: number) => k.toString(16).padStart(32, '0')
  const m = plan([
    { path: `Home ${H(1)}.md`, text: `# Home\n\nSee [Meeting (Q3)](Home%20${H(1)}/Meeting%20(Q3)%20${H(2)}.md).\n` },
    { path: `Home ${H(1)}/Meeting (Q3) ${H(2)}.md`, text: `# Meeting (Q3)\n\nBack [home](<../Home ${H(1)}.md>).\n` },
  ])
  const home = byTitle(m, 'Home'), meet = byTitle(m, 'Meeting (Q3)')
  const homeHtml = (home?.blocks ?? []).map((b) => b.html ?? '').join('\n')
  ok(meet && homeHtml.includes(`#p/${meet.id}">Meeting (Q3)</a>`), 'a link whose path holds ( ) reaches its page')
  ok(!homeHtml.includes('%20'), 'no half-path is left behind as text')
  ok(home && meet?.blocks.some((b) => (b.html ?? '').includes(`#p/${home.id}`)), 'an <angle-bracketed> destination with spaces resolves too')
  const rel = classifyColumn([`Meeting (Q3) (Home%20${H(1)}/Meeting%20(Q3)%20${H(2)}.md), Notes (Notes%20${H(3)}.md)`])[0]
  eq(rel?.k === 'list' ? rel.items : rel, ['Meeting (Q3)', 'Notes'], 'a relation to a title with ( ) keeps the title whole')
}

section('Notion export: a two-way relation, and one that points outside the export')
{
  const H = (k: number) => k.toString(16).padStart(32, '0')
  const md = (t: string, k: number) => `${t.replace(/ /g, '%20')}%20${H(k)}.md`
  const task = (k: number) => `T${k} (Tasks%20${H(1)}/${md(`T${k}`, 10 + k)})`, proj = (k: number) => `P${k} (Projects%20${H(2)}/${md(`P${k}`, 20 + k)})`
  const m = plan([
    { path: `Projects ${H(2)}.csv`, text: `Name,Tasks\nP1,"${task(1)}, ${task(2)}"\nP2,${task(3)}\n` },
    { path: `Tasks ${H(1)}.csv`, text: `Name,Project,Ref\nT1,${proj(1)},Gone (Gone%20${H(99)}.md)\nT2,${proj(1)},\nT3,${proj(2)},T1 (Tasks%20${H(1)}/${md('T1', 11)})\n` },
    ...[1, 2, 3].map((k) => ({ path: `Tasks ${H(1)}/T${k} ${H(10 + k)}.md`, text: `# T${k}\n` })),
    ...[1, 2].map((k) => ({ path: `Projects ${H(2)}/P${k} ${H(20 + k)}.md`, text: `# P${k}\n` })),
  ])
  const rel = m.fields?.filter((f) => f.vt === 'relation') ?? []
  eq(rel.map((f) => [f.label, f.back]), [['Project', 'Tasks']], 'Notion writes both sides; one is stored, and the other names the way back')

  eq([props(byTitle(m, 'T1')!)['project-2'], props(byTitle(m, 'T3')!)['project-2']], [[byTitle(m, 'P1')!.id], [byTitle(m, 'P2')!.id]], 'each task points at its project page (beside the tracker\'s own text field called Project)')
  ok(!byTitle(m, 'P1')!.blocks.some((b) => b.type === 'prop'), 'and the project stores nothing: its tasks are worked out')
  eq([m.fields?.find((f) => f.label === 'Ref')?.vt, props(byTitle(m, 'T1')!).ref], ['labels', ['Gone']], 'a column naming a page that is not here stays its titles, all of it')
}

section('Notion export: the database')
eq(n.report.databases, [{ title: 'Tasks', rows: 3 }], 'the `_all` CSV is the one read (3 rows, not the filtered 1)')
const view = tasks.blocks.find((b) => b.type === 'view') as (Block & { source?: { under?: string } }) | undefined
eq([view?.layout, view?.source?.under, view?.html], ['table', tasks.id, 'Tasks'], 'a table view of the pages under the database page')
eq(tasks.width, 'full', 'a database of many columns takes the full width')
eq(n.plan.pages.filter((p) => p.parent === tasks.id).map((p) => p.title), ['Write spec', 'Ship it', 'No page, yet'], 'rows keep the CSV\'s order')
const sp = props(spec)
eq([sp.status, sp.estimate, sp.due, sp['due-end'], sp.tags, sp.done, sp.owner, sp.related],
  ['doing', 3, '2023-12-01', '2023-12-05', ['design', 'urgent'], 'yes', 'alice', [notes.id]],
  'each cell typed: select onto the tracker\'s own option, number, date range, multi-select, checkbox, relation to the page itself')
eq(n.fields?.find((f) => f.key === 'related')?.vt, 'relation', '…on a relation field (#1326)')
eq(spec.blocks.find((b) => (b as { key?: string }).key === 'related')?.html, 'Related: [[Notes]]', '…readable by title in the html an older build shows')
eq(props(ship).status, 'done', '"Done" lands on Done')
ok(spec.blocks.findIndex((b) => b.type !== 'prop') === Object.keys(sp).length, 'the values lead the page: the header strip')
ok(!spec.blocks.some((b) => b.type !== 'prop' && /^(Status|Tags|Due|Estimate|Done|Owner):/.test(b.html ?? '')),
  'the `Key: value` lines Notion repeats under the title are taken out')
ok(spec.blocks.some((b) => b.type === 'p' && /Note: this line is prose/.test(b.html ?? '')), '…but a later "Note: …" in the body is prose and stays')
eq(nopage.blocks.filter((b) => b.type !== 'prop').length, 1, 'a row with no page of its own still becomes a page you can type in')
const fieldsAfter = n.fields!
const status = fieldsAfter.find((f) => f.key === 'status')!
eq([status.options!.slice(-1)[0].id, status.options!.slice(-1)[0].label], ['not-started', 'Not started'], 'an unknown status is ADDED to the existing select')
ok(fieldsAfter.find((f) => f.key === 'due')?.vt === 'date' && fieldsAfter.filter((f) => f.label === 'Due').length === 1, 'the existing Due field is reused, not duplicated')
eq(n.report.fieldsAdded, ['Tags', 'Due end', 'Done', 'Owner', 'constructor', '__proto__', 'Related'], 'the report names the fields it added')

section('hostile names, cells and keys')
ok(fieldsAfter.some((f) => f.key === 'proto' && f.label === '__proto__'), 'a `__proto__` column is an ordinary field with a slugged key')
ok(fieldsAfter.some((f) => f.key === 'constructor-field'), 'a `constructor` column gets a key that is not a prototype name')
ok(fieldsAfter.every((f) => !(f.key in Object.prototype)), 'no field key names anything on Object.prototype')
ok(fieldsAfter.every((f) => (f.options ?? []).every((o) => !(o.id in Object.prototype))), 'nor does any option id')
const evilProp = nopage.blocks.find((b) => b.type === 'prop' && b.key === 'proto')
ok(evilProp && !/<img/i.test(evilProp.html ?? '') && /&lt;img/.test(evilProp.html ?? ''), 'a cell holding markup is escaped text in the prop html')
const allHtml = n.plan.pages.flatMap((p) => p.blocks.map((b) => b.html ?? '')).join('\n')
ok(!/<script/i.test(allHtml), 'a <script> in a note never survives the parse (the sanitizer runs after, too)')
eq(Object.getOwnPropertyNames(Object.prototype).sort().join(','), protoBefore, 'Object.prototype is untouched')

section('format additivity')
const known = new Set(SPECS.map((s) => s.type))
const writes = [...new Set(n.plan.pages.flatMap((p) => p.blocks.map((b) => b.type)))]
ok(writes.every((t) => known.has(t)), `every block an import writes is a registered type (${writes.join(', ')})`)
ok(n.plan.pages.every((p) => p.blocks.filter((b) => b.type === 'prop').every((b) => /^[^:]+: .+/.test(String(b.html ?? '')))),
  'every prop block carries its readable "Label: value" html — what an older build renders')
const PAGE_KEYS = new Set(['id', 'title', 'parent', 'icon', 'blocks', 'aliases', 'width', 'design'])
ok(n.plan.pages.every((p) => Object.keys(p).every((k) => PAGE_KEYS.has(k))), 'no page key is invented — only ones the format already has')

// ---- the Obsidian vault -------------------------------------------------------------
section('Obsidian frontmatter → fields')
const vault = load(join(FIX, 'vault'))
const v = plan(vault.texts, vault.media)
const alpha = byTitle(v, 'Alpha')!, beta = byTitle(v, 'Beta')!, gamma = byTitle(v, 'Gamma')!, delta = byTitle(v, 'Delta')!
ok(!v.report.notion, 'a vault is not treated as Notion: names untouched')
const vf = v.fields!
eq(vf.find((f) => f.key === 'status')?.options?.map((o) => o.id).slice(-2), ['draft', 'published'], 'a key with few values over many notes is a select — the space\'s Status, extended')
eq([props(alpha).status, props(beta).status, props(gamma).status, props(delta).status], ['draft', 'published', 'draft', 'draft'], 'every note carries its status')
eq(vf.find((f) => f.key === 'created')?.vt, 'date', 'dates are dates')
eq(vf.find((f) => f.key === 'rating')?.vt, 'text', 'a number in three notes and a word in one is ambiguous: text')
eq([props(alpha).rating, props(delta).rating], ['4', 'high'], '…holding what was written')
eq(alpha.aliases, ['The A', 'Alpha One'], 'aliases become the page\'s aliases')
ok(beta.blocks.some((b) => (b.html ?? '').includes(`#p/${alpha.id}`)), '[[Alpha One|…]] in another note resolves by alias')
ok(alpha.blocks.some((b) => (b.html ?? '').includes(`#p/${alpha.id}`)), '…and [[The A]] in the note itself')
ok(alpha.blocks.some((b) => b.type === 'p' && b.html === '#project #draft'), 'tags become #tags in the prose')
ok(beta.blocks.some((b) => b.type === 'p' && b.html === '#project #web/front'), 'a nested tag stays one tag')
const yaml = (p: Page) => p.blocks.find((b) => b.type === 'code' && b.frontmatter)?.html ?? null
eq(yaml(alpha), 'nested:\n  x: 1\ncssclasses: wide\n# a comment the author left', 'only the unmappable lines stay — verbatim, comments included')
eq(yaml(beta), null, 'everything mapped: no yaml block left')
eq(yaml(gamma), 'tags: not a valid#tag 123', 'tags this app cannot spell stay yaml rather than half-arriving')
ok(gamma.blocks.some((b) => b.type === 'p' && (b.html ?? '').includes(`#p/${beta.id}`)), 'a relative [Beta](../Beta.md) link in a vault is a page link too')
eq(props(alpha).proto, 'evil', 'a `__proto__` key is a property like any other')
eq(Object.getOwnPropertyNames(Object.prototype).sort().join(','), protoBefore, '…and Object.prototype is untouched')
eq([v.report.frontmatterMapped, v.report.frontmatterKept, v.report.aliases, v.report.tagged], [4, 2, 2, 2], 'the report counts what mapped and what was kept')
eq(v.report.danglingNames, ['Nowhere'], 'an unresolved [[link]] is named')

{
  // a vault whose notes each carry a key of their own (a plugin's, or a
  // hostile file's) adds at most MAX_FRONT_FIELDS fields, the most-used keys
  // first; every key past the cap stays in the yaml, verbatim
  const notes = Array.from({ length: MAX_FRONT_FIELDS + 50 }, (_, i) => ({
    path: `big/n${i}.md`, text: `---\nshared: ${i}\nonly-${i}: v${i}\n---\n# N${i}\n`,
  }))
  const t0 = performance.now()
  const m = plan(notes)
  const ms = performance.now() - t0
  eq(m.report.fieldsAdded.length, MAX_FRONT_FIELDS, 'frontmatter adds at most MAX_FRONT_FIELDS fields')
  eq(m.report.fieldsAdded[0], 'shared', 'the key most notes use is decided first')
  const kept = m.plan.pages.filter((p) => {
    const i = Number(p.title.slice(1))
    const yaml = String(p.blocks.find((b) => b.type === 'code')?.html ?? '')
    return /^N\d+$/.test(p.title) && props(p).shared === i && yaml === `only-${i}: v${i}` && !(`only-${i}` in props(p))
  })
  eq(kept.length, notes.length - (MAX_FRONT_FIELDS - 1), 'a key past the cap stays in the yaml, verbatim, beside the mapped ones')
  ok(ms < 2000, `and it stays quick (${Math.round(ms)} ms)`)
}

section('the fields this space already has')
{
  // an existing NUMBER field cannot hold words, so a column of words gets
  // its own key beside it rather than being forced in; an existing TEXT
  // field holds anything, so a date column lands there as written
  const mine: FieldSpec[] = [
    { key: 'points', label: 'Points', vt: 'number' }, { key: 'due', label: 'Due', vt: 'text' },
    { key: 'kind', label: 'Kind', vt: 'select', options: [{ id: 'bug', label: 'Bug' }] },
  ]
  const csv = 'Name,Points,Due,Kind\nA,lots,"January 1, 2024",Bug\nB,few,"January 2, 2024",feature\n'
  const m = plan([{ path: 'db.csv', text: csv }], [], mine)
  ok(m.fields!.find((f) => f.key === 'points')?.vt === 'number' && m.fields!.find((f) => f.key === 'points-2')?.vt === 'select',
    'an incompatible existing field is left alone; a new one sits beside it')
  eq(props(byTitle(m, 'A')).due, 'January 1, 2024', 'a compatible TEXT field takes the value as written')
  eq(m.fields!.find((f) => f.key === 'kind')?.options?.map((o) => o.id), ['bug', 'feature'], 'a select gains the options it lacked')
  eq(mine[2].options!.length, 1, '…on the copy: the space\'s own schema is untouched until the commit')
  eq(byTitle(m, 'db')?.blocks[0].type, 'view', 'a plain CSV is a database too')
}
{
  const m = plan([{ path: 'note.md', text: '# Plain\n\nNo frontmatter here.\n' }])
  eq(m.fields, null, 'an import that maps nothing leaves doc.fields alone (absent stays absent)')
}
{
  // outside a Notion export, NO name is re-spelled: [[C# notes]] resolves by file name
  const m = plan([{ path: 'v/C# notes.md', text: 'x' }, { path: 'v/b.md', text: 'see [[C# notes]] and [it](C%23%20notes.md)' }])
  const b = byTitle(m, 'b')!, c = byTitle(m, 'C# notes')!
  ok(c && b.blocks[0].html!.includes(`#p/${c.id}`), 'a vault\'s names are untouched and its wikilinks still resolve')
}

{
  // THE COMMIT, NOT THE PLAN, DECIDES THE LIST. Between planning and the
  // commit an import awaits (the zip, every image, a confirm) and a peer may
  // add a field or an option meanwhile; assigning the planned list whole
  // took those back. mergeFields lays the import's additions over the list
  // as it is at commit time.
  const mine: FieldSpec[] = [{ key: 'kind', label: 'Kind', vt: 'select', options: [{ id: 'bug', label: 'Bug' }] }]
  const m = plan([{ path: 'db.csv', text: 'Name,Kind,Size\nA,Bug,1\nB,feature,2\n' }], [], mine)
  eq(mergeFields(mine, m.fields!), m.fields, 'with nothing changed in between, the commit writes exactly the plan')
  const now: FieldSpec[] = [
    { key: 'kind', label: 'Kind', vt: 'select', options: [{ id: 'bug', label: 'Bug' }, { id: 'chore', label: 'Chore' }] },
    { key: 'owner', label: 'Owner', vt: 'person' },
  ]
  const merged = mergeFields(now, m.fields!)
  eq(merged.map((f) => f.key), ['kind', 'owner', 'size'], 'a field a peer added meanwhile survives the import, beside the import\'s own')
  eq(merged[0].options?.map((o) => o.id), ['bug', 'chore', 'feature'], 'an option a peer added survives, and the import\'s joins it')
  eq(now[0].options!.length, 2, 'the live list is not mutated: the merge is a copy')
  const clash = mergeFields([{ key: 'size', label: 'Size', vt: 'text' }], m.fields!)
  eq(clash.find((f) => f.key === 'size')?.vt, 'text', 'a key a peer meanwhile gave another type keeps the peer\'s spec')
}

// ---- scale --------------------------------------------------------------------
section('a large export stays fast')
{
  const texts: SourceFile[] = []
  const id = (k: number) => k.toString(16).padStart(32, '0')
  for (let k = 0; k < 1500; k++) texts.push({ path: `Root ${id(9)}/Page ${k} ${id(k + 100)}.md`, text: `# Page ${k}\n\nSee [next](Page%20${k + 1}%20${id(k + 101)}.md).\n` })
  texts.push({ path: `Root ${id(9)}.md`, text: '# Root\n' })
  const rows = ['Name,Status,Points'].concat(Array.from({ length: 3000 }, (_, k) => `Row ${k},${['Todo', 'Done', 'Doing'][k % 3]},${k}`))
  texts.push({ path: `Root ${id(9)}/Big ${id(5)}.csv`, text: rows.join('\n') })
  const t0 = performance.now()
  const m = plan(texts)
  const ms = performance.now() - t0
  console.log(`  planned ${m.report.pages} pages, ${m.report.props} values, ${m.report.linked} links in ${Math.round(ms)} ms`)
  ok(m.report.pages === 1500 + 1 + 1 + 3000, `every page planned (${m.report.pages})`)
  ok(m.report.linked >= 1499, `every link resolved (${m.report.linked})`)
  ok(ms < 8000, `planning 4,500 pages takes ${Math.round(ms)} ms (bound: 8 s)`)
}

// ---- the zip reader -------------------------------------------------------------
section('zip reader: names')
eq(safeEntryPath('a/b/c.md'), 'a/b/c.md', 'an ordinary path')
eq(safeEntryPath('a\\b.md'), 'a/b.md', 'a backslash is a separator')
eq(safeEntryPath('./a//b.md'), 'a/b.md', 'empty and . segments collapse')
for (const bad of ['../x.md', 'a/../../x.md', '/etc/passwd', '\\\\server\\x', 'C:/x.md', 'c:x.md', 'a\u0000b.md', 'a\nb.md']) {
  eq(safeEntryPath(bad), null, `refused: ${JSON.stringify(bad)}`)
}

section('zip reader: bounds')
{
  const enc = (s: string) => new TextEncoder().encode(s)
  const zip = await writeZip([
    { name: 'ok/a.md', data: enc('# A\n') },
    { name: 'ok/dir/', data: new Uint8Array(0) },
    { name: '../evil.md', data: enc('# Evil\n') },
    { name: 'ok/a.md', data: enc('# A again\n') },
    { name: 'bomb.txt', data: new Uint8Array(4 * 1024 * 1024).fill(0) },
    { name: '__proto__', data: enc('proto') },
  ])
  const l = listZip(zip, () => true)
  eq(l.items.map((i) => i.path), ['ok/a.md', '__proto__'], 'a directory entry is no file; a repeated name keeps the first')
  eq(l.skipped.map((s) => [s.path, s.reason]), [['../evil.md', 'unsafe-path'], ['bomb.txt', 'bomb']], 'a climbing name and a ~1000:1 entry are skipped, with their reasons')
  eq(new TextDecoder().decode(await l.items[0].read()), '# A\n', 'a wanted entry inflates and verifies')
  eq(listZip(zip, (p) => p.endsWith('.png')).items.length, 0, 'an entry the caller does not want costs nothing')
  eq(listZip(zip, () => true, { ...ZIP_LIMITS, maxTotal: 3 }).skipped.filter((s) => s.reason === 'budget').length, 2, 'past the total budget, entries are skipped as over budget')

  // an entry that UNDER-declares its size — the real bomb — trips the cap at
  // inflate time, before its output is allocated
  const lie = await writeZip([{ name: 'small.md', data: new Uint8Array(200000).fill(65) }])
  const lv = new DataView(lie.buffer, lie.byteOffset, lie.byteLength)
  let cd = 0
  for (let i = lie.length - 22; i >= 0; i--) if (lv.getUint32(i, true) === 0x02014b50) { cd = i; break }
  lv.setUint32(cd + 24, 1000, true)
  const lied = listZip(lie, () => true)
  let why = ''
  try { await lied.items[0].read() } catch (e) { why = (e as Error).message }
  eq(why, 'bomb', 'an under-declared entry stops at its declared size')

  const bad = await writeZip([{ name: 'a.md', data: enc('# A\n'.repeat(40)) }])
  const bv = new DataView(bad.buffer, bad.byteOffset, bad.byteLength)
  for (let i = bad.length - 22; i >= 0; i--) if (bv.getUint32(i, true) === 0x02014b50) { bv.setUint32(i + 16, 1234, true); break }
  let why2 = ''
  try { await listZip(bad, () => true).items[0].read() } catch (e) { why2 = (e as Error).message }
  eq(why2, 'damaged', 'a CRC that does not match is damage, not data')

  const many = await writeZip(Array.from({ length: 12 }, (_, k) => ({ name: `f${k}.md`, data: enc('x') })))
  let refused = ''
  try { listZip(many, () => true, { ...ZIP_LIMITS, maxEntries: 10 }) } catch (e) { refused = e instanceof ZipRefused ? e.code : 'other' }
  eq(refused, 'too-many', 'an archive past the entry count is refused whole, before anything is read')
  let notZip = ''
  try { listZip(enc('# just markdown, renamed to .zip, long enough to scan'), () => true) } catch (e) { notZip = e instanceof ZipRefused ? e.code : 'other' }
  eq(notZip, 'not-zip', 'a file that is not a zip is refused as such')
}

section('a zip round trip through the planner')
{
  const entries = walk(join(FIX, 'notion')).map((f) => ({ name: relative(join(FIX, 'notion'), f).split('\\').join('/'), data: new Uint8Array(readFileSync(f)) }))
  const l = listZip(await writeZip(entries), () => true)
  const texts: SourceFile[] = []
  const media: string[] = []
  for (const it of l.items) {
    if (/\.(md|csv)$/i.test(it.path)) texts.push({ path: it.path, text: new TextDecoder().decode(await it.read()) })
    else media.push(it.path)
  }
  const z = plan(texts, media)
  eq(z.plan.pages.map((p) => p.title).sort(), n.plan.pages.map((p) => p.title).sort(), 'the zip plans exactly the pages the folder does')
  eq(planNotion(texts, media).databases.length, 1, 'and finds the same database')
}

console.log(`\n${ran - failed}/${ran} passed`)
if (failed) process.exit(1)
