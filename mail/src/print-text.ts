// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A message body as PLAIN TEXT, for printing. An HTML-only message is never
// drawn in the app's own page, so printing it means reading the words out of
// its markup as text: tags are dropped (style, script, head and comments with
// their content), block ends become line breaks, list items get a bullet, and
// character references are decoded. The result is only ever set as
// textContent, so nothing here can turn into markup.
//
// Pure: no DOM, so the rig runs it under node.

const NAMED: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", copy: '©', reg: '®', trade: '™',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•',
  middot: '·', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', deg: '°', times: '×', laquo: '«', raquo: '»',
  zwnj: '', zwj: '', shy: '',
};

/** Character references decoded; an unknown name stays as written. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});?/gi, (all, ref: string) => {
    if (ref[0] === '#') {
      const n = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '�';
      return String.fromCodePoint(n);
    }
    const v = NAMED[ref.toLowerCase()];
    return v === undefined ? all : v;
  });
}

const BLOCK = /^(?:p|div|br|li|ul|ol|tr|table|h[1-6]|blockquote|pre|hr|section|article|header|footer|dt|dd|dl|address|center|form|fieldset|figure|figcaption|main|nav|aside)$/;
const SKIP = /^(?:style|script|head|title|template|noscript|svg|math|object|iframe|xml)$/;
const CAP = 400_000;

/** The words of an HTML body, with its paragraphs as line breaks. */
export function htmlToText(html: string): string {
  const src = html.length > CAP ? html.slice(0, CAP) : html;
  const lower = src.toLowerCase();
  let out = '';
  let i = 0;
  let nextGt = -2; // not searched yet (-1: there is none)
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { out += decodeEntities(src.slice(i)); break; }
    out += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end < 0 ? src.length : end + 3;
      continue;
    }
    const m = /^<\/?([a-zA-Z][a-zA-Z0-9-]*)/.exec(src.slice(lt, lt + 40));
    // The next ">" is searched for once and reused: a body of a great many
    // "<" with no ">" after them would otherwise rescan the rest each time.
    if (nextGt !== -1 && nextGt < lt) nextGt = src.indexOf('>', lt);
    const gt = nextGt;
    if (!m) {
      // a "<" that opens no tag is text
      if (gt < 0 || !/^<[!?/]/.test(src.slice(lt, lt + 2))) { out += '<'; i = lt + 1; continue; }
      i = gt + 1;
      continue;
    }
    if (gt < 0) break;
    const name = m[1].toLowerCase();
    const closing = src[lt + 1] === '/';
    if (!closing && SKIP.test(name) && !src.slice(lt, gt).endsWith('/')) {
      const end = lower.indexOf(`</${name}`, gt);
      if (end < 0) break;
      const close = src.indexOf('>', end);
      i = close < 0 ? src.length : close + 1;
      continue;
    }
    if (BLOCK.test(name)) {
      if (name === 'li') out += closing ? '' : '\n• ';
      else if (name === 'hr') out += '\n――――――――\n';
      else out += '\n';
      if ((name === 'p' || /^h[1-6]$/.test(name) || name === 'blockquote' || name === 'table') && closing) out += '\n';
    } else if (name === 'td' || name === 'th') {
      if (closing) out += '\t';
    }
    i = gt + 1;
  }
  return tidy(out);
}

/** Spaces and blank lines as a person would type them. */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** What a printed message says: its plain text part, or the words of its HTML. */
export function printableBody(text: string, html: string): string {
  if (text.trim()) return text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  return html ? htmlToText(html) : '';
}
