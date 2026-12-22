// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The reader's "Be careful with this message" banner, its Details, and the
// flags on the numbered link list. The rules are in trust.ts (pure); this
// turns its findings into sentences through t() and builds them with
// textContent only: every value in them (a domain, a display name, an
// authserv-id) came from the message.
//
// Calm by design: the banner appears only for a strong finding, says the
// specific reason in plain words, and never fires because results are
// missing (most local mail has none).

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Folder, StoredMessage } from './model.ts';
import type { ParsedMessage } from './mime.ts';
import { icon, openDialog } from './mail-ui.ts';
import { assessTrust, domainOf, type Finding, type TrustReport, type AuthReport } from './trust.ts';
import './trust.css';

// ───────────────────────────────────────────── what the file knows

const knownCache = new WeakMap<StoredMessage[], { n: number; set: Set<string> }>();

/** The domains the viewer has written to: recipients of the Sent folder. */
function sentDomains(folders: Folder[]): Set<string> {
  const out = new Set<string>();
  for (const f of folders) {
    if (f.role !== 'sent') continue;
    let hit = knownCache.get(f.messages);
    if (!hit || hit.n !== f.messages.length) {
      const set = new Set<string>();
      for (const m of f.messages) for (const a of m.sum.to ?? []) { const d = domainOf(a); if (d) set.add(d); }
      hit = { n: f.messages.length, set };
      knownCache.set(f.messages, hit);
    }
    for (const d of hit.set) out.add(d);
  }
  return out;
}

/** The viewer's own mail servers: account addresses and session hosts. */
function receivers(ctx: AppContext): string[] {
  const out: string[] = [];
  for (const a of ctx.store.doc.accounts ?? []) {
    if (a.kind === 'local') continue;
    if (a.address) { const d = domainOf(a.address); if (d) out.push(d); }
    if (a.session) { try { out.push(new URL(a.session).hostname); } catch { /* not a URL */ } }
  }
  return out;
}

export function trustFor(ctx: AppContext, p: ParsedMessage, links: Array<{ href: string; text: string }>, firstTime: boolean, me: string): TrustReport {
  const known = sentDomains(ctx.store.doc.folders);
  const mine = domainOf(me);
  if (mine) known.add(mine);
  return assessTrust({
    headers: p.headers, from: p.from[0] ?? null, replyTo: p.replyTo, links, firstTime,
    known, receivers: receivers(ctx),
  });
}

// ───────────────────────────────────────────────────────── sentences

/** Each finding as one plain sentence. Literal t() calls, one per kind. */
export function findingText(f: Finding): string {
  const v = f.vars;
  switch (f.kind) {
    case 'dmarc': return t('{domain} says it did not send this message (DMARC failed)', { domain: v.domain });
    case 'dmarc-list': return t('DMARC failed for {domain}. That is usual for mail passed on by a mailing list', { domain: v.domain });
    case 'name-via': return t('{domain} sent this for {shown}, as mailing lists do', { domain: v.domain, shown: v.shown });
    case 'name-address': return t('The name shows the address {shown}, but this came from {domain}', { shown: v.shown, domain: v.domain });
    case 'name-domain': return t('The name says {shown}, but this came from {domain}', { shown: v.shown, domain: v.domain });
    case 'name-brand': return t('The name says {brand}, but this came from {domain}', { brand: v.brand, domain: v.domain });
    case 'mixed-script': return t('The sender’s domain {domain} mixes letters from different alphabets, a way to look like another name', { domain: v.domain });
    case 'lookalike': return t('The sender’s domain {domain} looks like {like}, but it is a different one', { domain: v.domain, like: v.like });
    case 'link': return t('A link shows {shown} but opens {host}', { shown: v.shown, host: v.host });
    case 'idn': return t('The sender’s domain uses letters outside the basic alphabet: {domain}', { domain: v.domain });
    case 'name-generic': return t('The name says “{word}”, from an address you have not had mail from before', { word: v.word });
    case 'replyto': return t('Replies go to {shown}, another domain, and this is the first message from this address', { shown: v.shown });
    case 'link-quiet': return t('A link names {shown} but opens {host}', { shown: v.shown, host: v.host });
  }
}

function resultWord(r: string): string {
  switch (r) {
    case 'pass': return t('pass');
    case 'fail': return t('fail');
    case 'softfail': return t('soft fail');
    case 'none': return t('none');
    case 'neutral': return t('neutral');
    case 'temperror': return t('temporary error');
    case 'permerror': return t('permanent error');
    default: return r;
  }
}

function authRows(a: AuthReport): HTMLElement {
  const dl = el('dl', 'mv-trust-auth');
  const row = (k: string, v: string, result: string) => {
    const dd = el('dd', `mv-trust-r mv-trust-r-${result === 'pass' ? 'pass' : result === 'fail' ? 'fail' : 'other'}`, v);
    dl.append(el('dt', '', k), dd);
  };
  const say = (m: { result: string; domain: string } | null) => (m ? (m.domain ? `${resultWord(m.result)} (${m.domain})` : resultWord(m.result)) : t('not reported'));
  row('SPF', say(a.spf), a.spf?.result ?? '');
  if (a.dkim.length) for (const d of a.dkim.slice(0, 4)) row('DKIM', say(d), d.result);
  else row('DKIM', t('not reported'), '');
  row('DMARC', say(a.dmarc), a.dmarc?.result ?? '');
  if (a.aligned !== null) {
    row(t('Signed by the sender’s domain'), a.aligned ? t('yes') : t('no'), a.aligned ? 'pass' : 'other');
  }
  return dl;
}

/** The details: what the server reported, and every note. */
export function trustDetails(r: TrustReport, strongToo = true): HTMLElement {
  const box = el('div', 'mv-trust-details');
  if (r.auth) {
    box.append(el('p', 'mv-trust-by', r.auth.by
      ? t('As reported by {server}', { server: r.auth.by })
      : t('As reported by the receiving server')));
    box.append(authRows(r.auth));
  } else {
    box.append(el('p', 'mv-trust-by', t('No authentication results from your mail server. That is usual for mail kept in a file, and not a warning.')));
  }
  const notes = r.findings.filter((f) => strongToo || !f.strong);
  if (notes.length) {
    const ul = el('ul', 'mv-trust-notes');
    for (const f of notes) {
      const li = el('li', f.strong ? 'mv-trust-note mv-trust-note-strong' : 'mv-trust-note');
      li.dataset.kind = f.kind;
      li.append(icon(f.strong ? 'warn' : 'info', 14), el('span', '', findingText(f)));
      ul.append(li);
    }
    box.append(ul);
  }
  return box;
}

/** The banner, or null when nothing is strong enough for one. */
export function trustBanner(r: TrustReport): HTMLElement | null {
  if (!r.strong) return null;
  const box = el('section', 'mv-trust');
  box.setAttribute('role', 'note');
  const head = el('div', 'mv-trust-head');
  head.append(icon('warn', 16), el('strong', 'mv-trust-title', t('Be careful with this message')));
  box.append(head);
  const reasons = el('ul', 'mv-trust-reasons');
  for (const f of r.findings) if (f.strong) {
    const li = el('li', 'mv-trust-reason', findingText(f));
    li.dataset.kind = f.kind;
    reasons.append(li);
  }
  box.append(reasons);
  const more = el('details', 'mv-trust-more');
  const summary = el('summary', 'mv-trust-summary', t('Details'));
  // the app's Enter (open conversation) must not take the key from Details
  summary.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  more.append(summary, trustDetails(r, false));
  box.append(more);
  return box;
}

/** "Check sender": the same details for any message, banner or not. */
export function showTrust(r: TrustReport): void {
  openDialog({
    title: r.strong ? t('Be careful with this message') : t('About this sender'),
    cls: 'mv-trustdlg', body: [trustDetails(r)], actions: [], cancel: t('Close'),
  });
}

/** Mark a numbered link whose text names another site. */
export function flagLink(item: HTMLElement, r: TrustReport | null, index: number): void {
  const f = r?.links.find((l) => l.index === index);
  if (!f) return;
  item.classList.add(f.strong ? 'mv-link-item-bad' : 'mv-link-item-odd');
  item.append(el('span', 'mv-link-item-flag', t('Not {site}', { site: f.claimed })));
}
