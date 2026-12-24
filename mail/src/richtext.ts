// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Formatted text for the composer: the allowlist, the tree it keeps, and the
// three ways out of that tree (HTML, plain text, and back into a page).
// Pure: no DOM globals. A DOM node is read through the small `DomLike` shape,
// so the node rig can feed hand-built trees and the browser feeds real ones.
//
// THE ONE RULE: markup that came from outside (a paste, a drop, a stored
// draft, a reply's quote) is never inserted, assigned or adopted. It is parsed
// in a DETACHED document (DOMParser: no browsing context, so an <img> in it
// fetches nothing and a script in it never runs), READ by `clean()` into a
// tree of plain objects, and only that tree is ever drawn (`toDom`, with
// createElement and createTextNode) or written (`toHtml`, which escapes every
// character of text and emits only the allowlisted tags).
//
// The allowlist is b, strong, i, em, u, a (href https: or mailto: only), ul,
// ol, li, p, br, blockquote. Everything else is either DROPPED with what it
// holds (script, style, svg, math, img, frames, forms, templates, comments) or
// UNWRAPPED (span, font, div and the like: their text stays, the element
// goes). No attribute survives but a checked href. Block containers (div, h1,
// table rows) become paragraphs, so pasted layout still reads in lines.
//
// Plain text is a FAITHFUL conversion, not a strip: *bold*, _italic_, links
// as "text <url>", "- " and "1. " list markers, "> " quotes. It is the
// text/plain part of every formatted message, so a reader without HTML loses
// nothing the writer meant.

export type Tag = 'b' | 'i' | 'u' | 'a' | 'ul' | 'ol' | 'li' | 'p' | 'br' | 'blockquote';
export interface RElement { tag: Tag; href?: string; kids: RNode[] }
/** A text run, or an element. Text is data: it is never read as markup. */
export type RNode = string | RElement;

/** The part of a DOM node `clean()` reads. */
export interface DomLike {
  nodeType: number;
  nodeName: string;
  localName?: string | null;
  namespaceURI?: string | null;
  data?: string;
  childNodes: ArrayLike<DomLike>;
  getAttribute?(name: string): string | null;
  style?: { fontWeight?: string; fontStyle?: string; textDecorationLine?: string; textDecoration?: string };
}

const XHTML = 'http://www.w3.org/1999/xhtml';
const MAX_DEPTH = 40;
const MAX_NODES = 50_000;

/** Dropped with everything inside them. */
const DROP = new Set([
  'script', 'style', 'template', 'noscript', 'noembed', 'noframes', 'xmp', 'plaintext', 'iframe', 'frame', 'frameset',
  'object', 'embed', 'applet', 'svg', 'math', 'img', 'image', 'picture', 'source', 'video', 'audio', 'track', 'canvas',
  'map', 'area', 'head', 'title', 'meta', 'link', 'base', 'form', 'input', 'button', 'select', 'option', 'optgroup',
  'textarea', 'datalist', 'output', 'progress', 'meter', 'dialog', 'slot', 'portal', 'param', 'del', 's', 'strike',
]);
/** Kept, under their canonical names. */
const KEEP: Record<string, Tag> = {
  b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', a: 'a', ul: 'ul', ol: 'ol', li: 'li', p: 'p', br: 'br', blockquote: 'blockquote',
};
/** Read as a paragraph: a line of their own. */
const BLOCKISH = new Set([
  'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside',
  'address', 'center', 'figure', 'figcaption', 'tr', 'table', 'tbody', 'thead', 'tfoot', 'caption', 'dl', 'dt', 'dd',
  'details', 'summary', 'hr', 'fieldset', 'legend', 'body', 'html',
]);
const INLINE_TAGS = new Set<Tag>(['b', 'i', 'u', 'a', 'br']);

export const isBlock = (n: RNode): boolean => typeof n !== 'string' && !INLINE_TAGS.has(n.tag);

/** An href that may be kept: https: or mailto:, normalised by the URL parser.
 *  '' for anything else (javascript:, data:, http:, relative, malformed). */
export function safeHref(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  // what the HTML parser would ignore around a URL, and nothing more
  const s = raw.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  if (!s || s.length > 2048) return '';
  // control characters and spaces inside a scheme are how "java\tscript:" hides
  if (/[\u0000-\u001f\u007f]/.test(s)) return '';
  let u: URL;
  try { u = new URL(s); } catch { return ''; }
  if (u.protocol === 'https:') return u.username || u.password ? '' : u.href;
  if (u.protocol === 'mailto:') return u.href;
  return '';
}

/** What the person typed as a link, made into an href: a bare domain gets
 *  https://, a bare address mailto:. '' when it cannot be a kept link. */
export function linkFromInput(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(s)) return safeHref(`mailto:${s}`);
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return safeHref(s);
  if (/^[^\s/]+\.[^\s/]+/.test(s)) return safeHref(`https://${s}`);
  return '';
}

export interface CleanResult {
  nodes: RNode[];
  /** pictures and other embedded media left out */
  droppedMedia: number;
  /** anything else left out (scripts, styles, forms, unsafe links) */
  dropped: number;
}

/** Read a DOM (a detached document's body, or the editor) into the allowlisted
 *  tree. `collapse`: fold runs of white space the way HTML shows them (true
 *  for outside markup; the editor's own text keeps what was typed). */
export function clean(root: DomLike, opts: { collapse?: boolean } = {}): CleanResult {
  const collapse = opts.collapse !== false;
  let seen = 0;
  const res: CleanResult = { nodes: [], droppedMedia: 0, dropped: 0 };

  const walk = (n: DomLike, depth: number, inLink: boolean): RNode[] => {
    if (++seen > MAX_NODES) { res.dropped++; return []; }
    if (n.nodeType === 3) {
      let s = String(n.data ?? '').replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '');
      if (collapse) s = s.replace(/[ \t\n\r\f]+/g, ' ');
      return s ? [s] : [];
    }
    if (n.nodeType !== 1 && n.nodeType !== 9 && n.nodeType !== 11) { if (n.nodeType !== 3) res.dropped++; return []; }
    const kids = (inLinkNow: boolean): RNode[] => {
      if (depth >= MAX_DEPTH) { res.dropped++; return []; }
      const out: RNode[] = [];
      const list = n.childNodes;
      for (let i = 0; i < list.length; i++) out.push(...walk(list[i], depth + 1, inLinkNow));
      return out;
    };
    if (n.nodeType !== 1) return kids(inLink);
    // only HTML elements: an <a> or <style> inside <svg> is not one
    if (n.namespaceURI && n.namespaceURI !== XHTML) { res.dropped++; if (String(n.localName ?? '').toLowerCase() === 'svg') res.droppedMedia++; return []; }
    const name = String(n.localName ?? n.nodeName ?? '').toLowerCase();
    if (DROP.has(name)) {
      if (name === 'img' || name === 'image' || name === 'picture' || name === 'video' || name === 'audio' || name === 'svg' || name === 'canvas') res.droppedMedia++;
      else res.dropped++;
      return [];
    }
    let tag: Tag | undefined = KEEP[name];
    if (tag === 'a') {
      const href = safeHref(n.getAttribute?.('href'));
      if (!href || inLink) { if (!href && n.getAttribute?.('href')) res.dropped++; return kids(inLink); }
      const inner = kids(true);
      if (!inner.length) return [];
      return [{ tag: 'a', href, kids: inner }];
    }
    if (!tag && BLOCKISH.has(name)) {
      if (name === 'hr') return [{ tag: 'p', kids: [] }];
      tag = 'p';
    }
    let inner = kids(inLink);
    if (!tag && (name === 'td' || name === 'th')) inner = [...inner, ' '];    // cells side by side
    // what a word processor says with a style: bold, italic, underline. Read,
    // never copied: the style itself is dropped.
    const st = n.style;
    if (st && tag !== 'br') {
      const w = String(st.fontWeight ?? '');
      const deco = `${st.textDecorationLine ?? ''} ${st.textDecoration ?? ''}`;
      if ((tag === 'b') && (w === 'normal' || w === '400' || (/^\d+$/.test(w) && +w < 600))) tag = undefined;
      if (!tag) {
        if (w === 'bold' || w === 'bolder' || (/^\d+$/.test(w) && +w >= 600)) inner = wrap('b', inner);
        if (st.fontStyle === 'italic' || st.fontStyle === 'oblique') inner = wrap('i', inner);
        if (/\bunderline\b/.test(deco)) inner = wrap('u', inner);
        return inner;
      }
    }
    if (!tag) return inner;                     // span, font, custom elements: unwrapped
    if (tag === 'br') return [{ tag: 'br', kids: [] }];
    return [{ tag, kids: inner }];
  };

  // the root is a container, not content: a body or the editor itself
  const top: RNode[] = [];
  for (let i = 0; i < root.childNodes.length; i++) top.push(...walk(root.childNodes[i], 1, false));
  res.nodes = shape(top);
  return res;
}

function wrap(tag: Tag, kids: RNode[]): RNode[] {
  if (!kids.length || kids.some(isBlock)) return kids;
  return [{ tag, kids }];
}

/** Make the tree well formed: inline elements hold only inline content, a
 *  paragraph holds no block, a list holds only items, and nothing empty is
 *  kept but a line break or an empty paragraph (a blank line). */
export function shape(nodes: RNode[], parent: Tag | 'root' = 'root'): RNode[] {
  const out: RNode[] = [];
  const push = (n: RNode) => {
    const last = out[out.length - 1];
    if (typeof n === 'string' && typeof last === 'string') out[out.length - 1] = last + n;
    else out.push(n);
  };
  for (const n of nodes) {
    if (typeof n === 'string') { if (n) push(n); continue; }
    const kids = shape(n.kids, n.tag);
    if (n.tag === 'br') { push({ tag: 'br', kids: [] }); continue; }
    if (INLINE_TAGS.has(n.tag)) {
      // an inline element around blocks (Word's <b><p>…</p></b>): its blocks
      // come out, each run of inline content keeps the formatting
      if (kids.some(isBlock)) {
        for (const k of kids) push(isBlock(k) ? k : { ...n, kids: [k] });
        continue;
      }
      if (!kids.length) continue;
      if (n.tag !== 'a' && kids.every((k) => typeof k === 'string' && !k.trim())) { for (const k of kids) push(k); continue; }
      push({ ...n, kids });
      continue;
    }
    if (n.tag === 'p') {
      if (kids.some(isBlock)) { for (const k of groupInline(kids, parent === 'ul' || parent === 'ol' ? 'li' : 'p')) push(k); continue; }
      push({ tag: 'p', kids });
      continue;
    }
    if (n.tag === 'ul' || n.tag === 'ol') {
      const items = kids.flatMap((k): RNode[] => {
        if (typeof k !== 'string' && k.tag === 'li') return [k];
        if (typeof k === 'string' && !k.trim()) return [];
        return [{ tag: 'li', kids: [k] }];
      });
      if (items.length) push({ tag: n.tag, kids: items });
      continue;
    }
    if (n.tag === 'li' && parent !== 'ul' && parent !== 'ol') {
      push({ tag: 'ul', kids: [{ tag: 'li', kids }] });
      continue;
    }
    push({ tag: n.tag, kids });
  }
  // white space between blocks (the source's line breaks) is not content
  if (!INLINE_TAGS.has(parent as Tag) && parent !== 'p' && out.some(isBlock)) {
    return out.filter((k) => typeof k !== 'string' || k.trim());
  }
  return out;
}

/** Runs of inline content between blocks, each made a `tag` of its own. */
function groupInline(kids: RNode[], tag: Tag): RNode[] {
  const out: RNode[] = [];
  let run: RNode[] = [];
  const flush = () => {
    if (run.some((k) => typeof k !== 'string' || k.trim())) out.push({ tag, kids: run });
    run = [];
  };
  for (const k of kids) {
    if (isBlock(k)) { flush(); out.push(k); } else run.push(k);
  }
  flush();
  return out;
}

// ─────────────────────────────────────────────────────────── HTML out

const esc = (s: string): string => {
  let out = '';
  for (const ch of s) {
    out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : ch === '\u00a0' ? '&nbsp;' : ch;
  }
  return out;
};

/** The tree as HTML: only allowlisted tags (a paragraph written as <div>),
 *  no attribute but a checked href, every
 *  character of text escaped. The href is checked again here, so a tree
 *  built by hand cannot carry a bad one out. */
export function toHtml(nodes: RNode[], opts: { editor?: boolean } = {}): string {
  let out = '';
  for (const n of nodes) {
    if (typeof n === 'string') { out += esc(n); continue; }
    if (!(n.tag in TAG_OK)) continue;
    if (n.tag === 'br') { out += '<br>'; continue; }
    if (n.tag === 'a') {
      const href = safeHref(n.href);
      out += href ? `<a href="${esc(href)}">${toHtml(n.kids, opts)}</a>` : toHtml(n.kids, opts);
      continue;
    }
    const inner = toHtml(n.kids, opts);
    // a line is a <div>, as mail programs write one: a <p> would need a
    // style to lose its margins, and a reader may drop the style. Into the
    // editor (`editor`) a line goes as the <p> it keeps, so what a paste
    // inserts needs no renaming afterwards, which would break its undo.
    const name = n.tag === 'p' && !opts.editor ? 'div' : n.tag;
    out += `<${name}>${n.tag === 'p' && !inner ? '<br>' : inner}</${name}>`;
  }
  return out;
}
const TAG_OK: Record<Tag, true> = { b: true, i: true, u: true, a: true, ul: true, ol: true, li: true, p: true, br: true, blockquote: true };

/** The text/html part of a formatted message: a whole document, UTF-8. */
export function htmlDocument(nodes: RNode[]): string {
  return '<!DOCTYPE html>\n<html><head><meta charset="utf-8"></head><body>\n' + toHtml(nodes) + '\n</body></html>\n';
}

// ─────────────────────────────────────────────────────────── plain text out

/** The plain text a formatted message also carries. */
export function toText(nodes: RNode[]): string {
  const lines = blockLines(nodes, { b: 0, i: 0 });
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

interface Marks { b: number; i: number }

/** Inline content as one string, with '\n' for a line break. */
function inlineText(nodes: RNode[], m: Marks): string {
  let s = '';
  for (const n of nodes) {
    if (typeof n === 'string') { s += n.replace(/\u00a0/g, ' ').replace(/\n/g, ' '); continue; }
    if (n.tag === 'br') { s += '\n'; continue; }
    if (n.tag === 'b' || n.tag === 'i') {
      const mark = n.tag === 'b' ? '*' : '_';
      m[n.tag]++;
      const inner = inlineText(n.kids, m);
      m[n.tag]--;
      if (m[n.tag] > 0 || !inner.trim()) { s += inner; continue; }
      // the marks hug the words: "*bold* text", never "* bold *"
      const lead = inner.match(/^\s*/)![0], trail = inner.match(/\s*$/)![0];
      s += `${lead}${mark}${inner.trim()}${mark}${trail}`;
      continue;
    }
    if (n.tag === 'a') {
      const inner = inlineText(n.kids, m);
      const href = safeHref(n.href);
      const shown = href.startsWith('mailto:') ? decodeSafe(href.slice(7).split('?')[0]) : href;
      const plain = inner.replace(/[*_]/g, '').trim();
      if (!href || plain === shown || plain === href || `${plain}/` === href) s += inner;
      else s += `${inner} <${shown}>`;
      continue;
    }
    s += inlineText(n.kids, m);
  }
  return s;
}

function decodeSafe(s: string): string { try { return decodeURIComponent(s); } catch { return s; } }

function blockLines(nodes: RNode[], m: Marks): string[] {
  const out: string[] = [];
  let run: RNode[] = [];
  const flush = () => {
    if (!run.length) return;
    let s = inlineText(run, m);
    run = [];
    if (s.endsWith('\n')) s = s.slice(0, -1);      // a trailing <br> ends the line, it adds none
    // trailing spaces go, but the signature line "-- " keeps its space: it
    // is what tells a reader where the signature starts
    out.push(...s.split('\n').map((l) => (l === '-- ' ? l : l.replace(/[ \t]+$/, ''))));
  };
  for (const n of nodes) {
    if (!isBlock(n)) { run.push(n); continue; }
    flush();
    const e = n as RElement;
    if (e.tag === 'p' || e.tag === 'li') {
      const inner = blockLines(e.kids, m);
      out.push(...(inner.length ? inner : ['']));
    } else if (e.tag === 'blockquote') {
      const inner = blockLines(e.kids, m);
      while (inner.length && inner[inner.length - 1] === '') inner.pop();
      out.push(...inner.map((l) => (l === '' ? '>' : `> ${l}`)));
    } else if (e.tag === 'ul' || e.tag === 'ol') {
      let k = 0;
      for (const it of e.kids) {
        k++;
        const marker = e.tag === 'ol' ? `${k}. ` : '- ';
        const pad = ' '.repeat(marker.length);
        const inner = typeof it === 'string' ? [it] : blockLines(it.kids, m);
        while (inner.length && inner[inner.length - 1] === '') inner.pop();
        if (!inner.length) inner.push('');
        inner.forEach((l, j) => out.push(j === 0 ? marker + l : l ? pad + l : ''));
      }
    }
  }
  flush();
  return out;
}

// ─────────────────────────────────────────────────────────── plain text in

/** Plain text as a tree: a paragraph per line, "> " lines as a quote. */
export function fromText(text: string): RNode[] {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  return linesToBlocks(lines, 0);
}

function linesToBlocks(lines: string[], depth: number): RNode[] {
  const out: RNode[] = [];
  let i = 0;
  while (i < lines.length) {
    if (depth < MAX_DEPTH && lines[i].startsWith('>')) {
      const q: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        q.push(lines[i].startsWith('> ') ? lines[i].slice(2) : lines[i].slice(1));
        i++;
      }
      out.push({ tag: 'blockquote', kids: linesToBlocks(q, depth + 1) });
      continue;
    }
    out.push({ tag: 'p', kids: lines[i] ? [lines[i]] : [] });
    i++;
  }
  return out;
}

/** True when the tree says more than its text: any formatting, link, list or quote. */
export function hasFormatting(nodes: RNode[]): boolean {
  return nodes.some((n) => typeof n !== 'string' && ((n.tag !== 'p' && n.tag !== 'br') || hasFormatting(n.kids)));
}

// ─────────────────────────────────────────────────────────── into a page

/** Build the tree as live nodes, with createElement and createTextNode only. */
export function toDom(doc: Document, nodes: RNode[]): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const add = (parent: Node, list: RNode[]) => {
    for (const n of list) {
      if (typeof n === 'string') { parent.appendChild(doc.createTextNode(n)); continue; }
      if (!(n.tag in TAG_OK)) continue;
      if (n.tag === 'a') {
        const href = safeHref(n.href);
        if (!href) { add(parent, n.kids); continue; }
        const a = doc.createElement('a');
        a.setAttribute('href', href);
        add(a, n.kids);
        parent.appendChild(a);
        continue;
      }
      const e = doc.createElement(n.tag);
      if (n.tag === 'p' && !n.kids.length) e.appendChild(doc.createElement('br'));
      else add(e, n.kids);
      parent.appendChild(e);
    }
  };
  add(frag, nodes);
  return frag;
}
