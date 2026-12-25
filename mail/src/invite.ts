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
// The answer is a real iTIP REPLY (RFC 5546): METHOD:REPLY, the organiser,
// one ATTENDEE (the person answering) with their PARTSTAT, the UID, SEQUENCE,
// RECURRENCE-ID for one date, DTSTAMP, and an optional note as COMMENT and as
// body text. It goes to the organiser only, never to the other attendees.
//
// Where it goes (DECISIONS 2026-12-21, "an invitation answer is sent through
// the account it was sent to"): when an address the invitation names as an
// attendee (or the viewer's own From) can be sent from by a connected
// account (send.ts route()), the reply goes through the same Undo send hold
// as a message. The calendar change is one named step, and Undo during the
// hold takes back both. Otherwise the reply is written to Drafts, and the
// card says so. Nothing is ever sent on open, and a change to a stored event
// still asks first.

import './invite.css';
import { el } from './chrome.ts';
import { t, locale } from './i18n.ts';
import { offlineEnabled } from './offline.ts';
import type { AppContext } from './ctx.ts';
import { uid, type MailDoc, type StoredMessage } from './model.ts';
import { buildMessage, summarize, parseMessage, type Address, type ParsedMessage } from './mime.ts';
import { makeReply, describeRule, zonedToInstant, addDuration, type CalEvent, type Attendee } from './ical.ts';
import { registerMessageCard } from './mailview.ts';
import { myAddress, askFrom } from './mail-compose.ts';
import { textButton, openDialog, exportOut, decoded } from './mail-ui.ts';
import { route, hold, withdraw, holdSeconds, onRouteChange } from './send.ts';
import type { SendRoute } from './sync.ts';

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

/** The note to the organiser, as text: no control characters but line breaks, and not endless. */
export function cleanNote(note: string): string {
  // eslint-disable-next-line no-control-regex
  return String(note ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 2000);
}

/** The reply message (RFC 5546 REPLY), to the organiser only; null with no organiser. */
export function replyMessage(inv: Invitation, parsed: ParsedMessage, me: Address, how: Answer, note = ''): string | null {
  const organiser = inv.event.organizer;
  if (!organiser?.addr) return null;
  const text = cleanNote(note);
  return buildMessage({
    from: me, to: [{ name: organiser.name, addr: organiser.addr }],
    subject: `${SUBJECT[how]}: ${inv.event.title}`,
    text: `${me.name || me.addr}: ${SUBJECT[how].toLowerCase()}.\n${text ? `\n${text}\n` : ''}`,
    date: Date.now(),
    inReplyTo: parsed.messageId || undefined,
    references: parsed.messageId ? [...parsed.references, parsed.messageId] : undefined,
    calendar: { method: 'REPLY', text: makeReply(inv.event, me.addr, how, me.name, text) },
  });
}

type Sendable = Extract<SendRoute, { ok: true }>;

/**
 * Who answers, and whether a connected account can send it: the first address
 * the invitation names as an attendee that an account sends as (the viewer's
 * own From first, if it is one of them), else the viewer's own From. Null:
 * no account can send the answer, so it is a draft.
 */
export function sendingAs(ev: CalEvent): { me: Address; via: Sendable } | null {
  const known = myAddress();
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const people = (ev.attendees ?? []).filter((a) => a.addr.includes('@'));
  // An attendee address counts only when an account has exactly that address
  // (exact): a `*@domain` identity covers every colleague on the invitation,
  // and answering as one of them would accept on their behalf.
  const order: [string, boolean][] = [
    ...people.filter((a) => known && same(a.addr, known.addr)).map((a): [string, boolean] => [a.addr, false]),
    ...people.map((a): [string, boolean] => [a.addr, true]),
    ...(known ? [[known.addr, false] as [string, boolean]] : []),
  ];
  for (const [addr, exact] of order) {
    const via = route(addr, exact);
    // The name is the viewer's own, never the invitation's CN for that
    // address: what the sender of the invitation wrote must not become the
    // display name of mail sent from the viewer's account.
    if (via.ok) return { me: { name: known?.name ?? '', addr }, via };
  }
  return null;
}

/** Does the document hold `how` as the answer of `addr` to event `uid`? */
function holds(doc: MailDoc, uid: string, addr: string, how: Answer): boolean {
  const copies = copiesOf(doc, uid);
  if (how === 'declined') return copies.length === 0;
  const a = addr.toLowerCase();
  return copies.length > 0 && copies.every(({ event }) => event.attendees?.find((x) => x.addr.toLowerCase() === a)?.status === how);
}

const ANSWER_STEP = 'Answer invitation';

/**
 * Record an answer: the event in a calendar (or out of it), and the reply. One
 * undo step. With `via`, the reply is sent through that account after the
 * Undo send hold; without, it is put in Drafts in the same step.
 */
export function answer(ctx: AppContext, inv: Invitation, parsed: ParsedMessage, me: Address, how: Answer, calendarId: string, note = '', via: Sendable | null = null): void {
  const key = `rsvp:${inv.event.uid}`;
  // A second answer to the same event while the first waits replaces it: the
  // first is taken back (calendar and reply), so only one is ever sent.
  if (withdraw(key)) inv = readInvitation(parsed, ctx.store.doc) ?? inv;
  const raw = replyMessage(inv, parsed, me, how, note);
  // What is sent is checked like every way out, before anything changes.
  const out = via && raw ? exportOut(ctx, { raw, decoded: decoded(parseMessage(raw)) }, 'message') : null;
  if (via && raw && !out) return;
  const uidOf = inv.event.uid;
  const before = copiesOf(ctx.store.doc, uidOf).map(({ calendar, event }) => ({ cal: calendar.id, event: structuredClone(event) }));
  ctx.store.commit((doc) => {
    for (const c of doc.calendars) c.events = c.events.filter((e) => e.uid !== uidOf);
    if (how !== 'declined') {
      const cal = doc.calendars.find((c) => c.id === calendarId) ?? doc.calendars[0];
      if (cal) {
        const attendees: Attendee[] = (inv.event.attendees ?? []).map((a) => ({ ...a }));
        const mine = attendees.find((a) => a.addr.toLowerCase() === me.addr.toLowerCase());
        if (mine) mine.status = how; else attendees.push({ addr: me.addr, name: me.name, status: how });
        cal.events.push({ ...inv.event, id: inv.stored?.id ?? uid('e'), attendees });
      }
    }
    if (raw && !out) storeDraft(doc, raw);
  }, ANSWER_STEP);

  if (!out || !via) {
    ctx.toast(how === 'declined'
      ? t('Declined. The reply is in Drafts: this file has no account to send from yet.')
      : t('Added to your calendar. The reply is in Drafts: this file has no account to send from yet.'));
    return;
  }
  const rev = ctx.store.rev;
  hold({
    raw: out.raw, accountId: via.accountId, identityId: via.identityId, key,
    label: t('Sending your reply…'),
    sent: t('Reply sent to {organiser}', { organiser: inv.event.organizer?.addr ?? '' }),
    // the Edit menu's undo took the answer back meanwhile: then nothing goes
    stillWanted: () => holds(ctx.store.doc, uidOf, me.addr, how),
    reopen: () => {
      // one undo: the reply is not sent, and the calendar is as it was
      if (ctx.store.rev === rev && ctx.store.undoLabel === ANSWER_STEP) {
        ctx.store.undo();
        // a redo would answer again without a reply: the step is gone
        ctx.store.dropRedo(ANSWER_STEP);
      }
      else {
        ctx.store.commit((doc) => {
          for (const c of doc.calendars) c.events = c.events.filter((e) => e.uid !== uidOf);
          for (const b of before) (doc.calendars.find((c) => c.id === b.cal) ?? doc.calendars[0])?.events.push(b.event);
        }, 'Take back answer');
      }
      ctx.toast(t('Reply not sent. Your answer is taken back.'));
    },
    toDrafts: (label) => ctx.store.commit((doc) => storeDraft(doc, out.raw), label),
  });
  ctx.toast(how === 'declined' ? t('Declined.') : t('Added to your calendar.'));
}

/** The card's sentence about where the answer goes. */
function whereText(ev: CalEvent): string {
  const s = sendingAs(ev);
  if (s && offlineEnabled()) return t('Offline mode is on: your reply is put in Drafts, not sent.');
  if (!s) return offlineEnabled() ? t('Offline mode is on: your reply is saved as a draft.') : t('Your reply is saved as a draft; connect an account to send it.');
  return t('Your reply goes to the organiser through {account}, as {addr}. You have {n} seconds to undo it.', { account: s.via.account, addr: s.me.addr, n: holdSeconds() });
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
  // Enter on the card's own buttons presses them: the list's Enter (open the
  // conversation) must not take it first.
  box.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName ?? '';
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && /^(?:BUTTON|SELECT|TEXTAREA)$/.test(tag)) e.stopPropagation();
  });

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
    // An optional note to the organiser, text only: COMMENT and body text.
    const note = el('textarea', 'mv-input iv-note');
    note.rows = 2;
    note.maxLength = 2000;
    note.placeholder = t('A note to the organiser (optional)');
    note.setAttribute('aria-label', t('Note to the organiser'));
    note.hidden = true;
    const addNote = textButton(t('Add a note'), () => {
      note.hidden = false;
      addNote.hidden = true;
      note.focus();
    }, 'iv-btn iv-add-note');
    addNote.title = t('Write a few words with your answer');
    const go = (how: Answer) => () => {
      const words = note.value;
      const run = (who: Address, via: Sendable | null) => {
        const to = pick.value;
        confirmEffect(ctx, parsed, how, to, answerable, (now) => {
          // judged again at the moment it is sent: an account may have gone
          const s = via ? sendingAs(now.event) : null;
          answer(ctx, now, parsed, s?.me ?? who, how, to, words, s?.via ?? null);
        });
      };
      const s = sendingAs(ev);
      if (s) { run(s.me, s.via); return; }
      const known = myAddress();
      if (known) run(known, null); else askFrom((who) => run(who, null));
    };
    const chosen = mine && mine.status !== 'needs-action' ? mine.status : 'accepted';
    const cls = (how: Answer) => (how === chosen ? 'iv-btn iv-primary' : 'iv-btn');
    acts.append(
      textButton(t('Accept'), go('accepted'), cls('accepted')),
      textButton(t('Maybe'), go('tentative'), cls('tentative')),
      textButton(t('Decline'), go('declined'), cls('declined')),
    );
    if (ctx.store.doc.calendars.length > 1) acts.append(pick);
    acts.append(addNote);
    const where = el('div', 'iv-where', whereText(ev));
    where.setAttribute('aria-live', 'polite');
    // an account may finish connecting while the card is open
    const off = onRouteChange(() => {
      if (!where.isConnected && !box.isConnected) { off(); return; }
      where.textContent = whereText(ev);
    });
    main.append(acts, note, where);
  }
  if (inv.stored) acts.append(textButton(t('Open calendar'), () => ctx.show('calendar'), 'iv-btn'));
  if (acts.childNodes.length && !acts.parentNode) main.append(acts);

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
