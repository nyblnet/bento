// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Days as somebody types them, where a cell takes a day.
//
// 4-Mar-2026 is one day. 3/4/2026 is two, and dash guesses neither: it stays text, and that is said once in a workbook, with a
// button for each order. What is chosen counts for what is typed from then on in this workbook on this computer; it is not in
// the file, because it is about this person's hands and not about the workbook. Pasting and CSV go by their own rule (import.ts).

export type DayOrder = 'dmy' | 'mdy'

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
/** `Mar`, `Sept` and `March`, and no Marble */
const monthOf = (word: string): number => { const w = word.toLowerCase(); return w.length < 3 ? 0 : MONTHS.findIndex((m) => m.startsWith(w)) + 1 }
const two = (n: number): string => String(n).padStart(2, '0')
const day = (y: number, m: number, d: number): string | null => {
  const at = new Date(Date.UTC(y, m - 1, d))
  return m >= 1 && m <= 12 && at.getUTCMonth() === m - 1 && at.getUTCDate() === d && at.getUTCFullYear() === y ? `${y}-${two(m)}-${two(d)}` : null
}
/** a time there is; with another one behind it the text is no day */
const CLOCK = String.raw`(\s+(?:(?:0?[1-9]|1[0-2]):[0-5]\d(?::[0-5]\d)?\s*[ap]\.?m\.?|(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?))?`

/** `4-Mar-2026`, with a time after it or without, written so that a cell reads it; null for anything else. */
export function namedDay(text: string): string | null {
  const m = new RegExp(String.raw`^(\d{1,2})-([a-z]{3,9})\.?-(\d{4})${CLOCK}$`, 'i').exec(text.trim())
  const mo = m ? monthOf(m[2]) : 0, iso = m && mo ? day(Number(m[3]), mo, Number(m[1])) : null
  return iso && iso + (m![4] ?? '')
}

/** What a day in numbers comes to in either order (null: it is none in that one); null when the text is no such day at all. */
export function slashDay(text: string): Record<DayOrder, string | null> | null {
  // (1.2.10 is as likely a chapter; with a stop or a dash the year has four digits)
  const m = new RegExp(String.raw`^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})${CLOCK}$`, 'i').exec(text.trim())
  if (!m || (m[4].length === 2 && m[2] !== '/')) return null
  const y = m[4].length === 2 ? Number(m[4]) + (Number(m[4]) < 30 ? 2000 : 1900) : Number(m[4]), a = Number(m[1]), b = Number(m[3])
  const end = (iso: string | null): string | null => iso && iso + (m[5] ?? '')
  const dmy = end(day(y, b, a)), mdy = end(day(y, a, b))
  return dmy || mdy ? { dmy, mdy } : null
}

/** What was typed, as a cell that takes a day reads it. */
export const typedDay = (text: string, order: DayOrder | null): string => namedDay(text) ?? (order ? slashDay(text)?.[order] : null) ?? text

// --- what this person said, by workbook, in this browser only

const KEY = 'bento-dash-days:'
/** (where the browser keeps nothing, for as long as the window is open) */
const here = new Map<string, string>()
const read = (docId: string): string | null => { try { return localStorage.getItem(KEY + docId) ?? here.get(docId) ?? null } catch { return here.get(docId) ?? null } }
export const orderOf = (docId: string): DayOrder | null => { const v = read(docId); return v === 'dmy' || v === 'mdy' ? v : null }
export const asked = (docId: string): boolean => read(docId) !== null
export const setOrder = (docId: string, to: DayOrder | 'asked'): void => { here.set(docId, to); try { localStorage.setItem(KEY + docId, to) } catch { /* private mode */ } }
