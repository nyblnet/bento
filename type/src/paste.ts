// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The clipboard, both ways.
//
// IN: what arrives on a paste or a drop — type's own fragment, HTML, or plain
// text — is read into FRAGMENTS: blocks with no id yet, in the model's own
// vocabulary (kinds, levels, marks, table cells). editor.ts puts them into the
// document as a model edit, so nothing a clipboard carries is ever handed to
// contentEditable to insert, and nothing the browser would have invented (an
// element with no id, a copied data-id, a <b style> the model cannot read)
// reaches the paper.
//
// HTML IS READ BY AN ALLOWLIST. It is parsed into an INERT document
// (DOMParser: no script runs, no image loads, nothing is attached to the
// page) and walked; only the constructs listed below mean anything, and every
// other element contributes its text and nothing else. Scripts, styles,
// templates, form controls, media and embedded documents contribute nothing
// at all. A link survives only with an http(s) or mailto target.
//
// OUT: a copy or a cut from the paper writes text/plain, simple semantic
// text/html (for mail, other editors and word processors), and type's own
// fragment (CLIP_MIME), which a paste reads first so type → type is lossless.
// That fragment is untrusted on the way back in — any page can put anything
// under any type — so it goes through parseDoc, the model's own validation.

import { normalize, toHtml, escAttr, safeFamily, safeSize, type Mark } from './inline.ts';
import { sanitizeUrl } from './link.ts';
import { parseDoc, isList, uid, MAX_LIST_LEVEL, MAX_TABLE_COLS, SAFE_IMG,
         type Block, type BlockKind } from './model.ts';

/** type's own clipboard flavour: a JSON fragment of blocks, ids stripped. */
export const CLIP_MIME = 'application/x-bento-type';
const CLIP_FORMAT = 'bento/type-clip';

/** A block on its way in: everything but an id. */
export type Frag = { [K in keyof Block as Exclude<K, 'id'>]: Block[K] };

/** The marks a pasted run may carry. Tracked-change marks never ride in. */
const PASTE_MARKS: ReadonlySet<string> = new Set(['b', 'i', 'u', 's', 'code', 'link', 'font', 'math']);
/** The block kinds a fragment may hold. */
const FRAG_KINDS: ReadonlySet<BlockKind> = new Set<BlockKind>(['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'cell', 'image', 'caption', 'math', 'toc']);

// ─────────────────────────────────────────────────────────────── plain text

/**
 * Lines become paragraphs. Blank lines are separators, not paragraphs of
 * their own. A single line is ONE fragment and is pasted inline, exactly as
 * written — its own spaces, and the ones on either side of the caret, kept.
 */
export function fromPlain(text: string): Frag[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length === 1) return lines[0] ? [{ kind: 'para', text: lines[0] }] : [];
  return lines.filter(l => l.trim() !== '').map(l => ({ kind: 'para' as const, text: l }));
}

// ───────────────────────────────────────────────────────────────── links

/** A pasted link target: http, https or mailto, or nothing. */
export function pastedHref(raw: string | null | undefined): string | null {
  const flat = (raw ?? '').replace(/[\u0000- \u007f]/g, '');
  if (!/^(https?:\/\/|mailto:)/i.test(flat)) return null;
  return sanitizeUrl(flat);
}

// ───────────────────────────────────────────────────────────────── HTML

/** Elements whose content is not text anybody pasted: dropped whole. */
const DROP = new Set(['script', 'style', 'template', 'noscript', 'head', 'title', 'meta', 'link', 'base',
  'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math', 'canvas', 'video', 'audio',
  'source', 'track', 'img', 'picture', 'map', 'area', 'input', 'select', 'option', 'optgroup', 'textarea',
  'button', 'datalist', 'output', 'progress', 'meter', 'xml', 'param', 'dialog']);
/** Elements that start and end a block. */
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'li', 'ul', 'ol', 'dl', 'dt',
  'dd', 'pre', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption',
  'address', 'center', 'details', 'summary', 'fieldset', 'legend', 'form', 'hgroup', 'menu', 'dir',
  'table', 'caption', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'body', 'html']);

interface Fmt { b: boolean; i: boolean; u: boolean; s: boolean; code: boolean; href: string | null }
interface Ctx { kind: BlockKind; level: number; depth: number; pre?: boolean; mid?: boolean }

/** A style attribute as lower-cased declarations. Read, never applied. */
function styleOf(el: Element): Map<string, string> {
  const out = new Map<string, string>();
  for (const decl of (el.getAttribute('style') ?? '').split(';')) {
    const k = decl.indexOf(':');
    if (k > 0) out.set(decl.slice(0, k).trim().toLowerCase(), decl.slice(k + 1).trim().toLowerCase());
  }
  return out;
}

/** Formatting an element turns on or off: its tag first, its style over that. */
function fmtOf(el: Element, tag: string, parent: Fmt, st: Map<string, string>): Fmt {
  const f = { ...parent };
  if (tag === 'b' || tag === 'strong') f.b = true;
  if (tag === 'i' || tag === 'em' || tag === 'cite' || tag === 'var' || tag === 'dfn') f.i = true;
  if (tag === 'u' || tag === 'ins') f.u = true;
  if (tag === 's' || tag === 'strike' || tag === 'del') f.s = true;
  if (tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt') f.code = true;
  if (tag === 'th') f.b = false;            // a header cell is bold by its kind, not by a mark
  if (/^h[1-6]$/.test(tag)) f.b = false;    // likewise a heading
  if (tag === 'a') f.href = el.hasAttribute('href') ? pastedHref(el.getAttribute('href')) : f.href;
  const w = st.get('font-weight');
  if (w !== undefined) {
    const n = Number(w);
    if (w === 'bold' || w === 'bolder' || (Number.isFinite(n) && n >= 600)) f.b = true;
    else if (w === 'normal' || w === 'lighter' || (Number.isFinite(n) && n > 0 && n < 600)) f.b = false;
  }
  const fs = st.get('font-style');
  if (fs !== undefined) f.i = fs.startsWith('italic') || fs.startsWith('oblique');
  const dec = st.get('text-decoration-line') ?? st.get('text-decoration');
  if (dec !== undefined) {
    if (dec.includes('underline')) f.u = true;
    if (dec.includes('line-through')) f.s = true;
    if (dec.startsWith('none')) { f.u = false; f.s = false; }
  }
  return f;
}

/** Word's list paragraph: `mso-list: l0 level2 lfo1`, or null. */
function msoList(st: Map<string, string>): number | null {
  const v = st.get('mso-list');
  if (!v || v === 'ignore' || v === 'skip') return null;
  const m = /level(\d+)/.exec(v);
  return m ? Math.max(0, Number(m[1]) - 1) : 0;
}

/** Is this Word's list-marker run (the bullet or number Word writes as text)? */
const isMsoMarker = (st: Map<string, string>) => st.get('mso-list') === 'ignore';
const hidden = (st: Map<string, string>) => st.get('display') === 'none' || st.get('mso-hide') === 'all';

/**
 * Read an HTML clipboard into fragments.
 *
 * `parse` is the inert parser; the default is the page's DOMParser. The walk
 * reads tags, a handful of attributes (href, aria-level, colspan) and a
 * handful of style properties, and nothing else.
 */
export function fromHtml(html: string, parse: (s: string) => Document = s => new DOMParser().parseFromString(s, 'text/html')): Frag[] {
  // Windows' CF_HTML header, if a browser hands it over raw
  const src = /^Version:\d/.test(html) ? html.slice(Math.max(0, html.indexOf('<'))) : html;
  const doc = parse(src);
  const out: Frag[] = [];
  let cur: { kind: BlockKind; level: number; text: string; marks: Mark[] } | null = null;
  // inside a table cell every block boundary is a space: a cell is one block
  let cell: { text: string; marks: Mark[] } | null = null;

  const target = () => cell ?? cur;
  const flush = () => {
    if (!cur) return;
    const f = finish(cur.kind, cur.text, cur.marks, cur.level);
    if (f) out.push(f);
    cur = null;
  };
  const text = (raw: string, fmt: Fmt, ctx: Ctx): void => {
    // preformatted text keeps its lines as paragraphs, and its spaces
    if (ctx.pre && !cell) {
      if (/[\r\n]/.test(raw)) {
        raw.split(/\r\n?|\n/).forEach((seg, n) => { if (n) flush(); text(seg, fmt, ctx); });
        return;
      }
      if (!raw) return;
      cur ??= { kind: ctx.kind, level: ctx.level, text: '', marks: [] };
      add(cur, raw.replace(/\u00a0/g, ' '), fmt);
      return;
    }
    let t = raw.replace(/[\t\n\f\r ]+/g, ' ').replace(/(^|\s)\u00a0|\u00a0(?=\s|$)/g, '$1 ');   // one between two words is meant (10\u00a0000)
    let into = target();
    if (!into) {
      if (!t.trim()) return;
      cur = { kind: ctx.kind, level: ctx.level, text: '', marks: [] };
      into = cur;
    }
    if (!into.text || into.text.endsWith(' ')) t = t.replace(/^ +/, '');
    t = t.replace(/ {2,}/g, ' ');
    if (t) add(into, t, fmt);
  };
  const add = (into: { text: string; marks: Mark[] }, t: string, fmt: Fmt): void => {
    const from = into.text.length;
    into.text += t;
    const to = into.text.length;
    if (fmt.b) into.marks.push({ t: 'b', from, to });
    if (fmt.i) into.marks.push({ t: 'i', from, to });
    // a link is underlined by being a link; Google Docs also styles it so
    if (fmt.u && !fmt.href) into.marks.push({ t: 'u', from, to });
    if (fmt.s) into.marks.push({ t: 's', from, to });
    if (fmt.code) into.marks.push({ t: 'code', from, to });
    if (fmt.href) into.marks.push({ t: 'link', from, to, href: fmt.href });
  };
  const space = () => { const t = target(); if (t && t.text && !t.text.endsWith(' ')) t.text += ' '; };

  const walk = (node: Node, fmt: Fmt, around: Ctx): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) { text(child.nodeValue ?? '', fmt, around); continue; }
      if (child.nodeType !== 1) continue;                       // comments, Word's conditional ones too
      let ctx = around;
      const el = child as Element;
      const tag = el.localName.toLowerCase();
      if (DROP.has(tag)) continue;
      const st = styleOf(el);
      if (isMsoMarker(st) || hidden(st)) continue;
      const f = fmtOf(el, tag, fmt, st);
      const ws = st.get('white-space');
      if (ws !== undefined) ctx = { ...ctx, pre: /^(pre|pre-wrap|break-spaces)\b/.test(ws) };
      if (tag === 'br') { if (cell) space(); else flush(); continue; }
      if (tag === 'hr') { if (!cell) flush(); continue; }
      if (tag === 'table') { if (cell) { space(); walk(el, f, ctx); space(); } else table(el, f, ctx); continue; }
      if (!BLOCK.has(tag)) { walk(el, f, ctx); continue; }
      if (cell) { space(); walk(el, f, ctx); space(); continue; }
      flush();
      walk(el, f, blockCtx(el, tag, st, ctx));
      flush();
    }
  };

  const blockCtx = (el: Element, tag: string, st: Map<string, string>, ctx: Ctx): Ctx => {
    if (/^h[1-6]$/.test(tag)) return { ...ctx, kind: tag === 'h1' ? 'h1' : tag === 'h2' ? 'h2' : 'h3' };
    if (tag === 'blockquote') return { ...ctx, kind: 'quote', level: 0 };
    if (tag === 'pre') return { ...ctx, pre: true };
    if (tag === 'ul' || tag === 'ol' || tag === 'menu' || tag === 'dir') {
      return { ...ctx, kind: tag === 'ol' ? 'ol' : 'ul', depth: ctx.depth + 1 };
    }
    if (tag === 'li') {
      const aria = Number(el.getAttribute('aria-level'));
      const level = Number.isFinite(aria) && aria >= 1 ? aria - 1 : Math.max(0, ctx.depth - 1);
      return { ...ctx, kind: isList(ctx.kind) ? ctx.kind : 'ul', level: Math.min(MAX_LIST_LEVEL, level) };
    }
    if (tag === 'p' || tag === 'div') {
      const lv = msoList(st);
      if (lv !== null) {
        // Word writes a list item as a paragraph with its marker as text in a
        // run it flags `mso-list: Ignore`. A number or a letter is an ordered
        // list; anything else (·, o, §, a dash) is a bullet.
        const marker = [...el.querySelectorAll('span')].find(s => isMsoMarker(styleOf(s)))?.textContent ?? '';
        const ordered = /^\(?[0-9a-zA-Z]{1,5}[.)]/.test(marker.replace(/ /g, ' ').trim());
        return { ...ctx, kind: ordered ? 'ol' : 'ul', level: Math.min(MAX_LIST_LEVEL, lv) };
      }
      if (/\bmsotitle\b/i.test(el.getAttribute('class') ?? '')) return { ...ctx, kind: 'h1' };
      return ctx;
    }
    return ctx;
  };

  /**
   * A table with at least two rows and two columns becomes a real table: one
   * `cell` block per cell, padded to a full grid. Anything smaller is a layout
   * table, as web pages use them, and its cells are read as paragraphs.
   */
  const table = (el: Element, fmt: Fmt, ctx: Ctx) => {
    flush();
    const rows = [...el.querySelectorAll('tr')].filter(tr => tr.closest('table') === el);
    const grid = rows.map(tr => [...tr.children].filter(c => c.localName === 'td' || c.localName === 'th'));
    const span = (c: Element, k: 'colspan' | 'rowspan') => Math.max(1, Math.min(k === 'colspan' ? MAX_TABLE_COLS : grid.length, Math.floor(Number(c.getAttribute(k))) || 1));
    // Where each cell stands. One that spans columns or rows has its words in the first
    // of its places and leaves the others empty, so that nothing after it slips.
    const places: (Element | null)[][] = grid.map(() => []);
    let cols = 0;
    grid.forEach((r, ri) => {
      let at = 0;
      for (const c of r) {
        while (places[ri][at] !== undefined) at++;
        const wide = span(c, 'colspan');
        for (let y = ri; y < Math.min(grid.length, ri + span(c, 'rowspan')); y++)
          for (let x = at; x < at + wide; x++) places[y][x] ??= null;
        places[ri][at] = c;
        at += wide;
      }
      cols = Math.max(cols, places[ri].length);
    });
    if (grid.length < 2 || cols < 2 || cols > MAX_TABLE_COLS) {
      for (const r of grid) for (const c of r) { flush(); walk(c, fmtOf(c, c.localName, fmt, styleOf(c)), { ...ctx, kind: 'para', level: 0 }); flush(); }
      flush();
      return;
    }
    const id = uid('t');
    grid.forEach((r, ri) => {
      const head = ri === 0 && (r.every(c => c.localName === 'th') || rows[0].closest('thead') !== null);
      for (let x = 0; x < cols; x++) {
        const c = places[ri][x];
        let t = '', marks: Mark[] = [];
        if (c) {
          cell = { text: '', marks: [] };
          walk(c, fmtOf(c, c.localName, fmt, styleOf(c)), { ...ctx, pre: false });
          t = cell.text.trimEnd();
          marks = normalize(cell.marks, t.length);
          cell = null;
        }
        out.push({ kind: 'cell', text: t, ...(marks.length ? { marks } : {}), cell: { table: id, cols, ...(head ? { head: true } : {}) } });
      }
    });
  };

  const root = doc.body ?? doc.documentElement;
  if (root) walk(root, { b: false, i: false, u: false, s: false, code: false, href: null }, { kind: 'para', level: 0, depth: 0 });
  flush();
  // Part of a line, with no block around it: the space at either edge is part of it.
  const only = out[0];
  if (out.length === 1 && only.kind === 'para' && root && ![...root.querySelectorAll('*')].some(e => BLOCK.has(e.localName) || e.localName === 'br')) {
    const all = (root.textContent ?? '').replace(/^[\r\n]+|[\r\n]+$/g, '');
    if (/^[ \u00a0]/.test(all) && !only.text.startsWith(' ')) {
      only.text = ` ${only.text}`;
      if (only.marks) only.marks = only.marks.map(m => ({ ...m, from: m.from + 1, to: m.to + 1 }));
    }
    if (/[ \u00a0]$/.test(all) && !only.text.endsWith(' ')) only.text += ' ';
  }
  return out;
}

/** A finished block: trailing space trimmed, marks clamped, or nothing if empty. */
function finish(kind: BlockKind, text: string, marks: Mark[], level: number): Frag | null {
  const t = text.trimEnd();
  if (!t.trim()) return null;
  const f: Frag = { kind, text: t };
  const m = normalize(marks, t.length);
  if (m.length) f.marks = m;
  if (isList(kind) && level > 0) f.level = level;
  return f;
}

// ─────────────────────────────────────────────────────── type's own fragment

/**
 * type's own fragment, read back — through parseDoc, because a clipboard
 * flavour is a claim anybody can make. What survives is the model's own
 * vocabulary: the kinds a fragment may hold, levels, table placement,
 * pictures with a source the model accepts, paragraph settings, and marks
 * with their payloads re-checked. Footnotes, citations, cross-references,
 * fields and comments never ride in: each points at something in the
 * document it came from.
 */
export function fromClip(raw: string): Frag[] | null {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return null; }
  if (!json || typeof json !== 'object' || (json as { format?: unknown }).format !== CLIP_FORMAT) return null;
  const body = (json as { body?: unknown }).body;
  if (!Array.isArray(body)) return null;
  const parsed = parseDoc(JSON.stringify({ format: 'bento/type', body }));
  if (!parsed.ok) return null;
  const out: Frag[] = [];
  for (const b of parsed.doc.body) {
    if (!FRAG_KINDS.has(b.kind)) continue;
    const f: Frag = { kind: b.kind, text: b.kind === 'image' ? '' : b.text };
    const marks = cleanMarks(b.marks ?? [], f.text.length);
    if (marks.length) f.marks = marks;
    if (b.level !== undefined) f.level = b.level;
    if (b.cell) {
      f.cell = { table: b.cell.table, cols: b.cell.cols, ...(b.cell.head ? { head: true } : {}) };
    }
    if (b.image) f.image = { ...b.image };
    if (b.caption) f.caption = { kind: b.caption.kind };   // what it captioned is in the other document
    for (const k of ['align', 'sb', 'sa', 'lh', 'ind', 'keepNext', 'keepTogether', 'breakBefore', 'styleId'] as const) {
      if (b[k] !== undefined) (f as Record<string, unknown>)[k] = b[k];
    }
    if (b.kind === 'image' && !f.image) continue;
    out.push(f);
  }
  return wholeTables(out);
}

/** Every run of cells as one full grid with an id of its own, whatever the fragment claimed. */
function wholeTables(frags: readonly Frag[]): Frag[] {
  const out: Frag[] = [];
  for (let k = 0; k < frags.length;) {
    const c = frags[k].cell;
    if (!c) { out.push(frags[k++]); continue; }
    const table = uid('t'), cols = c.cols, from = c.table;
    let n = 0;
    for (; k < frags.length && frags[k].cell?.table === from; k++, n++) out.push({ ...frags[k], cell: { ...frags[k].cell!, table, cols } });
    for (; n % cols; n++) out.push({ kind: 'cell', text: '', cell: { table, cols } });
  }
  return out;
}

/** Marks a paste may carry, each payload re-checked; tracked changes dropped. */
function cleanMarks(marks: readonly Mark[], len: number): Mark[] {
  const out: Mark[] = [];
  for (const m of marks) {
    if (!PASTE_MARKS.has(m.t)) continue;
    if (m.t === 'link') {
      const href = pastedHref(m.href);
      if (href) out.push({ t: 'link', from: m.from, to: m.to, href });
      continue;
    }
    if (m.t === 'font') {
      const family = safeFamily(m.family) ?? undefined, size = safeSize(m.size) ?? undefined;
      if (family === undefined && size === undefined) continue;
      out.push({ t: 'font', from: m.from, to: m.to, ...(family ? { family } : {}), ...(size !== undefined ? { size } : {}) });
      continue;
    }
    out.push({ t: m.t, from: m.from, to: m.to });
  }
  return normalize(out, len);
}

/** Read whatever a clipboard or a drop carries, best flavour first. */
export function readTransfer(dt: Pick<DataTransfer, 'getData' | 'types'> | null | undefined): { frags: Frag[]; plain: boolean } {
  if (!dt) return { frags: [], plain: true };
  const types = Array.from(dt.types ?? []);
  // one that cannot be read, however it was damaged, leaves the next to be tried
  const read = (type: string, f: (s: string) => Frag[] | null): Frag[] | null => {
    if (!types.includes(type)) return null;
    try { return f(dt.getData(type)); } catch { return null; }
  };
  const own = read(CLIP_MIME, fromClip);
  if (own) return { frags: own, plain: false };
  const html = read('text/html', s => (s.trim() ? fromHtml(s) : null));
  if (html?.length) return { frags: html, plain: false };
  return { frags: fromPlain(dt.getData('text/plain') ?? ''), plain: true };
}

// ─────────────────────────────────────────────────────────────────── out

/**
 * A block as a reader sees it: tracked deletions removed, tracked marks and
 * every atom (footnotes, citations, cross-references, fields) dropped, id
 * stripped. What a copy carries.
 */
export function accepted(b: Block): Frag {
  const dels = (b.marks ?? []).filter(m => m.t === 'del').sort((x, y) => y.from - x.from);
  let text = b.text;
  let marks = (b.marks ?? []).filter(m => m.t !== 'del' && m.t !== 'ins');
  for (const d of dels) {
    const n = d.to - d.from;
    text = text.slice(0, d.from) + text.slice(d.to);
    marks = marks.map(m => {
      const mv = (p: number) => p <= d.from ? p : p >= d.to ? p - n : d.from;
      return { ...m, from: mv(m.from), to: mv(m.to) };
    });
  }
  const f: Frag = { kind: b.kind, text };
  const ms = normalize(marks, text.length);
  if (ms.length) f.marks = ms;
  if (isList(b.kind) && b.level) f.level = b.level;
  if (b.cell) f.cell = { ...b.cell };
  if (b.image) f.image = { ...b.image };
  if (b.caption) f.caption = { kind: b.caption.kind };
  for (const k of ['align', 'sb', 'sa', 'lh', 'ind', 'keepNext', 'keepTogether', 'breakBefore', 'styleId'] as const) {
    if (b[k] !== undefined) (f as Record<string, unknown>)[k] = b[k];
  }
  return f;
}

/**
 * The cells among copied fragments, as what they are on their own. `offset` says how
 * many cells of its table come before the first, when the copy starts in one.
 *
 *   one cell            its words: a word copied out of a table is not a table
 *   part of one row     a table of that row's cells
 *   more than one row   whole rows, the cells outside the selection empty, so that
 *                       every column stays under its heading
 */
export function copiedCells(frags: readonly Frag[], offset: number): Frag[] {
  const out: Frag[] = [];
  for (let k = 0; k < frags.length;) {
    const c = frags[k].cell;
    if (frags[k].kind !== 'cell' || !c) { out.push(frags[k++]); continue; }
    let n = k;
    while (n < frags.length && frags[n].kind === 'cell' && frags[n].cell?.table === c.table) n++;
    const run = frags.slice(k, n), before = k === 0 ? offset % c.cols : 0;
    k = n;
    if (run.length === 1) {
      const { cell: _cell, ...words } = run[0];
      out.push({ ...words, kind: 'para' });
    } else if (before + run.length <= c.cols) {
      for (const f of run) out.push({ ...f, cell: { ...f.cell!, cols: run.length } });
    } else {
      const blank = (count: number, head?: boolean): Frag[] => Array.from({ length: count }, () =>
        ({ kind: 'cell', text: '', cell: { table: c.table, cols: c.cols, ...(head ? { head: true } : {}) } }));
      for (const f of [...blank(before, c.head), ...run, ...blank((c.cols - (before + run.length) % c.cols) % c.cols)]) out.push(f);
    }
  }
  return out;
}

/** The three flavours a copy writes. */
export function toClipboard(frags: readonly Frag[]): { plain: string; html: string; clip: string } {
  const lines: string[] = [];
  for (let k = 0; k < frags.length; k++) {
    const f = frags[k];
    if (f.kind === 'cell' && f.cell) {
      // a row of cells is one line, its cells tab-separated: what a sheet expects
      const row: string[] = [];
      let n = 0;
      while (k < frags.length && frags[k].kind === 'cell' && frags[k].cell?.table === f.cell.table && n < f.cell.cols) {
        row.push(frags[k].text); k++; n++;
      }
      k--;
      lines.push(row.join('\t'));
      continue;
    }
    if (f.kind === 'image') { if (f.image?.alt) lines.push(f.image.alt); continue; }
    if (f.kind === 'toc') continue;                          // computed from the headings
    lines.push(f.text);
  }
  return {
    plain: lines.join('\n'),
    html: toHtmlBlocks(frags),
    clip: JSON.stringify({ format: CLIP_FORMAT, v: 1, body: frags }),
  };
}

/** Simple semantic HTML: what mail, other editors and word processors read. */
export function toHtmlBlocks(frags: readonly Frag[]): string {
  let out = '';
  const lists: string[] = [];
  const closeLists = (to: number) => { while (lists.length > to) out += `</li></${lists.pop()}>`; };
  const inline = (f: Frag) => toHtml(f.text, (f.marks ?? []).filter(m => m.t !== 'math'));   // a formula leaves as its TeX
  for (let k = 0; k < frags.length; k++) {
    const f = frags[k];
    if (isList(f.kind)) {
      const lv = Math.max(0, Math.min(MAX_LIST_LEVEL, f.level ?? 0));
      const tag = f.kind === 'ol' ? 'ol' : 'ul';
      closeLists(lv + 1);
      if (lists.length === lv + 1 && lists[lv] !== tag) closeLists(lv);
      if (lists.length === lv + 1) out += '</li>';
      while (lists.length < lv + 1) { out += `<${tag}>`; lists.push(tag); }
      out += `<li>${inline(f)}`;
      continue;
    }
    closeLists(0);
    if (f.kind === 'toc') continue;
    if (f.kind === 'cell' && f.cell) {
      const { table, cols } = f.cell;
      out += '<table>';
      let n = 0;
      while (k < frags.length && frags[k].kind === 'cell' && frags[k].cell?.table === table) {
        const c = frags[k];
        if (n % cols === 0) out += n ? '</tr><tr>' : '<tr>';
        const t = c.cell?.head ? 'th' : 'td';
        out += `<${t}>${inline(c)}</${t}>`;
        n++; k++;
      }
      k--;
      out += '</tr></table>';
      continue;
    }
    if (f.kind === 'image') {
      const src = f.image?.src ?? '';
      if (SAFE_IMG.test(src)) out += `<p><img src="${escAttr(src)}" alt="${escAttr(f.image?.alt ?? '')}"></p>`;
      continue;
    }
    const tag = f.kind === 'h1' || f.kind === 'h2' || f.kind === 'h3' ? f.kind : f.kind === 'quote' ? 'blockquote' : 'p';
    out += `<${tag}>${inline(f)}</${tag}>`;
  }
  closeLists(0);
  return `<meta charset="utf-8">${out}`;
}
