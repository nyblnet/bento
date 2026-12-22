// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail — RFC 5322 / MIME parsing and building. Pure, zero imports.
//
// A message source is carried as a BINARY STRING: a JS string in which every
// char code is 0..255 and stands for one byte of the source. Everything here
// parses HOSTILE input, so the rules of the file are:
//
//   - nothing throws on malformed input; it degrades;
//   - every scanner is a single forward pass (indexOf / charCodeAt). The few
//     regular expressions are single character classes, which cannot
//     backtrack. A 1MB header line or a 5,000-deep multipart must stay linear;
//   - recursion is capped (MAX_DEPTH) and so is the part count (MAX_NODES);
//   - strings that came out of a message are DATA. `html` is not sanitized,
//     `snippet` is plain text, `filename` has NULs, controls and path
//     separators removed but is otherwise whatever the sender wrote.

export interface Address { name: string; addr: string }
export interface Part {
  type: string
  params: Record<string, string>
  disposition: 'inline' | 'attachment' | ''
  filename: string
  cid: string
  bytes: Uint8Array
}
export interface ParsedMessage {
  headers: Array<[string, string]>
  from: Address[]; to: Address[]; cc: Address[]; bcc: Address[]; replyTo: Address[]
  subject: string
  date: number | null
  messageId: string
  inReplyTo: string
  references: string[]
  text: string
  html: string
  calendar: Array<{ method: string; text: string }>
  attachments: Part[]
  inline: Part[]
}
export interface Summary {
  from: string; fromName: string; to: string[]; subject: string; date: number
  snippet: string; msgid: string; refs: string[]; att: number; cal: boolean
}
export interface Outgoing {
  from: Address; to: Address[]; cc?: Address[]; subject: string; text: string
  /** a formatted message's HTML (from richtext.ts, already allowlisted): sent
   *  beside `text` as multipart/alternative, plain text first */
  html?: string
  date?: number; messageId?: string; inReplyTo?: string; references?: string[]
  calendar?: { method: string; text: string }
  attachments?: Array<{ filename: string; type: string; bytes: Uint8Array }>
}

const MAX_DEPTH = 50;
const MAX_NODES = 20000;
const SNIPPET = 140;
const CRLF = '\r\n';

// ───────────────────────────── bytes ⇄ binary string ─────────────────────────

export function bytesToBinary(u8: Uint8Array): string {
  const CH = 0x8000;
  if (u8.length <= CH) return String.fromCharCode.apply(null, u8 as unknown as number[]);
  const parts: string[] = [];
  for (let i = 0; i < u8.length; i += CH) {
    parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CH) as unknown as number[]));
  }
  return parts.join('');
}

export function binaryToBytes(s: string): Uint8Array {
  return rangeBytes(s, 0, s.length);
}

function rangeBytes(s: string, start: number, end: number): Uint8Array {
  const out = new Uint8Array(end > start ? end - start : 0);
  for (let i = start, n = 0; i < end; i++, n++) out[n] = s.charCodeAt(i) & 0xff;
  return out;
}

function concatBytes(list: Uint8Array[]): Uint8Array {
  if (list.length === 1) return list[0];
  let n = 0;
  for (const b of list) n += b.length;
  const out = new Uint8Array(n);
  n = 0;
  for (const b of list) { out.set(b, n); n += b.length; }
  return out;
}

// ───────────────────────────── charsets ──────────────────────────────────────

const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true });
const WIN1252 = new TextDecoder('windows-1252');
const ENCODER = new TextEncoder();
const DECODERS = new Map<string, TextDecoder | null>();
const CHARSET_ALIASES = new Map<string, string>([
  ['cp932', 'shift_jis'], ['ms932', 'shift_jis'], ['windows-932', 'shift_jis'],
  ['cp936', 'gbk'], ['ms936', 'gbk'], ['cp949', 'euc-kr'], ['ms949', 'euc-kr'],
  ['cp950', 'big5'], ['cp1250', 'windows-1250'], ['cp1251', 'windows-1251'],
  ['cp1253', 'windows-1253'], ['cp1254', 'windows-1254'], ['cp1255', 'windows-1255'],
  ['cp1256', 'windows-1256'], ['cp1257', 'windows-1257'], ['cp1258', 'windows-1258'],
  ['iso-8859-1-windows-3.1-latin-1', 'windows-1252'], ['utf-8-sig', 'utf-8'], ['utf_8', 'utf-8'],
]);

function decoderFor(label: string): TextDecoder | null {
  const l = CHARSET_ALIASES.get(label) ?? label;
  if (DECODERS.has(l)) return DECODERS.get(l) ?? null;
  let d: TextDecoder | null = null;
  try { d = new TextDecoder(l); } catch { d = null; }
  if (DECODERS.size < 64) DECODERS.set(l, d);   // bounded: labels are attacker-chosen
  return d;
}

// Undeclared 8-bit content is UTF-8 when it is valid UTF-8, else windows-1252.
function sniffDecode(bytes: Uint8Array): string {
  try { return UTF8_FATAL.decode(bytes); } catch { return WIN1252.decode(bytes); }
}

function decodeBytes(bytes: Uint8Array, charset: string): string {
  const l = charset.trim().toLowerCase();
  if (l === '' || l === 'us-ascii' || l === 'ascii' || l === 'ansi_x3.4-1968') return sniffDecode(bytes);
  const d = decoderFor(l);
  return d ? d.decode(bytes) : WIN1252.decode(bytes);
}

// A header fragment as written: 8-bit bytes are decoded, pure ASCII (and any
// string that is already real text, i.e. has a char above 255) passes through.
function decode8(s: string): string {
  let high = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xff) return s;
    if (c > 0x7f) high = true;
  }
  return high ? sniffDecode(binaryToBytes(s)) : s;
}

function toBinary(s: string): string {
  return bytesToBinary(ENCODER.encode(s));
}

// ───────────────────────────── transfer decoding ─────────────────────────────

const B64 = new Int8Array(256).fill(-1);
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
for (let i = 0; i < 64; i++) B64[B64_CHARS.charCodeAt(i)] = i;
B64[45] = 62; B64[95] = 63;   // url-safe alphabet, seen in the wild

// Tolerant: anything outside the alphabet is skipped, padding is optional, and
// a '=' in the middle (concatenated chunks) simply drops the dangling bits.
function decodeBase64(s: string, start: number, end: number): Uint8Array {
  const out = new Uint8Array(Math.floor(((end > start ? end - start : 0) * 3) / 4) + 3);
  let acc = 0, bits = 0, n = 0;
  for (let i = start; i < end; i++) {
    const c = s.charCodeAt(i);
    if (c === 61) { acc = 0; bits = 0; continue; }
    const v = c < 256 ? B64[c] : -1;
    if (v < 0) continue;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xff; acc &= (1 << bits) - 1; }
  }
  return out.subarray(0, n);
}

function hexVal(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

// Quoted-printable. A malformed "=XY" stays literal; literal whitespace before
// a line break is transport padding and is dropped (encoded =20 is kept).
function decodeQP(s: string, start: number, end: number): Uint8Array {
  const out = new Uint8Array(end > start ? end - start : 0);
  let n = 0;
  let keep = 0;   // output length up to the last byte that is not trailing literal whitespace
  for (let i = start; i < end; i++) {
    const c = s.charCodeAt(i);
    if (c === 61) {
      if (i + 2 < end) {
        const h1 = hexVal(s.charCodeAt(i + 1)), h2 = hexVal(s.charCodeAt(i + 2));
        if (h1 >= 0 && h2 >= 0) { out[n++] = h1 * 16 + h2; keep = n; i += 2; continue; }
      }
      let j = i + 1;
      while (j < end && (s.charCodeAt(j) === 32 || s.charCodeAt(j) === 9)) j++;
      if (j >= end) { i = end; continue; }                     // "=" then nothing: a soft break at EOF
      const d = s.charCodeAt(j);
      if (d === 13 && j + 1 < end && s.charCodeAt(j + 1) === 10) { i = j + 1; continue; }
      if (d === 10 || d === 13) { i = j; continue; }
      out[n++] = 61; keep = n;
    } else if (c === 32 || c === 9) {
      out[n++] = c;
    } else if (c === 13) {
      out[n++] = 13;
    } else if (c === 10) {
      const cr = n > keep && out[n - 1] === 13;
      n = keep;
      if (cr) out[n++] = 13;
      out[n++] = 10; keep = n;
    } else {
      out[n++] = c & 0xff; keep = n;
    }
  }
  return out.subarray(0, n);
}

// ───────────────────────────── RFC 2047 ──────────────────────────────────────

function isBlank(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 32 && c !== 9 && c !== 13 && c !== 10) return false;
  }
  return true;
}

function decodeQWord(p: string): Uint8Array {
  const out = new Uint8Array(p.length);
  let n = 0;
  for (let i = 0; i < p.length; i++) {
    const c = p.charCodeAt(i);
    if (c === 95) { out[n++] = 32; continue; }
    if (c === 61 && i + 2 < p.length) {
      const h1 = hexVal(p.charCodeAt(i + 1)), h2 = hexVal(p.charCodeAt(i + 2));
      if (h1 >= 0 && h2 >= 0) { out[n++] = h1 * 16 + h2; i += 2; continue; }
    }
    out[n++] = c & 0xff;
  }
  return out.subarray(0, n);
}

export function decodeWords(s: string): string {
  if (s.indexOf('=?') < 0) return decode8(s);
  let out = '';
  let lit = 0;                    // start of literal text not yet emitted
  let pend: Uint8Array[] = [];    // bytes of adjacent same-charset words, decoded together
  let pendCs = '';
  let afterWord = false;
  let i = 0;
  let endCache = -1;              // memoized indexOf results: keep the whole scan linear
  let wsCache = -1;
  const flush = () => { if (pend.length) { out += decodeBytes(concatBytes(pend), pendCs); pend = []; } };
  for (;;) {
    const a = s.indexOf('=?', i);
    if (a < 0) break;
    let p = a + 2;
    const limit = Math.min(s.length, p + 64);
    while (p < limit) {
      const c = s.charCodeAt(p);
      if (c === 63 || c <= 32 || c > 126) break;
      p++;
    }
    if (p === a + 2 || s.charCodeAt(p) !== 63) { i = a + 2; continue; }
    const enc = s.charCodeAt(p + 1) | 0x20;
    if ((enc !== 98 && enc !== 113) || s.charCodeAt(p + 2) !== 63) { i = a + 2; continue; }
    const ps = p + 3;
    const e = endCache >= ps ? endCache : s.indexOf('?=', ps);
    if (e < 0) break;             // no terminator anywhere ahead: nothing further can be a word
    endCache = e;
    let w = wsCache;
    if (w < ps) {
      w = ps;
      while (w < e) { const c = s.charCodeAt(w); if (c === 32 || c === 9) break; w++; }
      wsCache = w;
    }
    if (w < e) { i = a + 2; continue; }   // whitespace inside: not an encoded word
    const gap = s.slice(lit, a);
    if (!(afterWord && isBlank(gap))) { flush(); out += decode8(gap); }
    let cs = s.slice(a + 2, p).toLowerCase();
    const star = cs.indexOf('*');
    if (star >= 0) cs = cs.slice(0, star);
    const bytes = enc === 98 ? decodeBase64(s, ps, e) : decodeQWord(s.slice(ps, e));
    if (pend.length && cs !== pendCs) flush();
    pendCs = cs;
    pend.push(bytes);
    afterWord = true;
    i = lit = e + 2;
  }
  flush();
  return out + decode8(s.slice(lit));
}

function tidy(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

// ───────────────────────────── addresses ─────────────────────────────────────

function isAtomEnd(c: number): boolean {
  // whitespace and the specials that structure an address list: " ( ) , : ; < >
  return c === 32 || c === 9 || c === 13 || c === 10 || c === 34 || c === 40 || c === 41 ||
    c === 44 || c === 58 || c === 59 || c === 60 || c === 62;
}

function stripSpace(s: string): string {
  let out = '';
  let seg = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 32 || c === 127) { out += s.slice(seg, i); seg = i + 1; }
  }
  return out + s.slice(seg);
}

export function parseAddressList(s: string): Address[] {
  const out: Address[] = [];
  const n = s.length;
  let phrase = '', bare = '', comment = '';
  let angle: string | null = null;
  const finish = () => {
    const addr = stripSpace(angle !== null ? angle : bare);
    const name = angle !== null ? (phrase || comment) : comment;
    if (addr) out.push({ name: tidy(decodeWords(name)), addr: decode8(addr).toLowerCase() });
    phrase = ''; bare = ''; comment = ''; angle = null;
  };
  let i = 0;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (c === 32 || c === 9 || c === 13 || c === 10) { i++; continue; }
    if (c === 34) {                                   // quoted-string
      let buf = '';
      let seg = ++i;
      while (i < n && s.charCodeAt(i) !== 34) {
        if (s.charCodeAt(i) === 92 && i + 1 < n) { buf += s.slice(seg, i); seg = ++i; }
        i++;
      }
      buf += s.slice(seg, i);
      i++;
      phrase += (phrase ? ' ' : '') + buf;
      bare += buf;
      continue;
    }
    if (c === 40) {                                   // comment, may nest
      let depth = 1;
      const st = ++i;
      while (i < n && depth > 0) {
        const d = s.charCodeAt(i);
        if (d === 92) i++;
        else if (d === 40) depth++;
        else if (d === 41) depth--;
        i++;
      }
      comment = s.slice(st, depth === 0 ? i - 1 : i);
      continue;
    }
    if (c === 60) {                                   // angle-addr
      let e = s.indexOf('>', i + 1);
      if (e < 0) e = n;
      let a = s.slice(i + 1, e);
      if (a.charCodeAt(0) === 64) {                   // obsolete source route "@a,@b:user@host"
        const colon = a.indexOf(':');
        if (colon >= 0) a = a.slice(colon + 1);
      }
      if (angle === null) angle = a;
      i = e + 1;
      continue;
    }
    if (c === 44) { finish(); i++; continue; }
    if (c === 59) { finish(); i++; continue; }        // end of group
    if (c === 58) { phrase = ''; bare = ''; comment = ''; angle = null; i++; continue; }   // group name
    if (c === 41 || c === 62) { i++; continue; }      // stray closer
    const st = i;
    while (i < n && !isAtomEnd(s.charCodeAt(i))) i++;
    const atom = s.slice(st, i);
    phrase += (phrase ? ' ' : '') + atom;
    bare += atom;
  }
  finish();
  return out;
}

// ───────────────────────────── header block ──────────────────────────────────

interface HeaderBlock { list: Array<[string, string]>; body: number }

function validName(raw: string, start: number, colon: number): boolean {
  let e = colon;
  while (e > start && (raw.charCodeAt(e - 1) === 32 || raw.charCodeAt(e - 1) === 9)) e--;
  if (e === start || e - start > 256) return false;
  for (let i = start; i < e; i++) {
    const c = raw.charCodeAt(i);
    if (c < 33 || c > 126) return false;
  }
  return true;
}

// Reads "Name: value" lines up to the first empty line. A first line that is
// not a header means there are no headers at all and everything is body; a
// non-header line later on is a missing separator and starts the body there.
function parseHeaderBlock(raw: string, start: number, end: number, top: boolean): HeaderBlock {
  const list: Array<[string, string]> = [];
  let pos = start;
  if (top) {
    for (;;) {
      if (pos < end && raw.charCodeAt(pos) === 10) pos++;
      else if (pos + 1 < end && raw.charCodeAt(pos) === 13 && raw.charCodeAt(pos + 1) === 10) pos += 2;
      else break;
    }
    if (raw.startsWith('From ', pos)) {               // an mbox From_ line that came along
      const e = raw.indexOf('\n', pos);
      pos = e < 0 || e >= end ? end : e + 1;
    }
  }
  const first = pos;
  let name = '', val = '', have = false;
  const flush = () => { if (have) list.push([name, val.trim()]); have = false; };
  while (pos < end) {
    let eol = raw.indexOf('\n', pos);
    if (eol < 0 || eol > end) eol = end;
    let le = eol;
    if (le > pos && raw.charCodeAt(le - 1) === 13) le--;
    const next = eol < end ? eol + 1 : end;
    if (le === pos) { flush(); return { list, body: next }; }
    const c = raw.charCodeAt(pos);
    if (c === 32 || c === 9) {
      if (!have) return { list, body: first };
      val += raw.slice(pos, le);                      // unfold: the line break goes, the whitespace stays
      pos = next;
      continue;
    }
    const colon = raw.indexOf(':', pos);
    if (colon < 0 || colon >= le || !validName(raw, pos, colon)) {
      flush();
      return { list, body: list.length ? pos : first };
    }
    flush();
    name = raw.slice(pos, colon).trim();
    val = raw.slice(colon + 1, le);
    have = true;
    pos = next;
  }
  flush();
  return { list, body: end };
}

function headerGet(list: Array<[string, string]>, lower: string): string {
  for (const h of list) if (h[0].length === lower.length && h[0].toLowerCase() === lower) return h[1];
  return '';
}

function headerAll(list: Array<[string, string]>, lower: string): string {
  let out = '';
  for (const h of list) {
    if (h[0].length === lower.length && h[0].toLowerCase() === lower) out += (out ? ', ' : '') + h[1];
  }
  return out;
}

// ───────────────────────────── parameters (RFC 2045 / 2231) ──────────────────

interface Params {
  value: string
  plain: Map<string, string>      // as written (binary string)
  ext: Map<string, string>        // RFC 2231 values, already decoded to text
}

function pctDecode(s: string): string {
  if (s.indexOf('%') < 0) return s;
  let out = '';
  let seg = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) !== 37 || i + 2 >= s.length) continue;
    const h1 = hexVal(s.charCodeAt(i + 1)), h2 = hexVal(s.charCodeAt(i + 2));
    if (h1 < 0 || h2 < 0) continue;
    out += s.slice(seg, i) + String.fromCharCode(h1 * 16 + h2);
    i += 2; seg = i + 1;
  }
  return out + s.slice(seg);
}

function parseParams(v: string): Params {
  const n = v.length;
  let i = v.indexOf(';');
  if (i < 0) i = n;
  const value = v.slice(0, i).trim().toLowerCase();
  const plain = new Map<string, string>();
  const ext = new Map<string, string>();
  const sections = new Map<string, Array<{ idx: number; enc: boolean; val: string }>>();
  let count = 0;
  while (i < n) {
    const c = v.charCodeAt(i);
    if (c === 59 || c === 32 || c === 9) { i++; continue; }
    const ns = i;
    while (i < n && v.charCodeAt(i) !== 61 && v.charCodeAt(i) !== 59) i++;
    const name = v.slice(ns, i).trim().toLowerCase();
    if (i >= n || v.charCodeAt(i) === 59) continue;   // a parameter with no value
    i++;
    while (i < n && (v.charCodeAt(i) === 32 || v.charCodeAt(i) === 9)) i++;
    let val = '';
    if (i < n && v.charCodeAt(i) === 34) {
      let seg = ++i;
      while (i < n && v.charCodeAt(i) !== 34) {
        if (v.charCodeAt(i) === 92 && i + 1 < n) { val += v.slice(seg, i); seg = ++i; }
        i++;
      }
      val += v.slice(seg, i);
      while (i < n && v.charCodeAt(i) !== 59) i++;
    } else {
      const vs = i;
      while (i < n && v.charCodeAt(i) !== 59) i++;
      val = v.slice(vs, i).trim();
    }
    if (!name || ++count > 512) continue;
    const star = name.indexOf('*');
    if (star < 0) { if (!plain.has(name)) plain.set(name, val); continue; }
    const base = name.slice(0, star);
    const rest = name.slice(star + 1);                // '' | '0' | '0*' | '12*' …
    const enc = rest === '' || rest.endsWith('*');
    const digits = rest.endsWith('*') ? rest.slice(0, -1) : rest;
    let idx = 0;
    let okIdx = digits.length <= 4;
    for (let k = 0; k < digits.length && okIdx; k++) {
      const d = digits.charCodeAt(k) - 48;
      if (d < 0 || d > 9) okIdx = false; else idx = idx * 10 + d;
    }
    if (!base || !okIdx) continue;
    let list = sections.get(base);
    if (!list) { list = []; sections.set(base, list); }
    list.push({ idx, enc, val });
  }
  for (const [base, list] of sections) {
    list.sort((a, b) => a.idx - b.idx);
    let charset = '';
    let bin = '';
    let anyEnc = false;
    for (let k = 0; k < list.length; k++) {
      let val = list[k].val;
      if (list[k].enc) {
        anyEnc = true;
        if (k === 0) {
          const q1 = val.indexOf("'");
          const q2 = q1 < 0 ? -1 : val.indexOf("'", q1 + 1);
          if (q2 >= 0) { charset = val.slice(0, q1); val = val.slice(q2 + 1); }
        }
        val = pctDecode(val);
      }
      bin += val;
    }
    ext.set(base, anyEnc ? decodeBytes(binaryToBytes(bin), charset || 'utf-8') : decodeWords(bin));
  }
  return { value, plain, ext };
}

function paramText(p: Params, key: string): string {
  const e = p.ext.get(key);
  if (e !== undefined) return e;
  const v = p.plain.get(key);
  return v === undefined ? '' : decode8(v);
}

function paramsRecord(p: Params): Record<string, string> {
  const entries: Array<[string, string]> = [];
  const seen = new Set<string>();
  const add = (k: string, v: string) => {
    if (k === '__proto__' || seen.has(k)) return;
    seen.add(k);
    entries.push([k, v]);
  };
  for (const [k, v] of p.ext) add(k, v);
  for (const [k, v] of p.plain) add(k, k === 'boundary' ? v : (k === 'name' || k === 'filename') ? decodeWords(v) : decode8(v));
  return Object.fromEntries(entries);
}

function cleanFilename(s: string): string {
  let out = '';
  let seg = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c === 127 || c === 47 || c === 92) { out += s.slice(seg, i); seg = i + 1; }
  }
  return (out + s.slice(seg)).trim();
}

// ───────────────────────────── the MIME tree ─────────────────────────────────

interface Node {
  type: string
  ct: Params
  cte: string
  disposition: 'inline' | 'attachment' | ''
  filename: string
  cid: string
  bs: number                      // body range in the source
  be: number
  kids: Node[] | null
}

interface Ctx { raw: string; nodes: number; lite: boolean; deep?: number }

function stripAngles(s: string): string {
  const t = s.trim();
  const a = t.indexOf('<');
  if (a < 0) return stripSpace(t);
  const b = t.indexOf('>', a + 1);
  return stripSpace(t.slice(a + 1, b < 0 ? t.length : b));
}

function buildNode(ctx: Ctx, list: Array<[string, string]>, bs: number, be: number, depth: number): Node {
  const raw = ctx.raw;
  ctx.nodes++;
  if (ctx.deep !== undefined && depth > ctx.deep) ctx.deep = depth;
  const ct = parseParams(headerGet(list, 'content-type'));
  let type = ct.value;
  if (type.indexOf('/') <= 0 || /[\s"<>]/.test(type)) type = 'text/plain';
  const cd = parseParams(headerGet(list, 'content-disposition'));
  const disposition = cd.value === 'attachment' ? 'attachment' : cd.value === 'inline' ? 'inline' : '';
  const fnExt = cd.ext.get('filename');
  const fnPlain = cd.plain.get('filename');
  const nmExt = ct.ext.get('name');
  const nmPlain = ct.plain.get('name');
  const filename = cleanFilename(
    fnExt !== undefined ? fnExt : fnPlain !== undefined ? decodeWords(fnPlain)
      : nmExt !== undefined ? nmExt : nmPlain !== undefined ? decodeWords(nmPlain) : '');
  const node: Node = {
    type, ct, disposition, filename,
    cte: headerGet(list, 'content-transfer-encoding').trim().toLowerCase(),
    cid: decode8(stripAngles(headerGet(list, 'content-id'))),
    bs, be, kids: null,
  };
  if (!type.startsWith('multipart/')) return node;
  const boundary = ct.plain.get('boundary') ?? ct.ext.get('boundary') ?? '';
  if (!boundary || depth >= MAX_DEPTH) {
    // Too deep stays one opaque part; a multipart with no boundary is just text.
    if (!boundary) node.type = 'text/plain';
    return node;
  }
  const delim = '--' + boundary;
  const kids: Node[] = [];
  let pos = bs;
  let partStart = -1;
  while (pos < be) {
    const idx = raw.indexOf(delim, pos);
    if (idx < 0 || idx + delim.length > be) break;
    if (idx !== bs && raw.charCodeAt(idx - 1) !== 10) { pos = idx + 1; continue; }
    let j = idx + delim.length;
    let close = false;
    if (j + 2 <= be && raw.charCodeAt(j) === 45 && raw.charCodeAt(j + 1) === 45) { close = true; j += 2; }
    let k = j;
    while (k < be) {
      const c = raw.charCodeAt(k);
      if (c !== 32 && c !== 9 && c !== 13) break;
      k++;
    }
    if (k < be && raw.charCodeAt(k) !== 10) { pos = idx + 1; continue; }   // "--boundaryXYZ" is not a delimiter
    if (partStart >= 0) {
      let pe = idx;
      if (pe > partStart && raw.charCodeAt(pe - 1) === 10) {
        pe--;
        if (pe > partStart && raw.charCodeAt(pe - 1) === 13) pe--;
      }
      kids.push(parseEntity(ctx, partStart, pe, depth + 1, false));
    }
    partStart = -1;
    if (close || ctx.nodes >= MAX_NODES) break;
    partStart = k < be ? k + 1 : be;
    pos = partStart;
  }
  if (partStart >= 0) kids.push(parseEntity(ctx, partStart, be, depth + 1, false));   // no closing delimiter
  if (kids.length) node.kids = kids; else node.type = 'text/plain';
  return node;
}

function parseEntity(ctx: Ctx, start: number, end: number, depth: number, top: boolean): Node {
  const hb = parseHeaderBlock(ctx.raw, start, end, top);
  return buildNode(ctx, hb.list, hb.body, end, depth);
}

function leafBytes(ctx: Ctx, n: Node, top: boolean): Uint8Array {
  let be = n.be;
  if (top && be > n.bs && ctx.raw.charCodeAt(be - 1) === 10) {
    // The final line break of a single-part message belongs to the transport.
    be--;
    if (be > n.bs && ctx.raw.charCodeAt(be - 1) === 13) be--;
  }
  if (n.cte === 'base64') return decodeBase64(ctx.raw, n.bs, be);
  if (n.cte === 'quoted-printable') return decodeQP(ctx.raw, n.bs, be);
  return rangeBytes(ctx.raw, n.bs, be);
}

function leafText(ctx: Ctx, n: Node, top: boolean): string {
  const cs = n.ct.ext.get('charset') ?? n.ct.plain.get('charset') ?? '';
  const s = decodeBytes(leafBytes(ctx, n, top), cs);
  return s.indexOf('\r') < 0 ? s : s.replace(/\r\n/g, '\n');
}

interface Body { t: string | null; h: string | null }
interface Sink {
  calendar: Array<{ method: string; text: string }>
  attachments: Part[]
  inline: Part[]
}

function joinBody(a: string | null, b: string | null): string | null {
  if (b === null) return a;
  if (a === null) return b;
  return a + '\n' + b;
}

const EMPTY = new Uint8Array(0);

function walk(ctx: Ctx, n: Node, inRelated: boolean, top: boolean, sink: Sink): Body {
  if (n.kids) {
    const alt = n.type === 'multipart/alternative';
    const rel = inRelated || n.type === 'multipart/related';
    let t: string | null = null, h: string | null = null;
    for (const kid of n.kids) {
      const r = walk(ctx, kid, rel, false, sink);
      if (alt) {                                      // the LAST alternative of each kind is the richest
        if (r.t !== null) t = r.t;
        if (r.h !== null) h = r.h;
      } else {
        t = joinBody(t, r.t);
        h = joinBody(h, r.h);
      }
    }
    return { t, h };
  }
  const type = n.type;
  const asBody = top || (n.disposition !== 'attachment' && n.filename === '');
  if (type === 'text/plain' && asBody) return { t: leafText(ctx, n, top), h: null };
  if (type === 'text/html' && asBody) return { t: null, h: leafText(ctx, n, top) };
  const cal = type === 'text/calendar' || type === 'application/ics';
  if (cal) {
    sink.calendar.push({
      method: paramText(n.ct, 'method').toUpperCase(),
      text: ctx.lite ? '' : leafText(ctx, n, top),
    });
    // An invitation carried as a body alternative is not also a file.
    if (type === 'text/calendar' && n.disposition !== 'attachment') return { t: null, h: null };
  }
  const part: Part = {
    type, params: paramsRecord(n.ct), disposition: n.disposition, filename: n.filename, cid: n.cid,
    bytes: ctx.lite ? EMPTY : leafBytes(ctx, n, top),
  };
  if (inRelated && n.cid !== '' && n.disposition !== 'attachment') sink.inline.push(part);
  else sink.attachments.push(part);
  return { t: null, h: null };
}

// ───────────────────────────── dates and ids ─────────────────────────────────

const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';
const ZONES = new Map<string, number>([
  ['est', -300], ['edt', -240], ['cst', -360], ['cdt', -300],
  ['mst', -420], ['mdt', -360], ['pst', -480], ['pdt', -420],
]);   // GMT, UT, Z, the military letters and anything unknown are +0000 (RFC 5322 §4.3)

function digitsOf(s: string): number {
  if (s.length === 0 || s.length > 6) return -1;
  let v = 0;
  for (let i = 0; i < s.length; i++) {
    const d = s.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return -1;
    v = v * 10 + d;
  }
  return v;
}

function zoneOf(tok: string): number | null {
  const sign = tok.charCodeAt(0) === 45 ? -1 : 1;
  const body = tok.slice(1).replace(':', '');
  const v = digitsOf(body);
  if (v < 0) return null;
  if (body.length <= 2) return sign * v * 60;
  if (body.length === 4) return sign * (Math.floor(v / 100) * 60 + (v % 100));
  return null;
}

function parseDate(v: string): number | null {
  const s = (v.length > 200 ? v.slice(0, 200) : v).trim();
  if (/^\d\d\d\d-\d\d-\d\d[T ]/.test(s)) {            // not RFC 5322, but ISO 8601 is worth reading
    const iso = Date.parse(s.replace(' ', 'T'));
    return Number.isFinite(iso) ? iso : null;
  }
  let t = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 40) depth++;
    else if (c === 41) { if (depth > 0) depth--; }
    else if (depth === 0) t += c === 44 ? ' ' : s[i];
  }
  let day = -1, mon = -1, year = -1, hh = 0, mm = 0, ss = 0, off = 0;
  let gotTime = false;
  for (let tok of t.split(/\s+/)) {
    if (!tok) continue;
    const c0 = tok.charCodeAt(0);
    if (c0 === 43 || c0 === 45) {
      const z = zoneOf(tok);
      if (z !== null) off = z;
      continue;
    }
    if (tok.indexOf(':') > 0) {
      const colon = tok.indexOf(':');
      let cut = tok.indexOf('+', colon);
      if (cut < 0) cut = tok.indexOf('-', colon);
      if (cut > 0) {                                  // "15:04:05+0100" with no space
        const z = zoneOf(tok.slice(cut));
        if (z !== null) off = z;
        tok = tok.slice(0, cut);
      }
      const p = tok.split(':');
      if (p.length < 2) return null;
      hh = digitsOf(p[0]); mm = digitsOf(p[1]); ss = p.length > 2 ? digitsOf(p[2]) : 0;
      if (hh < 0 || mm < 0 || ss < 0) return null;
      gotTime = true;
      continue;
    }
    const num = digitsOf(tok);
    if (num >= 0) {
      if (day < 0) day = num;
      else if (year < 0) year = tok.length <= 2 ? (num < 50 ? 2000 + num : 1900 + num) : tok.length === 3 ? 1900 + num : num;
      continue;
    }
    const low = tok.toLowerCase();
    if (mon < 0 && low.length >= 3) {
      const m = MONTHS.indexOf(low.slice(0, 3));
      if (m >= 0 && m % 3 === 0) { mon = m / 3; continue; }
    }
    if (gotTime) off = ZONES.get(low) ?? 0;
  }
  if (day < 1 || day > 31 || mon < 0 || year < 0 || year > 9999 || hh > 23 || mm > 59 || ss > 60) {
    return null;
  }
  const d = new Date(0);
  d.setUTCFullYear(year, mon, day);
  d.setUTCHours(hh, mm, ss, 0);
  const ms = d.getTime() - off * 60000;
  return Number.isFinite(ms) ? ms : null;
}

function parseIds(v: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (out.length < 1000) {
    const a = v.indexOf('<', i);
    if (a < 0) break;
    const b = v.indexOf('>', a + 1);
    if (b < 0) break;
    const id = decode8(stripSpace(v.slice(a + 1, b)));
    if (id) out.push(id);
    i = b + 1;
  }
  if (out.length === 0 && v.indexOf('<') < 0) {       // ids written without angle brackets
    for (const tok of v.trim().split(/\s+/)) {
      if (tok && out.length < 1000) out.push(decode8(tok));
    }
  }
  return out;
}

// ───────────────────────────── parseMessage / summarize ──────────────────────

function parseInternal(raw: string, lite: boolean): ParsedMessage {
  const ctx: Ctx = { raw, nodes: 0, lite };
  const hb = parseHeaderBlock(raw, 0, raw.length, true);
  const list = hb.list;
  const sink: Sink = { calendar: [], attachments: [], inline: [] };
  const root = buildNode(ctx, list, hb.body, raw.length, 0);
  const body = walk(ctx, root, false, true, sink);
  const dateHeader = headerGet(list, 'date');
  const ids = parseIds(headerGet(list, 'message-id'));
  const irt = parseIds(headerGet(list, 'in-reply-to'));
  return {
    headers: list.map(h => [h[0], decode8(h[1])] as [string, string]),
    from: parseAddressList(headerAll(list, 'from')),
    to: parseAddressList(headerAll(list, 'to')),
    cc: parseAddressList(headerAll(list, 'cc')),
    bcc: parseAddressList(headerAll(list, 'bcc')),
    replyTo: parseAddressList(headerAll(list, 'reply-to')),
    subject: tidy(decodeWords(headerGet(list, 'subject'))),
    date: dateHeader ? parseDate(dateHeader) : null,
    messageId: ids.length ? ids[0] : '',
    inReplyTo: irt.length ? irt[0] : '',
    references: parseIds(headerGet(list, 'references')),
    text: body.t ?? '',
    html: body.h ?? '',
    calendar: sink.calendar,
    attachments: sink.attachments,
    inline: sink.inline,
  };
}

const EMPTY_MESSAGE = (): ParsedMessage => ({
  headers: [], from: [], to: [], cc: [], bcc: [], replyTo: [], subject: '', date: null,
  messageId: '', inReplyTo: '', references: [], text: '', html: '', calendar: [], attachments: [], inline: [],
});

export function parseMessage(raw: string): ParsedMessage {
  try {
    return parseInternal(typeof raw === 'string' ? raw : '', false);
  } catch {
    return EMPTY_MESSAGE();      // the contract is "never throws"; nothing known reaches here
  }
}

const ENTITIES = new Map<string, string>([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' '],
  ['ndash', '–'], ['mdash', '—'], ['hellip', '…'], ['copy', '©'],
  ['lsquo', '‘'], ['rsquo', '’'], ['ldquo', '“'], ['rdquo', '”'],
]);
const RAW_TEXT = new Set(['script', 'style', 'title', 'head', 'textarea', 'noscript', 'template']);

// Plain text out of HTML for a snippet: a character state machine, no regex
// over markup and no DOM. The result is TEXT (it may contain '<' from "&lt;");
// show it with textContent, never as markup.
function htmlToText(html: string, want: number): string {
  const n = Math.min(html.length, 262144);
  const h = html.length > n ? html.slice(0, n) : html;
  const low = h.toLowerCase();
  let out = '';
  let space = true;
  const put = (s: string) => {
    for (let k = 0; k < s.length; k++) {
      const c = s.charCodeAt(k);
      if (c <= 32 || c === 0xa0) { if (!space) { out += ' '; space = true; } }
      else { out += s[k]; space = false; }
    }
  };
  let i = 0;
  while (i < n && out.length < want) {
    const c = h.charCodeAt(i);
    if (c === 60) {
      if (h.startsWith('<!--', i)) {
        const e = h.indexOf('-->', i + 4);
        i = e < 0 ? n : e + 3;
        continue;
      }
      let k = i + 1;
      const closing = h.charCodeAt(k) === 47;
      if (closing) k++;
      const ns = k;
      while (k < n && k - ns < 16) {
        const d = low.charCodeAt(k);
        if (!((d >= 97 && d <= 122) || (d >= 48 && d <= 57 && k > ns))) break;
        k++;
      }
      const first = h.charCodeAt(i + 1);
      if (k === ns && first !== 33 && first !== 63) { put('<'); i++; continue; }   // a bare "<"
      const name = low.slice(ns, k);
      let quote = 0;
      while (k < n) {                                 // to the end of the tag, quotes respected
        const d = h.charCodeAt(k);
        if (quote) { if (d === quote) quote = 0; }
        else if (d === 34 || d === 39) quote = d;
        else if (d === 62) break;
        k++;
      }
      i = k + 1;
      if (!closing && RAW_TEXT.has(name)) {
        const e = low.indexOf('</' + name, i);
        i = e < 0 ? n : e;
      }
      put(' ');
      continue;
    }
    if (c === 38) {
      const semi = h.indexOf(';', i + 1);
      if (semi > i + 1 && semi - i <= 10) {
        const ent = h.slice(i + 1, semi);
        let rep: string | undefined;
        if (ent.charCodeAt(0) === 35) {
          const hex = (ent.charCodeAt(1) | 0x20) === 120;
          let cp = 0;
          let good = ent.length > (hex ? 2 : 1);
          for (let k = hex ? 2 : 1; k < ent.length && good; k++) {
            const d = hex ? hexVal(ent.charCodeAt(k)) : digitsOf(ent[k]);
            if (d < 0) good = false; else cp = cp * (hex ? 16 : 10) + d;
          }
          if (good && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) rep = String.fromCodePoint(cp);
        } else {
          rep = ENTITIES.get(ent);
        }
        if (rep !== undefined) { put(rep); i = semi + 1; continue; }
      }
      put('&'); i++;
      continue;
    }
    let e = i + 1;
    while (e < n && e - i < 512 && h.charCodeAt(e) !== 60 && h.charCodeAt(e) !== 38) e++;
    put(h.slice(i, e));
    i = e;
  }
  return out;
}

function clip(s: string, max: number): string {
  const t = tidy(s);
  if (t.length <= max) return t;
  let e = max;
  const c = t.charCodeAt(e - 1);
  if (c >= 0xd800 && c <= 0xdbff) e--;                // never half of a surrogate pair
  return t.slice(0, e).trim();
}

export function summarize(raw: string): Summary {
  let p: ParsedMessage;
  try { p = parseInternal(typeof raw === 'string' ? raw : '', true); } catch { p = EMPTY_MESSAGE(); }
  const refs: string[] = [];
  const seen = new Set<string>();
  for (const id of p.inReplyTo ? [...p.references, p.inReplyTo] : p.references) {
    if (id && !seen.has(id)) { seen.add(id); refs.push(id); }
  }
  const snippet = p.text.trim()
    ? clip(p.text.length > 4096 ? p.text.slice(0, 4096) : p.text, SNIPPET)
    : clip(htmlToText(p.html, SNIPPET * 2), SNIPPET);
  return {
    from: p.from.length ? p.from[0].addr : '',
    fromName: p.from.length ? p.from[0].name : '',
    to: p.to.map(a => a.addr),
    subject: p.subject,
    date: p.date ?? 0,
    snippet,
    msgid: p.messageId,
    refs,
    att: p.attachments.length,
    cal: p.calendar.length > 0,
  };
}

/** The people a message names, read from its header block alone: no body is
 *  walked, so an index over every stored message stays cheap. Never throws. */
export function headerPeople(raw: string): { from: Address[]; to: Address[]; cc: Address[]; bcc: Address[] } {
  try {
    const s = typeof raw === 'string' ? raw : '';
    const list = parseHeaderBlock(s, 0, s.length, true).list;
    return {
      from: parseAddressList(headerAll(list, 'from')),
      to: parseAddressList(headerAll(list, 'to')),
      cc: parseAddressList(headerAll(list, 'cc')),
      bcc: parseAddressList(headerAll(list, 'bcc')),
    };
  } catch {
    return { from: [], to: [], cc: [], bcc: [] };
  }
}

// ───────────────────────────── import caps ───────────────────────────────────

/**
 * What an import takes in one message, at most. The parser above survives
 * anything (it degrades, never throws, never goes quadratic), but a message
 * past these is not mail anyone wrote: it is left out of an import, counted,
 * and said, rather than stored for every later open to pay for. Stored
 * sources are never cut short, so it is skipped whole, never truncated.
 */
export interface ImportCaps { message: number; headers: number; headerLine: number; headerBytes: number; depth: number; parts: number }

export const IMPORT_CAPS: Readonly<ImportCaps> = {
  /** a source, in bytes */
  message: 50 * 2 ** 20,
  /** header fields in the message's own header block */
  headers: 1000,
  /** one header field, unfolded, in bytes */
  headerLine: 2 ** 20,
  /** the whole header block, in bytes */
  headerBytes: 2 * 2 ** 20,
  /** multipart nesting (the top is depth 0) */
  depth: 20,
  /** MIME entities, the top one included */
  parts: 1000,
};

export type ScreenReason = '' | 'size' | 'headers' | 'header-line' | 'header-bytes' | 'depth' | 'parts';

/**
 * Whether an import takes `raw`: '' when it does, else the first cap it is
 * over. Linear in the source: one pass over the header block, then the MIME
 * tree's boundaries without decoding any part.
 */
export function screenMessage(raw: string, caps: Readonly<ImportCaps> = IMPORT_CAPS): ScreenReason {
  if (typeof raw !== 'string' || raw.length > caps.message) return 'size';
  // the header block, as parseHeaderBlock reads it
  let pos = 0;
  const n = raw.length;
  for (;;) {
    if (pos < n && raw.charCodeAt(pos) === 10) pos++;
    else if (pos + 1 < n && raw.charCodeAt(pos) === 13 && raw.charCodeAt(pos + 1) === 10) pos += 2;
    else break;
  }
  if (raw.startsWith('From ', pos)) { const e = raw.indexOf('\n', pos); pos = e < 0 ? n : e + 1; }
  const first = pos;
  let fields = 0, field = 0;
  while (pos < n) {
    let eol = raw.indexOf('\n', pos);
    if (eol < 0) eol = n;
    let le = eol;
    if (le > pos && raw.charCodeAt(le - 1) === 13) le--;
    if (le === pos) break;
    const c = raw.charCodeAt(pos);
    if (c === 32 || c === 9) {
      if (!fields) break;
      field += le - pos;
    } else {
      const colon = raw.indexOf(':', pos);
      if (colon < 0 || colon >= le || !validName(raw, pos, colon)) break;
      if (++fields > caps.headers) return 'headers';
      field = le - pos;
    }
    if (field > caps.headerLine) return 'header-line';
    if (eol + 1 - first > caps.headerBytes) return 'header-bytes';
    pos = eol + 1;
  }
  try {
    const ctx: Ctx = { raw, nodes: 0, lite: true, deep: 0 };
    const hb = parseHeaderBlock(raw, 0, n, true);
    buildNode(ctx, hb.list, hb.body, n, 0);
    if ((ctx.deep ?? 0) > caps.depth) return 'depth';
    if (ctx.nodes > caps.parts) return 'parts';
  } catch {
    return 'parts';
  }
  return '';
}

// ───────────────────────────── mbox ──────────────────────────────────────────

export function looksLikeMbox(raw: string): boolean {
  let i = 0;
  while (i < raw.length && (raw.charCodeAt(i) === 10 || raw.charCodeAt(i) === 13)) i++;
  if (!raw.startsWith('From ', i)) return false;
  const e = raw.indexOf('\n', i);
  if (e < 0) return false;
  // The line after a From_ line is the message's first header (or another
  // quoted From_); a prose paragraph that happens to open with "From " is not.
  let le = raw.indexOf('\n', e + 1);
  if (le < 0) le = raw.length;
  if (le - e > 2000) le = e + 2000;
  const colon = raw.indexOf(':', e + 1);
  return colon > e + 1 && colon < le && validName(raw, e + 1, colon);
}

// mboxrd / mboxo. A message starts at a line beginning "From " that is the
// first line of the file or follows an empty line; that line is dropped, as is
// the empty line that terminated the message before it. In the body one level
// of '>' comes off every ">From " / ">>From " line.
export function splitMbox(raw: string): string[] {
  const out: string[] = [];
  const n = raw.length;
  let segs: string[] = [];
  let seg = 0;                    // start of the pending un-copied run
  let prevBlank = true;
  let blankStart = -1;            // where the empty line before `pos` began
  let found = false;
  let any = false;                // the current message has content
  let pos = 0;
  const close = (endAt: number) => {
    if (endAt > seg) segs.push(raw.slice(seg, endAt));
    const msg = segs.length === 1 ? segs[0] : segs.join('');
    if (any && msg.length) out.push(msg);
    segs = []; any = false;
  };
  while (pos < n) {
    let eol = raw.indexOf('\n', pos);
    const next = eol < 0 ? n : eol + 1;
    if (eol < 0) eol = n;
    let le = eol;
    if (le > pos && raw.charCodeAt(le - 1) === 13) le--;
    const c = raw.charCodeAt(pos);
    if (c === 70 && prevBlank && raw.startsWith('From ', pos)) {
      close(blankStart >= seg ? blankStart : pos);
      found = true;
      seg = next;
      prevBlank = false; blankStart = -1;
      pos = next;
      continue;
    }
    if (c === 62) {
      let k = pos + 1;
      while (k < le && raw.charCodeAt(k) === 62) k++;
      if (raw.startsWith('From ', k)) {
        if (pos > seg) segs.push(raw.slice(seg, pos));
        seg = pos + 1;
      }
    }
    if (le === pos) { prevBlank = true; blankStart = pos; }
    else { prevBlank = false; blankStart = -1; any = true; }
    pos = next;
  }
  if (!found) return isBlank(raw) ? [] : [raw];
  close(blankStart >= seg ? blankStart : n);
  return out;
}

// ───────────────────────────── buildMessage ──────────────────────────────────

const HEX = '0123456789ABCDEF';

function base64Lines(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 57) {
    lines.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + 57) as unknown as number[])));
  }
  return lines.join(CRLF);
}

function encodeQP(bytes: Uint8Array): string {
  const out: string[] = [];
  const n = bytes.length;
  let line = '';
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 13 && bytes[i + 1] === 10) { out.push(line); line = ''; i++; continue; }
    let tok: string;
    if (b === 32 || b === 9) {
      const atEol = i + 1 >= n || (bytes[i + 1] === 13 && bytes[i + 2] === 10);
      tok = atEol ? '=' + HEX[b >> 4] + HEX[b & 15] : String.fromCharCode(b);
    } else if (b >= 33 && b <= 126 && b !== 61) {
      tok = String.fromCharCode(b);
      // A line opening "From " is rewritten by mbox stores; one opening "." by SMTP.
      const from = b === 70 && bytes[i + 1] === 114 && bytes[i + 2] === 111 && bytes[i + 3] === 109 && bytes[i + 4] === 32;
      if (line === '' && (from || b === 46)) tok = '=' + HEX[b >> 4] + HEX[b & 15];
    } else {
      tok = '=' + HEX[b >> 4] + HEX[b & 15];
    }
    if (line.length + tok.length > 75) { out.push(line + '='); line = ''; }
    line += tok;
  }
  out.push(line);
  return out.join(CRLF);
}

function isAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

// Header text can never carry a line break: that is how a subject becomes a Bcc.
function oneLine(s: string): string {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/ +/g, ' ').trim();
}

function encodeWords(s: string): string {
  const words: string[] = [];
  let chunk = '';
  let size = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    const len = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (size + len > 39) { words.push(chunk); chunk = ''; size = 0; }
    chunk += ch; size += len;
  }
  if (chunk) words.push(chunk);
  return words.map(w => '=?UTF-8?B?' + btoa(toBinary(w)) + '?=').join(' ');
}

function unstructured(s: string): string {
  const t = oneLine(s);
  return isAscii(t) && t.indexOf('=?') < 0 ? t : encodeWords(t);
}

function cleanAddr(s: string): string {
  let out = '';
  for (const ch of String(s ?? '')) {
    const c = ch.charCodeAt(0);
    if (c <= 32 || c === 127 || '<>,;:()"\\'.indexOf(ch) >= 0) continue;
    out += ch;
  }
  return out;
}

function formatAddress(a: Address): string {
  const addr = toBinary(cleanAddr(a.addr));
  const name = oneLine(a.name);
  if (!name) return addr;
  let shown: string;
  if (!isAscii(name) || name.indexOf('=?') >= 0) shown = encodeWords(name);
  else if (/^[A-Za-z0-9 !#$%&'*+\-/=?^_`{|}~]+$/.test(name)) shown = name;
  else shown = '"' + name.replace(/[\\"]/g, '\\$&') + '"';
  return shown + ' <' + addr + '>';
}

// Fold at spaces so no line passes 78 columns where a space allows it.
function fold(name: string, value: string): string {
  let rest = name + ': ' + value;
  let min = name.length + 2;      // never fold between the name and its first word
  let out = '';
  while (rest.length > 78) {
    let at = rest.lastIndexOf(' ', 78);
    if (at < min) at = rest.indexOf(' ', 78);
    if (at < min) break;
    out += rest.slice(0, at) + CRLF;
    rest = rest.slice(at);
    min = 1;
  }
  return out + rest;
}

function pctEncode(s: string): string {
  const b = ENCODER.encode(s);
  let out = '';
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    const plain = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
      c === 45 || c === 46 || c === 95 || c === 126;
    out += plain ? String.fromCharCode(c) : '%' + HEX[c >> 4] + HEX[c & 15];
  }
  return out;
}

// One parameter, as RFC 2231 when the value is long or not plain ASCII.
function param(name: string, value: string): string[] {
  if (isAscii(value) && value.length <= 60 && value.indexOf('=?') < 0) {
    return [name + '="' + value.replace(/[\\"]/g, '\\$&') + '"'];
  }
  const pct = pctEncode(value);
  if (pct.length <= 52) return [name + "*=UTF-8''" + pct];
  const out: string[] = [];
  let i = 0;
  while (i < pct.length) {
    let e = Math.min(pct.length, i + 52);
    if (e < pct.length) {                             // never cut a %XX triplet
      if (pct.charCodeAt(e - 1) === 37) e -= 1;
      else if (pct.charCodeAt(e - 2) === 37) e -= 2;
    }
    out.push(name + '*' + out.length + '*=' + (out.length === 0 ? "UTF-8''" : '') + pct.slice(i, e));
    i = e;
  }
  return out;
}

interface Built { head: string[]; body: string }

function textPart(contentType: string, text: string): Built {
  const canon = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n/g, CRLF);
  const bytes = ENCODER.encode(canon);
  let odd = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b > 126 || (b < 32 && b !== 13 && b !== 10 && b !== 9)) odd++;
  }
  const b64 = odd * 4 > bytes.length;                 // mostly non-ASCII: base64 is the smaller, safer form
  return {
    head: [fold('Content-Type', contentType), 'Content-Transfer-Encoding: ' + (b64 ? 'base64' : 'quoted-printable')],
    body: b64 ? base64Lines(bytes) : encodeQP(bytes),
  };
}

function randomHex(n: number): string {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  let out = '';
  for (let i = 0; i < n; i++) out += HEX[b[i] >> 4] + HEX[b[i] & 15];
  return out.toLowerCase();
}

function multipart(subtype: string, parts: Built[]): Built {
  const boundary = '=_bento_' + randomHex(12);        // "=_" occurs in neither base64 nor our quoted-printable
  let body = '';
  for (const p of parts) body += '--' + boundary + CRLF + p.head.join(CRLF) + CRLF + CRLF + p.body + CRLF;
  return {
    head: [fold('Content-Type', 'multipart/' + subtype + '; boundary="' + boundary + '"')],
    body: body + '--' + boundary + '--',
  };
}

function cleanId(s: string): string {
  let out = '';
  for (const ch of String(s ?? '')) {
    const c = ch.charCodeAt(0);
    if (c <= 32 || c === 127 || c > 126 || ch === '<' || ch === '>') continue;
    out += ch;
  }
  return out;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (v: number) => (v < 10 ? '0' : '') + v;

function formatDate(ms: number): string {
  let d = new Date(ms);
  if (!Number.isFinite(d.getTime())) d = new Date();
  return DAYS[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MONTH_NAMES[d.getUTCMonth()] + ' ' +
    String(d.getUTCFullYear()).padStart(4, '0') + ' ' +
    two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) + ':' + two(d.getUTCSeconds()) + ' +0000';
}

const TOKEN = /^[A-Za-z0-9!#$&^_.+-]+$/;

export function buildMessage(m: Outgoing): string {
  const head: string[] = [];
  head.push('Date: ' + formatDate(m.date ?? Date.now()));
  head.push(fold('From', formatAddress(m.from)));
  const to = (m.to ?? []).map(formatAddress).filter(s => s);
  if (to.length) head.push(fold('To', to.join(', ')));
  const cc = (m.cc ?? []).map(formatAddress).filter(s => s);
  if (cc.length) head.push(fold('Cc', cc.join(', ')));
  head.push(fold('Subject', unstructured(m.subject)));
  let id = cleanId(m.messageId ?? '');
  if (!id) {
    const from = cleanAddr(m.from.addr);
    const at = from.lastIndexOf('@');
    let domain = '';
    for (const ch of at >= 0 ? from.slice(at + 1) : '') if (/[A-Za-z0-9.-]/.test(ch)) domain += ch;
    id = randomHex(16) + '@' + (domain || 'localhost');
  }
  head.push(fold('Message-ID', '<' + id + '>'));
  const irt = cleanId(m.inReplyTo ?? '');
  if (irt) head.push(fold('In-Reply-To', '<' + irt + '>'));
  const refs = (m.references ?? []).map(cleanId).filter(s => s);
  if (refs.length) head.push(fold('References', refs.map(r => '<' + r + '>').join(' ')));
  head.push('MIME-Version: 1.0');

  let root = textPart('text/plain; charset=utf-8', m.text);
  const html = typeof m.html === 'string' && m.html ? textPart('text/html; charset=utf-8', m.html) : null;
  if (html && !m.calendar) root = multipart('alternative', [root, html]);
  if (m.calendar) {
    let method = '';
    for (const ch of String(m.calendar.method ?? '').toUpperCase()) if (/[A-Z0-9-]/.test(ch)) method += ch;
    const type = 'text/calendar; ' + (method ? 'method=' + method + '; ' : '') + 'charset=utf-8';
    root = multipart('alternative', html ? [root, html, textPart(type, m.calendar.text)] : [root, textPart(type, m.calendar.text)]);
  }
  if (m.attachments && m.attachments.length) {
    const parts: Built[] = [root];
    for (const a of m.attachments) {
      let type = String(a.type ?? '').trim().toLowerCase();
      const slash = type.indexOf('/');
      if (slash <= 0 || !TOKEN.test(type.slice(0, slash)) || !TOKEN.test(type.slice(slash + 1)) || type.startsWith('multipart/')) {
        type = 'application/octet-stream';
      }
      const filename = cleanFilename(String(a.filename ?? ''));
      const h: string[] = [];
      if (filename) {
        const legacy = isAscii(filename) && filename.indexOf('=?') < 0
          ? '"' + filename.replace(/[\\"]/g, '\\$&') + '"'
          : '"' + encodeWords(filename) + '"';      // for readers that predate RFC 2231
        h.push(fold('Content-Type', type + '; name=' + legacy));
        h.push(fold('Content-Disposition', 'attachment; ' + param('filename', filename).join('; ')));
      } else {
        h.push('Content-Type: ' + type);
        h.push('Content-Disposition: attachment');
      }
      h.push('Content-Transfer-Encoding: base64');
      parts.push({ head: h, body: base64Lines(a.bytes ?? EMPTY) });
    }
    root = multipart('mixed', parts);
  }
  return head.join(CRLF) + CRLF + root.head.join(CRLF) + CRLF + CRLF + root.body + CRLF;
}

// ───────────────────────────── for search ────────────────────────────────────

/** The header facts search reads that a stored summary does not keep: Cc, Bcc
 *  and List-Id. The top header block only, never the body. Never throws. */
export function searchHeads(raw: string): { cc: Address[]; bcc: Address[]; listId: string } {
  try {
    const s = typeof raw === 'string' ? raw : '';
    const list = parseHeaderBlock(s, 0, s.length, true).list;
    return {
      cc: parseAddressList(headerAll(list, 'cc')),
      bcc: parseAddressList(headerAll(list, 'bcc')),
      listId: tidy(decodeWords(decode8(headerGet(list, 'list-id')))),
    };
  } catch {
    return { cc: [], bcc: [], listId: '' };
  }
}

/** The file names of a message's attachments (what `att` in a summary
 *  counts), from the MIME tree in the summary mode that leaves their bytes
 *  undecoded. */
export function attachmentNames(raw: string): string[] {
  try {
    const p = parseInternal(typeof raw === 'string' ? raw : '', true);
    const out: string[] = [];
    for (const part of p.attachments) if (part.filename) out.push(part.filename);
    return out;
  } catch {
    return [];
  }
}
