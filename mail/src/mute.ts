// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Mute a conversation, block a sender, report spam: the decisions are stored
// in the document (`doc.mutes`, `doc.blocks`), so they travel with the
// mailbox and hold for whatever is imported into it later.
//
// A MUTE IS A CONVERSATION, NOT A SENDER. It is keyed by the conversation's
// root Message-ID: the first entry of the oldest message's References (RFC
// 5322 keeps the root first even when a client trims the list), else that
// message's own Message-ID. New mail joins a muted conversation the way
// thread.ts joins anything, by reference chain only, never by subject: a
// message is muted when its Message-ID or any id it references is the key,
// or belongs to a message already in that conversation. Muted mail is filed
// in Archive instead of the inbox.
//
// A BLOCK IS AN ADDRESS. Matched exactly, without regard to case, on the From
// address. Never on the display name, which anyone can write. Blocked mail is
// filed in Spam. A block wins over a mute.
//
// Trash and Spam are left out of muting, as they are out of every other
// conversation (thread.ts): junk cannot attach itself to a muted thread.
//
// Pure: no DOM, so the rig runs it under node. Every function that changes a
// document is a mutator for ONE Store.commit, so one undo takes it back.

import type { Block, Folder, FolderRole, MailDoc, Mute, StoredMessage } from './model.ts';
import { buildThreads, isApart, type Thread } from './thread.ts';
import { onMove, setField } from './snooze.ts';
import { joinsOf } from './annotations.ts';

/** An address as a block compares it. */
export const normAddress = (a: string): string => a.trim().toLowerCase();

/** The ids a message names: its own Message-ID and every one it references. */
function idsOf(m: StoredMessage): string[] {
  return m.sum.msgid ? [m.sum.msgid, ...m.sum.refs] : m.sum.refs;
}

/** The key a mute of this conversation is stored under, or '' when no message in it carries an id. */
export function threadKey(th: Pick<Thread, 'items'>): string {
  for (const it of th.items) {
    const root = it.msg.sum.refs[0] || it.msg.sum.msgid;
    if (root) return root;
  }
  return '';
}

export const muteKeys = (doc: MailDoc): Set<string> => new Set((doc.mutes ?? []).map((m) => m.key));
export const blockedSet = (doc: MailDoc): Set<string> => new Set((doc.blocks ?? []).map((b) => normAddress(b.address)));

/** Is this conversation muted: does any message in it carry or reference a muted key? */
export function threadMuted(th: Pick<Thread, 'items'>, keys: Set<string>): boolean {
  if (!keys.size) return false;
  return th.items.some((it) => !isApart(it.folder) && idsOf(it.msg).some((id) => keys.has(id)));
}

/** The mute keys this conversation matches (what Unmute removes). */
export function keysOf(th: Pick<Thread, 'items'>, keys: Set<string>): string[] {
  const out = new Set<string>();
  for (const it of th.items) if (!isApart(it.folder)) for (const id of idsOf(it.msg)) if (keys.has(id)) out.add(id);
  return [...out];
}

/**
 * Every Message-ID that puts a new message in a muted conversation: the keys,
 * and every id carried or referenced by a message already in a conversation
 * that matches one. A reply that names only its parent (no References) still
 * joins. `joins` are the merges made by hand (annotations.ts): a muted
 * conversation is muted whole.
 */
export function mutedIds(folders: Folder[], keys: Set<string>, joins: ReadonlyArray<readonly [string, string]> = []): Set<string> {
  const out = new Set(keys);
  if (!keys.size) return out;
  for (const th of buildThreads(folders, joins).threads) {
    if (!threadMuted(th, keys)) continue;
    for (const it of th.items) if (!isApart(it.folder)) for (const id of idsOf(it.msg)) out.add(id);
  }
  return out;
}

export type Route = 'inbox' | 'archive' | 'spam';

export interface Routed {
  /** where each new message goes, by its stored id */
  to: Map<string, Route>;
  /** filed in Archive because their conversation is muted */
  muted: number;
  /** filed in Spam because their sender is blocked */
  blocked: number;
}

/**
 * Where new mail goes. Oldest first, so a reply to a muted reply that came in
 * the same import is muted too. Blocked sender: Spam. Muted conversation:
 * Archive. Otherwise the inbox.
 */
export function route(doc: MailDoc, added: StoredMessage[]): Routed {
  const blocked = blockedSet(doc);
  const ids = mutedIds(doc.folders, muteKeys(doc), joinsOf(doc));
  const res: Routed = { to: new Map(), muted: 0, blocked: 0 };
  const order = added.slice().sort((a, b) => (a.sum.date || a.added) - (b.sum.date || b.added));
  for (const m of order) {
    if (m.sum.from && blocked.has(normAddress(m.sum.from))) { res.to.set(m.id, 'spam'); res.blocked++; continue; }
    const mine = idsOf(m);
    if (ids.size > 0 && mine.some((id) => ids.has(id))) {
      for (const id of mine) ids.add(id);
      res.to.set(m.id, 'archive');
      res.muted++;
      continue;
    }
    res.to.set(m.id, 'inbox');
  }
  return res;
}

const ROLE_NAME: Record<FolderRole, string> = {
  inbox: 'Inbox', archive: 'Archive', sent: 'Sent', drafts: 'Drafts', trash: 'Trash', spam: 'Spam',
};

/** The folder with this role, made when the file has none. Its id is
 *  `f-<role>` unless that is taken. */
export function folderFor(doc: MailDoc, role: FolderRole): Folder {
  let f = doc.folders.find((x) => x.role === role);
  if (f) return f;
  let id = `f-${role}`;
  for (let i = 2; doc.folders.some((x) => x.id === id); i++) id = `f-${role}-${i}`;
  f = { id, name: ROLE_NAME[role], role, messages: [] };
  if (role === 'inbox') doc.folders.unshift(f); else doc.folders.push(f);
  return f;
}

/**
 * Where a message goes instead of `folder`, or null to leave it there. `folder`
 * is where Gmail had it or the file's rules put it. A blocked sender's mail
 * leaves the inbox, Archive and the person's own folders for Spam, a muted
 * conversation's leaves only the inbox: what is in Sent, Drafts or Trash stays.
 */
export function overrule(r: Routed, m: StoredMessage, folder: Folder): FolderRole | null {
  const to = r.to.get(m.id);
  if (to === 'spam' && blockMoves(folder)) return 'spam';
  if (to === 'archive' && folder.role === 'inbox') return 'archive';
  return null;
}

/** File new mail where `route` says. Mutates `doc`: a commit's mutator. */
export function fileNew(doc: MailDoc, added: StoredMessage[]): Routed {
  const r = route(doc, added);
  for (const m of added) folderFor(doc, r.to.get(m.id) ?? 'inbox').messages.push(m);
  return r;
}

/**
 * Move the messages with these stored ids to the folder with `role`, from
 * wherever they are, keeping their order. `from` limits which folders they
 * may leave. Returns how many moved.
 */
export function moveIds(doc: MailDoc, ids: Set<string>, role: FolderRole, from: (f: Folder) => boolean = () => true): number {
  if (!ids.size) return 0;
  onMove(doc, ids, role);          // a snooze or reminder does not follow mail into Spam
  const moved: StoredMessage[] = [];
  for (const f of doc.folders) {
    if (f.role === role || !from(f) || !f.messages.some((m) => ids.has(m.id))) continue;
    const keep: StoredMessage[] = [];
    for (const m of f.messages) (ids.has(m.id) ? moved : keep).push(m);
    f.messages = keep;
  }
  if (moved.length) folderFor(doc, role).messages.push(...moved);
  return moved.length;
}

/**
 * Mute: store the key and take the conversation's messages out of the inbox
 * (into Archive). A snooze or a reminder on it ends: either would bring it back
 * to the inbox, which is what muting refuses. Reply later stays: it is a list
 * the person keeps. Returns how many moved. With no key (no message has an id)
 * it is archived and nothing is stored.
 */
export function mute(doc: MailDoc, key: string, ids: Set<string>, subject: string, at: number): number {
  if (key && !(doc.mutes ??= []).some((m) => m.key === key)) {
    const entry: Mute = { key, at };
    if (subject) entry.subject = subject;
    doc.mutes.push(entry);
  }
  setField(doc, ids, 'snooze', null);
  setField(doc, ids, 'remind', null);
  return moveIds(doc, ids, 'archive', (f) => f.role === 'inbox');
}

/** Unmute: drop these keys. Where the mail is filed is left alone. */
export function unmute(doc: MailDoc, keys: string[]): void {
  const drop = new Set(keys);
  doc.mutes = (doc.mutes ?? []).filter((m) => !drop.has(m.key));
}

/** May a block move a message out of this folder? Not out of Sent, Drafts, Trash or Spam. */
const blockMoves = (f: Folder): boolean => !f.role || f.role === 'inbox' || f.role === 'archive';

/**
 * Block: store the address and move every message already here from it to
 * Spam. Returns how many moved; 0 and nothing stored for an empty address.
 */
export function block(doc: MailDoc, address: string, at: number): number {
  const a = normAddress(address);
  if (!a) return 0;
  if (!(doc.blocks ??= []).some((b) => normAddress(b.address) === a)) {
    const entry: Block = { address: a, at };
    doc.blocks.push(entry);
  }
  const ids = new Set<string>();
  for (const f of doc.folders) if (blockMoves(f)) for (const m of f.messages) if (m.sum.from && normAddress(m.sum.from) === a) ids.add(m.id);
  return moveIds(doc, ids, 'spam', blockMoves);
}

/** Unblock: drop the address. Mail already in Spam stays there. */
export function unblock(doc: MailDoc, address: string): void {
  const a = normAddress(address);
  doc.blocks = (doc.blocks ?? []).filter((b) => normAddress(b.address) !== a);
}

/** Report spam: these messages to Spam. Returns how many moved. */
export const reportSpam = (doc: MailDoc, ids: Set<string>): number =>
  moveIds(doc, ids, 'spam', (f) => f.role !== 'sent' && f.role !== 'drafts');

/**
 * Not spam: these messages back to the inbox, and their senders unblocked
 * (a sender the person has just said is not junk would otherwise send the
 * next message straight back). Returns the addresses unblocked.
 */
export function notSpam(doc: MailDoc, ids: Set<string>): string[] {
  const from = new Set<string>();
  for (const f of doc.folders) if (f.role === 'spam') for (const m of f.messages) if (ids.has(m.id) && m.sum.from) from.add(normAddress(m.sum.from));
  moveIds(doc, ids, 'inbox', (f) => f.role === 'spam');
  const blocked = blockedSet(doc);
  const freed = [...from].filter((a) => blocked.has(a));
  for (const a of freed) unblock(doc, a);
  return freed;
}

/** The address a Block acts on in a conversation: the newest sender who is not `me`. */
export function senderOf(th: Pick<Thread, 'items'>, me: string): string {
  const mine = normAddress(me);
  for (let i = th.items.length - 1; i >= 0; i--) {
    const m = th.items[i].msg;
    if (m.flags.draft || !m.sum.from) continue;
    if (mine && normAddress(m.sum.from) === mine) continue;
    return normAddress(m.sum.from);
  }
  return '';
}
