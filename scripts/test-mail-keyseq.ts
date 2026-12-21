#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail two-key sequences rig.  node scripts/test-mail-keyseq.ts
//
// mail/src/keyseq.ts decides what "g then i" does, with a clock handed in:
// a first key waits only when a sequence starts with it and no plain key uses
// it, the wait runs out after TIMEOUT, Esc cancels and is used up, a second
// key that completes nothing runs nothing, a modifier alone changes nothing,
// and a command that cannot run now is not offered. Also the picker's filter
// (mail/src/picker.ts). The same keys pressed in the built app are in
// test-mail-goto-browser.mjs.

import assert from 'node:assert';
import { KeySeq, TIMEOUT } from '../mail/src/keyseq.ts';
import { filterItems } from '../mail/src/picker.ts';
import type { Command } from '../mail/src/commands.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

let now = 1000;
const ran: string[] = [];
let hasDrafts = true;
const cmd = (id: string, extra: Partial<Command>): Command => ({ id, group: 'go', label: () => id, run: () => { ran.push(id); }, ...extra });
const cmds: Command[] = [
  cmd('inbox', { seq: ['g', 'i'] }),
  cmd('starred', { seq: ['g', 's'] }),
  cmd('drafts', { seq: ['g', 'd'], enabled: () => hasDrafts }),
  cmd('cal-only', { seq: ['g', 'x'], view: 'calendar' }),
  cmd('next', { keys: ['j'], view: 'mail' }),
  cmd('today', { keys: ['t'], view: 'calendar' }),
  cmd('t-seq', { seq: ['t', 'q'] }),            // a sequence whose first key is a plain key in the calendar
];
const seq = new KeySeq(() => cmds, () => now);
const kind = (r: ReturnType<KeySeq['feed']>) => r.kind === 'run' ? `run:${r.cmd.id}` : r.kind;

H('a sequence');
{
  const r = seq.feed('g', 'mail');
  eq(kind(r), 'wait', 'g waits for a second key');
  eq(r.kind === 'wait' ? r.next.map((c) => c.seq![1]) : [], ['i', 's', 'd'], 'and offers this view\'s second keys, in order (not the calendar\'s x)');
  eq(seq.pending, 'g', 'g is pending');
  now += 300;
  eq(kind(seq.feed('i', 'mail')), 'run:inbox', 'i within the wait completes g i');
  eq(seq.pending, '', 'and nothing is pending after');
  eq(ran, [], 'the matcher only names the command; it never runs one itself');
}

H('the wait runs out');
{
  seq.feed('g', 'mail');
  now += TIMEOUT - 1;
  eq(seq.pending, 'g', `still waiting at ${TIMEOUT - 1} ms`);
  now += 2;
  eq(seq.pending, '', `not after ${TIMEOUT} ms`);
  eq(kind(seq.feed('i', 'mail')), 'pass', 'an i after the wait is an ordinary key');
  eq(kind(seq.feed('j', 'mail')), 'pass', 'and j alone is j');
}

H('cancelling');
{
  seq.feed('g', 'mail');
  eq(kind(seq.feed('Escape', 'mail')), 'cancel', 'Esc while waiting cancels, and is used up');
  eq(seq.pending, '', 'nothing pending');
  eq(kind(seq.feed('Escape', 'mail')), 'pass', 'Esc with nothing pending is an ordinary Esc');
  seq.feed('g', 'mail');
  ok(seq.cancel() && seq.pending === '', 'cancel() (typing, a modifier, a dialog) stops the wait');
  ok(!seq.cancel(), 'and says so only when something was waited on');
}

H('an unknown second key falls through harmlessly');
{
  seq.feed('g', 'mail');
  eq(kind(seq.feed('e', 'mail')), 'cancel', 'g e completes nothing: used up, nothing runs (no archive)');
  eq(seq.pending, '', 'and the wait is over');
  eq(kind(seq.feed('j', 'mail')), 'pass', 'the next key is ordinary again');
  seq.feed('g', 'mail');
  eq(kind(seq.feed('g', 'mail')), 'cancel', 'g g completes nothing either, and does not start a new wait');
  eq(seq.pending, '', 'nothing pending after g g');
}

H('modifiers alone');
{
  seq.feed('g', 'mail');
  for (const m of ['Shift', 'Control', 'Alt', 'Meta']) eq(kind(seq.feed(m, 'mail')), 'wait', `${m} alone keeps the wait`);
  eq(kind(seq.feed('S', 'mail')), 'cancel', 'Shift+S is S, not s: completes nothing');
}

H('a held key');
{
  seq.feed('g', 'mail');
  eq(kind(seq.feed('g', 'mail', true)), 'wait', 'a held g repeating keeps the wait (not "g g")');
  eq(kind(seq.feed('g', 'mail', true)), 'wait', 'however many times it repeats');
  eq(kind(seq.feed('i', 'mail')), 'run:inbox', 'and the i after it still completes g i');
  seq.feed('g', 'mail');
  eq(kind(seq.feed('g', 'mail')), 'cancel', 'a second g pressed anew (not a repeat) is still "g g": nothing');
}

H('views, plain keys, and what cannot run');
{
  seq.feed('g', 'calendar');
  eq(kind(seq.feed('x', 'calendar')), 'run:cal-only', 'a calendar-only sequence runs in the calendar');
  seq.feed('g', 'mail');
  eq(kind(seq.feed('x', 'mail')), 'cancel', 'and not in mail');
  eq(kind(seq.feed('t', 'calendar')), 'pass', 'a first key that is a plain key in this view never waits (t is Today)');
  eq(seq.pending, '', 'nothing pending: the plain key wins');
  eq(kind(seq.feed('t', 'mail')), 'wait', 'the same t waits in mail, where no plain key uses it');
  seq.cancel();
  eq(kind(seq.feed('j', 'mail')), 'pass', 'a key no sequence starts with passes');
  hasDrafts = false;
  const r = seq.feed('g', 'mail');
  eq(r.kind === 'wait' ? r.next.map((c) => c.id) : [], ['inbox', 'starred'], 'a command that cannot run now is not offered');
  eq(kind(seq.feed('d', 'mail')), 'cancel', 'and cannot be completed');
  hasDrafts = true;
  const none = new KeySeq(() => [cmd('x', { keys: ['x'] })], () => now);
  eq(kind(none.feed('g', 'mail')), 'pass', 'with no sequences declared, g is an ordinary key');
}

H('the picker filter');
{
  const items = [{ label: 'Travel' }, { label: 'Receipts' }, { label: 'Café' }, { label: 'Retreat' }];
  eq(filterItems(items, '').map((i) => i.label), ['Travel', 'Receipts', 'Café', 'Retreat'], 'nothing typed: every row, in order');
  eq(filterItems(items, 're').map((i) => i.label), ['Receipts', 'Retreat'], 'starting with the words first');
  eq(filterItems(items, 'tr').map((i) => i.label), ['Travel', 'Retreat'], 'then containing them');
  eq(filterItems(items, 'CAFE').map((i) => i.label), ['Café'], 'case and accents do not matter');
  eq(filterItems(items, 'zz'), [], 'no match: no rows');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
