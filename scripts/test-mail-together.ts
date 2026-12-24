#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: features that meet in the document.  node scripts/test-mail-together.ts
//
// Each feature has a rig of its own. These rows are for what one must know of
// another: a mute and a merge made by hand, a handover and the owner's snooze,
// a handover and a server's mail, and a recovery copy and a server's mail.

import { buildMessage, summarize } from '../mail/src/mime.ts';
import { emptyDoc, parseDoc, forFile, type MailDoc, type StoredMessage } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import { joinsOf, merge } from '../mail/src/annotations.ts';
import { mute, muteKeys, threadKey, threadMuted, route } from '../mail/src/mute.ts';
import { handover } from '../mail/src/handover.ts';
import { project, withoutRemote, isRemoteMessage } from '../mail/src/remote.ts';
import { inboxRows } from '../mail/src/snooze.ts';
import { gateRecovery } from '../mail/src/recoverygate.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);
const HOUR = 3600_000;
const raw = (id: string, subject: string, irt?: string) => buildMessage({
  from: { name: '', addr: 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }], subject, text: `${subject}\n`,
  date: T0, messageId: `${id}@x`, inReplyTo: irt && `${irt}@x`,
});
const msg = (id: string, subject: string, irt?: string): StoredMessage => {
  const r = raw(id, subject, irt);
  return { id, raw: r, sum: summarize(r), flags: { seen: true }, labels: [], added: T0 };
};
const inboxOf = (d: MailDoc) => d.folders.find((f) => f.role === 'inbox')!;
const threads = (d: MailDoc) => buildThreads(d.folders, joinsOf(d)).threads;

console.log('\n=== a mute on conversations merged by hand is a mute of all of it ===');
{
  const d = emptyDoc();
  inboxOf(d).messages.push(msg('a', 'Alpha'), msg('b', 'Beta'));
  const [x, y] = threads(d);
  merge(d, x, y);
  const [th] = threads(d);
  ok(threads(d).length === 1 && th.items.length === 2, 'Alpha and Beta are one conversation');
  mute(d, threadKey(th), new Set(['a', 'b']), 'Alpha', T0);
  for (const half of ['a', 'b']) {
    const m = msg(`r${half}`, `Re: ${half}`, half);
    ok(route(d, [m]).to.get(m.id) === 'archive', `a reply to ${half} stays out of the inbox`);
  }
  ok(threadMuted(threads(d)[0], muteKeys(d)), 'and the conversation reads as muted');
  ok(route(d, [msg('n', 'Alpha')]).to.get('n') === 'inbox', 'control: new mail that only shares the subject does not');
}

console.log('\n=== a handover leaves the owner\'s plans behind ===');
{
  const d = emptyDoc();
  const m = msg('s', 'Snoozed') as StoredMessage & Record<string, unknown>;
  Object.assign(m, { snooze: { wall: '2099-01-01T09:00', tz: 'UTC', set: T0 }, remind: { wall: '2099-01-01T09:00', tz: 'UTC', set: T0 }, later: { set: T0 }, back: { why: 'snooze', at: T0 }, future: 'kept' });
  inboxOf(d).messages.push(m);
  const res = handover(d, [threads(d)[0].id], { docId: 'new', title: 'T', now: '2026-12-22T00:00:00Z', calendars: false, rules: false, templates: false, signatures: false });
  const c = inboxOf(res.doc).messages[0] as StoredMessage & Record<string, unknown>;
  ok(!['snooze', 'remind', 'later', 'back'].some((k) => k in c), `no snooze, reminder, Reply later or return mark in the copy (${Object.keys(c)})`);
  ok(c.future === 'kept' && c.raw === m.raw, 'an unknown field and the source still ride along');
  const all = threads(res.doc);
  ok(inboxRows(all, all, T0 + HOUR).length === 1, 'the new file opens with the conversation in its inbox');
  ok('snooze' in m, 'the source keeps its own');
}

console.log('\n=== a handover holds a server\'s mail; a save of the mailbox does not ===');
{
  const d = emptyDoc();
  inboxOf(d).messages.push(msg('h1', 'Mine'));   // takes the first id the copy would choose
  const r = raw('srv', 'From the server');
  const mail = (id: string, box: string) => ({ id, mailboxIds: [box], flags: { seen: true }, sum: summarize(r), raw: r, receivedAt: T0 });
  project(d, [{ accountId: 'acc', boxes: [
    { id: 'B1', name: 'Inbox', role: 'inbox', parentId: null, sort: 0 }, { id: 'B2', name: 'Case', role: '', parentId: null, sort: 1 },
  ], mail: [mail('E1', 'B1'), mail('E2', 'B2')] }] as never);
  const th = threads(d).filter((t) => t.items.some((it) => isRemoteMessage(it.msg.id)));
  const res = handover(d, th.map((t) => t.id), { docId: 'new', title: 'T', now: '2026-12-22T00:00:00Z', calendars: false, rules: false, templates: false, signatures: false });
  const file = withoutRemote(res.doc);           // what outgoing() leaves out of every file written
  const kept = file.folders.flatMap((f) => f.messages);
  const text = JSON.stringify(forFile(file));
  ok(res.messages === 2 && kept.length === 2 && kept.every((m) => m.raw === r), `the two messages it counts are in the file, byte for byte (${kept.length} of ${res.messages})`);
  ok(new Set(kept.map((m) => m.id)).size === 2 && kept.every((m) => !m.id.startsWith('r:') && !('acct' in m)) && !text.includes('"acct"'), 'under ids of their own, naming no account');
  ok(file.folders.some((f) => f.name === 'Case' && !f.id.startsWith('rf:') && f.messages.length === 1), 'in the folder the server had one in');
  const back = parseDoc(text);
  ok(back.ok && back.repaired.length === 0, 'and the file opens with nothing to repair');
  const saved = withoutRemote(d).folders.flatMap((f) => f.messages.map((m) => m.id));
  ok(saved.join() === 'h1', `control: a save of the mailbox itself holds only its own (${saved})`);

  console.log('\n=== a recovery copy equal to the file is not offered because a server\'s mail is in view ===');
  const copy = JSON.stringify(forFile(withoutRemote(d)));
  const g = gateRecovery(copy, d);
  ok(!g.ok && g.why === 'same', `the same mailbox, with synced mail shown: nothing to restore (${g.ok ? 'offered' : g.why})`);
  const edited = JSON.parse(copy); edited.title = 'Edited';
  ok(gateRecovery(JSON.stringify(edited), d).ok, 'control: one that differs is offered');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
