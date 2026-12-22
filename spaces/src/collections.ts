// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Collections: page TYPES — a Task, a Project, a Person, a Book — each with its
// own ordered set of the space's fields.
//
// WHAT IS IN THE FILE (docs/DECISIONS.md, 2026-12-21, "collections"). Two
// additive keys and nothing else:
//
//   doc.types   a MAP, type id → { name, icon?, color?, fields?, template?,
//               parent?, overview? }. Keyed by id so the CRDT merges it PER
//               TYPE (docmaps.ts DOC_MAPS): two people defining two types at
//               once both keep theirs.
//   page.type   the id of the type this page is. A page-level register, so
//               setting a page's type and editing its status at the same moment
//               both survive.
//
// `doc.fields` STAYS THE ONE FIELD REGISTRY. A type is a named, ordered SUBSET
// of it plus a look — never a second schema. So "Status" on a Task and "Status"
// on a Bug are the same field with the same options, a board can group Tasks
// and Bugs together, and every file written before this, the tracker included,
// means exactly what it meant. A page with no type behaves exactly as before.
//
// VALUES ARE NEVER DROPPED. A typed page shows its type's fields in the type's
// order; a value for a field the type does not list is not deleted, it is
// drawn behind "More properties". Changing a page's type, or a type's fields,
// edits no value on any page.
//
// WHAT AN OLDER BUILD DOES. `parseDoc` keeps unknown top-level keys and unknown
// page keys (`...raw`, `...src`), and every save writes the parsed object, so
// both keys round-trip untouched; the page renders with all its properties, as
// every page always did. Under collaboration an older peer does not list
// `types` as a map: it applies an incoming `types.<id>` as a literal dotted
// top-level key, which `foldDottedMapKeys` folds back when a build that knows
// the map opens the file — the mechanism `periods` already relies on.
//
// UNTRUSTED. `doc.types` comes out of a file somebody mailed you. Every lookup
// is `Object.hasOwn` on a shape-checked record (a type called `__proto__` or
// `toString` is a type that does not exist), a colour reaches the screen only
// after `typeColor` has matched it, and a name is only ever text.
//
// PURE and DOM-FREE: scripts/test-spaces-collections.ts loads it in node.

import { isDerived } from './fieldkinds.ts'
import { inTrash, livePages } from './trash.ts'
import { type SpacesDoc, type Page, newPage, uid } from './model.ts'
import { fieldsOf, valuesOf, headerLength, propBlock, propBlockOf, type FieldSpec } from './fields.ts'
import { initialValue } from './fieldkinds.ts'
import { t } from './i18n.ts'
import { applyTemplate, templateById, type TokenCtx } from './templates.ts'

/** One type, as stored in `doc.types[id]`. Every key optional but `name`. */
export interface PageType {
  /** what it is called — in the menu, on the chip, in a Markdown `type:` */
  name: string
  /** a name from the stylised icon set, or one emoji */
  icon?: string
  /** `#rrggbb` — the chip's tint. Anything else is ignored at read time. */
  color?: string
  /** the field keys (of `doc.fields`) this type shows, in this order */
  fields?: string[]
  /** a `doc.templates` id new pages of this type start from */
  template?: string
  /** the page new pages of this type are made inside */
  parent?: string
  /** the page holding this type's "all of them" view */
  overview?: string
  /** additivity: a key a later build adds survives a round trip */
  [extra: string]: unknown
}

/** A type with its id — what every reader here hands back. */
export interface TypeEntry extends PageType { id: string }

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/** The page field that names a page's type. */
export const TYPE_KEY = 'type'

/** The colours the manager offers — the status palette, so a type sits beside a status chip. */
export const TYPE_COLORS = [
  '#5B8DEF', '#2FA37C', '#F7A600', '#A97BE0', '#E5484D', '#2BB3C0', '#E07BB5', '#8B95A5',
] as const

/** A stored colour, if it is one — the ONLY way a colour reaches a style. */
export function typeColor(t: { color?: unknown } | undefined): string | undefined {
  const c = t?.color
  return typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : undefined
}

/** The raw map, or an empty one — never the prototype of anything. */
function rawTypes(doc: SpacesDoc): Record<string, unknown> {
  const raw = (doc as { types?: unknown }).types
  return isObj(raw) ? raw : {}
}

/** One stored entry, shape-checked, or undefined. */
function entryOf(id: string, v: unknown): TypeEntry | undefined {
  if (!isObj(v) || !id) return undefined
  const name = typeof v.name === 'string' && v.name.trim() ? v.name.trim() : ''
  if (!name) return undefined
  const fields = Array.isArray(v.fields)
    ? (v.fields as unknown[]).filter((k): k is string => typeof k === 'string' && !!k)
    : undefined
  return {
    ...v,
    id, name,
    ...(fields ? { fields: fields.filter((k, i) => fields.indexOf(k) === i) } : {}),
  } as TypeEntry
}

/**
 * Every type the document declares, by name, tolerant of anything.
 *
 * SORTED BY NAME, then id: a map has no order the CRDT promises to keep, so an
 * order read off its keys would differ between two collaborators' screens.
 */
export function typesOf(doc: SpacesDoc): TypeEntry[] {
  const raw = rawTypes(doc)
  const out: TypeEntry[] = []
  for (const id of Object.keys(raw)) {
    const e = entryOf(id, raw[id])
    if (e) out.push(e)
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** One type by id — `Object.hasOwn`, never a bare index. */
export function typeById(doc: SpacesDoc, id: unknown): TypeEntry | undefined {
  if (typeof id !== 'string' || !id) return undefined
  const raw = rawTypes(doc)
  return Object.hasOwn(raw, id) ? entryOf(id, raw[id]) : undefined
}

/**
 * A type by what a person or a Markdown file calls it: its name, any case, or
 * its id. Names first, so a type called "Book" wins over one whose id is "book".
 */
export function typeByName(doc: SpacesDoc, name: unknown): TypeEntry | undefined {
  if (typeof name !== 'string') return undefined
  const want = name.trim().toLowerCase()
  if (!want) return undefined
  const all = typesOf(doc)
  return all.find((t) => t.name.toLowerCase() === want) ?? typeById(doc, name.trim())
}

/** The id a page's `type` names — whether or not the type exists. */
export function pageTypeId(page: Page | undefined): string {
  const v = (page as { type?: unknown } | undefined)?.type
  return typeof v === 'string' ? v : ''
}

/** The type a page IS, or undefined: untyped, or naming a type that is gone. */
export function typeOfPage(doc: SpacesDoc, page: Page | undefined): TypeEntry | undefined {
  return typeById(doc, pageTypeId(page))
}

/** The name of a page's type, for a menu hint — undefined when it has none. */
export const typeOfPageName = (doc: SpacesDoc, page: Page | undefined): string | undefined => typeOfPage(doc, page)?.name

/**
 * The fields a type shows, as specs, in its order.
 *
 * A key the schema does not declare is SKIPPED here and kept in the file: it
 * may be a field a newer build added, or one a collaborator's edit has not
 * reached yet. validate() names it (`type-unknown-field`).
 */
export function typeFields(doc: SpacesDoc, ty: TypeEntry | undefined): FieldSpec[] {
  if (!ty?.fields?.length) return []
  const schema = fieldsOf(doc)
  const out: FieldSpec[] = []
  for (const k of ty.fields) {
    const f = schema.find((x) => x?.key === k)
    if (f) out.push(f)
  }
  return out
}

/** How many pages (archived ones included, the Trash not) are of this type. */
export const pagesOfType = (doc: SpacesDoc, id: string): Page[] =>
  livePages(doc).filter((p) => pageTypeId(p) === id)

// ---------------------------------------------------------------------------
// the header strip: which values show, in what order, and which wait behind
// "More properties"
// ---------------------------------------------------------------------------

export interface HeaderPlan {
  /** header block ids in the order they are drawn, the type's fields first */
  order: string[]
  /** header block ids drawn behind "More properties" — values the type does not list */
  more: Set<string>
  /** the type's fields this page has no value block for — drawn as empty rows */
  missing: FieldSpec[]
}

/**
 * How a TYPED page's header strip is laid out. Null for an untyped page, which
 * draws its prop blocks in page order exactly as it always has.
 *
 * READ-TIME ONLY: nothing about the order or the hiding is written to the
 * page, so a type whose fields are reordered reorders every page of it at once,
 * and a build that has never heard of types shows every value in page order.
 */
export function headerPlan(doc: SpacesDoc, page: Page): HeaderPlan | null {
  const ty = typeOfPage(doc, page)
  if (!ty) return null
  const wanted = typeFields(doc, ty)
  const at = new Map(wanted.map((f, i) => [f.key, i]))
  const head = page.blocks.slice(0, headerLength(page))
  const inType: Array<{ id: string; i: number }> = []
  const rest: string[] = []
  const more = new Set<string>()
  const seen = new Set<string>()
  for (const b of head) {
    const key = String((b as { key?: unknown }).key ?? '')
    const i = at.get(key)
    if (i !== undefined) { inType.push({ id: b.id, i }); seen.add(key) }
    else { rest.push(b.id); more.add(b.id) }
  }
  inType.sort((a, b) => a.i - b.i)
  // A ROLLUP or a FORMULA stores nothing, so it is never "missing" — it shows where its
  // relation applies, through the computed rows, exactly as on any page.
  const missing = wanted.filter((f) => !seen.has(f.key) && !isDerived(f) && !propBlockOf(page, f.key))
  return { order: [...inType.map((x) => x.id), ...rest], more, missing }
}

// ---------------------------------------------------------------------------
// writing: every function here mutates `doc` and commits nothing. The editor
// calls them inside ONE store.commit, so each user action is one undo step and
// one CRDT batch — and the module stays runnable in node.
// ---------------------------------------------------------------------------

/**
 * A fresh id for a type somebody just named.
 *
 * DERIVED FROM THE NAME when the name has letters to derive from (`ty-task`),
 * so two people who each create "Task" in one session converge on ONE type
 * rather than two Tasks side by side. Suffixed until free; a name with no
 * latin letters gets a counter.
 */
export function freeTypeId(doc: SpacesDoc, name: string): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)
  const base = `ty-${slug || 'type'}`
  const taken = rawTypes(doc)
  if (!Object.hasOwn(taken, base)) return base
  for (let n = 2; ; n++) if (!Object.hasOwn(taken, `${base}-${n}`)) return `${base}-${n}`
}

/**
 * A type entry with only what it means stored: an empty field list, an unset
 * template and an unset parent are ABSENT keys, never `[]` or `''` — a type
 * edited and put back is byte-identical to one nobody touched.
 */
export function cleanType(spec: Partial<PageType> & { name: string }): PageType {
  const out: PageType = { ...spec, name: String(spec.name).trim() }
  for (const k of ['icon', 'color', 'template', 'parent', 'overview'] as const) {
    if (typeof out[k] !== 'string' || !out[k]) delete out[k]
  }
  if (!typeColor(out)) delete out.color
  if (Array.isArray(out.fields)) {
    const f = out.fields.filter((k, i, a) => typeof k === 'string' && k && a.indexOf(k) === i)
    if (f.length) out.fields = f
    else delete out.fields
  } else delete out.fields
  delete (out as { id?: unknown }).id
  return out
}

/** Add a type, or replace the one with this id. One map entry, one register. */
export function putType(doc: SpacesDoc, id: string, spec: Partial<PageType> & { name: string }): void {
  const d = doc as { types?: Record<string, PageType> }
  // a FRESH object for the map: the CRDT diffs the map per key, and an entry
  // that was mutated in place would carry no before/after to compare
  d.types = { ...(rawTypes(doc) as Record<string, PageType>), [id]: cleanType(spec) }
}

/**
 * Remove a type. Its pages become UNTYPED — their values, their blocks and
 * everything else about them untouched — and the map key goes when the last
 * type does, so a space that tried types and gave up is byte-identical to one
 * that never did (apart from the pages it made).
 */
export function removeType(doc: SpacesDoc, id: string): number {
  const raw = rawTypes(doc)
  if (!Object.hasOwn(raw, id)) return 0
  const next = { ...raw }
  delete next[id]
  const d = doc as { types?: Record<string, unknown> }
  if (Object.keys(next).length) d.types = next
  else delete d.types
  let n = 0
  for (const p of doc.pages) {
    if (pageTypeId(p) === id) { delete (p as { type?: unknown }).type; n++ }
  }
  return n
}

/**
 * Give a page the fields of its type that it has no value for: one prop block
 * each, its starting value, in the type's order, at the END of the header —
 * the order is drawn from the type anyway (`headerPlan`), and appending never
 * moves a block somebody else is editing.
 */
export function seedTypeFields(doc: SpacesDoc, page: Page, ty: TypeEntry, newId: () => string): string[] {
  const added: string[] = []
  for (const f of typeFields(doc, ty)) {
    if (isDerived(f) || propBlockOf(page, f.key)) continue
    const b = propBlock(f, initialValue(f), newId())
    page.blocks.splice(headerLength(page), 0, b)
    added.push(b.id)
  }
  return added
}

/**
 * Set or clear a page's type. Clearing DELETES the key, so a page typed and
 * untyped is byte-identical to one never typed. Setting a type seeds the
 * fields it lists that the page lacks; no value is ever removed — a field the
 * new type does not list waits behind "More properties".
 */
export function setPageType(doc: SpacesDoc, page: Page, typeId: string | undefined, newId: () => string): string[] {
  if (!typeId) { delete (page as { type?: unknown }).type; return [] }
  const ty = typeById(doc, typeId)
  if (!ty) return []
  ;(page as { type?: unknown }).type = ty.id
  return seedTypeFields(doc, page, ty, newId)
}

/**
 * Where new pages of a type go: its `parent`, while that page exists and is
 * not archived or in the Trash (a page made there would be deleted as it was
 * made). An archived home would swallow every new page into a subtree
 * the sidebar does not show, so it counts as no home at all (the stored key
 * is left alone: unarchiving the page brings the home back).
 */
export function homeOfType(doc: SpacesDoc, ty: TypeEntry): string | undefined {
  const id = typeof ty.parent === 'string' ? ty.parent : ''
  return id && doc.pages.some((p) => p.id === id && !p.archived && !inTrash(doc, p)) ? id : undefined
}

/**
 * The field list a type is SAVED with after an edit in the manager: the keys
 * the person chose, in their order, then every key the type listed that this
 * build's schema does not declare (a field a newer build added, or one a
 * collaborator's edit has not reached yet). The form cannot show those, so it
 * must not be the thing that deletes them.
 */
export function keepUnknownFields(doc: SpacesDoc, prev: unknown, chosen: string[]): string[] {
  const known = new Set(fieldsOf(doc).map((f) => f?.key))
  const kept = Array.isArray(prev) ? prev.filter((k): k is string => typeof k === 'string' && !!k && !known.has(k)) : []
  return [...chosen, ...kept.filter((k) => !chosen.includes(k))]
}

/**
 * A NEW PAGE OF A TYPE — the one recipe the sidebar, ⌘K, the Types manager and
 * the agent's newPage all follow, so a Task made any of those ways is the same
 * Task: the type's template (if it has one) for the body, the type's home page
 * (if it has one) as the parent unless the caller names one, `type` set, and a
 * value block for every field the type lists that the template did not bring.
 *
 * Returned, not pushed: the caller pushes it inside its one commit.
 */
export function newPageOfType(
  doc: SpacesDoc, ty: TypeEntry, opts: { title?: string; parent?: string; tokens?: TokenCtx } = {},
): Page {
  const page = newPage(opts.title || t('Untitled'))
  const tpl = templateById(doc, ty.template)
  if (tpl) applyTemplate(page, tpl, { ...(opts.tokens ?? {}) }, !!opts.title)
  // a STRING icon only: the entry came out of a file, and a page icon is drawn as text
  if (!page.icon && typeof ty.icon === 'string' && ty.icon) page.icon = ty.icon
  const parent = opts.parent ?? homeOfType(doc, ty)
  if (parent) page.parent = parent
  setPageType(doc, page, ty.id, () => uid('b'))
  return page
}

/**
 * A page that has been given a field — through "Add property" — joins its
 * type's list too, at the end. Otherwise the field the person just added would
 * vanish behind "More properties" the moment it appeared.
 */
export function addFieldToPageType(doc: SpacesDoc, page: Page, key: string): boolean {
  const ty = typeOfPage(doc, page)
  if (!ty || (ty.fields ?? []).includes(key)) return false
  putType(doc, ty.id, { ...ty, fields: [...(ty.fields ?? []), key] })
  return true
}

// ---------------------------------------------------------------------------
// views
// ---------------------------------------------------------------------------

/**
 * A view's columns when it holds a type: the type's fields in the type's
 * order, EVERY one even where no row has a value yet — a Notion database shows
 * its schema, not its data — then any other field the rows carry, so a value
 * is never invisible.
 */
export function typeColumns(doc: SpacesDoc, typeId: string, carried: string[]): string[] {
  const ty = typeById(doc, typeId)
  if (!ty) return carried
  const own = typeFields(doc, ty).map((f) => f.key)
  return [...own, ...carried.filter((k) => !own.includes(k))]
}

// ---------------------------------------------------------------------------
// Markdown: `type: Task` in a note's front matter, Obsidian- and
// Capacities-style
// ---------------------------------------------------------------------------

/** A YAML scalar for a name: bare when it is plain, JSON-quoted otherwise. */
const yamlScalar = (s: string): string =>
  /^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(s) && !/^(true|false|yes|no|null|~)$/i.test(s) ? s : JSON.stringify(s)

/**
 * Put `type: <Name>` into a note's front matter — merged into the fence
 * another writer already opened (designs.ts designFrontMatter), else a fence
 * of its own. `lines` is that writer's output: `[]` or `['---', …, '---', '']`.
 */
export function withTypeFrontMatter(lines: string[], typeName: string | undefined): string[] {
  if (!typeName) return lines
  const line = `type: ${yamlScalar(typeName)}`
  if (lines.length >= 2 && lines[0] === '---') return ['---', line, ...lines.slice(1)]
  return ['---', line, '---', '']
}

/**
 * Take `type:` out of front matter text (the lines between the fences): the
 * name, and the text without that line. A quoted name is unquoted; a `type:`
 * with a list or nothing after it is not a type name and stays where it is.
 * `line` is the line as written, for a caller that has to keep it.
 */
export function takeTypeLine(yaml: string): { name?: string; line?: string; rest: string } {
  const lines = yaml.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = /^type:\s*(.*?)\s*$/.exec(lines[i])
    if (!m) continue
    let v = m[1]
    if (v.startsWith('"')) { try { v = String(JSON.parse(v)) } catch { v = '' } }
    else if (v.startsWith("'") && v.endsWith("'") && v.length > 1) v = v.slice(1, -1).replace(/''/g, "'")
    else if (/^[[{|>]/.test(v)) v = ''
    // a trailing YAML comment is not part of the name
    else v = v.replace(/\s+#.*$/, '')
    v = v.trim()
    if (!v) return { rest: yaml }
    return { name: v.slice(0, 120), line: lines[i], rest: [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n') }
  }
  return { rest: yaml }
}

// ---------------------------------------------------------------------------
// validate()
// ---------------------------------------------------------------------------

export interface TypeFinding {
  code: 'type-dangling' | 'type-unknown-field' | 'type-bad-template' | 'type-bad-parent' | 'type-malformed'
  page?: string
  type?: string
  message: string
  fix: string
}

/** What is wrong or suspect about the types and the pages that name them. */
export function typeFindings(doc: SpacesDoc): TypeFinding[] {
  const out: TypeFinding[] = []
  const raw = (doc as { types?: unknown }).types
  if (raw !== undefined && !isObj(raw)) {
    out.push({ code: 'type-malformed', message: 'doc.types is not an object keyed by type id, so no type in it can be read.',
      fix: 'Make doc.types an object: { "<id>": { "name": "Task", "fields": ["status"] } }, or remove it. bento.putType writes one correctly.' })
    return out
  }
  const map = rawTypes(doc)
  const schema = new Set(fieldsOf(doc).map((f) => f?.key))
  const pageIds = new Set(doc.pages.map((p) => p.id))
  const tplIds = new Set(
    (Array.isArray((doc as { templates?: unknown }).templates) ? (doc as { templates: unknown[] }).templates : [])
      .map((x) => (isObj(x) ? x.id : undefined)).filter((x): x is string => typeof x === 'string'))
  for (const id of Object.keys(map)) {
    const e = entryOf(id, map[id])
    if (!e) {
      out.push({ code: 'type-malformed', type: id, message: `Type "${id}" has no name, so it is never offered.`,
        fix: `Give it one: bento.putType({ id: '${id}', name: '…' }), or bento.removeType('${id}').` })
      continue
    }
    for (const k of e.fields ?? []) {
      if (!schema.has(k)) {
        out.push({ code: 'type-unknown-field', type: id, message: `Type "${e.name}" lists the field "${k}", which doc.fields does not declare. It is skipped.`,
          fix: 'Declare the field in doc.fields, or drop it from the type with bento.putType.' })
      }
    }
    if (e.template && !tplIds.has(e.template)) {
      out.push({ code: 'type-bad-template', type: id, message: `Type "${e.name}" starts new pages from template "${e.template}", which is not in doc.templates. They start blank.`,
        fix: 'Point it at a template that exists, or remove `template`, with bento.putType.' })
    }
    for (const k of ['parent', 'overview'] as const) {
      if (e[k] && !pageIds.has(String(e[k]))) {
        out.push({ code: 'type-bad-parent', type: id, message: `Type "${e.name}" names page "${String(e[k])}" as its ${k === 'parent' ? 'home for new pages' : 'overview'}, and there is no such page.`,
          fix: `Point \`${k}\` at a page that exists, or remove it, with bento.putType.` })
      }
    }
  }
  for (const p of doc.pages) {
    const v = (p as { type?: unknown }).type
    if (v === undefined) continue
    if (typeof v !== 'string' || !typeById(doc, v)) {
      out.push({ code: 'type-dangling', page: p.id, message: `Page "${p.title}" is of type ${JSON.stringify(v)}, which this space does not declare. It shows as an ordinary page, and every value on it is kept.`,
        fix: `bento.setType('${p.id}', null) clears it; bento.setType('${p.id}', '<type>') gives it one that exists.` })
    }
  }
  return out
}

/** Does a page carry every value its own header strip shows? (for rigs and the agent report) */
export function typedValues(doc: SpacesDoc, page: Page): { shown: string[]; more: string[] } {
  const ty = typeOfPage(doc, page)
  const vals = valuesOf(page)
  if (!ty) return { shown: [...vals.keys()], more: [] }
  const own = typeFields(doc, ty).map((f) => f.key)
  return { shown: own, more: [...vals.keys()].filter((k) => !own.includes(k)) }
}
