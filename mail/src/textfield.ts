// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The composer's text as plain text with a caret, whichever editor shows it.
//
// The body is a textarea (plain text) or a contenteditable (formatted,
// compose-format.ts). Snippets, signatures and Insert availability only ever
// put plain text in at a place, so they are written once, against this: a
// value, a selection in offsets, and a replace that the browser's own ⌘Z takes
// back (setting `value` or rebuilding nodes empties that history).
//
// In the formatted body an offset counts characters of `value`: a line per
// paragraph, list item or <br>, "> " before a quoted line. Those marks are not
// in the page, so a position inside one means the start of its line.

import { el } from './chrome.ts';

export interface Caret { left: number; top: number; bottom: number }

export interface TextField {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly isConnected: boolean;
  setSelectionRange(start: number, end: number): void;
  /** put `str` in place of start..end, as typing would: one undo takes it back */
  replace(start: number, end: number, str: string): void;
  focus(): void;
  /** where the caret at `pos` is drawn, in the viewport */
  caretRect(pos: number): Caret;
  on<K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void): void;
  /** null removes it */
  attr(name: string, value: string | null): void;
}

// ──────────────────────────────────────────────────────────── a textarea

/** Where the caret at `pos` is drawn: a mirror of the textarea with the same
 *  metrics, measured at a marker. */
function areaCaret(area: HTMLTextAreaElement, pos: number): Caret {
  const cs = getComputedStyle(area);
  const m = el('div');
  for (const p of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth',
    'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle',
    'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform'] as const) {
    (m.style as unknown as Record<string, string>)[p] = cs[p] as string;
  }
  m.style.position = 'fixed';
  m.style.visibility = 'hidden';
  m.style.whiteSpace = 'pre-wrap';
  m.style.overflowWrap = 'break-word';
  m.style.top = '0';
  m.style.left = '-9999px';
  m.textContent = area.value.slice(0, pos);
  const mark = el('span', '', '\u200b');
  m.append(mark);
  document.body.append(m);
  const r = area.getBoundingClientRect();
  const top = r.top + mark.offsetTop - area.scrollTop;
  const left = r.left + mark.offsetLeft - area.scrollLeft;
  const h = mark.offsetHeight || parseFloat(cs.lineHeight) || 18;
  m.remove();
  return { left, top, bottom: top + h };
}

export function areaField(area: HTMLTextAreaElement): TextField {
  return {
    get value() { return area.value; },
    get selectionStart() { return area.selectionStart; },
    get selectionEnd() { return area.selectionEnd; },
    get isConnected() { return area.isConnected; },
    setSelectionRange(a, b) { area.setSelectionRange(a, b); },
    replace(start, end, str) {
      const want = area.value.slice(0, start) + str + area.value.slice(end);
      if (area.isConnected && document.activeElement !== area) area.focus();
      if (document.activeElement === area && (start !== end || str)) {
        try {
          area.setSelectionRange(start, end);
          const done = str ? document.execCommand('insertText', false, str) : document.execCommand('delete', false);
          if (done && area.value === want) return;
        } catch { /* fall through */ }
        if (area.value === want) return;
      }
      area.setRangeText(str, start, end, 'end');
    },
    focus() { area.focus(); },
    caretRect: (pos) => areaCaret(area, pos),
    on(type, fn) { area.addEventListener(type, fn as EventListener); },
    attr(name, v) { if (v === null) area.removeAttribute(name); else area.setAttribute(name, v); },
  };
}

// ────────────────────────────────────────────────────── the formatted body

interface Seg { node: Text; at: number; len: number }
interface Line { from: number; text: number; to: number; segs: Seg[]; home: [Node, number] }

const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'BLOCKQUOTE']);

/** The body as lines of plain text, and where each character of them lives. */
function readLines(box: HTMLElement): { value: string; lines: Line[] } {
  const raw: Array<{ q: number; nodes: Text[]; home: [Node, number] }> = [];
  const block = (parent: Element, q: number) => {
    let cur: (typeof raw)[number] | null = null;
    const line = (n: Node, i: number) => { if (!cur) { cur = { q, nodes: [], home: [n, i] }; raw.push(cur); } return cur; };
    const inline = (n: Node, p: Node, i: number) => {
      if (n.nodeType === 3) { if ((n as Text).data) line(p, i).nodes.push(n as Text); return; }
      if (n.nodeType !== 1) return;
      if ((n as Element).tagName === 'BR') { line(p, i); cur = null; return; }   // ends its line; a last one adds none
      n.childNodes.forEach((c, k) => inline(c, n, k));
    };
    const had = raw.length;
    parent.childNodes.forEach((n, i) => {
      if (n.nodeType === 1 && BLOCK.has((n as Element).tagName)) {
        cur = null;
        block(n as Element, q + ((n as Element).tagName === 'BLOCKQUOTE' ? 1 : 0));
      } else inline(n, parent, i);
    });
    if (raw.length === had && parent !== box) raw.push({ q, nodes: [], home: [parent, 0] });
  };
  block(box, 0);
  let value = '';
  const lines = raw.map((r, k): Line => {
    if (k) value += '\n';
    const from = value.length;
    if (r.q) value += r.nodes.length ? '> '.repeat(r.q) : '> '.repeat(r.q).trimEnd();
    const text = value.length;
    const segs = r.nodes.map((node): Seg => {
      const at = value.length;
      value += node.data.replace(/[\u00a0\n]/g, ' ');
      return { node, at, len: node.data.length };
    });
    return { from, text, to: value.length, segs, home: r.home };
  });
  return { value, lines };
}

/** `fill` rebuilds the body from plain text: used only before it is on the page. */
export function richField(box: HTMLElement, fill: (text: string) => void): TextField {
  /** the selection it last had, for when the focus is on a button */
  let last: [number, number] | null = null;

  const point = (lines: Line[], pos: number): [Node, number] => {
    const l = lines.find((x) => pos <= x.to) ?? lines[lines.length - 1];
    if (!l) return [box, 0];
    const p = Math.max(pos, l.text);
    const seg = l.segs.find((s) => p <= s.at + s.len);
    return seg ? [seg.node, Math.max(0, p - seg.at)] : l.home;
  };
  const offset = (r: { value: string; lines: Line[] }, node: Node, off: number): number => {
    for (const l of r.lines) for (const s of l.segs) if (s.node === node) return s.at + Math.min(off, s.len);
    const child = node.childNodes[off] ?? null;
    let end = 0;
    for (const l of r.lines) {
      const first = l.segs[0]?.node ?? l.home[0];
      if (l.home[0] === node && l.home[1] === off && !l.segs.length) return l.text;
      if (child && (child === first || child.contains(first))) return l.text;
      // before the point: its end is the best answer so far
      for (const s of l.segs) {
        if (child && (child === s.node || child.contains(s.node))) return s.at;
        if (!child ? node.contains(s.node) : !!(child.compareDocumentPosition(s.node) & Node.DOCUMENT_POSITION_PRECEDING)) end = s.at + s.len;
      }
      if (!l.segs.length && node.contains(l.home[0]) && (!child || child.compareDocumentPosition(l.home[0]) & Node.DOCUMENT_POSITION_PRECEDING)) end = l.text;
    }
    return end;
  };
  const selection = (): [number, number] => {
    const s = getSelection();
    if (s && s.rangeCount && box.contains(s.anchorNode) && box.contains(s.focusNode)) {
      const r = readLines(box), g = s.getRangeAt(0);
      last = [offset(r, g.startContainer, g.startOffset), offset(r, g.endContainer, g.endOffset)];
    }
    return last ?? [readLines(box).value.length, readLines(box).value.length];
  };
  box.addEventListener('blur', () => { selection(); });

  const f: TextField = {
    get value() { return readLines(box).value; },
    get selectionStart() { return selection()[0]; },
    get selectionEnd() { return selection()[1]; },
    get isConnected() { return box.isConnected; },
    setSelectionRange(a, b) {
      last = [a, b];
      if (!box.isConnected) return;
      const { lines } = readLines(box);
      const p = point(lines, a), q = point(lines, b);
      getSelection()?.setBaseAndExtent(p[0], p[1], q[0], q[1]);
    },
    replace(start, end, str) {
      if (!box.isConnected) {
        const v = readLines(box).value;
        fill(v.slice(0, start) + str + v.slice(end));
        return;
      }
      if (start === end && !str) return;
      if (document.activeElement !== box) box.focus();
      f.setSelectionRange(start, end);
      if (str) document.execCommand('insertText', false, str); else document.execCommand('delete', false);
    },
    focus() {
      const at = selection();
      if (document.activeElement === box) return;
      box.focus();
      f.setSelectionRange(at[0], at[1]);
    },
    caretRect(pos) {
      const [n, o] = point(readLines(box).lines, pos);
      const r = document.createRange();
      r.setStart(n, o);
      r.collapse(true);
      let b = r.getClientRects()[0] ?? null;
      if (!b) b = ((n.nodeType === 1 ? n : n.parentElement) as Element).getBoundingClientRect();
      const h = Math.min(b.height || 18, 40);
      return { left: b.left, top: b.top, bottom: b.top + h };
    },
    on(type, fn) { box.addEventListener(type, fn as EventListener); },
    attr(name, v) { if (v === null) box.removeAttribute(name); else box.setAttribute(name, v); },
  };
  return f;
}

/** One field over two editors, of which `now()` is the one shown. */
export function eitherField(a: TextField, b: TextField, now: () => TextField): TextField {
  return {
    get value() { return now().value; },
    get selectionStart() { return now().selectionStart; },
    get selectionEnd() { return now().selectionEnd; },
    get isConnected() { return now().isConnected; },
    setSelectionRange(s, e) { now().setSelectionRange(s, e); },
    replace(s, e, str) { now().replace(s, e, str); },
    focus() { now().focus(); },
    caretRect: (pos) => now().caretRect(pos),
    on(type, fn) { a.on(type, fn); b.on(type, fn); },
    attr(name, v) { a.attr(name, v); b.attr(name, v); },
  };
}
