#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: where the focus goes when the row holding it is redrawn
// (talk/src/focuskeep.ts), the pure half. The browser half, a live peer's
// reaction, a pin, a delete and an edit under a keyboard user's focus, is
// section 18 of scripts/test-talk-browser.mjs.
//
//   node scripts/test-talk-focus.ts
//
//   CHAIN    the data-ctl keys tried in the new row, best first: the same
//            control; an emoji picked lands on its chip; a reaction chip that
//            is gone lands on React; a file index that is gone on the first.
//   NEAR     a deleted row's focus goes to the next row still there, then the
//            one before, nearest first.
//
// MUTANT (by hand, 2026-12-21, judged by exit code): in focuskeep.ts
// ctlChain(), return [ctl] for every kind → the three fallback rows go red;
// nearOrder() pushing the before side first → the "following first" row.

import { ctlChain, nearOrder } from '../talk/src/focuskeep.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

console.log('bento/talk — focus across a row repaint\n')

// ---- CHAIN ----
ok(same(ctlChain(''), []), 'a focus on the row itself, not a control, tries no key (the row takes it)')
for (const k of ['reply', 'pin', 'edit', 'delete', 'thread', 'quote', 'react'])
  ok(same(ctlChain(k), [k]), `'${k}' finds its own control again, and nothing else`)
ok(same(ctlChain('react:👍'), ['react:👍', 'react']), 'a reaction chip, gone when its last reaction is taken back, falls to the React button')
ok(same(ctlChain('pick:🎉'), ['pick:🎉', 'react:🎉', 'react']), 'an emoji picked lands on the chip it made, else React')
ok(same(ctlChain('file:3'), ['file:3', 'file:0']), 'a file whose index is gone falls to the first file')
// a key is another person's text: whatever it holds, it is only compared
const odd = 'react:"] *, [x="'
ok(same(ctlChain(odd), [odd, 'react']), 'a reaction key with selector syntax in it is kept verbatim (keys are compared, never made a selector)')
ok(same(ctlChain('link:1'), ['link:1']), "a link in a message's text (the row's n-th link) finds that link again, else the row takes the focus")
ok(same(ctlChain('react:a:b'), ['react:a:b', 'react']), 'only the first colon splits the key')

// ---- NEAR ----
const ids = ['a', 'b', 'c', 'd', 'e']
ok(same(nearOrder(ids, 2), ['d', 'b', 'e', 'a']), 'from the middle: the following row first, then the one before, widening')
ok(same(nearOrder(ids, 4), ['d', 'c', 'b', 'a']), 'from the last row: the rows before it, nearest first')
ok(same(nearOrder(ids, 0), ['b', 'c', 'd', 'e']), 'from the first row: the rows after it, nearest first')
ok(same(nearOrder(['a'], 0), []), 'the only row has no neighbour (the composer takes the focus)')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
