// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Accessibility — the semantics a screen reader and a keyboard read.
//
// WHY ONE MODULE THAT DECORATES, rather than roles sprinkled through main.ts.
// The chrome is built by main.ts and by a dozen feature modules, each with its
// own menus and buttons, and several of them are being rewritten at once. A
// role written into each builder is a role the next rewrite drops without a
// test noticing. So this module applies the semantics to what is ON THE PAGE,
// by structure (`.t-menu` inside `.t-menuwrap`, `.t-tabs`, `#navSeg`), and
// keeps them applied as the page changes: menus are refilled on every open,
// the fold tier moves bar buttons into ⋯ and back, panels add tabs. The rig
// (scripts/test-type-a11y-browser.mjs) measures the result from the
// accessibility tree, which is what makes this a contract rather than a hope.
//
// What it does, and the failure each one prevents:
//
//  1. THE EDITOR IS A TEXTBOX. A contentEditable div with no role is announced
//     as "group" or nothing at all; a multi-line textbox with the document's
//     title as its name is what Word and Docs expose. `aria-readonly` follows
//     the store's lock, because a receive-only copy that announces itself as
//     editable invites typing that silently goes nowhere.
//  2. MENUS ARE MENUS, FROM THE KEYBOARD. Arrow keys move, Home/End jump, a
//     letter jumps to the next item starting with it, Esc closes and puts
//     focus back on the button that opened it, ↓ on that button opens it.
//     Before this, Esc left focus on a hidden button — i.e. on BODY.
//  3. TABS ARE TABS. The sidebar tabs and the Navigate view switch are
//     tablists with one tab stop between them (roving tabindex) and arrows to
//     move — not three, or seven, Tab presses.
//  4. EVERY BUTTON HAS A NAME. An icon-only button with only a `title` has a
//     name in Chromium, but not on every mobile screen reader; when the visible
//     label is hidden (the bar's compact tiers hide it), the title is copied
//     into `aria-label`, and removed again when the label comes back so the
//     spoken name matches what is on screen (WCAG 2.5.3).
//  5. CHANGES THAT MATTER ARE ANNOUNCED, AND ONLY THOSE. The status pill
//     repaints on every pagination with a millisecond timing in it; making it a
//     live region would read a number at the user after every keystroke. A
//     separate, visually hidden region says when the page count changes and
//     when the document is saved.
//  6. FOOTNOTE MARKERS SAY WHAT THEY ARE. A bare superscript "3" reads as the
//     number three in the middle of a sentence; it is "Footnote 3".
//
// NOTHING here enters the document: attributes are set on chrome and on the
// rendered paper only, never in the model, and the paper's atoms are read back
// by class and data attributes (render.ts readBlock), which an aria-label does
// not touch. The live region lives inside #app, which is built after the
// pristine capture, and is marked data-bento-transient besides.

import './a11y.css';
import { registerReady, registerPaginated, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';

// ───────────────────────────────────────────────────────────── modality

/** Was the last interaction the keyboard? Decides whether opening a menu
 *  moves focus into it (keyboard) or leaves it where the pointer is. */
let viaKeyboard = false;
addEventListener('keydown', () => { viaKeyboard = true; }, true);
addEventListener('pointerdown', () => { viaKeyboard = false; }, true);

// ───────────────────────────────────────────────────────────── helpers

const visible = (el: HTMLElement): boolean =>
  !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

const usable = (b: HTMLElement): boolean =>
  visible(b) && !(b as HTMLButtonElement).disabled && b.getAttribute('aria-disabled') !== 'true';

/** The menu's items: the buttons that are its rows (and nothing nested deeper
 *  inside a row, like a swatch inside a row's own popover). */
const ROW = 'button, [role="menuitem"], [role="menuitemcheckbox"], label';
/** …also inside a `role="group"` section (a File menu may wrap each section
 *  in one, named after its caption), in document order — querySelectorAll
 *  returns them that way, so arrows and typeahead walk straight through. */
const itemsOf = (menu: HTMLElement): HTMLElement[] =>
  [...menu.querySelectorAll<HTMLElement>(
    ROW.split(', ').flatMap(r => [`:scope > ${r}`, `:scope > [role="group"] > ${r}`]).join(', '))]
    .filter(usable);

/** The button that opens a menu: the first button directly in its wrapper. */
const triggerOf = (menu: HTMLElement): HTMLElement | null =>
  menu.parentElement?.querySelector<HTMLElement>(':scope > button') ?? null;

const MENU_ITEM_MARK = 'data-a11y-mi';

// ───────────────────────────────────────────────────────────── 1. editor

function wireEditor(ctx: FeatureContext): void {
  const host = ctx.editor.host;
  host.setAttribute('role', 'textbox');
  host.setAttribute('aria-multiline', 'true');
  const sync = () => {
    host.setAttribute('aria-label', ctx.store.doc.title?.trim() || t('Document'));
    if (ctx.store.locked) host.setAttribute('aria-readonly', 'true');
    else host.removeAttribute('aria-readonly');
  };
  sync();
  ctx.store.on(sync);
}

// ───────────────────────────────────────────────────────────── 2. menus

/** Give an open menu's rows their roles and take them out of the Tab order
 *  (one Tab stop for the whole menu: arrows move within it). */
function decorateMenu(menu: HTMLElement): void {
  menu.setAttribute('role', 'menu');
  decorateRows(menu);
}

/** The rows of a menu, or of one `role="group"` section inside it. A group
 *  keeps its own role and name; its rows are decorated like any other. */
function decorateRows(parent: HTMLElement): void {
  for (const kid of [...parent.children] as HTMLElement[]) {
    if (kid.getAttribute('role') === 'group') { decorateRows(kid); continue; }
    if (kid.matches('button, label')) {
      if (!kid.getAttribute('role') || kid.hasAttribute(MENU_ITEM_MARK)) {
        // a row that already says it is a checkbox item keeps saying so
        if (kid.getAttribute('role') !== 'menuitemcheckbox') kid.setAttribute('role', 'menuitem');
        kid.setAttribute(MENU_ITEM_MARK, '');
      }
      kid.tabIndex = -1;
    } else if (kid.matches('.t-menu-sep, hr')) {
      kid.setAttribute('role', 'separator');
    } else if (!kid.getAttribute('role')) {
      // a caption ("Export", "Review") is a label for the rows below it, not
      // an item; presentation keeps it from being counted as one
      kid.setAttribute('role', 'presentation');
    }
  }
}

/** A bar button the fold tier moved INTO ⋯ and then back out keeps the role and
 *  tabindex it was given as a menu row. Strip them from anything that is no
 *  longer inside a menu. */
function undecorateStrays(): void {
  for (const b of document.querySelectorAll<HTMLElement>(`[${MENU_ITEM_MARK}]`)) {
    if (b.closest('.t-menu')) continue;
    b.removeAttribute(MENU_ITEM_MARK);
    b.removeAttribute('role');
    b.removeAttribute('tabindex');
  }
}

function closeMenu(menu: HTMLElement, refocus: boolean): void {
  const trig = triggerOf(menu);
  menu.hidden = true;
  trig?.setAttribute('aria-expanded', 'false');
  if (refocus) trig?.focus();
}

function focusItem(menu: HTMLElement, which: 'first' | 'last' | 'next' | 'prev'): void {
  const items = itemsOf(menu);
  if (!items.length) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const i = which === 'first' ? 0 : which === 'last' ? items.length - 1
    : which === 'next' ? (at + 1) % items.length
    : (at <= 0 ? items.length - 1 : at - 1);
  items[i].focus();
}

/** Typeahead: the next item whose label starts with the letter, wrapping. */
function jumpTo(menu: HTMLElement, ch: string): void {
  const items = itemsOf(menu);
  const at = items.indexOf(document.activeElement as HTMLElement);
  const key = ch.toLocaleLowerCase();
  for (let k = 1; k <= items.length; k++) {
    const it = items[(at + k) % items.length];
    if ((it.textContent ?? '').trim().toLocaleLowerCase().startsWith(key)) { it.focus(); return; }
  }
}

function wireMenus(): void {
  const watch = (menu: HTMLElement) => {
    if ((menu as HTMLElement & { __a11y?: boolean }).__a11y) return;
    (menu as HTMLElement & { __a11y?: boolean }).__a11y = true;
    const trig = triggerOf(menu);
    if (trig) {
      trig.setAttribute('aria-haspopup', 'menu');
      trig.setAttribute('aria-expanded', String(!menu.hidden));
      if (!menu.id) menu.id = `t-menu-${Math.random().toString(36).slice(2, 9)}`;
      trig.setAttribute('aria-controls', menu.id);
      trig.addEventListener('keydown', e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        if (menu.hidden) trig.click();
        requestAnimationFrame(() => focusItem(menu, e.key === 'ArrowUp' ? 'last' : 'first'));
      });
    }
    decorateMenu(menu);
    // Opened or closed by whoever owns it: keep the trigger's state and the
    // rows' roles in step, and move focus in when the keyboard opened it.
    new MutationObserver(() => {
      const open = !menu.hidden;
      trig?.setAttribute('aria-expanded', String(open));
      if (!open) return;
      decorateMenu(menu);
      undecorateStrays();
      if (viaKeyboard && !menu.contains(document.activeElement)) {
        // after the owner's own handler has finished filling it
        requestAnimationFrame(() => { if (!menu.hidden) focusItem(menu, 'first'); });
      }
    }).observe(menu, { attributes: true, attributeFilter: ['hidden'], childList: true });
    menu.addEventListener('keydown', e => {
      if (e.isComposing) return;
      switch (e.key) {
        case 'ArrowDown': focusItem(menu, 'next'); break;
        case 'ArrowUp': focusItem(menu, 'prev'); break;
        case 'Home': focusItem(menu, 'first'); break;
        case 'End': focusItem(menu, 'last'); break;
        case 'Escape': closeMenu(menu, true); break;
        case 'Tab': closeMenu(menu, false); return;   // let focus move on
        default:
          if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
            jumpTo(menu, e.key); break;
          }
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    });
  };
  const scan = () => document.querySelectorAll<HTMLElement>('.t-menu').forEach(watch);
  scan();
  // Menus mounted later (a feature's own dropdown) and bar buttons that the
  // fold tier moves in and out of ⋯.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; scan(); undecorateStrays(); });
  }).observe(document.getElementById('app') ?? document.body, { childList: true, subtree: true });
}

// ───────────────────────────────────────────────────────────── 3. tabs

/**
 * A tablist over `tabs` (the buttons) switching `panelFor(tab)`. Selection is
 * read from the `.on` class the owner already sets, so this never disagrees
 * with what is shown.
 */
function wireTablist(list: HTMLElement, label: string, key: string,
                     panelFor: (tab: HTMLElement) => HTMLElement | null): void {
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', label);
  const tabs = () => [...list.querySelectorAll<HTMLElement>(':scope > button')];
  const sync = () => {
    for (const tab of tabs()) {
      const name = tab.dataset[key] ?? '';
      tab.setAttribute('role', 'tab');
      if (!tab.id) tab.id = `t-tab-${key}-${name}`;
      const on = tab.classList.contains('on');
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      const panel = panelFor(tab);
      if (panel) {
        if (!panel.id) panel.id = `t-tabpanel-${key}-${name}`;
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
        tab.setAttribute('aria-controls', panel.id);
      }
    }
    // nothing selected (should not happen) still leaves one tab stop
    if (!tabs().some(b => b.tabIndex === 0) && tabs()[0]) tabs()[0].tabIndex = 0;
  };
  sync();
  new MutationObserver(sync).observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  list.addEventListener('keydown', e => {
    const all = tabs().filter(visible);
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const rtl = getComputedStyle(list).direction === 'rtl';
    let next = -1;
    if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) next = (at + 1) % all.length;
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) next = (at - 1 + all.length) % all.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = all.length - 1;
    if (next < 0) return;
    e.preventDefault();
    // automatic activation: these switch a panel, which is cheap and expected
    all[next].click();
    all[next].focus();
  });
}

function wireTabs(): void {
  const side = document.querySelector<HTMLElement>('.t-tabs');
  if (side) wireTablist(side, t('Sidebar'), 'tab', tab =>
    document.querySelector<HTMLElement>(`.t-side > .t-panel[data-panel="${CSS.escape(tab.dataset.tab ?? '')}"]`));
  const seg = document.getElementById('navSeg');
  if (seg) wireTablist(seg, t('Navigate'), 'view', tab =>
    document.querySelector<HTMLElement>(`.t-view[data-view="${CSS.escape(tab.dataset.view ?? '')}"]`));
}

// ───────────────────────────────────────────────────────────── 4. names

const NAMED_BY_US = 'data-a11y-name';

/** Copy a button's tooltip into its accessible name while it shows no text. */
function nameButtons(): void {
  const scope = document.getElementById('app');
  if (!scope) return;
  for (const b of scope.querySelectorAll<HTMLElement>('button')) {
    if (b.closest('.t-paper')) continue;            // the document is not chrome
    const ours = b.hasAttribute(NAMED_BY_US);
    if (b.hasAttribute('aria-label') && !ours) continue;   // its owner named it
    if (b.hasAttribute('aria-labelledby')) continue;
    const shown = (b.innerText ?? '').trim();
    const tip = (b.title || b.dataset.tip || '').trim();
    if (!shown && tip) {
      if (b.getAttribute('aria-label') !== tip) b.setAttribute('aria-label', tip);
      b.setAttribute(NAMED_BY_US, '');
    } else if (ours && shown) {
      b.removeAttribute('aria-label');
      b.removeAttribute(NAMED_BY_US);
    }
  }
}

function wireNames(): void {
  let pending = false;
  const later = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; nameButtons(); });
  };
  nameButtons();
  const app = document.getElementById('app');
  if (app) new MutationObserver(later).observe(app, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['title', 'class', 'hidden'],
  });
  addEventListener('resize', later);
}

// ───────────────────────────────────────────────────── 4b. keyboard activation

/**
 * Enter and Space must DO what a click does — including on the controls that
 * act on `mousedown`.
 *
 * Much of the chrome acts on mousedown, not click, and for a good reason: the
 * press must not take the caret out of the document (main.ts toolButton, the
 * Insert rows, B/I/U, Undo/Redo, the panels' format buttons). The keyboard's
 * activation of a button fires only `click`, so every one of those was focusable
 * and announced and did NOTHING from the keyboard — measured: Enter on
 * Insert ▸ Table left the body at 9 blocks; a mouse click made 18.
 *
 * So a keyboard activation is made to look like the mouse's: mousedown,
 * mouseup, click on the button. That is exactly the event sequence a pointer
 * press produces, which is why it cannot double-fire:
 * a control whose mousedown AND click both acted would already act twice for
 * every mouse user. Controls that act on click are untouched (their mousedown
 * handler, if any, only keeps the caret).
 */
function wireKeyActivation(): void {
  const app = document.getElementById('app');
  if (!app) return;
  app.addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat || e.isComposing) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const b = (e.target as HTMLElement | null)?.closest?.('button');
    if (!b || b !== e.target || b.closest('.t-paper') || (b as HTMLButtonElement).disabled) return;
    const menu = b.closest<HTMLElement>('.t-menu');
    const r = b.getBoundingClientRect();
    const init: MouseEventInit = {
      bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window,
    };
    // The key is CONSUMED and the whole press is synthesised. Letting the
    // browser fire its own click after ours was not enough: a row that moves
    // focus into the paper (Insert ▸ Table) then received the rest of the Enter
    // as typing — a stray second undo step, measured.
    e.preventDefault();
    e.stopPropagation();
    b.dispatchEvent(new MouseEvent('mousedown', init));
    b.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }));
    b.dispatchEvent(new MouseEvent('click', { ...init, buttons: 0, detail: 1 }));
    // A row that ran and closed its menu leaves focus on a hidden button, i.e.
    // nowhere. Unless the action put focus somewhere itself (into the paper, a
    // dialog), hand it back to the menu's trigger.
    if (menu) {
      const trig = triggerOf(menu);
      requestAnimationFrame(() => {
        const a = document.activeElement as HTMLElement | null;
        if (!a || a === document.body || (menu.hidden && menu.contains(a))) trig?.focus();
      });
    }
  }, true);
}

// ───────────────────────────────────────────────────────────── 5. live

let live: HTMLElement | null = null;
const say = (msg: string) => {
  if (!live) return;
  // clear first, so the same sentence twice is announced twice
  live.textContent = '';
  setTimeout(() => { if (live) live.textContent = msg; }, 50);
};

function wireLive(): void {
  live = document.createElement('div');
  live.className = 't-sr';
  live.id = 't-live';
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('data-bento-transient', '');
  (document.getElementById('app') ?? document.body).appendChild(live);
  // Saved / unsaved: the Save button's own label is the one source of truth
  // for that state (main.ts paintTitle), so it is what is watched.
  const lbl = document.querySelector<HTMLElement>('#save .t-lbl');
  if (lbl) {
    let last = lbl.textContent;
    new MutationObserver(() => {
      const now = lbl.textContent;
      if (now === last) return;
      last = now;
      if (now === t('Saved')) say(t('Saved'));
    }).observe(lbl, { childList: true, characterData: true, subtree: true });
  }
}

let lastPages = -1;
function announcePages(n: number): void {
  if (lastPages >= 0 && n !== lastPages) say(n === 1 ? t('1 page') : t('{n} pages', { n }));
  lastPages = n;
}

// ───────────────────────────────────────────────────────────── 6. atoms

function nameAtoms(paper: HTMLElement): void {
  for (const sup of paper.querySelectorAll<HTMLElement>('sup.t-note')) {
    const n = (sup.textContent ?? '').trim();
    const name = t('Footnote {n}', { n });
    if (sup.getAttribute('aria-label') !== name) sup.setAttribute('aria-label', name);
  }
}

// ───────────────────────────────────────────────────────────── wiring

registerReady(ctx => {
  wireEditor(ctx);
  wireMenus();
  wireTabs();
  wireNames();
  wireKeyActivation();
  wireLive();
  nameAtoms(ctx.editor.host);
});

registerPaginated((ctx, metrics, host) => {
  nameAtoms(host);
  const pages = (metrics as { pages?: unknown[] } | null)?.pages?.length ?? 0;
  announcePages(pages || 1);
  void ctx;
});

/** For the rig: what this module would announce, without waiting on a reader. */
export const _a11y = { say: (m: string) => say(m) };
