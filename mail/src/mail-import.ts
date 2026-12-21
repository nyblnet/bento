// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Reading mail files into stored messages: .eml (one message) and .mbox (many).
//
// An mbox can hold tens of thousands of messages, so the work is done in
// slices that give the window back between them: the caller can paint progress
// and the person can cancel. Nothing touches the document here; the caller
// adds everything that was read in ONE commit, so one undo takes an import
// back.
//
// A message the file already holds (the same Message-ID and the same size;
// a message with no Message-ID, the same size and bytes) is skipped, which
// makes importing the same export twice harmless.
//
// AN MBOX IS STREAMED. A Takeout export runs to gigabytes, so an mbox is read
// in CHUNK-sized slices of the File, cut only where a message starts, and each
// piece is split and summarized before the next is read: the import holds the
// mail it keeps plus about two chunks, never a second copy of the file.
//
// A GOOGLE TAKEOUT mbox is recognised by Gmail's X-Gmail-Labels header
// (takeout.ts): each such message carries where it goes, its star and read
// state and its labels by name, in `gmail`, and placeImport files it so.

import { summarize, splitMbox, looksLikeMbox, bytesToBinary } from './mime.ts';
import { uid } from './model.ts';
import type { MailDoc, MessageSummary, StoredMessage } from './model.ts';
import { gmailHeaders, placeGmail, labelFor, folderFor, MAX_NEW_LABELS, type GmailPlacement } from './takeout.ts';

export interface ImportResult {
  added: StoredMessage[];
  /** messages left out because their Message-ID is already here */
  skipped: number;
  /** names of files that are not mail */
  notMail: string[];
  /** calendar files, which belong to the other view */
  calendars: number;
  cancelled: boolean;
  /** where each added message goes, by Gmail's labels; null for a message
   *  without them (it goes to the inbox). Same order as `added`. */
  gmail: Array<GmailPlacement | null>;
  /** what a Takeout import holds, for the question before it is added; null when no message carried Gmail's labels */
  takeout: TakeoutSummary | null;
}

export interface TakeoutSummary {
  messages: number;
  /** distinct user labels the added messages carry */
  labels: number;
  starred: number;
  unread: number;
  /** label names left out: over MAX_NEW_LABELS for the import, or over the per-message cap */
  labelsLeftOut: number;
}

/** FNV-1a over a whole source: the fingerprint of a message with no Message-ID. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** What makes two stored messages the same message: Message-ID and size, or, with no Message-ID, size and bytes. */
export function dupKey(msgid: string, raw: string): string {
  return msgid ? `i:${raw.length}:${msgid}` : `b:${raw.length}:${fnv(raw)}`;
}

/** The duplicate keys of everything the document holds. */
export function knownKeys(doc: MailDoc): Set<string> {
  const known = new Set<string>();
  for (const f of doc.folders) for (const m of f.messages) known.add(dupKey(m.sum.msgid, m.raw));
  return known;
}

/**
 * Put what readMailFiles read into the document: a message with Gmail's
 * labels into the folder they name, with its flags and labels (each label
 * created once, by name); every other message into the inbox. The caller does
 * this inside ONE commit, so one undo takes the whole import back.
 */
export function placeImport(doc: MailDoc, res: ImportResult): void {
  // new labels are created in name order, as Gmail lists them, nested ones under their parent
  const byName = new Map<string, string>();
  const names = new Set<string>();
  for (const g of res.gmail) if (g) for (const name of g.labels) names.add(name);
  for (const name of [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) byName.set(name, labelFor(doc.labels, name));
  res.added.forEach((m, i) => {
    const g = res.gmail[i];
    const folder = folderFor(doc, g ? g.role : 'inbox');
    if (g) {
      m.flags = { ...g.flags };
      const ids: string[] = [];
      for (const name of g.labels) {
        let id = byName.get(name);
        if (!id) { id = labelFor(doc.labels, name); byName.set(name, id); }
        if (!ids.includes(id)) ids.push(id);
      }
      m.labels = ids;
    }
    folder.messages.push(m);
  });
}

export interface ImportHooks {
  /** `total` is 0 while it is not yet known */
  progress(done: number, total: number): void;
  cancelled(): boolean;
}

const SLICE_MS = 14;
const CHUNK = 4_000_000;

/** Give the window a turn. A message channel, because timers are slowed in a background tab. */
const turn = (): Promise<void> => new Promise((resolve) => {
  if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return; }
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); resolve(); };
  c.port2.postMessage(0);
});

const HEADER_NAMES = new Set(['from', 'to', 'cc', 'subject', 'date', 'message-id', 'received', 'return-path', 'mime-version', 'delivered-to', 'content-type', 'reply-to', 'sender']);

/** Does this open like an RFC 5322 message: header lines, one of them a mail header? */
export function looksLikeMessage(raw: string): boolean {
  let pos = 0;
  const n = Math.min(raw.length, 64_000);
  while (pos < n && (raw.charCodeAt(pos) === 10 || raw.charCodeAt(pos) === 13)) pos++;
  // an mbox separator line may come first
  if (raw.startsWith('From ', pos)) { const e = raw.indexOf('\n', pos); if (e < 0) return false; pos = e + 1; }
  let lines = 0, known = 0;
  while (pos < n && lines < 200) {
    let eol = raw.indexOf('\n', pos);
    if (eol < 0 || eol > n) eol = n;
    let le = eol;
    if (le > pos && raw.charCodeAt(le - 1) === 13) le--;
    if (le === pos) break;                                   // the blank line: headers are over
    const c = raw.charCodeAt(pos);
    if (c !== 32 && c !== 9) {                               // not a continuation
      const colon = raw.indexOf(':', pos);
      if (colon < 0 || colon >= le || colon === pos) return false;
      for (let i = pos; i < colon; i++) { const k = raw.charCodeAt(i); if (k <= 32 || k >= 127) return false; }
      if (HEADER_NAMES.has(raw.slice(pos, colon).toLowerCase())) known++;
    } else if (lines === 0) return false;
    lines++;
    pos = eol + 1;
  }
  return known > 0;
}

/** Read [start, end) of a file as a binary string. */
async function readSlice(file: Blob, start: number, end: number): Promise<string> {
  return bytesToBinary(new Uint8Array(await file.slice(start, end).arrayBuffer()));
}

/** The last place in `raw` after 0 where an mbox message starts, or 0. */
function lastBoundary(raw: string): number {
  let i = raw.lastIndexOf('\nFrom ');
  while (i > 0) {
    const a = raw.charCodeAt(i - 1);
    if (a === 10 || (a === 13 && raw.charCodeAt(i - 2) === 10)) return i + 1;
    i = raw.lastIndexOf('\nFrom ', i - 1);
  }
  return 0;
}

export async function readMailFiles(
  files: File[], known: Set<string>, takenIds: Set<string>, hooks: ImportHooks, chunk = CHUNK,
): Promise<ImportResult> {
  const res: ImportResult = { added: [], skipped: 0, notMail: [], calendars: 0, cancelled: false, gmail: [], takeout: null };
  const now = Date.now();
  let done = 0, total = 0;
  let last = performance.now();
  const newLabels = new Set<string>();
  let leftOut = 0;
  const breathe = async (): Promise<boolean> => {
    if (performance.now() - last < SLICE_MS) return true;
    hooks.progress(done, total);
    await turn();
    last = performance.now();
    if (hooks.cancelled()) { res.cancelled = true; return false; }
    return true;
  };
  const take = (raw: string) => {
    done++;
    const sum: MessageSummary = summarize(raw);
    const key = dupKey(sum.msgid, raw);
    if (known.has(key)) { res.skipped++; return; }
    known.add(key);
    let id = uid('m');
    while (takenIds.has(id)) id = uid('m');
    takenIds.add(id);
    const gh = gmailHeaders(raw);
    let g: GmailPlacement | null = null;
    if (gh.labels !== null) {
      g = placeGmail(gh.labels);
      leftOut += g.over;
      // the import as a whole creates at most MAX_NEW_LABELS labels
      g.labels = g.labels.filter((name) => {
        if (newLabels.has(name)) return true;
        if (newLabels.size >= MAX_NEW_LABELS) { leftOut++; return false; }
        newLabels.add(name);
        return true;
      });
      if (gh.thread) sum.gthr = gh.thread;
      const tk = res.takeout ??= { messages: 0, labels: 0, starred: 0, unread: 0, labelsLeftOut: 0 };
      tk.messages++;
      if (g.flags.star) tk.starred++;
      if (!g.flags.seen) tk.unread++;
    }
    res.added.push({ id, raw, sum, flags: {}, labels: [], added: now });
    res.gmail.push(g);
  };
  const finish = () => {
    if (res.takeout) { res.takeout.labels = newLabels.size; res.takeout.labelsLeftOut = leftOut; }
  };

  for (const file of files) {
    const name = file.name.toLowerCase();
    if (/\.(?:ics|ical|ifb|vcs)$/.test(name)) { res.calendars++; continue; }
    let head: string;
    try { head = await readSlice(file, 0, Math.min(file.size, 64 * 1024)); }
    catch { res.notMail.push(file.name); continue; }
    if (hooks.cancelled()) { res.cancelled = true; break; }
    if (/^\s*BEGIN:VCALENDAR/i.test(head.slice(0, 200))) { res.calendars++; continue; }

    if (name.endsWith('.mbox') || looksLikeMbox(head)) {
      // streamed: read a chunk, cut at the last message start, split what is before it
      let carry = '';
      let at = 0;
      let any = false;
      const size = file.size;
      while (at < size || carry) {
        let buf = carry;
        if (at < size) {
          let piece: string;
          try { piece = await readSlice(file, at, Math.min(size, at + chunk)); }
          catch { if (!any) res.notMail.push(file.name); carry = ''; break; }
          at += piece.length;
          buf += piece;
        }
        const cut = at < size ? lastBoundary(buf) : buf.length;
        if (cut === 0 && at < size) { carry = buf; continue; }     // one message longer than a chunk: read on
        const part = splitMbox(cut === buf.length ? buf : buf.slice(0, cut));
        carry = cut === buf.length ? '' : buf.slice(cut);
        // an estimate of the whole from what has been read, corrected at the end
        total = Math.max(total, done + Math.round(part.length * (size - at + carry.length) / Math.max(1, cut)) + part.length);
        for (const m of part) {
          if (!any && !looksLikeMessage(m)) continue;
          any = true;
          take(m);
          if (!(await breathe())) return res;
        }
        if (!(await breathe())) return res;
      }
      if (!any && !res.notMail.includes(file.name)) res.notMail.push(file.name);
      total = done;
      continue;
    }
    let raw: string;
    try { raw = file.size <= head.length ? head : await readSlice(file, 0, file.size); }
    catch { res.notMail.push(file.name); continue; }
    if (!looksLikeMessage(raw)) { res.notMail.push(file.name); continue; }
    total = Math.max(total, done + 1);
    take(raw);
    if (!(await breathe())) return res;
  }
  finish();
  hooks.progress(done, done);
  return res;
}
