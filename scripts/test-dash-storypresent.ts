#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash story presenter rig — speaker notes and the presenting keys.
//
//   node scripts/test-dash-storypresent.ts      (Node ≥ 23.6 strips types natively)
//
// WHAT THIS PROVES (the browser half is test-dash-storypresent-browser.mjs):
//
//   1. NOTES SURVIVE THE FILE. `notes` is an additive optional field on a
//      step: it rides through parseDoc → JSON → parseDoc unchanged, and through
//      `normalizeStory` — the spread an OLDER build's story code also does — so
//      a build that has never heard of notes re-saves them untouched.
//   2. AN EMPTY NOTE IS AN ABSENT NOTE. Clearing the field deletes the key
//      rather than storing "" — a document back where it started must be
//      byte-identical, or every reader diffs it and collab ships an op.
//   3. CAPTURE DOES NOT INVENT NOTES. A freshly captured step carries no
//      `notes` key at all.
//   4. THE KEYS ARE SLIDES' KEYS. → Space PageDown forward, ← PageUp back
//      (presentation clickers send PageUp/PageDown), Home/End, B and W blank,
//      M motion, Escape out — and a key with a command modifier is never
//      claimed, so ⌘R / Ctrl+W keep working mid-show.
//   5. B THEN B UNBLANKS; B THEN W SWITCHES. The blank toggle is the one
//      slides uses.
//
// The last section runs NEGATIVE CONTROLS: plausible wrong implementations
// that the checks above must catch.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { normalizeStory, readStory, editStep, captureStep, storyKeyAction, toggleBlank } =
  await import('../dash/src/story.ts')
const { formatElapsed, AUDIENCE_NAME } = await import('../dash/src/storypresent.ts')
const { parseDoc } = await import('../dash/src/model.ts')

type Story = import('../dash/src/model.ts').Story

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.error(`  ✗ ${msg}`) } else console.log(`  ok  ${msg}`)
}
const section = (s: string) => console.log(`\n${s}`)

const NOTES = 'Pause here.\nAsk the room about West — it has no number at all.'

const docJson = (story: unknown): string => JSON.stringify({
  format: 'bento/dash', version: 1, docId: 'd-notes', title: 'T',
  sheets: [{
    id: 'sales', name: 'Sales', kind: 'table', rids: [[1, 2]], nextRid: 3,
    columns: [{ id: 'region', name: 'Region', type: 'text' }],
    data: { region: { enc: 'raw', v: ['North', 'South'] } }, steps: [],
  }],
  story,
})

// --- 1. round trip -----------------------------------------------------------
section('1. notes survive the file')
{
  const story = {
    steps: [
      { id: 'a', sheet: 'sales', caption: 'One', notes: NOTES },
      { id: 'b', sheet: 'sales', notes: 'second', futureField: { keep: true } },
    ],
    storyFuture: 7,
  }
  const r1 = parseDoc(docJson(story))
  ok(r1.ok, 'the document parses')
  if (r1.ok) {
    const again = parseDoc(JSON.stringify(r1.doc))
    ok(again.ok, 'and re-parses after serialisation')
    if (again.ok) {
      const s = readStory(again.doc)!
      ok(s.steps[0].notes === NOTES, 'step 1 notes come back byte-identical, newlines included')
      ok(s.steps[1].notes === 'second', 'step 2 notes come back')
      ok(JSON.stringify((s.steps[1] as Record<string, unknown>).futureField) === '{"keep":true}', 'an unknown step field beside notes survives too')
      ok((s as Record<string, unknown>).storyFuture === 7, 'an unknown story field survives')
    }
  }
  // An OLDER build: its story code is `normalizeStory`'s spread with no notion
  // of notes. Simulated by normalising a story whose steps carry notes.
  const older = normalizeStory(JSON.parse(JSON.stringify(story)))
  ok(older.steps[0].notes === NOTES, 'normalizeStory (the older-build path) keeps notes')
  ok(JSON.stringify(normalizeStory(JSON.parse(JSON.stringify(older)))) === JSON.stringify(older),
    'normalising twice is a fixed point — re-saving does not drift')
}

// --- 2. empty is absent --------------------------------------------------------
section('2. an empty note is an absent note')
{
  const s: Story = { steps: [{ id: 'a', sheet: 'sales', notes: 'x' }] }
  const set = editStep(s, 'a', { notes: NOTES })
  ok(set.steps[0].notes === NOTES, 'editStep writes notes')
  const cleared = editStep(set, 'a', { notes: '' })
  ok(!('notes' in cleared.steps[0]), 'clearing deletes the key (no notes: "")')
  ok(JSON.stringify(cleared) === JSON.stringify({ steps: [{ id: 'a', sheet: 'sales' }] }),
    'the cleared story is byte-identical to one that never had notes')
  const cap = editStep(set, 'a', { caption: 'C' })
  ok(cap.steps[0].notes === NOTES, 'editing the caption leaves notes alone')
}

// --- 3. capture ---------------------------------------------------------------
section('3. capture does not invent notes')
{
  const st = captureStep({ sheet: 'sales', caption: 'c' })
  ok(!('notes' in st), 'a captured step has no notes key')
}

// --- 4. keys ------------------------------------------------------------------
section('4. the presenting keys are slides\' keys')
{
  const want: Array<[string, string | null]> = [
    ['ArrowRight', 'next'], [' ', 'next'], ['PageDown', 'next'], ['ArrowDown', 'next'], ['n', 'next'],
    ['ArrowLeft', 'prev'], ['PageUp', 'prev'], ['ArrowUp', 'prev'], ['p', 'prev'],
    ['Home', 'first'], ['End', 'last'],
    ['b', 'black'], ['B', 'black'], ['.', 'black'],
    ['w', 'white'], ['W', 'white'], [',', 'white'],
    ['m', 'motion'], ['M', 'motion'],
    ['Escape', 'exit'],
    ['a', null], ['Enter', null], ['Tab', null], ['F5', null],
  ]
  for (const [key, act] of want) ok(storyKeyAction({ key }) === act, `${JSON.stringify(key)} → ${act}`)
  ok(storyKeyAction({ key: 'w', ctrlKey: true }) === null, 'Ctrl+W is the browser\'s, not white screen')
  ok(storyKeyAction({ key: 'b', metaKey: true }) === null, '⌘B is not black screen')
  ok(storyKeyAction({ key: 'ArrowRight', altKey: true }) === null, 'Alt+→ (history forward) is not next')
}

// --- 5. blank toggle ----------------------------------------------------------
section('5. blank screen toggles like slides')
ok(toggleBlank('', 'black') === 'black', 'B blanks black')
ok(toggleBlank('black', 'black') === '', 'B again unblanks')
ok(toggleBlank('black', 'white') === 'white', 'W while black switches to white')
ok(toggleBlank('white', 'white') === '', 'W again unblanks')

section('6. timer and window name')
ok(formatElapsed(0) === '00:00', '0 → 00:00')
ok(formatElapsed(61_999) === '01:01', '61.999 s → 01:01')
ok(formatElapsed(3_725_000) === '1:02:05', 'past the hour → h:mm:ss')
ok(formatElapsed(-5) === '00:00', 'a negative clock reads 00:00')
ok(typeof AUDIENCE_NAME === 'string' && /^[\w-]+$/.test(AUDIENCE_NAME) && AUDIENCE_NAME !== '_blank',
  'the audience window has a stable name, so a second open re-uses it')

// --- negative controls --------------------------------------------------------
section('negative controls (each must be caught)')
let mutations = 0
let survived = 0
function mutant(name: string, passes: () => boolean): void {
  mutations++
  let p = false
  try { p = passes() } catch { p = false }
  if (p) { survived++; console.error(`  ✗ SURVIVED: ${name}`) } else console.log(`  caught  ${name}`)
}
// M1: a normaliser that rebuilds the step from known fields drops notes.
const knownOnly = (raw: Record<string, unknown>) => ({ id: raw.id, sheet: raw.sheet, caption: raw.caption })
mutant('a step rebuilt from known fields loses notes', () =>
  (knownOnly({ id: 'a', sheet: 's', notes: NOTES }) as Record<string, unknown>).notes === NOTES)
// M2: storing the empty string.
const keepEmpty = (s: Story) => ({ ...s, steps: s.steps.map((x) => ({ ...x, notes: '' })) })
mutant('clearing leaves notes: ""', () =>
  !('notes' in keepEmpty({ steps: [{ id: 'a', sheet: 's', notes: 'x' }] }).steps[0]))
// M3: a key table without PageUp/PageDown (a clicker does nothing).
const noClicker = (k: string) => (k === 'ArrowRight' || k === ' ' ? 'next' : k === 'ArrowLeft' ? 'prev' : null)
mutant('a key table without PageDown/PageUp', () => noClicker('PageDown') === 'next' && noClicker('PageUp') === 'prev')
// M4: claiming modified keys.
const greedy = (e: { key: string; ctrlKey?: boolean }) => (e.key.toLowerCase() === 'w' ? 'white' : null)
mutant('Ctrl+W claimed as white screen', () => greedy({ key: 'w', ctrlKey: true }) === null)
// M5: a blank toggle that only ever sets.
const setOnly = (_n: string, k: 'black' | 'white') => k
mutant('B twice stays black', () => setOnly('black', 'black') === '')

console.log(`\n${checks} checks, ${failures} failed; ${mutations} mutations, ${survived} survived`)
if (failures || survived) process.exit(1)
console.log('story presenter: ok')
