// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Conversations, built locally from Message-ID, References and In-Reply-To.
//
// Two messages are in one thread when a chain of references joins them, and
// for no other reason: never the subject (two people writing "Hello" are not
// talking to each other). A reference to a message the file does not hold
// still joins the two messages that name it, so a thread survives a missing
// middle. The one other join is Gmail's own thread id, which a Google Takeout
// import records (`sum.gthr`, takeout.ts): two messages Gmail showed as one
// conversation stay one here, even when a mailer left References out.
//
// Where a message is filed does not matter: a reply kept in Sent sits in the
// thread of the message it answers. The exceptions are Trash and Spam. Mail in
// either is threaded only with mail in the same folder, so a deleted message
// never reappears inside a conversation, and junk can never attach itself to a
// real one by quoting its Message-ID.
//
// HAND JOINS. A person may merge two conversations (annotations.ts keeps the
// merge in the file). They arrive here as pairs of keys, a Message-ID or
// `id:` and a stored id, and join exactly like a shared reference would, in
// the ordinary key space only: a hand join never reaches Trash or Spam.
//
// Pure: no DOM, so the rig runs it under node. Nothing here copies a message.

import type { Folder, StoredMessage } from './model.ts';

export interface ThreadMessage { msg: StoredMessage; folder: Folder }

export interface Thread {
  /** the id of the thread's oldest message; stable while that message stays */
  id: string;
  /** oldest first */
  items: ThreadMessage[];
  /** when the newest message is dated */
  latest: number;
}

export interface ThreadIndex {
  /** newest first */
  threads: Thread[];
  /** stored message id → its thread */
  of: Map<string, Thread>;
}

/** Mail in these folders is kept out of every other folder's conversations. */
export const isApart = (f: Folder): boolean => f.role === 'trash' || f.role === 'spam';

/** When a message is dated; one with no usable Date header sorts by when it was added. */
export const when = (m: StoredMessage): number => (m.sum.date > 0 ? m.sum.date : m.added || 0);

export function buildThreads(folders: Folder[], joins: ReadonlyArray<readonly [string, string]> = []): ThreadIndex {
  // union-find over reference keys, path-halving, by index
  const index = new Map<string, number>();
  const parent: number[] = [];
  const node = (key: string): number => {
    let i = index.get(key);
    if (i === undefined) { i = parent.length; parent.push(i); index.set(key, i); }
    return i;
  };
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const union = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };

  const all: Array<{ item: ThreadMessage; n: number }> = [];
  for (const folder of folders) {
    // A separate key space per set-apart folder: its mail cannot join another's.
    const space = isApart(folder) ? `${folder.id}\u0000` : '';
    for (const msg of folder.messages) {
      // A message with no Message-ID is still one node, under its own stored id.
      const n = node(msg.sum.msgid ? `${space}i:${msg.sum.msgid}` : `${space}s:${msg.id}`);
      for (const ref of msg.sum.refs) if (ref) union(n, node(`${space}i:${ref}`));
      if (msg.sum.gthr) union(n, node(`${space}g:${msg.sum.gthr}`));
      all.push({ item: { msg, folder }, n });
    }
  }

  // a key as annotations.ts writes it, as a node of the ordinary key space
  const keyNode = (k: string): number => node(k.startsWith('id:') ? `s:${k.slice(3)}` : `i:${k}`);
  for (const [a, b] of joins) if (a && b) union(keyNode(a), keyNode(b));

  const byRoot = new Map<number, ThreadMessage[]>();
  for (const { item, n } of all) {
    const r = find(n);
    const list = byRoot.get(r);
    if (list) list.push(item); else byRoot.set(r, [item]);
  }

  const threads: Thread[] = [];
  const of = new Map<string, Thread>();
  for (const items of byRoot.values()) {
    if (items.length > 1) items.sort((a, b) => when(a.msg) - when(b.msg));
    const thread: Thread = { id: items[0].msg.id, items, latest: when(items[items.length - 1].msg) };
    threads.push(thread);
    for (const it of items) of.set(it.msg.id, thread);
  }
  threads.sort((a, b) => b.latest - a.latest);
  return { threads, of };
}

/** The threads with at least one message in `folderId`, newest first. */
export function threadsIn(index: ThreadIndex, folderId: string): Thread[] {
  return index.threads.filter((t) => t.items.some((it) => it.folder.id === folderId));
}

/** The threads with at least one message carrying `labelId`. Trash and Spam are left out. */
export function threadsLabelled(index: ThreadIndex, labelId: string): Thread[] {
  return index.threads.filter((t) => t.items.some((it) => !isApart(it.folder) && it.msg.labels.includes(labelId)));
}

export const threadUnread = (t: Thread): boolean => t.items.some((it) => !it.msg.flags.seen && !it.msg.flags.draft);
export const threadStarred = (t: Thread): boolean => t.items.some((it) => !!it.msg.flags.star);

/**
 * Messages `ids` were just moved into `dest` (the same message objects, now in
 * `dest.messages`). Update `index` IN PLACE and return true when the
 * conversations are exactly what buildThreads would make now; return false,
 * with `index` untouched, when they must be rebuilt.
 *
 * Moving never changes which messages are one conversation, or their order,
 * EXCEPT across the Trash/Spam line, where the key space changes. So:
 *   - out of Trash or Spam: rebuild (the message may join a conversation);
 *   - into Trash or Spam: only whole conversations, and only when none of
 *     their keys is already used by a message in `dest` (else they would merge);
 *   - a tie in time (a moved message dated as another of its conversation,
 *     or a touched conversation ending when a neighbour does): rebuild, since
 *     buildThreads orders ties by file order and a move changes that;
 *   - anything else: only the folder each moved message is in changes.
 * The single archive or delete of the open conversation is the common case,
 * and it costs the size of that conversation instead of the mailbox.
 */
export function moveInThreads(index: ThreadIndex, dest: Folder, ids: Set<string>): boolean {
  const touched = new Map<Thread, ThreadMessage[]>();
  for (const id of ids) {
    const th = index.of.get(id);
    const it = th?.items.find((x) => x.msg.id === id);
    if (!th || !it) return false;
    if (it.folder !== dest && isApart(it.folder)) return false;
    let list = touched.get(th);
    if (!list) touched.set(th, list = []);
    list.push(it);
  }
  // buildThreads breaks ties in time by file order, which a move changes:
  // a moved message dated the same as another of its conversation, or a
  // touched conversation ending when a neighbour does, is rebuilt.
  for (const [th, list] of touched) {
    for (const it of list) {
      const w = when(it.msg);
      for (const o of th.items) if (o !== it && when(o.msg) === w) return false;
    }
    const k = index.threads.indexOf(th);
    if (k < 0 || index.threads[k - 1]?.latest === th.latest || index.threads[k + 1]?.latest === th.latest) return false;
  }
  if (isApart(dest)) {
    const keys = new Set<string>();
    for (const [th, list] of touched) {
      if (list.length !== th.items.length) return false;
      for (const it of list) {
        keys.add(it.msg.sum.msgid ? `i:${it.msg.sum.msgid}` : `s:${it.msg.id}`);
        for (const r of it.msg.sum.refs) if (r) keys.add(`i:${r}`);
      }
    }
    for (const m of dest.messages) {
      if (ids.has(m.id)) continue;
      if (keys.has(m.sum.msgid ? `i:${m.sum.msgid}` : `s:${m.id}`)) return false;
      for (const r of m.sum.refs) if (r && keys.has(`i:${r}`)) return false;
    }
  }
  for (const list of touched.values()) for (const it of list) it.folder = dest;
  return true;
}
