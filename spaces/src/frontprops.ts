// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Imported properties → typed fields: YAML frontmatter and database columns.
//
// DECISIONS 2026-08-03 kept imported frontmatter VERBATIM because spaces had
// no properties model, and named what would reopen it: "a properties model
// shipping. At that point these blocks are the migration input." It shipped
// (`doc.fields`, `prop` blocks, views). This is that adoption, and it keeps
// the old ruling's promise that nothing is lost: a key is turned into a field
// only when its TYPE is unambiguous, and every key that is not stays in the
// folded yaml block, byte for byte as the author wrote it.
//
// ONE ENGINE FOR TWO SOURCES. An Obsidian note's `status: draft` and a
// Notion database's "Status" column are the same question — what kind of
// value is this, judged across every page that has it — so both go through
// `FieldPlanner.decide`. Judging across pages is the point: a key that holds
// "draft" in one note and "published" in forty is a select; a key that holds
// a different sentence in every note is text; one that is a number here and
// a list there is neither, and stays as the yaml it was.
//
// PURE and DOM-free (the node rig drives it). Keys, values and names are
// attacker-controlled: the YAML reader is a line reader over a tiny subset
// (no anchors, no tags, no flow maps, no evaluation of anything), its results
// live in Maps, and a field key derived from a hostile name is slugged and
// then refused if it names anything on Object.prototype.

import type { Block, Page } from './model.ts'
import { uid } from './model.ts'
import { esc, escText } from './sanitize.ts'
import { propHtml, type FieldSpec, type FieldOption, type FieldType } from './fields.ts'
import { scanText } from './tags.ts'

// ---- values ---------------------------------------------------------------------

/** One observed value, classified. `text` is always what the author wrote. */
export type Raw =
  | { k: 'num'; n: number; text: string }
  | { k: 'bool'; b: boolean; text: string }
  | { k: 'date'; iso: string; end?: string; text: string }
  | { k: 'str'; text: string }
  | { k: 'list'; items: string[]; text: string; refs?: string[] }
  | { k: 'other'; text: string }

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date in `YYYY-MM-DD`, or null. */
function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1) return null
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  if (d > days) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/**
 * A date as Notion writes one in a CSV, or null.
 *
 * Notion's own formats: "December 1, 2023" (the default), "2023/12/01",
 * "2023-12-01", and the two slash orders "12/01/2023" and "01/12/2023". The
 * last two are the same characters with opposite meanings, so they are read
 * only when the COLUMN says which (`order`, from `slashOrder`); a column that
 * never says is not read as dates at all — text that is right beats a date
 * that is a month out. A value with a TIME is not a date: the field type has
 * no time, and dropping it would be a loss the reader cannot see.
 */
export function parseDate(s: string, order?: 'mdy' | 'dmy'): string | null {
  const t = s.trim()
  let m = ISO_DATE.exec(t) ?? /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(t)
  if (m) return isoOf(+m[1], +m[2], +m[3])
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})$/.exec(t)
  if (m) {
    const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase())
    const full = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
    if (mi < 0 || (m[1].length > 3 && !full[mi].startsWith(m[1].toLowerCase()))) return null
    return isoOf(+m[3], mi + 1, +m[2])
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  if (m && order) return order === 'mdy' ? isoOf(+m[3], +m[1], +m[2]) : isoOf(+m[3], +m[2], +m[1])
  return null
}

/** Which way round a column's `a/b/yyyy` dates are, if any value says. */
export function slashOrder(cells: string[]): 'mdy' | 'dmy' | undefined {
  let mdy = false, dmy = false
  for (const c of cells) {
    for (const part of c.split(' → ')) {
      const m = /^(\d{1,2})\/(\d{1,2})\/\d{4}$/.exec(part.trim())
      if (!m) continue
      if (+m[1] > 12) dmy = true
      if (+m[2] > 12) mdy = true
    }
  }
  return mdy === dmy ? undefined : mdy ? 'mdy' : 'dmy'
}

const NUM_CSV = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/
const NUM_YAML = /^-?\d+(?:\.\d+)?$/

/**
 * Notion writes a RELATION as `Title (Path%20To%20Page%20<id>.md)` — or the
 * same with a notion.so url — comma-separated. The path is Notion's, and
 * means nothing here; the title is the value.
 */
const RELATION_ITEM = /\s*\((?:(?:[^()]|\([^()]*\))*\.md|https?:\/\/(?:www\.)?notion\.so\/[^()\s]*)\)\s*$/i

/** One CSV column, classified cell by cell (the column decides the slash
 *  order and whether commas separate items). */
export function classifyColumn(cells: string[]): Array<Raw | null> {
  const present = cells.map((c) => c.trim()).filter(Boolean)
  const order = slashOrder(present)
  const relation = present.some((c) => /\.md\)(?:,|$)/.test(c) && RELATION_ITEM.test(c.split(/(?<=\.md\)),\s*/)[0]))
  // A comma means a LIST only when every value reads as one: short items,
  // a few words each, and not a number with thousands separators.
  const listish = relation || (present.some((c) => c.includes(', ')) && present.every((c) =>
    !NUM_CSV.test(c) && c.split(/,\s*/).every((p) => p.length <= 40 && p.split(/\s+/).length <= 5 && !/[.!?;:]$/.test(p))))
  return cells.map((raw) => {
    const c = raw.trim()
    if (!c) return null
    if (relation) {
      const items = c.split(/(?<=\.md\)|\))\s*,\s*/).map((p) => p.replace(RELATION_ITEM, '').trim()).filter(Boolean)
      // …and where each item pointed, beside its title: an export that holds
      // every one of those pages has a real relation (migrate.ts)
      const refs = c.split(/(?<=\.md\)|\))\s*,\s*/).filter((p) => p.trim()).map((p) => RELATION_ITEM.exec(p)?.[0].trim().slice(1, -1) ?? '')
      return { k: 'list', items, text: items.join(', '), refs }
    }
    if (c === 'Yes' || c === 'No') return { k: 'bool', b: c === 'Yes', text: c }
    if (NUM_CSV.test(c)) return { k: 'num', n: Number(c.replace(/,/g, '')), text: c }
    const parts = c.split(' → ')
    if (parts.length <= 2) {
      const a = parseDate(parts[0], order)
      const b = parts[1] !== undefined ? parseDate(parts[1], order) : undefined
      if (a && b !== null) return { k: 'date', iso: a, ...(b ? { end: b } : {}), text: c }
    }
    if (listish) return { k: 'list', items: c.split(/,\s*/).map((p) => p.trim()).filter(Boolean), text: c }
    return { k: 'str', text: c }
  })
}

// ---- YAML, the subset frontmatter uses ------------------------------------------

/** One top-level key of a frontmatter block, with the lines it spans. */
export interface FrontEntry {
  key: string
  raw: Raw | null      // null: present but empty
  /** [from, to) — line indexes in the yaml, the key line and its continuation */
  from: number
  to: number
}

/** Unquote a YAML scalar, or null if it is a shape this reader refuses. */
function yamlScalar(v: string): string | null {
  if (v.startsWith('"')) {
    if (!v.endsWith('"') || v.length < 2) return null
    try { const s: unknown = JSON.parse(v); return typeof s === 'string' ? s : null } catch { return null }
  }
  if (v.startsWith("'")) {
    if (!v.endsWith("'") || v.length < 2) return null
    return v.slice(1, -1).replace(/''/g, "'")
  }
  // anchors, aliases, tags, flow maps, block scalars: not read, never guessed
  if (/^[&*!{|>%@`]/.test(v)) return null
  return v.replace(/\s+#.*$/, '').trim()
}

/** A plain YAML scalar's kind. Datetimes are text, not dates (see parseDate). */
function yamlKind(v: string, quoted: boolean): Raw {
  if (!quoted) {
    if (/^(true|false)$/i.test(v)) return { k: 'bool', b: v.toLowerCase() === 'true', text: v }
    if (NUM_YAML.test(v) && v.length < 16) return { k: 'num', n: Number(v), text: v }
    const iso = ISO_DATE.exec(v)
    if (iso) {
      const d = isoOf(+iso[1], +iso[2], +iso[3])
      if (d) return { k: 'date', iso: d, text: v }
    }
  }
  return { k: 'str', text: v }
}

/** `[a, "b, c", 'd']` → items, or null for anything nested or malformed. */
function flowList(v: string): string[] | null {
  const body = v.slice(1, -1)
  if (/[[\]{}]/.test(body)) return null
  const out: string[] = []
  for (const m of body.matchAll(/\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]*)\s*(?:,|$)/g)) {
    if (m[0] === '' ) break
    const s = yamlScalar(m[1].trim())
    if (s === null) return null
    if (s !== '') out.push(s)
  }
  return out
}

/**
 * Read the top-level keys of a frontmatter block.
 *
 * Understood: `key: scalar`, `key: [a, b]`, and `key:` followed by `- item`
 * lines. Everything else a key can hold — a nested map, a block scalar, an
 * anchor — is `other`, and `other` is never mapped: it stays in the yaml.
 * Lines that belong to no key (comments, junk) belong to no entry and are
 * therefore always kept.
 */
export function readFrontmatter(yaml: string): { lines: string[]; entries: FrontEntry[] } {
  const lines = yaml.split('\n')
  const entries: FrontEntry[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z0-9_\p{L}][^:#\n]{0,79}?)\s*:(?:[ \t]+(.*?))?\s*$/u.exec(lines[i])
    if (!m) continue
    let j = i + 1
    // the key's continuation: indented lines, and `- ` items (YAML lets a
    // sequence sit at column 0 under its key), blank lines between them
    while (j < lines.length && (/^[ \t]/.test(lines[j]) || /^-(\s|$)/.test(lines[j]) || (!lines[j].trim() && j + 1 < lines.length && /^[ \t-]/.test(lines[j + 1])))) j++
    const key = m[1].trim()
    const v = (m[2] ?? '').trim()
    const cont = lines.slice(i + 1, j).filter((l) => l.trim() && !/^\s*#/.test(l))
    let raw: Raw | null
    if (v && cont.length) raw = { k: 'other', text: v }             // a multi-line plain scalar
    else if (v) {
      if (v.startsWith('[') && v.endsWith(']')) {
        const items = flowList(v)
        raw = items ? { k: 'list', items, text: v } : { k: 'other', text: v }
      } else {
        const s = yamlScalar(v)
        raw = s === null ? { k: 'other', text: v } : s === '' || /^(~|null)$/i.test(s) ? null : yamlKind(s, /^["']/.test(v))
      }
    } else if (!cont.length) raw = null
    else if (cont.every((l) => /^\s*-\s+\S/.test(l))) {
      const items: string[] = []
      let ok = true
      for (const l of cont) {
        const s = yamlScalar(l.replace(/^\s*-\s+/, '').trim())
        if (s === null || /^[\w\s"'-]+:\s/.test(s) && !/^["']/.test(l.replace(/^\s*-\s+/, ''))) { ok = false; break }
        if (s) items.push(s)
      }
      raw = ok ? { k: 'list', items, text: cont.join('\n') } : { k: 'other', text: '' }
    } else raw = { k: 'other', text: '' }
    entries.push({ key, raw, from: i, to: j })
    i = j - 1
  }
  return { lines, entries }
}

// ---- deciding a field -----------------------------------------------------------

/**
 * Keys that are Obsidian's or a publisher's CONFIGURATION, not a property of
 * the note: turning `cssclasses` into a column would put styling in a table.
 * `title` is here for the reason DECISIONS 2026-08-03 gives — the title comes
 * from the file name, and a second one in a field would disagree with it.
 */
const CONFIG_KEYS = new Set(['cssclass', 'cssclasses', 'publish', 'permalink', 'title', 'design', 'designs', 'layout'])

const PALETTE = ['#5B8DEF', '#2FA37C', '#F7A600', '#A97BE0', '#E5484D', '#3BA3C4', '#D9730D', '#8B95A5']

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** A field or option key nobody can turn into a prototype lookup. */
const safeKey = (k: string, fallback: string): string => {
  const base = k || fallback
  return base in Object.prototype || base === 'prototype' ? `${base}-field` : base
}

/** How a source spells "there is a value here": what a plan writes. */
export interface FieldUse {
  spec: FieldSpec
  /** the stored value for one observed value, or undefined to write nothing */
  value(raw: Raw): unknown
}

/** A text value as written, whatever its kind — for a field that is text. */
const textOf = (r: Raw): string => r.k === 'list' ? r.items.join(', ') : r.text

/**
 * The document's field vocabulary, growing as an import decides fields.
 *
 * Starts from what the space declares (or the defaults, which `withField`
 * would write down on first change for the same reason given there), and
 * records whether anything changed, so an import that maps nothing leaves
 * `doc.fields` exactly as it was — absent stays absent.
 */
export class FieldPlanner {
  fields: FieldSpec[]
  changed = false
  /** labels of fields this import created */
  added: string[] = []

  constructor(current: FieldSpec[]) {
    // deep enough a copy that extending a select's options does not reach
    // into the live document before the commit
    this.fields = current.map((f) => ({ ...f, ...(f.options ? { options: f.options.map((o) => ({ ...o })) } : {}) }))
  }

  private freeKey(label: string): string {
    const base = safeKey(slug(label), 'field')
    const taken = new Set(this.fields.map((f) => f.key))
    if (!taken.has(base)) return base
    for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
  }

  /** The option for a label, created on the field if it has none. */
  private optionFor(f: FieldSpec, label: string): FieldOption {
    const opts = (f.options ??= [])
    const lower = label.toLowerCase()
    const hit = opts.find((o) => String(o.id).toLowerCase() === lower || String(o.label).toLowerCase() === lower)
    if (hit) return hit
    const base = safeKey(slug(label), 'option')
    let id = base
    for (let n = 2; opts.some((o) => o.id === id); n++) id = `${base}-${n}`
    // a checkbox's two answers read as one: yes green, no grey
    const color = label === 'Yes' ? '#2FA37C' : label === 'No' ? '#8B95A5' : PALETTE[opts.length % PALETTE.length]
    const o: FieldOption = { id, label, color }
    opts.push(o)
    this.changed = true
    return o
  }

  /**
   * The field for one key or column, judged on every value it holds — or
   * null, which means "do not map this": the caller keeps the source as it
   * was. `minSelect` is how many values a select needs before few distinct
   * ones mean a category rather than a coincidence.
   */
  decide(label: string, raws: Raw[], minSelect: number): FieldUse | null {
    if (!raws.length || raws.some((r) => r.k === 'other')) return null
    const kinds = new Set(raws.map((r) => r.k))
    const lists = kinds.has('list')
    if (lists && kinds.size > 1) return null
    let vt: FieldType
    if (lists) vt = 'labels'
    else if (kinds.size === 1 && kinds.has('num')) vt = 'number'
    else if (kinds.size === 1 && kinds.has('date')) vt = 'date'
    else if (kinds.size === 1 && kinds.has('bool')) vt = 'select'
    else {
      const texts = raws.map(textOf)
      const distinct = new Set(texts).size
      vt = texts.length >= minSelect && distinct <= 12 && distinct <= Math.ceil(texts.length * 0.6) &&
        texts.every((s) => s.length <= 40 && !s.includes('\n')) ? 'select' : 'text'
    }
    const boolLabel = (r: Raw) => (r.k === 'bool' ? (r.b ? 'Yes' : 'No') : textOf(r))

    // A FIELD THE SPACE ALREADY HAS, by key or by label — so a Notion
    // "Status" column lands on the tracker's own Status, and its "Done" on
    // the option called Done.
    const lk = label.toLowerCase()
    const existing = this.fields.find((f) => f.key === slug(label) || String(f.label ?? '').toLowerCase() === lk)
    if (existing) {
      const ev = existing.vt
      const scalar = !lists
      if (ev === 'select' && (vt === 'select' || vt === 'text')) {
        const fresh = new Set(raws.map(boolLabel).filter((s) => !this.hasOption(existing, s)))
        if (fresh.size <= 12) return this.selectUse(existing, boolLabel)
      } else if (ev === vt) {
        return vt === 'select' ? this.selectUse(existing, boolLabel) : this.plainUse(existing)
      } else if ((ev === 'text' || ev === 'person') && scalar) {
        return { spec: existing, value: (r) => textOf(r) }
      } else if (ev === 'labels' && (vt === 'select' || vt === 'text')) {
        return { spec: existing, value: (r) => [textOf(r)] }
      }
      // incompatible: a new field beside it, under a free key
    }

    const spec: FieldSpec = { key: this.freeKey(label), label, vt }
    this.fields.push(spec)
    this.added.push(label)
    this.changed = true
    return vt === 'select' ? this.selectUse(spec, boolLabel) : this.plainUse(spec)
  }

  /** The field for a relation column: the space's own of that name, or a new one. */
  relation(label: string, back?: string): FieldSpec {
    const lk = label.toLowerCase()
    const have = this.fields.find((f) => f.vt === 'relation' && (f.key === slug(label) || String(f.label ?? '').toLowerCase() === lk))
    if (have) return have
    const spec: FieldSpec = { key: this.freeKey(label), label, vt: 'relation', ...(back ? { back } : {}) }
    this.fields.push(spec)
    this.added.push(label)
    this.changed = true
    return spec
  }

  private hasOption(f: FieldSpec, label: string): boolean {
    const lower = label.toLowerCase()
    return !!f.options?.some((o) => String(o.id).toLowerCase() === lower || String(o.label).toLowerCase() === lower)
  }

  private selectUse(spec: FieldSpec, labelOf: (r: Raw) => string): FieldUse {
    return { spec, value: (r) => this.optionFor(spec, labelOf(r)).id }
  }

  private plainUse(spec: FieldSpec): FieldUse {
    return {
      spec,
      value: (r) => {
        if (spec.vt === 'number') return r.k === 'num' ? r.n : undefined
        if (spec.vt === 'date') return r.k === 'date' ? r.iso : undefined
        if (spec.vt === 'labels') return r.k === 'list' ? r.items.slice(0, 50).map((s) => s.slice(0, 120)) : [textOf(r)]
        return textOf(r)
      },
    }
  }
}

/** A prop block for one value, its readable `html` in step (fields.ts). */
export function propOf(use: FieldUse, raw: Raw): Block | null {
  const value = use.value(raw)
  if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) return null
  return { id: uid('b'), type: 'prop', key: use.spec.key, value, html: propHtml(use.spec, value) } as Block
}

// ---- frontmatter → fields, across an import ----------------------------------

/** New fields one import's frontmatter may add; the rest stay yaml. */
export const MAX_FRONT_FIELDS = 100

export interface FrontmatterResult {
  /** pages whose frontmatter gave at least one field, alias or tag */
  mapped: number
  /** pages that still carry a folded yaml block, holding what was not mapped */
  kept: number
  props: number
  aliases: number
  tagged: number
}

const isTag = (s: string): boolean => {
  const hits = scanText(`#${s}`)
  return hits.length === 1 && hits[0].at === 0 && hits[0].label === s
}

/** A page's frontmatter: the marked block planImport left, and its toggle. */
function frontOf(page: Page): { toggle: Block; code: Block; yaml: string } | null {
  const code = page.blocks.find((b) => b.type === 'code' && (b as { frontmatter?: unknown }).frontmatter === true)
  if (!code || !code.parent) return null
  const toggle = page.blocks.find((b) => b.id === code.parent)
  if (!toggle) return null
  const yaml = String(code.html ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  return { toggle, code, yaml }
}

/**
 * The frontmatter of every imported page → fields, aliases and #tags.
 *
 * Mutates the PLAN's pages (not yet in any document). For each page: the
 * mapped keys become `prop` blocks at the top (the header strip), `aliases`
 * joins `page.aliases`, `tags` becomes a line of `#tags` in the prose — a tag
 * in this app is the `#` in the text and nothing else (DECISIONS 2026-09-10)
 * — and the yaml block keeps exactly the lines of every key that was not
 * mapped. A block with nothing left in it goes.
 */
export function mapFrontmatter(pages: Page[], planner: FieldPlanner): FrontmatterResult {
  const res: FrontmatterResult = { mapped: 0, kept: 0, props: 0, aliases: 0, tagged: 0 }
  const found: Array<{ page: Page; fm: NonNullable<ReturnType<typeof frontOf>>; read: ReturnType<typeof readFrontmatter> }> = []
  for (const page of pages) {
    const fm = frontOf(page)
    if (fm) found.push({ page, fm, read: readFrontmatter(fm.yaml) })
  }
  if (!found.length) return res

  // every value of every ordinary key, across every page, keyed case-blind
  const byKey = new Map<string, { label: string; raws: Raw[] }>()
  for (const { read } of found) {
    for (const e of read.entries) {
      const k = e.key.toLowerCase()
      if (!e.raw || CONFIG_KEYS.has(k) || k === 'tags' || k === 'tag' || k === 'aliases' || k === 'alias') continue
      const slot = byKey.get(k) ?? { label: e.key, raws: [] }
      slot.raws.push(e.raw)
      byKey.set(k, slot)
    }
  }
  // THE MOST-USED KEYS FIRST, and at most MAX_FRONT_FIELDS new fields. A
  // vault's plugins each leave a key or two, and a hostile one can carry a
  // hundred thousand distinct keys; past the cap a key is simply not mapped,
  // which is lossless — it stays in the folded yaml exactly as written.
  const uses = new Map<string, FieldUse | null>()
  const addedBefore = planner.added.length
  const order = [...byKey].sort((a, b) => b[1].raws.length - a[1].raws.length || a[0].localeCompare(b[0]))
  for (const [k, slot] of order) {
    if (planner.added.length - addedBefore >= MAX_FRONT_FIELDS) { uses.set(k, null); continue }
    uses.set(k, planner.decide(slot.label, slot.raws, 3))
  }

  for (const { page, fm, read } of found) {
    const drop = new Set<number>()          // lines that were mapped
    const props: Block[] = []
    let tagLine = ''
    for (const e of read.entries) {
      const k = e.key.toLowerCase()
      if (!e.raw) continue
      if (k === 'aliases' || k === 'alias') {
        const items = e.raw.k === 'list' ? e.raw.items : e.raw.k === 'other' ? null : [e.raw.text]
        if (!items) continue
        const have = Array.isArray((page as { aliases?: unknown }).aliases) ? (page as { aliases: unknown[] }).aliases : []
        const next = [...have.filter((a): a is string => typeof a === 'string')]
        for (const a of items) {
          const s = a.trim().slice(0, 200)
          if (s && !next.some((x) => x.toLowerCase() === s.toLowerCase()) && next.length < 50) next.push(s)
        }
        if (next.length) { page.aliases = next; res.aliases += items.length }
        for (let i = e.from; i < e.to; i++) drop.add(i)
        continue
      }
      if (k === 'tags' || k === 'tag') {
        const items = e.raw.k === 'list' ? e.raw.items
          : e.raw.k === 'str' ? e.raw.text.split(/[,\s]+/) : null
        const tags = (items ?? []).map((s) => s.trim().replace(/^#/, '')).filter(Boolean)
        if (!items || !tags.every(isTag)) continue      // a tag this app cannot spell stays yaml
        tagLine = tags.map((s) => `#${s}`).join(' ')
        res.tagged++
        for (let i = e.from; i < e.to; i++) drop.add(i)
        continue
      }
      const use = uses.get(k)
      if (!use) continue
      const block = propOf(use, e.raw)
      if (!block) continue
      // one value per field per page: a duplicate key keeps its yaml
      if (props.some((b) => (b as { key?: unknown }).key === use.spec.key)) continue
      props.push(block)
      for (let i = e.from; i < e.to; i++) drop.add(i)
    }
    if (!drop.size) { res.kept++; continue }
    res.mapped++
    res.props += props.length

    const rest = read.lines.filter((_l, i) => !drop.has(i))
    const keepYaml = rest.some((l) => l.trim() && !/^\s*#/.test(l))
    const at = page.blocks.indexOf(fm.toggle)
    const lead: Block[] = [...props]
    if (tagLine) lead.push({ id: uid('b'), type: 'p', html: esc(tagLine) } as Block)
    if (keepYaml) {
      fm.code.html = escText(rest.join('\n').replace(/^\n+|\n+$/g, ''))
      res.kept++
    } else {
      page.blocks = page.blocks.filter((b) => b !== fm.toggle && b !== fm.code)
    }
    // the header strip is the run of prop blocks at the top of the page, so
    // the fields go FIRST — before the yaml that is left and before the body
    page.blocks.splice(Math.max(0, at), 0, ...lead)
    // a page is never left without a block to type in (planImport's rule)
    if (!page.blocks.some((b) => b.type !== 'prop')) page.blocks.push({ id: uid('b'), type: 'p', html: '' } as Block)
  }
  return res
}
