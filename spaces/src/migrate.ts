// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Bringing another app's notes in: the PLAN, in one pure function.
//
// Three readers compose here, each owning one question:
//
//   notion.ts      — what an export's FILES mean: ids off the names, pages
//                    and their folders as one, links and images re-pointed,
//                    each database CSV a page with a page per row;
//   markdown.ts    — what a NOTE means: blocks, the tree, wikilinks
//                    (planImport, unchanged in what it decides);
//   frontprops.ts  — what a VALUE is: a database cell or a frontmatter key
//                    as a typed field, when its type is not in doubt.
//
// Nothing here touches the document. The editor reads the files, calls this,
// embeds the images, sanitizes, and commits the result in ONE step — the
// pages, the fields they brought, and their footnotes, all under one ⌘Z.

import { propHtml, headerLength } from './fields.ts'
import { uid, type Block, type Page } from './model.ts'
import { esc } from './sanitize.ts'
import { planImport, type SourceFile, type ImportPlan } from './markdown.ts'
import { planNotion, mapOutsideCode, MD_EXT } from './notion.ts'
import { FieldPlanner, classifyColumn, mapFrontmatter, propOf, type Raw, type FieldUse } from './frontprops.ts'
import type { FieldSpec } from './fields.ts'

export interface MigrationReport {
  /** a Notion export (ids were stripped), rather than plain notes */
  notion: boolean
  files: number
  pages: number
  blocks: number
  databases: Array<{ title: string; rows: number }>
  /** rows past a CSV's bounds, which did not become pages */
  rowsDropped: number
  /** labels of the fields this import added to the space */
  fieldsAdded: string[]
  /** values written as fields, from databases and frontmatter together */
  props: number
  linked: number
  dangling: number
  danglingNames: string[]
  /** pages whose frontmatter became fields, aliases or tags */
  frontmatterMapped: number
  /** pages that still carry a folded yaml block (with what could not map) */
  frontmatterKept: number
  aliases: number
  tagged: number
  duplicateNames: number
  tables: number
  remoteImages: number
}

export interface Migration {
  plan: ImportPlan
  /** the space's whole field list after the import, or null if unchanged */
  fields: FieldSpec[] | null
  report: MigrationReport
  /** where a media file the user dropped ended up, for the image resolver */
  mediaPath: (original: string) => string
}

export interface MigrationOpts {
  rootTitle: string
  resolveExisting?: (target: string) => string | undefined
  existingNotes?: Record<string, string>
  idTaken?: (id: string) => boolean
  /** this space's page type of that name (collections.ts), for a note's `type:` */
  typeOf?: (name: string) => string | undefined
  /** the fields in force in the space (fields.ts fieldsOf) */
  fields: FieldSpec[]
}

/**
 * `[[Alias]]` → `[[path/of/the note|Alias]]`, for aliases declared in this
 * import's own frontmatter.
 *
 * Resolution happens inside planImport, before any page carries its aliases,
 * so without this a vault that links by alias — which is what aliases are FOR
 * in Obsidian — would arrive with those links as dead text. A name that is
 * already some note's file name or title is left alone: an alias never
 * outranks a real name (mentions.ts nameIndex, the same rule at link time).
 */
function linkAliases(files: SourceFile[]): SourceFile[] {
  const names = new Set<string>()
  const alias = new Map<string, string>()
  for (const f of files) {
    if (!MD_EXT.test(f.path)) continue
    names.add(f.path.slice(f.path.lastIndexOf('/') + 1).replace(MD_EXT, '').toLowerCase())
    const h = /^\s*(?:---\n[\s\S]*?\n(?:---|\.\.\.)\s*\n)?\s*#\s+(.+?)\s*#*$/m.exec(f.text)
    if (h) names.add(h[1].toLowerCase())
  }
  for (const f of files) {
    const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/.exec(f.text)
    if (!fm) continue
    const m = /^alias(?:es)?:[ \t]*(.*)$((?:\r?\n[ \t]*-[ \t]+.*)*)/m.exec(fm[1])
    if (!m) continue
    const items = m[1].trim()
      ? m[1].trim().replace(/^\[|\]$/g, '').split(',')
      : m[2].split(/\r?\n/).map((l) => l.replace(/^\s*-\s+/, ''))
    const target = f.path.replace(MD_EXT, '')
    if (/[|[\]#^]/.test(target)) continue
    for (const raw of items) {
      const a = raw.trim().replace(/^["']|["']$/g, '').trim().toLowerCase()
      if (a && !names.has(a) && !alias.has(a)) alias.set(a, target)
    }
  }
  if (!alias.size) return files
  return files.map((f) => !MD_EXT.test(f.path) ? f : {
    path: f.path,
    text: mapOutsideCode(f.text, (part) => part.replace(/(!?)\[\[([^\]|#^]+)([#^][^\]|]*)?(?:\|([^\]]*))?\]\]/g,
      (m: string, bang: string, target: string, anchor: string | undefined, shown: string | undefined) => {
        const to = alias.get(target.trim().toLowerCase())
        return to ? `${bang}[[${to}${anchor ?? ''}|${shown ?? target}]]` : m
      })),
  })
}

/**
 * The planned field list, laid over the fields the space has NOW.
 *
 * The plan was made from a snapshot, and an import has awaits between that
 * and its commit — reading a zip, embedding every image, a confirm — while a
 * peer (or this tab) may add a field or an option. Assigning the planned list
 * whole would quietly take those back. So the commit starts from the current
 * list and adds only what the import brought: fields under a key the space
 * still lacks, and options a select still lacks. A key a peer has meanwhile
 * given a different type keeps the peer's spec — the import's values for it
 * then read as that field's (a value a type cannot show stays in its html).
 * With nothing changed in between, the result is exactly `planned`.
 */
export function mergeFields(current: FieldSpec[], planned: FieldSpec[]): FieldSpec[] {
  const out = current.map((f) => ({ ...f, ...(f.options ? { options: f.options.map((o) => ({ ...o })) } : {}) }))
  for (const p of planned) {
    const have = out.find((f) => f.key === p.key)
    if (!have) {
      out.push({ ...p, ...(p.options ? { options: p.options.map((o) => ({ ...o })) } : {}) })
      continue
    }
    if (have.vt !== p.vt || !p.options?.length) continue
    const opts = (have.options ??= [])
    for (const o of p.options) if (!opts.some((x) => x.id === o.id)) opts.push({ ...o })
  }
  return out
}

/** Turn the plan's database pages into databases: values on the rows, a
 *  table view on the database page. Mutates the plan's pages. */
function applyDatabases(
  plan: ImportPlan,
  dbs: ReturnType<typeof planNotion>['databases'],
  planner: FieldPlanner,
  report: MigrationReport,
  noteOfRef: (ref: string) => string | undefined,
): void {
  const rels: RelationColumn[] = []
  for (const db of dbs) {
    const page = plan.paths.get(db.notePath)
    if (!page) continue
    report.databases.push({ title: db.title, rows: db.rows.length })
    report.rowsDropped += db.dropped

    // every column but the title, judged on all of its cells
    const perRow: Block[][] = db.rows.map(() => [])
    for (let c = 1; c < db.columns.length; c++) {
      const label = db.columns[c]
      if (!label) continue
      const cells = db.rows.map((r) => r.cells[c] ?? '')
      let raws = classifyColumn(cells)
      const present = raws.filter((r): r is Raw => !!r)
      if (!present.length) continue
      const edges = relationEdges(plan, db, raws, noteOfRef)
      if (edges) { rels.push({ label, edges }); continue }
      let use: FieldUse | null = planner.decide(label, present, 2)
      if (!use) {
        // a column whose cells disagree about their kind is TEXT, as written:
        // a CSV cell is a string, so there is always a lossless reading
        raws = cells.map((s) => (s.trim() ? { k: 'str', text: s.trim() } : null))
        use = planner.decide(label, raws.filter((r): r is Raw => !!r), Infinity)
      }
      // a date RANGE has two ends, and a date field holds one: the end gets
      // its own field beside it, so a Notion timeline arrives as start + end
      const ends: Array<Raw | null> = raws.map((r) => (r?.k === 'date' && r.end ? { k: 'date', iso: r.end, text: r.end } : null))
      const endUse = use?.spec.vt === 'date' && ends.some(Boolean)
        ? planner.decide(`${label} end`, ends.filter((r): r is Raw => !!r), 2) : null
      raws.forEach((r, i) => {
        if (!r || !use) return
        const b = propOf(use, r)
        if (b) perRow[i].push(b)
        const e = ends[i]
        if (e && endUse) {
          const eb = propOf(endUse, e)
          if (eb) perRow[i].push(eb)
        }
      })
    }
    db.rows.forEach((row, i) => {
      const rp = plan.paths.get(row.notePath)
      if (!rp || !perRow[i].length) return
      rp.blocks.unshift(...perRow[i])
      report.props += perRow[i].length
    })

    // THE ROWS IN THE CSV'S ORDER. A view with no sort shows the page order
    // (fields.ts: the board's order IS the page order), and planImport laid
    // the pages out by path — alphabetical, which is not the order anybody
    // arranged their database in. The row pages swap among their OWN slots,
    // so everything else stays where it was; a row with pages under it would
    // have to move its subtree too, and is left alone instead.
    const rowPages = db.rows.map((r) => plan.paths.get(r.notePath)).filter((p): p is Page => !!p)
    const rowIds = new Set(rowPages.map((p) => p.id))
    if (rowPages.length > 1 && !plan.pages.some((p) => p.parent && rowIds.has(p.parent))) {
      const slots = plan.pages.map((p, i) => (rowIds.has(p.id) ? i : -1)).filter((i) => i >= 0)
      const seen = new Set<string>()
      const ordered = rowPages.filter((p) => !seen.has(p.id) && !!seen.add(p.id))
      slots.forEach((slot, k) => { plan.pages[slot] = ordered[k] })
    }

    // THE VIEW: a table of the pages under the database page — `source.under`,
    // the selector views already have (fields.ts ViewSource), so the rows
    // are derived from the pages and never copied.
    const view = { id: uid('b'), type: 'view', layout: 'table', source: { under: page.id }, html: esc(db.title) } as Block
    const blank = page.blocks.length === 1 && page.blocks[0].type === 'p' && !page.blocks[0].html
    if (blank) page.blocks.unshift(view)
    else page.blocks.push(view, { id: uid('b'), type: 'p', html: '' } as Block)
    page.icon = 'board'
    // a database of many columns is read across: the page takes the whole
    // width, as a full-page database does in Notion (a per-page setting the
    // reader can change back — Page width in the page's menu)
    if (db.columns.length >= 6) page.width = 'full'
  }
  applyRelations(plan, rels, planner, report)
}

/** One relation column: for each row page that has any, the pages it names. */
interface RelationColumn { label: string; edges: Map<Page, string[]> }

/**
 * A column's cells as links between pages of this import, or null when it is
 * not a relation, or names a page the export does not hold — an id of nothing
 * would show as nothing, where the titles (what `decide` makes of the column)
 * still read.
 */
function relationEdges(
  plan: ImportPlan, db: ReturnType<typeof planNotion>['databases'][number],
  raws: Array<Raw | null>, noteOfRef: (ref: string) => string | undefined,
): Map<Page, string[]> | null {
  const edges = new Map<Page, string[]>()
  for (let i = 0; i < raws.length; i++) {
    const r = raws[i]
    if (!r) continue
    if (r.k !== 'list' || !r.refs?.length) return null
    const row = plan.paths.get(db.rows[i].notePath)
    const ids = r.refs.map((ref) => plan.paths.get(noteOfRef(ref) ?? '')?.id)
    if (!row || ids.some((id) => !id)) return null
    edges.set(row, [...new Set(ids as string[])])
  }
  return edges.size ? edges : null
}

/**
 * The relation columns, written as relation fields (relations.ts).
 *
 * NOTION EXPORTS A TWO-WAY RELATION TWICE, once from each database: a task's
 * Project, and the project's Tasks. Here the second is worked out from the
 * first and never stored, so a pair that says the same thing keeps one side —
 * the one with fewer pages to a row — and the other's name is what it calls
 * the way back.
 */
function applyRelations(plan: ImportPlan, rels: RelationColumn[], planner: FieldPlanner, report: MigrationReport): void {
  const titles = new Map(plan.pages.map((p) => [p.id, p.title]))
  const pairs = (r: RelationColumn, flip: boolean): string =>
    [...r.edges].flatMap(([p, ids]) => ids.map((id) => (flip ? `${id} ${p.id}` : `${p.id} ${id}`))).sort().join('\n')
  const done = new Set<RelationColumn>()
  for (const r of rels) {
    if (done.has(r)) continue
    const other = rels.find((o) => o !== r && !done.has(o) && pairs(o, true) === pairs(r, false))
    const keep = other && other.edges.size > r.edges.size ? other : r
    const back = other && (keep === r ? other : r)
    done.add(r)
    if (other) done.add(other)
    const spec = planner.relation(keep.label, back?.label)
    for (const [page, ids] of keep.edges) {
      const b = { id: uid('b'), type: 'prop', key: spec.key, value: ids, html: propHtml(spec, ids, (id) => titles.get(id)) } as Block
      page.blocks.splice(headerLength(page), 0, b)
      report.props++
    }
  }
}

/**
 * Many files → the pages, fields and report of one import.
 *
 * `texts` are the .md and .csv files, read; `media` every other path in the
 * drop (images the notes may name). Pure: nothing outside the returned plan
 * is touched, so the caller can still decide not to commit it.
 */
export function planMigration(texts: SourceFile[], media: string[], opts: MigrationOpts): Migration {
  const np = planNotion(texts, media)
  const files = linkAliases(np.files)
  const plan = planImport(files, {
    rootTitle: opts.rootTitle,
    resolveExisting: opts.resolveExisting,
    existingNotes: opts.existingNotes,
    idTaken: opts.idTaken,
    typeOf: opts.typeOf,
  })
  const report: MigrationReport = {
    notion: np.notion,
    files: texts.length,
    pages: plan.stats.pages,
    blocks: 0,
    databases: [],
    rowsDropped: 0,
    fieldsAdded: [],
    props: 0,
    linked: plan.stats.linked,
    dangling: plan.stats.dangling,
    danglingNames: plan.stats.danglingNames,
    frontmatterMapped: 0,
    frontmatterKept: 0,
    aliases: 0,
    tagged: 0,
    duplicateNames: plan.stats.duplicateNames,
    tables: plan.stats.tables,
    remoteImages: plan.stats.remoteImages,
  }
  // A NOTION PAGE WITH CHILDREN IS A PAGE, not a folder: planImport gives a
  // folder note the folder icon because in a vault it heads a directory, but
  // in Notion it is an ordinary page that happens to have subpages
  if (np.notion) {
    for (const page of plan.paths.values()) if (page.icon === 'folder') delete page.icon
  }
  const planner = new FieldPlanner(opts.fields)
  applyDatabases(plan, np.databases, planner, report, np.noteOfRef)
  const fm = mapFrontmatter(plan.pages, planner)
  report.frontmatterMapped = fm.mapped
  report.frontmatterKept = fm.kept
  report.props += fm.props
  report.aliases = fm.aliases
  report.tagged = fm.tagged
  report.fieldsAdded = planner.added
  for (const p of plan.pages) report.blocks += p.blocks.length
  // planImport counted every page with frontmatter; what is left of that
  // count after mapping is what the report should say was kept verbatim
  plan.stats.frontmatter = fm.kept
  return { plan, fields: planner.changed ? planner.fields : null, report, mediaPath: np.mediaPath }
}
