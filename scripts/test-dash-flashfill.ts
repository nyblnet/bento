#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash FLASH FILL rig — Excel's ⌘E, from the engine to the key.
//
//   node scripts/test-dash-flashfill.ts
//
// WHY THIS EXISTS. Flash Fill writes a column of cells from a program nobody
// wrote down, so every way it can be wrong is quiet: a first name that is
// "Jean" instead of "Jean-Luc", a constant "John" copied down a column of
// Marys, a header row read as an example, a target cell the author had already
// filled written over. Five things are pinned:
//
//   1. THE CORPUS. ~40 example sets — names, initials, emails, reorders, two
//      columns into one, digits, phone parts, case — each with the outputs
//      Excel produces for the rows it fills.
//   2. REFUSAL. No consistent program, or a program that is only a constant,
//      is "Flash Fill didn't find a pattern", never a guess.
//   3. DETERMINISM. The same examples give the same program, byte for byte.
//   4. BOTH KINDS, through a real Store: a spreadsheet fills from the region
//      around the active cell, a dataset fills its column — one commit, one
//      undo, never over a cell that holds something.
//   5. THE DOORS. ⌘E / ctrl+E in select.ts's map, the dispatch in main.ts, the
//      Data menu button, and the action-table row in tabs.ts.

import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { flashFill, synthesize, runProgram, proper, planCanvasFlashFill, planTableFlashFill } =
  await import('../dash/src/flashfill.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { Store, readCell } = await import('../dash/src/store.ts')
const { keyToAction } = await import('../dash/src/select.ts')
const { ACTIONS, actionApplies } = await import('../dash/src/tabs.ts')

type Patch = import('../dash/src/store.ts').Patch
type CanvasSheet = import('../dash/src/model.ts').CanvasSheet
type TableSheet = import('../dash/src/model.ts').TableSheet

let failures = 0
let checks = 0
const j = (v: unknown): string => JSON.stringify(v)
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
function eq(got: unknown, want: unknown, msg: string): void {
  const same = j(got) === j(want)
  ok(same, same ? msg : `${msg} — got ${j(got)}, wanted ${j(want)}`)
}

// --- 1. the corpus ------------------------------------------------------------
//
// Each case: source rows, the example outputs (the first `ex` rows), and what
// the remaining rows must become. A single-source case is written as plain
// strings; a multi-source case as arrays.

interface Case {
  name: string
  rows: Array<string | string[]>
  ex: string[]
  want: Array<string | null>
}

const NAMES = ['John Smith', 'Mary Jones', 'Ada Lovelace', 'Grace Hopper']
const CASES: Case[] = [
  { name: 'first name', rows: NAMES, ex: ['John'], want: ['Mary', 'Ada', 'Grace'] },
  { name: 'last name', rows: NAMES, ex: ['Smith'], want: ['Jones', 'Lovelace', 'Hopper'] },
  { name: 'initials J.S.', rows: NAMES, ex: ['J.S.'], want: ['M.J.', 'A.L.', 'G.H.'] },
  { name: 'initials without dots', rows: NAMES, ex: ['JS'], want: ['MJ', 'AL', 'GH'] },
  { name: '"Smith, John" reorder', rows: NAMES, ex: ['Smith, John'], want: ['Jones, Mary', 'Lovelace, Ada', 'Hopper, Grace'] },
  { name: '"John Smith" from "Smith, John"', rows: ['Smith, John', 'Jones, Mary', 'Hopper, Grace'], ex: ['John Smith'], want: ['Mary Jones', 'Grace Hopper'] },
  { name: 'first initial + last name', rows: NAMES, ex: ['J. Smith'], want: ['M. Jones', 'A. Lovelace', 'G. Hopper'] },
  { name: 'last name, first initial', rows: NAMES, ex: ['Smith J'], want: ['Jones M', 'Lovelace A', 'Hopper G'] },
  { name: 'user name from email', rows: ['john.smith@x.com', 'mary.jones@y.org', 'ada@lovelace.co.uk'], ex: ['john.smith'], want: ['mary.jones', 'ada'] },
  { name: 'domain from email', rows: ['john.smith@x.com', 'mary.jones@y.org', 'ada@lovelace.co.uk'], ex: ['x.com'], want: ['y.org', 'lovelace.co.uk'] },
  { name: 'combine first + last (two columns)', rows: [['John', 'Smith'], ['Mary', 'Jones'], ['Ada', 'Lovelace']], ex: ['John Smith'], want: ['Mary Jones', 'Ada Lovelace'] },
  { name: 'last, first from two columns', rows: [['John', 'Smith'], ['Mary', 'Jones']], ex: ['Smith, John'], want: ['Jones, Mary'] },
  { name: 'email from two columns', rows: [['John', 'Smith'], ['Mary', 'Jones']], ex: ['john.smith@acme.com'], want: ['mary.jones@acme.com'] },
  { name: 'digits from "Order #12345"', rows: ['Order #12345', 'Order #7', 'Order #998877'], ex: ['12345'], want: ['7', '998877'] },
  { name: 'area code', rows: ['(415) 555-0100', '(212) 555-0199', '(650) 253-0000'], ex: ['415'], want: ['212', '650'] },
  { name: 'phone line number', rows: ['(415) 555-0100', '(212) 555-0199'], ex: ['0100'], want: ['0199'] },
  { name: 'phone reformat', rows: ['(415) 555-0100', '(212) 555-0199'], ex: ['415-555-0100'], want: ['212-555-0199'] },
  { name: 'capitalise', rows: ['john smith', 'MARY JONES', 'ada lovelace'], ex: ['John Smith'], want: ['Mary Jones', 'Ada Lovelace'] },
  { name: 'upper case', rows: ['john smith', 'Mary Jones'], ex: ['JOHN SMITH'], want: ['MARY JONES'] },
  { name: 'lower case', rows: ['John Smith', 'MARY JONES'], ex: ['john smith'], want: ['mary jones'] },
  { name: 'initials from lower case', rows: ['john smith', 'mary jones'], ex: ['J.S.'], want: ['M.J.'] },
  { name: 'last name upper', rows: NAMES, ex: ['SMITH'], want: ['JONES', 'LOVELACE', 'HOPPER'] },
  { name: 'year from ISO date', rows: ['2026-12-21', '1999-01-05'], ex: ['2026'], want: ['1999'] },
  { name: 'reorder ISO date to D/M/Y', rows: ['2026-12-21', '1999-01-05'], ex: ['21/12/2026'], want: ['05/01/1999'] },
  { name: 'file extension', rows: ['report.final.pdf', 'photo.jpeg', 'notes.txt'], ex: ['pdf'], want: ['jpeg', 'txt'] },
  { name: 'file stem', rows: ['report.pdf', 'photo.jpeg'], ex: ['report'], want: ['photo'] },
  { name: 'city from "City, ST 94105"', rows: ['San Francisco, CA 94105', 'Austin, TX 73301'], ex: ['San Francisco'], want: ['Austin'] },
  { name: 'state from "City, ST 94105"', rows: ['San Francisco, CA 94105', 'Austin, TX 73301'], ex: ['CA'], want: ['TX'] },
  { name: 'zip from "City, ST 94105"', rows: ['San Francisco, CA 94105', 'Austin, TX 73301'], ex: ['94105'], want: ['73301'] },
  { name: 'SKU prefix', rows: ['ABC-123-XYZ', 'DEF-456-UVW'], ex: ['ABC'], want: ['DEF'] },
  { name: 'SKU middle part', rows: ['ABC-123-XYZ', 'DEF-456-UVW'], ex: ['123'], want: ['456'] },
  { name: 'prefix a constant', rows: ['Smith', 'Jones'], ex: ['Mr. Smith'], want: ['Mr. Jones'] },
  { name: 'wrap in brackets', rows: ['Smith', 'Jones'], ex: ['[Smith]'], want: ['[Jones]'] },
  { name: 'host from URL', rows: ['https://example.com/a/b', 'http://bento.page/x'], ex: ['example.com'], want: ['bento.page'] },
  { name: 'two examples disambiguate: everything before the last space',
    rows: ['John Smith', 'Mary Ann Jones', 'Jean Luc Picard'], ex: ['John', 'Mary Ann'], want: ['Jean Luc'] },
  { name: 'hyphenated first name stays whole', rows: ['John Smith', 'Jean-Luc Picard'], ex: ['John'], want: ['Jean-Luc'] },
  { name: 'a row the pattern does not reach is left empty', rows: ['john.smith@x.com', 'no email here', 'ada@y.org'], ex: ['john.smith'], want: [null, 'ada'] },
  { name: 'number source', rows: ['12345', '678'], ex: ['#12345'], want: ['#678'] },
  { name: 'first word of a sentence, proper-cased', rows: ['hello world', 'GOODBYE moon'], ex: ['Hello'], want: ['Goodbye'] },
  { name: 'accented letters', rows: ['José Álvarez', 'Zoë Brontë'], ex: ['Álvarez'], want: ['Brontë'] },
  { name: 'domain of company email, upper', rows: ['ann@acme.com', 'bob@globex.com'], ex: ['ACME'], want: ['GLOBEX'] },
  // A constant whose letters ALSO begin a source word stays a constant: the
  // cost of three per constant letter once made "Sales" cheaper to print as
  // the S of "Smith", "ale", and the s of "Smith" — "Jones (Jalej)".
  { name: 'constant word after a token: "Smith (Sales)"', rows: NAMES, ex: ['Smith (Sales)'], want: ['Jones (Sales)', 'Lovelace (Sales)', 'Hopper (Sales)'] },
  { name: 'constant lower-case word: "John Smith (staff)"', rows: NAMES, ex: ['John Smith (staff)'], want: ['Mary Jones (staff)', 'Ada Lovelace (staff)', 'Grace Hopper (staff)'] },
  { name: 'title whose M is the source\'s initial: "Mr. Smith"', rows: ['Mark Smith', 'Ada Lovelace', 'John Jones'], ex: ['Mr. Smith'], want: ['Mr. Lovelace', 'Mr. Jones'] },
  { name: 'title whose D is the source\'s initial: "Dr. Smith"', rows: ['David Smith', 'Ada Lovelace'], ex: ['Dr. Smith'], want: ['Dr. Lovelace'] },
  { name: 'constant suffix on a whole word: "Smithy"', rows: NAMES, ex: ['Smithy'], want: ['Jonesy', 'Lovelacey', 'Hoppery'] },
  { name: 'constant prefix glued to digits: "INV12345"', rows: ['Order #12345', 'Order #7'], ex: ['INV12345'], want: ['INV7'] },
]

console.log(`\n-- the corpus: ${CASES.length} example sets, Excel's outputs`)
for (const c of CASES) {
  const rows = c.rows.map((r, i) => ({
    inputs: Array.isArray(r) ? r : [r],
    output: i < c.ex.length ? c.ex[i] : '',
  }))
  const res = flashFill(rows)
  const got = c.rows.slice(c.ex.length).map((_, k) => res.fills.get(c.ex.length + k) ?? null)
  eq(got, c.want, c.name)
}

// --- 2. refusal -----------------------------------------------------------------

console.log('\n-- no pattern is a refusal, never a guess')
{
  eq(flashFill([{ inputs: ['abc'], output: 'xyz' }, { inputs: ['def'], output: '' }]).refusal, 'no-pattern',
    'an output with nothing to do with its source: no program (a constant is not a pattern)')
  eq(flashFill([
    { inputs: ['John Smith'], output: 'John' },
    { inputs: ['Mary Jones'], output: 'Banana' },
    { inputs: ['Ada Lovelace'], output: '' },
  ]).refusal, 'no-pattern', 'two examples no single program explains: refused')
  eq(flashFill([{ inputs: ['John Smith'], output: '' }, { inputs: ['Mary Jones'], output: '' }]).refusal,
    'no-example', 'no example at all: refused with its own reason')
  eq(flashFill([{ inputs: ['John Smith'], output: 'John' }, { inputs: ['Mary Jones'], output: 'Mary' }]).refusal,
    'nothing-to-fill', 'every target already filled: nothing to do, said so')
  eq(synthesize([]), null, 'synthesize with no examples is null')
}

console.log('\n-- the program reproduces every example, however many there are')
{
  const rows = Array.from({ length: 300 }, (_, i) => ({
    inputs: [`User${i} Family${i}`], output: i % 3 === 0 ? `Family${i}` : '',
  }))
  const t0 = Date.now()
  const res = flashFill(rows)
  const ms = Date.now() - t0
  eq(res.fills.get(1), 'Family1', 'a hundred examples, one program')
  ok(rows.every((r, i) => r.output === '' || runProgram(res.program!, r.inputs) === r.output),
    'and it reproduces every one of them, not just the first few searched')
  ok(ms < 2000, `and the counterexample loop keeps it fast (${ms} ms)`)
  const bad = rows.map((r) => ({ ...r }))
  bad[299] = { inputs: ['User299 Family299'], output: 'Nope' }
  eq(flashFill(bad).refusal, 'no-pattern', 'one inconsistent example far down the column: refused, not ignored')
}

// --- 3. determinism -------------------------------------------------------------

console.log('\n-- determinism')
{
  const ex = [{ inputs: ['John Smith'], output: 'Smith, John' }]
  const a = j(synthesize(ex))
  const b = j(synthesize(ex))
  eq(a, b, 'the same examples give the same program')
  const p = synthesize([{ inputs: ['John Smith'], output: 'John' }])!
  eq(p.atoms.length, 1, 'first name is ONE atom (a token), not a constant per letter')
  ok(p.atoms[0].k !== 'const', 'and it reads the source rather than writing "John"')
  eq(proper("o'neil mcDONALD-smith"), "O'Neil Mcdonald-Smith", 'PROPER is Excel\'s: after any non-letter, up')
}

// --- 4. both kinds of sheet --------------------------------------------------------

const cvKey = (r: number, c: number): string => `${String.fromCharCode(65 + c)}${r + 1}`

console.log('\n-- a SPREADSHEET fills from the region around the active cell')
{
  const doc = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
    sheets: [{
      id: 'cv1', name: 'Sheet', kind: 'canvas',
      cells: {
        A1: { v: 'Full name' }, B1: { v: 'First' },
        A2: { v: 'John Smith' }, B2: { v: 'John' },
        A3: { v: 'Mary Jones' }, B3: { bold: true },
        A4: { v: 'Ada Lovelace' }, B4: { v: 'Ada', italic: true },
        A5: { v: 'Grace Hopper' },
        A6: { v: 'Alan Turing' }, B6: { f: '=A6' },
        A8: { v: 'Not In Region' },
      },
    }],
  })).doc
  const store = new Store(doc)
  const cv = store.doc.sheets[0] as CanvasSheet
  const read = (r: number, c: number): unknown => cv.cells[cvKey(r, c)]?.v ?? null
  const plan = planCanvasFlashFill(cv, { row: 1, col: 1 }, read, cvKey, { rows: 100, cols: 26 })
  eq(plan.region, { top: 0, bottom: 5, sources: [0] }, 'the region stops at the blank row, and column A is the source')
  eq(plan.filled, 2, 'two cells filled — B3 and B5')
  store.commit(plan.patches as Patch[])
  const c = (store.doc.sheets[0] as CanvasSheet).cells
  eq(c.B3?.v, 'Mary', 'B3 is Mary')
  eq(c.B3?.bold, true, 'and keeps the bold it already had: a fill writes content')
  eq(c.B5?.v, 'Grace', 'B5 is Grace')
  eq(c.B4, { v: 'Ada', italic: true }, 'B4 held something (a second example), so it is NOT written at all')
  eq(c.B6?.f, '=A6', 'a formula target is left alone')
  eq(c.B1?.v, 'First', 'the header row is a header, not an example, and is untouched')
  eq(c.B8, undefined, 'a row outside the region is not filled')
  store.undo()
  const after = (store.doc.sheets[0] as CanvasSheet).cells
  ok(after.B3?.v === undefined && after.B5 === undefined, 'ONE undo takes the whole fill back')
}

console.log('\n-- …with the sources on EITHER side, and two of them at once')
{
  const doc = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
    sheets: [{
      id: 'cv1', name: 'Sheet', kind: 'canvas',
      cells: {
        A1: { v: 'John' }, B1: { v: 'Smith' }, C1: { v: 'John Smith' },
        A2: { v: 'Mary' }, B2: { v: 'Jones' },
        A3: { v: 'Ada' }, B3: { v: 'Lovelace' },
      },
    }],
  })).doc
  const cv = doc.sheets[0] as CanvasSheet
  const read = (r: number, c: number): unknown => cv.cells[cvKey(r, c)]?.v ?? null
  const plan = planCanvasFlashFill(cv, { row: 0, col: 2 }, read, cvKey, { rows: 100, cols: 26 })
  const cells = (plan.patches[0] as { cells: Record<string, { v: string }> }).cells
  eq([cells.C2?.v, cells.C3?.v], ['Mary Jones', 'Ada Lovelace'], 'first + last from two columns to the left')
  const none = planCanvasFlashFill(cv, { row: 10, col: 10 }, read, cvKey, { rows: 100, cols: 26 })
  eq(none.refusal, 'no-source', 'an active cell with no data beside it: refused')
}

console.log('\n-- a DATASET fills its column from the other columns')
{
  const doc = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
    sheets: [{
      id: 'sh1', name: 'S', kind: 'table',
      rids: [[1, 4]], nextRid: 5,
      columns: [
        { id: 'email', name: 'Email', type: 'text' },
        { id: 'user', name: 'User', type: 'text' },
        { id: 'n', name: 'Len', type: 'number', formula: 'LEN([Email])' },
      ],
      data: {
        email: { enc: 'raw', v: ['john.smith@x.com', 'mary.jones@y.org', 'ada@z.uk', 'grace@navy.mil'] },
        user: { enc: 'raw', v: ['john.smith', null, 'Ada!', null] },
      },
      steps: [],
    }],
  })).doc
  const store = new Store(doc)
  const coerce = (t: string): unknown => t
  const bad = planTableFlashFill(store.doc.sheets[0] as TableSheet, 'user', coerce)
  eq(bad.refusal, 'no-pattern', '"Ada!" is an example too, and no program explains it with the other — refused')
  store.commit({ op: 'setCells', sheet: 'sh1', col: 'user', rids: [3], v: [null] } as Patch)
  const plan = planTableFlashFill(store.doc.sheets[0] as TableSheet, 'user', coerce)
  eq(plan.filled, 3, 'three empty cells')
  eq(plan.patches.length, 1, 'ONE patch, so one undo step')
  store.commit(plan.patches as Patch[])
  const s = store.doc.sheets[0] as TableSheet
  eq([0, 1, 2, 3].map((r) => readCell(s.data.user, r)), ['john.smith', 'mary.jones', 'ada', 'grace'],
    'every row of the column, from the one example')
  eq(planTableFlashFill(s, 'n', coerce).refusal, 'computed-column', 'a computed column is not a target')
  store.undo()
  eq(readCell((store.doc.sheets[0] as TableSheet).data.user, 1), null, 'and one undo takes it back')
}

// --- 5. the doors ---------------------------------------------------------------------

console.log('\n-- ⌘E, the Data menu, the action table')
{
  eq(keyToAction({ key: 'e', metaKey: true }), { kind: 'flashFill' }, '⌘E is Flash Fill')
  eq(keyToAction({ key: 'e', ctrlKey: true }), { kind: 'flashFill' }, 'and so is ctrl+E')
  eq(keyToAction({ key: 'E', metaKey: true, shiftKey: true }), null, '⌘⇧E is not claimed')
  eq(keyToAction({ key: 'd', metaKey: true }), { kind: 'fill' }, 'and ⌘D is still fill')
  const main = readFileSync(new URL('../dash/src/main.ts', import.meta.url), 'utf8')
  ok(/kind === 'flashFill'[\s\S]{0,400}flashFill\(\)/.test(main), 'main.ts dispatches the key')
  ok(/barBtn\('flashfill'/.test(main) && /data-act="flashfill"[\s\S]{0,80}flashFill\(\)/.test(main),
    'and the Data menu has a Flash Fill button wired to the same command')
  // the plan goes through the grid's router first, so nothing is written into
  // the cells under a table placed there
  const body = /  function flashFill\(\): void \{[\s\S]*?\n  \}\n/.exec(main)?.[0] ?? ''
  ok(/const patches = cv \? grid\.routeCanvasPatches\(out\.patches, 'look'\) : out\.patches/.test(body)
    && body.match(/store\.commit\(/g)?.length === 1 && /store\.commit\(patches\)/.test(body), 'which commits the plan in one call')
  ok(/Flash Fill changed \{n\} cells/.test(main), 'and says how many cells it changed')
  ok('flashfill' in ACTIONS && actionApplies('flashfill', 'canvas') && actionApplies('flashfill', 'table')
    && !actionApplies('flashfill', 'pivot'), 'tabs.ts: runs on both kinds, greyed (with a reason) on a pivot')
  const help = readFileSync(new URL('../dash/src/help.ts', import.meta.url), 'utf8')
  ok(/'flashFill': \['enter'/.test(help), 'and the shortcut card names it')
}

console.log(`\n${failures ? 'FAILED' : 'PASSED'} — ${checks - failures}/${checks} checks`)
process.exit(failures ? 1 : 0)
