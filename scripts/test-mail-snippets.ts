#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail snippets and signatures rig.  node scripts/test-mail-snippets.ts
//
// The pure rules behind `;` in the composer and the signature under a message
// (mail/src/snippets.ts), and how the file keeps them (mail/src/model.ts):
//
//   1. SEARCH: an exact shortcut first, then prefixes, then anything that
//      contains the query; case does not matter.
//   2. VARIABLES: {first_name} and the rest from the first To recipient
//      ("Name <addr>"), {my_name} from the From, {date} and {weekday} in the
//      zone given (never the machine's), {cursor} where the caret goes; a
//      variable it does not know, or has no value for, stays as typed. Values
//      are inserted as text, once: a value that looks like a variable is not
//      expanded again.
//   3. WHEN `;` OPENS A SEARCH: only at the start of a word.
//   4. SIGNATURES: chosen by the From address, put at the end of a new
//      message or above the quoted text of a reply, and swapped without
//      leaving two.
//   5. THE FILE: templates[] and signatures[] are repaired deterministically,
//      every repair reported, unknown fields kept.

import assert from 'node:assert';
import {
  matchSnippets, normShortcut, splitName, snippetVars, expandSnippet, snippetQueryAt,
  pickSignature, signatureBlock, swapSignature, findSignature,
} from '../mail/src/snippets.ts';
import { parseDoc, emptyDoc, type Template, type Signature } from '../mail/src/model.ts';
import { parseAddressList } from '../mail/src/mime.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const tpl = (id: string, name: string, shortcut?: string, body = 'x'): Template => ({ id, name, body, ...(shortcut ? { shortcut } : {}) });

H('search');
{
  const list = [tpl('a', 'Thanks', 'thx'), tpl('b', 'Thanks a lot', 'thxx'), tpl('c', 'Meeting notes', 'mtg'), tpl('d', 'Say thanks later'), tpl('e', 'Pathway')];
  eq(matchSnippets(list, 'thx').map((s) => s.id), ['a', 'b'], 'an exact shortcut first, then one it begins');
  eq(matchSnippets(list, 'THX').map((s) => s.id), ['a', 'b'], 'case does not matter');
  eq(matchSnippets(list, 'than').map((s) => s.id), ['a', 'b', 'd'], 'a name that begins with it, then a word of a name that does');
  eq(matchSnippets(list, 'ath').map((s) => s.id), ['e'], 'then a name that contains it');
  eq(matchSnippets(list, '').map((s) => s.id), ['c', 'e', 'd', 'a', 'b'], 'an empty query lists them all, by name');
  eq(matchSnippets(list, 'zzz'), [], 'nothing found is an empty list');
  eq(normShortcut(' ;;Thx '), 'thx', 'a shortcut stored with its ; reads the same');
  eq(matchSnippets([tpl('f', 'F', ';sig')], 'sig').map((s) => s.id), ['f'], 'and is found by what follows the ;');
}

H('names');
{
  eq(splitName('Ana López'), { first: 'Ana', last: 'López' }, 'first and last');
  eq(splitName('López, Ana María'), { first: 'Ana', last: 'López' }, '"Last, First" read the other way round');
  eq(splitName('"Ben"'), { first: 'Ben', last: '' }, 'one word is a first name');
  eq(splitName(''), { first: '', last: '' }, 'no name, no parts');
}

H('variables');
{
  const T = Date.UTC(2026, 11, 21, 23, 30);   // Mon 21 Dec 2026 23:30 UTC: already Tuesday in Tokyo
  const to = parseAddressList('"Ana López" <Ana@Example.org>, ben@example.org')[0];
  const me = { name: 'Sam Writer', addr: 'sam@example.com' };
  const v = snippetVars({ to, me, now: T, tz: 'UTC', locale: 'en-US' });
  eq([v.first_name, v.last_name, v.name, v.email, v.my_name, v.my_email], ['Ana', 'López', 'Ana López', 'ana@example.org', 'Sam Writer', 'sam@example.com'],
    'from the first To recipient ("Name <addr>") and the From');
  eq([v.date, v.weekday], ['December 21, 2026', 'Monday'], 'the date and weekday in the zone given');
  const tk = snippetVars({ to, me, now: T, tz: 'Asia/Tokyo', locale: 'en-US' });
  eq([tk.date, tk.weekday], ['December 22, 2026', 'Tuesday'], 'and in another zone, the day it is there');

  const r = expandSnippet('Hi {first_name},\n\n{cursor}\n\nBest,\n{my_name} ({MY_EMAIL})', v);
  eq(r.text, 'Hi Ana,\n\n\n\nBest,\nSam Writer (sam@example.com)', 'variables filled, case-insensitively, and {cursor} removed');
  eq(r.cursor, 'Hi Ana,\n\n'.length, 'the caret goes where {cursor} was');
  const u = expandSnippet('Ref {ticket_id} for {first_name}', v);
  eq(u, { text: 'Ref {ticket_id} for Ana', cursor: 'Ref {ticket_id} for Ana'.length }, 'an unknown variable stays as typed; no {cursor}: the caret at the end');
  const two = expandSnippet('{cursor}a{cursor}b', v);
  eq(two, { text: 'ab', cursor: 0 }, 'the first {cursor} wins and every one is removed');

  const bare = snippetVars({ to: parseAddressList('info@example.org')[0], me: null, now: T, tz: 'UTC', locale: 'en-US' });
  eq(expandSnippet('Hi {first_name} at {email}, from {my_name}', bare).text, 'Hi {first_name} at info@example.org, from {my_name}',
    'a recipient with no name gives no {first_name}: it stays as typed for the writer to fill, never "Hi ,"');
  const none = snippetVars({ to: null, me: null, now: T, tz: 'Not/AZone', locale: 'en-US' });
  ok(!!none.date && !none.email, `no recipient, and a zone that does not exist, still gives a date (${none.date})`);

  const sly = snippetVars({ to: { name: '{my_email} {cursor}', addr: 'x@example.org' }, me, now: T, tz: 'UTC', locale: 'en-US' });
  eq(expandSnippet('Hi {name}!', sly), { text: 'Hi {my_email} {cursor}!', cursor: 'Hi {my_email} {cursor}!'.length },
    'a value that looks like a variable is inserted as text, not expanded again');
  const proto = expandSnippet('{constructor} {__proto__} {toString}', {});
  eq(proto.text, '{constructor} {__proto__} {toString}', 'names an object inherits are not variables');
}

H('when ; opens a search');
{
  eq(snippetQueryAt(';thx', 4), { start: 0, query: 'thx' }, 'at the start of the text');
  eq(snippetQueryAt('Hello\n;th', 9), { start: 6, query: 'th' }, 'at the start of a line');
  eq(snippetQueryAt('so ;', 4), { start: 3, query: '' }, 'just typed, after a space: an empty query');
  eq(snippetQueryAt('a;thx', 5), null, 'not inside a word (a;b, a URL with ;)');
  eq(snippetQueryAt(';thx more', 9), null, 'not once a space has been typed');
  eq(snippetQueryAt(';thx', 2), { start: 0, query: 't' }, 'the query is what is before the caret');
}

H('signatures');
{
  const sigs: Signature[] = [
    { id: 's1', name: 'Any', body: 'Sam' },
    { id: 's2', name: 'Work', body: 'Sam\nACME', from: 'sam@acme.example' },
    { id: 's3', name: 'Work short', body: 'S.', from: 'Sam@ACME.example', default: true },
    { id: 's4', name: 'Any default', body: 'Sam W.', default: true },
  ];
  eq(pickSignature(sigs, 'sam@acme.example')?.id, 's3', 'the default for that address, case-insensitively');
  eq(pickSignature(sigs.slice(0, 2), 'sam@acme.example')?.id, 's2', 'else the first for that address');
  eq(pickSignature(sigs, 'sam@home.example')?.id, 's4', 'else the default for any address');
  eq(pickSignature(sigs.slice(0, 1), 'sam@home.example')?.id, 's1', 'else the first for any address');
  eq(pickSignature(sigs.slice(1, 3), 'sam@home.example'), null, 'none made for this address: none');

  const work = signatureBlock(sigs[1]);
  eq(work, '\n\n-- \nSam\nACME', 'a signature follows the "-- " line');
  eq(signatureBlock({ id: 'x', name: '', body: '  \n' }), '', 'an empty one is none');
  eq(signatureBlock(null), '', 'and so is no signature');

  const fresh = swapSignature('', '', work, 'end');
  eq(fresh, '\n\n-- \nSam\nACME', 'a new message: at the end');
  const reply = swapSignature('\n\nOn Monday, Ana wrote:\n> hi\n', '', work, 'above-quote');
  eq(reply, '\n\n-- \nSam\nACME\n\nOn Monday, Ana wrote:\n> hi\n', 'a reply: above the quoted text');
  const short = signatureBlock(sigs[2]);
  const typed = `Thanks!${fresh}`;
  const swapped = swapSignature(typed, work, short, 'end');
  eq(swapped, 'Thanks!\n\n-- \nS.', 'switching replaces it: never two');
  eq(swapSignature(swapped, short, '', 'end'), 'Thanks!', '"No signature" takes it out');
  eq(swapSignature(swapSignature(reply, work, short, 'above-quote'), short, work, 'above-quote'), reply, 'and back again, unchanged');
  const quoted = `\n\n-- \nSam\nACME\n\nAna wrote:\n> -- \n> Sam\n> ACME`;
  eq(swapSignature(quoted, work, short, 'above-quote'), `\n\n-- \nS.\n\nAna wrote:\n> -- \n> Sam\n> ACME`, 'in a reply, the one above the quote is the one swapped');
  eq(swapSignature('I edited it away', work, short, 'end'), `I edited it away${short}`, 'a signature the writer removed is not searched for: the new one is added');
  eq(swapSignature(`Thanks!${work} Inc`, work, short, 'end'), `Thanks!${work} Inc${short}`,
    'one the writer added to ("ACME" made "ACME Inc") is theirs now: not matched as a prefix, so nothing they typed lands under the other');
  eq(swapSignature(`${work}, Lisbon\n\nAna wrote:\n> hi`, work, short, 'above-quote'), `${short}${work}, Lisbon\n\nAna wrote:\n> hi`,
    'and above a quote the same: only a block a line break follows is the one put in');
  eq(findSignature(`${work}\n\nAna wrote:`, work, 'above-quote'), 0, 'findSignature: whole above a quote');
  eq(findSignature(`x${work}\n`, work, 'end'), 1, 'findSignature: whole at the end, trailing white space allowed');
  eq(findSignature('x', '', 'end'), -1, 'findSignature: no block, nothing found');
}

H('the file keeps them');
{
  const base = emptyDoc();
  const text = JSON.stringify({
    ...base,
    templates: [
      { id: 't1', name: 'Thanks', shortcut: 'thx', body: 'Thanks {first_name}', subject: 'Re', to: 'a@b', cc: 'c@d', later: { keep: 1 } },
      { name: 'No id', body: 'b' },
      { id: 't1', name: 'Dup', body: 'c' },
      { id: 't4', shortcut: 'sc', body: 7, subject: 9 },
      'junk',
    ],
    signatures: [
      { id: 's1', name: 'Work', body: 'W', from: 'me@x.example', default: true, extra: [1] },
      { id: 's2', name: 'Work 2', body: 'W2', from: 'ME@x.example', default: true },
      { id: 's3', name: 'Odd', body: 'O', from: 5, default: 'yes' },
    ],
  });
  const a = parseDoc(text), b = parseDoc(text);
  ok(a.ok && b.ok, 'a file with snippets and signatures opens');
  if (a.ok && b.ok) {
    eq(a.doc.templates, b.doc.templates, 'repair is deterministic: the same bytes, the same ids');
    const [t1, t2, t3, t4] = a.doc.templates;
    eq(a.doc.templates.length, 4, 'an entry that is not an object is dropped; the rest are kept');
    eq(t1, { later: { keep: 1 }, id: 't1', name: 'Thanks', body: 'Thanks {first_name}', shortcut: 'thx', subject: 'Re', to: 'a@b', cc: 'c@d' }, 'a whole snippet reads back, unknown fields kept');
    ok(/^t-1-/.test(t2.id) && /^t-2-/.test(t3.id) && t3.id !== 't1', `a missing or duplicate id is derived (${t2.id}, ${t3.id})`);
    eq([t4.name, t4.body, t4.subject], ['sc', '', undefined], 'a name that is not text is read from the shortcut; a body is read as empty; a wrong-typed field dropped');
    const [s1, s2, s3] = a.doc.signatures;
    eq([s1.default, s2.default, s1.extra], [true, undefined, [1]], 'one default per address (case-insensitively), unknown fields kept');
    eq([s3.from, s3.default], [undefined, undefined], 'a wrong-typed address or default is dropped');
    const said = (re: RegExp) => a.repaired.some((r) => re.test(r));
    ok(said(/templates\[1\]: no id, derived/) && said(/templates\[2\]: a duplicate id/) && said(/templates\[4\]: dropped, not an object/)
      && said(/templates\[3\]: .*body was not text/) && said(/signatures\[1\]: a second default/) && said(/signatures\[2\]: dropped from, default of the wrong type/),
      'every repair is reported');
    const again = parseDoc(JSON.stringify(a.doc));
    ok(again.ok && again.repaired.length === 0 && JSON.stringify(again.doc.templates) === JSON.stringify(a.doc.templates), 'what was repaired reads back with nothing more to repair');
  }
  const old = parseDoc(JSON.stringify({ ...base, templates: undefined, signatures: undefined }));
  ok(old.ok && old.doc.templates.length === 0 && old.doc.signatures.length === 0, 'a file from before them reads as none');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
