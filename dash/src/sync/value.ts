// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * ONE VALUE OF A DATASET, WITH WHAT IT TAKES TO READ IT (docs/dash-collab.md §6.9d).
 *
 * What was typed, the edit that wrote it, and what its column was then if a column of now could not tell: these three stay
 * together wherever a value waits (parked with a deleted row, in an edit that is early, in somebody's answer, in a file, in a state).
 * Five places read values, each by its own idea of that, and three of them had left the last part behind.
 *
 * So a `Val` is made only by `valOf`, which has to be told the note, and is read only by `readVal`. Nothing else in sync calls
 * `readBack`; `scripts/test-dash-one-value.ts` holds both.
 */
import { mayRead, optionsIn, readBack, wordOf } from '../import.ts'
import type { Column, ColumnData, ColumnType, TableSheet } from '../model.ts'
import type { Reg } from './crdt.ts'

/** what records of the table `to` are called; empty for a list of choices, which says it itself */
export interface Naming { to?: string; of?: Record<string, string> }
/** `in`: of what type its column was, if a column of that type would not have it so of its text (a list has no text). `as`: it was written as a list into a column of lists */
export interface Note { in?: ColumnType; as?: Naming }
declare const made: unique symbol
export type Val = { v?: unknown; r: Reg } & Note & { readonly [made]: true }

export const valOf = (v: unknown, r: Reg, { in: was, as }: Note): Val => ({ ...(v === undefined ? {} : { v }), r, ...(was === undefined || Array.isArray(v) ? {} : { in: was }), ...(as === undefined ? {} : { as }) } as unknown as Val)

/** the same value, as another edit has it */
export const asOf = (x: Val, r: Reg): Val => ({ ...x, r })
/** the records in one value of a link */
export const recordsIn = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : typeof v === 'number' ? [v] : [])
export const ofThese = (x: Naming, v: readonly unknown[]): Naming => { if (!x.of) return x; const of: Record<string, string> = {}; for (const rid of v) if (typeof rid === 'number' && Object.hasOwn(x.of, rid)) of[rid] = x.of[rid]; return { ...x, of } }
/** the note of one value in an edit, which has it by column */
export const noteIn = (o: { in?: Record<string, ColumnType>; names?: Record<string, Naming> }, col: string, v: unknown): Note => ({ in: o.in?.[col], as: Array.isArray(v) && o.names?.[col] ? ofThese(o.names[col], recordsIn(v)) : undefined })

/** (from one of these to the other no value is written anew, so none is read anew) */
export const isText = (t: ColumnType | undefined): boolean => t === 'text' || t === 'enum'
export const isList = (c: { kind?: Column['kind'] } | undefined): boolean => c?.kind === 'link' || c?.kind === 'multi'
/** By what type a column reads its values. Among links and choices all is text, whatever type it was given: a number there would be a record */
export const typeIn = (c: Pick<Column, 'type' | 'kind'> | undefined): ColumnType | undefined => (isList(c) ? 'text' : c?.type)
export { wordOf }
const COUNTED = new Set<ColumnType | undefined>(['number', 'money', 'percent', 'bool'])
/**
 * A TEXT IN THE VERY SPELLING THAT A CHANGE OF TYPE WRITES IS THE VALUE that it was made of, wherever its column is one of numbers or checkboxes
 * now, and whatever its note says. Who made 2 a text wrote `2`; when the type came back by another way than the values did (two people, an undo, a state)
 * it stood there as a text, in no sum. It was found six times in three days, by another order of edits each time; so the order does not decide any more.
 * Nobody loses by it: typed among numbers, `2` is the number too. Another spelling (`007`, `1,200.5`) may be meant, and is left to its note.
 * The store holds to it for everything that comes into a column, and a workbook when it is opened: a sum is the same alone and with a colleague.
 */
export function asWritten(v: unknown, col: Pick<Column, 'type' | 'kind'> | undefined): unknown {
  if (typeof v !== 'string' || !col || !COUNTED.has(col.type) || isList(col) || !mayRead(v)) return v
  const x = readBack(v, col.type)
  // (the column's own kind of value: a text `5` among checkboxes, or `true` among numbers, may be meant as the text)
  return typeof x === (col.type === 'bool' ? 'boolean' : 'number') && wordOf(x) === v ? x : v
}
/** …for all that a column holds: the same object, if there is no such text in it */
export function columnAsWritten(d: ColumnData, col: Pick<Column, 'type' | 'kind'> | undefined): ColumnData {
  if (!d || !col || !COUNTED.has(col.type) || isList(col) || (d.enc !== 'raw' && d.enc !== 'dict')) return d
  const is = (v: unknown): boolean => asWritten(v, col) !== v
  if (d.enc === 'raw') return Array.isArray(d.v) && d.v.some(is) ? { ...d, v: d.v.map((v) => asWritten(v, col)) as typeof d.v } : d
  return Array.isArray(d.dict) && Array.isArray(d.idx) && d.dict.some(is) ? { enc: 'raw', v: d.idx.map((i) => (i === null ? null : asWritten(d.dict[i] ?? null, col))) as Array<string | number | boolean | null> } : d
}
export function sheetAsWritten(t: Pick<TableSheet, 'columns' | 'data'>): void {
  if (Array.isArray(t.columns) && t.data) for (const c of t.columns) if (c && t.data[c.id]) t.data[c.id] = columnAsWritten(t.data[c.id], c)
}
/** Would a column of this type make something else of it, by its text, that somebody may have meant as it is? */
export const isOdd = (v: unknown, type: ColumnType | undefined): boolean => mayRead(v) && readBack(v, type) !== v && !(type && asWritten(v, { type }) !== v)

/** A text among choices is the choices that it says. (Among links it stays the text it is: which record is meant, only who made them links has said) */
export const choices = (v: unknown): string[] | null => { const l = optionsIn(wordOf(v)); return l.length ? l : null }

/** A lookup and a rollup show what is elsewhere. What was in the column stays, unseen, as under any kind that cannot show a value: whoever takes the kind back sees it again.
 *  They wrote “empty” into every cell, and each undo between two people had to give all of it back, which went wrong in five ways on 2026-12-30. */
export const keepsNone = (col: Pick<Column, 'kind'> | undefined): boolean => col?.kind === 'lookup' || col?.kind === 'rollup'
/** Does a value read the same in both? */
export const readsLike = (a: Pick<Column, 'type' | 'kind'>, b: Pick<Column, 'type' | 'kind'>): boolean => typeIn(a) === typeIn(b) && isList(a) === isList(b) && keepsNone(a) === keepsNone(b)
/** What stands in the column as it is now. `called`: what this record is called there, if it has a name (`DashSync.nameOf`). */
export function readVal(x: Val, col: Pick<Column, 'type' | 'kind'> | undefined, called: (to: string, rid: number) => string | undefined): unknown {
  if (x.v === null || x.v === undefined || !col) return x.v
  if (keepsNone(col)) return null
  const type = typeIn(col)
  if (Array.isArray(x.v)) {
    // (once the column is no link, nobody can tell from the numbers which records they are: their names. A list of choices is text as it is)
    // (attachments, or things that a later dash keeps in a list: neither records nor choices, and no text says them)
    if (col.kind === 'attachment' || x.v.some((y) => y !== null && typeof y === 'object')) return x.v
    if (!x.v.length) return isList(col) ? x.v : null
    const as = x.v.some((y) => typeof y === 'number') ? x.as : {}
    if (!as || col.kind === (as.to === undefined ? 'multi' : 'link')) return x.v
    const text = (as.to === undefined ? x.v : recordsIn(x.v).map((rid) => called(as.to!, rid)).filter(Boolean)).join(', ')
    return text === '' ? null : col.kind === 'multi' ? choices(text) : readBack(text, type)
  }
  if (col.kind === 'multi') return choices(x.v)
  if (isList(col) && typeof x.v !== 'string') return readBack(x.v, type) // (also one that was typed as a number)
  const own = asWritten(x.v, col); if (own !== x.v) return own
  return x.in === type || (isText(x.in) && isText(type)) || !mayRead(x.v) ? x.v : readBack(x.v, type)
}
const words = (v: unknown): string | null => (v === null || v === undefined ? null : Array.isArray(v) ? v.join(', ') : wordOf(v))
/** Does it have to be kept beside what is shown of it? (Not where both are the same words: `2` and 2, `Bo` and the one choice Bo. Every type reads those alike.) */
export const isKept = (x: Val, shown: unknown): boolean => x.as !== undefined || words(shown) !== words(x.v) || (x.in !== undefined && isOdd(x.v, x.in))
