// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Where a written message is kept: the Drafts folder of the file. One path for
// the composer (mail-compose.ts) and for the reply boxes of Answer Reply later
// (answer.ts), so a draft is the same thing whichever wrote it. Pure: a
// mutator for a Store.commit, no DOM.

import type { Folder, MailDoc, MessageSummary } from './model.ts';
import { uid } from './model.ts';
import { isRemoteMessage } from './remote.ts';

/** The Drafts folder, made when the file has none. */
export function draftsFolder(folders: Folder[]): Folder {
  let f = folders.find((x) => x.role === 'drafts');
  if (!f) {
    let id = 'f-drafts';
    while (folders.some((x) => x.id === id)) id = uid('f');
    f = { id, name: 'Drafts', role: 'drafts', messages: [] };
    folders.push(f);
  }
  return f;
}

/**
 * Keep `raw` as a draft. With `draftId`, the stored draft of that id is
 * replaced in place when it is still in the file; otherwise a new draft goes
 * in Drafts under a fresh id. A draft from the server is a cache no file keeps
 * (remote.ts): an edit of one becomes a draft of the file's own beside it.
 * Returns the id it was stored under.
 */
export function storeDraft(doc: MailDoc, raw: string, sum: MessageSummary, now: number, draftId?: string): string {
  if (draftId && !isRemoteMessage(draftId)) {
    for (const f of doc.folders) {
      const m = f.messages.find((x) => x.id === draftId);
      if (m) { m.raw = raw; m.sum = sum; m.added = now; return m.id; }
    }
  }
  const taken = new Set<string>();
  for (const f of doc.folders) for (const m of f.messages) taken.add(m.id);
  let id = uid('m');
  while (taken.has(id)) id = uid('m');
  draftsFolder(doc.folders).messages.push({ id, raw, sum, flags: { seen: true, draft: true }, labels: [], added: now });
  return id;
}
