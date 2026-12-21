#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type style check — the prose linter.  node scripts/test-type-prose.ts
//
// prose.ts is pure, so its findings can be asserted to the character. What
// this exists to prevent:
//
//   1. A FINDING INSIDE A WORD. "just" in "justice", "very" in "every": the
//      check that cries wolf on half the vocabulary is a check people turn off.
//   2. AN OFFSET THAT IS ONE OFF. The painter turns offsets into DOM ranges
//      and the fix splices the model at them; one character wrong underlines
//      the wrong word and deletes the wrong letter.
//   3. A FIX THAT REACHES INTO A TRACKED DELETION. The linter reads a block as
//      a reader sees it (deleted text gone), so its offsets must be mapped
//      back to the model, and a fix that would straddle a deletion dropped.
//   4. A HANG. Document text is attacker-controlled and this runs on every
//      edit's debounce: 1 MB of anything must lint in bounded time.

import { lint, lintBlock, tokenize, langFor, LONG_SENTENCE, type Finding } from '../type/src/prose.ts';
import { spliceText, type Block } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);

const pick = (text: string, kind: string) => lint(text).filter(f => f.kind === kind);
const words = (text: string, fs: Finding[]) => fs.map(f => text.slice(f.from, f.to));
const fixed = (text: string, f: Finding) => f.fix ? text.slice(0, f.fix.from) + f.fix.text + text.slice(f.fix.to) : text;

H('tokens');
{
  const tk = tokenize("Don't stop — the client’s café, 3.5 ß straße 日本語");
  ok(tk.map(x => x.w).join('|') === "don't|stop|the|client's|café|3|5|ß|straße|日本語", `tokens: ${tk.map(x => x.w).join('|')}`);
  ok(tokenize("'quoted'").map(x => x.w).join() === 'quoted', 'a quote around a word is not part of it');
  ok(langFor('de-AT') === 'de' && langFor('ja') === 'en' && langFor(null) === 'en', 'language tags reduce to a list, else English');
}

H('fillers');
{
  const s = 'This is very good and really clear.';
  const f = pick(s, 'filler');
  ok(words(s, f).join() === 'very,really', `fillers found: ${words(s, f)}`);
  ok(fixed(s, f[0]) === 'This is good and really clear.', 'removing a filler takes one space with it');
  const end = 'It is fine, just.';
  ok(pick(end, 'filler').length === 1 && fixed(end, pick(end, 'filler')[0]) === 'It is fine,.', 'at a clause end the space BEFORE goes');
  ok(pick('Justice and everyone; justify every very-nice reallyness.', 'filler').length === 1,
     'no filler inside justice, everyone, justify, every, reallyness — only the standalone "very"');
  ok(pick('VERY', 'filler').length === 1, 'case-insensitive');
}

H('redundancy, clichés, weasel words, legal drafting');
{
  const s = 'In order to win, the end result must be absolutely essential.';
  const f = pick(s, 'redundancy');
  ok(words(s, f).join('|') === 'In order to|end result|absolutely essential', `redundancies: ${words(s, f).join('|')}`);
  ok(f[0].fix?.text === 'To' && fixed(s, f[0]).startsWith('To win,'), 'a replacement keeps the capital');
  ok(fixed(s, f[1]).includes('the result must'), '"end result" → "result"');
  ok(pick('In order, to win', 'redundancy').length === 0, 'a phrase never spans punctuation');
  const c = 'At the end of the day we need low-hanging fruit.';
  ok(words(c, pick(c, 'cliche')).join('|') === 'At the end of the day|low-hanging fruit', 'clichés, hyphenated or not');
  const w = 'Studies show it is arguably better.';
  ok(words(w, pick(w, 'weasel')).join('|') === 'Studies show|arguably', 'weasel words and phrases');
  const l = 'Any and all claims, and/or demands, are null and void. Use best efforts.';
  const lf = pick(l, 'legalese');
  ok(words(l, lf).join('|') === 'Any and all|and/or|null and void|best efforts', `legal drafting: ${words(l, lf).join('|')}`);
  ok(lf[0].fix?.text === 'All' && !lf[1].fix && !lf[3].fix, 'doublets have a fix; and/or and best efforts are advice only');
  ok(pick('and or', 'legalese').length === 0 && pick('android/oracle', 'legalese').length === 0, 'and/or needs its slash, and whole words');
  ok(pick('In order to', 'filler').length === 0, 'a word claimed by a phrase finding is not also a filler');
}

H('repeated words');
{
  const s = 'The the contract is signed signed.';
  const f = pick(s, 'repeat');
  ok(words(s, f).join() === 'the,signed', `repeats: ${words(s, f)}`);
  ok(fixed(s, f[0]) === 'The contract is signed signed.', 'the fix removes the second copy and its space');
  ok(pick('He had had enough. 10 10 times. The. The', 'repeat').length === 0,
     '"had had", numbers and repeats across punctuation are not flagged');
  ok(pick('the\nthe', 'repeat').length === 1, 'across a line break');
}

H('passive voice (heuristic)');
{
  const s = 'The fee was paid by the client. It is clearly written. They were tired.';
  ok(words(s, pick(s, 'passive')).join('|') === 'was paid|is clearly written', `passives: ${words(s, pick(s, 'passive')).join('|')}`);
  ok(pick('He is tired and was bored.', 'passive').length === 0, 'common -ed adjectives are not passives');
  ok(lint('Das wurde gemacht.', 'de').every(f => f.kind !== 'passive'), 'no passive check outside English');
}

H('long sentences');
{
  const long = Array.from({ length: LONG_SENTENCE + 1 }, (_, i) => `w${i}`).join(' ') + '. Short one.';
  const f = pick(long, 'long');
  ok(f.length === 1 && f[0].from === 0 && long[f[0].to - 1] === '.', 'a sentence over the limit, ending at its full stop');
  const exact = Array.from({ length: LONG_SENTENCE }, (_, i) => `w${i}`).join(' ') + '.';
  ok(pick(exact, 'long').length === 0, `exactly ${LONG_SENTENCE} words is fine`);
  const dots = 'Pay e.g. 3.5 units to Mr. Smith under Sec. 4 ' + Array.from({ length: 30 }, () => 'word').join(' ') + '.';
  ok(pick(dots, 'long').length === 1, 'e.g. and 3.5 do not end a sentence');
}

H('languages');
{
  ok(words('Das ist eigentlich gut.', lint('Das ist eigentlich gut.', 'de')).join() === 'eigentlich', 'German fillers');
  ok(lint('C’est vraiment bien.', 'fr').length === 1, 'French fillers');
  ok(lint('Es realmente bueno.', 'es').length === 1, 'Spanish fillers');
  ok(lint('This is very good.', 'de').length === 0, 'English lists do not run on German text');
  ok(lint('契約は非常に重要です。 Ünïcödé straße café', 'en').length === 0, 'CJK and accented text pass through without findings');
}

H('on a block: tracked deletions, code, math');
{
  const b: Block = { id: 'a', kind: 'para', text: 'the old the dog', marks: [{ t: 'del', from: 4, to: 8, by: 'x', at: '' }] };
  const f = lintBlock(b);
  ok(f.length === 1 && f[0].kind === 'repeat' && b.text.slice(f[0].from, f[0].to) === 'the' && f[0].from === 8,
     'a doubled word around a deletion is found, at MODEL offsets');
  ok(!f[0].fix, 'its fix would straddle the deletion, so it is dropped');
  const b2: Block = { id: 'b', kind: 'para', text: 'old text. It is very good.', marks: [{ t: 'del', from: 0, to: 10, by: 'x', at: '' }] };
  const f2 = lintBlock(b2).find(x => x.kind === 'filler')!;
  ok(b2.text.slice(f2.from, f2.to) === 'very' && !!f2.fix, 'offsets after a deletion are shifted back to the model');
  ok(f2.fix!.was === b2.text.slice(f2.fix!.from, f2.fix!.to) && f2.fix!.was === 'very ',
     'a block fix records the model text it replaces, so a stale fix can be refused');
  const after = spliceText(b2, f2.fix!.from, f2.fix!.to - f2.fix!.from, f2.fix!.text);
  ok(after.text === 'old text. It is good.' && after.marks?.[0].to === 10, 'the fix applies to the model and the deletion mark is untouched');
  ok(lintBlock({ id: 'c', kind: 'para', text: 'if very then', marks: [{ t: 'code', from: 0, to: 12 }] }).length === 0, 'nothing inside code');
  ok(lintBlock({ id: 'd', kind: 'para', text: 'x is very y', marks: [{ t: 'math', from: 0, to: 11 }] }).length === 0, 'nothing inside math');
  ok(lintBlock({ id: 'e', kind: 'math', text: 'very very' }).length === 0, 'display math blocks are skipped');
  ok(lintBlock({ id: 'f', kind: 'cell', text: 'very good', cell: { table: 't', cols: 1 } }).length === 1, 'table cells are prose too');
  ok(lintBlock({ id: 'g', kind: 'para', text: '' }).length === 0, 'an empty block');
  const fromDel: Block = { id: 'h', kind: 'para', text: 'very good', marks: [{ t: 'del', from: 0, to: 9, by: 'x', at: '' }] };
  ok(lintBlock(fromDel).length === 0, 'a wholly deleted block has nothing to say');
}

H('never throws, never hangs');
{
  const inputs = [
    'a'.repeat(1_000_000),
    ' '.repeat(1_000_000),
    'very '.repeat(200_000),
    "'".repeat(500_000) + 'a',
    'the '.repeat(250_000),
    'was '.repeat(250_000),
    '\uD800'.repeat(100_000) + 'very',
    ('in order ').repeat(100_000),
    '.'.repeat(1_000_000),
  ];
  for (const s of inputs) {
    const t0 = performance.now();
    let threw = false;
    try { lint(s); } catch { threw = true; }
    const ms = performance.now() - t0;
    ok(!threw && ms < 3000, `${JSON.stringify(s.slice(0, 12))}… (${(s.length / 1e6).toFixed(1)}M chars) in ${ms.toFixed(0)} ms`);
  }
  ok(lint(undefined as unknown as string).length === 0 && lint('').length === 0, 'non-strings and empty text');
}

H('fast enough for every keystroke');
{
  const para = 'The Supplier shall provide the Services in accordance with this Agreement and any and all Statements of Work, ' +
    'which are basically incorporated by reference. Payment is due in 30 days and was paid by the client in order to avoid interest. ';
  const body: Block[] = Array.from({ length: 60 }, (_, i) => ({ id: `b${i}`, kind: 'para' as const, text: para.repeat(2) }));
  lintBlock(body[0]);
  const t0 = performance.now();
  for (let r = 0; r < 50; r++) for (const b of body) lintBlock(b);
  const ms = performance.now() - t0;
  // 60 paragraphs is a ~10-page contract; ×50 is 500 pages' worth
  ok(ms < 1500, `a 10-page document linted 50 times in ${ms.toFixed(0)} ms`);
  const t1 = performance.now();
  for (let r = 0; r < 50; r++) lintBlock(body[0]);
  ok(performance.now() - t1 < 50, `one paragraph ×50 under 50 ms (${(performance.now() - t1).toFixed(1)} ms)`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
