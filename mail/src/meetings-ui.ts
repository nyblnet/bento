// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Meetings, the screen part: the "next meeting" chip in the bar (both views),
// the J key that joins it, the Join button in the event dialog, and
// reminders while the file is open. The rules (which link, which meeting,
// when a reminder is due) are in meetings.ts.
//
// JOINING IS ASKED, NEVER DONE. An event may come from a stranger's
// invitation and the file does not record whose an event was, so a join link
// gets the mail reader's treatment: the dialog shows the host it opens (and
// every reason to hesitate, from sanitize.ts' inspectLink), the person
// chooses, and the tab opens with noopener,noreferrer. The dialog's Join is
// focused, so J then Enter is the whole gesture.
//
// REMINDERS are viewer state (localStorage, never in the file), off until
// the person turns them on in Preferences. They are timers in this page:
// nothing is registered with any server, nothing is fetched, and a closed
// file reminds no one. With notifications allowed they are system
// notifications; otherwise a message in the window.
//
// Event text is shown with textContent only.

import './meetings.css';
import { el, button, setTip } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { openDialog, icon } from './mail-ui.ts';
import { inspectLink } from './sanitize.ts';
import { webActions } from './offline.ts';
import { fmtTime } from './cal-ui.ts';
import {
  SERVICE_NAMES, dueReminders, findJoinLink, joinLinkOf, nextMeeting, reminders, upcoming,
  type JoinLink, type JoinSource, type Upcoming,
} from './meetings.ts';

const MIN = 60000;
/** how far ahead the chip looks */
const HORIZON = 60 * MIN;
/** how far ahead reminders are gathered (a VALARM may be days early; a day covers the usual) */
const AHEAD = 26 * 60 * MIN;
const PREF_KEY = 'bento-mail-remind';

export type RemindPref = 'off' | 'own' | '5' | '10' | '15' | '30';
const PREFS: RemindPref[] = ['off', 'own', '5', '10', '15', '30'];

export function remindPref(): RemindPref {
  let v: string | null = null;
  try { v = localStorage.getItem(PREF_KEY); } catch { /* private mode */ }
  return PREFS.includes(v as RemindPref) ? (v as RemindPref) : 'off';
}

const listeners: Array<() => void> = [];

/** The video-camera mark, in the bar's stroke. */
function camera(size = 16): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ['m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11', 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z']) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

/** "Join Zoom", or "Join meeting" for a link that names no service. */
export function joinLabel(link: JoinLink): string {
  return link.service === 'link' ? t('Join meeting') : t('Join {service}', { service: SERVICE_NAMES[link.service] });
}

/** Show where a join link goes, and open it only when the person says so. */
export function confirmJoin(link: JoinLink, title: string): void {
  const rep = inspectLink(link.url, '');
  if (!rep.url) return;
  const body: HTMLElement[] = [];
  if (title) body.push(el('div', 'm-join-event', title));
  body.push(el('div', 'mv-link-lead', t('This opens')));
  body.push(el('div', 'mv-link-host', rep.shown || rep.host));
  if (rep.shown && rep.shown !== rep.host) body.push(el('div', 'mv-link-puny', rep.host));
  body.push(el('div', 'mv-link-url', rep.url));
  if (rep.warn.length) {
    const list = el('ul', 'mv-link-warns');
    for (const w of rep.warn) {
      const li = el('li', 'mv-link-warn');
      li.append(icon('warn', 15), el('span', '', t(w)));
      list.append(li);
    }
    body.push(list);
  }
  const named = link.service !== 'link';
  const web = webActions(rep.url, {
    label: t('Join'), kind: rep.warn.length ? undefined : 'primary',
    tip: t('Opens in a new tab. The site is not told where you came from.'),
  }, () => confirmJoin(link, title));
  body.push(...web.note);
  openDialog({
    title: named ? t('Join {service}?', { service: SERVICE_NAMES[link.service] }) : t('Open this meeting link?'),
    cls: `mv-linkdlg m-joindlg${rep.warn.length ? ' mv-linkdlg-warn' : ''}`,
    body,
    actions: web.actions,
  });
}

/**
 * The event dialog's Join row: a button for the link the fields hold now,
 * with its host beside it. `paint` re-reads the fields (call it as the place
 * or notes are typed).
 */
export function joinRow(source: () => JoinSource, title: () => string): { node: HTMLElement; paint(): void } {
  const node = el('div', 'm-joinrow');
  node.dataset.field = 'join';
  let link: JoinLink | null = null;
  const b = button('cal-btn m-joinbtn', () => { if (link) confirmJoin(link, title()); });
  b.dataset.act = 'join';
  const host = el('span', 'm-joinhost');
  node.append(b, host);
  const paint = () => {
    link = findJoinLink(source());
    node.hidden = !link;
    if (!link) return;
    b.replaceChildren(camera(15), el('span', '', joinLabel(link)));
    b.dataset.service = link.service;
    host.textContent = inspectLink(link.url, '').shown || link.host;
    b.title = t('Asks first, then opens {host} in a new tab', { host: link.host });
  };
  paint();
  return { node, paint };
}

/** The Preferences row: when to be reminded. */
export function reminderPrefRow(): HTMLElement {
  const row = el('div', 'm-pref');
  row.append(el('label', 'm-pref-k', t('Event reminders')));
  const pick = el('select', 'mv-input m-pref-remind');
  pick.setAttribute('aria-label', t('Event reminders'));
  pick.title = t('While this file is open. An event’s own reminders are used when it has them.');
  pick.dataset.pref = 'remind';
  const names: Record<RemindPref, string> = {
    off: t('Off'), own: t('Only the event’s own'),
    5: t('5 minutes before'), 10: t('10 minutes before'), 15: t('15 minutes before'), 30: t('30 minutes before'),
  };
  for (const p of PREFS) {
    const o = el('option', '', names[p]);
    o.value = p;
    pick.append(o);
  }
  pick.value = remindPref();
  const note = el('span', 'm-pref-note');
  const paintNote = () => {
    const perm = typeof Notification === 'undefined' ? 'denied' : Notification.permission;
    note.textContent = pick.value !== 'off' && perm !== 'granted' ? t('Notifications are off: reminders show in this window.') : '';
    note.hidden = !note.textContent;
  };
  pick.addEventListener('change', () => {
    try { localStorage.setItem(PREF_KEY, pick.value); } catch { /* private mode */ }
    if (pick.value !== 'off' && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        void Promise.resolve(Notification.requestPermission()).then(paintNote, paintNote);
      } catch { /* an engine that refuses outright */ }
    }
    paintNote();
    for (const f of listeners) f();
  });
  paintNote();
  const wrap = el('div', 'm-pref-v');
  wrap.append(pick, note);
  row.append(wrap);
  return row;
}

/** Mount the chip, the J command and the reminder timers. */
export function mountMeetings(ctx: AppContext): { refresh(): void } {
  const { store, chrome } = ctx;

  const chip = el('div', 'm-meet');
  chip.setAttribute('role', 'group');
  chip.hidden = true;
  const what = button('m-meet-what', () => ctx.show('calendar'));
  const dot = el('span', 'm-meet-dot');
  // the title gives way (ellipsis) before the countdown does
  const text = el('span', 'm-meet-text');
  const name = el('span', 'm-meet-title');
  const countdown = el('span', 'm-meet-when');
  text.append(name, countdown);
  what.append(dot, text);
  const join = button('m-meet-join', () => { void ctx.commands.run('meet.join'); });
  join.append(camera(15), el('span', 'm-btn-label', t('Join')));
  chip.append(what, join);
  // views.ts' window-level Enter (mail.open) would otherwise take Enter from
  // a focused chip button and open a conversation instead: Enter is the button's
  for (const b of [what, join]) b.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.stopPropagation(); });
  chrome.tools.prepend(chip);

  let current: Upcoming | null = null;
  let currentLink: JoinLink | null = null;
  let list: Upcoming[] = [];
  const shown = new Set<string>();
  let timer = 0;

  const titleOf = (u: Upcoming): string => u.title || t('(No title)');

  function when(u: Upcoming, now: number): string {
    const mins = Math.ceil((u.occ.start - now) / MIN);
    if (u.occ.start <= now) return t('now');
    return mins <= 1 ? t('in 1 min') : t('in {n} min', { n: mins });
  }

  function paintChip(now: number) {
    current = nextMeeting(list, now, HORIZON);
    currentLink = current ? joinLinkOf(current.ev, current.occ.key) : null;
    chip.hidden = !current;
    chip.classList.toggle('m-meet-nolink', !currentLink);
    if (!current) return;
    name.textContent = titleOf(current);
    countdown.textContent = when(current, now);
    chip.classList.toggle('m-meet-live', current.occ.start <= now);
    const lines = [titleOf(current), `${fmtTime(current.occ.start, ctx.viewerTz())} – ${fmtTime(current.occ.end, ctx.viewerTz())}`];
    if (currentLink) lines.push(currentLink.host);
    what.title = lines.join('\n');
    what.setAttribute('aria-label', `${name.textContent} ${countdown.textContent}. ${t('Open the calendar')}`);
    join.hidden = !currentLink;
    if (currentLink) setTip(join, `${joinLabel(currentLink)} (J)\n${currentLink.host}`);
  }

  function fire(due: ReturnType<typeof reminders>) {
    const inWindow: string[] = [];
    for (const r of due) {
      shown.add(r.key);
      const u = r.item;
      const mins = Math.max(0, Math.ceil((u.occ.start - Date.now()) / MIN));
      const line = mins <= 0 ? t('{title} starts now', { title: titleOf(u) })
        : mins === 1 ? t('{title} starts in 1 min', { title: titleOf(u) })
          : t('{title} starts in {n} min', { title: titleOf(u), n: mins });
      const at = fmtTime(u.occ.start, ctx.viewerTz());
      let notified = false;
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          const n = new Notification(titleOf(u), { body: `${at} · ${line}`, tag: r.key });
          n.onclick = () => { window.focus(); ctx.show('calendar'); n.close(); };
          notified = true;
        } catch { /* a platform that only notifies from a service worker */ }
      }
      if (!notified) inWindow.push(`${line} · ${at}`);
    }
    if (inWindow.length) ctx.toast(inWindow.join('  ·  '));
  }

  function refresh() {
    clearTimeout(timer);
    const now = Date.now();
    list = upcoming(store.doc.calendars, now - 1, now + AHEAD, ctx.viewerTz());
    paintChip(now);
    const pref = remindPref();
    let nextDue = Infinity;
    if (pref !== 'off') {
      const all = reminders(list, pref === 'own' ? null : +pref);
      fire(dueReminders(all, now, shown));
      for (const r of all) if (r.at > now && !shown.has(r.key)) { nextDue = r.at; break; }
    }
    // wake for the next reminder, and at least every 30 s for the chip's countdown
    const wait = Math.max(500, Math.min(nextDue - now, 30000));
    timer = window.setTimeout(refresh, wait);
  }

  let queued = false;
  const soon = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; refresh(); }); };
  store.on(soon);
  listeners.push(soon);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(); });

  ctx.commands.add({
    id: 'meet.join', group: 'calendar', label: () => t('Join the current or next meeting'), keys: ['J'],
    run: () => {
      refresh();
      if (!current) { ctx.toast(t('No meeting in the next hour.')); return; }
      if (!currentLink) { ctx.toast(t('{title} has no join link.', { title: titleOf(current) })); return; }
      confirmJoin(currentLink, titleOf(current));
    },
  });

  refresh();
  return { refresh };
}
