// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The person pane: who an open conversation is with, from the file alone.
//
// Beside the reader (a drawer or a sheet over it on a narrower window), for the conversation's
// latest sender who is not the viewer: their name and address, how much mail
// goes each way, their other conversations, the files they sent, and the next
// and last calendar events they are part of. Nothing is looked up anywhere:
// it is all derived from this document (people.ts) and thrown away.
//
// Whether the pane is shown is viewer state, in localStorage keyed by docId,
// never in the file. It sits beside the conversation only where the window
// leaves the conversation room to read (BESIDE); on a narrower window it is a
// drawer over the reader's edge (a sheet on a phone) that opens for one
// conversation at a time and never by itself, so a remembered "open" can
// neither cover every message nor squeeze it to a sliver.
//
// Every string from a message (a name, a subject, a file name) is set with
// textContent. A row is a button: click or Enter opens the conversation.

import './people.css';
import { el } from './chrome.ts';
import { t, locale } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { ParsedMessage } from './mime.ts';
import type { StoredMessage } from './model.ts';
import type { Thread, ThreadIndex } from './thread.ts';
import {
  peopleOf, HeaderCache, participants, personIn, conversationsWith, filesFrom, eventsWith,
  type People, type Person, type EventWith,
} from './people.ts';
import { icon, iconButton, textButton, listDate, fullDate, byteSize, count, mem, safeName } from './mail-ui.ts';
import { hue, initial } from './mail-reader.ts';

export interface PersonPaneEnv {
  ctx: AppContext;
  /** the conversations as the view has them */
  threads(): ThreadIndex;
  /** open a conversation in the reader */
  open(th: Thread): void;
  /** the viewer's own addresses, as far as the view knows them */
  me(): string[];
  parse(m: StoredMessage): ParsedMessage;
  /** write to someone */
  compose(name: string, addr: string): void;
}

export interface PersonPane {
  root: HTMLElement;
  /** the toolbar's toggle */
  button: HTMLButtonElement;
  /** the conversation now open, or null */
  show(th: Thread | null): void;
  toggle(): void;
  /** close the drawer or phone sheet if it is open; true when it was */
  closeSheet(): boolean;
  /** the address the pane is about, '' when it shows no one */
  person(): string;
}

/** The narrowest window that keeps the pane beside the conversation: the
 *  sidebar and list (596px), the pane (288px) and a conversation that still
 *  lays out its message headers (about 560px). */
export const BESIDE = 1440;

export function mountPersonPane(env: PersonPaneEnv, readPane: HTMLElement): PersonPane {
  const { ctx } = env;
  const key = `bento-mail-people-${ctx.store.doc.docId}`;
  const wideQuery = typeof matchMedia === 'function' ? matchMedia(`(min-width: ${BESIDE}px)`) : null;
  const wide = () => !wideQuery || wideQuery.matches;
  let wanted = mem.get(key) === '1';
  let sheet = false;
  let thread: Thread | null = null;
  let chosen = '';
  let shownAddr = '';
  const cache = new HeaderCache();

  const root = el('aside', 'mv-people');
  root.setAttribute('aria-label', t('About this person'));
  root.hidden = true;
  readPane.append(root);

  const button = iconButton('person', t('About this person (i)'), () => toggle());
  button.classList.add('mv-people-toggle');

  // A focused row is a button: Enter must press it, not reach the list's
  // global Enter (open the conversation under the list cursor).
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).closest('button')) e.stopPropagation();
    if (e.key === 'Escape' && sheet && !wide()) { e.preventDefault(); e.stopPropagation(); closeSheet(); }
  });

  function visible(): boolean { return !!thread && (wide() ? wanted : sheet); }

  function paint() {
    const on = visible();
    root.hidden = !on;
    readPane.classList.toggle('mv-read-people', on && wide());
    root.classList.toggle('mv-people-sheet', on && !wide());
    readPane.classList.toggle('mv-read-drawer', on && !wide());
    // the drawer starts under the toolbar, so its toggle stays in reach
    const bar = readPane.querySelector<HTMLElement>(':scope > .mv-toolbar');
    root.style.setProperty('--mv-people-top', `${on && !wide() && bar ? bar.offsetTop + bar.offsetHeight : 0}px`);
    button.setAttribute('aria-pressed', String(on));
    if (on) render(); else { root.replaceChildren(); shownAddr = ''; }
  }

  function toggle() {
    if (wide()) { wanted = !wanted; mem.set(key, wanted ? '1' : '0'); paint(); return; }
    sheet = !sheet;
    paint();
    if (sheet) root.querySelector<HTMLElement>('.mv-people-close')?.focus();
    else button.focus();
  }

  function closeSheet(): boolean {
    if (!sheet || wide() || root.hidden) return false;
    sheet = false;
    paint();
    if (button.isConnected) button.focus();
    return true;
  }

  wideQuery?.addEventListener?.('change', () => { sheet = false; paint(); });

  // ─────────────────────────────────────────────────────────── drawing

  const section = (title: string): HTMLElement => {
    const s = el('section', 'mv-people-sec');
    s.append(el('h3', 'mv-people-h', title));
    return s;
  };

  const tz = () => ctx.viewerTz();

  function eventDate(w: EventWith): string {
    if (w.occ.allDay) {
      const [y, m, d] = w.occ.wallStart.slice(0, 10).split('-').map(Number);
      try {
        return new Intl.DateTimeFormat(locale(), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
          .format(Date.UTC(y, m - 1, d));
      } catch { return w.occ.wallStart.slice(0, 10); }
    }
    return fullDate(w.occ.start, tz());
  }

  function eventRow(kind: string, w: EventWith | null, none: string): HTMLElement {
    const row = el('div', 'mv-people-ev');
    row.dataset.kind = kind;
    row.append(el('span', 'mv-people-ev-k', kind === 'next' ? t('Next') : t('Last')));
    const body = el('div', 'mv-people-ev-v');
    if (!w) body.append(el('span', 'mv-people-none', none));
    else {
      body.append(el('span', 'mv-people-ev-title', w.ev.title || t('(no title)')), el('span', 'mv-people-ev-when', eventDate(w)));
      if (w.ev.location) body.append(el('span', 'mv-people-ev-where', w.ev.location));
    }
    row.append(body);
    return row;
  }

  function render() {
    if (!thread) return;
    const people: People = peopleOf(ctx.store, env.me());
    const others = participants(thread.items, people, cache);
    if (chosen && !others.includes(chosen)) chosen = '';
    const addr = chosen || others[0] || '';
    const p: Person | null = personIn(addr, thread.items, people, cache);
    shownAddr = p ? addr : '';

    const head = el('div', 'mv-people-head');
    const close = iconButton('close', wide() ? t('Hide (i)') : t('Close'), () => (wide() ? toggle() : closeSheet()));
    close.classList.add('mv-people-close');
    if (!p) {
      head.append(el('p', 'mv-people-none', t('No one else is in this conversation.')), close);
      root.replaceChildren(head);
      return;
    }
    const av = el('div', 'mv-avatar mv-people-av', initial(p.name, p.addr));
    av.style.background = `hsl(${hue(p.addr)} 42% 46%)`;
    const who = el('div', 'mv-people-who');
    who.append(el('h2', 'mv-people-name', p.name || p.addr));
    // The address is always shown: the name is whatever someone typed.
    if (p.name) who.append(el('div', 'mv-people-addr', p.addr));
    head.append(av, who, close);

    const stats = el('div', 'mv-people-stats');
    const stat = (n: number, label: string, kind: string) => {
      const s = el('div', 'mv-people-stat');
      s.dataset.kind = kind;
      s.append(el('span', 'mv-people-stat-n', count(n)), el('span', 'mv-people-stat-k', label));
      return s;
    };
    stats.append(stat(p.sent, t('from you'), 'sent'), stat(p.received, t('from them'), 'received'));
    const when = el('div', 'mv-people-last', p.last > 0 ? t('Last contact {date}', { date: listDate(p.last, tz(), Date.now()) }) : '');
    const write = textButton(t('Write to them'), () => env.compose(p.name, p.addr), 'mv-people-write');
    write.prepend(icon('compose', 14));

    const parts: HTMLElement[] = [head, stats, when, write];

    if (others.length > 1) {
      const s = section(t('In this conversation'));
      const chips = el('div', 'mv-people-chips');
      for (const a of others.slice(0, 12)) {
        const o = personIn(a, thread.items, people, cache);
        const b = el('button', 'mv-people-chip', o?.name || a);
        b.type = 'button';
        b.title = a;
        b.setAttribute('aria-pressed', String(a === addr));
        b.addEventListener('click', () => { chosen = a; render(); root.querySelector<HTMLElement>('.mv-people-chip[aria-pressed="true"]')?.focus(); });
        chips.append(b);
      }
      s.append(chips);
      parts.push(s);
    }

    // their other conversations
    const index = env.threads();
    const convs = conversationsWith(p, index.of, thread.id, 8);
    const cs = section(t('Conversations'));
    cs.dataset.kind = 'threads';
    if (!convs.length) cs.append(el('p', 'mv-people-none', t('No other conversations.')));
    for (const th of convs) {
      const last = th.items[th.items.length - 1].msg;
      const b = el('button', 'mv-people-row');
      b.type = 'button';
      b.append(el('span', 'mv-people-row-t', th.items[0].msg.sum.subject || t('(no subject)')),
        el('span', 'mv-people-row-d', listDate(th.latest, tz(), Date.now())));
      if (last.sum.snippet) b.title = last.sum.snippet;
      b.addEventListener('click', () => env.open(th));
      cs.append(b);
    }
    parts.push(cs);

    // files they sent
    const msgs = filesFrom(p, ctx.store.doc.folders, cache, 8);
    if (msgs.length) {
      const fs = section(t('Files'));
      fs.dataset.kind = 'files';
      let n = 0;
      for (const m of msgs) {
        const th = index.of.get(m.id);
        for (const part of env.parse(m).attachments) {
          if (n++ >= 8) break;
          const b = el('button', 'mv-people-row mv-people-file');
          b.type = 'button';
          const name = safeName(part.filename, t('attachment'));
          b.append(icon('clip', 13), el('span', 'mv-people-row-t', name), el('span', 'mv-people-row-d', byteSize(part.bytes.length)));
          b.title = t('In “{subject}”', { subject: m.sum.subject || t('(no subject)') });
          if (th) b.addEventListener('click', () => env.open(th));
          else b.disabled = true;
          fs.append(b);
        }
      }
      parts.push(fs);
    }

    // the calendar
    const { next, last } = eventsWith(ctx.store.doc.calendars, p.addr, Date.now(), tz());
    const es = section(t('Calendar'));
    es.dataset.kind = 'events';
    es.append(eventRow('next', next, t('Nothing planned')), eventRow('last', last, t('None in the past year')));
    parts.push(es);

    root.replaceChildren(...parts);
  }

  return {
    root, button, toggle, closeSheet,
    person: () => shownAddr,
    show(th) {
      if (th?.id !== thread?.id) { chosen = ''; sheet = false; }
      thread = th;
      paint();
    },
  };
}
