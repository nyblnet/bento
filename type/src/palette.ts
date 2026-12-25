// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Find any command by name, and insert by typing.
//
// TWO SURFACES, ONE LIST.
//
//  · The command palette (⇧⌘P): every command the app has — the bar's tools,
//    the Insert menu, the ⋯ menu, the paragraph styles, save and print —
//    searched by name. Word's "Tell me", Docs' tool finder, slides' ⌘K. In
//    this app ⌘K is the link editor, which every word processor agrees on, so
//    the palette takes the chord code editors gave it.
//  · The "/" menu: "/" typed at the START of a block opens the inserts that
//    make sense there — headings, lists, a table, a picture, a formula, a
//    citation, contents, a page break — filtered as you keep typing. What
//    Notion and Craft taught people, without a toolbar trip.
//
// THE LIST IS BUILT WHEN IT OPENS, never at import. Features register
// themselves as registry.ts imports them, so a list read at this module's load
// would miss everything imported after it; and labels are thunks that must be
// resolved in the viewer's locale, which is not known yet at import.
//
// THE EDITOR IS NOT EDITED. The "/" menu listens on the editor's host for the
// input the editor has already turned into model text, so it reads the model,
// not the DOM. Keys the menu owns while it is open (↑ ↓ Enter Tab Esc) are
// taken in the capture phase, before the editor's own handler sees them.
// Nothing here runs during an IME composition: Enter there ends the
// composition, and a "/" typed through an IME is a character, not a command.
//
// ONE UNDO STEP. Running "/table" removes the "/table" text and then inserts
// the table. The removal is committed WITHOUT an undo snapshot of its own, so
// the command's step begins from the clean paragraph: one ⌘Z takes the
// document back to the empty paragraph, not to a paragraph holding "/table" —
// which would be the one state nobody wants back.

import './palette.css';
import { tools, menuItems, keys, registerMenuItem, registerReady, text as labelText, type FeatureContext, chromeCommands } from './features.ts';
import { t } from './i18n.ts';
import { spliceText, type BlockKind } from './model.ts';
import { commentsOnEdit } from './comments.ts';
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts';
import { rank, pushRecent, splitKeys, slashOpensAt, type Entry } from './palettematch.ts';

export interface Command extends Entry {
  /** a section name shown faintly at the row's end */
  group: string;
  keys?: string;
  /** offered in the "/" menu too */
  slash?: boolean;
  /** inline SVG from icons.ts, when the source registered one */
  icon?: string;
  run(ctx: FeatureContext): void;
}

const RECENT = 'bento-type-cmd-recent';
const recent = (): string[] => { const r = lsJson<unknown>(RECENT, []); return Array.isArray(r) ? r.filter(x => typeof x === 'string') : []; };
const remember = (id: string) => { lsSetJson(RECENT, pushRecent(recent(), id)); };

const STYLES: Array<[BlockKind, () => string, string, string]> = [
  ['para', () => t('Body'), 'Body', 'paragraph normal text p'],
  ['h1', () => t('Heading 1'), 'Heading 1', 'h1 title'],
  ['h2', () => t('Heading 2'), 'Heading 2', 'h2 subtitle'],
  ['h3', () => t('Heading 3'), 'Heading 3', 'h3'],
  ['quote', () => t('Quote'), 'Quote', 'blockquote'],
  ['ul', () => t('Bulleted list'), 'Bulleted list', 'bullet ul unordered'],
  ['ol', () => t('Numbered list'), 'Numbered list', 'ol ordered numbers'],
];

/** Their keys (shortcuts.ts). */
const STYLE_HINT: Partial<Record<BlockKind, string>> = { para: '⌥⌘0', h1: '⌥⌘1', h2: '⌥⌘2', h3: '⌥⌘3', ol: '⇧⌘7', ul: '⇧⌘8' };

/** Aliases for the inserts other tools call by another name. */
const ALIAS: Record<string, string> = {
  image: 'image photo img figure',
  table: 'grid',
  math: 'equation latex inline',
  'math-display': 'latex display',
  cite: 'reference source bibliography',
  toc: 'table of contents toc',
  xref: 'reference link to',
  embed: 'chart deck slides dash',
  field: 'variable merge',
};

/** Every command, read from the registry NOW. */
export function commands(_ctx: FeatureContext): Command[] {
  const out: Command[] = [];
  const seen = new Set<string>();
  const add = (c: Command) => { if (!seen.has(c.id)) { seen.add(c.id); out.push(c); } };
  const style = t('Style');

  for (const [kind, label, source, alias] of STYLES) {
    add({ id: `style:${kind}`, label: label(), source, alias, keys: STYLE_HINT[kind], group: style, slash: kind !== 'para',
          run: c => c.editor.setKind(kind) });
  }
  for (const group of ['insert', 'format', 'review', 'right'] as const) {
    const name = group === 'insert' ? t('Insert') : group === 'review' ? t('Review') : '';
    for (const spec of tools(group)) {
      const { label, keys: k } = splitKeys(labelText(spec.label ?? spec.title));
      // the title carries the shortcut even when a short label is shown
      const fromTitle = splitKeys(labelText(spec.title)).keys;
      add({ id: `tool:${spec.id}`, label, keys: k ?? fromTitle, group: name, icon: spec.icon,
            alias: ALIAS[spec.id], slash: group === 'insert', run: c => spec.run(c) });
    }
  }
  // The page break has a key and no button; its key spec is the one way in.
  const pageBreak = keys().find(k => k.key === 'enter' && k.mod && !k.shift && !k.alt && !k.ctrl);
  if (pageBreak) {
    add({ id: 'key:page-break', label: t('Page break'), source: 'Page break', alias: 'new page',
          keys: '⌘↵', group: t('Insert'), slash: true, run: c => pageBreak.run(c) });
  }
  for (const spec of menuItems()) {
    if (spec.id === 'command-palette') continue;
    const { label, keys: k } = splitKeys(labelText(spec.label));
    add({ id: `menu:${spec.id}`, label, keys: k, group: '', icon: spec.icon, run: c => spec.run(c) });
  }
  // The app's own actions, through its scripting surface (PLATFORM §7) — the
  // one interface to the chrome that does not move when the bar is rearranged.
  const app = (window as unknown as { bento?: { save?: (p?: boolean) => unknown; print?: () => void } }).bento;
  if (app?.save) add({ id: 'app:save', label: t('Save'), keys: '⌘S', group: '', run: () => { void app.save!(false); } });
  if (app?.print) add({ id: 'app:print', label: t('Print or PDF…'), alias: 'pdf', keys: '⌘P', group: '', run: () => app.print!() });
  add({ id: 'app:undo', ...splitKeys(t('Undo (⌘Z)')), group: '',
        run: c => { c.store.undo(); c.refresh(); } });
  add({ id: 'app:redo', ...splitKeys(t('Redo (⇧⌘Z)')), group: '',
        run: c => { c.store.redo(); c.refresh(); } });
  for (const c of chromeCommands()) {
    add({ id: `app:${c.id}`, label: c.label, keys: c.keys, icon: c.icon, group: '', run: () => c.run() });
  }
  // "insert table" and "style heading" find their rows: the section name is
  // the word a person reaches for before the thing's own name
  for (const c of out) if (c.group) c.alias = `${c.group} ${c.label}${c.alias ? ` ${c.alias}` : ''}`;
  return out;
}

// ─────────────────────────────────────────────────────────────── shared UI

let ctxRef: FeatureContext | null = null;
let seq = 0;

function row(c: Command, id: string, selected: boolean): HTMLLIElement {
  const li = document.createElement('li');
  li.id = id;
  li.setAttribute('role', 'option');
  li.setAttribute('aria-selected', String(selected));
  li.dataset.cmd = c.id;
  const ico = document.createElement('span');
  ico.className = 't-pal-ico';
  ico.setAttribute('aria-hidden', 'true');
  // icons.ts SVG is the app's own constant markup, never document content
  if (c.icon) ico.innerHTML = c.icon;
  const name = document.createElement('span');
  name.className = 't-pal-name';
  name.textContent = c.label;
  li.append(ico, name);
  if (c.group) {
    const g = document.createElement('span');
    g.className = 't-pal-group';
    g.textContent = c.group;
    li.appendChild(g);
  }
  if (c.keys) {
    const k = document.createElement('kbd');
    k.textContent = c.keys;
    li.appendChild(k);
  }
  return li;
}

// ─────────────────────────────────────────────────────────── the palette

let closePalette: ((restore: boolean) => void) | null = null;

export function openPalette(ctx: FeatureContext): void {
  if (closePalette) { closePalette(true); return; }
  closeSlash();
  const all = commands(ctx);
  const caret = ctx.editor.caret();
  const opener = document.activeElement as HTMLElement | null;
  const base = `t-pal-${++seq}`;

  const overlay = document.createElement('div');
  overlay.className = 't-pal-overlay';
  overlay.setAttribute('data-bento-transient', '');
  const box = document.createElement('div');
  box.className = 't-pal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', t('Command palette'));
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 't-pal-input';
  input.placeholder = t('Type a command…');
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', `${base}-list`);
  input.setAttribute('aria-label', t('Command palette'));
  const list = document.createElement('ul');
  list.className = 't-pal-list';
  list.id = `${base}-list`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', t('Command palette'));
  box.append(input, list);
  overlay.appendChild(box);

  let shown: Command[] = [];
  let at = 0;
  const paint = () => {
    shown = rank(all, input.value, recent());
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.replaceChildren(...shown.map((c, i) => {
      const li = row(c, `${base}-${i}`, i === at);
      li.addEventListener('pointerdown', e => { e.preventDefault(); runAt(i); });
      li.addEventListener('pointermove', () => { if (at !== i) { at = i; mark(); } });
      return li;
    }));
    if (!shown.length) {
      const li = document.createElement('li');
      li.className = 't-pal-empty';
      li.textContent = t('No matching command');
      list.appendChild(li);
    }
    mark();
  };
  const mark = () => {
    list.querySelectorAll('[role=option]').forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
    if (shown.length) input.setAttribute('aria-activedescendant', `${base}-${at}`);
    else input.removeAttribute('aria-activedescendant');
    (list.children[at] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
  };
  // Back to the document at the caret it was opened from — a model position,
  // so it survives anything the palette's own painting did to the selection.
  const backToText = () => {
    if (caret && ctx.editor.host.isConnected) {
      ctx.editor.host.focus({ preventScroll: true });
      ctx.editor.setCaret(caret);
    } else if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const close = (restore: boolean) => {
    overlay.remove();
    closePalette = null;
    if (restore) backToText();
  };
  closePalette = close;
  const runAt = (i: number) => {
    const c = shown[i];
    if (!c) return;
    close(true);              // the caret first: inserts act at it
    remember(c.id);
    c.run(ctx);
  };
  input.addEventListener('input', () => { at = 0; paint(); });
  input.addEventListener('keydown', e => {
    e.stopPropagation();      // the editor's and the app's keys stay out
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); at = (at + 1) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = (at - 1 + shown.length) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); runAt(at); }
    else if (e.key === 'Tab') e.preventDefault();          // focus stays in the dialog
  });
  input.addEventListener('blur', () => setTimeout(() => {
    if (closePalette === close && !box.contains(document.activeElement)) close(false);
  }, 0));
  overlay.addEventListener('pointerdown', e => { if (e.target === overlay) { e.preventDefault(); close(true); } });
  document.body.appendChild(overlay);
  paint();
  input.focus();
}

// ⇧⌘P / Ctrl+Shift+P. Taken in the capture phase at load — ahead of main.ts's
// window listeners — and stopped there, because main.ts's print handler reads
// any ⌘ with a "p" and would print over the palette.
const isPaletteKey = (e: KeyboardEvent) =>
  (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.code === 'KeyP' || e.key.toLowerCase() === 'p');
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', e => {
    if (!isPaletteKey(e) || !ctxRef || e.isComposing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openPalette(ctxRef);
  }, true);
}

registerMenuItem({
  id: 'command-palette',
  label: () => t('Find a command…'),
  order: 1,
  run: ctx => openPalette(ctx),
});

// ─────────────────────────────────────────────────────────── the "/" menu

/** Block kinds a "/" may open the menu in. A cell or caption takes no block insert. */
const SLASH_KINDS = new Set<BlockKind>(['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol']);

interface SlashState {
  readonly block: string;
  /** offset of the "/" */
  readonly start: number;
  query: string;
  at: number;
  shown: Command[];
  all: Command[];
  el: HTMLElement;
  list: HTMLElement;
  base: string;
}
let slash: SlashState | null = null;
let composing = false;

function closeSlash(): void {
  if (!slash) return;
  slash.el.remove();
  const host = ctxRef?.editor.host;
  if (host) {
    host.removeAttribute('aria-activedescendant');
    host.removeAttribute('aria-controls');
    host.removeAttribute('aria-expanded');
  }
  slash = null;
}

function caretRect(host: HTMLElement): DOMRect | null {
  const sel = getSelection();
  if (!sel?.rangeCount) return null;
  const r = sel.getRangeAt(0).cloneRange();
  r.collapse(false);
  const rects = r.getClientRects();
  if (rects.length) return rects[rects.length - 1];
  // an empty line has no text rect; its element does
  let n: Node | null = r.startContainer;
  while (n && n !== host && n.nodeType !== 1) n = n.parentNode;
  return n && n.nodeType === 1 ? (n as Element).getBoundingClientRect() : null;
}

function place(el: HTMLElement, host: HTMLElement) {
  const r = caretRect(host);
  if (!r) return;
  const w = el.offsetWidth || 280, h = el.offsetHeight || 300;
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  let top = r.bottom + 6;
  if (top + h > vh - 8 && r.top - h - 6 > 8) top = r.top - h - 6;      // flip above
  const left = Math.max(8, Math.min(r.left - 8, vw - w - 8));
  el.style.top = `${Math.round(top)}px`;
  el.style.left = `${Math.round(left)}px`;
}

function paintSlash(): void {
  const s = slash;
  if (!s) return;
  s.shown = rank(s.all, s.query, recent());
  s.at = Math.min(s.at, Math.max(0, s.shown.length - 1));
  s.list.replaceChildren(...s.shown.map((c, i) => {
    const li = row(c, `${s.base}-${i}`, i === s.at);
    // mousedown, not click: a click would take the focus (and the caret) away
    li.addEventListener('mousedown', e => { e.preventDefault(); s.at = i; chooseSlash(); });
    li.addEventListener('mousemove', () => { if (s.at !== i) { s.at = i; markSlash(); } });
    return li;
  }));
  markSlash();
  const host = ctxRef?.editor.host;
  if (host) place(s.el, host);
}

function markSlash(): void {
  const s = slash;
  if (!s) return;
  s.list.querySelectorAll('[role=option]').forEach((li, i) => li.setAttribute('aria-selected', String(i === s.at)));
  const host = ctxRef?.editor.host;
  if (host && s.shown.length) host.setAttribute('aria-activedescendant', `${s.base}-${s.at}`);
  (s.list.children[s.at] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
}

function openSlash(ctx: FeatureContext, block: string, start: number): void {
  closeSlash();
  const all = commands(ctx).filter(c => c.slash);
  if (!all.length) return;
  const base = `t-slash-${++seq}`;
  const el = document.createElement('div');
  el.className = 't-slash';
  el.setAttribute('data-bento-transient', '');
  const list = document.createElement('ul');
  list.className = 't-pal-list';
  list.id = `${base}-list`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', t('Insert'));
  el.appendChild(list);
  document.body.appendChild(el);
  // held: a peer can type before the “/” while the list is open
  const mark = ctx.editor.range(block, start, start + 1);
  slash = { get block() { return mark.id; }, get start() { return mark.from; }, query: '', at: 0, shown: [], all, el, list, base };
  const host = ctx.editor.host;
  host.setAttribute('aria-controls', list.id);
  host.setAttribute('aria-expanded', 'true');
  paintSlash();
}

/** Re-read the "/query" from the MODEL after an edit, and close if it is gone. */
function followSlash(ctx: FeatureContext): void {
  const s = slash;
  if (!s) return;
  const c = ctx.editor.caret();
  const b = ctx.store.block(s.block);
  if (!c || !b || c.id !== s.block || c.to !== undefined || c.at <= s.start || b.text[s.start] !== '/') { closeSlash(); return; }
  const q = b.text.slice(s.start + 1, c.at);
  if (q.length > 40 || /\n/.test(q)) { closeSlash(); return; }
  s.query = q;
  s.at = 0;
  paintSlash();
  // a space with nothing matching means the "/" was prose after all
  if (/\s/.test(q) && !s.shown.length) closeSlash();
}

function chooseSlash(): void {
  const s = slash, ctx = ctxRef;
  if (!s || !ctx) return;
  const cmd = s.shown[s.at];
  if (!cmd) { closeSlash(); return; }
  closeSlash();
  const b = ctx.store.block(s.block);
  const c = ctx.editor.caret();
  if (b && b.text[s.start] === '/') {
    const end = c && c.id === s.block ? Math.max(s.start + 1, c.at) : s.start + 1 + s.query.length;
    const next = spliceText(b, s.start, end - s.start, '');
    // No snapshot of its own (see the header): the command's undo step starts
    // from the clean paragraph, so ⌘Z never brings "/table" back.
    ctx.store.commit(d => {
      const i = d.body.findIndex(x => x.id === s.block);
      if (i < 0) return;
      const prev = d.body[i];
      d.body[i] = next;
      commentsOnEdit(d, s.block, prev.text, next.text);
    }, { scope: { block: s.block }, undoable: false });
    ctx.store.breakRun();
    ctx.editor.render();
    ctx.editor.setCaret({ id: s.block, at: s.start });
  }
  remember(cmd.id);
  cmd.run(ctx);
}

registerReady(ctx => {
  ctxRef = ctx;
  const host = ctx.editor.host;
  host.addEventListener('compositionstart', () => { composing = true; closeSlash(); });
  host.addEventListener('compositionend', () => { composing = false; });
  // AFTER the editor's own input handler (registered in its constructor), so
  // the model already holds what was typed.
  host.addEventListener('input', e => {
    const ie = e as InputEvent;
    if (composing || ie.isComposing) return;
    if (slash) { followSlash(ctx); return; }
    if (ie.inputType !== 'insertText' || ie.data !== '/') return;
    if (ctx.store.locked) return;
    const c = ctx.editor.caret();
    if (!c || c.to !== undefined || c.at < 1) return;
    const b = ctx.store.block(c.id);
    if (!b || !SLASH_KINDS.has(b.kind) || !slashOpensAt(b.text, c.at - 1)) return;
    // not inside code, where "/" is a path or a comment
    if ((b.marks ?? []).some(m => m.t === 'code' && m.from <= c.at - 1 && m.to >= c.at - 1)) return;
    openSlash(ctx, c.id, c.at - 1);
  });
  host.addEventListener('keydown', e => {
    const s = slash;
    if (!s || e.isComposing || e.keyCode === 229) return;
    const n = Math.max(1, s.shown.length);
    if (e.key === 'ArrowDown') { s.at = (s.at + 1) % n; markSlash(); }
    else if (e.key === 'ArrowUp') { s.at = (s.at - 1 + n) % n; markSlash(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!s.shown.length) { closeSlash(); return; }    // nothing to choose: Enter is Enter
      chooseSlash();
    }
    else if (e.key === 'Escape') closeSlash();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  host.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== host) closeSlash(); }, 0));
  document.addEventListener('selectionchange', () => {
    const s = slash;
    if (!s) return;
    const c = ctx.editor.caret();
    if (!c || c.id !== s.block || c.at <= s.start) closeSlash();
  });
  // the paper scrolls under a fixed menu; keep it at the caret
  document.addEventListener('scroll', () => { if (slash) place(slash.el, host); }, true);
  ctx.store.on(() => { if (slash && !ctx.store.block(slash.block)) closeSlash(); });
});
