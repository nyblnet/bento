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
import { mayRead, readBack } from '../import.ts'
import type { Column, ColumnType } from '../model.ts'
import type { Reg } from './crdt.ts'

/** what records of the table `to` are called; empty for a list of choices, which says it itself */
export interface Naming { to?: string; of?: Record<string, string> }
/** `in`: of what type its column was, if a column of that type would not have it so of its text (a list has no text). `as`: it was written as a list into a column of lists */
export interface Note { in?: ColumnType; as?: Naming }
declare const made: unique symbol
export type Val = { v?: unknown; r: Reg } & Note & { readonly [made]: true }

export const valOf = (v: unknown, r: Reg, { in: was, as }: Note): Val => ({ ...(v === undefined ? {} : { v }), r, ...(was === undefined || Array.isArray(v) ? {} : { in: was }), ...(as === undefined ? {} : { as }) } as unknown as Val)

/** the records in one value of a link */
export const recordsIn = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : typeof v === 'number' ? [v] : [])
export const ofThese = (x: Naming, v: readonly unknown[]): Naming => (x.of ? { ...x, of: Object.fromEntries(Object.entries(x.of).filter(([rid]) => v.includes(Number(rid)))) } : x)
/** the note of one value in an edit, which has it by column */
export const noteIn = (o: { in?: Record<string, ColumnType>; names?: Record<string, Naming> }, col: string, v: unknown): Note => ({ in: o.in?.[col], as: Array.isArray(v) && o.names?.[col] ? ofThese(o.names[col], recordsIn(v)) : undefined })

/** (from one of these to the other no value is written anew, so none is read anew) */
export const isText = (t: ColumnType | undefined): boolean => t === 'text' || t === 'enum'
export const isList = (c: { kind?: Column['kind'] } | undefined): boolean => c?.kind === 'link' || c?.kind === 'multi'
/** By what type a column reads its values. Among links and choices all is text, whatever type it was given: a number there would be a record */
export const typeIn = (c: Pick<Column, 'type' | 'kind'> | undefined): ColumnType | undefined => (isList(c) ? 'text' : c?.type)
/** Would a column of this type make something else of it, by its text? */
export const isOdd = (v: unknown, type: ColumnType | undefined): boolean => mayRead(v) && readBack(v, type) !== v

/** What stands in the column as it is now. `called`: what this record is called there, if it has a name (`DashSync.nameOf`). */
export function readVal(x: Val, col: Pick<Column, 'type' | 'kind'> | undefined, called: (to: string, rid: number) => string | undefined): unknown {
  if (x.v === null || x.v === undefined || !col) return x.v
  const type = typeIn(col)
  if (Array.isArray(x.v)) {
    // (once the column is no link, nobody can tell from the numbers which records they are: their names. A list of choices is text as it is)
    if (!x.v.length) return isList(col) ? x.v : null
    const as = x.v.some((y) => typeof y === 'number') ? x.as : {}
    if (!as || col.kind === (as.to === undefined ? 'multi' : 'link')) return x.v
    const text = (as.to === undefined ? x.v : recordsIn(x.v).map((rid) => called(as.to!, rid)).filter(Boolean)).join(', ')
    return text === '' ? null : readBack(text, type)
  }
  if (isList(col) && typeof x.v !== 'string') return readBack(x.v, type) // (also one that was typed as a number)
  return x.in === type || (isText(x.in) && isText(type)) || !mayRead(x.v) ? x.v : readBack(x.v, type)
}
/** Does it have to be kept beside what is shown of it? */
export const isKept = (x: Val, shown: unknown): boolean => x.as !== undefined || shown !== x.v || (x.in !== undefined && isOdd(x.v, x.in))
