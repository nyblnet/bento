// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Quick add in the calendar: press n, type "Lunch with Ana fri 1pm 90m", see
// the event it makes as you type, Enter. The words are read by quickadd.ts
// (pure); this is the one-line field, its live preview, and the commit.
//
// Enter adds the event in ONE named store commit (one undo takes it back);
// Shift+Enter opens the full editor on the same draft instead; Esc cancels
// and changes nothing. The preview is the event as it will be stored: its
// day and times read in the event's own zone, then the viewer's when that
// differs, so a flight in Lisbon time says so before it is added.
//
// Text only: the preview is built with textContent.

import { el, button } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { DEFAULT_CALENDAR_COLOR, uid } from './model.ts';
import { addDuration, describeRule, instantToWall, zonedToInstant, type CalEvent } from './ical.ts';
import { dayOfInstant, dayOfWall } from './callayout.ts';
import { fmtDay, fmtTime, popover, zoneCity } from './cal-ui.ts';
import { draftEvent } from './cal-editor.ts';
import { parseQuickAdd, type QuickDraft } from './quickadd.ts';

export interface QuickAddDeps {
  host: HTMLElement;
  anchor: HTMLElement;
  ctx: AppContext;
  /** the calendar a new event goes into */
  calendarId(): string;
  /** Shift+Enter: the full editor on this draft */
  details(ev: CalEvent, calId: string): void;
  /** after the commit: show the event */
  created(ev: CalEvent): void;
}

const dayText = (day: number): string => fmtDay(day, { weekday: 'short', day: 'numeric', month: 'short' });

/** "Fri 26 Dec, 13:00–14:30 · Europe/Berlin", plus the viewer's own times when the zone differs. */
export function previewText(d: QuickDraft, viewerTz: string): string {
  if (d.allDay) {
    const first = dayOfWall(d.start);
    const n = Math.max(1, Math.round((dayOfWall(addDuration(d.start, d.dur)) - first) || 1));
    const days = n > 1 ? `${dayText(first)} – ${dayText(first + n - 1)}` : dayText(first);
    return `${days} · ${t('All day')}`;
  }
  const s = zonedToInstant(d.start, d.tz, viewerTz), e = zonedToInstant(addDuration(d.start, d.dur), d.tz, viewerTz);
  if (Number.isNaN(s) || Number.isNaN(e)) return '';
  const own = `${dayText(dayOfInstant(s, d.tz))}, ${fmtTime(s, d.tz)}–${fmtTime(e, d.tz)} · ${d.tz}`;
  if (d.tz === viewerTz) return own;
  const sameDay = dayOfInstant(s, viewerTz) === dayOfInstant(s, d.tz);
  const there = `${sameDay ? '' : `${dayText(dayOfInstant(s, viewerTz))}, `}${fmtTime(s, viewerTz)}–${fmtTime(e, viewerTz)} ${zoneCity(viewerTz)}`;
  return `${own} (${there})`;
}

/** A draft as the event the store keeps: a fresh id and uid, no empty fields. */
export function eventOf(d: QuickDraft, viewerTz: string): CalEvent {
  const ev = draftEvent(d.start, d.dur, d.allDay, d.tz || viewerTz);
  ev.title = d.title;
  ev.tz = d.allDay ? '' : d.tz;
  if (d.location) ev.location = d.location;
  if (d.rrule) ev.rrule = d.rrule;
  return ev;
}

export function openQuickAdd(deps: QuickAddDeps): void {
  const { ctx } = deps;
  popover(deps.host, deps.anchor, 'cal-quickadd', (box, close) => {
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', t('Quick add event'));
    const input = el('input', 'cal-qa-input');
    input.type = 'text';
    input.dataset.field = 'quick';
    input.placeholder = t('Lunch with Ana fri 1pm 90m');
    input.setAttribute('aria-label', t('Describe the event'));
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 500;
    const title = el('div', 'cal-qa-title');
    const when = el('div', 'cal-qa-when');
    const more = el('div', 'cal-qa-more');
    const preview = el('div', 'cal-qa-preview');
    preview.setAttribute('aria-live', 'polite');
    preview.append(title, when, more);
    const hint = el('div', 'cal-qa-hint', t('Enter to add · Shift+Enter for details · Esc to cancel'));
    const details = button('cal-btn cal-outline', () => openDetails());
    details.textContent = t('Details…');
    details.dataset.act = 'quick-details';
    const add = button('cal-btn m-primary', () => commit());
    add.textContent = t('Add');
    add.dataset.act = 'quick-add';
    const foot = el('div', 'cal-qa-foot');
    foot.append(hint, el('span', 'cal-grow'), details, add);
    box.append(input, preview, foot);

    let draft: QuickDraft | null = null;
    const read = () => {
      const vtz = ctx.viewerTz();
      const text = input.value.trim();
      draft = text ? parseQuickAdd(text, { now: instantToWall(Date.now(), vtz), tz: vtz }) : null;
      preview.hidden = !draft;
      add.disabled = !draft;
      if (!draft) return;
      title.textContent = draft.title || t('(No title)');
      when.textContent = previewText(draft, vtz);
      const extra: string[] = [];
      if (draft.rrule) extra.push(describeRule(draft.rrule));
      if (draft.location) extra.push(t('at {place}', { place: draft.location }));
      if (!draft.dated) extra.push(t('No day or time found: the next hour'));
      more.textContent = extra.join(' · ');
      more.hidden = !extra.length;
    };
    const openDetails = () => {
      read();
      const ev = draft ? eventOf(draft, ctx.viewerTz()) : null;
      close();
      if (ev) deps.details(ev, deps.calendarId());
    };
    const commit = () => {
      read();
      if (!draft) return;
      const ev = eventOf(draft, ctx.viewerTz());
      let done = false;
      ctx.store.commit((doc) => {
        let to = doc.calendars.find((c) => c.id === deps.calendarId()) || doc.calendars[0];
        if (!to) {
          // a file with no calendar at all: the first event brings one
          to = { id: uid('c'), name: t('Calendar'), color: DEFAULT_CALENDAR_COLOR, tz: '', events: [] };
          doc.calendars.push(to);
        }
        while (to.events.some((x) => x.id === ev.id)) ev.id = uid('e');
        to.events.push(ev);
        done = true;
      }, t('Quick add event'));
      close();
      if (done) deps.created(ev);
    };
    input.addEventListener('input', read);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) openDetails(); else commit();
    });
    read();
  });
}
