// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The composer's body: formatted (bold, italic, underline, links, lists,
// quotes) or plain text, the viewer's choice, remembered on this device.
//
// The formatted body is a contenteditable element, and markup from outside
// never reaches it as markup. A paste or a drop is cancelled; its HTML is
// parsed in a detached document (DOMParser: nothing in it loads or runs),
// read into richtext.ts's allowlisted tree, and inserted as that tree's own
// escaped HTML. A stored draft and a reply's quote take the same road. What
// the browser's editing itself leaves behind (a span with a style, a div for
// a new line) is cleaned in place after every input, and what is SENT is
// built again from the tree, never from the element's markup.
//
// Keys are commands (commands.ts): ⌘B, ⌘I, ⌘U, ⌘K, ⇧⌘7, ⇧⌘8, ⇧⌘9 are
// listed in the shortcut sheet and run only inside the formatted body. The
// body's keydown stops there, so an app-wide ⌘K (a command palette) never
// sees one typed in a message.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { appleKeys } from './commands.ts';
import { openDialog, icon, mem, type DialogAction } from './mail-ui.ts';
import { clean, isBlock, toHtml, toText, fromText, htmlDocument, hasFormatting, toDom, safeHref, linkFromInput, type RNode } from './richtext.ts';
import { areaField, richField, eitherField, type TextField } from './textfield.ts';
import './richtext.css';

const MODE_KEY = 'bento-mail-compose-format';
/** Paragraphs in one paste past which it goes in directly (see insertNodes). */
const BIG_PASTE = 200;

export interface BodyEditor {
  /** the toolbar and the body, to put in the composer */
  root: HTMLElement;
  plain(): boolean;
  /** the text/plain part */
  text(): string;
  /** the text/html part, or null in plain text */
  html(): string | null;
  /** what the person has written, to tell whether anything changed */
  snapshot(): string;
  /** the body as plain text with a caret, in either mode (snippets, signatures, availability) */
  field: TextField;
  /** put the caret at the start (a reply) */
  focusStart(): void;
  dispose(): void;
}

/** The formatted body that formatting commands act on: the one last focused. */
let active: RichBody | null = null;

interface RichBody {
  box: HTMLElement;
  run(what: Format): void;
  link(): void;
}

type Format = 'bold' | 'italic' | 'underline' | 'bulleted' | 'numbered' | 'quote';

const usable = (): boolean => !!active && active.box.isConnected;

/** The formatting commands. Listed in the shortcut sheet; their keys work
 *  only in a formatted body (see the body's keydown). */
export function registerFormatCommands(ctx: AppContext): void {
  const fmt = (id: string, label: () => string, shown: string, what: Format) =>
    ({ id, group: 'write' as const, label, shown, enabled: usable, run: () => active?.run(what) });
  ctx.commands.add(
    fmt('compose.bold', () => t('Bold'), '⌘B', 'bold'),
    fmt('compose.italic', () => t('Italic'), '⌘I', 'italic'),
    fmt('compose.underline', () => t('Underline'), '⌘U', 'underline'),
    { id: 'compose.link', group: 'write', label: () => t('Add a link'), shown: '⌘K', enabled: usable, run: () => active?.link() },
    fmt('compose.numbered', () => t('Numbered list'), '⇧⌘7', 'numbered'),
    fmt('compose.bulleted', () => t('Bulleted list'), '⇧⌘8', 'bulleted'),
    fmt('compose.quote', () => t('Quote'), '⇧⌘9', 'quote'),
  );
}

/** Which command a key pressed in the formatted body runs, if any. */
function commandFor(e: KeyboardEvent): string | null {
  if (!(e.metaKey || (e.ctrlKey && !appleKeys())) || e.altKey) return null;
  if (e.shiftKey) {
    return ({ Digit7: 'compose.numbered', Digit8: 'compose.bulleted', Digit9: 'compose.quote' } as Record<string, string>)[e.code] ?? null;
  }
  const by: Record<string, string> = { b: 'compose.bold', i: 'compose.italic', u: 'compose.underline', k: 'compose.link' };
  // the letter as typed; on a keyboard that types no Latin letters there
  // (Cyrillic, Greek), the key in the B, I, U or K place
  const key = e.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return by[key] ?? null;
  const m = /^Key([BIUK])$/.exec(e.code);
  return m ? by[m[1].toLowerCase()] : null;
}

/** Outside HTML, read through the allowlist. Parsed in a detached document:
 *  no image in it is fetched, no script in it runs. */
export function readOutside(html: string): { nodes: RNode[]; droppedMedia: number } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const r = clean(doc.body);
  return { nodes: r.nodes, droppedMedia: r.droppedMedia };
}

export function mountBodyEditor(ctx: AppContext, init: { text: string; html?: string }): BodyEditor {
  const root = el('div', 'mv-rt');
  const bar = el('div', 'mv-rt-bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('Formatting'));
  const area = el('textarea', 'mv-input mv-compose-text');
  area.setAttribute('aria-label', t('Message'));
  const box = el('div', 'mv-compose-text mv-rt-body');
  box.contentEditable = 'true';
  box.tabIndex = 0;
  box.spellcheck = true;
  box.setAttribute('role', 'textbox');
  box.setAttribute('aria-multiline', 'true');
  box.setAttribute('aria-label', t('Message'));

  let plain = init.html ? false : mem.get(MODE_KEY) === 'plain';
  let saved: Range | null = null;

  const tree = (): RNode[] => clean(box, { collapse: false }).nodes;
  const setTree = (nodes: RNode[]) => {
    box.replaceChildren(toDom(document, nodes.length ? nodes : [{ tag: 'p', kids: [] }]));
  };

  // ── the formatted body's own hygiene

  const within = (n: Node | null): boolean => !!n && (n === box || box.contains(n));
  const keep = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'A', 'UL', 'OL', 'LI', 'P', 'BR', 'BLOCKQUOTE']);
  /** What editing left that the allowlist does not have: unwrapped or
   *  renamed in place, with the caret kept where it was. */
  const tidy = () => {
    const sel = getSelection();
    const a = sel && within(sel.anchorNode) ? [sel.anchorNode!, sel.anchorOffset, sel.focusNode!, sel.focusOffset] as const : null;
    let moved = false;
    for (const n of Array.from(box.querySelectorAll('*'))) {
      if (!n.isConnected) continue;
      const tag = n.tagName;
      for (const at of Array.from(n.attributes)) {
        if (tag === 'A' && at.name === 'href') continue;
        n.removeAttribute(at.name);
      }
      if (tag === 'A' && !safeHref(n.getAttribute('href'))) { n.replaceWith(...Array.from(n.childNodes)); moved = true; continue; }
      if (keep.has(tag)) continue;
      if (tag === 'DIV') {
        const p = document.createElement('p');
        p.append(...Array.from(n.childNodes));
        n.replaceWith(p);
      } else if (/^(?:IMG|SCRIPT|STYLE|IFRAME|OBJECT|EMBED|SVG|VIDEO|AUDIO|PICTURE|SOURCE|LINK|META)$/i.test(tag)) {
        n.remove();
      } else {
        n.replaceWith(...Array.from(n.childNodes));
      }
      moved = true;
    }
    if (moved && a && sel && a[0].isConnected && a[2].isConnected) {
      try { sel.setBaseAndExtent(a[0], a[1], a[2], a[3]); } catch { /* the caret's node changed size */ }
    }
  };

  const insertNodes = (nodes: RNode[]) => {
    // one pasted paragraph joins the line it lands in
    const only = nodes.length === 1 && typeof nodes[0] !== 'string' && nodes[0].tag === 'p' ? nodes[0].kids : nodes;
    // The editor's own insertion keeps ⌘Z, but it slows with the square of
    // the paragraphs it adds (5,000 took half a minute). A long paste is put
    // in directly: the same allowlisted nodes, without an undo step.
    if (only.filter(isBlock).length > BIG_PASTE) { insertDirect(only); tidy(); return; }
    const html = toHtml(only, { editor: true });
    if (html) document.execCommand('insertHTML', false, html);
    tidy();
  };

  /** Nodes in at the caret, the caret's line split around them. */
  const insertDirect = (nodes: RNode[]) => {
    const frag = toDom(document, nodes);
    const last = frag.lastChild;
    const s = getSelection();
    const r = s && s.rangeCount && within(s.getRangeAt(0).startContainer) ? s.getRangeAt(0) : null;
    let top: Node | null = r ? r.startContainer : null;
    while (top && top !== box && top.parentNode !== box) top = top.parentNode;
    if (!r || !top || top === box) {
      r?.deleteContents();
      box.append(frag);
    } else {
      r.deleteContents();
      const tailRange = document.createRange();
      tailRange.setStart(r.startContainer, r.startOffset);
      tailRange.setEndAfter(top);
      const tail = tailRange.extractContents();
      const empty = (n: Node | null) => !!n && !n.textContent && !(n as Element).querySelector?.('a, li');
      (top as ChildNode).after(frag, tail);
      for (const n of Array.from(tail.childNodes)) if (empty(n)) n.parentNode?.removeChild(n);
      if (empty(top)) (top as ChildNode).remove();
      // what the split left behind after the paste, if it is empty
      const next = last?.nextSibling ?? null;
      if (next && empty(next)) next.parentNode?.removeChild(next);
    }
    if (last && last.isConnected && s) {
      const c = document.createRange();
      c.selectNodeContents(last);
      c.collapse(false);
      s.removeAllRanges(); s.addRange(c);
    }
    if (!box.firstChild) setTree([]);
  };

  /** A paste or a drop: never the browser's own insertion. */
  const takeOutside = (dt: DataTransfer | null) => {
    if (!dt) return;
    const html = dt.getData('text/html');
    const text = dt.getData('text/plain');
    if (html.trim()) {
      const r = readOutside(html);
      insertNodes(r.nodes);
      if (r.droppedMedia) ctx.toast(t('Pictures in what you pasted were left out.'));
    } else if (text) {
      // a line a paragraph, as typed; a long text the direct way (insertNodes)
      const lines = text.replace(/\r\n?/g, '\n').split('\n');
      if (lines.length > BIG_PASTE) insertNodes(lines.map((l): RNode => ({ tag: 'p', kids: l ? [l] : [] })));
      else document.execCommand('insertText', false, text);
    }
  };

  box.addEventListener('paste', (e) => { e.preventDefault(); takeOutside(e.clipboardData); });
  // A drag that starts in the text moves words within it. Its drop takes the
  // same road as any other (read through the allowlist and inserted), and then
  // the words leave where they were. The browser's own drop never runs, so a
  // flag left over from a lost dragend can only ever move text, never let
  // markup in.
  let dragFrom: Range | null = null;
  box.addEventListener('dragstart', () => {
    const s = getSelection();
    dragFrom = s && s.rangeCount && !s.isCollapsed && within(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
  });
  box.addEventListener('dragend', () => { dragFrom = null; });
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    const from = dragFrom;
    dragFrom = null;
    const doc = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null };
    const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (r && within(r.startContainer)) { const s = getSelection(); s?.removeAllRanges(); s?.addRange(r); }
    // dropped back into the words it came from: nothing moves
    if (from && r && from.isPointInRange(r.startContainer, r.startOffset)) return;
    takeOutside(e.dataTransfer);
    // a move, not a copy (⌥ or Ctrl held copies, as everywhere else): the
    // source range followed the insertion, so it still holds the dragged words
    if (from && !from.collapsed && within(from.startContainer) && !(e.altKey || e.ctrlKey)) {
      const s = getSelection();
      s?.removeAllRanges(); s?.addRange(from);
      document.execCommand('delete');
      tidy();
    }
  });
  // a second lock: an insertion from outside that did not come as a paste or drop event
  box.addEventListener('beforeinput', (e) => {
    if (/^insertFrom(?:Paste|Drop|PasteAsQuotation)$/.test(e.inputType)) e.preventDefault();
  });
  box.addEventListener('input', tidy);
  box.addEventListener('focus', () => {
    active = body;
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, 'false'); } catch { /* old engine */ }
  });
  box.addEventListener('keydown', (e) => {
    const id = commandFor(e);
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();          // an app-wide ⌘K never sees one typed here
    active = body;
    ctx.commands.run(id);
  });
  const remember = () => {
    const s = getSelection();
    if (s && s.rangeCount && within(s.anchorNode)) saved = s.getRangeAt(0).cloneRange();
    paint();
  };
  document.addEventListener('selectionchange', remember);

  /** Focus the body with the selection it last had. */
  const resume = () => {
    const s = getSelection();
    // a live selection in the body wins: selectionchange is late, so `saved`
    // can be a key press behind
    if (document.activeElement === box && s && s.rangeCount && within(s.anchorNode)) return;
    box.focus();
    if (saved && s && within(saved.startContainer) && saved.startContainer.isConnected) { s.removeAllRanges(); s.addRange(saved); }
  };

  const closest = (tag: string): HTMLElement | null => {
    const s = getSelection();
    let n: Node | null = s?.anchorNode ?? null;
    while (n && n !== box) {
      if (n.nodeType === 1 && (n as Element).tagName === tag) return n as HTMLElement;
      n = n.parentNode;
    }
    return null;
  };

  const run = (what: Format) => {
    resume();
    if (what === 'quote') {
      const q = closest('BLOCKQUOTE');
      if (q) q.replaceWith(...Array.from(q.childNodes));
      else document.execCommand('formatBlock', false, 'blockquote');
    } else {
      const cmd = { bold: 'bold', italic: 'italic', underline: 'underline', bulleted: 'insertUnorderedList', numbered: 'insertOrderedList' }[what];
      document.execCommand(cmd, false);
    }
    tidy();
    paint();
  };

  const link = () => {
    resume();
    const s = getSelection();
    const range = s && s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    const existing = closest('A');
    const url = el('input', 'mv-input');
    url.type = 'text'; url.spellcheck = false; url.autocomplete = 'off';
    url.placeholder = t('https://example.com or name@example.com');
    url.setAttribute('aria-label', t('Link address'));
    url.value = existing?.getAttribute('href')?.replace(/^mailto:/, '') ?? '';
    url.dataset.autofocus = '';
    const label = el('input', 'mv-input');
    label.type = 'text'; label.autocomplete = 'off';
    label.placeholder = t('Text to show');
    label.setAttribute('aria-label', t('Text to show'));
    const needsLabel = !existing && (!range || range.collapsed);
    const err = el('div', 'mv-field-err');
    const selectAll = (n: Node) => {
      const r = document.createRange();
      r.selectNodeContents(n);
      const sel = getSelection();
      sel?.removeAllRanges(); sel?.addRange(r);
    };
    let done = false;
    const back = (then: () => void) => { done = true; setTimeout(() => {
      box.focus();
      const sel = getSelection();
      if (range && sel && within(range.startContainer)) { sel.removeAllRanges(); sel.addRange(range); }
      then();
      tidy();
      paint();
    }, 0); };
    const apply = (): void | false => {
      const href = linkFromInput(url.value);
      if (!href) {
        err.textContent = t('Use a web address that starts with https://, or a mail address.');
        url.focus();
        return false;
      }
      back(() => {
        // through the editor's own commands, so ⌘Z takes the change back
        if (existing && existing.isConnected) { selectAll(existing); document.execCommand('createLink', false, href); return; }
        const sel = getSelection();
        if (sel && !sel.isCollapsed) { document.execCommand('createLink', false, href); return; }
        const shown = label.value.trim() || url.value.trim();
        insertNodes([{ tag: 'a', href, kids: [shown] }]);
      });
    };
    const submit = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); if (apply() !== false) dlg.close(); } };
    url.addEventListener('keydown', submit);
    label.addEventListener('keydown', submit);
    const actions: DialogAction[] = [];
    if (existing) {
      actions.push({
        label: t('Remove link'),
        run: () => { back(() => { if (existing.isConnected) { selectAll(existing); document.execCommand('unlink'); } }); },
      });
    }
    actions.push({ label: existing ? t('Save link') : t('Add link'), kind: 'primary', run: apply });
    const dlg = openDialog({
      title: existing ? t('Edit link') : t('Add a link'), cls: 'mv-linkdlg',
      // closed without a link: the text keeps the selection it had
      onClose: () => { if (!done) back(() => {}); },
      body: needsLabel ? [url, label, err] : [url, err],
      actions,
    });
  };

  const body: RichBody = { box, run, link };

  // ── the toolbar

  const buttons: Array<[HTMLButtonElement, string | null]> = [];
  const tool = (cls: string, tip: string, cmd: string, content: Node, state: string | null) => {
    const b = el('button', `mv-btn mv-iconbtn mv-rt-btn ${cls}`);
    b.type = 'button';
    const key = ctx.commands.keyText(cmd);
    b.title = key ? `${tip} (${key})` : tip;
    b.setAttribute('aria-label', tip);
    b.append(content);
    // keep the body's selection; act on the click, never on the press
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { active = body; ctx.commands.run(cmd); });
    if (state) b.setAttribute('aria-pressed', 'false');
    buttons.push([b, state]);
    return b;
  };
  const letter = (s: string, cls: string) => el('span', `mv-rt-letter ${cls}`, s);
  const svg = (paths: string[]) => {
    const g = icon('none', 16);
    for (const d of paths) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      g.append(p);
    }
    return g;
  };
  const fmtTools = el('div', 'mv-rt-group');
  fmtTools.append(
    tool('', t('Bold'), 'compose.bold', letter('B', 'mv-rt-b'), 'bold'),
    tool('', t('Italic'), 'compose.italic', letter('I', 'mv-rt-i'), 'italic'),
    tool('', t('Underline'), 'compose.underline', letter('U', 'mv-rt-u'), 'underline'),
    tool('', t('Add a link'), 'compose.link', icon('link', 16), null),
    tool('', t('Bulleted list'), 'compose.bulleted', svg(['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01']), 'insertUnorderedList'),
    tool('', t('Numbered list'), 'compose.numbered', svg(['M10 6h10', 'M10 12h10', 'M10 18h10', 'M4 5l1.5-1v5', 'M3.5 13.5c0-1 2.5-1 2.5 0S3.5 16 3.5 17H6']), 'insertOrderedList'),
    tool('', t('Quote'), 'compose.quote', svg(['M4 5v14', 'M9 8h11', 'M9 12h11', 'M9 16h7']), 'quote'),
  );
  const toggle = el('button', 'mv-btn mv-rt-mode');
  toggle.type = 'button';
  toggle.textContent = t('Plain text');
  toggle.title = t('Write without formatting');
  toggle.addEventListener('click', () => switchMode(!plain));
  bar.append(fmtTools, toggle);

  function paint() {
    toggle.setAttribute('aria-pressed', String(plain));
    fmtTools.hidden = plain;
    if (plain || document.activeElement !== box) return;
    for (const [b, state] of buttons) {
      if (!state) continue;
      let on = false;
      if (state === 'quote') on = !!closest('BLOCKQUOTE');
      else { try { on = document.queryCommandState(state); } catch { on = false; } }
      b.setAttribute('aria-pressed', String(on));
    }
  }

  const show = () => {
    // below the text, as in most mail programs: Tab goes from Subject to the text
    root.replaceChildren(plain ? area : box, bar);
    paint();
  };

  function switchMode(toPlain: boolean) {
    if (toPlain === plain) return;
    const go = () => {
      if (toPlain) area.value = toText(tree());
      else setTree(fromText(area.value));
      plain = toPlain;
      mem.set(MODE_KEY, plain ? 'plain' : 'rich');
      show();
      (plain ? area : box).focus();
    };
    if (toPlain && hasFormatting(tree())) {
      openDialog({
        title: t('Write in plain text?'),
        body: [el('p', 'mv-dialog-text', t('Bold, italic, links, lists and quotes become plain text marks, like *bold* and "> ".'))],
        actions: [{ label: t('Plain text'), kind: 'primary', run: () => { setTimeout(go, 0); } }],
      });
      return;
    }
    go();
  }

  // ── what it starts with

  if (plain) area.value = init.text;
  else setTree(init.html ? readOutside(init.html).nodes : fromText(init.text));
  show();

  const asArea = areaField(area), asRich = richField(box, (s) => setTree(fromText(s)));
  return {
    root,
    field: eitherField(asArea, asRich, () => (plain ? asArea : asRich)),
    plain: () => plain,
    text: () => (plain ? area.value.replace(/\r\n?/g, '\n') : toText(tree())),
    // a message with no formatting stays one text/plain part
    html: () => {
      if (plain) return null;
      const nodes = tree();
      return hasFormatting(nodes) ? htmlDocument(nodes) : null;
    },
    snapshot: () => (plain ? `p:${area.value}` : `r:${toHtml(tree())}`),
    focusStart() {
      const target = plain ? area : box;
      target.focus();
      if (plain) { area.setSelectionRange(0, 0); area.scrollTop = 0; return; }
      const s = getSelection();
      const first = box.firstChild ?? box;
      s?.setBaseAndExtent(first, 0, first, 0);
      box.scrollTop = 0;
    },
    dispose() {
      document.removeEventListener('selectionchange', remember);
      if (active === body) active = null;
    },
  };
}
