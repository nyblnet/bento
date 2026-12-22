// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Style check: the prose linter. Pure — no DOM, no document — so it runs in a
// node rig and its offsets can be asserted exactly.
//
// WHAT IT IS FOR. iA Writer's Style Check and Word's Editor both answer the
// same question: "which of my words are doing nothing?" This answers it
// offline, in the file, with no account and no server reading the contract.
// The findings are a VIEW: stylecheck.ts paints them with the CSS Custom
// Highlight API and nothing here can reach the model, the print or the save.
//
// TWO RULES THAT SHAPE THE CODE.
//
//  1. LINEAR TIME, NO CLEVER REGEX. The input is attacker-controlled (any
//     document anyone emailed you) and the linter runs on every keystroke's
//     debounce. So the text is tokenised ONCE by a hand-written scanner, and
//     every check walks the token list with a bounded look-ahead (phrases are
//     at most PHRASE_MAX words). Nothing backtracks, so a 1 MB paragraph of
//     "aaaa…" costs what a 1 MB paragraph of prose costs.
//  2. WORDS, NOT SUBSTRINGS. "just" must not fire inside "justice". A token is
//     a maximal run of letters, marks and digits (Unicode-aware via \p{…}
//     tested one code point at a time), with an apostrophe allowed BETWEEN
//     letters so "don't" is one word.
//
// The passive-voice check is a HEURISTIC (a form of "be" followed by a past
// participle) and is labelled so in the UI. It is English-only; other
// languages ship fillers (and whatever else is listed for them) and nothing
// that would need a grammar to be right.

import type { Block } from './model.ts';

export type FindingKind =
  | 'filler' | 'weasel' | 'redundancy' | 'cliche' | 'legalese' | 'repeat' | 'passive' | 'long';

export const KINDS: readonly FindingKind[] =
  ['filler', 'weasel', 'redundancy', 'cliche', 'legalese', 'repeat', 'passive', 'long'];

export interface Fix {
  /** offsets into the linted text; may be wider than the finding (a space) */
  from: number;
  to: number;
  text: string;
  /**
   * The text the fix replaces, as it was when linted (set on BLOCK findings,
   * in model terms). Applying checks it first: a peer's edit, or anything
   * that lands between lint and click, can move the words under stale
   * offsets, and splicing there would delete the wrong text.
   */
  was?: string;
}

export interface Finding {
  /** inclusive offset into the linted text */
  from: number;
  /** exclusive */
  to: number;
  kind: FindingKind;
  /** a stable code; the UI turns it into a sentence (see stylecheck.ts) */
  hint: string;
  /** a suggested edit, when one is unambiguous */
  fix?: Fix;
}

/** Sentences longer than this are flagged. */
export const LONG_SENTENCE = 35;
/** The longest phrase any list may contain, in words. */
const PHRASE_MAX = 7;

interface Lists {
  filler?: string[];
  weasel?: string[];
  /** phrase → the shorter phrase that says the same */
  redundancy?: Record<string, string>;
  cliche?: string[];
  /** phrase → replacement ('' = flag only, no fix) */
  legalese?: Record<string, string>;
  /** words a doubled occurrence of is often correct ("had had") */
  repeatOk?: string[];
  passive?: boolean;
}

// ───────────────────────────────────────────────────────────────── lists
//
// Lower case, words separated by single spaces. Hyphens and slashes in the
// text are word separators, so "low-hanging fruit" is listed as three words
// and matches either spelling. "and/or" is the one check that cares about the
// separator and has its own code below.

const EN: Lists = {
  filler: [
    'very', 'really', 'just', 'actually', 'basically', 'literally', 'totally',
    'simply', 'quite', 'rather', 'somewhat', 'definitely', 'honestly',
    'obviously', 'essentially', 'extremely', 'incredibly', 'truly',
  ],
  weasel: [
    'arguably', 'virtually', 'fairly', 'relatively', 'reportedly',
    'some people say', 'many people believe', 'it is said', 'it is believed',
    'studies show', 'experts agree', 'it has been suggested',
  ],
  redundancy: {
    'end result': 'result',
    'past history': 'history',
    'free gift': 'gift',
    'advance planning': 'planning',
    'absolutely essential': 'essential',
    'added bonus': 'bonus',
    'basic fundamentals': 'fundamentals',
    'close proximity': 'proximity',
    'completely eliminate': 'eliminate',
    'final outcome': 'outcome',
    'future plans': 'plans',
    'joint collaboration': 'collaboration',
    'new innovation': 'innovation',
    'past experience': 'experience',
    'unexpected surprise': 'surprise',
    'true facts': 'facts',
    'revert back': 'revert',
    'repeat again': 'repeat',
    'still remains': 'remains',
    'in order to': 'to',
    'due to the fact that': 'because',
    'at this point in time': 'now',
    'for the purpose of': 'to',
    'in the event that': 'if',
    'with regard to': 'about',
    'in spite of the fact that': 'although',
    'each and every': 'each',
    'first and foremost': 'first',
    'period of time': 'period',
  },
  cliche: [
    'at the end of the day', 'think outside the box', 'low hanging fruit',
    'move the needle', 'circle back', 'touch base', 'game changer',
    'paradigm shift', 'win win', 'going forward', 'it goes without saying',
    'needless to say', 'avoid like the plague', 'in this day and age',
    'last but not least', 'level playing field', 'tip of the iceberg',
    'hit the ground running', 'best of breed', 'deep dive',
  ],
  legalese: {
    'any and all': 'all',
    'null and void': 'void',
    'full and complete': 'complete',
    'true and correct': 'true',
    'unless and until': 'until',
    'by and between': 'between',
    'hereinafter': '',
    'witnesseth': '',
    'aforesaid': '',
    'heretofore': '',
    'best efforts': '',
  },
  repeatOk: ['had', 'that', 'is', 'do', 'bye', 'no', 'very', 'so', 'ha', 'la'],
  passive: true,
};

const DE: Lists = {
  filler: ['eigentlich', 'irgendwie', 'halt', 'eben', 'wirklich', 'quasi', 'sozusagen', 'gewissermaßen', 'ziemlich', 'einfach', 'grundsätzlich'],
  repeatOk: ['die', 'das'],
};
const FR: Lists = {
  filler: ['vraiment', 'juste', 'franchement', 'littéralement', 'carrément', 'globalement', 'clairement', 'absolument', 'simplement', 'tout à fait'],
  repeatOk: ['nous', 'vous'],
};
const ES: Lists = {
  filler: ['realmente', 'básicamente', 'literalmente', 'simplemente', 'totalmente', 'prácticamente', 'obviamente', 'sinceramente', 'bastante'],
  repeatOk: [],
};

const LISTS: Record<string, Lists> = { en: EN, de: DE, fr: FR, es: ES };

/** The languages this linter has lists for. */
export const LANGS: readonly string[] = Object.keys(LISTS);

/** 'de-AT' → 'de'; anything unknown → 'en'. */
export function langFor(tag: string | undefined | null): string {
  const base = String(tag ?? '').toLowerCase().split(/[-_]/)[0];
  return base in LISTS ? base : 'en';
}

// ──────────────────────────────────────────────────────────── tokens

export interface Token { from: number; to: number; w: string }

const LETTER = /[\p{L}\p{M}\p{N}]/u;
const isWordCp = (c: string): boolean => LETTER.test(c);
const APOS = new Set(["'", '\u2019']);

/**
 * Words of `text`, in order, lower-cased. One pass, by code point.
 *
 * An apostrophe joins two word characters ("don't", "client’s") and nothing
 * else, so a quoted 'word' does not swallow its quotes.
 */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const n = text.length;
  // Width (in UTF-16 units) of the word character at i, or 0. ASCII answers
  // from the char code; everything else asks the Unicode property regex.
  const wordAt = (i: number): number => {
    const c = text.charCodeAt(i);
    if (c < 128) return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ? 1 : 0;
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    return isWordCp(ch) ? ch.length : 0;
  };
  let i = 0;
  while (i < n) {
    const w0 = wordAt(i);
    if (!w0) { i++; continue; }
    const from = i;
    i += w0;
    while (i < n) {
      const w = wordAt(i);
      if (w) { i += w; continue; }
      if (APOS.has(text[i]) && i + 1 < n && wordAt(i + 1)) { i += 1; continue; }
      break;
    }
    out.push({ from, to: i, w: text.slice(from, i).toLowerCase().replace(/\u2019/g, "'") });
  }
  return out;
}

// ─────────────────────────────────────────────────────── phrase index
//
// first word → phrases starting with it (each as a word array), longest first,
// so "in the event that" wins over a shorter phrase sharing its start.

interface Phrase { words: string[]; key: string }
type Index = Map<string, Phrase[]>;

function index(phrases: Iterable<string>): Index {
  const m: Index = new Map();
  for (const key of phrases) {
    const words = key.split(' ').filter(Boolean);
    if (!words.length || words.length > PHRASE_MAX) continue;
    const list = m.get(words[0]) ?? [];
    list.push({ words, key });
    m.set(words[0], list);
  }
  for (const list of m.values()) list.sort((a, b) => b.words.length - a.words.length);
  return m;
}

const INDEX_CACHE = new Map<string, Record<string, Index>>();
function indexes(lang: string): Record<string, Index> {
  let c = INDEX_CACHE.get(lang);
  if (c) return c;
  const L = LISTS[lang] ?? EN;
  c = {
    filler: index(L.filler ?? []),
    weasel: index(L.weasel ?? []),
    redundancy: index(Object.keys(L.redundancy ?? {})),
    cliche: index(L.cliche ?? []),
    legalese: index(Object.keys(L.legalese ?? {})),
  };
  INDEX_CACHE.set(lang, c);
  return c;
}

/**
 * The longest phrase in `idx` starting at token i, if the words between its
 * tokens are separated only by spaces, hyphens or slashes — never by a
 * sentence or clause boundary ("very. Good" is not a phrase).
 */
function matchAt(idx: Index, toks: readonly Token[], i: number, text: string): Phrase | null {
  const list = idx.get(toks[i].w);
  if (!list) return null;
  for (const p of list) {
    if (i + p.words.length > toks.length) continue;
    let ok = true;
    for (let k = 1; k < p.words.length; k++) {
      if (toks[i + k].w !== p.words[k] || !joiner(text, toks[i + k - 1].to, toks[i + k].from)) { ok = false; break; }
    }
    if (ok) return p;
  }
  return null;
}

/** Is the gap between two words a plain join (whitespace, hyphen, slash)? */
function joiner(text: string, a: number, b: number): boolean {
  if (b - a > 4) return false;
  for (let k = a; k < b; k++) if (!/[\s\-\u2010\u2011/]/.test(text[k])) return false;
  return b > a;
}

/** Is the gap only whitespace (and at least one character of it)? */
function spaceOnly(text: string, a: number, b: number): boolean {
  if (b <= a) return false;
  for (let k = a; k < b; k++) if (!/\s/.test(text[k])) return false;
  return true;
}

/**
 * Remove [from,to) and ONE adjacent run of spaces, so deleting a filler word
 * leaves "is good" rather than "is  good". Prefer the space after; at the end
 * of the text (or before punctuation) take the space before.
 */
function removal(text: string, from: number, to: number): Fix {
  let b = to;
  while (b < text.length && text[b] === ' ') b++;
  if (b > to && b < text.length && !/[.,;:!?)\]}]/.test(text[b])) return { from, to: b, text: '' };
  let a = from;
  while (a > 0 && text[a - 1] === ' ') a--;
  if (a < from) return { from: a, to, text: '' };
  return { from, to: b, text: '' };
}

/** Keep the case of the first letter when a phrase is replaced ("In order to" → "To"). */
function caseLike(src: string, rep: string): string {
  if (!rep) return rep;
  const c = src[0];
  return c && c !== c.toLowerCase() ? rep[0].toUpperCase() + rep.slice(1) : rep;
}

// ───────────────────────────────────────────────────────────── passive

const BE = new Set(['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', "isn't", "aren't", "wasn't", "weren't"]);
const IRREGULAR = new Set([
  'arisen', 'awoken', 'beaten', 'become', 'begun', 'bent', 'bound', 'bitten', 'blown', 'broken', 'brought',
  'built', 'bought', 'caught', 'chosen', 'come', 'cut', 'dealt', 'done', 'drawn', 'driven', 'eaten',
  'fallen', 'fed', 'felt', 'fought', 'found', 'forbidden', 'forgotten', 'forgiven', 'frozen', 'given',
  'gone', 'grown', 'hung', 'heard', 'hidden', 'hit', 'held', 'hurt', 'kept', 'known', 'laid', 'led',
  'left', 'lent', 'let', 'lost', 'made', 'meant', 'met', 'paid', 'put', 'read', 'ridden', 'rung',
  'risen', 'run', 'said', 'seen', 'sought', 'sold', 'sent', 'set', 'shaken', 'shot', 'shown', 'shut',
  'sung', 'sunk', 'slain', 'spent', 'spoken', 'spun', 'spread', 'stolen', 'struck', 'sworn', 'swept',
  'taken', 'taught', 'torn', 'told', 'thought', 'thrown', 'understood', 'undertaken', 'upheld', 'woken',
  'worn', 'won', 'withdrawn', 'withheld', 'written', 'overseen', 'overtaken', 'overridden', 'undone',
]);
/** -ed words that are almost always adjectives after "be", not passives */
const ED_ADJ = new Set(['tired', 'interested', 'excited', 'bored', 'pleased', 'worried', 'married', 'supposed', 'used', 'concerned', 'prepared', 'scared', 'need', 'red', 'bed', 'shed', 'hundred', 'sacred', 'naked', 'wicked', 'aged', 'ragged', 'beloved', 'learned']);

/** abbreviations whose full stop does not end a sentence (lower case, no dot) */
const ABBR = new Set(['e', 'g', 'i', 'eg', 'ie', 'etc', 'vs', 'cf', 'mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'no', 'nos', 'inc', 'ltd', 'co', 'corp', 'art', 'arts', 'sec', 'para', 'p', 'pp', 'fig', 'approx', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec']);

const participle = (w: string): boolean =>
  IRREGULAR.has(w) || (w.length > 4 && w.endsWith('ed') && !ED_ADJ.has(w));

// ──────────────────────────────────────────────────────────────── lint

/**
 * Every finding in `text`, sorted by position. `kinds` restricts the checks
 * (all by default). Never throws on any input.
 */
export function lint(text: string, lang = 'en', kinds: ReadonlySet<FindingKind> = new Set(KINDS)): Finding[] {
  if (typeof text !== 'string' || !text) return [];
  const L = LISTS[lang] ?? EN;
  const ix = indexes(LISTS[lang] ? lang : 'en');
  const toks = tokenize(text);
  const out: Finding[] = [];
  /** tokens already claimed by a phrase finding, so "in order to" is not also a filler */
  const taken = new Uint8Array(toks.length);
  const span = (i: number, n: number) => text.slice(toks[i].from, toks[i + n - 1].to);

  // Phrase lists first, longest-intent first: a redundancy or legal doublet
  // explains a span better than a filler inside it.
  const phraseKinds: Array<[FindingKind, Index, ((p: Phrase, i: number) => Fix | undefined)]> = [
    ['legalese', ix.legalese, (p, i) => {
      const rep = (L.legalese ?? {})[p.key];
      return rep ? { from: toks[i].from, to: toks[i + p.words.length - 1].to, text: caseLike(span(i, p.words.length), rep) } : undefined;
    }],
    ['redundancy', ix.redundancy, (p, i) => {
      const rep = (L.redundancy ?? {})[p.key];
      return { from: toks[i].from, to: toks[i + p.words.length - 1].to, text: caseLike(span(i, p.words.length), rep) };
    }],
    ['cliche', ix.cliche, () => undefined],
    ['weasel', ix.weasel, () => undefined],
    ['filler', ix.filler, (p, i) => removal(text, toks[i].from, toks[i + p.words.length - 1].to)],
  ];
  for (const [kind, idx, fixer] of phraseKinds) {
    if (!kinds.has(kind) || !idx.size) continue;
    for (let i = 0; i < toks.length; i++) {
      if (taken[i]) continue;
      const p = matchAt(idx, toks, i, text);
      if (!p) continue;
      const n = p.words.length;
      let clash = false;
      for (let k = 0; k < n; k++) if (taken[i + k]) { clash = true; break; }
      if (clash) continue;
      for (let k = 0; k < n; k++) taken[i + k] = 1;
      const f: Finding = { from: toks[i].from, to: toks[i + n - 1].to, kind, hint: `${kind}:${p.key}` };
      const fix = fixer(p, i);
      if (fix) f.fix = fix;
      out.push(f);
      i += n - 1;
    }
  }

  // "and/or" — the one check that needs its separator.
  if (kinds.has('legalese') && lang === 'en') {
    for (let i = 0; i + 1 < toks.length; i++) {
      if (toks[i].w === 'and' && toks[i + 1].w === 'or' && text.slice(toks[i].to, toks[i + 1].from) === '/') {
        out.push({ from: toks[i].from, to: toks[i + 1].to, kind: 'legalese', hint: 'legalese:and/or' });
      }
    }
  }

  // Doubled words, across whitespace only ("the the", "the\nthe").
  if (kinds.has('repeat')) {
    const ok = new Set(L.repeatOk ?? []);
    for (let i = 1; i < toks.length; i++) {
      const a = toks[i - 1], b = toks[i];
      if (a.w !== b.w || ok.has(b.w) || /^\p{N}+$/u.test(b.w)) continue;
      if (!spaceOnly(text, a.to, b.from)) continue;
      out.push({ from: b.from, to: b.to, kind: 'repeat', hint: 'repeat', fix: { from: a.to, to: b.to, text: '' } });
    }
  }

  // Passive voice: be-verb, at most one -ly adverb, a participle.
  if (kinds.has('passive') && L.passive) {
    for (let i = 0; i + 1 < toks.length; i++) {
      if (!BE.has(toks[i].w)) continue;
      let j = i + 1;
      if (toks[j].w.endsWith('ly') && j + 1 < toks.length && spaceOnly(text, toks[i].to, toks[j].from)) j++;
      if (!spaceOnly(text, toks[j - 1].to, toks[j].from)) continue;
      if (!participle(toks[j].w)) continue;
      out.push({ from: toks[i].from, to: toks[j].to, kind: 'passive', hint: 'passive' });
    }
  }

  // Long sentences. A sentence ends at . ! ? … followed by whitespace or the
  // end, so "e.g." and "3.5" do not end one, and a block is never longer than
  // its own text.
  if (kinds.has('long')) {
    let start = 0, words = 0, firstTok = -1;
    let t = 0;
    const flush = (end: number) => {
      if (words > LONG_SENTENCE && firstTok >= 0) {
        out.push({ from: toks[firstTok].from, to: end, kind: 'long', hint: 'long' });
      }
      words = 0; firstTok = -1;
    };
    for (let k = 0; k < text.length; k++) {
      while (t < toks.length && toks[t].from === k) {
        if (firstTok < 0) firstTok = t;
        words++;
        k = toks[t].to - 1;
        t++;
      }
      const c = text[k];
      // "e.g.", "Mr.", "Sec. 4", "U.S." — a full stop after an abbreviation or
      // a single letter does not end a sentence
      const prev = t > 0 && toks[t - 1].to === k ? toks[t - 1].w : '';
      const abbr = c === '.' && (prev.length === 1 || ABBR.has(prev));
      if (!abbr && (c === '.' || c === '!' || c === '?' || c === '\u2026') && (k + 1 >= text.length || /\s/.test(text[k + 1]))) {
        flush(k + 1);
        start = k + 1;
      }
    }
    void start;
    if (firstTok >= 0) flush(toks[toks.length - 1].to);
  }

  out.sort((a, b) => a.from - b.from || b.to - a.to);
  return out;
}

// ─────────────────────────────────────────────────────────── on a block
//
// A block is linted as a READER sees it: text inside a tracked deletion is
// gone (so "the [old] the" is a doubled word, and a struck-out "very" is not a
// filler anyone still has to remove). Findings are then mapped back to MODEL
// offsets, which is what the painter and the fix both need. A finding that
// touches code or math is dropped — `very` in `if (very)` is not prose — and a
// fix that would straddle a deletion is dropped while its finding is kept.


/** The block kinds that hold prose. */
const PROSE_KINDS = new Set(['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'cell', 'caption']);

export function lintBlock(b: Block, lang = 'en', kinds: ReadonlySet<FindingKind> = new Set(KINDS)): Finding[] {
  if (!PROSE_KINDS.has(b.kind) || !b.text) return [];
  const marks = b.marks ?? [];
  const dels = marks.filter(m => m.t === 'del').sort((x, y) => x.from - y.from);
  // reader offset → model offset, one entry per reader character plus the end
  let reader = '';
  const map: number[] = [];
  let at = 0;
  const take = (a: number, z: number) => { for (let k = a; k < z; k++) map.push(k); reader += b.text.slice(a, z); };
  for (const d of dels) {
    if (d.from > at) take(at, Math.min(d.from, b.text.length));
    at = Math.max(at, d.to);
  }
  if (at < b.text.length) take(at, b.text.length);
  map.push(dels.length && at >= b.text.length ? b.text.length : (map.length ? map[map.length - 1] + 1 : 0));
  const toModel = (r: number) => (r < map.length - 1 ? map[r] : map[map.length - 1]);
  /** the model offset just AFTER reader char r-1 (an exclusive end) */
  const endModel = (r: number) => (r === 0 ? toModel(0) : toModel(r - 1) + 1);
  const contiguous = (a: number, z: number) => z - a === endModel(z) - toModel(a) || a === z;

  const skip = marks.filter(m => m.t === 'code' || m.t === 'math');
  const out: Finding[] = [];
  for (const f of lint(reader, lang, kinds)) {
    const from = toModel(f.from), to = endModel(f.to);
    if (skip.some(m => m.from < to && m.to > from)) continue;
    const g: Finding = { ...f, from, to };
    delete g.fix;
    if (f.fix && contiguous(f.fix.from, f.fix.to)) {
      const from = toModel(f.fix.from), to = f.fix.to === f.fix.from ? from : endModel(f.fix.to);
      g.fix = { from, to, text: f.fix.text, was: b.text.slice(from, to) };
    }
    out.push(g);
  }
  return out;
}
