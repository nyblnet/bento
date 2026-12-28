// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// HANDOVER: some conversations of this mailbox as a NEW mailbox of their own,
// one file that opens anywhere with the reader in it (a case for a lawyer,
// a client's project for whoever takes it over, a trip).
//
// What the new document holds, and why:
//
//   - Exactly the messages of the chosen conversations, as stored objects
//     copied field by field: the source (`raw`) is the same string, byte for
//     byte, flags and labels as they are, and fields this version does not
//     know ride along (formats are additive). Except the owner's own plans for
//     them: snooze, reminder and Reply later stay behind.
//   - The folders those messages are filed in, with their ids, names and
//     roles, and every role folder of the source even when empty, so the new
//     file opens with the folders a mailbox has and parseDoc repairs nothing.
//   - Only the labels a kept message uses.
//   - A NEW docId (docs/PLATFORM.md §3: a copy that is a different document
//     is the one sanctioned way an id changes). The caller mints it, so the
//     function stays deterministic: the same input gives the same output.
//   - NO accounts but the one every file has (the local one, a descriptor
//     with nothing behind it): where the mail came from is not handed over.
//   - Calendars only when asked, and then only the events an invitation in a
//     kept message is about (matched by UID), in the calendars they are in.
//     Otherwise one empty calendar, as a new file has.
//   - Rules, templates and signatures only when asked.
//   - None of the source's other top-level fields. They belong to that
//     document (sharing, modes, recovery bookkeeping), and an unknown one
//     could be a capability; a new document starts without them.
//
// Pure: no DOM, so the rig runs it under node. Nothing written here leaves
// the app; the caller sends the result through outgoing() before any bytes.

import {
  FORMAT, VERSION, LOCAL_ACCOUNT_ID, DEFAULT_CALENDAR_COLOR,
  type MailDoc, type Folder, type StoredMessage, type Calendar, type Label,
} from './model.ts';
import { buildThreads } from './thread.ts';
import { joinsOf } from './annotations.ts';
import { isRemoteFolder, isRemoteMessage } from './remote.ts';
import { parseMessage } from './mime.ts';
import { parseIcs } from './ical.ts';

export interface HandoverOptions {
  /** the new document's id: fresh, never the source's (the caller mints it) */
  docId: string;
  title: string;
  /** ISO time the new document is created and last modified at */
  now: string;
  /** the events an invitation in a kept message is about */
  calendars?: boolean;
  rules?: boolean;
  templates?: boolean;
  signatures?: boolean;
}

export interface HandoverResult {
  doc: MailDoc;
  conversations: number;
  messages: number;
  events: number;
}

/** A structural copy of plain data (containers new, strings shared). */
function copy<T>(v: T): T {
  if (Array.isArray(v)) return v.map(copy) as unknown as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) {
      if (k === '__proto__') continue;
      out[k] = copy((v as Record<string, unknown>)[k]);
    }
    return out as T;
  }
  return v;
}

/** The message ids of the conversations named by their thread ids (the id of
 *  a thread's oldest message, thread.ts). An id no conversation has is
 *  ignored. */
export function messagesOf(doc: MailDoc, conversationIds: Iterable<string>): { ids: Set<string>; conversations: number } {
  // the same conversations the list shows: hand merges (annotations.ts) included
  const index = buildThreads(doc.folders, joinsOf(doc));
  const want = new Set(conversationIds);
  const ids = new Set<string>();
  let conversations = 0;
  for (const th of index.threads) {
    if (!want.has(th.id)) continue;
    conversations++;
    for (const it of th.items) ids.add(it.msg.id);
  }
  return { ids, conversations };
}

/** The UIDs of the events the invitations in these messages are about. Only
 *  messages the summary marks as carrying a calendar part are parsed. */
export function invitationUids(messages: StoredMessage[]): Set<string> {
  const uids = new Set<string>();
  for (const m of messages) {
    if (!m.sum.cal) continue;
    let parts: Array<{ text: string }> = [];
    try { parts = parseMessage(m.raw).calendar; } catch { continue; }
    for (const part of parts) {
      try { for (const ev of parseIcs(part.text).events) if (ev.uid) uids.add(ev.uid); } catch { /* not a calendar */ }
    }
  }
  return uids;
}

/**
 * The new mailbox. `conversationIds` are thread ids (thread.ts). The source
 * document is not changed, and nothing in the result is shared with it but
 * strings.
 */
export function handover(source: MailDoc, conversationIds: Iterable<string>, opts: HandoverOptions): HandoverResult {
  if (!opts.docId || opts.docId === source.docId) throw new Error('bento/mail: a handover needs a new docId');
  const { ids, conversations } = messagesOf(source, conversationIds);

  // Server mail is copied like any other: the person chose it, as with an .eml
  // export. In the new file it is that file's own, so it gets ids of its own
  // (the ones a sync gave are never written, remote.ts) and names no account.
  const taken = new Set<string>();
  for (const f of source.folders) { taken.add(f.id); for (const m of f.messages) taken.add(m.id); }
  let serial = 0;
  const freshId = (p: string): string => { let id = ''; do id = `${p}${++serial}`; while (taken.has(id)); taken.add(id); return id; };
  const own = (m: StoredMessage): StoredMessage => {
    const c = copy(m) as StoredMessage & Record<string, unknown>;
    if (isRemoteMessage(m.id)) { c.id = freshId('h'); delete c.acct; delete c.srv; }
    // when the owner meant to come back to it is theirs, not the reader's (and
    // a snoozed conversation would open as an empty inbox)
    for (const k of ['snooze', 'remind', 'later', 'back']) delete c[k];
    return c;
  };

  const kept: StoredMessage[] = [];
  const folders: Folder[] = [];
  for (const f of source.folders) {
    const messages = f.messages.filter((m) => ids.has(m.id)).map(own);
    if (!messages.length && !f.role) continue;
    kept.push(...messages);
    const { messages: _all, ...rest } = f;
    const folder = { ...copy(rest), messages } as Folder & Record<string, unknown>;
    if (isRemoteFolder(f.id)) { folder.id = freshId('f-h'); delete folder.acct; }
    folders.push(folder);
  }

  const used = new Set<string>();
  for (const m of kept) for (const l of m.labels) used.add(l);
  const labels: Label[] = source.labels.filter((l) => used.has(l.id)).map((l) => copy(l));

  let calendars: Calendar[] = [];
  let events = 0;
  if (opts.calendars) {
    const uids = invitationUids(kept);
    for (const c of source.calendars) {
      const evs = c.events.filter((e) => uids.has(e.uid));
      if (!evs.length) continue;
      events += evs.length;
      calendars.push({ ...copy(c), events: evs.map((e) => copy(e)) });
    }
  }
  if (!calendars.length) {
    const first = source.calendars[0];
    calendars = [{ id: 'c-home', name: 'Calendar', color: DEFAULT_CALENDAR_COLOR, tz: first?.tz ?? '', events: [] }];
  }

  const doc: MailDoc = {
    format: FORMAT, version: VERSION, docId: opts.docId,
    title: opts.title, created: opts.now, modified: opts.now,
    accounts: [{ id: LOCAL_ACCOUNT_ID, kind: 'local', name: 'On this file' }],
    folders, labels, calendars,
    rules: opts.rules ? copy(source.rules) : [],
    templates: opts.templates ? copy(source.templates) : [],
    signatures: opts.signatures ? copy(source.signatures) : [],
    // whom the owner muted or blocked is theirs, not the reader's
    mutes: [],
    blocks: [],
  };
  return { doc, conversations, messages: kept.length, events };
}
