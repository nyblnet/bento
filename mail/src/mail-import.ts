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
// A message whose Message-ID the file already holds is skipped, which makes
// importing the same export twice harmless.

import { summarize, splitMbox, looksLikeMbox, bytesToBinary } from './mime.ts';
import { uid } from './model.ts';
import type { StoredMessage } from './model.ts';

export interface ImportResult {
  added: StoredMessage[];
  /** messages left out because their Message-ID is already here */
  skipped: number;
  /** names of files that are not mail */
  notMail: string[];
  /** calendar files, which belong to the other view */
  calendars: number;
  cancelled: boolean;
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

/**
 * The next place at or after `from` where an mbox message starts (a "From "
 * line after an empty line), or -1. splitMbox uses the same rule, so cutting
 * the file there and splitting each piece gives what splitting it whole would.
 */
function nextBoundary(raw: string, from: number): number {
  let i = raw.indexOf('\nFrom ', from);
  while (i >= 0) {
    const a = raw.charCodeAt(i - 1);
    if (a === 10 || (a === 13 && raw.charCodeAt(i - 2) === 10)) return i + 1;
    i = raw.indexOf('\nFrom ', i + 1);
  }
  return -1;
}

export async function readMailFiles(
  files: File[], knownIds: Set<string>, takenIds: Set<string>, hooks: ImportHooks,
): Promise<ImportResult> {
  const res: ImportResult = { added: [], skipped: 0, notMail: [], calendars: 0, cancelled: false };
  const now = Date.now();
  let done = 0, total = 0;
  let last = performance.now();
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
    const sum = summarize(raw);
    if (sum.msgid) {
      if (knownIds.has(sum.msgid)) { res.skipped++; return; }
      knownIds.add(sum.msgid);
    }
    let id = uid('m');
    while (takenIds.has(id)) id = uid('m');
    takenIds.add(id);
    res.added.push({ id, raw, sum, flags: {}, labels: [], added: now });
  };

  for (const file of files) {
    const name = file.name.toLowerCase();
    if (/\.(?:ics|ical|ifb|vcs)$/.test(name)) { res.calendars++; continue; }
    let raw: string;
    try { raw = bytesToBinary(new Uint8Array(await file.arrayBuffer())); }
    catch { res.notMail.push(file.name); continue; }
    if (hooks.cancelled()) { res.cancelled = true; break; }
    if (/^\s*BEGIN:VCALENDAR/i.test(raw.slice(0, 200))) { res.calendars++; continue; }

    if (name.endsWith('.mbox') || looksLikeMbox(raw)) {
      let start = 0;
      let any = false;
      while (start < raw.length) {
        let end = start + CHUNK >= raw.length ? -1 : nextBoundary(raw, start + CHUNK);
        if (end < 0) end = raw.length;
        const part = splitMbox(start === 0 && end === raw.length ? raw : raw.slice(start, end));
        // an estimate of the whole from the first piece, corrected at the end
        total = Math.max(total, done + Math.round(part.length * (raw.length - start) / Math.max(1, end - start)));
        for (const m of part) {
          if (!any && !looksLikeMessage(m)) continue;
          any = true;
          take(m);
          if (!(await breathe())) return res;
        }
        start = end;
        if (!(await breathe())) return res;
      }
      if (!any) res.notMail.push(file.name);
      total = done;
      continue;
    }
    if (!looksLikeMessage(raw)) { res.notMail.push(file.name); continue; }
    total = Math.max(total, done + 1);
    take(raw);
    if (!(await breathe())) return res;
  }
  hooks.progress(done, done);
  return res;
}
