// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// How big may a mailbox get before it can no longer be saved?
//
// A save makes the document text and then the whole file as ONE JavaScript
// string (kernel save.ts: JSON.stringify, the `<` escape, then
// '<!DOCTYPE html>\n' + outerHTML). V8, so Chromium, caps a string at
// 2^29 - 24 characters (about 512 MiB): past that the save throws
// "Invalid string length" and nothing is written (docs/mail-large-mailboxes.md
// measured it near 6,600 messages of ordinary mail). So an import that would
// take the file past the cap must not be added, or the person is left with an
// open mailbox they cannot save.
//
// This module predicts the saved file's length in characters from the
// document, without making it:
//
//   plain     shell + JSON.stringify(doc) + 5 per '<' (each becomes \u003c)
//   password  shell + base64 of the UTF-8 bytes of JSON.stringify(doc) plus
//             the 16-byte GCM tag (encryptBody/sealBody: no compression),
//             plus the envelope's own fields
//
// A message source is a binary string (one char per byte). JSON.stringify
// writes chars 0x20-0xFF as they are except '"' and '\' (2 chars each);
// \b \f \n \r \t take 2 and every other control char 6 (\u00XX). Chars
// 0x80-0xFF are NOT escaped, but under a password each is two UTF-8 bytes.
// rawCost counts all of that exactly, in one pass.
//
// The rest of the document (summaries, flags, labels, folders, accounts) is
// measured by stringifying it with every source emptied, so it is exact too.
// Only the shell is a bound (SHELL_CHARS, the built shell is about 130 KB).
//
// Pure: no DOM, so the rig runs it under node against the real serializer.

import { withoutRemote } from './remote.ts';
import { forFile, type MailDoc, type StoredMessage } from './model.ts';

/** V8's longest string: 2^29 - 24 characters. */
export const ENGINE_STRING_MAX = 2 ** 29 - 24;
/**
 * The most an import may take a file to: 448 MiB of characters, 7/8 of the
 * engine's cap. The 64 MiB left over covers the shell, the preview and
 * mail written after the import, and is where the warning (WARN_AT) starts.
 */
export const LIMIT = 448 * 2 ** 20;
/** At this share of the limit, Save and an import say the file is nearly full. */
export const WARN_AT = 0.9;
/** A bound on the app shell around the document (the built file is about 130 KB). */
export const SHELL_CHARS = 2 ** 20;
/** The password envelope's own fields: format, v, it, kdf, salt, iv, quotes. */
export const ENVELOPE_CHARS = 256;
/** Reserved for the folders and labels an import adds besides its messages. */
export const IMPORT_SLACK = 256 * 1024;
/** What a label id an import has not created yet costs in a message, at most ("l-g-xxxxxxx~~", quoted, comma). */
const LABEL_ID_CHARS = 16;

/** What a string costs in a saved file. */
export interface Cost {
  /** its length as JSON, quotes not counted */
  json: number;
  /** '<' in it: each grows by 5 in a plain save (\u003c) */
  lt: number;
  /** its JSON as UTF-8 bytes (what a password save encrypts) */
  utf8: number;
}

export const ZERO: Cost = Object.freeze({ json: 0, lt: 0, utf8: 0 });

/** Exactly what JSON.stringify(s) costs, without the two quotes. */
export function rawCost(s: string): Cost {
  let json = s.length, lt = 0, hi = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20) json += c === 8 || c === 9 || c === 10 || c === 12 || c === 13 ? 1 : 5;
    else if (c === 0x22 || c === 0x5c) json += 1;
    else if (c === 0x3c) lt++;
    else if (c >= 0x80) {
      // a lone surrogate is written as \uXXXX (6 ASCII); a pair is 4 UTF-8
      // bytes for 2 chars; 0x80-0x7FF is 2 bytes, the rest of the BMP 3
      if (c >= 0xd800 && c <= 0xdfff) {
        const d = c <= 0xdbff ? s.charCodeAt(i + 1) : -1;
        if (d >= 0xdc00 && d <= 0xdfff) { hi += 2; i++; }
        else json += 5;
      } else hi += c < 0x800 ? 1 : 2;
    }
  }
  return { json, lt, utf8: json + hi };
}

/** The cost of JSON text that is already made (a stringified skeleton). */
function textCost(jsonText: string): Cost {
  let lt = 0, hi = 0;
  for (let i = 0; i < jsonText.length; i++) {
    const c = jsonText.charCodeAt(i);
    if (c === 0x3c) lt++;
    else if (c >= 0x80) hi += c < 0x800 ? 1 : (c >= 0xd800 && c <= 0xdfff ? 1 : 2);
  }
  return { json: jsonText.length, lt, utf8: jsonText.length + hi };
}

export const add = (a: Cost, b: Cost): Cost => ({ json: a.json + b.json, lt: a.lt + b.lt, utf8: a.utf8 + b.utf8 });

/** The saved file's length in characters, for a document whose JSON costs `c`. */
export function savedChars(c: Cost, password: boolean, shell = SHELL_CHARS): number {
  // plain: '\n' + body + '\n' in the block; password: base64 of (bytes + 16-byte tag)
  return password
    ? shell + 4 * Math.ceil((c.utf8 + 16) / 3) + ENVELOPE_CHARS
    : shell + c.json + 5 * c.lt + 2;
}

/** A cache of source costs by message id and length, so a big mailbox is scanned once. */
export type CostCache = Map<string, Cost>;

function sourceCost(m: StoredMessage, cache?: CostCache): Cost {
  if (!cache) return rawCost(m.raw);
  const key = `${m.id}:${m.raw.length}`;
  let c = cache.get(key);
  if (!c) { c = rawCost(m.raw); cache.set(key, c); }
  return c;
}

/**
 * What JSON.stringify(outgoing('doc', doc)) costs: the document stringified
 * with every source emptied, plus each source's cost.
 */
export function docCost(doc: MailDoc, cache?: CostCache): Cost {
  // what outgoing() writes: synced mail is shown in the document, never saved in it
  const file = forFile(withoutRemote(doc));
  let sources = ZERO;
  let n = 0;
  const skeleton = {
    ...file,
    folders: file.folders.map((f) => ({
      ...f,
      messages: f.messages.map((m) => { sources = add(sources, sourceCost(m, cache)); n++; return { ...m, raw: '' }; }),
    })),
  };
  // a cache that holds many more entries than the document has messages is pruned
  if (cache && cache.size > 2 * n + 1024) {
    const live = new Set<string>();
    for (const f of doc.folders) for (const m of f.messages) live.add(`${m.id}:${m.raw.length}`);
    for (const k of cache.keys()) if (!live.has(k)) cache.delete(k);
  }
  return add(textCost(JSON.stringify(skeleton)), sources);
}

/**
 * What one more message costs in the document: its entry (as `m` will be
 * stored, with `labels` label ids of at most LABEL_ID_CHARS each still to be
 * made) and the comma before it.
 */
export function messageCost(m: StoredMessage, newLabels = 0): Cost {
  const entry = textCost(JSON.stringify({ ...m, raw: '' }));
  return add(add(entry, rawCost(m.raw)), { json: 1 + newLabels * LABEL_ID_CHARS, lt: 0, utf8: 1 + newLabels * LABEL_ID_CHARS });
}

export interface Fill {
  /** the saved file's predicted length, in characters */
  chars: number;
  /** the most this file may be (LIMIT, or a lowered limit) */
  limit: number;
  /** share of the limit, 0..; over 1 is over */
  share: number;
  /** characters an import may still add */
  room: number;
}

/** How full `doc` is. */
export function fill(doc: MailDoc, password: boolean, limit = LIMIT, cache?: CostCache): Fill {
  const chars = savedChars(docCost(doc, cache), password);
  return { chars, limit, share: chars / limit, room: Math.max(0, limit - chars - IMPORT_SLACK) };
}

/**
 * The limit in force: LIMIT, or a LOWER one a test rig set on
 * `window.__bentoMailLimit` before the app started (test-mail-takeout-browser.mjs
 * imports past a limit of a few hundred kilobytes that way). It can only
 * lower the limit, never raise it: a page cannot make a file unsaveable
 * through it.
 */
export function limitInForce(): number {
  const g = (globalThis as { __bentoMailLimit?: unknown }).__bentoMailLimit;
  return typeof g === 'number' && Number.isFinite(g) && g > 0 && g < LIMIT ? Math.floor(g) : LIMIT;
}

/** The app's one cache of source costs (a mailbox is scanned once, then per new message). */
export const sharedCosts: CostCache = new Map();

type Tr = (s: string, v?: Record<string, string | number>) => string;

/**
 * The warning for a file within WARN_AT of the limit, or ''. Said in the bar
 * after an import and on every Save: past the limit the next import adds
 * nothing, and past the engine's cap the file cannot be saved at all.
 */
export function nearlyFullText(doc: MailDoc, password: boolean, t: Tr, limit = limitInForce()): string {
  const f = fill(doc, password, limit, sharedCosts);
  if (f.share < WARN_AT) return '';
  const pct = Math.min(999, Math.round(f.share * 100));
  return f.share >= 1
    ? t('This mailbox is as big as a file can be and still save ({pct}% of the limit). Delete or export some mail before adding more.', { pct })
    : t('This mailbox is nearly as big as a file can be and still save ({pct}% of the limit). Importing more mail will be cut short.', { pct });
}
