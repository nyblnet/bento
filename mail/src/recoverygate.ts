// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The gate a crash-recovery copy passes before it may replace the open
// mailbox. Like slides' and spaces' restoregate.ts, for the same reason.
//
// The copy is NOT the file. It lives in IndexedDB under the document's id, and
// on file:// every local .bento.html shares one origin, so the store is shared
// with every other local document. A copy is therefore foreign input arriving
// behind the most trusting prompt in the app ("restore YOUR changes"), and it
// is held to what an arriving file is held to:
//   · bounded before it is parsed at all;
//   · `parseDoc`, the same format, version and shape check a file open runs
//     (a newer format version is refused, as a file would be);
//   · it must name THIS mailbox: a copy whose docId is not the open one's is
//     refused, whatever key it was filed under;
//   · identity and capability (kernel FROM_LIVE) are the OPEN document's,
//     never the copy's;
//   · a copy that reads as exactly the open document is not offered at all.
//
// And how often a copy is made (copyDelay): a copy is the whole mailbox, run
// through outgoing() and written, so on a large one it costs the page a
// noticeable pause. Copies are paced so making them takes at most a twentieth
// of the time: never sooner than AUTOSAVE_MS after the last edit, and never
// sooner than twenty times the last copy's cost after that copy ended.
//
// Pure: no DOM, so the rig runs it under node.

import { parseDoc, forFile, type MailDoc } from './model.ts';
import { withoutRemote } from './remote.ts';
import { keepLiveIdentity } from '../../kernel/src/docfields.ts';

/** The largest copy the gate will parse, in UTF-16 code units of JSON. Above
 *  any mailbox a file can carry comfortably, but bounded: a foreign entry must
 *  not make opening a mailbox parse a gigabyte. */
export const MAX_RECOVERY_CHARS = 256 * 1024 * 1024;

/** The quiet time after the last edit before a copy is made. */
export const AUTOSAVE_MS = 2000;
/** Making copies may take at most 1 / COPY_DUTY of the time. */
export const COPY_DUTY = 20;

/**
 * How long to wait, from now, before making the next copy. `costMs` is what
 * the last copy took (0 before the first), `sinceMs` how long ago it ended.
 */
export function copyDelay(costMs: number, sinceMs: number): number {
  const cost = Number.isFinite(costMs) && costMs > 0 ? costMs : 0;
  const since = Number.isFinite(sinceMs) && sinceMs > 0 ? sinceMs : 0;
  return Math.max(AUTOSAVE_MS, cost * COPY_DUTY - since);
}

export type RecoveryRefusal = 'size' | 'read' | 'other' | 'same';
export type GatedRecovery = { ok: true; doc: MailDoc } | { ok: false; why: RecoveryRefusal };

/** The open document as a copy of it would read: what outgoing() writes
 *  (forFile, with no server mail), read back through parseDoc, so both sides are compared after
 *  the same repairs. */
function asCopy(doc: MailDoc): string {
  const back = parseDoc(JSON.stringify(forFile(withoutRemote(doc))));
  return back.ok ? JSON.stringify(back.doc) : '';
}

/**
 * Gate a recovery copy's JSON against the open mailbox. Returns the document
 * to install, or why it is refused. A refusal is never applied.
 */
export function gateRecovery(json: unknown, live: MailDoc): GatedRecovery {
  if (typeof json !== 'string' || json.length > MAX_RECOVERY_CHARS) return { ok: false, why: 'size' };
  const read = parseDoc(json);
  if (!read.ok) return { ok: false, why: 'read' };
  if (read.doc.docId !== live.docId) return { ok: false, why: 'other' };
  const doc = read.doc;
  keepLiveIdentity(doc as unknown as Record<string, unknown>, live as unknown as Record<string, unknown>);
  if (JSON.stringify(doc) === asCopy(live)) return { ok: false, why: 'same' };
  return { ok: true, doc };
}
