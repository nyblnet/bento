// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// New-sender screening and the split inbox: the mail view's pieces for them.
//
// THE SPLITS are tabs above the inbox: People, Newsletters, Receipts, then
// the splits the person made. Which split a conversation is in, and whether
// it waits as a new sender, is decided by rules.ts from the rules in the
// file; this module draws that and turns what the person decides into rules. Which tab
// is open is viewer state, in memory.
//
// NEW SENDERS (screening is off unless the file turns it on) is a list
// beside the inbox: one card per first-time sender. Yes lets their mail into the inbox, No
// keeps it, and what they send later, out of it, in "Screened out". Every
// answer is a rule in the file and one undo step; screened-out mail is never
// moved or deleted.
//
// Keys (commands.ts): y and n answer for the conversation under the cursor or
// open; { and } change split from anywhere in the mail view. Tab is never
// taken: it moves focus as it does everywhere (WCAG 2.1.2, no keyboard trap).
// The strip is a WAI-ARIA tablist with a roving tabindex: one Tab stop, and
// with focus on it ←/→ (and Home/End) move between the splits, opening each.
//
// Everything a message or the file says is put on screen with textContent.

import './screener.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Command } from './commands.ts';
import type { MailDoc, Split } from './model.ts';
import { uid, BUILTIN_SPLITS } from './model.ts';
import type { Thread, ThreadIndex } from './thread.ts';
import { threadUnread } from './thread.ts';
import { classifier, setSenderAction, splitQueryRule, deleteSplit, type Classifier, type ThreadVerdict } from './rules.ts';
import { icon, iconButton, textButton, openDialog, openMenu, count, type MenuItem } from './mail-ui.ts';

export type ListId = 'new-senders' | 'screened-out';
export const LIST_IDS: readonly ListId[] = ['new-senders', 'screened-out'];

export interface SplitsDeps {
  ctx: AppContext;
  me(): string;
  tz(): string;
  index(): ThreadIndex;
  /** the list element: the tabs control it, and j / k from nothing focus it */
  list: HTMLElement;
  /** is the inbox the list on screen, with no search? */
  inboxShown(): boolean;
  /** which virtual list is on screen, if one is */
  listShown(): ListId | null;
  /** redraw the list after a change of split */
  redraw(): void;
  /** show one of the virtual lists */
  showList(id: ListId): void;
  /** the conversation a key acts on */
  target(): Thread | null;
  /** leave a conversation about to go from the list, with the cursor on the next */
  stepPast(th: Thread): void;
  /** is a conversation open? */
  reading(): boolean;
  /** the words in the search box */
  searchText(): string;
}

export interface Splits {
  /** forget what was worked out: the document or the viewer's address changed.
   *  Verdicts of conversations that did not change are kept (see `verdict`). */
  reset(): void;
  /** forget those too: the whole document was replaced, or an undo or redo
   *  may have put back other messages under the same ids */
  forget(): void;
  /** the inbox's conversations in the open split */
  inboxRows(threads: Thread[]): Thread[];
  /** a virtual list's conversations: one per waiting sender, or every screened-out one */
  listRows(id: ListId): Thread[];
  /** a new sender's card, in place of a list row */
  card(th: Thread): HTMLElement;
  /** what goes above the rows of a virtual list ('' none) */
  lead(id: ListId): HTMLElement | null;
  empty(id: ListId): HTMLElement[];
  title(id: ListId): string;
  /** unread messages in the inbox from new senders waiting or screened out:
   *  the inbox's sidebar count leaves them out, as its list does */
  heldUnread(): number;
  /** the sidebar entries that go under the inbox */
  sideItems(active: ListId | null): HTMLElement[];
  /** the strip of tabs (and the New split button); paint() shows it over the inbox */
  strip: HTMLElement;
  paint(): void;
  /** back to the first split: the inbox was picked from the sidebar */
  home(): void;
  /** the "Move sender to" menu */
  senderMenu(anchor: HTMLElement, th: Thread): void;
  key(e: KeyboardEvent): boolean;
  commands(): Command[];
}

export function createSplits(d: SplitsDeps): Splits {
  const { ctx } = d;
  const { store } = ctx;
  let cls: Classifier | null = null;
  let verdicts = new Map<string, ThreadVerdict>();
  let current = 'people';

  // Verdicts kept across refreshes: a refresh for something else (a flag on
  // another conversation, a draft) reuses them. One holds while the
  // classifier's rev (the rules and everything else outside the conversation)
  // and the conversation's own key are the same. Kept for one refresh more
  // than they are used, then dropped.
  let kept = new Map<string, { key: string; v: ThreadVerdict }>();
  let keptBefore = new Map<string, { key: string; v: ThreadVerdict }>();
  let keptRev = '';
  const C = (): Classifier => {
    if (cls) return cls;
    cls = classifier(store.doc, { me: d.me(), tz: d.tz() });
    if (cls.rev !== keptRev) { kept = new Map(); keptBefore = new Map(); keptRev = cls.rev; }
    return cls;
  };
  /** What a conversation's verdict reads of it: each message (its source is
   *  fixed by its id; a draft, whose source can change, is skipped by the
   *  verdict except for its draft flag; its length is in the key all the same), where it is filed, the flags and
   *  labels a rule's query can test. */
  const threadKey = (th: Thread): string => {
    let k = '';
    for (const it of th.items) {
      const f = it.msg.flags;
      k += `${it.msg.id}\u0000${it.msg.raw.length}\u0000${it.folder.id}\u0000${f.seen ? 1 : 0}${f.star ? 1 : 0}${f.draft ? 1 : 0}\u0000${it.msg.labels.join('\u0001')}\u0002`;
    }
    return k;
  };
  const verdict = (th: Thread): ThreadVerdict => {
    let v = verdicts.get(th.id);
    if (v) return v;
    const c = C();
    const key = threadKey(th);
    const hit = kept.get(th.id) ?? keptBefore.get(th.id);
    if (hit && hit.key === key) v = hit.v;
    else v = c.thread(th);
    kept.set(th.id, { key, v });
    verdicts.set(th.id, v);
    return v;
  };

  const builtinName = (id: string): string => ({ people: t('People'), news: t('Newsletters'), receipts: t('Receipts') } as Record<string, string>)[id] ?? '';
  const userSplits = (): Split[] => store.doc.splits ?? [];
  const splitIds = (): string[] => C().splits;
  const splitName = (id: string): string => builtinName(id) || userSplits().find((s) => s.id === id)?.name || id;
  const who = (v: { sender: string; fromName: string }): string => v.fromName || v.sender || t('(no sender)');

  let inbox: Thread[] | null = null;
  function inboxThreads(): Thread[] {
    return (inbox ??= d.index().threads.filter((th) => th.items.some((it) => it.folder.role === 'inbox')));
  }

  // ─────────────────────────────────────────────────────────── decisions
  function decide(th: Thread, screen: 'in' | 'out', split?: string) {
    const v = verdict(th);
    if (!v.sender) return;
    const name = who(v);
    d.stepPast(th);
    store.commit((doc) => {
      setSenderAction(doc, v.sender, split ? { screen, split } : { screen }, () => uid('r'));
    }, screen === 'in' ? t('Let in {sender}', { sender: name }) : t('Screen out {sender}', { sender: name }));
    ctx.toast(screen === 'in'
      ? (split ? t('{sender} is in, in {split}. Undo with ⌘Z.', { sender: name, split: splitName(split) }) : t('{sender} is in. Undo with ⌘Z.', { sender: name }))
      : t('{sender} is screened out. Undo with ⌘Z.', { sender: name }));
  }

  function moveSender(th: Thread, split: string) {
    const v = verdict(th);
    if (!v.sender) return;
    if (split !== v.split) d.stepPast(th);
    store.commit((doc) => { setSenderAction(doc, v.sender, { split }, () => uid('r')); },
      t('Move sender to {split}', { split: splitName(split) }));
    ctx.toast(t('Mail from {sender} goes to {split} now. Undo with ⌘Z.', { sender: who(v), split: splitName(split) }));
  }

  function setScreening(on: boolean) {
    store.commit((doc: MailDoc) => {
      doc.screening = { ...(doc.screening ?? {}), on, since: on ? Date.now() : doc.screening?.since ?? 0 };
    }, on ? t('Screen new senders') : t('Stop screening new senders'));
    ctx.toast(on ? t('Screening is on. Mail from first-time senders waits in New senders.') : t('Screening is off. New senders go straight to the inbox.'));
  }

  // ─────────────────────────────────────────────────────────── the strip
  // The tablist holds only the tabs (a tablist owns tabs and nothing else);
  // New split and Edit sit beside it in the strip, as their own Tab stops.
  const strip = el('div', 'mv-splits');
  const tablist = el('div', 'mv-split-tabs');
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', t('Splits of the inbox'));
  const tools = el('div', 'mv-split-tools');
  strip.append(tablist, tools);
  // Enter and Space on a focused control press it: the app's Enter (open the
  // conversation) is not for these, so the key stays here
  const keepEnter = (node: HTMLElement) => node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  keepEnter(strip);
  // with focus on a tab: ←/→ the next or previous (wrapping), Home/End the
  // first or last; each opens as focus arrives (automatic activation)
  tablist.addEventListener('keydown', (e) => {
    if (!(e.target instanceof HTMLElement) || e.target.getAttribute('role') !== 'tab') return;
    const ids = splitIds();
    if (!ids.length) return;
    const i = Math.max(0, ids.indexOf(e.target.dataset.split ?? current));
    let to: number;
    if (e.key === 'ArrowRight') to = (i + 1) % ids.length;
    else if (e.key === 'ArrowLeft') to = (i - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = ids.length - 1;
    else return;
    e.preventDefault();
    e.stopPropagation();
    choose(ids[to]);
    tablist.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });

  function choose(id: string) {
    if (id === current) return;
    current = id;
    d.redraw();
  }

  function step(by: number) {
    const ids = splitIds();
    const i = Math.max(0, ids.indexOf(current));
    choose(ids[(i + by + ids.length) % ids.length]);
  }

  function paint() {
    // the tabs control the list: it needs an id to be pointed at
    if (!d.list.id) d.list.id = uid('mv-rows');
    const show = d.inboxShown();
    strip.hidden = !show;
    if (!show) { d.list.removeAttribute('aria-labelledby'); return; }
    if (!splitIds().includes(current)) current = 'people';
    const unread = new Map<string, number>();
    for (const th of inboxThreads()) {
      const v = verdict(th);
      if (v.screen || !threadUnread(th)) continue;
      unread.set(v.split, (unread.get(v.split) ?? 0) + 1);
    }
    const tabs: HTMLElement[] = [];
    // ids by position: a split's own id comes from the file, and is not
    // trusted to be a valid id reference
    const tabId = (i: number): string => `${d.list.id}-tab-${i}`;
    for (const [i, id] of splitIds().entries()) {
      const b = el('button', 'mv-split');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.id = tabId(i);
      b.setAttribute('aria-controls', d.list.id);
      b.dataset.split = id;
      const on = id === current;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      b.append(el('span', 'mv-split-name', splitName(id)));
      const n = unread.get(id) ?? 0;
      if (n) {
        const c = el('span', 'mv-split-count', count(n));
        c.setAttribute('aria-label', n === 1 ? t('1 unread') : t('{n} unread', { n: count(n) }));
        b.append(c);
      }
      b.title = t('{split} ({prev} and {next} change split)', { split: splitName(id), prev: '{', next: '}' });
      b.addEventListener('click', () => choose(id));
      tabs.push(b);
    }
    const extra: HTMLElement[] = [];
    const add = iconButton('plus', t('New split from a search'), () => splitDialog(null, d.searchText()));
    add.classList.add('mv-split-add');
    extra.push(add);
    const mine = userSplits().find((s) => s.id === current);
    if (mine) {
      const edit = iconButton('edit', t('Edit this split'), () => splitDialog(mine, ''));
      edit.classList.add('mv-split-add');
      extra.push(edit);
    }
    const focused = tablist.contains(document.activeElement);
    tablist.replaceChildren(...tabs);
    tools.replaceChildren(...extra);
    // the open tab labels the list it controls
    d.list.setAttribute('aria-labelledby', tabId(Math.max(0, splitIds().indexOf(current))));
    // a tab chosen from the keyboard or a click keeps the focus on the tabs
    if (focused) tablist.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }

  // ───────────────────────────────────────────────────── a split's dialog
  function splitDialog(split: Split | null, query: string, sender?: Thread) {
    const name = el('input', 'mv-input');
    name.type = 'text';
    name.maxLength = 40;
    name.value = split?.name ?? '';
    name.placeholder = t('Split name');
    name.setAttribute('aria-label', t('Split name'));
    const q = el('input', 'mv-input');
    q.type = 'text';
    q.spellcheck = false;
    const rule = split ? splitQueryRule(store.doc.rules, split.id) : undefined;
    q.value = rule && typeof rule.match.query === 'string' ? rule.match.query : query;
    q.placeholder = t('Search words, like from:@example.org or subject:invoice');
    q.setAttribute('aria-label', t('Conversations that match'));
    const qLabel = el('label', 'mv-split-q', t('Conversations that match'));
    qLabel.append(q);
    const note = el('p', 'mv-dialog-text mv-split-note', sender
      ? t('Mail from {sender} will go to this split.', { sender: who(verdict(sender)) })
      : t('A split is a search kept as a tab. The rule is saved in this file.'));
    const err = el('div', 'mv-field-err');
    const save = (): void | false => {
      const n = name.value.trim();
      const words = q.value.trim();
      if (!n) { err.textContent = t('Give the split a name.'); name.focus(); return false; }
      const names = [...BUILTIN_SPLITS.map(builtinName), ...userSplits().filter((s) => s.id !== split?.id).map((s) => s.name)];
      if (names.some((x) => x.toLowerCase() === n.toLowerCase())) { err.textContent = t('There is already a split with that name.'); name.focus(); return false; }
      if (!sender && !words) { err.textContent = t('Say which conversations go in it.'); q.focus(); return false; }
      let made = '';
      store.commit((doc) => {
        const list = doc.splits ?? (doc.splits = []);
        let s = split ? list.find((x) => x.id === split.id) : undefined;
        if (!s) {
          let id = uid('s');
          while (list.some((x) => x.id === id)) id = uid('s');
          s = { id, name: n };
          list.push(s);
        }
        s.name = n;
        made = s.id;
        if (sender) {
          const v = verdict(sender);
          if (v.sender) setSenderAction(doc, v.sender, { split: s.id }, () => uid('r'));
        } else {
          const r = splitQueryRule(doc.rules, s.id);
          if (r) r.match.query = words;
          else {
            let id = uid('r');
            while (doc.rules.some((x) => x.id === id)) id = uid('r');
            doc.rules.push({ id, match: { query: words }, action: { split: s.id } });
          }
        }
      }, split ? t('Edit split') : t('New split'));
      if (made && !sender) choose(made);
    };
    const actions = [{ label: split ? t('Save') : t('Create'), kind: 'primary' as const, run: save }];
    const body: Node[] = sender ? [name, note, err] : [name, qLabel, note, err];
    const dlg = openDialog({
      title: split ? t('Edit split') : t('New split'), cls: 'mv-splitdlg', body,
      actions: split ? [{
        label: t('Delete split'), kind: 'danger' as const,
        tip: t('Its conversations go back to the other splits. Nothing is deleted.'),
        run: () => {
          store.commit((doc) => deleteSplit(doc, split.id), t('Delete split'));
          if (current === split.id) { current = 'people'; d.redraw(); }
        },
      }, ...actions] : actions,
    });
    for (const input of [name, q]) {
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (save() !== false) dlg.close(); } });
    }
  }

  // ─────────────────────────────────────────────────────────── the cards
  function card(th: Thread): HTMLElement {
    const v = verdict(th);
    const row = el('div', 'mv-row mv-screen-card');
    row.setAttribute('role', 'option');
    row.dataset.key = th.id;
    row.dataset.sender = v.sender;
    if (threadUnread(th)) row.classList.add('mv-unread');
    const theirs = waitingCount(v.sender) || 1;
    const head = el('div', 'mv-screen-who');
    head.append(el('span', 'mv-screen-name', who(v)));
    if (v.fromName) head.append(el('span', 'mv-screen-addr', v.sender));
    const last = th.items[th.items.length - 1].msg;
    const subject = el('div', 'mv-row-subject', th.items[0].msg.sum.subject || t('(no subject)'));
    const snip = el('div', 'mv-row-snip');
    snip.append(el('span', 'mv-row-sniptext', theirs > 1
      ? t('{n} conversations waiting', { n: count(theirs) })
      : last.sum.snippet));
    const acts = el('div', 'mv-screen-acts');
    const yes = textButton(t('Yes'), (e) => { e.stopPropagation(); decide(th, 'in'); }, 'mv-screen-yes');
    yes.title = t('Let their mail into the inbox (y)');
    const into = iconButton('down', t('Yes, into a split…'), (e) => {
      e.stopPropagation();
      openMenu(into, C().splits.map((id): MenuItem => ({ label: splitName(id), run: () => decide(th, 'in', id) })), t('Let in, into'));
    });
    into.classList.add('mv-screen-into');
    const no = textButton(t('No'), (e) => { e.stopPropagation(); decide(th, 'out'); }, 'mv-screen-no');
    no.title = t('Keep their mail out of the inbox, now and later (n)');
    acts.append(yes, into, no);
    keepEnter(acts);
    const main = el('div', 'mv-row-main');
    main.append(head, subject, snip);
    row.append(el('span', 'mv-row-dot'), main, acts);
    return row;
  }

  let waiting: Map<string, number> | null = null;
  function waitingCount(sender: string): number {
    if (!waiting) {
      waiting = new Map();
      for (const th of inboxThreads()) { const v = verdict(th); if (v.screen === 'waiting') waiting.set(v.sender, (waiting.get(v.sender) ?? 0) + 1); }
    }
    return waiting.get(sender) ?? 0;
  }

  function listRows(id: ListId): Thread[] {
    const out: Thread[] = [];
    const seen = new Set<string>();
    for (const th of inboxThreads()) {
      const v = verdict(th);
      if (id === 'screened-out') { if (v.screen === 'out') out.push(th); continue; }
      if (v.screen !== 'waiting' || seen.has(v.sender)) continue;
      seen.add(v.sender);
      out.push(th);           // newest first: the sender's latest conversation
    }
    return out;
  }

  function lead(id: ListId): HTMLElement | null {
    if (id !== 'new-senders' || !C().screening) return null;
    const box = el('div', 'mv-screen-lead');
    box.append(el('p', '', t('First-time senders wait here. Yes lets their mail into the inbox; No keeps it out, now and later.')),
      textButton(t('Stop screening new senders'), () => setScreening(false), 'mv-linkbtn'));
    return box;
  }

  function empty(id: ListId): HTMLElement[] {
    if (id === 'screened-out') return [el('p', '', t('Nobody is screened out.'))];
    if (C().screening) return [el('p', 'mv-rows-none-lead', t('Nobody new is waiting.')), el('p', '', t('Mail from first-time senders will wait here for a Yes or a No.'))];
    const on = textButton(t('Screen new senders'), () => setScreening(true), 'mv-primary mv-screen-on');
    return [
      el('p', 'mv-rows-none-lead', t('Screening new senders is off.')),
      el('p', '', t('Turn it on and mail from people who have never written to you waits here until you say Yes or No. Everyone already in this mailbox is let in.')),
      on,
    ];
  }

  function sideItems(active: ListId | null): HTMLElement[] {
    const item = (id: ListId, ico: string, name: string, n: number): HTMLButtonElement => {
      const b = el('button', 'mv-side-item mv-side-sub');
      b.type = 'button';
      b.dataset.list = id;
      if (active === id) b.setAttribute('aria-current', 'true');
      b.append(icon(ico), el('span', 'mv-side-name', name));
      if (n > 0) b.append(el('span', 'mv-side-count', count(n)));
      b.addEventListener('click', () => d.showList(id));
      return b;
    };
    const out: HTMLElement[] = [item('new-senders', 'screen', t('New senders'), C().screening ? listRows('new-senders').length : 0)];
    if (active === 'screened-out' || store.doc.rules.some((r) => r.action.screen === 'out')) {
      const outN = listRows('screened-out').length;
      const b = item('screened-out', 'screenout', t('Screened out'), 0);
      if (outN) b.append(el('span', 'mv-side-count mv-side-count-quiet', count(outN)));
      out.push(b);
    }
    return out;
  }

  function senderMenu(anchor: HTMLElement, th: Thread) {
    const v = verdict(th);
    if (!v.sender) { ctx.toast(t('This conversation has no sender to sort by.')); return; }
    const items: MenuItem[] = C().splits.map((id) => ({
      label: splitName(id), checked: id === v.split, run: () => moveSender(th, id),
    }));
    items.push({ label: t('New split…'), icon: 'plus', run: () => splitDialog(null, '', th) });
    if (v.screen === 'out' || v.screen === 'waiting') items.push({ label: t('Let this sender in'), icon: 'screen', run: () => decide(th, 'in') });
    if (v.screen !== 'out') items.push({ label: t('Screen out this sender'), icon: 'screenout', run: () => decide(th, 'out') });
    openMenu(anchor, items, t('Mail from {sender} goes to', { sender: who(v) }));
  }

  /** Focus on nothing: just opened, a dialog just closed. */
  const onNothing = (): boolean => {
    const a = document.activeElement;
    return !a || a === document.body || a === document.documentElement;
  };

  const targetVerdict = (): ThreadVerdict | null => { const th = d.target(); return th ? verdict(th) : null; };

  return {
    reset() { cls = null; verdicts = new Map(); waiting = null; inbox = null; keptBefore = kept; kept = new Map(); },
    forget() { kept = new Map(); keptBefore = new Map(); keptRev = ''; },
    home() { current = 'people'; },
    inboxRows(threads) {
      if (!splitIds().includes(current)) current = 'people';
      return threads.filter((th) => { const v = verdict(th); return !v.screen && v.split === current; });
    },
    listRows, card, lead, empty, sideItems, strip, paint, senderMenu,
    heldUnread() {
      let n = 0;
      for (const th of inboxThreads()) {
        if (!verdict(th).screen) continue;
        for (const it of th.items) if (it.folder.role === 'inbox' && !it.msg.flags.seen && !it.msg.flags.draft) n++;
      }
      return n;
    },
    title(id) { return id === 'new-senders' ? t('New senders') : t('Screened out'); },
    key(e) {
      // j and k start keyboard work on the list: the focus goes there too (the
      // key still runs), so Tab then goes on from the list to the controls after it
      // (not while a conversation is open: the arrow keys scroll it).
      // Tab itself is never taken here: it moves focus, from the list too.
      if ((e.key === 'j' || e.key === 'k') && onNothing() && d.inboxShown() && !d.reading()) d.list.focus({ preventScroll: true });
      return false;
    },
    commands() {
      return [
        { id: 'mail.screen-in', group: 'triage', label: () => t('New sender: let them in'), keys: ['y'], view: 'mail',
          enabled: () => { const v = targetVerdict(); return !!v && (v.screen === 'waiting' || v.screen === 'out'); },
          run: () => { const th = d.target(); if (th) decide(th, 'in'); } },
        { id: 'mail.screen-out', group: 'triage', label: () => t('New sender: screen them out'), keys: ['n'], view: 'mail',
          enabled: () => targetVerdict()?.screen === 'waiting',
          run: () => { const th = d.target(); if (th) decide(th, 'out'); } },
        { id: 'mail.split-next', group: 'go', label: () => t('Next split of the inbox'), keys: ['}'], view: 'mail',
          enabled: () => d.inboxShown(), run: () => step(1) },
        { id: 'mail.split-prev', group: 'go', label: () => t('Previous split of the inbox'), keys: ['{'], view: 'mail',
          enabled: () => d.inboxShown(), run: () => step(-1) },
        { id: 'mail.screening', group: 'app', label: () => (store.doc.screening?.on ? t('Stop screening new senders') : t('Screen new senders')),
          run: () => setScreening(!store.doc.screening?.on) },
      ];
    },
  };
}
