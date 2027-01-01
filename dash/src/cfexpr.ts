// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Formula-based conditional formats across the .xlsx boundary: Excel's
// `<cfRule type="expression">` (an A1 formula written for the TOP-LEFT cell of
// the rule's range, `=$B2>100`) to and from dash's `formula` rule (a column
// expression, `[Amount] > 100`, with the formatted column bound as `value`).
//
// TWO LANGUAGES THAT AGREE ON A SUBSET. An Excel CF formula is evaluated once
// per cell, with its relative references shifted to that cell. A dash rule is
// evaluated once per COLUMN: a column name is the whole column, and a scalar
// function broadcasts over it row by row, while an aggregate swallows it
// whole. So the same-row reference `$B2` is the column `[B's name]` WHEN IT
// SITS IN A PER-ROW POSITION, and the whole data range `$B$2:$B$11` is that
// same column WHEN IT SITS DIRECTLY INSIDE AN AGGREGATE. Every other shape —
// the row above (`$B1`), a fixed cell (`$B$1`), a range anywhere but an
// aggregate, another sheet, a defined name, an array — has no column-language
// meaning, and the formula is not translated at all. Never half of it.
//
// FUNCTIONS ARE A WHITELIST of ones whose per-row (or aggregate) result is the
// same in both engines. MOD is not on it (dash's sign follows the dividend,
// Excel's the divisor), nor ROUND, nor any date function (a dash date is an
// ISO string, an Excel one a serial), and a reference to a DATE column is
// refused for the same reason.
//
// PRECEDENCE IS NOT TRUSTED. The two engines disagree about `^` (Excel's is
// left-associative, dash's right), so the output is FULLY PARENTHESISED: each
// side is parsed by its own rules and written so the other cannot regroup it.
//
// PURE: strings in, strings out. Document text never reaches markup here.

/** What the translator needs to know about a sheet column. */
export interface ExprCol {
  name: string
  type?: string
}

/** Elementwise in dash (SCALAR) with Excel's own per-cell meaning. */
const SCALAR = new Set([
  'AND', 'OR', 'NOT', 'IF', 'ABS', 'INT', 'LEN', 'LEFT', 'RIGHT', 'MID',
  'UPPER', 'LOWER', 'TRIM', 'ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISERROR',
  'EXACT', 'ISODD', 'ISEVEN', 'ISNA', 'ISNONTEXT', 'ISLOGICAL',
])
/** Aggregates over a whole column, numbers only, text and blanks ignored. */
const AGG = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'MEDIAN'])

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  /** A1: col/row 0-based with their `$` flags. dash: `name` (col = -1). */
  | { k: 'cell'; col: number; colAbs: boolean; row: number; rowAbs: boolean; name?: string }
  | { k: 'range'; a: Node & { k: 'cell' }; b: Node & { k: 'cell' } }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'bin'; op: string; l: Node; r: Node }
  | { k: 'neg'; e: Node }
  | { k: 'pct'; e: Node }

class Refuse extends Error {}
const refuse = (): never => { throw new Refuse() }

type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'id'; v: string; bracket?: boolean }
  | { t: 'cell'; v: Node & { k: 'cell' } }
  | { t: 'op'; v: string }
  | { t: 'punc'; v: string }

const lettersToCol = (s: string): number => {
  let n = 0
  for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

const colLetters = (ci: number): string => {
  let s = ''
  let n = ci + 1
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) }
  return s
}

function lex(src: string, a1: boolean): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    const rest = src.slice(i)
    const n = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest)
    if (n && !(a1 && /^\d+:/.test(rest))) { out.push({ t: 'num', v: Number(n[0]) }); i += n[0].length; continue }
    if (c === '"') {
      let j = i + 1
      let s = ''
      for (;;) {
        if (j >= src.length) refuse()
        if (src[j] === '"') {
          if (src[j + 1] === '"') { s += '"'; j += 2; continue }
          break
        }
        s += src[j++]
      }
      out.push({ t: 'str', v: s }); i = j + 1; continue
    }
    if (a1) {
      // A cell reference — but not a function name that happens to look like
      // one (LOG10, ATAN2): those are followed by "(".
      const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w.(!])/.exec(rest)
      if (m) {
        const row = Number(m[4]) - 1
        if (row < 0) refuse()
        out.push({ t: 'cell', v: { k: 'cell', col: lettersToCol(m[2]), colAbs: m[1] === '$', row, rowAbs: m[3] === '$' } })
        i += m[0].length
        continue
      }
      if (c === ':') { out.push({ t: 'op', v: ':' }); i++; continue }
    } else if (c === '[') {
      const j = src.indexOf(']', i)
      if (j < 0) refuse()
      out.push({ t: 'id', v: src.slice(i + 1, j), bracket: true }); i = j + 1; continue
    }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest)
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue }
    const two = src.slice(i, i + 2)
    if (two === '<=' || two === '>=' || two === '<>') { out.push({ t: 'op', v: two }); i += 2; continue }
    if ('+-*/^&=<>%'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue }
    if ('(),'.includes(c)) { out.push({ t: 'punc', v: c }); i++; continue }
    // `!` (another sheet), `{` (an array), `#` (an error literal), `@`, `;`, `'`…
    refuse()
  }
  return out
}

const PREC: Record<string, number> = {
  '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1,
  '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5,
}

/**
 * Parse by ONE side's rules. Excel: `^` left-associative, `:` builds a range.
 * dash: `^` right-associative, identifiers are column names.
 */
function parse(src: string, a1: boolean): Node {
  const toks = lex(src, a1)
  let p = 0
  const peek = (): Tok | undefined => toks[p]
  const isP = (v: string): boolean => peek()?.t === 'punc' && peek()!.v === v

  function primary(): Node {
    const tk = toks[p++]
    if (!tk) return refuse()
    if (tk.t === 'num') return { k: 'num', v: tk.v }
    if (tk.t === 'str') return { k: 'str', v: tk.v }
    if (tk.t === 'op' && tk.v === '-') return { k: 'neg', e: primary() }
    if (tk.t === 'op' && tk.v === '+') return primary()
    if (tk.t === 'punc' && tk.v === '(') {
      const e = expr(0)
      if (!isP(')')) refuse()
      p++
      return e
    }
    if (tk.t === 'cell') {
      if (peek()?.t === 'op' && peek()!.v === ':') {
        p++
        const b = toks[p++]
        if (!b || b.t !== 'cell') return refuse()
        return { k: 'range', a: tk.v, b: b.v }
      }
      return tk.v
    }
    if (tk.t === 'id') {
      if (!tk.bracket && isP('(')) {
        p++
        const args: Node[] = []
        if (!isP(')')) {
          for (;;) {
            args.push(expr(0))
            if (isP(',')) { p++; continue }
            break
          }
        }
        if (!isP(')')) refuse()
        p++
        return { k: 'call', name: tk.v.toUpperCase(), args }
      }
      const up = tk.v.toUpperCase()
      if (!tk.bracket && up === 'TRUE') return { k: 'bool', v: true }
      if (!tk.bracket && up === 'FALSE') return { k: 'bool', v: false }
      // a defined name in Excel has no meaning here
      if (a1) refuse()
      return { k: 'cell', col: -1, colAbs: false, row: -1, rowAbs: false, name: tk.v }
    }
    return refuse()
  }

  function postfix(): Node {
    let e = primary()
    while (peek()?.t === 'op' && peek()!.v === '%') { p++; e = { k: 'pct', e } }
    return e
  }

  function expr(min: number): Node {
    let left = postfix()
    for (;;) {
      const tk = peek()
      if (!tk || tk.t !== 'op') break
      const prec = PREC[tk.v]
      if (prec === undefined || prec < min) break
      p++
      const right = expr(tk.v === '^' && !a1 ? prec : prec + 1)
      left = { k: 'bin', op: tk.v, l: left, r: right }
    }
    return left
  }

  const e = expr(0)
  if (p !== toks.length) refuse()
  return e
}

const strLit = (s: string): string => `"${s.replace(/"/g, '""')}"`
const numLit = (n: number): string => {
  if (!Number.isFinite(n)) return refuse()
  return String(n)
}

/**
 * Walk a tree, writing the other side. `ref` resolves a reference in a
 * per-row position, `col` one directly inside an aggregate.
 */
function emit(
  node: Node,
  ref: (c: Node & { k: 'cell' }) => string,
  col: (r: Node) => string,
): string {
  const go = (n: Node): string => emit(n, ref, col)
  switch (node.k) {
    case 'num': return numLit(node.v)
    case 'str': return strLit(node.v)
    case 'bool': return node.v ? 'TRUE' : 'FALSE'
    case 'cell': return ref(node)
    case 'range': return refuse()
    case 'neg': return `(-${go(node.e)})`
    case 'pct': return `(${go(node.e)}/100)`
    case 'bin':
      if (!(node.op in PREC)) return refuse()
      return `(${go(node.l)}${node.op}${go(node.r)})`
    case 'call': {
      if (SCALAR.has(node.name)) {
        if (!node.args.length) refuse()
        return `${node.name}(${node.args.map(go).join(',')})`
      }
      if (AGG.has(node.name)) {
        if (!node.args.length) refuse()
        return `${node.name}(${node.args.map(col).join(',')})`
      }
      return refuse()
    }
  }
}

const isDateCol = (c: ExprCol | undefined): boolean => c?.type === 'date'

/**
 * An Excel CF formula as a dash column expression for sheet column `ci`, or
 * null when it has no faithful translation.
 *
 * `anchor` is the top-left cell of the rule's range (0-based), which the
 * formula is written for. `cols[k]` describes sheet column k; `firstData` and
 * `lastData` are the data body's 0-based rows (the header is the row above).
 */
export function excelToDash(
  formula: string, ci: number, anchor: { row: number; col: number },
  cols: ReadonlyArray<ExprCol | undefined>, firstData: number, lastData: number,
): string | null {
  try {
    const src = formula.trim().replace(/^=/, '')
    if (!src) return null
    const tree = parse(src, true)
    const nameOf = (target: number): string => {
      const c = cols[target]
      if (!c || isDateCol(c)) return refuse()
      if (target === ci) return 'value'
      return dashName(c.name, cols)
    }
    const shift = (c: Node & { k: 'cell' }): number => (c.colAbs ? c.col : c.col + (ci - anchor.col))
    const ref = (c: Node & { k: 'cell' }): string => {
      // the same row, and only the same row
      if (c.rowAbs || c.row !== anchor.row) return refuse()
      return nameOf(shift(c))
    }
    const col = (r: Node): string => {
      if (r.k !== 'range') return refuse()
      const { a, b } = r
      // fixed rows over exactly the data (the header may be included: these
      // aggregates ignore text), one column
      if (!a.rowAbs || !b.rowAbs || a.colAbs !== b.colAbs) return refuse()
      const top = Math.min(a.row, b.row)
      const bottom = Math.max(a.row, b.row)
      if (!(top === firstData || top === firstData - 1) || bottom !== lastData) return refuse()
      const x = shift(a)
      if (x !== shift(b)) return refuse()
      return nameOf(x)
    }
    return emit(tree, ref, col)
  } catch (e) {
    if (e instanceof Refuse) return null
    throw e
  }
}

/** How dash names a column in an expression, or a refusal. */
function dashName(name: string, cols: ReadonlyArray<ExprCol | undefined>): string {
  const low = name.toLowerCase()
  // `value` is always the formatted column; a `]` cannot be bracketed; and a
  // name two columns share binds whichever came last
  if (!name || low === 'value' || name.includes(']')) return refuse()
  let same = 0
  for (const c of cols) if (c && c.name.toLowerCase() === low) same++
  if (same !== 1) return refuse()
  return `[${name}]`
}

/**
 * A dash column expression as an Excel CF formula for exported column `ci`
 * (data in sheet rows 2…rows+1), or null when it has no faithful translation.
 * `cols` are the EXPORTED columns in sheet order.
 */
export function dashToExcel(
  expr: string, ci: number, cols: ReadonlyArray<ExprCol>, rows: number, from = { r: 0, c: 0 },
): string | null {
  try {
    if (typeof expr !== 'string' || !expr.trim()) return null
    const tree = parse(expr, false)
    const find = (c: Node & { k: 'cell' }): number => {
      const name = c.name ?? ''
      if (name.toLowerCase() === 'value') return isDateCol(cols[ci]) ? refuse() : ci
      const low = name.toLowerCase()
      let at = -1
      for (let k = 0; k < cols.length; k++) {
        if (cols[k].name.toLowerCase() !== low) continue
        if (at >= 0) return refuse()
        at = k
      }
      // also refused: a hidden column, which is not in the file at all
      if (at < 0 || isDateCol(cols[at]) || low === 'value') return refuse()
      return at
    }
    const ref = (c: Node & { k: 'cell' }): string => `$${colLetters(from.c + find(c))}${from.r + 2}`
    const col = (r: Node): string => {
      if (r.k !== 'cell') return refuse()
      const L = colLetters(from.c + find(r))
      return `$${L}$${from.r + 2}:$${L}$${from.r + rows + 1}`
    }
    return emit(tree, ref, col)
  } catch (e) {
    if (e instanceof Refuse) return null
    throw e
  }
}
