// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The version timeline, as data — what history.ts draws.
//
// A bento/type document has TWO kinds of earlier version, and the whole point
// of this module is to keep them apart rather than blend them into one list
// that lies about where things live:
//
//   'file'    doc.revisions — Snapshots recorded INTO the document. They travel
//             with the file, every copy and every collaborator has them, and
//             they are signed history (canon.ts commits to them). So they can
//             be ADDED (⋯ → Snapshot, or "Name current version…") but never
//             renamed or removed here: a rename would change what every
//             signature covers.
//   'device'  the autosave timeline (kernel autosave.ts, IndexedDB) — kept by
//             THIS browser only, capped, pruned after 30 days, never in the
//             file and never sent anywhere. A name given to one of these is a
//             label in this browser's storage, not a change to the document.
//
// DOM-free and pure, so scripts/test-type-versions.ts runs it in node.

import { readerText, type Block } from './model.ts';

/** The names someone gave this browser's versions, kept beside them. */
export const versionNamesKey = (docId: string): string => `bento-type-vnames-${docId}`;

export type VersionSource = 'file' | 'device';

export interface VersionIn {
  source: VersionSource;
  /** stable key within its source: a revision id, or the device snapshot's time */
  id: string;
  /** epoch ms */
  at: number;
  /** a revision's own label, or a device version's name in this browser */
  label?: string;
  body: Block[];
}

export interface VersionEntry extends VersionIn {
  words: number;
  /** words relative to the next OLDER version; null for the oldest */
  delta: number | null;
}

/** Words as a reader counts them — the same rule as model.wordCount. */
export function bodyWords(body: readonly Block[]): number {
  let n = 0;
  for (const b of body) {
    const t = readerText(b).trim();
    if (t) n += t.split(/\s+/).length;
  }
  return n;
}

/**
 * Merge both sources into one timeline, newest first, with word deltas.
 *
 * Entries with an unusable time are dropped rather than sorted somewhere
 * arbitrary: a version whose time is unknown cannot be placed in a timeline,
 * and placing it wrongly is worse than not listing it. Ties keep the file
 * revision first — it is the one that travels.
 */
export function buildTimeline(items: readonly VersionIn[]): VersionEntry[] {
  const usable = items.filter(v => Number.isFinite(v.at) && v.at > 0 && Array.isArray(v.body));
  const sorted = [...usable].sort((a, b) =>
    b.at - a.at || (a.source === b.source ? 0 : a.source === 'file' ? -1 : 1));
  const words = sorted.map(v => bodyWords(v.body));
  return sorted.map((v, i) => ({
    ...v,
    words: words[i],
    delta: i + 1 < sorted.length ? words[i] - words[i + 1] : null,
  }));
}

export interface DayGroup {
  /** 'today' | 'yesterday' | 'earlier' — the caller words it */
  kind: 'today' | 'yesterday' | 'earlier';
  /** local midnight of the day, epoch ms */
  day: number;
  entries: VersionEntry[];
}

const midnight = (ms: number): number => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Group a newest-first timeline by local calendar day. */
export function groupByDay(entries: readonly VersionEntry[], now: number): DayGroup[] {
  const today = midnight(now);
  const yesterday = midnight(today - 1);
  const out: DayGroup[] = [];
  for (const e of entries) {
    const day = midnight(e.at);
    let g = out[out.length - 1];
    if (!g || g.day !== day) {
      g = { kind: day === today ? 'today' : day === yesterday ? 'yesterday' : 'earlier', day, entries: [] };
      out.push(g);
    }
    g.entries.push(e);
  }
  return out;
}

/** Longest name a version may carry. */
export const NAME_MAX = 80;
/** How many named device versions one document keeps in this browser. */
export const NAMES_MAX = 50;

/**
 * A version name as stored: one line, no control characters, trimmed, capped.
 * Never "\n" — a name is a label, and it ends up as a revision label in the
 * file, where the coordinator's no-newline rule for document text applies.
 */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const one = raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [...one].slice(0, NAME_MAX).join('');
}

/**
 * Device-version names, read from storage text. Anything malformed is
 * ignored rather than trusted: local storage on file:// is shared by every
 * page from disk, so this is input like any other.
 */
export function parseNames(raw: string | null): Record<string, string> {
  if (!raw) return {};
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return {}; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, name] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{1,16}$/.test(k)) continue;
    const n = cleanName(name);
    if (n) out[k] = n;
  }
  return out;
}

/** Set (or, with an empty name, clear) a device version's name; keeps the newest NAMES_MAX. */
export function withName(names: Record<string, string>, at: number, raw: string): Record<string, string> {
  const next = { ...names };
  const key = String(Math.trunc(at));
  const n = cleanName(raw);
  if (n) next[key] = n; else delete next[key];
  const keys = Object.keys(next).sort((a, b) => Number(b) - Number(a));
  for (const k of keys.slice(NAMES_MAX)) delete next[k];
  return next;
}

/** "+12", "−3", "±0" — a word delta as a reader scans it. */
export function deltaText(d: number | null): string {
  if (d === null) return '';
  if (d === 0) return '±0';
  return d > 0 ? `+${d}` : `\u2212${-d}`;
}

/**
 * Drop footnote anchors whose note no longer exists.
 *
 * An in-file revision keeps the body only (model.ts Revision has no
 * footnotes), so restoring one takes note TEXT from the live document. An
 * anchor to a note deleted since would dangle — and parseDoc drops dangling
 * anchors silently on the next read. Dropping them here makes that loss
 * explicit, so the caller can say so. Returns how many were dropped.
 */
export function pruneNotes(body: Block[], footnotes: Readonly<Record<string, string>>): { body: Block[]; dropped: number } {
  let dropped = 0;
  const out = body.map(b => {
    if (!b.notes?.length) return b;
    const keep = b.notes.filter(n => Object.prototype.hasOwnProperty.call(footnotes, n.id));
    dropped += b.notes.length - keep.length;
    if (keep.length === b.notes.length) return b;
    const nb = { ...b };
    if (keep.length) nb.notes = keep; else delete nb.notes;
    return nb;
  });
  return { body: out, dropped };
}
