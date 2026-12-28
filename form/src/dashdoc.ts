// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The typed hand-off to bento/dash: the counted responses as a complete
// `bento/dash` document holding one dataset sheet. Pure; no DOM.
//
// TARGETS the bento/dash model at FORMAT 'bento/dash', FORMAT_VERSION 1,
// policy 'bento-dash-1'. Apps never import each other, so the shape is written
// here by hand; scripts/test-form-dashdoc.ts is where the two meet, and it
// requires dash's own parseDoc to accept the result with no repairs and dash's
// own validator to find nothing.
//
// What that model asks for, as read from it:
//
//   - a dataset is `kind: 'table'`, stored BY COLUMN: `columns` (id, name,
//     type) and `data[colId]`, joined to rows by position; `rids` are the row
//     ids, run-length encoded `[start, count]` from 1, and `[]` for no rows;
//   - `steps[0]` is the provenance record (`op: 'import'`);
//   - a date is its ISO text, `YYYY-MM-DD`. There is no time-of-day column
//     type, so `submitted` is the UTC date and `submitted (UTC)` carries the
//     full timestamp as text;
//   - a category (`type: 'enum'`) keeps its values in the column's dictionary
//     (`enc: 'dict'`: `dict` the values, `idx` one index per row), and the
//     permitted values of a column are a `validate` list rule;
//   - a formula on a dataset is `Column.formula` or a `cells` override with
//     `f`. A stored value is never evaluated.
//
// Rules this module holds:
//
//   1. THE SAME ROWS AND THE SAME HEADERS AS THE CSV. counted() is the filter
//      and results.ts makes the headers, so the two exports cannot disagree.
//   2. A CELL A RESPONDENT TYPED IS DATA. Every answer is written into
//      `data`, as a value. This module writes no `formula`, no `cells` and no
//      `f`, so `=1+1` arrives in dash as five characters of text.
//   3. A VALUE HAS THE TYPE ITS COLUMN DECLARES, or it is blank. A date that
//      is not a real calendar date is left blank and counted in the column's
//      `failed`, the way dash's own importer records it.
//   4. AN ITEM TYPE THIS BUILD DOES NOT KNOW IS A TEXT COLUMN holding the
//      stored answer as JSON. A newer build's question never fails the export.
//   5. NOTHING A PERSON TYPED IS A KEY. Column ids are positional (`c1`…), so
//      no label, option or item id is ever a property name.

import { newDocId, questions } from './model.ts'
import type { FormDoc, Item, Option, Response } from './model.ts'
import { isRealDate, varsList } from './logic.ts'
import { readFile } from './attach.ts'
import type { ResultsFilter } from './contract.ts'
import { LEAD_HEADS, answerOf, counted, hasLanguageColumn, headOf, isoUTC, languageOf, optionHead, uniqueHeads, varHead, varMemo } from './results.ts'

const DASH_FORMAT = 'bento/dash'
const DASH_VERSION = 1
const DASH_POLICY = 'bento-dash-1'

type DashType = 'text' | 'number' | 'date' | 'bool' | 'enum'
type Cell = string | number | boolean | null
type DashData =
  | { enc: 'raw'; v: Cell[] }
  | { enc: 'dict'; dict: string[]; idx: Array<number | null> }

/** One column being built: its header, its type, and the value for a response. */
interface Draft {
  head: string
  type: DashType
  cell(r: Response): Cell
  /** enum: the values, in the question's option order */
  dict?: string[]
  /** dates: answers that were not a date, left blank (rule 3) */
  failed?: number
}

const optionsOf = (item: Item): Option[] =>
  Array.isArray(item.options) ? item.options.filter((o) => !!o && typeof o === 'object') : []

/** An option as a category value: its label, or its id when the label is
 *  empty, since an empty value would read as no answer. */
const optionValue = (o: Option): string =>
  typeof o.label === 'string' && o.label !== '' ? o.label : String(o.id)

/** Rule 4: whatever is stored for a question this build cannot read. */
function rawAnswer(item: Item, r: Response): Cell {
  const a: unknown = r.answers
  if (!a || typeof a !== 'object' || !Object.hasOwn(a, item.id)) return null
  const v = (a as Record<string, unknown>)[item.id]
  if (v === undefined || v === null) return null
  return JSON.stringify(v) ?? null
}

function draftsOf(item: Item): Draft[] {
  const head = headOf(item)
  switch (item.type as string) {
    case 'text':
    case 'paragraph':
    case 'time':
    case 'email':
    case 'url':
    case 'phone':
    case 'hidden':
      return [{ head, type: 'text', cell: (r) => { const a = answerOf(item, r); return typeof a === 'string' ? a : null } }]
    case 'number':
    case 'scale':
    case 'rating':
      return [{ head, type: 'number', cell: (r) => { const a = answerOf(item, r); return typeof a === 'number' ? a : null } }]
    case 'yesno':
    case 'consent':
      return [{ head, type: 'bool', cell: (r) => { const a = answerOf(item, r); return a === 'yes' ? true : a === 'no' ? false : null } }]
    case 'date': {
      const d: Draft = {
        head, type: 'date',
        cell: (r) => {
          const a = answerOf(item, r)
          if (typeof a !== 'string') return null
          if (isRealDate(a)) return a
          d.failed = (d.failed ?? 0) + 1
          return null
        },
      }
      return [d]
    }
    case 'choice':
    case 'dropdown': {
      const options = optionsOf(item)
      return [{
        head, type: 'enum',
        dict: [...new Set(options.map(optionValue))],
        cell: (r) => {
          const a = answerOf(item, r)
          const o = typeof a === 'string' ? options.find((x) => x.id === a) : undefined
          return o ? optionValue(o) : null
        },
      }]
    }
    case 'signature':
      return [{ head, type: 'text', cell: (r) => (answerOf(item, r) !== undefined ? 'signed' : null) }]
    case 'file':
      return [{ head, type: 'text', cell: (r) => readFile(answerOf(item, r))?.name ?? null }]
    case 'multi':
      return optionsOf(item).map((o): Draft => ({
        head: optionHead(item, o),
        type: 'bool',
        // blank when the question was not answered, as in the CSV
        cell: (r) => { const a = answerOf(item, r); return Array.isArray(a) ? a.includes(o.id) : null },
      }))
    default:
      return [{ head, type: 'text', cell: (r) => rawAnswer(item, r) }]
  }
}

/** `at` as a date dash can read (`YYYY-MM-DD`, UTC), or blank. */
function dateUTC(at: number): string | null {
  const day = isoUTC(at).slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
}

/**
 * The responses the filter keeps (by default every one not a test) as a
 * `bento/dash` document: a fresh docId, the title
 * `${form title} responses`, one dataset sheet with a row per response
 * (oldest first) and a typed column per question.
 */
export function toDashDoc(doc: FormDoc, filter?: ResultsFilter): object {
  const rows = counted(doc, filter)
  const varsFor = varMemo(doc)
  const drafts: Draft[] = [
    { head: LEAD_HEADS.response, type: 'text', cell: (r) => String(r.rid) },
    { head: LEAD_HEADS.submitted, type: 'date', cell: (r) => dateUTC(r.at) },
    { head: `${LEAD_HEADS.submitted} (UTC)`, type: 'text', cell: (r) => isoUTC(r.at) || null },
    { head: LEAD_HEADS.revision, type: 'text', cell: (r) => String(r.rev) },
    ...(hasLanguageColumn(doc) ? [{ head: LEAD_HEADS.language, type: 'text' as const, cell: (r: Response) => languageOf(r) || null }] : []),
    ...questions(doc).flatMap(draftsOf),
    // calculated variables: a number column each, as in the CSV
    ...varsList(doc).map((v): Draft => ({ head: varHead(v), type: 'number', cell: (r) => varsFor(r)[v.id] ?? null })),
  ]
  const names = uniqueHeads(drafts.map((d) => d.head))

  const columns: Array<Record<string, unknown>> = []
  const data: Record<string, DashData> = {}
  drafts.forEach((d, i) => {
    const id = `c${i + 1}` // rule 5
    const values = rows.map((r) => d.cell(r))
    if (d.type === 'enum') {
      const dict = d.dict ?? []
      const at = new Map(dict.map((s, k) => [s, k]))
      data[id] = { enc: 'dict', dict, idx: values.map((v) => (typeof v === 'string' ? at.get(v) ?? null : null)) }
    } else {
      data[id] = { enc: 'raw', v: values }
    }
    columns.push({
      id,
      name: names[i],
      type: d.type,
      ...(d.type === 'date' ? { parsed: 'iso' } : {}),
      ...(d.failed ? { failed: d.failed } : {}),
      ...(d.type === 'enum' && d.dict?.length ? { validate: { kind: 'list', list: d.dict, on: 'warn' } } : {}),
    })
  })

  const title = typeof doc.title === 'string' ? doc.title : ''
  const now = new Date().toISOString()
  return {
    format: DASH_FORMAT,
    version: DASH_VERSION,
    policy: DASH_POLICY,
    docId: newDocId(),
    title: `${title} responses`.trim(),
    modified: now,
    sheets: [{
      id: 'sheet-responses',
      name: 'Responses',
      kind: 'table',
      rids: rows.length ? [[1, rows.length]] : [],
      columns,
      data,
      steps: [{ op: 'import', from: `bento/form: ${title}`, at: now, rows: rows.length }],
    }],
  }
}
