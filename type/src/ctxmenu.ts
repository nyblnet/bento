// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The right-click menu on the page, in the suite's look (slides/src/editor/
// ctxmenu.ts): one floating list, one open at a time, flipped back inside the
// viewport, dismissed by anything. What differs is keyboard reach — this one
// is a real menu (role=menu, roving focus, arrows, Home/End, typeahead) and it
// opens from the keyboard too: Shift+F10 and the ContextMenu key open it at
// the caret.
//
// WHERE IT REPLACES THE BROWSER'S MENU, AND WHERE IT DOES NOT.
// A right-click on TEXT keeps the browser's own menu, deliberately. That menu
// carries the spelling suggestions for the word under the pointer, and a page
// cannot read them: Word shows them in its own menu because Word is the spell
// checker; we are not, and a menu that took that away to offer Bold — which is
// one ⌘B away — would be a worse word processor. So ours appears on a right-
// click only where the browser has nothing to say: a TABLE CELL (insert and
// delete rows and columns, which the browser cannot do) and a PICTURE. In a
// cell, ⌥/Alt+right-click still gives the browser's menu, for a misspelling
// in a table. From the keyboard (Shift+F10, ContextMenu key) ours opens
// everywhere, text included, because there the browser's menu offers nothing
// the keyboard user can use on our model.

import { registerReady, tools, type FeatureContext, type ToolSpec } from './features.ts';
import { t } from './i18n.ts';
import { tracking } from './track.ts';
import { applyTableOp, tableAt, type TableOp } from './tableops.ts';
import { MAX_TABLE_COLS, uid, type Block } from './model.ts';
import type { MarkType } from './inline.ts';
import './ctxmenu.css';

/** A separator, or a row. `hint` is the shortcut, shown greyed on the right. */
export type CtxItem =
  | 'sep'
  | { label: string; run: () => void; hint?: string; disabled?: boolean; danger?: boolean; checked?: boolean };

let open: HTMLElement | null = null;
let detach: (() => void) | null = null;

export function closeCtxMenu(): void {
  detach?.();
  detach = null;
  open?.remove();
  open = null;
}
export const ctxMenuIsOpen = (): boolean => !!open;

/** Drop leading, trailing and doubled separators. */
function tidy(items: CtxItem[]): CtxItem[] {
  const out: CtxItem[] = [];
  for (const it of items) {
    if (it === 'sep' && (!out.length || out[out.length - 1] === 'sep')) continue;
    out.push(it);
  }
  while (out.length && out[out.length - 1] === 'sep') out.pop();
  return out.some(i => i !== 'sep') ? out : [];
}

/**
 * Open a menu at a viewport point. `onClose` runs when it is dismissed WITHOUT
 * an item being chosen (Esc, a click elsewhere), so the opener can hand focus
 * back to the document.
 */
export function openCtxMenu(x: number, y: number, items: CtxItem[], opts: { onClose?: () => void; beforeRun?: () => void; foot?: string } = {}): HTMLElement | null {
  closeCtxMenu();
  const rows = tidy(items);
  if (!rows.length) return null;

  const menu = document.createElement('div');
  menu.className = 't-ctxmenu';
  menu.setAttribute('role', 'menu');
  // runtime chrome, never part of a saved file (PLATFORM §4)
  menu.setAttribute('data-bento-transient', '');
  const buttons: HTMLButtonElement[] = [];
  for (const item of rows) {
    if (item === 'sep') {
      const s = document.createElement('div');
      s.className = 't-ctxmenu-sep';
      s.setAttribute('role', 'separator');
      menu.appendChild(s);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 't-ctxmenu-item';
    b.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (item.checked !== undefined) b.setAttribute('aria-checked', String(item.checked));
    if (item.danger) b.classList.add('t-ctxmenu-danger');
    b.disabled = !!item.disabled;
    b.tabIndex = -1;
    const label = document.createElement('span');
    label.className = 't-ctxmenu-label';
    label.textContent = item.label;
    b.appendChild(label);
    if (item.hint) {
      const h = document.createElement('kbd');
      h.textContent = item.hint;
      b.appendChild(h);
    }
    // pointerdown would keep the caret where it is; but a click is what runs —
    // the dismiss listener below is on pointerdown, and acting on the press
    // would run the item and then re-close a menu that had already gone
    b.addEventListener('pointerdown', e => e.preventDefault());
    b.addEventListener('click', () => { closeCtxMenu(); opts.beforeRun?.(); item.run(); });
    menu.appendChild(b);
    buttons.push(b);
  }
  if (opts.foot) {
    const f = document.createElement('div');
    f.className = 't-ctxmenu-foot';
    f.textContent = opts.foot;
    menu.appendChild(f);
  }

  menu.style.visibility = 'hidden';
  document.body.appendChild(menu);
  place(menu, x, y);
  menu.style.visibility = '';
  open = menu;

  const live = () => buttons.filter(b => !b.disabled);
  const focusAt = (i: number) => {
    const l = live();
    if (!l.length) return;
    l[(i + l.length) % l.length].focus();
  };
  focusAt(0);

  const dismiss = () => { closeCtxMenu(); opts.onClose?.(); };
  const onDown = (ev: Event) => { if (!menu.contains(ev.target as Node)) dismiss(); };
  const onKey = (ev: KeyboardEvent) => {
    const l = live();
    const i = l.indexOf(document.activeElement as HTMLButtonElement);
    let used = true;
    if (ev.key === 'Escape') dismiss();
    else if (ev.key === 'Tab') dismiss();
    else if (ev.key === 'ArrowDown') focusAt(i + 1);
    else if (ev.key === 'ArrowUp') focusAt(i < 0 ? -1 : i - 1);
    else if (ev.key === 'Home') focusAt(0);
    else if (ev.key === 'End') focusAt(-1);
    else if (ev.key.length === 1 && /\S/.test(ev.key) && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      // typeahead: the next row whose label starts with the letter
      const k = ev.key.toLocaleLowerCase();
      const start = i < 0 ? 0 : i + 1;
      for (let n = 0; n < l.length; n++) {
        const b = l[(start + n) % l.length];
        if ((b.textContent ?? '').trim().toLocaleLowerCase().startsWith(k)) { b.focus(); break; }
      }
    } else used = false;
    if (used) { ev.preventDefault(); ev.stopPropagation(); }
  };
  const onScroll = (ev: Event) => { if (!menu.contains(ev.target as Node)) dismiss(); };
  const onBlur = () => dismiss();
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('wheel', onScroll, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', dismiss);
  window.addEventListener('blur', onBlur);
  document.addEventListener('keydown', onKey, true);
  detach = () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('wheel', onScroll, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', dismiss);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('keydown', onKey, true);
  };
  return menu;
}

/** Flip back inside the viewport rather than clamp — a clamped menu slides
 *  under the pointer and the first thing that happens is a mis-click. */
function place(menu: HTMLElement, x: number, y: number): void {
  const m = menu.getBoundingClientRect();
  const pad = 8, vw = window.innerWidth, vh = window.innerHeight;
  let left = x, top = y;
  if (left + m.width > vw - pad) left = Math.max(pad, x - m.width);
  if (top + m.height > vh - pad) top = Math.max(pad, y - m.height);
  if (m.height > vh - pad * 2) {
    top = pad;
    menu.style.maxHeight = `${vh - pad * 2}px`;
    menu.style.overflowY = 'auto';
  }
  menu.style.left = `${Math.round(Math.max(pad, left))}px`;
  menu.style.top = `${Math.round(Math.max(pad, top))}px`;
}

// ───────────────────────────────────────────────────────── the commands

const isMac = /Mac|iP(hone|ad|od)/.test(globalThis.navigator?.platform ?? '');
const key = (k: string) => (isMac ? `⌘${k}` : `Ctrl+${k}`);

/** Run a table operation as ONE undo step, then put the caret where it lands. */
export function runTableOp(ctx: FeatureContext, cellId: string, op: TableOp): boolean {
  const doc = ctx.store.doc;
  const g = tableAt(doc.body, cellId);
  if (!g) return false;
  // A DRY RUN on a copy first: a refused operation must leave no empty undo
  // step behind it, so the commit happens only once the operation is known to
  // apply — whatever the reason a refusal would have (tracking, the column
  // limit, a cell that is no longer in a table).
  const trial = applyTableOp(structuredClone(doc), cellId, op);
  if (typeof trial !== 'object') {
    if (trial === 'tracked') ctx.toast(t("Turn off Track changes to insert or delete rows, columns or tables — a change to a table's shape cannot be recorded as a change."));
    else if (trial === 'too-wide') ctx.toast(t('A table can have at most {n} columns.', { n: MAX_TABLE_COLS }));
    return false;
  }
  // the header toggle changes no text, so the caret stays where it was
  const before = ctx.editor.caret();
  let caret: { id: string; at: number; to?: number } | null = null;
  ctx.store.breakRun();
  ctx.store.commit(d => {
    const r = applyTableOp(d, cellId, op);
    if (typeof r === 'object') caret = r.caret;
  });
  ctx.store.breakRun();
  ctx.refresh();
  ctx.editor.host.focus();
  ctx.editor.setCaret(op === 'toggleHead' && before ? before : caret);
  return true;
}

const findTool = (id: string): ToolSpec | undefined =>
  (['format', 'insert', 'review', 'right'] as const).flatMap(g => tools(g)).find(s => s.id === id);

function blockAt(ctx: FeatureContext, node: Node | null): Block | null {
  const el = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-id]');
  if (!el || !ctx.editor.host.contains(el)) return null;
  return ctx.store.block(el.dataset.id!) ?? null;
}

function tableItems(ctx: FeatureContext, cell: Block): CtxItem[] {
  const g = tableAt(ctx.store.doc.body, cell.id);
  if (!g) return [];
  const run = (op: TableOp) => () => runTableOp(ctx, cell.id, op);
  const wide = g.cols >= MAX_TABLE_COLS;
  return [
    { label: t('Insert row above'), run: run('rowAbove') },
    { label: t('Insert row below'), run: run('rowBelow') },
    { label: t('Insert column left'), run: run('colLeft'), disabled: wide },
    { label: t('Insert column right'), run: run('colRight'), disabled: wide },
    'sep',
    { label: t('Header row'), run: run('toggleHead'), checked: g.head },
    'sep',
    { label: t('Delete row'), run: run('delRow'), danger: true },
    { label: t('Delete column'), run: run('delCol'), danger: true },
    { label: t('Delete table'), run: run('delTable'), danger: true },
  ];
}

function setImage(ctx: FeatureContext, id: string, fn: (im: NonNullable<Block['image']>) => void): void {
  ctx.store.breakRun();
  ctx.store.commit(d => {
    const b = d.body.find(x => x.id === id);
    if (b?.image) fn(b.image);
  }, { scope: { block: id } });
  ctx.refresh();
}

function deleteImage(ctx: FeatureContext, id: string): void {
  if (tracking(ctx.store.doc)) {
    ctx.toast(t('Turn off Track changes to delete a picture — its removal cannot be recorded as a change.'));
    return;
  }
  let caret: { id: string; at: number } | null = null;
  ctx.store.breakRun();
  ctx.store.commit(d => {
    const i = d.body.findIndex(b => b.id === id);
    if (i < 0) return;
    d.body.splice(i, 1);
    if (!d.body.length) d.body.push({ id: uid(), kind: 'para', text: '' });
    const to = d.body[Math.min(i, d.body.length - 1)];
    caret = { id: to.id, at: 0 };
  });
  ctx.refresh();
  ctx.editor.host.focus();
  ctx.editor.setCaret(caret);
}

function imageItems(ctx: FeatureContext, b: Block): CtxItem[] {
  const im = b.image;
  if (!im) return [];
  const align = im.align ?? 'center';
  const w = Math.round((im.w ?? 1) * 100);
  const width = (pct: number): CtxItem => ({
    label: t('Width {n}%', { n: pct }), checked: w === pct,
    run: () => setImage(ctx, b.id, i => { if (pct === 100) delete i.w; else i.w = pct / 100; }),
  });
  const al = (v: 'left' | 'center' | 'right', label: string): CtxItem => ({
    label, checked: align === v, run: () => setImage(ctx, b.id, i => { i.align = v; }),
  });
  return [
    al('left', t('Align left')), al('center', t('Align centre')), al('right', t('Align right')),
    'sep',
    width(25), width(50), width(75), width(100),
    'sep',
    { label: t('Alt text…'), run: () => {
      document.querySelector('.t-main')?.classList.remove('t-props-off');
      ctx.editor.host.focus();
      ctx.editor.setCaret({ id: b.id, at: 0 });
    } },
    'sep',
    { label: t('Delete picture'), run: () => deleteImage(ctx, b.id), danger: true },
  ];
}

function clipItems(): CtxItem[] {
  const sel = getSelection();
  const has = !!sel && !sel.isCollapsed;
  // Copy and Cut go through the browser's own clipboard path, so whatever the
  // editor does with a copy or cut event (the model's own clipboard formats)
  // happens exactly as it does for ⌘C and ⌘X. Paste cannot: a page may not
  // read the clipboard from a menu click without a permission prompt, so it is
  // offered as its shortcut, not as a row that might silently do nothing.
  return [
    { label: t('Cut'), hint: key('X'), disabled: !has, run: () => { document.execCommand('cut'); } },
    { label: t('Copy'), hint: key('C'), disabled: !has, run: () => { document.execCommand('copy'); } },
  ];
}

function textItems(ctx: FeatureContext): CtxItem[] {
  const c = ctx.editor.caret();
  const ranged = !!c && c.to !== undefined && c.to !== c.at;
  const active = ctx.editor.activeMarks();
  const mark = (m: MarkType, label: string, hint?: string): CtxItem => ({
    label, hint, checked: active.has(m), disabled: !ranged,
    run: () => { ctx.editor.toggle(m); ctx.refresh(); },
  });
  const tool = (id: string, label: string, hint?: string): CtxItem | 'sep' => {
    const spec = findTool(id);
    return spec ? { label, hint, run: () => spec.run(ctx) } : 'sep';
  };
  return [
    mark('b', t('Bold'), key('B')),
    mark('i', t('Italic'), key('I')),
    mark('u', t('Underline'), key('U')),
    mark('s', t('Strikethrough')),
    'sep',
    tool('link', t('Link…'), key('K')),
    tool('comment', t('Comment')),
  ];
}

/** Everything the menu would offer for `b`, the block under the pointer or caret. */
export function menuFor(ctx: FeatureContext, b: Block | null, fromKeyboard: boolean): CtxItem[] {
  if (b?.kind === 'image') return imageItems(ctx, b);
  if (b?.kind === 'cell') return [...clipItems(), 'sep', ...tableItems(ctx, b)];
  if (!fromKeyboard) return [];
  return [...clipItems(), 'sep', ...textItems(ctx)];
}

function caretPoint(ctx: FeatureContext, b: Block | null): { x: number; y: number } {
  const sel = getSelection();
  if (sel?.rangeCount) {
    const r = sel.getRangeAt(0).getBoundingClientRect();
    if (r.width || r.height || r.x || r.y) return { x: r.left, y: r.bottom + 4 };
  }
  const el = b ? ctx.editor.host.querySelector<HTMLElement>(`[data-id="${CSS.escape(b.id)}"]`) : null;
  const r = (el ?? ctx.editor.host).getBoundingClientRect();
  return { x: r.left + 12, y: r.top + 12 };
}

registerReady(ctx => {
  const host = ctx.editor.host;
  const reopen = (saved: ReturnType<typeof ctx.editor.caret>) => () => {
    host.focus();
    if (saved) ctx.editor.setCaret(saved);
  };

  host.addEventListener('contextmenu', (e: MouseEvent) => {
    // ⌥/Alt: the browser's own menu, always — spelling suggestions live there
    if (e.altKey) return;
    // a keyboard-raised contextmenu event (Shift+F10 on some platforms) is
    // handled by the keydown below; this one is the pointer's
    const b = blockAt(ctx, e.target as Node);
    if (!b || (b.kind !== 'cell' && b.kind !== 'image')) return;
    e.preventDefault();
    // In a cell the press has already moved the caret to the pointer (the
    // browser does that on a right-click), unless it landed inside an existing
    // selection — which is kept, so Cut and Copy act on it.
    if (b.kind === 'image') { host.focus(); ctx.editor.setCaret({ id: b.id, at: 0 }); }
    const saved = ctx.editor.caret();
    openCtxMenu(e.clientX, e.clientY, menuFor(ctx, b, false), {
      onClose: reopen(saved), beforeRun: reopen(saved),
      foot: b.kind === 'cell' ? t('{key}-right-click for spelling suggestions', { key: isMac ? '⌥' : 'Alt' }) : undefined,
    });
  });

  host.addEventListener('keydown', (e: KeyboardEvent) => {
    const open = (e.key === 'F10' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) || e.key === 'ContextMenu';
    if (!open || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    const saved = ctx.editor.caret();
    const b = saved ? ctx.store.block(saved.id) ?? null : null;
    const p = caretPoint(ctx, b);
    openCtxMenu(p.x, p.y, menuFor(ctx, b, true), { onClose: reopen(saved), beforeRun: reopen(saved) });
  }, true);
});
