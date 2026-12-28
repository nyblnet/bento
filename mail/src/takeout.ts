// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Leaving Gmail with your labels: reading a Google Takeout mailbox.
//
// Takeout exports a Gmail account as one .mbox ("All mail Including Spam and
// Trash.mbox"). Gmail writes two headers of its own at the top of each
// message:
//
//   X-GM-THRID: 1786543210987654321
//   X-Gmail-Labels: Inbox,Starred,Unread,Category Promotions,Work/Projects,"a, b"
//
// The labels are a comma-separated list. A label with a comma or a quote in it
// is quoted, a quote inside doubled (CSV). Nested labels keep their "/". A
// label that is not ASCII may come as RFC 2047 encoded words.
//
// What a label MEANS here (docs/DECISIONS.md, "bento/mail: a Takeout import"):
//
//   Trash, Spam, Inbox, Drafts, Sent      → the folder with that role, in that
//                                           order of precedence
//   none of those                         → Archive (Gmail's "All mail")
//   Starred                               → the star flag
//   Unread                                → not seen; every other message is seen
//   Important, Opened, Archived, Chat,
//   Category …                            → read for their meaning, not kept
//   anything else                         → a label of the file, by name
//
// Everything here reads mail a stranger wrote (the headers come from Gmail in
// a real export, but the file is just a file). A label name is TEXT: control
// and direction-override characters are taken out, it is capped in length, a
// message carries at most MAX_PER_MESSAGE of them, and one import creates at
// most MAX_NEW_LABELS; what is left out is counted and said. No name is ever
// parsed as markup or put into an attribute.
//
// Pure: no DOM, so the rig runs it under node.

import { decodeWords } from './mime.ts';
import type { Folder, FolderRole, Label, MailDoc, MessageFlags } from './model.ts';

/** Gmail's own limit on a label name is 225 characters. */
export const MAX_NAME = 225;
/** labels kept on one message; the rest are counted and left out */
export const MAX_PER_MESSAGE = 100;
/** new labels one import may create; the rest are counted and left out */
export const MAX_NEW_LABELS = 500;
/** the header block read for Gmail's headers, at most */
const HEAD_MAX = 256 * 1024;
/** the label header read, at most (a hostile one can be megabytes) */
const VALUE_MAX = 64 * 1024;

export interface GmailHeaders {
  /** the raw X-Gmail-Labels value, unfolded; null when the message has none */
  labels: string | null;
  /** Gmail's thread id (decimal digits), or '' */
  thread: string;
}

/**
 * Gmail's two headers, from the message's header block only. The FIRST of
 * each counts: Takeout writes its own at the top, so a copy the sender put
 * further down cannot override it. And only ABOVE the first Received header:
 * every server a message passes adds its Received on top, so anything below
 * one the sender could have written. A stranger's message in an Apple Mail or
 * Thunderbird export that carries its own X-Gmail-Labels therefore does not
 * turn that import into a Gmail one, star itself, or bring labels in.
 */
export function gmailHeaders(raw: string): GmailHeaders {
  const out: GmailHeaders = { labels: null, thread: '' };
  const n = Math.min(raw.length, HEAD_MAX);
  let pos = 0;
  let cur = '';          // the header being collected: 'l' labels, 't' thread, '' other
  let val = '';
  let gotL = false, gotT = false;
  const flush = () => {
    if (cur === 'l' && !gotL) { gotL = true; out.labels = val.trim(); }
    else if (cur === 't' && !gotT) { gotT = true; const v = val.trim(); if (/^\d{1,20}$/.test(v)) out.thread = v; }
    cur = ''; val = '';
  };
  while (pos < n) {
    let eol = raw.indexOf('\n', pos);
    if (eol < 0 || eol > n) eol = n;
    let le = eol;
    if (le > pos && raw.charCodeAt(le - 1) === 13) le--;
    if (le === pos) break;                                 // the blank line: headers are over
    const c = raw.charCodeAt(pos);
    if (c === 32 || c === 9) {                             // a continuation
      if (cur && val.length < VALUE_MAX) val += raw.slice(pos, Math.min(le, pos + VALUE_MAX - val.length));
    } else {
      flush();
      const colon = raw.indexOf(':', pos);
      if (colon > pos && colon < le) {
        const name = raw.slice(pos, colon).trim().toLowerCase();
        if (name === 'received') break;                    // below here, the sender wrote it
        if (name === 'x-gmail-labels' && !gotL) cur = 'l';
        else if (name === 'x-gm-thrid' && !gotT) cur = 't';
        if (cur) val = raw.slice(colon + 1, Math.min(le, colon + 1 + VALUE_MAX));
      }
    }
    pos = eol + 1;
  }
  flush();
  return out;
}

/**
 * The X-Gmail-Labels list: comma-separated, a label with a comma or a quote
 * in it quoted, a quote inside doubled. Items are trimmed; empty ones dropped.
 * Never throws; an unclosed quote runs to the end.
 */
export function splitGmailLabels(value: string): string[] {
  const out: string[] = [];
  let i = 0;
  const n = value.length;
  while (i < n) {
    while (i < n && (value[i] === ' ' || value[i] === '\t')) i++;
    let item = '';
    if (value[i] === '"') {
      i++;
      while (i < n) {
        const ch = value[i];
        if (ch === '"') {
          if (value[i + 1] === '"') { item += '"'; i += 2; continue; }
          i++;
          break;
        }
        if (ch === '\\' && (value[i + 1] === '"' || value[i + 1] === '\\')) { item += value[i + 1]; i += 2; continue; }
        item += ch;
        i++;
      }
      // anything after the closing quote, up to the comma, belongs to the item
      const comma = value.indexOf(',', i);
      const end = comma < 0 ? n : comma;
      item += value.slice(i, end);
      i = end + 1;
    } else {
      const comma = value.indexOf(',', i);
      const end = comma < 0 ? n : comma;
      item = value.slice(i, end);
      i = end + 1;
    }
    item = item.trim();
    if (item) out.push(item);
  }
  return out;
}

// C0 and C1 controls, DEL, and every character that changes text direction or
// joins invisibly: a label name is shown as text and must read as what it is.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g;

/** A label name as it may be stored: plain text, no controls or direction overrides, capped. '' when nothing is left. */
export function cleanLabelName(s: string): string {
  let v = s.replace(UNSAFE, '').replace(/\s+/g, ' ').trim();
  if (v.length > MAX_NAME) {
    let e = MAX_NAME;
    const c = v.charCodeAt(e - 1);
    if (c >= 0xd800 && c <= 0xdbff) e--;                 // never half of a surrogate pair
    v = v.slice(0, e).trim();
  }
  return v;
}

/** A header value read as bytes: UTF-8 when it is valid UTF-8 (Takeout writes
 *  non-ASCII names that way), else left as it is. */
function utf8(v: string): string {
  if (!/[\u0080-\u00ff]/.test(v)) return v;
  const bytes = new Uint8Array(v.length);
  for (let i = 0; i < v.length; i++) bytes[i] = v.charCodeAt(i) & 0xff;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return v; }
}

/** The system labels, lower case, and what each one means. */
const ROLE_OF: Record<string, FolderRole> = {
  inbox: 'inbox', sent: 'sent', 'sent mail': 'sent', drafts: 'drafts', draft: 'drafts',
  trash: 'trash', bin: 'trash', spam: 'spam',
};
const IGNORED = new Set(['important', 'opened', 'archived', 'chat', 'chats', 'starred', 'unread']);
const PRECEDENCE: FolderRole[] = ['trash', 'spam', 'inbox', 'drafts', 'sent'];

export interface GmailPlacement {
  /** the folder the message goes in */
  role: FolderRole;
  flags: MessageFlags;
  /** user labels, cleaned, in the order given, without repeats */
  labels: string[];
  /** labels over MAX_PER_MESSAGE on this message */
  over: number;
}

/** What one message's X-Gmail-Labels value means here. */
export function placeGmail(value: string): GmailPlacement {
  const roles = new Set<FolderRole>();
  let star = false, unread = false;
  const labels: string[] = [];
  const seen = new Set<string>();
  let over = 0;
  // split first, decode each item after: an encoded word can hold a comma or a quote
  for (let item of splitGmailLabels(utf8(value))) {
    if (item.includes('=?')) { try { item = decodeWords(item); } catch { /* keep it as read */ } }
    const name = cleanLabelName(item);
    if (!name) continue;
    const low = name.toLowerCase();
    const role = ROLE_OF[low];
    if (role) { roles.add(role); continue; }
    if (low === 'starred') { star = true; continue; }
    if (low === 'unread') { unread = true; continue; }
    if (IGNORED.has(low) || low.startsWith('category ')) continue;
    if (seen.has(name)) continue;
    if (labels.length >= MAX_PER_MESSAGE) { over++; continue; }
    seen.add(name);
    labels.push(name);
  }
  const role = PRECEDENCE.find((r) => roles.has(r)) ?? 'archive';
  const flags: MessageFlags = { seen: !unread };
  if (star) flags.star = true;
  if (role === 'drafts') { flags.draft = true; flags.seen = true; }
  return { role, flags, labels, over };
}

/** FNV-1a, 32 bit, base 36: the same name gives the same id in every file. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/**
 * The id of the label called `name` in `labels`, creating it if there is
 * none. A new label's id is derived from its name (`l-g-<hash>`, with "~"
 * added while taken), so importing the same export into two copies of a file
 * gives the same ids.
 */
export function labelFor(labels: Label[], name: string): string {
  const have = labels.find((l) => l.name === name);
  if (have) return have.id;
  let id = `l-g-${hash(name)}`;
  while (labels.some((l) => l.id === id)) id += '~';
  labels.push({ id, name });
  return id;
}

/** The stored name of a folder an import adds; a folder with a role is shown by its role's name in the viewer's language. */
const ROLE_NAME: Record<FolderRole, string> = {
  inbox: 'Inbox', archive: 'Archive', sent: 'Sent', drafts: 'Drafts', trash: 'Trash', spam: 'Spam',
};

/** The folder with `role`, added (with an id derived from the role) when the file has none. */
export function folderFor(doc: MailDoc, role: FolderRole): Folder {
  let f = doc.folders.find((x) => x.role === role);
  if (!f) {
    let id = `f-${role}`;
    while (doc.folders.some((x) => x.id === id)) id += '~';
    f = { id, name: ROLE_NAME[role], role, messages: [] };
    if (role === 'inbox') doc.folders.unshift(f); else doc.folders.push(f);
  }
  return f;
}
