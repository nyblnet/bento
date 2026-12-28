// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// FLASH FILL — Excel's ⌘E. Type "John" beside "John Smith", press the key, and
// the rest of the column fills with first names.
//
// Nothing here touches the DOM. main.ts finds the region and writes the patch;
// this decides what the program IS and what it prints, so every case is
// provable in node (scripts/test-dash-flashfill.ts).
//
// ═══ THE LANGUAGE ═══════════════════════════════════════════════════════════
//
// In the spirit of Gulwani's FlashFill (POPL 2011), cut down to what a column
// of names, emails, codes and phone numbers actually needs. A PROGRAM is a
// concatenation of ATOMS, and an atom is one of:
//
//   const   a literal string                                   ", "  "."
//   all     a whole source cell                                 "John"
//   tok     the n-th match of a token class, from either end    1st digits run
//   head    the first character of the n-th token               "J" of "John"
//   sub     the text between two POSITIONS                      up to the "@"
//
// with an optional case transform (UPPER, lower, Proper) on every atom that
// reads a source. A position is an absolute offset (from the start or from the
// end) or the start/end of the n-th match of a token class (n counts from the
// start when positive, from the end when negative). Token classes: runs of
// non-space, letters, digits, letters-and-digits, whitespace, UPPER, lower,
// and every punctuation character the example's sources contain, literally.
//
// ═══ SEARCH ═════════════════════════════════════════════════════════════════
//
// The search walks the FIRST example's output left to right, proposing for
// each fragment every atom that prints it, and keeps an atom only if it also
// prints a prefix of what is left of EVERY other example's output. A state is
// the tuple of positions reached in each output; Dijkstra over those states,
// with the costs below, returns the CHEAPEST program consistent with all the
// examples. "Cheapest" is the ranking: a whole cell beats a token, a token
// beats an arbitrary slice, the first or last token beats the second, a slice
// beats a constant, and a constant made of letters is so expensive that the
// search reads "John" out of "John Smith" rather than writing "John" for every
// row. Ties go to the atom generated first, and generation order is fixed —
// the answer is a pure function of the examples.
//
// NO CONSISTENT PROGRAM IS A REFUSAL, as Excel's "Flash Fill didn't find a
// pattern" is. A program whose cost says it is mostly constants is refused the
// same way: that is the shape of a guess, not of a pattern.

import type { CanvasCell, CanvasSheet, TableSheet } from './model.ts'
import { readCell, type Patch } from './store.ts'
import { isHiddenByMerge, mergesOf } from './merge.ts'

// --- tokens -------------------------------------------------------------------

interface TokenClass { id: string; re: RegExp }

const BASE_TOKENS: readonly TokenClass[] = [
  { id: 'nonspace', re: /\S+/gu },
  { id: 'letters', re: /\p{L}+/gu },
  { id: 'digits', re: /\p{Nd}+/gu },
  { id: 'alnum', re: /[\p{L}\p{Nd}]+/gu },
  { id: 'space', re: /\s+/gu },
  { id: 'upper', re: /\p{Lu}+/gu },
  { id: 'lower', re: /\p{Ll}+/gu },
]

// Unicode-mode syntax characters only: `\-` and `\/` are SyntaxErrors under /u.
/** Token classes whose first character is a word's initial. */
const HEAD_TOKENS: ReadonlySet<string> = new Set(['nonspace', 'letters', 'alnum'])

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A punctuation character as its own token class: every occurrence matches. */
function punctToken(ch: string): TokenClass {
  return { id: `p${ch}`, re: new RegExp(escapeRe(ch), 'gu') }
}

const PUNCT_RE = /[^\p{L}\p{N}\s]/gu

type Span = readonly [number, number]

class Tokens {
  private cache = new Map<string, Span[]>()
  readonly s: string
  constructor(s: string) { this.s = s }
  of(t: TokenClass): Span[] {
    let got = this.cache.get(t.id)
    if (!got) {
      got = []
      t.re.lastIndex = 0
      for (const m of this.s.matchAll(t.re)) got.push([m.index!, m.index! + m[0].length])
      this.cache.set(t.id, got)
    }
    return got
  }
}

// --- programs -----------------------------------------------------------------

export type Case = 'none' | 'upper' | 'lower' | 'proper'

/** A position in a source string. */
export type Pos =
  | { k: 'abs'; at: number }                       // `at` characters from the start
  | { k: 'end'; back: number }                     // `back` characters before the end
  | { k: 'tok'; tok: string; n: number; edge: 'start' | 'end' }

export type Atom =
  | { k: 'const'; s: string }
  | { k: 'all'; src: number; c: Case }
  | { k: 'tok'; src: number; tok: string; n: number; c: Case }
  | { k: 'head'; src: number; tok: string; n: number; c: Case }
  | { k: 'sub'; src: number; p1: Pos; p2: Pos; c: Case }

export interface Program { atoms: Atom[]; cost: number }

/** Excel's PROPER: a letter after a non-letter goes up, every other letter down. */
export function proper(s: string): string {
  return s.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase())
}

function applyCase(s: string, c: Case): string {
  return c === 'upper' ? s.toUpperCase() : c === 'lower' ? s.toLowerCase() : c === 'proper' ? proper(s) : s
}

/** The n-th span: n ≥ 1 from the start, n ≤ -1 from the end. */
function nth(spans: readonly Span[], n: number): Span | null {
  const i = n > 0 ? n - 1 : spans.length + n
  return i >= 0 && i < spans.length ? spans[i] : null
}

function tokClass(id: string): TokenClass {
  return BASE_TOKENS.find((t) => t.id === id) ?? punctToken(id.slice(1))
}

function evalPos(p: Pos, tk: Tokens): number | null {
  const len = tk.s.length
  if (p.k === 'abs') return p.at <= len ? p.at : null
  if (p.k === 'end') return p.back <= len ? len - p.back : null
  const sp = nth(tk.of(tokClass(p.tok)), p.n)
  return sp ? (p.edge === 'start' ? sp[0] : sp[1]) : null
}

function evalAtom(a: Atom, tks: readonly Tokens[]): string | null {
  if (a.k === 'const') return a.s
  const tk = tks[a.src]
  if (!tk) return null
  const s = tk.s
  let raw: string | null = null
  if (a.k === 'all') raw = s === '' ? null : s
  else if (a.k === 'tok' || a.k === 'head') {
    const sp = nth(tk.of(tokClass(a.tok)), a.n)
    if (sp) raw = a.k === 'tok' ? s.slice(sp[0], sp[1]) : s.slice(sp[0], sp[0] + 1)
  } else {
    const i = evalPos(a.p1, tk)
    const j = evalPos(a.p2, tk)
    if (i != null && j != null && j > i) raw = s.slice(i, j)
  }
  return raw == null ? null : applyCase(raw, a.c)
}

/**
 * Run a program over one row's sources. `null` when any atom has nothing to
 * read — the row has no "@", no second word — and the cell is left empty,
 * which is what Excel does with a row the pattern does not reach.
 */
export function runProgram(p: Program, inputs: readonly string[]): string | null {
  const tks = inputs.map((s) => new Tokens(s))
  let out = ''
  for (const a of p.atoms) {
    const v = evalAtom(a, tks)
    if (v == null) return null
    out += v
  }
  return out
}

// --- costs ----------------------------------------------------------------------

const nPenalty = (n: number): number => {
  const a = Math.abs(n)
  return a === 1 ? 0 : a === 2 ? 0.5 : a === 3 ? 1 : 1.5 + (a - 3) * 0.25
}
const posCost = (p: Pos): number =>
  p.k === 'abs' ? (p.at === 0 ? 0 : 3) : p.k === 'end' ? (p.back === 0 ? 0 : 3) : 1 + nPenalty(p.n)
const caseCost = (c: Case): number => (c === 'none' ? 0 : 0.5)
const srcCost = (src: number): number => src * 0.01

function constCost(s: string): number {
  let c = 1
  for (const ch of s) c += /[\p{L}\p{N}]/u.test(ch) ? 3 : 0.5
  return c
}

function atomCost(a: Atom): number {
  switch (a.k) {
    case 'const': return constCost(a.s)
    case 'all': return 0.5 + caseCost(a.c) + srcCost(a.src)
    case 'tok':
    case 'head': return 1 + nPenalty(a.n) + caseCost(a.c) + srcCost(a.src)
    case 'sub': return 2 + posCost(a.p1) + posCost(a.p2) + caseCost(a.c) + srcCost(a.src)
  }
}

/** Above this a program is mostly constants — a guess, not a pattern. */
const MAX_COST = 40
/** Outputs longer than this are not what Flash Fill is for. */
const MAX_OUT = 160
const MAX_SOURCES = 12
const MAX_EXPANSIONS = 40000

// --- candidate atoms for one fragment of the first example ------------------------

function positionsAt(p: number, tk: Tokens, classes: readonly TokenClass[]): Pos[] {
  const out: Pos[] = []
  const len = tk.s.length
  if (p === 0) out.push({ k: 'abs', at: 0 })
  if (p === len) out.push({ k: 'end', back: 0 })
  for (const t of classes) {
    const spans = tk.of(t)
    spans.forEach((sp, i) => {
      if (sp[0] === p) {
        out.push({ k: 'tok', tok: t.id, n: i + 1, edge: 'start' })
        out.push({ k: 'tok', tok: t.id, n: i - spans.length, edge: 'start' })
      }
      if (sp[1] === p) {
        out.push({ k: 'tok', tok: t.id, n: i + 1, edge: 'end' })
        out.push({ k: 'tok', tok: t.id, n: i - spans.length, edge: 'end' })
      }
    })
  }
  if (p !== 0 && p !== len) {
    out.push({ k: 'abs', at: p })
    out.push({ k: 'end', back: len - p })
  }
  return out
}

/** Which case transforms turn `raw` into `want` — 'none' first when it is exact. */
function casesFor(raw: string, want: string): Case[] {
  const out: Case[] = []
  if (raw === want) out.push('none')
  for (const c of ['upper', 'lower', 'proper'] as const) {
    if (applyCase(raw, c) === want && raw !== want) out.push(c)
  }
  return out
}

/** 'L' a letter, 'D' a digit, '' anything else (or nothing). */
const kindOf = (ch: string | undefined): '' | 'L' | 'D' =>
  ch === undefined ? '' : /\p{L}/u.test(ch) ? 'L' : /\p{N}/u.test(ch) ? 'D' : ''

/**
 * A candidate atom, and whether the source text it reads is CUT MID-WORD on
 * each side in the primary example: the source character just outside it is
 * the same kind (letter or digit) as the one just inside. The search uses this
 * to keep a word that is part constant from borrowing letters out of the
 * middle of a source word — see `nextTag`.
 */
interface Cand { a: Atom; openL: boolean; openR: boolean }

function atomsFor(frag: string, tks: readonly Tokens[], classes: readonly (readonly TokenClass[])[]): Cand[] {
  const out: Cand[] = []
  const lf = frag.toLowerCase()
  tks.forEach((tk, src) => {
    const s = tk.s
    const ls = s.toLowerCase()
    // `toLowerCase` can change a string's length (İ), and then offsets in the
    // folded copy are not offsets in the original. Such a source is searched
    // exactly, without case transforms.
    const folded = ls.length === s.length
    const hay = folded ? ls : s
    const needle = folded ? lf : frag
    if (s === '' || needle === '') return
    for (let a = hay.indexOf(needle); a >= 0; a = hay.indexOf(needle, a + 1)) {
      const b = a + frag.length
      const raw = s.slice(a, b)
      const cs = casesFor(raw, frag)
      if (!cs.length) continue
      const openL = kindOf(s[a]) !== '' && kindOf(s[a - 1]) === kindOf(s[a])
      const openR = kindOf(s[b - 1]) !== '' && kindOf(s[b]) === kindOf(s[b - 1])
      const push = (x: Atom): void => { out.push({ a: x, openL, openR }) }
      for (const c of cs) {
        if (a === 0 && b === s.length) push({ k: 'all', src, c })
        for (const t of classes[src]) {
          const spans = tk.of(t)
          spans.forEach((sp, i) => {
            if (sp[0] === a && sp[1] === b) {
              push({ k: 'tok', src, tok: t.id, n: i + 1, c })
              push({ k: 'tok', src, tok: t.id, n: i - spans.length, c })
            }
            // A HEAD is the first letter of a WORD — not of a run of lower
            // case inside one, or "Mr." reads its M out of the m in "Smith".
            if (sp[0] === a && b === a + 1 && sp[1] > b && HEAD_TOKENS.has(t.id)) {
              push({ k: 'head', src, tok: t.id, n: i + 1, c })
              push({ k: 'head', src, tok: t.id, n: i - spans.length, c })
            }
          })
        }
        const p1s = positionsAt(a, tk, classes[src])
        const p2s = positionsAt(b, tk, classes[src])
        for (const p1 of p1s) for (const p2 of p2s) push({ k: 'sub', src, p1, p2, c })
      }
    }
  })
  out.push({ a: { k: 'const', s: frag }, openL: false, openR: false })
  return out
}

/**
 * NO OUTPUT WORD IS HALF CONSTANT, HALF BORROWED. A WORD here is a run of
 * letters, or of digits, in the output. A word that holds any constant
 * character may not also hold a read cut out of the middle of a source word.
 * Without this the cost model (three per constant letter, about one for a
 * `head`) prints "Sales" as the S of "Smith" + "ale" + the s of "Smith", and
 * "Mr." as the M of "Mark" + "r.", which one example cannot contradict:
 * "Jones (Jalej)", "Ar. Lovelace". Excel keeps the constant. A read that is a
 * whole source word may still take a constant ("Smith" + "y", "INV" +
 * "12345" are two words anyway), and reads may still abut ("J" + "S").
 *
 * The search carries the state of the output word it is in as a TAG: '' when
 * the output so far ends in neither a letter nor a digit, else the word's kind
 * ('L' or 'D') followed by 'c' if it holds a constant and 'o' if it holds a
 * cut read.
 */
function wordFlags(frag: string, c: Cand, edge: 'first' | 'last'): string {
  if (c.a.k === 'const') return 'c'
  const k0 = kindOf(frag[0])
  const single = k0 !== '' && [...frag].every((ch) => kindOf(ch) === k0)
  const open = edge === 'first' ? c.openL || (single && c.openR) : c.openR || (single && c.openL)
  return open ? 'o' : ''
}

const flagsOf = (tag: string): string => tag.slice(1)
const merge = (f: string, g: string): string => (f.includes('c') || g.includes('c') ? 'c' : '') + (f.includes('o') || g.includes('o') ? 'o' : '')

/** The tag after appending `c` (printing `frag`), or null when that glues a constant to a cut read. */
function nextTag(tag: string, frag: string, c: Cand): string | null {
  const k0 = kindOf(frag[0])
  const chars = [...frag]
  const kl = kindOf(chars[chars.length - 1])
  const single = k0 !== '' && chars.every((ch) => kindOf(ch) === k0)
  let first = wordFlags(frag, c, 'first')
  if (k0 !== '' && tag !== '' && tag[0] === k0) {
    first = merge(flagsOf(tag), first)
    if (first === 'co') return null
  }
  if (kl === '') return ''
  return kl + (single ? first : wordFlags(frag, c, 'last'))
}

// --- the search ---------------------------------------------------------------------

export interface Example { inputs: readonly string[]; output: string }

/**
 * The cheapest program that prints every example's output from its inputs,
 * or null when there is none. Deterministic: same examples, same program.
 */
export function synthesize(examples: readonly Example[]): Program | null {
  if (!examples.length) return null
  // The PRIMARY example drives the fragments: the longest output, so an atom
  // that prints nothing on a shorter one is the rarer case. Earliest on a tie.
  let pi = 0
  examples.forEach((e, i) => { if (e.output.length > examples[pi].output.length) pi = i })
  const order = [pi, ...examples.map((_, i) => i).filter((i) => i !== pi)]
  const exs = order.map((i) => examples[i])
  if (exs.some((e) => e.output.length > MAX_OUT) || exs[0].output === '') return null
  const nsrc = Math.min(MAX_SOURCES, Math.max(...exs.map((e) => e.inputs.length)))
  const toks = exs.map((e) => Array.from({ length: nsrc }, (_, i) => new Tokens(e.inputs[i] ?? '')))
  // Punctuation classes come from the primary example's sources: a delimiter
  // that does not appear there cannot be the one its output was cut on.
  const classes = toks[0].map((tk) => {
    const seen = new Set<string>()
    for (const m of tk.s.matchAll(PUNCT_RE)) seen.add(m[0])
    return [...BASE_TOKENS, ...[...seen].sort().map(punctToken)]
  })
  const O = exs.map((e) => e.output)
  const end = O.map((o) => o.length)
  const goal = end.join(',')

  type Scored = Cand & { cost: number }
  const fragCache = new Map<string, Scored[]>()
  const fragAtoms = (i: number, j: number): Scored[] => {
    const k = `${i}:${j}`
    let got = fragCache.get(k)
    if (!got) {
      const seen = new Set<string>()
      got = []
      for (const cand of atomsFor(O[0].slice(i, j), toks[0], classes)) {
        const id = JSON.stringify(cand.a)
        if (seen.has(id)) continue
        seen.add(id)
        got.push({ ...cand, cost: atomCost(cand.a) })
      }
      fragCache.set(k, got)
    }
    return got
  }

  // A state is the positions reached AND the junction tag: a path ending in a
  // constant and one ending in a read may continue differently (`nextTag`), so
  // the cheaper of the two must not shadow the other.
  interface Node { st: number[]; tag: string; cost: number; seq: number; atoms: Atom[] }
  const best = new Map<string, number>()
  const open: Node[] = [{ st: O.map(() => 0), tag: '', cost: 0, seq: 0, atoms: [] }]
  let seq = 1
  let expanded = 0
  while (open.length) {
    // The smallest (cost, seq). A linear scan: the frontier stays small, and a
    // heap would make the tie-break order a property of the heap's shape.
    let bi = 0
    for (let i = 1; i < open.length; i++) {
      const a = open[i]; const b = open[bi]
      if (a.cost < b.cost - 1e-9 || (Math.abs(a.cost - b.cost) <= 1e-9 && a.seq < b.seq)) bi = i
    }
    const node = open[bi]
    open[bi] = open[open.length - 1]
    open.pop()
    const pos = node.st.join(',')
    const key = `${pos}|${node.tag}`
    if (pos === goal) {
      // A program that reads no source is a constant, and a constant is
      // something the author typed, not a pattern in their data.
      if (!node.atoms.some((a) => a.k !== 'const')) return null
      return { atoms: node.atoms, cost: Math.round(node.cost * 100) / 100 }
    }
    const had = best.get(key)
    if (had !== undefined && had < node.cost - 1e-9) continue
    if (++expanded > MAX_EXPANSIONS) return null
    const i0 = node.st[0]
    for (let j = i0 + 1; j <= end[0]; j++) {
      const frag = O[0].slice(i0, j)
      for (const cand of fragAtoms(i0, j)) {
        const { a, cost } = cand
        const tag = nextTag(node.tag, frag, cand)
        if (tag === null) continue
        const total = node.cost + cost
        if (total > MAX_COST) continue
        const next = [j]
        let ok = true
        for (let e = 1; e < exs.length && ok; e++) {
          const v = evalAtom(a, toks[e])
          if (v == null || !O[e].startsWith(v, node.st[e])) ok = false
          else next.push(node.st[e] + v.length)
        }
        if (!ok) continue
        const nk = `${next.join(',')}|${tag}`
        const prev = best.get(nk)
        if (prev !== undefined && prev <= total + 1e-9) continue
        best.set(nk, total)
        open.push({ st: next, tag, cost: total, seq: seq++, atoms: [...node.atoms, a] })
      }
    }
  }
  return null
}

// --- filling a column ------------------------------------------------------------------

export interface FillRow {
  inputs: readonly string[]
  /** the target cell's text; '' is empty and will be filled */
  output: string
}

export type FlashRefusal = 'no-example' | 'no-pattern' | 'nothing-to-fill'

export interface FlashResult {
  program: Program | null
  /** row index → the text to write, for empty targets only */
  fills: Map<number, string>
  refusal?: FlashRefusal
  /** the row treated as a header and left out of the examples, if any */
  header?: number
}

const hasInput = (r: FillRow): boolean => r.inputs.some((s) => s !== '')

/** How many examples one search is given at a time. */
const SEARCH_EXAMPLES = 8
const LEARN_ROUNDS = 6

/**
 * EVERY EXAMPLE MUST AGREE, without searching over all of them at once: a
 * dataset column with five hundred filled rows is five hundred examples, and
 * the search checks every candidate atom against every example it holds. So
 * it starts from the first few, checks the program against the rest, adds the
 * first one it gets wrong, and searches again — a counterexample loop. A
 * program is returned only when it reproduces every example exactly.
 */
function learn(rows: readonly FillRow[]): Program | null {
  const use: FillRow[] = rows.slice(0, SEARCH_EXAMPLES)
  for (let round = 0; round < LEARN_ROUNDS; round++) {
    const p = synthesize(use.map((r) => ({ inputs: r.inputs, output: r.output })))
    if (!p) return null
    const wrong = rows.find((r) => runProgram(p, r.inputs) !== r.output)
    if (!wrong) return p
    use.push(wrong)
  }
  return null
}

/**
 * Infer from the rows whose target holds something and fill the rest.
 *
 * NEVER OVERWRITES: a target that holds anything is an example or the
 * author's own data, never an output (Excel's rule). A row with no source
 * text is skipped, and so is a row the program cannot reach.
 *
 * THE TOP ROW MAY BE A HEADER. "Full name" over "First" is not an example of
 * anything, so when `headerRow` is set and the examples are inconsistent with
 * it, the search runs again without it — Excel's own header guess.
 */
export function flashFill(rows: readonly FillRow[], opts: { headerRow?: number } = {}): FlashResult {
  const ex = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.output !== '' && hasInput(r))
  if (!ex.length) return { program: null, fills: new Map(), refusal: 'no-example' }
  let program = learn(ex.map(({ r }) => r))
  let header: number | undefined
  if (!program && opts.headerRow !== undefined && ex[0].i === opts.headerRow && ex.length > 1) {
    program = learn(ex.slice(1).map(({ r }) => r))
    if (program) header = opts.headerRow
  }
  if (!program) return { program: null, fills: new Map(), refusal: 'no-pattern' }
  const fills = new Map<number, string>()
  rows.forEach((r, i) => {
    if (r.output !== '' || !hasInput(r)) return
    const v = runProgram(program!, r.inputs)
    if (v != null && v !== '') fills.set(i, v)
  })
  if (!fills.size) return { program, fills, refusal: 'nothing-to-fill', header }
  return { program, fills, header }
}

// --- the two kinds of sheet ---------------------------------------------------------------

/** What a cell value reads as, for the search. */
export function cellText(v: unknown): string {
  if (v == null) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (typeof v === 'string') return v
  return ''
}

export interface FlashPlan {
  patches: Patch[]
  filled: number
  refusal?: FlashRefusal | 'no-source' | 'computed-column'
  program?: Program | null
  /** spreadsheet only: the region's rows and the source columns used */
  region?: { top: number; bottom: number; sources: number[] }
}

/**
 * Flash Fill on a SPREADSHEET, from the active cell.
 *
 * THE REGION is Excel's: the run of rows around the active cell in which the
 * target column or a neighbour holds something, and the SOURCES are the
 * columns contiguous with the target on either side that hold anything in
 * those rows — nearest first, so a tie between equal programs goes to the
 * column beside the one being typed in.
 *
 * `read` is what a cell SHOWS (a formula's result), and the target's formula
 * cells count as filled: Flash Fill writes values, never over a formula.
 */
export function planCanvasFlashFill(
  sheet: CanvasSheet,
  at: { row: number; col: number },
  read: (row: number, col: number) => unknown,
  key: (row: number, col: number) => string,
  limits: { rows: number; cols: number },
): FlashPlan {
  const c = at.col
  const text = (r: number, col: number): string =>
    col < 0 || col >= limits.cols ? '' : cellText(read(r, col))
  const live = (r: number): boolean => text(r, c - 1) !== '' || text(r, c) !== '' || text(r, c + 1) !== ''
  let top = at.row
  let bottom = at.row
  while (top > 0 && live(top - 1)) top--
  while (bottom < limits.rows - 1 && live(bottom + 1)) bottom++
  const colLive = (col: number): boolean => {
    for (let r = top; r <= bottom; r++) if (text(r, col) !== '') return true
    return false
  }
  const left: number[] = []
  for (let col = c - 1; col >= 0 && left.length < MAX_SOURCES && colLive(col); col--) left.push(col)
  const right: number[] = []
  for (let col = c + 1; col < limits.cols && right.length < MAX_SOURCES && colLive(col); col++) right.push(col)
  // Nearest first, the left one before the right one at each distance.
  const sources: number[] = []
  for (let d = 0; d < Math.max(left.length, right.length); d++) {
    if (left[d] !== undefined) sources.push(left[d])
    if (right[d] !== undefined) sources.push(right[d])
  }
  if (!sources.length) return { patches: [], filled: 0, refusal: 'no-source' }
  const rows: FillRow[] = []
  for (let r = top; r <= bottom; r++) {
    const cell = sheet.cells[key(r, c)]
    const isFormula = typeof cell?.f === 'string' && cell.f !== ''
    // A formula target is not an example (its text came from the formula) and
    // is never written over; '\u0000' keeps it "non-empty" and out of the search.
    const out = isFormula ? '\u0000' : text(r, c)
    rows.push({ inputs: sources.map((s) => text(r, s)), output: out })
  }
  const clean = rows.map((r) => (r.output === '\u0000' ? { inputs: [], output: '\u0000' } : r))
  const res = flashFill(clean, { headerRow: 0 })
  const region = { top, bottom, sources: sources.slice().sort((a, b) => a - b) }
  if (res.refusal && res.refusal !== 'nothing-to-fill') {
    return { patches: [], filled: 0, refusal: res.refusal, program: res.program, region }
  }
  const cells: Record<string, CanvasCell | null> = {}
  const merges = mergesOf(sheet)
  for (const [i, v] of res.fills) {
    if (isHiddenByMerge(merges, top + i, c)) continue // covered: nobody would see it
    const k = key(top + i, c)
    const had = sheet.cells[k]
    // Appearance stays: a fill writes CONTENT into a cell somebody may have
    // already formatted.
    cells[k] = { ...(had ?? {}), v }
  }
  const n = Object.keys(cells).length
  return {
    patches: n ? [{ op: 'setCanvasCells', sheet: sheet.id, cells }] : [],
    filled: n,
    refusal: n ? undefined : 'nothing-to-fill',
    program: res.program,
    region,
  }
}

function ridList(sheet: TableSheet): number[] {
  const out: number[] = []
  for (const [start, count] of sheet.rids) for (let i = 0; i < count; i++) out.push(start + i)
  return out
}

/**
 * Flash Fill on a DATASET: the target is a column, the sources are the other
 * stored columns (nearest first), and every row is in the region — a column is
 * a column. Computed columns are neither targets nor sources: their values are
 * not stored, and a formula column already says what it holds.
 *
 * `coerce` is grid.ts's `coerceForColumn`, handed in so a fill into a number
 * column stores numbers exactly as typing would.
 */
export function planTableFlashFill(
  sheet: TableSheet, colId: string, coerce: (text: string, type: string) => unknown,
): FlashPlan {
  const ti = sheet.columns.findIndex((c) => c.id === colId)
  const target = sheet.columns[ti]
  if (!target) return { patches: [], filled: 0, refusal: 'no-source' }
  if (target.formula) return { patches: [], filled: 0, refusal: 'computed-column' }
  const others = sheet.columns
    .map((c, i) => ({ c, d: Math.abs(i - ti), i }))
    .filter(({ c, i }) => i !== ti && !c.formula && (c as { hidden?: boolean }).hidden !== true)
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .slice(0, MAX_SOURCES)
    .map(({ c }) => c)
  if (!others.length) return { patches: [], filled: 0, refusal: 'no-source' }
  const rids = ridList(sheet)
  const val = (id: string, rid: number, r: number): string => {
    const over = sheet.cells?.[`${id}:${rid}`]
    if (over && typeof over.f === 'string' && over.f !== '') return '\u0000'
    if (over && 'v' in over) return cellText(over.v)
    return cellText(readCell(sheet.data[id], r))
  }
  const rows: FillRow[] = rids.map((rid, r) => {
    const out = val(colId, rid, r)
    return out === '\u0000'
      ? { inputs: [], output: out }
      : { inputs: others.map((c) => { const v = val(c.id, rid, r); return v === '\u0000' ? '' : v }), output: out }
  })
  const res = flashFill(rows)
  if (res.refusal && res.refusal !== 'nothing-to-fill') {
    return { patches: [], filled: 0, refusal: res.refusal, program: res.program }
  }
  const fr: number[] = []
  const fv: unknown[] = []
  for (const [i, v] of res.fills) { fr.push(rids[i]); fv.push(coerce(v, target.type)) }
  return {
    patches: fr.length ? [{ op: 'setCells', sheet: sheet.id, col: colId, rids: fr, v: fv }] : [],
    filled: fr.length,
    refusal: fr.length ? undefined : 'nothing-to-fill',
    program: res.program,
  }
}
