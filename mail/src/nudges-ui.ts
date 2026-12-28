// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Follow-up nudges in the list: the viewer's on/off switch, the line under a
// nudged conversation ("Sent 4 days ago · no reply"), and the dismissal.
//
// WHETHER NUDGES SHOW is the viewer's choice (localStorage), not the
// mailbox's: it is how one person likes to read, and keeping it out of the
// file means no format change for a switch. WHAT WAS DISMISSED is in the file
// (doc.nudges, model.ts), so a dismissal travels with the mailbox and undoes
// like any other change. The rules are in nudges.ts.
//
// Everything shown is built with textContent; a nudge line holds only the
// app's own words and a number.

import './nudges.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { icon, mem, count } from './mail-ui.ts';
import type { Nudge } from './nudges.ts';

const PREF = 'bento-mail-nudges';

/** True when the viewer turned nudges on (off until they do). */
export const nudgesOn = (): boolean => mem.get(PREF) === '1';
export function setNudgesOn(on: boolean): void { if (on) mem.set(PREF, '1'); else mem.del(PREF); }

/** What the line under a nudged conversation says. */
export function nudgeText(n: Nudge): string {
  if (n.kind === 'sent') {
    return n.days === 1 ? t('Sent 1 day ago · no reply') : t('Sent {n} days ago · no reply', { n: count(n.days) });
  }
  return n.days === 1 ? t('Received 1 day ago') : t('Received {n} days ago', { n: count(n.days) });
}

/** The line, with its dismiss control (a click on `.mv-nudge-x` is the list's to handle). */
export function nudgeLine(n: Nudge, keyText: string): HTMLElement {
  const line = el('div', `mv-nudge mv-nudge-${n.kind}`);
  line.append(icon(n.kind === 'sent' ? 'sent' : 'reply', 12), el('span', 'mv-nudge-text', nudgeText(n)));
  const x = el('button', 'mv-nudge-x');
  x.type = 'button';
  const tip = t('Dismiss this nudge');
  x.title = keyText ? `${tip} (${keyText})` : tip;
  x.setAttribute('aria-label', tip);
  x.append(icon('close', 11));
  line.append(x);
  return line;
}

/** The Preferences row: a checkbox, labelled. */
export function nudgesPref(changed: () => void): HTMLElement {
  const row = el('label', 'm-pref m-pref-nudges');
  const box = el('input', 'm-pref-check');
  box.type = 'checkbox';
  box.checked = nudgesOn();
  box.addEventListener('change', () => { setNudgesOn(box.checked); changed(); });
  const text = el('span', 'm-pref-k', t('Follow-up nudges'));
  text.title = t('Bring up mail you sent that got no answer after 3 days, and questions to you left unanswered for 5 days. Worked out on this device from the mailbox.');
  row.append(text, box);
  return row;
}
