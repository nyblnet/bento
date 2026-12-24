// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Defined terms — where a contract defines its capitalised vocabulary, where it
// uses it, and where the two disagree.
//
// A contract is a small programming language: "Confidential Information" is
// declared once ("… means …", or "(the "Agreement")") and then referenced by
// its capitalised spelling for forty pages. The classic drafting bugs are the
// same ones a compiler catches: a name declared and never used, a name used
// before it is declared, a name declared twice, and — the expensive one — a
// capitalised word that LOOKS like a defined term and was never defined at all.
// Word and Google Docs have nothing for this; lawyers buy add-ins.
//
// PURE, and deliberately so: no DOM, no store, no i18n. termspanel.ts is the
// chrome; this file is what scripts/test-type-terms.ts holds to a corpus.
//
// Three rules shape it:
//
//  1. READER TEXT, MODEL OFFSETS. Tracked deletions are skipped (a struck
//     definition no longer defines anything), but every position reported is
//     an offset into `block.text`, because that is what the caret and the
//     highlights address. Each block keeps a map from reader index to model
//     offset.
//
//  2. LINEAR TIME. A document is attacker-controlled and can be large, so there
//     is no regex per term and no backtracking pattern anywhere: definitions
//     are found by a single scan for quote pairs, and uses by walking a token
//     trie of the defined terms (depth ≤ MAX_TERM_WORDS) once over each block.
//
//  3. PRECISION OVER RECALL for the heuristic. "Possibly undefined" fires only
//     on the strongest signal there is — a lower-case determiner followed by a
//     capitalised word mid-sentence ("the Supplier", "such Deliverables"),
//     seen at least twice — and it says it is a heuristic wherever it is shown.
//
// Results are NEVER stored in the document: this is a view over it.

import { type Block, type BlockKind } from './model.ts';

/** A place in the document, in model coordinates. */
export interface Span { block: string; index: number; from: number; to: number }

export type TermIssue = 'unused' | 'before' | 'duplicate';

export interface TermInfo {
  /** the term exactly as defined, e.g. "Confidential Information" */
  term: string;
  /** where it is defined — more than one is the 'duplicate' issue */
  defs: Span[];
  /** every capitalised use outside its own definition, in document order */
  uses: Span[];
  issues: TermIssue[];
}

export interface UndefinedInfo {
  /** the capitalised phrase, e.g. "Supplier" */
  phrase: string;
  uses: Span[];
}

export interface TermsReport { terms: TermInfo[]; undefined: UndefinedInfo[] }

/** A term longer than this many words is a sentence in quotes, not a term. */
export const MAX_TERM_WORDS = 8;
/** …and longer than this many characters, likewise. */
export const MAX_TERM_CHARS = 80;
/** Blocks this many characters long are scanned only up to here. */
export const MAX_BLOCK_SCAN = 200_000;

/** Block kinds whose text is prose a term can appear in. */
const PROSE: ReadonlySet<BlockKind> = new Set<BlockKind>(
  ['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'cell', 'caption']);
const HEADING: ReadonlySet<BlockKind> = new Set<BlockKind>(['h1', 'h2', 'h3']);

// ───────────────────────────────────────────────────────── characters

const OPEN_Q = new Set(['"', '\u201C', '\u201E', '\u00AB']);   // " “ „ «
const CLOSE_Q = new Set(['"', '\u201D', '\u201C', '\u00BB']);  // " ” “ »
const isUpper = (c: string): boolean => c !== c.toLowerCase() && c === c.toUpperCase();
const isWordChar = (c: string | undefined): boolean => !!c && /[\p{L}\p{N}_]/u.test(c);
const isSpace = (c: string | undefined): boolean => !!c && /\s/u.test(c);

/** Lower-case words a multi-word term may contain: "Statement of Work". */
const CONNECTORS = new Set(['of', 'and', 'the', 'to', 'in', 'for', 'or', 'on', 'by', 'under', 'with', 'a', 'an', 'at', 'as', 'per']);

/** Words allowed between "(" and the quoted term in an inline definition. */
const PAREN_LEAD = new Set(['the', 'a', 'an', 'each', 'any', 'this', 'these', 'such', 'its', 'their',
  'individually', 'collectively', 'together', 'jointly', 'severally', 'hereinafter', 'herein',
  'referred', 'to', 'as', 'called', 'and', 'or', 'all', 'both', 'respectively', 'below', 'above']);

/** Lower-case starts of the text after a quoted term that make it a definition. */
const MEANS = ['means', 'shall mean', 'will mean', 'mean ', 'mean,', 'has the meaning', 'have the meaning',
  'shall have the meaning', 'will have the meaning', 'has the meanings', 'have the meanings',
  'is defined', 'are defined', 'shall be defined', 'refers to', 'refer to', 'includes', 'include ',
  'shall include', 'is used', 'as used'];

/** Determiners that, lower-case, mark the next capitalised word as a term in use. */
const DETERMINERS = new Set(['the', 'such', 'each', 'any', 'all', 'this', 'that', 'these', 'those',
  'a', 'an', 'every', 'no', 'either', 'neither', 'both', 'other', 'relevant', 'applicable']);

/** Capitalised words the heuristic never treats as an undefined term. */
const NOT_TERMS = new Set([
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'United', 'States', 'Kingdom', 'European',
  'Union', 'Court', 'Courts', 'State', 'Section', 'Sections', 'Clause', 'Clauses', 'Article', 'Articles',
  'Schedule', 'Schedules', 'Exhibit', 'Exhibits', 'Annex', 'Annexes', 'Appendix', 'Appendices', 'Table',
  'Figure', 'Part', 'Parts', 'Paragraph', 'Paragraphs', 'Chapter', 'Page', 'English', 'French', 'German',
  'Spanish', 'Internet', 'GDPR', 'VAT', 'USD', 'EUR', 'GBP', 'Inc', 'Ltd', 'LLC', 'GmbH', 'PLC', 'AG', 'SA',
]);

// ───────────────────────────────────────────────────── per-block scan

/** What one block contributes, independent of every other block. Cached. */
interface BlockScan {
  /** reader text: block.text with tracked deletions removed */
  text: string;
  /** model offset of reader index i (length text.length + 1) */
  map: Int32Array;
  /** bold coverage per reader index (1 = bold) */
  bold: Uint8Array;
  /** word tokens: [start, end) pairs in reader indices */
  tok: Int32Array;
  defs: Array<{ term: string; from: number; to: number }>;
  /** heuristic candidates: capitalised words after a lower-case determiner */
  cands: Array<{ phrase: string; from: number; to: number }>;
  /**
   * Reader ranges that are NOT uses of a term: every definition's own quoted
   * name, and the name an inline definition gives a thing — the "Master
   * Services Agreement" of `This Master Services Agreement (this "Agreement")`,
   * whose "Services" is part of a title, not a use of "Services".
   */
  quiet: Array<[number, number]>;
}

const CACHE = new WeakMap<Block, BlockScan>();

function scanBlock(b: Block): BlockScan {
  const hit = CACHE.get(b);
  if (hit) return hit;
  const raw = b.text.length > MAX_BLOCK_SCAN ? b.text.slice(0, MAX_BLOCK_SCAN) : b.text;
  // reader text and its offset map, in one pass over the deletions
  const dels = (b.marks ?? []).filter(m => m.t === 'del').map(m => [m.from, m.to] as const)
    .sort((x, y) => x[0] - y[0]);
  const keep = new Uint8Array(raw.length).fill(1);
  for (const [f, t] of dels) for (let i = Math.max(0, f); i < Math.min(t, raw.length); i++) keep[i] = 0;
  let text = '';
  const map: number[] = [];
  for (let i = 0; i < raw.length; i++) if (keep[i]) { text += raw[i]; map.push(i); }
  map.push(raw.length);
  const boldModel = new Uint8Array(raw.length);
  for (const m of b.marks ?? []) {
    if (m.t !== 'b') continue;
    for (let i = Math.max(0, m.from); i < Math.min(m.to, raw.length); i++) boldModel[i] = 1;
  }
  const bold = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bold[i] = boldModel[map[i]];

  // tokens: maximal runs of word characters
  const tok: number[] = [];
  for (let i = 0; i < text.length;) {
    if (!isWordChar(text[i])) { i++; continue; }
    const s = i;
    while (i < text.length && isWordChar(text[i])) i++;
    tok.push(s, i);
  }
  const scan: BlockScan = {
    text, map: Int32Array.from(map), bold, tok: Int32Array.from(tok), defs: [], cands: [], quiet: [],
  };
  findDefs(scan);
  // sorted and merged, so the use filter walks them with one pointer
  scan.quiet.sort((x, y) => x[0] - y[0]);
  const merged: Array<[number, number]> = [];
  for (const r of scan.quiet) {
    const top = merged[merged.length - 1];
    if (top && r[0] <= top[1]) top[1] = Math.max(top[1], r[1]); else merged.push([r[0], r[1]]);
  }
  scan.quiet = merged;
  if (!HEADING.has(b.kind)) findCandidates(scan);
  CACHE.set(b, scan);
  return scan;
}

/** Is `s` shaped like a term: capitalised words, optional connectors, ≤ 8 words? */
export function termShape(s: string): boolean {
  if (!s || s.length > MAX_TERM_CHARS || s !== s.trim()) return false;
  if (!isUpper(s[0]) && !/\p{N}/u.test(s[0])) return false;
  if (/[.,;:!?()[\]{}"“”«»\n]/u.test(s)) return false;
  const words = s.split(/\s+/);
  if (words.length > MAX_TERM_WORDS) return false;
  // every word capitalised, a number, a connector, or a symbol like "&"
  for (const w of words) {
    if (isUpper(w[0]) || /\p{N}/u.test(w[0])) continue;
    if (CONNECTORS.has(w)) continue;
    if (!isWordChar(w[0]) && w.length <= 2) continue;
    return false;
  }
  // a connector may not end the term ("Terms of")
  return !CONNECTORS.has(words[words.length - 1]);
}

/** Quote pairs whose content is term-shaped and whose context defines it. */
function findDefs(s: BlockScan): void {
  const t = s.text;
  let parenDepth = 0;
  let parenStart = -1;
  let lastCloseInParen = -1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '(') { parenDepth++; parenStart = i; lastCloseInParen = -1; continue; }
    if (c === ')') { if (parenDepth) parenDepth--; if (!parenDepth) { parenStart = -1; lastCloseInParen = -1; } continue; }
    if (!OPEN_Q.has(c)) continue;
    // the closing quote, within MAX_TERM_CHARS
    let j = i + 1;
    const lim = Math.min(t.length, i + 1 + MAX_TERM_CHARS + 1);
    while (j < lim && !CLOSE_Q.has(t[j]) && t[j] !== '\n') j++;
    if (j >= lim || !CLOSE_Q.has(t[j])) continue;
    // French typography pads guillemets: « Données »
    let a = i + 1, z = j;
    if (c === '\u00AB') { while (a < z && isSpace(t[a])) a++; while (z > a && isSpace(t[z - 1])) z--; }
    const term = t.slice(a, z);
    const shaped = termShape(term);
    let defined = false;
    if (shaped) {
      if (parenDepth > 0) {
        // (the "Agreement") · (each, a "Party" and together the "Parties").
        // The lead is at most LEAD_MAX characters: a longer one is not an
        // inline definition, and slicing an unbounded one per quote inside a
        // long open parenthesis was quadratic.
        const ls = lastCloseInParen >= 0 ? lastCloseInParen + 1 : parenStart + 1;
        defined = i - ls <= LEAD_MAX && leadOk(t.slice(ls, i));
        if (defined && lastCloseInParen < 0) {
          const named = namedBefore(s, parenStart);
          if (named) s.quiet.push(named);
        }
      }
      if (!defined) defined = meansAfter(t, j + 1);
    }
    if (defined) {
      s.defs.push({ term, from: a, to: z });
      s.quiet.push([a, z]);
      if (parenDepth > 0) lastCloseInParen = j;
    }
    i = j;   // never rescan inside a quote: keeps the pass linear
  }
  // bold definitions with no quotes: **Services** means …
  for (let i = 0; i < t.length;) {
    if (!s.bold[i] || !isWordChar(t[i]) || (i > 0 && s.bold[i - 1] && isWordChar(t[i - 1]))) { i++; continue; }
    let j = i;
    while (j < t.length && s.bold[j]) j++;
    const term = t.slice(i, j).trim();
    if (termShape(term) && !OPEN_Q.has(t[i - 1] ?? '') && meansAfter(t, j)) {
      const from = i + t.slice(i, j).indexOf(term);
      s.defs.push({ term, from, to: from + term.length });
      s.quiet.push([from, from + term.length]);
    }
    i = j + 1;
  }
}

/** The longest lead an inline definition may have: `(individually, each a "Party"`. */
const LEAD_MAX = 60;

/**
 * The capitalised phrase right before an inline definition's "(" —
 * "Master Services Agreement" in `This Master Services Agreement (this
 * "Agreement")` — as a reader range, or null. Walks back over at most
 * MAX_TERM_WORDS tokens, so it is bounded however long the block is.
 */
function namedBefore(s: BlockScan, paren: number): [number, number] | null {
  const t = s.text, tok = s.tok;
  // the last token ending before the parenthesis, by binary search
  let lo = 0, hi = tok.length / 2 - 1, last = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tok[2 * mid + 1] <= paren) { last = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (last < 0 || /\S/u.test(t.slice(tok[2 * last + 1], paren))) return null;
  let first = -1;
  for (let w = last, words = 0; w >= 0 && words < MAX_TERM_WORDS; w--, words++) {
    const word = t.slice(tok[2 * w], tok[2 * w + 1]);
    if (isUpper(word[0]) || /\p{N}/u.test(word[0])) first = w;
    else if (!CONNECTORS.has(word)) break;
    if (w > 0 && t.slice(tok[2 * w - 1], tok[2 * w]) !== ' ') break;
  }
  return first < 0 ? null : [tok[2 * first], tok[2 * last + 1]];
}

function leadOk(lead: string): boolean {
  const words = lead.toLowerCase().split(/[\s,;:]+/).filter(Boolean);
  if (words.length > 6) return false;
  return words.every(w => PAREN_LEAD.has(w));
}

function meansAfter(t: string, at: number): boolean {
  let k = at;
  const stop = Math.min(t.length, at + 6);
  while (k < stop && (isSpace(t[k]) || t[k] === ',' || t[k] === ':' || t[k] === ')')) k++;
  const tail = t.slice(k, k + 28).toLowerCase();
  return MEANS.some(m => tail.startsWith(m));
}

/** "the Supplier", "such Deliverables" — a lower-case determiner, then capitals. */
function findCandidates(s: BlockScan): void {
  const t = s.text, tok = s.tok;
  const n = tok.length / 2;
  const word = (w: number) => t.slice(tok[2 * w], tok[2 * w + 1]);
  /** token w+1 follows token w after exactly one space */
  const adjacent = (w: number) => w + 1 < n && tok[2 * w + 2] === tok[2 * w + 1] + 1 && t[tok[2 * w + 1]] === ' ';
  const capital = (w: string) => isUpper(w[0]) && w.length >= 2 && !(w.length <= 3 && w === w.toUpperCase());
  for (let w = 0; w < n; w++) {
    // lower-case only: "The" at a sentence start is not a signal
    if (!DETERMINERS.has(word(w)) || !adjacent(w)) continue;
    const parts: string[] = [];
    let e = w + 1;
    let bad = false;
    while (e < n && parts.length < 4) {
      const x = word(e);
      if (!capital(x)) break;
      if (NOT_TERMS.has(x)) { bad = true; break; }
      parts.push(x);
      if (!adjacent(e)) break;
      e++;
    }
    if (bad || !parts.length) continue;
    const from = tok[2 * (w + 1)];
    // inside quotes it is a definition or a citation, not a use
    if (OPEN_Q.has(t[from - 1] ?? '')) continue;
    const phrase = parts.join(' ');
    s.cands.push({ phrase, from, to: from + phrase.length });
  }
}

// ───────────────────────────────────────────────────────── the trie

interface Node { kids: Map<string, Node>; term?: string }

/** Tokenise a term the way blocks are tokenised: words, and the gaps between. */
function termKeys(term: string): string[] | null {
  const keys: string[] = [];
  let i = 0, gap = '';
  while (i < term.length) {
    if (isWordChar(term[i])) {
      const s = i;
      while (i < term.length && isWordChar(term[i])) i++;
      keys.push((keys.length ? gap : '') + '\u0001' + term.slice(s, i));
      gap = '';
    } else { gap += isSpace(term[i]) ? ' ' : term[i]; i++; }
  }
  return keys.length && keys.length <= MAX_TERM_WORDS * 2 ? keys : null;
}

/** A plural for a term's last word: Party → Parties, Service → Services. */
export function pluralOf(term: string): string {
  if (/[^aeiou]y$/i.test(term)) return term.slice(0, -1) + 'ies';
  if (/(s|x|z|ch|sh)$/i.test(term)) return term + 'es';
  return term + 's';
}

/**
 * Every plural spelling a term is used in: the last word pluralised, and for a
 * term with an "of" phrase the head noun instead — "Statements of Work".
 * English rules only; a term in another language still matches exactly.
 */
export function pluralsOf(term: string): string[] {
  const out = [pluralOf(term)];
  const m = / of /.exec(term);
  if (m) out.push(pluralOf(term.slice(0, m.index)) + term.slice(m.index));
  return out;
}

function buildTrie(terms: Iterable<string>): Node {
  const root: Node = { kids: new Map() };
  const add = (form: string, term: string) => {
    const keys = termKeys(form);
    if (!keys) return;
    let n = root;
    for (const k of keys) {
      let next = n.kids.get(k);
      if (!next) { next = { kids: new Map() }; n.kids.set(k, next); }
      n = next;
    }
    if (n.term === undefined) n.term = term;
  };
  // exact spellings first, so a term defined in its own right ("Parties")
  // owns that spelling rather than becoming the plural of another ("Party")
  const all = [...terms];
  for (const term of all) add(term, term);
  for (const term of all) for (const p of pluralsOf(term)) add(p, term);
  return root;
}

/** Longest-match uses of any term in one block, in reader indices. */
function matchBlock(s: BlockScan, root: Node): Array<{ term: string; from: number; to: number }> {
  const out: Array<{ term: string; from: number; to: number }> = [];
  const t = s.text, tok = s.tok;
  const n = tok.length / 2;
  for (let w = 0; w < n;) {
    let node: Node | undefined = root.kids.get('\u0001' + t.slice(tok[2 * w], tok[2 * w + 1]));
    let best = -1, bestTerm = '';
    let k = w;
    while (node) {
      if (node.term !== undefined) { best = k; bestTerm = node.term; }
      if (k + 1 >= n || k - w + 1 >= MAX_TERM_WORDS * 2) break;
      const gapRaw = t.slice(tok[2 * k + 1], tok[2 * k + 2]);
      if (gapRaw.length > 3) break;
      const gap = gapRaw.replace(/\s/gu, ' ');
      node = node.kids.get(gap + '\u0001' + t.slice(tok[2 * (k + 1)], tok[2 * (k + 1) + 1]));
      k++;
    }
    if (best >= 0) {
      out.push({ term: bestTerm, from: tok[2 * w], to: tok[2 * best + 1] });
      w = best + 1;
    } else w++;
  }
  return out;
}

// ───────────────────────────────────────────────────────── the report

const before = (a: Span, b: Span): boolean => a.index < b.index || (a.index === b.index && a.from < b.from);

/** Analyse a document body. Pure; cached per block object. */
export function analyzeTerms(body: readonly Block[]): TermsReport {
  const scans: Array<{ b: Block; index: number; s: BlockScan }> = [];
  body.forEach((b, index) => { if (PROSE.has(b.kind) && b.text) scans.push({ b, index, s: scanBlock(b) }); });

  const headings = new Set(scans.filter(x => HEADING.has(x.b.kind)).map(x => x.index));
  const byTerm = new Map<string, TermInfo>();
  const defAt = new Set<string>();    // "index:from" of every definition span, to skip as a use
  for (const { b, index, s } of scans) {
    for (const d of s.defs) {
      let info = byTerm.get(d.term);
      if (!info) { info = { term: d.term, defs: [], uses: [], issues: [] }; byTerm.set(d.term, info); }
      const span = { block: b.id, index, from: s.map[d.from], to: s.map[d.to - 1] + 1 };
      info.defs.push(span);
      defAt.add(`${index}:${d.from}`);
    }
  }

  if (byTerm.size) {
    const root = buildTrie(byTerm.keys());
    for (const { b, index, s } of scans) {
      const quiet = s.quiet;
      let q = 0;
      for (const m of matchBlock(s, root)) {
        if (defAt.has(`${index}:${m.from}`)) continue;
        // inside a definition's own name, or the name an inline definition
        // gives: matches arrive in order, so one pointer walks the ranges
        while (q < quiet.length && quiet[q][1] <= m.from) q++;
        if (q < quiet.length && m.from >= quiet[q][0] && m.to <= quiet[q][1]) continue;
        byTerm.get(m.term)!.uses.push({ block: b.id, index, from: s.map[m.from], to: s.map[m.to - 1] + 1 });
      }
    }
  }

  for (const info of byTerm.values()) {
    if (info.defs.length > 1) info.issues.push('duplicate');
    if (!info.uses.length) info.issues.push('unused');
    else {
      const def = info.defs[0];
      // a use earlier in the SAME block is the definition's own sentence —
      // "This Agreement (the "Agreement")" — and not a drafting error
      // and a heading — the agreement's own title — names it before anything defines it
      const early = info.uses.find(u => before(u, def) && u.index !== def.index && !headings.has(u.index));
      if (early) info.issues.push('before');
    }
  }

  // the heuristic: determiner + capitalised phrase, ≥ 2 sightings, never defined
  const known = new Set<string>();
  for (const term of byTerm.keys()) {
    known.add(term); for (const p of pluralsOf(term)) known.add(p);
    for (const w of term.split(/\s+/)) { known.add(w); known.add(pluralOf(w)); }
  }
  const und = new Map<string, UndefinedInfo>();
  for (const { b, index, s } of scans) {
    for (const c of s.cands) {
      if (known.has(c.phrase) || c.phrase.split(' ').some(w => known.has(w))) continue;
      let u = und.get(c.phrase);
      if (!u) { u = { phrase: c.phrase, uses: [] }; und.set(c.phrase, u); }
      if (u.uses.length < 500) u.uses.push({ block: b.id, index, from: s.map[c.from], to: s.map[c.to - 1] + 1 });
    }
  }

  const coll = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
  return {
    terms: [...byTerm.values()].sort((a, b) => coll(a.term, b.term)),
    undefined: [...und.values()].filter(u => u.uses.length >= 2).sort((a, b) => coll(a.phrase, b.phrase)),
  };
}

/** How many issues a report carries, for a badge. The heuristic counts too. */
export const issueCount = (r: TermsReport): number =>
  r.terms.reduce((n, t) => n + t.issues.length, 0) + r.undefined.length;
