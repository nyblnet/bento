#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail swipe-to-triage decisions.  node scripts/test-mail-swipe.ts
//
// mail/src/swipe.ts decides, with no DOM, what a finger on a row means: a tap
// (nothing decided inside the slop), a scroll (steeper than 30 degrees, once
// and for good), or a swipe; how far the row is drawn; whether a release
// commits; and what the viewer chose for each side, read back from storage
// that may hold anything. The touch itself is driven in a browser by
// test-mail-touch-browser.mjs.

import { intentOf, threshold, follow, commits, sideOf, parseSwipePrefs, SLOP, SWIPE_CHOICES, SWIPE_DEFAULTS } from '../mail/src/swipe.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);

H('intent: tap, scroll or swipe');
ok(intentOf(0, 0) === 'pending' && intentOf(6, 6) === 'pending' && intentOf(SLOP - 0.5, 0) === 'pending', 'inside the 10px slop nothing is decided, so a tap stays a tap');
ok(intentOf(12, 0) === 'swipe' && intentOf(-12, 2) === 'swipe', 'a sideways drag past the slop is a swipe, either way');
ok(intentOf(20, 11) === 'swipe', '29 degrees off horizontal is still a swipe');
ok(intentOf(20, 12) === 'scroll', '31 degrees is a scroll');
ok(intentOf(3, 12) === 'scroll' && intentOf(-4, -40) === 'scroll', 'an upward or downward drag is a scroll');
ok(intentOf(0, -11) === 'scroll', 'a straight vertical drag just past the slop is a scroll');

H('threshold and how the row follows');
ok(threshold(390) === 137, `a phone row commits at 35% of its width (${threshold(390)})`);
ok(threshold(150) === 72, 'never under 72px on a narrow row');
ok(threshold(1000) === 160, 'never over 160px on a wide one');
ok(follow(120, 390, true) === 120 && follow(-80, 390, true) === -80, 'a side with an action follows the finger one to one');
ok(follow(900, 390, true) === 390, 'and never further than the row is wide');
ok(Math.abs(follow(90, 390, false)) <= threshold(390) / 4 && follow(30, 390, false) === 10, 'a side with no action resists: a third as far, at most a quarter of the threshold');

H('commit on release');
ok(commits(140, 0, 390, true), 'past the threshold commits');
ok(!commits(136, 0, 390, true), 'just short of it does not');
ok(!commits(50, 0, 390, true) && !commits(50, 2, 390, true), 'a short swipe never commits, however fast');
ok(commits(80, 0.8, 390, true), 'a quick flick past half the threshold commits');
ok(!commits(80, 0.3, 390, true), 'a slow drag past half the threshold does not');
ok(!commits(80, -0.8, 390, true), 'a flick back the other way does not');
ok(!commits(300, 1, 390, false), 'a side with no action never commits');
ok(sideOf(-1) === 'left' && sideOf(1) === 'right', 'the side is the sign of the drag');

H('the viewer\'s choice, read back from storage');
ok(JSON.stringify(parseSwipePrefs(null)) === JSON.stringify(SWIPE_DEFAULTS), 'nothing stored: right archives, left deletes');
ok(SWIPE_DEFAULTS.right === 'mail.archive' && SWIPE_DEFAULTS.left === 'mail.delete', 'the defaults are the Archive and Delete commands');
ok(JSON.stringify(parseSwipePrefs('{"right":"mail.star","left":"none"}')) === '{"right":"mail.star","left":"none"}', 'a stored choice is kept');
ok(JSON.stringify(parseSwipePrefs('{"right":"mail.snooze","left":"mail.read-toggle"}')) === '{"right":"mail.archive","left":"mail.read-toggle"}', 'an unknown command (a newer build\'s) falls back on that side alone');
ok(JSON.stringify(parseSwipePrefs('not json')) === JSON.stringify(SWIPE_DEFAULTS) && JSON.stringify(parseSwipePrefs('[1]')) === JSON.stringify(SWIPE_DEFAULTS)
  && JSON.stringify(parseSwipePrefs('{"right":{"toString":1}}')) === JSON.stringify(SWIPE_DEFAULTS), 'unreadable storage gives the defaults, never a throw');
ok(SWIPE_CHOICES.every((c) => c === 'none' || c.startsWith('mail.')), 'every choice is a mail command id or none');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
