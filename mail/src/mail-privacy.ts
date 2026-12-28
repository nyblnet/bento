// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The reader's privacy line and its Unsubscribe action.
//
//   - TRACKERS. sanitize.ts drops every tracking image (trackers.ts decides
//     which) whether or not the reader has allowed images, and reports each
//     one. Here that report becomes one quiet line, "Blocked 3 trackers from
//     Mailchimp, HubSpot", and a list of them on request: who (when known),
//     the host, and why. Only host names are shown, never an address's path.
//
//   - UNSUBSCRIBE (unsubscribe.ts reads the headers). Nothing is sent without
//     the reader choosing it in a dialog that names the host:
//       one-click (RFC 8058, https only): one POST of "List-Unsubscribe=
//         One-Click", with no cookies, no referrer and an opaque answer.
//         Offline, nothing is tried. `mode: 'no-cors'` only allows
//         `redirect: 'follow'`; a redirected POST becomes a GET without the
//         body, still without cookies, so following carries nothing more.
//       mailto: a draft in Drafts, addressed as the header says, opened for
//         review. This file has no account, so it is never sent from here.
//       a web page (no one-click, or http): opened in a new tab with
//         noopener and noreferrer, after the same kind of dialog a link gets.
//
// Every string from a message is set with textContent.

import './privacy.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { netFetch, SandboxedError } from '../../kernel/src/net.ts';
import { uid } from './model.ts';
import { buildMessage, summarize } from './mime.ts';
import { openDialog, icon, count } from './mail-ui.ts';
import { myAddress, askFrom, openComposer } from './mail-compose.ts';
import { draftsFolder } from './drafts.ts';
import { offlineEnabled, webActions } from './offline.ts';
import { trackerNames, type TrackerHit, type TrackerReason } from './trackers.ts';
import { ONE_CLICK_BODY, type Unsubscribe, type UnsubMail, type UnsubWeb } from './unsubscribe.ts';

// ───────────────────────────────────────────────────────────── trackers

/** "Blocked 3 trackers from Mailchimp, HubSpot". `n` counts every tracker,
 *  `found` the ones described (capped by the sanitizer). */
export function trackerLine(found: readonly TrackerHit[], n: number): string {
  const { names } = trackerNames(found);
  const unnamed = Math.max(0, n - found.filter((h) => h.name).length);
  const from = names.join(', ');
  if (n === 1) return from ? t('Blocked a tracker from {names}', { names: from }) : t('Blocked a tracker');
  if (!from) return t('Blocked {n} trackers', { n: count(n) });
  if (!unnamed) return t('Blocked {n} trackers from {names}', { n: count(n), names: from });
  return t('Blocked {n} trackers from {names} and {k} more', { n: count(n), names: from, k: count(unnamed) });
}

function reason(why: TrackerReason): string {
  switch (why) {
    case 'host': return t('A known tracking service');
    case 'pixel': return t('An image too small to see');
    case 'hidden': return t('A hidden image');
    default: return t('An address shaped like a tracking pixel');
  }
}

/** The list behind the line. */
export function showTrackers(found: readonly TrackerHit[], n: number): void {
  const list = el('ul', 'mv-trk-list');
  for (const h of found) {
    const li = el('li', 'mv-trk-item');
    li.dataset.why = h.why;
    const top = el('div', 'mv-trk-top');
    top.append(el('span', 'mv-trk-name', h.name || t('Unknown tracker')), el('span', 'mv-trk-host', h.host));
    li.append(top, el('div', 'mv-trk-why', reason(h.why)));
    list.append(li);
  }
  const body: HTMLElement[] = [
    el('p', 'mv-dialog-text', t('None of these was loaded, and none will be, even if you load the images in this message. Each would have told the sender when and where you opened it.')),
    list,
  ];
  if (n > found.length) body.push(el('p', 'mv-dialog-text', t('And {n} more.', { n: count(n - found.length) })));
  openDialog({ title: t('Trackers in this message'), cls: 'mv-trkdlg', body, cancel: t('Close'), actions: [] });
}

// ───────────────────────────────────────────────────────────── unsubscribe

/** One-click requests already sent this session, by address: a second press
 *  says so instead of sending again. Never saved. */
const sent = new Set<string>();

function hostBlock(lead: string, host: string): HTMLElement[] {
  return [el('div', 'mv-link-lead', lead), el('div', 'mv-link-host', host)];
}

function warnList(lines: string[]): HTMLElement {
  const list = el('ul', 'mv-link-warns');
  for (const w of lines) {
    const li = el('li', 'mv-link-warn');
    li.append(icon('warn', 15), el('span', '', w));
    list.append(li);
  }
  return list;
}

async function postOneClick(ctx: AppContext, web: UnsubWeb): Promise<void> {
  if (offlineEnabled()) { ctx.toast(t('Offline mode is on. Nothing was sent.')); return; }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    ctx.toast(t('You are offline. Nothing was sent.'));
    return;
  }
  try {
    await netFetch(web.url, {
      method: 'POST',
      body: new URLSearchParams([ONE_CLICK_BODY.split('=') as [string, string]]),
      credentials: 'omit',
      mode: 'no-cors',
      referrerPolicy: 'no-referrer',
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    sent.add(web.url);
    ctx.toast(t('Asked {host} to unsubscribe you', { host: web.host }));
  } catch (e) {
    // Refused before it started (an embedded view), nothing left. Any other
    // failure is an answer that did not come: the site may have the request.
    if (e instanceof SandboxedError) { ctx.toast(t('Could not reach {host}. Nothing changed.', { host: web.host })); return; }
    ctx.toast(offlineEnabled() ? t('Offline mode came on while asking {host}. It is not known whether the request arrived.', { host: web.host })
      : t('No answer from {host}. It is not known whether the request arrived.', { host: web.host }));
  }
}

function oneClick(ctx: AppContext, web: UnsubWeb): void {
  if (offlineEnabled()) { ctx.toast(t('Offline mode is on. Nothing was sent.')); return; }
  if (sent.has(web.url)) { ctx.toast(t('You already asked {host} to unsubscribe you', { host: web.host })); return; }
  openDialog({
    title: t('Unsubscribe from this list?'),
    cls: 'mv-linkdlg mv-unsubdlg',
    body: [
      ...hostBlock(t('One request goes to'), web.host),
      el('p', 'mv-dialog-text', t('It says only that you want no more mail from this list. It carries no cookies and no page address, but the sender learns your network address. Mail already on its way may still arrive.')),
    ],
    actions: [{ label: t('Unsubscribe'), kind: 'primary', run: () => { void postOneClick(ctx, web); } }],
  });
}

function openPage(web: UnsubWeb): void {
  const warns = [t('The sender’s page asks you to confirm. Bento cannot do it for you.')];
  if (!web.secure) warns.push(t('This link is not encrypted (http).'));
  const go = webActions(web.url, {
    label: t('Open'), kind: web.secure ? 'primary' : undefined,
    tip: t('Opens in a new tab. The site is not told where you came from.'),
  }, () => openPage(web));
  openDialog({
    title: t('Unsubscribe on the sender’s site?'),
    cls: `mv-linkdlg mv-unsubdlg${web.secure ? '' : ' mv-linkdlg-warn'}`,
    body: [...hostBlock(t('This opens a page on'), web.host), warnList(warns), ...go.note],
    actions: go.actions,
  });
}

/** A draft to the list's unsubscribe address, saved in Drafts and opened for review. */
function mailDraft(ctx: AppContext, m: UnsubMail): void {
  const me = myAddress();
  if (!me) { askFrom(() => mailDraft(ctx, m)); return; }
  const to = [{ name: '', addr: m.to }];
  // list servers read the subject: it stays as the header gave it, or the
  // word RFC 2369's examples use
  const subject = m.subject || 'unsubscribe';
  const text = m.body ? `${m.body.replace(/\n+$/, '')}\n` : '';
  const raw = buildMessage({ from: me, to, subject, text, date: Date.now() });
  let id = '';
  ctx.store.commit((doc) => {
    const taken = new Set<string>();
    for (const f of doc.folders) for (const x of f.messages) taken.add(x.id);
    id = uid('m');
    while (taken.has(id)) id = uid('m');
    draftsFolder(doc.folders).messages.push({ id, raw, sum: summarize(raw), flags: { seen: true, draft: true }, labels: [], added: Date.now() });
  }, t('Unsubscribe by email'));
  ctx.toast(t('An unsubscribe email to {address} is in Drafts', { address: m.to }));
  openComposer(ctx, { to, cc: [], subject, text, draftId: id, title: t('Unsubscribe by email') });
}

/** Do what the message's headers offer, the best way first. */
export function unsubscribe(ctx: AppContext, u: Unsubscribe): void {
  if (u.best === 'oneClick' && u.web) oneClick(ctx, u.web);
  else if (u.best === 'mail' && u.mail) mailDraft(ctx, u.mail);
  else if (u.web) openPage(u.web);
}

/** The header button's tooltip: what pressing it will do. */
export function unsubscribeTip(u: Unsubscribe): string {
  if (u.best === 'oneClick' && u.web) return t('Ask {host} to stop sending this list', { host: u.web.host });
  if (u.best === 'mail' && u.mail) return t('Write an unsubscribe email to {address}', { address: u.mail.to });
  return t('Open the sender’s unsubscribe page on {host}', { host: u.web?.host ?? '' });
}
