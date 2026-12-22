// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Matching for the command palette and the "/" menu — pure, so a node rig can
// hold it without a browser (scripts/test-type-palette.ts).
//
// The scorer is bento/slides' (slides/src/editor/commands.ts `fuzzy`), so a
// query that finds a command in one app finds the same kind of command in the
// other. Every query character must appear in order; consecutive runs and word
// starts score higher, and a shorter label wins a tie. -1 means no match.

export interface Entry {
  id: string;
  /** the label as shown, already translated */
  label: string;
  /** the English source label, so an English habit still finds a translated command */
  source?: string;
  /** extra words the command answers to ("h1", "bullet", "pdf") */
  alias?: string;
}

export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '');
  const s = text.toLowerCase();
  if (!q) return 0;
  // a query longer than the text can never match; saying so up front keeps the
  // scan linear in the text whatever is typed
  if (q.length > s.length) return -1;
  let score = 0, at = -1, run = 0;
  for (const ch of q) {
    const i = s.indexOf(ch, at + 1);
    if (i < 0) return -1;
    run = i === at + 1 ? run + 1 : 0;
    score += 1 + run * 2 + (i === 0 || /[\s\-—·(▸/…]/.test(s[i - 1]) ? 3 : 0);
    at = i;
  }
  return score - s.length * 0.01;
}

/** One entry's best score for a query, over its label, source label, alias and id. */
export function scoreEntry(e: Entry, query: string): number {
  let best = fuzzy(query, e.label);
  if (e.source && e.source !== e.label) best = Math.max(best, fuzzy(query, e.source));
  if (e.alias) best = Math.max(best, fuzzy(query, e.alias) - 0.5);
  // the id carries the word another tool would use, at a small discount
  best = Math.max(best, fuzzy(query, e.id.replace(/^[a-z]+:/, '').replace(/[-_]/g, ' ')) - 1);
  return best;
}

/**
 * The order to show entries in for a query.
 *
 * An empty query lists recently used commands first, then the rest in their
 * given order; otherwise matches only, best first, with recency breaking ties
 * so the command you ran yesterday beats its namesake.
 */
export function rank<T extends Entry>(entries: T[], query: string, recent: readonly string[] = []): T[] {
  const r = (e: T) => { const i = recent.indexOf(e.id); return i < 0 ? 1e9 : i; };
  if (!query.trim()) {
    return entries.map((e, i) => ({ e, i })).sort((a, b) => r(a.e) - r(b.e) || a.i - b.i).map(x => x.e);
  }
  return entries
    .map((e, i) => ({ e, i, s: scoreEntry(e, query) }))
    .filter(x => x.s >= 0)
    .sort((a, b) => b.s - a.s || r(a.e) - r(b.e) || a.i - b.i)
    .map(x => x.e);
}

/** A new recent list with `id` first, deduplicated and capped. */
export const pushRecent = (recent: readonly string[], id: string, cap = 8): string[] =>
  [id, ...recent.filter(x => x !== id)].slice(0, cap);

/**
 * Split "Link (⌘K)" into a label and its keys.
 *
 * Tool titles in this app carry their shortcut in brackets at the end — the
 * form the tooltip shows. The palette shows keys as chips beside the name, so
 * it takes them off the label rather than showing them twice. Only a bracket
 * that holds a modifier symbol is a shortcut; "Caption (figure)" is not.
 */
export function splitKeys(title: string): { label: string; keys?: string } {
  const m = /^(.*\S)\s*\(([^()]*[⌘⇧⌥⌃][^()]*)\)\s*$/.exec(title);
  return m ? { label: m[1], keys: m[2] } : { label: title };
}

/**
 * Is the text before a just-typed "/" empty enough to open the "/" menu?
 *
 * Only at the START of a block (whitespace before it is fine): a slash in the
 * middle of a sentence is "and/or" or a date, and a menu that springs open
 * there is the single most annoying thing such a feature can do.
 */
export const slashOpensAt = (text: string, slashAt: number): boolean =>
  text[slashAt] === '/' && text.slice(0, slashAt).trim() === '';
