// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Scheduled: the messages the mail server holds for later (Send later,
// sendlater.ts), as a list in the mail sidebar (sidelists.ts).
//
// The list is the server's: EmailSubmission/query for undoStatus 'pending'
// (sync.ts scheduled()), asked after each sync and after each Send later. It
// is never in the file or the mail cache. When an account cannot be asked
// (offline, signed out, not synced yet) the list says so, and shows nothing
// it cannot vouch for: a time remembered from earlier may already have gone.
//
// "Cancel send" cancels the submission on the server (undoStatus 'canceled')
// and puts the message back in the account's Drafts in the same request; a
// sync then shows it there. Too late (the server has sent it): it says so.
//
// Everything on screen is built with textContent: subjects, names and
// previews are the server's text.

import './sendlater.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { SyncEngine, SendReason } from './sync.ts';
import { SendError } from './sync.ts';
import { textButton, fullDate, count } from './mail-ui.ts';
import { registerSideList, sideListsChanged, showSideList } from './sidelists.ts';

export const SCHEDULED = 'scheduled';

function cancelFail(r: SendReason): string {
  switch (r) {
    case 'gone': return t('Too late to cancel: the server has already sent it.');
    case 'signedout': case 'auth': return t('Not cancelled: sign in to the account again, then try once more.');
    case 'mode': return t('Not cancelled: offline mode is on. It will still be sent at its time.');
    case 'maybe': return t('It is not known whether the send was cancelled. Look here again when you are connected.');
    case 'network': return t('Not cancelled: the mail server could not be reached. It will still be sent at its time.');
    default: return t('Not cancelled: the mail server did not take it back. It will still be sent at its time.');
  }
}

export function mountScheduled(ctx: AppContext, engine: SyncEngine): void {
  const busy = new Set<string>();

  function paint(box: HTMLElement): void {
    const { list, unknown } = engine.scheduled();
    const accounts = engine.accounts();
    const wrap = el('div', 'm-sched');
    if (unknown.length) {
      const states = unknown.map((id) => engine.status(id).state);
      const line = states.includes('syncing')
        ? t('Asking your mail server what it holds…')
        : unknown.some((id) => engine.status(id).reason === 'mode')
          ? t('Scheduled sends are held by your server, which sends them at their time. Turn offline mode off to see them.')
        : states.includes('offline')
          ? t('Scheduled sends are held by your server. Connect to the internet to see them.')
          : t('Scheduled sends are held by your server. Sign in to see them.');
      const p = el('p', 'm-sched-unknown', line);
      p.setAttribute('role', 'status');
      wrap.append(p);
    }
    if (!list.length && !unknown.length) {
      const none = el('div', 'mv-rows-none');
      none.append(el('p', 'mv-rows-none-lead', t('Nothing is scheduled.')),
        el('p', '', t('In the composer, Send later… picks a time. Your mail server holds the message until then.')));
      wrap.append(none);
    }
    const tz = ctx.viewerTz();
    for (const s of list) {
      const row = el('div', 'm-sched-row');
      row.dataset.submission = s.id;
      const when = el('time', 'm-sched-when', t('Sends {when}', { when: fullDate(s.sendAt, tz) }));
      when.dateTime = new Date(s.sendAt).toISOString();
      const to = el('div', 'm-sched-to', s.to.length ? t('To: {names}', { names: s.to.slice(0, 3).join(', ') }) : t('(no recipients)'));
      const subject = el('div', 'm-sched-subject', s.subject || t('(no subject)'));
      const main = el('div', 'm-sched-main');
      main.append(when, to, subject);
      if (s.preview) main.append(el('div', 'm-sched-snip', s.preview));
      if (accounts.length > 1) main.append(el('div', 'm-sched-acct', s.account));
      const cancel = textButton(t('Cancel send'), () => void cancelOne(s.accountId, s.id), 'm-sched-cancel');
      cancel.title = t('Stop it and put it back in Drafts');
      // Enter on the focused button presses it: kept from the page's own keys
      // (where Enter opens the conversation under the cursor)
      cancel.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation(); });
      if (busy.has(s.id)) { cancel.disabled = true; cancel.textContent = t('Cancelling…'); }
      row.append(main, cancel);
      wrap.append(row);
    }
    box.append(wrap);
  }

  async function cancelOne(accountId: string, id: string): Promise<void> {
    if (busy.has(id)) return;
    busy.add(id);
    sideListsChanged();
    try {
      await engine.cancelScheduled(accountId, id);
      ctx.toast(t('Send cancelled. The message is back in Drafts.'));
    } catch (e) {
      ctx.chrome.alert(cancelFail(e instanceof SendError ? e.reason : 'failed'));
    } finally {
      busy.delete(id);
      sideListsChanged();
    }
  }

  const n = () => engine.scheduled().list.length;
  registerSideList({
    id: SCHEDULED, icon: 'schedule',
    name: () => t('Scheduled'),
    count: n,
    shown: () => engine.accounts().length > 0 && engine.canSchedule(),
    countText: () => (n() === 1 ? t('1 message') : t('{n} messages', { n: count(n()) })),
    render: paint,
  });
  // a sync reports many times; repaint only when what this list shows changed
  let last = '';
  engine.onStatus(() => {
    const { list, unknown } = engine.scheduled();
    const key = JSON.stringify([engine.accounts().length > 0 && engine.canSchedule(), list.map((s) => [s.id, s.sendAt]),
      unknown.map((id) => [engine.status(id).state, engine.status(id).reason])]);
    if (key === last) return;
    last = key;
    sideListsChanged();
  });

  ctx.commands.add({
    id: 'mail.scheduled', group: 'go', label: () => t('Go to Scheduled'), view: 'mail',
    enabled: () => engine.accounts().length > 0 && engine.canSchedule(),
    run: () => showSideList(SCHEDULED),
  });
}
