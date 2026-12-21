// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Gallery and form views — the data layer (viewcards.ts draws them).
//
// docs/dash-unified.md "Views per table". Both are saved on the view itself,
// as ADDITIVE fields an older build carries through untouched (PLATFORM:
// formats are additive; `TableView` keeps unknown fields):
//
//   gallery   cover?     the column whose asset key is the card's image
//             cardSize?  'small' | 'medium' | 'large' (absent = medium)
//             hidden?    the fields the cards do not show (the grid view's own
//                        field, so "Customize cards" is the same list)
//   form      formTitle? formNote?  the heading and the line under it
//             formFields?  [{col, required?, help?}] — the form's fields in
//                        order; absent = every stored column, none required
//
// A SUBMIT is one `insertRows` patch carrying every value — one undo step, one
// collab op, and no collaborator ever sees a half-filled row. Each value goes
// through the GRID's own typed coercion (`coerceForColumn`, passed in so this
// module stays free of the grid) and the grid's own refusal (`violationOf` on a
// column rule set to reject): a form takes exactly what a cell would.
//
// Everything here reads document content, which a file or a peer controls:
// every field is checked for shape and capped, never trusted.

import type { Column, ColumnType, TableSheet, TableView } from './model.ts'
import type { Patch } from './store.ts'
import { t } from './i18n.ts'
import { isBlank } from './filter.ts'
import { columnRule, violationOf } from './datavalid.ts'
import { insertRowsAt } from './rowcol.ts'
import { laneOptions } from './views.ts'

// --- gallery -----------------------------------------------------------------

export const CARD_SIZES = ['small', 'medium', 'large'] as const
export type CardSize = typeof CARD_SIZES[number]
/** The minimum card width per size, in CSS px — the grid fits as many as fit. */
export const CARD_WIDTH: Record<CardSize, number> = { small: 180, medium: 240, large: 320 }

export const cardSize = (v: TableView): CardSize =>
  (CARD_SIZES as readonly unknown[]).includes(v.cardSize) ? v.cardSize as CardSize : 'medium'

/** The column a new gallery takes its cover from: the first attachment column. */
export function defaultCover(s: TableSheet): string | undefined {
  return s.columns.find((c) => (c as { kind?: unknown }).kind === 'attachment')?.id
}

/**
 * The image source for a cover asset key, or null. Only an image the document
 * itself carries (`doc.assets`), and only as a base64 raster data URL: a
 * gallery never fetches from the network (PLATFORM: no network dependency, and
 * a remote image in a shared file is a read receipt), and SVG is left out
 * because it is a document, not a picture.
 */
export function coverSrc(assets: Record<string, unknown> | undefined, key: string | undefined): string | null {
  if (!key || !assets || typeof assets !== 'object' || !Object.prototype.hasOwnProperty.call(assets, key)) return null
  const v = assets[key]
  return typeof v === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/.test(v) ? v : null
}

// --- form --------------------------------------------------------------------

/** The stored shape of one form field. */
export interface StoredFormField { col: string; required?: boolean; help?: string }

export interface FormField { col: Column; required: boolean; help: string }
export interface FormSpec {
  title: string
  note: string
  /** the fields the form asks for, in order */
  fields: FormField[]
  /** the stored columns the form leaves out — "add a field" offers these */
  unused: Column[]
}

const TITLE_CAP = 200
const NOTE_CAP = 2000
const HELP_CAP = 500
const str = (v: unknown, cap: number): string => (typeof v === 'string' ? v.slice(0, cap) : '')

/** A column a person can type into: not computed. */
export const formable = (c: Column): boolean => !c.formula

/** The form a view describes, read defensively. */
export function readForm(s: TableSheet, v: TableView): FormSpec {
  const cols = s.columns.filter(formable)
  const byId = new Map(cols.map((c) => [c.id, c]))
  const fields: FormField[] = []
  if (Array.isArray(v.formFields)) {
    const seen = new Set<string>()
    for (const raw of v.formFields as unknown[]) {
      const o = raw as { col?: unknown; required?: unknown; help?: unknown } | null
      if (!o || typeof o !== 'object' || typeof o.col !== 'string') continue
      const col = byId.get(o.col)
      if (!col || seen.has(col.id)) continue
      seen.add(col.id)
      fields.push({ col, required: o.required === true, help: str(o.help, HELP_CAP) })
    }
  } else {
    for (const col of cols) fields.push({ col, required: false, help: '' })
  }
  const used = new Set(fields.map((f) => f.col.id))
  return {
    title: str(v.formTitle, TITLE_CAP) || v.name,
    note: str(v.formNote, NOTE_CAP),
    fields,
    unused: cols.filter((c) => !used.has(c.id)),
  }
}

/** The view with its form fields replaced by `fields` (stored shape, minimal). */
function withFields(v: TableView, fields: FormField[]): TableView {
  return {
    ...v,
    formFields: fields.map((f) => ({
      col: f.col.id,
      ...(f.required ? { required: true } : {}),
      ...(f.help ? { help: f.help.slice(0, HELP_CAP) } : {}),
    })),
  }
}

/** Edits to a form, each returning the next view (the caller writes it with
 *  views.ts `writeViews`: one undoable `setSheetProps`). */
export const formEdit = {
  move(s: TableSheet, v: TableView, col: string, by: number): TableView {
    const f = readForm(s, v).fields
    const i = f.findIndex((x) => x.col.id === col)
    const j = i + by
    if (i < 0 || j < 0 || j >= f.length) return v
    ;[f[i], f[j]] = [f[j], f[i]]
    return withFields(v, f)
  },
  hide(s: TableSheet, v: TableView, col: string): TableView {
    return withFields(v, readForm(s, v).fields.filter((x) => x.col.id !== col))
  },
  show(s: TableSheet, v: TableView, col: string): TableView {
    const spec = readForm(s, v)
    const c = spec.unused.find((x) => x.id === col)
    return c ? withFields(v, [...spec.fields, { col: c, required: false, help: '' }]) : v
  },
  required(s: TableSheet, v: TableView, col: string, on: boolean): TableView {
    return withFields(v, readForm(s, v).fields.map((x) => (x.col.id === col ? { ...x, required: on } : x)))
  },
  help(s: TableSheet, v: TableView, col: string, text: string): TableView {
    return withFields(v, readForm(s, v).fields.map((x) => (x.col.id === col ? { ...x, help: text.trim() } : x)))
  },
  /** title and note: an empty string drops the field, so it reads as the default */
  text(v: TableView, key: 'formTitle' | 'formNote', text: string): TableView {
    const out: TableView = { ...v }
    const s = text.trim().slice(0, key === 'formTitle' ? TITLE_CAP : NOTE_CAP)
    if (s) out[key] = s; else delete out[key]
    return out
  },
}

/** How a form asks for a column's value. */
export type FormInput = { kind: 'check' } | { kind: 'date' } | { kind: 'choice'; options: string[] } | { kind: 'text'; numeric: boolean }

export function inputFor(col: Column): FormInput {
  if (col.type === 'bool') return { kind: 'check' }
  if (col.type === 'date') return { kind: 'date' }
  const opts = laneOptions(col)
  if (opts.length) return { kind: 'choice', options: opts.map(String) }
  return { kind: 'text', numeric: col.type === 'number' || col.type === 'money' || col.type === 'percent' }
}

export type Coerce = (text: string, type: ColumnType) => unknown

export type SubmitResult =
  | { ok: true; patch: Patch; values: Record<string, unknown> }
  | { ok: false; errors: Record<string, string> }

/**
 * A filled-in form as ONE patch that appends a row, or why it cannot be.
 * `entries` is what each field holds as typed (a checkbox: 'true' or '').
 * Every refusal is reported at once, keyed by column, so the form can mark
 * every field that needs fixing rather than one per press of Submit.
 */
export function submitForm(s: TableSheet, v: TableView, entries: Record<string, string>, coerce: Coerce): SubmitResult {
  const errors: Record<string, string> = {}
  const values: Record<string, unknown> = {}
  for (const f of readForm(s, v).fields) {
    const typed = typeof entries[f.col.id] === 'string' ? entries[f.col.id] : ''
    const val = coerce(typed, f.col.type)
    // a checkbox left clear is an empty field: a required one must be ticked
    const blank = isBlank(val) || (f.col.type === 'bool' && val === false)
    if (f.required && blank) { errors[f.col.id] = t('This field is required.'); continue }
    // the grid editor's refusal, word for word: only a rule set to reject
    const rule = columnRule(f.col)
    const why = rule && rule.on === 'reject' ? violationOf(rule, val) : null
    if (why !== null) { errors[f.col.id] = why; continue }
    if (!blank) values[f.col.id] = val
  }
  if (Object.keys(errors).length) return { ok: false, errors }
  const n = s.rids.reduce((k, [, c]) => k + c, 0)
  let ins: Patch | undefined
  try {
    ;[ins] = insertRowsAt(s, n, 1)
  } catch {
    // a packed (archived) column cannot take rows; say so rather than throw
    return { ok: false, errors: { '': t('This table is archived and cannot take new rows.') } }
  }
  if (!ins || ins.op !== 'insertRows') return { ok: false, errors: { '': t('This table is archived and cannot take new rows.') } }
  const cols: Record<string, unknown[]> = {}
  for (const [k, x] of Object.entries(values)) cols[k] = [x]
  return { ok: true, patch: { ...ins, values: cols }, values }
}
