#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail JMAP rig.  node scripts/test-mail-jmap.ts
//
// mail/src/jmap.ts talks to a mail server somebody else runs, holding a token
// that opens the whole mailbox. This rig runs it against a mock server on
// 127.0.0.1 (scripts/lib/jmap-mock.mjs); no real account, host or credential
// is involved. Four things are pinned:
//
//   1. WHERE THE TOKEN GOES. Only the Authorization header, only to the
//      session's own origin (or a host the caller allowed), never after a
//      redirect to another origin, never into a URL or an error.
//   2. THE PROTOCOL. Request shapes, back-references, batching, incremental
//      sync across pages, flags, moves, sending, bytes of a source.
//   3. A HOSTILE SERVER GETS A JmapError. Never another exception type, and
//      nothing reaches Object.prototype.
//   4. IT STOPS. Abort works, sizes are capped, the rig exits by itself.

import assert from 'node:assert';
import { startJmapMock } from './lib/jmap-mock.mjs';
import { openSession, JmapClient, JmapError, type JmapOptions, type JmapSession } from '../mail/src/jmap.ts';
import { summarize } from '../mail/src/mime.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const rigStart = Date.now();
let sectionStart = rigStart, sectionName = '';
const closeSection = () => {
  if (sectionName) { const ms = Date.now() - sectionStart; ok(ms < 2000, `[${sectionName}] took ${ms} ms (under 2 s)`); }
};
const H = (s: string) => { closeSection(); sectionName = s; sectionStart = Date.now(); console.log(`\n=== ${s} ===`); };

/** The error a promise rejects with, or null when it resolves. */
const caught = async (p: Promise<unknown> | (() => Promise<unknown>)): Promise<unknown> => {
  try { await (typeof p === 'function' ? p() : p); return null; } catch (e) { return e ?? 'threw nothing'; }
};
const isErr = (e: unknown, kind: string, type?: string): boolean =>
  e instanceof JmapError && e.kind === kind && (type === undefined || e.type === type);
const describe = (e: unknown): string => (e instanceof JmapError ? `${e.kind}/${e.type ?? '-'}` : e === null ? 'no error' : `NOT A JmapError: ${String(e)}`);
const rejects = async (p: Promise<unknown> | (() => Promise<unknown>), kind: string, type: string | undefined, m: string) => {
  const e = await caught(p);
  ok(isErr(e, kind, type), isErr(e, kind, type) ? m : `${m}\n        got  ${describe(e)}\n        want ${kind}/${type ?? '*'}`);
  return e as JmapError;
};

const crlf = (s: string) => s.replace(/\n/g, '\r\n');
const bin = (s: string) => Buffer.from(s, 'utf8').toString('latin1');

// ───────────────────────────────────────────────────────────── the messages

const RAW_PLAIN = bin(crlf(
`From: =?UTF-8?B?QWxpY2UgTcO8bGxlcg==?= <Alice@Example.COM>
To: Bob <bob@example.org>, carol@example.net
Subject: =?UTF-8?Q?Caf=C3=A9_plans?=
Date: Mon, 30 Nov 2026 10:00:00 +0200
Message-ID: <plain-1@example.com>
In-Reply-To: <root@example.com>
References: <root@example.com> <mid@example.com>
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

Shall we meet at the usual place on Friday?
`));

const RAW_ATTACH = bin(crlf(
`From: dave@example.org
To: me@mock.test
Subject: Report attached
Date: Mon, 30 Nov 2026 11:30:00 +0000
Message-ID: <attach-1@example.org>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="mix"

--mix
Content-Type: text/plain; charset=utf-8

The quarterly report is attached.
--mix
Content-Type: application/pdf; name="report.pdf"
Content-Disposition: attachment; filename="report.pdf"
Content-Transfer-Encoding: base64

JVBERi0xLjQK
--mix--
`));

const RAW_INVITE = bin(crlf(
`From: Erin <erin@example.org>
To: me@mock.test
Subject: Invitation: planning
Date: Mon, 30 Nov 2026 12:00:00 +0000
Message-ID: <invite-1@example.org>
MIME-Version: 1.0
Content-Type: multipart/alternative; boundary="alt"

--alt
Content-Type: text/plain; charset=utf-8

You are invited to planning.
--alt
Content-Type: text/calendar; method=REQUEST; charset=utf-8

BEGIN:VCALENDAR
VERSION:2.0
END:VCALENDAR
--alt--
`));

let allBytes = '';
for (let i = 0; i < 256; i++) allBytes += String.fromCharCode(i);
const RAW_8BIT = crlf(
`From: frank@example.org
To: me@mock.test
Subject: every byte
Date: Mon, 30 Nov 2026 13:00:00 +0000
Message-ID: <bytes-1@example.org>
Content-Type: application/octet-stream

`) + allBytes + '\xff\xfe\x00\x80tail';

const outgoing = (n: number) => crlf(
`From: Mock User <me@mock.test>
To: bob@example.org
Cc: carol@example.net
Subject: outgoing ${n}
Date: Mon, 30 Nov 2026 14:00:00 +0000
Message-ID: <out-${n}@mock.test>

Sent from the rig.
`);
const filler = (n: number) => crlf(
`From: list@example.org
To: me@mock.test
Subject: filler ${n}
Date: Mon, 30 Nov 2026 09:00:00 +0000
Message-ID: <filler-${n}@example.org>

Filler ${n}.
`);

// ─────────────────────────────────────────────────────────────── the servers

const mock = await startJmapMock({ maxObjectsInGet: 5, maxObjectsInSet: 4 });
const other = await startJmapMock();                 // another origin; nothing may ever reach it
const later = await startJmapMock({ futureRelease: 3600 });

let fetchCalls = 0;
const countingFetch: typeof fetch = (input, init) => { fetchCalls++; return fetch(input, init); };
const opts = (more: Partial<JmapOptions> = {}): JmapOptions => ({ sessionUrl: mock.sessionUrl, token: mock.token, fetch: countingFetch, ...more });
const apiCalls = () => mock.requests.filter((r: { kind: string }) => r.kind === 'api');
const lastApi = () => JSON.parse(apiCalls().at(-1).body) as { using: string[]; methodCalls: Array<[string, Record<string, unknown>, string]> };

const inbox = mock.store.mailboxId('inbox');
const drafts = mock.store.mailboxId('drafts');
const sent = mock.store.mailboxId('sent');
const archive = mock.store.mailboxId('archive');
const trash = mock.store.mailboxId('trash');

try {
  // ─────────────────────────────────────────────────────────────── session

  H('session');
  const session = await openSession(opts());
  const client = new JmapClient(session, opts());
  {
    eq([session.apiUrl, session.uploadUrl], [`${mock.url}/jmap/api/`, `${mock.url}/jmap/upload/{accountId}/`], 'apiUrl and uploadUrl as the server wrote them');
    ok(session.downloadUrl.includes('{blobId}') && session.downloadUrl.startsWith(mock.url), 'downloadUrl keeps its template');
    eq([session.accountId, session.username], [mock.accountId, 'me@mock.test'], 'the primary mail account and the username');
    eq([session.maxObjectsInGet, session.maxObjectsInSet, session.maxCallsInRequest], [5, 4, 16], 'the limits a batch must respect');
    eq([session.canSubmit, session.delayedSendMax], [true, 0], 'submission offered, delayed send not');
    ok('urn:ietf:params:jmap:mail' in session.capabilities, 'capabilities carried');
    const s2 = await openSession(opts({ sessionUrl: mock.wellKnownUrl }));
    eq(s2.accountId, mock.accountId, 'a same-origin redirect of the session request (/.well-known/jmap) is followed');
  }

  H('session refusals');
  {
    const withSession = (change: (s: Record<string, any>) => void, o: Partial<JmapOptions> = {}) => {
      mock.fail({ on: 'session', transform: (s: Record<string, any>) => { change(s); return s; } });
      return openSession(opts(o));
    };
    await rejects(withSession((s) => { s.apiUrl = 'http://mail.example.com/jmap/api/'; }), 'protocol', 'insecureUrl', 'an http apiUrl on a foreign host is refused');
    const e1 = await rejects(withSession((s) => { s.apiUrl = 'https://mail.example.com/jmap/api/'; }), 'protocol', 'endpointHost', 'an https apiUrl on another host is refused');
    eq(e1.detail, 'mail.example.com', 'the refusal names the host, so a caller can ask');
    await rejects(withSession((s) => { s.uploadUrl = `${other.url}/jmap/upload/{accountId}/`; }), 'protocol', 'endpointHost', 'another port on this machine is another origin: refused');
    await rejects(withSession((s) => { s.downloadUrl = 'https://files.example.net/{accountId}/{blobId}/{name}?type={type}'; }), 'protocol', 'endpointHost', 'a downloadUrl on another host is refused by default');
    const allowed = await withSession((s) => { s.downloadUrl = 'https://files.example.net/{accountId}/{blobId}/{name}?type={type}'; }, { allowHosts: ['files.example.net'] });
    ok(allowed.downloadUrl.startsWith('https://files.example.net/'), 'the same downloadUrl is accepted once the caller allows that host');
    await rejects(withSession((s) => { s.downloadUrl = 'http://files.example.net/{blobId}'; }, { allowHosts: ['files.example.net'] }), 'protocol', 'insecureUrl', 'an allowed host is still refused over http');
    await rejects(withSession((s) => { s.downloadUrl = 'https://files.example.net:8443/{blobId}'; }, { allowHosts: ['files.example.net'] }), 'protocol', 'endpointHost', 'an allowed host is refused on another port');
    await rejects(withSession((s) => { s.apiUrl = s.apiUrl.replace('http://', 'http://user:pw@'); }), 'protocol', 'endpointUrl', 'a URL with user:password is refused');
    await rejects(withSession((s) => { s.apiUrl = 'javascript:alert(1)'; }), 'protocol', undefined, 'a non-http scheme is refused');
    await rejects(withSession((s) => { s.downloadUrl = `${mock.url}/jmap/download/fixed`; }), 'protocol', 'badSession', 'a downloadUrl with no {blobId} is refused');
    const rel = await withSession((s) => { s.apiUrl = '/jmap/api/'; });
    eq(rel.apiUrl, `${mock.url}/jmap/api/`, 'a path-only apiUrl is anchored to the session origin');
    await rejects(withSession((s) => { s.apiUrl = '//mail.example.com/jmap/api/'; }), 'protocol', undefined, 'a scheme-relative apiUrl is not a path');
    await rejects(withSession((s) => { delete s.capabilities['urn:ietf:params:jmap:mail']; }), 'protocol', 'noMail', 'no mail capability');
    await rejects(withSession((s) => { s.primaryAccounts = {}; }), 'protocol', 'noMail', 'no primary mail account');
    await rejects(withSession((s) => { s.accounts = {}; }), 'protocol', 'badSession', 'the primary account is not among the accounts');
    await rejects(withSession((s) => { s.capabilities['urn:ietf:params:jmap:core'].maxObjectsInGet = 'many'; }), 'protocol', 'badSession', 'a limit that is not a number');
    await rejects(withSession((s) => { s.capabilities['urn:ietf:params:jmap:core'].maxCallsInRequest = 1; }), 'protocol', 'badSession', 'too few calls per request to sync');
    const ro = await withSession((s) => { s.accounts[mock.accountId].isReadOnly = true; });
    eq(ro.canSubmit, false, 'a read-only account cannot submit');

    const before = fetchCalls;
    await rejects(openSession(opts({ sessionUrl: 'http://mail.example.com/jmap/session' })), 'protocol', 'insecureUrl', 'an http session URL on a real host is refused');
    await rejects(openSession(opts({ sessionUrl: 'https://user:pw@mail.example.com/jmap/session' })), 'protocol', 'badSessionUrl', 'a session URL with user:password is refused');
    await rejects(openSession(opts({ sessionUrl: 'not a url' })), 'protocol', 'badSessionUrl', 'a session URL that is not a URL');
    await rejects(openSession(opts({ token: 'two\r\nlines' })), 'auth', 'badToken', 'a token with a line break never becomes a header');
    eq(fetchCalls, before, 'none of those four made a request');
    ok(await caught(async () => new JmapClient({ ...session, apiUrl: 'https://mail.example.com/api' }, opts())) instanceof JmapError, 'a stored session with a foreign apiUrl is refused by the client too');
  }

  H('redirects');
  {
    const seen = other.requests.length;
    mock.fail({ on: 'session', redirect: other.sessionUrl });
    await rejects(openSession(opts()), 'protocol', 'redirect', 'a session redirect to another origin is refused');
    mock.fail({ on: 'api', redirect: `${other.url}/jmap/api/`, status: 307 });
    await rejects(client.mailboxes(), 'protocol', 'redirect', 'an API redirect to another origin is refused');
    mock.fail({ on: 'api', redirect: '/jmap/api/', status: 307 });
    await rejects(client.mailboxes(), 'protocol', 'redirect', 'an API redirect is refused even to the same origin');
    mock.fail({ on: 'download', redirect: `${other.url}/jmap/download/u1/B1/x` });
    await rejects(client.source('B1'), 'protocol', 'redirect', 'a download redirect is refused');
    eq(other.requests.length, seen, 'the other origin received nothing at all');
    for (let i = 0; i < 5; i++) mock.fail({ on: 'session', redirect: '/.well-known/jmap' });
    await rejects(openSession(opts({ sessionUrl: mock.wellKnownUrl })), 'protocol', 'redirect', 'a redirect loop ends');
    while (await caught(openSession(opts({ sessionUrl: mock.wellKnownUrl }))) !== null) { /* drain the queued redirects */ }
  }

  // ───────────────────────────────────────────────────────────── mailboxes

  H('mailboxes');
  {
    const { state, list } = await client.mailboxes();
    eq(state, mock.store.state('Mailbox'), 'the mailbox state');
    const roles = Object.fromEntries(list.map((m) => [m.id, m.role]));
    eq(roles, { 'mb-inbox': 'inbox', 'mb-drafts': 'drafts', 'mb-sent': 'sent', 'mb-archive': 'archive', 'mb-trash': 'trash', 'mb-junk': 'spam', 'mb-projects': '' },
      'roles in our vocabulary: junk is spam, an unknown role is none');
    const projects = list.find((m) => m.id === 'mb-projects');
    eq([projects?.parentId, projects?.name, projects?.sort], ['mb-archive', 'Projects', 7], 'parent, name and sort order');
    eq(list.find((m) => m.id === inbox)?.parentId, null, 'a top-level mailbox has no parent');
    eq(lastApi().using, ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'], 'a mail call names core and mail, nothing more');
  }

  // ───────────────────────────────────────────────────────── page, messages

  H('page and summary');
  const idPlain = mock.store.addEmail(RAW_PLAIN, { keywords: { $seen: true, $flagged: true } });
  const idAttach = mock.store.addEmail(RAW_ATTACH);
  const idInvite = mock.store.addEmail(RAW_INVITE, { keywords: { $answered: true } });
  const idBytes = mock.store.addEmail(RAW_8BIT);
  {
    const n = mock.requests.length;
    const page = await client.page({ mailboxId: inbox });
    eq(mock.requests.length - n, 1, 'page() is ONE HTTP request');
    const calls = lastApi().methodCalls;
    eq(calls.map((c) => c[0]), ['Email/query', 'Email/get'], 'Email/query then Email/get');
    eq(calls[1][1]['#ids'], { resultOf: calls[0][2], name: 'Email/query', path: '/ids' }, 'joined by a back-reference to the query ids');
    ok(!('ids' in calls[1][1]), 'and no literal ids beside the reference');
    eq(calls[0][1].sort, [{ property: 'receivedAt', isAscending: false }], 'sorted newest first');
    eq(page.list.map((m) => m.id), [idBytes, idInvite, idAttach, idPlain], 'newest first');
    eq([page.total, page.state], [4, mock.store.state('Email')], 'total and the email state');

    const plain = page.list[3], attach = page.list[2], invite = page.list[1];
    const want = summarize(RAW_PLAIN);
    eq([plain.sum.from, plain.sum.fromName], [want.from, want.fromName], 'from and its name match what the source says (encoded word, lowercased address)');
    eq(plain.sum.subject, want.subject, 'subject matches');
    eq(plain.sum.date, want.date, 'date matches, from sentAt with a +02:00 offset');
    eq(plain.sum.date, Date.UTC(2026, 10, 30, 8, 0, 0), 'and it is the right instant');
    eq(plain.sum.msgid, want.msgid, 'message id matches');
    eq(plain.sum.refs, want.refs, 'references then in-reply-to, once each');
    eq(plain.sum.to, want.to, 'recipients match');
    eq(plain.sum.snippet, want.snippet, 'the snippet is the preview');
    eq(plain.flags, { seen: true, star: true }, 'keywords become flags');
    eq(invite.flags, { answered: true }, '$answered');
    eq(plain.mailboxIds, [inbox], 'mailbox ids');
    eq([plain.size, plain.blobId.length > 0, plain.threadId.length > 0], [RAW_PLAIN.length, true, true], 'size, blob and thread');
    ok(plain.receivedAt > 0, 'receivedAt is a time');
    for (const [raw, got, label] of [[RAW_ATTACH, attach, 'attachment'], [RAW_INVITE, invite, 'invitation']] as const) {
      const s = summarize(raw);
      eq([got.sum.from, got.sum.subject, got.sum.date, got.sum.msgid, got.sum.refs], [s.from, s.subject, s.date, s.msgid, s.refs], `${label}: from, subject, date, id and refs match the source`);
    }
    eq([attach.sum.att, attach.sum.cal], [1, false], 'an attachment is counted, and it is not a calendar');
    eq([invite.sum.att, invite.sum.cal], [0, true], 'a text/calendar part makes it an invitation');
    ok((lastApi().methodCalls[1][1].bodyProperties as string[]).includes('subParts'), 'the body tree is asked for with its sub-parts');

    const second = await client.page({ mailboxId: inbox, position: 2, limit: 1 });
    eq([second.list.map((m) => m.id), second.total], [[idAttach], 4], 'position and limit continue the list');
    const q = await client.query({ text: 'quarterly' });
    eq([q.ids, q.total, q.queryState], [[idAttach], 1, mock.store.state('Email')], 'query by text across mailboxes');
    eq((await client.query({ mailboxId: archive })).ids, [], 'query in an empty mailbox');
  }

  H('messages batching');
  {
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(mock.store.addEmail(filler(i), { mailbox: 'archive', keywords: { $seen: true } }));
    const n = apiCalls().length;
    const got = await client.messages([...ids, 'no-such-id']);
    eq(apiCalls().length - n, 3, '13 ids at 5 per request are 3 requests');
    const sizes = apiCalls().slice(n).map((r: { body: string }) => (JSON.parse(r.body).methodCalls[0][1].ids as string[]).length);
    eq(sizes, [5, 5, 3], 'each within the server limit');
    eq(got.list.map((m) => m.id), ids, 'every message, in the order asked');
    eq(got.notFound, ['no-such-id'], 'and the one that does not exist');
    eq(got.list[3].sum.subject, 'filler 3', 'with its summary');
    eq((await client.messages([])).list, [], 'no ids, no messages');
    await rejects(client.messages(['__proto__']), 'method', 'invalidArguments', 'a caller id that could reach a prototype is refused before any request');
    const p = await client.page({ mailboxId: archive, limit: 50 });
    eq([p.list.length, p.total], [5, 12], 'a page is never larger than one Email/get may be');
  }

  // ────────────────────────────────────────────────────────────── changes

  H('incremental sync');
  {
    const since = mock.store.state('Email');
    const boxSince = mock.store.state('Mailbox');
    eq((await client.messageChanges(since)), { state: since, created: [], updated: [], destroyed: [], more: false }, 'nothing changed: nothing listed');

    const made: string[] = [];
    for (let i = 0; i < 7; i++) made.push(mock.store.addEmail(filler(100 + i)));
    mock.store.updateEmail(idPlain, { keywords: [] });
    mock.store.updateEmail(idAttach, { mailboxIds: [archive] });
    mock.store.destroyEmail(idBytes);
    mock.store.updateEmail(made[0], { keywords: ['$seen'] });          // created, then updated
    const ghost = mock.store.addEmail(filler(999));                    // created, then destroyed
    mock.store.destroyEmail(ghost);
    mock.store.updateEmail(idInvite, { keywords: ['$seen'] });         // updated, then destroyed
    mock.store.destroyEmail(idInvite);

    const n = apiCalls().length;
    const ch = await client.messageChanges(since);
    ok(apiCalls().length - n > 1, `the changes span ${apiCalls().length - n} pages (hasMoreChanges)`);
    eq(ch.created.map((m) => m.id).sort(), [...made].sort(), 'exactly the seven created');
    eq(ch.updated.map((m) => m.id).sort(), [idPlain, idAttach].sort(), 'exactly the two updated');
    eq([...ch.destroyed].sort(), [idBytes, idInvite].sort(), 'exactly the two destroyed; one made and destroyed in between is never mentioned');
    eq([ch.state, ch.more], [mock.store.state('Email'), false], 'ending at the current state');
    eq(ch.created.find((m) => m.id === made[0])?.flags, { seen: true }, 'a created message carries its latest flags');
    eq(ch.updated.find((m) => m.id === idPlain)?.flags, {}, 'an updated message arrives whole: flags cleared');
    eq(ch.updated.find((m) => m.id === idAttach)?.mailboxIds, [archive], 'and moved');
    const first = JSON.parse(apiCalls()[n].body).methodCalls as Array<[string, Record<string, any>, string]>;
    eq(first.map((c) => c[0]), ['Email/changes', 'Email/get', 'Email/get'], 'one request: the changes and both fetches');
    eq([first[1][1]['#ids'].path, first[2][1]['#ids'].path, first[1][1]['#ids'].resultOf], ['/created', '/updated', first[0][2]], 'fetched by back-reference');
    eq(first[0][1].sinceState, since, 'from the state given');
    eq((await client.messageChanges(ch.state)).created.length, 0, 'and from the new state there is nothing more');

    const boxes = await client.mailboxChanges(boxSince);
    const inboxNow = boxes.updated.find((m) => m.id === inbox);
    eq([inboxNow?.total, inboxNow?.unread], [mock.store.emailsIn(inbox).length, mock.store.emailsIn(inbox).filter((id: string) => !mock.store.emails.get(id).keywords.has('$seen')).length], 'mailbox changes bring the new counts');
    ok((inboxNow?.total ?? 0) > (inboxNow?.unread ?? 0) && (inboxNow?.unread ?? 0) > 0, 'some read, some not');
    eq([boxes.created, boxes.destroyed, boxes.state], [[], [], mock.store.state('Mailbox')], 'no mailbox was made or removed');

    // More changes than one call follows: it stops, says so, and continues.
    const base = mock.store.state('Email');
    for (let i = 0; i < 104; i++) mock.store.addEmail(filler(1000 + i), { mailbox: 'trash' });
    const part = await client.messageChanges(base);
    eq([part.more, part.created.length], [true, 100], 'a very long history stops at the cap and says there is more');
    const rest = await client.messageChanges(part.state);
    eq([rest.more, rest.created.length, rest.state], [false, 4, mock.store.state('Email')], 'continuing from its state finishes it');

    await rejects(client.messageChanges('not-a-state'), 'state', 'cannotCalculateChanges', 'an unknown state: kind state');
    mock.store.forget('Email');
    const e = await rejects(client.messageChanges(since), 'state', 'cannotCalculateChanges', 'a state too old: kind state');
    eq(e.message, 'The mail server can no longer list what changed; a full sync is needed.', 'with its fixed sentence');
    await rejects(client.messageChanges(''), 'method', 'invalidArguments', 'an empty state is the caller\'s mistake');
  }

  // ───────────────────────────────────────────────── flags, move, destroy

  H('flags, move, destroy');
  {
    const a = mock.store.addEmail(filler(2000));
    const b = mock.store.addEmail(filler(2001));
    const keys = (id: string) => [...mock.store.emails.get(id).keywords].sort();
    const boxes = (id: string) => [...mock.store.emails.get(id).mailboxIds].sort();

    const r1 = await client.setFlags([a, b, 'missing'], { seen: true, star: true });
    eq(lastApi().methodCalls[0][1].update, {
      [a]: { 'keywords/$seen': true, 'keywords/$flagged': true },
      [b]: { 'keywords/$seen': true, 'keywords/$flagged': true },
      missing: { 'keywords/$seen': true, 'keywords/$flagged': true },
    }, 'flags go as keyword patches');
    eq({ ...r1.failed }, { missing: 'notFound' }, 'a partial failure: the missing id is reported with the server\'s reason');
    eq([keys(a), keys(b)], [['$flagged', '$seen'], ['$flagged', '$seen']], 'and the others changed');
    eq(r1.state, mock.store.state('Email'), 'with the new state');
    await client.setFlags([a], { seen: false, answered: true, draft: true });
    eq(keys(a), ['$answered', '$draft', '$flagged'], 'false clears one keyword and leaves the rest');
    eq((await client.messages([a])).list[0].flags, { star: true, answered: true, draft: true }, 'and reads back');

    mock.store.updateEmail(a, { mailboxIds: [inbox, archive] });
    const r2 = await client.move([a], trash, inbox);
    eq(lastApi().methodCalls[0][1].update, { [a]: { [`mailboxIds/${trash}`]: true, [`mailboxIds/${inbox}`]: null } }, 'a move patches the two mailboxes');
    eq([boxes(a), { ...r2.failed }], [[archive, trash].sort(), {}], 'moved out of one mailbox, still in the other');
    await client.move([a], archive);
    eq(boxes(a), [archive], 'without a source, the target becomes its only mailbox');
    const r3 = await client.move([a, b], 'no-such-mailbox', inbox);
    eq({ ...r3.failed }, { [a]: 'invalidProperties', [b]: 'invalidProperties' }, 'a move to a mailbox that does not exist fails for each');
    eq(boxes(b), [inbox], 'and changes nothing');

    const many: string[] = [];
    for (let i = 0; i < 9; i++) many.push(mock.store.addEmail(filler(2100 + i)));
    const n = apiCalls().length;
    const r4 = await client.setFlags(many, { seen: true });
    eq([apiCalls().length - n, { ...r4.failed }], [3, {}], '9 updates at 4 per request are 3 requests');
    ok(many.every((id) => keys(id).includes('$seen')), 'all applied');

    const r5 = await client.destroy([a, 'missing', b]);
    eq([{ ...r5.failed }, mock.store.emails.has(a), mock.store.emails.has(b)], [{ missing: 'notFound' }, false, false], 'destroy: two gone, one reported');
    eq(r5.state, mock.store.state('Email'), 'with the new state');
    ok(Object.getPrototypeOf(r5.failed) === null, 'the failure map has no prototype to collide with');
  }

  // ─────────────────────────────────────────────────────────────── source

  H('source');
  {
    const id = mock.store.addEmail(RAW_8BIT);
    const blobId = mock.store.emails.get(id).blobId;
    const got = await client.source(blobId);
    ok(got === RAW_8BIT, 'the source comes back byte for byte, all 256 byte values included');
    ok(Buffer.from(got, 'latin1').equals(mock.store.blobs.get(blobId).bytes), 'identical to what the server holds');
    const req = mock.requests.at(-1);
    ok(req.kind === 'download' && req.path.includes(`/${mock.accountId}/${blobId}/`), 'through the download template');
    eq(new URL(req.url, mock.url).searchParams.get('type'), 'message/rfc822', 'asking for message/rfc822');
    await rejects(client.source('no-such-blob'), 'http', undefined, 'a blob that does not exist');

    const small = new JmapClient(session, opts({ maxBlobBytes: 200 }));
    await rejects(small.source(blobId), 'protocol', 'tooLarge', 'over the cap by Content-Length: refused before reading');
    mock.fail({ on: 'download', bytes: Buffer.alloc(100000, 0x41), declare: false });
    await rejects(small.source(blobId), 'protocol', 'tooLarge', 'over the cap with no length declared: refused while reading');
    mock.fail({ on: 'download', bytes: Buffer.from('tiny'), declare: 60 * 1024 * 1024 });
    await rejects(client.source(blobId), 'protocol', 'tooLarge', 'the default cap is 50 MB: a 60 MB length is refused');
    mock.fail({ on: 'download', bytes: Buffer.from('short'), declare: 5000, hangUp: true });
    await rejects(client.source(blobId), 'network', undefined, 'a body that ends early is a network error');
  }

  // ────────────────────────────────────────────────────────────── sending

  H('send');
  {
    eq(await client.identities(), [{ id: 'I1', name: 'Mock User', email: 'me@mock.test' }], 'identities');
    ok(lastApi().using.includes('urn:ietf:params:jmap:submission'), 'a submission call names the submission capability');

    const raw = outgoing(1);
    const r = await client.send({ raw, identityId: 'I1', draftsId: drafts, sentId: sent });
    const e = mock.store.emails.get(r.emailId);
    eq([...e.mailboxIds], [sent], 'the sent message is in Sent, and only there');
    eq([...e.keywords].sort(), ['$seen'], 'without $draft');
    eq(mock.store.emailsIn(drafts), [], 'nothing is left in Drafts');
    eq(mock.store.submissions.map((s: { id: string; emailId: string }) => [s.id, s.emailId]), [[r.submissionId, r.emailId]], 'exactly one submission, for that message');
    eq(mock.store.submissions[0].envelope.rcptTo.map((x: { email: string }) => x.email), ['bob@example.org', 'carol@example.net'], 'to every recipient');
    ok(mock.store.blobs.get(e.blobId).bytes.equals(Buffer.from(raw, 'latin1')), 'the source uploaded is the source given');
    const up = mock.requests.filter((x: { kind: string }) => x.kind === 'upload').at(-1);
    eq([up.headers['content-type'], up.size], ['message/rfc822', raw.length], 'uploaded as message/rfc822');

    const n = mock.requests.length;
    await rejects(client.send({ raw: outgoing(2), identityId: 'I1', draftsId: drafts, sentId: sent, sendAt: Date.now() + 600000 }),
      'method', 'delayedSendUnsupported', 'send later is refused when the server does not offer it');
    eq(mock.requests.length, n, 'before anything is uploaded');
    eq(mock.store.submissions.length, 1, 'and nothing was submitted');

    await rejects(client.send({ raw: outgoing(3), identityId: 'no-such-identity', draftsId: drafts, sentId: sent }),
      'method', 'invalidProperties', 'a refused submission reports the server\'s reason');
    eq(mock.store.emailsIn(drafts), [], 'and its draft is removed again, so a retry leaves no second copy');
    {
      // The import is answered normally; the submission is ACCEPTED and its
      // answer replaced by one that cannot be read.
      const before = mock.store.submissions.length;
      mock.fail({ on: 'api', transform: (body: unknown) => body });
      mock.fail({ on: 'api', transform: () => ({}) });
      await rejects(client.send({ raw: outgoing(7), identityId: 'I1', draftsId: drafts, sentId: sent }),
        'protocol', 'maybeSent', 'an unreadable answer to a submission is reported as possibly sent');
      eq(mock.store.submissions.length, before + 1, 'and the server did accept it');
      ok(mock.store.emails.has(mock.store.submissions.at(-1).emailId), 'and its copy is not erased');
    }
    await rejects(client.send({ raw: 'snowman ☃', identityId: 'I1', draftsId: drafts, sentId: sent }), 'method', 'invalidArguments', 'a source that is not bytes is refused');

    const im = await client.importMessage({ raw: RAW_ATTACH, mailboxId: archive, flags: { seen: true, star: true } });
    const ie = mock.store.emails.get(im.emailId);
    eq([[...ie.mailboxIds], [...ie.keywords].sort()], [[archive], ['$flagged', '$seen']], 'importMessage: in the mailbox, with its flags');
    await rejects(client.importMessage({ raw: RAW_ATTACH, mailboxId: 'no-such-mailbox' }), 'method', 'invalidProperties', 'import into a mailbox that does not exist');

    // A server that offers FUTURERELEASE.
    const o2: JmapOptions = { sessionUrl: later.sessionUrl, token: later.token, fetch };
    const s2 = await openSession(o2);
    eq(s2.delayedSendMax, 3600, 'the session says how long a send may be held');
    const c2 = new JmapClient(s2, o2);
    const at = Math.floor(Date.now() / 1000) * 1000 + 600000;
    const r2 = await c2.send({ raw: outgoing(4), identityId: 'I1', draftsId: later.store.mailboxId('drafts'), sentId: later.store.mailboxId('sent'), sendAt: at });
    const sub = later.store.submissions[0];
    eq([later.store.submissions.length, sub.id, sub.sendAt, sub.undoStatus], [1, r2.submissionId, at, 'pending'], 'send later is honoured: one submission, held until the time asked');
    eq(sub.envelope.mailFrom, { email: 'me@mock.test', parameters: { HOLDUNTIL: new Date(at).toISOString().replace('.000Z', 'Z') } }, 'as HOLDUNTIL on the envelope sender');
    eq(sub.envelope.rcptTo.map((x: { email: string }) => x.email), ['bob@example.org', 'carol@example.net'], 'with every recipient in the envelope');
    eq([...later.store.emails.get(r2.emailId).mailboxIds], [later.store.mailboxId('sent')], 'and the message filed in Sent');
    await rejects(c2.send({ raw: outgoing(5), identityId: 'I1', draftsId: 'mb-drafts', sentId: 'mb-sent', sendAt: Date.now() + 2 * 3600 * 1000 }),
      'method', 'delayedSendTooFar', 'further ahead than the server holds mail is refused');
    await c2.send({ raw: outgoing(6), identityId: 'I1', draftsId: 'mb-drafts', sentId: 'mb-sent', sendAt: Date.now() - 1000 });
    eq(later.store.submissions[1].undoStatus, 'final', 'a time already past sends now');

    // What the server holds, and taking one back (RFC 8621 §7.3, §7.5).
    const lists = typeof (c2 as { scheduled?: unknown }).scheduled === 'function' && typeof (c2 as { cancelScheduled?: unknown }).cancelScheduled === 'function';
    ok(lists, 'the client lists what the server holds (scheduled) and cancels one (cancelScheduled)');
    if (lists) {
    const at2 = at + 300000;
    await c2.send({ raw: outgoing(7), identityId: 'I1', draftsId: 'mb-drafts', sentId: 'mb-sent', sendAt: at2 });
    const held = await c2.scheduled();
    const q = JSON.parse(later.requests.filter((r: { kind: string }) => r.kind === 'api').at(-1).body) as { using: string[]; methodCalls: Array<[string, Record<string, unknown>, string]> };
    eq(q.methodCalls.map((c) => c[0]), ['EmailSubmission/query', 'EmailSubmission/get', 'Email/get'], 'scheduled(): query, get and the emails in ONE request');
    eq(q.methodCalls[0][1].filter, { undoStatus: 'pending' }, 'asking only for what is still pending');
    ok(q.using.includes('urn:ietf:params:jmap:submission'), 'with the submission capability');
    eq(held.map((h) => [h.id, h.sendAt]), [[r2.submissionId, at], [later.store.submissions[2].id, at2]], 'the two held messages, soonest first, with their send times (not the one already sent)');
    ok(held[0].subject.length > 0 && held[0].to.length > 0, `each with its subject and recipients (${JSON.stringify(held[0])})`);
    await c2.cancelScheduled({ submissionId: r2.submissionId, draftsId: 'mb-drafts', sentId: 'mb-sent' });
    const cq = JSON.parse(later.requests.filter((r: { kind: string }) => r.kind === 'api').at(-1).body) as { methodCalls: Array<[string, Record<string, unknown>, string]> };
    eq(cq.methodCalls[0][1].update, { [r2.submissionId]: { undoStatus: 'canceled' } }, 'cancelScheduled(): EmailSubmission/set update undoStatus canceled');
    eq([later.store.submissions[0].undoStatus, [...later.store.emails.get(r2.emailId).mailboxIds], later.store.emails.get(r2.emailId).keywords.has('$draft')],
      ['canceled', [later.store.mailboxId('drafts')], true], 'the submission is canceled and the message is back in Drafts as a draft');
    eq((await c2.scheduled()).map((h) => h.id), [later.store.submissions[2].id], 'and it is no longer held');
    await rejects(c2.cancelScheduled({ submissionId: later.store.submissions[1].id, draftsId: 'mb-drafts', sentId: 'mb-sent' }),
      'method', 'cannotUnsend', 'one the server has already sent cannot be cancelled');
    ok(later.store.emails.get(later.store.submissions[1].emailId).mailboxIds.has(later.store.mailboxId('sent')), 'and it stays in Sent');
    eq(await client.scheduled().then((l) => l.length), 0, 'a server that cannot hold mail holds nothing');
    }
  }

  // Send later's presets, in the viewer's zone (mail/src/latertime.ts).
  H('send later: the preset times');
  {
    type Preset = { id: string; at: number };
    let laterPresets: ((now: number, tz: string) => Preset[]) | null = null;
    try { ({ laterPresets } = await import('../mail/src/latertime.ts') as { laterPresets: (now: number, tz: string) => Preset[] }); } catch { /* not on this build */ }
    ok(!!laterPresets, 'the preset times are worked out by a pure module (latertime.ts)');
    if (laterPresets) {
      const at = (now: string, tz: string) => laterPresets!(Date.parse(now), tz).map((p) => [p.id, new Date(p.at).toISOString()]);
      eq(at('2026-12-21T14:00:00Z', 'Europe/Berlin'), [['hour', '2026-12-21T15:00:00.000Z'], ['tomorrow', '2026-12-22T07:00:00.000Z'], ['monday', '2026-12-28T07:00:00.000Z']],
        'a Monday afternoon in Berlin: in an hour, Tuesday 8:00, and next Monday 8:00 (a week on)');
      eq(at('2026-12-20T20:00:00Z', 'Europe/Berlin'), [['hour', '2026-12-20T21:00:00.000Z'], ['tomorrow', '2026-12-21T07:00:00.000Z']],
        'on a Sunday, Monday 8:00 is tomorrow 8:00: offered once, not twice');
      eq(at('2027-03-27T12:00:30Z', 'Europe/Berlin'), [['hour', '2027-03-27T13:01:00.000Z'], ['tomorrow', '2027-03-28T06:00:00.000Z'], ['monday', '2027-03-29T06:00:00.000Z']],
        'across the spring clock change, 8:00 is still 8:00 on the wall, and an hour rounds up to the minute');
      eq(at('2026-12-21T06:30:00Z', 'America/New_York'), [['hour', '2026-12-21T07:30:00.000Z'], ['tomorrow', '2026-12-22T13:00:00.000Z'], ['monday', '2026-12-28T13:00:00.000Z']],
        'the day is the viewer\'s: at 01:30 on a Monday in New York, tomorrow is Tuesday 8:00 there and Monday is a week on');
    }
  }

  // ───────────────────────────────────────────────────── token and errors

  H('token and errors');
  {
    const real = mock.requests.filter((r: { method: string }) => r.method !== 'OPTIONS');
    ok(real.length > 50 && real.every((r: { headers: Record<string, string> }) => r.headers.authorization === `Bearer ${mock.token}`), `all ${real.length} requests carried the token in Authorization`);
    ok(mock.requests.every((r: { url: string }) => !r.url.includes(mock.token)), 'and none carried it in a URL');
    ok(mock.requests.every((r: { body: string | null }) => !(r.body ?? '').includes(mock.token)), 'nor in a body');

    const wrong = opts({ token: 'wrong-token' });
    const e1 = await rejects(openSession(wrong), 'auth', undefined, 'a wrong token: kind auth');
    eq([e1.message, e1.status], ['The mail server refused the sign-in.', 401], 'a fixed sentence and the status');
    const e2 = await rejects(new JmapClient(session, wrong).mailboxes(), 'auth', undefined, 'and on an API call');
    ok(![e1, e2].some((e) => `${e.message} ${e.detail ?? ''} ${e.stack ?? ''} ${JSON.stringify(e)}`.includes('wrong-token')), 'the token is nowhere in the error');
    mock.fail({ on: 'api', status: 403 });
    await rejects(client.mailboxes(), 'auth', undefined, '403 is auth too');

    mock.fail({ on: 'api', status: 400, problem: 'limit', detail: `too many calls for ${mock.token}` });
    const e3 = await rejects(client.mailboxes(), 'http', 'limit', 'a request-level error: kind http, with the JMAP error type');
    eq([e3.status, e3.detail, e3.message], [400, 'too many calls for [token]', 'The mail server answered with an error.'], 'server text is in detail with the token scrubbed, never in the message');
    mock.fail({ on: 'api', status: 500, body: 'boom' });
    eq((await rejects(client.mailboxes(), 'http', undefined, '500 with no problem document')).status, 500, 'keeps its status');
    mock.fail({ on: 'api', methodError: { name: 'Mailbox/get', type: 'serverFail', description: 'the disk is on fire' } });
    const e4 = await rejects(client.mailboxes(), 'method', 'serverFail', 'a method error: kind method, with its type');
    eq([e4.message, e4.detail], ['The mail server could not carry out the request.', 'the disk is on fire'], 'fixed sentence; the server\'s words in detail');

    const dead = await startJmapMock();
    const deadOpts: JmapOptions = { sessionUrl: dead.sessionUrl, token: dead.token, fetch };
    await dead.close();
    await rejects(openSession(deadOpts), 'network', undefined, 'no server there: kind network');
  }

  H('the mock refuses what a server refuses');
  {
    const post = async (body: string, headers: Record<string, string> = {}) => {
      const r = await fetch(`${mock.url}/jmap/api/`, { method: 'POST', headers: { Authorization: `Bearer ${mock.token}`, 'Content-Type': 'application/json', ...headers }, body });
      return { status: r.status, json: await r.json().catch(() => null) as any, headers: r.headers };
    };
    const using = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'];
    eq((await post('{nope')).json?.type, 'urn:ietf:params:jmap:error:notJSON', 'notJSON');
    eq((await post('{"using":[]}')).json?.type, 'urn:ietf:params:jmap:error:notRequest', 'notRequest');
    eq((await post(JSON.stringify({ using: ['urn:example:nope'], methodCalls: [] }))).json?.type, 'urn:ietf:params:jmap:error:unknownCapability', 'unknownCapability');
    const many = Array.from({ length: 17 }, (_, i) => ['Core/echo', {}, `c${i}`]);
    const lim = await post(JSON.stringify({ using, methodCalls: many }));
    eq([lim.status, lim.json?.type, lim.json?.limit], [400, 'urn:ietf:params:jmap:error:limit', 'maxCallsInRequest'], 'limit');
    const errs = await post(JSON.stringify({ using, methodCalls: [
      ['Email/nope', {}, 'a'], ['Identity/get', { accountId: 'u1' }, 'b'],
      ['Email/get', { accountId: 'u1', '#ids': { resultOf: 'zz', name: 'Email/query', path: '/ids' } }, 'c'],
      ['Email/get', { accountId: 'someone-else', ids: [] }, 'd'],
    ] }));
    eq(errs.json?.methodResponses.map((r: [string, { type: string }]) => r[1].type), ['unknownMethod', 'unknownMethod', 'invalidResultReference', 'accountNotFound'],
      'per-call errors: unknown method, a capability not named, a dangling reference, a wrong account');
    const none = await fetch(`${mock.url}/jmap/api/`, { method: 'POST', body: '{}' });
    eq([none.status, none.headers.get('www-authenticate')?.startsWith('Bearer')], [401, true], '401 without a token');
    await none.arrayBuffer();
    const pre = await fetch(`${mock.url}/jmap/api/`, { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    eq([pre.status, pre.headers.get('access-control-allow-origin'), /authorization/i.test(pre.headers.get('access-control-allow-headers') ?? ''), /POST/.test(pre.headers.get('access-control-allow-methods') ?? '')],
      [204, 'null', true, true], 'a preflight from a file:// page (Origin: null) is answered without a token, allowing Authorization');
    const ok200 = await post(JSON.stringify({ using, methodCalls: [['Core/echo', { hello: 1 }, 'e']] }), { Origin: 'null' });
    eq([ok200.json?.methodResponses, ok200.headers.get('access-control-allow-origin')], [[['Core/echo', { hello: 1 }, 'e']], 'null'], 'and the real answer carries the CORS header too');
  }

  // ───────────────────────────────────────────────────────────── hostile

  H('hostile server');
  {
    const anId = mock.store.addEmail(filler(3000));
    const state = mock.store.state('Email');
    const emailJson = (over: string) => `{"id":"M1","blobId":"B1","threadId":"T1","mailboxIds":{"mb-inbox":true},"keywords":{},"size":1,"receivedAt":"2026-11-30T12:00:00Z"${over}}`;
    const wrap = (name: string, args: string, callId: string) => `{"methodResponses":[["${name}",${args},"${callId}"]],"sessionState":"s"}`;
    const deep = '['.repeat(20000) + ']'.repeat(20000);
    const bodies: Array<[string, string]> = [
      ['malformed JSON', '{"methodResponses": [["Mailbox/get", {'],
      ['an empty body', ''],
      ['a JSON string', '"hello"'],
      ['null', 'null'],
      ['an array', '[]'],
      ['no methodResponses', '{}'],
      ['methodResponses is an object', '{"methodResponses":{}}'],
      ['no responses at all', '{"methodResponses":[]}'],
      ['a response that is not a triple', '{"methodResponses":[["Mailbox/get"]]}'],
      ['arguments that are a string', '{"methodResponses":[["Mailbox/get","x","m"]]}'],
      ['arguments that are null', '{"methodResponses":[["Email/get",null,"g"],["Mailbox/get",null,"m"]]}'],
      ['numbers for names', '{"methodResponses":[[1,2,3]]}'],
      ['twenty thousand nested arrays', `{"methodResponses":${deep}}`],
      ['the wrong method under our call id', wrap('Email/set', '{}', 'm') ],
      ['a list that is not a list', wrap('Mailbox/get', '{"state":"1","list":"x"}', 'm')],
      ['a mailbox that is a number', wrap('Mailbox/get', '{"state":"1","list":[7]}', 'm')],
      ['a mailbox id of __proto__', wrap('Mailbox/get', '{"state":"1","list":[{"id":"__proto__","name":"x"}]}', 'm')],
      ['a mailbox id of constructor', wrap('Mailbox/get', '{"state":"1","list":[{"id":"constructor","name":"x"}]}', 'm')],
      ['a mailbox id 300 characters long', wrap('Mailbox/get', `{"state":"1","list":[{"id":"${'a'.repeat(300)}","name":"x"}]}`, 'm')],
      ['a mailbox id that is an object', wrap('Mailbox/get', '{"state":"1","list":[{"id":{"toString":1},"name":"x"}]}', 'm')],
      ['a state that is a number', wrap('Mailbox/get', '{"state":1,"list":[]}', 'm')],
      ['a __proto__ key in the arguments', wrap('Mailbox/get', '{"__proto__":{"list":[],"state":"1","polluted":true}}', 'm')],
      ['an email id of __proto__', wrap('Email/get', `{"state":"1","list":[${emailJson('').replace('"M1"', '"__proto__"')}],"notFound":[]}`, 'g')],
      ['an email in a mailbox called __proto__', wrap('Email/get', `{"state":"1","list":[${emailJson('').replace('"mb-inbox"', '"__proto__"')}],"notFound":[]}`, 'g')],
      ['an email with no blob', wrap('Email/get', '{"state":"1","list":[{"id":"M1","threadId":"T1"}],"notFound":[]}', 'g')],
      ['notFound that is an object', wrap('Email/get', '{"state":"1","list":[],"notFound":{"length":3}}', 'g')],
      ['query ids of the wrong type', wrap('Email/query', '{"queryState":"1","ids":[1,2,3],"total":3}', 'q')],
      ['query ids including prototype', wrap('Email/query', '{"queryState":"1","ids":["prototype"],"total":1}', 'q')],
      ['a set answer with no state', wrap('Email/set', '{"updated":{"__proto__":null},"notUpdated":{"__proto__":{"type":"x"}}}', 's')],
      ['an identity with a hostile id', wrap('Identity/get', '{"state":"1","list":[{"id":"__proto__","name":"x","email":"y"}]}', 'i')],
      ['changes with hostile ids', `{"methodResponses":[["Email/changes",{"oldState":"1","newState":"2","hasMoreChanges":false,"created":["__proto__"],"updated":[],"destroyed":[]},"c"],["Email/get",{"state":"2","list":[],"notFound":[]},"gc"],["Email/get",{"state":"2","list":[],"notFound":[]},"gu"]]}`],
      ['changes that never advance', `{"methodResponses":[["Email/changes",{"oldState":"${state}","newState":"${state}","hasMoreChanges":true,"created":[],"updated":[],"destroyed":[]},"c"],["Email/get",{"state":"2","list":[],"notFound":[]},"gc"],["Email/get",{"state":"2","list":[],"notFound":[]},"gu"]]}`],
      ['an error with a hostile type', '{"methodResponses":[["error",{"type":{"toString":null}},"m"],["error",{"type":7},"g"],["error",{},"q"],["error",{},"s"],["error",{},"i"],["error",{},"c"]]}'],
    ];
    const methods: Array<[string, () => Promise<unknown>]> = [
      ['mailboxes', () => client.mailboxes()],
      ['page', () => client.page({ mailboxId: inbox })],
      ['query', () => client.query({ mailboxId: inbox })],
      ['messages', () => client.messages([anId])],
      ['messageChanges', () => client.messageChanges(state)],
      ['mailboxChanges', () => client.mailboxChanges(mock.store.state('Mailbox'))],
      ['setFlags', () => client.setFlags([anId], { seen: true })],
      ['move', () => client.move([anId], archive, inbox)],
      ['destroy', () => client.destroy(['made-up'])],
      ['identities', () => client.identities()],
    ];
    let runs = 0;
    const wrongType: string[] = [];
    const resolved: string[] = [];
    for (const [label, body] of bodies) {
      for (const [name, run] of methods) {
        mock.fail({ on: 'api', text: body });
        const e = await caught(run);
        runs++;
        if (e === null) resolved.push(`${label} → ${name}`);
        else if (!(e instanceof JmapError)) wrongType.push(`${label} → ${name}: ${String(e)}`);
      }
    }
    ok(wrongType.length === 0, `${bodies.length} hostile answers × ${methods.length} methods (${runs} calls): every failure is a JmapError${wrongType.length ? '\n        ' + wrongType.slice(0, 5).join('\n        ') : ''}`);
    ok(resolved.length === 0, `and none of them is accepted as an answer${resolved.length ? '\n        ' + resolved.slice(0, 5).join('\n        ') : ''}`);
    ok(mock.store.emails.has(anId), 'the queue of faults drained exactly: the real mailbox was never touched');

    const body = (label: string) => bodies.find((x) => x[0] === label)?.[1] ?? 'missing';
    mock.fail({ on: 'api', text: body('malformed JSON') });
    await rejects(client.mailboxes(), 'protocol', 'notJson', 'malformed JSON: protocol');
    mock.fail({ on: 'api', text: body('a mailbox id of __proto__') });
    await rejects(client.mailboxes(), 'protocol', 'badId', 'a __proto__ id: protocol');
    mock.fail({ on: 'api', text: body('changes with hostile ids') });
    await rejects(client.messageChanges(state), 'protocol', 'badId', 'a __proto__ id among the changes: protocol');
    mock.fail({ on: 'api', text: body('changes that never advance') });
    await rejects(client.messageChanges(state), 'protocol', 'stuckState', 'a server that claims more changes without advancing is stopped');
    mock.fail({ on: 'api', text: wrap('Email/set', '{"newState":"9","updated":{"__proto__":null,"constructor":null},"notUpdated":{"__proto__":{"type":"x"},"toString":{"type":"y"}}}', 's') });
    const odd = await client.setFlags([anId], { seen: true });
    eq({ ...odd.failed }, { [anId]: 'noResponse' }, 'a set answer about other ids: ours is reported as unanswered, theirs ignored');

    // The session document, hostile.
    const sessions: Array<[string, string]> = [
      ['malformed JSON', '{"capabilities":'],
      ['null', 'null'],
      ['an array', '[1,2,3]'],
      ['capabilities that are a string', '{"capabilities":"x"}'],
      ['an account id of __proto__', `{"capabilities":{"urn:ietf:params:jmap:core":{"maxCallsInRequest":16,"maxObjectsInGet":5,"maxObjectsInSet":5},"urn:ietf:params:jmap:mail":{}},"primaryAccounts":{"urn:ietf:params:jmap:mail":"__proto__"},"accounts":{"__proto__":{"accountCapabilities":{"urn:ietf:params:jmap:mail":{}}}},"apiUrl":"${mock.url}/a","downloadUrl":"${mock.url}/{blobId}","uploadUrl":"${mock.url}/u","username":"x"}`],
      ['urls that are numbers', `{"capabilities":{"urn:ietf:params:jmap:core":{"maxCallsInRequest":16,"maxObjectsInGet":5,"maxObjectsInSet":5},"urn:ietf:params:jmap:mail":{}},"primaryAccounts":{"urn:ietf:params:jmap:mail":"u1"},"accounts":{"u1":{"accountCapabilities":{"urn:ietf:params:jmap:mail":{}}}},"apiUrl":1,"downloadUrl":2,"uploadUrl":3}`],
      ['accounts with a __proto__ key only', `{"capabilities":{"__proto__":{"urn:ietf:params:jmap:core":{}}},"primaryAccounts":{"__proto__":{"urn:ietf:params:jmap:mail":"u1"}},"accounts":{}}`],
    ];
    const bad: string[] = [];
    for (const [label, body] of sessions) {
      mock.fail({ on: 'session', text: body });
      const e = await caught(openSession(opts()));
      if (!(e instanceof JmapError) || e.kind !== 'protocol') bad.push(`${label}: ${describe(e)}`);
    }
    ok(bad.length === 0, `${sessions.length} hostile session documents: each is a protocol error${bad.length ? '\n        ' + bad.join('\n        ') : ''}`);

    mock.fail({ on: 'upload', text: '{"blobId":"__proto__"}' });
    await rejects(client.importMessage({ raw: RAW_PLAIN, mailboxId: archive }), 'protocol', 'badId', 'a hostile blob id from an upload');
    mock.fail({ on: 'api', text: wrap('Email/import', '{"created":{"e":{"id":"constructor"}}}', 'i') });
    await rejects(client.importMessage({ raw: RAW_PLAIN, mailboxId: archive }), 'protocol', 'badId', 'a hostile id for an imported message');

    const proto = Object.prototype as Record<string, unknown>;
    ok(proto.polluted === undefined && proto.list === undefined && proto.type === undefined && Object.keys(Object.prototype).length === 0, 'Object.prototype is untouched');
    ok(({} as Record<string, unknown>).state === undefined, 'and a fresh object has no inherited state');
  }

  H('abort');
  {
    const ac = new AbortController();
    const slow = new JmapClient(session, opts({ signal: ac.signal }));
    mock.fail({ on: 'api', delayMs: 1500 });
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 40);
    const e = await rejects(slow.mailboxes(), 'network', 'aborted', 'a slow answer is abandoned when the signal fires');
    ok(Date.now() - t0 < 1000, `without waiting for the server (${Date.now() - t0} ms)`);
    eq(e.message, 'The mail server could not be reached.', 'with the network sentence');
    await rejects(slow.page({ mailboxId: inbox }), 'network', 'aborted', 'and an aborted signal stops every later call');
    await rejects(openSession(opts({ signal: ac.signal })), 'network', 'aborted', 'openSession too');
    eq((await client.mailboxes()).list.length, 7, 'a client without that signal is unaffected');
  }
} finally {
  closeSection();
  await Promise.all([mock.close(), other.close(), later.close()]);
}

const total = Date.now() - rigStart;
ok(total < 10000, `the whole rig took ${total} ms (under 10 s)`);
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exitCode = 1;
// No process.exit on success: if a socket or timer were left open, the rig
// would hang here instead of passing.
