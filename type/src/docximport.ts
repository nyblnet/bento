// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Opening a Word document — WITH its tracked changes and comments.
//
// WHY THIS MATTERS MORE THAN ANY OTHER IMPORT. A contract arrives as a redlined
// .docx from the other side's counsel. An importer that flattens the redline
// into plain text has thrown away the one thing the recipient needed to read:
// what did they change. So the order of priorities here is (1) the words, (2)
// who inserted and deleted which of them, (3) the comment threads and what they
// are anchored to, (4) footnotes, (5) structure — headings, lists, tables —
// and only then (6) appearance.
//
// HOW IT MAPS (everything Word has that this format has, and a REPORT line for
// everything else — an import that silently drops content is the failure this
// file exists to avoid):
//
//   w:p + w:pStyle      → para / h1 / h2 / h3 / quote (Title → h1 with role
//                         'title', toc.ts's document furniture). A style is resolved by its
//                         w:name through w:basedOn, then by w:outlineLvl. Word
//                         writes the ENGLISH name ("heading 1") for its built-in
//                         styles in every UI language, so a German document's
//                         "Überschrift 1" still resolves; a custom style that
//                         carries an outline level resolves through that.
//   w:numPr             → ul / ol with level, from numbering.xml's numFmt.
//   w:tbl               → a run of `cell` blocks (CellRef). Every cell of a table
//                         carries the SAME `cols` (the widest row after gridSpan
//                         expansion); short rows are padded with empty cells and
//                         merged cells are flattened, with a report line.
//   w:b w:i w:u w:strike/dstrike → b / i / u / s marks.
//   w:hyperlink         → link marks, http/https/mailto ONLY (the same policy as
//                         paste); anything else — javascript:, data:, file:, a
//                         relative path — stays as plain text.
//   w:ins / w:moveTo    → 'ins' marks with by/at, as track.ts records them.
//   w:del / w:moveFrom  → 'del' marks: the deleted characters STAY in the text,
//                         marked, exactly as this app represents a deletion.
//   w:commentRangeStart/End + comments.xml (+ commentsExtended.xml for replies
//                         and "done") → doc.comments threads.
//   w:footnoteReference / w:endnoteReference → doc.footnotes + NoteRef atoms.
//   w:drawing (inline picture) → an image block holding a data: URI.
//   w:br, w:cr          → a NEW BLOCK of the same kind. This format has no soft
//                         line break yet (its shape is the owner's call), so no
//                         block text ever contains "\n"; inside a table cell a
//                         break becomes a space. w:br type="page" → breakBefore.
//   w:sectPr            → doc.page (size, orientation, margins).
//   docProps/core.xml   → title and author.
//
// IS THE IMPORTED DOCUMENT TRACKED? It follows Word's own switch:
// settings.xml `w:trackRevisions`. A file that arrives with revisions in it but
// tracking OFF still shows every revision for review (the marks are there); it
// just does not record your next edit — which is precisely what Word does with
// the same file. Turning tracking on because revisions exist would make the
// recipient's every keystroke a tracked change they never asked for.
//
// DOM-FREE, on purpose: the node rig (scripts/test-type-docximport.ts) runs it,
// and nothing here may execute or fetch anything. XML goes through
// convert/src/xml.ts, which REFUSES a DOCTYPE outright — so the entity-expansion
// attacks (billion laughs, external entities) are impossible by construction.

import { readZip } from '../../kernel/src/convert/zip.ts';
import { parseXml, type XElem } from '../../convert/src/xml.ts';
import { normalize, type Mark } from './inline.ts';
import {
  FORMAT, VERSION, LETTER, IMAGE_EMBED_BUDGET, SAFE_IMG, MAX_LIST_LEVEL, MAX_TABLE_COLS,
  newDocId, uid, readPage, safeFontFamily,
  type Block, type BlockKind, type TypeDoc, type NoteRef, type CommentThread, type PageSpec,
} from './model.ts';
import { sanitizeUrl } from './link.ts';

export interface DocxImport {
  doc: TypeDoc;
  /** What was approximated or left behind, one human sentence each, deduplicated. */
  report: string[];
}

/** A refusal with a FIXED, user-safe sentence — never the file's own bytes. */
export class DocxError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

// ───────────────────────────────────────────────────────────────── limits
//
// A .docx is attacker-controlled input from email. Every resource it can make
// us spend is bounded here, and each bound is far above any real document.

/** per ZIP entry, inflated (readZip refuses beyond it, mid-inflate) */
const MAX_PART_BYTES = 64 * 1024 * 1024;
/** element nesting; the XML parser recurses, so this is a stack guard */
const MAX_DEPTH = 400;
/** every entry together, inflated: readZip caps each entry but not their sum */
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
/** entries one archive may list */
const MAX_ENTRIES = 5000;
/** blocks one import may produce */
const MAX_BLOCKS = 100_000;
/** characters of text one import may produce */
const MAX_CHARS = 20_000_000;

const W_NS = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',   // ISO "strict"
]);
const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

const isW = (el: XElem, local?: string): boolean => W_NS.has(el.ns) && (local === undefined || el.local === local);
const elems = (el: XElem): XElem[] => el.children.filter((c): c is XElem => typeof c !== 'string');
const wKids = (el: XElem, local: string): XElem[] => elems(el).filter(c => isW(c, local));
const wKid = (el: XElem | undefined, local: string): XElem | undefined => el ? elems(el).find(c => isW(c, local)) : undefined;
/** an attribute by local name — `w:val` and a strict file's `val` alike */
const at = (el: XElem | undefined, local: string): string | undefined => {
  if (!el) return undefined;
  for (const [k, v] of el.attrs) if (k === local || k.endsWith(`:${local}`)) return v;
  return undefined;
};
/** OOXML on/off: present with no val, or val true/1/on, means ON */
const onOff = (el: XElem | undefined): boolean => {
  if (!el) return false;
  const v = at(el, 'val');
  return v === undefined || v === 'true' || v === '1' || v === 'on';
};
const textDeep = (el: XElem): string => el.children.map(c => typeof c === 'string' ? c : textDeep(c)).join('');
/** Line terminators inside a w:t are XML whitespace, not breaks: never "\n" in a block. */
const oneLine = (s: string): string => s.replace(/[\r\n\u2028\u2029]/g, ' ');

/**
 * The link policy, shared in spirit with paste (#1150's pastedHref): only an
 * EXPLICIT http, https or mailto target survives. sanitizeUrl alone would turn
 * a scheme-less relative target ("other.docx", "../x") into https://…, which is
 * a guess about somebody else's file; a link we cannot honour stays plain text.
 */
export function docxHref(target: string): string | null {
  const s = (target ?? '').replace(/[\u0000-\u0020\u007f]/g, '');
  if (!/^(https?|mailto):/i.test(s)) return null;
  return sanitizeUrl(s);
}

const dec = new TextDecoder('utf-8', { fatal: false });

/**
 * Element depth of an XML text, by a linear scan — run BEFORE the recursive
 * parser so a file nested a million deep is refused instead of overflowing the
 * stack. Comments, CDATA and PIs are skipped; it only has to be right for files
 * the parser would accept.
 */
function depthOf(src: string): number {
  let d = 0, max = 0;
  const re = /<(!--[\s\S]*?--|!\[CDATA\[[\s\S]*?\]\]|\?[\s\S]*?\?|\/?)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[1] && m[1] !== '/') continue;
    if (m[1] === '/') d--;
    else if (m[3] !== '/') { d++; if (d > max) max = d; }
  }
  return max;
}

/**
 * Read the ZIP central directory WITHOUT inflating anything, and refuse an
 * archive whose declared sizes add up past MAX_TOTAL_BYTES, that lists too many
 * entries, uses ZIP64, or whose entries' compressed data OVERLAP.
 *
 * Why here and not trusted to readZip: kernel readZip caps EACH entry at
 * maxEntryBytes but inflates every entry with no total, and two central-
 * directory records may point at the same local data — so a few-MB file of
 * entries sharing one 64 MB deflate stream inflates to gigabytes. Overlap is
 * the tell (no honest writer shares data between entries), and the declared
 * sizes are what readZip itself enforces against (a lie there is refused
 * mid-inflate by its per-entry cap, which this sum then bounds).
 *
 * Read-only, bounds-checked at every step: a short or garbled directory is
 * 'bad', never an exception.
 */
export function zipPlan(b: Uint8Array): 'ok' | 'bad' | 'bomb' {
  if (b.length < 22) return 'bad';
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22, min = Math.max(0, b.length - 22 - 0xffff); i >= min; i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return 'bad';
  const count = v.getUint16(eocd + 10, true);
  const cdOffset = v.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) return 'bomb';   // ZIP64: no Word file needs it
  if (count > MAX_ENTRIES) return 'bomb';
  const spans: Array<[number, number]> = [];
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) return 'bad';
    const csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) return 'bomb';
    total += usize;
    if (total > MAX_TOTAL_BYTES) return 'bomb';
    if (local + 30 > b.length || v.getUint32(local, true) !== 0x04034b50) return 'bad';
    const start = local, end = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true) + csize;
    if (end > b.length) return 'bad';
    spans.push([start, end]);
    p += 46 + nameLen + extraLen + commentLen;
  }
  spans.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) return 'bomb';
  return 'ok';
}

function xmlOf(parts: Map<string, Uint8Array>, name: string): XElem | undefined {
  const bytes = parts.get(name);
  if (!bytes) return undefined;
  const src = dec.decode(bytes);
  if (depthOf(src) > MAX_DEPTH) throw new DocxError('depth', 'This Word document is nested too deeply to open safely.');
  try { return parseXml(src); }
  catch { throw new DocxError('xml', 'Part of this Word document is damaged, so it cannot be opened.'); }
}

/** Relationship id → target, for one part's .rels. */
function relsOf(parts: Map<string, Uint8Array>, name: string): Map<string, { target: string; external: boolean; type: string }> {
  const out = new Map<string, { target: string; external: boolean; type: string }>();
  let root: XElem | undefined;
  try { root = xmlOf(parts, name); } catch { return out; }
  if (!root) return out;
  for (const r of elems(root)) {
    if (r.local !== 'Relationship') continue;
    const id = at(r, 'Id'), target = at(r, 'Target');
    if (id && target !== undefined) out.set(id, { target, external: at(r, 'TargetMode') === 'External', type: at(r, 'Type') ?? '' });
  }
  return out;
}

/** Resolve a part-relative target ("media/image1.png") against "word". */
function resolvePart(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const segs = base ? base.split('/') : [];
  for (const s of target.split('/')) {
    if (s === '..') segs.pop();
    else if (s && s !== '.') segs.push(s);
  }
  return segs.join('/');
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Sniff the picture from its bytes, never from its name. Only formats every
 *  browser decodes, and never SVG (script-capable) from a foreign file. */
function imageMime(b: Uint8Array): string | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  return null;
}

// ───────────────────────────────────────────────────────────────── styles

interface StyleInfo { name: string; basedOn?: string; outline?: number; numId?: string; ilvl?: number }

function readStyles(root: XElem | undefined): { styles: Map<string, StyleInfo>; family?: string; size?: number } {
  const styles = new Map<string, StyleInfo>();
  if (!root) return { styles };
  for (const s of wKids(root, 'style')) {
    const id = at(s, 'styleId');
    if (!id) continue;
    const pPr = wKid(s, 'pPr');
    const numPr = wKid(pPr, 'numPr');
    const ol = at(wKid(pPr, 'outlineLvl'), 'val');
    styles.set(id, {
      name: (at(wKid(s, 'name'), 'val') ?? id).toLowerCase(),
      basedOn: at(wKid(s, 'basedOn'), 'val'),
      outline: ol !== undefined && /^\d$/.test(ol) ? Number(ol) : undefined,
      numId: at(wKid(numPr, 'numId'), 'val'),
      ilvl: numPr ? Number(at(wKid(numPr, 'ilvl'), 'val') ?? 0) || 0 : undefined,
    });
  }
  // the document's default run font and size
  const rPr = wKid(wKid(wKid(root, 'docDefaults'), 'rPrDefault'), 'rPr');
  const fonts = wKid(rPr, 'rFonts');
  const face = at(fonts, 'ascii') ?? at(fonts, 'hAnsi');
  const sz = Number(at(wKid(rPr, 'sz'), 'val'));
  let family: string | undefined;
  if (face) {
    const generic = /sans|arial|helvetica|calibri|aptos|verdana|segoe|tahoma|roboto|inter\b/i.test(face) ? 'sans-serif' : 'serif';
    family = safeFontFamily(`"${face}", ${generic}`);
  }
  // half-points → px
  const size = Number.isFinite(sz) && sz >= 8 && sz <= 144 ? Math.round(sz / 2 * 96 / 72 * 10) / 10 : undefined;
  return { styles, family, size };
}

type ParaStyle = { kind: BlockKind; numId?: string; ilvl?: number; deep?: boolean; title?: boolean };

/** A paragraph style id → a block kind, by Word's name for it, then its outline level. */
function styleKind(styles: Map<string, StyleInfo>, id: string | undefined): ParaStyle {
  let numId: string | undefined, ilvl: number | undefined;
  let s = id ? styles.get(id) : undefined;
  // a style id the file never defined: Word's own ids are still recognisable
  if (!s && id) {
    const h = /^heading([1-9])$/i.exec(id);
    if (h) { const n = Number(h[1]); return { kind: n === 1 ? 'h1' : n === 2 ? 'h2' : 'h3', deep: n > 3 }; }
    if (/^title$/i.test(id)) return { kind: 'h1', title: true };
    if (/^(intense)?quote$/i.test(id)) return { kind: 'quote' };
  }
  for (let guard = 0; s && guard < 20; s = s.basedOn ? styles.get(s.basedOn) : undefined, guard++) {
    if (numId === undefined && s.numId !== undefined) { numId = s.numId; ilvl = s.ilvl; }
    const h = /^heading ?([1-9])$/.exec(s.name);
    if (h) {
      const n = Number(h[1]);
      return { kind: n === 1 ? 'h1' : n === 2 ? 'h2' : 'h3', numId, ilvl, deep: n > 3 };
    }
    if (s.name === 'title') return { kind: 'h1', numId, ilvl, title: true };
    if (s.name === 'quote' || s.name === 'intense quote' || s.name === 'block text') return { kind: 'quote', numId, ilvl };
    if (s.outline !== undefined && s.outline < 9) {
      const n = s.outline;
      return { kind: n === 0 ? 'h1' : n === 1 ? 'h2' : 'h3', numId, ilvl, deep: n > 2 };
    }
  }
  return { kind: 'para', numId, ilvl };
}

/** numId + ilvl → bullet or numbered. */
function readNumbering(root: XElem | undefined): (numId: string, ilvl: number) => 'ul' | 'ol' {
  const abstract = new Map<string, Map<number, string>>();
  const nums = new Map<string, { abs: string; over: Map<number, string> }>();
  if (root) {
    for (const a of wKids(root, 'abstractNum')) {
      const id = at(a, 'abstractNumId');
      if (id === undefined) continue;
      const lv = new Map<number, string>();
      for (const l of wKids(a, 'lvl')) lv.set(Number(at(l, 'ilvl') ?? 0), at(wKid(l, 'numFmt'), 'val') ?? 'decimal');
      abstract.set(id, lv);
    }
    for (const n of wKids(root, 'num')) {
      const id = at(n, 'numId'), abs = at(wKid(n, 'abstractNumId'), 'val');
      if (id === undefined || abs === undefined) continue;
      const over = new Map<number, string>();
      for (const o of wKids(n, 'lvlOverride')) {
        const fmt = at(wKid(wKid(o, 'lvl'), 'numFmt'), 'val');
        if (fmt) over.set(Number(at(o, 'ilvl') ?? 0), fmt);
      }
      nums.set(id, { abs, over });
    }
  }
  return (numId, ilvl) => {
    const n = nums.get(numId);
    // a level the definition does not list takes the nearest one above it
    let fmt: string | undefined;
    for (let l = Math.min(ilvl, 9); l >= 0 && fmt === undefined; l--) fmt = n?.over.get(l) ?? (n ? abstract.get(n.abs)?.get(l) : undefined);
    fmt ??= 'bullet';
    return fmt === 'bullet' || fmt === 'none' ? 'ul' : 'ol';
  };
}

// ───────────────────────────────────────────────────────────── paragraphs

interface Ctx { ins?: { by: string; at: string }; del?: { by: string; at: string }; href?: string }

/** One Word paragraph, read into text + marks + anchors, before any split. */
interface Para {
  text: string;
  marks: Mark[];
  notes: NoteRef[];
  images: Array<{ src: string; alt?: string; w?: number }>;
  /** text offsets of soft line breaks (w:br / w:cr) */
  breaks: number[];
  pageBreak: boolean;
}

interface CommentAnchor { block?: string; from?: number; toBlock?: string; to?: number; point?: { block: string; at: number } }

/**
 * A .docx's bytes → a bento/type document and a fidelity report.
 *
 * Throws DocxError (a fixed, user-safe sentence) when the file is not a Word
 * document at all, is damaged, or exceeds a safety bound; everything short of
 * that is imported, with what was approximated listed in `report`.
 */
export async function importDocx(bytes: Uint8Array, opts: { name?: string } = {}): Promise<DocxImport> {
  const report = new Set<string>();
  const note = (s: string) => { report.add(s); };

  // the archive's own claims, checked BEFORE anything is inflated
  const plan = zipPlan(bytes);
  if (plan === 'bomb') throw new DocxError('size', 'This Word document is too large to open.');
  if (plan === 'bad') throw new DocxError('zip', 'This is not a Word document (.docx), or it is damaged.');
  let parts: Map<string, Uint8Array>;
  try { parts = await readZip(bytes, { maxEntryBytes: MAX_PART_BYTES }); }
  catch { throw new DocxError('zip', 'This is not a Word document (.docx), or it is damaged.'); }

  // the main part is named by the package's own relationships; word/document.xml
  // is only the conventional name
  let mainName = 'word/document.xml';
  for (const r of relsOf(parts, '_rels/.rels').values()) {
    if (/\/officeDocument$/.test(r.type) && !r.external) mainName = resolvePart('', r.target);
  }
  if (!parts.has(mainName)) mainName = 'word/document.xml';
  const main = xmlOf(parts, mainName);
  if (!main) throw new DocxError('nomain', 'This file has no Word document inside it.');
  if (main.local !== 'document' || !W_NS.has(main.ns)) throw new DocxError('notword', 'This is not a Word document (.docx).');
  const body = wKid(main, 'body');
  if (!body) throw new DocxError('nobody', 'This Word document has no body.');

  const slash = mainName.lastIndexOf('/');
  const base = slash < 0 ? '' : mainName.slice(0, slash);
  const rels = relsOf(parts, `${base ? base + '/' : ''}_rels/${mainName.slice(slash + 1)}.rels`);
  const part = (name: string): XElem | undefined => {
    try { return xmlOf(parts, name); }
    catch (e) {
      if (e instanceof DocxError && e.code === 'depth') throw e;
      note('A damaged part of the file could not be read and was left out.');
      return undefined;
    }
  };
  const relPart = (type: RegExp, fallback: string): string => {
    for (const r of rels.values()) if (type.test(r.type) && !r.external) return resolvePart(base, r.target);
    return `${base ? base + '/' : ''}${fallback}`;
  };

  const { styles, family, size } = readStyles(part(relPart(/\/styles$/, 'styles.xml')));
  const listKind = readNumbering(part(relPart(/\/numbering$/, 'numbering.xml')));
  const settings = part(relPart(/\/settings$/, 'settings.xml'));
  const trackOn = onOff(settings ? wKid(settings, 'trackRevisions') : undefined);

  // ---- footnotes and endnotes → doc.footnotes, keyed by our own ids
  const footnotes: Record<string, string> = {};
  const noteIds = new Map<string, string>();   // "f:3" / "e:2" → our id
  const readNotes = (root: XElem | undefined, kind: 'f' | 'e', local: string) => {
    for (const n of root ? wKids(root, local) : []) {
      const type = at(n, 'type');
      if (type && type !== 'normal') continue;   // separators
      const id = at(n, 'id');
      if (id === undefined) continue;
      const ours = `${kind === 'f' ? 'fn' : 'en'}${id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`;
      footnotes[ours] = descendantsW(n, 'p').map(paraPlain).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      noteIds.set(`${kind}:${id}`, ours);
    }
  };
  readNotes(part(relPart(/\/footnotes$/, 'footnotes.xml')), 'f', 'footnote');
  readNotes(part(relPart(/\/endnotes$/, 'endnotes.xml')), 'e', 'endnote');

  // ---- comments: content first; anchors are collected while the body is read
  const commentRoot = part(relPart(/\/comments$/, 'comments.xml'));
  const extRoot = part(relPart(/\/commentsExtended$/, 'commentsExtended.xml'));
  interface WComment { id: string; author: string; date: string; text: string; paraId?: string }
  const wComments: WComment[] = [];
  for (const c of commentRoot ? wKids(commentRoot, 'comment') : []) {
    const id = at(c, 'id');
    if (id === undefined) continue;
    const ps = descendantsW(c, 'p');
    const last = ps[ps.length - 1];
    let paraId: string | undefined;
    if (last) for (const [k, v] of last.attrs) if (k.endsWith(':paraId')) paraId = v;
    wComments.push({
      id, author: (at(c, 'author') ?? '').slice(0, 200), date: at(c, 'date') ?? '',
      text: ps.map(paraPlain).join('\n').trim(), paraId,
    });
  }
  const ext = new Map<string, { parent?: string; done: boolean }>();
  for (const e of extRoot ? elems(extRoot) : []) {
    if (e.local !== 'commentEx' || (e.ns !== W15 && e.ns !== W14)) continue;
    const pid = at(e, 'paraId');
    if (pid) ext.set(pid, { parent: at(e, 'paraIdParent'), done: at(e, 'done') === '1' });
  }
  const anchors = new Map<string, CommentAnchor>();

  // ---- page first: an image's width is a fraction of the text measure
  const page = readSection(wKid(body, 'sectPr'));
  const textWidth = Math.max(100, page.width - (page.marginLeft ?? page.marginX) - (page.marginRight ?? page.marginX));
  if (descendantsW(body, 'sectPr').length > 1) note('Sections with different page setups were merged into one page setup.');

  // ---- the body
  const out: Block[] = [];
  let chars = 0;
  let pendingBreak = false;
  const alignCount = new Map<string, number>();
  let sawFontRuns = false, sawHidden = false, sawMath = false, sawField = false;

  const push = (b: Block) => {
    if (out.length >= MAX_BLOCKS) throw new DocxError('size', 'This Word document is too large to open.');
    chars += b.text.length;
    if (chars > MAX_CHARS) throw new DocxError('size', 'This Word document is too large to open.');
    if (pendingBreak) { b.breakBefore = true; pendingBreak = false; }
    out.push(b);
  };

  const imageFrom = (el: XElem): { src: string; alt?: string; w?: number } | null => {
    let blip: XElem | undefined, extent: XElem | undefined, docPr: XElem | undefined;
    const walk = (e: XElem) => {
      for (const c of elems(e)) {
        if (c.local === 'blip' && !blip) blip = c;
        else if (c.local === 'extent' && !extent) extent = c;
        else if (c.local === 'docPr' && !docPr) docPr = c;
        walk(c);
      }
    };
    walk(el);
    const rid = blip ? at(blip, 'embed') : undefined;
    const rel = rid ? rels.get(rid) : undefined;
    if (!rel || rel.external) { note('A linked (not embedded) picture was left out.'); return null; }
    const data = parts.get(resolvePart(base, rel.target));
    if (!data) { note('A picture whose file is missing was left out.'); return null; }
    const mime = imageMime(data);
    if (!mime) { note('A picture in a format other than PNG, JPEG or GIF was left out.'); return null; }
    if (data.length > IMAGE_EMBED_BUDGET) { note('A picture larger than 4 MB was left out.'); return null; }
    const src = `data:${mime};base64,${b64(data)}`;
    if (!SAFE_IMG.test(src)) return null;
    const img: { src: string; alt?: string; w?: number } = { src };
    const alt = docPr ? (at(docPr, 'descr') || at(docPr, 'title')) : undefined;
    if (alt) img.alt = oneLine(alt).slice(0, 2000);
    const cx = Number(at(extent, 'cx'));
    if (Number.isFinite(cx) && cx > 0) img.w = Math.min(1, Math.max(0.05, Math.round(cx / 9525 / textWidth * 100) / 100));
    return img;
  };

  const alt = (c: XElem): XElem | undefined =>
    elems(c).find(x => x.local === 'Fallback') ?? elems(c).find(x => x.local === 'Choice');

  const readPara = (p: XElem, blockId: string): Para => {
    const para: Para = { text: '', marks: [], notes: [], images: [], breaks: [], pageBreak: false };
    const fields: boolean[] = [];   // per open complex field: are we in its RESULT yet?
    const inCode = () => fields.length > 0 && !fields[fields.length - 1];
    const add = (raw: string, rPr: XElem | undefined, ctx: Ctx) => {
      const s = oneLine(raw);
      if (!s) return;
      const from = para.text.length;
      para.text += s;
      const to = para.text.length;
      if (rPr) {
        if (onOff(wKid(rPr, 'b'))) para.marks.push({ t: 'b', from, to });
        if (onOff(wKid(rPr, 'i'))) para.marks.push({ t: 'i', from, to });
        const u = wKid(rPr, 'u');
        if (u && at(u, 'val') !== 'none') para.marks.push({ t: 'u', from, to });
        if (onOff(wKid(rPr, 'strike')) || onOff(wKid(rPr, 'dstrike'))) para.marks.push({ t: 's', from, to });
        if (wKid(rPr, 'rFonts') || wKid(rPr, 'sz')) sawFontRuns = true;
      }
      if (ctx.href) para.marks.push({ t: 'link', from, to, href: ctx.href });
      if (ctx.ins) para.marks.push({ t: 'ins', from, to, by: ctx.ins.by, ...(ctx.ins.at ? { at: ctx.ins.at } : {}) });
      if (ctx.del) para.marks.push({ t: 'del', from, to, by: ctx.del.by, ...(ctx.del.at ? { at: ctx.del.at } : {}) });
    };
    const run = (r: XElem, rPr: XElem | undefined, ctx: Ctx) => {
      if (rPr && (onOff(wKid(rPr, 'vanish')) || onOff(wKid(rPr, 'specVanish')))) { sawHidden = true; return; }
      for (const c of elems(r)) {
        if (!isW(c)) {
          if (c.ns === MC && c.local === 'AlternateContent') { const f = alt(c); if (f) run(f, rPr, ctx); }
          continue;
        }
        switch (c.local) {
          case 't': case 'delText': if (!inCode()) add(textDeep(c), rPr, ctx); break;
          case 'instrText': case 'delInstrText': sawField = true; break;
          case 'fldChar': {
            const t = at(c, 'fldCharType');
            if (t === 'begin') fields.push(false);
            else if (t === 'separate' && fields.length) fields[fields.length - 1] = true;
            else if (t === 'end' && fields.length) fields.pop();
            break;
          }
          case 'tab': case 'ptab': if (!inCode()) add('\t', rPr, ctx); break;
          case 'noBreakHyphen': add('\u2011', rPr, ctx); break;
          case 'softHyphen': add('\u00ad', rPr, ctx); break;
          case 'br': case 'cr': {
            const type = at(c, 'type');
            if (type === 'page') para.pageBreak = true, para.breaks.push(para.text.length);
            else if (type !== 'column') para.breaks.push(para.text.length);
            break;
          }
          case 'lastRenderedPageBreak': break;
          case 'footnoteReference': case 'endnoteReference': {
            const id = at(c, 'id');
            const ours = id === undefined ? undefined : noteIds.get(`${c.local === 'footnoteReference' ? 'f' : 'e'}:${id}`);
            if (ours) para.notes.push({ id: ours, at: para.text.length });
            if (c.local === 'endnoteReference') note('Endnotes were imported as footnotes.');
            break;
          }
          case 'commentReference': {
            const id = at(c, 'id');
            if (id !== undefined) {
              const a = anchors.get(id) ?? {};
              if (a.block === undefined) a.point = { block: blockId, at: para.text.length };
              anchors.set(id, a);
            }
            break;
          }
          case 'drawing': case 'pict': case 'object': {
            const img = imageFrom(c);
            if (img) para.images.push(img);
            break;
          }
          case 'sym': note('Symbol-font characters were left out.'); break;
          default: break;
        }
      }
    };
    const walk = (el: XElem, ctx: Ctx) => {
      for (const c of elems(el)) {
        if (c.ns === MC && c.local === 'AlternateContent') { const f = alt(c); if (f) walk(f, ctx); continue; }
        if (c.local === 'oMath' || c.local === 'oMathPara') { sawMath = true; add(textDeep(c), undefined, ctx); continue; }
        if (!isW(c)) continue;
        switch (c.local) {
          case 'pPr': break;
          case 'r': run(c, wKid(c, 'rPr'), ctx); break;
          case 'hyperlink': {
            const rid = at(c, 'id');
            const rel = rid ? rels.get(rid) : undefined;
            let href: string | undefined;
            if (rel) {
              href = (rel.external ? docxHref(rel.target) : null) ?? undefined;
              if (!href) note('A link with an unsupported or unsafe address was kept as plain text.');
            }
            walk(c, href ? { ...ctx, href } : ctx);
            break;
          }
          case 'ins': case 'moveTo':
            walk(c, { ...ctx, ins: { by: (at(c, 'author') || 'Unknown').slice(0, 200), at: at(c, 'date') || '' } });
            if (c.local === 'moveTo') note('Moved text is shown as a deletion and an insertion.');
            break;
          case 'del': case 'moveFrom':
            walk(c, { ...ctx, del: { by: (at(c, 'author') || 'Unknown').slice(0, 200), at: at(c, 'date') || '' } });
            break;
          case 'commentRangeStart': {
            const id = at(c, 'id');
            if (id !== undefined) { const a = anchors.get(id) ?? {}; a.block = blockId; a.from = para.text.length; anchors.set(id, a); }
            break;
          }
          case 'commentRangeEnd': {
            const id = at(c, 'id');
            if (id !== undefined) { const a = anchors.get(id) ?? {}; a.toBlock = blockId; a.to = para.text.length; anchors.set(id, a); }
            break;
          }
          case 'fldSimple': sawField = true; walk(c, ctx); break;
          case 'smartTag': case 'customXml': case 'dir': case 'bdo': walk(c, ctx); break;
          case 'sdt': { const content = wKid(c, 'sdtContent'); if (content) walk(content, ctx); break; }
          default: break;
        }
      }
    };
    walk(p, {});
    return para;
  };

  /** Anchors recorded against `id` at paragraph offsets → (block, offset) via `locate`. */
  const remapAnchors = (id: string, locate: (off: number, end: boolean) => { id: string; at: number }) => {
    for (const a of anchors.values()) {
      if (a.block === id && a.from !== undefined) { const l = locate(a.from, false); a.block = l.id; a.from = l.at; }
      if (a.toBlock === id && a.to !== undefined) { const l = locate(a.to, true); a.toBlock = l.id; a.to = l.at; }
      if (a.point?.block === id) { const l = locate(a.point.at, false); a.point = { block: l.id, at: l.at }; }
    }
  };

  const emitPara = (p: XElem) => {
    const pPr = wKid(p, 'pPr');
    const st = styleKind(styles, at(wKid(pPr, 'pStyle'), 'val'));
    if (st.deep) note('Headings below level 3 were imported as level-3 headings.');
    const numPr = wKid(pPr, 'numPr');
    const numId = numPr ? at(wKid(numPr, 'numId'), 'val') ?? st.numId : st.numId;
    const ilvl = numPr ? Number(at(wKid(numPr, 'ilvl'), 'val') ?? st.ilvl ?? 0) || 0 : st.ilvl ?? 0;
    let kind: BlockKind = st.kind;
    let level: number | undefined;
    if (numId !== undefined && numId !== '0' && (kind === 'para' || kind === 'quote')) {
      kind = listKind(numId, ilvl);
      level = Math.max(0, Math.min(MAX_LIST_LEVEL, ilvl));
      if (ilvl > MAX_LIST_LEVEL) note('List levels deeper than 6 were set to level 6.');
    }
    if (onOff(wKid(pPr, 'pageBreakBefore'))) pendingBreak = true;
    const jc = at(wKid(pPr, 'jc'), 'val');
    const align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right'
      : jc === 'both' || jc === 'distribute' ? 'justify' : 'left';

    const first = uid();
    const para = readPara(p, first);
    // a soft line break is a block boundary (no "\n" ever enters a block);
    // a break at either end of the paragraph has nothing to separate
    const cuts = [...new Set(para.breaks.filter(b => b > 0 && b < para.text.length))].sort((a, b) => a - b);
    if (cuts.length) note('Line breaks inside a paragraph became separate paragraphs.');
    const bounds = [0, ...cuts, para.text.length];
    const ids = [first, ...cuts.map(() => uid())];
    // a page break inside the text starts the block after it on a new page
    const pageAt = para.pageBreak ? new Set(para.breaks.filter(b => b > 0 && b < para.text.length)) : new Set<number>();
    // an offset ON a cut is the start of the next block, or the end of the previous one
    remapAnchors(first, (off, end) => {
      for (let k = bounds.length - 2; k > 0; k--) if (end ? off > bounds[k] : off >= bounds[k]) return { id: ids[k], at: off - bounds[k] };
      return { id: first, at: off };
    });

    // a paragraph holding only pictures IS those pictures
    if (!para.text.trim() && para.images.length) {
      for (const im of para.images) push({ id: uid(), kind: 'image', text: '', image: im });
      for (const a of anchors.values()) { if (a.block === first) delete a.block; if (a.point?.block === first) delete a.point; }
      if (para.pageBreak) pendingBreak = true;
      return;
    }
    for (let k = 0; k < bounds.length - 1; k++) {
      const s = bounds[k], e = bounds[k + 1];
      const text = para.text.slice(s, e);
      const b: Block = { id: ids[k], kind, text };
      const last = k === bounds.length - 2;
      const marks = normalize(para.marks.filter(m => m.to > s && m.from < e).map(m => ({ ...m, from: m.from - s, to: m.to - s })), text.length);
      if (marks.length) b.marks = marks;
      const notes = para.notes.filter(n => n.at >= s && (n.at < e || (last && n.at <= e))).map(n => ({ id: n.id, at: n.at - s }));
      if (notes.length) b.notes = notes;
      if (level) b.level = level;
      // Word's Title is this app's title heading: furniture, not section 1 (toc.ts ROLES)
      if (st.title && kind === 'h1') b.role = 'title';
      if (kind === 'para' || kind === 'quote' || kind === 'ul' || kind === 'ol') {
        b.align = align;
        alignCount.set(align, (alignCount.get(align) ?? 0) + text.length + 1);
      }
      if (k > 0 && pageAt.has(s)) pendingBreak = true;
      push(b);
    }
    if (para.images.length) {
      note('Pictures placed inside a line of text were moved below their paragraph.');
      for (const im of para.images) push({ id: uid(), kind: 'image', text: '', image: im });
    }
    // a page break at the very end of a paragraph: the NEXT block starts a page
    if (para.pageBreak && para.breaks.some(b => b >= para.text.length)) pendingBreak = true;
  };

  const emitTable = (tbl: XElem) => {
    const rows = wKids(tbl, 'tr');
    if (!rows.length) return;
    const span = (tc: XElem) => Math.max(1, Math.min(MAX_TABLE_COLS, Number(at(wKid(wKid(tc, 'tcPr'), 'gridSpan'), 'val')) || 1));
    let cols = 0;
    for (const r of rows) cols = Math.max(cols, wKids(r, 'tc').reduce((n, tc) => n + span(tc), 0));
    if (cols > MAX_TABLE_COLS) note('Tables wider than 20 columns were cut to 20.');
    cols = Math.max(1, Math.min(MAX_TABLE_COLS, cols));
    if (cols === 1) {
      // A one-column table is a box around paragraphs, not a grid: in this
      // format it reads better as the paragraphs themselves.
      note('Single-column tables were imported as plain paragraphs.');
      for (const r of rows) for (const tc of wKids(r, 'tc')) for (const p of descendantsW(tc, 'p')) emitPara(p);
      return;
    }
    const look = wKid(wKid(tbl, 'tblPr'), 'tblLook');
    const lookFirst = at(look, 'firstRow') === '1' || ((parseInt(at(look, 'val') ?? '0', 16) & 0x20) !== 0);
    const head = onOff(wKid(wKid(rows[0], 'trPr'), 'tblHeader')) || lookFirst;
    const table = uid('t');
    const cell = (ri: number, text = '', id = uid()): Block => {
      const b: Block = { id, kind: 'cell', text, cell: { table, cols } };
      if (ri === 0 && head) b.cell!.head = true;
      return b;
    };
    rows.forEach((row, ri) => {
      let filled = 0;
      for (const tc of wKids(row, 'tc')) {
        if (filled >= cols) break;
        const n = span(tc);
        const vm = wKid(wKid(tc, 'tcPr'), 'vMerge');
        const cont = !!vm && at(vm, 'val') !== 'restart';
        if (n > 1 || vm) note('Merged table cells were split back into a plain grid.');
        if (elems(tc).some(c => isW(c, 'tbl'))) note('Tables inside table cells were flattened into text.');
        const b = cell(ri);
        let text = '';
        const marks: Mark[] = [];
        const notes: NoteRef[] = [];
        // a cell is ONE block: its paragraphs (and any nested table's) join with a space
        for (const p of cont ? [] : descendantsW(tc, 'p')) {
          const pid = uid();
          const para = readPara(p, pid);
          if (para.images.length) note('Pictures inside table cells were left out.');
          if (para.breaks.length) note('Line breaks inside table cells became spaces.');
          let pt = '', last = 0;
          const shiftAt: number[] = [];
          for (const bk of [...para.breaks].sort((x, y) => x - y)) {
            pt += para.text.slice(last, bk);
            if (bk > 0 && bk < para.text.length) { pt += ' '; shiftAt.push(bk); }
            last = bk;
          }
          pt += para.text.slice(last);
          const inner = (o: number) => o + shiftAt.filter(x => x < o).length;
          const off = text ? text.length + 1 : 0;
          remapAnchors(pid, o => ({ id: b.id, at: inner(o) + off }));
          if (!pt && !text) continue;
          text = text ? `${text} ${pt}` : pt;
          for (const m of para.marks) marks.push({ ...m, from: inner(m.from) + off, to: inner(m.to) + off });
          for (const nt of para.notes) notes.push({ id: nt.id, at: inner(nt.at) + off });
        }
        b.text = text;
        const nm = normalize(marks, text.length);
        if (nm.length) b.marks = nm;
        if (notes.length) b.notes = notes;
        push(b);
        filled++;
        for (let k = 1; k < n && filled < cols; k++, filled++) push(cell(ri));
      }
      for (; filled < cols; filled++) push(cell(ri));
    });
  };

  const walkBody = (el: XElem) => {
    for (const c of elems(el)) {
      if (c.ns === MC && c.local === 'AlternateContent') { const f = alt(c); if (f) walkBody(f); continue; }
      if (!isW(c)) continue;
      if (c.local === 'p') emitPara(c);
      else if (c.local === 'tbl') emitTable(c);
      else if (c.local === 'sdt') { const content = wKid(c, 'sdtContent'); if (content) walkBody(content); }
      else if (c.local === 'customXml') walkBody(c);
      else if (c.local === 'altChunk') note('Embedded foreign content (altChunk) was left out.');
    }
  };
  walkBody(body);

  if (!out.length) out.push({ id: uid(), kind: 'para', text: '' });
  if (sawFontRuns) note('Fonts and sizes set on individual words use the document’s default.');
  if (sawHidden) note('Hidden text was left out.');
  if (sawMath) note('Equations were imported as plain text.');
  if (sawField) note('Word fields (page numbers, dates, references) were imported as their last shown result.');
  if ([...rels.values()].some(r => /\/(header|footer)$/.test(r.type))) note('Headers and footers were left out.');

  // ---- alignment: the most common one becomes the document default
  let docAlign = 'left', best = -1;
  for (const [a, n] of alignCount) if (n > best) { best = n; docAlign = a; }
  for (const b of out) if (b.align === docAlign) delete b.align;

  // ---- comment threads
  const byPara = new Map<string, WComment>();
  for (const c of wComments) if (c.paraId) byPara.set(c.paraId, c);
  const threads = new Map<string, CommentThread>();
  const threadOf = new Map<string, string>();   // "p:<paraId>" → thread id
  const blockText = new Map(out.map(b => [b.id, b.text]));
  const isReply = (c: WComment) => !!(c.paraId && ext.get(c.paraId)?.parent && byPara.has(ext.get(c.paraId)!.parent!));
  for (const c of wComments.filter(c => !isReply(c))) {
    const a = anchors.get(c.id);
    let block: string | undefined, from = 0, to = 0;
    if (a?.block !== undefined && blockText.has(a.block)) {
      block = a.block; from = a.from ?? 0;
      const len = blockText.get(block)!.length;
      to = a.toBlock === block && a.to !== undefined ? a.to : len;
      if (a.toBlock !== undefined && a.toBlock !== block) note('Comments spanning several paragraphs were anchored to the first of them.');
    } else if (a?.point && blockText.has(a.point.block)) {
      block = a.point.block; from = to = a.point.at;
    }
    if (block !== undefined) {
      const len = blockText.get(block)!.length;
      from = Math.max(0, Math.min(from, len)); to = Math.max(from, Math.min(to, len));
      // a point comment: anchored to the whole paragraph rather than to nothing
      if (to === from && len) { from = 0; to = len; }
    }
    const id = uid('c');
    const th: CommentThread = {
      id, block: block ?? '', from, to,
      quote: block !== undefined ? blockText.get(block)!.slice(from, to) : '',
      messages: [{ id: uid('m'), author: c.author, at: c.date, text: c.text }],
    };
    if (c.paraId && ext.get(c.paraId)?.done) th.resolved = true;
    if (block === undefined || from === to) { th.orphan = true; note('A comment whose place in the text could not be found was kept without an anchor.'); }
    threads.set(id, th);
    if (c.paraId) threadOf.set(c.paraId, id);
  }
  for (const c of wComments.filter(isReply)) {
    // a reply to a reply belongs to the root's thread
    let pid = ext.get(c.paraId!)!.parent!, guard = 0;
    while (!threadOf.has(pid) && guard++ < 50) {
      const up = ext.get(pid)?.parent;
      if (!up) break;
      pid = up;
    }
    const th = threads.get(threadOf.get(pid) ?? '');
    if (th) {
      th.messages.push({ id: uid('m'), author: c.author, at: c.date, text: c.text });
      threadOf.set(c.paraId!, th.id);
    }
  }

  // ---- metadata
  const core = part('docProps/core.xml');
  const coreText = (local: string): string | undefined => {
    const el = core ? elems(core).find(e => e.local === local) : undefined;
    const v = el ? oneLine(textDeep(el)).trim() : '';
    return v ? v.slice(0, 500) : undefined;
  };
  const firstHeading = out.find(b => /^h[123]$/.test(b.kind) && b.text.trim())?.text.trim();
  const fromName = opts.name?.replace(/\.docx$/i, '').trim();
  const title = coreText('title') ?? firstHeading ?? (fromName || 'Untitled');

  const doc: TypeDoc = {
    format: FORMAT, version: VERSION, docId: newDocId(),
    title: oneLine(title).slice(0, 500),
    page,
    body: out,
    footnotes,
    revisions: [],
    signatures: {},
  };
  const author = coreText('creator'), subject = coreText('subject'), keywords = coreText('keywords');
  if (author || subject || keywords) doc.meta = { ...(author ? { author } : {}), ...(subject ? { subject } : {}), ...(keywords ? { keywords } : {}) };
  if (docAlign !== 'justify') doc.layout = { align: docAlign as Block['align'] };
  if (family || size) doc.type = { ...(family ? { family } : {}), ...(size ? { size } : {}) };
  if (trackOn) doc.track = true;
  if (threads.size) doc.comments = Object.fromEntries(threads);
  return { doc, report: [...report] };
}

/** A paragraph's plain text — for footnote and comment bodies. */
function paraPlain(p: XElem): string {
  let s = '';
  const walk = (e: XElem) => {
    for (const c of elems(e)) {
      if (isW(c, 't')) s += oneLine(textDeep(c));
      else if (isW(c, 'tab')) s += '\t';
      else if (isW(c, 'br') || isW(c, 'cr')) s += ' ';
      else if (isW(c, 'delText') || isW(c, 'instrText') || isW(c, 'del') || isW(c, 'moveFrom')) continue;
      else walk(c);
    }
  };
  walk(p);
  return s;
}

function descendantsW(el: XElem, local: string): XElem[] {
  const out: XElem[] = [];
  const walk = (e: XElem) => { for (const c of elems(e)) { if (isW(c, local)) out.push(c); else walk(c); } };
  walk(el);
  return out;
}

/** Section properties → page geometry. Twips (1/1440 in) → CSS px (1/96 in). */
function readSection(sect: XElem | undefined): PageSpec {
  const px = (v: string | undefined): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n / 15) : undefined;
  };
  const sz = wKid(sect, 'pgSz'), mar = wKid(sect, 'pgMar');
  if (!sz && !mar) return { ...LETTER };
  const raw: Record<string, unknown> = {
    width: px(at(sz, 'w')) ?? LETTER.width,
    height: px(at(sz, 'h')) ?? LETTER.height,
  };
  const left = px(at(mar, 'left')), right = px(at(mar, 'right'));
  raw.marginX = left ?? LETTER.marginX;
  if (right !== undefined && right !== left) { raw.marginLeft = left ?? LETTER.marginX; raw.marginRight = right; }
  raw.marginTop = px(at(mar, 'top')) ?? LETTER.marginTop;
  raw.marginBottom = px(at(mar, 'bottom')) ?? LETTER.marginBottom;
  return readPage(raw);
}
