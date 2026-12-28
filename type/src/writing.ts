// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The arithmetic behind the writing mode (focus.ts), kept DOM-free so a node
// rig can hold it: where the sentence around an offset starts and ends, how a
// run of text counts as words, and how long a document takes to read.
//
// Words are counted by the SAME rule as model.wordCount — whitespace-separated
// runs — so the chip, the status pill and a selection never disagree about
// what a word is. A second rule would be two answers to "how long is this".

/** Silent reading speed for prose, words per minute (Brysbaert 2019, 238). */
export const READING_WPM = 238;

/** Words in a run of text, by model.wordCount's rule. */
export const countWords = (text: string): number => {
  const s = text.trim();
  return s ? s.split(/\s+/).length : 0;
};

/** Whole minutes to read `words` — at least 1 once there is anything to read. */
export const readingMinutes = (words: number): number =>
  words <= 0 ? 0 : Math.max(1, Math.round(words / READING_WPM));

/**
 * The sentences of `text` as [from, to) ranges that tile it exactly, trailing
 * space included in the sentence before it (so a caret sitting in the gap
 * after a full stop still belongs to the sentence it just finished).
 *
 * Intl.Segmenter where it exists — it knows that "Dr. Smith" and "3.5" are
 * not ends, and it knows CJK full stops. The fallback is a plain terminator
 * rule, good enough for the paragraph-or-sentence choice it serves.
 */
export function sentences(text: string, locale?: string): Array<[number, number]> {
  if (!text) return [];
  const out: Array<[number, number]> = [];
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ index: number; segment: string }> } }).Segmenter;
  if (Seg) {
    try {
      for (const s of new Seg(locale, { granularity: 'sentence' }).segment(text)) out.push([s.index, s.index + s.segment.length]);
      if (out.length) return out;
    } catch { /* an unknown locale tag: fall through to the plain rule */ }
  }
  const re = /[^.!?…。！？]*(?:[.!?…。！？]+["'”’)\]]*\s*|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && m[0].length) out.push([m.index, m.index + m[0].length]);
  if (!out.length) out.push([0, text.length]);
  return out;
}

/**
 * The sentence holding offset `at`. A caret at the very end belongs to the
 * last sentence; one exactly on a boundary belongs to the sentence AFTER it,
 * which is where the next typed character will land.
 */
export function sentenceAt(text: string, at: number, locale?: string): [number, number] {
  const all = sentences(text, locale);
  if (!all.length) return [0, 0];
  const i = Math.max(0, Math.min(at, text.length));
  for (const r of all) if (i >= r[0] && i < r[1]) return r;
  return all[all.length - 1];
}

/**
 * A word goal typed by a person: "2000", "2,000", " 1 500 ". Anything that is
 * not a positive whole number of words (or is absurd) is no goal at all.
 */
export function parseGoal(raw: string): number | null {
  const n = Number(String(raw).replace(/[\s,._'’]/g, ''));
  return Number.isInteger(n) && n > 0 && n <= 10_000_000 ? n : null;
}
