// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Mail from a provider account, shown in the open document and never written
// into the file.
//
// THE PROVIDER IS THE RECORD (cache.ts). What a JMAP account holds lives on
// its server and, on this device, in the mail cache; the file holds only the
// account's descriptor. So that the views, the reader and search work on it
// unchanged, synced mail is PROJECTED into the open document's folders: a
// message from the server's Inbox sits in the document's inbox beside the
// file's own mail, as a StoredMessage with `acct` set to the account id. A
// mailbox with no role becomes a folder of its own.
//
// A PROJECTED MESSAGE NEVER REACHES A FILE. This module remembers, for the
// life of the page, the id of every message and folder it has ever put in.
// `withoutRemote()` leaves those out, and outgoing.ts applies it to every
// document written. The set only grows: an undo can bring back a snapshot
// taken while an account's mail was in, even after the account is gone, and
// that mail must still be recognised. Ids are `r:<account>:<email id>` and
// `rf:<account>:<mailbox id>`.
//
// Changes made here to projected mail (read, starred, moved) stay in memory
// until the next sync. Sending them to the server is a later step.
//
// Pure: no DOM, no network, no storage.

import type { Folder, FolderRole, MailDoc, MessageFlags, MessageSummary, StoredMessage } from './model.ts';

export interface RemoteBox { id: string; name: string; role: FolderRole | ''; parentId: string | null; sort: number }
export interface RemoteMail {
  id: string; mailboxIds: string[]; flags: MessageFlags; sum: MessageSummary; raw: string; receivedAt: number
}
/** One account's mail, as the last sync (or the cache) left it. */
export interface RemoteState { accountId: string; boxes: RemoteBox[]; mail: RemoteMail[] }

const msgIds = new Set<string>();
const folderIds = new Set<string>();

export const remoteMessageId = (account: string, email: string): string => `r:${account}:${email}`;
export const remoteFolderId = (account: string, mailbox: string): string => `rf:${account}:${mailbox}`;
/** Was this message put in by a sync, this page? */
export const isRemoteMessage = (id: string): boolean => msgIds.has(id);
/** Is any of a conversation a server's mail? What the person marks on it lasts
 *  as long as this page: no file keeps it. */
export const holdsRemote = (th: { items: ReadonlyArray<{ msg: { id: string } }> }): boolean => th.items.some((it) => msgIds.has(it.msg.id));
export const isRemoteFolder = (id: string): boolean => folderIds.has(id);

/** Which of a message's mailboxes it is shown in: it is in one folder here. */
const RANK: Record<string, number> = { trash: 0, spam: 1, inbox: 2, drafts: 3, sent: 4, '': 5, archive: 6 };

const flagsKey = (f: MessageFlags): string => `${f.seen ? 1 : 0}${f.star ? 1 : 0}${f.answered ? 1 : 0}${f.draft ? 1 : 0}`;

/** Where the server had a message, and with which flags, when this copy of it
 *  was last brought in step: a later sync moves or re-flags only what the
 *  server changed, never what the person did here since. It is ON THE MESSAGE,
 *  not in a table beside the document, because an undo brings back an older
 *  copy: with a table saying "the server's archive, seen" about a copy that
 *  still sits unread in the inbox, the next look took the old place for the
 *  person's own doing, and undoing one archive brought back another message
 *  the server had moved meanwhile. Like the message, it never reaches a file. */
type Projected = StoredMessage & { acct: string; srv?: string };
const srvOf = (folder: string, flags: string): string => `${flags}|${folder}`;

/**
 * Make the document show exactly `states`: add what is missing, take out what
 * the server no longer has, and follow the server's moves and flags. Mail of
 * an account not in `states` is taken out. Mutates `doc`; idempotent.
 * Returns whether anything changed.
 */
export function project(doc: MailDoc, states: RemoteState[]): boolean {
  if (!states.length && !msgIds.size) return false;
  let changed = false;
  type Want = { folder: string; m: RemoteMail; acct: string };
  const want = new Map<string, Want>();
  const wantFolders = new Set<string>();
  const byId = new Map(doc.folders.map((f) => [f.id, f] as const));

  for (const st of states) {
    const boxes = new Map(st.boxes.map((b) => [b.id, b] as const));
    const folderOf = new Map<string, string>();
    for (const b of st.boxes) {
      let target: Folder | undefined = b.role ? doc.folders.find((f) => f.role === b.role) : undefined;
      if (target && folderIds.has(target.id)) wantFolders.add(target.id);
      if (!target) {
        const id = remoteFolderId(st.accountId, b.id);
        const parent = b.parentId ? boxes.get(b.parentId) : undefined;
        const name = parent && !parent.role ? `${parent.name} / ${b.name}` : b.name;
        target = byId.get(id);
        if (!target) {
          target = { id, name, messages: [] };
          (target as Folder & { acct?: string }).acct = st.accountId;
          if (b.role && !doc.folders.some((f) => f.role === b.role)) target.role = b.role;
          doc.folders.push(target);
          byId.set(id, target);
          changed = true;
        } else if (!target.role && target.name !== name) { target.name = name; changed = true; }
        folderIds.add(id);
        wantFolders.add(id);
      }
      folderOf.set(b.id, target.id);
    }
    for (const m of st.mail) {
      let best = '', rank = 99;
      for (const mb of m.mailboxIds) {
        const b = boxes.get(mb);
        const f = folderOf.get(mb);
        if (!b || !f) continue;
        const r = RANK[b.role] ?? 5;
        if (r < rank) { rank = r; best = f; }
      }
      if (best) want.set(remoteMessageId(st.accountId, m.id), { folder: best, m, acct: st.accountId });
    }
  }

  // What is in already: keep, move, re-flag, or take out.
  const present = new Set<string>();
  const moves: Array<[string, StoredMessage]> = [];
  for (const f of doc.folders) {
    if (!f.messages.some((m) => msgIds.has(m.id))) continue;
    const keep: StoredMessage[] = [];
    for (const m of f.messages) {
      if (!msgIds.has(m.id)) { keep.push(m); continue; }
      const w = want.get(m.id);
      if (!w || present.has(m.id)) { changed = true; continue; }   // gone from the server (or a duplicate)
      present.add(m.id);
      const srv = (m as Projected).srv;
      const last = srv ? { flags: srv.slice(0, srv.indexOf('|')), folder: srv.slice(srv.indexOf('|') + 1) } : null;
      const serverFlags = flagsKey(w.m.flags);
      if ((!last || last.flags !== serverFlags) && flagsKey(m.flags) !== serverFlags) { m.flags = { ...w.m.flags }; changed = true; }
      // Where the person filed it here stays; otherwise follow the server.
      const personMoved = !!last && last.folder !== f.id;
      if (!personMoved && w.folder !== f.id && byId.has(w.folder)) { moves.push([w.folder, m]); changed = true; }
      else keep.push(m);
      (m as Projected).srv = srvOf(w.folder, serverFlags);
    }
    if (keep.length !== f.messages.length) f.messages = keep;
  }
  for (const [to, m] of moves) byId.get(to)!.messages.push(m);
  // What is new.
  for (const [id, w] of want) {
    if (present.has(id)) continue;
    const msg: Projected = {
      id, raw: w.m.raw, sum: { ...w.m.sum, to: [...w.m.sum.to], refs: [...w.m.sum.refs] },
      flags: { ...w.m.flags }, labels: [], added: w.m.receivedAt, acct: w.acct, srv: srvOf(w.folder, flagsKey(w.m.flags)),
    };
    msgIds.add(id);
    byId.get(w.folder)?.messages.push(msg);
    changed = true;
  }
  // A projected folder no account wants any more goes once nothing is in it.
  const folders = doc.folders.filter((f) => !folderIds.has(f.id) || wantFolders.has(f.id) || f.messages.length > 0);
  if (folders.length !== doc.folders.length) { doc.folders = folders; changed = true; }
  return changed;
}

/** The document without anything a sync put in: what a file may hold. A
 *  projected folder stays only if the person filed mail of the file's own in it. */
export function withoutRemote(doc: MailDoc): MailDoc {
  if (!msgIds.size && !folderIds.size) return doc;
  const folders: Folder[] = [];
  for (const f of doc.folders) {
    const messages = f.messages.filter((m) => !msgIds.has(m.id));
    if (folderIds.has(f.id) && !messages.length) continue;
    folders.push(messages.length === f.messages.length ? f : { ...f, messages });
  }
  return { ...doc, folders };
}
