// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Line numbering — the DOM-free half. See linenums.ts for the half that
// measures and draws.
//
// WHY A WORD PROCESSOR THAT ALREADY HAS PAGES NEEDS THIS. Pleadings,
// transcripts and contracts under negotiation are cited by line: "page 7,
// line 14". Word offers the numbers, but cannot promise that line 14 is the
// same line on the other side's machine — a .docx repaginates with the fonts
// and the printer driver it meets. bento/type's pagination is deterministic and
// the print is built from the very pass the editor took (print.ts), so a line
// number here is a stable address, which is the whole point of having one.
//
// THE SETTING IS DOCUMENT CONTENT, not a viewer preference — the way Word keeps
// it on the section. "Line 14" in an email only means something if the sender
// and the reader see the same numbering, so it travels in the file, syncs to
// collaborators and is covered by a signature (docclass.ts: 'content').
//
// It is ADDITIVE and absent means OFF: a file written before this existed has
// no field and prints byte-for-byte as it did (scripts/test-type-linenums.ts
// pins that against the base commit's print output).
//
// WHAT IS NUMBERED. Every line in the flow — paragraphs, headings, list
// items, quotes, captions, a table of contents, and BLANK lines too (an empty
// paragraph is a line on pleading paper) — as Word does. NOT table
// cells (a row of three cells is one visual line holding three texts, and Word
// does not number inside tables either) and NOT atomic blocks (a picture, a
// display formula, an embed): they have no lines to cite.
//
// SANITIZED ON EVERY READ, NEVER ON LOAD. A synced document never passes
// parseDoc, so a peer can hand this module anything; `readLineNumbers` is the
// only way any code here looks at the field, and it never throws. parseDoc
// keeps the stored value VERBATIM: it is signed content, and a value from a
// newer build (a restart mode or a step this one does not know) must survive
// a save here byte for byte — it simply renders with this build's fallback.

/** The document-level setting, as stored. */
export interface LineNumbers {
  /** 'page' (default): restart at 1 on every page. 'continuous': count on. */
  restart?: 'page' | 'continuous';
  /** show a number on every Nth line only (1 = every line). Default 1. */
  every?: number;
  /** unknown keys from a newer build ride along untouched */
  [extra: string]: unknown;
}

/** What the renderers use: every value present and in range. */
export interface LineNumbering { restart: 'page' | 'continuous'; every: number }

export const EVERY_MAX = 100;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The setting, cleaned — or undefined (numbering off) for anything that is not
 * a usable one. Total: never throws, whatever a file or a peer sends.
 */
export function readLineNumbers(v: unknown): LineNumbering | undefined {
  if (!isObj(v)) return undefined;
  const restart = v.restart === 'continuous' ? 'continuous' : 'page';
  const e = v.every;
  const every = typeof e === 'number' && Number.isInteger(e) && e >= 1 && e <= EVERY_MAX ? e : 1;
  return { restart, every };
}

/** A line box, in PAPER SPACE (y = 0 is the first line's top). */
export interface Line { top: number; bottom: number }

/**
 * Text rects → visual lines.
 *
 * A line holding a bold word is three text nodes and three rects at the same
 * height; a footnote marker is a fourth, smaller and raised. Rects that overlap
 * vertically by more than half of the smaller one are the same line, and the
 * line's box is its TALLEST run — the text line itself, not the union with a
 * raised marker, so a number centres on the text. Input in any order; output
 * sorted by top.
 */
export function mergeLines(rects: readonly Line[]): Line[] {
  const sorted = rects
    .filter(r => Number.isFinite(r.top) && Number.isFinite(r.bottom) && r.bottom > r.top)
    .slice().sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  const out: Line[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last) {
      const overlap = Math.min(last.bottom, r.bottom) - Math.max(last.top, r.top);
      const smaller = Math.min(last.bottom - last.top, r.bottom - r.top);
      if (overlap > smaller / 2) {
        // the line IS its tallest run: a raised superscript or footnote
        // marker belongs to the line but must not drag its centre upward
        if (r.bottom - r.top > last.bottom - last.top) { last.top = r.top; last.bottom = r.bottom; }
        continue;
      }
    }
    out.push({ top: r.top, bottom: r.bottom });
  }
  return out;
}

/** One number to draw. */
export interface NumberedLine {
  /** index into the pages array */
  page: number;
  /** paper-space top and height of the line */
  top: number;
  height: number;
  /** the line's number */
  n: number;
}

/**
 * Number the lines, page by page.
 *
 * A line belongs to the page whose window holds its TOP, with the same half-
 * pixel tolerance pagination breaks with — breaks fall on line tops, so a
 * line never straddles two windows. Only lines whose number is a multiple of
 * `every` are returned: counting by five shows 5, 10, 15 and keeps counting
 * the lines in between.
 */
export function numberLines(
  pages: ReadonlyArray<{ start: number; end: number }>,
  lines: readonly Line[],
  opts: LineNumbering,
): NumberedLine[] {
  const out: NumberedLine[] = [];
  let n = 0;
  let p = 0;
  for (const l of lines) {
    while (p < pages.length && l.top >= pages[p].end - 0.5) {
      p++;
      if (opts.restart === 'page') n = 0;
    }
    if (p >= pages.length) break;
    if (l.top < pages[p].start - 0.5) continue;      // above the first page: nothing to number
    n++;
    if (n % opts.every === 0) out.push({ page: p, top: l.top, height: l.bottom - l.top, n });
  }
  return out;
}

/**
 * The numbering of the LAST pagination pass, keyed by the metrics object that
 * pass produced. print.ts is handed that same object, so it reads exactly the
 * lines the editor measured — and a map from an older pass (or an older
 * document) can never be found under a newer pass's key. A WeakMap, so a pass
 * nobody holds any more takes its numbers with it.
 */
const BY_PASS = new WeakMap<object, NumberedLine[]>();
export const setPassLines = (metrics: object, lines: NumberedLine[]): void => { BY_PASS.set(metrics, lines); };
export const passLines = (metrics: object): NumberedLine[] | undefined => BY_PASS.get(metrics);

/** px between the numbers' right edge and the text column — Word's "Auto" is ¼″. */
export const GAP = 18;
