// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Send, with Undo send (DECISIONS 2026-12-21, "sending is send-now, with an
// undo held in memory").
//
// The composer (mail-compose.ts) asks `route()` whether its From address can
// be sent from, builds the message, passes it through outgoing() and hands
// it to `hold()`. From then on:
//
//   1. THE HOLD. The message exists only in this page for the viewer's chosen
//      number of seconds. A toast says "Sending…" with a countdown and Undo.
//      Undo (the button, `z`, or ⌘Z while the toast shows) reopens the
//      composer with everything as it was. Nothing has been requested, so
//      the server never heard of it. Closing the tab now does not send it;
//      the leave warning says so.
//   2. THE SEND. sync.ts send(): upload, Email/import into Drafts,
//      EmailSubmission/set moving it to Sent. Exactly once, never retried.
//   3. THE OUTCOME. Sent: the draft it was opened from (if a local one) is
//      removed in one named step, and a sync shows the message in Sent.
//      Not sent: it is put in the document's Drafts, and a message that stays
//      on screen says why, in the app's own words.
//
// An invitation's answer (invite.ts) goes through the same hold, with its own
// toast words, a key (a second answer replaces the one waiting) and a check
// that what it answers still stands when the hold ends.
//
// SEND LATER (sendlater.ts) goes through the same hold: `sendAt` on the
// Outgoing, and step 2 asks the server to hold the message until then
// (FUTURERELEASE). The server holds it, never this page.
//
// The hold length is a viewer preference (localStorage), never the file's.
// Everything on screen is built with textContent.

import './send.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { SyncEngine, SendRoute, SendReason } from './sync.ts';
import { offlineEnabled } from './offline.ts';
import { SendError } from './sync.ts';
import { mem, textButton, fullDate } from './mail-ui.ts';
import { isRemoteMessage } from './remote.ts';
import { sendLaterCommand } from './sendlater.ts';
import { mountScheduled } from './scheduled.ts';

// ─────────────────────────────────────────────────────── the preference

export const HOLD_CHOICES = [5, 10, 20, 30] as const;
const HOLD_KEY = 'bento-mail-undo-send';

/** Seconds a sent message waits, in memory, for an Undo. */
export function holdSeconds(): number {
  const n = Number(mem.get(HOLD_KEY));
  return (HOLD_CHOICES as readonly number[]).includes(n) ? n : 10;
}

/** The Preferences row: how long Undo send waits. */
export function undoSendPref(): HTMLElement {
  const row = el('div', 'm-pref');
  row.append(el('label', 'm-pref-k', t('Undo send')));
  const pick = el('select', 'mv-input m-pref-undo');
  pick.setAttribute('aria-label', t('Undo send'));
  pick.title = t('How long a sent message waits on this device before it goes, so you can take it back');
  for (const n of HOLD_CHOICES) {
    const o = el('option', '', t('{n} seconds', { n }));
    o.value = String(n);
    pick.append(o);
  }
  pick.value = String(holdSeconds());
  pick.addEventListener('change', () => mem.set(HOLD_KEY, pick.value));
  row.append(pick);
  return row;
}

// ───────────────────────────────────────────────────────────── routing

let engine: SyncEngine | null = null;
let app: AppContext | null = null;

/** Can `addr` be sent from, and through which account? */
export function route(addr: string, exact = false): SendRoute {
  return engine ? engine.sender(addr, exact) : { ok: false, why: 'none' };
}

/** Called whenever what route() answers may have changed. Returns the unsubscribe. */
export function onRouteChange(fn: () => void): () => void {
  return engine ? engine.onStatus(fn) : () => undefined;
}

/** The composer's sentence about sending from `addr`. */
export function routeNote(r: SendRoute, addr: string): string {
  if (r.ok && offlineEnabled()) return t('Offline mode is on. Send puts the message in Drafts; nothing leaves this computer.');
  if (r.ok) return t('Sends through {account}. After Send you have {n} seconds to undo it.', { account: r.account, n: holdSeconds() });
  const keep = t('Save it as a draft in this file, or download it as a .eml file and send it from another mail program.');
  const account = r.account ?? '';
  switch (r.why) {
    case 'nomatch': return `${t('None of the connected accounts sends from {addr}.', { addr })} ${keep}`;
    case 'checking': return `${t('Checking whether {account} can send from {addr}…', { account, addr })} ${keep}`;
    case 'offline': return `${offlineEnabled() ? t('Offline mode is on, so {account} cannot be asked whether it sends from {addr}.', { account, addr })
      : t('{account} is offline, so it cannot be asked whether it sends from {addr}.', { account, addr })} ${keep}`;
    case 'signedout': return `${t('Sign in to {account} again to send from it.', { account })} ${keep}`;
    case 'nosubmit': return `${t('{account} does not allow sending with this token.', { account })} ${keep}`;
    case 'noidentity': return `${t('{account} has no sending address for {addr}.', { account, addr })} ${keep}`;
    default: return t('This file has no account to send from yet. Save the message as a draft in this file, or download it as a .eml file and send it from another mail program.');
  }
}

function failText(r: SendReason): string {
  switch (r) {
    case 'signedout': return t('Not sent: this device is not signed in to the account. The message is in Drafts.');
    case 'auth': return t('Not sent: the server refused the sign-in. The message is in Drafts.');
    case 'mode': return t('Not sent: offline mode is on. The message is in Drafts.');
    case 'network': return t('Not sent: the mail server could not be reached. The message is in Drafts.');
    case 'refused': return t('Not sent: the mail server refused the message. It is in Drafts.');
    case 'mailboxes': return t('Not sent: the account has no Drafts or Sent mailbox. The message is in Drafts.');
    case 'maybe': return t('It is not known whether the message was sent. Look in Sent before sending it again. A copy is in Drafts.');
    case 'later': return t('Not scheduled: the mail server cannot hold the message until then. It is in Drafts.');
    default: return t('Not sent: something went wrong. The message is in Drafts.');
  }
}

// ──────────────────────────────────────────────────────────── the hold

export interface Outgoing {
  /** the message source, as outgoing() returned it */
  raw: string;
  accountId: string;
  identityId: string;
  /** the local draft it was opened from, removed once it is sent */
  draftId?: string;
  /** back into the composer, as it was */
  reopen(): void;
  /** into the document's Drafts, as one named step */
  toDrafts(label: string): void;
  /** what the toast says while it waits ('Sending…') and once it went ('Message sent') */
  label?: string;
  sent?: string;
  /** one held message per key: withdraw() takes back the one held under it */
  key?: string;
  /** asked when the hold ends: false drops it unsent (what it was for was undone meanwhile) */
  stillWanted?: () => boolean;
  /** Send later: the server holds it until this instant (ms). */
  sendAt?: number;
}

interface Held { o: Outgoing; deadline: number; timer: number }
const held: Held[] = [];
let inflight = 0;

let bar: HTMLElement | null = null;
let barLabel: HTMLElement | null = null;
let barCount: HTMLElement | null = null;
let ticker = 0;

function paint(): void {
  told();
  if (!bar || !barCount) return;
  const h = held.at(-1);
  bar.hidden = !h;
  document.body.classList.toggle('m-sending', !!h);
  if (!h) { clearInterval(ticker); ticker = 0; return; }
  if (barLabel) barLabel.textContent = offlineEnabled() ? t('Offline mode is on: going to Drafts…') : h.o.label ?? (h.o.sendAt === undefined ? t('Sending…') : t('Scheduling…'));
  const left = Math.max(0, Math.ceil((h.deadline - Date.now()) / 1000));
  barCount.textContent = held.length > 1 ? t('{n} s · {m} messages', { n: left, m: held.length }) : t('{n} s', { n: left });
  if (!ticker) ticker = window.setInterval(paint, 250);
}

/** Hold a message for the undo window, then send it. */
export function hold(o: Outgoing): void {
  const ms = holdSeconds() * 1000;
  const h: Held = { o, deadline: Date.now() + ms, timer: 0 };
  h.timer = window.setTimeout(() => release(h), ms);
  held.push(h);
  paint();
}

/** Take back the newest held message. False when none is held. */
export function undoSend(): boolean {
  const h = held.pop();
  if (!h) return false;
  clearTimeout(h.timer);
  paint();
  h.o.reopen();
  return true;
}

/** Take back the message held under `key`, if any (its reopen() runs). */
export function withdraw(key: string): boolean {
  const i = held.findIndex((h) => h.o.key === key);
  if (i < 0) return false;
  const [h] = held.splice(i, 1);
  clearTimeout(h.timer);
  paint();
  h.o.reopen();
  return true;
}

/** Messages held or on their way: what leaving now would affect. */
export const sending = (): number => held.length + inflight;
/** The same, told apart: still waiting here, or already asked of a server. */
export const underWay = (): { held: number; out: number } => ({ held: held.length, out: inflight });

const watchers = new Set<() => void>();
/** Called when either may have changed. Returns the unsubscribe. */
export function onSending(fn: () => void): () => void { watchers.add(fn); return () => { watchers.delete(fn); }; }
const told = (): void => { for (const f of [...watchers]) try { f(); } catch { /* its own trouble, never the message's */ } };

/** Mail a server holds for later, or may (sync.ts). */
export const serverHolds = (): boolean => !!engine?.mayHold();

function release(h: Held): void {
  const i = held.indexOf(h);
  if (i < 0) return;                  // undone
  held.splice(i, 1);
  paint();
  if (!engine || !app) return;
  const ctx = app;
  if (h.o.stillWanted && !h.o.stillWanted()) { ctx.toast(t('Not sent: what it answered was undone.')); return; }
  inflight++;
  told();
  const at = h.o.sendAt;
  engine.send({ accountId: h.o.accountId, identityId: h.o.identityId, raw: h.o.raw, ...(at !== undefined ? { sendAt: at } : {}) }).then(() => {
    const id = h.o.draftId;
    if (id && !isRemoteMessage(id) && ctx.store.doc.folders.some((f) => f.messages.some((m) => m.id === id))) {
      ctx.store.commit((doc) => {
        for (const f of doc.folders) f.messages = f.messages.filter((m) => m.id !== id);
      }, t('Send message'));
    }
    ctx.toast(at === undefined || at <= Date.now() ? h.o.sent ?? t('Message sent') : t('Scheduled for {when}', { when: fullDate(at, ctx.viewerTz()) }));
  }, (e: unknown) => {
    const reason: SendReason = e instanceof SendError ? e.reason : 'failed';
    h.o.toDrafts(at === undefined ? t('Message not sent') : t('Message not scheduled'));
    ctx.chrome.alert(failText(reason));
  }).finally(() => { inflight--; told(); });
}

// ───────────────────────────────────────────────────────────── mounting

/** The toast, the keys, and the leave warning. Once, at boot. */
export function mountSend(ctx: AppContext, sync: SyncEngine): void {
  engine = sync;
  app = ctx;
  bar = el('div', 'm-sendbar');
  bar.hidden = true;
  const label = el('span', 'm-sendbar-text', t('Sending…'));
  label.setAttribute('role', 'status');
  barLabel = label;
  barCount = el('span', 'm-sendbar-count');
  barCount.setAttribute('aria-hidden', 'true');
  // click, never pointerdown: a scroll on a touch screen must not undo
  const undo = textButton(t('Undo'), () => { undoSend(); }, 'm-sendbar-undo');
  undo.title = t('Undo send (Z)');
  bar.append(label, barCount, undo);
  document.body.append(bar);

  ctx.commands.add(
    {
      id: 'mail.undo-send', group: 'write', label: () => t('Undo send, while it is waiting (also ⌘Z)'), keys: ['z'],
      enabled: () => held.length > 0, run: () => { undoSend(); },
    },
    {
      id: 'compose.send', group: 'write', label: () => t('Send, in the composer'), shown: '⌘↵',
      enabled: () => !!activeSend, run: () => { activeSend?.(); },
    },
    sendLaterCommand(),
  );

  // ⌘Z takes back a held message before it takes back an edit: capture, so
  // the app's own undo (views.ts) never sees it. Never in a text field,
  // where ⌘Z is the field's own.
  addEventListener('keydown', (e) => {
    if (!held.length || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'z') return;
    const target = e.target as HTMLElement | null;
    if (target && (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    undoSend();
  }, true);

  addEventListener('beforeunload', (e) => { if (sending()) { e.preventDefault(); e.returnValue = ''; } });
  mountScheduled(ctx, sync);       // what the server holds for later
}

/** The open composer's Send, for the command list (⌘↵ is the composer's own key). */
let activeSend: (() => void) | null = null;
export function setActiveSend(fn: (() => void) | null): void { activeSend = fn; }
