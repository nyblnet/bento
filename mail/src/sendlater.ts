// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Send later (DECISIONS 2026-12-21, "send later is held by the server").
//
// THE SERVER HOLDS IT. "Send later" is offered only when the account sending
// the message says its server can hold mail (the JMAP submission capability's
// maxDelayedSend > 0), and the chosen time asks the server to release it then
// (FUTURERELEASE: HOLDUNTIL on the envelope, jmap.ts send()). Nothing waits in
// this page or this file: once the server has taken it, the tab can close.
// Where the server cannot hold mail there is no Send later at all, rather than
// a local outbox that sends only while a tab happens to be open.
//
// THE TIMES are the viewer's clock and zone (ctx.viewerTz()): Tomorrow 8:00 is
// 8:00 where the viewer is. A time further ahead than the server holds mail is
// not offered (a preset is shown disabled, the custom field says how far it
// may go). The message then goes through the composer's own Send: the same
// outgoing() check and the same Undo send hold (send.ts) as a send now.
//
// The times are worked out in latertime.ts (pure, no DOM, a node rig's);
// this is the picker. Everything on screen is built with textContent.

import './sendlater.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { openDialog, textButton, fullDate } from './mail-ui.ts';
import { zonedToInstant } from './ical.ts';
import { laterPresets, laterProblem, wallValue, holdLimit, type LaterPreset } from './latertime.ts';


// ─────────────────────────────────────────────────────────────── the picker

/**
 * The Send later sheet, over the composer. `send(at)` is the composer's own
 * Send with a time; it is called once, after this sheet has closed.
 */
export function openSendLater(o: { tz: string; maxSeconds: number; account: string; send: (at: number) => void }): void {
  const now = Date.now();
  const tz = o.tz;
  const list = el('div', 'm-later-list');
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', t('Send later'));
  let chosen: number | null = null;
  // A preset is worked out again when it is picked: a sheet left open for an
  // hour must not turn "In 1 hour" into a time already past (which the server
  // would send at once), nor offer a time the server no longer holds.
  const pick = (id: LaterPreset['id']) => {
    const later = Date.now();
    const p = laterPresets(later, tz).find((x) => x.id === id);
    if (!p || laterProblem(p.at, later, o.maxSeconds)) {
      err.textContent = t('That time can no longer be offered. Pick another.');
      return;
    }
    chosen = p.at;
    dlg.close();
  };
  const presets: HTMLButtonElement[] = [];
  for (const p of laterPresets(now, tz)) {
    const b = el('button', 'm-later-preset');
    b.type = 'button';
    b.dataset.preset = p.id;
    b.append(el('span', 'm-later-name', p.label), el('span', 'm-later-when', fullDate(p.at, tz)));
    const why = laterProblem(p.at, now, o.maxSeconds);
    if (why) {
      b.disabled = true;
      b.title = t('Further ahead than {account} holds mail', { account: o.account });
    } else b.addEventListener('click', () => pick(p.id));
    presets.push(b);
    list.append(b);
  }
  // the arrow keys move between the presets, as in a menu
  list.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const on = presets.filter((b) => !b.disabled);
    const i = on.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    on[(i + (e.key === 'ArrowDown' ? 1 : on.length - 1)) % on.length].focus();
  });
  presets.find((b) => !b.disabled)?.setAttribute('data-autofocus', '');

  const custom = el('label', 'm-later-custom');
  const input = el('input', 'mv-input m-later-input');
  input.type = 'datetime-local';
  input.step = '60';
  const first = laterPresets(now, tz).find((p) => !laterProblem(p.at, now, o.maxSeconds));
  input.value = wallValue(first?.at ?? now + 3600000, tz);
  input.min = wallValue(now, tz);
  input.max = wallValue(now + o.maxSeconds * 1000, tz);
  input.setAttribute('aria-label', t('Date and time'));
  custom.append(el('span', 'm-later-k', t('Pick a date and time')), input);
  const err = el('div', 'mv-field-err m-later-err');
  err.setAttribute('role', 'status');
  const note = el('p', 'mv-dialog-text m-later-note',
    t('{account} holds the message and sends it then, even if this file is closed. It can hold mail up to {limit} ahead.', { account: o.account, limit: holdLimit(o.maxSeconds) }));

  const schedule = (): void | false => {
    const at = zonedToInstant(input.value, tz, tz);
    switch (laterProblem(at, Date.now(), o.maxSeconds)) {
      case 'invalid': err.textContent = t('Enter a date and a time.'); input.focus(); return false;
      case 'past': err.textContent = t('Pick a time in the future.'); input.focus(); return false;
      case 'far': err.textContent = t('{account} holds mail up to {limit} ahead. Pick an earlier time.', { account: o.account, limit: holdLimit(o.maxSeconds) }); input.focus(); return false;
    }
    chosen = at;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (schedule() !== false) dlg.close(); }
  });

  const dlg = openDialog({
    title: t('Send later'), cls: 'm-later',
    body: [list, custom, err, note],
    actions: [{ label: t('Schedule send'), kind: 'primary', run: schedule }],
    onClose: () => {
      const at = chosen;
      // after the sheet has closed and given focus back to the composer
      if (at !== null) setTimeout(() => o.send(at), 0);
    },
  });
}

/** The composer's "Send later…" button. */
export function laterButton(run: () => void): HTMLButtonElement {
  const b = textButton(t('Send later…'), run, 'm-later-btn');
  b.title = t('Send later (⌘⇧↵): your mail server holds it and sends it at the time you pick');
  return b;
}

/** The open composer's Send later, for the command list (⌘⇧↵ is the
 *  composer's own key). */
let activeLater: (() => void) | null = null;
export function setActiveLater(fn: (() => void) | null): void { activeLater = fn; }

export const sendLaterCommand = () => ({
  id: 'compose.send-later', group: 'write' as const, label: () => t('Send later, in the composer'), shown: '⌘⇧↵',
  enabled: () => !!activeLater, run: () => { activeLater?.(); },
});
