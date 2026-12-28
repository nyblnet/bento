#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type @mentions and comment assignment.  node scripts/test-type-mentions.ts
//
// What this exists to prevent:
//   1. A MENTION THAT IS NOT ONE. An e-mail address ("dana@example.com"), a
//      longer word ("@Danaher" is not "@Dana"), or the shorter of two names
//      ("@Dana Lee" must not read as "@Dana") turning into a chip.
//   2. A NAME BUILT INTO A REGEXP. Names come from the document and from peers;
//      "(a+)+$" as somebody's name must be just characters.
//   3. AN ASSIGNEE THAT LOSES ITSELF. `assignee` is one new optional field on a
//      thread: it must survive parseDoc, a write-back, and live sync — and an
//      UNKNOWN field a newer build puts on a thread must survive too, because
//      comments.ts used to drop every thread key it did not name.
//   4. AN ASSIGNEE THAT IS NOT ONE LINE. No "\n", no control characters, capped.

import {
  findMentions, mentionQuery, suggest, knownNames, passes, sameName, mentions,
  MAX_NAMES,
} from '../type/src/mentioncore.ts';
import {
  readThreadsRaw, writeThreads, newThread, addReply, setResolved, setAssignee, cleanAssignee, assigneeName,
  ASSIGNEE_MAX, type CommentThread,
} from '../type/src/comments.ts';
import { emptyDoc, parseDoc, type TypeDoc } from '../type/src/model.ts';
import { SyncEngine } from '../kernel/src/sync/crdt.ts';
import { TYPE_SHAPE } from '../type/src/sync/crdt.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const names = (text: string, list: string[]) => findMentions(text, list).map(m => text.slice(m.from, m.to));

H('what is a mention');
const N = ['Dana', 'Dana Lee', 'Øystein Ås', '李雷', 'J. R.'];
ok(JSON.stringify(names('ask @Dana please', N)) === '["@Dana"]', 'a plain mention');
ok(JSON.stringify(names('ask @Dana Lee today', N)) === '["@Dana Lee"]', 'the longest name wins');
ok(JSON.stringify(names('cc @dana lee.', N)) === '["@dana lee"]', 'case-insensitive, punctuation ends it');
ok(names('mail dana@example.com', N).length === 0, 'an e-mail address is not a mention');
ok(names('ask @Danaher', N).length === 0, 'a name running on into letters is not a mention');
ok(JSON.stringify(names('(@Dana)', N)) === '["@Dana"]', 'brackets around a mention');
ok(JSON.stringify(names('@Øystein Ås, then @李雷', N)) === '["@Øystein Ås","@李雷"]', 'Unicode names');
ok(JSON.stringify(names('@J. R. said', N)) === '["@J. R."]', 'a name with dots and spaces');
ok(names('@Bob', N).length === 0, 'a name nobody uses is plain text');
ok(names('no at sign', N).length === 0 && names('@Dana', []).length === 0, 'nothing to find');
ok(JSON.stringify(names('@Dana@Dana', N)) === '["@Dana"]', 'a second @ glued on is not a second mention');
const evil = '(a+)+$';
ok(JSON.stringify(names(`hi @${evil} and @Dana`, [evil, 'Dana'])) === `["@${evil}","@Dana"]`, 'a regex-shaped name is just characters');
{
  const long = '@' + 'a'.repeat(200_000);
  const t0 = performance.now();
  findMentions(long + ' @Dana', ['a'.repeat(50), ...N]);
  ok(performance.now() - t0 < 500, 'a 200k-character message scans quickly');
}
ok(mentions('thanks @Dana', 'dana') && !mentions('thanks Dana', 'Dana') && !mentions('x', ''), 'mentions(me)');

H('the mention being typed');
ok(JSON.stringify(mentionQuery('hi @Da')) === '{"start":3,"query":"Da"}', 'query after @');
ok(JSON.stringify(mentionQuery('@')) === '{"start":0,"query":""}', 'a bare @ at the start');
ok(mentionQuery('mail dana@ex') === null, 'not inside an address');
ok(mentionQuery('hi @Da\nna') === null, 'a line break ends it');
ok(mentionQuery('hi @ Dana') === null, 'a space right after @ is not a mention');
ok(mentionQuery('hi @' + 'x'.repeat(41)) === null, 'too long to be a name');
ok(mentionQuery('over to @Eve ') === null, 'a trailing space ends the mention being typed');
ok(JSON.stringify(mentionQuery('hi @Dana L')) === '{"start":3,"query":"Dana L"}', 'spaces inside a name are allowed');

H('suggestions');
ok(JSON.stringify(suggest(['Ann', 'Dana Lee', 'Lee Ann'], 'lee')) === '["Lee Ann","Dana Lee"]', 'name starts first, then word starts');
ok(suggest(Array.from({ length: 50 }, (_, i) => `N${i}`), '').length === 8, 'capped');

H('known names');
function doc(): TypeDoc {
  const d = emptyDoc();
  d.body = [
    { id: 'b1', kind: 'para', text: 'Payment is due within 30 days.', marks: [{ t: 'ins', from: 0, to: 7, by: 'Eve', at: '2026-01-01' }] },
    { id: 'b2', kind: 'para', text: 'Governed by the laws of Sweden.' },
  ];
  const th = addReply(newThread(d.body[0], 22, 29, 'Dana', 'Is @Eve sure?', 'c1', '2026-01-02'), 'Bob', 'yes');
  writeThreads(d, [th]);
  return d;
}
const d0 = doc();
ok(JSON.stringify(knownNames(d0, ['Zed', 'dana', '', 'Anonymous', 7])) === '["Bob","Dana","Eve","Zed"]'
  || JSON.stringify(knownNames(d0, ['Zed', 'dana', '', 'Anonymous', 7])) === '["Bob","dana","Eve","Zed"]',
  'authors, tracked-change authors and extras; deduped case-insensitively; junk dropped');
ok(knownNames(d0, Array.from({ length: 500 }, (_, i) => `P${i}`)).length === MAX_NAMES, 'capped');
ok(sameName('Ångström', 'A\u030angström'.toUpperCase()), 'NFC and case folded');

H('assignee — cleaned, one line, capped');
ok(cleanAssignee('  Dana\nLee\u0007 ') === 'Dana Lee', 'line breaks and control characters become one space');
ok(cleanAssignee('x'.repeat(500))!.length === ASSIGNEE_MAX, 'capped');
ok(cleanAssignee('') === undefined && cleanAssignee('   ') === undefined && cleanAssignee(5) === undefined
  && cleanAssignee({}) === undefined && cleanAssignee(null) === undefined, 'nothing usable is nobody');
const th0 = readThreadsRaw(d0)[0];
const th1 = setAssignee(th0, 'Bob');
ok(th1.assignee === 'Bob' && th0.assignee === undefined, 'setAssignee is pure');
ok(!('assignee' in setAssignee(th1, '')), 'unassigning removes the field');

H('assignee and unknown thread fields survive the file');
{
  const d = doc();
  const raw = JSON.parse(JSON.stringify(d));
  raw.comments.c1.assignee = 'Bob\nSmith';
  raw.comments.c1.futureField = { kept: [1, 2] };
  raw.comments.c1.messages[0].futureMsgField = 'x';
  const p = parseDoc(JSON.stringify(raw));
  ok(p.ok, 'parses');
  if (p.ok) {
    const t = (p.doc.comments as Record<string, CommentThread & { futureField?: unknown }>).c1;
    ok(t.assignee === 'Bob\nSmith', 'the stored assignee is kept exactly as found');
    ok(assigneeName(t) === 'Bob Smith', 'and read as one clean line');
    ok(JSON.stringify(t.futureField) === '{"kept":[1,2]}', 'an unknown thread field rides through parseDoc');
    ok(p.repaired.length === 0, 'no repairs reported');
    // a comment edit reads raw and writes back: the unknown field must survive that too
    const list = readThreadsRaw(p.doc);
    writeThreads(p.doc, list.map(x => setResolved(x, true)));
    const again = (p.doc.comments as Record<string, CommentThread & { futureField?: unknown }>).c1;
    ok(again.resolved === true && again.assignee === 'Bob\nSmith' && JSON.stringify(again.futureField) === '{"kept":[1,2]}',
      'a write-back keeps the assignee and the unknown field');
    ok((again.messages[0] as unknown as { futureMsgField?: string }).futureMsgField === 'x', 'an unknown message field rides through too');
    const re = parseDoc(JSON.stringify(p.doc));
    ok(re.ok && (re.doc.comments as Record<string, CommentThread>).c1.assignee === 'Bob\nSmith', 'round trip');
  }
  // A FORWARD value — longer than this build cleans to, or a shape a newer
  // build may use — must survive opening and re-saving byte for byte: a
  // normalization at parse would rewrite another build's data, and a document
  // whose bytes change just by opening it reads as "changed" to anyone
  // comparing or signing it.
  for (const fwd of ['x'.repeat(120), { name: 'Dana Lee', id: 'k1' }, ['a', 'b'], 42, 'tab\there']) {
    const r2 = JSON.parse(JSON.stringify(raw));
    r2.comments.c1.assignee = fwd;
    const p1 = parseDoc(JSON.stringify(r2));
    const kept = p1.ok ? (p1.doc.comments as Record<string, CommentThread>).c1.assignee : undefined;
    ok(JSON.stringify(kept) === JSON.stringify(fwd), `a forward assignee ${JSON.stringify(fwd).slice(0, 30)} survives parse`);
    if (p1.ok) {
      writeThreads(p1.doc, readThreadsRaw(p1.doc).map(x => setResolved(x, true)));   // an unrelated comment edit
      const p2 = parseDoc(JSON.stringify(p1.doc));
      const back = p2.ok ? (p2.doc.comments as Record<string, CommentThread>).c1 : undefined;
      ok(JSON.stringify(back?.assignee) === JSON.stringify(fwd), '…and an unrelated edit, write-back and re-parse, byte for byte');
    }
  }
  ok(assigneeName({ assignee: { name: 'x' } }) === undefined && assigneeName({ assignee: 'x'.repeat(120) })!.length === ASSIGNEE_MAX,
    'readers see a clean name or nobody')
}

H('filters');
{
  const base = readThreadsRaw(doc())[0];
  const mine = setAssignee(base, 'dana');
  ok(passes(mine, 'mine', 'Dana') && !passes(mine, 'mine', 'Bob') && !passes(base, 'mine', 'Dana'), 'assigned to me, case-insensitive');
  ok(!passes(mine, 'mine', ''), 'with no name, nothing is mine');
  ok(passes(base, 'mentions', 'Eve') && !passes(base, 'mentions', 'Bob'), 'mentions me');
  ok(passes(base, 'open', '') && !passes(base, 'resolved', ''), 'open');
  const done = setResolved(base, true);
  ok(passes(done, 'resolved', '') && !passes(done, 'open', '') && passes(done, 'all', ''), 'resolved, all');
}

H('live sync carries the assignee');
{
  class S extends SyncEngine { constructor(a: string) { super(a, TYPE_SHAPE); } }
  const A = new S('a'), B = new S('b');
  const dA = doc() as unknown as Record<string, unknown>, dB = JSON.parse(JSON.stringify(dA));
  A.adopt(dA as never); B.adopt(dB as never);
  const before = JSON.parse(JSON.stringify(dA));
  const d = dA as unknown as TypeDoc;
  writeThreads(d, readThreadsRaw(d).map(x => setAssignee(x, 'Bob')));
  const ops = A.diff(before as never, dA as never, { text: true });
  B.apply(dB as never, ops);
  ok((dB.comments as Record<string, CommentThread>).c1?.assignee === 'Bob', 'a peer sees the assignment');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
