// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Formula properties: a field whose value is COMPUTED from the page's others.
//
// WHAT IT IS IN THE FILE (docs/DECISIONS.md, 2026-12-21). One more `vt` word in
// `doc.fields`, `formula`, and one more key on that entry, `formula`, holding
// the expression as typed:
//
//   { "key": "days-left", "label": "Days left", "vt": "formula",
//     "formula": "dateBetween(prop(\"Due\"), today(), \"days\")" }
//
// NOTHING IS STORED ON A PAGE. The value is derived every time it is drawn,
// the rule calc.ts settled for magic notes and for the same reasons: change
// Due and Days left follows, with nothing downstream to keep in step, and the
// answer cannot go stale on disk. A build that predates this meets a field
// type it does not know and no `prop` block for it anywhere, so it shows
// nothing for it, edits nothing, and saves the schema entry back untouched.
//
// NO `eval`, NO `new Function` — a security boundary, not a style. The
// expression is text out of a file somebody mailed you. This is a small
// recursive-descent parser over a fixed grammar with three hard bounds, each a
// different attack: LENGTH (a 1e6-deep parenthesis bomb is refused before a
// single frame is spent on it), DEPTH (the parser counts its own nesting), and
// STEPS (evaluation is metered, so no expression — and no chain of formulas
// over formulas — can spin). Names are looked up in Maps and arrays, never on
// objects, so `constructor` and `__proto__` are just names nothing declares.
//
// DATES ARE CALENDAR ARITHMETIC. A date field holds `YYYY-MM-DD`, no zone, and
// every operation here works on whole civil days (and minutes, for now()) via
// integer arithmetic on the proleptic Gregorian calendar — no `new Date(iso)`,
// which is UTC midnight and therefore yesterday for half the world. Only
// `today()` and `now()` consult the clock, in the READER'S zone, through an
// injected `Date`, so a rig is not at the mercy of one.
//
// PURE and DOM-FREE: scripts/test-spaces-formula.ts loads it in node.

import type { Page } from './model.ts'
import type { FieldSpec } from './fields.ts'
import { isChecked } from './fieldkinds.ts'

// ---------------------------------------------------------------------------
// the bounds
// ---------------------------------------------------------------------------

/** Longest expression accepted, in UTF-16 units. A formula is a line, not a
 *  program; this is ten times the longest one anyone writes by hand. */
export const MAX_LENGTH = 2000
/** Deepest nesting of parentheses, calls and operators the parser will enter. */
export const MAX_DEPTH = 64
/** Most AST nodes in one expression. */
export const MAX_NODES = 600
/** Most nodes one evaluation may visit, formulas it reads included. */
export const MAX_STEPS = 20000
/** Longest text a formula may produce. */
export const MAX_TEXT = 10000

// ---------------------------------------------------------------------------
// values and types
// ---------------------------------------------------------------------------

/** What a formula can return. Inferred from the expression, never declared. */
export type FType = 'number' | 'text' | 'date' | 'checkbox'

/** A civil date: days since 1970-01-01 on the calendar, and minutes past
 *  midnight when it carries a time (now(), or a date moved by hours). */
export interface DateV { d: number; m?: number }

export type FVal = number | string | boolean | DateV | null

export const isDateV = (v: unknown): v is DateV =>
  !!v && typeof v === 'object' && typeof (v as DateV).d === 'number'

/** Why a formula cannot be computed at all — stopped at compile time. */
export type ErrCode =
  | 'empty' | 'tooLong' | 'tooDeep' | 'tooBig' | 'syntax' | 'unclosed'
  | 'unknownField' | 'unreadable' | 'unknownFunction' | 'args' | 'type' | 'branches'
  | 'propName' | 'unit' | 'cycle' | 'brokenRef'

export interface FormulaError {
  code: ErrCode
  /** UTF-16 offset into the expression, where there is one to point at */
  at?: number
  /** a field or function name, a unit, or the token that was not expected */
  name?: string
  /** for `type`: what the place needed and what it got; for `branches` the two */
  expected?: FType
  got?: FType
  /** for `args` */
  min?: number
  max?: number
  /** for `cycle`: the key of the formula the loop came back to */
  ref?: string
}

/** Something that went wrong while COMPUTING — the value is left empty and the
 *  editor says why, but nothing is broken. */
export type Note = 'divZero' | 'overflow' | 'steps' | 'badDate'

// ---------------------------------------------------------------------------
// the calendar
// ---------------------------------------------------------------------------

/** Days from 1970-01-01 to y-m-d (proleptic Gregorian) — Hinnant's algorithm,
 *  integers only, no Date object and so no timezone. */
export function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

/** The inverse: a day number back to [year, month, day]. */
export function civilFromDays(z: number): [number, number, number] {
  z += 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  const y = yoe + era * 400
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1
  const m = mp + (mp < 10 ? 3 : -9)
  return [y + (m <= 2 ? 1 : 0), m, d]
}

const daysInMonth = (y: number, m: number): number =>
  daysFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - daysFromCivil(y, m, 1)

/** Earliest and latest day a formula may produce: years 1 to 9999. */
const MIN_DAY = daysFromCivil(1, 1, 1)
const MAX_DAY = daysFromCivil(9999, 12, 31)

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/

/** `YYYY-MM-DD` (optionally `THH:MM`) → a date, or null for anything else,
 *  including a day the calendar does not have (2026-02-30). */
export function parseDate(s: unknown): DateV | null {
  if (typeof s !== 'string') return null
  const m = ISO_DATE.exec(s.trim())
  if (!m) return null
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null
  const out: DateV = { d: daysFromCivil(y, mo, d) }
  if (m[4] !== undefined) {
    const h = Number(m[4]), mi = Number(m[5])
    if (h > 23 || mi > 59) return null
    out.m = h * 60 + mi
  }
  return out
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** A date as the format writes one: `YYYY-MM-DD`, plus `THH:MM` with a time. */
export function isoOf(v: DateV): string {
  const [y, m, d] = civilFromDays(v.d)
  const day = `${pad(y, 4)}-${pad(m)}-${pad(d)}`
  return v.m === undefined ? day : `${day}T${pad(Math.floor(v.m / 60))}:${pad(v.m % 60)}`
}

/** The reader's calendar day, from an injected clock. */
export const todayOf = (now: Date): DateV => ({ d: daysFromCivil(now.getFullYear(), now.getMonth() + 1, now.getDate()) })
/** …and the minute. */
export const nowOf = (now: Date): DateV => ({ ...todayOf(now), m: now.getHours() * 60 + now.getMinutes() })

/**
 * ONE CLOCK PER PAINT. now() and today() read the same instant for every row
 * and every formula drawn in one synchronous pass — a table must not show two
 * rows computed a minute apart, or sort by values that moved under it. The
 * instant is held until the current task ends, then released.
 */
let held: Date | null = null
export function renderClock(): Date {
  if (held) return held
  held = new Date()
  const release = () => { held = null }
  if (typeof queueMicrotask === 'function') queueMicrotask(release)
  else Promise.resolve().then(release)
  return held
}

const UNIT_ALIAS = new Map<string, string>([
  ['minute', 'minutes'], ['minutes', 'minutes'], ['min', 'minutes'], ['mins', 'minutes'],
  ['hour', 'hours'], ['hours', 'hours'], ['h', 'hours'],
  ['day', 'days'], ['days', 'days'], ['d', 'days'],
  ['week', 'weeks'], ['weeks', 'weeks'], ['w', 'weeks'],
  ['month', 'months'], ['months', 'months'],
  ['quarter', 'quarters'], ['quarters', 'quarters'],
  ['year', 'years'], ['years', 'years'], ['y', 'years'],
])
const unitOf = (s: unknown): string | undefined =>
  typeof s === 'string' ? UNIT_ALIAS.get(s.trim().toLowerCase()) : undefined

/** Move a date by n units. Months clamp to the month's last day (Jan 31 + 1
 *  month is Feb 28 or 29), the rule every calendar app follows. */
export function dateAdd(v: DateV, n: number, unit: string): DateV | null {
  const k = Math.trunc(n)
  if (!Number.isFinite(k)) return null
  let out: DateV
  switch (unit) {
    case 'minutes':
    case 'hours': {
      const t = v.d * 1440 + (v.m ?? 0) + k * (unit === 'hours' ? 60 : 1)
      out = { d: Math.floor(t / 1440), m: ((t % 1440) + 1440) % 1440 }
      break
    }
    case 'days': out = { ...v, d: v.d + k }; break
    case 'weeks': out = { ...v, d: v.d + k * 7 }; break
    case 'months':
    case 'quarters':
    case 'years': {
      const step = unit === 'years' ? 12 : unit === 'quarters' ? 3 : 1
      if (Math.abs(k * step) > 12 * 10000) return null
      const [y, m, d] = civilFromDays(v.d)
      const total = y * 12 + (m - 1) + k * step
      const ny = Math.floor(total / 12), nm = total - ny * 12 + 1
      if (ny < 1 || ny > 9999) return null
      out = { ...v, d: daysFromCivil(ny, nm, Math.min(d, daysInMonth(ny, nm))) }
      break
    }
    default: return null
  }
  return out.d < MIN_DAY || out.d > MAX_DAY ? null : out
}

/** How many whole units from b to a — a − b, truncated toward zero. */
export function dateBetween(a: DateV, b: DateV, unit: string): number | null {
  const mins = (a.d - b.d) * 1440 + (a.m ?? 0) - (b.m ?? 0)
  switch (unit) {
    case 'minutes': return mins
    case 'hours': return Math.trunc(mins / 60)
    case 'days': return Math.trunc(mins / 1440)
    case 'weeks': return Math.trunc(mins / 10080)
    case 'months':
    case 'quarters':
    case 'years': {
      const [ay, am, ad] = civilFromDays(a.d)
      const [by, bm, bd] = civilFromDays(b.d)
      let months = (ay * 12 + am) - (by * 12 + bm)
      // a month is not complete until the same day-of-month (and minute)
      const aIn = ad * 1440 + (a.m ?? 0), bIn = bd * 1440 + (b.m ?? 0)
      if (months > 0 && aIn < bIn) months--
      else if (months < 0 && aIn > bIn) months++
      return unit === 'months' ? months : Math.trunc(months / (unit === 'years' ? 12 : 3))
    }
    default: return null
  }
}

// ---------------------------------------------------------------------------
// the lexer — iterative, so no input can grow the stack
// ---------------------------------------------------------------------------

type TokKind = 'num' | 'str' | 'id' | 'brace' | 'op' | 'end'
interface Tok { k: TokKind; v: string; at: number; end: number; n?: number }

const OPS2 = new Set(['==', '!=', '<=', '>=', '&&', '||', '<>'])
const OPS1 = new Set(['+', '-', '*', '/', '%', '^', '(', ')', ',', '.', '?', ':', '<', '>', '!', '='])
const ID_START = /[\p{L}_$]/u
const ID_PART = /[\p{L}\p{N}_$]/u

function lex(src: string): Tok[] | FormulaError {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    const at = i
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i, i + 64))!
      i += m[0].length
      out.push({ k: 'num', v: m[0], at, end: i, n: Number(m[0]) })
      continue
    }
    if (c === '"' || c === '\'' || c === '\u201c' || c === '\u2018') {
      // curly quotes too: a phone keyboard and a pasted Notion formula both
      // produce them, and refusing what the person can see as a quote is not
      // a security property
      const close = c === '\u201c' ? '\u201d' : c === '\u2018' ? '\u2019' : c
      let s = ''
      i++
      for (;;) {
        if (i >= src.length) return { code: 'unclosed', at }
        const d = src[i]
        if (d === close) { i++; break }
        if (d === '\\' && i + 1 < src.length) {
          const e = src[i + 1]
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e
          i += 2
          continue
        }
        s += d
        i++
      }
      out.push({ k: 'str', v: s, at, end: i })
      continue
    }
    if (c === '{') {
      // {Field name} — a property by name, spaces and all
      const end = src.indexOf('}', i + 1)
      if (end < 0) return { code: 'unclosed', at }
      i = end + 1
      out.push({ k: 'brace', v: src.slice(at + 1, end).trim(), at, end: i })
      continue
    }
    if (ID_START.test(c)) {
      let j = i + 1
      while (j < src.length && ID_PART.test(src[j])) j++
      out.push({ k: 'id', v: src.slice(i, j), at, end: j })
      i = j
      continue
    }
    const two = src.slice(i, i + 2)
    if (OPS2.has(two)) { out.push({ k: 'op', v: two === '<>' ? '!=' : two, at, end: i + 2 }); i += 2; continue }
    if (OPS1.has(c)) { out.push({ k: 'op', v: c === '=' ? '==' : c, at, end: i + 1 }); i++; continue }
    // the curly-quote twins and the math signs people paste
    if (c === '\u2212') { out.push({ k: 'op', v: '-', at, end: i + 1 }); i++; continue }
    if (c === '\u00d7') { out.push({ k: 'op', v: '*', at, end: i + 1 }); i++; continue }
    if (c === '\u00f7') { out.push({ k: 'op', v: '/', at, end: i + 1 }); i++; continue }
    if (c === '\u2260') { out.push({ k: 'op', v: '!=', at, end: i + 1 }); i++; continue }
    if (c === '\u2264') { out.push({ k: 'op', v: '<=', at, end: i + 1 }); i++; continue }
    if (c === '\u2265') { out.push({ k: 'op', v: '>=', at, end: i + 1 }); i++; continue }
    return { code: 'syntax', at, name: [...src.slice(i, i + 2)][0] }
  }
  out.push({ k: 'end', v: '', at: src.length, end: src.length })
  return out
}

// ---------------------------------------------------------------------------
// the parser — precedence climbing with a depth counter
// ---------------------------------------------------------------------------

export type Node =
  | { k: 'num'; v: number; at: number }
  | { k: 'str'; v: string; at: number }
  | { k: 'bool'; v: boolean; at: number }
  | { k: 'field'; name: string; at: number }
  | { k: 'call'; name: string; args: Node[]; at: number }
  | { k: 'un'; op: '-' | '!'; a: Node; at: number }
  | { k: 'bin'; op: string; a: Node; b: Node; at: number }

class Fail { readonly err: FormulaError; constructor(err: FormulaError) { this.err = err } }

function parse(toks: Tok[]): Node {
  let p = 0
  let depth = 0
  let nodes = 0
  const peek = () => toks[p]
  const isOp = (v: string) => toks[p].k === 'op' && toks[p].v === v
  const isWord = (w: string) => toks[p].k === 'id' && toks[p].v.toLowerCase() === w
  const fail = (t: Tok = toks[p]): never => {
    throw new Fail(t.k === 'end' ? { code: 'syntax', at: t.at, name: '' } : { code: 'syntax', at: t.at, name: t.v })
  }
  const node = <N extends Node>(n: N): N => {
    if (++nodes > MAX_NODES) throw new Fail({ code: 'tooBig', at: n.at, max: MAX_NODES })
    return n
  }
  const enter = (at: number) => {
    if (++depth > MAX_DEPTH) throw new Fail({ code: 'tooDeep', at, max: MAX_DEPTH })
  }
  const expect = (v: string) => { if (!isOp(v)) fail(); p++ }

  const ternary = (): Node => {
    const c = or()
    if (isOp('?')) {
      const at = peek().at
      p++
      enter(at)
      const a = ternary()
      expect(':')
      const b = ternary()
      depth--
      return node({ k: 'call', name: 'if', args: [c, a, b], at })
    }
    return c
  }
  const or = (): Node => {
    let a = and()
    while (isOp('||') || isWord('or')) {
      const at = peek().at
      p++
      a = node({ k: 'bin', op: '||', a, b: and(), at })
    }
    return a
  }
  const and = (): Node => {
    let a = not()
    while (isOp('&&') || isWord('and')) {
      const at = peek().at
      p++
      a = node({ k: 'bin', op: '&&', a, b: not(), at })
    }
    return a
  }
  const not = (): Node => {
    // `not x` the word; `not(x)` is the function, reached through primary
    if ((isOp('!') || (isWord('not') && !(toks[p + 1]?.k === 'op' && toks[p + 1].v === '(')))) {
      const at = peek().at
      p++
      enter(at)
      const a = not()
      depth--
      return node({ k: 'un', op: '!', a, at })
    }
    return cmp()
  }
  const CMP = new Set(['==', '!=', '<', '<=', '>', '>='])
  const cmp = (): Node => {
    let a = add()
    while (peek().k === 'op' && CMP.has(peek().v)) {
      const t = toks[p++]
      a = node({ k: 'bin', op: t.v, a, b: add(), at: t.at })
    }
    return a
  }
  const add = (): Node => {
    let a = mul()
    while (isOp('+') || isOp('-')) {
      const t = toks[p++]
      a = node({ k: 'bin', op: t.v, a, b: mul(), at: t.at })
    }
    return a
  }
  const mul = (): Node => {
    let a = unary()
    while (isOp('*') || isOp('/') || isOp('%')) {
      const t = toks[p++]
      a = node({ k: 'bin', op: t.v, a, b: unary(), at: t.at })
    }
    return a
  }
  const unary = (): Node => {
    if (isOp('-') || isOp('+')) {
      const t = toks[p++]
      enter(t.at)
      const a = unary()
      depth--
      return t.v === '-' ? node({ k: 'un', op: '-', a, at: t.at }) : a
    }
    return pow()
  }
  const pow = (): Node => {
    const a = postfix()
    if (isOp('^')) {
      const t = toks[p++]
      enter(t.at)
      // right-associative: 2^3^2 is 2^9; the exponent may carry its own sign
      const b = unary()
      depth--
      return node({ k: 'bin', op: '^', a, b, at: t.at })
    }
    return a
  }
  const args = (): Node[] => {
    const out: Node[] = []
    expect('(')
    if (isOp(')')) { p++; return out }
    for (;;) {
      out.push(ternary())
      if (isOp(',')) { p++; continue }
      expect(')')
      return out
    }
  }
  const postfix = (): Node => {
    let a = primary()
    // METHOD SYNTAX, Notion 2's: x.lower() is lower(x)
    while (isOp('.')) {
      p++
      const t = peek()
      if (t.k !== 'id') fail()
      p++
      enter(t.at)
      const rest = isOp('(') ? args() : []
      depth--
      a = node({ k: 'call', name: t.v, args: [a, ...rest], at: t.at })
    }
    return a
  }
  const primary = (): Node => {
    const t = peek()
    if (t.k === 'num') { p++; return node({ k: 'num', v: t.n!, at: t.at }) }
    if (t.k === 'str') { p++; return node({ k: 'str', v: t.v, at: t.at }) }
    if (t.k === 'brace') { p++; return node({ k: 'field', name: t.v, at: t.at }) }
    if (t.k === 'id') {
      p++
      const w = t.v.toLowerCase()
      if (isOp('(')) {
        enter(t.at)
        const a = args()
        depth--
        // prop("Name") IS a field reference — resolved like {Name}
        if (w === 'prop') {
          if (a.length !== 1 || a[0].k !== 'str') throw new Fail({ code: 'propName', at: t.at })
          return node({ k: 'field', name: a[0].v, at: t.at })
        }
        return node({ k: 'call', name: t.v, args: a, at: t.at })
      }
      if (w === 'true' || w === 'false') return node({ k: 'bool', v: w === 'true', at: t.at })
      // a bare word is a property name: `Estimate * 2`
      return node({ k: 'field', name: t.v, at: t.at })
    }
    if (isOp('(')) {
      p++
      enter(t.at)
      const e = ternary()
      depth--
      expect(')')
      return e
    }
    return fail()
  }

  const root = ternary()
  if (peek().k !== 'end') fail()
  return root
}

// ---------------------------------------------------------------------------
// functions
// ---------------------------------------------------------------------------

/** Each function's argument types ('any' takes anything) and result. A
 *  result of 'same' is the type of the arguments after the first (if). */
interface FnSpec { args: Array<FType | 'any'>; rest?: FType | 'any'; min: number; ret: FType | 'same' }

/** The function table. A Map, so `constructor` is not in it. */
const FNS = new Map<string, FnSpec>([
  ['if', { args: ['checkbox', 'any', 'any'], min: 3, ret: 'same' }],
  ['concat', { args: ['any'], rest: 'any', min: 1, ret: 'text' }],
  ['length', { args: ['text'], min: 1, ret: 'number' }],
  ['contains', { args: ['text', 'text'], min: 2, ret: 'checkbox' }],
  ['lower', { args: ['text'], min: 1, ret: 'text' }],
  ['upper', { args: ['text'], min: 1, ret: 'text' }],
  ['round', { args: ['number', 'number'], min: 1, ret: 'number' }],
  ['floor', { args: ['number'], min: 1, ret: 'number' }],
  ['ceil', { args: ['number'], min: 1, ret: 'number' }],
  ['abs', { args: ['number'], min: 1, ret: 'number' }],
  ['min', { args: ['number'], rest: 'number', min: 1, ret: 'number' }],
  ['max', { args: ['number'], rest: 'number', min: 1, ret: 'number' }],
  ['now', { args: [], min: 0, ret: 'date' }],
  ['today', { args: [], min: 0, ret: 'date' }],
  ['dateAdd', { args: ['date', 'number', 'text'], min: 3, ret: 'date' }],
  ['dateSubtract', { args: ['date', 'number', 'text'], min: 3, ret: 'date' }],
  ['dateBetween', { args: ['date', 'date', 'text'], min: 3, ret: 'number' }],
  ['formatDate', { args: ['date', 'text'], min: 1, ret: 'text' }],
  ['empty', { args: ['any'], min: 1, ret: 'checkbox' }],
  ['not', { args: ['checkbox'], min: 1, ret: 'checkbox' }],
  ['toNumber', { args: ['any'], min: 1, ret: 'number' }],
  ['format', { args: ['any'], min: 1, ret: 'text' }],
  ['title', { args: [], min: 0, ret: 'text' }],
])

/** Function names, case-insensitively, to their canonical spelling. */
const FN_NAMES = new Map<string, string>([...FNS.keys()].map((k) => [k.toLowerCase(), k]))

/** Every function, for the editor's completion list: name and a signature. */
export const FUNCTIONS: ReadonlyArray<{ name: string; sig: string }> = [
  { name: 'prop', sig: 'prop("Name")' },
  { name: 'if', sig: 'if(condition, then, else)' },
  { name: 'concat', sig: 'concat(text, …)' },
  { name: 'length', sig: 'length(text)' },
  { name: 'contains', sig: 'contains(text, part)' },
  { name: 'lower', sig: 'lower(text)' },
  { name: 'upper', sig: 'upper(text)' },
  { name: 'round', sig: 'round(number, places)' },
  { name: 'floor', sig: 'floor(number)' },
  { name: 'ceil', sig: 'ceil(number)' },
  { name: 'abs', sig: 'abs(number)' },
  { name: 'min', sig: 'min(number, …)' },
  { name: 'max', sig: 'max(number, …)' },
  { name: 'now', sig: 'now()' },
  { name: 'today', sig: 'today()' },
  { name: 'dateAdd', sig: 'dateAdd(date, n, "days")' },
  { name: 'dateSubtract', sig: 'dateSubtract(date, n, "days")' },
  { name: 'dateBetween', sig: 'dateBetween(date, date, "days")' },
  { name: 'formatDate', sig: 'formatDate(date, "YYYY-MM-DD")' },
  { name: 'empty', sig: 'empty(value)' },
  { name: 'not', sig: 'not(condition)' },
  { name: 'toNumber', sig: 'toNumber(value)' },
  { name: 'format', sig: 'format(value)' },
  { name: 'title', sig: 'title()' },
]

// ---------------------------------------------------------------------------
// binding and type inference
// ---------------------------------------------------------------------------

/** What a field reads as INSIDE a formula. Everything with words is text —
 *  a select is its option's LABEL, so prop("Status") == "Done" reads the way
 *  the board does. */
function fieldType(f: FieldSpec): FType {
  switch (f.vt) {
    case 'number': return 'number'
    case 'date': return 'date'
    case 'checkbox': return 'checkbox'
    default: return 'text'
  }
}

/** A field by the name a formula uses: its label (case-insensitively), else
 *  its key. Labels first because that is what a person types and sees. */
export function fieldNamed(fields: FieldSpec[], name: string): FieldSpec | undefined {
  const n = name.trim().toLowerCase()
  if (!n) return undefined
  return fields.find((f) => typeof f?.label === 'string' && f.label.trim().toLowerCase() === n)
    ?? fields.find((f) => typeof f?.key === 'string' && f.key.toLowerCase() === n)
}

/** Can a formula read this property? Not a relation or a rollup (relations.ts). */
export const isReadable = (f: Pick<FieldSpec, 'vt'>): boolean => f.vt !== 'relation' && f.vt !== 'rollup'

export const isFormula = (f: Pick<FieldSpec, 'vt'> | undefined | null): boolean => f?.vt === 'formula'

/** The expression a formula field carries, or '' — coerced, never trusted. */
export const exprOf = (f: FieldSpec | undefined): string =>
  typeof (f as { formula?: unknown } | undefined)?.formula === 'string' ? (f as { formula: string }).formula : ''

/** A resolved AST: field nodes carry their key, calls their canonical name. */
type BNode =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'field'; key: string; vt: string }
  | { k: 'call'; name: string; args: BNode[] }
  | { k: 'un'; op: '-' | '!'; a: BNode }
  | { k: 'bin'; op: string; a: BNode; b: BNode }

export interface Compiled {
  key: string
  ok: boolean
  error?: FormulaError
  type?: FType
  ast?: BNode
  /** field keys it reads directly, formulas included */
  refs: string[]
  /** the plain (non-formula) fields it reads, through every formula it reads */
  leaves: string[]
  /** reads the clock, so its value is only as fresh as the paint */
  clock: boolean
  /** reads the page title */
  title: boolean
}

interface Ctx {
  fields: FieldSpec[]
  compiled: Map<string, Compiled>
  /** formula keys being compiled, innermost last — a repeat is a cycle */
  stack: string[]
}

/** Type a node. Throws Fail. `blank` marks the literal "" — the one value
 *  that may stand for "nothing" in any branch of an if(). */
interface Typed { t: FType; n: BNode; blank?: boolean }

function bind(node: Node, cx: Ctx, out: { refs: Set<string>; leaves: Set<string>; clock: boolean; title: boolean }): Typed {
  const need = (got: Typed, want: FType | 'any', at: number, where: string): void => {
    if (want !== 'any' && got.t !== want && !got.blank) {
      throw new Fail({ code: 'type', at, name: where, expected: want, got: got.t })
    }
  }
  switch (node.k) {
    case 'num': return { t: 'number', n: { k: 'num', v: node.v } }
    case 'str': return { t: 'text', n: { k: 'str', v: node.v }, blank: node.v === '' }
    case 'bool': return { t: 'checkbox', n: { k: 'bool', v: node.v } }
    case 'field': {
      const f = fieldNamed(cx.fields, node.name)
      if (!f) throw new Fail({ code: 'unknownField', at: node.at, name: node.name })
      // A relation is a list of page ids and a rollup is worked out over the
      // whole space; this language has neither. Said, not read as empty: an
      // empty answer is one somebody would believe.
      if (!isReadable(f)) throw new Fail({ code: 'unreadable', at: node.at, name: String(f.label ?? f.key) })
      out.refs.add(f.key)
      if (isFormula(f)) {
        const dep = compileIn(f, cx)
        if (!dep.ok) {
          // A CYCLE is this formula's own error only if it is ON the loop —
          // the formula the loop came back to is still being compiled, below
          // us on the stack. A formula that merely reads one from outside is
          // broken by it, and says so in those words.
          const e = dep.error
          if (e?.code === 'cycle' && e.ref && cx.stack.includes(e.ref)) throw new Fail({ ...e, at: node.at })
          throw new Fail({ code: 'brokenRef', at: node.at, name: String(f.label ?? f.key) })
        }
        for (const l of dep.leaves) out.leaves.add(l)
        if (dep.clock) out.clock = true
        if (dep.title) out.title = true
        return { t: dep.type!, n: { k: 'field', key: f.key, vt: 'formula' } }
      }
      out.leaves.add(f.key)
      return { t: fieldType(f), n: { k: 'field', key: f.key, vt: String(f.vt) } }
    }
    case 'un': {
      const a = bind(node.a, cx, out)
      if (node.op === '-') { need(a, 'number', node.at, '-'); return { t: 'number', n: { k: 'un', op: '-', a: a.n } } }
      need(a, 'checkbox', node.at, 'not'); return { t: 'checkbox', n: { k: 'un', op: '!', a: a.n } }
    }
    case 'bin': {
      const a = bind(node.a, cx, out)
      const b = bind(node.b, cx, out)
      const n: BNode = { k: 'bin', op: node.op, a: a.n, b: b.n }
      switch (node.op) {
        case '+':
          // text on either side joins; numbers add; nothing else does
          if (a.t === 'text' || b.t === 'text') return { t: 'text', n: { ...n, op: 'cat' } }
          need(a, 'number', node.at, '+'); need(b, 'number', node.at, '+')
          return { t: 'number', n }
        case '-': case '*': case '/': case '%': case '^':
          need(a, 'number', node.at, node.op); need(b, 'number', node.at, node.op)
          return { t: 'number', n }
        case '&&': case '||':
          need(a, 'checkbox', node.at, node.op === '&&' ? 'and' : 'or')
          need(b, 'checkbox', node.at, node.op === '&&' ? 'and' : 'or')
          return { t: 'checkbox', n }
        case '==': case '!=':
          return { t: 'checkbox', n }
        default:
          // an ORDER needs two of a kind: a date is not "less than" a number
          if (!a.blank && !b.blank && a.t !== b.t) {
            throw new Fail({ code: 'type', at: node.at, name: node.op, expected: a.t, got: b.t })
          }
          return { t: 'checkbox', n }
      }
    }
    case 'call': {
      const name = FN_NAMES.get(node.name.toLowerCase())
      const spec = name ? FNS.get(name) : undefined
      if (!name || !spec) throw new Fail({ code: 'unknownFunction', at: node.at, name: node.name })
      const max = spec.rest ? Infinity : spec.args.length
      if (node.args.length < spec.min || node.args.length > max) {
        throw new Fail({ code: 'args', at: node.at, name, min: spec.min, max: spec.rest ? undefined : spec.args.length })
      }
      const typed = node.args.map((a) => bind(a, cx, out))
      typed.forEach((a, i) => need(a, spec.args[i] ?? spec.rest ?? 'any', node.args[i].at, name))
      if (name === 'now' || name === 'today') out.clock = true
      if (name === 'title') out.title = true
      // a unit written as a literal is checked now, not at every paint
      if ((name === 'dateAdd' || name === 'dateSubtract' || name === 'dateBetween') && node.args[2].k === 'str'
        && !unitOf(node.args[2].v)) {
        throw new Fail({ code: 'unit', at: node.args[2].at, name: node.args[2].v })
      }
      const n: BNode = { k: 'call', name, args: typed.map((a) => a.n) }
      if (spec.ret !== 'same') return { t: spec.ret, n }
      // if(): both branches one type, except that "" stands for "nothing"
      const [, x, y] = typed
      if (x.blank && y.blank) return { t: 'text', n, blank: true }
      if (x.blank) return { t: y.t, n }
      if (y.blank) return { t: x.t, n }
      if (x.t !== y.t) throw new Fail({ code: 'branches', at: node.at, name: 'if', expected: x.t, got: y.t })
      return { t: x.t, n }
    }
  }
}

function compileIn(f: FieldSpec, cx: Ctx): Compiled {
  const have = cx.compiled.get(f.key)
  if (have) return have
  if (cx.stack.includes(f.key)) {
    return {
      key: f.key, ok: false, error: { code: 'cycle', name: String(f.label ?? f.key), ref: f.key },
      refs: [], leaves: [], clock: false, title: false,
    }
  }
  cx.stack.push(f.key)
  const out = compileExpr(exprOf(f), cx, f.key)
  cx.stack.pop()
  cx.compiled.set(f.key, out)
  return out
}

/** The properties a formula that did NOT bind still names. Binding stops at
 *  the first mistake, and the leaves are what decide which pages the formula —
 *  now its "Error" — is on (appliesTo): one unknown name or a newer build's
 *  function must not make it vanish from the page it belongs to. */
function reads(n: Node, cx: Ctx, out: { refs: Set<string>; leaves: Set<string> }): void {
  if (n.k === 'field') {
    const f = fieldNamed(cx.fields, n.name)
    if (!f) return
    out.refs.add(f.key)
    if (isFormula(f)) for (const l of cx.compiled.get(f.key)?.leaves ?? []) out.leaves.add(l)
    else out.leaves.add(f.key)
  } else if (n.k === 'call') n.args.forEach((a) => reads(a, cx, out))
  else if (n.k === 'un') reads(n.a, cx, out)
  else if (n.k === 'bin') { reads(n.a, cx, out); reads(n.b, cx, out) }
}

function compileExpr(src: string, cx: Ctx, key: string): Compiled {
  const acc = { refs: new Set<string>(), leaves: new Set<string>(), clock: false, title: false }
  const done = (o: Partial<Compiled>): Compiled => ({
    key, ok: false, refs: [...acc.refs], leaves: [...acc.leaves], clock: acc.clock, title: acc.title, ...o,
  })
  if (!src.trim()) return done({ error: { code: 'empty' } })
  // LENGTH FIRST, before a single token: a megabyte of '(' costs one compare
  if (src.length > MAX_LENGTH) return done({ error: { code: 'tooLong', max: MAX_LENGTH } })
  const toks = lex(src)
  if (!Array.isArray(toks)) return done({ error: toks })
  let ast: Node | undefined
  try {
    ast = parse(toks)
    const typed = bind(ast, cx, acc)
    return done({ ok: true, type: typed.t, ast: typed.n })
  } catch (e) {
    if (e instanceof Fail) {
      if (ast) reads(ast, cx, acc)
      return done({ error: e.err })
    }
    // RangeError from a stack the bounds above should make unreachable: still
    // an error the editor can show, never an exception out of a render
    return done({ error: { code: 'tooDeep', max: MAX_DEPTH } })
  }
}

/**
 * Compile an expression against a schema — what the editor previews as you
 * type. `selfKey` is the field being edited, so a reference to itself (or to
 * a formula that reads it back) is the cycle it is.
 */
export function compileFormula(
  fields: FieldSpec[], src: string, selfKey = '\u0000new', selfLabel = '\u0000',
): Compiled {
  // The field being edited is compiled AS IF it already held this expression
  // and this name — so typing its own name is the cycle it would be, rather
  // than "no property called…" for a property that is about to exist.
  const list = (Array.isArray(fields) ? fields : []).filter((f) => f && typeof f.key === 'string')
  const self = { key: selfKey, label: selfLabel || '\u0000', vt: 'formula', formula: src } as FieldSpec
  const schema = list.some((f) => f.key === selfKey)
    ? list.map((f) => (f.key === selfKey ? { ...f, ...self } as FieldSpec : f))
    : [...list, self]
  const cx: Ctx = { fields: schema, compiled: new Map(), stack: [selfKey] }
  return compileExpr(src, cx, selfKey)
}

// ---------------------------------------------------------------------------
// the schema's formulas, compiled once per schema
// ---------------------------------------------------------------------------

const cache = new Map<string, Map<string, Compiled>>()

const sigOf = (fields: FieldSpec[]): string =>
  fields.map((f) => `${String(f?.key)}\u0001${String(f?.label)}\u0001${String(f?.vt)}\u0001${isFormula(f) ? exprOf(f) : ''}`).join('\u0002')

/** Every formula field in a schema, compiled. Memoised on the schema's text,
 *  so a 500-row table compiles each formula once, not 500 times. */
export function compiledFormulas(fields: FieldSpec[]): Map<string, Compiled> {
  const list = (Array.isArray(fields) ? fields : []).filter((f) => f && typeof f.key === 'string')
  if (!list.some(isFormula)) return new Map()
  const sig = sigOf(list)
  const hit = cache.get(sig)
  if (hit) return hit
  const cx: Ctx = { fields: list, compiled: new Map(), stack: [] }
  const out = new Map<string, Compiled>()
  for (const f of list) if (isFormula(f)) out.set(f.key, compileIn(f, cx))
  if (cache.size > 32) cache.clear()
  cache.set(sig, out)
  return out
}

/** The result type a formula field has, or undefined when it does not compile. */
export function resultType(fields: FieldSpec[], key: string): FType | undefined {
  const c = compiledFormulas(fields).get(key)
  return c?.ok ? c.type : undefined
}

// ---------------------------------------------------------------------------
// evaluation
// ---------------------------------------------------------------------------

export interface EvalEnv {
  fields: FieldSpec[]
  /** the page's stored values, by field key (fields.ts valuesOf) */
  values: Map<string, unknown>
  /** the instant now() and today() read */
  now: Date
  /** the page's title, for title() */
  title?: string
  /** for formatDate's month and weekday names; English when absent */
  locale?: string
}

export interface Result { value: FVal; note?: Note }

class Abort { readonly note: Note; constructor(note: Note) { this.note = note } }

/** One field's stored value, read as its formula type. Anything that is not
 *  a value of that type reads as empty — never as a guess. */
function readField(f: FieldSpec | undefined, raw: unknown): FVal {
  if (!f) return null
  switch (f.vt) {
    case 'number': {
      if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean' || Array.isArray(raw)) return null
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
      return Number.isFinite(n) ? n : null
    }
    case 'date': return parseDate(raw)
    case 'checkbox': return isChecked(raw)
    case 'select': {
      if (raw === '' || raw === null || raw === undefined) return null
      return f.options?.find((o) => o.id === String(raw))?.label ?? String(raw)
    }
    case 'labels': {
      if (Array.isArray(raw)) return raw.length ? raw.map((x) => f.options?.find((o) => o.id === String(x))?.label ?? String(x)).join(', ') : null
      return raw === '' || raw === null || raw === undefined ? null : String(raw)
    }
    default:
      if (raw === '' || raw === null || raw === undefined) return null
      return typeof raw === 'object' ? null : String(raw)
  }
}

const tidy = (n: number): number => Math.abs(n) < 1e-10 ? 0 : Number(n.toPrecision(12))

/** A value as text — what format(), concat() and `text + x` produce. */
export function textOf(v: FVal): string {
  if (v === null) return ''
  if (typeof v === 'number') return String(tidy(v))
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (isDateV(v)) return isoOf(v)
  return v
}

const isEmpty = (v: FVal): boolean => v === null || v === '' || v === 0 || v === false

function same(a: FVal, b: FVal): boolean {
  if (a === null || b === null) return a === b
  if (isDateV(a) && isDateV(b)) return a.d === b.d && (a.m ?? 0) === (b.m ?? 0)
  if (typeof a === 'number' && typeof b === 'number') return tidy(a) === tidy(b)
  return a === b
}

function order(a: FVal, b: FVal): number | null {
  if (a === null || b === null) return null
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (isDateV(a) && isDateV(b)) return (a.d - b.d) * 1440 + (a.m ?? 0) - (b.m ?? 0)
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  return null
}

const num = (v: FVal): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: FVal): string | null => (v === null ? null : typeof v === 'string' ? v : textOf(v))

function checkNum(n: number): number {
  if (!Number.isFinite(n)) throw new Abort('overflow')
  return n
}
function checkText(s: string): string {
  if (s.length > MAX_TEXT) throw new Abort('overflow')
  return s
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** A month or weekday name in the reader's language, from the calendar day
 *  read in UTC — the day IS the calendar day, so no zone can move it. */
function nameOf(kind: 'month' | 'weekday', style: 'long' | 'short', d: number, locale?: string): string {
  const [y, m, dd] = civilFromDays(d)
  try {
    return new Intl.DateTimeFormat(locale || 'en', { [kind]: style, timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, dd)))
  } catch {
    const en = kind === 'month' ? MONTHS_EN[m - 1] : DAYS_EN[((d % 7) + 11) % 7]
    return style === 'short' ? en.slice(0, 3) : en
  }
}

/**
 * formatDate's patterns: YYYY YY MMMM MMM MM M DD D dddd ddd HH H hh h mm A,
 * and [anything in brackets] as itself. Everything else passes through.
 */
export function formatDate(v: DateV, pattern: string, locale?: string): string {
  const [y, mo, d] = civilFromDays(v.d)
  const mins = v.m ?? 0
  const h = Math.floor(mins / 60), mi = mins % 60
  return pattern.slice(0, 200).replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|A/g, (t, lit) => {
    if (lit !== undefined) return lit
    switch (t) {
      case 'YYYY': return pad(y, 4)
      case 'YY': return pad(y % 100)
      case 'MMMM': return nameOf('month', 'long', v.d, locale)
      case 'MMM': return nameOf('month', 'short', v.d, locale)
      case 'MM': return pad(mo)
      case 'M': return String(mo)
      case 'DD': return pad(d)
      case 'D': return String(d)
      case 'dddd': return nameOf('weekday', 'long', v.d, locale)
      case 'ddd': return nameOf('weekday', 'short', v.d, locale)
      case 'HH': return pad(h)
      case 'H': return String(h)
      case 'hh': return pad(((h + 11) % 12) + 1)
      case 'h': return String(((h + 11) % 12) + 1)
      case 'mm': return pad(mi)
      case 'A': return h < 12 ? 'AM' : 'PM'
      default: return t
    }
  })
}

function toNumber(v: FVal): number | null {
  if (v === null) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return v ? 1 : 0
  if (isDateV(v)) return v.d * 86400000 + (v.m ?? 0) * 60000
  const s = v.trim().replace(/,/g, '')
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

interface Run {
  env: EvalEnv
  compiled: Map<string, Compiled>
  steps: number
  memo: Map<string, Result>
  /** formulas being evaluated — a belt to compile's braces */
  active: Set<string>
  note?: Note
}

function evalNode(n: BNode, r: Run): FVal {
  if (++r.steps > MAX_STEPS) throw new Abort('steps')
  switch (n.k) {
    case 'num': return checkNum(n.v)
    case 'str': return n.v === '' ? null : n.v
    case 'bool': return n.v
    case 'field': {
      if (n.vt === 'formula') return evalField(n.key, r).value
      return readField(r.env.fields.find((f) => f.key === n.key), r.env.values.get(n.key))
    }
    case 'un': {
      const a = evalNode(n.a, r)
      if (n.op === '!') return !(a === true)
      const x = num(a)
      return x === null ? null : -x
    }
    case 'bin': {
      if (n.op === '&&') return evalNode(n.a, r) === true && evalNode(n.b, r) === true
      if (n.op === '||') return evalNode(n.a, r) === true || evalNode(n.b, r) === true
      const a = evalNode(n.a, r)
      const b = evalNode(n.b, r)
      switch (n.op) {
        case '==': return same(a, b)
        case '!=': return !same(a, b)
        case '<': case '<=': case '>': case '>=': {
          const d = order(a, b)
          if (d === null) return false
          return n.op === '<' ? d < 0 : n.op === '<=' ? d <= 0 : n.op === '>' ? d > 0 : d >= 0
        }
        case 'cat': {
          // text joins, and an empty side joins as nothing
          const s = textOf(a) + textOf(b)
          return s === '' ? null : checkText(s)
        }
        case '+': {
          const x = num(a), y = num(b)
          return x === null || y === null ? null : checkNum(x + y)
        }
        default: {
          const x = num(a), y = num(b)
          if (x === null || y === null) return null
          switch (n.op) {
            case '-': return checkNum(x - y)
            case '*': return checkNum(x * y)
            case '/': if (y === 0) throw new Abort('divZero'); return checkNum(x / y)
            case '%': if (y === 0) throw new Abort('divZero'); return checkNum(x % y)
            case '^': return checkNum(x ** y)
            default: return null
          }
        }
      }
    }
    case 'call': return callFn(n.name, n.args, r)
  }
}

function callFn(name: string, args: BNode[], r: Run): FVal {
  // if() is LAZY: the branch not taken is never evaluated, so
  // if(b == 0, "", a / b) does not divide by zero
  if (name === 'if') return evalNode(args[0], r) === true ? evalNode(args[1], r) : evalNode(args[2], r)
  const v = args.map((a) => evalNode(a, r))
  switch (name) {
    case 'concat': { const s = v.map(textOf).join(''); return s === '' ? null : checkText(s) }
    case 'length': return [...(str(v[0]) ?? '')].length
    case 'contains': return (str(v[0]) ?? '').includes(str(v[1]) ?? '')
    case 'lower': { const s = str(v[0]); return s === null ? null : s.toLowerCase() }
    case 'upper': { const s = str(v[0]); return s === null ? null : s.toUpperCase() }
    case 'round': {
      const x = num(v[0])
      if (x === null) return null
      const places = Math.max(0, Math.min(10, Math.trunc(num(v[1] ?? 0) ?? 0)))
      const k = 10 ** places
      // half away from zero, the way a person rounds 2.5 and -2.5
      return checkNum(Math.sign(x) * Math.round(Math.abs(x) * k + 1e-9) / k)
    }
    case 'floor': { const x = num(v[0]); return x === null ? null : Math.floor(x) }
    case 'ceil': { const x = num(v[0]); return x === null ? null : Math.ceil(x) }
    case 'abs': { const x = num(v[0]); return x === null ? null : Math.abs(x) }
    case 'min':
    case 'max': {
      const xs = v.map(num).filter((x): x is number => x !== null)
      if (!xs.length) return null
      return name === 'min' ? Math.min(...xs) : Math.max(...xs)
    }
    case 'now': return nowOf(r.env.now)
    case 'today': return todayOf(r.env.now)
    case 'dateAdd':
    case 'dateSubtract': {
      const d = isDateV(v[0]) ? v[0] : null
      const k = num(v[1])
      const unit = unitOf(v[2])
      if (!d || k === null) return null
      if (!unit) throw new Abort('badDate')
      const out = dateAdd(d, name === 'dateSubtract' ? -k : k, unit)
      if (!out) throw new Abort('overflow')
      return out
    }
    case 'dateBetween': {
      const a = isDateV(v[0]) ? v[0] : null
      const b = isDateV(v[1]) ? v[1] : null
      const unit = unitOf(v[2])
      if (!a || !b) return null
      if (!unit) throw new Abort('badDate')
      return dateBetween(a, b, unit)
    }
    case 'formatDate': {
      const d = isDateV(v[0]) ? v[0] : null
      if (!d) return null
      const p = v.length > 1 ? str(v[1]) : null
      return p ? formatDate(d, p, r.env.locale) : isoOf(d)
    }
    case 'empty': return isEmpty(v[0])
    case 'not': return !(v[0] === true)
    case 'toNumber': return toNumber(v[0])
    case 'format': { const s = textOf(v[0]); return s === '' ? null : s }
    case 'title': { const s = r.env.title ?? ''; return s === '' ? null : s }
    default: return null
  }
}

function evalField(key: string, r: Run): Result {
  const memo = r.memo.get(key)
  if (memo) return memo
  const c = r.compiled.get(key)
  if (!c?.ok || !c.ast || r.active.has(key)) return { value: null }
  r.active.add(key)
  let res: Result
  try {
    res = { value: evalNode(c.ast, r) }
  } catch (e) {
    if (e instanceof Abort) {
      // the step budget is the RUN's, not this formula's: once it is spent,
      // everything above gives up too
      if (e.note === 'steps') throw e
      res = { value: null, note: e.note }
    } else throw e
  } finally {
    r.active.delete(key)
  }
  r.memo.set(key, res)
  return res
}

function freshRun(env: EvalEnv, compiled: Map<string, Compiled>): Run {
  return { env, compiled, steps: 0, memo: new Map(), active: new Set() }
}

/** One formula field's value on one page. Never throws. */
export function evaluateField(env: EvalEnv, key: string): Result {
  const r = freshRun(env, compiledFormulas(env.fields))
  try { return evalField(key, r) } catch (e) {
    if (e instanceof Abort) return { value: null, note: e.note }
    return { value: null, note: 'steps' }
  }
}

/** A compiled expression (the editor's preview) on one page. Never throws. */
export function evaluateCompiled(env: EvalEnv, c: Compiled): Result {
  if (!c.ok || !c.ast) return { value: null }
  const r = freshRun(env, compiledFormulas(env.fields))
  try { return { value: evalNode(c.ast, r) } } catch (e) {
    if (e instanceof Abort) return { value: null, note: e.note }
    return { value: null, note: 'steps' }
  }
}

// ---------------------------------------------------------------------------
// formulas over a document — what views, the header and exports read
// ---------------------------------------------------------------------------

/** The formula fields a schema declares, in schema order. */
export const formulaFields = (fields: FieldSpec[]): FieldSpec[] =>
  (Array.isArray(fields) ? fields : []).filter((f) => f && typeof f.key === 'string' && isFormula(f))

/**
 * Does this formula belong on this page?
 *
 * A schema is a flat vocabulary shared by every page in a space — a reading
 * list's Author and a backlog's Due sit side by side — so a formula is not on
 * every page. It is on the pages that carry what it reads: Days left appears
 * where there is a Due, not on a book. A formula that reads no field at all
 * (today(), title()) is on every page that has properties — and so is the
 * "Error" of one so broken that nothing says where it belongs: seen and
 * clickable, rather than missing without a word.
 */
export function appliesTo(c: Compiled | undefined, values: Map<string, unknown>): boolean {
  if (!c) return false
  if (!c.leaves.length) return values.size > 0
  return c.leaves.some((k) => values.has(k))
}

/** A value as views store it in a row: the shape a field of that type holds,
 *  so sort, filter and grouping read it with the code they already have. */
export function plainOf(v: FVal): unknown {
  if (v === null) return ''
  if (isDateV(v)) return isoOf(v)
  return v
}

export interface PageFormula {
  field: FieldSpec
  compiled: Compiled
  result: Result
}

/** Every formula that applies to a page, computed. */
export function pageFormulas(
  fields: FieldSpec[], page: Pick<Page, 'title'>, values: Map<string, unknown>, now: Date, locale?: string,
): PageFormula[] {
  const all = compiledFormulas(fields)
  if (!all.size) return []
  const env: EvalEnv = { fields, values, now, title: String(page.title ?? ''), locale }
  const r = freshRun(env, all)
  const out: PageFormula[] = []
  for (const f of formulaFields(fields)) {
    const c = all.get(f.key)!
    // …and on a page that CARRIES a value for it (an older build's text
    // picker can leave one): that stale value is never what a view shows —
    // the formula is computed in its place, so a table, the header and an
    // export agree
    if (!appliesTo(c, values) && !values.has(f.key)) continue
    let result: Result
    try { result = c.ok ? evalField(f.key, r) : { value: null } } catch (e) {
      result = { value: null, note: e instanceof Abort ? e.note : 'steps' }
      // a spent budget stays spent for this page; start the next formula afresh
      r.steps = 0
    }
    out.push({ field: f, compiled: c, result })
  }
  return out
}

/**
 * Rows with their formulas filled in, for a view.
 *
 * A NEW Map per row that has any, never the row's own: `values` came from the
 * page and is read elsewhere as "what the page stores". A formula's value is
 * written under its key only where the formula applies, so a table grows a
 * Days left column exactly where it has something to say.
 *
 * `locale` is the reader's, so formatDate's month names read in a table as they
 * do in the page's header. An agent's report passes none and gets English.
 */
export function withFormulas<R extends { page: Page; values: Map<string, unknown> }>(
  rows: R[], fields: FieldSpec[], now: Date = renderClock(), locale?: string,
): R[] {
  if (!formulaFields(fields).length) return rows
  return rows.map((row) => {
    const list = pageFormulas(fields, row.page, row.values, now, locale)
    if (!list.length) return row
    const values = new Map(row.values)
    for (const p of list) values.set(p.field.key, plainOf(p.result.value))
    return { ...row, values }
  })
}

/**
 * The field a VIEW reads a formula as: its result type, so filters offer the
 * operators of a number or a date, sorting compares numbers as numbers, and a
 * checkbox result groups into Checked and Unchecked. Every other field passes
 * through untouched. A formula that does not compile reads as text.
 */
export function valueField(fields: FieldSpec[], f: FieldSpec | undefined): FieldSpec | undefined {
  if (!f || !isFormula(f)) return f
  return { key: f.key, label: f.label, vt: resultType(fields, f.key) ?? 'text' }
}

/** The board columns a TEXT formula groups into: its distinct values, in the
 *  order the rows first show them. */
export function formulaColumns(rows: Array<{ values: Map<string, unknown> }>, key: string): Array<{ id: string; label: string }> {
  const seen = new Set<string>()
  const out: Array<{ id: string; label: string }> = []
  for (const r of rows) {
    const v = r.values.get(key)
    const id = v === undefined || v === null ? '' : String(v)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, label: id })
    if (out.length >= 40) break
  }
  return out
}

/** A value in the words an export and an agent use: ISO dates, true/false. */
export const exportText = (v: FVal): string => textOf(v)

// ---------------------------------------------------------------------------
// what the editor suggests as you type
// ---------------------------------------------------------------------------

export interface Completion {
  /** what the list shows */
  label: string
  /** what replaces [from, to) */
  insert: string
  kind: 'field' | 'function'
  /** a signature or a type */
  detail?: string
  /** where the caret goes after inserting, relative to `from` */
  caret: number
}

/** The quote or brace the caret sits inside, and where its text starts — the
 *  lexer's own reading of quotes, so an apostrophe inside "…" opens nothing. */
function openAt(before: string): { close: string; from: number } | null {
  for (let i = 0; i < before.length; i++) {
    const c = before[i]
    const close = c === '"' || c === "'" ? c : c === '\u201c' ? '\u201d' : c === '\u2018' ? '\u2019' : c === '{' ? '}' : ''
    if (!close) continue
    const from = i + 1
    for (i = from; i < before.length && before[i] !== close; i++) if (close !== '}' && before[i] === '\\') i++
    if (i >= before.length) return { close, from }
  }
  return null
}

/**
 * Completions for the word under the caret: property names (inside prop("…"),
 * inside {…}, or as a bare word) and function names. `from`/`to` is the span
 * the chosen item replaces.
 */
export function completionsAt(
  src: string, caret: number, fields: FieldSpec[], selfKey?: string,
): { from: number; to: number; items: Completion[] } {
  const before = src.slice(0, caret)
  const usable = (Array.isArray(fields) ? fields : [])
    .filter((f) => f && typeof f.key === 'string' && typeof f.label === 'string' && f.key !== selfKey && isReadable(f))
  const match = (q: string, s: string) => s.toLowerCase().includes(q.toLowerCase())
  const rank = (q: string, s: string) => (s.toLowerCase().startsWith(q.toLowerCase()) ? 0 : 1)
  const open = openAt(before)
  if (open) {
    // inside prop("… or {…; any other string is text, and offers nothing
    const { close, from } = open
    const brace = close === '}'
    if (!brace && !/(?:^|[^\p{L}\p{N}_$])prop\(\s*$/iu.test(before.slice(0, from - 1))) return { from: caret, to: caret, items: [] }
    const q = before.slice(from)
    const after = src.slice(caret)
    const end = after.indexOf(close)
    const rest = end < 0 ? '' : after.slice(0, end + 1) + (brace ? '' : /^\s*\)?/.exec(after.slice(end + 1))![0])
    const items = usable
      // {…} has no escape, so a name holding a brace cannot be written in one
      .filter((f) => match(q, f.label) && !(brace && f.label.includes('}')))
      .sort((a, b) => rank(q, a.label) - rank(q, b.label))
      .map((f) => {
        const name = brace ? f.label : f.label.replace(/[\\"'\u201d\u2019]/g, (c) => (c === '\\' || c === close ? `\\${c}` : c))
        const insert = name + (brace ? '}' : `${close})`)
        return { label: f.label, insert, kind: 'field' as const, detail: String(f.vt), caret: insert.length }
      })
    return { from, to: caret + rest.length, items }
  }
  const word = /[\p{L}_$][\p{L}\p{N}_$]*$/u.exec(before)
  if (!word) return { from: caret, to: caret, items: [] }
  const q = word[0]
  const from = caret - q.length
  const tail = /^[\p{L}\p{N}_$]*/u.exec(src.slice(caret))![0]
  // after a dot it is a METHOD: x.lower() — functions only
  const method = /\.\s*$/.test(src.slice(0, from))
  const fns = FUNCTIONS.filter((f) => f.name !== 'prop' || !method)
    .filter((f) => f.name.toLowerCase().startsWith(q.toLowerCase()))
    .map((f) => ({ label: f.name, insert: f.name === 'prop' ? 'prop("' : `${f.name}()`, kind: 'function' as const,
      detail: f.sig, caret: f.name === 'prop' ? 6 : (f.sig.endsWith('()') ? f.name.length + 2 : f.name.length + 1) }))
  const props = method ? [] : usable.filter((f) => match(q, f.label))
    .sort((a, b) => rank(q, a.label) - rank(q, b.label))
    .map((f) => {
      // a name that is one word can stand bare; anything else goes in prop("…")
      const insert = refFor(f.label)
      return { label: f.label, insert, kind: 'field' as const, detail: String(f.vt), caret: insert.length }
    })
  return { from, to: caret + tail.length, items: [...props, ...fns].slice(0, 12) }
}

// ---------------------------------------------------------------------------
// renaming a property the formulas read
// ---------------------------------------------------------------------------

/** How a property is best written in a formula: bare when it is one word
 *  that names nothing else, in prop("…") otherwise. */
export function refFor(label: string): string {
  const bare = /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(label) && !FN_NAMES.has(label.toLowerCase())
    && !['true', 'false', 'and', 'or', 'not', 'prop'].includes(label.toLowerCase())
  return bare ? label : `prop("${label.replace(/["\\]/g, '\\$&')}")`
}

/**
 * An expression with every reference to one property re-spelled for its new
 * name — so renaming Due does not break Days left. Token by token, so a word
 * inside a string, a function of the same name and a method after a dot are
 * left alone. Returns the source unchanged when it does not lex.
 */
export function renameRefs(src: string, from: string, to: string): string {
  const toks = lex(src)
  if (!Array.isArray(toks) || !from.trim() || from === to) return src
  const same = (s: string) => s.trim().toLowerCase() === from.trim().toLowerCase()
  const edits: Array<[number, number, string]> = []
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i]
    if (k.k === 'brace' && same(k.v)) edits.push([k.at, k.end, to.includes('}') ? refFor(to) : `{${to}}`])
    else if (k.k === 'id' && k.v.toLowerCase() === 'prop' && toks[i + 1]?.v === '(' && toks[i + 2]?.k === 'str'
      && toks[i + 3]?.v === ')' && same(toks[i + 2].v)) {
      edits.push([k.at, toks[i + 3].end, refFor(to)])
      i += 3
    } else if (k.k === 'id' && same(k.v) && toks[i + 1]?.v !== '(' && toks[i - 1]?.v !== '.') {
      edits.push([k.at, k.end, refFor(to)])
    }
  }
  let out = src
  for (const [a, b, s] of edits.reverse()) out = out.slice(0, a) + s + out.slice(b)
  return out
}

// ---------------------------------------------------------------------------
// errors in English — the agent surface's words (the editor translates)
// ---------------------------------------------------------------------------

export function errorEnglish(e: FormulaError): string {
  const at = e.at !== undefined ? ` (at character ${e.at + 1})` : ''
  switch (e.code) {
    case 'empty': return 'The formula is empty.'
    case 'tooLong': return `The formula is longer than ${MAX_LENGTH} characters.`
    case 'tooDeep': return `The formula nests deeper than ${MAX_DEPTH} levels.`
    case 'tooBig': return `The formula has more than ${MAX_NODES} parts.`
    case 'syntax': return e.name ? `Unexpected "${e.name}"${at}.` : `The formula ends too early${at}.`
    case 'unclosed': return `A quote or brace is never closed${at}.`
    case 'unknownField': return `There is no property called "${e.name}"${at}.`
    case 'unreadable': return `A formula cannot read "${e.name}"${at}: it is a relation or a rollup.`
    case 'unknownFunction': return `There is no function called ${e.name}()${at}.`
    case 'args': return e.max === undefined
      ? `${e.name}() needs at least ${e.min} argument${e.min === 1 ? '' : 's'}${at}.`
      : e.min === e.max ? `${e.name}() takes ${e.min} argument${e.min === 1 ? '' : 's'}${at}.`
        : `${e.name}() takes ${e.min} to ${e.max} arguments${at}.`
    case 'type': return `${e.name} needs a ${e.expected}, not a ${e.got}${at}.`
    case 'branches': return `Both results of if() must be the same type, not a ${e.expected} and a ${e.got}${at}.`
    case 'propName': return `prop() takes a property name in quotes, like prop("Due")${at}.`
    case 'unit': return `"${e.name}" is not a unit: use minutes, hours, days, weeks, months, quarters or years${at}.`
    case 'cycle': return `The formula refers back to itself through "${e.name}".`
    case 'brokenRef': return `The property "${e.name}" is a formula that cannot be computed${at}.`
    default: return 'The formula cannot be computed.'
  }
}
