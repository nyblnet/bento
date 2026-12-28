// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Every attachment in the mailbox, as a list: the Files view's data.
//
// DERIVED, NEVER STORED. The list is worked out from the message sources and
// kept in memory, cached by message id (and checked against the source it
// was read from, so an edited or replaced message is read again). Nothing of
// it is written to the file.
//
// LAZY AND IN SLICES. A source is parsed only when the Files view asks, and
// `collect` stops when its time budget runs out, returning what it has and
// how far it got; the caller schedules the rest. A message whose summary
// counts no attachment is not parsed at all (the summary is what the list's
// paper clip and `has:attachment` already trust).
//
// What a file is called is whatever a stranger wrote. `fileName` makes it
// safe to show and to save under: no path, no control characters, and no
// bidirectional controls, which could make `invoice<RLO>fdp.exe` read as
// `invoiceexe.pdf`. It is shown with textContent, never as markup.
//
// Pure: no DOM, so the rig runs it under node.

import type { MailDoc, StoredMessage } from './model.ts';
import { parseMessage, type ParsedMessage } from './mime.ts';
import { isApart, when } from './thread.ts';

export type FileKind = 'image' | 'pdf' | 'doc' | 'sheet' | 'other';
export const FILE_KINDS: FileKind[] = ['image', 'pdf', 'doc', 'sheet', 'other'];

/** One attachment of one message. No bytes: those are read again on save. */
export interface FileEntry {
  msgId: string;
  folderId: string;
  /** its position in the message's attachment list */
  index: number;
  /** safe to show and to save under */
  name: string;
  kind: FileKind;
  /** the declared MIME type, lower case (a stranger's claim: never acted on) */
  type: string;
  size: number;
  from: string;
  fromName: string;
  subject: string;
  date: number;
}

const EXT: Record<string, FileKind> = {};
for (const e of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp', 'tif', 'tiff', 'svg', 'ico']) EXT[e] = 'image';
EXT.pdf = 'pdf';
for (const e of ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'ppt', 'pptx', 'odp', 'key', 'epub', 'html', 'htm']) EXT[e] = 'doc';
for (const e of ['xls', 'xlsx', 'xlsm', 'ods', 'csv', 'tsv', 'numbers']) EXT[e] = 'sheet';

/** What kind of file a name says it is; the declared type only when the name has no extension. */
export function fileKind(name: string, type = ''): FileKind {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (ext) return EXT[ext] ?? 'other';
  const ty = type.toLowerCase();
  if (ty.startsWith('image/')) return 'image';
  if (ty === 'application/pdf') return 'pdf';
  if (ty === 'text/csv' || ty.includes('spreadsheet') || ty.includes('excel')) return 'sheet';
  if (ty.startsWith('text/') || ty.includes('wordprocessing') || ty.includes('msword') || ty.includes('presentation')) return 'doc';
  return 'other';
}

/** Characters that reorder or hide text: never part of a name a person reads. */
const BIDI = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;

/**
 * A file name safe to show and to save under: no path separators or reserved
 * characters, no control or bidirectional-control characters (each becomes
 * "_", so a hidden reversal shows instead of vanishing), no leading dots, at
 * most 120 characters, never empty.
 */
export function fileName(name: string, fallback: string): string {
  let out = '';
  for (const ch of String(name ?? '')) {
    const c = ch.codePointAt(0)!;
    out += c < 32 || (c >= 127 && c < 160) || '/\\:*?"<>|'.includes(ch) || BIDI.test(ch) ? '_' : ch;
  }
  out = out.trim().replace(/^\.+/, '');
  if (out.length > 120) {
    // keep the extension: it is what says what the file is
    const dot = out.lastIndexOf('.');
    const ext = dot > 0 && out.length - dot <= 12 ? out.slice(dot) : '';
    let head = out.slice(0, 120 - ext.length);
    const last = head.charCodeAt(head.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1);
    out = head + ext;
  }
  return out || fallback;
}

/** The attachments of one parsed message, as entries (no folder yet). */
export function entriesOf(m: StoredMessage, p: ParsedMessage, unnamed: (n: number) => string): Omit<FileEntry, 'folderId'>[] {
  return p.attachments.map((part, i) => {
    const name = fileName(part.filename, unnamed(i + 1));
    return {
      msgId: m.id, index: i, name, kind: fileKind(name, part.type), type: part.type.toLowerCase(),
      size: part.bytes.length, from: m.sum.from, fromName: m.sum.fromName, subject: m.sum.subject, date: when(m),
    };
  });
}

type Cached = { raw: string; files: Omit<FileEntry, 'folderId'>[] };

export interface Collected {
  /** every entry read so far, newest first */
  files: FileEntry[];
  /** messages that may carry files, and how many of them have been read */
  total: number;
  read: number;
  done: boolean;
}

/**
 * The attachment index. `collect` reads what it has not read yet until
 * `more()` says stop, and returns the list as far as it got. Call it again to
 * go on; what was read is kept, by message id.
 */
export class FileIndex {
  #cache = new Map<string, Cached>();
  #unnamed: (n: number) => string;
  #parse: (raw: string) => ParsedMessage;
  constructor(unnamed: (n: number) => string, parse: (raw: string) => ParsedMessage = parseMessage) {
    this.#unnamed = unnamed;
    this.#parse = parse;
  }

  /** How many messages have been parsed (for the rig: laziness is a property). */
  parsed = 0;

  collect(doc: MailDoc, more: () => boolean = () => true): Collected {
    const files: FileEntry[] = [];
    const live = new Set<string>();
    let total = 0, read = 0, stopped = false;
    for (const f of doc.folders) {
      if (isApart(f)) continue;
      for (const m of f.messages) {
        if (!(m.sum.att > 0)) continue;
        total++;
        live.add(m.id);
        let hit = this.#cache.get(m.id);
        if (!hit || hit.raw !== m.raw) {
          if (stopped || !more()) { stopped = true; continue; }
          hit = { raw: m.raw, files: entriesOf(m, this.#parse(m.raw), this.#unnamed) };
          this.parsed++;
          this.#cache.set(m.id, hit);
        }
        read++;
        for (const e of hit.files) files.push({ ...e, folderId: f.id, date: when(m), from: m.sum.from, fromName: m.sum.fromName, subject: m.sum.subject });
      }
    }
    // forget what is no longer in the file (or now in Trash), once all is read
    if (!stopped) for (const id of Array.from(this.#cache.keys())) if (!live.has(id)) this.#cache.delete(id);
    files.sort((a, b) => b.date - a.date || (a.msgId < b.msgId ? -1 : a.msgId > b.msgId ? 1 : 0) || a.index - b.index);
    return { files, total, read, done: !stopped };
  }

  clear(): void { this.#cache.clear(); }
}

/** The entries a filter shows: a name substring (any case) and a kind, or all kinds. */
export function filterFiles(files: FileEntry[], text: string, kind: FileKind | ''): FileEntry[] {
  const q = text.trim().toLowerCase();
  if (!q && !kind) return files;
  return files.filter((f) => (!kind || f.kind === kind) && (!q || f.name.toLowerCase().includes(q)));
}

/** The bytes of one attachment, read again from the message source. */
export function attachmentBytes(m: StoredMessage, index: number): { filename: string; bytes: Uint8Array } | null {
  const part = parseMessage(m.raw).attachments[index];
  return part ? { filename: part.filename, bytes: part.bytes } : null;
}
