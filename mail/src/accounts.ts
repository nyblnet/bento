// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Accounts: the sheet where a JMAP account is added, signed in again, synced
// and removed, and the small sync status in the bar.
//
// The token typed here goes to sync.ts, which hands it to grants.ts custody
// and nowhere else: the document gets the account's descriptor only (model.ts
// keeps an allowlist of its keys). The password field is cleared as soon as
// it has been read.
//
// Everything on screen is built with textContent. Nothing the server sends is
// shown: a status is one of the app's own sentences (sync.ts reasons), and the
// account's name and address are the person's or the session's username,
// as text.

import './accounts.css';
import { el, button, setTip } from './chrome.ts';
import { t } from './i18n.ts';
import { openDialog, textButton, confirmDialog, count, icon } from './mail-ui.ts';
import type { AppContext } from './ctx.ts';
import { SyncEngine, sessionUrlOk, MIN_TOKEN, type AccountStatus, type SyncReason } from './sync.ts';
import { urlHoldsSecret } from './grants.ts';
import { offlineEnabled, onOfflineSwitch } from './offline.ts';
import type { Account } from './model.ts';

/** The app's own words for a reason. Never the server's. */
function reasonText(r: SyncReason): string {
  switch (r) {
    case 'auth': return t('The server refused the token. Sign in again with a new one.');
    case 'network': return t('The server could not be reached.');
    case 'mode': return t('Offline mode is on. Nothing is sent or fetched until it is off.');
    case 'http': return t('The server answered with an error.');
    case 'protocol': return t('The server sent an answer that could not be used.');
    case 'method': return t('The server could not carry out the request.');
    case 'endpoint': return t('The server asked for the token to be sent somewhere it may not go.');
    case 'cache': return t('The mail cache on this device did not answer.');
    default: return t('Something went wrong.');
  }
}

export function statusText(s: AccountStatus): string {
  switch (s.state) {
    case 'connected': return t('Connected · {n} messages', { n: count(s.messages) });
    case 'syncing': return t('Syncing…');
    case 'offline': return s.reason === 'mode' ? reasonText('mode') : t('Offline');
    case 'signedout': return t('Signed out on this device. Sign in again to sync.');
    default: return reasonText(s.reason);
  }
}

/** The status the bar shows for all accounts together. */
function overall(engine: SyncEngine): { state: string; label: string } | null {
  // First, whatever the accounts say and with none too: pictures and links are
  // off, nothing below can be mended before it is off, and this is the way to
  // the switch. The Accounts sheet still says what each one needs.
  if (offlineEnabled()) return { state: 'offline', label: t('Offline mode') };
  const list = engine.accounts().map((a) => engine.status(a.id).state);
  if (!list.length) return null;
  if (list.includes('syncing')) return { state: 'syncing', label: t('Syncing…') };
  if (list.includes('error')) return { state: 'error', label: t('Sync problem') };
  if (list.includes('signedout')) return { state: 'signedout', label: t('Sign in') };
  if (list.includes('offline')) return { state: 'offline', label: t('Offline') };
  return { state: 'connected', label: t('Up to date') };
}

const hostOf = (a: Account): string => { try { return new URL(a.session ?? '').hostname; } catch { return ''; } };

/** The Accounts sheet. */
export function openAccounts(ctx: AppContext, engine: SyncEngine): void {
  const list = el('div', 'm-acct-list');
  const tokenField = (label: string): HTMLInputElement => {
    const f = el('input', 'mv-input');
    f.type = 'password';
    f.autocomplete = 'off';
    f.spellcheck = false;
    f.placeholder = label;
    f.setAttribute('aria-label', label);
    return f;
  };

  let signingIn = '';
  // The sign-in field outlives a repaint (another account's status changing
  // repaints the list), so a half-typed token is not lost and focus stays.
  let signIn: { field: HTMLInputElement; go: () => void } | null = null;
  /** What had focus in the list, by account and action, so a repaint puts it
   *  back: a keyboard user who pressed Sync now is not dropped onto the page. */
  const focusKey = (): string => {
    const a = document.activeElement as HTMLElement | null;
    if (!a || !list.contains(a)) return '';
    return `${a.closest<HTMLElement>('.m-acct')?.dataset.account ?? ''}|${a.dataset.act ?? ''}`;
  };
  const act = <T extends HTMLElement>(node: T, name: string): T => { node.dataset.act = name; return node; };
  function paintList() {
    const had = focusKey();
    list.replaceChildren();
    if (offlineEnabled()) {
      const line = el('div', 'm-acct-offline');
      line.append(el('span', '', t('Offline mode is on. Nothing is sent or fetched until it is off.')),
        // one sheet at a time: this one closes, and Preferences opens at the switch
        act(textButton(t('Offline mode…'), () => { dlg.close(); ctx.commands.run('app.offline'); }), 'offline'));
      list.append(line);
    }
    const accts = engine.accounts();
    if (!accts.some((a) => a.id === signingIn)) { signingIn = ''; signIn = null; }
    if (!accts.length) list.append(el('p', 'm-acct-empty', t('No accounts yet. Mail in this file stays in this file.')));
    for (const a of accts) {
      const s = engine.status(a.id);
      const row = el('div', 'm-acct');
      row.dataset.account = a.id;
      row.dataset.state = s.state;
      const who = el('div', 'm-acct-who');
      // The host is always shown: it is where a token typed here goes, whatever
      // name and address the file gives the account.
      const host = hostOf(a);
      who.append(el('span', 'm-acct-name', a.name), el('span', 'm-acct-addr', a.address && host ? `${a.address} · ${host}` : a.address || host));
      const st = el('div', 'm-acct-status');
      st.append(el('span', 'm-sync-dot'), el('span', 'm-acct-status-text', statusText(s)));
      const acts = el('div', 'm-acct-acts');
      if (s.state === 'signedout' || (s.state === 'error' && s.reason === 'auth')) {
        acts.append(act(textButton(t('Sign in…'), () => {
          signingIn = a.id;
          signIn = null;
          paintList();
          (signIn as { field: HTMLInputElement } | null)?.field.focus();   // paintList made it
        }), 'signin'));
      } else {
        // aria-disabled, not disabled: a disabled button cannot keep the focus
        // a keyboard user put on it.
        const busy = s.state === 'syncing';
        const b = act(textButton(t('Sync now'), () => { if (!busy) void engine.sync(a.id); }), 'sync');
        b.setAttribute('aria-disabled', String(busy));
        acts.append(b);
      }
      acts.append(act(textButton(t('Remove'), () => {
        confirmDialog(t('Remove {name}?', { name: a.name }),
          t('Its mail leaves this window and this device, and the token is forgotten. Nothing on the server changes.'),
          t('Remove'), () => { void engine.remove(a.id); }, true);
      }), 'remove'));
      row.append(who, st, acts);
      if (signingIn === a.id) {
        const again = el('div', 'm-acct-signin');
        if (!signIn) {
          const field = act(tokenField(t('App token')), 'token');
          const go = () => {
            const v = field.value;
            field.value = '';
            if (v.length < MIN_TOKEN) { field.focus(); return; }
            signingIn = '';
            signIn = null;
            void engine.signIn(a.id, v);
            paintList();
          };
          field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
          signIn = { field, go };
        }
        const { field: tok, go } = signIn;
        again.append(tok, act(textButton(t('Sign in'), go, 'mv-primary'), 'signin-go'));
        row.append(again, el('p', 'm-acct-note m-acct-where', t('The token is sent only to {host}.', { host: host || t('this account’s server') })));
      }
      list.append(row);
    }
    if (had) {
      const [id, name] = had.split('|');
      const back = list.querySelector<HTMLElement>(`.m-acct[data-account="${CSS.escape(id)}"] [data-act="${CSS.escape(name)}"]`);
      const target = back ?? list.querySelector<HTMLElement>(`.m-acct[data-account="${CSS.escape(id)}"] [data-act]`);
      (target ?? url).focus();
    }
  }

  // ── add an account
  const form = el('div', 'm-acct-add');
  form.append(el('h3', 'm-acct-head', t('Add a JMAP account')));
  form.append(el('p', 'm-acct-note', t('Fastmail and other JMAP servers. Use an app token with read access. The token stays on this device and is never saved in the file; in a file opened from disk it lasts until the tab closes.')));
  const url = el('input', 'mv-input m-acct-url');
  url.type = 'url';
  url.spellcheck = false;
  url.placeholder = 'https://api.fastmail.com/jmap/session';
  url.setAttribute('aria-label', t('Session address'));
  const token = tokenField(t('App token'));
  token.classList.add('m-acct-token');
  const name = el('input', 'mv-input m-acct-label');
  name.type = 'text';
  name.maxLength = 80;
  name.placeholder = t('Name (optional)');
  name.setAttribute('aria-label', t('Name (optional)'));
  const err = el('div', 'mv-field-err m-acct-err');
  err.setAttribute('role', 'status');
  let allow: string[] = [];
  let busy = false;
  const connect = textButton(t('Connect'), () => void add(), 'mv-primary m-acct-connect');
  const field = (label: string, input: HTMLElement) => {
    const f = el('label', 'm-acct-field');
    f.append(el('span', 'm-acct-k', label), input);
    return f;
  };
  form.append(field(t('Session address'), url), field(t('App token'), token), field(t('Name'), name), err, connect);
  for (const f of [url, token, name]) {
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } });
    f.addEventListener('input', () => { if (f === url && allow.length) { allow = []; connect.textContent = t('Connect'); } });
  }

  async function add() {
    if (busy) return;
    const u = url.value.trim();
    err.textContent = '';
    if (!sessionUrlOk(u)) { err.textContent = t('Enter the server’s JMAP session address, starting with https://.'); url.focus(); return; }
    if (urlHoldsSecret(u)) { err.textContent = t('That address carries a sign-in. Put the token in the token field and the plain address here.'); url.focus(); return; }
    if (token.value.length < MIN_TOKEN) { err.textContent = t('Enter the app token.'); token.focus(); return; }
    busy = true;
    connect.disabled = true;
    connect.textContent = t('Connecting…');
    const r = await engine.connect({ session: u, token: token.value, name: name.value, allowHosts: allow });
    busy = false;
    connect.disabled = false;
    connect.textContent = t('Connect');
    if (r.ok) {
      token.value = ''; url.value = ''; name.value = ''; allow = [];
      ctx.toast(t('Account added. Syncing…'));
      paintList();
      return;
    }
    if (r.reason === 'endpoint' && r.host && !allow.includes(r.host)) {
      allow = [...allow, r.host];
      err.textContent = t('This server sends the token on to {host} as well. Connect only if that host belongs to your mail provider.', { host: r.host });
      connect.textContent = t('Allow {host} and connect', { host: r.host });
      connect.focus();
      return;
    }
    err.textContent = reasonText(r.reason);
  }

  paintList();
  const off = engine.onStatus(paintList);
  const dlg = openDialog({ title: t('Accounts'), cls: 'm-accounts', body: [list, form], actions: [], cancel: t('Done'), onClose: off });
  if (!engine.accounts().length) url.focus();
}

/** The bar's sync status, the commands, and the start of syncing. */
export function mountAccounts(ctx: AppContext, engine: SyncEngine): void {
  // One click from "Offline mode" to the switch
  const toSwitch = offlineEnabled;
  const pill = button('m-sync', () => ctx.commands.run(toSwitch() ? 'app.offline' : 'app.accounts'));
  pill.append(el('span', 'm-sync-dot'), icon('offline', 15), el('span', 'm-sync-label'));
  pill.hidden = true;
  ctx.chrome.tools.prepend(pill);
  // Enter on the focused pill presses it: kept from the page's own keys
  // (where Enter opens the conversation under the cursor).
  pill.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation(); });
  ctx.chrome.keysBtn.classList.add('m-keys-narrow');   // accounts.css: makes way on a phone
  const paint = () => {
    const o = overall(engine);
    pill.hidden = !o;
    if (!o) return;
    pill.dataset.state = o.state;
    pill.classList.toggle('m-sync-mode', offlineEnabled());
    pill.querySelector('.m-sync-label')!.textContent = o.label;
    setTip(pill, toSwitch() ? t('Offline mode is on. Open the switch in Preferences') : `${t('Accounts')}: ${engine.accounts().map((a) => `${a.name} — ${statusText(engine.status(a.id))}`).join('; ')}`);
  };
  engine.onStatus(paint);
  onOfflineSwitch(paint);
  ctx.store.on(paint);
  ctx.commands.add(
    { id: 'app.accounts', group: 'app', label: () => t('Accounts…'), run: () => openAccounts(ctx, engine) },
    {
      id: 'mail.sync', group: 'app', label: () => t('Sync now'),
      enabled: () => engine.accounts().length > 0,
      run: () => { void engine.syncAll(); },
    },
  );
  paint();
}
