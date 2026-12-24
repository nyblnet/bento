#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail rules, splits and new-sender screening.  node scripts/test-mail-rules.ts
//
// The rules live in the file (doc.rules), so a copy of the mailbox sorts its
// mail the same way anywhere. What must hold:
//
//   1. THE FORMAT IS ADDITIVE (model.ts). Rules, splits and the screening
//      setting are repaired deterministically and every repair is reported;
//      unknown fields ride along; a file without them reads unchanged.
//   2. A RULE THIS BUILD CANNOT FULLY READ IS NEVER APPLIED (rules.ts): a
//      match condition from a newer build could make it narrower.
//   3. PRECEDENCE: address beats domain beats query; later beats earlier.
//   4. THE BUILT-IN SPLITS read the headers (news: List-Id, List-Unsubscribe,
//      bulk Precedence; receipts: receipts and notifications).
//   5. SCREENING NEW SENDERS holds a first-time sender only: not someone I wrote to,
//      not someone already in the file before it was turned on, not a
//      conversation I am in, and only while it is on.

import assert from 'node:assert/strict';
import { buildMessage, summarize } from '../mail/src/mime.ts';
import { parseDoc, emptyDoc, type MailDoc, type StoredMessage, type Folder } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import {
  classifier, liveRules, builtinSplit, headerHints, setSenderAction, senderRule, deleteSplit, fromTarget,
} from '../mail/src/rules.ts';
import { Store } from '../mail/src/store.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const same = (a: unknown, b: unknown, m: string) => {
  try { assert.deepStrictEqual(a, b); ok(true, m); } catch (e) { ok(false, `${m}\n        ${(e as Error).message.split('\n').slice(0, 6).join('\n        ')}`); }
};
const H = (s: string) => console.log(`\n=== ${s} ===`);
const said = (list: string[], re: RegExp) => list.some((s) => re.test(s));

const T0 = Date.UTC(2026, 11, 1, 12);
interface Spec { id: string; from?: string; name?: string; to?: string; subject?: string; mid?: string; refs?: string[]; head?: string; added?: number }
function msg(s: Spec): StoredMessage {
  let raw = buildMessage({
    from: { name: s.name ?? '', addr: s.from ?? 'ana@example.org' }, to: [{ name: '', addr: s.to ?? 'you@example.com' }],
    subject: s.subject ?? 'Hello', text: 'Body.\n', date: T0, messageId: s.mid ?? `${s.id}@x`, references: s.refs,
  });
  if (s.head) raw = s.head + raw;
  return { id: s.id, raw, sum: summarize(raw), flags: {}, labels: [], added: s.added ?? 0 };
}
function doc(inbox: StoredMessage[], over: Partial<MailDoc> = {}, sent: StoredMessage[] = []): MailDoc {
  const d = emptyDoc();
  d.folders.find((f) => f.role === 'inbox')!.messages = inbox;
  d.folders.find((f) => f.role === 'sent')!.messages = sent;
  return Object.assign(d, over);
}
const inboxOf = (d: MailDoc): Folder => d.folders.find((f) => f.role === 'inbox')!;
const verdicts = (d: MailDoc, me = 'you@example.com') => {
  const c = classifier(d, { me, tz: 'UTC' });
  const idx = buildThreads(d.folders);
  const out: Record<string, { split: string; screen: string | null; sender: string }> = {};
  for (const th of idx.threads) { const v = c.thread(th); out[th.id] = { split: v.split, screen: v.screen, sender: v.sender }; }
  return out;
};

// ─────────────────────────────────────────────────────────── the format

H('rules, splits and screening in the file: repair and additivity');
{
  const base = JSON.parse(JSON.stringify(emptyDoc()));
  const plain = parseDoc(JSON.stringify(base));
  ok(plain.ok && !('splits' in plain.doc) && !('screening' in plain.doc) && plain.repaired.length === 0,
    'a file without splits or a screening setting reads unchanged, with nothing reported');
  const text = JSON.stringify({
    ...base,
    rules: [
      { id: 'r1', match: { from: 'ana@example.org' }, action: { split: 'news' }, note: 'kept' },
      { match: { query: 'from:@shop.example' }, action: { split: 'receipts' } },
      { match: { query: 'from:@shop.example' }, action: { split: 'receipts' } },
      { id: 'r1', match: { from: 'dup@example.org' }, action: { split: 'news' } },
      'nonsense',
      { id: 'r4', match: { from: 7, future: { x: 1 } }, action: { screen: 'maybe', label: '', later: true } },
      { id: 'r5' },
    ],
    splits: [{ id: 's1', name: 'Clients', extra: 1 }, { id: 'news', name: 'Mine' }, { id: 's1', name: 'Again' }, { id: 's2' }, { name: 'no id' }],
    screening: { on: true, since: 5, theme: 'x' },
  });
  const a = parseDoc(text), b = parseDoc(text);
  if (!a.ok || !b.ok) throw new Error('fixture refused');
  same(a.doc.rules.map((r) => r.id), b.doc.rules.map((r) => r.id), 'two readers derive the same rule ids');
  same(a.doc.rules.map((r) => r.id).length, 5, 'a duplicate id and a non-object are dropped; the rest kept (5)');
  ok(a.doc.rules[1].id !== a.doc.rules[2].id && /^r-1-/.test(a.doc.rules[1].id), `id-less rules get distinct derived ids (${a.doc.rules[1].id}, ${a.doc.rules[2].id})`);
  ok(said(a.repaired, /rules\[1\]: no id, derived/) && said(a.repaired, /rules\[3\]: dropped, duplicate id/) && said(a.repaired, /rules\[4\]: dropped, not an object/), 'each reported');
  same(a.doc.rules[0].note, 'kept', 'an unknown field on a rule rides along');
  same(a.doc.rules[3].match, { future: { x: 1 }, from: 7 }, 'a known match field of the wrong type is kept as it is (dropping it would widen the rule), an unknown one kept');
  same(a.doc.rules[3].action, { later: true }, 'a screen that is not in/out and an empty label are dropped; an unknown action kept');
  ok(!said(a.repaired, /rules\[5\]\.match/) && said(a.repaired, /rules\[5\]\.action: dropped label, screen/), 'the dropped actions reported; the kept match is not a repair');
  {
    // the reason the match is kept: { from: 7, query } without its from would be a query rule for everyone
    const wide = parseDoc(JSON.stringify({ ...base, rules: [{ id: 'w', match: { from: 7, query: 'hello' }, action: { screen: 'out' } }] }));
    ok(wide.ok && liveRules(wide.doc.rules).length === 0 && wide.doc.rules[0].match.from === 7,
      'a rule whose sender is not text is kept whole and never applied, not widened to its query alone');
  }
  ok(said(a.repaired, /rules\[6\]\.match was not an object/), 'a rule with no match is kept, empty, and reported');
  same(a.doc.splits?.map((s) => [s.id, s.name]), [['s1', 'Clients'], ['s2', 's2']], 'splits: a built-in id, a duplicate and an id-less one dropped; a missing name set to the id');
  ok(said(a.repaired, /splits\[1\]: dropped, a built-in id "news"/) && said(a.repaired, /splits\[2\]: dropped, duplicate/) && said(a.repaired, /splits\[3\]: name was not text/), 'reported');
  same(a.doc.splits?.[0].extra, 1, 'an unknown field on a split rides along');
  same(a.doc.screening, { on: true, since: 5, theme: 'x' }, 'the screening setting is read, its unknown field kept');
  const bad = parseDoc(JSON.stringify({ ...base, screening: { on: 'yes', since: -1 } }));
  ok(bad.ok && bad.doc.screening?.on === false && bad.doc.screening.since === 0 && said(bad.repaired, /screening\.on/) && said(bad.repaired, /screening\.since/),
    'a screening setting of the wrong type reads as off, reported');
  const gone = parseDoc(JSON.stringify({ ...base, screening: 'on', splits: 'x' }));
  ok(gone.ok && !gone.doc.screening && gone.doc.splits?.length === 0 && said(gone.repaired, /screening was not an object/) && said(gone.repaired, /splits was not a list/),
    'a screening setting that is not an object is removed (off), splits that are not a list read as none; both reported');
  const again = parseDoc(JSON.stringify(a.doc));
  ok(again.ok && again.repaired.length === 0, `what a repair wrote reads back with nothing more to repair (${again.ok ? again.repaired.join('; ') : ''})`);
}

// ─────────────────────────────────────────────────────────── the engine

H('a rule this build cannot fully read is never applied');
{
  const live = liveRules([
    { id: 'a', match: { from: 'ana@example.org' }, action: { split: 'news' } },
    { id: 'b', match: { from: 'ana@example.org', viaList: 'x' }, action: { split: 'receipts' } },
    { id: 'c', match: {}, action: { split: 'receipts' } },
    { id: 'd', match: { from: 'not an address' }, action: { split: 'receipts' } },
    { id: 'e', match: { query: '   ' }, action: { split: 'receipts' } },
  ]);
  same(live.map((l) => l.rule.id), ['a'], 'an unknown match condition, an empty match, an unusable address and an empty query: none applied');
  same([fromTarget('Ana@Example.ORG '), fromTarget('@Shop.example'), fromTarget('shop.example')], [{ addr: 'ana@example.org' }, { domain: 'shop.example' }, {}], 'from: an address, an @domain, or nothing');
}

H('the built-in splits read the message');
{
  const plain = msg({ id: 'p', from: 'ana@example.org' });
  const news = msg({ id: 'n', from: 'news@letters.example', head: 'List-Unsubscribe: <mailto:u@letters.example>\r\n' });
  const listId = msg({ id: 'l', from: 'dev@lists.example', head: 'List-Id: Dev <dev.lists.example>\r\n' });
  const bulk = msg({ id: 'b', from: 'promo@shop.example', head: 'Precedence: bulk\r\n' });
  const receipt = msg({ id: 'r', from: 'store@shop.example', subject: 'Your receipt from Shop' });
  const notif = msg({ id: 'g', from: 'notifications@git.example', head: 'List-Id: repo <repo.git.example>\r\n' });
  const noreply = msg({ id: 'x', from: 'no-reply@bank.example', subject: 'Statement ready' });
  const auto = msg({ id: 'a', from: 'robot@ci.example', head: 'Auto-Submitted: auto-generated\r\n' });
  const notAuto = msg({ id: 'y', from: 'ben@example.com', head: 'Auto-Submitted: no\r\n' });
  const inBody = msg({ id: 'q', from: 'ben@example.com' });
  inBody.raw = inBody.raw.replace('Body.', 'List-Unsubscribe: <mailto:x@y>');
  same([plain, news, listId, bulk, receipt, notif, noreply, auto, notAuto, inBody].map(builtinSplit),
    ['people', 'news', 'news', 'news', 'receipts', 'receipts', 'receipts', 'receipts', 'people', 'people'],
    'people; news by List-Unsubscribe, List-Id, Precedence: bulk; receipts by receipt subject, notifications@, no-reply@, Auto-Submitted; not Auto-Submitted: no, nor a header-like line in the body');
  ok(headerHints(news) === headerHints(news), 'the header read is kept in memory, once per message');
  same(Object.keys(news.sum).includes('list'), false, 'and nothing is added to the stored summary');
}

H('precedence: address beats domain beats query; later beats earlier');
{
  const m = msg({ id: 'm', from: 'ana@mail.shop.example', subject: 'Hi' });
  const d = doc([m], {
    splits: [{ id: 's1', name: 'Shop' }, { id: 's2', name: 'Ana' }],
    rules: [
      { id: 'q', match: { query: 'subject:hi' }, action: { split: 'receipts' } },
      { id: 'd2', match: { from: '@shop.example' }, action: { split: 's1' } },
      { id: 'a1', match: { from: 'ana@mail.shop.example' }, action: { split: 's2' } },
      { id: 'd1', match: { from: '@mail.shop.example' }, action: { split: 'news' } },
    ],
  });
  const c = classifier(d, { me: '', tz: 'UTC' });
  same(c.message(m, inboxOf(d)).split, 's2', 'the address rule wins over two domain rules and a query, wherever it is in the list');
  d.rules = d.rules.filter((r) => r.id !== 'a1');
  same(classifier(d, { me: '', tz: 'UTC' }).message(m, inboxOf(d)).split, 'news', 'then the longer domain (a subdomain) wins');
  d.rules = d.rules.filter((r) => r.id !== 'd1');
  same(classifier(d, { me: '', tz: 'UTC' }).message(m, inboxOf(d)).split, 's1', 'a domain covers its subdomains');
  d.rules = d.rules.filter((r) => r.id !== 'd2');
  same(classifier(d, { me: '', tz: 'UTC' }).message(m, inboxOf(d)).split, 'receipts', 'a rule is a query: subject:hi places it');
  d.rules.push({ id: 'q2', match: { query: 'from:ana' }, action: { split: 'news' } });
  same(classifier(d, { me: '', tz: 'UTC' }).message(m, inboxOf(d)).split, 'news', 'between two queries, the later one');
  d.rules.push({ id: 'q3', match: { query: 'from:ana' }, action: { split: 'gone' } });
  same(classifier(d, { me: '', tz: 'UTC' }).message(m, inboxOf(d)).split, 'news', 'a rule naming a split that is not in the file is ignored for the split');
  d.labels.push({ id: 'l1', name: 'Shop' });
  d.rules.push({ id: 'lab', match: { from: '@shop.example' }, action: { label: 'l1', folder: 'f-archive' } }, { id: 'lab2', match: { query: 'hi' }, action: { label: 'nope', folder: 'nope' } });
  const v = classifier(d, { me: '', tz: 'UTC' }).message(m, inboxOf(d));
  same([v.labels, v.folder], [['l1'], 'f-archive'], 'label and folder actions name only what the file has');
}

H('new-sender screening');
{
  const SINCE = 1000;
  const known = msg({ id: 'k1', from: 'ben@example.com', added: 10 });
  const knownLater = msg({ id: 'k2', from: 'ben@example.com', added: 2000, mid: 'k2@x' });
  const stranger = msg({ id: 's1', from: 'zed@stranger.example', name: 'Zed', added: 2000 });
  const wrote = msg({ id: 'w1', from: 'mei@example.org', added: 2000 });
  const toMei = msg({ id: 'o1', from: 'you@example.com', to: 'mei@example.org', mid: 'o1@x' });
  const replied = msg({ id: 'r1', from: 'kai@new.example', added: 2000, mid: 'r1@x' });
  const myReply = msg({ id: 'r2', from: 'you@example.com', to: 'kai@new.example', mid: 'r2@x', refs: ['r1@x'] });
  const outDom = msg({ id: 'd1', from: 'deals@spam.example', added: 2000 });
  const off = doc([known, knownLater, stranger, wrote, replied, outDom], {}, [toMei, myReply]);
  const vOff = verdicts(off);
  ok(Object.values(vOff).every((v) => v.screen === null), 'off (the default): nobody waits');
  const on = doc([known, knownLater, stranger, wrote, replied, outDom], { screening: { on: true, since: SINCE } }, [toMei, myReply]);
  const v = verdicts(on);
  same([v.s1.screen, v.d1.screen], ['waiting', 'waiting'], 'on: a first-time sender waits');
  same(v.k2.screen, null, 'a sender already in the file before it was turned on does not');
  same(v.w1.screen, null, 'nor someone I wrote to');
  same(v.r1.screen, null, 'nor a conversation I am in');
  on.rules.push({ id: 'x', match: { from: '@spam.example' }, action: { screen: 'out' } });
  same(verdicts(on).d1.screen, 'out', 'a domain screened out');
  on.rules.push({ id: 'y', match: { from: 'deals@spam.example' }, action: { screen: 'in' } });
  same(verdicts(on).d1.screen, null, 'an address let in beats its domain screened out');
  off.rules.push({ id: 'x', match: { from: '@spam.example' }, action: { screen: 'out' } });
  same(verdicts(off).d1.screen, 'out', 'a No stays a No with screening off');
  same(classifier(on, { me: '', tz: 'UTC' }).screenOf('Deals@Spam.example'), 'in', 'screenOf reads an address case-blind');
  // a From that is not a plain address: no decision can name it, so it is not held
  const odd = doc([msg({ id: 'q1', from: '@gmail.example', added: 2000 }), msg({ id: 'q2', from: 'foo', added: 2000, mid: 'q2@x' })], { screening: { on: true, since: SINCE } });
  const vo = verdicts(odd);
  same([vo.q1.sender, vo.q1.screen, vo.q2.sender, vo.q2.screen], ['', null, '', null], 'a sender of "@gmail.example" or "foo" has no sender to sort by and is not held');
  const before = JSON.stringify(odd.rules);
  same([setSenderAction(odd, '@gmail.example', { screen: 'out' }, () => 'r-z'), JSON.stringify(odd.rules)], [null, before],
    'and a decision for "@gmail.example" is refused, not made a rule for the whole domain');
}

H('decisions are rules, one undo step each');
{
  const stranger = msg({ id: 's1', from: 'zed@stranger.example', added: 2000 });
  const store = new Store(doc([stranger], { screening: { on: true, since: 1000 } }));
  let n = 0;
  const mk = () => `r-${++n}`;
  store.commit((d) => { setSenderAction(d, 'Zed@Stranger.example', { screen: 'in' }, mk); }, 'Let in');
  same(store.doc.rules, [{ id: 'r-1', match: { from: 'zed@stranger.example' }, action: { screen: 'in' } }], 'Yes writes one rule for the address');
  store.commit((d) => { setSenderAction(d, 'zed@stranger.example', { split: 'news' }, mk); }, 'Move');
  same(store.doc.rules, [{ id: 'r-1', match: { from: 'zed@stranger.example' }, action: { screen: 'in', split: 'news' } }], 'moving the sender updates that rule, not a second one');
  ok(senderRule(store.doc.rules, 'ZED@stranger.example')?.id === 'r-1', 'found again case-blind');
  store.undo();
  same(store.doc.rules[0].action, { screen: 'in' }, 'undo takes back the move');
  store.undo();
  same(store.doc.rules, [], 'and the Yes');
  same(verdicts(store.doc)['s1'].screen, 'waiting', 'so the sender waits again');
  const d = doc([], { splits: [{ id: 's1', name: 'A' }], rules: [
    { id: 'a', match: { query: 'x' }, action: { split: 's1' } },
    { id: 'b', match: { from: 'a@b.example' }, action: { split: 's1', screen: 'in' } },
    { id: 'c', match: { from: 'c@b.example' }, action: { split: 'news' } },
  ] });
  deleteSplit(d, 's1');
  same([d.splits, d.rules.map((r) => [r.id, r.action])], [[], [['b', { screen: 'in' }], ['c', { split: 'news' }]]],
    'deleting a split removes it, the rules that only pointed there, and the pointer from the others');
}

H('the classifier rev: what a kept verdict depends on outside its conversation');
{
  const cx = { me: 'you@example.com', tz: 'UTC' };
  const d = doc([msg({ id: 'a', from: 'ana@example.org' })], { screening: { on: true, since: 1 } });
  const r0 = classifier(d, cx).rev;
  ok(classifier(d, cx).rev === r0, 'the same file gives the same rev');
  d.rules.push({ id: 'r1', match: { from: 'ana@example.org' }, action: { split: 'news' } });
  const r1 = classifier(d, cx).rev;
  ok(r1 !== r0, 'a new rule changes it');
  d.folders.find((f) => f.role === 'sent')!.messages.push(msg({ id: 's1', from: 'you@example.com', to: 'zed@x.example' }));
  ok(classifier(d, cx).rev !== r1, 'with screening on, writing to someone changes it (they are no longer first-time anywhere)');
  ok(classifier(d, { ...cx, tz: 'Europe/Paris' }).rev !== classifier(d, cx).rev && classifier(d, { ...cx, me: 'me@x.example' }).rev !== classifier(d, cx).rev,
    'so do the zone and my address');
  d.labels.push({ id: 'l1', name: 'Work' });
  const r2 = classifier(d, cx).rev;
  d.labels[0].name = 'Play';
  ok(classifier(d, cx).rev !== r2, 'and renaming a label (a query rule can name it)');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
