#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Two pages side by side — the rules, in node (spaces/src/splitstate.ts).
//
//   node scripts/test-spaces-split.ts
//
// The browser half (scripts/test-spaces-split-browser.mjs) proves the panes on
// screen. This proves what decides them: what reader storage may hand back and
// what comes out of it, where "open to the side" puts a page from either pane,
// what a pane closing leaves, what the address does to a restored split, how
// the divider is held to two usable columns, which clicks and keys mean the
// split, and how the second pane's ids and every reference to them are renamed.

import {
  DEFAULT_RATIO, DIVIDER, PANE_MIN, SIDE_SUFFIX, SPLIT_PREFIX,
  clampRatio, closePane, isPeek, isSideClick, navigate, openBeside, parseSplit, ratioAt,
  restoreSplit, retarget, sanitizeRatio, serializeSplit, splitKey, splitKeyOf, stepRatio, withFocus,
  type SplitState,
} from '../spaces/src/splitstate.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// ---- storage ------------------------------------------------------------------
console.log('\nparseSplit — reader storage is untrusted')
ok(splitKey('d1') === `${SPLIT_PREFIX}d1` && SPLIT_PREFIX === 'bento-sp-split:', 'one key per space, by docId')
ok(parseSplit(null) === null && parseSplit(undefined) === null && parseSplit('x') === null && parseSplit(42) === null,
  'not an object: no split, no throw')
ok(parseSplit({ pages: ['a'] }) === null, 'one page is not a split')
ok(parseSplit({ pages: ['a', 'b', 'c'] }) === null, 'three pages are not a split')
ok(parseSplit({ pages: ['a', ''] }) === null, 'an empty id is not a page')
ok(parseSplit({ pages: ['a', 7] }) === null, 'a number is not a page id')
ok(parseSplit({ pages: ['a', 'x'.repeat(201)] }) === null, 'an oversized id is refused')
ok(same(parseSplit({ pages: ['a', 'b'] }), { pages: ['a', 'b'], focus: 0, ratio: DEFAULT_RATIO }),
  'missing focus and ratio take the defaults')
ok(parseSplit({ pages: ['a', 'b'], focus: 1 })!.focus === 1, 'focus 1 is kept')
ok(parseSplit({ pages: ['a', 'b'], focus: 2 })!.focus === 0, 'a focus that is not 0 or 1 is 0')
ok(parseSplit({ pages: ['a', 'b'], focus: '1' })!.focus === 0, 'a string focus is 0')
ok(parseSplit({ pages: ['a', 'b'], ratio: 9 })!.ratio === 0.85, 'a ratio past the end is pulled back to 0.85')
ok(parseSplit({ pages: ['a', 'b'], ratio: -3 })!.ratio === 0.15, 'a negative ratio is pulled up to 0.15')
ok(parseSplit({ pages: ['a', 'b'], ratio: NaN })!.ratio === DEFAULT_RATIO, 'NaN is the default')
ok(parseSplit({ pages: ['a', 'b'], ratio: '0.3' })!.ratio === DEFAULT_RATIO, 'a string ratio is the default')
ok(same(parseSplit({ pages: ['a', 'b'], focus: 1, ratio: 0.4, title: 'Secret plans' }),
  { pages: ['a', 'b'], focus: 1, ratio: 0.4 }), 'unknown fields are dropped on the way in')

console.log('\nserializeSplit — what goes to storage: page ids, a focus, a ratio')
const st: SplitState = { pages: ['p1', 'p2'], focus: 1, ratio: 0.41234 }
const out = serializeSplit(st)
ok(same(Object.keys(out).sort(), ['focus', 'pages', 'ratio']), 'exactly three keys, no title or text')
ok(out.ratio === 0.412, 'the ratio is rounded to 0.1%')
ok(same(parseSplit(JSON.parse(JSON.stringify(out))), { pages: ['p1', 'p2'], focus: 1, ratio: 0.412 }),
  'it round-trips through JSON')

// ---- commands -----------------------------------------------------------------
console.log('\nopenBeside — "beside" is relative to the pane you are in')
const s1 = openBeside(null, 'home', 'spec')
ok(same(s1, { pages: ['home', 'spec'], focus: 1, ratio: DEFAULT_RATIO }),
  'no split: the focused page stays first, the target opens at the end and takes the focus')
const s2 = openBeside({ pages: ['home', 'spec'], focus: 1, ratio: 0.3 }, 'spec', 'plan')
ok(same(s2, { pages: ['plan', 'spec'], focus: 0, ratio: 0.3 }),
  'from the second pane, the page opens in the first, which takes the focus; the ratio stays')
const s3 = openBeside({ pages: ['home', 'spec'], focus: 0, ratio: 0.6 }, 'home', 'plan')
ok(same(s3, { pages: ['home', 'plan'], focus: 1, ratio: 0.6 }), 'from the first pane, it replaces the second')
ok(same(openBeside(null, 'home', 'home').pages, ['home', 'home']), 'a page beside itself is two views of one page')
ok(same(openBeside({ pages: ['home', 'spec'], focus: 1, ratio: 0.3 }, 'spec', 'plan', true), { pages: ['home', 'plan'], focus: 1, ratio: 0.3 }),
  'in a peek, the page replaces the PEEK\'s page (the first pane is under it, out of sight)')
ok(same(openBeside({ pages: ['home', 'spec'], focus: 0, ratio: 0.3 }, 'home', 'plan', true), { pages: ['home', 'plan'], focus: 1, ratio: 0.3 }),
  'in a peek, whatever had the focus, the peek shows the page and has the focus')
ok(same(openBeside(null, 'home', 'plan', true), { pages: ['home', 'plan'], focus: 1, ratio: DEFAULT_RATIO }),
  'no split yet: a peek opens the same way a split does')

console.log('\nclosePane — what remains')
ok(closePane({ pages: ['a', 'b'], focus: 0, ratio: 0.5 }, 1) === 'a', 'closing the second leaves the first')
ok(closePane({ pages: ['a', 'b'], focus: 1, ratio: 0.5 }, 0) === 'b', 'closing the first leaves the second')

console.log('\nnavigate / withFocus — navigation happens where you are')
const n1 = navigate({ pages: ['a', 'b'], focus: 1, ratio: 0.5 }, 'c')
ok(same(n1.pages, ['a', 'c']) && n1.focus === 1, 'the focused pane moves, the other stays')
const n0 = { pages: ['a', 'b'] as [string, string], focus: 0 as const, ratio: 0.5 }
ok(navigate(n0, 'a') === n0, 'navigating to the page already shown changes nothing (same object)')
ok(withFocus(n0, 0) === n0 && withFocus(n0, 1).focus === 1, 'withFocus is a no-op on the same pane')

console.log('\nrestoreSplit — a gone page is no split; the address wins the focused pane')
const exists = (id: string) => ['a', 'b', 'c'].includes(id)
ok(restoreSplit(null, 'a', exists) === null, 'nothing stored: nothing restored')
ok(restoreSplit({ pages: ['a', 'gone'], focus: 0, ratio: 0.5 }, null, exists) === null,
  'a pane whose page was deleted is not restored as an empty column')
ok(same(restoreSplit({ pages: ['a', 'b'], focus: 1, ratio: 0.4 }, null, exists), { pages: ['a', 'b'], focus: 1, ratio: 0.4 }),
  'no address: the split comes back as it was')
ok(same(restoreSplit({ pages: ['a', 'b'], focus: 1, ratio: 0.4 }, 'c', exists)!.pages, ['a', 'c']),
  'an address naming another page puts that page in the focused pane')
ok(same(restoreSplit({ pages: ['a', 'b'], focus: 1, ratio: 0.4 }, 'zzz', exists)!.pages, ['a', 'b']),
  'an address naming no page is ignored')

// ---- geometry -----------------------------------------------------------------
console.log('\nthe divider — two usable columns, or a peek')
const two = 2 * PANE_MIN + DIVIDER
ok(isPeek(390) && isPeek(two - 1) && !isPeek(two) && !isPeek(1200), `a peek below ${two}px, columns from it`)
ok(isPeek(0) && isPeek(NaN), 'no width is a peek, not two zero columns')
ok(clampRatio(0.5, 1200) === 0.5, 'a central ratio is untouched')
const lo = clampRatio(0.05, 1200)
ok(Math.abs(lo * (1200 - DIVIDER) - PANE_MIN) < 1e-6, 'dragged too far left, the first pane stops at PANE_MIN')
const hi = clampRatio(0.95, 1200)
ok(Math.abs((1 - hi) * (1200 - DIVIDER) - PANE_MIN) < 1e-6, 'dragged too far right, the second pane keeps PANE_MIN')
ok(clampRatio(0.2, 500) === sanitizeRatio(0.2), 'in a peek the stored ratio is kept, not squeezed')
ok(ratioAt(DIVIDER / 2 + (1200 - DIVIDER) * 0.3, 1200) === 0.3, 'a drag to 30% of the usable width is 0.3')
ok(ratioAt(-500, 1200) === lo && ratioAt(5000, 1200) === hi, 'a drag past either edge stops at the minimum')
ok(ratioAt(10, 0) === DEFAULT_RATIO, 'no width: the default, never NaN')
ok(Math.abs(stepRatio(0.5, 1, 1200) - 0.55) < 1e-9 && Math.abs(stepRatio(0.5, -1, 1200) - 0.45) < 1e-9,
  'an arrow key moves the divider 5%')
ok(stepRatio(lo, -1, 1200) === lo, 'and never past the minimum')

// ---- input --------------------------------------------------------------------
console.log('\nisSideClick — ⌘-click on a Mac, Ctrl-click elsewhere, the middle button anywhere')
const click = (o: Partial<{ button: number; metaKey: boolean; ctrlKey: boolean; altKey: boolean }>) =>
  ({ button: 0, metaKey: false, ctrlKey: false, altKey: false, ...o })
ok(isSideClick(click({ metaKey: true }), true) && !isSideClick(click({ ctrlKey: true }), true),
  'Mac: ⌘-click, not ⌃-click (that is the context menu)')
ok(isSideClick(click({ ctrlKey: true }), false) && !isSideClick(click({ metaKey: true }), false),
  'elsewhere: Ctrl-click, not the Windows key')
ok(isSideClick(click({ button: 1 }), true) && isSideClick(click({ button: 1 }), false), 'the middle button, everywhere')
ok(!isSideClick(click({}), false) && !isSideClick(click({ button: 2, ctrlKey: true }), false),
  'a plain click and a right click are not')
ok(!isSideClick(click({ ctrlKey: true, altKey: true }), false), 'Ctrl-Alt-click is not (AltGr on Windows)')

console.log('\nsplitKeyOf — ⌘\\ and ⌥⌘←/→')
const key = (k: string, o: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  ({ key: k, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })
ok(splitKeyOf(key('\\', { metaKey: true }), true) === 'toggle', '⌘\\ on a Mac')
ok(splitKeyOf(key('\\', { ctrlKey: true }), false) === 'toggle', 'Ctrl+\\ elsewhere')
ok(splitKeyOf(key('#', { ctrlKey: true, code: 'Backslash' }), false) === 'toggle',
  'by position on a layout where that key types something else')
ok(splitKeyOf(key('\\'), false) === null, 'a bare backslash is a character somebody is typing')
ok(splitKeyOf(key('\\', { ctrlKey: true, shiftKey: true }), false) === null, 'with Shift it is not ours')
ok(splitKeyOf(key('ArrowLeft', { ctrlKey: true, altKey: true }), false) === 'left'
  && splitKeyOf(key('ArrowRight', { metaKey: true, altKey: true }), true) === 'right', '⌥⌘← / →')
ok(splitKeyOf(key('ArrowLeft', { ctrlKey: true }), false) === null, '⌘← alone is the caret\'s (line start)')
ok(splitKeyOf(key('ArrowLeft', { altKey: true }), false) === null, '⌥← alone is the caret\'s (word left)')

// ---- ids ----------------------------------------------------------------------
console.log('\nretarget — the second pane\'s references follow its renamed ids')
const ren = new Map([['spfn-p-1', `spfn-p-1${SIDE_SUFFIX}`], ['sp-g1', `sp-g1${SIDE_SUFFIX}`], ['lbl', `lbl${SIDE_SUFFIX}`]])
ok(retarget('href', '#spfn-p-1', ren) === `#spfn-p-1${SIDE_SUFFIX}`, 'a fragment link to a renamed id')
ok(retarget('href', '#p/abc', ren) === null, 'a page link is not an id reference')
ok(retarget('href', 'https://x.example/#spfn-p-1', ren) === null, 'an outside URL is left alone')
ok(retarget('fill', 'url(#sp-g1)', ren) === `url(#sp-g1${SIDE_SUFFIX})`, 'an svg paint server')
ok(retarget('style', "fill: url('#sp-g1'); stroke: url(#other)", ren) === `fill: url('#sp-g1${SIDE_SUFFIX}'); stroke: url(#other)`,
  'a style holding one renamed and one foreign reference')
ok(retarget('aria-labelledby', 'lbl other', ren) === `lbl${SIDE_SUFFIX} other`, 'an IDREFS list, token by token')
ok(retarget('class', 'lbl', ren) === null, 'a class that happens to equal an id is not a reference')
ok(retarget('href', '#spfn-p-1', new Map()) === null, 'nothing renamed: nothing to do')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
