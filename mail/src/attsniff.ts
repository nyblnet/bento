// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What an attachment may be previewed as, decided from its BYTES. Pure: no
// DOM, so scripts/test-mail-attsniff.ts runs it in node.
//
// An attachment's Content-Type and file name are whatever the sender wrote.
// They only say what the sender CLAIMS; the bytes decide what is shown:
//
//   - an image is shown only when its first bytes are a raster format the
//     browser decodes without running anything (PNG, JPEG, GIF, WebP, AVIF,
//     BMP), and the blob it is shown from carries the SNIFFED type, never the
//     declared one. "image/png" over HTML bytes is refused.
//   - SVG is never drawn: it is markup that can carry script and fetch. Its
//     source is shown as text.
//   - HTML (and anything that sniffs as markup while claiming to be an image or
//     a PDF) has no preview at all. It can only be saved.
//   - text, CSV, JSON and source code are shown as TEXT (textContent) by the
//     caller, decoded here with a cap.
//   - a PDF must start with %PDF-; the app never draws it itself (see
//     attpreview.ts for why).
//
// Size is hostile too: a small file can claim 30,000 x 30,000 pixels. The
// header's dimensions are read here, and a large file or a large picture is
// only decoded when the reader asks.

export type PreviewKind = 'image' | 'text' | 'table' | 'pdf' | 'none';

export interface Verdict {
  kind: PreviewKind;
  /** for an image: the sniffed type its blob is made with; for a PDF: application/pdf */
  mime: string;
  /** why there is no preview: 'html', 'mismatch' (claims a type its bytes are not), 'binary', 'unknown' */
  why: '' | 'html' | 'mismatch' | 'binary' | 'unknown';
  /** an image too large to decode without asking */
  big: boolean;
  /** pixel size read from the image header; 0 when it could not be read */
  width: number;
  height: number;
}

/** Above this many bytes an image is decoded only on request. */
export const IMAGE_BYTES_ASK = 15_000_000;
/** Above this many pixels an image is decoded only on request. */
export const IMAGE_PIXELS_ASK = 50_000_000;
/** At most this much text is decoded and shown. */
export const TEXT_SHOWN = 200_000;
export const CSV_ROWS = 500;
export const CSV_COLS = 40;
export const CSV_CELL = 400;

const RASTER = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
/** What a sender may declare that promises one of those formats. */
const RASTER_CLAIMS = new Set([...RASTER, 'image/jpg', 'image/pjpeg', 'image/x-png', 'image/x-ms-bmp', 'image/x-bmp']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'jpe', 'gif', 'webp', 'avif', 'bmp', 'dib']);
const HTML_EXT = new Set(['html', 'htm', 'xhtml', 'xht', 'shtml', 'mht', 'mhtml', 'hta']);
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml', 'message/rfc822+html', 'multipart/related', 'application/x-mimearchive']);
const TABLE_EXT = new Set(['csv', 'tsv']);
const TEXT_EXT = new Set([
  'txt', 'text', 'log', 'md', 'markdown', 'rst', 'json', 'ndjson', 'geojson', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'scss', 'less', 'py', 'rb', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'java',
  'kt', 'swift', 'php', 'pl', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'sql', 'r', 'lua', 'diff', 'patch', 'tex', 'srt', 'vtt', 'ics', 'vcf', 'svg',
]);
const TEXT_TYPES = new Set([
  'application/json', 'application/xml', 'application/javascript', 'application/x-javascript', 'application/ecmascript',
  'application/x-sh', 'application/x-yaml', 'application/yaml', 'application/toml', 'application/sql', 'application/x-tex',
  'application/ld+json', 'application/geo+json', 'image/svg+xml',
]);

const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** A file name with every direction override and control character removed:
 *  "invoice\u202Efdp.exe" reads as what it is, invoicefdp.exe. */
export function plainName(name: string): string {
  return String(name ?? '').replace(BIDI, '').replace(CONTROL, '').trim();
}

/** A file name to SHOW: plain, and at most `max` characters, cut in the middle
 *  so the extension stays visible. */
export function shownName(name: string, max = 60): string {
  const s = plainName(name);
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  const dot = s.lastIndexOf('.');
  const ext = dot > 0 && s.length - dot <= 12 ? Array.from(s.slice(dot)) : [];
  const keep = Math.max(4, max - ext.length - 1);
  const head = chars.slice(0, Math.ceil(keep * 0.75));
  const tail = chars.slice(chars.length - ext.length - (keep - head.length), chars.length);
  return `${head.join('')}…${tail.join('')}`;
}

/** A shown name in two parts: the end is never clipped by a narrow box, so a
 *  name padded with blanks cannot push its real extension out of view. */
export function splitName(shown: string): [string, string] {
  const dot = shown.lastIndexOf('.');
  const chars = Array.from(shown);
  const n = dot > 0 && shown.length - dot <= 12 ? Array.from(shown.slice(dot)).length : 6;
  return chars.length <= n ? ['', shown] : [chars.slice(0, -n).join(''), chars.slice(-n).join('')];
}

export function extOf(name: string): string {
  const s = plainName(name).toLowerCase();
  const dot = s.lastIndexOf('.');
  return dot >= 0 ? s.slice(dot + 1) : '';
}

const at = (b: Uint8Array, i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
const ascii = (b: Uint8Array, i: number, s: string) => at(b, i, ...Array.from(s, (c) => c.charCodeAt(0)));
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const i32le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);

/** The raster type the bytes ARE, or '' when they are not one. */
export function sniffImage(b: Uint8Array): string {
  if (b.length >= 8 && at(b, 0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (b.length >= 3 && at(b, 0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (b.length >= 6 && (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a'))) return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp';
  if (b.length >= 26 && ascii(b, 0, 'BM') && [12, 40, 52, 56, 64, 108, 124].includes(i32le(b, 14))) return 'image/bmp';
  if (b.length >= 16 && ascii(b, 4, 'ftyp')) {
    const size = Math.min(u32be(b, 0), b.length, 256);
    for (let i = 8; i + 4 <= size; i += 4) {
      if (i === 12) continue;               // the minor version, not a brand
      if (ascii(b, i, 'avif') || ascii(b, i, 'avis')) return 'image/avif';
    }
  }
  return '';
}

/** True when the bytes start like markup a browser would render as a page. */
export function looksLikeMarkup(b: Uint8Array): boolean {
  let i = 0;
  if (at(b, 0, 0xef, 0xbb, 0xbf)) i = 3;
  else if (at(b, 0, 0xff, 0xfe) || at(b, 0, 0xfe, 0xff)) return true;   // UTF-16 text: never an image
  while (i < b.length && i < 1024 && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d || b[i] === 0x0c)) i++;
  if (b[i] !== 0x3c) return false;                                         // '<'
  const c = b[i + 1] ?? 0;
  return c === 0x21 || c === 0x3f || c === 0x2f || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}

export const isPdf = (b: Uint8Array): boolean => b.length >= 5 && ascii(b, 0, '%PDF-');

/** A GIF's screen, or its first frame when that is larger: a decoder may grow
 *  the picture to fit the frame. */
function gifSize(b: Uint8Array): [number, number] {
  let w = u16le(b, 6), h = u16le(b, 8);
  let i = 13 + (b[10] & 0x80 ? 3 << ((b[10] & 7) + 1) : 0);
  while (i + 9 < b.length) {
    if (b[i] === 0x2c) {
      w = Math.max(w, u16le(b, i + 1) + u16le(b, i + 5));
      h = Math.max(h, u16le(b, i + 3) + u16le(b, i + 7));
      break;
    }
    if (b[i] !== 0x21) break;
    i += 2;                                 // an extension: skip its blocks
    while (i < b.length && b[i] !== 0) i += b[i] + 1;
    i++;
  }
  return [w, h];
}

/** Width and height from an image header, without decoding; [0, 0] when unknown.
 *  It must not read LESS than a decoder would, so where a file states two
 *  sizes the larger one counts. */
export function imageSize(b: Uint8Array, type: string): [number, number] {
  try {
    if (type === 'image/png' && b.length >= 24 && ascii(b, 12, 'IHDR')) return [u32be(b, 16), u32be(b, 20)];
    if (type === 'image/gif' && b.length >= 10) return gifSize(b);
    if (type === 'image/bmp' && b.length >= 26) {
      if (i32le(b, 14) === 12) return [u16le(b, 18), u16le(b, 20)];
      return [Math.abs(i32le(b, 18)), Math.abs(i32le(b, 22))];
    }
    if (type === 'image/webp' && b.length >= 30) {
      if (ascii(b, 12, 'VP8X')) return [u24le(b, 24) + 1, u24le(b, 27) + 1];
      if (ascii(b, 12, 'VP8L') && b[20] === 0x2f) {
        const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
        return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
      }
      if (ascii(b, 12, 'VP8 ')) return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
    }
    if (type === 'image/jpeg') {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; }
        // FF 00 is a stuffed byte, not a marker, and a decoder steps over it.
        // Read as a segment it could jump to a size hidden inside a comment.
        if (m === 0x00) { i += 2; continue; }
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        const len = u16be(b, i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [u16be(b, i + 7), u16be(b, i + 5)];
        if (len < 2) break;
        i += 2 + len;
      }
    }
    if (type === 'image/avif') {
      // An image sequence takes its size from its track, not read here: unknown.
      const brands = Math.min(u32be(b, 0), b.length, 256);
      for (let i = 8; i + 4 <= brands; i += 4) if (i !== 12 && ascii(b, i, 'avis')) return [0, 0];
      // 'ispe' property boxes: 4 bytes version/flags, then width, height. There
      // may be one per item, and one can be planted: the largest counts.
      let w = 0, h = 0;
      const n = Math.min(b.length - 16, IMAGE_BYTES_ASK);
      for (let i = 0; i <= n; i++) {
        if (b[i] !== 0x69 || b[i + 1] !== 0x73 || b[i + 2] !== 0x70 || b[i + 3] !== 0x65) continue;
        const iw = u32be(b, i + 8), ih = u32be(b, i + 12);
        if (iw * ih > w * h) { w = iw; h = ih; }
      }
      return [w, h];
    }
  } catch { /* a truncated header: unknown */ }
  return [0, 0];
}

/** Bytes that read as text: no NUL and few control characters in the first 8 KB. */
export function looksLikeText(b: Uint8Array): boolean {
  const n = Math.min(b.length, 8192);
  let odd = 0;
  for (let i = 0; i < n; i++) {
    const c = b[i];
    if (c === 0) return false;
    if (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27) odd++;
  }
  return odd <= n / 100;
}

/** What `bytes`, sent as `type` under `filename`, may be previewed as. */
export function classify(type: string, filename: string, bytes: Uint8Array): Verdict {
  const declared = String(type ?? '').toLowerCase().split(';')[0].trim();
  const ext = extOf(filename);
  const v = (kind: PreviewKind, why: Verdict['why'] = '', mime = ''): Verdict => ({ kind, mime, why, big: false, width: 0, height: 0 });

  // Markup is never previewed, whatever else it claims to be.
  if (HTML_TYPES.has(declared) || HTML_EXT.has(ext)) return v('none', 'html');

  const sniffed = sniffImage(bytes);
  const claimsImage = (declared.startsWith('image/') && declared !== 'image/svg+xml') || IMAGE_EXT.has(ext);
  if (claimsImage || (sniffed && (declared === '' || declared === 'application/octet-stream'))) {
    if (!sniffed) {
      if (looksLikeMarkup(bytes)) return v('none', 'html');
      // A photo in a format not shown here (HEIC, TIFF) does not lie about itself.
      return v('none', RASTER_CLAIMS.has(declared) || IMAGE_EXT.has(ext) ? 'mismatch' : 'unknown');
    }
    const out = v('image', '', sniffed);
    const [w, h] = imageSize(bytes, sniffed);
    out.width = w; out.height = h;
    // a size that cannot be read is not a small size
    out.big = bytes.length > IMAGE_BYTES_ASK || w * h > IMAGE_PIXELS_ASK || w * h === 0;
    return out;
  }

  if (declared === 'application/pdf' || ext === 'pdf') {
    return isPdf(bytes) ? v('pdf', '', 'application/pdf') : v('none', looksLikeMarkup(bytes) ? 'html' : 'mismatch');
  }

  const tabular = TABLE_EXT.has(ext) || declared === 'text/csv' || declared === 'text/tab-separated-values';
  const textual = tabular || declared.startsWith('text/') || TEXT_TYPES.has(declared) || TEXT_EXT.has(ext);
  if (textual) {
    if (!looksLikeText(bytes)) return v('none', 'binary');
    return v(tabular ? 'table' : 'text');
  }
  return v('none', 'unknown');
}

/** Decode text, at most TEXT_SHOWN characters. `cut` is true when there was more. */
export function decodeText(bytes: Uint8Array, charset = ''): { text: string; cut: boolean } {
  // Never decode more bytes than could become the shown characters.
  const slice = bytes.length > TEXT_SHOWN * 4 ? bytes.subarray(0, TEXT_SHOWN * 4) : bytes;
  let text: string;
  try { text = new TextDecoder(charset || 'utf-8').decode(slice); }
  catch { text = new TextDecoder('utf-8').decode(slice); }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const cut = text.length > TEXT_SHOWN || slice !== bytes;
  return { text: text.length > TEXT_SHOWN ? text.slice(0, TEXT_SHOWN) : text, cut };
}

/** CSV (or TSV) into rows of cells, RFC 4180 quoting, capped in rows, columns
 *  and cell length. `cut` is true when anything was left out. */
export function parseCsv(text: string): { rows: string[][]; cut: boolean } {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const count = (ch: string) => first.split(ch).length - 1;
  const delim = [',', ';', '\t'].reduce((best, ch) => (count(ch) > count(best) ? ch : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let cut = false;
  const endCell = () => {
    const long = cell.length > CSV_CELL;
    if (row.length < CSV_COLS) row.push(long ? `${cell.slice(0, CSV_CELL)}…` : cell);
    else cut = true;
    if (long) cut = true;
    cell = '';
  };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else if (cell.length <= CSV_CELL) cell += c;
      continue;
    }
    if (c === '"' && cell === '') quoted = true;
    else if (c === delim) endCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
      if (rows.length >= CSV_ROWS) { cut ||= i + 1 < text.length; return { rows, cut }; }
    } else if (cell.length <= CSV_CELL) cell += c;
  }
  if (cell !== '' || row.length) endRow();
  return { rows, cut };
}
