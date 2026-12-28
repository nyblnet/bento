#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail attachment classification rig.  node scripts/test-mail-attsniff.ts
//
// mail/src/attsniff.ts decides what an attachment may be previewed as, from
// its BYTES, because its Content-Type and file name are whatever a stranger
// wrote. These rows hold it to:
//
//   1. raster images are recognised by their magic bytes (PNG, JPEG, GIF,
//      WebP, AVIF, BMP), and the type a preview is made with is the sniffed
//      one, not the declared one;
//   2. bytes that CLAIM to be an image (by type or by name) but are HTML, SVG
//      or anything else are refused; a PDF must start with %PDF-;
//   3. HTML is never previewed whatever it claims to be; SVG is text, never a
//      picture;
//   4. a header that claims a huge picture, or a huge file, is decoded only on
//      request; dimensions are read from the header, and one that
//      a decoder would not agree with, or that cannot be read, is not small;
//   5. text, CSV, JSON and code are text, binary is not; CSV is parsed with
//      quotes, delimiter detection and caps;
//   6. a file name's direction overrides are removed, and a long name is cut
//      in the middle with the real extension kept.

import { classify, sniffImage, imageSize, parseCsv, decodeText, plainName, shownName, splitName, looksLikeMarkup, CSV_ROWS, CSV_COLS, CSV_CELL, TEXT_SHOWN } from '../mail/src/attsniff.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (...parts: Array<number[] | string>) => {
  const out: number[] = [];
  for (const p of parts) out.push(...(typeof p === 'string' ? Array.from(p, (c) => c.charCodeAt(0)) : p));
  return new Uint8Array(out);
};
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >>> 8) & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

const PNG = (w: number, h: number) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), 'IHDR', be32(w), be32(h), [8, 6, 0, 0, 0], [0, 0, 0, 0]);
const GIF = bytes('GIF89a', le16(320), le16(200), [0, 0, 0]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], [0, 16], 'JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0], [0xff, 0xc0, 0, 17, 8], [0x01, 0xe0], [0x02, 0x80], [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const WEBP = bytes('RIFF', le32(30), 'WEBP', 'VP8X', le32(10), [0, 0, 0, 0], [99, 0, 0], [49, 0, 0]);
const BMP = bytes('BM', le32(70), [0, 0, 0, 0], le32(54), le32(40), le32(16), le32(-9), [1, 0, 24, 0]);
const AVIF = bytes(be32(28), 'ftyp', 'avif', be32(0), 'mif1', 'miaf', be32(20), 'ispe', be32(0), be32(64), be32(48));
const HTML = enc('\n  <!doctype html><html><script>alert(1)</script></html>');
const SVG = enc('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><image href="https://x.example/p.png"/></svg>');

console.log('\n1. raster images by their bytes');
ok(sniffImage(PNG(1, 1)) === 'image/png', 'PNG');
ok(sniffImage(JPEG) === 'image/jpeg', 'JPEG');
ok(sniffImage(GIF) === 'image/gif', 'GIF');
ok(sniffImage(WEBP) === 'image/webp', 'WebP');
ok(sniffImage(BMP) === 'image/bmp', 'BMP');
ok(sniffImage(AVIF) === 'image/avif', 'AVIF');
ok(sniffImage(enc('BM and some text')) === '', 'two letters "BM" alone are not a BMP');
ok(sniffImage(HTML) === '' && sniffImage(SVG) === '', 'HTML and SVG are not raster images');
{
  const v = classify('image/jpeg', 'photo.jpg', PNG(10, 20));
  ok(v.kind === 'image' && v.mime === 'image/png', `a PNG sent as image/jpeg is shown as the PNG it is (${v.kind} ${v.mime})`);
  const o = classify('application/octet-stream', 'scan', GIF);
  ok(o.kind === 'image' && o.mime === 'image/gif', 'an image sent as octet-stream with no name is recognised by its bytes');
}

console.log('\n2. claims the bytes do not back');
{
  const v = classify('image/png', 'cat.png', HTML);
  ok(v.kind === 'none' && v.why === 'html', `HTML labelled image/png is refused as markup (${v.kind} ${v.why})`);
  const n = classify('application/octet-stream', 'cat.png', HTML);
  ok(n.kind === 'none', 'HTML named cat.png is refused');
  const s = classify('image/png', 'cat.png', SVG);
  ok(s.kind === 'none' && s.why === 'html', 'SVG labelled image/png is refused');
  const z = classify('image/gif', 'x.gif', enc('MZ\x90\x00 an executable'));
  ok(z.kind === 'none' && z.why === 'mismatch', 'an executable labelled image/gif is refused as a mismatch');
  const heic = classify('image/heic', 'IMG_0001.HEIC', bytes(be32(24), 'ftyp', 'heic', be32(0), 'mif1', 'heic'));
  ok(heic.kind === 'none' && heic.why === 'unknown', `a real HEIC photo has no preview, and is not called a liar (${heic.kind} ${heic.why})`);
  const p = classify('application/pdf', 'invoice.pdf', HTML);
  ok(p.kind === 'none', 'HTML labelled application/pdf is refused');
  const q = classify('application/pdf', 'invoice.pdf', enc('%PDF-1.7\n%%EOF'));
  ok(q.kind === 'pdf' && q.mime === 'application/pdf', 'a real PDF is a PDF');
  const t = classify('text/plain', 'notes.txt', HTML);
  ok(t.kind === 'text', 'HTML labelled text/plain is text: it is shown as characters, never rendered');
  ok(looksLikeMarkup(enc('\ufeff  <html>')) && !looksLikeMarkup(enc('a < b')), 'markup sniffing skips a BOM and whitespace, and needs a tag');
}

console.log('\n3. HTML never, SVG as text');
for (const [type, name] of [['text/html', 'page.html'], ['application/octet-stream', 'page.HTM'], ['text/plain', 'x.xhtml'], ['application/xhtml+xml', 'x'], ['image/png', 'evil.png.html']]) {
  const v = classify(type, name, type === 'image/png' ? PNG(1, 1) : HTML);
  ok(v.kind === 'none' && v.why === 'html', `${type} ${name}: no preview (${v.kind} ${v.why})`);
}
ok(classify('image/svg+xml', 'logo.svg', SVG).kind === 'text', 'image/svg+xml is shown as source text');
ok(classify('application/octet-stream', 'logo.svg', SVG).kind === 'text', 'a .svg is shown as source text');

console.log('\n4. size, from the header');
{
  const [w, h] = imageSize(PNG(640, 480), 'image/png');
  ok(w === 640 && h === 480, `PNG header size (${w}x${h})`);
  ok(String(imageSize(GIF, 'image/gif')) === '320,200', `GIF header size (${imageSize(GIF, 'image/gif')})`);
  ok(String(imageSize(JPEG, 'image/jpeg')) === '640,480', `JPEG SOF0 size (${imageSize(JPEG, 'image/jpeg')})`);
  ok(String(imageSize(WEBP, 'image/webp')) === '100,50', `WebP VP8X size (${imageSize(WEBP, 'image/webp')})`);
  ok(String(imageSize(BMP, 'image/bmp')) === '16,9', `BMP size, top-down height made positive (${imageSize(BMP, 'image/bmp')})`);
  ok(String(imageSize(AVIF, 'image/avif')) === '64,48', `AVIF ispe size (${imageSize(AVIF, 'image/avif')})`);
  ok(!classify('image/png', 'a.png', PNG(640, 480)).big, 'an ordinary picture is decoded at once');
  ok(classify('image/png', 'bomb.png', PNG(30000, 30000)).big, 'a small file claiming 30,000 x 30,000 pixels waits to be asked');
  const huge = new Uint8Array(50_000_000);
  huge.set(PNG(100, 100));
  ok(classify('image/png', 'big.png', huge).big, 'a 50 MB image waits to be asked');
  // A size a decoder would not agree with must never read as a small one.
  const fakeSof = [0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0];
  const comment = [0x20, 0x20, 0x20, 0x20, ...fakeSof, 0x20, 0x20, 0x20, 0x20];
  const hidden = bytes([0xff, 0xd8, 0xff, 0x00, 0x00, 10, 0xff, 0xfe, 0, comment.length + 2], comment, [0xff, 0xc0, 0, 17, 8], [0x75, 0x30], [0x75, 0x30], [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  ok(String(imageSize(hidden, 'image/jpeg')) === '30000,30000', `a JPEG size hidden in a comment, reached through a stuffed FF 00, is not believed (${imageSize(hidden, 'image/jpeg')})`);
  const frame = bytes('GIF89a', le16(1), le16(1), [0x80, 0, 0], [0, 0, 0, 255, 255, 255], [0x21, 0xfe, 2, 0x2c, 0x2c, 0], [0x2c], le16(0), le16(0), le16(60000), le16(60000), [0, 2]);
  ok(classify('image/gif', 'a.gif', frame).big, `a GIF whose first frame is larger than its screen is as large as the frame (${imageSize(frame, 'image/gif')})`);
  const decoy = bytes(be32(28), 'ftyp', 'avif', be32(0), 'mif1', 'miaf', be32(20), 'ispe', be32(0), be32(1), be32(1), 'x'.repeat(5000), be32(20), 'ispe', be32(0), be32(30000), be32(30000));
  ok(classify('image/avif', 'a.avif', decoy).big, `a small AVIF size planted before the real one is not believed (${imageSize(decoy, 'image/avif')})`);
  const seq = bytes(be32(24), 'ftyp', 'avis', be32(0), 'avif', 'msf1', be32(20), 'ispe', be32(0), be32(1), be32(1));
  ok(classify('image/avif', 'a.avif', seq).big, 'an AVIF sequence, sized by its track, waits to be asked');
  ok(classify('image/jpeg', 'a.jpg', bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0, 0, 0, 0])).big, 'a picture whose size cannot be read waits to be asked');
  ok(!classify('image/jpeg', 'a.jpg', JPEG).big && !classify('image/gif', 'a.gif', GIF).big && !classify('image/webp', 'a.webp', WEBP).big && !classify('image/bmp', 'a.bmp', BMP).big && !classify('image/avif', 'a.avif', AVIF).big,
    'control: an ordinary picture of each other format is decoded at once');
  ok(String(imageSize(PNG(1, 1).subarray(0, 18), 'image/png')) === '0,0', 'a truncated header gives no size, not garbage');
}

console.log('\n5. text and tables');
ok(classify('text/plain', 'a.txt', enc('hello')).kind === 'text', 'text/plain is text');
ok(classify('application/json', 'a', enc('{"a":1}')).kind === 'text', 'JSON is text');
ok(classify('application/octet-stream', 'main.py', enc('print(1)')).kind === 'text', 'source code by its extension is text');
ok(classify('text/csv', 'a.csv', enc('a,b')).kind === 'table' && classify('application/octet-stream', 'a.tsv', enc('a\tb')).kind === 'table', 'CSV and TSV are tables');
ok(classify('text/plain', 'a.txt', new Uint8Array([104, 0, 105, 0])).kind === 'none', 'text with NUL bytes is binary: no preview');
ok(classify('application/zip', 'a.zip', bytes('PK', [3, 4])).kind === 'none', 'an archive has no preview');
{
  const { rows } = parseCsv('name,note\r\n"Ruiz, Ana","said ""hi""\nthen left"\nBen,\n');
  ok(JSON.stringify(rows) === JSON.stringify([['name', 'note'], ['Ruiz, Ana', 'said "hi"\nthen left'], ['Ben', '']]), `CSV quoting, commas and newlines in cells (${JSON.stringify(rows)})`);
  ok(JSON.stringify(parseCsv('a;b;c\n1;2;3').rows) === JSON.stringify([['a', 'b', 'c'], ['1', '2', '3']]), 'a semicolon delimiter is detected');
  const many = parseCsv(Array.from({ length: CSV_ROWS + 50 }, (_, i) => `${i},x`).join('\n'));
  ok(many.rows.length === CSV_ROWS && many.cut, `rows are capped at ${CSV_ROWS} and the cut is reported`);
  const wide = parseCsv(Array.from({ length: CSV_COLS + 10 }, (_, i) => i).join(','));
  ok(wide.rows[0].length === CSV_COLS && wide.cut, `columns are capped at ${CSV_COLS}`);
  const lone = parseCsv(`a,b\n${'x'.repeat(CSV_CELL + 10)},2`);
  ok(lone.cut && lone.rows[1][0].length === CSV_CELL + 1, 'a cell that was shortened is reported as cut');
  ok(!parseCsv('a,b\n1,2').cut, 'control: a small table is not');
  const long = decodeText(enc('x'.repeat(TEXT_SHOWN + 10)));
  ok(long.text.length === TEXT_SHOWN && long.cut, 'text is capped and the cut is reported');
  ok(decodeText(new Uint8Array([0xe9]), 'iso-8859-1').text === 'é' && decodeText(new Uint8Array([0x41]), 'no-such-charset').text === 'A', 'a declared charset is used, a bogus one falls back to UTF-8');
}

console.log('\n6. file names');
ok(plainName('invoice\u202Efdp.exe') === 'invoicefdp.exe', 'a right-to-left override is removed, so the real extension reads last');
ok(plainName('a\u2066b\u2069c\u200fd\u0000e\u001bf') === 'abcdef', 'isolates, marks and control characters are removed');
{
  const s = shownName(`${'very long name '.repeat(10)}.exe`);
  ok(Array.from(s).length <= 60 && s.endsWith('.exe') && s.includes('…'), `a long name is cut in the middle and keeps its extension (${s})`);
  ok(shownName('short.txt') === 'short.txt', 'a short name is unchanged');
  ok(String(splitName('photo.jpeg')) === 'photo,.jpeg' && String(splitName('a.b')) === 'a,.b' && String(splitName('README')) === ',README' && splitName('no-dot-at-all').join('') === 'no-dot-at-all',
    'a shown name splits before its extension, and joins back to itself');
  ok(classify('application/octet-stream', 'photo\u202Egnp.html', HTML).why === 'html', 'an override cannot hide an .html extension from the check');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
