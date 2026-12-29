// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE TEXT HALF OF IN-CELL FORMULA HELP — autocomplete, argument hints, F4.
//
// Excel and Sheets help the person typing `=XL` in the cell itself: a list of
// matching functions drops under the editor, Tab writes `XLOOKUP(`, a tooltip
// shows the signature with the argument being typed in bold, and F4 walks the
// reference under the caret through A1 → $A$1 → A$1 → $A1 → A1. Dash had only
// the formula DIALOG's list (fnpicker.ts). fnassist.ts is the widget; this
// module answers the questions that are pure text, so scripts/test-dash-fnhint.ts
// can pin every edge without a browser:
//
//   completionAt   is the caret at the end of a function name being typed?
//   applyCompletion  what does choosing NAME from the list leave behind?
//   callAt         which function call is the caret inside, at which argument?
//   signatureParts the signature cut into pieces, the current argument marked
//   cycleAbsolute  F4 on the reference under (or just before) the caret
//
// Everything here reads FORMULA SYNTAX the way formula.ts tokenises it: a
// "string" (with "" as an escaped quote) is opaque, a [bracketed column] is
// opaque, a 'quoted sheet'!A1 name is opaque, and the argument separator is a
// comma. A comma inside a nested call, an {array,constant} or a string never
// advances the outer call's argument.

import { FN_SIGNATURE, matchFunctions } from './fnsig.ts'

/** A formula is text whose first non-blank character is `=`. */
const isFormulaText = (s: string): boolean => /^\s*=/.test(s)

/**
 * Where the caret sits in a formula, as the lexer sees it: `string` inside a
 * "literal", `bracket` inside a [column], `sheet` inside a 'quoted sheet name',
 * else `code`. Scans from the start, so it is right however the caret got there.
 */
function lexState(src: string, caret: number): 'code' | 'string' | 'bracket' | 'sheet' {
  let st: 'code' | 'string' | 'bracket' | 'sheet' = 'code'
  let depth = 0
  for (let i = 0; i < caret && i < src.length; i++) {
    const c = src[i]
    if (st === 'string') { if (c === '"') st = 'code'; continue }   // "" re-opens next char
    if (st === 'sheet') { if (c === "'") st = 'code'; continue }    // '' likewise
    if (st === 'bracket') {
      if (c === '[') depth++
      else if (c === ']' && --depth === 0) st = 'code'
      continue
    }
    if (c === '"') st = 'string'
    else if (c === "'") st = 'sheet'
    else if (c === '[') { st = 'bracket'; depth = 1 }
  }
  return st
}

// --- autocomplete --------------------------------------------------------------

export interface Completion {
  /** the half-typed name, as typed */
  word: string
  /** its span in the text — what choosing an item replaces */
  from: number
  to: number
  /** matching function names, best first (prefix matches, then substring) */
  items: string[]
}

/**
 * The function name being typed at `caret`, and what it could become.
 *
 * `null` when the text is not a formula, the caret is inside a string, a
 * [column] or a 'sheet name', the caret is not at the END of a word, the word
 * is a sheet qualifier's target (`Sheet1!A`), a number (`1E`), or nothing
 * matches. Excel's list opens on the first letter typed and stays while the
 * word matches something, which is this.
 */
export function completionAt(
  text: string, caret: number, names: readonly string[] = Object.keys(FN_SIGNATURE),
): Completion | null {
  if (!isFormulaText(text)) return null
  if (caret < 0 || caret > text.length) return null
  if (lexState(text, caret) !== 'code') return null
  // the word ENDS at the caret: a word continuing past it is being edited in
  // the middle, and the list replacing all of it would eat what follows
  if (caret < text.length && /[A-Za-z0-9_.]/.test(text[caret])) return null
  let from = caret
  while (from > 0 && /[A-Za-z0-9_.]/.test(text[from - 1])) from--
  if (from === caret) return null
  const word = text.slice(from, caret)
  if (!/^[A-Za-z_]/.test(word)) return null
  const before = from > 0 ? text[from - 1] : ''
  // `Sheet1!A` addresses a cell; `$A` is a reference being typed; `1.5E` and
  // the like are numbers. None is a function name.
  if (before === '!' || before === '$' || /[0-9]/.test(before)) return null
  // a word already followed by `(` IS a call; completing it again would write
  // a second bracket — unless it is still incomplete (the list then replaces
  // the name and keeps the bracket that is there).
  const items = matchFunctions(names, word)
  if (!items.length) return null
  // The word is already a complete name and nothing longer starts with it:
  // there is nothing to offer (`=SUM` still offers SUMIF, SUMIFS…; `=XLOOKUP`
  // offers nothing). Excel keeps the single row; it only covers the cell.
  if (items.length === 1 && items[0] === word.toUpperCase()) return null
  return { word, from, to: caret, items }
}

/**
 * The text after choosing `name` for the word at `from..to`: `NAME(` with
 * the caret after the bracket. A bracket already sitting right after the word
 * is reused rather than doubled, as Excel does.
 */
export function applyCompletion(
  text: string, from: number, to: number, name: string,
): { text: string; caret: number } {
  const hasParen = text[to] === '('
  const ins = hasParen ? name : `${name}(`
  const next = text.slice(0, from) + ins + text.slice(to)
  return { text: next, caret: from + ins.length + (hasParen ? 1 : 0) }
}

// --- argument hints -------------------------------------------------------------

export interface CallAt {
  /** the function's name, uppercased */
  name: string
  /** zero-based index of the argument the caret is in */
  arg: number
  /** offset of the call's `(` */
  open: number
}

/**
 * The innermost FUNCTION call whose brackets hold the caret, and which of its
 * arguments the caret is in.
 *
 * Commas count only at the call's own depth: `=IF(SUM(A1,B1),` is IF's second
 * argument, not its third. A plain grouping bracket `(1+2` is not a call and is
 * stepped over to the call around it; an {array, constant} is opaque to the
 * call it sits in. `null` outside any call, inside a string, or not a formula.
 */
export function callAt(text: string, caret: number): CallAt | null {
  if (!isFormulaText(text)) return null
  if (lexState(text, caret) !== 'code') return null
  type Frame = { kind: 'call' | 'group' | 'array'; name: string; arg: number; open: number }
  const stack: Frame[] = []
  let st: 'code' | 'string' | 'bracket' | 'sheet' = 'code'
  let depth = 0
  const end = Math.min(caret, text.length)
  for (let i = 0; i < end; i++) {
    const c = text[i]
    if (st === 'string') { if (c === '"') st = 'code'; continue }
    if (st === 'sheet') { if (c === "'") st = 'code'; continue }
    if (st === 'bracket') {
      if (c === '[') depth++
      else if (c === ']' && --depth === 0) st = 'code'
      continue
    }
    if (c === '"') { st = 'string'; continue }
    if (c === "'") { st = 'sheet'; continue }
    if (c === '[') { st = 'bracket'; depth = 1; continue }
    if (c === '(') {
      // the identifier right before the bracket (no space: `SUM (` is not a
      // call in Excel either) names the function
      let j = i
      while (j > 0 && /[A-Za-z0-9_.]/.test(text[j - 1])) j--
      const name = text.slice(j, i)
      const isCall = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)
      stack.push({ kind: isCall ? 'call' : 'group', name: isCall ? name.toUpperCase() : '', arg: 0, open: i })
    } else if (c === '{') {
      stack.push({ kind: 'array', name: '', arg: 0, open: i })
    } else if (c === ')') {
      // pop to the matching round bracket (an unclosed `{` inside it closes too)
      while (stack.length && stack[stack.length - 1].kind === 'array') stack.pop()
      stack.pop()
    } else if (c === '}') {
      if (stack.length && stack[stack.length - 1].kind === 'array') stack.pop()
    } else if (c === ',') {
      const top = stack[stack.length - 1]
      if (top && top.kind === 'call') top.arg++
    }
  }
  for (let k = stack.length - 1; k >= 0; k--) {
    const f = stack[k]
    if (f.kind === 'call') return { name: f.name, arg: f.arg, open: f.open }
    // a grouping bracket or an array literal inside a call: the call's own
    // argument is the one being typed, and the commas inside did not count
  }
  return null
}

/** Shorthand: the argument index at the caret, or -1 outside any call. */
export function argIndexAt(text: string, caret: number): number {
  return callAt(text, caret)?.arg ?? -1
}

export interface SigPart {
  text: string
  /** true for the piece naming the argument at the caret */
  current: boolean
}

/**
 * The signature `sig` cut into pieces with the piece for argument `arg` marked,
 * so the widget can bold it with textContent alone.
 *
 * Optional repeats follow Excel's tooltip: past the written arguments, the
 * REPEATING GROUP before `…` takes the argument — `number2` for SUM's tenth,
 * `criteria_range1`/`criteria1` alternately for COUNTIFS. The group is the run
 * of parameters carrying the highest number before the `…`. Past the end of a
 * fixed signature nothing is marked (Excel says "too many arguments" by
 * refusing the formula; the tooltip just stops bolding).
 */
export function signatureParts(sig: string, arg: number): SigPart[] {
  const open = sig.indexOf('(')
  const close = sig.lastIndexOf(')')
  if (open < 0 || close < open) return [{ text: sig, current: false }]
  // slots: [start,end) of each comma-separated piece, commas inside [..] too
  const slots: Array<{ s: number; e: number }> = []
  let s = open + 1
  for (let i = open + 1; i <= close; i++) {
    if (i === close || sig[i] === ',') {
      let a = s, b = i
      while (a < b && sig[a] === ' ') a++
      while (b > a && sig[b - 1] === ' ') b--
      if (b > a) slots.push({ s: a, e: b })
      s = i + 1
    }
  }
  const bare = (k: { s: number; e: number }): string => sig.slice(k.s, k.e).replace(/[[\]]/g, '')
  const dots = slots.findIndex((k) => bare(k) === '…' || bare(k) === '...')
  const args = slots.filter((_, i) => i !== dots)
  let pick: { s: number; e: number } | undefined
  if (arg >= 0) {
    if (dots < 0) pick = args[arg]
    else {
      const pre = slots.slice(0, dots)
      if (arg < pre.length) pick = pre[arg]
      else if (pre.length) {
        const num = (k: { s: number; e: number }): number => {
          const m = /(\d+)$/.exec(bare(k))
          return m ? Number(m[1]) : -1
        }
        const top = Math.max(...pre.map(num))
        let g = 0
        if (top >= 0) for (let i = pre.length - 1; i >= 0 && num(pre[i]) === top; i--) g++
        if (g === 0) g = 1
        pick = pre[pre.length - g + ((arg - pre.length) % g)]
      }
    }
  }
  if (!pick) return [{ text: sig, current: false }]
  // bold the NAME, not the brackets around an optional one
  let a = pick.s, b = pick.e
  while (a < b && sig[a] === '[') a++
  while (b > a && sig[b - 1] === ']') b--
  const out: SigPart[] = []
  if (a > 0) out.push({ text: sig.slice(0, a), current: false })
  out.push({ text: sig.slice(a, b), current: true })
  if (b < sig.length) out.push({ text: sig.slice(b), current: false })
  return out
}

/** The tooltip for the caret, or null: the call's signature, marked. */
export function hintAt(
  text: string, caret: number, sigs: Readonly<Record<string, string>> = FN_SIGNATURE,
): { name: string; arg: number; parts: SigPart[] } | null {
  const c = callAt(text, caret)
  if (!c) return null
  const sig = sigs[c.name]
  if (!sig) return null
  return { name: c.name, arg: c.arg, parts: signatureParts(sig, c.arg) }
}

// --- F4 -----------------------------------------------------------------------

/**
 * One end of a reference: `$A$1`, `A1`, `$A` (column), `$1` (row). Sheet
 * qualifier separately. Column letters are capped at 3 (XFD), as a1.ts does.
 */
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?[0-9]+`
const COLR = String.raw`\$?[A-Za-z]{1,3}`
const ROWR = String.raw`\$?[0-9]+`
const SHEET = String.raw`(?:'(?:[^']|'')+'|[A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_.\u00C0-\uFFFF]*)!`
const REF_AT = new RegExp(
  `(${SHEET})?(?:(${CELL})(?::(${CELL}))?|(${COLR}):(${COLR})|(${ROWR}):(${ROWR}))`, 'y',
)

interface RefTok { from: number; to: number; sheet: string; a: string; b?: string; kind: 'cell' | 'col' | 'row' }

/** Every reference token in a formula, strings/[columns] skipped. */
export function refTokens(text: string): RefTok[] {
  const out: RefTok[] = []
  let i = 0
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (c === '"') { i++; while (i < n && text[i] !== '"') i++; i++; continue }
    if (c === '[') {
      let d = 0
      for (; i < n; i++) { if (text[i] === '[') d++; else if (text[i] === ']' && --d === 0) { i++; break } }
      continue
    }
    // a token can only START where a word does not continue from the left
    const prev = i > 0 ? text[i - 1] : ''
    if (/[A-Za-z0-9_.$']/.test(prev)) { i++; continue }
    REF_AT.lastIndex = i
    const m = REF_AT.exec(text)
    if (m && m[0].length) {
      const to = i + m[0].length
      const next = text[to] ?? ''
      // `LOG10(` is a function, `A1B` a name, `A1!` a sheet called A1
      const ok = !/[A-Za-z0-9_.(!$[]/.test(next)
      if (ok) {
        const sheet = m[1] ?? ''
        if (m[2]) out.push({ from: i, to, sheet, a: m[2], b: m[3], kind: 'cell' })
        else if (m[4]) out.push({ from: i, to, sheet, a: m[4], b: m[5], kind: 'col' })
        else out.push({ from: i, to, sheet, a: m[6], b: m[7], kind: 'row' })
        i = to
        continue
      }
    }
    if (c === "'") { i++; while (i < n && text[i] !== "'") i++; i++; continue }
    i++
  }
  return out
}

/** A1 → $A$1 → A$1 → $A1 → A1: the four states in Excel's F4 order. */
function nextCell(ref: string, state?: [boolean, boolean]): string {
  const m = /^(\$?)([A-Za-z]+)(\$?)([0-9]+)$/.exec(ref)!
  const [ac, ar] = state ?? [m[1] === '$', m[3] === '$']
  // (col,row): FF → TT → FT → TF → FF
  const nx: [boolean, boolean] = !ac && !ar ? [true, true] : ac && ar ? [false, true] : !ac && ar ? [true, false] : [false, false]
  return `${nx[0] ? '$' : ''}${m[2]}${nx[1] ? '$' : ''}${m[4]}`
}
const stateOf = (ref: string): [boolean, boolean] => {
  const m = /^(\$?)([A-Za-z]+)(\$?)([0-9]+)$/.exec(ref)!
  return [m[1] === '$', m[3] === '$']
}
/** A whole column or row end has one axis, so F4 toggles it: A ↔ $A. */
const toggleOne = (ref: string, abs: boolean): string => (abs ? '$' : '') + ref.replace(/^\$/, '')

/**
 * F4: cycle the reference the caret is IN or sits right AFTER, as Excel does.
 *
 * A1 → $A$1 → A$1 → $A1 → A1. A range moves both ends together, to the state
 * that follows its FIRST end's (so mixed `$A1:B2` becomes `A1:B2`, both ends
 * the successor of `$A1`). The sheet qualifier is kept
 * as typed. A whole-column (`A:B`) or whole-row (`1:3`) range has one axis and
 * toggles between relative and absolute. The caret lands after the reference.
 * `null` when there is no reference there (Excel's F4 then does nothing while
 * editing).
 */
export function cycleAbsolute(text: string, caret: number): { text: string; caret: number } | null {
  if (!isFormulaText(text)) return null
  const tok = refTokens(text).find((t) => caret >= t.from && caret <= t.to)
  if (!tok) return null
  let a: string, b: string | undefined
  if (tok.kind === 'cell') {
    const st = stateOf(tok.a)
    a = nextCell(tok.a, st)
    b = tok.b !== undefined ? nextCell(tok.b, st) : undefined
  } else {
    const abs = !tok.a.startsWith('$')
    a = toggleOne(tok.a, abs)
    b = toggleOne(tok.b!, abs)
  }
  const ref = tok.sheet + a + (b !== undefined ? `:${b}` : '')
  const next = text.slice(0, tok.from) + ref + text.slice(tok.to)
  return { text: next, caret: tok.from + ref.length }
}
