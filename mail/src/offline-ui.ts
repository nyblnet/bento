// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The offline switch in Preferences. It is the kernel's (net.ts setOffline),
// the one slides and dash show, not a setting of mail's own: this row shows
// its state as it is, whoever turned it, and turns it.
//
// It can be on for this tab alone. Where the browser keeps no site data the
// kernel holds the switch in memory: nothing leaves this tab, but no other one
// is told and a reload forgets it. The row says that, from what storage holds
// and not from what the last click returned, so it is right in a dialog opened
// again too.

import './offline.css';
import { t } from './i18n.ts';
import { el } from './chrome.ts';
import { offlineEnabled, onOfflineSwitch } from './offline.ts';
import { setOffline } from '../../kernel/src/net.ts';
import { underWay, onSending } from './send.ts';

/** Does storage hold the state this tab is in? */
function kept(): boolean {
  try { return (localStorage.getItem('bento-offline') === 'on') === offlineEnabled(); }
  catch { return !offlineEnabled(); }        // nothing can be read: off is what a reload gives
}

/** What becomes of mail that is on its way out; '' when none is. */
function mailNow(): string {
  const { held, out } = underWay();
  const on = offlineEnabled();
  if (held) {
    if (on) return held === 1 ? t('The message that was waiting to be sent goes to Drafts.') : t('The {n} messages that were waiting to be sent go to Drafts.', { n: held });
    return held === 1 ? t('A message is waiting to be sent. Turn this on now and it goes to Drafts instead.')
      : t('{n} messages are waiting to be sent. Turn this on now and they go to Drafts instead.', { n: held });
  }
  if (out) return on ? '' : t('A message is being sent. Turn this on now and it may or may not arrive; a copy is kept in Drafts.');
  return '';
}

/** The row, and what ends its listening when the dialog closes. */
export function offlinePref(): { node: HTMLElement; box: HTMLInputElement; dispose(): void } {
  const node = el('div', 'm-pref-offline');
  const row = el('label', 'm-pref');
  const box = el('input', 'm-pref-check');
  box.type = 'checkbox';
  box.dataset.pref = 'offline';
  row.append(el('span', 'm-pref-k', t('Offline mode')), box);
  const what = el('p', 'm-pref-what', t('Nothing is fetched or sent. Your mail, drafts and search go on working. It covers every Bento page this browser opens from the same place.'));
  what.id = 'm-pref-offline-what';
  box.setAttribute('aria-describedby', what.id);
  const now = el('p', 'm-pref-now');
  now.setAttribute('role', 'status');
  node.append(row, what, now);
  const paint = () => {
    const on = offlineEnabled();
    box.checked = on;
    const lines: string[] = [];
    if (on) lines.push(kept() ? t('Offline mode is on: nothing leaves this computer.')
      : t('Offline mode is on in this tab only. This browser would not save it, so other Bento pages are not told and a reload turns it off.'));
    else if (!kept()) lines.push(t('Offline mode is off in this tab only. This browser would not save it, so a reload turns it on again.'));
    const mail = mailNow();
    if (mail) lines.push(mail);
    const text = lines.join(' ');
    // a countdown repaints four times a second: said once
    if (now.textContent === text) return;
    now.textContent = text;
    // the last row of a long dialog: what it now says would be below the edge
    if (node.contains(document.activeElement)) node.scrollIntoView({ block: 'nearest' });
  };
  box.addEventListener('change', () => { setOffline(box.checked); paint(); });
  const offs = [onOfflineSwitch(paint), onSending(paint)];
  paint();
  return { node, box, dispose: () => { for (const f of offs) f(); } };
}
