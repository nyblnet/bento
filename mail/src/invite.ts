// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The invitation card: where mail and calendar meet. A message carrying a
// calendar part shows the event in the viewer's zone with THAT DAY from the
// calendar beside it, conflicts marked, and the answer one press away.
//
// Trust rules, because an invitation is mail from anyone:
//   - Nothing is added to a calendar until the person answers. Auto-adding is
//     how calendar spam works.
//   - A change or a cancellation to an event already in a calendar is offered
//     only when the message is FROM the stored organiser, for the same UID,
//     with a sequence that is not lower. Otherwise the card says so and
//     offers nothing.
//   - Every string from the invitation (title, place, names) is text.
//
// This file has no account to send from yet, so the answer is written to
// Drafts as a real iTIP REPLY (RFC 5546) and the card says exactly that.

import './invite.css';
import { el } from './chrome.ts';
import { t, locale } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { uid, type MailDoc, type StoredMessage } from './model.ts';
import { buildMessage, summarize, type Address, type ParsedMessage } from './mime.ts';
import { makeReply, describeRule, zonedToInstant, addDuration, type CalEvent, type Attendee } from './ical.ts';
import { registerMessageCard } from './mailview.ts';
import { myAddress, askFrom } from './mail-compose.ts';
import { textButton, openDialog } from './mail-ui.ts';

type Answer = 'accepted' | 'tentative' | 'declined';

import { readInvitation, answerable, changes, copiesOf, span, dayAround, type Invitation } from './invite-core.ts';

const fmt = (ms: number, tz: string, opts: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat(locale(), { timeZone: tz, ...opts }).format(ms);

const city = (tz: string): string => (tz.split('/').pop() ?? tz).replace(/_/g, ' ');

/** "Thu, 3 Dec · 10:00 – 11:00" in a zone. */
export function whenText(ev: CalEvent, tz: string, viewerTz: string): string {
  const at = span(ev, viewerTz);
  const zone = ev.allDay ? 'UTC' : tz;
  if (ev.allDay) {
    const s = zonedToInstant(`${ev.start.slice(0, 10)}T00:00`, 'UTC');
    const last = zonedToInstant(addDuration(`${ev.start.slice(0, 10)}T00:00`, ev.dur || 'P1D'), 'UTC') - 86_400_000;
    const d = (ms: number) => fmt(ms, 'UTC', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return last > s ? `${d(s)} – ${d(last)}` : d(s);
  }
  const day = fmt(at.start, zone, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const time = (ms: number) => fmt(ms, zone, { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time(at.start)} – ${time(at.end)}`;
}

function storeDraft(doc: MailDoc, raw: string): void {
  let drafts = doc.folders.find((f) => f.role === 'drafts');
  if (!drafts) { drafts = { id: 'f-drafts', name: 'Drafts', role: 'drafts', messages: [] }; doc.folders.push(drafts); }
  const m: StoredMessage = { id: uid('m'), raw, sum: summarize(raw), flags: { draft: true, seen: true }, labels: [], added: Date.now() };
  drafts.messages.push(m);
}

const SUBJECT: Record<Answer, string> = { accepted: 'Accepted', tentative: 'Tentative', declined: 'Declined' };

/** The card may have been drawn before the calendar changed: judge the message
 *  again when the person acts. Null, with a toast, when it no longer may. */
function recheck(ctx: AppContext, parsed: ParsedMessage): Invitation | null {
  const now = readInvitation(parsed, ctx.store.doc);
  if (now?.trusted) return now;
  ctx.toast(t(now?.refusal || 'This message can no longer change your calendar.'));
  return null;
}

const FIELD: Record<string, string> = {
  title: 'Title', start: 'Starts', tz: 'Time zone', dur: 'Length', allDay: 'All day', rrule: 'Repeats', exdates: 'Skipped dates',
  rdates: 'Extra dates', overrides: 'Changed dates', location: 'Where', notes: 'Notes', url: 'Link', status: 'Status',
  attendees: 'Invited', alarms: 'Reminders',
};

/** What acting would do to each stored copy, as text, one line each. */
function effect(ctx: AppContext, inv: Invitation, how: Answer | 'remove', tz: string, calendarId: string): string[] {
  const out: string[] = [];
  const copies = copiesOf(ctx.store.doc, inv.event.uid);
  // the same fallback answer() uses
  const target = ctx.store.doc.calendars.find((c) => c.id === calendarId) ?? ctx.store.doc.calendars[0];
  const keeps = how === 'accepted' || how === 'tentative';
  if (keeps && copies.length > 1) out.push(t('Replaces {n} copies with one', { n: copies.length }));
  for (const { calendar, event } of copies) {
    if (keeps && target && calendar.id !== target.id) out.push(t('Moves from {calendar} to {target}', { calendar: calendar.name, target: target.name }));
    if (how === 'remove' || how === 'declined') {
      out.push(t('Removes “{title}” ({when}) from {calendar}', { title: event.title || t('(no title)'), when: whenText(event, event.tz || tz, tz), calendar: calendar.name }));
      continue;
    }
    for (const c of changes(event, inv.event)) {
      out.push(t('{field}: {from} → {to}', { field: FIELD[c.key] ? t(FIELD[c.key]) : c.key, from: c.from || t('(empty)'), to: c.to || t('(empty)') }));
    }
  }
  return out;
}

/**
 * Show what acting would change in the calendar, then act on a second click.
 * If that is no longer exactly what was shown, nothing happens. With nothing
 * stored to change, the first click is enough.
 */
function confirmEffect(ctx: AppContext, parsed: ParsedMessage, how: Answer | 'remove', calendarId: string, allowed: (i: Invitation) => boolean, act: (now: Invitation) => void): void {
  const tz = ctx.viewerTz();
  const now = recheck(ctx, parsed);
  if (!now || !allowed(now)) return;
  const shown = effect(ctx, now, how, tz, calendarId);
  if (!shown.length) { act(now); return; }
  const list = el('ul', 'iv-changes');
  for (const line of shown) list.append(el('li', 'iv-change', line));
  openDialog({
    title: how === 'remove' || how === 'declined' ? t('Remove this from your calendar?') : t('Change the event in your calendar?'),
    cls: 'iv-confirm',
    body: [el('p', 'mv-dialog-text', senderText(parsed)), list],
    actions: [{
      label: how === 'remove' || how === 'declined' ? t('Remove') : t('Change'),
      kind: how === 'remove' || how === 'declined' ? 'danger' : 'primary',
      run: () => {
        const again = recheck(ctx, parsed);
        if (!again || !allowed(again)) return;
        if (JSON.stringify(effect(ctx, again, how, tz, calendarId)) !== JSON.stringify(shown)) {
          ctx.toast(t('Your calendar changed meanwhile, so nothing was done. Look again.'));
          return;
        }
        act(again);
      },
    }],
  });
}

/** `From` is whatever the sender typed, so the card never implies otherwise. */
function senderText(parsed: ParsedMessage): string {
  const sender = parsed.from[0]?.addr ?? '';
  return sender
    ? t('This message says it is from {sender}. The sender is not verified.', { sender })
    : t('This message does not say who sent it. The sender is not verified.');
}

/** Record an answer: the event in a calendar (or out of it), and the reply in Drafts. One undo step. */
export function answer(ctx: AppContext, inv: Invitation, parsed: ParsedMessage, me: Address, how: Answer, calendarId: string): void {
  const organiser = inv.event.organizer;
  ctx.store.commit((doc) => {
    for (const c of doc.calendars) c.events = c.events.filter((e) => e.uid !== inv.event.uid);
    if (how !== 'declined') {
      const cal = doc.calendars.find((c) => c.id === calendarId) ?? doc.calendars[0];
      if (cal) {
        const attendees: Attendee[] = (inv.event.attendees ?? []).map((a) => ({ ...a }));
        const mine = attendees.find((a) => a.addr === me.addr);
        if (mine) mine.status = how; else attendees.push({ addr: me.addr, name: me.name, status: how });
        cal.events.push({ ...inv.event, id: inv.stored?.id ?? uid('e'), attendees });
      }
    }
    if (organiser?.addr) {
      const raw = buildMessage({
        from: me, to: [{ name: organiser.name, addr: organiser.addr }],
        subject: `${SUBJECT[how]}: ${inv.event.title}`,
        text: `${me.name || me.addr}: ${SUBJECT[how].toLowerCase()}.\n`,
        inReplyTo: parsed.messageId || undefined,
        references: parsed.messageId ? [...parsed.references, parsed.messageId] : undefined,
        calendar: { method: 'REPLY', text: makeReply(inv.event, me.addr, how, me.name) },
      });
      storeDraft(doc, raw);
    }
  }, 'Answer invitation');
  ctx.toast(how === 'declined'
    ? t('Declined. The reply is in Drafts: this file has no account to send from yet.')
    : t('Added to your calendar. The reply is in Drafts: this file has no account to send from yet.'));
}

function row(label: string, value: string): HTMLElement {
  const r = el('div', 'iv-row');
  r.append(el('span', 'iv-key', label), el('span', 'iv-val', value));
  return r;
}

function card(parsed: ParsedMessage, stored: StoredMessage, ctx: AppContext): HTMLElement | null {
  const inv = readInvitation(parsed, ctx.store.doc);
  if (!inv) return null;
  const tz = ctx.viewerTz();
  const ev = inv.event;
  const box = el('section', 'iv-card');
  box.setAttribute('aria-label', t('Invitation'));

  const main = el('div', 'iv-main');
  const own = inv.method === 'REPLY' && (!!stored.flags.draft || (parsed.from[0]?.addr ?? '') === (myAddress()?.addr ?? '-'));
  const kind =
    inv.method === 'CANCEL' ? t('Cancelled') :
    own ? t('Your answer') :
    inv.method === 'REPLY' ? t('Answer to your invitation') :
    inv.newer ? t('Updated invitation') : t('Invitation');
  main.append(el('div', `iv-kind${inv.method === 'CANCEL' ? ' iv-cancel' : ''}`, kind), el('h3', 'iv-title', ev.title || t('(no title)')));
  main.append(row(t('When'), whenText(ev, tz, tz)));
  if (!ev.allDay && ev.tz && ev.tz !== tz && ev.tz !== 'UTC') {
    main.append(row(t('Their time'), `${whenText(ev, ev.tz, tz)} (${city(ev.tz)})`));
  }
  if (ev.rrule) main.append(row(t('Repeats'), describeRule(ev.rrule)));
  if (ev.location) main.append(row(t('Where'), ev.location));
  main.append(row(t('Organiser'), !ev.organizer?.addr ? t('(not given)') : ev.organizer.name ? `${ev.organizer.name} <${ev.organizer.addr}>` : ev.organizer.addr));
  main.append(el('div', 'iv-sender', senderText(parsed)));
  const sender = parsed.from[0]?.addr ?? '';
  if (inv.method === 'REQUEST' && ev.organizer?.addr && sender && sender !== ev.organizer.addr) {
    main.append(el('div', 'iv-warn', t('Sent by {sender}, not by the organiser.', { sender })));
  }
  const people = ev.attendees ?? [];
  if (people.length && inv.method !== 'REPLY') main.append(row(t('Invited'), people.slice(0, 6).map((a) => a.name || a.addr).join(', ') + (people.length > 6 ? ` +${people.length - 6}` : '')));

  if (inv.method === 'REPLY') {
    const who = people[0];
    if (who) main.append(el('div', 'iv-state', t('{name}: {status}', { name: who.name || who.addr, status: t(SUBJECT[who.status as Answer] ?? 'No answer yet') })));
    box.append(main);
    return box;
  }

  const me = myAddress();
  const mine = inv.stored?.attendees?.find((a) => a.addr === me?.addr);
  if (inv.stored && mine && mine.status !== 'needs-action') {
    main.append(el('div', 'iv-state', t('You answered: {status}', { status: t(SUBJECT[mine.status as Answer] ?? mine.status) })));
  }
  if (!inv.trusted) main.append(el('div', 'iv-warn', t(inv.refusal)));
  // What answering would change is on the card before any click, and again in
  // the dialog that asks.
  if (inv.stored && (answerable(inv) || (inv.trusted && inv.method === 'CANCEL'))) {
    const lines = effect(ctx, inv, inv.method === 'CANCEL' ? 'remove' : 'accepted', tz, inv.storedIn?.id ?? '');
    if (lines.length) {
      const box2 = el('div', 'iv-diff');
      box2.append(el('div', 'iv-diff-head', inv.method === 'CANCEL' ? t('If you agree, this happens:') : t('Accepting changes the event in your calendar:')));
      const list = el('ul', 'iv-changes');
      for (const line of lines) list.append(el('li', 'iv-change', line));
      box2.append(list);
      main.append(box2);
    }
  }

  const acts = el('div', 'iv-acts');
  if (inv.trusted && inv.method === 'CANCEL' && inv.stored) {
    acts.append(textButton(t('Remove from calendar'), () => {
      confirmEffect(ctx, parsed, 'remove', '', (i) => i.method === 'CANCEL' && !!i.stored, (now) => {
        ctx.store.commit((doc) => { for (const c of doc.calendars) c.events = c.events.filter((e) => e.uid !== now.event.uid); }, 'Remove cancelled event');
        ctx.toast(t('Removed from your calendar.'));
      });
    }, 'iv-btn iv-primary'));
  } else if (answerable(inv)) {
    const pick = el('select', 'iv-pick');
    pick.title = t('Which calendar the event goes into');
    pick.setAttribute('aria-label', t('Calendar'));
    for (const c of ctx.store.doc.calendars) {
      const o = el('option', '', c.name);
      o.value = c.id;
      if (c.id === inv.storedIn?.id) o.selected = true;
      pick.append(o);
    }
    const go = (how: Answer) => () => {
      const run = (who: Address) => {
        const to = pick.value;
        confirmEffect(ctx, parsed, how, to, answerable, (now) => answer(ctx, now, parsed, who, how, to));
      };
      const known = myAddress();
      if (known) run(known); else askFrom(run);
    };
    const chosen = mine && mine.status !== 'needs-action' ? mine.status : 'accepted';
    const cls = (how: Answer) => (how === chosen ? 'iv-btn iv-primary' : 'iv-btn');
    acts.append(
      textButton(t('Accept'), go('accepted'), cls('accepted')),
      textButton(t('Maybe'), go('tentative'), cls('tentative')),
      textButton(t('Decline'), go('declined'), cls('declined')),
    );
    if (ctx.store.doc.calendars.length > 1) acts.append(pick);
  }
  if (inv.stored) acts.append(textButton(t('Open calendar'), () => ctx.show('calendar'), 'iv-btn'));
  if (acts.childNodes.length) main.append(acts);

  // that day, beside it
  const side = el('div', 'iv-day');
  const at = span(ev, tz);
  side.append(el('div', 'iv-day-head', t('Your {day}', { day: fmt(at.start, ev.allDay ? 'UTC' : tz, { weekday: 'long', day: 'numeric', month: 'short' }) })));
  const entries = inv.method === 'CANCEL' ? [] : dayAround(ctx.store.doc, ev, tz);
  const time = (ms: number) => fmt(ms, tz, { hour: 'numeric', minute: '2-digit' });
  const line = (text: string, range: string, color: string, cls: string) => {
    const l = el('div', `iv-line ${cls}`.trim());
    const dot = el('span', 'iv-dot');
    if (/^#[0-9a-f]{6}$/i.test(color)) dot.style.background = color;
    l.append(dot, el('span', 'iv-line-time', range), el('span', 'iv-line-title', text));
    return l;
  };
  const rows: Array<{ at: number; node: HTMLElement }> = entries.map((e) => ({
    at: e.allDay ? -1 : e.start,
    node: line(e.title || t('(no title)'), e.allDay ? t('all day') : `${time(e.start)} – ${time(e.end)}`, e.color, e.clash ? 'iv-clash' : ''),
  }));
  if (inv.method !== 'CANCEL') {
    rows.push({ at: ev.allDay ? -1 : at.start, node: line(ev.title || t('(no title)'), ev.allDay ? t('all day') : `${time(at.start)} – ${time(at.end)}`, '', 'iv-this') });
  }
  rows.sort((a, b) => a.at - b.at);
  for (const r of rows) side.append(r.node);
  const clashes = entries.filter((e) => e.clash).length;
  side.append(el('div', clashes ? 'iv-day-foot iv-clash-text' : 'iv-day-foot',
    clashes ? t(clashes === 1 ? 'Overlaps 1 event' : 'Overlaps {n} events', { n: clashes })
      : entries.length ? t('No overlap') : t('Nothing else that day')));

  box.append(main, side);
  return box;
}

registerMessageCard(card);
