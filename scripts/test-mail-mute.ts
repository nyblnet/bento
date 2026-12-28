#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail mute, block and report spam rig.  node scripts/test-mail-mute.ts
//
// mail/src/mute.ts decides where a stranger's mail is filed, so its matching
// is held here, on real sources built by buildMessage and summarized by
// summarize:
//
//   1. A MUTE IS A CONVERSATION: matched by reference chain only (References,
//      or In-Reply-To alone, to any message already in it), never by subject;
//      Trash and Spam never join one.
//   2. A BLOCK IS AN ADDRESS: exact, without regard to case, on From. Never
//      the display name, even one that looks like the blocked address.
//   3. The document: `mutes` and `blocks` are read with repair (absent is
//      empty and no repair), unknown fields ride along, and each change is one
//      Store commit that one undo takes back.

import assert from 'node:assert';
import { buildMessage, summarize } from '../mail/src/mime.ts';
import { emptyDoc, parseDoc, type MailDoc, type StoredMessage } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import { Store } from '../mail/src/store.ts';
import {
  threadKey, threadMuted, muteKeys, route, fileNew, mute, unmute, block, unblock, reportSpam, notSpam, senderOf, mutedIds,
} from '../mail/src/mute.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);
const HOUR = 3600_000;
interface Spec { id: string; from?: string; name?: string; subject?: string; at?: number; mid?: string; irt?: string; refs?: string[] }
function msg(s: Spec): StoredMessage {
  const raw = buildMessage({
    from: { name: s.name ?? '', addr: s.from ?? 'ana@example.org' },
    to: [{ name: '', addr: 'you@example.com' }],
    subject: s.subject ?? 'Plans', text: 'Body.\n', date: s.at ?? T0,
    messageId: s.mid ?? `${s.id}@example.com`, inReplyTo: s.irt, references: s.refs,
  });
  return { id: s.id, raw, sum: summarize(raw), flags: {}, labels: [], added: T0 };
}
function docWith(inbox: StoredMessage[], more: Partial<Record<'archive' | 'sent' | 'trash', StoredMessage[]>> = {}): MailDoc {
  const d = emptyDoc();
  const f = (role: string) => d.folders.find((x) => x.role === role)!;
  f('inbox').messages.push(...inbox);
  for (const [role, list] of Object.entries(more)) f(role).messages.push(...list!);
  return d;
}
const where = (d: MailDoc, id: string): string => d.folders.find((f) => f.messages.some((m) => m.id === id))?.role ?? '';

// ───────────────────────────────────────────────────────────── the key

H('a conversation is keyed by its root Message-ID');
{
  const a = msg({ id: 'a', mid: 'root@x', at: T0 });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'root@x', refs: ['root@x'], at: T0 + HOUR });
  const c = msg({ id: 'c', mid: 'c@x', irt: 'b@x', refs: ['root@x', 'b@x'], at: T0 + 2 * HOUR });
  const th = buildThreads(docWith([a, b, c]).folders).threads[0];
  eq(threadKey(th), 'root@x', 'the root of a three-message chain');
  // the root message is not in the file: the first reference still names it
  const th2 = buildThreads(docWith([b, c]).folders).threads[0];
  eq(threadKey(th2), 'root@x', 'and when the root itself is missing, the first reference');
  eq(threadKey({ items: [] }), '', 'no message, no key');
}

// ───────────────────────────────────────────────────────────── muting

H('new mail joins a muted conversation by reference chain only');
{
  const a = msg({ id: 'a', mid: 'root@x', at: T0 });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'root@x', refs: ['root@x'], at: T0 + HOUR });
  const d = docWith([a, b]);
  const th = buildThreads(d.folders).threads[0];
  const moved = mute(d, threadKey(th), new Set(th.items.map((it) => it.msg.id)), 'Plans', 1);
  eq(moved, 2, 'mute archives the conversation');
  eq([where(d, 'a'), where(d, 'b')], ['archive', 'archive'], 'both messages are in Archive');
  eq(d.mutes.map((m) => m.key), ['root@x'], 'and the root key is stored');
  ok(threadMuted(buildThreads(d.folders).threads[0], muteKeys(d)), 'the conversation reads as muted');

  const viaRefs = msg({ id: 'r1', mid: 'r1@x', irt: 'b@x', refs: ['root@x', 'b@x'], at: T0 + 2 * HOUR });
  const viaIrtOnly = msg({ id: 'r2', mid: 'r2@x', irt: 'b@x', at: T0 + 3 * HOUR });
  const sameSubject = msg({ id: 'r3', mid: 'r3@x', subject: 'Plans', at: T0 + 4 * HOUR });
  const replyToNew = msg({ id: 'r4', mid: 'r4@x', irt: 'r2@x', at: T0 + 5 * HOUR });
  const r = route(d, [replyToNew, sameSubject, viaIrtOnly, viaRefs]);
  eq(r.to.get('r1'), 'archive', 'a reply whose References name the root is muted');
  eq(r.to.get('r2'), 'archive', 'a reply with only In-Reply-To to a message in the conversation is muted');
  eq(r.to.get('r3'), 'inbox', 'a message with the same subject and no reference is not');
  eq(r.to.get('r4'), 'archive', 'a reply to a muted reply in the same import is muted too');
  eq([r.muted, r.blocked], [3, 0], 'and the counts say so');

  fileNew(d, [viaRefs, sameSubject]);
  eq([where(d, 'r1'), where(d, 'r3')], ['archive', 'inbox'], 'fileNew files them where route says');

  unmute(d, ['root@x']);
  eq(d.mutes, [], 'unmute drops the key');
  eq(route(d, [viaIrtOnly]).to.get('r2'), 'inbox', 'and the next reply reaches the inbox');
}

H('Trash and Spam never join a muted conversation');
{
  const a = msg({ id: 'a', mid: 'root@x' });
  const junk = msg({ id: 'j', mid: 'j@x', refs: ['root@x'], at: T0 + HOUR });
  const d = docWith([a], { trash: [junk] });
  d.mutes.push({ key: 'zzz@x' });
  // a mute keyed on something only the trashed message carries does not reach the live one
  d.mutes = [{ key: 'j@x' }];
  ok(!threadMuted(buildThreads(d.folders).threads.find((t) => t.id === 'a')!, muteKeys(d)), 'a key only Trash carries mutes nothing live');
  ok(!mutedIds(d.folders, new Set(['root@x'])).has('j@x'), 'and Trash mail adds no ids to a muted conversation');
}

// ───────────────────────────────────────────────────────────── blocking

H('a block is an exact address, without regard to case, never a display name');
{
  const spamA = msg({ id: 's1', from: 'Promo@Shop.example', at: T0 });
  const spamB = msg({ id: 's2', from: 'promo@shop.example', at: T0 + HOUR });
  const kept = msg({ id: 'k', from: 'promo@shop.example', at: T0 });
  const lookalikeName = msg({ id: 'n', from: 'friend@example.org', name: 'promo@shop.example', at: T0 + 2 * HOUR });
  const nearby = msg({ id: 'x', from: 'promo@shop.example.net', at: T0 + 3 * HOUR });
  const d = docWith([spamA, lookalikeName, nearby], { archive: [spamB], sent: [kept] });
  const moved = block(d, '  PROMO@shop.example ', 7);
  eq(d.blocks, [{ address: 'promo@shop.example', at: 7 }], 'the address is stored trimmed and lower case');
  eq(moved, 2, 'existing mail from it moves to Spam, from Inbox and Archive');
  eq([where(d, 's1'), where(d, 's2')], ['spam', 'spam'], 'both are in a Spam folder, made for them');
  eq(where(d, 'k'), 'sent', 'Sent is left alone');
  eq(where(d, 'n'), 'inbox', 'a display name that reads like the address is not matched');
  eq(where(d, 'x'), 'inbox', 'nor is a longer address that starts with it');
  block(d, 'promo@SHOP.example', 8);
  eq(d.blocks.length, 1, 'blocking it again adds no second entry');

  const fresh = msg({ id: 'f', from: 'PROMO@shop.EXAMPLE', mid: 'f@x', at: T0 + 9 * HOUR });
  const r = route(d, [fresh, msg({ id: 'g', from: 'friend@example.org', name: 'PROMO@shop.example', at: T0 })]);
  eq([r.to.get('f'), r.to.get('g'), r.blocked], ['spam', 'inbox', 1], 'new mail from it is filed in Spam, the look-alike name is not');

  // a block wins over a mute
  d.mutes.push({ key: 'f@x' });
  eq(route(d, [fresh]).to.get('f'), 'spam', 'a blocked sender in a muted conversation still goes to Spam');

  unblock(d, 'Promo@Shop.Example');
  eq(d.blocks, [], 'unblock matches without regard to case');
  eq(where(d, 's1'), 'spam', 'and leaves what is in Spam where it is');
}

H('report spam, not spam');
{
  const a = msg({ id: 'a', from: 'odd@example.net', mid: 'a@x' });
  const mine = msg({ id: 'm', from: 'you@example.com', mid: 'm@x', refs: ['a@x'], at: T0 + HOUR });
  const d = docWith([a], { sent: [mine] });
  const th = buildThreads(d.folders).threads[0];
  eq(senderOf(th, 'you@example.com'), 'odd@example.net', 'the sender to block is the newest one who is not me');
  eq(reportSpam(d, new Set(['a', 'm'])), 1, 'report spam moves the conversation to Spam, never Sent');
  eq([where(d, 'a'), where(d, 'm')], ['spam', 'sent'], '');
  block(d, 'odd@example.net', 1);
  const freed = notSpam(d, new Set(['a']));
  eq(where(d, 'a'), 'inbox', 'Not spam moves it back to the inbox');
  eq([freed, d.blocks], [['odd@example.net'], []], 'and unblocks its sender');
}

// ───────────────────────────────────────────────────────────── the document

H('the format: read with repair, unknown fields kept, absent is empty');
{
  const base = emptyDoc();
  const old = JSON.parse(JSON.stringify(base));
  delete old.mutes; delete old.blocks;
  const r0 = parseDoc(JSON.stringify(old));
  ok(r0.ok && Array.isArray(r0.doc.mutes) && r0.doc.mutes.length === 0 && r0.doc.blocks.length === 0, 'a file from before mutes reads both lists as empty');
  ok(r0.ok && !r0.repaired.some((s) => /mutes|blocks/.test(s)), 'and that is not a repair');
  const odd = { ...base,
    mutes: [{ key: 'k@x', subject: 'S', at: 5, future: { a: 1 } }, { key: 'k@x' }, { key: '' }, 'nope', { key: 'j@x', at: 'soon' }],
    blocks: [{ address: 'A@B.example', future: true }, { address: 'a@b.example' }, { address: 'no-at' }, {}] };
  const r = parseDoc(JSON.stringify(odd));
  ok(r.ok, 'it parses');
  if (r.ok) {
    eq(r.doc.mutes, [{ key: 'k@x', subject: 'S', at: 5, future: { a: 1 } }, { key: 'j@x' }], 'mutes: duplicates, empty keys and non-objects dropped; a bad at dropped; unknown fields kept');
    eq(r.doc.blocks, [{ address: 'a@b.example', future: true }], 'blocks: lower-cased, duplicates and non-addresses dropped, unknown fields kept');
    eq(r.repaired.filter((s) => /^(mutes|blocks)\[/.test(s)).length, 8, `every repair reported (${r.repaired.filter((s) => /^(mutes|blocks)\[/.test(s)).join('; ')})`);
    const again = parseDoc(JSON.stringify(r.doc));
    ok(again.ok && again.repaired.length === 0, 'the repaired document reads back with no repair');
  }
  const bad = parseDoc(JSON.stringify({ ...base, mutes: 'x', blocks: 3 }));
  ok(bad.ok && bad.doc.mutes.length === 0 && bad.repaired.includes('mutes was not a list: read as empty') && bad.repaired.includes('blocks was not a list: read as empty'), 'a list that is not a list is empty, reported');
}

H('each change is one commit; one undo takes it back');
{
  const a = msg({ id: 'a', from: 'x@example.net', mid: 'root@x' });
  const store = new Store(docWith([a]));
  store.commit((doc) => { mute(doc, 'root@x', new Set(['a']), 'Plans', 1); }, 'Mute');
  eq([where(store.doc, 'a'), store.doc.mutes.length], ['archive', 1], 'muted');
  store.undo();
  eq([where(store.doc, 'a'), store.doc.mutes.length], ['inbox', 0], 'undo: back in the inbox, no mute');
  store.commit((doc) => { block(doc, 'x@example.net', 1); }, 'Block');
  eq([where(store.doc, 'a'), store.doc.blocks.length], ['spam', 1], 'blocked');
  store.undo();
  eq([where(store.doc, 'a'), store.doc.blocks.length], ['inbox', 0], 'undo: back in the inbox, not blocked');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
