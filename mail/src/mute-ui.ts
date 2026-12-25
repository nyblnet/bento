// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The mail view's Mute, Report spam and Block: the keys (m, !, B), the More
// menu entries, the Muted and Blocked senders sidebar entries, and the offer
// to block a sender after reporting spam. The rules themselves (what is
// muted, where mail goes) are in mute.ts; this module only asks for them, one
// commit per thing the person did, so one undo takes each back.
//
// Addresses and subjects are a stranger's text: shown with textContent only.

import './mute.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Command } from './commands.ts';
import type { FolderRole } from './model.ts';
import { icon, textButton, iconButton, openDialog, count, type MenuItem } from './mail-ui.ts';
import { myAddress } from './mail-compose.ts';
import { isApart, type Thread } from './thread.ts';
import { holdsRemote } from './remote.ts';
import {
  muteKeys, threadMuted, keysOf, threadKey, mute, unmute, blockedSet, block, unblock,
  reportSpam, notSpam, senderOf, normAddress,
} from './mute.ts';

export interface MuteUiDeps {
  ctx: AppContext;
  /** the mail view's root: the offer is shown in it */
  view: HTMLElement;
  /** the conversation a key acts on */
  target(): Thread | null;
  /** all it acts on: several when several are picked */
  targets(): Thread[];
  /** leave a conversation that is about to go from the list */
  stepPast(th: Thread | Thread[]): void;
  /** the list shown: a folder's role, 'muted', or '' (a label, a search, a folder with no role) */
  listRole(): FolderRole | 'muted' | '';
  /** open the Muted list */
  openMuted(): void;
}

export interface MuteUi {
  commands(): Command[];
  menu(): MenuItem[];
  /** the sidebar entries; empty when nothing is muted or blocked */
  side(mutedActive: boolean): HTMLElement;
  spam(): void;
}

const OFFER_MS = 10_000;

export function mountMuteUi(d: MuteUiDeps): MuteUi {
  const { ctx } = d;
  const store = ctx.store;
  const me = (): string => myAddress()?.addr ?? '';

  // ── the offer to block, after Report spam
  const offer = el('div', 'mv-offer');
  offer.hidden = true;
  offer.setAttribute('role', 'status');
  const offerText = el('span', 'mv-offer-text');
  const offerYes = textButton(t('Block'), () => blockAddress(offered), 'mv-offer-yes');
  offerYes.title = t('Block this sender (B)');
  const offerNo = iconButton('close', t('Not now'), () => hideOffer());
  offer.append(offerText, offerYes, offerNo);
  d.view.append(offer);
  let offered = '';
  let offerTimer = 0;
  function showOffer(address: string) {
    offered = address;
    offerText.textContent = t('Reported as spam. Also block {address}?', { address });
    offer.hidden = false;
    clearTimeout(offerTimer);
    offerTimer = window.setTimeout(hideOffer, OFFER_MS);
  }
  function hideOffer() { offered = ''; offer.hidden = true; clearTimeout(offerTimer); }
  // The offer stands on the report it follows: once that is undone (or the
  // document replaced), Shift+B must not block someone the person has just
  // taken the report back from.
  store.on((_doc, why) => { if (offered && (why === 'undo' || why === 'redo' || why === 'replace')) hideOffer(); });

  const liveItems = (th: Thread) => th.items.filter((it) => !isApart(it.folder));
  const movable = (th: Thread) => th.items.filter((it) => it.folder.role !== 'sent' && it.folder.role !== 'drafts');
  const inSpam = (th: Thread): boolean => {
    const m = movable(th);
    return m.length > 0 && m.every((it) => it.folder.role === 'spam');
  };

  function toggleMute() {
    const th = d.target();
    if (!th) return;
    const keys = muteKeys(store.doc);
    if (threadMuted(th, keys)) {
      const drop = keysOf(th, keys);
      if (d.listRole() === 'muted') d.stepPast(th);
      store.commit((doc) => unmute(doc, drop), t('Unmute'));
      ctx.toast(t('Unmuted. New replies will reach the inbox.'), true);
      return;
    }
    const live = liveItems(th);
    if (!live.length) { ctx.toast(t('Mail in Spam or Trash cannot be muted.')); return; }
    const key = threadKey({ items: live });
    const ids = new Set(live.map((it) => it.msg.id));
    // a server's mail never reaches the file, its subject included (remote.ts)
    const onServer = holdsRemote(th);
    if (d.listRole() === 'inbox') d.stepPast(th);
    store.commit((doc) => { mute(doc, key, ids, onServer ? '' : live[0].msg.sum.subject, Date.now()); }, t('Mute'));
    ctx.toast(onServer ? t('Muted in this window. This mail is on your server, which does not know: new replies will still reach the inbox.')
      : key ? t('Muted. New replies stay out of the inbox.')
      : t('Archived. This conversation has no Message-ID, so later replies cannot be recognised.'), true);
  }

  /** Several at once: one change, and no offer to block, which names one sender. */
  function spamAll(ths: Thread[]) {
    const free = ths.every(inSpam);
    const going = free ? ths : ths.filter((th) => !inSpam(th) && movable(th).length > 0);
    if (!going.length) return;
    const ids = new Set(going.flatMap((th) => movable(th).map((it) => it.msg.id)));
    d.stepPast(going);
    let freed: string[] = [];
    store.commit((doc) => { if (free) freed = notSpam(doc, ids); else reportSpam(doc, ids); }, free ? t('Not spam') : t('Report spam'));
    ctx.toast(freed.length ? t('Moved {n} conversations to the inbox, and unblocked {address}.', { n: count(going.length), address: freed.join(', ') })
      : free ? t('Moved {n} conversations to the inbox.', { n: count(going.length) })
      : going.length === 1 ? t('Reported as spam.') : t('Reported {n} conversations as spam.', { n: count(going.length) }), true);
  }

  function spam() {
    const all = d.targets();
    if (all.length > 1) { spamAll(all); return; }
    const th = d.target();
    if (!th) return;
    if (inSpam(th)) {
      const ids = new Set(movable(th).map((it) => it.msg.id));
      d.stepPast(th);
      let freed: string[] = [];
      store.commit((doc) => { freed = notSpam(doc, ids); }, t('Not spam'));
      ctx.toast(freed.length
        ? t('Moved to the inbox, and unblocked {address}.', { address: freed.join(', ') })
        : t('Moved to the inbox.'), true);
      return;
    }
    const items = movable(th);
    if (!items.length) return;
    const ids = new Set(items.map((it) => it.msg.id));
    const who = senderOf(th, me());
    d.stepPast(th);
    store.commit((doc) => { reportSpam(doc, ids); }, t('Report spam'));
    if (who && !blockedSet(store.doc).has(who)) showOffer(who);
    else ctx.toast(t('Reported as spam.'), true);
  }

  function blockAddress(address: string) {
    const a = normAddress(address);
    hideOffer();
    if (!a) return;
    const th = d.target();
    if (th && th.items.some((it) => normAddress(it.msg.sum.from) === a) && d.listRole() !== 'spam') d.stepPast(th);
    let moved = 0;
    store.commit((doc) => { moved = block(doc, a, Date.now()); }, t('Block {address}', { address: a }));
    // a sync brings mail in where the server has it (remote.ts)
    ctx.toast(store.doc.accounts.some((x) => x.kind !== 'local')
      ? t('Blocked {address} in this file. Your server does not know: new mail from there will still arrive.', { address: a })
      : moved === 0 ? t('Blocked {address}. Their mail will go to Spam.', { address: a })
      : moved === 1 ? t('Blocked {address}. 1 message moved to Spam.', { address: a })
        : t('Blocked {address}. {n} messages moved to Spam.', { address: a, n: count(moved) }), true);
  }

  function unblockAddress(address: string) {
    store.commit((doc) => unblock(doc, address), t('Unblock {address}', { address }));
    ctx.toast(t('Unblocked {address}.', { address }), true);
  }

  function blockKey() {
    if (offered) { blockAddress(offered); return; }
    if (d.targets().length > 1) { ctx.toast(t('This works on one conversation at a time. Esc clears the selection.')); return; }
    const th = d.target();
    const who = th ? senderOf(th, me()) : '';
    if (!who) return;
    if (blockedSet(store.doc).has(who)) unblockAddress(who); else blockAddress(who);
  }

  function blockedDialog() {
    const list = el('ul', 'mv-blocked');
    const paint = () => {
      list.replaceChildren();
      for (const b of store.doc.blocks ?? []) {
        const row = el('li', 'mv-blocked-row');
        const a = b.address;
        const un = textButton(t('Unblock'), () => { unblockAddress(a); paint(); });
        un.setAttribute('aria-label', t('Unblock {address}', { address: a }));
        row.append(el('span', 'mv-blocked-addr', a), un);
        list.append(row);
      }
      if (!list.children.length) list.append(el('li', 'mv-side-none', t('Nobody is blocked.')));
    };
    paint();
    openDialog({
      title: t('Blocked senders'), cls: 'mv-blockeddlg', cancel: t('Close'), actions: [],
      body: [el('p', 'mv-dialog-text', t('Mail from these addresses goes to Spam, on import too. Display names are never matched.')),
        ...(store.doc.accounts.some((x) => x.kind !== 'local') ? [el('p', 'mv-dialog-text', t('Mail that comes from your server is not filtered here: block the address there too.'))] : []), list],
    });
  }

  return {
    spam,
    commands: () => {
      const mail = (id: string, label: () => string, keys: string[], run: () => void): Command =>
        ({ id, group: 'triage', label, keys, view: 'mail', run });
      return [
        mail('mail.mute', () => t('Mute or unmute conversation'), ['m'], toggleMute),
        mail('mail.spam', () => t('Report spam, or Not spam in Spam'), ['!'], spam),
        mail('mail.block', () => t('Block or unblock sender'), ['B'], blockKey),
      ];
    },
    menu: () => {
      const th = d.target();
      if (!th) return [];
      const items: MenuItem[] = [];
      const muted = threadMuted(th, muteKeys(store.doc));
      items.push({ label: muted ? t('Unmute conversation') : t('Mute conversation'), icon: 'mute',
        tip: t('Archive it and keep new replies out of the inbox (m)'), run: toggleMute });
      items.push({ label: inSpam(th) ? t('Not spam') : t('Report spam'), icon: 'spam', run: spam });
      const who = senderOf(th, me());
      if (who) {
        const blocked = blockedSet(store.doc).has(who);
        items.push({ label: blocked ? t('Unblock {address}', { address: who }) : t('Block {address}', { address: who }), icon: 'block',
          run: () => (blocked ? unblockAddress(who) : blockAddress(who)) });
      }
      return items;
    },
    side(mutedActive) {
      const group = el('div', 'mv-side-group mv-side-mute');
      const nMuted = (store.doc.mutes ?? []).length;
      const nBlocked = (store.doc.blocks ?? []).length;
      const item = (ico: string, name: string, n: number, active: boolean, pick: () => void): HTMLButtonElement => {
        const b = el('button', 'mv-side-item');
        b.type = 'button';
        if (active) b.setAttribute('aria-current', 'true');
        b.append(icon(ico), el('span', 'mv-side-name', name));
        if (n > 0) b.append(el('span', 'mv-side-count mv-side-count-quiet', count(n)));
        b.addEventListener('click', pick);
        return b;
      };
      if (nMuted || mutedActive) {
        const b = item('mute', t('Muted'), nMuted, mutedActive, () => d.openMuted());
        b.dataset.list = 'muted';
        group.append(b);
      }
      if (nBlocked) {
        const b = item('block', t('Blocked senders'), nBlocked, false, blockedDialog);
        b.dataset.list = 'blocked';
        group.append(b);
      }
      return group;
    },
  };
}
