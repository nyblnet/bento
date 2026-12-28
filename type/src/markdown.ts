// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Markdown in and out — pure functions, no DOM.
//
// WHY THIS EXISTS. A writer's .md files (iA Writer, Obsidian, a git repo of
// notes) should move into a paginated, reviewable, signable document and back
// out again without a converter and without loss of what Markdown can say. So
// the bar here is EXACTNESS, not "looks about right":
//
//   doc → md → doc   gives back the same text and the same marks for every
//                    block kind Markdown has a form for, and
//   md → doc → md    gives back the same bytes for Markdown written in the
//                    shape this module writes (the rig holds both).
//
// THE ONE TRICK. Markdown's emphasis rules (left/right-flanking delimiter
// runs) cannot express every mark range: bold that starts at a quote mark in
// the middle of a word, or italic that touches bold, parse as something else.
// Rather than reimplement the flanking rules a second time to predict that, the
// writer EMITS each block, PARSES IT BACK with the reader below, and if the
// result is not exactly the block it started from, re-emits the block with
// inline HTML tags (<strong>, <em>, <u>, <s>, <code>) — which every Markdown
// renderer understands and which have no flanking rules. Most text never needs
// it; the text that does still round-trips.
//
// DECISIONS (each could have gone another way, so they are written down):
//
//  · Tracked changes export as the READER sees the document — insertions in,
//    deletions out (readerText). Markdown has no change marks, and exporting
//    struck text as if it were live prose would put words in the file that the
//    document no longer says. The report says so.
//  · A block's text never contains "\n" (the owner has not settled a soft-break
//    shape). So a Markdown HARD break — two trailing spaces, backslash-newline,
//    <br> — becomes a new block of the same kind; a soft line break is a space.
//  · Links: only http, https, mailto and in-document #anchors survive an
//    import, the same allowlist as paste (paste.ts pastedHref). Anything else
//    — javascript:, data:, vbscript:, a relative path — leaves its text and
//    drops the link.
//  · Images only as a paragraph of their own, and only when the model's own
//    SAFE_IMG gate accepts the source.
//  · Comments, embeds, cross-references and page-layout fields have no Markdown
//    form: they are dropped on export and COUNTED, so the UI can say so.
//  · Citations use pandoc's syntax ([@key; @key2, p. 4]) both ways; fields are
//    written as their {{name}} token, which "Turn {{…}} tokens into fields"
//    turns back into fields after an import.

import { normalize, type Mark, type MarkType } from './inline.ts';
import { sanitizeUrl } from './link.ts';
import { isKnownKind } from './kinds.ts';
import {
  spliceText, uid, SAFE_IMG, MAX_LIST_LEVEL, MAX_TABLE_COLS,
  type Block, type BlockKind, type CiteRef, type TypeDoc,
} from './model.ts';

// ───────────────────────────────────────────────────────────── shared bits

/** The marks Markdown has a form for. Everything else is dropped on export. */
const MD_MARKS: ReadonlySet<string> = new Set(['b', 'i', 'u', 's', 'code', 'link', 'math']);

const WS = /\s/u;
const PUNCT = /[\p{P}\p{S}]/u;
const isWs = (c: string | undefined): boolean => c === undefined || c === '' || WS.test(c);
const isPunct = (c: string | undefined): boolean => !!c && PUNCT.test(c);
const isAlnum = (c: string | undefined): boolean => !!c && /[\p{L}\p{N}]/u.test(c);

/**
 * May this href be kept on a link read FROM Markdown? The paste allowlist:
 * http(s), mailto, or a fragment in this document. Control characters are
 * stripped first (a browser strips them too, which is how `java\tscript:`
 * stays a live scheme), then link.ts's sanitizer does the quoting.
 */
export function mdHref(raw: string | null | undefined): string | null {
  const flat = (raw ?? '').replace(/[\u0000-\u0020\u007f]/g, '');
  if (/^#[^#]*$/.test(flat) && flat.length > 1) return sanitizeUrl(flat);
  if (!/^(https?:\/\/|mailto:)/i.test(flat)) return null;
  return sanitizeUrl(flat);
}

const CITE_KEY = /^[A-Za-z0-9_:.\-/+]+$/;

// ───────────────────────────────────────────────────────────── inline: read

export interface InlineResult {
  text: string;
  marks: Mark[];
  /** footnote references: the Markdown label and where it anchors */
  notes: Array<{ label: string; at: number }>;
  cites: CiteRef[];
  /** offsets where a hard break fell — the caller splits the block there */
  breaks: number[];
}

interface Delim { node: number; ch: string; n: number; orig: number; open: boolean; close: boolean; prev: number; next: number; alive: boolean }

/**
 * Parse one block's inline Markdown into text + marks.
 *
 * The emphasis algorithm is CommonMark's delimiter-stack procedure, with its
 * "openers bottom" table, so a hostile run of fifty thousand `*a` costs linear
 * time rather than quadratic. Code spans and $math$ find their closers through
 * precomputed indexes for the same reason.
 */
export function parseInline(src: string, opts: { hasNote?: (label: string) => boolean; breaksAsSpace?: boolean } = {}): InlineResult {
  const nodes: string[] = [];
  const atomAt = new Map<number, Array<{ note?: string; cite?: Omit<CiteRef, 'at'> }>>();  // node index → atoms after it
  const breakNodes: number[] = [];
  const pend: Array<{ t: MarkType; href?: string; a: number; b: number }> = [];
  const delims: Delim[] = [];
  const brackets: Array<{ node: number; image: boolean; active: boolean; dBottom: number }> = [];
  const tags: Array<{ t: MarkType; node: number; raw: string }> = [];
  let buf = '';
  const flush = (): void => { if (buf) { nodes.push(buf); buf = ''; } };
  const push = (s: string): number => { flush(); nodes.push(s); return nodes.length - 1; };
  const atom = (a: { note?: string; cite?: Omit<CiteRef, 'at'> }): void => {
    const k = push('');
    atomAt.set(k, [a]);
  };

  // closers for `$`: a `$` that is not escaped, preceded by non-space and not
  // followed by a digit (pandoc's tex_math_dollars rule)
  const escaped = new Uint8Array(src.length);
  for (let i = 0, bs = 0; i < src.length; i++) {
    if (bs % 2 === 1) escaped[i] = 1;
    bs = src[i] === '\\' ? bs + 1 : 0;
  }
  const dollarClose: number[] = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '$' && !escaped[i] && !isWs(src[i - 1]) && !/[0-9]/.test(src[i + 1] ?? '')) dollarClose.push(i);
  }
  let dcPtr = 0;
  // backtick runs, for code spans
  const runs = new Map<number, number[]>();   // length → starts
  for (let i = 0; i < src.length;) {
    if (src[i] === '`' && !escaped[i]) {
      let j = i; while (src[j] === '`') j++;
      const L = j - i; (runs.get(L) ?? runs.set(L, []).get(L)!).push(i); i = j;
    } else i++;
  }
  const runPtr = new Map<number, number>();

  const destBudget: Budget = { left: 8 * src.length + 65536 };
  const FOOT = /\[\^([^\]\s]{1,80})\]/y;
  const CITE = /\[(-?)@([^\];,\s]+)((?:;\s*-?@[^\];,\s]+)*)(?:,\s*([^\]]{1,200}))?\]/y;
  const ENT = /&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|amp|lt|gt|quot|apos|nbsp);/y;
  const TAG = /<(\/?)(strong|b|em|i|u|s|del|strike|code)>/iy;
  const BR = /<br\s*\/?>/iy;
  const AUTO = /<((?:https?:\/\/|mailto:)[^\s<>]{1,2000})>/iy;
  const TAGMAP: Record<string, MarkType> = { strong: 'b', b: 'b', em: 'i', i: 'i', u: 'u', s: 's', del: 's', strike: 's', code: 'code' };

  // raw whitespace at either end is not text (an entity is, which is how the
  // writer keeps a leading or trailing space)
  let i = 0;
  while (src[i] === ' ' || src[i] === '\t') i++;
  let n = src.length;
  while (n > i && (src[n - 1] === ' ' || src[n - 1] === '\t') && !escaped[n - 1]) n--;
  /** a hard break: raw spaces either side of it are not text */
  function hardBreak(): void {
    // by hand: `/[ \t]+$/` retries from every space of a long run, and is
    // quadratic on "a", 200k spaces, "b"
    let e = buf.length; while (e > 0 && (buf[e - 1] === ' ' || buf[e - 1] === '\t')) e--;
    buf = buf.slice(0, e);
    breakNodes.push(push(''));
    while (src[i] === ' ' || src[i] === '\t' || src[i] === '\n') i++;
  }
  while (i < n) {
    const c = src[i];
    if (c === '\\') {
      const d = src[i + 1];
      if (d === '\n') { i += 2; hardBreak(); continue; }
      if (d !== undefined && /[!-/:-@[-`{-~]/.test(d)) { buf += d; i += 2; continue; }
      buf += c; i++; continue;
    }
    if (c === '\n') {
      // two or more spaces before the newline make it hard
      let k = buf.length; while (k > 0 && buf[k - 1] === ' ') k--;
      const hard = buf.length - k >= 2;
      buf = buf.slice(0, k);
      i++;
      if (hard) hardBreak();
      else { buf += ' '; while (src[i] === ' ' || src[i] === '\t') i++; }
      continue;
    }
    if (c === '`') {
      let j = i; while (src[j] === '`') j++;
      const L = j - i;
      const list = runs.get(L) ?? [];
      let p = runPtr.get(L) ?? 0;
      while (p < list.length && list[p] < j) p++;
      runPtr.set(L, p);
      if (p < list.length) {
        const end = list[p];
        let code = src.slice(j, end).replace(/\n/g, ' ');
        if (code.length >= 2 && code[0] === ' ' && code[code.length - 1] === ' ' && /[^ ]/.test(code)) code = code.slice(1, -1);
        const a = push(''); push(code); const b = push('');
        pend.push({ t: 'code', a, b });
        i = end + L; continue;
      }
      buf += src.slice(i, j); i = j; continue;
    }
    if (c === '$' && src[i + 1] !== '$' && !isWs(src[i + 1])) {
      while (dcPtr < dollarClose.length && dollarClose[dcPtr] <= i + 1) dcPtr++;
      if (dcPtr < dollarClose.length) {
        const end = dollarClose[dcPtr];
        const tex = src.slice(i + 1, end);
        if (!tex.includes('\n')) {
          const a = push(''); push(tex); const b = push('');
          pend.push({ t: 'math', a, b });
          i = end + 1; continue;
        }
      }
      buf += c; i++; continue;
    }
    if (c === '&') {
      ENT.lastIndex = i;
      const m = ENT.exec(src);
      if (m) {
        const e = m[1];
        let ch = '';
        if (e[0] === '#') {
          const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
          ch = cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '\uFFFD';
        } else ch = ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' } as Record<string, string>)[e];
        push(ch); i += m[0].length; continue;    // its own node: never trimmed as raw space
      }
      buf += c; i++; continue;
    }
    if (c === '<') {
      BR.lastIndex = i;
      let m = BR.exec(src);
      if (m) {
        i += m[0].length;
        if (opts.breaksAsSpace) buf += ' ';
        else hardBreak();
        continue;
      }
      TAG.lastIndex = i;
      m = TAG.exec(src);
      if (m) {
        const t = TAGMAP[m[2].toLowerCase()];
        if (!m[1]) { tags.push({ t, node: push(m[0]), raw: m[0] }); i += m[0].length; continue; }
        let k = tags.length - 1; while (k >= 0 && tags[k].t !== t) k--;
        if (k >= 0) {
          const open = tags[k];
          tags.length = k;
          nodes[open.node] = '';
          const b = push('');
          pend.push({ t, a: open.node, b });
          i += m[0].length; continue;
        }
        buf += m[0]; i += m[0].length; continue;
      }
      AUTO.lastIndex = i;
      m = AUTO.exec(src);
      if (m) {
        const href = mdHref(m[1]);
        if (href) { const a = push(''); push(m[1]); const b = push(''); pend.push({ t: 'link', href, a, b }); }
        else buf += m[1];
        i += m[0].length; continue;
      }
      buf += c; i++; continue;
    }
    if (c === '[') {
      FOOT.lastIndex = i;
      let m = FOOT.exec(src);
      if (m && src[i + m[0].length] !== ':' && opts.hasNote?.(m[1])) {
        atom({ note: m[1] }); i += m[0].length; continue;
      }
      CITE.lastIndex = i;
      m = CITE.exec(src);
      if (m) {
        const keys = [m[2], ...(m[3] ? m[3].split(';').map(s => s.trim().replace(/^-?@/, '')).filter(Boolean) : [])];
        if (keys.every(k => CITE_KEY.test(k))) {
          const cite: Omit<CiteRef, 'at'> = { keys };
          if (m[4]) cite.locator = m[4].trim();
          if (m[1]) cite.suppressAuthor = true;
          atom({ cite }); i += m[0].length; continue;
        }
      }
      brackets.push({ node: push('['), image: false, active: true, dBottom: delims.length });
      i++; continue;
    }
    if (c === '!' && src[i + 1] === '[') {
      brackets.push({ node: push('!['), image: true, active: true, dBottom: delims.length });
      i += 2; continue;
    }
    if (c === ']') {
      const br = brackets.pop();
      if (!br) { buf += c; i++; continue; }
      const dest = src[i + 1] === '(' ? readDest(src, i + 2, destBudget) : null;
      if (!br.active || !dest) { buf += c; i++; continue; }
      processEmph(br.dBottom - 1);
      const closeNode = push('');
      nodes[br.node] = '';
      if (!br.image) {
        const href = mdHref(dest.href);
        if (href) pend.push({ t: 'link', href, a: br.node, b: closeNode });
        for (const o of brackets) if (!o.image) o.active = false;
      }
      i = dest.end; continue;
    }
    if (c === '*' || c === '_' || c === '~') {
      let j = i; while (src[j] === c) j++;
      const L = j - i;
      const before = i > 0 ? src[i - 1] : undefined, after = src[j];
      const left = !isWs(after) && (!isPunct(after) || isWs(before) || isPunct(before));
      const right = !isWs(before) && (!isPunct(before) || isWs(after) || isPunct(after));
      let open: boolean, close: boolean;
      if (c === '_') { open = left && (!right || isPunct(before)); close = right && (!left || isPunct(after)); }
      else { open = left; close = right; }
      if (c === '~' && L !== 2) { buf += src.slice(i, j); i = j; continue; }
      const node = push(src.slice(i, j));
      const d: Delim = { node, ch: c, n: L, orig: L, open, close, prev: delims.length - 1, next: -1, alive: true };
      if (delims.length) delims[delims.length - 1].next = delims.length;
      delims.push(d);
      i = j; continue;
    }
    buf += c; i++;
  }
  flush();
  processEmph(-1);
  // tags never closed are text
  for (const tg of tags) nodes[tg.node] = tg.raw;

  function processEmph(bottom: number): void {
    // first live delimiter after `bottom`
    const openersBottom = new Map<string, number>();
    let ci = bottom + 1;
    while (ci < delims.length && !delims[ci].alive) ci++;
    while (ci < delims.length) {
      const cl = delims[ci];
      if (!cl.alive || !cl.close || cl.n === 0) { ci = cl.next === -1 ? delims.length : cl.next; continue; }
      const key = cl.ch + (cl.open ? '1' : '0') + (cl.orig % 3);
      const floor = Math.max(bottom, openersBottom.get(key) ?? bottom);
      let oi = cl.prev;
      let found = -1;
      while (oi > floor && oi >= 0) {
        const op = delims[oi];
        if (op.alive && op.open && op.ch === cl.ch && op.n > 0) {
          const odd = (op.close || cl.open) && (op.orig + cl.orig) % 3 === 0 && !(op.orig % 3 === 0 && cl.orig % 3 === 0);
          const okTilde = cl.ch !== '~' || (op.n >= 2 && cl.n >= 2);
          if (!odd && okTilde) { found = oi; break; }
        }
        oi = op.prev;
      }
      if (found < 0) {
        openersBottom.set(key, cl.prev);
        if (!cl.open) { cl.alive = false; unlink(ci); }
        ci = cl.next === -1 ? delims.length : cl.next;
        continue;
      }
      const op = delims[found];
      const use = cl.ch === '~' ? 2 : (op.n >= 2 && cl.n >= 2 ? 2 : 1);
      const t: MarkType = cl.ch === '~' ? 's' : use === 2 ? 'b' : 'i';
      op.n -= use; cl.n -= use;
      nodes[op.node] = op.ch.repeat(op.n);
      nodes[cl.node] = cl.ch.repeat(cl.n);
      pend.push({ t, a: op.node, b: cl.node });
      // everything between is spent
      let k = op.next;
      while (k !== -1 && k !== ci) { const nx = delims[k].next; delims[k].alive = false; unlink(k); k = nx; }
      if (op.n === 0) { op.alive = false; unlink(found); }
      if (cl.n === 0) { const nx = cl.next; cl.alive = false; unlink(ci); ci = nx === -1 ? delims.length : nx; }
    }
    // delimiters above the bottom are done with, whatever became of them
    for (let k = bottom + 1; k < delims.length; k++) if (delims[k].alive) { delims[k].alive = false; unlink(k); }
  }
  function unlink(k: number): void {
    const d = delims[k];
    if (d.prev !== -1) delims[d.prev].next = d.next;
    if (d.next !== -1) delims[d.next].prev = d.prev;
  }

  // ── offsets
  const start: number[] = new Array(nodes.length);
  let text = '';
  for (let k = 0; k < nodes.length; k++) { start[k] = text.length; text += nodes[k]; }
  const endOf = (k: number): number => start[k] + nodes[k].length;
  const marks: Mark[] = [];
  for (const p of pend) {
    const from = endOf(p.a), to = start[p.b];
    if (to <= from) continue;
    const m: Mark = { t: p.t, from, to };
    if (p.href) m.href = p.href;
    marks.push(m);
  }
  const notes: InlineResult['notes'] = [];
  const cites: CiteRef[] = [];
  for (const [k, list] of atomAt) for (const a of list) {
    if (a.note) notes.push({ label: a.note, at: start[k] });
    if (a.cite) cites.push({ at: start[k], ...a.cite });
  }
  return { text, marks: normalize(marks, text.length), notes, cites, breaks: breakNodes.map(k => start[k]) };
}

/**
 * Longest link destination or title read. Every `](` starts a scan, so an
 * unbounded one is quadratic on "[a](" repeated; a link longer than this is
 * not something a person wrote (and data: links are refused anyway).
 */
const MAX_DEST = 4096;
/**
 * A WORK BUDGET for destination scans, shared by one parseInline call. The
 * per-scan cap alone still leaves "[a](" repeated at 50k × 4096 steps; with
 * the budget, a block costs at most a small multiple of its own length, and a
 * hostile one simply stops being read as links once it is spent.
 */
interface Budget { left: number }

/** indexOf, but not past `limit` characters, charged to the budget */
const findWithin = (src: string, ch: string, from: number, limit: number, b: Budget): number => {
  const end = Math.min(src.length, from + limit, from + Math.max(0, b.left));
  for (let k = from; k < end; k++) if (src[k] === ch) { b.left -= k - from + 1; return k; }
  b.left -= end - from + 1;
  return -1;
};

/** `(dest "title")` after a `]` — the destination, and where the `)` ends. */
function readDest(src: string, i: number, budget: Budget): { href: string; end: number } | null {
  if (budget.left <= 0) return null;
  while (src[i] === ' ' || src[i] === '\t') i++;
  let href = '';
  if (src[i] === '<') {
    const j = findWithin(src, '>', i + 1, MAX_DEST, budget);
    if (j < 0 || src.slice(i + 1, j).includes('\n')) return null;
    href = src.slice(i + 1, j); i = j + 1;
  } else {
    let depth = 0; const s = i;
    while (i < src.length) {
      if (i - s >= MAX_DEST || --budget.left < 0) return null;
      const c = src[i];
      if (c === '\\' && i + 1 < src.length) { i += 2; continue; }
      if (WS.test(c)) break;
      if (c === '(') depth++;
      else if (c === ')') { if (depth === 0) break; depth--; }
      i++;
    }
    href = src.slice(s, i).replace(/\\([!-/:-@[-`{-~])/g, '$1');
  }
  while (src[i] === ' ' || src[i] === '\t') i++;
  const q = src[i];
  if (q === '"' || q === "'") {
    const j = findWithin(src, q, i + 1, MAX_DEST, budget);
    if (j < 0) return null;
    i = j + 1;
    while (src[i] === ' ' || src[i] === '\t') i++;
  }
  if (src[i] !== ')') return null;
  return { href, end: i + 1 };
}

// ───────────────────────────────────────────────────────────── inline: write

/** Escape one character of block text so the reader above reads it back as itself. */
function escText(text: string, from: number, to: number, cell: boolean, head = false): string {
  let out = '';
  for (let i = from; i < to; i++) {
    const c = text[i], p = text[i - 1], nx = text[i + 1];
    // leading and trailing whitespace would be eaten by any Markdown reader
    if ((i === 0 || i === text.length - 1) && (c === ' ' || c === '\t')) { out += c === ' ' ? '&#32;' : '&#9;'; continue; }
    switch (c) {
      case '\\': case '`': case '*': case '[': case ']': case '<':
        out += '\\' + c; continue;
      case '_':
        out += isAlnum(p) && isAlnum(nx) ? c : '\\' + c; continue;
      case '~':
        out += p === '~' || nx === '~' ? '\\~' : c; continue;
      case '$':
        out += /[0-9]/.test(nx ?? '') ? c : '\\$'; continue;
      case '&':
        out += /^&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z0-9]+);/.test(text.slice(i, i + 12)) ? '\\&' : c; continue;
      case '|':
        out += cell ? '\\|' : c; continue;
      case '!':
        // a `!` right before a link's `[` would make it an image
        out += i === to - 1 && i < text.length - 1 ? '\\!' : c; continue;
      case '\n': out += ' '; continue;            // never in a block; guarded
      case '\r': continue;
    }
    // a heading's text is not at a line start (the `## ` is), but a closing
    // `#` would be read as the ATX closing sequence
    if (head) { out += c === '#' && i === text.length - 1 ? '\\#' : c; continue; }
    if (i === 0 && /[#>+\-=]/.test(c)) { out += '\\' + c; continue; }
    if (i > 0 && i <= 9 && (c === '.' || c === ')') && /^[0-9]{1,9}$/.test(text.slice(0, i))) { out += '\\' + c; continue; }
    out += c;
  }
  return out;
}

/** A code span that holds `s` exactly. */
function codeSpan(s: string): string {
  let longest = 0;
  for (const m of s.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const fence = '`'.repeat(longest + 1);
  const pad = s.startsWith('`') || s.endsWith('`') || (s.length >= 2 && s.startsWith(' ') && s.endsWith(' ') && /[^ ]/.test(s));
  return fence + (pad ? ' ' + s + ' ' : s) + fence;
}

const encHref = (h: string): string => h.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

interface Atom { at: number; md: string }

/**
 * One block's text + marks + atoms as inline Markdown.
 * `html` writes b/i/u/s/code as tags — the fallback when delimiters cannot
 * express the ranges (see the header).
 */
function writeInline(text: string, marksIn: Mark[], atoms: Atom[], html: boolean, cell: boolean, head = false): string | null {
  const math = marksIn.filter(m => m.t === 'math').sort((a, b) => a.from - b.from);
  // clip other marks and atoms out of the inside of a formula: its text is TeX.
  // Binary search — a block with thousands of formulas must stay linear-ish.
  const clip = (x: number): number => {
    let lo = 0, hi = math.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, m = math[mid];
      if (x <= m.from) hi = mid - 1; else if (x >= m.to) lo = mid + 1; else return m.to;
    }
    return x;
  };
  const mathAt = new Map(math.map(m => [m.from, m]));
  const marks = marksIn.filter(m => m.t !== 'math' && MD_MARKS.has(m.t))
    .map(m => ({ ...m, from: clip(m.from), to: clip(m.to) }))
    .filter(m => m.to > m.from);
  atoms = atoms.map(a => ({ ...a, at: clip(a.at) }));

  const cuts = new Set<number>([0, text.length]);
  for (const m of marks) { cuts.add(m.from); cuts.add(m.to); }
  for (const m of math) { cuts.add(m.from); cuts.add(m.to); }
  for (const a of atoms) cuts.add(a.at);
  const pts = [...cuts].filter(x => x >= 0 && x <= text.length).sort((a, b) => a - b);
  // a code span is raw text: in Markdown mode it must be one unbroken segment
  const firstAfter = (x: number): number => {
    let lo = 0, hi = pts.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid] <= x) lo = mid + 1; else hi = mid; }
    return lo < pts.length ? pts[lo] : Infinity;
  };
  if (!html && marks.some(m => m.t === 'code' && firstAfter(m.from) < m.to)) return null;

  const key = (m: Mark): string => m.t + (m.href ?? '');
  const openS = (m: Mark): string => {
    if (m.t === 'link') return '[';
    if (html) return `<${({ b: 'strong', i: 'em', u: 'u', s: 's', code: 'code' } as Record<string, string>)[m.t]}>`;
    return ({ b: '**', i: '*', u: '<u>', s: '~~', code: '' } as Record<string, string>)[m.t];
  };
  const closeS = (m: Mark): string => {
    if (m.t === 'link') return `](${encHref(m.href ?? '')})`;
    if (html) return `</${({ b: 'strong', i: 'em', u: 'u', s: 's', code: 'code' } as Record<string, string>)[m.t]}>`;
    return ({ b: '**', i: '*', u: '</u>', s: '~~', code: '' } as Record<string, string>)[m.t];
  };
  const codeRaw = !html;   // markdown mode: code is a span, written raw

  let out = '';
  const stack: Mark[] = [];
  // a sweep: marks enter at their start and leave at their end, so the set
  // covering each segment costs the size of that set, not of every mark
  const byFrom = [...marks].sort((a, b) => a.from - b.from);
  let enter = 0;
  let active: Mark[] = [];
  const atomsAt = new Map<number, string>();
  for (const a of atoms) atomsAt.set(a.at, (atomsAt.get(a.at) ?? '') + a.md);
  for (let k = 0; k < pts.length; k++) {
    const pos = pts[k];
    const nextPos = k + 1 < pts.length ? pts[k + 1] : pos;
    active = active.filter(m => m.to > pos);
    while (enter < byFrom.length && byFrom[enter].from <= pos) { if (byFrom[enter].to > pos) active.push(byFrom[enter]); enter++; }
    const want = pos < text.length ? active : [];
    const wantKeys = new Set(want.map(key));
    // close down to the first mark that is no longer wanted (and, in Markdown
    // mode, always close a code span when anything changes)
    let keep = 0;
    while (keep < stack.length && wantKeys.has(key(stack[keep]))) keep++;
    while (stack.length > keep) out += closeS(stack.pop()!);
    out += atomsAt.get(pos) ?? '';
    if (pos >= text.length) break;
    // open what is wanted and not open — longest first, code innermost, links
    // outside emphasis so a link's text can carry it
    const have = new Set(stack.map(key));
    const add = want.filter(m => !have.has(key(m)))
      .sort((x, y) => (x.t === 'code' ? 1 : 0) - (y.t === 'code' ? 1 : 0) || (y.to - x.to) || ((x.t === 'link' ? 0 : 1) - (y.t === 'link' ? 0 : 1)));
    for (const m of add) { out += openS(m); stack.push(m); }
    const seg = text.slice(pos, nextPos);
    const f = mathAt.get(pos);
    if (f) { out += '$' + text.slice(f.from, f.to) + '$'; continue; }
    const inCode = stack.some(m => m.t === 'code');
    if (inCode && codeRaw) {
      // the span is opened and closed around exactly this segment
      out += codeSpan(seg);
    } else out += escText(text, pos, nextPos, cell, head);
  }
  while (stack.length) out += closeS(stack.pop()!);
  return out;
}

// ───────────────────────────────────────────────────────────── export

export interface MarkdownReport {
  /** things the document had that Markdown cannot carry, by kind */
  comments: number;
  embeds: number;
  xrefs: number;
  /** tracked changes, written as if accepted */
  tracked: number;
  /** blocks of a kind only a newer build knows, written as paragraphs */
  newer: number;
}

/** The block as its reader sees it: tracked deletions out, insertions plain. */
function readerBlock(b: Block): { block: Block; tracked: number } {
  const dels = (b.marks ?? []).filter(m => m.t === 'del').sort((x, y) => y.from - x.from);
  const tracked = (b.marks ?? []).filter(m => m.t === 'del' || m.t === 'ins').length;
  let out: Block = b;
  for (const d of dels) out = spliceText(out, d.from, d.to - d.from, '');
  const marks = (out.marks ?? []).filter(m => m.t !== 'del' && m.t !== 'ins');
  return { block: { ...out, marks }, tracked };
}

const TEXT_KINDS: ReadonlySet<BlockKind> = new Set<BlockKind>(['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'caption']);

/** The whole document as Markdown, and what could not come along. */
export function exportMarkdown(doc: TypeDoc): { md: string; report: MarkdownReport } {
  const report: MarkdownReport = {
    comments: Object.values(doc.comments ?? {}).filter(c => !c.orphan).length,
    embeds: 0, xrefs: 0, tracked: 0, newer: 0,
  };
  const noteLabel = new Map<string, string>();
  const noteOrder: string[] = [];
  const atomsOf = (b: Block): Atom[] => {
    const atoms: Atom[] = [];
    for (const nr of b.notes ?? []) {
      if (!(nr.id in doc.footnotes)) continue;
      let label = noteLabel.get(nr.id);
      if (!label) { label = String(noteOrder.length + 1); noteLabel.set(nr.id, label); noteOrder.push(nr.id); }
      atoms.push({ at: nr.at, md: `[^${label}]` });
    }
    for (const c of b.cites ?? []) {
      const keys = c.keys.filter(k => CITE_KEY.test(k));
      if (!keys.length) continue;
      const loc = c.locator ? ', ' + c.locator.replace(/[[\]\\]/g, '') : '';
      atoms.push({ at: c.at, md: `[${c.suppressAuthor ? '-' : ''}${keys.map(k => '@' + k).join('; ')}${loc}]` });
    }
    for (const f of b.fields ?? []) atoms.push({ at: f.at, md: `{{${f.name}}}` });
    report.xrefs += (b.refs ?? []).length;
    return atoms.sort((x, y) => x.at - y.at);
  };
  /** emit, read back, and fall back to tags if the reading differs */
  const inline = (b: Block, cell = false): string => {
    const head = b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3';
    const atoms = atomsOf(b);
    const want = normalize((b.marks ?? []).filter(m => MD_MARKS.has(m.t)), b.text.length);
    const text = b.text.replace(/[\r\n]/g, ' ');
    const md = writeInline(text, want, atoms, false, cell, head);
    if (md !== null) {
      const back = parseInline(md, { hasNote: () => true, breaksAsSpace: cell });
      if (back.text === text && sameMarks(back.marks, want)) return md;
    }
    return writeInline(text, want, atoms, true, cell, head) ?? '';
  };

  const out: string[] = [];
  const title = (doc.title ?? '').trim();
  const firstH1 = doc.body.find(b => b.kind === 'h1');
  if (title && title !== 'Untitled' && (!firstH1 || readerText(firstH1) !== title)) {
    out.push('---', `title: ${JSON.stringify(title)}`, '---', '');
  }

  const body = doc.body;
  let listCounters: number[] = [];
  let prevKind: BlockKind | null = null;
  const blank = (): void => { if (out.length && out[out.length - 1] !== '') out.push(''); };
  for (let i = 0; i < body.length; i++) {
    const raw = body[i];
    const { block: b, tracked } = readerBlock(raw);
    report.tracked += tracked;
    const k = b.kind;
    const isListK = k === 'ul' || k === 'ol';
    if (!isListK) listCounters = [];
    if (k === 'cell') {
      const table = b.cell?.table;
      const run: Block[] = [];
      while (i < body.length && body[i].kind === 'cell' && body[i].cell?.table === table) run.push(readerBlock(body[i++]).block);
      i--;
      const cols = Math.max(1, Math.min(MAX_TABLE_COLS, run[0].cell?.cols ?? 1));
      blank();
      for (let r = 0; r * cols < run.length; r++) {
        const cells: string[] = [];
        for (let c = 0; c < cols; c++) { const cb = run[r * cols + c]; cells.push(cb ? inline(cb, true) : ''); }
        out.push('| ' + cells.join(' | ') + ' |');
        if (r === 0) out.push('|' + ' --- |'.repeat(cols));
      }
      out.push('');
      prevKind = k; continue;
    }
    if (k === 'image') {
      const src = b.image?.src ?? '';
      if (SAFE_IMG.test(src)) { blank(); out.push(`![${escText(b.image?.alt ?? '', 0, (b.image?.alt ?? '').length, false)}](${encHref(src)})`, ''); }
      prevKind = k; continue;
    }
    if (k === 'math') { blank(); out.push('$$', b.text.replace(/\r/g, ''), '$$', ''); prevKind = k; continue; }
    if (k === 'toc') { blank(); out.push('[TOC]', ''); prevKind = k; continue; }
    if (k === 'embed') { report.embeds++; prevKind = k; continue; }
    // a kind only a newer build knows: its words go out as a paragraph, and the
    // report says so — never dropped in silence (docs/DECISIONS.md 2026-12-21)
    if (!isKnownKind(k)) report.newer++;
    else if (!TEXT_KINDS.has(k)) { prevKind = k; continue; }
    const txt = inline(b);
    if (!txt) continue;     // Markdown has no empty paragraph; prevKind stays
    if (isListK) {
      const lvl = Math.max(0, Math.min(MAX_LIST_LEVEL, b.level ?? 0));
      const inList = prevKind === 'ul' || prevKind === 'ol';
      // a new list, or a different kind at the margin, starts after a blank line
      if (!inList || (lvl === 0 && prevKind !== k)) { blank(); listCounters = []; }
      listCounters.length = lvl + 1;
      listCounters[lvl] = k === 'ol' ? (listCounters[lvl] ?? 0) + 1 : 0;
      const marker = k === 'ol' ? `${listCounters[lvl]}.` : '-';
      out.push('    '.repeat(lvl) + marker + ' ' + txt);
      prevKind = k; continue;
    }
    if (prevKind === 'ul' || prevKind === 'ol') out.push('');
    blank();
    const prefix = k === 'h1' ? '# ' : k === 'h2' ? '## ' : k === 'h3' ? '### ' : k === 'quote' ? '> ' : '';
    out.push(prefix + txt, '');
    prevKind = k;
  }
  if (noteOrder.length) {
    blank();
    for (const id of noteOrder) {
      const t = (doc.footnotes[id] ?? '').replace(/[\r\n]+/g, ' ');
      out.push(`[^${noteLabel.get(id)}]: ${escText(t, 0, t.length, false)}`);
    }
    out.push('');
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return { md: out.join('\n') + '\n', report };
}

export const toMarkdown = (doc: TypeDoc): string => exportMarkdown(doc).md;

function readerText(b: Block): string { return readerBlock(b).block.text; }

function sameMarks(a: Mark[], b: Mark[]): boolean {
  if (a.length !== b.length) return false;
  const k = (m: Mark) => `${m.t}|${m.from}|${m.to}|${m.href ?? ''}`;
  const sa = a.map(k).sort(), sb = b.map(k).sort();
  return sa.every((x, i) => x === sb[i]);
}

// ───────────────────────────────────────────────────────────── import

export interface MarkdownImport {
  /** the front-matter title, or the first heading's text, if there is one */
  title?: string;
  body: Block[];
  footnotes: Record<string, string>;
}

interface Raw { kind: BlockKind; src: string; level?: number; cells?: string[][]; image?: { src: string; alt: string } }

// LINEAR ONLY. Every pattern here is either anchored with a single greedy run
// before a fixed character, or replaced by a hand-written test below: two
// optional whitespace runs side by side, or a lazy `.*?` before an optional
// tail, backtrack quadratically on a long line of spaces (an ATX heading of
// 32 KB took 2 s). The rig times each shape at ~200 KB.
const RE = {
  blank: /^[ \t]*$/,
  fence: /^ {0,3}(`{3,}|~{3,})(.*)$/,
  quote: /^ {0,3}> ?(.*)$/,
  item: /^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*$)/,
  setext1: /^ {0,3}=+[ \t]*$/,
  setext2: /^ {0,3}-+[ \t]*$/,
  footdef: /^ {0,3}\[\^([^\]\s]{1,80})\]:[ \t]?(.*)$/,
  image: /^!\[((?:[^\]\\]|\\.)*)\]\((<[^>\n]*>|[^\s()]+)(?:[ \t]+"[^"\n]*")?\)$/,
  mathOpen: /^ {0,3}\$\$(.*)$/,
  toc: /^ {0,3}\[TOC\][ \t]*$/i,
};

const isSp = (c: string | undefined): boolean => c === ' ' || c === '\t';

/** An ATX heading: its level and text, without the optional closing `#`s. */
function atx(line: string): { level: number; text: string } | null {
  let i = 0; while (i < 3 && line[i] === ' ') i++;
  let j = i; while (line[j] === '#') j++;
  const level = j - i;
  if (level < 1 || level > 6 || (j < line.length && !isSp(line[j]))) return null;
  let e = line.length; while (e > j && isSp(line[e - 1])) e--;
  // a closing sequence is a run of `#` with whitespace before it (or nothing)
  let k = e; while (k > j && line[k - 1] === '#') k--;
  if (k < e && (k === j || isSp(line[k - 1]))) { e = k; while (e > j && isSp(line[e - 1])) e--; }
  let s = j; while (s < e && isSp(line[s])) s++;
  return { level, text: line.slice(s, e) };
}

/** A thematic break: three or more of one of - * _, with only spaces between. */
function isHr(line: string): boolean {
  let i = 0; while (i < 3 && line[i] === ' ') i++;
  const ch = line[i];
  if (ch !== '-' && ch !== '*' && ch !== '_') return false;
  let count = 0;
  for (; i < line.length; i++) {
    if (line[i] === ch) count++;
    else if (!isSp(line[i])) return false;
  }
  return count >= 3;
}

/** A GFM table delimiter row: cells of `:?-+:?` between pipes. */
function isDelimRow(line: string): boolean {
  let s = line.trim();
  if (!s.includes('-')) return false;
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  if (!s.trim()) return false;
  return s.split('|').every(c => /^:?-+:?$/.test(c.trim()));
}

const indentOf = (s: string): number => { let n = 0; for (const c of s) { if (c === ' ') n++; else if (c === '\t') n += 4 - (n % 4); else break; } return n; };

function interrupts(line: string): boolean {
  if (atx(line) || isHr(line) || RE.fence.test(line) || RE.quote.test(line) || RE.mathOpen.test(line)) return true;
  const m = RE.item.exec(line);
  return !!m && indentOf(m[1]) < 4 && m[3] !== undefined && (/^[-+*]$/.test(m[2]) || /^1[.)]$/.test(m[2]));
}

/** Split a table row on unescaped pipes (and not those inside a code span). */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  const cells: string[] = [];
  let cur = '', ticks = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) { cur += c + s[i + 1]; i++; continue; }
    if (c === '`') {
      let j = i; while (s[j] === '`') j++;
      const L = j - i;
      if (ticks === 0) ticks = L; else if (ticks === L) ticks = 0;
      cur += s.slice(i, j); i = j - 1; continue;
    }
    if (c === '|' && !ticks) { cells.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim() !== '' || !s.endsWith('|')) cells.push(cur);
  return cells.map(x => x.trim());
}

/** Lines → raw blocks, plus footnote definitions. No inline parsing yet. */
function blocks(lines: string[], defs: Map<string, string>, depth = 0): Raw[] {
  const out: Raw[] = [];
  const listStack: number[] = [];   // marker columns
  let i = 0;
  const n = lines.length;
  while (i < n) {
    const line = lines[i];
    if (RE.blank.test(line)) { i++; continue; }
    const ind = indentOf(line);
    // a non-list block at the margin ends a list
    const itemM = RE.item.exec(line);
    const isItem = !!itemM && !isHr(line) && (indentOf(itemM[1]) < 4 || listStack.length > 0);
    if (!isItem && ind < 2) listStack.length = 0;

    let m: RegExpExecArray | null;
    if (!isItem && (m = RE.fence.exec(line)) && !(m[1][0] === '`' && m[2].includes('`'))) {
      const fence = m[1];
      i++;
      const closeRe = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`);
      while (i < n && !closeRe.test(lines[i])) {
        const t = lines[i];
        if (!RE.blank.test(t)) out.push({ kind: 'para', src: '\u0000code' + t });
        i++;
      }
      i++; continue;
    }
    if (!isItem && (m = RE.mathOpen.exec(line))) {
      const rest = m[1];
      const close = rest.lastIndexOf('$$');
      if (close >= 0 && rest.trim().length > 0) {       // $$ … $$ on one line
        out.push({ kind: 'math', src: rest.slice(0, close).trim() }); i++; continue;
      }
      const tex: string[] = rest.trim() ? [rest] : [];
      i++;
      while (i < n && !/^\s*\$\$\s*$/.test(lines[i]) && !/\$\$\s*$/.test(lines[i])) tex.push(lines[i++]);
      if (i < n) {
        const last = lines[i].replace(/\$\$\s*$/, '');
        if (last.trim()) tex.push(last);
      }
      i++;
      out.push({ kind: 'math', src: tex.join('\n').trim() });
      continue;
    }
    if (!isItem && RE.toc.test(line)) { out.push({ kind: 'toc', src: '' }); i++; continue; }
    if (!isItem && (m = RE.footdef.exec(line))) {
      const parts = [m[2]];
      i++;
      while (i < n && !RE.blank.test(lines[i]) && indentOf(lines[i]) >= 2) parts.push(lines[i++].trim());
      if (!defs.has(m[1])) defs.set(m[1], parts.join(' '));
      continue;
    }
    const h = isItem ? null : atx(line);
    if (h) {
      out.push({ kind: h.level === 1 ? 'h1' : h.level === 2 ? 'h2' : 'h3', src: h.text });
      i++; continue;
    }
    if (!isItem && isHr(line)) { i++; continue; }
    if (!isItem && RE.quote.test(line)) {
      const inner: string[] = [];
      while (i < n && !RE.blank.test(lines[i])) {
        const q = RE.quote.exec(lines[i]);
        if (q) inner.push(q[1]);
        else if (interrupts(lines[i])) break;
        else inner.push(lines[i]);
        i++;
      }
      if (depth >= 32) { out.push({ kind: 'quote', src: inner.join('\n') }); continue; }
      {
        for (const r of blocks(inner, defs, depth + 1)) {
          if (r.kind === 'image' || r.kind === 'math' || r.kind === 'toc') out.push(r);
          else if (r.cells) for (const row of r.cells) out.push({ kind: 'quote', src: row.join(' ') });
          else out.push({ kind: 'quote', src: r.src });
        }
      }
      continue;
    }
    if (isItem && itemM) {
      const col = indentOf(itemM[1]);
      while (listStack.length && col <= listStack[listStack.length - 1] + 1) listStack.pop();
      const level = Math.min(listStack.length, MAX_LIST_LEVEL);
      listStack.push(col);
      const kind: BlockKind = /^[-+*]$/.test(itemM[2]) ? 'ul' : 'ol';
      const parts = [itemM[3] ?? ''];
      i++;
      // continuation: lazy lines, until a blank line or something that starts a block
      while (i < n && !RE.blank.test(lines[i]) && !RE.item.test(lines[i]) && !interrupts(lines[i])) parts.push(lines[i++].trim());
      out.push({ kind, level, src: parts.join('\n') });
      // a further paragraph of the same item (indented past the marker, after
      // a blank line) is a further item of the same kind and level
      while (i < n) {
        let j = i; while (j < n && RE.blank.test(lines[j])) j++;
        if (j === i || j >= n || indentOf(lines[j]) < col + 2 || RE.item.test(lines[j])) break;
        const more: string[] = [];
        while (j < n && !RE.blank.test(lines[j]) && !RE.item.test(lines[j])) more.push(lines[j++].trim());
        out.push({ kind, level, src: more.join('\n') });
        i = j;
      }
      continue;
    }
    // table: a row with a pipe, then a delimiter row
    if (line.includes('|') && i + 1 < n && isDelimRow(lines[i + 1])) {
      const head = splitRow(line);
      const cols = Math.max(1, Math.min(MAX_TABLE_COLS, head.length));
      const rows: string[][] = [head];
      i += 2;
      while (i < n && !RE.blank.test(lines[i]) && lines[i].includes('|') && !interrupts(lines[i])) rows.push(splitRow(lines[i++]));
      out.push({ kind: 'cell', src: '', cells: rows.map(r => { const x = r.slice(0, cols); while (x.length < cols) x.push(''); return x; }) });
      continue;
    }
    // paragraph (with setext headings)
    const para: string[] = [line];
    i++;
    let kind: BlockKind = 'para';
    while (i < n && !RE.blank.test(lines[i])) {
      if (RE.setext1.test(lines[i])) { kind = 'h1'; i++; break; }
      if (RE.setext2.test(lines[i])) { kind = 'h2'; i++; break; }
      if (interrupts(lines[i])) break;
      if (lines[i].includes('|') && i + 1 < n && isDelimRow(lines[i + 1])) break;
      para.push(lines[i++]);
    }
    const one = para.length === 1 ? para[0].trim() : '';
    const im = one ? RE.image.exec(one) : null;
    if (im && kind === 'para') {
      let src = im[2];
      if (src.startsWith('<')) src = src.slice(1, -1);
      out.push({ kind: 'image', src: '', image: { src, alt: parseInline(im[1], { breaksAsSpace: true }).text } });
      continue;
    }
    out.push({ kind, src: para.map(l => l.replace(/^[ \t]+/, '')).join('\n') });
  }
  return out;
}

/** Cut a block at text offsets, marks and atoms following their words. */
function splitAt(b: Block, at: number[]): Block[] {
  const cuts = [...new Set(at)].filter(x => x > 0 && x < b.text.length).sort((x, y) => x - y);
  if (!cuts.length) return [b];
  const out: Block[] = [];
  let rest = b, base = 0;
  for (const c of cuts) {
    const k = c - base;
    const head = spliceText(rest, k, rest.text.length - k, '');
    const tail = spliceText(rest, 0, k, '');
    // spliceText keeps atoms at the cut on the left piece's end AND shifts them
    // onto the right; keep them once, on the left
    if (tail.notes) { tail.notes = tail.notes.filter(x => x.at > 0 || !(head.notes ?? []).some(h => h.id === x.id)); if (!tail.notes.length) delete tail.notes; }
    if (tail.cites) { tail.cites = tail.cites.filter(x => x.at > 0); if (!tail.cites.length) delete tail.cites; }
    out.push(head);
    rest = { ...tail, id: '' };
    base = c;
  }
  out.push(rest);
  return out;
}

/**
 * Markdown → blocks, footnotes and a title. Every block gets a fresh id from
 * `mint`; nothing here knows or touches a docId.
 */
export function fromMarkdown(src: string, opts: { mint?: (p?: string) => string } = {}): MarkdownImport {
  const mint = opts.mint ?? uid;
  let text = String(src ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '\uFFFD');
  let lines = text.split('\n');
  let title: string | undefined;
  if (lines[0] === '---') {
    const end = lines.slice(1, 200).findIndex(l => l === '---' || l === '...');
    if (end >= 0) {
      for (const l of lines.slice(1, end + 1)) {
        const m = /^title:\s*(.*)$/.exec(l);
        if (!m) continue;
        let v = m[1].trim();
        if (v.startsWith('"')) { try { v = String(JSON.parse(v)); } catch { v = v.replace(/^"|"$/g, ''); } }
        else if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) v = v.slice(1, -1).replace(/''/g, "'");
        if (v) title = v;
      }
      lines = lines.slice(end + 2);
    }
  }
  text = '';
  const defs = new Map<string, string>();
  const raws = blocks(lines, defs);

  const footnotes: Record<string, string> = {};
  const labelUsed = new Set<string>();
  const noteId = (label: string): string => {
    const id = mint('n');
    // a label referenced twice gets two notes with the same words, so each
    // reference keeps its own number rather than sharing one
    footnotes[id] = parseInline(defs.get(label) ?? '', { breaksAsSpace: true }).text.trim();
    labelUsed.add(label);
    return id;
  };
  const hasNote = (l: string): boolean => defs.has(l);

  const body: Block[] = [];
  const fromInline = (kind: BlockKind, srcText: string, level?: number, breaksAsSpace = false): Block[] => {
    if (srcText.startsWith('\u0000code')) {
      const t = srcText.slice(5);
      return [{ id: mint(), kind, text: t, marks: [{ t: 'code', from: 0, to: t.length }] }];
    }
    const r = parseInline(srcText, { hasNote, breaksAsSpace });
    const b: Block = { id: '', kind, text: r.text };
    if (r.marks.length) b.marks = r.marks;
    if (r.notes.length) b.notes = r.notes.map(x => ({ id: noteId(x.label), at: x.at }));
    if (r.cites.length) b.cites = r.cites;
    if (level) b.level = level;
    const pieces = breaksAsSpace ? [b] : splitAt(b, r.breaks);
    return pieces
      .filter(p => p.text !== '' || p.notes?.length || p.cites?.length)
      .map(p => ({ ...p, id: mint() }));
  };

  for (const r of raws) {
    if (r.kind === 'cell' && r.cells) {
      const table = mint('t');
      const cols = r.cells[0].length;
      r.cells.forEach((row, ri) => row.forEach(cellSrc => {
        const [b] = fromInline('cell', cellSrc, undefined, true);
        const cb: Block = b ? { ...b } : { id: mint(), kind: 'cell', text: '' };
        cb.cell = { table, cols, ...(ri === 0 ? { head: true } : {}) };
        body.push(cb);
      }));
      continue;
    }
    if (r.kind === 'image' && r.image) {
      if (SAFE_IMG.test(r.image.src)) {
        const b: Block = { id: mint(), kind: 'image', text: '', image: { src: r.image.src } };
        if (r.image.alt) b.image!.alt = r.image.alt;
        body.push(b);
      } else if (r.image.alt) body.push({ id: mint(), kind: 'para', text: r.image.alt });
      continue;
    }
    if (r.kind === 'math') { if (r.src) body.push({ id: mint(), kind: 'math', text: r.src }); continue; }
    if (r.kind === 'toc') { body.push({ id: mint(), kind: 'toc', text: '' }); continue; }
    body.push(...fromInline(r.kind, r.src, r.level));
  }
  if (!title) {
    const h = body.find(b => b.kind === 'h1');
    if (h) title = h.text;
  }
  void labelUsed;
  return { title, body, footnotes };
}
