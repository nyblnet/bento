// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Message HTML is hostile input. It is shown through TWO independent layers,
// and either alone must hold:
//
//   1. sanitizeHtml (here): the source is parsed in an INERT document
//      (DOMParser runs no script and loads nothing) and a copy is rebuilt node
//      by node with DOM APIs. Tags, attributes and URL schemes are each on a
//      list; what is not listed is gone. Styles, in <style> and style="" alike,
//      are rebuilt from the browser's own parse. The allowlist for them covers
//      the FUNCTIONS a value may call, not properties: no listed function can
//      name a resource, so no property can load one. Properties are open
//      except custom ones and the two script-era ones (behavior,
//      -moz-binding), which are refused.
//      scripts/test-mail-sanitize-browser.mjs shows the result with NO frame
//      and NO policy around it, so this layer is tested by itself.
//   2. the reader's sandboxed frame and its Content-Security-Policy.
//
// Message-derived markup never enters the APP's DOM: the string goes to the
// frame's `srcdoc`, nowhere else.
//
// Remote content is blocked by default: an <img> pointing at the network is
// dropped and counted. When the reader allows it for a message, images load
// directly from this device (there is no proxy), and one-pixel images stay
// blocked because their only purpose is to report the open. A style never
// loads anything, even then: it could carry a tracker past that check.

export interface SafeHtml {
  /** allowlisted markup for the frame body */
  html: string;
  /** remote images that were not loaded */
  blocked: number;
  /** tracking-sized images dropped even when remote content is allowed */
  trackers: number;
  /** the message's links, in order. The markup holds no href: `<a data-link="3">`
   *  is links[2], and the reader opens it only after showing where it goes */
  links: Array<{ href: string; text: string }>;
  /** quote blocks folded into <details data-trim> (only with `trim`) */
  trimmed: number;
}

export interface SanitizeOptions {
  /** load remote images (http/https) */
  remote: boolean;
  /** resolve a `cid:` reference to a data: URL from the message's own parts */
  cid?: (cid: string) => string | null;
  /** fold the trailing quoted history (quotes.ts) into <details data-trim>,
   *  a control that works with no script in the sealed frame. `label` names
   *  it; `open` draws it unfolded. Absent: the markup is not restructured. */
  trim?: { label: string; open: boolean };
}

const KEEP = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'blockquote', 'br', 'caption', 'center', 'cite', 'code', 'col',
  'colgroup', 'dd', 'del', 'div', 'dl', 'dt', 'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
  'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'samp', 'small', 'span', 'strike',
  'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u', 'ul', 'var',
  'style',
]);
/** Dropped WITH their content. Anything else unknown is unwrapped (children kept). */
const DROP = new Set([
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'noscript', 'template', 'svg',
  'math', 'title', 'link', 'meta', 'base', 'audio', 'video', 'source', 'track', 'canvas', 'input',
  'button', 'select', 'option', 'textarea', 'head', 'slot', 'portal', 'dialog', 'map', 'area', 'picture',
]);
const ATTRS = new Set([
  'align', 'alt', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'color', 'colspan', 'dir', 'face',
  'height', 'lang', 'rowspan', 'size', 'span', 'start', 'title', 'type', 'valign', 'width',
]);
import { quoteMarker, isAttribution } from './quotes.ts';

const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[a-z0-9+/=\s]*$/i;
const MAX_NODES = 60_000;
const MAX_DEPTH = 300;
const MAX_LINKS = 500;

/** The only functions a style value may call. None can name a resource.
 *  url(), src(), image(), image-set(), cross-fade(), var() and anything a
 *  browser adds later are refused because they are not here. */
const FUNCTIONS = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'calc', 'min', 'max', 'clamp',
  'linear-gradient', 'radial-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient',
  'translate', 'translatex', 'translatey', 'scale', 'rotate',
]);

function safeDeclaration(prop: string, val: string): boolean {
  // one leading hyphen is a vendor prefix; two is a custom property
  if (!/^-?[a-z][a-z-]*$/.test(prop) || prop === 'behavior' || prop.startsWith('-moz-binding')) return false;
  // escapes and comments can hide a name from the checks below
  if (/[\\<>@{}]|\/\*/.test(val)) return false;
  const v = val.toLowerCase();
  // every character before a "(" that could be part of a name, so a name is
  // compared whole; a bare "(" (grouping inside calc) has none
  for (const m of v.matchAll(/([^\s(),;:'"/*+]*)\(/g)) if (m[1] && !FUNCTIONS.has(m[1])) return false;
  if (/url\s*\(/.test(v)) return false;
  return !(prop === 'position' && /fixed|sticky/.test(v));
}

/** The declarations of one parsed block that pass, read back from the
 *  browser's own parse: no CSS text from the message is split or edited. */
function safeDeclarations(style: CSSStyleDeclaration): string {
  const out: string[] = [];
  for (const prop of Array.from(style)) {
    const val = style.getPropertyValue(prop);
    if (val && safeDeclaration(prop, val)) out.push(`${prop}:${val}${style.getPropertyPriority(prop) ? ' !important' : ''}`);
  }
  return out.join(';');
}

const MAX_SHEET = 400_000;
const MAX_RULES = 5_000;

/**
 * A stylesheet rebuilt from the browser's own parse of it: plain rules and
 * @media, with only declarations that pass. Deleting bad text from CSS is not
 * safe (removing one thing can join its neighbours into another: "ur<l(" is
 * "url(" once "<" is gone), so nothing here edits the source. A constructed
 * sheet that is never adopted loads nothing, and refuses @import. Where it
 * cannot be constructed, the sheet is dropped.
 */
export function safeSheet(css: string): string {
  if (css.length > MAX_SHEET) return '';
  let sheet: CSSStyleSheet;
  try { sheet = new CSSStyleSheet(); sheet.replaceSync(css); } catch { return ''; }
  let budget = MAX_RULES;
  const write = (rules: CSSRuleList, depth: number): string => {
    let out = '';
    for (const rule of Array.from(rules)) {
      if (--budget < 0) break;
      if (rule instanceof CSSStyleRule) {
        const decls = safeDeclarations(rule.style);
        // the sheet is text inside <style>: nothing in it may close that
        if (decls && !/[<{}]/.test(rule.selectorText)) out += `${rule.selectorText}{${decls}}\n`;
      } else if (rule instanceof CSSMediaRule && depth < 3 && !/[<{}@;\\]/.test(rule.media.mediaText)) {
        const inner = write(rule.cssRules, depth + 1);
        if (inner) out += `@media ${rule.media.mediaText}{${inner}}\n`;
      }
      // @import, @font-face, @namespace, @keyframes and the rest are not kept
    }
    return out;
  };
  return write(sheet.cssRules, 0);
}

const dim = (v: string | null): number => {
  if (v == null) return NaN;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/.exec(v);
  return m ? Number(m[1]) : NaN;
};

function isTracker(el: Element): boolean {
  const w = dim(el.getAttribute('width'));
  const h = dim(el.getAttribute('height'));
  if (w <= 2 && h <= 2) return true;
  const style = (el.getAttribute('style') ?? '').toLowerCase();
  const sw = /(?:^|;)\s*width\s*:\s*([^;]+)/.exec(style);
  const sh = /(?:^|;)\s*height\s*:\s*([^;]+)/.exec(style);
  if (sw && sh && dim(sw[1]) <= 2 && dim(sh[1]) <= 2) return true;
  return /display\s*:\s*none|visibility\s*:\s*hidden/.test(style);
}

/** http, https or mailto, absolute; anything else is not a link. */
export function safeHref(raw: string): string {
  const s = raw.replace(/[\u0000- ]+/g, '');
  if (!/^(?:https?:\/\/|mailto:)/i.test(s)) return '';
  try { return new URL(s).href; } catch { return ''; }
}

export function sanitizeHtml(source: string, opts: SanitizeOptions): SafeHtml {
  const res: SafeHtml = { html: '', blocked: 0, trackers: 0, links: [], trimmed: 0 };
  let src: Document;
  try { src = new DOMParser().parseFromString(source, 'text/html'); }
  catch { return res; }
  const out = document.implementation.createHTMLDocument('');
  let nodes = 0;

  const copy = (from: Node, to: Node, depth: number): void => {
    for (const child of Array.from(from.childNodes)) {
      if (++nodes > MAX_NODES) return;
      if (child.nodeType === 3) { to.appendChild(out.createTextNode(child.nodeValue ?? '')); continue; }
      if (child.nodeType !== 1) continue;                  // comments, PIs, doctype
      const el = child as Element;
      // Foreign content (svg, math) is dropped whole: its parsing rules are the
      // classic way past an HTML allowlist.
      if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
      const tag = el.localName;
      if (DROP.has(tag)) continue;
      if (depth > MAX_DEPTH) continue;
      if (!KEEP.has(tag)) { copy(el, to, depth + 1); continue; }   // unwrap (form, body, section, …)

      if (tag === 'style') {
        const css = safeSheet(el.textContent ?? '');
        if (css) { const s = out.createElement('style'); s.textContent = css; to.appendChild(s); }
        continue;
      }

      const made = out.createElement(tag);
      for (const a of Array.from(el.attributes)) {
        const name = a.name.toLowerCase();
        if (ATTRS.has(name)) { made.setAttribute(name, a.value.slice(0, 2000)); continue; }
        // parsed already, in the inert document, where nothing loads
        if (name === 'style') { const st = safeDeclarations((el as HTMLElement).style); if (st) made.setAttribute('style', st); continue; }
        if (name === 'class') { made.setAttribute('class', a.value.slice(0, 400)); continue; }
      }
      // Read from the SOURCE (no id survives the copy). data-q is the
      // sanitizer's own: no attribute from the message is ever copied as one.
      if (opts.trim) {
        const q = quoteMarker(tag, el.getAttribute('id') ?? '', el.getAttribute('class') ?? '', el.getAttribute('type') ?? '');
        if (q) made.setAttribute('data-q', q);
      }

      if (tag === 'a') {
        const href = safeHref(el.getAttribute('href') ?? '');
        if (href && res.links.length < MAX_LINKS) {
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
          made.setAttribute('data-link', String(res.links.push({ href, text })));
        }
      }

      if (tag === 'img') {
        const raw = (el.getAttribute('src') ?? '').trim();
        let use = '';
        if (/^cid:/i.test(raw)) {
          // The callback is not trusted: a part of the message, or nothing.
          const part = opts.cid?.(raw.slice(4)) ?? '';
          use = DATA_IMAGE.test(part) ? part : '';
        }
        else if (/^data:/i.test(raw)) use = DATA_IMAGE.test(raw) ? raw : '';
        else if (/^https?:\/\//i.test(raw)) {
          if (isTracker(el)) { res.trackers++; continue; }
          if (opts.remote) { try { use = new URL(raw).href; } catch { use = ''; } }
          else res.blocked++;
        }
        if (use) { made.setAttribute('src', use); made.setAttribute('referrerpolicy', 'no-referrer'); }
        else {
          made.setAttribute('data-blocked', '');
          if (!made.getAttribute('alt')) made.setAttribute('alt', '');
        }
        to.appendChild(made);
        continue;
      }

      to.appendChild(made);
      copy(el, made, depth + 1);
    }
  };

  // <style> in the source <head> is part of how a message looks; take it first.
  if (src.head) for (const s of Array.from(src.head.querySelectorAll('style'))) {
    const css = safeSheet(s.textContent ?? '');
    if (css) { const made = out.createElement('style'); made.textContent = css; out.body.appendChild(made); }
  }
  if (src.body) copy(src.body, out.body, 0);
  if (opts.trim) res.trimmed = foldQuotes(out, opts.trim);
  res.html = out.body.innerHTML;
  return res;
}

const ws = (n: Node | null) => !!n && n.nodeType === 3 && (n.nodeValue ?? '').trim() === '';
const prevEl = (n: Node): Node | null => { let p = n.previousSibling; while (p && (ws(p) || (p as Element).localName === 'br')) p = p.previousSibling; return p; };
const nextEl = (n: Node): Node | null => { let p = n.nextSibling; while (p && (ws(p) || (p as Element).localName === 'br')) p = p.nextSibling; return p; };

/** Something a person would read or see in a fragment: text (no style
 *  sheet, no folded part) or an image. */
function readable(frag: DocumentFragment | Element): boolean {
  for (const x of Array.from(frag.querySelectorAll('style, details[data-trim]'))) x.remove();
  return /\S/.test(frag.textContent ?? '') || !!frag.querySelector('img');
}

/** The node after `n` and all it holds, in document order, within `body`. */
function following(n: Node, body: Node): Node | null {
  for (let x: Node | null = n; x && x !== body; x = x.parentNode) if (x.nextSibling) return x.nextSibling;
  return null;
}

/** Whether anything readable lies after `from` (and its contents) and before
 *  `stop` (the end of the body when null). */
function readableBetween(from: Node, stop: Node | null, body: Node): boolean {
  for (let n = following(from, body); n && n !== stop;) {
    if (stop && n.contains(stop)) { n = n.firstChild!; continue; }
    if (n.nodeType === 3) { if (/\S/.test(n.nodeValue ?? '')) return true; }
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (e.localName !== 'style' && !(e.localName === 'details' && e.hasAttribute('data-trim'))) {
        if (e.querySelector('style, details[data-trim]') ? readable(e.cloneNode(true) as Element) : /\S/.test(e.textContent ?? '') || e.localName === 'img' || !!e.querySelector('img')) return true;
      }
    }
    n = following(n, body);
  }
  return false;
}

/**
 * Wrap the TRAILING quote blocks of a sanitized body (marked data-q in the
 * copy) in <details data-trim>. A block with the sender's own words after it
 * (an inline answer) stays as it is; so does everything when nothing the
 * sender wrote would be left showing. Returns the number of folds.
 */
function foldQuotes(out: Document, trim: { label: string; open: boolean }): number {
  const body = out.body;
  // outermost marked elements, grouped with a marked neighbour and with the
  // attribution line just before ("On ... wrote:")
  const groups: Array<[Node, Node]> = [];
  for (const m of Array.from(body.querySelectorAll('[data-q]'))) {
    if (m.parentElement?.closest('[data-q]')) continue;
    const last = groups[groups.length - 1];
    // already inside the last group (an Outlook marker folds its following siblings)
    if (last && (last[1] === m || last[1].contains(m) || (last[1].compareDocumentPosition(m) & 2))) continue;
    // right after it: one fold
    if (last && last[1].parentNode === m.parentNode && nextEl(last[1]) === m) {
      last[1] = m.getAttribute('data-q') === 'rest' ? m.parentNode!.lastChild! : m;
      continue;
    }
    let first: Node = m;
    const before = prevEl(m);
    if (before && (before as Element).localName === 'hr') first = before;
    else if (before && before.nodeType === 1 && !(before as Element).hasAttribute('data-q') && isAttribution(before.textContent ?? '')) first = before;
    else if (before && before.nodeType === 3 && isAttribution(before.nodeValue ?? '')) first = before;
    const end = m.getAttribute('data-q') === 'rest' ? m.parentNode!.lastChild! : m;
    groups.push([first, end]);
  }
  let made = 0;
  // From the last block back: each must have nothing of the sender's after it.
  // Only the stretch up to the fold made just before is read: everything past
  // it was read already, so a message of thousands of quote blocks stays
  // linear (reading to the end each time took minutes). No Range: every live
  // Range is updated on each move below, which is quadratic again.
  let fold: Node | null = null;
  for (let g = groups.length - 1; g >= 0; g--) {
    const [first, end] = groups[g];
    if (readableBetween(end, fold, body)) break;
    const box = out.createElement('details');
    box.setAttribute('data-trim', '');
    if (trim.open) box.setAttribute('open', '');
    const sum = out.createElement('summary');
    sum.setAttribute('title', trim.label);
    sum.setAttribute('aria-label', trim.label);
    sum.textContent = '\u2022\u2022\u2022';
    box.appendChild(sum);
    first.parentNode!.insertBefore(box, first);
    for (let n: Node | null = first; n;) {
      const next: Node | null = n === end ? null : n.nextSibling;
      box.appendChild(n);
      n = next;
    }
    fold = box;
    made++;
  }
  // never the only content
  if (made) {
    const rest = body.cloneNode(true) as Element;
    if (!readable(rest)) {
      for (const d of Array.from(body.querySelectorAll('details[data-trim]'))) {
        d.querySelector(':scope > summary')?.remove();
        d.replaceWith(...Array.from(d.childNodes));
      }
      made = 0;
    }
  }
  for (const x of Array.from(body.querySelectorAll('[data-q]'))) x.removeAttribute('data-q');
  return made;
}

// ─────────────────────────────────────────────────────────── link inspection

export interface LinkReport {
  /** the destination, normalized; '' when it is not something to open */
  url: string;
  scheme: string;
  /** the host as it will be resolved (punycode form) */
  host: string;
  /** the host decoded for display, when it differs from `host` */
  shown: string;
  /** reasons to hesitate, as fixed English sentences (pass through t()) */
  warn: string[];
}

const HOSTLIKE = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]|$)/i;

/** Decode an `xn--` host for display. Returns the input when it cannot. */
export function displayHost(host: string): string {
  if (!host.includes('xn--')) return host;
  try { return host.split('.').map((l) => (l.startsWith('xn--') ? punyDecode(l.slice(4)) : l)).join('.'); }
  catch { return host; }
}

// RFC 3492, decode only.
function punyDecode(input: string): string {
  const out: number[] = [];
  const basic = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(basic, 0); j++) out.push(input.charCodeAt(j));
  let n = 128; let i = 0; let bias = 72;
  for (let idx = basic > 0 ? basic + 1 : 0; idx < input.length;) {
    const old = i; let w = 1;
    for (let k = 36; ; k += 36) {
      if (idx >= input.length) throw new Error('bad');
      const c = input.charCodeAt(idx++);
      const digit = c - 48 < 10 ? c - 22 : c - 65 < 26 ? c - 65 : c - 97 < 26 ? c - 97 : 36;
      if (digit >= 36) throw new Error('bad');
      i += digit * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      w *= 36 - t;
    }
    const len = out.length + 1;
    let delta = old === 0 ? Math.floor((i - old) / 700) : (i - old) >> 1;
    delta += Math.floor(delta / len);
    let k = 0;
    while (delta > 455) { delta = Math.floor(delta / 35); k += 36; }
    bias = k + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / len); i %= len;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

/** What a link really is, and whether its text claims to be something else. */
export function inspectLink(href: string, text: string): LinkReport {
  const rep: LinkReport = { url: '', scheme: '', host: '', shown: '', warn: [] };
  const clean = safeHref(href);
  if (!clean) { rep.warn.push('This link does not go to a web page or an address and was not opened.'); return rep; }
  const u = new URL(clean);
  rep.url = u.href; rep.scheme = u.protocol.replace(':', '');
  if (rep.scheme === 'mailto') { rep.host = u.pathname; rep.shown = u.pathname; return rep; }
  rep.host = u.hostname; rep.shown = displayHost(u.hostname);
  if (rep.scheme === 'http') rep.warn.push('This link is not encrypted (http).');
  if (u.username || u.password) rep.warn.push('The address has a name before an @ sign, a trick to make it look like another site.');
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.startsWith('[')) rep.warn.push('The address is a number, not a name.');
  if (rep.shown !== rep.host) rep.warn.push('The name uses characters outside the basic alphabet. Check it letter by letter.');
  const claimed = HOSTLIKE.exec(text.trim());
  if (claimed) {
    const want = claimed[1].toLowerCase().replace(/^www\./, '');
    const got = u.hostname.toLowerCase().replace(/^www\./, '');
    if (want !== got && !got.endsWith(`.${want}`)) rep.warn.push('The text of the link names a different site from the one it opens.');
  }
  return rep;
}
