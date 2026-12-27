// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The formula engine.
//
// ONE EXPRESSION PER COLUMN, and that is the largest structural improvement
// over a spreadsheet available here. Excel stores a formula per CELL, so a
// 100k-row model with 12 computed columns has 1.2 MILLION graph nodes, each
// carrying its own copy of the same expression and its own range references
// that shift when a row is inserted. Here it is 12 nodes, one stored string
// each, and inserting a row changes nothing at all — the `#REF!` class and the
// shifted-VLOOKUP class simply do not exist.
//
// EVALUATION IS VECTORISED. Every node returns either a SCALAR or a COLUMN of
// n values, and the two combine by broadcasting. So `Value * Rate` is one pass
// over two arrays rather than n interpreted expressions, and `Value / SUM(Value)`
// mixes a column and an aggregate without either side knowing about the other.
// Measured shape (design §7): a 100k-row workbook recalculates inside a frame,
// so there is no "calculating…" state and no async recalc UI.
//
// ERRORS PROPAGATE, they do not throw and they are never silently zero. A cell
// that could not be computed reads `#DIV/0!` or `#VALUE!` — visible, and wrong
// in a way you can see. Zero is a number, and a chart of zeros is a wrong
// answer wearing a right answer's clothes.

import type { TableSheet } from './model.ts'
import { readCell } from './store.ts'
import { sheetQualifiers } from './a1.ts'
import { columnWords } from './colnames.ts'
// TEXT() is the column panel's own format engine, and VALUE()/DATEVALUE() are
// import's own reading of a string. Both are IMPORTS rather than second
// implementations, deliberately: two answers to "what does #,##0.00 mean", or
// to "what day is 03/04/2026", is one wrong number waiting for a date change.
import { formatNumber, readPattern, textOf as codedText } from './format.ts'
import { coerce, inferColumn, readEntryNumber } from './import.ts'
// Dates and times are canonical ISO TEXT, read as moments here — datetime.ts
// says why the file never holds a serial number.
import {
  readTemporal, writeTemporal, temporalArith, partsOf, dateFromParts,
  daysInMonth, isoDay, localWallClock, isTemporalPattern, isTimeOnlyPattern,
  type Temporal,
} from './datetime.ts'
import { formatTemporalValue } from './format.ts'
import {
  asKind, compareText, compareValues, criterionKey, criterionOf, digits15, globAt, globFind, globOf, hasWild, kindOf, momentOf,
  multipleOf, numberIn, numberText, readMoment, roundAt, settled, serialOf, type Criterion, type Kind,
} from './xlrules.ts'
import {
  failed, fit, slope, intercept, rsq, steyx, rate, nper, ipmt, ppmt, cumulative, sln, ddb, db,
  effect, nominal, xnpv, xirr, mirr, weekNum, isoWeek, yearfrac, days360, base, decimal, roman,
  weekendMask, offDay, choose, divisor, logTo, charOf, codeOf, type Fit, type Num,
} from './finmath.ts'
import { sparkSpec, type SparkSpec } from './sparkline.ts'
import { colToLetters, quoteSheet } from './a1.ts'

export type Cell = number | string | boolean | null | FormulaError
export type Vec = Cell[]

/**
 * Excel-shaped so the strings are already familiar.
 *
 * Fields are declared and assigned explicitly rather than as constructor
 * parameter properties: the rigs run TypeScript through node's strip-only
 * loader, which cannot express them (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`).
 */
export class FormulaError {
  code: string
  why?: string
  constructor(code: string, why?: string) { this.code = code; this.why = why }
  toString(): string { return this.code }
}
const ERR = {
  div0: () => new FormulaError('#DIV/0!'),
  value: (why?: string) => new FormulaError('#VALUE!', why),
  name: (n: string) => new FormulaError('#NAME?', `unknown name "${n}"`),
  cycle: () => new FormulaError('#CYCLE!'),
  na: () => new FormulaError('#N/A'),
  /** An array result had nowhere to land. See SPILL in cellformula.ts. */
  spill: (why?: string) => new FormulaError('#SPILL!', why),
}
/** Mint `#SPILL!` from outside this module — cellformula.ts owns the geometry. */
export const spillError = (why?: string): FormulaError => ERR.spill(why)
export const isErr = (v: unknown): v is FormulaError => v instanceof FormulaError

// --- lexer ------------------------------------------------------------------

type Tok =
  | { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string }
  | { t: 'op'; v: string } | { t: 'punc'; v: string } | { t: 'err'; v: string }

/**
 * Excel's error LITERALS — `=IFERROR(#N/A, 0)`, `=IF(A1>0, A1, #N/A)`, and what
 * a structured reference with no address desugars to (structured.ts). Without
 * this `#N/A` lexed as the name `N` and came back `#NAME? unknown name "N"`,
 * an error about the formula's spelling instead of the value it asked for.
 */
const ERR_LIT = /^#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|SPILL!|CALC!)/i

function lex(src: string, skipped?: (ch: string) => void): Tok[] {
  const out: Tok[] = []
  let i = 0
  const isIdStart = (c: string) => /[A-Za-z_]/.test(c)
  const isId = (c: string) => /[A-Za-z0-9_.]/.test(c)
  // ARRAY CONSTANTS, `{1,2;3,4}`: `;` and `}` are tokens only INSIDE braces,
  // so a formula with no `{` lexes exactly as it always has.
  let braces = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '{') { braces++; out.push({ t: 'punc', v: c }); i++; continue }
    if (braces > 0 && (c === '}' || c === ';')) {
      if (c === '}') braces--
      out.push({ t: 'punc', v: c }); i++; continue
    }
    if (/\s/.test(c)) { i++; continue }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i
      while (j < src.length && /[0-9.]/.test(src[j])) j++
      // 1.5E+3: read as the number 1.5 and a word, it was worth 1.5
      const e = /^[eE][+-]?\d+(?![A-Za-z0-9_])/.exec(src.slice(j, j + 8))
      if (e) j += e[0].length
      const x = Number(src.slice(i, j))
      out.push(Number.isFinite(x) ? { t: 'num', v: x } : { t: 'err', v: Number.isNaN(x) ? '#VALUE!' : '#NUM!' }); i = j; continue
    }
    if (c === '"') {
      // The doubled-quote escape was UNREACHABLE: the loop condition excluded
      // a quote, so the branch inside that handled a doubled one could never
      // run. It did not fail loudly either — a string holding an escaped quote
      // evaluated to everything BEFORE it and threw the rest away, so a formula
      // with a quoted phrase in it silently lost its text from that point on.
      // The loop now runs to the end of the source and decides at the quote.
      let j = i + 1, s = ''
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') { s += '"'; j += 2; continue }
          break
        }
        s += src[j++]
      }
      out.push({ t: 'str', v: s }); i = j + 1; continue
    }
    if (c === '#') {
      const m = ERR_LIT.exec(src.slice(i))
      if (m) { out.push({ t: 'err', v: m[0].toUpperCase() }); i += m[0].length; continue }
    }
    // [Bracketed Name] — the only way to reference a column whose name has spaces
    if (c === '[') {
      const j = src.indexOf(']', i)
      if (j < 0) { out.push({ t: 'id', v: src.slice(i + 1) }); i = src.length; continue }
      out.push({ t: 'id', v: src.slice(i + 1, j) }); i = j + 1; continue
    }
    if (isIdStart(c)) {
      let j = i
      while (j < src.length && isId(src[j])) j++
      out.push({ t: 'id', v: src.slice(i, j) }); i = j; continue
    }
    const two = src.slice(i, i + 2)
    if (two === '<=' || two === '>=' || two === '<>') { out.push({ t: 'op', v: two }); i += 2; continue }
    // `%` is the POSTFIX percent, Excel's: `=10*15%` is 1.5. It was skipped as
    // an unknown character, so that formula said 150.
    if ('+-*/^&=<>%'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue }
    if ('(),'.includes(c)) { out.push({ t: 'punc', v: c }); i++; continue }
    // anything else is skipped rather than fatal — at EVALUATION. Entry asks
    // `syntaxProblem` first, which reports it instead.
    skipped?.(c)
    // …except the colon of a range made by a function (`A2:INDEX(…)`), which dash cannot
    // follow: without it the formula was worked out from its first half.
    if (c === ':') out.push({ t: 'op', v: c })
    i++
  }
  return out
}

// --- parser (precedence climbing) -------------------------------------------

type Node =
  | { k: 'lit'; v: Cell }
  | { k: 'ref'; name: string }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'bin'; op: string; l: Node; r: Node }
  | { k: 'neg'; e: Node }
  /** An argument left EMPTY — `SEQUENCE(3,,5)`. Evaluates to `undefined`, which
   *  every optional-argument check reads as "not given" (`given`), and which
   *  arithmetic reads as a blank, Excel's reading of `IF(TRUE,,1)`. */
  | { k: 'missing' }
  /** A call ON a value rather than a name — `LAMBDA(x, x+1)(2)`. */
  | { k: 'invoke'; fn: Node; args: Node[] }
  /** An already-evaluated value, for a built-in handed to MAP as `SUM`. */
  | { k: 'val'; v: Cell | Vec }
  /** an array constant, row-major; `cols` is its width */
  | { k: 'arr'; v: Cell[]; cols: number }

/**
 * The functions that may be given an EMPTY argument — `SEQUENCE(3,,5)`,
 * `TEXTSPLIT(A1,,";")`, `TAKE(A1:C9,,-1)`.
 *
 * Excel has TWO readings of an empty argument, and which one applies depends on
 * the function. The dynamic-array functions read it as NOT GIVEN, so it takes
 * the default: `SEQUENCE(3,,5)` has one column. The older functions read it as
 * a blank — 0, "" or FALSE — which is NOT their default: `LEFT("abc",)` is ""
 * (0 characters, where the default is 1), `MID("abc",,2)` is #VALUE! (start 0),
 * `IFERROR(1/0,)` is 0, `INDEX(A1:C3,2,)` is the whole of row 2. dash's older
 * functions read `a[i] ?? default`, so handing them an empty argument computed
 * the default — a quiet wrong answer where Excel gives another.
 *
 * So an empty argument is ACCEPTED only here, where dash reads it exactly as
 * Excel does (`given`, and IF's own rule that an empty branch is 0); anywhere
 * else entry refuses it (`syntaxProblem`), an import keeps Excel's value
 * (`emptyArgumentTo`), and evaluation is #VALUE! rather than a wrong number.
 * A function joins this list when it reads its empty arguments as Excel does
 * and the rig (test-dash-lambda.ts) holds it to that.
 */
const EMPTY_IS_ZERO = [
  'PMT', 'PV', 'FV', 'NPER', 'RATE', 'IPMT', 'PPMT', 'VLOOKUP', 'HLOOKUP', 'MATCH', 'INDEX',
  'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'TRUNC', 'QUOTIENT', 'LOG', 'FIXED', 'EXACT', 'LEFT', 'RIGHT', 'SUBSTITUTE', 'REPLACE',
]
export const EMPTY_ARG_OK: ReadonlySet<string> = new Set([
  // the older functions, where an empty argument is 0, "" or FALSE and not the default
  ...EMPTY_IS_ZERO,
  'XLOOKUP', 'XMATCH', 'IFERROR', 'IFNA', 'INDIRECT', 'OFFSET',
  'IF', 'SEQUENCE', 'SORT', 'SORTBY', 'ADDRESS', 'UNIQUE', 'TEXTSPLIT', 'TEXTBEFORE', 'TEXTAFTER',
  'TAKE', 'DROP', 'EXPAND', 'TOCOL', 'TOROW', 'WRAPROWS', 'WRAPCOLS',
])

const PREC: Record<string, number> = {
  '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1,
  '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5,
}

function parse(src: string): Node {
  const toks = lex(src)
  let p = 0
  const peek = () => toks[p]
  const eat = () => toks[p++]

  function primary(): Node {
    const tk = eat()
    if (!tk) return { k: 'lit', v: ERR.value('empty expression') }
    if (tk.t === 'num') return { k: 'lit', v: tk.v }
    if (tk.t === 'str') return { k: 'lit', v: tk.v }
    if (tk.t === 'err') return { k: 'lit', v: new FormulaError(tk.v) }
    if (tk.t === 'op' && tk.v === '-') return { k: 'neg', e: primary() }
    if (tk.t === 'op' && tk.v === '+') return primary()
    if (tk.t === 'punc' && tk.v === '{') return arrayConstant()
    if (tk.t === 'punc' && tk.v === '(') {
      let e = expr(0)
      // `(A1:C6, A8:C11)`, several areas as one reference
      while (peek()?.t === 'punc' && peek()!.v === ',') { eat(); expr(0); e = { k: 'lit', v: ERR.value('dash cannot take several areas in brackets as one range') } }
      if (peek()?.t === 'punc' && peek()!.v === ')') eat()
      return invocations(e)
    }
    if (tk.t === 'id') {
      if (peek()?.t === 'punc' && peek()!.v === '(') {
        eat()
        return invocations({ k: 'call', name: tk.v.toUpperCase(), args: argList() })
      }
      const up = tk.v.toUpperCase()
      if (up === 'TRUE') return { k: 'lit', v: true }
      if (up === 'FALSE') return { k: 'lit', v: false }
      return { k: 'ref', name: tk.v }
    }
    return { k: 'lit', v: ERR.value() }
  }

  /**
   * The arguments after an opening bracket, through the closing one. An EMPTY
   * argument is Excel's missing argument (`SEQUENCE(3,,5)`, `IF(A1,,0)`), not
   * a typo: `F()` is no arguments, `F(,)` is two missing ones.
   */
  function argList(): Node[] {
    const args: Node[] = []
    const isP = (v: string) => peek()?.t === 'punc' && peek()!.v === v
    if (isP(')')) { eat(); return args }
    for (;;) {
      args.push(isP(',') || isP(')') ? { k: 'missing' } : expr(0))
      if (isP(',')) { eat(); continue }
      break
    }
    if (isP(')')) eat()
    return args
  }

  /** `LAMBDA(x, x+1)(2)` — a bracketed list straight after a call or a group. */
  function invocations(e: Node): Node {
    while (peek()?.t === 'punc' && peek()!.v === '(') { eat(); e = { k: 'invoke', fn: e, args: argList() } }
    return e
  }

  /**
   * `{1,2,3}` is a row, `{1;2;3}` a column, `{1,2;3,4}` two rows of two —
   * Excel's array constant. Excel admits CONSTANTS only (a number with its
   * sign, text, TRUE/FALSE, an error literal) and so does this; anything else
   * is #VALUE! here and refused at entry by `syntaxProblem`. A short row is
   * padded with #N/A, which is what Excel shows where two arrays of different
   * sizes are paired.
   */
  function arrayConstant(): Node {
    const rows: Cell[][] = [[]]
    const element = (): Cell => {
      let sign = 1
      while (peek()?.t === 'op' && (peek()!.v === '-' || peek()!.v === '+')) { if (eat().v === '-') sign = -sign }
      const el = eat()
      if (!el) return ERR.value('an array constant ends early')
      if (el.t === 'num') return sign * el.v
      if (sign === 1 && el.t === 'str') return el.v
      if (sign === 1 && el.t === 'err') return new FormulaError(el.v)
      if (sign === 1 && el.t === 'id' && /^(?:TRUE|FALSE)$/i.test(el.v)) return el.v.toUpperCase() === 'TRUE'
      return ERR.value('an array constant holds only numbers, text, TRUE/FALSE and errors')
    }
    for (;;) {
      const nx = peek()
      if (!nx) break
      if (nx.t === 'punc' && nx.v === '}') { eat(); break }
      if (nx.t === 'punc' && nx.v === ',') { eat(); continue }
      if (nx.t === 'punc' && nx.v === ';') { eat(); rows.push([]); continue }
      rows[rows.length - 1].push(element())
    }
    let cols = 1
    for (const r of rows) if (r.length > cols) cols = r.length
    const v: Cell[] = []
    for (const r of rows) for (let c = 0; c < cols; c++) v.push(c < r.length ? r[c] : ERR.na())
    return { k: 'arr', v, cols }
  }

  /** `x%` is x / 100, binding tighter than anything — `2^50%` is 2^0.5. */
  function postfix(): Node {
    let e = primary()
    while (peek()?.t === 'op' && peek()!.v === '%') { eat(); e = { k: 'bin', op: '/', l: e, r: { k: 'lit', v: 100 } } }
    return e
  }

  function expr(min: number): Node {
    let left = postfix()
    for (;;) {
      const tk = peek()
      if (!tk || tk.t !== 'op') break
      const prec = PREC[tk.v]
      if (prec === undefined || prec < min) break
      eat()
      // left to right, ^ too: Excel's 2^3^2 is 64
      const right = expr(prec + 1)
      left = { k: 'bin', op: tk.v, l: left, r: right }
    }
    return left
  }
  const whole = expr(0)
  // What is left over was once ignored, and the first half answered for the whole.
  const rest = toks.slice(p).find((t) => !(t.t === 'punc' && t.v === ')'))
  if (rest) return { k: 'lit', v: ERR.value(rest.v === ':' ? 'dash cannot make a range from the answer of a function yet' : 'dash cannot read the whole of this formula') }
  return whole
}

/** Why an expression does not parse — see `syntaxProblem`. */
export interface SyntaxProblem {
  /** `incomplete` — it ends where a value was due (`A11+`, `SUM(`);
   *  `unclosed` — a bracket is opened and never closed (`(1+2`);
   *  `unexpected` — something stands where it cannot (`1 2`, `)`, `,`, `{`) */
  code: 'incomplete' | 'unclosed' | 'unexpected'
  /** the token it went wrong at, or the last good one for `incomplete` */
  near: string
}

/**
 * Does this expression PARSE? null when it does.
 *
 * `parse` is forgiving by design — it never throws, skips what it does not
 * know, closes brackets nobody closed, and drops whatever follows a complete
 * expression — because it runs on FORMULAS ALREADY IN A FILE, where a refusal
 * would be a blank where an answer was. That forgiveness is wrong at ENTRY:
 * `=A11+` committed and showed #VALUE!, `=(1` said 1, `=1 2` said 1 (review
 * finding 3.4). So entry asks this first — the same grammar, walked strictly —
 * and refuses, the way Excel ("There's a problem with this formula") and
 * Sheets (a parse error beside the cell) do. Evaluation is untouched.
 */
export function syntaxProblem(src: string): SyntaxProblem | null {
  let odd: string | null = null
  const toks = lex(src, (ch) => { if (odd === null) odd = ch })
  if (odd !== null) return { code: 'unexpected', near: odd }
  let p = 0
  const text = (tk: Tok | undefined) => (tk === undefined ? '' : tk.t === 'str' ? `"${tk.v}"` : String(tk.v))
  const isP = (v: string) => toks[p]?.t === 'punc' && toks[p]!.v === v
  const isOp = (v?: string) => toks[p]?.t === 'op' && (v === undefined || toks[p]!.v === v)
  class Stop { why: SyntaxProblem; constructor(why: SyntaxProblem) { this.why = why } }
  function fail(code: SyntaxProblem['code']): never {
    const near = code === 'incomplete' ? text(toks[p - 1]) : code === 'unclosed' ? '(' : text(toks[p])
    throw new Stop({ code, near })
  }
  function operand(): void {
    while (isOp('-') || isOp('+')) p++
    const tk = toks[p]
    if (!tk) fail('incomplete')
    if (tk.t === 'num' || tk.t === 'str') p++
    else if (tk.t === 'id') {
      p++
      if (isP('(')) { p++; args(EMPTY_ARG_OK.has(String(tk.v).toUpperCase())) }
    } else if (tk.t === 'punc' && tk.v === '(') {
      p++
      expression()
      if (isP(')')) p++
      else if (p >= toks.length) fail('unclosed')
      else fail('unexpected')
      // `(LAMBDA(x, x+1))(2)` — a group may be called like a function
      while (isP('(')) { p++; args(true) }
    } else if (tk.t === 'punc' && tk.v === '{') {
      // An array constant: constants only, every row the same width (Excel
      // refuses `{A1,2}` and `{1,2;3}` at entry, and so does this).
      p++
      let width = -1, cur = 0
      for (;;) {
        while (isOp('-') || isOp('+')) p++
        const el = toks[p]
        if (!el) fail('incomplete')
        const lit = el.t === 'num' || el.t === 'str' || el.t === 'err' ||
          (el.t === 'id' && /^(?:TRUE|FALSE)$/i.test(el.v))
        if (!lit) fail('unexpected')
        p++; cur++
        if (isP(',')) { p++; continue }
        const end = isP('}')
        if (isP(';') || end) {
          if (width >= 0 && cur !== width) fail('unexpected')
          width = cur; cur = 0; p++
          if (end) break
          continue
        }
        if (p >= toks.length) fail('incomplete')
        fail('unexpected')
      }
    } else fail('unexpected')
    while (isOp('%')) p++
  }
  // An argument list after its `(`. An EMPTY argument is Excel's missing one
  // (`SEQUENCE(3,,5)`), accepted where dash reads it as Excel does
  // (`EMPTY_ARG_OK`) and refused everywhere else; a list straight after a
  // closing `)` is a call ON that value — `LAMBDA(x, x+1)(2)`.
  function args(empties: boolean): void {
    if (isP(')')) { p++ } else {
      for (;;) {
        if (isP(',') || isP(')')) {
          if (!empties) fail('unexpected')
        } else {
          if (p >= toks.length) fail('unclosed')
          expression()
        }
        if (isP(',')) { p++; continue }
        if (isP(')')) { p++; break }
        if (p >= toks.length) fail('unclosed')
        fail('unexpected')
      }
    }
    while (isP('(')) { p++; args(true) }
  }
  function expression(): void {
    operand()
    while (isOp() && PREC[toks[p]!.v] !== undefined) {
      p++
      operand()
    }
  }
  try {
    if (!toks.length) return { code: 'incomplete', near: '=' }
    expression()
    if (p < toks.length) fail('unexpected')
    return null
  } catch (e) {
    if (e instanceof Stop) return e.why
    throw e
  }
}

/**
 * The first function in `src` given an empty argument it may not take
 * (`EMPTY_ARG_OK`), or null. The .xlsx import asks, so `VLOOKUP(A1,B:C,2,)`
 * keeps the value Excel computed rather than going live as #VALUE!.
 */
export function emptyArgumentTo(src: string): string | null {
  // Read off the TOKENS, not the tree: a cell formula's `A2:B3` is not this
  // grammar's until cellformula.ts binds it, and the tree of an unbound one
  // stops at the `:`. A bracket's owner is the word before it (or none, for a
  // group or a call ON a value, `LAMBDA(x,x)(1,)`, which may take empties).
  const toks = lex(src, () => {})
  const owners: Array<string | null> = []
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i]
    if (tk.t !== 'punc') continue
    const prev = toks[i - 1]
    if (tk.v === '(') {
      owners.push(prev?.t === 'id' ? String(prev.v).toUpperCase() : null)
      continue
    }
    if (tk.v !== ',' && tk.v !== ')') continue
    const owner = owners[owners.length - 1]
    const emptyHere = prev?.t === 'punc' && (prev.v === ',' || (prev.v === '(' && tk.v === ','))
    if (emptyHere && owner && !EMPTY_ARG_OK.has(owner)) return owner
    if (tk.v === ')') owners.pop()
  }
  return null
}

/** Column names an expression depends on — the edges of the recalc graph. */
export function dependencies(src: string): string[] {
  // (nested past what the parser can follow, it reads nothing; `evaluate` says so)
  try { return namesIn(src) } catch { return [] }
}
function namesIn(src: string): string[] { return namesOf(parse(src)) }
function namesOf(tree: Node): string[] {
  const out = new Set<string>()
  // A name LET or LAMBDA binds is not a column, inside the brackets that bind it.
  const walk = (n: Node, bound: ReadonlySet<string>): void => {
    if (n.k === 'bin') {
      const chain: Node[] = []
      while (n.k === 'bin') { chain.push(n.r); n = n.l }
      walk(n, bound)
      while (chain.length) walk(chain.pop()!, bound)
      return
    }
    if (n.k === 'ref') { if (!bound.has(n.name.toLowerCase())) out.add(n.name) }
    else if (n.k === 'neg') walk(n.e, bound)
    else if (n.k === 'invoke') { walk(n.fn, bound); n.args.forEach((a) => walk(a, bound)) }
    else if (n.k === 'call' && n.name === 'LAMBDA') {
      const inner = new Set(bound)
      n.args.forEach((a, i) => {
        if (a.k === 'ref' && i < n.args.length - 1) inner.add(a.name.toLowerCase())
        else walk(a, inner)
      })
    } else if (n.k === 'call' && n.name === 'LET') {
      // In letScope's order: a name's VALUE is read before the name binds, so
      // `LET(price, price*2, price)` reads the COLUMN price — an edge the
      // recalc graph must have, or the column computes after the formula.
      const inner = new Set(bound)
      const last = n.args.length - 1
      for (let i = 0; i < last; i += 2) {
        const a = n.args[i]
        if (i + 1 < last) walk(n.args[i + 1], inner)
        if (a.k === 'ref') inner.add(a.name.toLowerCase())
        else walk(a, inner)
      }
      if (last >= 0) walk(n.args[last], inner)
    } else if (n.k === 'call') n.args.forEach((a) => walk(a, bound))
  }
  walk(tree, new Set())
  return [...out]
}

/**
 * A column's formula, to be worked out for ONE row: the columns it needs only that row of,
 * and the parts that read columns whole (`SUM(Price)`, a VLOOKUP), each worked out once.
 */
export interface ByRows {
  names: string[]
  parts: Array<{ names: string[]; run(ctx: EvalCtx): Cell | Vec }>
  run(ctx: EvalCtx, parts: Cell[]): Cell
}
/** Functions outside `answersByRow` that still answer for each row, given this many arguments. */
const ROW_TOO: Record<string, number> = { TODAY: 0, NOW: 0, NETWORKDAYS: 2, WORKDAY: 2, 'NETWORKDAYS.INTL': 3, 'WORKDAY.INTL': 3 }
export function byRows(src: string): ByRows {
  let tree: Node | null = null
  try { if (!sheetQualifiers(src).length) tree = parse(src) } catch { /* `evaluate` says what is wrong */ }
  if (!tree) return { names: [], parts: [], run: (ctx) => evaluate(src, ctx)[0] ?? null }
  const calc = (n: Node, ctx: EvalCtx): Cell | Vec => {
    try { return evalNode(n, ctx) ?? 0 } catch (e) { return ERR.value(e instanceof Error ? e.message : String(e)) }
  }
  const slots: Array<Node & { k: 'val' }> = [], parts: ByRows['parts'] = []
  const kept = (n: Node & { k: 'call' }): boolean => answersByRow(n.name) || n.args.length <= (ROW_TOO[n.name] ?? -1)
  const plain = (n: Node): boolean => n.k === 'bin' ? plain(n.l) && plain(n.r) : n.k === 'neg' ? plain(n.e)
    : n.k === 'call' ? (n.name === 'LET' || kept(n)) && n.args.every(plain) : n.k !== 'invoke'
  const take = (n: Node): Node => {
    if (n.k === 'bin') return { ...n, l: take(n.l), r: take(n.r) }
    if (n.k === 'neg') return { ...n, e: take(n.e) }
    if (n.k !== 'invoke' && (n.k !== 'call' || (n.name === 'LET' && plain(n)))) return n
    if (n.k === 'call' && kept(n)) return { ...n, args: n.args.map(take) }
    const slot: Node & { k: 'val' } = { k: 'val', v: null }
    slots.push(slot)
    parts.push({ names: namesOf(n), run: (ctx) => calc(n, ctx) })
    return slot
  }
  const form = take(tree)
  return { names: namesOf(form), parts, run: (ctx, vals) => {
    slots.forEach((s, i) => { s.v = vals[i] })
    const v = calc(form, ctx)
    return isVec(v) ? v[0] ?? null : v
  } }
}

// --- coercion ---------------------------------------------------------------

// ═══ TEXT IN ARITHMETIC — the rule, which is Excel's ═══════════════════════
//
// Review finding 3.1: a spreadsheet cell holding the TEXT "15%" counted as 15
// in `SUM` and in `*`, because this function stripped every `%`, `$` and `,`
// it could see and read whatever digits were left. SUM(10, "$5", "15%") said
// 30 and 10 * "15%" said 150 — numbers that look right and are not. The rule
// now, stated once, for every caller in this file:
//
//   1. A RANGE OR REFERENCE handed to an aggregate (SUM, AVERAGE, COUNT, MIN,
//      MAX, MEDIAN, PRODUCT, STDEV…, and the sum range of SUMIF/SUMIFS) counts
//      only the NUMBERS in it. Text — even text that looks like a number — and
//      booleans are skipped, blanks are skipped. `numbersIn` / `rangeNumber`.
//   2. A value written DIRECTLY as an aggregate's argument (`SUM(1, "5", TRUE)`)
//      is coerced as arithmetic would coerce it (rule 3), and text that will
//      not read is #VALUE! — except COUNT, which simply does not count it.
//      `aggArgs`.
//   3. DIRECT ARITHMETIC (`+ - * / ^`, unary minus, comparisons against a
//      number, and every function argument that wants a number) coerces text
//      exactly as Excel does: the text must read WHOLE as a number in the
//      notation a person types — `"15%"` is 0.15, `"$5"` is 5, `"(5)"` is -5,
//      `"1,234"` is 1234, `"1e3"` is 1000 — and anything else is #VALUE!, never
//      the digits that happened to be in it. The reading is import.ts's
//      `readEntryNumber` with import's own tie-break ('.' wins `1,234`), so the
//      answer does not depend on who opens the file. A DATE is not a number:
//      dash keeps a date as a date, not as Excel's serial number (see VALUE),
//      so `A1 * 2` over a date is #VALUE! — but `+` and `-` are date
//      arithmetic (`binop`, datetime.ts `temporalArith`), so `A1 + 1` is the
//      next day and `B1 - A1` is the days between. A TIME OF DAY is the
//      fraction of a day it is (`"12:00"` is 0.5), Excel's reading, so that
//      `(B1 - A1) * 24` is hours and `A1 * 24` over a time is too.
//   4. A blank is 0 in arithmetic, a boolean is 1 or 0 — unchanged.
const num = (v: Cell): number | FormulaError => {
  if (isErr(v)) return v
  if (Array.isArray(v)) return v.length === 1 ? num(v[0] ?? null) : ERR.value('one value was expected here, not a range')
  if (v == null) return 0
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  const r = readEntryNumber(String(v), { prefer: '.' })
  if (r) return r.n
  const t = readTemporal(v)
  if (t) return serialOf(t)
  return ERR.value(`"${v}" is not a number`)
}

/** Rule 1: what a cell IN A RANGE contributes to an aggregate — a number, or nothing. */
const rangeNumber = (x: Cell | undefined): number | null => numberIn(x)
/** A value as text — a boolean as Excel spells it, `TRUE`/`FALSE`, so
 *  `=TRUE&"x"` is "TRUEx" and CONCAT/TEXTJOIN of a flag read as Excel's do. */
const str = (v: Cell): string =>
  (v == null ? '' : isErr(v) ? v.code : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? numberText(v) : String(v))
const bool = (v: Cell): boolean => {
  if (isErr(v)) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  return String(v ?? '').toLowerCase() === 'true'
}

/** A condition, as IF, AND and NOT read one: a number is TRUE unless it is 0, a blank is
 *  FALSE, a text is not an answer to it, and an error is an error. */
const cond = (v: Cell | undefined): boolean | FormulaError => {
  if (isErr(v)) return v
  if (v === null || v === undefined) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (/^(?:true|false)$/i.test(v)) return v.toLowerCase() === 'true'
  const n = numberIn(v)
  return n === null ? ERR.value(`"${v}" is not TRUE or FALSE`) : n !== 0
}
/** A result that is no number: 10^400, or a root of a negative. */
const finite = (n: number, why = 'the result is too large, or is not a real number'): Cell => (Number.isFinite(n) ? n : new FormulaError('#NUM!', why))
const NUM_ERR = (why?: string): FormulaError => new FormulaError('#NUM!', why)

// --- the function library ---------------------------------------------------
// Aggregates take a whole column and return a scalar; everything else is
// per row. The split is what lets `Value / SUM(Value)` work.

/**
 * The numbers in a vector, for an aggregate.
 *
 * A BLANK IS NOT A ZERO, and on a sparse spreadsheet that is the difference
 * between a right answer and a confident wrong one. `num()` maps an empty cell
 * to 0 — which is correct in ARITHMETIC (`=A1+1` where A1 is empty is 1, in
 * every spreadsheet there has ever been) and wrong in an AGGREGATE:
 * `AVERAGE(A1:A10)` over three numbers and seven empty cells is the mean of
 * three, not a third of it, and `MIN(A1:A10)` is the smallest of the three, not
 * 0. Excel's rule, and the reason it is Excel's rule is that a spreadsheet
 * range is mostly empty by nature.
 *
 * TEXT AND BOOLEANS ARE SKIPPED TOO — all text, including text that looks
 * like a number (rule 1 above `num`). This used to run every cell through
 * `num()`, which is how the text "15%" became 15 inside a SUM. A value written
 * directly as an argument has already been coerced by `aggArgs` and arrives
 * here as a number.
 */
const numbersIn = (v: Vec): number[] => {
  const out: number[] = []
  for (const x of v) {
    const n = rangeNumber(x)
    if (n !== null) out.push(n)
  }
  return out
}

/**
 * Aggregates that COUNT rather than compute, and are therefore the ones that
 * may look at an error value without being poisoned by it. Everything else
 * propagates the first error it meets — `SUM` of a range holding `#REF!` is
 * `#REF!`, never the total of the cells that happened to work, which is a
 * number with a piece missing and no way to tell.
 */
const COUNTING = new Set(['COUNT', 'COUNTA', 'COUNTBLANK', 'COUNTUNIQUE'])

/**
 * Smallest / largest of a number list, WITHOUT a spread.
 *
 * `Math.min(...n)` is one ARGUMENT per element and throws `RangeError: Maximum
 * call stack size exceeded` somewhere past ~125k of them (condfmt.ts:52 states
 * the same rule; dashboard.ts's axis hit it for real). A range is exactly where
 * this bites: `=MIN(A1:A400000)` is an ordinary thing to write on a sheet this
 * format is sized for, and the failure is not a `#NUM!` a reader could act on —
 * it is a throw out of the recalc, which takes the grid down with it.
 *
 * Callers guarantee a non-empty list; empty is the caller's own answer to give
 * (Excel's MIN of nothing is 0, which is not this function's business).
 */
const smallest = (n: number[]): number => {
  let lo = n[0]
  for (let i = 1; i < n.length; i++) if (n[i] < lo) lo = n[i]
  return lo
}

const largest = (n: number[]): number => {
  let hi = n[0]
  for (let i = 1; i < n.length; i++) if (n[i] > hi) hi = n[i]
  return hi
}

const REF = '#REF!'

/** The numbers of a range in order, sorted once however often they are asked for: a column
 *  `RANK(Value, Value)` asks once a row. (A list is never changed once it is made.) */
const SORTED = new WeakMap<Vec, { n: number[]; kind: Kind }>()
function inOrder(v: Vec): { n: number[]; kind: Kind } {
  let had = SORTED.get(v)
  if (!had) { const g = gather(v); g.n.sort((a, b) => a - b); had = g; SORTED.set(v, had) }
  return had
}
/** How many of a sorted list are below `x`, or (`through`) not above it. */
function below(s: number[], x: number, through = false): number {
  let lo = 0, hi = s.length
  while (lo < hi) { const m = (lo + hi) >> 1; if (through ? s[m] <= x : s[m] < x) lo = m + 1; else hi = m }
  return lo
}

/** The numbers of a range and what they are: all times, all dates, or plain numbers. */
function gather(v: Vec): { n: number[]; kind: Kind } {
  const n: number[] = []
  let kind: Kind | null = null
  for (const x of v) {
    const y = numberIn(x)
    if (y === null) continue
    n.push(y)
    if (kind === 'number') continue
    const k = kindOf(x)
    kind = kind === null || kind === k ? k : 'number'
  }
  return { n, kind: kind ?? 'number' }
}
/** A statistic that is itself one of the values, or between them: of dates, it is a date. */
const of = (f: (n: number[]) => Cell) => (v: Vec): Cell => {
  const g = gather(v), r = f(g.n)
  return typeof r === 'number' ? asKind(r, g.kind) : r
}
const total = (v: Vec): number => { let t = 0; for (const x of v) { const n = typeof x === 'number' ? x : numberIn(x); if (n !== null) t += n } return t }
const average = (n: number[]): Cell => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : ERR.div0())

/** The k-th root, whole where it is whole. */
const settledRoot = (p: number, k: number): number => { const r = p ** (1 / k), w = Math.round(r); return w ** k === p ? w : r }

const AGG: Record<string, (v: Vec) => Cell> = {
  VAR: (v) => variance(numbersIn(v), true),
  VARP: (v) => variance(numbersIn(v), false),
  STDEVP: (v) => { const r = variance(numbersIn(v), false); return isErr(r) ? r : Math.sqrt(r as number) },
  COUNTUNIQUE: (v) => new Set(v.filter((x) => x != null && x !== '').map((x) => String(x))).size,
  MODE: of((n) => {
    const seen = new Map<number, number>()
    let best = n[0]
    let bestC = 0
    for (const x of n) seen.set(x, (seen.get(x) ?? 0) + 1)
    // (of two as frequent, the one that comes first)
    for (const [x, c] of seen) if (c > bestC) { bestC = c; best = x }
    return bestC > 1 ? best : ERR.na()
  }),
  SUM: total,
  AVERAGE: of(average),
  MIN: of((n) => (n.length ? smallest(n) : 0)),
  MAX: of((n) => (n.length ? largest(n) : 0)),
  COUNT: (v) => { let k = 0; for (const x of v) if (typeof x === 'number' || numberIn(x) !== null) k++; return k },
  // an empty TEXT (`=""`) is something in the cell, and counts; COUNTBLANK counts it too
  COUNTA: (v) => { let k = 0; for (const x of v) if (x !== null && x !== undefined) k++; return k },
  COUNTBLANK: (v) => v.filter((x) => x == null || x === '').length,
  MEDIAN: of((list) => {
    const n = [...list].sort((a, b) => a - b)
    if (!n.length) return NUM_ERR('there are no numbers in that range')
    const m = n.length >> 1
    return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2
  }),
  STDEV: (v) => {
    const n = numbersIn(v)
    if (n.length < 2) return ERR.div0()
    const mu = n.reduce((a, b) => a + b, 0) / n.length
    return Math.sqrt(n.reduce((a, b) => a + (b - mu) ** 2, 0) / (n.length - 1))
  },
  SUMSQ: (v) => finite(numbersIn(v).reduce((t, x) => t + x * x, 0)),
  // (the root of the product, which is exact for whole numbers; by logarithms where that is too large or small)
  GEOMEAN: (v) => {
    const n = numbersIn(v), p = n.reduce((a, b) => a * b, 1)
    if (!n.length || n.some((x) => x <= 0)) return NUM_ERR('a geometric mean is of numbers above 0')
    return Number.isFinite(p) && p > 1e-290 ? settledRoot(p, n.length) : Math.exp(n.reduce((t, x) => t + Math.log(x), 0) / n.length)
  },
  HARMEAN: (v) => {
    const n = numbersIn(v)
    return !n.length || n.some((x) => x <= 0) ? NUM_ERR('a harmonic mean is of numbers above 0') : n.length / n.reduce((t, x) => t + 1 / x, 0)
  },
  PRODUCT: (v) => { const n = numbersIn(v); return n.length ? finite(n.reduce((a, b) => a * b, 1)) : 0 },
}
AGG.AVG = AGG.AVERAGE
// Excel 2010's dotted names, which every newer workbook is written with. They
// are the same functions — `STDEV.S` is the sample deviation STDEV has always
// been here, `VAR.P` the population variance VARP is.
AGG['STDEV.S'] = AGG.STDEV
AGG['STDEV.P'] = AGG.STDEVP
AGG['VAR.S'] = AGG.VAR
AGG['VAR.P'] = AGG.VARP
AGG['MODE.SNGL'] = AGG.MODE

/** SUMIF/COUNTIF/AVERAGEIF — high-frequency, so worth having in v1. */
const CONDITIONAL = new Set(['SUMIF', 'COUNTIF', 'AVERAGEIF'])

/**
 * The multi-criteria family: `SUMIFS(sum, r1, c1, r2, c2, …)`.
 *
 * Note the argument order is NOT SUMIF's. Excel put the sum range LAST in
 * SUMIF and FIRST in SUMIFS, and every spreadsheet in the world now depends on
 * both. Matching Excel here is not politeness — a formula pasted from a
 * colleague's workbook has to mean the same thing or the number is wrong and
 * looks fine.
 */
const MULTI = new Set(['SUMIFS', 'COUNTIFS', 'AVERAGEIFS', 'MINIFS', 'MAXIFS'])

/** Lookups. Vector-shaped, because dash is column-shaped — see LOOKUP_NOTE. */
const LOOKUPS = new Set(['XLOOKUP', 'XMATCH', 'VLOOKUP', 'HLOOKUP', 'INDEX', 'MATCH', 'LOOKUP'])

/** "1st", "2nd", "3rd" — for a message that names which argument was wrong. */
const ordinalSuffix = (n: number): string => {
  const t = n % 100
  if (t >= 11 && t <= 13) return 'th'
  return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
}

/**
 * The kth value of a sorted list — LARGE and SMALL.
 *
 * A `k` past the end is `#NUM!` and NOT the last value. Clamping is the
 * tempting answer and it is the dangerous one: `LARGE(range, 5)` on a range
 * that turned out to hold four numbers would return the smallest of them,
 * labelled as the fifth largest, and nothing on screen would say the list ran
 * out. Excel refuses here too, for the same reason.
 */
const nth = (from: Vec, kArg: Cell, big: boolean): Cell => {
  const { n: list, kind } = inOrder(from)
  const k = num(kArg)
  if (isErr(k)) return k
  const i = Math.trunc(k)
  if (i < 1 || i > list.length) {
    return new FormulaError('#NUM!', list.length
      ? `there is no ${i}${ordinalSuffix(i)} value in a list of ${list.length}`
      : 'there are no numbers in that range to rank')
  }
  return asKind(list[big ? list.length - i : i - 1], kind)
}

/** The numbers among some arguments: a RANGE gives only its numbers (rule 1
 *  above `num`), a single value is coerced (rule 3) and dropped if it will not. */
const nums = (a: Array<Cell | Vec>): number[] =>
  a.flatMap((x) => (Array.isArray(x)
    ? x.map(rangeNumber).filter((n): n is number => n !== null)
    : [num(x as Cell)].filter((n): n is number => typeof n === 'number')))

/** GCD and LCM. A blank is passed over; a text or a TRUE is not a number, in a range too. */
function wholes(a: Array<Cell | Vec>, least: boolean): Cell {
  const list: number[] = []
  for (const x of a) for (const v of isVec(x) ? x : [x]) {
    if (v === null || v === undefined) continue
    const n = typeof v === 'boolean' ? ERR.value('TRUE and FALSE are not numbers here') : num(v)
    if (isErr(n)) return n
    list.push(n)
  }
  return list.length ? divisor(list, least) ?? NUM_ERR(`${least ? 'LCM' : 'GCD'} works with numbers from 0 to 2^53`) : least ? 0 : 0
}

/**
 * Functions that consume a WHOLE COLUMN, dispatched before SCALAR.
 *
 * SCALAR broadcasts: it finds the widest vector argument and calls the function
 * once per row, which is exactly right for `ROUND(value, 2)` and exactly wrong
 * for `CORREL(a, b)` — that ran per row and correlated two single numbers,
 * which is 0/0. Same for IRR over a column of cash flows, PERCENTILE over a
 * column, and TEXTJOIN of one. They take the arguments UNBROADCAST.
 */
const RAW: Record<string, (a: Array<Cell | Vec>) => Cell> = {
  NPV: (a) => { const r = num(a[0] as Cell); return isErr(r) ? r : npv(r, nums(a.slice(1))) },
  IRR: (a) => { const g = a[1] === undefined ? 0.1 : num(a[1] as Cell); return isErr(g) ? g : irr(nums([a[0]]), g) },
  PERCENTILE: (a) => { const k = num(a[1] as Cell); if (isErr(k)) return k; const g = inOrder(asVec(a[0])), v = percentile(g.n, k); return typeof v === 'number' ? asKind(v, g.kind) : v },
  QUARTILE: (a) => { const q = num(a[1] as Cell); if (isErr(q)) return q; const g = inOrder(asVec(a[0])), v = percentile(g.n, Math.trunc(q) / 4); return typeof v === 'number' ? asKind(v, g.kind) : v },
  CORREL: (a) => { const p = numberPairs(a[0], a[1]); return isErr(p) ? p : correl(p.xs, p.ys) },
  RANK: (a) => {
    const v = num(a[0] as Cell)
    if (isErr(v)) return v
    const s = inOrder(asVec(a[1])).n, lo = below(s, v), hi = below(s, v, true)
    const desc = a[2] === undefined || num(a[2] as Cell) === 0
    return lo === hi ? ERR.na() : desc ? s.length - hi + 1 : lo + 1
  },
  /**
   * `SUMPRODUCT(a, b, …)` — sum of the element-wise products.
   *
   * RANGES OF DIFFERENT LENGTHS ARE REFUSED. Excel's `#VALUE!` for this is one
   * of its few unambiguously right refusals: pairing a 10-row range with a
   * 9-row one is a question with no answer, and padding the short one with
   * zeros would return a total that is wrong by however many rows were missed.
   *
   * TEXT counts as ZERO, and so does a bare TRUE: `SUMPRODUCT(a="x")` is 0 in Excel and
   * is 0 here; `SUMPRODUCT(--(a="x"))` counts. An ERROR still propagates.
   */
  SUMPRODUCT: (a) => {
    if (!a.length) return ERR.value('SUMPRODUCT needs at least one range')
    const arrays = a.map(asVec)
    // (as far as every one of them is held: past that a term is 0)
    const n = Math.min(...arrays.map((x) => x.length)), size = writtenSize(arrays[0])
    const odd = arrays.findIndex((x) => writtenSize(x) !== size)
    if (odd > 0) {
      return ERR.value(`SUMPRODUCT pairs its ranges row by row, so they must be the ` +
        `same size — the first is ${size} and the ${odd + 1}${ordinalSuffix(odd + 1)} is ${writtenSize(arrays[odd])}`)
    }
    let total = 0
    for (let i = 0; i < n; i++) {
      let term = 1
      for (const arr of arrays) {
        const x = arr[i] ?? null
        if (isErr(x)) return x
        // Text, and a bare TRUE, is zero, so the whole term is zero — Excel's rule.
        // `(a="x")*b` is numbers by the time it gets here; `--(a="x")` makes them.
        term *= numberIn(x) ?? 0
      }
      total += term
    }
    return total
  },
  GCD: (a) => wholes(a, false),
  LCM: (a) => wholes(a, true),
  /** The kth largest / smallest. `k` past the end is #NUM!, never the end. */
  LARGE: (a) => nth(asVec(a[0]), a[1] as Cell, true),
  SMALL: (a) => nth(asVec(a[0]), a[1] as Cell, false),
  TEXTJOIN: (a) => {
    const seps = asVec(a[0]).map(str), skip = cond(asVec(a[1])[0])
    if (isErr(skip)) return skip
    const all = a.slice(2).flatMap((x) => (Array.isArray(x) ? x : [x])).map((x) => str(x as Cell))
    // several delimiters are used in turn
    const out = (skip ? all.filter((p) => p !== '') : all).reduce((t, p, i) => (i ? t + (seps[(i - 1) % seps.length] ?? '') + p : p), '')
    return out.length > 32_767 ? ERR.value('the text is longer than the 32,767 characters a cell holds') : out
  },
}
RAW['PERCENTILE.INC'] = RAW.PERCENTILE
RAW['QUARTILE.INC'] = RAW.QUARTILE
RAW['RANK.EQ'] = RAW.RANK

/** The day a value names: a date, a day number, or a date written out as text. */
const dateOf = (v: Cell | undefined): Temporal | null => {
  if (typeof v === 'number') return momentOf(v)
  return typeof v === 'string' ? readMoment(v) : null
}
/** A day Excel has, 1 January 1900 to the end of 9999, as a date. */
const calendar = (day: number | null): Cell => (day === null || day < -25_567 || day > 2_932_896 ? NUM_ERR('that is not a day between 1900 and 9999') : isoDay(day))
/** ROUND and its family over a time or a date give one back: MROUND(A1, "0:15"). */
const sameKind = (v: Cell | undefined, r: Cell): Cell => (typeof r === 'number' && typeof v === 'string' ? asKind(r, kindOf(v)) : r)
const numbers2 = (a: Cell[], dflt: number, f: (n: number, m: number) => Cell): Cell => {
  const n = num(a[0]), m = a[1] === undefined ? dflt : num(a[1])
  return isErr(n) ? n : isErr(m) ? m : sameKind(a[0], f(n, m))
}
const one = (a: Cell[], f: (n: number) => Cell): Cell => { const n = num(a[0]); return isErr(n) ? n : f(n) }
/** CEILING and FLOOR: a negative goes away from zero with a negative multiple. */
const toMultiple = (up: boolean) => (n: number, m: number): Cell => {
  if (n === 0) return 0
  if (m === 0) return up ? 0 : ERR.div0()
  if (n > 0 && m < 0) return NUM_ERR('a positive number has no negative multiple')
  return multipleOf(n, m, up ? 'up' : 'down')
}

/** From here on fifteen digits do not reach behind the point: 499999999999999.5 is not rounded before it is cut. */
const FINE = 1e13
const mathMultiple = (a: Cell[], how: 'up' | 'down'): Cell => {
  const mode = a[2] === undefined ? 0 : num(a[2])
  return isErr(mode) ? mode : numbers2(a, 1, (n, m) =>
    (n === 0 || m === 0 ? 0 : multipleOf(n, Math.abs(m), n < 0 && mode !== 0 ? (how === 'up' ? 'down' : 'up') : how)))
}
/** EVEN and ODD: the next one away from zero, or the number itself. */
const awayTo = (n: number, odd: 0 | 1): number => {
  const a = Math.ceil(digits15(Math.abs(n))), k = a % 2 === odd ? a : a + 1
  return n < 0 ? -k : k
}
/** Past this an angle has too few digits left to say where on the circle it is; Excel stops there too. */
const turn = (n: number, f: (x: number) => number): Cell => (Math.abs(n) >= 2 ** 27 ? NUM_ERR('that angle is too large to place on a circle') : f(n))
/** COMBIN and PERMUT. */
const ways = (a: Cell[], sets: boolean): Cell => {
  const n = num(a[0] ?? null), k = num(a[1] ?? null)
  if (isErr(n)) return n
  if (isErr(k)) return k
  const r = !sets && n < 1 ? null : choose(Math.trunc(n), Math.trunc(k), sets)
  return r === null ? NUM_ERR('that many cannot be chosen out of that many') : finite(r)
}
/** Is it odd? A blank is 0, and a TRUE is not a number. */
const parity = (v: Cell | undefined, odd: boolean): Cell => {
  const n = typeof v === 'boolean' ? ERR.value('TRUE and FALSE are not numbers here') : num(v ?? null)
  return isErr(n) ? n : (Math.trunc(Math.abs(n)) % 2 === 1) === odd
}
/** Excel's number for each error. */
const ERROR_NO: Record<string, number> = { '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7, '#GETTING_DATA': 8, '#SPILL!': 9, '#CALC!': 14 }

/** AND, OR and XOR: how many of the conditions hold. (Over cells, see `logicOver`.) */
function logic(a: Cell[], f: (held: number, of: number) => boolean): Cell {
  let held = 0
  for (const x of a) { const c = cond(x); if (isErr(c)) return c; if (c) held++ }
  return f(held, a.length)
}
const power = (b: number, e: number): Cell =>
  (b === 0 && e === 0 ? NUM_ERR('0 to the power 0 has no value') : b === 0 && e < 0 ? ERR.div0() : finite(b ** e))

const SCALAR: Record<string, (a: Cell[]) => Cell> = {
  // --- logic
  // TRUE()/FALSE() are functions in Excel, and people type them. Their absence
  // was not an error either: `TRUE()` parsed as an unknown NAME, so `IF(TRUE(),
  // …)` quietly took the false branch.
  TRUE: () => true,
  FALSE: () => false,
  IFS: (a) => {
    for (let i = 0; i + 1 < a.length; i += 2) { const c = cond(a[i]); if (isErr(c)) return c; if (c) return a[i + 1] }
    return ERR.na()
  },
  SWITCH: (a) => {
    if (isErr(a[0])) return a[0]
    for (let i = 1; i + 1 < a.length; i += 2) if ((isErr(a[i]) ? false : compareValues(a[0], a[i]) === 0)) return a[i + 1]
    // an odd trailing argument is the default, as Excel has it
    return a.length % 2 === 0 ? a[a.length - 1] : ERR.na()
  },
  XOR: (a) => logic(a, (t) => t % 2 === 1),
  IFNA: (a) => (isErr(a[0]) && a[0].code === '#N/A' ? (a[1] === undefined ? 0 : a[1] ?? '') : a[0]),
  CHOOSE: (a) => {
    const i = num(a[0])
    if (isErr(i)) return i
    const k = Math.trunc(i)
    if (k < 1 || k >= a.length) {
      const have = a.length - 1
      return ERR.value(`CHOOSE was given ${have} choice${have === 1 ? '' : 's'} and asked for number ${k}`)
    }
    return a[k]
  },
  // --- text
  /**
   * `TEXT(value, "#,##0.00")` — a number, printed the way a column would print
   * it. THE SAME ENGINE, imported from format.ts rather than written again.
   *
   * IT REFUSES A DATE PATTERN instead of quietly handing the value back.
   * `TEXT(A1, "dd/mm/yyyy")` is the second most common use of this function in
   * Excel and dash's patterns describe NUMBERS only (`readPattern` — a prefix,
   * grouping, decimals, a percent), so the honest answer is to say so. Printing
   * the ISO date unchanged would look like it had worked and would be wrong on
   * every screen where the format was the point.
   */
  TEXT: (a) => {
    if (isErr(a[0])) return a[0]
    const fmt = str(a[1])
    if (!fmt) return ''
    if (typeof a[0] === 'boolean') return str(a[0])
    if (typeof a[0] === 'string' && num(a[0]) instanceof FormulaError) return codedText(a[0], fmt) ?? a[0] // text is printed as it is
    // The full Excel code engine (numfmt.ts) answers first: sections, [Red],
    // conditions, fractions, exponents, elapsed time. It declines exactly the
    // cases whose refusals follow.
    const coded = codedText(a[0], fmt)
    if (coded !== null) return coded
    // A DATE PATTERN prints a date: `TEXT(A4, "dd mmm yyyy")`. Its value must
    // BE a date (or a time, or — under a clock-only pattern — a number of
    // days, which is what `B1 - A1` over two times gives).
    if (!readPattern(fmt).digits && isTemporalPattern(fmt)) {
      const n = typeof a[0] === 'string' && !readTemporal(a[0]) ? num(a[0]) : a[0]
      const day = typeof n === 'number' && !isTimeOnlyPattern(fmt) ? momentOf(n) : null
      const shown = formatTemporalValue(day ? writeTemporal(day.kind === 'time' ? { kind: 'datetime', days: day.days - 25569 } : day) : n, fmt)
      if (shown !== null) return shown
      return ERR.value(`"${str(a[0])}" is not a date or a time, so "${fmt}" has nothing to print`)
    }
    if (!readPattern(fmt).digits) {
      return ERR.value(`"${fmt}" is not a number format — it has no 0 or # in it. ` +
        'dash formats NUMBERS this way (a prefix, grouping, decimals, %); a date ' +
        'is already the date it is, and DAY/MONTH/YEAR take it apart.')
    }
    const n = num(a[0])
    if (isErr(n)) return n
    return formatNumber(n, fmt)
  },
  /**
   * `VALUE("1,234.50")` — the standard Excel repair for numbers stored as text,
   * reading the string exactly as IMPORT would read it (`inferColumn` +
   * `coerce`). Currency signs, grouping, accounting parentheses and a trailing
   * `%` all come out as the number they denote; the decimal convention is the
   * one import picks, so a formula and a re-import can never disagree about
   * what `1.234` was.
   *
   * A date or a time is Excel's number for it: VALUE("16:48") is 0.7.
   */
  VALUE: (a) => {
    const v = a[0]
    if (isErr(v)) return v
    if (typeof v === 'number') return v
    if (v === null || v === undefined) return 0
    if (typeof v === 'boolean') return ERR.value('TRUE and FALSE are not text that holds a number')
    const s = v.trim()
    if (s === '') return ERR.value('VALUE was given nothing to read')
    const when = readMoment(s)
    if (when) return serialOf(when)
    const inf = inferColumn([s])
    if (inf.type === 'number' || inf.type === 'money' || inf.type === 'percent') {
      const n = coerce(s, inf)
      if (typeof n === 'number') return n
    }
    if (inf.type === 'date' || inf.ambiguous) {
      return ERR.value(`"${s}" can be read as two different days. Write it as 2026-03-04.`)
    }
    return ERR.value(`"${s}" is not a number. VALUE reads the digits a number was ` +
      'typed with — grouping, a currency sign, a trailing %, accounting brackets — ' +
      'and refuses anything else rather than returning part of it.')
  },
  /**
   * `DATEVALUE("15/04/2026")` — and the refusal is the feature.
   *
   * The reading is IMPORT'S, deliberately (`inferColumn`): `03/04/2026` is 3
   * April and 4 March and the string does not say which, so import refuses it
   * and so does this. A looser rule here would mean the same six characters
   * meant one day in a column and another in a formula, in one file, with
   * nothing on screen to show which had happened.
   *
   * Returns an ISO date STRING, because that is what a date is in dash — not a
   * serial number, so it is comparable, sortable and printable as it stands.
   */
  DATEVALUE: (a) => {
    const v = a[0]
    if (isErr(v)) return v
    const s = String(v ?? '').trim()
    if (s === '') return ERR.value('DATEVALUE was given nothing to read')
    const when = readMoment(s)
    if (when && when.kind !== 'time') return isoDay(Math.floor(when.days))
    const inf = inferColumn([s])
    if (inf.type === 'date') {
      const d = coerce(s, inf)
      if (typeof d === 'string' && readTemporal(d)) return d
    }
    if (inf.ambiguous) {
      return ERR.value(`"${s}" is ambiguous: ${inf.ambiguous.detail}. ` +
        'Write it as 2026-03-04, or say which you mean with DATE(2026, 3, 4).')
    }
    return ERR.value(`"${s}" is not a date dash can read without guessing. It reads ` +
      '2026-03-04, and a slash date only when the day is unmistakable (15/04/2026). ' +
      'DATE(y, m, d) says it outright.')
  },
  /**
   * `SEARCH` is `FIND` with the case ignored and wildcards allowed — `?` for one
   * character, `*` for any run, `~` to mean the character itself.
   *
   * A miss is #VALUE!, as FIND's is and as Excel's are.
   */
  SEARCH: (a) => {
    const needle = str(a[0])
    const hay = str(a[1])
    const from = a[2] === undefined ? 1 : num(a[2])
    if (isErr(from)) return from
    if (from < 1 || from > hay.length + 1) {
      return ERR.value(`SEARCH starts at character 1, and "${hay}" has ${hay.length}`)
    }
    const i = globFind(globOf(needle), hay, Math.trunc(from) - 1)
    return i < 0 ? ERR.value(`"${needle}" is not in "${hay}"`) : i + 1
  },
  /** `REPLACE(text, start, howMany, with)` — by POSITION. SUBSTITUTE is by text. */
  REPLACE: (a) => {
    const s = str(a[0])
    const start = num(a[1])
    const n = num(a[2])
    if (isErr(start)) return start
    if (isErr(n)) return n
    if (start < 1) return ERR.value('REPLACE counts characters from 1')
    if (n < 0) return ERR.value('a negative number of characters is not a length')
    return s.slice(0, start - 1) + str(a[3]) + s.slice(start - 1 + n)
  },
  // a letter after anything that is not a letter: 2-Way, 76Budget, and It'S, as Excel has it
  PROPER: (a) => str(a[0]).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, b: string, c: string) => b + c.toUpperCase()),
  REPT: (a) => { const n = num(a[1]), t = str(a[0]); return isErr(n) ? n : n < 0 ? ERR.value('negative count') : Math.floor(n) * t.length > 32_767 ? ERR.value('the text is longer than the 32,767 characters a cell holds') : t.repeat(Math.floor(n)) },
  DATE: (a) => {
    const y = num(a[0]); const m = num(a[1]); const d = num(a[2])
    if (isErr(y)) return y; if (isErr(m)) return m; if (isErr(d)) return d
    if (y < 0 || y >= 10_000) return NUM_ERR(`${y} is not a year Excel has`)
    // DATE(108, 1, 2) is in 2008: a year before 1900 is counted from it
    const day = dateFromParts(y < 1900 ? y + 1900 : y, m, d)
    return calendar(day)
  },
  /** `TIME(h, m, s)` — a time of day; 25 hours wraps to 01:00, as in Excel. */
  TIME: (a) => {
    const h = num(a[0]); const m = num(a[1] ?? 0); const s = num(a[2] ?? 0)
    if (isErr(h)) return h; if (isErr(m)) return m; if (isErr(s)) return s
    const secs = Math.trunc(h) * 3600 + Math.trunc(m) * 60 + Math.trunc(s)
    if (secs < 0) return NUM_ERR('a time of day cannot be negative')
    return writeTemporal({ kind: 'time', days: secs / 86400 })
  },
  /** `TIMEVALUE("2:30 PM")` — the time a string spells, as a time. */
  TIMEVALUE: (a) => {
    if (isErr(a[0])) return a[0]
    const s = str(a[0]).trim()
    const t = readMoment(s)
    if (!t) return ERR.value(`"${s}" is not a time dash can read — it reads 14:30, 14:30:15 and 2:30 PM`)
    return writeTemporal({ kind: 'time', days: t.kind === 'time' ? t.days : t.days - Math.floor(t.days) })
  },
  EOMONTH: (a) => {
    const d = asDate(a[0]); const k = num(a[1] ?? 0)
    if (!d) return notDate(a[0]); if (isErr(k)) return k
    const p = partsOf(d)
    return calendar(dateFromParts(p.y, p.mo + Math.trunc(k) + 1, 0))
  },
  /**
   * `EDATE(start, months)` — the same day `months` later, CLAMPED to the end of
   * a shorter month: 31 January + 1 month is 28 February, Excel's answer. It
   * used to overflow into 3 March, which is a date in the wrong month.
   */
  EDATE: (a) => {
    const d = asDate(a[0]); const k = num(a[1] ?? 0)
    if (!d) return notDate(a[0]); if (isErr(k)) return k
    const p = partsOf(d)
    const total = p.y * 12 + (p.mo - 1) + Math.trunc(k)
    const y = Math.floor(total / 12)
    const mo = total - y * 12 + 1
    return calendar(dateFromParts(y, mo, Math.min(p.d, daysInMonth(y, mo))))
  },
  DAYS: (a) => {
    const b = asDate(a[0]); const c = asDate(a[1])
    if (!b) return notDate(a[0]); if (!c) return notDate(a[1])
    return Math.floor(b.days) - Math.floor(c.days)
  },
  /**
   * `WEEKDAY(date, [type])` — 1 (default) counts Sunday = 1; 2 Monday = 1;
   * 3 Monday = 0; 11–17 start the week on Monday…Sunday = 1. Excel's table.
   */
  WEEKDAY: (a) => {
    const d = asDate(a[0])
    if (!d) return notDate(a[0])
    const type = a[1] === undefined || a[1] === null ? 1 : num(a[1])
    if (isErr(type)) return type
    const wd = partsOf(d).wd                       // 0 = Sunday
    if (type === 1 || type === 17) return wd + 1
    if (type === 2 || type === 11) return ((wd + 6) % 7) + 1
    if (type === 3) return (wd + 6) % 7
    if (type >= 12 && type <= 16) return ((wd - (type - 10) + 7) % 7) + 1
    return new FormulaError('#NUM!', `WEEKDAY's type is 1, 2, 3 or 11–17, not ${type}`)
  },
  /**
   * `DATEDIF(start, end, unit)` — whole "Y"ears, "M"onths or "D"ays between
   * two dates, or the remainders "YM", "MD", "YD". Excel's undocumented
   * favourite; the end must not be before the start (#NUM!, as there).
   */
  DATEDIF: (a) => {
    const s = asDate(a[0]); const e = asDate(a[1])
    if (!s) return notDate(a[0]); if (!e) return notDate(a[1])
    const unit = str(a[2]).trim().toUpperCase()
    const ds = Math.floor(s.days); const de = Math.floor(e.days)
    if (de < ds) return new FormulaError('#NUM!', 'DATEDIF needs the end date on or after the start date')
    const p = partsOf({ kind: 'date', days: ds }); const q = partsOf({ kind: 'date', days: de })
    let months = (q.y - p.y) * 12 + (q.mo - p.mo)
    if (q.d < p.d) months--
    switch (unit) {
      case 'D': return de - ds
      case 'M': return months
      case 'Y': return Math.floor(months / 12)
      case 'YM': return months % 12
      case 'MD': {
        if (q.d >= p.d) return q.d - p.d
        // days since the same day-of-month in the month before the end
        const pm = q.mo === 1 ? { y: q.y - 1, mo: 12 } : { y: q.y, mo: q.mo - 1 }
        const from = dateFromParts(pm.y, pm.mo, Math.min(p.d, daysInMonth(pm.y, pm.mo)))
        return from === null ? ERR.value() : de - from
      }
      case 'YD': {
        let anchor = dateFromParts(q.y, p.mo, Math.min(p.d, daysInMonth(q.y, p.mo)))
        if (anchor !== null && anchor > de) anchor = dateFromParts(q.y - 1, p.mo, Math.min(p.d, daysInMonth(q.y - 1, p.mo)))
        return anchor === null ? ERR.value() : de - anchor
      }
      default: return new FormulaError('#NUM!', `DATEDIF's unit is "Y", "M", "D", "YM", "MD" or "YD", not "${unit}"`)
    }
  },
  HOUR: (a) => { const t = asMoment(a[0]); return t ? partsOf(t).h : notDate(a[0]) },
  MINUTE: (a) => { const t = asMoment(a[0]); return t ? partsOf(t).mi : notDate(a[0]) },
  SECOND: (a) => { const t = asMoment(a[0]); return t ? partsOf(t).s : notDate(a[0]) },
  // --- finance. Every rate is PER PERIOD; nothing here divides by twelve for you.
  PMT: (a) => ann('PMT', a, [undefined, undefined, undefined, 0, 0], ([r, n, p, f, t]) => (n === 0 ? NaN : pmt(r, n, p, f, t))),
  FV: (a) => ann('FV', a, [undefined, undefined, 0, 0, 0], ([r, n, p, f, t]) => (fvOf(r, n, p, f, t))),
  PV: (a) => ann('PV', a, [undefined, undefined, 0, 0, 0], ([r, n, p, f, t]) => (pvOf(r, n, p, f, t))),
  // --- statistics over explicit arguments
  // An EMPTY branch (`IF(A1,,"no")`) is 0, Excel's; an absent one is TRUE/FALSE.
  // A branch that reads a BLANK cell is that blank — it used to come back TRUE,
  // because `?? true` could not tell "not written" from "written, and empty".
  IF: (a) => {
    const c = cond(a[0])
    if (isErr(c)) return c
    return c ? (a.length > 1 ? (a[1] === undefined ? 0 : a[1]) : true)
      : (a.length > 2 ? (a[2] === undefined ? 0 : a[2]) : false)
  },
  AND: (a) => logic(a, (t, n) => t === n),
  OR: (a) => logic(a, (t) => t > 0),
  NOT: (a) => { const c = cond(a[0]); return isErr(c) ? c : !c },
  IFERROR: (a) => (isErr(a[0]) ? (a[1] === undefined ? 0 : a[1] ?? '') : a[0]),
  ISBLANK: (a) => a[0] == null,
  // a date is a number that is shown as one, here as in Excel
  ISNUMBER: (a) => numberIn(a[0]) !== null,
  ISTEXT: (a) => typeof a[0] === 'string' && numberIn(a[0]) === null,
  ISERROR: (a) => isErr(a[0]),
  /** Any error EXCEPT `#N/A` — Excel's split, so a lookup miss is not counted. */
  ISERR: (a) => isErr(a[0]) && a[0].code !== '#N/A',
  ISNA: (a) => isErr(a[0]) && a[0].code === '#N/A',
  ISLOGICAL: (a) => typeof a[0] === 'boolean',
  ISNONTEXT: (a) => !(typeof a[0] === 'string' && numberIn(a[0]) === null),
  ISODD: (a) => parity(a[0], true),
  ISEVEN: (a) => parity(a[0], false),
  /** 1 a number (a date, a blank), 2 a text, 4 TRUE or FALSE, 16 an error; 64 is an array (`callOf`). */
  TYPE: (a) => (isErr(a[0]) ? 16 : typeof a[0] === 'boolean' ? 4 : typeof a[0] === 'string' && numberIn(a[0]) === null ? 2 : 1),
  'ERROR.TYPE': (a) => (isErr(a[0]) ? ERROR_NO[a[0].code] ?? ERR.na() : ERR.na()),
  /** The `#N/A` error itself, the way a chart is told "no value here". */
  NA: () => ERR.na(),
  PI: () => Math.PI,
  /**
   * `MROUND(number, multiple)` — the nearest multiple, a half rounding AWAY from
   * zero (MROUND(7.5, 5) is 10, MROUND(-7.5, -5) is -10). Excel refuses a number
   * and a multiple of opposite signs with #NUM!, and so does this.
   */
  MROUND: (a) => numbers2(a, NaN, (n, m) => {
    if (m === 0 || n === 0) return 0
    if (Math.sign(n) !== Math.sign(m)) return NUM_ERR('MROUND needs the number and the multiple to have the same sign')
    // 15 significant digits first, so 1.3 / 0.1 (12.999…) is 13 and not 12
    return Number((Math.floor(Number((n / m).toPrecision(15)) + 0.5) * m).toPrecision(15))
  }),
  ABS: (a) => one(a, Math.abs),
  ROUND: (a) => numbers2(a, 0, (n, d) => roundAt(n, d, 'half')),
  ROUNDUP: (a) => numbers2(a, 0, (n, d) => roundAt(n, d, 'up')),
  ROUNDDOWN: (a) => numbers2(a, 0, (n, d) => roundAt(n, d, 'down')),
  INT: (a) => one(a, (n) => sameKind(a[0], Math.floor(n))),
  CEILING: (a) => numbers2(a, 1, toMultiple(true)),
  FLOOR: (a) => numbers2(a, 1, toMultiple(false)),
  TRUNC: (a) => numbers2(a, 0, (n, d) => (Math.abs(n) >= FINE && d === 0 ? Math.trunc(n) : roundAt(n, d, 'down'))),
  // Rounded UP is towards the larger number, so -8.1 goes to -8; a mode turns that round
  // for a negative. The sign of the multiple says nothing.
  'CEILING.MATH': (a) => mathMultiple(a, 'up'),
  'FLOOR.MATH': (a) => mathMultiple(a, 'down'),
  EVEN: (a) => one(a, (n) => awayTo(n, 0)),
  ODD: (a) => one(a, (n) => awayTo(n, 1)),
  QUOTIENT: (a) => (a.some((x) => typeof x === 'boolean') ? ERR.value('TRUE and FALSE are not numbers here')
    : numbers2(a.map((x) => x ?? 0), NaN, (n, m) => (m === 0 ? ERR.div0() : Math.trunc(Math.abs(n / m) >= FINE ? n / m : digits15(n / m)) || 0))),
  LOG: (a) => numbers2(a, 10, (n, b) => (n <= 0 || b <= 0 ? NUM_ERR('only a number above 0 has a logarithm') : b === 1 ? ERR.div0() : logTo(n, b))),
  SIN: (a) => one(a, (n) => turn(n, Math.sin)),
  COS: (a) => one(a, (n) => turn(n, Math.cos)),
  TAN: (a) => one(a, (n) => turn(n, Math.tan)),
  RADIANS: (a) => one(a, (n) => n * Math.PI / 180),
  DEGREES: (a) => one(a, (n) => finite(n * 180 / Math.PI)),
  FACT: (a) => one(a, (n) => (n < 0 || n >= 171 ? NUM_ERR('FACT takes 0 to 170') : choose(Math.trunc(n), Math.trunc(n), false)!)),
  COMBIN: (a) => ways(a, true),
  PERMUT: (a) => ways(a, false),
  SIGN: (a) => one(a, Math.sign),
  SQRT: (a) => one(a, (n) => (n < 0 ? NUM_ERR('a negative number has no square root') : Math.sqrt(n))),
  POWER: (a) => { const b = num(a[0]); const e = num(a[1] ?? null); return isErr(b) ? b : isErr(e) ? e : power(b, e) },
  // the sign is the divisor's: MOD(-3, 2) is 1. Over a time and 1 it is the time of day.
  MOD: (a) => {
    const x = num(a[0]); const y = num(a[1] ?? null)
    if (isErr(x)) return x; if (isErr(y)) return y
    if (y === 0) return ERR.div0()
    const m = settled(x - y * Math.floor(x / y), x, y)
    return y === 1 && typeof a[0] === 'string' && numberIn(a[0]) !== null ? asKind(m, 'time') : m
  },
  EXP: (a) => one(a, (n) => finite(Math.exp(n))),
  LN: (a) => one(a, (n) => (n <= 0 ? NUM_ERR('only a number above 0 has a logarithm') : Math.log(n))),
  LOG10: (a) => one(a, (n) => (n <= 0 ? NUM_ERR('only a number above 0 has a logarithm') : Math.log10(n))),
  CONCAT: (a) => a.map(str).join(''),
  CONCATENATE: (a) => a.map(str).join(''),
  LEN: (a) => str(a[0]).length,
  LEFT: (a) => { const n = a[1] === undefined ? 1 : num(a[1]); return isErr(n) ? n : n < 0 ? ERR.value('a negative number of characters is not a length') : str(a[0]).slice(0, Math.trunc(n)) },
  RIGHT: (a) => { const n = a[1] === undefined ? 1 : num(a[1]), t = str(a[0]); return isErr(n) ? n : n < 0 ? ERR.value('a negative number of characters is not a length') : t.slice(Math.max(0, t.length - Math.trunc(n))) },
  MID: (a) => { const s = num(a[1] ?? null); const l = num(a[2] ?? null); return isErr(s) ? s : isErr(l) ? l : s < 1 || l < 0 ? ERR.value('MID counts characters from 1, and a length is not negative') : str(a[0]).slice(Math.trunc(s) - 1, Math.trunc(s) - 1 + Math.trunc(l)) },
  EXACT: (a) => str(a[0]) === str(a[1]),
  /** The text, or an empty one for anything else; N is the number, or 0. */
  T: (a) => (typeof a[0] === 'string' && numberIn(a[0]) === null ? a[0] : ''),
  N: (a) => (typeof a[0] === 'boolean' ? Number(a[0]) : numberIn(a[0]) ?? 0),
  CHAR: (a) => one(a, (n) => (n < 1 || n >= 256 ? ERR.value('CHAR takes 1 to 255; UNICHAR has every character') : charOf(Math.trunc(n)))),
  CODE: (a) => { const t = str(a[0]); return t === '' ? ERR.value('CODE needs a character') : codeOf(t[0]) },
  // (the first 32 only: a non-breaking space from a web page stays, as in Excel)
  CLEAN: (a) => [...str(a[0])].filter((c) => c >= ' ').join(''),
  FIXED: (a) => {
    const n = num(a[0]), d = a[1] === undefined ? 2 : num(a[1]), bare = a[2] === undefined ? false : cond(a[2])
    if (isErr(n)) return n; if (isErr(d)) return d; if (isErr(bare)) return bare
    const dp = Math.trunc(d)
    if (dp > 127) return ERR.value('FIXED writes at most 127 decimals')
    const zeros = Math.min(dp, 20), text = codedText(roundAt(n, dp, 'half'), `${bare ? '0' : '#,##0'}${dp > 0 ? `.${'0'.repeat(zeros)}` : ''}`)
    return text !== null ? text + '0'.repeat(Math.max(0, dp - zeros)) : ERR.value('that number cannot be written this way')
  },
  /** The address of a cell as text: `ADDRESS(2, 3)` is $C$2. */
  ADDRESS: (a) => {
    const [r, c, k] = [a[0], a[1], a[2] ?? 1].map((x) => num(x ?? null)), a1 = a[3] === undefined ? true : cond(a[3])
    if (isErr(r)) return r; if (isErr(c)) return c; if (isErr(k)) return k; if (isErr(a1)) return a1
    const row = Math.trunc(r), col = Math.trunc(c), kind = Math.trunc(k)
    if (row < 1 || row > 1_048_576 || col < 1 || col > 16_384) return ERR.value('a sheet has rows 1 to 1048576 and columns 1 to 16384')
    if (kind < 1 || kind > 4) return ERR.value("ADDRESS's abs_num is 1, 2, 3 or 4")
    const pinRow = kind < 3, pinCol = kind % 2 === 1
    const cell = a1 ? `${pinCol ? '$' : ''}${colToLetters(col - 1)}${pinRow ? '$' : ''}${row}` : `R${pinRow ? row : `[${row}]`}C${pinCol ? col : `[${col}]`}`
    return a[4] === undefined ? cell : `${/^(?:|(?![A-Z]{1,3}\d+$|R\d*(?:C\d*)?$|C\d*$)[\p{L}_][\p{L}\p{N}_.]*)$/iu.test(str(a[4])) ? str(a[4]) : `'${str(a[4]).replace(/'/g, "''")}'`}!${cell}`
  },
  LOWER: (a) => str(a[0]).toLowerCase(),
  UPPER: (a) => str(a[0]).toUpperCase(),
  // spaces only: a line break or a non-breaking space from a web page stays, as in Excel
  TRIM: (a) => str(a[0]).replace(/^ +| +$/g, '').replace(/ +/g, ' '),
  SUBSTITUTE: (a) => {
    const t = str(a[0]), was = str(a[1]), to = str(a[2])
    if (was === '') return t
    if (a[3] === undefined) return t.split(was).join(to)
    const k = num(a[3])
    if (isErr(k)) return k
    if (k < 1) return ERR.value('SUBSTITUTE counts occurrences from 1')
    let at = -was.length
    for (let i = 0; i < Math.trunc(k); i++) { at = t.indexOf(was, at + was.length); if (at < 0) return t }
    return t.slice(0, at) + to + t.slice(at + was.length)
  },
  FIND: (a) => {
    const from = a[2] === undefined ? 1 : num(a[2]), t = str(a[1])
    if (isErr(from)) return from
    if (from < 1 || from > t.length + 1) return ERR.value(`FIND starts at character 1, and "${t}" has ${t.length}`)
    const i = t.indexOf(str(a[0]), Math.trunc(from) - 1)
    return i < 0 ? ERR.value(`"${str(a[0])}" is not in "${t}"`) : i + 1
  },
  YEAR: (a) => { const d = asDate(a[0]); return d ? partsOf(d).y : notDate(a[0]) },
  MONTH: (a) => { const d = asDate(a[0]); return d ? partsOf(d).mo : notDate(a[0]) },
  DAY: (a) => { const d = asDate(a[0]); return d ? partsOf(d).d : notDate(a[0]) },
}

/**
 * Volatiles. TODAY() is by far the most common one on earth, and banning it —
 * which two of the three design proposals did — sends people to hard-coding a
 * date, which is strictly worse. It is FROZEN at commit instead: the value is
 * stamped into the document so the file shows the same number to everybody who
 * opens it, and re-running is an explicit act.
 */
export const VOLATILE = new Set(['TODAY', 'NOW', 'RAND', 'RANDBETWEEN'])
/** They answer with a reference that is known only when they are worked out (`EvalCtx.refer`). */
const POINTERS = ['INDIRECT', 'OFFSET']
/** Thrown out of an evaluation that needs cells which are not worked out yet: they first, then this one again. */
export class Wait { on: string[]; constructor(on: string[]) { this.on = on } }

/** Dispatched by name in `callFn`: two per-row dates and one unbroadcast holiday list. */
const WORKDAYS = ['NETWORKDAYS', 'WORKDAY', 'NETWORKDAYS.INTL', 'WORKDAY.INTL']

/** Dispatched by name in `callFn`: they read where a reference IS (`position`). */
const POSITIONAL = ['ROW', 'COLUMN', 'ROWS', 'COLUMNS', 'SHEET', 'ISREF', 'ISFORMULA']

export interface EvalCtx {
  /** column name (or id) → its values */
  cols: Map<string, Vec>
  n: number
  /** frozen at commit; a document opened in 2030 shows the number it was saved with */
  now?: string
  /**
   * OPTIONAL. Set by a CELL formula's caller to receive what an outermost
   * `SPARKLINE(...)` should draw (sparkline.ts). The value stays blank; this
   * is the side channel the picture travels on.
   */
  spark?: { root?: unknown; spec?: SparkSpec }
  /**
   * OPTIONAL. True for a CELL formula (cellformula.ts), where a value can be a
   * RECTANGLE: an array constant of more than one value is one, and two
   * rectangles of different shapes pair by Excel's broadcasting. Absent in a
   * COLUMN expression, where a vector is one value per row — there, a
   * multi-value constant is #VALUE! rather than a row-by-row zip that Excel
   * would never produce. See ARRAY_CONST_NOTE.
   */
  grid?: boolean
  /**
   * A CELL formula is being evaluated (cellformula.ts), so a vector here is a
   * RANGE or an array — not a column of rows. The one place that changes an
   * answer is CONCAT: over a range it joins every cell (`CONCAT(B1:B3)` is
   * "abc", Excel's answer), while in a column expression `CONCAT(First, Last)`
   * stays per row.
   */
  array?: boolean
  /** A QUERY's comparison (steps.ts): a quoted number is the number, 1 is TRUE, and an
   *  empty text is a blank. SQL's reading, which Excel's is not. */
  loose?: boolean
  /** OPTIONAL. The place of a sheet among the tabs, from 1: of the one named, or of the one the formula is on. */
  sheetNo?: (name?: string) => number | undefined
  /** OPTIONAL. The next number of RAND in this cell. */
  rand?: () => number
  /** OPTIONAL. The cells that an address written as text means now; `only`: its place alone is asked for, and nothing is read. */
  refer?: (text: string, only: boolean) => Vec | FormulaError
  /** Where a reference is, is all that is asked: ROW(INDIRECT("1:10")) reads none of them. */
  only?: boolean
  /** The cell being computed (0-based), for ROW() and COLUMN() with no argument. */
  at?: { row: number; col: number }
  /**
   * Names LET and LAMBDA have bound, lower-cased, innermost last written. Read
   * BEFORE `cols`, so `LET(x, 2, x)` is 2 even on a sheet with a column `x` —
   * Excel's rule that a LET name shadows everything outside it.
   */
  scope?: ReadonlyMap<string, Cell | Vec | Lambda>
  /** How many LAMBDA calls deep this evaluation is — see `LAMBDA_DEPTH`. */
  depth?: number
  /**
   * LINK MODE: HYPERLINK returns its link_location instead of its label, so
   * the same formula evaluated twice says what a cell SHOWS and where it GOES.
   * Only cellformula.ts sets it, and only for a formula that names HYPERLINK.
   */
  link?: boolean
}

/**
 * A LAMBDA, as a value that can be handed to MAP or bound by LET — never a
 * CELL value. A lambda that reaches a cell uncalled is `#CALC!`, Excel's answer,
 * so it is kept out of `Cell` entirely: only the places that take a function
 * (`lambdaOf`) can ever hold one.
 *
 * `builtin` is Excel's eta form, `BYROW(A1:C3, SUM)`: a function NAME where a
 * LAMBDA would go, meaning "call this with the value".
 */
export class Lambda {
  params: string[]
  body: Node | null
  ctx: EvalCtx
  builtin?: string
  constructor(params: string[], body: Node | null, ctx: EvalCtx, builtin?: string) {
    this.params = params; this.body = body; this.ctx = ctx; this.builtin = builtin
  }
}

function evalNode(node: Node, ctx: EvalCtx): Cell | Vec {
  switch (node.k) {
    case 'lit': return node.v
    case 'arr': return arrayValue(node, ctx)
    case 'ref': {
      const own = ctx.scope?.get(node.name.toLowerCase())
      if (own !== undefined) return own instanceof Lambda ? uncalled() : own
      const v = ctx.cols.get(node.name) ?? ctx.cols.get(node.name.toLowerCase())
      return v ?? ERR.name(node.name)
    }
    // `undefined` IS the missing argument — see the node's own note.
    case 'missing': return undefined as unknown as Cell
    case 'val': return node.v
    case 'invoke': {
      const f = lambdaOf(node.fn, ctx)
      if (isErr(f)) return f
      return invoke(f, node.args.map((a) => evalNode(a, ctx)), ctx)
    }
    case 'neg': {
      const e = evalNode(node.e, ctx)
      const minus = (x: Cell): Cell => { const n = num(x); return isErr(n) ? n : -n }
      return ctx.grid && isVec(e) && writtenSize(e) !== '1x1' ? elementwise([e], ([x]) => minus(x)) : map1(e, minus)
    }
    case 'bin': {
      // (a sum of thousands is that deep on the left: down it by steps, not by calls)
      const chain: Array<Node & { k: 'bin' }> = []
      let first: Node = node
      while (first.k === 'bin') { chain.push(first); first = first.l }
      let l = evalNode(first, ctx)
      for (let i = chain.length - 1; i >= 0; i--) {
        const op = chain[i].op, r = evalNode(chain[i].r, ctx)
        l = !ctx.loose ? (ctx.grid ? binopGrid(op, l, r) : binop(op, l, r)) : LOOSE_OPS.has(op) ? carryLoose(op, l, r)
          : op !== '&' ? binop(op, map1(l, unempty), map1(r, unempty)) : ctx.grid ? binopGrid(op, l, r) : binop(op, l, r)
      }
      return l
    }
    case 'call': return callFn(node, ctx)
  }
}

const isVec = (v: Cell | Vec | undefined): v is Vec => Array.isArray(v)

/**
 * ARRAY_CONST_NOTE. What `{…}` evaluates to.
 *
 * `{2}` is the SCALAR 2. Excel pairs a 1×1 array with anything as a scalar
 * (`=A1:A3*{2}` is {2;4;6}), and before array constants were parsed the braces
 * were skipped, so a stored `x*{2}` has always meant `x*2` — it must not
 * change value.
 *
 * More than one value is a rectangle, which only a CELL formula has room for
 * (`ctx.grid`). In a column expression each row is one value, and Excel's
 * answer to `[@x]+{10,20}` in a table is a spill per row, which a column
 * cannot hold — so it is #VALUE! with a reason, never a zip that pads with 0.
 */
function arrayValue(node: Node & { k: 'arr' }, ctx: EvalCtx): Cell | Vec {
  if (node.v.length === 1) return node.v[0]
  if (!ctx.grid) {
    return ERR.value('an array constant with more than one value works only in a cell formula; a column holds one value per row')
  }
  const out = node.v.slice()
  if (node.cols > 1) (out as Vec & Shaped).__cols = node.cols
  return out
}

/**
 * An operator between two RECTANGLES, in a cell formula — Excel's broadcasting.
 *
 * Same shape: element by element (identical to `binop`). Different shapes: the
 * result is max(rows) × max(cols); a side that is one row (or one column) wide
 * repeats along that axis, and a position past the end of a side that is
 * neither is #N/A. So `={1,2}+{1;2}` is {2,3;3,4} and `=A1:A3+{10,20}` is 3×2
 * — Excel's answers. A scalar on either side goes straight to `binop`.
 */
function binopGrid(op: string, l: Cell | Vec, r: Cell | Vec): Cell | Vec {
  if (!isVec(l) && !isVec(r)) return binop(op, l, r)
  // (two single cells, by far the commonest)
  if ((!isVec(l) || l.length === 1) && (!isVec(r) || r.length === 1) && [l, r].every((v) => !isVec(v) || writtenSize(v) === '1x1')) return binop(op, l, r)
  return elementwise([l, r], ([x, y]) => binop(op, x, y) as Cell)
}
const at = (v: Cell | Vec, i: number): Cell => (isVec(v) ? v[i] ?? null : v)

/**
 * Give a result the SHAPE of the range that produced it.
 *
 * A bound range carries its width (`Shaped.__cols`, set by cellformula.ts's
 * `bindRefs`) because VLOOKUP and INDEX have to tell a 2-column table from a
 * 20-row one. Every operator here then threw that width away: `A1:C3 * 2` came
 * out as a flat nine-element array with no idea it was three wide.
 *
 * That was survivable while the only consumer was a lookup reading a range
 * DIRECTLY, and is not now that a result can SPILL — the shape is the footprint
 * it spills into, and losing it turns a 3×3 block into a 9×1 column down the
 * sheet, which is a wrong answer that looks like a right one in the first cell.
 *
 * Only carried when the operand SURVIVED the operation at full length. A
 * broadcast that changed the length changed the shape, and guessing the new one
 * from the old width is exactly the kind of nearly-right that this file's
 * header refuses.
 */
function carryShape(out: Vec, ...from: Array<Cell | Vec>): Vec {
  let cols = 0
  let widest = -1
  for (const a of from) {
    if (!isVec(a) || a.length !== out.length) continue
    const c = (a as Vec & Shaped).__cols
    if (typeof c === 'number' && c > 1 && a.length > widest) { widest = a.length; cols = c }
  }
  // 1 is the default a reader infers from the length alone; storing it would
  // make "no shape" and "one column" two states that mean the same thing.
  if (cols > 1) (out as Vec & Shaped).__cols = cols
  return out
}

function map1(a: Cell | Vec, f: (x: Cell) => Cell): Cell | Vec {
  if (!isVec(a)) return f(a)
  return carryShape(a.map(f), a)
}

function binop(op: string, l: Cell | Vec, r: Cell | Vec): Cell | Vec {
  const n = isVec(l) ? l.length : isVec(r) ? (r as Vec).length : -1
  const one = (x: Cell, y: Cell): Cell => {
    if (isErr(x)) return x
    if (isErr(y)) return y
    if (op === '&') return str(x) + str(y)
    if (op === '=') return compareValues(x, y) === 0
    if (op === '<>') return compareValues(x, y) !== 0
    if (op === '<' || op === '>' || op === '<=' || op === '>=') {
      const c = compareValues(x, y)
      return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0
    }
    if (op === '+' || op === '-') {
      const plain = (v: Cell): number | null => {
        if (readTemporal(v)) return null
        const n = num(v)
        return isErr(n) ? null : n
      }
      const d = temporalArith(op, x, y, plain(x), plain(y))
      if (d) return d.value
    }
    const a = num(x); if (isErr(a)) return a
    const b = num(y); if (isErr(b)) return b
    switch (op) {
      case '+': return finite(settled(a + b, a, b))
      case '-': return finite(settled(a - b, a, b))
      case '*': return finite(a * b)
      case '/': return b === 0 ? ERR.div0() : finite(a / b)
      case '^': return power(a, b)
      default: return ERR.value(`unknown operator ${op}`)
    }
  }
  if (n < 0) return one(l as Cell, r as Cell)
  return carryShape(Array.from({ length: n }, (_, i) => one(at(l, i), at(r, i))), l, r)
}

const unempty = (x: Cell): Cell => (x === '' ? null : x)
const LOOSE_OPS = new Set(['=', '<>', '<', '>', '<=', '>='])
function looseCompare(x: Cell, y: Cell): number | FormulaError {
  const none = (v: Cell): boolean => v == null || v === ''
  if (none(x) && none(y)) return 0
  // TRUE is 'true' and 1; a blank is not FALSE
  if (typeof x === 'boolean' || typeof y === 'boolean') {
    const yes = (v: Cell): Cell => (typeof v !== 'string' ? v : /^true$/i.test(v) ? true : /^false$/i.test(v) ? false : v)
    if (none(x)) return -1
    if (none(y)) return 1
    x = yes(x); y = yes(y)
  }
  if (typeof x === 'string' && typeof y === 'string') {
    const a = numberIn(x), b = numberIn(y)
    return a !== null && b !== null ? a - b : x.toLowerCase() === y.toLowerCase() ? 0 : compareText(x, y)
  }
  const a = num(x === '' ? null : x), b = num(y === '' ? null : y)
  return isErr(a) ? a : isErr(b) ? b : a - b
}
function carryLoose(op: string, l: Cell | Vec, r: Cell | Vec): Cell | Vec {
  const one = (x: Cell, y: Cell): Cell => {
    if (isErr(x)) return x
    if (isErr(y)) return y
    const c = looseCompare(x, y)
    if (op === '=') return c === 0
    if (op === '<>') return c !== 0
    // a word has no place among numbers, and the query says so
    if (isErr(c)) return c
    return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0
  }
  const n = isVec(l) ? l.length : isVec(r) ? r.length : -1
  return n < 0 ? one(l as Cell, r as Cell) : carryShape(Array.from({ length: n }, (_, i) => one(at(l, i), at(r, i))), l, r)
}

// --- SUMIF, COUNTIFS and the rest -------------------------------------------------
//
// What a criterion means is xlrules.ts's (`criterionOf`). Here: which rows meet all of
// them, for one criterion or for a list, and what is then worked out from those rows.

interface Pair { range: Vec; crit: Cell | Vec }

/** The size a range was WRITTEN, which is what has to agree; it is clipped to its cells. */
const writtenSize = (v: Cell | Vec): string => {
  if (!isVec(v)) return '1x1'
  const q = written(v)
  return `${q.rows}x${q.cols}`
}

/**
 * `answer(rows)` for each criterion of a list, or once for a single one.
 *
 * A list is looked up and not walked: a table column `COUNTIF(Region, Region)` over
 * 100,000 rows would otherwise be ten thousand million comparisons.
 */
function conditional(name: string, pairs: Pair[], target: Vec | null, fn: Fold | 'COUNT'): Cell | Vec {
  const size = writtenSize(pairs[0].range)
  if (pairs.some((p) => writtenSize(p.range) !== size) || (target && writtenSize(target) !== size)) {
    return ERR.value(`${name}'s ranges must be the same size`)
  }
  const n = Math.max(target?.length ?? 0, ...pairs.map((p) => p.range.length)), w = written(pairs[0].range)
  // the empty cells past the last filled one: they meet `""` and `"<>x"` like any other
  const beyond = Math.max(0, w.rows * w.cols - n)
  const read = (c: Cell): Criterion | FormulaError => {
    const k = criterionOf(isErr(c) ? c.code : c, (v) => (isErr(v) ? v.code : null))
    return typeof k === 'string' ? ERR.value(`"${k}" can be read as two different days. Write it as 2026-03-04.`) : k
  }
  const made = pairs.map(() => new Map<Cell, Criterion | FormulaError>())
  const critOf = (i: number, v: Cell): Criterion | FormulaError => {
    let k = made[i].get(v)
    if (!k) { k = read(v); made[i].set(v, k) }
    return k
  }
  const dims = pairs.map((p) => (isVec(p.crit) ? shapeOf(p.crit) : { rows: 1, cols: 1 }))
  const rows = Math.max(...dims.map((d) => d.rows)), cols = Math.max(...dims.map((d) => d.cols)), asks = rows * cols
  if (asks > SEQUENCE_MAX) return ERR.spill(`${name} was given more criteria than one formula may place answers for`)
  const answer = (rows: number[], cs: Criterion[]): Cell =>
    target ? ofRows(target, fn as Fold)(rows) : rows.length + (beyond && cs.every((c) => c.test(null)) ? beyond : 0)
  const one = pairs.map((p) => (isVec(p.crit) ? p.crit[0] ?? null : p.crit))
  const all = (vals: Cell[]): Criterion[] | FormulaError => {
    const cs: Criterion[] = []
    for (let i = 0; i < pairs.length; i++) { const c = critOf(i, vals[i]); if (isErr(c)) return c; cs.push(c) }
    return cs
  }
  const walk = (vals: Cell[]): Cell => {
    const cs = all(vals)
    if (isErr(cs)) return cs
    const met: number[] = []
    for (let i = 0; i < n; i++) if (cs.every((c, q) => c.test(pairs[q].range[i] ?? null))) met.push(i)
    return answer(met, cs)
  }
  if (asks === 1) return walk(one)
  let work = 0
  const once = asks <= 8 ? walk : many()
  lifted.n++
  const out: Vec = new Array(asks)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let off = false
    const vals = pairs.map((p, i) => {
      if (!isVec(p.crit)) return p.crit
      const y = dims[i].rows === 1 ? 0 : r, x = dims[i].cols === 1 ? 0 : c
      if (y >= dims[i].rows || x >= dims[i].cols) { off = true; return null }
      return p.crit[y * dims[i].cols + x] ?? null
    })
    out[r * cols + c] = off ? ERR.na() : once(vals)
    // (all of it: half a column of answers could pass for the whole)
    if (work > WORK_MAX) return ERR.value(`${name} would compare every row with every other, which is too much for this many rows`)
  }
  return shaped(out, cols)

  /**
   * For a long list of criteria. The rows are put in groups by what must be equal, and each
   * group in order by the one criterion left, with what its first and its last so many rows
   * come to: then `COUNTIFS(Shop, Shop, Sales, ">"&Sales)` is a lookup for each row.
   */
  function many(): (vals: Cell[]) => Cell {
    const lists: number[] = [], fixed: Array<[number, Criterion]> = []
    let refused: FormulaError | null = null
    pairs.forEach((p, i) => {
      if (isVec(p.crit)) { lists.push(i); return }
      const c = critOf(i, p.crit)
      if (isErr(c)) refused ??= c
      else fixed.push([i, c])
    })
    if (refused) return () => refused
    const base: number[] = []
    for (let i = 0; i < n; i++) if (fixed.every(([q, c]) => c.test(pairs[q].range[i] ?? null))) base.push(i)
    const keyMemo = new Map<number, string[]>(), numMemo = new Map<number, Float64Array>()
    const keysOf = (i: number): string[] => {
      let k = keyMemo.get(i)
      if (!k) { const g = pairs[i].range; k = Array.from({ length: n }, (_, r) => { const v = g[r] ?? null; return isErr(v) ? 'x' : criterionKey(v) }); keyMemo.set(i, k) }
      return k
    }
    const numsOf = (i: number): Float64Array => {
      let k = numMemo.get(i)
      if (!k) { const g = pairs[i].range; k = Float64Array.from({ length: n }, (_, r) => { const v = numberIn(g[r]); return v === null ? NaN : digits15(v) }); numMemo.set(i, k) }
      return k
    }
    const grouped = new Map<string, Map<string, number[]>>()
    const groupOf = (keyed: number[], cs: Criterion[]): number[] => {
      if (!keyed.length) return base
      const by = keyed.join()
      let m = grouped.get(by)
      if (!m) {
        m = new Map()
        const ks = keyed.map(keysOf)
        for (const r of base) { const k = ks.map((x) => x[r]).join('\u001f'), at = m.get(k); if (at) at.push(r); else m.set(k, [r]) }
        grouped.set(by, m)
      }
      return m.get(keyed.map((i) => cs[i].key).join('\u001f')) ?? []
    }
    // what may be added up from both ends: plain numbers (of dates, the answer is a date)
    const simple = !target || (fn === 'SUM' ? !target.some(isErr) : target.every((v) => typeof v === 'number' || (!isErr(v) && numberIn(v) === null)))
    const join = (a: number, b: number): number => (fn === 'MIN' ? Math.min(a, b) : fn === 'MAX' ? Math.max(a, b) : a + b)
    const none = fn === 'MIN' ? Infinity : fn === 'MAX' ? -Infinity : 0
    interface Line { v: number[]; spans: Map<string, [number, number]>; size: number; up: number[]; down: number[]; upN: number[]; downN: number[] }
    const lines = new Map<string, Line>()
    const lineOf = (id: string, i: number, rows: number[], order: boolean): Line => {
      let l = lines.get(id)
      if (l) return l
      l = { v: [], spans: new Map(), size: 0, up: [none], down: [], upN: [0], downN: [] }
      let at = rows
      if (order) {
        const x = numsOf(i)
        at = rows.filter((r) => x[r] === x[r]).sort((p, q) => x[p] - x[q])
        l.v = at.map((r) => x[r])
      } else {
        const x = keysOf(i), m = new Map<string, number[]>()
        for (const r of rows) { const a = m.get(x[r]); if (a) a.push(r); else m.set(x[r], [r]) }
        at = []
        for (const [k, a] of m) { l.spans.set(k, [at.length, at.length + a.length]); for (const r of a) at.push(r) }
      }
      l.size = at.length
      if (target) {
        const t = at.map((r) => numberIn(target[r]))
        l.down = new Array(at.length + 1); l.downN = new Array(at.length + 1)
        l.down[at.length] = none; l.downN[at.length] = 0
        t.forEach((v, k) => { l!.up.push(v === null ? l!.up[k] : join(l!.up[k], v)); l!.upN.push(l!.upN[k] + (v === null ? 0 : 1)) })
        for (let k = at.length - 1; k >= 0; k--) { const v = t[k]; l.down[k] = v === null ? l.down[k + 1] : join(v, l.down[k + 1]); l.downN[k] = l.downN[k + 1] + (v === null ? 0 : 1) }
      }
      lines.set(id, l)
      return l
    }
    /** what the first `a` rows and those from `b` on come to */
    const ends = (l: Line, a: number, b: number, cs: Criterion[]): Cell => {
      if (!target) return a + l.size - b + (beyond && cs.every((c) => c.test(null)) ? beyond : 0)
      const v = join(l.up[a], l.down[b]), k = l.upN[a] + l.downN[b]
      return fn === 'SUM' ? v : fn === 'AVERAGE' ? (k ? v / k : ERR.div0()) : k ? v : 0
    }
    const testOf = (c: Criterion, i: number): { at: (r: number) => boolean; cost: number } => {
      if (c.than) {
        const x = numsOf(i), y = digits15(c.than.n), op = c.than.op
        return { cost: 1, at: op === '<' ? (r) => x[r] < y : op === '<=' ? (r) => x[r] <= y : op === '>' ? (r) => x[r] > y : (r) => x[r] >= y }
      }
      if (c.but !== undefined) { const x = keysOf(i), y = c.but; return { cost: 2, at: (r) => x[r] !== y } }
      return { cost: 40, at: (r) => c.test(pairs[i].range[r] ?? null) }
    }
    const same = new Map<string, Cell>()
    return (vals) => {
      const cs = all(vals)
      if (isErr(cs)) return cs
      const memo = lists.map((i) => cs[i].key ?? `?${typeof vals[i]}${String(vals[i])}`).join('\u001f')
      const had = same.get(memo)
      if (had !== undefined) return had
      const keyed = lists.filter((i) => cs[i].key !== undefined), rest = lists.filter((i) => cs[i].key === undefined)
      const rows = groupOf(keyed, cs)
      const c = rest.length === 1 ? cs[rest[0]] : null
      let v: Cell
      if (!rest.length) v = answer(rows, cs)
      else if (c && simple && rows.length > 16 && (c.than || c.but !== undefined)) {
        const l = lineOf(`${c.than ? '<' : '!'}${rest[0]}|${keyed.join()}|${keyed.map((i) => cs[i].key).join('\u001f')}`, rest[0], rows, !!c.than)
        if (c.than) {
          const x = digits15(c.than.n), op = c.than.op, k = below(l.v, x, op === '<=' || op === '>')
          v = op[0] === '<' ? ends(l, k, l.size, cs) : ends(l, 0, k, cs)
        } else { const [a, b] = l.spans.get(c.but!) ?? [l.size, l.size]; v = ends(l, a, b, cs) }
      } else {
        const tests = rest.map((i) => testOf(cs[i], i)).sort((a, b) => a.cost - b.cost), met: number[] = []
        for (const r of rows) if (tests.every((x) => x.at(r))) met.push(r)
        work += rows.length * tests[0].cost + met.length * 5
        v = answer(met, cs)
      }
      same.set(memo, v)
      return v
    }
  }
}
type Fold = 'SUM' | 'AVERAGE' | 'MIN' | 'MAX'
/** Comparisons one formula may make: a few seconds of them. */
const WORK_MAX = 200_000_000

/** SUM, AVERAGE, MIN or MAX of the rows that met the criteria. */
function ofRows(target: Vec, fn: Fold): (rows: number[]) => Cell {
  return (rows) => {
    const v: Vec = []
    for (const i of rows) { const x = target[i] ?? null; if (isErr(x)) return x; v.push(x) }
    return AGG[fn](v)
  }
}

// --- lookups ----------------------------------------------------------------
//
// LOOKUP_NOTE. dash is COLUMN-shaped: a reference resolves to a vector, and a
// range binds to one flat vector of the cells it covers. Excel's VLOOKUP takes
// a 2-D table and a column NUMBER, which only means something if the shape is
// known — so a range carries its width, and VLOOKUP reads it. Where the shape
// is unknown (a bare column), a `col` of 1 is the column itself and anything
// higher is #REF!, which is what Excel says when you index past the table.
//
// XLOOKUP is the one to reach for and the one that fits dash without
// contortion: two vectors, no index arithmetic, and no silent breakage when a
// column is inserted in the middle of the table — the failure VLOOKUP is
// famous for. VLOOKUP exists because people's existing formulas use it.

/**
 * What a bound range knows about ITSELF, beyond its values.
 *
 * `__cols` is the shape VLOOKUP and INDEX read. The other two are the two
 * things a COLUMN expression structurally does not have and a CELL formula
 * does, and they are carried on the vector rather than in `EvalCtx` for one
 * reason: they are facts about ONE argument. `SUBTOTAL(109, A1:A9)` asks which
 * rows of THAT range the view is hiding, and a context-level answer would have
 * to be re-derived per argument anyway.
 *
 * Both are set by whoever binds the range — see `markHidden` / `markOrigin` and
 * the note above them. Absent means "not known", and every function that reads
 * them says what it does with that, in the open, rather than guessing.
 */
export interface Shaped {
  __rows?: number
  __cols?: number
  /**
   * Which of these values the VIEW is hiding, one flag per element, row-major.
   *
   * A dataset's filter is view state (grid.ts), never document state, so this is
   * the only way the view can reach an expression at all. A spreadsheet's is in
   * the document (sheetfilter.ts) and comes the same way. Absent = nothing is
   * hidden, which is the truth on an unfiltered sheet and the whole of what a
   * column expression can ever say.
   */
  __hidden?: boolean[]
  /** What an array worked out from a range covered, when only its filled part was worked
   *  out; every cell past that is `__tail` (see `elementwise`). */
  __full?: { rows: number; cols: number }
  __tail?: Cell
  /** Which are in a row folded away or hidden by hand: SUBTOTAL(9, …) counts those and
   *  SUBTOTAL(109, …) does not. */
  __folded?: boolean[]
  /** Which are themselves SUBTOTALs, which a total over them must not count again. */
  __subtotal?: boolean[]
  /**
   * Where a bound reference was WRITTEN (0-based head) and how many rows and
   * columns it covers as written — before any clipping to the cells a sheet
   * holds. Set by cellformula.ts; read by ROW, COLUMN, ROWS and COLUMNS, which
   * ask about the address and never about the cells.
   */
  __at?: { row: number; col: number; rows: number; cols: number }
  /** The sheet a bound reference names, when it names one. SHEET asks. */
  __sheet?: string
  /** Which cells hold a formula; bound only for a formula that asks (ISFORMULA). */
  __formula?: boolean[]
}

/**
 * Mark which elements the current view hides. `mask` is 1:1 with `v`.
 *
 * EXPORTED RATHER THAN ASSIGNED IN PLACE. `cellformula.ts` binds every
 * reference and is the only module that can know which rows the view is
 * hiding — and it is not this file, so the shape of what it stamps has to be
 * stated somewhere both agree on. `(vec as Vec & Shaped).__hidden = …` written
 * in another module is a private field assigned from outside, which survives
 * exactly until one of the two is renamed. This is the contract.
 */
export const markHidden = (v: Vec, mask: boolean[]): Vec => {
  ;(v as Vec & Shaped).__hidden = mask
  return v
}

/** What a SUBTOTAL or AGGREGATE totals of a range. */
const totalled = (v: Cell | Vec, filtered: boolean, folded: boolean, nested: boolean): Vec => {
  if (!isVec(v)) return [v]
  const { __hidden: h, __folded: f, __subtotal: n } = v as Vec & Shaped
  return h || f || n ? v.filter((_, i) => !(filtered && h?.[i]) && !(folded && f?.[i]) && !(nested && n?.[i])) : v
}
const shapeOf = (v: Vec): { rows: number; cols: number } => {
  const s = v as Vec & Shaped
  const cols = typeof s.__cols === 'number' && s.__cols > 0 ? s.__cols : 1
  return { rows: Math.ceil(v.length / cols), cols }
}

/**
 * The shape of a result, for whoever has to place it on a grid.
 *
 * The same reading `cellAt` uses, exported so that spill geometry and lookup
 * geometry cannot drift into two answers to one question.
 */
export const vecShape = (v: Vec): { rows: number; cols: number } => shapeOf(v)

/** The size of a range as WRITTEN: `A1:A10` is ten rows though the sheet fills three. */
const written = (v: Vec): { rows: number; cols: number } => {
  const s = v as Vec & Shaped, q = shapeOf(v)
  const w = s.__at ?? s.__full
  return w ? { rows: Math.max(w.rows, v.length ? q.rows : 0), cols: Math.max(w.cols, v.length ? q.cols : 0) } : q
}
const tailOf = (v: Vec): Cell => (v as Vec & Shaped).__tail ?? null
/** More than this and only the filled part of a range is worked out, with one cell for all
 *  the empty ones after it: `A:A="x"` is a million of them. */
const PAD_MAX = 100_000

/** `v` as a full rectangle of `rows` × `cols`, blanks (or its tail) where nothing is held. */
function padTo(v: Vec, rows: number, cols: number): Vec {
  const q = shapeOf(v), held = v.length ? q.rows : 0
  if (held === rows && q.cols === cols) return v
  const t = tailOf(v), out: Vec = new Array(rows * cols)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = r < held && c < q.cols ? v[r * q.cols + c] ?? null : t
  return shaped(out, cols)
}
/** An array with its empty end put back, for whatever has to see those cells. A plain range
 *  is left as it is: to a total, a blank past the last filled cell is nothing. */
const whole = (v: Cell | Vec): Cell | Vec => (isVec(v) && (v as Vec & Shaped).__full ? toEnd(v) : v)
/** The same for a range too, where its blanks are part of the answer. */
const toEnd = (v: Cell | Vec): Cell | Vec => {
  if (!isVec(v)) return v
  const w = written(v)
  if (!(v as Vec & Shaped).__full && w.rows * w.cols > PAD_MAX) return v
  return padTo(v, w.rows, w.cols)
}

const TO_END = new Set(['TRANSPOSE', 'SORT', 'SORTBY', 'UNIQUE', 'CORREL', 'SLOPE', 'INTERCEPT', 'RSQ', 'STEYX', 'FORECAST', 'FORECAST.LINEAR'])

/** FILTER's list and its conditions, as far as either is filled: `FILTER(A:A, B:B>9)`. The
 *  empty end is left off when its condition is not met, and put on when it is. */
function evenly(a: Array<Cell | Vec>): Array<Cell | Vec> {
  const [v, inc, ...rest] = a
  if (!isVec(v) || !isVec(inc)) return a.map(whole)
  const p = written(v), q = written(inc)
  if (p.rows !== q.rows || q.cols !== 1 || p.rows === 1) return a.map(whole)
  const t = tailOf(inc), rows = t === null || t === false || t === 0 ? Math.max(1, v.length ? shapeOf(v).rows : 0, inc.length) : p.rows
  return [padTo(v, rows, p.cols), padTo(inc, rows, 1), ...rest.map(whole)]
}

/**
 * How often a range was taken cell by cell where one value belongs. Excel does that only in
 * an array formula, so a cell that did it has to be written as one (`CellResult.array`).
 */
export const lifted = { n: 0 }

/**
 * A function of single values, over arrays of any shapes: Excel's way. One row or one
 * column is repeated, and past the end of anything longer is #N/A. Ranges count at the size
 * they are written, so `A1:A10=""` is ten answers when three cells are filled.
 */
function elementwise(args: Array<Cell | Vec>, f: (a: Cell[]) => Cell): Cell | Vec {
  const dims = args.map((a) => (isVec(a) ? written(a) : null))
  const rows = Math.max(1, ...dims.map((d) => d?.rows ?? 1)), cols = Math.max(1, ...dims.map((d) => d?.cols ?? 1))
  if (rows * cols > 1) lifted.n++
  if (cols > 16_384 || (rows * cols > SEQUENCE_MAX && rows < 1_048_576)) return ERR.spill('that is more cells than one formula may place')
  // the rows anything is held in, when the rest is one long blank
  let held = rows
  if (rows * cols > PAD_MAX && args.every((a, i) => !isVec(a) || dims[i]!.rows === rows || dims[i]!.rows === 1)) {
    held = Math.max(1, ...args.map((a, i) => (isVec(a) && dims[i]!.rows === rows ? (a.length ? shapeOf(a).rows : 0) : 1)))
  }
  const vs = args.map((a, i) => (isVec(a) ? padTo(a, dims[i]!.rows === 1 ? 1 : Math.min(dims[i]!.rows, held), dims[i]!.cols) : a))
  const calc = (n: number, from: Array<Cell | Vec>): Vec => {
    const out: Vec = new Array(n * cols)
    for (let r = 0; r < n; r++) for (let c = 0; c < cols; c++) {
      let off = false
      const one = from.map((a, i) => {
        if (!isVec(a)) return a
        const d = dims[i]!, y = d.rows === 1 ? 0 : r, x = d.cols === 1 ? 0 : c
        if (y >= d.rows || x >= d.cols) { off = true; return null }
        return a[y * d.cols + x] ?? null
      })
      out[r * cols + c] = off ? ERR.na() : f(one)
    }
    return shaped(out, cols)
  }
  const out = calc(held, vs)
  if (held === rows) return out
  // one row of the empty part stands for all of it, where every column of it agrees
  const end = calc(1, args.map((a, i) => (isVec(a) ? (dims[i]!.rows === 1 ? a : Array(dims[i]!.cols).fill(tailOf(a))) : a)))
  if (end.every((x) => x === end[0])) {
    ;(out as Vec & Shaped).__full = { rows, cols }
    if (end[0] !== null) (out as Vec & Shaped).__tail = end[0]
    return out
  }
  if (rows * cols > SEQUENCE_MAX) return ERR.spill('that is more cells than one formula may place')
  return calc(rows, args.map((a, i) => (isVec(a) ? padTo(a, dims[i]!.rows, dims[i]!.cols) : a)))
}

/** Row-major cell at (r, c) of a shaped range. */
const cellAt = (v: Vec, r: number, c: number): Cell => {
  const { cols } = shapeOf(v)
  return v[r * cols + c] ?? null
}

/**
 * MATCH's search, which VLOOKUP, HLOOKUP and LOOKUP share. `mode` 0 is the first cell that
 * is the value (a text may use `*`, `?`, `~`), 1 the largest that is not above it in a list
 * going up, -1 the smallest that is not below it in a list going down. Only values of the
 * same kind are looked at, and blanks and errors never: LOOKUP(2, 1/(A1:A9<>""), B1:B9)
 * depends on that.
 *
 * A LIST THAT DOES NOT GO UP. Excel halves its way through it and answers with whatever it
 * lands on. That is refused here, except where every reading agrees: a value above all of
 * them finds the last (`MATCH(9E307, A:A)`).
 */
function matchAt(hay: Vec, needle: Cell, mode: number): number | FormulaError {
  if (isErr(needle)) return needle
  const want: Cell = needle ?? 0
  if (mode === 0) {
    if (typeof want === 'string' && hasWild(want)) {
      const g = globOf(want)
      const i = hay.findIndex((x) => typeof x === 'string' && x !== '' && globAt(g, x.toLowerCase()) && numberIn(x) === null)
      return i < 0 ? ERR.na() : i
    }
    for (let i = 0; i < hay.length; i++) { const x = hay[i]; if (x != null && !isErr(x) && compareValues(x, want) === 0) return i }
    return ERR.na()
  }
  const kind = sortClass(want)
  const { at, up } = ladder(hay, kind)
  if (mode < 0) {
    let best = -1
    for (const i of at) { if (compareValues(hay[i], want) < 0) break; best = i }
    return best < 0 ? ERR.na() : best
  }
  // the last one not above it; in a list out of order there is only one if none is above
  let lo = 0
  if (up) { let hi = at.length; while (lo < hi) { const m = (lo + hi) >> 1; if (compareValues(hay[at[m]], want) <= 0) lo = m + 1; else hi = m } }
  else lo = at.some((i) => compareValues(hay[i], want) > 0) ? -1 : at.length
  const best = lo > 0 ? at[lo - 1] : -1
  if (lo < 0) return new FormulaError('#N/A', 'the list is not in order, so the nearest value cannot be looked up in it. Sort it, or ask for an exact match (FALSE, or 0 in MATCH)')
  return best < 0 ? ERR.na() : best
}

/** Where the values of one kind are in a list, and whether they go up: looked at once. */
const LADDERS = new WeakMap<Vec, Map<number, { at: number[]; up: boolean }>>()
function ladder(hay: Vec, kind: number): { at: number[]; up: boolean } {
  let all = LADDERS.get(hay)
  if (!all) { all = new Map(); LADDERS.set(hay, all) }
  let had = all.get(kind)
  if (!had) {
    had = { at: [], up: true }
    for (let i = 0; i < hay.length; i++) {
      if (sortClass(hay[i]) !== kind) continue
      if (had.up && had.at.length && compareValues(hay[had.at[had.at.length - 1]], hay[i]) > 0) had.up = false
      had.at.push(i)
    }
    all.set(kind, had)
  }
  return had
}

/** XLOOKUP and XMATCH for a whole column of things to find: each distinct value once. */
function finder(hay: Vec, mode: number, dir: number, many: boolean): (needle: Cell) => number {
  if (many && (mode === 1 || mode === -1)) {
    // the nearest, for many: each kind sorted once, places that tie in the order asked for
    const sorted = new Map<number, number[]>()
    return (x) => {
      const kind = sortClass(x)
      let at = sorted.get(kind)
      if (!at) { at = [...ladder(hay, kind).at].sort((p, q) => compareValues(hay[p], hay[q]) || (dir < 0 ? q - p : p - q)); sorted.set(kind, at) }
      const under = (through: boolean): number => { let lo = 0, hi = at!.length; while (lo < hi) { const m = (lo + hi) >> 1, c = compareValues(hay[at![m]], x); if (through ? c <= 0 : c < 0) lo = m + 1; else hi = m } return lo }
      const lo = under(false)
      if (lo < at.length && compareValues(hay[at[lo]], x) === 0) return at[lo]
      if (mode > 0) return at[lo] ?? -1
      if (!lo) return -1
      let k = lo - 1
      while (k > 0 && compareValues(hay[at[k - 1]], hay[at[k]]) === 0) k--
      return at[k]
    }
  }
  if (mode !== 0 || !many) return (x) => xmatch(hay, x, mode, dir)
  const at = new Map<string, number>()
  for (let i = 0; i < hay.length; i++) { const k = exactKey(hay[i]); if (dir < 0 || !at.has(k)) at.set(k, i) }
  return (x) => at.get(exactKey(x)) ?? -1
}
const exactKey = (v: Cell): string => { const n = numberIn(v); return n !== null ? `n${digits15(n)}` : identity(v) }

const asVec = (v: Cell | Vec): Vec => (Array.isArray(v) ? v : [v])
const choosesInside = (n: Node): boolean => {
  for (; n.k === 'bin'; n = n.l) if (choosesInside(n.r)) return true
  return n.k === 'call' ? BRANCHING.has(n.name) || n.args.some(choosesInside) : n.k === 'neg' && choosesInside(n.e)
}

/** Was optional argument `i` given? An EMPTY one (`SEQUENCE(3,,5)`) was not. */
const given = (a: ReadonlyArray<Cell | Vec | undefined>, i: number): boolean => a.length > i && a[i] !== undefined

// --- arrays as rectangles ------------------------------------------------------
//
// The array-shaping functions (HSTACK … EXPAND, TEXTSPLIT, the LAMBDA helpers)
// think in rows and columns, so they read every argument through ONE view of
// it: `gridOf`. Two facts decide its shape and both are Excel's.
//
//   A SCALAR is a 1×1 array — `HSTACK(1, A1:A3)` is legal, and so is
//   `TAKE(5, 1)`.
//   A RANGE is the rectangle AS WRITTEN. cellformula.ts clips a range to the
//   cells a sheet holds before binding it (a sparse sheet must not allocate
//   `A1:A100000`), and that is right for SUM and wrong here: `TAKE(A1:A10, -1)`
//   is A10 — a blank — in Excel, not the last FILLED cell. `__at` remembers the
//   written size, so the clipped tail is put back as blanks. A whole column
//   (`A:A`) is a million rows as written; past `SEQUENCE_MAX` the clipped
//   shape stands, which is the only answer a sheet can hold anyway.

interface Grid2 { rows: number; cols: number; at(r: number, c: number): Cell }

function gridOf(v: Cell | Vec | undefined, any = false): Grid2 {
  if (!isVec(v as Cell | Vec)) {
    const x = v === undefined ? null : (v as Cell)
    return { rows: 1, cols: 1, at: () => x }
  }
  const vec = v as Vec
  const { rows, cols } = shapeOf(vec)
  const w = (vec as Vec & Shaped).__at
  if (w && (any || w.rows * w.cols <= SEQUENCE_MAX) && (w.rows > rows || w.cols > cols || !vec.length)) {
    const held = vec.length ? rows : 0
    return { rows: w.rows, cols: w.cols, at: (r, c) => (r < held && c < cols ? vec[r * cols + c] ?? null : null) }
  }
  return { rows, cols, at: (r, c) => vec[r * cols + c] ?? null }
}

const emptyArray = (fn: string): FormulaError =>
  new FormulaError('#CALC!', `${fn} came to an empty array — a sheet has no way to show nothing`)

/** A fresh row-major array of `rows × cols`, or `#CALC!` for an empty one (Excel's). */
function fromGrid(rows: number, cols: number, f: (r: number, c: number) => Cell, fn = 'That'): Cell | Vec {
  if (rows <= 0 || cols <= 0) return emptyArray(fn)
  if (rows * cols > SEQUENCE_MAX) return ERR.spill(`${fn} is more cells than one formula may place`)
  const out: Vec = new Array(rows * cols)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = f(r, c)
  return shaped(out, cols)
}

/**
 * A whole-number argument, truncated toward zero as Excel truncates it; `dflt`
 * when it was left out. An ARRAY where one number belongs is `#VALUE!` rather
 * than its first value.
 */
function intArg(v: Cell | Vec | undefined, dflt: number): number | FormulaError {
  if (v === undefined) return dflt
  if (isVec(v)) {
    if (v.length !== 1) return ERR.value('one number was expected here, not an array')
    v = v[0] ?? null
  }
  const n = num(v as Cell)
  return isErr(n) ? n : Math.trunc(n)
}

/** The pad value of WRAPROWS, EXPAND, TEXTSPLIT and friends: given, or `#N/A`. */
const padOf = (v: Cell | Vec | undefined): Cell =>
  (v === undefined ? ERR.na() : isVec(v) ? v[0] ?? null : v)

/**
 * The index lists of CHOOSECOLS/CHOOSEROWS: 1 is the first, -1 the last, and
 * zero or past either end is `#VALUE!`. An argument may itself be an array of
 * indexes (`CHOOSECOLS(A1:D9, {1,3})` written as `SEQUENCE(1,2,1,2)`).
 */
function pickIndexes(args: Array<Cell | Vec>, size: number, fn: string): number[] | FormulaError {
  const out: number[] = []
  for (const a of args) {
    for (const x of asVec(a)) {
      const n = intArg(x === undefined ? null : x, 0)
      if (isErr(n)) return n
      if (n === 0 || Math.abs(n) > size) return ERR.value(`${fn} asked for number ${n} of ${size}`)
      out.push(n > 0 ? n - 1 : size + n)
    }
  }
  if (!out.length) return ERR.value(`${fn} needs at least one number to choose`)
  return out
}

/** Where `delims` occur in `text`, first to last (`dir` 1) or last to first (-1), without overlapping. */
function delimHits(text: string, delims: string[], ci: boolean, dir: 1 | -1): Array<[number, number]> {
  const hay = ci ? text.toLowerCase() : text
  const ds = ci ? delims.map((d) => d.toLowerCase()) : delims
  const out: Array<[number, number]> = []
  if (dir > 0) {
    for (let i = 0; i <= hay.length;) {
      let best: [number, number] | null = null
      for (const d of ds) {
        const p = hay.indexOf(d, i)
        if (p < 0) continue
        if (!best || p < best[0] || (p === best[0] && p + d.length > best[1])) best = [p, p + d.length]
      }
      if (!best) break
      out.push(best)
      i = best[1] > best[0] ? best[1] : best[1] + 1
    }
  } else {
    for (let j = hay.length; j >= 0;) {
      let best: [number, number] | null = null
      for (const d of ds) {
        if (d.length > j) continue
        const p = hay.lastIndexOf(d, j - d.length)
        if (p < 0) continue
        if (!best || p + d.length > best[1] || (p + d.length === best[1] && p < best[0])) best = [p, p + d.length]
      }
      if (!best) break
      out.push(best)
      j = best[1] > best[0] ? best[0] : best[0] - 1
    }
  }
  return out
}

/** The delimiters an argument holds: one text, or an array of them. Blanks are dropped. */
const delimsOf = (v: Cell | Vec | undefined): string[] | FormulaError => {
  if (v === undefined) return []
  const out: string[] = []
  for (const x of asVec(v)) {
    if (isErr(x)) return x
    out.push(str(x))
  }
  return out
}

/** match_mode for the TEXT… functions: 0 matches case, 1 ignores it. */
function caseMode(v: Cell | Vec | undefined, fn: string): boolean | FormulaError {
  const m = intArg(v, 0)
  if (isErr(m)) return m
  if (m !== 0 && m !== 1) return ERR.value(`${fn}'s match_mode is 0 (match case) or 1 (ignore case)`)
  return m === 1
}

/**
 * TEXTBEFORE and TEXTAFTER, over one text. `instance` counts from the start
 * when positive and from the END when negative; `matchEnd` makes the end of
 * the text (or, counting from the end, its start) count as one more delimiter.
 * An EMPTY delimiter matches at once: nothing before it counting from the start,
 * all of it counting from the end — Excel's documented reading.
 */
function textAround(after: boolean, text: string, delims: string[], instance: number, ci: boolean, matchEnd: boolean, notFound: Cell | Vec | undefined): Cell | Vec {
  const fn = after ? 'TEXTAFTER' : 'TEXTBEFORE'
  if (instance === 0) return ERR.value(`${fn}'s instance_num counts from 1 (or from -1 at the end); 0 is neither`)
  if (Math.abs(instance) > text.length && !delims.includes('')) {
    return ERR.value(`${fn} was asked for delimiter number ${instance} in a text of ${text.length} characters`)
  }
  const dir: 1 | -1 = instance > 0 ? 1 : -1
  const hits = delimHits(text, delims, ci, dir)
  if (matchEnd) hits.push(dir > 0 ? [text.length, text.length] : [0, 0])
  const hit = hits[Math.abs(instance) - 1]
  if (!hit) return notFound === undefined ? new FormulaError('#N/A', `${fn} did not find the delimiter`) : notFound
  return after ? text.slice(hit[1]) : text.slice(0, hit[0])
}

/** `str`, but an error stays an error — the TEXT… functions propagate one. */
const textOf = (v: Cell): string | FormulaError => (isErr(v) ? v : str(v))

/** Split one text into pieces at any of `delims`. With none, the text is one piece. */
function splitOn(text: string, delims: string[], ci: boolean): string[] {
  const ds = delims.filter((d) => d !== '')
  if (!ds.length) return [text]
  const out: string[] = []
  let from = 0
  for (const [a, b] of delimHits(text, ds, ci, 1)) { out.push(text.slice(from, a)); from = b }
  out.push(text.slice(from))
  return out
}

function textSplit(text: string, colD: string[], rowD: string[], ignoreEmpty: boolean, ci: boolean, pad: Cell): Cell | Vec {
  let rows = splitOn(text, rowD, ci).map((line) => splitOn(line, colD, ci))
  if (ignoreEmpty) rows = rows.map((r) => r.filter((x) => x !== '')).filter((r) => r.length)
  const width = Math.max(0, ...rows.map((r) => r.length))
  return fromGrid(rows.length, width, (r, c) => (c < rows[r].length ? rows[r][c] : pad), 'TEXTSPLIT')
}

// --- SUBTOTAL, and the totals row Excel writes ------------------------------
//
// EVERY EXCEL TABLE ARRIVES CARRYING ONE. A ListObject's totals row is written
// as `SUBTOTAL(109, …)`, so before this existed every imported table landed
// with a dead total: `#NAME?` where a number had been, or — worse — the cached
// number frozen beside a formula nothing would ever recompute. Measured on
// `pipeline.xlsx`.
//
// ITS DEFINING BEHAVIOUR IS THAT IT IGNORES ROWS A FILTER HAS HIDDEN, which is
// exactly what dash's own footer already does (`grid.ts aggregate` over
// `store.order`). That agreement is not a coincidence and is not dash deviating
// from Excel: docs/dash-sheet-kinds.md works out that dash's dataset IS an
// Excel Table, and a Table's totals row is filter-aware in Excel too. So
// `SUBTOTAL(109, Value)` and the footer's `sum` must be the SAME NUMBER over
// the same rows, and `scripts/test-dash-functions.ts` asserts that against
// `aggregate` itself rather than against a total worked out by hand.
//
// Both forms skip rows a FILTER hides. Rows folded away in a group are counted by 1-11 and
// not by 101-111, and a SUBTOTAL inside the range is never counted again, so a stack of
// group totals under a grand total adds up. cellformula.ts marks both on the range.
const SUBTOTAL_FNS: Record<number, string> = {
  1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT',
  7: 'STDEV', 8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP',
}

/**
 * Functions that take their arguments UNBROADCAST and may hand back an ARRAY.
 *
 * `RAW` was nearly this and cannot be: its signature returns a `Cell`, so a
 * function whose whole point is a rectangle (TRANSPOSE) would have had to
 * return its first value, which is the failure mode a spilling engine exists to
 * end. These see the vectors as they were bound — shape, view mask and all.
 */
const SHAPED: Record<string, (a: Array<Cell | Vec>) => Cell | Vec> = {
  SUBTOTAL: (a) => {
    const k = num(a[0] as Cell)
    if (isErr(k)) return k
    const legal = Number.isInteger(k) && ((k >= 1 && k <= 11) || (k >= 101 && k <= 111))
    if (!legal) {
      return ERR.value(`SUBTOTAL's first argument says WHICH total: 1-11, or 101-111 ` +
        `to say the same thing about a filtered view. ${k} is neither ` +
        '(109 is SUM, which is what Excel writes into a table\'s totals row).')
    }
    if (a.length < 2) return ERR.value('SUBTOTAL needs something to total')
    const fn = SUBTOTAL_FNS[k > 100 ? k - 100 : k]
    const vec = a.slice(1).flatMap((v) => totalled(v, true, k > 100, true))
    // The same rule the aggregates keep: a COUNT may look at an error without
    // being poisoned, and everything else propagates the first one it meets
    // rather than totalling the cells that happened to work.
    if (!COUNTING.has(fn)) {
      const bad = vec.find(isErr)
      if (bad) return bad
    }
    return AGG[fn](vec)
  },
  /**
   * Rows become columns. On the SPREADSHEET kind this SPILLS — the shape it
   * returns is the footprint cellformula.ts places (see its SPILL block) — and
   * on a dataset a cell formula keeps returning its first value, which is that
   * module's existing rule for every array result and not one invented here.
   */
  TRANSPOSE: (a) => {
    const v = a[0]
    if (isErr(v)) return v
    if (!isVec(v)) return v ?? null
    if (!v.length) return ERR.value('TRANSPOSE was given nothing to transpose')
    const { rows, cols } = shapeOf(v)
    const out: Vec = new Array(rows * cols).fill(null)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) out[c * rows + r] = v[r * cols + c] ?? null
    }
    // The transpose of an r×c block is c×r, so the new width is the old height.
    if (rows > 1) (out as Vec & Shaped).__cols = rows
    return out
  },
  /**
   * `FILTER(array, include, [if_empty])` — the rows (or, with an include as
   * wide as the array, the columns) whose include is TRUE. Spills like
   * TRANSPOSE. Nothing kept and no third argument is `#CALC!`, Excel's answer:
   * an empty result is not a blank, it is a question with no rows in it.
   */
  FILTER: (a) => {
    // An error IN the array is a value like any other: Excel returns it where
    // its row is kept and forgets it where the row is dropped. Only an array
    // that is itself an error, or an error in `include`, fails the call.
    if (!isVec(a[0] ?? null) && isErr(a[0])) return a[0]
    const arr = asVec(a[0] ?? null)
    const { rows, cols } = shapeOf(arr)
    const inc = asVec(a[1] ?? null)
    const ish = shapeOf(inc)
    const byRow = ish.cols === 1 && inc.length === rows
    const byCol = !byRow && ish.rows === 1 && inc.length === cols
    if (!byRow && !byCol) {
      return ERR.value(`FILTER's include must be as tall as the array (${rows} rows) ` +
        `or as wide as it (${cols} columns); it covers ${inc.length}`)
    }
    const keep: number[] = []
    for (let i = 0; i < inc.length; i++) {
      const t = truth(inc[i])
      if (isErr(t)) return t
      if (t) keep.push(i)
    }
    if (!keep.length) {
      return a.length > 2 ? a[2] : new FormulaError('#CALC!', 'FILTER kept nothing — a third argument says what to show instead')
    }
    const out: Vec = []
    if (byRow) {
      for (const r of keep) for (let c = 0; c < cols; c++) out.push(cellAt(arr, r, c))
      return shaped(out, cols)
    }
    for (let r = 0; r < rows; r++) for (const c of keep) out.push(cellAt(arr, r, c))
    return shaped(out, keep.length)
  },
  /**
   * `SORT(array, [sort_index], [sort_order], [by_col])` — rows (or columns) in
   * order of one of their columns (rows). Excel's order: numbers, then text
   * (case ignored), then FALSE, TRUE; blanks and errors last whichever way.
   * STABLE — rows that tie keep the order they came in, as Excel keeps it.
   */
  SORT: (a) => {
    const arr = asVec(a[0] ?? null)
    const { rows, cols } = shapeOf(arr)
    const idx = given(a, 1) ? num(a[1] as Cell) : 1
    const ord = given(a, 2) ? num(a[2] as Cell) : 1
    if (isErr(idx)) return idx
    if (isErr(ord)) return ord
    const byCol = a.length > 3 && bool(a[3] as Cell)
    const lines = byCol ? cols : rows
    const width = byCol ? rows : cols
    const k = Math.trunc(idx)
    if (k < 1 || k > width) {
      return ERR.value(`SORT's sort_index is ${k}, and the array is ${width} ${byCol ? 'rows tall' : 'columns wide'}`)
    }
    if (ord !== 1 && ord !== -1) return ERR.value('SORT\'s sort_order is 1 (ascending) or -1 (descending)')
    const get = (line: number, j: number): Cell => (byCol ? cellAt(arr, j, line) : cellAt(arr, line, j))
    const order = Array.from({ length: lines }, (_, i) => i)
    order.sort((x, y) => sortCompare(get(x, k - 1), get(y, k - 1), ord) || x - y)
    const out: Vec = new Array(rows * cols)
    for (let i = 0; i < lines; i++) {
      for (let j = 0; j < width; j++) {
        if (byCol) out[j * cols + i] = get(order[i], j)
        else out[i * cols + j] = get(order[i], j)
      }
    }
    return shaped(out, cols)
  },
  /**
   * `SORTBY(array, by1, [order1], [by2, order2], …)` — the rows in the order of other lists
   * as long as it; the columns, when those lie along a row. Equal rows keep their order.
   */
  SORTBY: (a) => {
    const arr = asVec(a[0] ?? null), { rows, cols } = shapeOf(arr), keys: Array<{ v: Vec; dir: number }> = []
    let across: boolean | undefined
    for (let i = 1; i < a.length; i += 2) {
      const v = asVec(a[i] ?? null), s = shapeOf(v), dir = given(a, i + 1) ? num(asVec(a[i + 1])[0] ?? null) : 1
      if (isErr(dir)) return dir
      if (dir !== 1 && dir !== -1) return ERR.value("SORTBY's order is 1 (ascending) or -1 (descending)")
      const wide = s.rows === 1 && s.cols === cols && (across ?? (rows === 1 || cols > 1))
      if (!wide && !(s.cols === 1 && s.rows === rows)) return ERR.value(`SORTBY sorts by a list as long as the array: ${rows} rows, or ${cols} columns; it was given ${s.rows} × ${s.cols}`)
      if (across !== undefined && across !== wide) return ERR.value('SORTBY sorts by rows or by columns, not by both')
      across = wide
      keys.push({ v, dir })
    }
    if (!keys.length) return ERR.value('SORTBY needs a list to sort by')
    const order = Array.from({ length: across ? cols : rows }, (_, i) => i)
    order.sort((x, y) => { for (const k of keys) { const c = sortCompare(k.v[x] ?? null, k.v[y] ?? null, k.dir); if (c) return c } return x - y })
    return fromGrid(rows, cols, (r, c) => (across ? cellAt(arr, r, order[c]) : cellAt(arr, order[r], c)), 'SORTBY')
  },
  /**
   * `FREQUENCY(data, bins)` — how many numbers are up to each bin and above the one below it,
   * then how many are above them all. In the order the bins are written; a bin that is there
   * twice counts once. Text and blanks are passed over.
   */
  FREQUENCY: (a) => {
    for (const v of a) for (const x of isVec(v) ? v : [v]) if (isErr(x)) return x
    if (a.length < 2) return ERR.value('FREQUENCY needs the numbers and the bins')
    const data = numbersIn(asVec(a[0])).sort((x, y) => x - y), bins = numbersIn(asVec(a[1]))
    const out: Vec = new Array(bins.length + 1).fill(0)
    let done = 0
    for (const i of bins.map((_, k) => k).sort((x, y) => bins[x] - bins[y] || x - y)) { const n = below(data, bins[i], true); out[i] = n - done; done = n }
    out[bins.length] = data.length - done
    return out
  },
  /**
   * `UNIQUE(array, [by_col], [exactly_once])` — each distinct row once, in the
   * order it first appears. Case is IGNORED ("North" and "north" are one row,
   * the first spelling kept), as in Excel. `exactly_once` keeps only the rows
   * that occur once. Nothing left is `#CALC!`.
   */
  UNIQUE: (a) => {
    const arr = asVec(a[0] ?? null)
    const { rows, cols } = shapeOf(arr)
    const byCol = a.length > 1 && bool(a[1] as Cell)
    const once = a.length > 2 && bool(a[2] as Cell)
    const lines = byCol ? cols : rows
    const width = byCol ? rows : cols
    const get = (line: number, j: number): Cell => (byCol ? cellAt(arr, j, line) : cellAt(arr, line, j))
    const seen = new Map<string, { first: number; n: number }>()
    for (let i = 0; i < lines; i++) {
      let key = ''
      for (let j = 0; j < width; j++) key += `${identity(get(i, j))}\u001f`
      const hit = seen.get(key)
      if (hit) hit.n++
      else seen.set(key, { first: i, n: 1 })
    }
    const kept = [...seen.values()].filter((x) => !once || x.n === 1).map((x) => x.first)
    if (!kept.length) return new FormulaError('#CALC!', 'UNIQUE found no row that occurs exactly once')
    if (byCol) {
      const out: Vec = []
      for (let j = 0; j < width; j++) for (const i of kept) out.push(get(i, j))
      return shaped(out, kept.length)
    }
    const out: Vec = []
    for (const i of kept) for (let j = 0; j < width; j++) out.push(get(i, j))
    return shaped(out, cols)
  },
  /** `SEQUENCE(rows, [columns], [start], [step])` — numbers, row by row. */
  SEQUENCE: (a) => {
    const r = num((a[0] ?? null) as Cell)
    const c = given(a, 1) ? num(a[1] as Cell) : 1
    const start = given(a, 2) ? num(a[2] as Cell) : 1
    const step = given(a, 3) ? num(a[3] as Cell) : 1
    for (const x of [r, c, start, step]) if (isErr(x)) return x
    const rows = Math.trunc(r as number)
    const cols = Math.trunc(c as number)
    if (rows < 0 || cols < 0) return ERR.value('SEQUENCE counts rows and columns from 1')
    if (rows === 0 || cols === 0) return new FormulaError('#CALC!', 'SEQUENCE was asked for no numbers')
    if (rows * cols > SEQUENCE_MAX) return ERR.spill(`SEQUENCE(${rows}, ${cols}) is more cells than one formula may place`)
    const out: Vec = new Array(rows * cols)
    for (let i = 0; i < rows * cols; i++) out[i] = Number(((start as number) + (step as number) * i).toPrecision(15))
    return shaped(out, cols)
  },
  /**
   * `TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty], [match_mode], [pad_with])`.
   * Rows first, then columns; a short row is padded with `pad_with`, `#N/A`
   * unless given, as Excel pads it. The pieces are TEXT, "1" and not 1. Given
   * a RANGE of texts it keeps the first piece of each — Excel's answer, since
   * a sheet cannot hold an array per cell.
   */
  TEXTSPLIT: (a) => {
    const colD = delimsOf(a[1])
    const rowD = delimsOf(a[2])
    if (isErr(colD)) return colD
    if (isErr(rowD)) return rowD
    if (!colD.some((d) => d !== '') && !rowD.some((d) => d !== '')) {
      return ERR.value('TEXTSPLIT needs a column or a row delimiter that is not empty')
    }
    const ignore = given(a, 3) ? bool(a[3] as Cell) : false
    const ci = caseMode(a[4], 'TEXTSPLIT')
    if (isErr(ci)) return ci
    const pad = padOf(a[5])
    const t = a[0]
    if (isVec(t)) {
      return carryShape(t.map((x) => {
        const s = textOf(x)
        if (isErr(s)) return s
        const r = textSplit(s, colD, rowD, ignore, ci, pad)
        return isVec(r) ? r[0] ?? null : r
      }), t)
    }
    const s = textOf(t === undefined ? null : t)
    return isErr(s) ? s : textSplit(s, colD, rowD, ignore, ci, pad)
  },
  /** `TEXTBEFORE(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])` */
  TEXTBEFORE: (a) => textAroundArgs(false, a),
  /** `TEXTAFTER(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])` */
  TEXTAFTER: (a) => textAroundArgs(true, a),
  /** Side by side. The shorter ones are padded with `#N/A` to the tallest — Excel's. */
  HSTACK: (a) => {
    const gs = a.map((v) => gridOf(v))
    const rows = Math.max(...gs.map((g) => g.rows))
    const offs: number[] = []
    let cols = 0
    for (const g of gs) { offs.push(cols); cols += g.cols }
    return fromGrid(rows, cols, (r, c) => {
      let k = gs.length - 1
      while (offs[k] > c) k--
      const g = gs[k]
      return r < g.rows ? g.at(r, c - offs[k]) : ERR.na()
    }, 'HSTACK')
  },
  /** One above the other. The narrower ones are padded with `#N/A` to the widest — Excel's. */
  VSTACK: (a) => {
    const gs = a.map((v) => gridOf(v))
    const cols = Math.max(...gs.map((g) => g.cols))
    const offs: number[] = []
    let rows = 0
    for (const g of gs) { offs.push(rows); rows += g.rows }
    return fromGrid(rows, cols, (r, c) => {
      let k = gs.length - 1
      while (offs[k] > r) k--
      const g = gs[k]
      return c < g.cols ? g.at(r - offs[k], c) : ERR.na()
    }, 'VSTACK')
  },
  /** `TAKE(array, rows, [columns])` — from the start, or with a negative count from the end. 0 is `#CALC!`. */
  TAKE: (a) => takeDrop(a, true),
  /** `DROP(array, rows, [columns])` — everything but. Dropping it all is `#CALC!`. */
  DROP: (a) => takeDrop(a, false),
  /** `CHOOSECOLS(array, col_num1, …)` — negative counts from the right. */
  CHOOSECOLS: (a) => {
    const g = gridOf(a[0])
    const pick = pickIndexes(a.slice(1), g.cols, 'CHOOSECOLS')
    if (isErr(pick)) return pick
    return fromGrid(g.rows, pick.length, (r, c) => g.at(r, pick[c]), 'CHOOSECOLS')
  },
  /** `CHOOSEROWS(array, row_num1, …)` — negative counts from the bottom. */
  CHOOSEROWS: (a) => {
    const g = gridOf(a[0])
    const pick = pickIndexes(a.slice(1), g.rows, 'CHOOSEROWS')
    if (isErr(pick)) return pick
    return fromGrid(pick.length, g.cols, (r, c) => g.at(pick[r], c), 'CHOOSEROWS')
  },
  /** `WRAPROWS(vector, wrap_count, [pad_with])` — a row or column, folded into rows. */
  WRAPROWS: (a) => wrap(a, true),
  /** `WRAPCOLS(vector, wrap_count, [pad_with])` — a row or column, folded into columns. */
  WRAPCOLS: (a) => wrap(a, false),
  /** `TOCOL(array, [ignore], [scan_by_column])` — one column, read row by row unless told otherwise. */
  TOCOL: (a) => flatten(a, true),
  /** `TOROW(array, [ignore], [scan_by_column])` — one row. */
  TOROW: (a) => flatten(a, false),
  /** `EXPAND(array, rows, [columns], [pad_with])` — grown to a size, padded with `#N/A`. Smaller is `#VALUE!`. */
  EXPAND: (a) => {
    const g = gridOf(a[0])
    const r = intArg(a[1], g.rows)
    const c = intArg(a[2], g.cols)
    if (isErr(r)) return r
    if (isErr(c)) return c
    if (r < g.rows || c < g.cols) {
      return ERR.value(`EXPAND makes an array bigger; ${r}×${c} is smaller than the ${g.rows}×${g.cols} it was given`)
    }
    const pad = padOf(a[3])
    return fromGrid(r, c, (i, j) => (i < g.rows && j < g.cols ? g.at(i, j) : pad), 'EXPAND')
  },
}

// --- finance, date fractions, regression, bases: the fourth pack ---------------
//
// The arithmetic is finmath.ts's, pure and checked number by number against
// Excel in scripts/test-dash-finance-date-fns.ts. What lives here is only the
// READING of arguments: which are numbers, which are dates, which are ranges,
// and which are optional with what default — Excel's, every one.

/** A finmath refusal as the FormulaError a cell shows. */
const fin = (v: Num | string): Cell => (failed(v) ? new FormulaError(v.e, v.why) : typeof v === 'number' ? finite(v) : v)

/**
 * The numeric arguments of a function, with Excel's defaults for the optional
 * ones (`undefined` in `defaults` = required). An argument not written takes
 * its default; one written as a blank cell is 0, as everywhere else.
 */
function numArgs(name: string, a: Cell[], defaults: Array<number | undefined>): number[] | FormulaError {
  const out: number[] = []
  for (let i = 0; i < defaults.length; i++) {
    if (a[i] === undefined) {
      const d = defaults[i]
      if (d === undefined) return ERR.value(`${name} needs at least ${defaults.filter((x) => x === undefined).length} arguments`)
      out.push(d)
      continue
    }
    const n = num(a[i])
    if (isErr(n)) return n
    out.push(n)
  }
  return out
}

/** A date argument as a whole day number, or the error explaining why not. */
const dayArg = (v: Cell): number | FormulaError => {
  if (isErr(v)) return v
  const d = asDate(v)
  return d ? Math.floor(d.days) : notDate(v)
}

/**
 * The (x, y) pairs SLOPE, INTERCEPT, RSQ, STEYX and FORECAST read. The two
 * ranges must be the same size (#N/A otherwise, Excel's), an error in either
 * propagates, and a position where either is not a number drops the pair.
 */
/** Two ranges, number beside number: a row where either is not one is left out of both. */
function numberPairs(ysArg: Cell | Vec | undefined, xsArg: Cell | Vec | undefined): { xs: number[]; ys: number[] } | FormulaError {
  const yv = asVec(ysArg ?? null)
  const xv = asVec(xsArg ?? null)
  if (yv.length !== xv.length) {
    return new FormulaError('#N/A', `the y range has ${yv.length} cells and the x range ${xv.length}; they pair up one to one`)
  }
  const bad = yv.find(isErr) ?? xv.find(isErr)
  if (bad) return bad
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < yv.length; i++) {
    const y = numberIn(yv[i]), x = numberIn(xv[i])
    if (y !== null && x !== null) { ys.push(y); xs.push(x) }
  }
  return { xs, ys }
}
function pairsOf(ysArg: Cell | Vec | undefined, xsArg: Cell | Vec | undefined): Fit | FormulaError {
  const p = numberPairs(ysArg, xsArg)
  if (isErr(p)) return p
  const { xs, ys } = p
  if (!xs.length) return new FormulaError('#DIV/0!', 'there are no pairs of numbers to fit a line through')
  return fit(xs, ys)
}

/** Read one argument of an annuity function set; `type` is 0 or 1 by truth. */
const ann = (name: string, a: Cell[], d: Array<number | undefined>, f: (n: number[]) => Num | string): Cell => {
  const n = numArgs(name, a, d)
  return isErr(n) ? n : fin(f(n))
}

/** Seven-flag weekend of NETWORKDAYS.INTL / WORKDAY.INTL, or its refusal. */
const weekendOf = (v: Cell | Vec | undefined): boolean[] | FormulaError => {
  if (v !== undefined && isVec(v)) v = v[0] ?? null
  if (isErr(v)) return v
  if (typeof v === 'boolean') return ERR.value('the weekend is a number or a string like "0000011"')
  const m = weekendMask(v as number | string | null | undefined)
  return failed(m) ? new FormulaError(m.e, m.why) : m
}

Object.assign(SCALAR, {
  RATE: (a: Cell[]) => ann('RATE', a, [undefined, undefined, undefined, 0, 0, 0.1],
    ([n, p, pv, f, t, g]) => rate(n, p, pv, f, t, g)),
  NPER: (a: Cell[]) => ann('NPER', a, [undefined, undefined, undefined, 0, 0],
    ([r, p, pv, f, t]) => nper(r, p, pv, f, t)),
  IPMT: (a: Cell[]) => ann('IPMT', a, [undefined, undefined, undefined, undefined, 0, 0],
    ([r, per, n, pv, f, t]) => ipmt(r, per, n, pv, f, t)),
  PPMT: (a: Cell[]) => ann('PPMT', a, [undefined, undefined, undefined, undefined, 0, 0],
    ([r, per, n, pv, f, t]) => ppmt(r, per, n, pv, f, t)),
  CUMIPMT: (a: Cell[]) => ann('CUMIPMT', a, [undefined, undefined, undefined, undefined, undefined, undefined],
    ([r, n, pv, s, e, t]) => cumulative(false, r, n, pv, s, e, t)),
  CUMPRINC: (a: Cell[]) => ann('CUMPRINC', a, [undefined, undefined, undefined, undefined, undefined, undefined],
    ([r, n, pv, s, e, t]) => cumulative(true, r, n, pv, s, e, t)),
  SLN: (a: Cell[]) => ann('SLN', a, [undefined, undefined, undefined], ([c, s, l]) => sln(c, s, l)),
  DDB: (a: Cell[]) => ann('DDB', a, [undefined, undefined, undefined, undefined, 2],
    ([c, s, l, p, f]) => ddb(c, s, l, p, f)),
  DB: (a: Cell[]) => ann('DB', a, [undefined, undefined, undefined, undefined, 12],
    ([c, s, l, p, m]) => db(c, s, l, p, m)),
  EFFECT: (a: Cell[]) => ann('EFFECT', a, [undefined, undefined], ([r, p]) => effect(r, p)),
  NOMINAL: (a: Cell[]) => ann('NOMINAL', a, [undefined, undefined], ([r, p]) => nominal(r, p)),
  /** `WEEKNUM(date, [return_type])` — Excel's system 1 by default, 21 for ISO. */
  WEEKNUM: (a: Cell[]) => {
    const d = dayArg(a[0]); if (isErr(d)) return d
    const t = a[1] === undefined || a[1] === null ? 1 : num(a[1]); if (isErr(t)) return t
    return fin(weekNum(d, t))
  },
  ISOWEEKNUM: (a: Cell[]) => { const d = dayArg(a[0]); return isErr(d) ? d : isoWeek(d) },
  /** `YEARFRAC(start, end, [basis])` — all five of Excel's day-count bases. */
  YEARFRAC: (a: Cell[]) => {
    const s = dayArg(a[0]); if (isErr(s)) return s
    const e = dayArg(a[1]); if (isErr(e)) return e
    const b = a[2] === undefined || a[2] === null ? 0 : num(a[2]); if (isErr(b)) return b
    return fin(yearfrac(s, e, b))
  },
  /** `DAYS360(start, end, [method])` — FALSE (default) is the US method, TRUE the European. */
  DAYS360: (a: Cell[]) => {
    const s = dayArg(a[0]); if (isErr(s)) return s
    const e = dayArg(a[1]); if (isErr(e)) return e
    if (isErr(a[2])) return a[2]
    return days360(s, e, a[2] === undefined ? false : bool(a[2]))
  },
  BASE: (a: Cell[]) => ann('BASE', a, [undefined, undefined, 0], ([n, r, m]) => base(n, r, m)),
  DECIMAL: (a: Cell[]) => {
    if (isErr(a[0])) return a[0]
    const r = num(a[1] ?? null); if (isErr(r)) return r
    return fin(decimal(str(a[0]), r))
  },
  /**
   * `ROMAN(number, [form])` — form 0 (or TRUE, or omitted) is classic, 1–3
   * progressively more concise, 4 (or FALSE) simplified: ROMAN(499,4) = "ID".
   * A logical is read as Excel reads it, not as a number: FALSE is form 4.
   */
  ROMAN: (a: Cell[]) => {
    const n = num(a[0]); if (isErr(n)) return n
    let f = 0
    if (a[1] === false) f = 4
    else if (a[1] !== undefined && a[1] !== null && a[1] !== true) {
      const v = num(a[1]); if (isErr(v)) return v
      f = v
    }
    return fin(roman(n, f))
  },
  /** `NUMBERVALUE(text, [decimal_separator], [group_separator])` — locale-free number reading. */
  NUMBERVALUE: (a: Cell[]) => {
    const v = a[0]
    if (isErr(v)) return v
    if (typeof v === 'number') return v
    const dec = a[1] === undefined ? '.' : str(a[1])[0]
    const grp = a[2] === undefined ? ',' : str(a[2])[0]
    if (!dec || (grp !== undefined && dec === grp)) return ERR.value('the decimal and group separators must be two different characters')
    let s = str(v ?? null).replace(/\s+/g, '')
    if (s === '') return 0
    let pct = 0
    while (s.endsWith('%')) { pct++; s = s.slice(0, -1) }
    const parts = s.split(dec)
    if (parts.length > 2) return ERR.value(`"${str(v)}" has more than one decimal separator`)
    if (grp !== undefined && parts[1]?.includes(grp)) return ERR.value(`"${str(v)}" has a group separator after the decimal one`)
    const whole = grp === undefined ? parts[0] : parts[0].split(grp).join('')
    const t = parts.length === 2 ? `${whole}.${parts[1]}` : whole
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return ERR.value(`"${str(v)}" is not a number`)
    return Number(t) / 100 ** pct
  },
  UNICHAR: (a: Cell[]) => {
    const n = num(a[0]); if (isErr(n)) return n
    const c = Math.trunc(n)
    if (c < 1 || c > 0x10ffff) return ERR.value('UNICHAR takes a code point from 1 to 1114111')
    if (c >= 0xd800 && c <= 0xdfff) return ERR.na()
    return String.fromCodePoint(c)
  },
  UNICODE: (a: Cell[]) => {
    if (isErr(a[0])) return a[0]
    const s = str(a[0])
    return s === '' ? ERR.value('UNICODE needs a character') : s.codePointAt(0)!
  },
  /**
   * `HYPERLINK(link_location, [friendly_name])` — the cell SHOWS the friendly
   * name (or the location when there is none). Which address it opens is read
   * by a second evaluation in link mode (`EvalCtx.link`, `HYPERLINK_TARGET`),
   * and the grid opens it only when it is http, https or mailto.
   */
  HYPERLINK: (a: Cell[]) => {
    if (isErr(a[0])) return a[0]
    if (a[1] === undefined) return a[0] ?? 0
    return a[1] === null ? 0 : a[1]
  },
} satisfies Record<string, (a: Cell[]) => Cell>)

/** HYPERLINK in link mode: the address, not the label. */
const HYPERLINK_TARGET = (a: Cell[]): Cell => (isErr(a[0]) ? a[0] : str(a[0] ?? null))

Object.assign(RAW, {
  /** `XNPV(rate, values, dates)` — dates are dash dates (ISO), one per value. */
  XNPV: (a: Array<Cell | Vec>) => {
    const r = num(a[0] as Cell); if (isErr(r)) return r
    const cf = datedFlows(a[1], a[2]); if (isErr(cf)) return cf
    return fin(xnpv(r, cf.values, cf.days))
  },
  /** `XIRR(values, dates, [guess])` — Newton from 10%, 100 iterations, #NUM! if it does not settle. */
  XIRR: (a: Array<Cell | Vec>) => {
    const cf = datedFlows(a[0], a[1]); if (isErr(cf)) return cf
    const g = a[2] === undefined ? 0.1 : num(a[2] as Cell); if (isErr(g)) return g
    return fin(xirr(cf.values, cf.days, g))
  },
  MIRR: (a: Array<Cell | Vec>) => {
    const vals = asVec(a[0] ?? null)
    const bad = vals.find(isErr); if (bad) return bad
    const fr = num(a[1] as Cell); if (isErr(fr)) return fr
    const rr = num(a[2] as Cell); if (isErr(rr)) return rr
    return fin(mirr(nums([a[0]]), fr, rr))
  },
  SLOPE: (a: Array<Cell | Vec>) => { const f = pairsOf(a[0], a[1]); return isErr(f) ? f : fin(slope(f)) },
  INTERCEPT: (a: Array<Cell | Vec>) => { const f = pairsOf(a[0], a[1]); return isErr(f) ? f : fin(intercept(f)) },
  RSQ: (a: Array<Cell | Vec>) => { const f = pairsOf(a[0], a[1]); return isErr(f) ? f : fin(rsq(f)) },
  STEYX: (a: Array<Cell | Vec>) => { const f = pairsOf(a[0], a[1]); return isErr(f) ? f : fin(steyx(f)) },
  /**
   * `PERCENTRANK.INC(array, x, [significance])` — x's rank as a fraction,
   * interpolated between neighbours and TRUNCATED (not rounded) to
   * `significance` digits, Excel's. Outside the range of the data is #N/A.
   */
  'PERCENTRANK.INC': (a: Array<Cell | Vec>) => {
    const s = inOrder(asVec(a[0])).n
    const x = num(a[1] as Cell); if (isErr(x)) return x
    const sig = a[2] === undefined ? 3 : num(a[2] as Cell); if (isErr(sig)) return sig
    const digits = Math.trunc(sig)
    if (digits < 1) return new FormulaError('#NUM!', 'significance is at least 1 digit')
    const n = s.length
    if (!n) return new FormulaError('#NUM!', 'there are no numbers to rank against')
    if (x < s[0] || x > s[n - 1]) return new FormulaError('#N/A', `${x} is outside the range of the data`)
    if (n === 1) return 1
    const lo = below(s, x)
    const rank = s[lo] === x ? lo / (n - 1) : (lo - 1 + (x - s[lo - 1]) / (s[lo] - s[lo - 1])) / (n - 1)
    const f = 10 ** digits
    return Math.floor(Number((rank * f).toPrecision(12))) / f
  },
  /** `RANK.AVG(number, ref, [order])` — ties share the AVERAGE of their ranks. */
  'RANK.AVG': (a: Array<Cell | Vec>) => {
    const v = num(a[0] as Cell); if (isErr(v)) return v
    const s = inOrder(asVec(a[1])).n, lo = below(s, v), hi = below(s, v, true)
    const asc = a[2] !== undefined && num(a[2] as Cell) !== 0
    const before = asc ? lo : s.length - hi
    const same = hi - lo
    return same ? before + (same + 1) / 2 : ERR.na()
  },
} satisfies Record<string, (a: Array<Cell | Vec>) => Cell>)
RAW.PERCENTRANK = RAW['PERCENTRANK.INC']

/** XIRR/XNPV's flows and their dates, position by position; any bad one refuses. */
function datedFlows(vArg: Cell | Vec | undefined, dArg: Cell | Vec | undefined): { values: number[]; days: number[] } | FormulaError {
  const vs = asVec(vArg ?? null)
  const ds = asVec(dArg ?? null)
  if (vs.length !== ds.length) {
    return new FormulaError('#NUM!', `there are ${vs.length} values and ${ds.length} dates; each value needs its date`)
  }
  const values: number[] = []
  const days: number[] = []
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i]; const d = ds[i]
    if (isErr(v)) return v
    if (isErr(d)) return d
    if (typeof v !== 'number') return ERR.value(`value ${i + 1} is not a number`)
    const day = dayArg(d)
    if (isErr(day)) return day
    values.push(v); days.push(day)
  }
  return { values, days }
}

/**
 * TREND / GROWTH over one x: the fitted line (or exponential) at `new_x`.
 * `known_x` defaults to 1, 2, 3…; `new_x` to `known_x`; `const` FALSE forces
 * the line through the origin (GROWTH: b = 1). The result has new_x's shape.
 */
function trendOf(growth: boolean, a: Array<Cell | Vec>): Cell | Vec {
  const name = growth ? 'GROWTH' : 'TREND'
  const yv = asVec(a[0] ?? null)
  const bad = yv.find(isErr); if (bad) return bad
  const yn = yv.map(numberIn)
  if (yn.some((y) => y === null)) return ERR.value(`${name}'s known_y's must all be numbers`)
  const xv: Vec = a[1] === undefined ? yv.map((_, i) => i + 1) : asVec(a[1])
  if (xv.length !== yv.length) return new FormulaError('#REF!', `${name}: known_y's and known_x's are different sizes`)
  const xn = xv.map(numberIn)
  if (xn.some((x) => x === null)) return ERR.value(`${name}'s known_x's must all be numbers`)
  let ys = yn as number[]
  const xs = xn as number[]
  if (growth) {
    if (ys.some((y) => y <= 0)) return new FormulaError('#NUM!', 'GROWTH fits an exponential, so every known_y must be positive')
    ys = ys.map(Math.log)
  }
  const useConst = a[3] === undefined ? true : bool(a[3] as Cell)
  let m: number
  let b: number
  if (useConst) {
    const f = fit(xs, ys)
    const s = slope(f)
    if (failed(s)) { m = 0; b = f.my } else { m = s; b = f.my - s * f.mx }
  } else {
    let sxy = 0; let sxx = 0
    for (let i = 0; i < xs.length; i++) { sxy += xs[i] * ys[i]; sxx += xs[i] * xs[i] }
    if (sxx === 0) return ERR.div0()
    m = sxy / sxx; b = 0
  }
  const at1 = (x: Cell): Cell => {
    if (isErr(x)) return x
    const n = num(x); if (isErr(n)) return n
    const y = m * n + b
    return growth ? Math.exp(y) : y
  }
  const nx = a[2] === undefined ? xv : a[2]
  return isVec(nx) ? carryShape(nx.map(at1), nx) : at1(nx)
}

const AGGREGATE_FNS: Record<number, string> = {
  1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT', 7: 'STDEV',
  8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP', 12: 'MEDIAN', 13: 'MODE',
}

Object.assign(SHAPED, {
  /** `FORECAST(x, known_y, known_x)` — the least-squares line at x; x may be an array. */
  FORECAST: (a: Array<Cell | Vec>) => {
    const f = pairsOf(a[1], a[2]); if (isErr(f)) return f
    const b = slope(f); if (failed(b)) return fin(b)
    const one = (x: Cell): Cell => {
      const n = num(x); return isErr(n) ? n : f.my - b * f.mx + b * n
    }
    const x = a[0] ?? null
    return isVec(x) ? carryShape(x.map(one), x) : one(x)
  },
  TREND: (a: Array<Cell | Vec>) => trendOf(false, a),
  GROWTH: (a: Array<Cell | Vec>) => trendOf(true, a),
  /**
   * `AGGREGATE(function_num, options, ref1, [ref2 | k])` — SUBTOTAL that can
   * also IGNORE ERRORS, which is what people use it for. Functions 1–19;
   * options 0–7, where 2, 3, 6 and 7 skip error values and 1, 3, 5 and 7 skip
   * rows a filter has hidden (dash has no hand-hidden rows — see SUBTOTAL).
   * Options 0 to 3 also skip other SUBTOTALs and AGGREGATEs in the range.
   */
  AGGREGATE: (a: Array<Cell | Vec>) => {
    const k = num(a[0] as Cell); if (isErr(k)) return k
    const o = num(a[1] as Cell); if (isErr(o)) return o
    const fnN = Math.trunc(k)
    const opt = Math.trunc(o)
    if (fnN < 1 || fnN > 19) return ERR.value(`AGGREGATE's function_num is 1 to 19, not ${k}`)
    if (opt < 0 || opt > 7) return ERR.value(`AGGREGATE's options are 0 to 7, not ${o}`)
    if (a.length < 3) return ERR.value('AGGREGATE needs something to total')
    const skipHidden = opt % 2 === 1
    const skipErrors = opt === 2 || opt === 3 || opt === 6 || opt === 7
    const pick = (v: Cell | Vec): Vec => {
      const seen = totalled(v, skipHidden, skipHidden, opt < 4)
      return skipErrors ? seen.filter((x) => !isErr(x)) : seen
    }
    if (fnN <= 13) {
      const vec = a.slice(2).flatMap(pick)
      const name = AGGREGATE_FNS[fnN]
      if (!COUNTING.has(name)) { const bad = vec.find(isErr); if (bad) return bad }
      return AGG[name](vec)
    }
    const vec = pick(a[2])
    const bad = vec.find(isErr); if (bad) return bad
    if (a[3] === undefined) return ERR.value(`AGGREGATE ${fnN} needs its k argument`)
    if (fnN === 14 || fnN === 15) return nth(vec, a[3] as Cell, fnN === 14)
    const q = num(a[3] as Cell); if (isErr(q)) return q
    const g = inOrder(vec), v = percentile(g.n, fnN === 16 || fnN === 18 ? q : Math.trunc(q) / 4, fnN > 17)
    return typeof v === 'number' ? asKind(v, g.kind) : v
  },
} satisfies Record<string, (a: Array<Cell | Vec>) => Cell | Vec>)
SHAPED['FORECAST.LINEAR'] = SHAPED.FORECAST

function textAroundArgs(after: boolean, a: Array<Cell | Vec>): Cell | Vec {
  const fn = after ? 'TEXTAFTER' : 'TEXTBEFORE'
  const delims = delimsOf(a[1])
  if (isErr(delims)) return delims
  if (!given(a, 1)) return ERR.value(`${fn} needs a delimiter`)
  const n = intArg(a[2], 1)
  if (isErr(n)) return n
  const ci = caseMode(a[3], fn)
  if (isErr(ci)) return ci
  const end = given(a, 4) ? bool(a[4] as Cell) : false
  const notFound = given(a, 5) ? a[5] : undefined
  const one = (x: Cell): Cell | Vec => {
    const s = textOf(x === undefined ? null : x)
    return isErr(s) ? s : textAround(after, s, delims, n, ci, end, notFound)
  }
  const t = a[0]
  if (!isVec(t)) return one(t)
  return carryShape(t.map((x) => { const r = one(x); return isVec(r) ? r[0] ?? null : r }), t)
}

function takeDrop(a: Array<Cell | Vec>, take: boolean): Cell | Vec {
  const fn = take ? 'TAKE' : 'DROP'
  const g = gridOf(a[0])
  if (!given(a, 1) && !given(a, 2)) return ERR.value(`${fn} needs a number of rows or columns`)
  const r = intArg(a[1], take ? g.rows : 0)
  const c = intArg(a[2], take ? g.cols : 0)
  if (isErr(r)) return r
  if (isErr(c)) return c
  // [first, count] along one axis
  const span = (n: number, size: number): [number, number] => {
    const k = Math.min(Math.abs(n), size)
    if (take) return n >= 0 ? [0, k] : [size - k, k]
    return n >= 0 ? [k, size - k] : [0, size - k]
  }
  const [r0, rn] = span(r, g.rows)
  const [c0, cn] = span(c, g.cols)
  return fromGrid(rn, cn, (i, j) => g.at(r0 + i, c0 + j), fn)
}

function wrap(a: Array<Cell | Vec>, byRow: boolean): Cell | Vec {
  const fn = byRow ? 'WRAPROWS' : 'WRAPCOLS'
  const g = gridOf(a[0])
  if (g.rows > 1 && g.cols > 1) return ERR.value(`${fn} folds a single row or column, and this is ${g.rows}×${g.cols}`)
  const n = intArg(a[1], 0)
  if (isErr(n)) return n
  if (n < 1) return new FormulaError('#NUM!', `${fn}'s wrap_count is at least 1`)
  const len = g.rows * g.cols
  const item = (i: number): Cell => (g.rows === 1 ? g.at(0, i) : g.at(i, 0))
  const pad = padOf(a[2])
  const lines = Math.ceil(len / n)
  const cell = (line: number, k: number): Cell => { const i = line * n + k; return i < len ? item(i) : pad }
  return byRow ? fromGrid(lines, n, cell, fn) : fromGrid(n, lines, (r, c) => cell(c, r), fn)
}

function flatten(a: Array<Cell | Vec>, toCol: boolean): Cell | Vec {
  const fn = toCol ? 'TOCOL' : 'TOROW'
  const g = gridOf(a[0])
  const ig = intArg(a[1], 0)
  if (isErr(ig)) return ig
  if (ig < 0 || ig > 3) return ERR.value(`${fn}'s ignore is 0 (keep all), 1 (skip blanks), 2 (skip errors) or 3 (skip both)`)
  const byCol = given(a, 2) ? bool(a[2] as Cell) : false
  const out: Vec = []
  const outer = byCol ? g.cols : g.rows
  const inner = byCol ? g.rows : g.cols
  for (let i = 0; i < outer; i++) {
    for (let j = 0; j < inner; j++) {
      const v = byCol ? g.at(j, i) : g.at(i, j)
      if ((ig & 1) && (v == null || v === '')) continue
      if ((ig & 2) && isErr(v)) continue
      out.push(v)
    }
  }
  return toCol ? fromGrid(out.length, 1, (r) => out[r], fn) : fromGrid(1, out.length, (_, c) => out[c], fn)
}

/** More than this many numbers is refused before it is allocated — a spill caps far lower anyway. */
const SEQUENCE_MAX = 1_000_000

/** Mark a fresh array with its width (1 stays implicit — see `carryShape`). */
const shaped = (out: Vec, cols: number): Vec => {
  if (cols > 1) (out as Vec & Shaped).__cols = cols
  return out
}

/**
 * A value as FILTER's include reads it: TRUE/FALSE, a number (non-zero is
 * kept), blank is not kept; text is `#VALUE!`, as in Excel — "yes" is not a
 * yes, and guessing that it is would keep rows nobody asked for.
 */
const truth = (v: Cell): boolean | FormulaError => {
  if (isErr(v)) return v
  if (v == null || v === '') return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  return ERR.value(`FILTER's include holds the text "${v}", which is not TRUE or FALSE`)
}

/** What makes two cells "the same" for UNIQUE: the type, and the text with case folded. */
const identity = (v: Cell): string => {
  if (v == null || v === '') return 'e'
  if (isErr(v)) return `x${v.code}`
  if (typeof v === 'number') return `n${v}`
  if (typeof v === 'boolean') return `b${v}`
  return `s${String(v).toLowerCase()}`
}

/** Excel's sort classes: numbers, text, booleans; blanks and errors after all of them. */
const sortClass = (v: Cell): number =>
  v == null || v === '' ? 4 : isErr(v) ? 5 : typeof v === 'boolean' ? 2 : numberIn(v) !== null ? 0 : 1

/**
 * The order SORT puts two keys in. `dir` is 1 or -1 and flips only the
 * classes that HAVE an order — blanks and errors go last in both directions.
 */
function sortCompare(x: Cell, y: Cell, dir: number): number {
  const cx = sortClass(x)
  const cy = sortClass(y)
  if (cx >= 4 || cy >= 4) return cx - cy
  if (cx !== cy) return (cx - cy) * dir
  return compareValues(x, y) * dir
}

// --- finance ----------------------------------------------------------------
//
// The reason a finance team opens Excel rather than anything else. All of these
// take a RATE PER PERIOD, not an annual rate — the single most common way these
// get used wrongly, so the argument is named `rate` everywhere and never
// silently divided by twelve.

/** Net present value of `flows`, discounted one period each, first flow at t=1. */
const npv = (rate: number, flows: number[]): Cell =>
  rate === -1 ? ERR.div0() : flows.reduce((acc, f, i) => acc + f / (1 + rate) ** (i + 1), 0)

/**
 * Internal rate of return: the rate at which NPV is zero.
 *
 * Newton from the guess first, as Excel does, because where the flows change sign twice
 * there are two rates and Excel's is the one nearest the guess. Where that does not settle,
 * a search between -99.99% and 1,000%; and if no rate is in it, #NUM! and not a number.
 */
function irr(flows: number[], guess = 0.1): Cell {
  if (!flows.some((x) => x > 0) || !flows.some((x) => x < 0)) return NUM_ERR('the cash flows need at least one amount in and one out')
  const f = (r: number) => flows.reduce((a, c, i) => a + c / (1 + r) ** i, 0)
  const scale = Math.max(...flows.map(Math.abs))
  let r = guess
  for (let i = 0; i < 50 && r > -1; i++) {
    const d = flows.reduce((a, c, k) => a - k * c / (1 + r) ** (k + 1), 0), step = f(r) / d
    if (!Number.isFinite(step)) break
    r -= step
    if (Math.abs(step) < 1e-12 && r > -1 && Math.abs(f(r)) < scale * 1e-7) return r
  }
  let lo = -0.9999
  let hi = 10
  let flo = f(lo)
  if (!Number.isFinite(flo) || flo * f(hi) > 0) return NUM_ERR('no rate brackets a sign change in these cash flows')
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2, fm = f(mid)
    if (fm === 0 || hi - lo < 1e-14) return mid
    if (flo * fm < 0) hi = mid; else { lo = mid; flo = fm }
  }
  return (lo + hi) / 2
}

/** Payment per period for a loan. Excel's sign convention: a payment is negative. */
const pmt = (rate: number, nper: number, pv: number, fv = 0, type = 0): number => {
  if (rate === 0) return -(pv + fv) / nper
  const p = (1 + rate) ** nper
  return -(pv * p + fv) * rate / ((p - 1) * (1 + rate * (type ? 1 : 0)))
}

const fvOf = (rate: number, nper: number, pmtv: number, pv = 0, type = 0): number => {
  if (rate === 0) return -(pv + pmtv * nper)
  const p = (1 + rate) ** nper
  return -(pv * p + pmtv * (1 + rate * (type ? 1 : 0)) * (p - 1) / rate)
}

const pvOf = (rate: number, nper: number, pmtv: number, fv = 0, type = 0): number => {
  if (rate === 0) return -(fv + pmtv * nper)
  const p = (1 + rate) ** nper
  return -(fv + pmtv * (1 + rate * (type ? 1 : 0)) * (p - 1) / rate) / p
}

// --- statistics -------------------------------------------------------------

/**
 * Linear-interpolated percentile, Excel's PERCENTILE.INC.
 *
 * `k` is a FRACTION (0.9), not a percentage (90) — passing 90 gets #NUM! rather
 * than being clamped to the maximum, because clamping would silently answer a
 * question nobody asked.
 */
function percentile(s: number[], k: number, exc = false): Cell {
  if (!s.length) return NUM_ERR('there are no numbers in that range')
  if (exc) {
    const at = k * (s.length + 1)
    if (!(k > 0 && k < 1) || at < 1 || at > s.length) return NUM_ERR('there are too few numbers for that percentile')
    const i = Math.floor(at)
    return i >= s.length ? s[i - 1] : s[i - 1] + (s[i] - s[i - 1]) * (at - i)
  }
  if (!(k >= 0 && k <= 1)) return new FormulaError('#NUM!', 'percentile takes a fraction between 0 and 1')
  const pos = k * (s.length - 1)
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo)
}

/** Sample variance (n−1). VARP/STDEVP use the population divisor. */
const variance = (nums: number[], sample: boolean): Cell => {
  const n = nums.length
  if (n < (sample ? 2 : 1)) return ERR.div0()
  const mean = nums.reduce((a, b) => a + b, 0) / n
  const ss = nums.reduce((a, b) => a + (b - mean) ** 2, 0)
  return ss / (sample ? n - 1 : n)
}

function correl(xs: number[], ys: number[]): Cell {
  const n = Math.min(xs.length, ys.length)
  if (n < 2) return ERR.div0()
  const mx = xs.slice(0, n).reduce((a, b) => a + b, 0) / n
  const my = ys.slice(0, n).reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy
  }
  const d = Math.sqrt(sxx * syy)
  return d === 0 ? ERR.div0() : sxy / d
}

// --- dates ------------------------------------------------------------------
//
// Dates are ISO STRINGS in dash, not serial numbers (model.ts). So date maths
// parses, computes in UTC and formats back — never through the local timezone,
// which would move a date across midnight for half the world's readers.

/** A date or datetime (never a bare time of day), or null. A number is the day it counts. */
const asDate = (v: Cell): Temporal | null => {
  const t = dateOf(v)
  return t && t.kind !== 'time' ? t : typeof v === 'number' && t ? { kind: 'datetime', days: t.days - 25_568 } : null
}
/** Any moment — a date, datetime or time — for HOUR/MINUTE/SECOND. */
const asMoment = (v: Cell): Temporal | null => dateOf(v)
const notDate = (v: Cell | undefined): FormulaError =>
  isErr(v) ? v : ERR.value(`"${str(v ?? null)}" is not a date dash can read. It reads 2026-03-04; DATE(y, m, d) makes one`)
/**
 * NETWORKDAYS / WORKDAY's holidays: every date in the argument, as day numbers.
 * Anything in the list that is not a date is ignored, as Excel ignores it.
 */
function holidaySet(v: Cell | Vec | undefined): Set<number> {
  const out = new Set<number>()
  if (v === undefined) return out
  for (const x of (isVec(v) ? v : [v])) {
    const t = asDate(x)
    if (t) out.add(Math.floor(t.days))
  }
  return out
}
const isWeekend = (day: number): boolean => { const wd = partsOf({ kind: 'date', days: day }).wd; return wd === 0 || wd === 6 }

/** `NETWORKDAYS(start, end, [holidays])` — Mon–Fri between, both ends counted. */
function networkDays(s: Cell, e: Cell, hol: Set<number>, mask?: boolean[]): Cell {
  const a = asDate(s); const b = asDate(e)
  if (!a) return notDate(s); if (!b) return notDate(e)
  let lo = Math.floor(a.days); let hi = Math.floor(b.days)
  const sign = lo <= hi ? 1 : -1
  if (sign < 0) [lo, hi] = [hi, lo]
  if (hi - lo > 100_000) return new FormulaError('#NUM!', 'NETWORKDAYS counts at most 100,000 days')
  let n = 0
  const off = mask ? (d: number) => offDay(d, mask) : isWeekend
  for (let d = lo; d <= hi; d++) if (!off(d) && !hol.has(d)) n++
  return sign * n
}

/** `WORKDAY(start, days, [holidays])` — the working day `days` working days on. */
function workDay(s: Cell, k: Cell, hol: Set<number>, mask?: boolean[]): Cell {
  const a = asDate(s)
  if (!a) return notDate(s)
  const n = num(k)
  if (isErr(n)) return n
  let left = Math.trunc(Math.abs(n))
  if (left > 100_000) return new FormulaError('#NUM!', 'WORKDAY moves at most 100,000 days')
  const step = n < 0 ? -1 : 1
  let d = Math.floor(a.days)
  // Excel: a week with no working day in it is #VALUE! for WORKDAY.INTL
  if (mask && mask.every(Boolean)) return ERR.value('a weekend of all seven days leaves no working day to land on')
  const off = mask ? (x: number) => offDay(x, mask) : isWeekend
  while (left > 0) { d += step; if (!off(d) && !hol.has(d)) left-- }
  return calendar(d)
}

/**
 * `ROW`, `COLUMN`, `ROWS`, `COLUMNS` — questions about an ADDRESS.
 *
 * `ROW(B5)` is 5 whatever B5 holds (cellformula.ts does not even read it, and
 * does not count it as a dependency, so `=ROW(A1)` in A1 is 1 and not a
 * cycle). `ROW()` is the row of the cell being computed. A taller reference,
 * `ROW(A2:A4)`, is the array 2, 3, 4 and spills, as in Excel 365. ROWS and
 * COLUMNS count the reference as WRITTEN — `ROWS(A1:A10)` is 10 on an empty
 * sheet — or the shape of an array (`ROWS(SEQUENCE(4))` is 4).
 */
function position(name: string, args: Node[], ctx: EvalCtx): Cell | Vec {
  if (name === 'ISREF') {
    let a: Node | undefined = args[0]
    // (these hand on the cells they are given, not a copy of them)
    while (a?.k === 'call' && ['INDEX', 'XLOOKUP', 'IF', 'CHOOSE'].includes(a.name)) {
      if (a.name === 'INDEX' || a.name === 'XLOOKUP') { if (isErr(evalNode(a, ctx))) return false; a = a.args[a.name === 'INDEX' ? 0 : 2]; continue }
      const q = evalNode(a.args[0] ?? { k: 'lit', v: null }, ctx), c: Cell = isVec(q) ? q[0] ?? null : q, k: boolean | number | FormulaError = a.name === 'IF' ? cond(c) : num(c)
      if (isErr(k)) return false
      a = a.args[typeof k === 'boolean' ? (k ? 1 : 2) : Math.trunc(k)]
    }
    if (a?.k === 'call' && POINTERS.includes(a.name)) return isVec(evalNode(a, { ...ctx, only: true }))
    if (a?.k !== 'ref') return false
    const own = ctx.scope?.get(a.name.toLowerCase())
    if (own !== undefined) return isVec(own as Cell | Vec) && !!(own as Vec & Shaped).__at
    const v = ctx.cols.get(a.name) ?? ctx.cols.get(a.name.toLowerCase()), at = (v as Vec & Shaped | undefined)?.__at
    return !!v && (!at || (at.row + at.rows <= 1_048_576 && at.col + at.cols <= 16_384)) // (XYZ1 is past the last column)
  }
  if (name === 'SHEET') {
    const v = args.length ? placeOf(args[0], ctx) : null
    if (isErr(v)) return v
    if (!ctx.sheetNo) return ERR.value('SHEET is asked in a cell, not in a column')
    const text = isVec(v) ? undefined : v
    if (args.length && typeof text !== 'string' && !(isVec(v) && (v as Vec & Shaped).__at)) return ERR.na()
    return ctx.sheetNo(typeof text === 'string' ? text : isVec(v) ? (v as Vec & Shaped).__sheet : undefined) ?? ERR.na()
  }
  if (name === 'ISFORMULA') {
    const v = args.length ? evalNode(args[0], ctx) : null, s = isVec(v) ? v as Vec & Shaped : undefined
    if (!s?.__at || !s.__formula) return !isVec(v) && isErr(v) ? v : ERR.value('ISFORMULA asks about a cell, like ISFORMULA(B5)')
    const held: Vec & Shaped = [...s.__formula]
    held.__cols = s.__cols; held.__at = s.__at
    return s.__at.rows * s.__at.cols === 1 ? held[0] ?? false : elementwise([held], (x) => x[0] === true)
  }
  const col = name.startsWith('COLUMN')
  if (!args.length) {
    if (name === 'ROWS' || name === 'COLUMNS') return ERR.value(`${name} needs a range to measure`)
    if (!ctx.at) {
      return ERR.value(`${name}() with nothing in the brackets is the ${col ? 'column' : 'row'} of the cell ` +
        `it is typed in — a column formula has no one cell. ${name}(B5) names one.`)
    }
    return (col ? ctx.at.col : ctx.at.row) + 1
  }
  const v = placeOf(args[0], ctx)
  if (isErr(v)) return v
  const at = isVec(v) ? (v as Vec & Shaped).__at : undefined
  if (name === 'ROWS' || name === 'COLUMNS') {
    if (at) return col ? at.cols : at.rows
    if (!isVec(v)) return 1
    const s = shapeOf(v)
    return col ? s.cols : s.rows
  }
  if (!at) return ERR.value(`${name} reads where a cell is, so it needs a reference like ${name}(B5)`)
  const count = col ? at.cols : at.rows
  const first = (col ? at.col : at.row) + 1
  if (count === 1) return first
  if (count > SEQUENCE_MAX) return ERR.spill(`${name} of a whole ${col ? 'row' : 'column'} is more cells than one formula may place`)
  const out: Vec = Array.from({ length: count }, (_, i) => first + i)
  return col ? shaped(out, count) : out
}

/**
 * What an argument is asked for its PLACE. Only a pointer that stands there itself is told not to
 * read: `ROWS(UNIQUE(INDIRECT(…)))` needs the cells. The cell INDEX names is a place too.
 */
function placeOf(n: Node, ctx: EvalCtx): Cell | Vec {
  const plain = (): Cell | Vec => evalNode(n, { ...ctx, only: n.k === 'call' && POINTERS.includes(n.name) })
  // (a fourth argument is the number of an area, and there is only one: INDEX says so)
  if (n.k !== 'call' || n.name !== 'INDEX' || !n.args[0] || n.args.length > 3) return plain()
  const of = placeOf(n.args[0], ctx), s = isVec(of) ? of as Vec & Shaped : undefined
  if (!s?.__at) return plain()
  const [i, j] = [1, 2].map((k) => { const a = n.args[k] && n.args[k].k !== 'missing' ? evalNode(n.args[k], { ...ctx, only: false }) : 0, x = num(isVec(a) ? a[0] ?? null : a); return isErr(x) || (isVec(a) && a.length > 1) ? -1 : Math.trunc(x) })
  // (of a single row the one number is the column)
  const flat = s.__at.rows === 1 && n.args.length < 3, r = flat ? 0 : i, c = flat ? i : j
  if (i < 0 || j < 0 || r > s.__at.rows || c > s.__at.cols) return plain()
  const out: Vec & Shaped = []
  out.__at = { row: s.__at.row + Math.max(0, r - 1), col: s.__at.col + Math.max(0, c - 1), rows: r ? 1 : s.__at.rows, cols: c ? 1 : s.__at.cols }
  out.__sheet = s.__sheet
  return out
}

/** `R2C3`, `R[-1]C` and `R` as A1 writes them, seen from the cell `at`; null for what is none. */
function fromR1C1(text: string, at: { row: number; col: number }): string | null {
  const bang = text.lastIndexOf('!'), sheet = text.slice(0, bang + 1)
  const one = (s: string): string | null => {
    const m = /^(?:R(\d+|\[-?\d+\])?)?(?:C(\d+|\[-?\d+\])?)?$/i.exec(s)
    if (!m || !s) return null
    const n = (x: string | undefined, here: number): number => (x === undefined ? here : x[0] === '[' ? here + Number(x.slice(1, -1)) : Number(x) - 1)
    const r = /^R/i.test(s) ? n(m[1], at.row) : -1, c = /C(?:\d|\[|$)/i.test(s) ? n(m[2], at.col) : -1
    if ((/^R/i.test(s) && r < 0) || (/C/i.test(s) && c < 0)) return null
    return r < 0 ? `${colToLetters(c)}:${colToLetters(c)}` : c < 0 ? `${r + 1}:${r + 1}` : `${colToLetters(c)}${r + 1}`
  }
  const parts = text.slice(bang + 1).split(':').map((x) => one(x.trim()))
  if (parts.length > 2 || parts.some((x) => x === null)) return null
  const whole = parts.map((x) => x!.split(':')), kind = (x: string[]): string => (x.length < 2 ? 'cell' : /\d/.test(x[0]) ? 'row' : 'column')
  if (whole.length === 2 && kind(whole[0]) !== kind(whole[1])) return null
  return `${sheet}${whole.length === 2 && whole[0].length === 2 ? `${whole[0][0]}:${whole[1][0]}` : parts.join(':')}`
}

/** INDIRECT and OFFSET: the cells they point to, as if they had been written there. */
function pointed(name: string, args: Node[], ctx: EvalCtx): Cell | Vec {
  if (!ctx.refer) return ERR.value(`${name} works in a cell, not in the formula of a column`)
  const one = (i: number): Cell => { const n = args[i], v = !n || n.k === 'missing' ? null : evalNode(n, { ...ctx, only: false }); return isVec(v) ? (v.length === 1 || !v.length ? v[0] ?? null : ERR.value(`${name} takes one value here, not a list`)) : v }
  const has = (i: number): boolean => !!args[i] && args[i].k !== 'missing'
  if (name === 'INDIRECT') {
    const t = one(0), a1 = has(1) ? cond(one(1)) : args.length > 1 ? false : true
    if (isErr(t)) return t
    if (isErr(a1)) return a1
    const text = str(t).trim(), to = a1 ? text : fromR1C1(text, ctx.at ?? { row: 0, col: 0 }) ?? (/^\$?[a-z]{1,3}\$?\d+$|:/i.test(text.slice(text.lastIndexOf('!') + 1)) ? null : text) // (a name is a name in both)
    return to ? ctx.refer(to, ctx.only === true) : new FormulaError(REF, `“${text}” is no address`)
  }
  if (!args[0]) return ERR.value('OFFSET starts from a cell')
  const from = placeOf(args[0], ctx)
  if (isErr(from)) return from
  const s = isVec(from) ? from as Vec & Shaped : undefined
  if (!s?.__at) return ERR.value('OFFSET starts from a cell, like OFFSET(B2, 1, 0)')
  const n = [1, 2, 3, 4].map((i) => (has(i) ? num(one(i)) : i === 3 ? s.__at!.rows : i === 4 ? s.__at!.cols : 0)), bad = n.find(isErr)
  if (bad) return bad
  const [dr, dc, h, w] = (n as number[]).map(Math.trunc)
  // (a height of -3 is three rows upwards)
  const r0 = s.__at.row + dr + Math.min(0, h + 1), c0 = s.__at.col + dc + Math.min(0, w + 1), r1 = r0 + Math.abs(h) - 1, c1 = c0 + Math.abs(w) - 1
  if (!h || !w || r0 < 0 || c0 < 0 || r1 >= 1_048_576 || c1 >= 16_384) return new FormulaError(REF, 'that is past the edge of the sheet')
  const one1 = r0 === r1 && c0 === c1 // (one cell is written as one, not as a range of one: a blank one is looked up otherwise)
  return ctx.refer(`${s.__sheet === undefined ? '' : `${quoteSheet(s.__sheet)}!`}${colToLetters(c0)}${r0 + 1}${one1 ? '' : `:${colToLetters(c1)}${r1 + 1}`}`, ctx.only === true)
}

/** The errors of INDIRECT and OFFSET that led nowhere, however they are handed on (LET, IF). */
const LOST = new WeakSet<FormulaError>()
/** An argument that is asked for cells and comes to an error: is it a place that is none, and not a cell with an error in it? */
const lostPlace = (n: Node, v: FormulaError): boolean => (n.k === 'call' && POINTERS.includes(n.name)) || (LOST.has(v) && (n.k === 'ref' || (n.k === 'call' && ['IF', 'IFS', 'CHOOSE', 'SWITCH', 'LET'].includes(n.name))))

/** The functions that take a list of references, one after the other: from which argument on. */
const EACH: Record<string, number> = { SUBTOTAL: 1, COUNTBLANK: 0, N: 0, T: 0, SUMIF: 0, COUNTIF: 0, AVERAGEIF: 0, SUMIFS: 0, COUNTIFS: 0, AVERAGEIFS: 0, MINIFS: 0, MAXIFS: 0 }

/**
 * `SUMIF(INDIRECT("'" & H1:H3 & "'!A:A"), 8)` is three sums, and `SUBTOTAL(9, OFFSET(A1, ROW(1:3) - 1, 0))`
 * three totals: one for each place INDIRECT or OFFSET is given. Where no list is given, `once` is the
 * call with what is worked out already in it: one inside the other would be worked out twice at each step.
 */
function eachPlace(node: Node & { k: 'call' }, ctx: EvalCtx): { made: Cell | Vec } | { once: Node & { k: 'call' } } | null {
  const from = EACH[node.name]
  if (from === undefined || !ctx.refer || !node.args.some((a, i) => i >= from && a.k === 'call' && POINTERS.includes(a.name))) return null
  const lists: Vec[] = [], held: Node[] = [], put: ((xs: Cell[], whole?: boolean) => Node)[] = [], family = CONDITIONAL.has(node.name) || MULTI.has(node.name)
  let many = false
  const slot = (n: Node, pointer: boolean): ((xs: Cell[], whole?: boolean) => Node) => {
    if (n.k === 'missing' || n.k === 'lit') return () => n
    const v = evalNode(n, { ...ctx, only: false })
    if (!isVec(v)) return () => ({ k: 'lit', v })
    if (v.length !== 1) many ||= pointer
    const i = lists.push(v) - 1
    held.push({ k: 'val', v })
    return (xs, whole) => (whole ? held[i] : { k: 'lit', v: xs[i] ?? null })
  }
  node.args.forEach((a, i) => {
    if (i >= from && a.k === 'call' && POINTERS.includes(a.name)) {
      const inner = a.args.map((x, j) => (a.name === 'OFFSET' && !j ? () => x : slot(x, true)))
      put.push((xs, whole) => ({ ...a, args: inner.map((f) => f(xs, whole)) }))
    } else if (family && (MULTI.has(node.name) && !node.name.startsWith('COUNT') ? i > 0 && i % 2 === 0 : i % 2 === 1)) put.push(slot(a, false)) // (a criterion goes with its place)
    else put.push(() => a)
  })
  if (!many) return { once: { ...node, args: put.map((f) => f([], true)) } }
  const on: string[] = []
  const out = elementwise(lists, (xs) => {
    try { const v = evalNode({ ...node, args: put.map((f) => f(xs)) }, { ...ctx, only: false }); return isVec(v) ? v[0] ?? null : v } catch (e) {
      if (!(e instanceof Wait)) throw e
      for (const k of e.on) on.push(k) // (all that has to come first, at once)
      return null
    }
  })
  if (on.length) throw new Wait([...new Set(on)])
  return { made: out }
}

/**
 * XMATCH's search. `mode` 0 is an exact match (case ignored), -1 the exact
 * value or else the next SMALLER, 1 the exact value or else the next LARGER,
 * 2 a wildcard match (`?`, `*`, `~`). `dir` 1 searches first-to-last, -1
 * last-to-first; the binary modes (2, -2) search the same way as 1 and -1 —
 * on the sorted data they are meant for, the answer is the same.
 *
 * Only values of the SAME kind compete for "next smaller": a number is never
 * the next value after a word.
 */
function xmatch(hay: Vec, needle: Cell, mode: number, dir: number): number {
  const n = hay.length
  const idx = (k: number): number => (dir < 0 ? n - 1 - k : k)
  if (mode === 0 || mode === 2) {
    const g = mode === 2 && typeof needle === 'string' ? globOf(needle) : null
    for (let k = 0; k < n; k++) {
      const i = idx(k)
      const x = hay[i]
      if (isErr(x)) continue
      if (g ? typeof x === 'string' && x !== '' && globAt(g, x.toLowerCase()) && numberIn(x) === null : (x == null) === (needle == null) && compareValues(x, needle) === 0) return i
    }
    return -1
  }
  const kind = sortClass(needle)
  let best = -1
  for (let k = 0; k < n; k++) {
    const i = idx(k)
    const x = hay[i]
    if (sortClass(x) !== kind) continue
    const c = sortCompare(x, needle, 1)
    if (c === 0) return i
    if (mode < 0 ? c > 0 : c < 0) continue
    if (best < 0 || (mode < 0 ? sortCompare(x, hay[best], 1) > 0 : sortCompare(x, hay[best], 1) < 0)) best = i
  }
  return best
}

/** The aggregates that count raw entries rather than numbers — they see every arg as given. */
const RAW_COUNT = new Set(['COUNTA', 'COUNTBLANK', 'COUNTUNIQUE'])

/**
 * An aggregate's arguments, ALL of them, as the one vector it reduces.
 *
 * ALL of them: this read `node.args[0]` and nothing else, so `SUM(1, 2, 3)`
 * was 1 and `SUM(A1:A2, A3)` left A3 out — a total with a piece missing and
 * nothing on screen to say so.
 *
 * Rules 1 and 2 above `num`: a range (any vector — a reference, a column, an
 * array result) goes in as it is and `numbersIn` takes only its numbers; a
 * value written directly is coerced here, so `SUM(1, "5", TRUE)` is 7 and
 * `SUM(1, "abc")` is #VALUE!, as in Excel. COUNT does not count a direct value
 * that will not read; it does not fail on one either.
 */
function aggArgs(name: string, args: Node[], ctx: EvalCtx): Vec | FormulaError {
  const out: Vec = []
  for (const a of args) {
    let v = evalNode(a, ctx)
    // (a blank that UNIQUE hands on is one of its items)
    if (name === 'COUNTA' && ctx.array && isVec(v) && a.k === 'call' && ['UNIQUE', 'SORT', 'SORTBY', 'FILTER'].includes(a.name)) v = v.map((x) => x ?? 0)
    // the common case, one range, is handed over as it is — no copy of 400k cells
    if (args.length === 1 && isVec(v)) return name === 'SUM' && !tailOf(v) ? v : whole(v) as Vec
    if (isVec(v)) {
      const all = name === 'SUM' && !tailOf(v) ? v : whole(v) as Vec
      for (const x of all) out.push(x)
      continue
    }
    if (RAW_COUNT.has(name) || isErr(v) || v === null || typeof v === 'number') { out.push(v); continue }
    const n = num(v)
    if (isErr(n)) {
      if (name === 'COUNT') continue
      return n
    }
    out.push(n)
  }
  return out
}

// --- LET, LAMBDA and the functions that take one ------------------------------
//
// NAMES, NOT CELLS. `LET(x, A1*2, x+1)` binds `x` for the brackets it is
// written in, and `LAMBDA(x, x+1)` is a function made of the same parts. The
// whole mechanism is one map on the context (`EvalCtx.scope`), read before
// the column names, so a bound name shadows everything outside it, as Excel's
// does — and a new map per LET or call, so nothing leaks out of the brackets.
//
// A LAMBDA IS NEVER A CELL. Excel shows `#CALC!` for a lambda that reaches a
// cell without being called, and that is the only thing a cell can do with
// one; so a lambda is not a `Cell` here at all. It exists only where a function
// is EXPECTED — the last argument of MAP and its family, the value of a LET
// name, or straight after itself in brackets — and `lambdaOf` is the one
// reader of those three places.

/** Excel's own limit on nesting is a stack; this is ours, far past any real formula. */
const LAMBDA_DEPTH = 1000

/** The helper functions, which take a LAMBDA as their last argument. */
const HELPERS = ['MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY']

/** Functions whose arguments are NAMES or functions, dispatched on the nodes. */
const BINDERS = ['LET', 'LAMBDA', ...HELPERS]

const uncalled = (): FormulaError =>
  new FormulaError('#CALC!', 'a LAMBDA is a function, not a value — call it with brackets after it, LAMBDA(x, x+1)(2), or hand it to MAP')

const notLambda = (fn: string): FormulaError =>
  ERR.value(`${fn} needs a LAMBDA as its last argument, such as LAMBDA(x, x*2)`)

/**
 * The name a LET or LAMBDA binds, or why it cannot bind it. A reference
 * (`A1`, which cellformula.ts has already turned into a generated `_a1_` name)
 * is refused, as Excel refuses it: a name that looks like a cell would read the
 * cell on one line and the name on the next.
 */
function bindable(n: Node, fn: string): string | FormulaError {
  if (n.k !== 'ref' || n.name.startsWith('_a1_') || n.name.includes('.')) {
    return ERR.name(`${fn}: a name must be a word that is not a cell address`)
  }
  return n.name.toLowerCase()
}

/** A function where one is expected — a LAMBDA, a LET name holding one, or a built-in's name. */
function lambdaOf(n: Node, ctx: EvalCtx): Lambda | FormulaError {
  if (n.k === 'call' && n.name === 'LAMBDA') return makeLambda(n, ctx)
  if (n.k === 'ref') {
    const own = ctx.scope?.get(n.name.toLowerCase())
    if (own instanceof Lambda) return own
    if (own === undefined && FUNCTIONS.includes(n.name.toUpperCase()) && !BINDERS.includes(n.name.toUpperCase())) {
      return new Lambda([], null, ctx, n.name.toUpperCase())
    }
  }
  if (n.k === 'call' && n.name === 'LET') {
    const r = letScope(n, ctx)
    if (isErr(r)) return r
    return lambdaOf(n.args[n.args.length - 1], r)
  }
  const v = evalNode(n, ctx)
  return isErr(v) ? v : ERR.value('that is a value, not a function — only a LAMBDA can be called')
}

function makeLambda(n: Node & { k: 'call' }, ctx: EvalCtx): Lambda | FormulaError {
  if (!n.args.length) return ERR.value('LAMBDA needs a calculation as its last argument')
  const params: string[] = []
  for (const a of n.args.slice(0, -1)) {
    const name = bindable(a, 'LAMBDA')
    if (isErr(name)) return name
    if (params.includes(name)) return ERR.value(`LAMBDA names "${name}" twice`)
    params.push(name)
  }
  const body = n.args[n.args.length - 1]
  if (body.k === 'missing') return ERR.value('LAMBDA needs a calculation as its last argument')
  return new Lambda(params, body, ctx)
}

/**
 * Call a LAMBDA. The arguments must number exactly the parameters — Excel's
 * `#VALUE!` otherwise. The body sees the scope it was WRITTEN in plus its own
 * parameters, never the caller's names: `LET(x, 1, f, LAMBDA(y, x+y), LET(x, 100, f(1)))`
 * is 2.
 */
function invoke(f: Lambda, args: Array<Cell | Vec>, caller: EvalCtx): Cell | Vec {
  const depth = (caller.depth ?? 0) + 1
  if (depth > LAMBDA_DEPTH) return new FormulaError('#NUM!', 'LAMBDA calls nested too deep')
  if (f.builtin) {
    const node: Node = { k: 'call', name: f.builtin, args: args.map((v) => ({ k: 'val', v })) }
    return evalNode(node, { ...f.ctx, depth })
  }
  if (args.length !== f.params.length) {
    return ERR.value(`this LAMBDA takes ${f.params.length} value${f.params.length === 1 ? '' : 's'} and was given ${args.length}`)
  }
  const scope = new Map(f.ctx.scope ?? [])
  f.params.forEach((p, i) => scope.set(p, args[i] === undefined ? null : args[i]))
  return evalNode(f.body!, { ...f.ctx, scope, depth })
}

/** The context inside a LET, with every name bound in order — or the first error in a name. */
function letScope(n: Node & { k: 'call' }, ctx: EvalCtx): EvalCtx | FormulaError {
  if (n.args.length < 3 || n.args.length % 2 === 0) {
    return ERR.value('LET takes pairs of a name and a value, and then a calculation: LET(x, 2, x*10)')
  }
  const scope = new Map(ctx.scope ?? [])
  const inner: EvalCtx = { ...ctx, scope }
  for (let i = 0; i + 1 < n.args.length; i += 2) {
    const name = bindable(n.args[i], 'LET')
    if (isErr(name)) return name
    const vn = n.args[i + 1]
    // A value that IS a function is bound as one, so `f(2)` can call it.
    const fn = vn.k === 'call' && vn.name === 'LAMBDA' ? makeLambda(vn, inner)
      : vn.k === 'ref' && inner.scope?.get(vn.name.toLowerCase()) instanceof Lambda ? lambdaOf(vn, inner)
        : null
    if (fn && isErr(fn)) return fn
    const v = fn ?? evalNode(vn, inner)
    scope.set(name, v === undefined ? null : v)
  }
  return inner
}

/** One result of a lambda that must be ONE value: a 1×1 array is its value, anything wider is `#CALC!`. */
const single = (v: Cell | Vec, fn: string): Cell => {
  if (!isVec(v)) return v === undefined ? null : v
  if (v.length === 1) return v[0] ?? null
  return new FormulaError('#CALC!', `${fn}'s LAMBDA must return one value for each call, and returned ${v.length} — an array of arrays is not something a sheet can show`)
}

function helper(name: string, node: Node & { k: 'call' }, ctx: EvalCtx): Cell | Vec {
  const args = node.args
  if (!args.length) return notLambda(name)
  const f = lambdaOf(args[args.length - 1], ctx)
  if (isErr(f)) return f
  const vals = args.slice(0, -1).map((a) => evalNode(a, ctx))
  const arity = (n: number): FormulaError | null =>
    (!f.builtin && f.params.length !== n
      ? ERR.value(`${name}'s LAMBDA must take ${n} value${n === 1 ? '' : 's'}; this one takes ${f.params.length}`)
      : null)
  if (name === 'MAP') {
    if (!vals.length) return ERR.value('MAP needs an array to map over')
    const bad = arity(vals.length)
    if (bad) return bad
    const gs = vals.map((v) => gridOf(v))
    // Excel's broadcast: the widest and the tallest win, a single row or
    // column is repeated across, and anything else short is #N/A.
    const rows = Math.max(...gs.map((g) => g.rows))
    const cols = Math.max(...gs.map((g) => g.cols))
    const pick = (g: Grid2, r: number, c: number): Cell => {
      const rr = g.rows === 1 ? 0 : r
      const cc = g.cols === 1 ? 0 : c
      return rr < g.rows && cc < g.cols ? g.at(rr, cc) : ERR.na()
    }
    return fromGrid(rows, cols, (r, c) => single(invoke(f, gs.map((g) => pick(g, r, c)), ctx), name))
  }
  if (name === 'REDUCE' || name === 'SCAN') {
    if (vals.length !== 2) return ERR.value(`${name}(initial_value, array, LAMBDA(accumulator, value, …))`)
    const bad = arity(2)
    if (bad) return bad
    let acc: Cell | Vec = vals[0] === undefined ? null : vals[0]
    const g = gridOf(vals[1])
    const out: Vec = []
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        acc = invoke(f, [acc, g.at(r, c)], ctx)
        if (name === 'SCAN') { acc = single(acc, name); out.push(acc) }
      }
    }
    return name === 'SCAN' ? shaped(out, g.cols) : acc
  }
  if (name === 'BYROW' || name === 'BYCOL') {
    if (vals.length !== 1) return ERR.value(`${name}(array, LAMBDA(${name === 'BYROW' ? 'row' : 'column'}, …))`)
    const bad = arity(1)
    if (bad) return bad
    const g = gridOf(vals[0])
    if (name === 'BYROW') {
      return fromGrid(g.rows, 1, (r) => single(invoke(f, [fromGrid(1, g.cols, (_, c) => g.at(r, c))], ctx), name))
    }
    return fromGrid(1, g.cols, (_, c) => single(invoke(f, [fromGrid(g.rows, 1, (r) => g.at(r, c))], ctx), name))
  }
  // MAKEARRAY(rows, columns, LAMBDA(r, c, …))
  if (vals.length !== 2) return ERR.value('MAKEARRAY(rows, columns, LAMBDA(row, column, …))')
  const bad = arity(2)
  if (bad) return bad
  const r = num(vals[0] as Cell)
  const c = num(vals[1] as Cell)
  if (isErr(r)) return r
  if (isErr(c)) return c
  const rows = Math.trunc(r)
  const cols = Math.trunc(c)
  if (rows < 1 || cols < 1) return ERR.value('MAKEARRAY counts rows and columns from 1')
  if (rows * cols > SEQUENCE_MAX) return ERR.spill(`MAKEARRAY(${rows}, ${cols}) is more cells than one formula may place`)
  return fromGrid(rows, cols, (i, j) => single(invoke(f, [i + 1, j + 1], ctx), name))
}

/** Which arguments of a function over ranges are one value each. */
const RAW_ONE: Record<string, number[]> = {
  LARGE: [1], SMALL: [1], PERCENTILE: [1], 'PERCENTILE.INC': [1], QUARTILE: [1], 'QUARTILE.INC': [1],
  RANK: [0], 'RANK.EQ': [0], 'RANK.AVG': [0], PERCENTRANK: [1], 'PERCENTRANK.INC': [1], NPV: [0], XNPV: [0],
}
/** Functions that look at an error instead of passing it on. */
const ERROR_OK = new Set(['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH', 'CHOOSE', 'ISERROR', 'ISERR', 'ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISNA', 'ISLOGICAL', 'ISNONTEXT', 'TYPE', 'ERROR.TYPE'])
const LOGICAL = new Set(['AND', 'OR', 'XOR'])

/** AND, OR and XOR in a cell: one answer from every condition in every range. Text and
 *  blanks in a range are passed over; with no condition left there is no answer. */
function logicOver(name: string, a: Array<Cell | Vec>): Cell {
  const seen: Cell[] = []
  for (const v of a) {
    if (!isVec(v)) { seen.push(v); continue }
    for (const x of v) if (isErr(x) || typeof x === 'boolean' || numberIn(x) !== null) seen.push(x)
    // …and of the empty end of `A1:A9<>""`, once (XOR counts, so it needs them all)
    const t = tailOf(v)
    if (t !== null && (v as Vec & Shaped).__full) { if (name === 'XOR') return logicOver(name, a.map(whole)); seen.push(t) }
  }
  return seen.length ? SCALAR[name](seen) : ERR.value(`${name} was given nothing that is TRUE or FALSE`)
}

/**
 * IF and the others that CHOOSE one of their arguments, when there is one question to
 * decide it: the branch taken is the answer as it is, a whole range too, and the others are
 * not worked out. Undefined when the question is a list, which goes row by row.
 */
const BRANCHING = new Set(['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH', 'CHOOSE'])
function branch(name: string, args: Node[], ctx: EvalCtx): { v: Cell | Vec } | { known: Map<number, Cell | Vec> } {
  const known = new Map<number, Cell | Vec>()
  const ask = (i: number): Cell | Vec => { const v = evalNode(args[i], ctx); known.set(i, v); return v }
  const got = branchOf()
  return got === undefined ? { known } : { v: got }

  function branchOf(): Cell | Vec | undefined {
  const single = (v: Cell | Vec): { v: Cell } | null => (!isVec(v) ? { v } : ctx.array && v.length === 1 && writtenSize(v) === '1x1' ? { v: v[0] ?? null } : null)
  const take = (n: Node | undefined, dflt: Cell): Cell | Vec => (n ? (n.k === 'missing' ? 0 : evalNode(n, ctx)) : dflt)
  if (!args.length) return undefined
  if (name === 'IF') {
    const q = single(ask(0))
    if (!q) return undefined
    const c = cond(q.v)
    return isErr(c) ? c : c ? take(args[1], true) : take(args[2], false)
  }
  if (name === 'IFS') {
    for (let i = 0; i + 1 < args.length; i += 2) {
      const q = single(ask(i))
      if (!q) return undefined
      const c = cond(q.v)
      if (isErr(c)) return c
      if (c) return take(args[i + 1], 0)
    }
    return ERR.na()
  }
  const first = ask(0), q = single(first)
  if (!q) return undefined
  if (name === 'IFERROR' || name === 'IFNA') return isErr(q.v) && (name === 'IFERROR' || q.v.code === '#N/A') ? take(args[1], 0) : first
  if (isErr(q.v)) return q.v
  if (name === 'CHOOSE') {
    const n = num(q.v)
    if (isErr(n)) return n
    const k = Math.trunc(n)
    return k >= 1 && k < args.length ? take(args[k], 0) : SCALAR.CHOOSE(args.map((_, i) => (i ? null : q.v)))
  }
  for (let i = 1; i + 1 < args.length; i += 2) {
    const x = single(ask(i))
    if (!x) return undefined
    if (!isErr(x.v) && compareValues(q.v, x.v) === 0) return take(args[i + 1], 0)
  }
  return args.length % 2 === 0 ? take(args[args.length - 1], 0) : ERR.na()
  }
}

/** MATCH, VLOOKUP, HLOOKUP, LOOKUP, INDEX, XLOOKUP and XMATCH. */
function lookup(name: string, a: Array<Cell | Vec>, ctx: EvalCtx): Cell | Vec {
  const bad = a.find((v, i) => !isVec(v) && isErr(v) && !(name === 'XLOOKUP' && i === 3))
  if (bad) return bad as FormulaError
  const single = (v: Cell | Vec | undefined): Cell => (isVec(v) ? v[0] ?? null : v ?? null)
  /** once for each thing to find; a list of them gives a list */
  const each = (f: (x: Cell) => Cell): Cell | Vec => {
    const v = a[0] ?? null
    if (isVec(v) && v.length !== 1) lifted.n++
    return isVec(v) && (v.length !== 1 || !ctx.array) ? carryShape(v.map(f), v) : f(single(v))
  }
  const many = isVec(a[0]) && a[0].length > 8
  const line = (g: Grid2): Vec => Array.from({ length: g.rows * g.cols }, (_, i) => g.at(Math.floor(i / g.cols), i % g.cols))

  if (name === 'MATCH') {
    const g = gridOf(a[1]), t = a.length > 2 ? num(single(a[2])) : 1
    if (isErr(t)) return t
    if (g.rows > 1 && g.cols > 1) return ERR.na()
    const hay = asVec(a[1])
    const find = many && t === 0 ? exactly(hay) : null
    return each((x) => { const i = find && !isErr(x) ? find(x) ?? matchAt(hay, x, 0) : matchAt(hay, x, Math.sign(t)); return isErr(i) ? i : i + 1 })
  }
  if (name === 'INDEX') {
    const g = gridOf(a[0], true)
    if (a[3] !== undefined && num(single(a[3])) !== 1) return new FormulaError(REF, 'there is one area')
    const lists = [a[1], a[2]].some((v) => isVec(v) && v.length !== 1)
    const pick = (r0: Cell, c0: Cell | undefined): Cell | Vec => {
      let r = num(r0), c = c0 === undefined ? 0 : num(c0)
      if (isErr(r)) return r
      if (isErr(c)) return c
      r = Math.trunc(r); c = Math.trunc(c)
      // one number, into a single row: it counts along it
      if (c0 === undefined && g.rows === 1) { c = r; r = 1 }
      if (r < 0 || c < 0) return ERR.value('INDEX counts rows and columns from 1')
      if (r > g.rows || c > g.cols) return new FormulaError(REF, 'index is outside the range')
      if (r && (c || g.cols === 1)) return g.at(r - 1, c ? c - 1 : 0)
      if (c && g.rows === 1) return g.at(0, c - 1)
      return fromGrid(r ? 1 : g.rows, c ? 1 : g.cols, (i, j) => g.at(r ? r - 1 : i, c ? c - 1 : j), 'INDEX')
    }
    if (!lists) return pick(single(a[1]), a[2] === undefined ? undefined : single(a[2]))
    const cell = (x: Cell[]): Cell => { const v = pick(x[0], a[2] === undefined ? undefined : x[1]); return isVec(v) ? v[0] ?? null : v }
    return elementwise([a[1], a[2] ?? null], cell)
  }
  if (name === 'XMATCH' || name === 'XLOOKUP') {
    const look = name === 'XLOOKUP', from = look ? 4 : 2
    const mode = a[from] === undefined ? 0 : num(single(a[from])), dir = a[from + 1] === undefined ? 1 : num(single(a[from + 1]))
    if (isErr(mode)) return mode
    if (isErr(dir)) return dir
    if (![0, -1, 1, 2].includes(mode)) return ERR.value(`${name}'s match_mode is 0, -1, 1 or 2`)
    if (![1, -1, 2, -2].includes(dir)) return ERR.value(`${name}'s search_mode is 1, -1, 2 or -2`)
    const hg = gridOf(a[1])
    if (hg.rows > 1 && hg.cols > 1) return ERR.value(`${name} looks along one row or one column`)
    const find = finder(line(hg), mode, dir, many)
    if (!look) return each((x) => { if (isErr(x)) return x; const i = find(x); return i < 0 ? ERR.na() : i + 1 })
    const g = gridOf(a[2]), down = hg.cols === 1
    if ((down ? g.rows : g.cols) !== (down ? hg.rows : hg.cols)) return ERR.value('XLOOKUP needs as many answers as places to look')
    const miss = (): Cell | Vec => (a[3] === undefined ? ERR.na() : a[3])
    const listed = isVec(a[0]) && (a[0].length !== 1 || !ctx.array)
    if (listed) return each((x) => { if (isErr(x)) return x; const i = find(x); return i < 0 ? single(miss()) : down ? g.at(i, 0) : g.at(0, i) })
    const x = single(a[0])
    if (isErr(x)) return x
    const i = find(x)
    if (i < 0) return miss()
    // a table of answers gives the whole row (or column)
    if (down ? g.cols === 1 : g.rows === 1) return down ? g.at(i, 0) : g.at(0, i)
    return down ? fromGrid(1, g.cols, (_, c) => g.at(i, c)) : fromGrid(g.rows, 1, (r) => g.at(r, i))
  }
  if (name === 'LOOKUP') {
    const g = gridOf(a[1])
    // over a table: its longer side is searched, and the far edge answers
    const wide = g.cols > g.rows, table = g.rows > 1 && g.cols > 1
    const hay = !table ? asVec(a[1]) : wide ? line({ rows: 1, cols: g.cols, at: g.at }) : line({ rows: g.rows, cols: 1, at: g.at })
    const ans = a[2] !== undefined ? asVec(a[2]) : !table ? hay : wide ? line({ rows: 1, cols: g.cols, at: (_, c) => g.at(g.rows - 1, c) }) : line({ rows: g.rows, cols: 1, at: (r) => g.at(r, g.cols - 1) })
    return each((x) => { const i = matchAt(hay, x, 1); return isErr(i) ? i : ans[i] ?? null })
  }
  // VLOOKUP(value, table, column, [near]) and the same turned on its side
  const v = name === 'VLOOKUP', g = gridOf(a[1])
  const near = a[3] === undefined ? true : cond(single(a[3]))
  if (isErr(near)) return near
  const size = v ? g.cols : g.rows, held = asVec(a[1]), q = shapeOf(held)
  // (searched in the cells there are, not to the end of the sheet)
  const hay: Vec = held.length ? Array.from({ length: v ? q.rows : q.cols }, (_, i) => cellAt(held, v ? i : 0, v ? 0 : i)) : []
  const find = many && !near ? exactly(hay) : null
  const get = (x: Cell, k0: Cell): Cell => {
    const n = num(k0)
    if (isErr(n)) return n
    const k = Math.trunc(n)
    if (k < 1) return ERR.value(`${name} counts from 1`)
    if (k > size) return new FormulaError(REF, `${v ? 'column' : 'row'} ${k} is outside a ${size}-${v ? 'column' : 'row'} range`)
    const i = find && !isErr(x) ? find(x) ?? matchAt(hay, x, 0) : matchAt(hay, x, near ? 1 : 0)
    return isErr(i) ? i : v ? g.at(i, k - 1) : g.at(k - 1, i)
  }
  return isVec(a[2]) && a[2].length !== 1 ? elementwise([a[0], a[2]], (x) => get(x[0], x[1])) : each((x) => get(x, single(a[2])))
}
/** An index of a list for many exact searches in it; null for what it cannot answer. */
function exactly(hay: Vec): (x: Cell) => number | FormulaError | null {
  const at = new Map<string, number>()
  for (let i = 0; i < hay.length; i++) { const v = hay[i]; if (v == null || isErr(v)) continue; const k = exactKey(v); if (!at.has(k)) at.set(k, i) }
  return (x) => (typeof x === 'string' && hasWild(x) ? null : at.get(exactKey(x ?? 0)) ?? ERR.na())
}

function callFn(node: Node & { k: 'call' }, ctx: EvalCtx): Cell | Vec {
  const v = callOf(node, ctx)
  // no number that is not one is ever an answer
  if (typeof v === 'number') return finite(v)
  if (isVec(v)) for (let i = 0; i < v.length; i++) if (typeof v[i] === 'number' && !Number.isFinite(v[i])) return carryShape(v.map((x) => (typeof x === 'number' ? finite(x) : x)), v)
  return v
}
function callOf(node: Node & { k: 'call' }, ctx: EvalCtx): Cell | Vec {
  const name = node.name
  if (EMPTY_IS_ZERO.includes(name) && node.args.some((a) => a.k === 'missing')) {
    node = { ...node, args: node.args.map((a) => (a.k === 'missing' ? { k: 'lit', v: null } : a)) }
  }
  // An empty argument where dash would read it differently from Excel — see EMPTY_ARG_OK.
  if (!EMPTY_ARG_OK.has(name) && node.args.some((a) => a.k === 'missing')) {
    return ERR.value(`dash does not read an empty argument to ${name} yet`)
  }

  // A LET name holding a LAMBDA is called by name — `LET(f, LAMBDA(x, x*2), f(4))`.
  const own = ctx.scope?.get(name.toLowerCase())
  if (own instanceof Lambda) return invoke(own, node.args.map((a) => evalNode(a, ctx)), ctx)
  if (name === 'LET') {
    const inner = letScope(node, ctx)
    if (isErr(inner)) return inner
    return evalNode(node.args[node.args.length - 1], inner)
  }
  if (name === 'LAMBDA') {
    const f = makeLambda(node, ctx)
    return isErr(f) ? f : uncalled()
  }
  if (HELPERS.includes(name)) return helper(name, node, ctx)
  if (BRANCHING.has(name)) {
    const b = branch(name, node.args, ctx)
    if (!('known' in b)) return b.v
    // a list of questions, already worked out: worked out again, each IF inside another doubled
    if (b.known.size) node = { ...node, args: node.args.map((a, i) => (b.known.has(i) ? { k: 'val', v: b.known.get(i)! } : a)) }
  }
  if (LOGICAL.has(name) && !ctx.loose) {
    const a = node.args.map((x) => evalNode(x, ctx))
    if (ctx.array) return logicOver(name, a)
    const n = Math.max(-1, ...a.map((v) => (isVec(v) ? v.length : -1)))
    if (n >= 0) return Array.from({ length: n }, (_, i) => logicOver(name, a.map((v) => (isVec(v) ? [v[i] ?? null] : v))))
    return logicOver(name, a)
  }

  if (name === 'RAND' || name === 'RANDBETWEEN') {
    if (!ctx.rand) return ERR.value(`${name} works in a cell, not in the formula of a column`)
    if (name === 'RAND') return ctx.rand()
    const [a, b] = [0, 1].map((i) => { const v = node.args[i] ? evalNode(node.args[i], ctx) : null; return num(isVec(v) ? v[0] ?? null : v) })
    if (isErr(a)) return a
    if (isErr(b)) return b
    const lo = Math.ceil(a), hi = Math.floor(b)
    return hi < lo ? NUM_ERR('the first number of RANDBETWEEN is the smaller one') : lo + Math.min(hi - lo, Math.floor(ctx.rand() * (hi - lo + 1)))
  }
  if (POINTERS.includes(name)) {
    const v = pointed(name, node.args, ctx)
    if (isVec(v) || !isErr(v)) return v
    const e = new FormulaError(v.code, v.why) // (one of its own: the error may be that of a cell)
    LOST.add(e)
    return e
  }
  const each = eachPlace(node, ctx)
  if (each && 'made' in each) return each.made
  if (each) node = each.once
  // The INSTANT is frozen in the document (`ctx.now`, UTC); the reading is the
  // viewer's own clock. It used to print the instant itself —
  // `2026-11-07T11:57:37.957Z` — and TODAY() its UTC date, which is
  // yesterday's date all evening in New York and tomorrow's all morning in
  // Tokyo.
  if (name === 'TODAY' || name === 'NOW') {
    const t = localWallClock(ctx.now ?? new Date())
    if (!t) return ERR.value('the document has no readable time to show')
    return writeTemporal(name === 'TODAY' ? { kind: 'date', days: Math.floor(t.days) } : t)
  }
  // The holidays argument is a LIST, never broadcast against; the two dates
  // are per row, so a column expression `NETWORKDAYS(Start, End)` works.
  if (WORKDAYS.includes(name)) {
    const args = node.args.map((x) => evalNode(x, ctx))
    const isWork = name.startsWith('WORKDAY')
    if (args.length < 2) return ERR.value(`${name} needs a start and an ${isWork ? 'number of days' : 'end date'}`)
    // The .INTL forms put a WEEKEND argument before the holidays.
    const intl = name.endsWith('.INTL')
    let mask: boolean[] | undefined
    if (intl) {
      const m = weekendOf(args[2])
      if (isErr(m)) return m
      mask = m
    }
    const hol = holidaySet(args[intl ? 3 : 2])
    const f = isWork ? workDay : networkDays
    const [s, e] = args
    if (!isVec(s) && !isVec(e)) return f(s, e, hol, mask)
    const width = Math.max(isVec(s) ? s.length : 0, isVec(e) ? e.length : 0)
    return carryShape(Array.from({ length: width }, (_, i) => f(at(s, i), at(e, i), hol, mask)), s, e)
  }
  // Where a reference IS, not what it holds — cellformula.ts stamps `__at`.
  if (POSITIONAL.includes(name)) return position(name, node.args, ctx)

  // CONCAT over a RANGE joins every cell of it — `CONCAT(B1:B3)` is "abc" in
  // Excel, and was spilled one letter per cell here. Only in a cell formula: in
  // a column expression `CONCAT(First, " ", Last)` is still one row at a time.
  if (name === 'CONCAT' && ctx.array) {
    let out = ''
    for (const x of node.args) {
      const v = evalNode(x, ctx)
      for (const c of isVec(v) ? v : [v]) {
        if (isErr(c)) return c
        out += str(c)
      }
    }
    return out
  }

  // A chart in a cell. Its VALUE is blank; what to draw goes out through
  // `ctx.spark`, and only for the outermost call (sparkline.ts says why).
  if (name === 'SPARKLINE') {
    // its options constant `{"charttype","column"}` is read as written, even in
    // a column expression (ARRAY_CONST_NOTE refuses a rectangle only there)
    const r = sparkSpec(node.args.map((x) => evalNode(x, x.k === 'arr' ? { ...ctx, grid: true } : ctx)))
    if ('error' in r) return ERR.value(r.error)
    if ('propagate' in r) return r.propagate as FormulaError
    if (ctx.spark && ctx.spark.root === node) ctx.spark.spec = r
    return null
  }
  // BEFORE the aggregates, and before broadcasting: these read the vectors as
  // they were BOUND — shape, view mask and all — and may hand back a rectangle.
  const shaped = SHAPED[name]
  if (shaped) { const a = node.args.map((x) => evalNode(x, ctx)); return shaped(name === 'FILTER' ? evenly(a) : a.map(TO_END.has(name) ? toEnd : whole)) }

  if (ctx.loose && (name === 'COUNTA' || name === 'ISBLANK') && node.args.length === 1) {
    const v = map1(evalNode(node.args[0], ctx), unempty)
    return name === 'COUNTA' ? AGG.COUNTA(asVec(v)) : map1(v, (x) => x == null)
  }
  if (name === 'COUNTBLANK') {
    // the cells past the last filled one are blank too
    let k = 0
    for (const x of node.args) {
      const v = evalNode(x, ctx)
      if (!isVec(v) && isErr(v) && lostPlace(x, v)) return v
      if (!isVec(v)) { if (v == null || v === '') k++; continue }
      const w = written(v), t = tailOf(v)
      k += v.filter((y) => y == null || y === '').length + (t === null || t === '' ? w.rows * w.cols - v.length : 0)
    }
    return k
  }
  if (AGG[name]) {
    const vec = aggArgs(name, node.args, ctx)
    if (isErr(vec)) return vec
    if (!COUNTING.has(name)) {
      const bad = vec.find(isErr)
      if (bad) return bad
    }
    return AGG[name](vec)
  }
  if (CONDITIONAL.has(name) || MULTI.has(name)) {
    // SUMIF(range, criterion, [sum]) but SUMIFS(sum, range, criterion, …)
    const many = MULTI.has(name), counting = name.startsWith('COUNT')
    const a = node.args.map((x) => evalNode(x, ctx))
    if (a.length < (many && !counting ? 3 : 2)) return ERR.value(`${name} needs at least one range and criterion`)
    const pairs: Pair[] = []
    // (a range that is no range: INDIRECT to nowhere. An error IN a cell is a value like others)
    const lost = a.find((v, i) => !isVec(v) && isErr(v) && lostPlace(node.args[i], v) && (many && !counting ? i === 0 || i % 2 === 1 : i % 2 === 0))
    if (lost !== undefined) return lost
    for (let i = many && !counting ? 1 : 0; i + 1 < (many ? a.length : 2); i += 2) pairs.push({ range: asVec(a[i]), crit: a[i + 1] })
    // (a list of criteria is as long as it is written, its blanks included)
    for (const p of pairs) if (isVec(p.crit)) { const w = written(p.crit); if (w.rows * w.cols > p.crit.length && w.rows * w.cols <= PAD_MAX) p.crit = padTo(p.crit, w.rows, w.cols) }
    if (many && (a.length - (counting ? 0 : 1)) % 2) return ERR.value(`${name} has a range without its criterion`)
    if (counting) return conditional(name, pairs, null, 'COUNT')
    const target = asVec(many ? a[0] : a[2] ?? a[0])
    const fn = name.startsWith('SUM') ? 'SUM' : name.startsWith('AVERAGE') ? 'AVERAGE' : name === 'MINIFS' ? 'MIN' : 'MAX'
    return conditional(name, pairs, target, fn)
  }

  if (LOOKUPS.has(name)) return lookup(name, node.args.map((x) => whole(evalNode(x, ctx))), ctx)

  const raw = RAW[name]
  if (raw) {
    // (a product with a blank or a 0 in it adds nothing, so its empty end can stay off)
    const before = lifted.n
    const given = node.args.map((x) => evalNode(x, ctx))
    // (SUMPRODUCT takes its arguments as arrays in any formula, though not an IF inside it)
    if (name === 'SUMPRODUCT' && !node.args.some(choosesInside)) lifted.n = before
    const a = given.map((v) => (name === 'SUMPRODUCT' && isVec(v) && !numberIn(tailOf(v)) ? v : TO_END.has(name) ? toEnd(v) : whole(v)))
    if (name === 'TEXTJOIN') for (let i = 2; i < a.length; i++) { const v = a[i]; if (isVec(v)) { const w = written(v); if (w.rows * w.cols <= PAD_MAX) a[i] = padTo(v, w.rows, w.cols) } }
    for (const v of a) { const bad = isVec(v) ? v.find(isErr) : v; if (isErr(bad)) return bad }
    // the arguments that are ONE value, given several: SUM(LARGE(A1:A10, {1,2,3}))
    const i = (RAW_ONE[name] ?? []).find((k) => isVec(a[k]) && (a[k] as Vec).length !== 1)
    if (i === undefined) return raw(a)
    const list = a[i] as Vec
    lifted.n++
    return carryShape(list.map((x) => raw(a.map((v, k) => (k === i ? x : v)))), list)
  }

  // Link mode (`EvalCtx.link`): HYPERLINK answers with WHERE it goes.
  const fn = name === 'HYPERLINK' && ctx.link ? HYPERLINK_TARGET : SCALAR[name]
  if (!fn) return ERR.name(name)

  const args = node.args.map((a) => evalNode(a, ctx))
  if (ctx.array && isVec(args[0] ?? null) && (name === 'TYPE' || name === 'T' || name === 'N')) {
    const v = args[0] as Vec & Shaped
    if (name === 'TYPE' && writtenSize(v) !== '1x1') return 64
    // of a range T and N take the first cell; of an array, each
    if (name !== 'TYPE' && v.__at) args[0] = v[0] ?? null
  }
  // An error in an argument is the answer, except to the functions that ask about one: read
  // as text, LEN(#N/A) was 4.
  const f = ERROR_OK.has(name) ? fn : (a: Cell[]): Cell => a.find(isErr) ?? fn(a)
  let width = -1
  for (const a of args) if (isVec(a)) width = Math.max(width, a.length)
  if (width < 0) return f(args as Cell[])
  if (!ctx.grid) return carryShape(Array.from({ length: width }, (_, i) => f(args.map((a) => at(a, i)))), ...args)
  if (width === 1 && args.every((a) => !isVec(a) || writtenSize(a) === '1x1')) return carryShape([f(args.map((a) => at(a, 0)))], ...args)
  return elementwise(args, f)
}

/**
 * THE EDGE OF THE COLUMN LANGUAGE, and the one sentence it is allowed to say
 * about the other side of it.
 *
 * `Jan!A1` in a column expression used to come back `#NAME? unknown name "Jan"`,
 * which is false in both halves: `Jan` is not unknown, it is a sheet sitting in
 * the tab strip, and the reason it cannot be used is a BOUNDARY rather than a
 * typo. An error that misdescribes itself sends the reader to fix the spelling
 * of a word that was spelled correctly.
 *
 * WHY THE BOUNDARY IS REAL and not an unimplemented feature. Everything that
 * runs through `evaluate` — a column formula, a derive step, a conditional
 * format rule — is defined over the COLUMNS OF ONE SHEET, by identity. That is
 * the whole structural claim this file's header makes: no positions, so no
 * `#REF!` class, and inserting a row changes nothing. Reaching another sheet
 * gives that back in the worst possible way:
 *
 *   · another sheet's CELL by position (`Rates!B2`) reintroduces exactly the
 *     address that moves when somebody inserts a row on a sheet the author is
 *     not looking at — into the one expression that has n rows depending on it;
 *   · another sheet's COLUMN is a JOIN, and pairing row i with row i is a join
 *     with no key, no cardinality answer and no opinion about two sheets of
 *     different lengths. dash has `join` in its step vocabulary for this, and
 *     it asks all three questions. A second, worse join hidden inside an
 *     arithmetic expression is not a feature, it is the bug report a year from
 *     now that says the numbers changed when someone sorted a different tab.
 *
 * So the answer names the boundary and both ways across it. A CELL formula on
 * this same dataset may reference another sheet — that path is positional
 * already and is bound by cellformula.ts, which resolves the workbook.
 */
const crossSheetRefusal = (src: string): FormulaError | null => {
  const named = sheetQualifiers(src)
  if (!named.length) return null
  return new FormulaError('#NAME?',
    `"${named[0].sheet}" is another sheet. This expression is computed over the ` +
    'columns of its own sheet only — a formula in a single CELL can reference ' +
    'another sheet, and a join step brings another sheet\'s rows across.')
}

/** Evaluate one column expression over `n` rows. Never throws. */
export function evaluate(src: string, ctx: EvalCtx): Vec {
  // Before parsing, because the parser has no concept of a sheet and would
  // report the qualifier as a stray word. `sheetQualifiers` is free on a source
  // with no `!` in it, which is virtually all of them.
  const crossed = crossSheetRefusal(src)
  if (crossed) return Array.from({ length: ctx.n }, () => crossed)
  let node: Node
  try { node = parse(src) } catch { return Array.from({ length: ctx.n }, () => ERR.value('could not parse')) }
  if (ctx.spark && node.k === 'call' && node.name === 'SPARKLINE') ctx.spark.root = node
  let out: Cell | Vec
  try { out = evalNode(node, ctx) } catch (e) {
    if (e instanceof Wait) throw e
    out = ERR.value(e instanceof Error ? e.message : String(e))
  }
  // A missing argument that is the whole answer (`=IF(TRUE,)`) is 0, Excel's.
  if (out === undefined) out = 0
  return isVec(out) ? out : Array.from({ length: ctx.n }, () => out as Cell)
}

// --- recalculation ----------------------------------------------------------

export interface RecalcResult {
  /** colId → computed values, for every column that has a formula */
  values: Map<string, Vec>
  /** columns in a cycle — reported, never silently zeroed */
  cycles: string[]
  order: string[]
}

/** What a cell of a dataset with a formula of its own comes to, once that is known. */
export type Fix = (colId: string, row: number) => Cell | undefined

/**
 * The cells of a dataset that are not what their column says: one corrected by hand, one
 * with its own formula. They are kept beside the columns, so whatever reads a column has to
 * ask here too, or it goes on using the number that was replaced. By column: [row, value].
 */
export function corrections(sheet: TableSheet, fix?: Fix): Map<string, Array<[number, Cell]>> {
  const out = new Map<string, Array<[number, Cell]>>()
  let rows: Map<number, number> | null = null
  for (const key in sheet.cells ?? {}) {
    const o = sheet.cells![key] as { v?: unknown; f?: unknown } | undefined, own = typeof o?.f === 'string' && o.f.trim() !== ''
    if (!o || !(own || 'v' in o)) continue
    if (!rows) { rows = new Map(); let r = 0; for (const [start, count] of sheet.rids) for (let i = 0; i < count; i++) rows.set(start + i, r++) }
    const i = key.lastIndexOf(':'), col = key.slice(0, i), row = rows.get(Number(key.slice(i + 1)))
    if (i < 0 || row === undefined) continue
    let v: Cell | undefined
    if (own) { v = fix?.(col, row); if (v === undefined && !('v' in o)) continue; v ??= (o.v ?? null) as Cell } else v = (o.v ?? null) as Cell
    const l = out.get(col)
    if (l) l.push([row, v]); else out.set(col, [[row, v]])
  }
  return out
}
/** Has a dataset any cell with a formula of its own? */
export const hasOwnFormulas = (sheet: TableSheet): boolean => {
  for (const k in sheet.cells ?? {}) { const f = sheet.cells![k]?.f; if (typeof f === 'string' && f.trim() !== '') return true }
  return false
}

/**
 * Recompute every formula column in dependency order.
 *
 * Kahn's algorithm over COLUMNS. Anything left when the queue drains is in a
 * cycle, and gets `#CYCLE!` rather than a plausible number — measured at 9 ms
 * for a 1M-node graph, so at twelve nodes the sort is free.
 */
export function recalc(sheet: TableSheet, now?: string, fix?: Fix): RecalcResult {
  const corrected = corrections(sheet, fix)
  const n = sheet.rids.reduce((a, [, c]) => a + c, 0)

  // both id and name resolve, so `[Unit price]` and `unit_price` both work
  const base = new Map<string, Vec>(), words = new Map<string, string[]>()
  for (const [w, i] of columnWords(sheet.columns)) { const id = sheet.columns[i].id; words.set(id, [...words.get(id) ?? [], w]) }
  const put = (id: string, v: Vec) => { for (const w of words.get(id) ?? []) base.set(w, v) }
  for (const c of sheet.columns) {
    if (c.formula) continue
    const d = sheet.data[c.id]
    const vals: Vec = Array.from({ length: n }, (_, i) => readCell(d, i) as Cell)
    for (const [row, v] of corrected.get(c.id) ?? []) vals[row] = v
    put(c.id, vals)
  }

  const formulas = sheet.columns.filter((c) => c.formula)
  const byKey = new Map<string, string>()   // name or id (lowercased) -> colId
  for (const c of formulas) for (const w of words.get(c.id) ?? []) byKey.set(w, c.id)

  const deps = new Map<string, Set<string>>()
  for (const c of formulas) {
    const d = new Set<string>()
    for (const ref of dependencies(c.formula!)) {
      const target = byKey.get(ref.toLowerCase())
      // INCLUDING itself. `a = a + 1` is a circular reference, and excluding
      // self-edges gave it indegree 0 — so it drained from the queue, computed
      // against its own stale values, and produced a number.
      if (target) d.add(target)
    }
    deps.set(c.id, d)
  }

  // Kahn
  const indeg = new Map([...deps].map(([k, v]) => [k, v.size]))
  const queue = [...indeg].filter(([, d]) => d === 0).map(([k]) => k)
  const order: string[] = []
  while (queue.length) {
    const id = queue.shift()!
    order.push(id)
    for (const [other, d] of deps) {
      if (d.has(id)) {
        d.delete(id)
        const left = (indeg.get(other) ?? 1) - 1
        indeg.set(other, left)
        if (left === 0) queue.push(other)
      }
    }
  }
  const cycles = formulas.map((c) => c.id).filter((id) => !order.includes(id))

  const values = new Map<string, Vec>()
  const ctx: EvalCtx = { cols: base, n, now }
  for (const id of order) {
    const col = formulas.find((c) => c.id === id)!
    let v = evaluate(col.formula!, ctx)
    const own = corrected.get(id)
    // (a copy: `=Price` answers with Price's own list)
    if (own) { v = v.slice(); for (const [row, x] of own) v[row] = x }
    values.set(id, v)
    put(id, v)
  }
  for (const id of cycles) {
    values.set(id, Array.from({ length: n }, () => ERR.cycle()))
  }
  return { values, cycles, order }
}

/** Every function name this build knows — the agent surface needs to say. */
export const FUNCTIONS: string[] = [
  ...Object.keys(AGG), ...CONDITIONAL, ...MULTI, ...LOOKUPS,
  ...Object.keys(RAW), ...Object.keys(SCALAR), ...Object.keys(SHAPED), ...VOLATILE, ...WORKDAYS,
  ...POSITIONAL, ...BINDERS, ...POINTERS,
  'SPARKLINE',
].sort()

// --- is the answer a length of time? ------------------------------------------------

/** Functions whose answer is of the same kind as what they are given, from argument n. */
const SAME_KIND: Record<string, number[] | 'all'> = {
  SUM: 'all', AVERAGE: 'all', MIN: 'all', MAX: 'all', MEDIAN: 'all', ABS: [0], ROUND: [0], ROUNDUP: [0], ROUNDDOWN: [0], MROUND: [0], TRUNC: [0], 'CEILING.MATH': [0], 'FLOOR.MATH': [0],
  CEILING: [0], FLOOR: [0], MOD: [0], IFERROR: [0], IFNA: [0], IF: [1, 2], SUMIFS: [0], AVERAGEIFS: [0], MINIFS: [0], MAXIFS: [0], SUBTOTAL: [1], AGGREGATE: [2], LARGE: [0], SMALL: [0],
}
/**
 * Does this formula add up or subtract TIMES? Its answer is then a part of a day, 0.35,
 * and means nothing to the person who typed it until it is shown as 8:24. `isTime` says it
 * of a reference. Excel gives the cell the format of what the formula refers to; so does the
 * caller, once, when the formula is typed.
 */
export function givesTime(src: string, isTime: (name: string) => boolean): boolean {
  const of = (n: Node | undefined): boolean => {
    if (!n) return false
    if (n.k === 'ref') return isTime(n.name)
    if (n.k === 'neg') return of(n.e)
    if (n.k === 'bin') {
      if (n.op !== '+' && n.op !== '-') return false
      const plain = (x: Node): boolean => x.k === 'lit' && typeof x.v === 'number'
      return (of(n.l) && (of(n.r) || plain(n.r))) || (of(n.r) && plain(n.l))
    }
    if (n.k !== 'call') return false
    if (n.name === 'TIME' || n.name === 'TIMEVALUE') return true
    if (n.name === 'SUMIF' || n.name === 'AVERAGEIF') return of(n.args[2] ?? n.args[0])
    const at = SAME_KIND[n.name]
    if (!at) return false
    const list = at === 'all' ? n.args : at.map((i) => n.args[i]).filter(Boolean)
    return list.length > 0 && list.every((x) => of(x) || (n.name === 'IF' && x.k === 'lit' && list.some(of)))
  }
  try { return of(parse(src)) } catch { return false }
}

// --- strict syntax check (the formula dialog) --------------------------------

/**
 * What is wrong with an expression as WRITTEN, for the dialog to say while the
 * reader types.
 *
 * `parse` above is deliberately forgiving — a stray character is skipped, a
 * missing operand becomes a #VALUE! leaf, an unclosed bracket closes itself —
 * because a column must evaluate to SOMETHING on every row and never throw.
 * That leniency is right for evaluation and wrong for authoring: `Value * 2 +`
 * parsed happily, the dialog said nothing, and the column filled with #VALUE!.
 * The changelog had promised the dialog "checks the expression as you type";
 * it checked only column NAMES. This is the check it promised, over the same
 * token rules, and it never changes what `parse` accepts.
 *
 * Not `syntaxProblem` above: that one guards CELL entry with a three-code
 * verdict; this one names the column dialog's problems in the reader's words
 * (and refuses sheet references a formula column cannot use).
 */
export type FormulaSyntaxProblem =
  | { kind: 'leading-equals' }
  | { kind: 'char'; ch: string }
  | { kind: 'string' }
  | { kind: 'bracket' }
  | { kind: 'operand'; after: string }
  | { kind: 'operand-before'; op: string }
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'unexpected'; text: string }
  | { kind: 'arg'; fn: string }
  | { kind: 'empty-parens' }
  | { kind: 'function'; name: string }
  | { kind: 'sheet'; sheet: string }

class SyntaxStop {
  readonly why: FormulaSyntaxProblem
  constructor(why: FormulaSyntaxProblem) { this.why = why }
}

export function formulaSyntax(src: string): FormulaSyntaxProblem | null {
  if (!src.trim()) return null
  const named = sheetQualifiers(src)
  if (named.length) return { kind: 'sheet', sheet: named[0].sheet }

  // The same token rules as `lex`, except that a character `lex` would skip,
  // and a string or [name] it would close by itself, is reported instead.
  const toks: Tok[] = []
  for (let i = 0; i < src.length;) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i
      while (j < src.length && /[0-9.]/.test(src[j])) j++
      toks.push({ t: 'num', v: Number(src.slice(i, j)) }); i = j; continue
    }
    if (c === '"') {
      let j = i + 1, s = '', closed = false
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') { s += '"'; j += 2; continue }
          closed = true; break
        }
        s += src[j++]
      }
      if (!closed) return { kind: 'string' }
      toks.push({ t: 'str', v: s }); i = j + 1; continue
    }
    if (c === '[') {
      const j = src.indexOf(']', i)
      if (j < 0) return { kind: 'bracket' }
      toks.push({ t: 'id', v: src.slice(i + 1, j) }); i = j + 1; continue
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i
      while (j < src.length && /[A-Za-z0-9_.]/.test(src[j])) j++
      toks.push({ t: 'id', v: src.slice(i, j) }); i = j; continue
    }
    const two = src.slice(i, i + 2)
    if (two === '<=' || two === '>=' || two === '<>') { toks.push({ t: 'op', v: two }); i += 2; continue }
    if ('+-*/^&=<>'.includes(c)) { toks.push({ t: 'op', v: c }); i++; continue }
    if ('(),'.includes(c)) { toks.push({ t: 'punc', v: c }); i++; continue }
    return { kind: 'char', ch: c }
  }
  if (!toks.length) return null

  const known = new Set(FUNCTIONS)
  let p = 0
  const peek = (): Tok | undefined => toks[p]
  const isP = (tk: Tok | undefined, v: string): boolean => tk?.t === 'punc' && tk.v === v
  const show = (tk: Tok): string => tk.t === 'str' ? `"${tk.v}"` : String(tk.v)
  const stop = (why: FormulaSyntaxProblem): never => { throw new SyntaxStop(why) }

  // `after` is the operator that demanded this operand, when one did.
  function primary(after: string | undefined): void {
    const tk = toks[p]
    if (!tk) return stop(after ? { kind: 'operand', after } : { kind: 'open' })
    if (tk.t === 'num' || tk.t === 'str') { p++; return }
    if (tk.t === 'op') {
      if (tk.v === '-' || tk.v === '+') { p++; return primary(tk.v) }
      if (p === 0 && tk.v === '=') return stop({ kind: 'leading-equals' })
      return stop(after ? { kind: 'operand', after } : { kind: 'operand-before', op: tk.v })
    }
    if (tk.t === 'punc' && tk.v === '(') {
      p++
      if (isP(peek(), ')')) return stop({ kind: 'empty-parens' })
      expr(0, undefined)
      if (isP(peek(), ')')) { p++; return }
      const nx = peek()
      return stop(nx ? { kind: 'unexpected', text: show(nx) } : { kind: 'open' })
    }
    if (tk.t === 'punc') {
      return stop(after ? { kind: 'operand', after } : tk.v === ')' ? { kind: 'close' } : { kind: 'unexpected', text: tk.v })
    }
    // an identifier: a column, TRUE/FALSE, or a function call
    p++
    if (!isP(peek(), '(')) return
    const fn = tk.v.toUpperCase()
    if (!known.has(fn)) return stop({ kind: 'function', name: tk.v })
    p++
    if (isP(peek(), ')')) { p++; return }
    for (;;) {
      if (isP(peek(), ',') || isP(peek(), ')')) return stop({ kind: 'arg', fn })
      expr(0, undefined)
      if (isP(peek(), ',')) { p++; continue }
      if (isP(peek(), ')')) { p++; return }
      const nx = peek()
      return stop(nx ? { kind: 'unexpected', text: show(nx) } : { kind: 'open' })
    }
  }

  function expr(min: number, after: string | undefined): void {
    primary(after)
    for (;;) {
      const tk = peek()
      if (!tk || tk.t !== 'op') return
      const prec = PREC[tk.v]
      if (prec === undefined || prec < min) return
      p++
      expr(tk.v === '^' ? prec : prec + 1, tk.v)
    }
  }

  try {
    expr(0, undefined)
    const rest = peek()
    if (rest) return isP(rest, ')') ? { kind: 'close' } : { kind: 'unexpected', text: show(rest) }
    return null
  } catch (e) {
    if (e instanceof SyntaxStop) return e.why
    throw e
  }
}

const CONTROL_FNS: ReadonlySet<string> = new Set(['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH', 'AND', 'OR', 'NOT', 'XOR'])
/**
 * Does this function, given a column by name, answer row by row? `ROUND(Amount)`
 * does; `SUM(Amount)` reads the whole column, so it cannot be rewritten as one
 * row's cell. Anything not known to be row by row says no.
 */
export const answersByRow = (fn: string): boolean => {
  const n = fn.toUpperCase()
  return !Object.hasOwn(AGG, n) && !Object.hasOwn(RAW, n) && (Object.hasOwn(SCALAR, n) || CONTROL_FNS.has(n))
}
