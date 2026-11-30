// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What the owner reads out of the responses: a summary per question and a
// CSV of everything. Pure; no DOM.
//
// Rules this module holds:
//
//   1. A TEST RESPONSE IS NEVER COUNTED. counted() is the one filter, and the
//      summary and the export both start from it.
//   2. A STORED ANSWER IS STILL A STRANGER'S DATA. Every answer is read
//      through logic.ts cleanAnswer, so a value of the wrong type or naming
//      an option the question does not have counts as no answer.
//   3. NOTHING IS HIDDEN BY LATER EDITS TO THE LOGIC. Results do not re-run
//      showIf: what was collected is shown, even if the form has since
//      changed which questions appear.
//   4. THE CSV IS OPENED BY SPREADSHEETS. A text cell that a spreadsheet
//      would run as a formula is defused with a leading apostrophe; numeric
//      columns stay real numbers.

import { questions, responseList } from './model.ts'
import type { Answer, FormDoc, Item, Response } from './model.ts'
import type { ItemSummary, OptionCount } from './contract.ts'
import { cleanAnswer, scaleRange } from './logic.ts'

/** The responses a summary counts: every one not marked as a test, oldest first. */
export function counted(doc: FormDoc): Response[] {
  return responseList(doc).filter((r) => r.test !== true)
}

/** A response's answer to one question, cleaned (rule 2), or undefined. */
export const answerOf = (item: Item, r: Response): Answer | undefined => {
  const a = r.answers
  return a && typeof a === 'object' && Object.hasOwn(a, item.id) ? cleanAnswer(item, a[item.id]) : undefined
}

// ───────────────────────────────────────────────────────────────── summary

function stats(nums: number[]): Pick<ItemSummary, 'mean' | 'median' | 'min' | 'max'> {
  if (!nums.length) return {}
  const s = [...nums].sort((a, b) => a - b)
  const mid = s.length >> 1
  return {
    mean: s.reduce((t, n) => t + n, 0) / s.length,
    median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2,
    min: s[0],
    max: s[s.length - 1],
  }
}

/** One summary per question, in form order. */
export function summarize(doc: FormDoc): ItemSummary[] {
  const rs = counted(doc)
  return questions(doc).map((item): ItemSummary => {
    // oldest first, as counted() gives them; `texts` reverses
    const got = rs.map((r) => answerOf(item, r)).filter((a): a is Answer => a !== undefined)
    const out: ItemSummary = { item, answered: got.length }
    switch (item.type) {
      case 'choice':
      case 'dropdown':
      case 'multi': {
        const n = new Map<string, number>()
        for (const a of got) for (const id of Array.isArray(a) ? a : [String(a)]) n.set(id, (n.get(id) ?? 0) + 1)
        out.counts = (item.options ?? []).map((o): OptionCount => ({ id: o.id, label: o.label, n: n.get(o.id) ?? 0 }))
        break
      }
      case 'scale': {
        const nums = got as number[]
        const { min, max } = scaleRange(item)
        out.counts = []
        for (let step = min; step <= max; step++) {
          out.counts.push({ id: String(step), label: String(step), n: nums.filter((x) => x === step).length })
        }
        Object.assign(out, stats(nums))
        break
      }
      case 'number':
        Object.assign(out, stats(got as number[]))
        break
      case 'text':
      case 'paragraph':
      case 'date':
        out.texts = (got as string[]).reverse()
        break
    }
    return out
  })
}

// ───────────────────────────────────────────────────────────────── CSV

/** Rule 4. The characters a spreadsheet treats as the start of a formula. */
const defuse = (s: string): string => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s)

const quote = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

const text = (s: string): string => quote(defuse(s))

/** `at` is the respondent's clock: any finite number, so it may not be a date. */
export function isoUTC(at: number): string {
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

interface Column {
  head: string
  cell(r: Response): string
}

/** What a question's column is headed: its label, or its id when it has none. */
export const headOf = (item: Item): string =>
  typeof item.label === 'string' && item.label.trim() ? item.label : item.id

/** The head of one option's column of a multiple-choice question. */
export const optionHead = (item: Item, o: { label: string }): string => `${headOf(item)}: ${o.label}`

/** The columns every export opens with, before the questions'. */
export const LEAD_HEADS = { response: 'response', submitted: 'submitted', revision: 'revision' } as const

/** Headers made unique, in order: a repeat gains " (2)", " (3)"… An importer
 *  keys columns by name. Shared by the CSV and the bento/dash hand-off. */
export function uniqueHeads(heads: string[]): string[] {
  const used = new Set<string>()
  return heads.map((want) => {
    let head = want
    for (let n = 2; used.has(head); n++) head = `${want} (${n})`
    used.add(head)
    return head
  })
}

function columnsOf(item: Item): Column[] {
  const label = headOf(item)
  switch (item.type) {
    case 'multi':
      return (item.options ?? []).map((o): Column => ({
        head: optionHead(item, o),
        cell: (r) => {
          const a = answerOf(item, r)
          return Array.isArray(a) ? (a.includes(o.id) ? 'TRUE' : 'FALSE') : ''
        },
      }))
    case 'choice':
    case 'dropdown':
      return [{
        head: label,
        cell: (r) => {
          const a = answerOf(item, r)
          return typeof a === 'string' ? text(item.options?.find((o) => o.id === a)?.label ?? a) : ''
        },
      }]
    case 'number':
    case 'scale':
      // String(number) is the plain form: "." decimals, no grouping
      return [{ head: label, cell: (r) => { const a = answerOf(item, r); return typeof a === 'number' ? String(a) : '' } }]
    default:
      return [{ head: label, cell: (r) => { const a = answerOf(item, r); return typeof a === 'string' ? text(a) : '' } }]
  }
}

/**
 * Every counted response as CSV: RFC 4180 quoting, CRLF line ends, a header
 * row, one row per response (oldest first). Headers are made unique, since an
 * importer keys columns by name.
 */
export function toCSV(doc: FormDoc): string {
  const cols: Column[] = [
    { head: LEAD_HEADS.response, cell: (r) => text(String(r.rid)) },
    { head: LEAD_HEADS.submitted, cell: (r) => isoUTC(r.at) },
    { head: LEAD_HEADS.revision, cell: (r) => text(String(r.rev)) },
    ...questions(doc).flatMap(columnsOf),
  ]
  const heads = uniqueHeads(cols.map((c) => c.head)).map(text)
  const lines = [heads.join(',')]
  for (const r of counted(doc)) lines.push(cols.map((c) => c.cell(r)).join(','))
  return lines.join('\r\n') + '\r\n'
}
