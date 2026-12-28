// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The context menu: one floating list, opened at a point, dismissed by
// anything. Ported from slides (slides/src/editor/ctxmenu.ts), same look and
// the same rules, with what a keyboard-first mail app adds: every row is
// reachable by the arrows, Enter runs it, Esc closes it, typing jumps to a
// row, a row may open a submenu (Label ▸, Move ▸), and a row that cannot run
// says WHY in its tooltip instead of vanishing.
//
// Deliberately dumb: it renders rows and reports choices. What the rows ARE is
// decided by whoever opens it (mailctx.ts, calctx.ts), because that is where
// the conversation, the event and the store are.
//
// Only ONE is open at a time, a module-level singleton as in slides: a second
// right-click anywhere replaces the first menu.
//
// Every row is built with textContent: labels name subjects, senders and
// events, all of which are text other people wrote.
//
// WHILE IT IS OPEN IT OWNS THE KEYBOARD. Its key listener is on the document
// in the capture phase and stops every key it sees, so a letter typed to jump
// to a row never reaches the app's single-key commands behind it.

import './menus.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { Commands } from './commands.ts';

/** A separator, or a row. */
export type CtxItem =
  | 'sep'
  | {
      label: string;
      run?: () => void;
      /** the shortcut, shown greyed on the right */
      hint?: string;
      /** the command (commands.ts) this row runs: its id lands on data-cmd */
      cmd?: string;
      /** a reason, when the row cannot run now: the row is greyed and says it */
      disabled?: string;
      /** destructive: drawn in red, and placed last by convention */
      danger?: boolean;
      /** a colour dot before the label (hex, already checked) */
      dot?: string;
      /** a check mark: the row is a state that is on */
      checked?: boolean;
      /** a submenu, built when it opens */
      sub?: () => CtxItem[];
    };

export interface CtxOptions {
  /** what the menu acts on, said at its top ("Lunch on Friday") */
  title?: string;
  /** where focus goes when the menu closes; default: what had it before */
  returnFocus?: HTMLElement | null;
  /** runs once when the menu closes, however it closes */
  onClose?: () => void;
}

const TYPEAHEAD_MS = 600;
/** px beside a menu for a submenu to open on hover */
const SUB_ROOM = 200;

let root: HTMLElement | null = null;
let sub: HTMLElement | null = null;
let subOwner: HTMLElement | null = null;
let detach: (() => void) | null = null;
let after: (() => void) | null = null;
let focusBack: HTMLElement | null = null;
let openedAt = 0;

/** Close the open menu, if any, and put focus back. Safe when none is open. */
export function closeCtxMenu(restoreFocus = true): void {
  if (!root) return;
  detach?.();
  detach = null;
  sub?.remove();
  sub = subOwner = null;
  root.remove();
  root = null;
  const back = focusBack;
  focusBack = null;
  if (restoreFocus && back && back.isConnected) {
    try { back.focus({ preventScroll: true }); } catch { /* gone */ }
  }
  const done = after;
  after = null;
  done?.();
}

export const ctxMenuIsOpen = (): boolean => !!root;

/** How long ago (ms) the menu opened; Infinity when none is open. */
export const ctxMenuAge = (): number => (root ? performance.now() - openedAt : Infinity);

/** A row that runs a command by id, with its key, its label unless given,
 *  and a reason when the command cannot run now. */
export function cmdItem(commands: Commands, id: string, opts: { label?: string; danger?: boolean; off?: string } = {}): CtxItem {
  const c = commands.get(id);
  const label = opts.label ?? c?.label() ?? id;
  const off = opts.off || (!c ? t('Not available here') : c.enabled && !c.enabled() ? t('Not possible right now') : '');
  return { label, cmd: id, hint: commands.keyText(id), danger: opts.danger, disabled: off || undefined, run: () => { commands.run(id); } };
}

/**
 * Open a menu at a viewport point. Separators at the ends or doubled are
 * dropped, so callers can build a list unconditionally.
 */
export function openCtxMenu(x: number, y: number, items: CtxItem[], opts: CtxOptions = {}): HTMLElement | null {
  // replacing an open menu: focus goes back where it would have gone from that one
  const active = document.activeElement as HTMLElement | null;
  const before = root && (root.contains(active) || sub?.contains(active)) ? focusBack : active;
  closeCtxMenu(false);
  const rows = tidy(items);
  if (!rows.length) return null;

  const menu = build(rows, opts.title);
  menu.classList.add('m-ctx-root');
  menu.style.visibility = 'hidden';
  document.body.append(menu);
  place(menu, x, y);
  menu.style.visibility = '';
  root = menu;
  openedAt = performance.now();
  focusBack = opts.returnFocus !== undefined ? opts.returnFocus : before;
  after = opts.onClose ?? null;

  let typed = '';
  let typedAt = 0;

  // Dismissal. Capture phase, so a press anywhere closes the menu before that
  // press does anything else. A scroll outside the menu closes it too: a menu
  // left pinned to the viewport while the list moves under it would point at
  // the wrong conversation.
  const inside = (n: EventTarget | null): boolean => !!n && ((root?.contains(n as Node) ?? false) || (sub?.contains(n as Node) ?? false));
  const onDown = (ev: Event) => { if (!inside(ev.target)) closeCtxMenu(false); };
  const onScroll = (ev: Event) => { if (!inside(ev.target)) closeCtxMenu(); };
  const onResize = () => closeCtxMenu();
  const onKey = (ev: KeyboardEvent) => {
    // a chord is not for the menu: close it and let the chord through (⌘Z)
    if (ev.metaKey || ev.ctrlKey || ev.altKey) { closeCtxMenu(); return; }
    ev.stopPropagation();
    const level = sub && sub.contains(document.activeElement) ? sub : root!;
    const list = rowsOf(level);
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => { const n = list.length; if (n) list[((i % n) + n) % n].focus(); };
    switch (ev.key) {
      case 'ArrowDown': ev.preventDefault(); go(at + 1); return;
      case 'ArrowUp': ev.preventDefault(); go(at < 0 ? -1 : at - 1); return;
      case 'Home': ev.preventDefault(); go(0); return;
      case 'End': ev.preventDefault(); go(-1); return;
      case 'Escape':
        ev.preventDefault();
        if (level === sub) closeSub(true); else closeCtxMenu();
        return;
      case 'ArrowLeft':
        ev.preventDefault();
        if (level === sub) closeSub(true);
        return;
      case 'ArrowRight': {
        ev.preventDefault();
        const cur = list[at];
        if (cur?.dataset.sub) openSub(cur, true);
        return;
      }
      case 'Tab': ev.preventDefault(); closeCtxMenu(); return;
      case 'Enter': case ' ': {
        ev.preventDefault();
        if (ev.key === ' ' && typed && performance.now() - typedAt < TYPEAHEAD_MS) { typeAhead(' '); return; }
        list[at]?.click();
        return;
      }
    }
    if (ev.key.length === 1 && ev.key.trim()) { ev.preventDefault(); typeAhead(ev.key); return; }
    // anything else (F-keys, the menu key again) is swallowed while open
    ev.preventDefault();

    function typeAhead(ch: string) {
      const now = performance.now();
      typed = now - typedAt > TYPEAHEAD_MS ? ch : typed + ch;
      typedAt = now;
      const want = typed.toLocaleLowerCase();
      // the same letter again moves on to the next row starting with it
      const same = want.length > 1 && [...want].every((c) => c === want[0]);
      const needle = same ? want[0] : want;
      const from = same || want.length === 1 ? at + 1 : Math.max(0, at);
      for (let k = 0; k < list.length; k++) {
        const r = list[(from + k) % list.length];
        if ((r.dataset.label ?? '').toLocaleLowerCase().startsWith(needle)) { r.focus(); return; }
      }
    }
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('wheel', onScroll, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('blur', onResize);
  document.addEventListener('keydown', onKey, true);
  detach = () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('wheel', onScroll, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('blur', onResize);
    document.removeEventListener('keydown', onKey, true);
  };

  // the first row that can run has focus, so the arrows and Enter work at once
  rowsOf(menu)[0]?.focus({ preventScroll: true });
  if (!menu.contains(document.activeElement)) menu.focus({ preventScroll: true });
  return menu;
}

/** The rows the arrows visit: those that can run. */
function rowsOf(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>('.m-ctx-item:not([aria-disabled="true"])'));
}

function build(rows: CtxItem[], title?: string): HTMLElement {
  const menu = el('div', 'm-ctx');
  menu.setAttribute('role', 'menu');
  menu.tabIndex = -1;
  if (title) {
    const head = el('div', 'm-ctx-title', title);
    head.id = `m-ctx-t${Math.random().toString(36).slice(2, 8)}`;
    menu.setAttribute('aria-labelledby', head.id);
    menu.append(head);
  }
  for (const item of rows) {
    if (item === 'sep') { const s = el('div', 'm-ctx-sep'); s.setAttribute('role', 'separator'); menu.append(s); continue; }
    const b = el('button', 'm-ctx-item');
    b.type = 'button';
    b.tabIndex = -1;
    b.setAttribute('role', item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem');
    if (item.checked !== undefined) b.setAttribute('aria-checked', String(item.checked));
    b.dataset.label = item.label;
    if (item.cmd) b.dataset.cmd = item.cmd;
    if (item.danger) b.classList.add('m-ctx-danger');
    // aria-disabled, not disabled: a disabled button shows no tooltip in
    // every browser, and the tooltip is where the reason is
    if (item.disabled) { b.setAttribute('aria-disabled', 'true'); b.title = item.disabled; }
    const mark = el('span', 'm-ctx-mark');
    if (item.dot) { const d = el('span', 'm-ctx-dot'); d.style.background = item.dot; mark.append(d); }
    else if (item.checked) mark.textContent = '✓';
    b.append(mark, el('span', 'm-ctx-label', item.label));
    if (item.sub) {
      b.dataset.sub = '1';
      b.setAttribute('aria-haspopup', 'menu');
      b.setAttribute('aria-expanded', 'false');
      b.append(el('span', 'm-ctx-arrow', '▸'));
      const fill = item.sub;
      (b as HTMLElement & { _sub?: () => CtxItem[] })._sub = fill;
    } else if (item.hint) {
      const k = el('kbd', 'm-ctx-key', item.hint);
      k.setAttribute('aria-hidden', 'true');
      b.setAttribute('aria-keyshortcuts', item.hint);
      b.append(k);
    }
    // click, not pointerdown: a scroll that starts on a row must never run it
    b.addEventListener('click', () => {
      if (item.disabled) return;
      if (item.sub) { openSub(b, true); return; }
      closeCtxMenu();
      item.run?.();
    });
    b.addEventListener('mouseenter', () => {
      if (item.disabled) return;
      // on hover only where it fits beside the menu: in a narrow window it would
      // cover the rows the pointer is on its way to (a click still opens it)
      if (item.sub) { const r = b.getBoundingClientRect(); if (Math.max(innerWidth - r.right, r.left) >= SUB_ROOM) openSub(b, false); }
      else if (sub && !sub.contains(b) && subOwner && subOwner.parentElement === b.parentElement) closeSub(false);
    });
    menu.append(b);
  }
  return menu;
}

function openSub(owner: HTMLElement, focusFirst: boolean): void {
  if (subOwner === owner && sub) { if (focusFirst) rowsOf(sub)[0]?.focus(); return; }
  closeSub(false);
  const fill = (owner as HTMLElement & { _sub?: () => CtxItem[] })._sub;
  if (!fill) return;
  const rows = tidy(fill());
  const menu = build(rows.length ? rows : [{ label: t('Nothing to choose from'), disabled: t('Nothing to choose from') }]);
  menu.classList.add('m-ctx-sub');
  menu.style.visibility = 'hidden';
  document.body.append(menu);
  const r = owner.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const pad = 8;
  const vw = window.innerWidth, vh = window.innerHeight;
  // beside the row, flipped to the other side when there is no room; on a
  // phone, where neither side has room, over the parent, below the row
  let left = r.right + 2;
  if (left + m.width > vw - pad) left = r.left - m.width - 2;
  let top = r.top - 5;
  if (left < pad) { left = Math.min(vw - pad - m.width, r.left + 16); top = r.bottom + 2; }
  if (top + m.height > vh - pad) top = Math.max(pad, vh - pad - m.height);
  if (m.height > vh - pad * 2) { top = pad; menu.style.maxHeight = `${vh - pad * 2}px`; menu.style.overflowY = 'auto'; }
  menu.style.left = `${Math.round(Math.max(pad, left))}px`;
  menu.style.top = `${Math.round(Math.max(pad, top))}px`;
  menu.style.visibility = '';
  sub = menu;
  subOwner = owner;
  owner.setAttribute('aria-expanded', 'true');
  if (focusFirst) rowsOf(menu)[0]?.focus();
}

function closeSub(refocus: boolean): void {
  if (!sub) return;
  const owner = subOwner;
  sub.remove();
  sub = subOwner = null;
  owner?.setAttribute('aria-expanded', 'false');
  if (refocus) owner?.focus();
}

/** Drop leading, trailing and doubled separators, and empty menus. */
function tidy(items: CtxItem[]): CtxItem[] {
  const out: CtxItem[] = [];
  for (const it of items) {
    if (it === 'sep' && (!out.length || out[out.length - 1] === 'sep')) continue;
    out.push(it);
  }
  while (out.length && out[out.length - 1] === 'sep') out.pop();
  return out.some((i) => i !== 'sep') ? out : [];
}

/**
 * Put the menu at (x, y), flipped back inside the viewport when it would hang
 * off an edge. Flipping rather than clamping keeps the pointer OUTSIDE the
 * menu (slides' rule): a clamped menu slides under the finger, and the first
 * thing that happens is a mis-tap on whatever row landed there.
 */
function place(menu: HTMLElement, x: number, y: number): void {
  const m = menu.getBoundingClientRect();
  const pad = 8;
  const vw = window.innerWidth, vh = window.innerHeight;
  let left = x, top = y;
  if (left + m.width > vw - pad) left = Math.max(pad, x - m.width);
  if (left + m.width > vw - pad) left = Math.max(pad, vw - pad - m.width);
  if (top + m.height > vh - pad) top = Math.max(pad, y - m.height);
  // still taller than the screen (a phone on its side): pin it and let it scroll
  if (m.height > vh - pad * 2) {
    top = pad;
    menu.style.maxHeight = `${vh - pad * 2}px`;
    menu.style.overflowY = 'auto';
  }
  menu.style.left = `${Math.round(Math.max(pad, left))}px`;
  menu.style.top = `${Math.round(Math.max(pad, top))}px`;
}

// ─────────────────────────────────────────────────────────────── gestures

const LONG_PRESS_MS = 500;
/** how far a finger may drift and still be a press, not a scroll */
const LONG_PRESS_SLOP = 10;

/**
 * The three ways to ask for a menu, all routed to one `open(target, x, y)`
 * that answers whether it opened one (false leaves the browser's own menu,
 * which is the better one in a text field or on a link):
 *
 *   - a right-click (`contextmenu`);
 *   - a press held in place on a touch screen. Recognised by hand: iOS fires
 *     no `contextmenu` for an ordinary element. Cancelled by any movement past
 *     the slop and by any scroll, so a finger scrolling the list never opens
 *     a menu, and by an early lift (that was a tap);
 *   - the keyboard (the menu key, Shift+F10) goes through the commands
 *     (mailctx.ts, calctx.ts); the `contextmenu` the browser may send after it
 *     is swallowed here so one press never opens two menus.
 */
let swallowing = false;

export function wireContextMenu(host: HTMLElement, open: (target: HTMLElement, x: number, y: number) => boolean): void {
  if (!swallowing) {
    swallowing = true;
    // the keyboard's own contextmenu, wherever focus was, right after a
    // command opened ours: one press, one menu
    document.addEventListener('contextmenu', (ev) => {
      if (ctxMenuIsOpen() && ctxMenuAge() < 700 && ev.button !== 2) ev.preventDefault();
    }, true);
  }
  host.addEventListener('contextmenu', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target?.closest) return;
    // a keyboard-made contextmenu right after the command opened ours
    if (ctxMenuIsOpen() && ctxMenuAge() < 700) { ev.preventDefault(); return; }
    if (target.closest('input, textarea, select, a[href], [contenteditable="true"]')) return;
    if (open(target, ev.clientX, ev.clientY)) ev.preventDefault();
  });

  let press: { x: number; y: number; target: HTMLElement; timer: number; opened: boolean } | null = null;
  const cancel = () => { if (press) { clearTimeout(press.timer); press = null; } };
  host.addEventListener('touchstart', (ev) => {
    cancel();
    if (ev.touches.length !== 1) return; // a second finger is a pinch, never a press
    const tp = ev.touches[0];
    const target = ev.target as HTMLElement | null;
    if (!target || target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const x = tp.clientX, y = tp.clientY;
    const p: NonNullable<typeof press> = {
      x, y, target, opened: false,
      timer: window.setTimeout(() => {
        // what is under the finger may have been redrawn while it was down
        const at = (document.elementFromPoint(x, y) as HTMLElement | null) ?? target;
        p.opened = open(at, x, y);
        if (p.opened) navigator.vibrate?.(10);
      }, LONG_PRESS_MS),
    };
    press = p;
  }, { passive: true });
  host.addEventListener('touchmove', (ev) => {
    const tp = ev.touches[0];
    if (press && tp && Math.hypot(tp.clientX - press.x, tp.clientY - press.y) > LONG_PRESS_SLOP) cancel();
  }, { passive: true });
  // a scroll by momentum, or by the page, is not a press either
  host.addEventListener('scroll', cancel, { capture: true, passive: true });
  host.addEventListener('touchend', (ev) => {
    const p = press;
    cancel();
    // the lift would otherwise be replayed as a click on the row under the
    // finger, or on the menu row that just appeared there
    if (p?.opened && ev.cancelable) ev.preventDefault();
  }, { passive: false });
  host.addEventListener('touchcancel', cancel, { passive: true });
}

/** A point to open a keyboard-made menu at: under the start of `node`. */
export function pointUnder(node: Element): { x: number; y: number } {
  const r = node.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(24, r.width / 2)), y: Math.round(Math.min(r.bottom, r.top + 40)) };
}
