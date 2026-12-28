// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Shortcut tips: how the app teaches its keys.
//
// 1. A TOOLTIP on every toolbar button, on hover and on keyboard focus, with
//    the button's name and its key as a chip ("Archive  e"). A button that
//    runs a command says so with data-cmd, and the tooltip reads the label and
//    key from the command (commands.ts, withKey/keyText), so a tooltip can
//    never show a key that does something else. The native `title` is kept
//    (it is what a screen reader and a test read) and set aside only while
//    ours shows, so the two never stack.
//
// 2. A KEYBOARD TIP when the mouse does something a key does: "Tip: press e
//    to Archive". At most once per action in a session, at most
//    TIPS_PER_DAY a day (localStorage, this device), never for a touch (a
//    phone has no keys to learn), and off with Preferences → Show keyboard
//    tips. What was shown is viewer state, never in the file.
//
// Every string goes through t(), and every node is built with textContent.

import './menus.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { withKey, type Commands } from './commands.ts';

const PREF = 'bento-mail-keytips';
const DAY = 'bento-mail-keytips-day';
export const TIPS_PER_DAY = 5;

/** The toolbars whose buttons get a tooltip. */
const TOOLBARS = '.m-bar, .mv-toolbar, .mv-replybar, .mv-side-top, .cal-bar';

/** Bar buttons that run a command but are built elsewhere (chrome.ts,
 *  views.ts, calview.ts): matched here rather than marked there. */
const KNOWN: Array<[string, string]> = [
  ['.m-segbtn[data-view="mail"]', 'view.mail'],
  ['.m-segbtn[data-view="calendar"]', 'view.calendar'],
  ['.cal-bar [data-act="today"]', 'cal.today'],
  ['.cal-bar [data-act="prev"]', 'cal.prev'],
  ['.cal-bar [data-act="next"]', 'cal.next'],
  ['.cal-bar [data-act="new"]', 'cal.new'],
  ['.cal-bar [data-mode="month"]', 'cal.month'],
  ['.cal-bar [data-mode="week"]', 'cal.week'],
  ['.cal-bar [data-mode="agenda"]', 'cal.agenda'],
  ['.m-save', 'file.save'],
];

const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export const keyTipsOn = (): boolean => store.get(PREF) !== 'off';
export function setKeyTips(on: boolean): void { store.set(PREF, on ? 'on' : 'off'); }

/** The command a control runs, if any. */
function cmdOf(node: Element): string {
  const own = (node as HTMLElement).dataset?.cmd;
  if (own) return own;
  for (const [sel, id] of KNOWN) if (node.matches(sel)) return id;
  return '';
}

/** A label and its key, for a tooltip or a tip. The key is '' when it has none. */
function describe(commands: Commands, node: HTMLElement): { label: string; key: string } {
  const id = cmdOf(node);
  const c = id ? commands.get(id) : undefined;
  const title = node.dataset.mTitle ?? node.getAttribute('title') ?? node.getAttribute('aria-label') ?? '';
  if (c) {
    const key = commands.keyText(id);
    // the button's own words when they name the action with its key
    // ("Star (s)", "Reply (r)"), minus the key; otherwise the command's name,
    // with a title that says something else (Today's date) on a second line
    const first = title.split('\n')[0];
    const keyed = /\s*\([^()]{1,6}\)$/.exec(first);
    if (keyed && first.slice(0, keyed.index)) return { label: first.slice(0, keyed.index), key };
    const name = c.label();
    const extra = first && !name.toLocaleLowerCase().includes(first.toLocaleLowerCase()) ? `\n${first}` : '';
    return { label: name + extra, key };
  }
  const m = /^(.*?)\s*\(([^()]{1,6})\)$/.exec(title);
  return m ? { label: m[1], key: m[2] } : { label: title, key: '' };
}

/** "Archive (e)": the text a tooltip says, for a command's button. */
export function tipText(commands: Commands, id: string): string {
  const c = commands.get(id);
  return c ? withKey(c.label(), commands.keyText(id)) : '';
}

export function wireTips(commands: Commands): void {
  // ── the tooltip
  const tip = el('div', 'm-tip');
  tip.setAttribute('role', 'tooltip');
  tip.id = 'm-tip';
  tip.hidden = true;
  document.body.append(tip);
  let on: HTMLElement | null = null;
  let timer = 0;

  const hide = () => {
    clearTimeout(timer);
    if (!on) return;
    // give the native title back, unless the app has set a new one meanwhile
    if (on.dataset.mTitle !== undefined) {
      if (!on.hasAttribute('title')) on.setAttribute('title', on.dataset.mTitle);
      delete on.dataset.mTitle;
    }
    if (on.getAttribute('aria-describedby') === tip.id) on.removeAttribute('aria-describedby');
    on = null;
    tip.hidden = true;
  };
  const show = (b: HTMLElement) => {
    if (!b.isConnected) return;
    const { label, key } = describe(commands, b);
    if (!label) return;
    if (b.hasAttribute('title')) { b.dataset.mTitle = b.getAttribute('title')!; b.removeAttribute('title'); }
    on = b;
    tip.replaceChildren(el('span', 'm-tip-label', label));
    if (key) tip.append(el('kbd', 'm-tip-key', key));
    tip.hidden = false;
    if (!b.hasAttribute('aria-describedby') && !b.hasAttribute('aria-label')) b.setAttribute('aria-describedby', tip.id);
    const r = b.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const left = Math.max(8, Math.min(vw - w - 8, r.left + r.width / 2 - w / 2));
    const below = r.bottom + 6;
    const top = below + h > vh - 8 ? Math.max(8, r.top - h - 6) : below;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  };
  const control = (n: EventTarget | null): HTMLElement | null => {
    const b = (n as HTMLElement | null)?.closest?.<HTMLElement>('button, [role="button"]');
    return b && b.closest(TOOLBARS) && !(b as HTMLButtonElement).disabled ? b : null;
  };

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const b = control(e.target);
    if (b === on) return;
    hide();
    if (b) timer = window.setTimeout(() => show(b), 450);
  });
  document.addEventListener('pointerout', (e) => {
    const b = control(e.target);
    if (b && !b.contains(e.relatedTarget as Node | null)) hide();
  });
  document.addEventListener('focusin', (e) => {
    const b = control(e.target);
    hide();
    if (b && b.matches(':focus-visible')) show(b);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' || !on || !on.matches(':focus')) hide(); }, true);
  document.addEventListener('scroll', hide, true);

  // ── the keyboard tip
  const hint = el('div', 'm-keyhint');
  hint.setAttribute('role', 'status');
  hint.hidden = true;
  document.body.append(hint);
  let hintTimer = 0;
  const taught = new Set<string>();
  let lastPointer = '';
  document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);

  document.addEventListener('click', (e) => {
    // detail 0 is a click made by Enter or Space: that person has the keys
    // and a touch screen teaches no keys, whatever was plugged into it
    if (matchMedia('(hover: none)').matches) return;
    if (e.detail === 0 || lastPointer === 'touch' || lastPointer === 'pen') return;
    const b = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-cmd], button, [role="button"]');
    if (!b || b.closest('.m-ctx')) return; // a menu row already shows its key
    const id = cmdOf(b);
    if (!id || taught.has(id) || !keyTipsOn()) return;
    const key = commands.keyText(id);
    const c = commands.get(id);
    if (!key || !c) return;
    if (!spend()) return;
    taught.add(id);
    // after the click has done its work (a toast, a redraw)
    setTimeout(() => teach(c.label(), key), 0);
  }, true);

  function teach(label: string, key: string) {
    const [before, after] = t('Tip: press {key} to {action}', { action: label }).split('{key}');
    const close = el('button', 'm-keyhint-x', '×');
    close.type = 'button';
    close.title = t('Stop showing keyboard tips');
    close.setAttribute('aria-label', close.title);
    close.addEventListener('click', () => { setKeyTips(false); hint.hidden = true; });
    hint.replaceChildren(el('span', '', before ?? ''), el('kbd', 'm-kbd', key), el('span', '', after ?? ''), close);
    hint.hidden = false;
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => { hint.hidden = true; }, 5000);
  }
}

/** One tip from today's allowance; false when it is spent. */
function spend(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  let n = 0;
  try {
    const v = JSON.parse(store.get(DAY) || '{}') as { day?: unknown; n?: unknown };
    if (v.day === today && typeof v.n === 'number') n = v.n;
  } catch { /* unreadable: a new day */ }
  if (n >= TIPS_PER_DAY) return false;
  store.set(DAY, JSON.stringify({ day: today, n: n + 1 }));
  return true;
}

/** The Preferences row: Show keyboard tips. */
export function keyTipsPref(): HTMLElement {
  const row = el('div', 'm-pref');
  const label = el('label', 'm-pref-k m-pref-check');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = keyTipsOn();
  box.dataset.pref = 'keytips';
  box.addEventListener('change', () => setKeyTips(box.checked));
  label.append(box, el('span', '', t('Show keyboard tips')));
  label.title = t('When you use the mouse for something a key does, say which key, now and then');
  row.append(label);
  return row;
}
