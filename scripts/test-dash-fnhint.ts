#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash in-cell formula help, the text half (dash/src/fnhint.ts): the
// autocomplete's word and list, what choosing an item writes, which argument
// of which call the caret is in, the signature with that argument marked, and
// F4's absolute-reference cycle — with no DOM.
//
//   node scripts/test-dash-fnhint.ts
//
// WHAT THIS PROVES.
//
//   1. THE LIST OPENS ON A FUNCTION NAME BEING TYPED and nowhere else: not in a
//      "string", a [column], a 'sheet name', after `Sheet!` or `$`, mid-word, in
//      a number, or in text that is not a formula. Prefix matches come first.
//   2. CHOOSING writes `NAME(` with the caret inside, reusing a `(` already
//      there instead of doubling it.
//   3. THE ARGUMENT INDEX counts commas at the call's own depth only — nested
//      calls, {array,constants}, strings with commas, [col, names] and grouping
//      brackets do not advance it — and finds the innermost CALL.
//   4. THE SIGNATURE marks the right piece, including Excel's repeating groups
//      past the written arguments (SUM's number2…, COUNTIFS' pairs, IFS).
//   5. F4 cycles A1 → $A$1 → A$1 → $A1 → A1 (Excel's order), both ends of a
//      range together, keeps a sheet qualifier, finds the ref the caret is in
//      or just after, and leaves strings and function names like LOG10( alone.

const {
  completionAt, applyCompletion, callAt, argIndexAt, signatureParts, hintAt, cycleAbsolute, refTokens,
} = await import('../dash/src/fnhint.ts')
const { FN_SIGNATURE } = await import('../dash/src/fnsig.ts')

let checks = 0
let failures = 0
function ok(cond: unknown, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const eq = (a: unknown, b: unknown, msg: string): void =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`)
const end = (s: string) => s.length

// --- 1. completion ------------------------------------------------------------
console.log('\n1. the autocomplete opens on a function name being typed')
{
  const c = completionAt('=SU', 3)
  ok(c !== null, '=SU opens the list')
  eq(c && [c.from, c.to, c.word], [1, 3, 'SU'], '=SU replaces chars 1..3')
  const items = c?.items ?? []
  ok(['SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'SUBSTITUTE', 'SUBTOTAL'].every((n) => items.includes(n)), '=SU lists SUM, SUMIF, SUMIFS, SUMPRODUCT, SUBSTITUTE, SUBTOTAL')
  ok(items.every((n) => n.startsWith('SU')), 'all of =SU\'s are prefix matches')
  const xl = completionAt('=xl', 3)
  eq(xl?.items[0], 'XLOOKUP', 'lowercase =xl offers XLOOKUP first')
  // prefix before substring
  const look = completionAt('=LOOK', 5)?.items ?? []
  eq(look[0], 'LOOKUP', '=LOOK: the prefix match LOOKUP comes first')
  ok(look.indexOf('VLOOKUP') > look.indexOf('LOOKUP') && look.includes('XLOOKUP'), '=LOOK: substring matches (VLOOKUP, XLOOKUP) follow')
  ok(completionAt('=A1+IF', 6)?.items.includes('IFERROR'), 'after an operator: =A1+IF offers IFERROR')
  ok(completionAt('=SUM(A1,cou', 11)?.items[0] === 'COUNT', 'inside a call after a comma')
  ok(completionAt(' =su', 4) !== null, 'leading blank before = is still a formula')

  eq(completionAt('SU', 2), null, 'not a formula: no list')
  eq(completionAt('="SU', 4), null, 'inside a "string": no list')
  eq(completionAt('="a""SU', 7), null, 'inside a string with an escaped quote: no list')
  ok(completionAt('="x"&SU', 7) !== null, 'after a closed string: list')
  eq(completionAt('=[Sales SU', 10), null, 'inside a [column name]: no list')
  eq(completionAt("='My SU", 7), null, "inside a 'sheet name': no list")
  eq(completionAt('=Sheet1!A', 9), null, 'after Sheet!: an address, not a function')
  eq(completionAt('=$A', 3), null, 'after $: a reference, not a function')
  eq(completionAt('=1E', 3), null, 'a number like 1E: no list')
  eq(completionAt('=SUM', 2), null, 'caret in the middle of a word: no list')
  eq(completionAt('=', 1), null, 'nothing typed after =: no list')
  eq(completionAt('=SUM(', 5), null, 'right after the bracket: no list')
  eq(completionAt('=QQQ', 4), null, 'nothing matches: no list')
  eq(completionAt('=XLOOKUP', 8), null, 'a complete name with nothing longer: no list')
  ok(completionAt('=SUM', 4)?.items.includes('SUMIF'), 'a complete name with longer ones (=SUM) still offers them')
  eq(completionAt('=SU', 99), null, 'caret past the end: no list')
  eq(completionAt('=SU', 3, ['SUM', 'ABS'])?.items, ['SUM'], 'the name list can be supplied (used for tests and future names)')
}

// --- 2. applying a completion ---------------------------------------------------
console.log('\n2. choosing an item writes NAME( with the caret inside')
{
  eq(applyCompletion('=XL', 1, 3, 'XLOOKUP'), { text: '=XLOOKUP(', caret: 9 }, '=XL → =XLOOKUP(')
  eq(applyCompletion('=A1+su', 4, 6, 'SUM'), { text: '=A1+SUM(', caret: 8 }, 'lowercase word replaced by the canonical name')
  eq(applyCompletion('=SU(A1)', 1, 3, 'SUM'), { text: '=SUM(A1)', caret: 5 }, 'an existing ( is reused, not doubled')
  eq(applyCompletion('=SU+1', 1, 3, 'SUM'), { text: '=SUM(+1', caret: 5 }, 'text after the word is kept')
}

// --- 3. argument index --------------------------------------------------------------
console.log('\n3. the argument at the caret')
{
  eq(callAt('=SUM(', 5), { name: 'SUM', arg: 0, open: 4 }, '=SUM( → SUM arg 0')
  eq(argIndexAt('=SUM(A1,', 8), 1, '=SUM(A1, → arg 1')
  eq(argIndexAt('=SUM(A1,B1,', 11), 2, 'two commas → arg 2')
  eq(argIndexAt('=sum(A1,', 8), 1, 'lowercase name')
  eq(callAt('=IF(SUM(A1,B1),', 15)?.name, 'IF', 'after a closed nested call, back in IF')
  eq(argIndexAt('=IF(SUM(A1,B1),', 15), 1, '…and the nested commas did not count')
  eq(callAt('=IF(A1>0,SUM(A1,', 16), { name: 'SUM', arg: 1, open: 12 }, 'inside the nested call: the INNERMOST')
  eq(argIndexAt('=IF("a,b",', 10), 1, 'a comma in a string does not count')
  eq(argIndexAt('=IF("a""(,b",', 13), 1, 'nor with an escaped quote and a bracket in it')
  eq(argIndexAt('=SUM({1,2,3},', 13), 1, 'commas in an {array} do not count')
  eq(argIndexAt('=SUM({1,2', 9), 0, 'inside an unclosed array: still SUM\'s arg 0')
  eq(argIndexAt('=SUM([a,b],', 11), 1, 'a comma in a [column] does not count')
  eq(argIndexAt("=SUM('a,(b'!A1,", 15), 1, "a comma or bracket in a 'sheet' does not count")
  eq(argIndexAt('=SUM((1,2),', 11), 1, 'a grouping bracket\'s commas do not count')
  eq(callAt('=SUM((1+', 8)?.name, 'SUM', 'inside a grouping bracket: the call around it')
  eq(callAt('=(1+', 4), null, 'a grouping bracket alone: no call')
  eq(callAt('=SUM(A1)', 8), null, 'after the closing bracket: no call')
  eq(callAt('=SUM(A1)+MAX(', 13)?.name, 'MAX', 'the second of two calls')
  eq(callAt('=SUM(A1,B1)', 6), { name: 'SUM', arg: 0, open: 4 }, 'caret inside earlier text: counts only what is before it')
  eq(callAt('=SUM("x', 7), null, 'caret inside a string: no hint')
  eq(callAt('SUM(', 4), null, 'not a formula: no hint')
  eq(callAt('=LOG10(', 7)?.name, 'LOG10', 'a name with digits')
  eq(callAt('=Sheet1!A1+ROUND(', 17)?.name, 'ROUND', 'sheet ref before a call')
}

// --- 4. signature marking ------------------------------------------------------------
console.log('\n4. the signature with the current argument marked')
{
  const cur = (sig: string, i: number) => signatureParts(sig, i).find((p) => p.current)?.text ?? null
  const joined = (sig: string, i: number) => signatureParts(sig, i).map((p) => p.text).join('')
  const SUM = FN_SIGNATURE.SUM
  eq(cur(SUM, 0), 'number1', 'SUM arg 0 → number1')
  eq(cur(SUM, 1), 'number2', 'SUM arg 1 → number2 (brackets left plain)')
  eq(cur(SUM, 9), 'number2', 'SUM arg 9 → the repeating number2')
  eq(joined(SUM, 1), SUM, 'the pieces join back to the signature')
  eq(cur(FN_SIGNATURE.VLOOKUP, 2), 'col_index', 'VLOOKUP arg 2 → col_index')
  eq(cur(FN_SIGNATURE.VLOOKUP, 3), 'range_lookup', 'VLOOKUP arg 3 → range_lookup')
  eq(cur(FN_SIGNATURE.VLOOKUP, 4), null, 'VLOOKUP arg 4 → nothing marked (too many)')
  eq(cur(FN_SIGNATURE.COUNTIFS, 2), 'criteria_range1', 'COUNTIFS arg 2 → repeats criteria_range1')
  eq(cur(FN_SIGNATURE.COUNTIFS, 3), 'criteria1', 'COUNTIFS arg 3 → repeats criteria1')
  eq(cur(FN_SIGNATURE.IFS, 2), 'test2', 'IFS arg 2 → test2 inside [test2, value2]')
  eq(cur(FN_SIGNATURE.IFS, 3), 'value2', 'IFS arg 3 → value2')
  eq(cur(FN_SIGNATURE.IFS, 4), 'test2', 'IFS arg 4 → test2 again')
  eq(cur(FN_SIGNATURE.TEXTJOIN, 5), 'text1', 'TEXTJOIN arg 5 → text1')
  eq(cur(FN_SIGNATURE.NOW, 0), null, 'NOW() has no argument to mark')
  eq(cur(SUM, -1), null, 'arg -1 marks nothing')
  eq(joined(FN_SIGNATURE.IFS, 3), FN_SIGNATURE.IFS, 'IFS pieces join back')
  for (const [name, sig] of Object.entries(FN_SIGNATURE)) {
    for (let i = 0; i < 6; i++) {
      if (signatureParts(sig, i).map((p) => p.text).join('') !== sig) { ok(false, `${name} arg ${i} pieces do not join back`); break }
    }
  }
  ok(true, 'every signature, args 0–5: the pieces join back to it')
  const h = hintAt('=SUM(A1,', 8)
  eq(h && [h.name, h.arg, h.parts.find((p) => p.current)?.text], ['SUM', 1, 'number2'], 'hintAt =SUM(A1, → SUM, number2')
  eq(hintAt('=NOSUCH(', 8), null, 'an unknown function: no hint')
}

// --- 5. F4 ---------------------------------------------------------------------------
console.log('\n5. F4 cycles the reference at the caret')
{
  const f4 = (s: string, c = s.length) => cycleAbsolute(s, c)
  eq(f4('=A1'), { text: '=$A$1', caret: 5 }, 'A1 → $A$1')
  eq(f4('=$A$1'), { text: '=A$1', caret: 4 }, '$A$1 → A$1')
  eq(f4('=A$1'), { text: '=$A1', caret: 4 }, 'A$1 → $A1')
  eq(f4('=$A1'), { text: '=A1', caret: 3 }, '$A1 → A1 (back to the start)')
  let s = '=b12'
  for (let i = 0; i < 4; i++) s = f4(s)!.text
  eq(s, '=b12', 'four presses come home, case kept')
  eq(f4('=A1:B2'), { text: '=$A$1:$B$2', caret: 10 }, 'range: both ends')
  eq(f4('=$A$1:$B$2')?.text, '=A$1:B$2', 'range: second state')
  eq(f4('=$A1:B2')?.text, '=A1:B2', 'mixed range: both ends follow the first end')
  eq(f4('=Sheet2!A1'), { text: '=Sheet2!$A$1', caret: 12 }, 'sheet-qualified')
  eq(f4("='My Sheet'!A1:B2")?.text, "='My Sheet'!$A$1:$B$2", 'quoted sheet with a range')
  eq(f4("='It''s'!C3")?.text, "='It''s'!$C$3", "quoted sheet with an escaped ''")
  eq(f4('=SUM(A1,B2)', 7), { text: '=SUM($A$1,B2)', caret: 9 }, 'caret just after A1 inside a call')
  eq(f4('=SUM(A1,B2)', 6)?.text, '=SUM($A$1,B2)', 'caret in the middle of A1')
  eq(f4('=SUM(A1,B2)', 10)?.text, '=SUM(A1,$B$2)', 'caret after B2')
  eq(f4('=A1+B2', 3)?.text, '=$A$1+B2', 'caret between A1 and +')
  eq(f4('=A:B')?.text, '=$A:$B', 'whole columns toggle to absolute')
  eq(f4('=$A:$B')?.text, '=A:B', '…and back')
  eq(f4('=1:3')?.text, '=$1:$3', 'whole rows toggle')
  eq(f4('=SUM(', 5), null, 'no reference at the caret: nothing')
  eq(f4('="A1"', 4), null, 'A1 inside a string is not a reference')
  eq(f4('=LOG10(2)', 6), null, 'LOG10( is a function, not a reference')
  eq(f4('=[A1]', 3), null, 'a [column] called A1 is not a reference')
  eq(f4('A1'), null, 'not a formula: nothing')
  eq(f4('=A1B'), null, 'A1B is a name, not a reference')
  eq(refTokens('=SUM(A1:B2,C3)+Sheet1!D4').map((t) => [t.from, t.to]), [[5, 10], [11, 13], [15, 24]], 'refTokens finds each reference once')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
