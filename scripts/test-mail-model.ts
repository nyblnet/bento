#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail model rig.  node scripts/test-mail-model.ts
//
// Properties that fail SILENTLY, and that a shipped file cannot be talked out
// of once it exists:
//
//   1. THE LOAD CONTRACT. An unreadable document, another app's document, or
//      one written by a NEWER bento/mail must never be replaced by an empty
//      mailbox: the first save would write the empty one over the mail. Only
//      an ABSENT or EMPTY block may start a new document.
//
//   2. NO CREDENTIAL RIDES IN A FILE. An account is a descriptor. Whatever
//      else a file's account carries (a token, a password, a key under a name
//      nobody thought of) is dropped on load, by allowlist.
//
//   3. REPAIR IS DETERMINISTIC AND REPORTED. Two readers of one file agree on
//      every id, and nothing is changed without saying so.
//
//   4. UNKNOWN FIELDS SURVIVE (formats are additive), and no key from a file
//      can set a prototype on the way through.

import assert from 'node:assert/strict';
import { parseDoc, forFile, emptyDoc, uid, FORMAT, VERSION, type MailDoc, type ParseResult } from '../mail/src/model.ts';
import { Store } from '../mail/src/store.ts';
import { gateRecovery, copyDelay, MAX_RECOVERY_CHARS, AUTOSAVE_MS, COPY_DUTY } from '../mail/src/recoverygate.ts';
import { project, withoutRemote, isRemoteMessage, type RemoteState } from '../mail/src/remote.ts';
import { outgoing } from '../mail/src/outgoing.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
/** an assert.* that reports like ok() instead of stopping the run */
const same = (a: unknown, b: unknown, m: string) => {
  try { assert.deepStrictEqual(a, b); ok(true, m); } catch (e) { ok(false, `${m}\n        ${(e as Error).message.split('\n').slice(0, 6).join('\n        ')}`); }
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const msg = (over: Record<string, unknown> = {}) => ({
  id: 'm1', raw: 'From: a@example.org\r\nSubject: Hi\r\n\r\nHello.\r\n',
  sum: { from: 'a@example.org', fromName: 'A', to: ['b@example.org'], subject: 'Hi', date: 1700000000000,
         snippet: 'Hello.', msgid: '<1@example.org>', refs: [], att: 0, cal: false },
  flags: { seen: true }, labels: [], added: 1700000000001, ...over,
});
/** an event that needs no repair */
const evt = (over: Record<string, unknown> = {}) => ({
  id: 'e1', uid: 'u1@example.org', title: 'Lunch', start: '2026-03-05T12:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, ...over,
});
const base = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  format: FORMAT, version: 1, docId: 'doc-1', title: 'T',
  created: '2026-01-01T00:00:00.000Z', modified: '2026-01-02T00:00:00.000Z',
  accounts: [{ id: 'a-local', kind: 'local', name: 'On this file' }],
  folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', messages: [msg()] }],
  labels: [{ id: 'l1', name: 'Work', color: '#aa0000' }],
  calendars: [{ id: 'c-home', name: 'Calendar', color: '#3B82F6', tz: '', events: [evt()] }],
  rules: [], templates: [], signatures: [], mutes: [], blocks: [], ...over,
});
const parse = (v: unknown): ParseResult => parseDoc(typeof v === 'string' ? v : JSON.stringify(v));
/** parse something that must load */
const load = (v: unknown): { doc: MailDoc; repaired: string[] } => {
  const r = parse(v);
  if (!r.ok) throw new Error(`fixture refused: ${r.err} ${r.detail}`);
  return r;
};
const err = (v: unknown): string => { const r = parse(v); return r.ok ? 'ok' : r.err; };
const said = (rep: string[], re: RegExp) => rep.some((s) => re.test(s));

H('the load contract — an unreadable file never becomes an empty mailbox');
{
  ok(err('') === 'empty', 'an empty block is the ONLY path to a new document');
  ok(err('   \n ') === 'empty', 'whitespace counts as empty');
  ok(err('{not json') === 'json', 'malformed JSON is refused, not a fresh mailbox');
  ok(err('[]') === 'shape' && err('null') === 'shape' && err('"x"') === 'shape' && err('7') === 'shape',
     'JSON that is not an object is refused');
  const slides = parse({ format: 'bento/slides', slides: [] });
  ok(!slides.ok && slides.err === 'format' && /bento\/slides/.test(slides.detail), 'a slides file is refused, and the refusal names what it is');
  ok(err({ title: 'x' }) === 'format', 'an object with no format is refused');
  ok(err({ format: 'bento/enc', v: 1, ct: 'x' }) === 'format', 'an encrypted envelope is refused (bento/mail opens none yet)');
  const newer = parse(base({ version: VERSION + 1 }));
  ok(!newer.ok && newer.err === 'version', 'a NEWER format version is refused');
  ok(!newer.ok && /newer/.test(newer.detail), 'and the refusal says it is newer');
  ok(err(base({ version: 99 })) === 'version', 'any newer version, not only the next');
  ok(parse(base()).ok, 'the current version opens');
  const noVer = load(base({ version: undefined }));
  ok(noVer.doc.version === VERSION && said(noVer.repaired, /version/), 'a missing version is read as 1, and reported');
  const badVer = load(base({ version: '1' }));
  ok(badVer.doc.version === VERSION && said(badVer.repaired, /version/), 'a version that is not a number is read as 1, and reported');
  for (const r of [parse(''), parse('{'), parse('[]'), parse({ format: 'x' }), newer]) {
    ok(!r.ok && typeof r.detail === 'string', `every refusal carries a detail string (${r.ok ? '' : r.err})`);
  }
}

H('round trip — a well-formed document loads with nothing to repair');
{
  const fresh = emptyDoc();
  const r = load(JSON.stringify(fresh));
  same(r.repaired, [], 'parseDoc(JSON.stringify(emptyDoc())) reports no repairs');
  same(r.doc, fresh, 'and returns the same document');
  ok(/^[0-9a-f-]{36}$/.test(fresh.docId), 'emptyDoc mints a docId');
  ok(emptyDoc().docId !== fresh.docId, 'a different one each time');
  same(fresh.accounts, [{ id: 'a-local', kind: 'local', name: 'On this file' }], 'emptyDoc has the one local account');
  same(fresh.folders.map((f) => `${f.id}:${f.role}`),
       ['f-inbox:inbox', 'f-archive:archive', 'f-sent:sent', 'f-drafts:drafts', 'f-trash:trash'], 'and the five folders, ids derived from their roles');
  same(fresh.calendars, [{ id: 'c-home', name: 'Calendar', color: '#3B82F6', tz: '', events: [] }], 'and one calendar');
  ok(fresh.format === FORMAT && fresh.version === VERSION, 'format and version are declared');
  const full = load(base());
  same(full.repaired, [], 'a full, valid document reports no repairs');
  same(full.doc, base(), 'and comes back unchanged');
  const older = load(base({ mutes: undefined, blocks: undefined }));
  same([older.doc.mutes, older.doc.blocks, older.repaired], [[], [], []], 'a file from before mutes and blocks reads both as empty lists, with no repair');
  const lists = load(base({ mutes: [{ key: 'r@x', x: 1 }, { key: 'r@x' }], blocks: [{ address: ' A@B.example ' }] }));
  same([lists.doc.mutes, lists.doc.blocks], [[{ key: 'r@x', x: 1 }], [{ address: 'a@b.example' }]], 'mutes and blocks: a duplicate dropped, an address trimmed and lower case, unknown fields kept');
  ok(lists.repaired.length === 2, `and each repair is reported (${lists.repaired.join('; ')})`);
  ok(/^m-[0-9a-z]{8}$/.test(uid()) && /^x-/.test(uid('x')) && uid() !== uid(), 'uid(prefix) gives a short prefixed id');
}

H('formats are additive — unknown fields are preserved');
{
  const r = load(base({
    future: { a: [1, { b: 2 }] }, flag: true,
    folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', sort: 'date', messages: [msg({ thread: 't9', sum: { ...msg().sum, lang: 'sv' } })] }],
    labels: [{ id: 'l1', name: 'Work', icon: 'star' }],
    calendars: [{ id: 'c1', name: 'C', color: '#000', tz: 'Europe/Stockholm', share: { x: 1 }, events: [evt({ rrule: 'FREQ=DAILY', alarms: [{ before: 'PT5M', m: 5 }], travel: { mins: 20 } })] }],
  }));
  same(r.repaired, [], 'unknown fields are not a repair');
  same(r.doc.future, { a: [1, { b: 2 }] }, 'an unknown top-level object survives');
  ok(r.doc.flag === true, 'an unknown top-level scalar survives');
  const f = r.doc.folders[0] as unknown as Record<string, unknown>;
  ok(f.sort === 'date', 'an unknown folder field survives');
  ok((r.doc.folders[0].messages[0] as unknown as Record<string, unknown>).thread === 't9', 'an unknown message field survives');
  ok((r.doc.folders[0].messages[0].sum as unknown as Record<string, unknown>).lang === 'sv', 'an unknown summary field survives');
  ok((r.doc.labels[0] as unknown as Record<string, unknown>).icon === 'star', 'an unknown label field survives');
  same((r.doc.calendars[0] as unknown as Record<string, unknown>).share, { x: 1 }, 'an unknown calendar field survives');
  same(r.doc.calendars[0].events[0], evt({ rrule: 'FREQ=DAILY', alarms: [{ before: 'PT5M', m: 5 }], travel: { mins: 20 } }), 'an event keeps every field it came with');
  const again = load(JSON.stringify(r.doc));
  same(again.doc, r.doc, 'and all of it survives a second load of what was saved');
}

H('accounts carry descriptors only — no credential rides in a file');
{
  const r = load(base({ accounts: [
    { id: 'a-local', kind: 'local', name: 'On this file' },
    { id: 'a1', kind: 'jmap', name: 'Work', address: 'me@example.org', session: 'https://example.org/jmap', color: '#112233',
      token: 'SECRET-TOKEN', password: 'SECRET-PW', accessToken: 'SECRET-AT', refresh_token: 'SECRET-RT',
      auth: { bearer: 'SECRET-NESTED' }, anythingElse: 'SECRET-OTHER' },
  ] }));
  same(r.doc.accounts[1], { id: 'a1', kind: 'jmap', name: 'Work', address: 'me@example.org', session: 'https://example.org/jmap', color: '#112233' },
       'exactly the descriptor keys survive');
  ok(!/SECRET/.test(JSON.stringify(r.doc)), 'no dropped value is anywhere in the document');
  ok(said(r.repaired, /accounts\[1\].*6 key/), 'the drop is reported, with its count');
  ok(said(r.repaired, /"token"/) && said(r.repaired, /"anythingElse"/), 'by key name');
  ok(!/SECRET/.test(r.repaired.join('\n')), 'and never by value');
  const absent = load(base({ accounts: [{ id: 'a-local', kind: 'local', name: 'x' }, { id: 'a2', kind: 'imap', name: 'N' }] }));
  same(absent.doc.accounts[1], { id: 'a2', kind: 'imap', name: 'N' }, 'optional descriptors that are ABSENT stay absent');
  same(absent.repaired, [], 'and that is not a repair');
  const typed = load(base({ accounts: [{ id: 'a-local', kind: 'local', name: 'x', address: { secret: 'SECRET' }, session: 7 }] }));
  same(typed.doc.accounts[0], { id: 'a-local', kind: 'local', name: 'x' }, 'a descriptor that is not text is dropped, so an object cannot hide under an allowed name');
  const kinds = load(base({ accounts: [{ id: 'a-local', kind: 'local', name: 'x' }, { id: 'a3', kind: 'ftp', name: 'N' }, { kind: 'jmap', name: 'no id' }, 'junk'] }));
  ok(kinds.doc.accounts.length === 1 && kinds.repaired.length === 3, 'an unknown kind, a missing id and a non-object are each dropped and reported');
  for (const kind of ['local', 'jmap', 'graph', 'gmail', 'imap']) {
    ok(load(base({ accounts: [{ id: 'a-local', kind: 'local', name: 'x' }, { id: 'ak', kind, name: 'K' }] })).doc.accounts.length === 2, `kind ${kind} is kept`);
  }
  const noLocal = load(base({ accounts: [{ id: 'a1', kind: 'imap', name: 'N' }] }));
  same(noLocal.doc.accounts[0], { id: 'a-local', kind: 'local', name: 'On this file' }, 'a missing a-local is re-added, first');
  ok(said(noLocal.repaired, /a-local/), 'and reported');
  const css = load(base({ accounts: [{ id: 'a-local', kind: 'local', name: 'x', color: 'red;background:url(//x)' }] }));
  ok(css.doc.accounts[0].color === undefined && said(css.repaired, /colour/), 'a colour that is not a hex colour is dropped');
}

H('prototype keys from a file never land on an object');
{
  // written as text: an object literal would set the prototype instead of making the key
  const proto = '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"prototype":{"polluted":true}}';
  const text = JSON.stringify(base({
    X: 1,
    accounts: [{ id: 'a-local', kind: 'local', name: 'x', Y: 1 }],
    folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', Z: 1, messages: [msg({ W: 1, sum: { ...msg().sum, V: 1 }, flags: { seen: true, U: 1 } })] }],
    labels: [{ id: 'l1', name: 'L', T: 1 }],
    calendars: [{ id: 'c1', name: 'C', color: '#000', tz: '', S: 1, events: [evt({ R: 1, deep: { Q: 1 } })] }],
    rules: [{ P: 1 }], templates: [{ O: 1 }], signatures: [{ N: 1 }], keep: { M: 1, list: [{ L: 1 }] },
  })).replace(/"[L-Z]":1/g, proto.slice(1, -1));
  ok((text.match(/__proto__/g) ?? []).length === 15, 'the fixture carries the keys at every one of 15 places');
  const r = load(text);
  const walk = (v: unknown, path: string, bad: string[]): string[] => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, bad));
    else if (v && typeof v === 'object') {
      if (Object.getPrototypeOf(v) !== Object.prototype) bad.push(`${path}: prototype changed`);
      for (const k of Object.keys(v)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') bad.push(`${path}.${k}`);
        walk((v as Record<string, unknown>)[k], `${path}.${k}`, bad);
      }
    }
    return bad;
  };
  same(walk(r.doc, 'doc', []), [], 'no object in the result has a changed prototype or an own __proto__/constructor/prototype key');
  ok(({} as Record<string, unknown>).polluted === undefined, 'Object.prototype is untouched');
  ok((r.doc.folders[0] as unknown as Record<string, unknown>).polluted === undefined
     && (r.doc.calendars[0].events[0] as Record<string, unknown>).polluted === undefined, 'nothing reads as polluted through a prototype');
  ok(said(r.repaired, /__proto__/), 'the dropped keys are reported');
  ok(!/polluted/.test(JSON.stringify(r.doc)), 'and their values are gone from what would be saved');
  ok(r.doc.folders[0].messages.length === 1 && r.doc.calendars[0].events.length === 1, 'the objects that carried them are otherwise kept');
  const store = new Store(r.doc);
  store.commit((d) => { d.title = 'changed'; });
  store.undo();
  same(walk(store.doc, 'doc', []), [], 'and a store snapshot round trip keeps it that way');
  const deep = `${'{"a":'.repeat(20000)}1${'}'.repeat(20000)}`;
  const d = parseDoc(`{"format":"${FORMAT}","version":1,"deep":${deep}}`);
  ok(d.ok || d.err === 'shape' || d.err === 'json', `hostile nesting is read or refused, never a crash (${d.ok ? 'read' : d.err})`);
}

H('repair — deterministic, reported, and never a silent loss');
{
  const broken = base({
    docId: 'doc-1', title: 7, created: null, modified: undefined,
    accounts: 'nope',
    folders: [
      { name: 'Loose', messages: [
        msg({ id: undefined }), msg({ id: '' }), msg({ id: 'dup' }), msg({ id: 'dup' }),
        msg({ raw: 42 }), msg({ id: 'm9', raw: undefined }), 'junk',
        msg({ id: 'm10', sum: null, flags: 'x', labels: 'y', added: 'z' }),
        msg({ id: 'm11', raw: 'snowman ☃' }),
      ] },
      { id: 'f-a', name: 'A', role: 'archive', messages: {} },
      { id: 'f-a', name: 'A again', messages: [] },
      { id: 'f-b', name: 'Second archive', role: 'archive', messages: [] },
      { id: 'f-c', name: 'Bad role', role: 'outbox', messages: [] },
      { role: 'sent', messages: [] },
      null,
    ],
    labels: [{ id: 'l1', name: 'One' }, { id: 'l1', name: 'Two' }, { name: 'no id' }, { id: 'l2' }, { id: 'l3', name: 'C', color: 'javascript:1' }],
    calendars: [
      { id: 'c1', events: [evt(), evt({ later: true }), { title: 'no id' }, 'junk', { id: 5 }] },
      { id: 'c1', name: 'dup' }, { name: 'no id' },
      { id: 'c2', name: 'N', color: 'blue', tz: 3, events: 'none' },
    ],
    rules: {}, templates: 'x', signatures: null,
  });
  const text = JSON.stringify(broken);
  const a = load(text), b = load(text);
  same(a.doc, b.doc, 'the same bytes give the same document twice, derived ids included');
  same(a.repaired, b.repaired, 'and the same repair report');
  const d = a.doc;
  ok(d.docId === 'doc-1', 'an existing docId is kept');
  ok(d.title === 'Mailbox' && said(a.repaired, /title/), 'a title that is not text is replaced, and reported');
  ok(d.created === '' && d.modified === '' && said(a.repaired, /created/) && said(a.repaired, /modified/), 'dates that are not strings are cleared, never stamped with now');
  same(d.accounts, [{ id: 'a-local', kind: 'local', name: 'On this file' }], 'accounts that is not a list becomes the one local account');
  ok(said(a.repaired, /accounts was not a list/), 'and says so');

  same(d.folders.map((f) => f.id), ['f-inbox', d.folders[1].id, 'f-a', 'f-b', 'f-c', 'f-sent'], 'folders: the inbox re-added first, duplicates and non-objects gone');
  ok(/^f-0-[0-9a-z]+$/.test(d.folders[1].id), `a folder with no id and no role gets a derived one (${d.folders[1].id})`);
  ok(d.folders[5].role === 'sent' && d.folders[5].name === 'Sent', 'a folder with a role and no id or name gets both from the role');
  ok(d.folders[0].role === 'inbox' && d.folders[0].messages.length === 0 && said(a.repaired, /missing inbox/), 'the missing inbox is re-added as f-inbox, and reported');
  ok(d.folders[2].role === 'archive' && d.folders[3].role === undefined && said(a.repaired, /second archive/), 'a second folder claiming a role loses the role, not its mail');
  ok(d.folders[4].role === undefined && said(a.repaired, /unknown role/), 'an unknown role is removed');
  same(d.folders[2].messages, [], 'messages that is not a list becomes an empty one');
  ok(said(a.repaired, /folders\[2\]: dropped, duplicate id "f-a"/), 'a duplicate folder id is dropped keeping the FIRST');
  ok(d.folders[2].name === 'A', '(the first one)');

  const ms = d.folders[1].messages;
  same(ms.map((m) => m.id), [ms[0].id, ms[1].id, 'dup', 'm10'], 'messages: two derived ids, the first duplicate, the repaired one');
  ok(/^m-0-[0-9a-z]+$/.test(ms[0].id) && /^m-1-[0-9a-z]+$/.test(ms[1].id) && ms[0].id !== ms[1].id,
     `a message with no id gets one from its position and Message-ID (${ms[0].id}, ${ms[1].id})`);
  ok(said(a.repaired, /messages\[3\]: dropped, duplicate id "dup"/), 'a duplicate message id is dropped keeping the first');
  ok(said(a.repaired, /messages\[4\]: dropped, no source/) && said(a.repaired, /messages\[5\]: dropped, no source/), 'a message whose raw is not a string is dropped');
  ok(said(a.repaired, /messages\[6\]: dropped, not an object/), 'so is a non-object');
  ok(said(a.repaired, /messages\[8\]: dropped, the source is not a byte string/), 'and one whose raw has a char code above 255');
  same(ms[3], { id: 'm10', raw: msg().raw,
                sum: { from: '', fromName: '', to: [], subject: '', date: 0, snippet: '', msgid: '', refs: [], att: 0, cal: false },
                flags: {}, labels: [], added: 0 }, 'a message with a broken summary, flags, labels and date keeps its source and gets empty ones');
  ok(said(a.repaired, /messages\[7\]: summary missing/), 'reported');

  same(d.labels, [{ id: 'l1', name: 'One' }, { id: 'l2', name: 'l2' }, { id: 'l3', name: 'C' }], 'labels: first duplicate kept, no-id dropped, name defaulted, bad colour dropped');
  same(d.calendars.map((c) => c.id), ['c1', 'c2'], 'calendars: duplicate and no-id dropped');
  same(d.calendars[0], { id: 'c1', name: 'Calendar', color: '#3B82F6', tz: '', events: [evt()] }, 'a calendar gets its defaults; events keep the first of a duplicate id and drop what has no string id');
  same(d.calendars[1], { id: 'c2', name: 'N', color: '#3B82F6', tz: '', events: [] }, 'a colour that is not hex, a tz that is not text and events that is not a list are all repaired');
  same([d.rules, d.templates, d.signatures], [[], [], []], 'rules, templates and signatures that are not lists become empty ones');
  ok(said(a.repaired, /rules was not a list/) && said(a.repaired, /templates was not a list/) && said(a.repaired, /signatures was not a list/), 'each reported');

  const healed = load(JSON.stringify(d));
  same(healed.repaired.filter((s) => !/created|modified/.test(s)), [], 'a repaired document, saved and reopened, needs no further repair');
  same(healed.doc, d, 'and is unchanged by it: repair is idempotent');

  const sum = load(base({ folders: [{ id: 'f-inbox', name: 'I', role: 'inbox', messages: [
    msg({ sum: { from: 1, fromName: null, to: ['a', 2, 'b'], subject: {}, date: 'x', snippet: [], msgid: 5, refs: 'r', att: -3.5, cal: 'yes' } })] }] }));
  same(sum.doc.folders[0].messages[0].sum, { from: '', fromName: '', to: ['a', 'b'], subject: '', date: 0, snippet: '', msgid: '', refs: [], att: 0, cal: false },
       'summary fields: strings only where strings are expected, numbers finite and non-negative');
  const flags = load(base({ folders: [{ id: 'f-inbox', name: 'I', role: 'inbox', messages: [msg({ flags: { seen: false, star: 1, answered: true, other: true } })] }] }));
  same(flags.doc.folders[0].messages[0].flags, { seen: false, answered: true }, 'flags: the four known ones, booleans only');
  const bin = load(base({ folders: [{ id: 'f-inbox', name: 'I', role: 'inbox', messages: [msg({ raw: 'café \u0000ÿ' })] }] }));
  ok(bin.doc.folders[0].messages[0].raw === 'café \u0000ÿ' && bin.repaired.length === 0, 'a source using the whole 0..255 range is kept exactly');

  const stray = load(base({ folders: [{ id: 'f-inbox', name: 'Inbox', messages: [msg()] }] }));
  ok(stray.doc.folders.length === 1 && stray.doc.folders[0].role === 'inbox' && stray.doc.folders[0].messages.length === 1,
     'an f-inbox that lost its role gets it back, rather than a second, empty inbox beside it');
  const clash = load(base({ folders: [{ id: 'f-inbox', name: 'Odd', role: 'trash', messages: [] }] }));
  same(clash.doc.folders.map((f) => `${f.id}:${f.role}`), ['f-inbox~:inbox', 'f-inbox:trash'], 'a re-added inbox never takes an id that is in use');
  const collide = load(base({ folders: [{ id: 'f-inbox', name: 'I', role: 'inbox', messages: [msg({ id: undefined, sum: { ...msg().sum, msgid: '' } }), msg({ id: `m-0-${(0x811c9dc5).toString(36)}` })] }] }));
  const ids = collide.doc.folders[0].messages.map((m) => m.id);
  ok(ids.length === 2 && ids[0] !== ids[1] && ids[0].endsWith('~'), `a derived id never takes one a later message really has (${ids.join(', ')})`);

  const minted = load(base({ docId: undefined }));
  ok(/^[0-9a-f-]{36}$/.test(minted.doc.docId) && said(minted.repaired, /docId/), 'a missing docId is minted, and reported');
  ok(load(base({ docId: '' })).doc.docId !== '', 'an empty docId counts as missing');
  const noLists = load({ format: FORMAT, version: 1, docId: 'd', title: 'T', created: 'c', modified: 'm' });
  ok(noLists.doc.folders.length === 1 && noLists.doc.accounts.length === 1 && noLists.doc.calendars.length === 0, 'a document with its lists ABSENT loads: an inbox, the local account, no calendar');
  ok(noLists.repaired.length === 9, `and reports each absent list and each re-add (${noLists.repaired.length})`);
}

H('events — wall time, a zone and both ids, or the event is not kept');
{
  const cal = (events: unknown[]) => load(base({ calendars: [{ id: 'c1', name: 'C', color: '#000', tz: '', events }] }));
  const one = (over: Record<string, unknown>) => cal([evt(over)]);

  const clean = one({});
  same(clean.repaired, [], 'a complete event is not a repair');
  same(clean.doc.calendars[0].events[0], evt(), 'and loads exactly as written');
  const full = evt({
    rrule: 'FREQ=WEEKLY;BYDAY=TH', exdates: ['2026-03-12T12:00'], rdates: ['2026-03-14T09:00'],
    overrides: { '2026-03-19T12:00': { start: '2026-03-19T13:00', title: 'Late lunch' } },
    location: 'Room 4', notes: 'Bring\nthe plan', url: 'https://example.org/x', status: 'tentative', stamp: '2026-03-01T08:00',
    organizer: { addr: 'ana@example.org', name: 'Ana' },
    attendees: [{ addr: 'bo@example.org', name: 'Bo', status: 'accepted', role: 'REQ-PARTICIPANT', rsvp: true }],
    alarms: [{ before: 'PT10M' }], x: [['X-COLOR', 'red']],
  });
  const kept = cal([full]);
  same(kept.repaired, [], 'an event using every field the engine has is not a repair');
  same(kept.doc.calendars[0].events[0], full, 'and every one of them comes through');

  same(one({ start: '2026-03-05', allDay: true, dur: 'P1D', tz: '' }).doc.calendars[0].events[0].start, '2026-03-05', 'a date is a start');
  for (const [start, why] of [
    ['2026-03-05T12:00:00', 'seconds'], ['2026-03-05T12:00Z', 'a Z'], ['20260305T120000', 'the basic form'], ['2026-13-05', 'month 13'],
    ['2026-03-05T24:00', 'hour 24'], ['2026-3-5', 'no padding'], ['', 'empty'], [' 2026-03-05', 'a leading space'], ['2026-03-05\n', 'a trailing newline'],
  ] as const) {
    const r = one({ start });
    ok(r.doc.calendars[0].events.length === 0 && said(r.repaired, /events\[0\]: dropped, start is not a date/), `a start with ${why} is not a wall time: dropped, reported`);
  }
  for (const k of ['uid', 'start', 'tz', 'dur'] as const) {
    const absent = one({ [k]: undefined });
    ok(absent.doc.calendars[0].events.length === 0 && said(absent.repaired, new RegExp(`events\\[0\\]: dropped, ${k} was not text`)), `an event with ${k} ABSENT is dropped, reported`);
    const wrong = one({ [k]: 7 });
    ok(wrong.doc.calendars[0].events.length === 0 && said(wrong.repaired, new RegExp(`dropped, ${k} was not text`)), `and with ${k} a number`);
  }
  ok(one({ uid: '' }).doc.calendars[0].events.length === 0, 'an empty uid is no uid');
  ok(one({ tz: '' }).doc.calendars[0].events.length === 1 && one({ tz: '' }).repaired.length === 0, 'an EMPTY zone is a floating event, kept');
  const two = one({ uid: undefined, dur: undefined });
  ok(said(two.repaired, /dropped, uid, dur were not text/), 'what is missing is named, all of it');

  const noSeq = one({ seq: undefined });
  ok(noSeq.doc.calendars[0].events[0].seq === 0 && said(noSeq.repaired, /events\[0\]: seq set to 0/), 'seq ABSENT becomes 0, reported');
  ok(one({ seq: '3' }).doc.calendars[0].events[0].seq === 0 && one({ seq: -1 }).doc.calendars[0].events[0].seq === 0
     && one({ seq: 1 / 0 }).doc.calendars[0].events[0].seq === 0, 'a seq that is text, negative or not finite becomes 0');
  ok(one({ seq: 4 }).doc.calendars[0].events[0].seq === 4 && one({ seq: 4 }).repaired.length === 0, 'a real seq is kept');
  const noTitle = one({ title: undefined });
  ok(noTitle.doc.calendars[0].events[0].title === '' && said(noTitle.repaired, /title set to empty/), 'title ABSENT becomes empty, reported');
  ok(one({ title: 5 }).doc.calendars[0].events[0].title === '', 'and a title that is not text');
  const dayForm = one({ allDay: undefined, start: '2026-03-05', dur: 'P1D' });
  ok(dayForm.doc.calendars[0].events[0].allDay === true && said(dayForm.repaired, /allDay read from the start \(true\)/), 'allDay ABSENT on a date start is read as all-day, reported');
  const timeForm = one({ allDay: undefined });
  ok(timeForm.doc.calendars[0].events[0].allDay === false && said(timeForm.repaired, /allDay read from the start \(false\)/), 'and on a date-and-time start as timed');
  ok(one({ allDay: 'yes' }).doc.calendars[0].events[0].allDay === false, 'an allDay that is not a boolean is read from the start too');
  const three = one({ seq: undefined, title: undefined, allDay: undefined });
  ok(three.repaired.length === 1 && /title set to empty; allDay read from the start \(false\); seq set to 0/.test(three.repaired[0]), 'one event, one report line, every repair in it');

  const wrong = one({ rrule: 5, exdates: 'x', rdates: {}, overrides: [], location: 1, notes: false, url: {}, status: 'maybe', stamp: 2,
                      organizer: 'ana', attendees: 'everyone', alarms: {}, x: 'y' });
  same(wrong.doc.calendars[0].events[0], evt(), 'a known optional field of the wrong type is dropped, the event kept');
  ok(said(wrong.repaired, /dropped rrule, location, notes, url, stamp, exdates, rdates, status, overrides, organizer, attendees, alarms, x of the wrong type/), 'each named');
  const inner = one({
    exdates: ['2026-03-12T12:00', 5, null], overrides: { a: 'no', '2026-03-19T12:00': { start: 5, title: 'T', status: 'cancelled', other: 1 } },
    attendees: [{ addr: 'a@example.org' }, { name: 'no address' }, 'junk', { addr: 'b@example.org', name: 4, status: 'maybe', rsvp: 'yes', badge: 'vip' }],
    alarms: [{ before: 'PT5M' }, { before: 5 }, 'x'], x: [['A', 'b'], ['A'], ['A', 1], 'x'],
  }).doc.calendars[0].events[0];
  same(inner.exdates, ['2026-03-12T12:00'], 'exdates: text only');
  same(inner.overrides, { '2026-03-19T12:00': { title: 'T', status: 'cancelled' } }, 'overrides: objects only, their known fields only, of the right type');
  same(inner.attendees, [{ addr: 'a@example.org', name: '', status: 'needs-action' }, { addr: 'b@example.org', name: '', status: 'needs-action', badge: 'vip' }],
       'attendees: an address is required; name and status get defaults; an unknown field rides along');
  same([inner.alarms, inner.x], [[{ before: 'PT5M' }], [['A', 'b']]], 'alarms and x keep their well-formed entries');

  const unknown = one({ color: '#ff0000', travel: { mins: 20, via: ['S1'] } }).doc.calendars[0].events[0] as unknown as Record<string, unknown>;
  same([unknown.color, unknown.travel], ['#ff0000', { mins: 20, via: ['S1'] }], 'unknown keys on an event are preserved');
  const text = JSON.stringify(base({ calendars: [{ id: 'c1', name: 'C', color: '#000', tz: '', events: [evt({
    A: 1, overrides: { B: 1, '2026-03-19T12:00': { title: 'T' } }, attendees: [{ addr: 'a@example.org', C: 1 }], alarms: [{ before: 'PT5M', D: 1 }],
  })] }] })).replace(/"[A-D]":1/g, '"__proto__":{"polluted":true},"constructor":{"polluted":true}');
  ok((text.match(/__proto__/g) ?? []).length === 4, 'the fixture carries __proto__ and constructor on the event, its overrides, an attendee and an alarm');
  const hostile = load(text);
  const hev = hostile.doc.calendars[0].events[0];
  ok(!/polluted|__proto__|constructor/.test(JSON.stringify(hev)) && Object.getPrototypeOf(hev) === Object.prototype
     && Object.getPrototypeOf(hev.overrides) === Object.prototype && Object.getPrototypeOf(hev.attendees![0]) === Object.prototype
     && ({} as Record<string, unknown>).polluted === undefined, '__proto__ and constructor keys are never copied, at any of the four');
  ok(said(hostile.repaired, /__proto__/), 'and are reported');

  const many = cal([evt(), evt({ id: 'e2', start: 'tomorrow' }), evt({ id: 'e3', uid: 'u3@example.org' }), evt({ id: 'e2', uid: 'u2@example.org' })]);
  same(many.doc.calendars[0].events.map((e) => e.id), ['e1', 'e3', 'e2'], 'a dropped event does not hold its id: a later, valid event with that id is kept');
  const healed = load(JSON.stringify(three.doc));
  same([healed.repaired, healed.doc], [[], three.doc], 'a repaired event, saved and reopened, needs no further repair');
}

H('snooze, reminder, Reply later and came-back — additive fields on a message');
{
  const marks = {
    snooze: { wall: '2026-12-22T09:00', tz: 'America/New_York', set: 1766344200000 },
    remind: { wall: '2026-12-28T08:00', tz: 'Europe/Lisbon', set: 1766344200000 },
    later: { set: 1766344200001 },
    back: { why: 'snooze', at: 1766412000000 },
  };
  const r = load(base({ folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', messages: [msg(marks), msg({ id: 'm2' })] }] }));
  const [m, plain] = r.doc.folders[0].messages;
  same(r.repaired, [], 'well-formed marks need no repair');
  same({ snooze: m.snooze, remind: m.remind, later: m.later, back: m.back }, marks, 'and are read exactly: wall time, zone, when set');
  ok(!('snooze' in plain) && !('remind' in plain) && !('later' in plain) && !('back' in plain), 'a message without them gets no empty keys');
  const again = load(JSON.stringify(r.doc));
  same(again.doc.folders[0].messages[0], m, 'saved and reopened, unchanged');

  const newer = load(base({ folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', messages: [msg({
    snooze: { ...marks.snooze, repeat: 'weekly' }, back: { why: 'followup', at: 5, by: 'rule' }, nudge: { wall: '2027-01-01T08:00' },
  })] }] }));
  const n = newer.doc.folders[0].messages[0] as unknown as Record<string, Record<string, unknown>>;
  ok(n.snooze.repeat === 'weekly' && n.back.by === 'rule' && n.back.why === 'followup' && n.nudge.wall === '2027-01-01T08:00' && newer.repaired.length === 0,
    'what a newer build adds inside them, a reason this build does not know, and a sibling field all ride along');

  const bad = load(base({ folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', messages: [msg({
    snooze: { wall: 'tomorrow', tz: 'America/New_York', set: 1 },
    remind: { wall: '2026-12-28T08:00', set: 1 },
    later: true,
    back: { at: 5 },
  }), msg({ id: 'm2', snooze: { wall: '2026-12-22T09:00', tz: 'UTC' }, later: {}, back: { why: 'remind', at: -1 } })] }] }));
  const [b1, b2] = bad.doc.folders[0].messages;
  ok(!b1.snooze && !b1.remind && !b1.later && !b1.back, 'a snooze that is not a wall time, a reminder with no zone, a Reply later that is not an object and a marker with no reason are dropped');
  ok(said(bad.repaired, /messages\[0\]: dropped a snooze/) && said(bad.repaired, /messages\[0\]: dropped a remind/)
    && said(bad.repaired, /messages\[0\]: dropped a Reply later/) && said(bad.repaired, /messages\[0\]: dropped a came-back/), 'each reported');
  same([b2.snooze?.set, b2.later?.set, b2.back?.at], [0, 0, 0], 'a missing or broken time it was set is read as 0');
  ok(said(bad.repaired, /messages\[1\]: snooze had no time it was set/) && said(bad.repaired, /messages\[1\]: back had no time/), 'and reported');
  same(load(JSON.stringify(JSON.parse(JSON.stringify(bad.doc)))).repaired, [], 'repaired, saved and reopened: nothing further');
  same(parse(base({ folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', messages: [msg({ snooze: { wall: 'x', tz: 'y' } })] }] })),
    parse(base({ folders: [{ id: 'f-inbox', name: 'Inbox', role: 'inbox', messages: [msg({ snooze: { wall: 'x', tz: 'y' } })] }] })), 'the same bytes repair the same way');
  const st = new Store(r.doc);
  st.commit((d) => { delete d.folders[0].messages[0].snooze; }, 'Unsnooze');
  st.undo();
  same(st.doc.folders[0].messages[0].snooze, marks.snooze, 'undo brings a snooze back whole');
}

H('the store — one step per commit, content undone, identity kept');
{
  const store = new Store(load(base()).doc);
  const seen: string[] = [];
  const off = store.on((_d, why) => seen.push(why));
  ok(!store.dirty && !store.canUndo && !store.canRedo, 'a new store is clean, with nothing to undo');
  store.commit((d) => { d.title = 'One'; }, 'Rename');
  ok(store.doc.title === 'One' && store.dirty && store.canUndo && store.undoLabel === 'Rename', 'commit mutates, marks dirty, and names its undo step');
  ok(store.doc.modified !== '2026-01-02T00:00:00.000Z' && !Number.isNaN(Date.parse(store.doc.modified)), 'commit bumps modified');
  const raw = store.doc.folders[0].messages[0].raw;
  store.commit((d) => { d.folders[0].messages[0].flags.star = true; });
  ok(store.undo() && store.doc.folders[0].messages[0].flags.star === undefined && store.doc.title === 'One', 'undo takes back exactly the last commit');
  ok(store.redo() && store.doc.folders[0].messages[0].flags.star === true, 'redo reapplies it');
  ok(store.doc.folders[0].messages[0].raw === raw, 'a message source comes through undo and redo intact');
  store.undo(); store.undo();
  ok(store.doc.title === 'T' && !store.canUndo && store.canRedo && !store.undo(), 'undo to the start, and no further');
  store.commit((d) => { d.title = 'Fork'; });
  ok(!store.canRedo, 'a new commit clears redo');
  store.markSaved();
  ok(!store.dirty, 'markSaved clears dirty');
  const rev = store.rev;
  store.commit((d) => { d.title = 'During the write'; });
  store.markSaved(rev);
  ok(store.dirty, 'a save that began before an edit does not mark that edit saved');
  store.markSaved(store.rev);
  let threw = false;
  try { store.commit((d) => { d.title = 'half'; throw new Error('boom'); }); } catch { threw = true; }
  ok(threw && store.doc.title === 'During the write' && !store.dirty, 'a mutator that throws leaves the document, the undo stack and the dirty flag as they were');
  const other = load(base({ docId: 'doc-2', title: 'Other' })).doc;
  store.replace(other);
  ok(store.doc.docId === 'doc-2' && store.dirty, 'replace swaps the whole document in');
  store.undo();
  ok(store.doc.title === 'During the write' && store.doc.docId === 'doc-2', 'undoing a replace brings back the CONTENT; identity stays the live document\'s');
  off();
  const n = seen.length;
  store.commit((d) => { d.title = 'unheard'; });
  ok(seen.length === n && seen.includes('commit') && seen.includes('undo') && seen.includes('redo') && seen.includes('replace') && seen.includes('saved'),
     'listeners hear every kind of change, until they unsubscribe');
  const big = new Store(load(base()).doc);
  for (let i = 0; i < 150; i++) big.commit((d) => { d.title = `t${i}`; });
  let depth = 0; while (big.undo()) depth++;
  ok(depth === 100 && big.doc.title === 't49', `undo depth is capped (${depth})`);
}

H('saved searches (doc.views) — additive, repaired, reported');
{
  const older = load(base());
  ok(!('views' in older.doc) && older.repaired.length === 0, 'a file from before saved searches opens with no views field and nothing to repair');
  same(load(JSON.stringify(older.doc)).doc, base(), 'and round-trips unchanged: no views field is invented');
  ok(!('views' in emptyDoc()), 'a new mailbox has none either');
  const views = [
    { id: 'v1', name: 'Receipts', query: 'from:shop has:attachment', pinned: true, x: { y: [1] } },
    { id: 'v2', name: 'Unread', query: 'is:unread' },
  ];
  const good = load(base({ views }));
  same(good.repaired, [], 'well-formed saved searches are not a repair');
  same(good.doc.views, views, 'and come back as written, unknown fields included');
  same(load(JSON.stringify(good.doc)).doc.views, views, 'and survive a save and a second load');
  const bad = load(base({ views: [
    'x', { id: 'a', name: 'No query' }, { id: 'b', name: 'Empty', query: '   ' }, { name: 'Derived', query: 'is:starred' },
    { id: 'v2', name: 7, query: 'label:work' }, { id: 'v2', name: 'Dup', query: 'is:unread' }, { id: 'ok', name: 'Fine', query: 'in:sent', __proto__x: 1 },
  ] }));
  const ids = (bad.doc.views ?? []).map((v) => v.id);
  ok(ids.length === 3 && /^v-3-/.test(ids[0]) && ids[1] === 'v2' && ids[2] === 'ok', `invalid entries are dropped, a missing id derived (${JSON.stringify(ids)})`);
  ok(said(bad.repaired, /views\[0\]: dropped, not an object/) && said(bad.repaired, /views\[1\]: dropped, no query/) && said(bad.repaired, /views\[2\]: dropped, no query/), 'each drop reported');
  ok(said(bad.repaired, /views\[3\]: no id, derived/) && said(bad.repaired, /views\[5\]: dropped, duplicate id "v2"/), 'the derived id and the duplicate too');
  ok(bad.doc.views![1].name === 'label:work' && said(bad.repaired, /views\[4\]: name was not text/), 'a name that is not text becomes the query, reported');
  const blank = load(base({ views: [{ id: 'b1', name: '   ', query: 'is:unread' }] }));
  ok(blank.doc.views?.[0]?.name === 'is:unread' && said(blank.repaired, /views\[0\]: name was empty, set to the query/), 'a blank name becomes the query, reported: no saved search shows as an empty button');
  same(load(base({ views: [{ name: 'Derived', query: 'is:starred' }] })).doc.views, load(base({ views: [{ name: 'Derived', query: 'is:starred' }] })).doc.views, 'the derived id is the same on every read');
  const notList = load(base({ views: { a: 1 } }));
  ok(Array.isArray(notList.doc.views) && notList.doc.views.length === 0 && said(notList.repaired, /views was not a list/), 'views that is not a list reads as empty, reported');
  const proto = load(JSON.parse('{"format":"bento/mail","version":1,"docId":"d","title":"T","created":"","modified":"","views":[{"id":"p","name":"P","query":"x","__proto__":{"polluted":1}}]}'));
  ok(!Object.prototype.hasOwnProperty.call(proto.doc.views![0], '__proto__') && (proto.doc.views![0] as Record<string, unknown>).polluted === undefined, 'a __proto__ key on a saved search is dropped');
  const store = new Store(load(base()).doc);
  store.commit((d) => { d.views = [{ id: 'v9', name: 'N', query: 'is:unread' }]; }, 'Save search');
  ok(store.undoLabel === 'Save search' && store.undo() && !('views' in store.doc), 'saving one is a named commit, and undo takes it back');
}

{
  // What may be WRITTEN: the same allowlist on the way out.
  const doc = load(base()).doc;
  const planted = { id: 'acc-x', kind: 'jmap', name: 'Work', session: 'https://mail.example/jmap/session', token: 'SECRET-1', deep: { refreshToken: 'SECRET-2' } };
  doc.accounts.push(planted as unknown as MailDoc['accounts'][number]);
  const out = forFile(doc);
  ok(JSON.stringify(doc).includes('SECRET-1') && !/SECRET/.test(JSON.stringify(out)), 'a credential put on an account in memory is not in what is written');
  ok(JSON.stringify(out.accounts.at(-1)) === JSON.stringify({ id: 'acc-x', kind: 'jmap', name: 'Work', session: 'https://mail.example/jmap/session' }) && out.docId === doc.docId && out.folders === doc.folders,
    'the account keeps its descriptor and the rest of the document is untouched');
  for (const session of ['https://me:SECRET@mail.example/s', 'https://mail.example/s?access_token=SECRET', 'https://mail.example/s#token=SECRET']) {
    const r = load(base({ accounts: [{ id: 'a1', kind: 'jmap', name: 'Work', session }] }));
    ok(!JSON.stringify(r.doc).includes('SECRET') && !r.repaired.join().includes('SECRET') && r.repaired.some((m) => /carries a sign-in/.test(m)), `a session address with a sign-in in it is dropped and never quoted (${session.replace('SECRET', '…')})`);
  }
}

H('a crash-recovery copy is gated before it may replace the open mailbox (recoverygate.ts)');
{
  const live = load(base()).doc;
  const copyOf = (d: MailDoc) => JSON.stringify(forFile(d));
  ok(!gateRecovery(copyOf(live), live).ok, 'a copy that reads as exactly the open mailbox is not offered');
  const edited = structuredClone(live);
  edited.title = 'Edited before the crash';
  const g = gateRecovery(copyOf(edited), live);
  ok(g.ok && g.doc.title === 'Edited before the crash' && g.doc.docId === live.docId, 'a copy that differs is offered, as this mailbox');
  ok(!gateRecovery(copyOf({ ...edited, docId: 'd-someone-else' }), live).ok, 'a copy of ANOTHER mailbox, whatever key it was filed under, is refused');
  ok(!gateRecovery(copyOf({ ...edited, version: VERSION + 1 }), live).ok, 'a copy written by a newer format version is refused, as a file would be');
  ok(!gateRecovery('{"format":"bento/mail",', live).ok && !gateRecovery({}, live).ok, 'a copy that is not a document is refused');
  ok(!gateRecovery('   ', live).ok, 'an empty copy is refused (it is never a new mailbox)');
  ok(!gateRecovery(' '.repeat(MAX_RECOVERY_CHARS + 1), live).ok, 'and so is one over the size bound, before it is parsed');
  const withCap = JSON.parse(copyOf(edited)) as Record<string, unknown>;
  withCap.readonly = true; withCap.template = true;
  const capped = gateRecovery(JSON.stringify(withCap), live);
  ok(capped.ok && !('readonly' in capped.doc) && !('template' in capped.doc), 'identity and capability come from the open mailbox, never the copy');
  const unknown = gateRecovery(JSON.stringify({ ...JSON.parse(copyOf(edited)), 'x-later': { kept: 1 } }), live);
  ok(unknown.ok && JSON.stringify((unknown.doc as unknown as Record<string, unknown>)['x-later']) === '{"kept":1}', 'a field this build does not know survives a restore (additive)');
}

H('recovery copies are paced by what they cost (recoverygate.ts copyDelay)');
{
  // A copy is the whole mailbox through outgoing(), then written: about a
  // second on a 180 MB one. Made 2 s after every edit (and reading a message
  // is an edit: it marks it read), that froze the page every few messages.
  ok(copyDelay(0, 0) === AUTOSAVE_MS, 'the first copy waits only for the quiet time after an edit');
  ok(copyDelay(5, 0) === AUTOSAVE_MS, 'a cheap copy (a small mailbox) changes nothing');
  ok(copyDelay(1000, 0) === 1000 * COPY_DUTY, 'a copy that took a second is not repeated for twenty seconds');
  ok(copyDelay(1000, 15_000) === 5000, 'counted from when it ended');
  ok(copyDelay(1000, 60_000) === AUTOSAVE_MS, 'and long after, only the quiet time again');
  ok([NaN, -1, Infinity].every((x) => copyDelay(x, x) === AUTOSAVE_MS), 'a nonsense measurement falls back to the quiet time');
  // the duty cycle: over a run of back-to-back edits, copies take at most 1/COPY_DUTY of the time
  let now = 0, busy = 0, end = -1e9, cost = 800;
  for (let i = 0; i < 50; i++) { now += copyDelay(cost, now - end); busy += cost; now += cost; end = now; }
  ok(busy / now <= 1 / COPY_DUTY + 1e-9, `copies take at most 1/${COPY_DUTY} of the time (${(100 * busy / now).toFixed(1)}%)`);
}

{
  H('mail synced from an account is shown, and never written');
  const doc = load(base()).doc;
  const local = JSON.stringify(forFile(doc));
  const sum = msg().sum;
  const st = (mail: Array<{ id: string; boxes: string[]; seen?: boolean }>): RemoteState => ({
    accountId: 'a-work',
    boxes: [{ id: 'B-in', name: 'Inbox', role: 'inbox', parentId: null, sort: 1 }, { id: 'B-arc', name: 'Archive', role: 'archive', parentId: null, sort: 2 },
            { id: 'B-p', name: 'Projects', role: '', parentId: 'B-arc', sort: 3 }],
    mail: mail.map((m) => ({ id: m.id, mailboxIds: m.boxes, flags: { seen: !!m.seen }, sum: { ...sum, subject: m.id }, raw: `Subject: ${m.id}\r\n\r\nx\r\n`, receivedAt: 5 })),
  });
  const where = (d: MailDoc, id: string) => d.folders.find((f) => f.messages.some((m) => m.id === `r:a-work:${id}`));
  const store = new Store(doc);
  store.project((d) => project(d, [st([{ id: 'E1', boxes: ['B-in'] }, { id: 'E2', boxes: ['B-p', 'B-arc'] }, { id: 'E3', boxes: ['B-in', 'B-arc'] }])]));
  ok(where(store.doc, 'E1')?.role === 'inbox' && where(store.doc, 'E3')?.role === 'inbox' && where(store.doc, 'E2')?.name === 'Projects',
    'by role into the document\'s own folders; a mailbox with no role is a folder; the inbox wins over the archive');
  ok(!store.dirty && !store.canUndo, 'putting it in is not an edit: no undo step, not unsaved');
  ok(JSON.stringify(outgoing('doc', store.doc)) === local, 'what is written is the document as it was, byte for byte: no synced mail, no folder made for it');
  store.commit((d) => { const f = where(d, 'E1')!; const m = f.messages.find((x) => x.id === 'r:a-work:E1')!; f.messages = f.messages.filter((x) => x !== m); d.folders.find((x) => x.role === 'archive')!.messages.push(m); }, 'Archive');
  store.project((d) => project(d, [st([{ id: 'E1', boxes: ['B-in'] }, { id: 'E2', boxes: ['B-p', 'B-arc'] }, { id: 'E3', boxes: ['B-arc'], seen: true }])]));
  ok(where(store.doc, 'E1')?.role === 'archive', 'a sync leaves a message where the person filed it here');
  ok(where(store.doc, 'E3')?.role === 'archive' && store.doc.folders.flatMap((f) => f.messages).find((m) => m.id === 'r:a-work:E3')?.flags.seen === true, 'and follows the server\'s own moves and flags');
  ok(JSON.stringify({ ...outgoing('doc', store.doc), modified: '' }) === JSON.stringify({ ...JSON.parse(local), modified: '' }), 'still nothing of it in what is written, after an edit to it');
  store.project((d) => project(d, []));
  ok(!store.doc.folders.some((f) => f.messages.some((m) => isRemoteMessage(m.id))) && !store.doc.folders.some((f) => f.name === 'Projects'), 'an account gone takes its mail and its folders out of view');
  store.undo();
  ok(store.doc.folders.some((f) => f.messages.some((m) => m.id === 'r:a-work:E1')) && JSON.stringify({ ...outgoing('doc', store.doc), modified: '' }) === JSON.stringify({ ...JSON.parse(local), modified: '' }),
    'an undo that brings back a snapshot holding synced mail: still recognised, still not written');
  const plain = load(base()).doc;
  same(withoutRemote(plain), plain, 'a document with nothing synced is written as it is');
}

H('conversation annotations (doc.threads) are additive and repaired deterministically');
{
  const fresh = load(base());
  ok(!('threads' in fresh.doc) && fresh.repaired.length === 0, 'a file written before annotations reads with none, and no repair');
  ok(!('threads' in emptyDoc()), 'a new mailbox starts with none, so it is written as before');
  const good = [{ key: 'a1@example.org', note: 'Call Ana', subject: 'Budget', merge: ['c1@example.org'], pinnedBy: { who: 'x' } }];
  const r = load(base({ threads: good }));
  same(r.repaired, [], 'a well-formed entry needs no repair');
  same(r.doc.threads, good, 'its note, subject, merges and an unknown field all survive');
  same(JSON.parse(JSON.stringify(forFile(r.doc))).threads, good, 'and are written back as they were');
  const messy = [
    'not an object', { note: 'no key' }, { key: '' },
    { key: 'k1', note: 7, subject: ['x'], merge: 'k2' },
    { key: 'k2', merge: ['k3', 4, '', 'k3', 'k2'] },
    { key: 'k1', note: 'second', subject: 'S', merge: ['k9'], extra: 1 },
    { key: 'k1', note: 'third' },
  ];
  const a = load(base({ threads: messy })), b = load(base({ threads: messy }));
  same(a.doc.threads, b.doc.threads, 'the same bytes give the same annotations');
  same(a.repaired, b.repaired, 'and the same report');
  same(a.doc.threads, [
    { key: 'k1', note: 'second\n\nthird', subject: 'S', merge: ['k9'], extra: 1 },
    { key: 'k2', merge: ['k3'] },
  ], 'entries with no key go; wrong types go; a second entry for a key is folded into the first, notes joined; merges are keys, once, never the entry itself');
  ok(a.repaired.length === 7 && a.repaired.every((m) => /^threads\[\d\]/.test(m)), `every repair is reported, by position (${a.repaired.length})`);
  const notList = load(base({ threads: { key: 'x' } }));
  ok(notList.doc.threads?.length === 0 && notList.repaired.some((m) => /threads was not a list/.test(m)), 'a threads field that is not a list reads as empty, reported');
  const proto = load(JSON.parse('{"format":"bento/mail","version":1,"docId":"d","title":"t","created":"","modified":"","accounts":[],"folders":[],"labels":[],"calendars":[],"rules":[],"templates":[],"signatures":[],"threads":[{"key":"k","__proto__":{"polluted":1},"x":{"__proto__":{"polluted":2}}}]}'));
  ok((proto.doc.threads![0] as Record<string, unknown>).polluted === undefined && ({} as Record<string, unknown>).polluted === undefined, 'no key in an annotation can set a prototype');
  const store = new Store(load(base({ threads: good })).doc);
  store.commit((d) => { d.threads![0].note = 'changed'; }, 'Edit note');
  store.undo();
  ok(store.doc.threads![0].note === 'Call Ana', 'undo restores an annotation');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
