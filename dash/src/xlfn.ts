// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The `_xlfn.` spelling a .xlsx file needs for every function newer than 2007.
//
// WHY A FILE HOLDS SOMETHING NOBODY TYPED. The OOXML format froze its function
// list in 2007, and every function Excel added since is written into a file
// with a prefix: `_xlfn.XLOOKUP(…)`, `_xlfn._xlws.FILTER(…)`, and — for the
// names LET and LAMBDA bind — `_xlfn.LET(_xlpm.x, 2, _xlpm.x*3)`. Excel shows
// none of it; it reads the prefix and drops it. A file WITHOUT the prefix is
// not a harmless spelling difference: Excel opens `XLOOKUP(…)` written bare as
// an unknown name, and the cell reads `#NAME?` until somebody retypes it.
//
// So export adds the prefix and import takes it off, and both walk the formula
// as TOKENS — a function name inside "quoted text" or a 'Sheet name' is not a
// function and is never touched.
//
// IMPORT STRIPS ONLY WHAT DASH COMPUTES AS EXCEL DOES (`XLFN_LIVE`).
// `_xlfn.GROUPBY(…)` — or `_xlfn.XLOOKUP(…)`, whose match modes dash lacks — stays exactly as it
// was: dash cannot compute it, so the import keeps Excel's cached value and the
// formula text beside it (xlsx.ts `xlsxF`), and that text has to go back out
// with its prefix intact or the round trip turns a working Excel formula into a
// `#NAME?`. A prefix that comes off is one export will put back.

/** dash's functions that Excel writes with a prefix, and the prefix it writes. */
const PREFIX: Record<string, string> = {}
for (const fn of [
  'BYCOL', 'BYROW', 'CHOOSECOLS', 'CHOOSEROWS', 'CONCAT', 'DAYS', 'DROP', 'EXPAND', 'HSTACK',
  'IFNA', 'IFS', 'LAMBDA', 'LET', 'MAKEARRAY', 'MAP', 'MAXIFS', 'MINIFS', 'MODE.SNGL',
  'PERCENTILE.INC', 'QUARTILE.INC', 'RANK.EQ', 'REDUCE', 'SCAN', 'SEQUENCE', 'STDEV.P',
  'STDEV.S', 'SWITCH', 'TAKE', 'TEXTAFTER', 'TEXTBEFORE', 'TEXTJOIN', 'TEXTSPLIT', 'TOCOL',
  'TOROW', 'UNIQUE', 'VAR.P', 'VAR.S', 'VSTACK', 'WRAPCOLS', 'WRAPROWS', 'XLOOKUP', 'XMATCH',
  'XOR',
  // Excel 2010/2013/2016 additions dash computes (the finance/date pack).
  'AGGREGATE', 'BASE', 'DECIMAL', 'FORECAST.LINEAR', 'ISOWEEKNUM', 'NETWORKDAYS.INTL',
  'NUMBERVALUE', 'PERCENTRANK.INC', 'RANK.AVG', 'UNICHAR', 'UNICODE', 'WORKDAY.INTL',
]) PREFIX[fn] = '_xlfn.'
// The two "worksheet" functions carry a second prefix, and only these two.
PREFIX.FILTER = '_xlfn._xlws.'
PREFIX.SORT = '_xlfn._xlws.'

/** The function names this module prefixes on export — the rig holds it against formula.ts. */
export const XLFN_FUNCTIONS: readonly string[] = Object.keys(PREFIX)

/**
 * The prefixed functions an IMPORT may take the prefix off — and so bring in
 * LIVE, computed by dash instead of showing the number Excel saved.
 *
 * Not every function above. Exporting with the prefix is always right; going
 * live on import is right only where dash computes what Excel computes for
 * EVERY argument a file can hold. dash's XLOOKUP reads no match_mode or
 * search_mode, so `_xlfn.XLOOKUP(2.5,A2:A3,B2:B3,,-1)` (Excel: the next smaller
 * match, 10) would go live as #N/A — a right number replaced by a wrong one,
 * the damage xlsx.ts `liveFormula` exists to prevent. Before this module every
 * prefixed function was refused on import, so a function left off this list
 * behaves exactly as it always did: Excel's value kept, the text kept beside
 * it, the prefix written back out. These are the ones the LET/LAMBDA rig
 * (test-dash-lambda.ts) holds to Excel argument by argument; one joins when
 * its every argument is read as Excel reads it.
 */
export const XLFN_LIVE: ReadonlySet<string> = new Set([
  'LET', 'LAMBDA', 'MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY',
  'TEXTSPLIT', 'TEXTBEFORE', 'TEXTAFTER', 'HSTACK', 'VSTACK', 'TAKE', 'DROP',
  'CHOOSECOLS', 'CHOOSEROWS', 'WRAPROWS', 'WRAPCOLS', 'TOCOL', 'TOROW', 'EXPAND',
])

type Tok = { k: 'id' | 'other'; s: string }

/**
 * A formula in pieces: identifiers (dotted, as Excel's are: `STDEV.S`,
 * `_xlfn.LET`, `_xlpm.x`) and everything else verbatim, with "text" and
 * 'Sheet names' kept whole so nothing inside them is ever read as a word.
 */
function tokens(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  let other = ''
  const flush = () => { if (other) { out.push({ k: 'other', s: other }); other = '' } }
  while (i < src.length) {
    const c = src[i]
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < src.length) {
        if (src[j] === c) { if (src[j + 1] === c) { j += 2; continue } break }
        j++
      }
      other += src.slice(i, j + 1)
      i = j + 1
      continue
    }
    if (c === '[') {
      const j = src.indexOf(']', i)
      const end = j < 0 ? src.length : j + 1
      other += src.slice(i, end)
      i = end
      continue
    }
    if (/[A-Za-z_\\]/.test(c)) {
      let j = i + 1
      while (j < src.length && /[A-Za-z0-9_.]/.test(src[j])) j++
      flush()
      out.push({ k: 'id', s: src.slice(i, j) })
      i = j
      continue
    }
    other += c
    i++
  }
  flush()
  return out
}

/** Is token `i` a function name — the next thing after it (spaces aside) is `(`? */
const isCall = (t: Tok[], i: number): boolean => {
  const next = t[i + 1]
  return next !== undefined && next.k === 'other' && /^\s*\(/.test(next.s)
}

/** Is token `i` the sheet half of `Sheet1!A1` — followed by `!`? */
const isSheet = (t: Tok[], i: number): boolean => {
  const next = t[i + 1]
  return next !== undefined && next.k === 'other' && next.s.startsWith('!')
}

/**
 * The names LET and LAMBDA bind anywhere in a formula, lower-cased.
 *
 * Read off the token stream: a LET's arguments 1, 3, 5 … before its last, and
 * a LAMBDA's arguments before its last, when the argument is a single word.
 * Exported because the import's liveness gate must not read `x` in
 * `LET(x, 2, x*3)` as an unknown defined name.
 */
export function boundNames(src: string): Set<string> {
  const t = tokens(src)
  const out = new Set<string>()
  for (let i = 0; i < t.length; i++) {
    if (t[i].k !== 'id' || !isCall(t, i)) continue
    const fn = t[i].s.replace(/^(?:_xlfn\.)+/i, '').toUpperCase()
    if (fn !== 'LET' && fn !== 'LAMBDA') continue
    // Walk the argument list at depth 1, collecting each argument's tokens.
    const args: Tok[][] = [[]]
    let depth = 0
    for (let j = i + 1; j < t.length; j++) {
      const tk = t[j]
      if (tk.k === 'id') { if (depth === 1) args[args.length - 1].push(tk); continue }
      let closed = false
      let quote = ''
      for (const ch of tk.s) {
        // a comma inside "text" or a 'Sheet name' separates nothing
        if (quote) { if (ch === quote) quote = ''; continue }
        if (ch === '"' || ch === "'") { quote = ch; if (depth === 1) args[args.length - 1].push({ k: 'other', s: ch }); continue }
        if (ch === '(') { depth++; if (depth === 1) continue }
        if (ch === ')') { depth--; if (depth === 0) { closed = true; break } }
        if (ch === ',' && depth === 1) { args.push([]); continue }
        if (depth === 1 && !/\s/.test(ch)) args[args.length - 1].push({ k: 'other', s: ch })
      }
      if (closed) break
    }
    for (let k = 0; k < args.length - 1; k++) {
      if (fn === 'LET' && k % 2 === 1) continue
      const a = args[k]
      if (a.length === 1 && a[0].k === 'id') out.add(a[0].s.replace(/^_xlpm\./i, '').toLowerCase())
    }
  }
  return out
}

/**
 * WHERE each LET or LAMBDA name is that name: its own spelling in the argument
 * list, and from the point it is bound to its closing bracket. A LET value
 * cannot see the name it is the value of (`LET(rate, rate*2, rate)` reads the
 * outer `rate` once), so the span opens after the value.
 */
export function bindingSpans(src: string): Array<{ name: string; from: number; to: number }> {
  if (!/\b(?:LET|LAMBDA)\s*\(/i.test(src)) return []
  const out: Array<{ name: string; from: number; to: number }> = []
  type Frame = { fn: string; arg: number; parts: number; word: string; at: number; wait?: string; open: number[] }
  const stack: Frame[] = []
  const saw = (): void => { const f = stack[stack.length - 1]; if (f) f.parts++ }
  let call = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (/[A-Za-z_\\]/.test(c)) {
      let j = i + 1
      while (j < src.length && /[A-Za-z0-9_.]/.test(src[j])) j++
      call = src.slice(i, j)
      saw()
      const f = stack[stack.length - 1]
      if (f) { f.word = call; f.at = i }
      i = j
      continue
    }
    const f = stack[stack.length - 1]
    if (c === '(') {
      saw()
      const fn = call.replace(/^(?:_xlfn\.)+/i, '').toUpperCase()
      stack.push({ fn: fn === 'LET' || fn === 'LAMBDA' ? fn : '', arg: 0, parts: 0, word: '', at: 0, open: [] })
    } else if (c === ',' && f) {
      const bind = (name: string): void => { f.open.push(out.length); out.push({ name, from: i, to: src.length }) }
      if (f.wait) { bind(f.wait); f.wait = undefined }
      else if (f.fn && f.parts === 1 && f.word && (f.fn === 'LAMBDA' || f.arg % 2 === 0)) {
        const name = f.word.toLowerCase()
        out.push({ name, from: f.at, to: f.at + f.word.length })
        if (f.fn === 'LET') f.wait = name
        else bind(name)
      }
      f.arg++; f.parts = 0; f.word = ''
    } else if (c === ')' && f) {
      for (const k of f.open) out[k].to = i
      stack.pop()
    } else saw()
    call = ''
    if (c === '"' || c === "'") {
      i++
      while (i < src.length) { if (src[i] === c) { if (src[i + 1] === c) { i += 2; continue } break } i++ }
    } else if (c === '[') {
      const j = src.indexOf(']', i)
      i = j < 0 ? src.length : j
    }
    i++
  }
  return out
}

/**
 * dash's formula text as a .xlsx `<f>` element must spell it: every function
 * newer than 2007 prefixed, every LET/LAMBDA name written `_xlpm.name`. A
 * prefix already there is left alone, so text an import kept verbatim is not
 * prefixed twice.
 */
export function toXlsxFormula(src: string): string {
  if (!/[A-Za-z]/.test(src)) return src
  const t = tokens(src)
  const bound = boundNames(src)
  return t.map((tk, i) => {
    if (tk.k !== 'id' || tk.s.startsWith('_') || isSheet(t, i)) return tk.s
    if (isCall(t, i)) {
      const p = PREFIX[tk.s.toUpperCase()]
      if (p && !bound.has(tk.s.toLowerCase())) return p + tk.s
    }
    return bound.has(tk.s.toLowerCase()) ? `_xlpm.${tk.s}` : tk.s
  }).join('')
}

/**
 * A .xlsx `<f>` element's text as dash spells it: the prefixes Excel wrote
 * taken off every function dash computes, and off every LET/LAMBDA name.
 * `known` is the function list (upper-case); a prefixed function outside it
 * keeps its prefix — see the header for why.
 */
export function fromXlsxFormula(src: string, known: ReadonlySet<string>): string {
  if (!src.includes('_xl')) return src
  return tokens(src).map((tk) => {
    if (tk.k !== 'id') return tk.s
    if (/^_xlpm\./i.test(tk.s)) return tk.s.slice(6)
    const m = /^(?:_xlfn\.)(?:_xlws\.)?(.+)$/i.exec(tk.s)
    return m && known.has(m[1].toUpperCase()) ? m[1] : tk.s
  }).join('')
}
