// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The event dialog: details and editor in one. Times are edited as WALL time
// in the event's own zone; the line under the title says what that is on the
// viewer's clock (and the second zone's, when one is shown).
//
// Every save or delete is ONE store.commit, so ⌘Z takes back one action.

import { el, button } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { MailDoc, Calendar } from './model.ts';
import { DEFAULT_CALENDAR_COLOR, uid } from './model.ts';
import { addDuration, describeRule, instantToWall, zonedToInstant, type Attendee, type CalEvent, type Occurrence } from './ical.ts';
import { dayOfWall, wallMinutes, wallFromMinutes, ymd } from './callayout.ts';
import {
  applyToAll, applyToOne, buildRule, deleteOne, fmtDuration, isSeries, monthsOn, patchOf, readRule, shiftWall,
  type EventPatch, type Repeat, type RepeatKind,
} from './cal-edit.ts';
import { joinRow } from './meetings-ui.ts';
import { ask, dialog, field, fmtDay, fmtOffset, popover, select, whenTimes, zoneList } from './cal-ui.ts';
import { findTimePanel, type Finder } from './cal-findtime.ts';

export interface EditorDeps {
  host: HTMLElement;
  ctx: AppContext;
  /** the second zone shown beside the viewer's, if any */
  tz2(): string | null;
}

export interface EditorTarget {
  calId: string;
  ev: CalEvent;
  /** the occurrence that was clicked (a series is always opened through one) */
  occ: Occurrence | null;
  isNew: boolean;
}

export type Scope = 'one' | 'all';

/** "This event" or "All events"; null when dismissed. `oneOff` says why "This event" cannot be chosen. */
export async function askScope(host: HTMLElement, question: string, oneOff = ''): Promise<Scope | null> {
  const a = await ask(host, question, [
    { value: 'one', label: t('This event'), primary: !oneOff, disabled: !!oneOff, hint: oneOff },
    { value: 'all', label: t('All events'), primary: !!oneOff },
  ]);
  return a === 'one' || a === 'all' ? a : null;
}

/** The live event for a target, inside a commit. */
function find(doc: MailDoc, calId: string, evId: string): { cal: Calendar; ev: CalEvent; at: number } | null {
  const cal = doc.calendars.find((c) => c.id === calId);
  if (!cal) return null;
  const at = cal.events.findIndex((e) => e.id === evId);
  return at < 0 ? null : { cal, ev: cal.events[at], at };
}

/**
 * A new time for an event, from a drag: asks "this event / all events" for a
 * series, then commits once. Returns false when nothing was changed.
 */
export async function commitTimeChange(deps: EditorDeps, calId: string, ev: CalEvent, occ: Occurrence,
                                       start: string, dur: string, label: string): Promise<boolean> {
  let scope: Scope = 'all';
  if (isSeries(ev)) {
    const a = await askScope(deps.host, t('Change this event, or all events in the series?'));
    if (!a) return false;
    scope = a;
  }
  let done = false;
  deps.ctx.store.commit((doc) => {
    const live = find(doc, calId, ev.id);
    if (!live) return;
    const patch = { ...patchOf(live.ev, occ, dur), start };
    if (scope === 'one') applyToOne(live.ev, occ, patch); else applyToAll(live.ev, occ, patch);
    done = true;
  }, label);
  return done;
}

/** Delete an event (asking "this event / all events" for a series). */
export async function deleteEvent(deps: EditorDeps, calId: string, ev: CalEvent, occ: Occurrence | null): Promise<boolean> {
  let scope: Scope = 'all';
  if (isSeries(ev) && occ) {
    const a = await askScope(deps.host, t('Delete this event, or all events in the series?'));
    if (!a) return false;
    scope = a;
  }
  let done = false;
  deps.ctx.store.commit((doc) => {
    const live = find(doc, calId, ev.id);
    if (!live) return;
    if (scope === 'one' && occ) deleteOne(live.ev, occ.key);
    else live.cal.events.splice(live.at, 1);
    done = true;
  }, t('Delete event'));
  if (done) deps.ctx.toast(t('Event deleted'));
  return done;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{2}:\d{2}$/;
const ADDR = /^[^\s@<>"',;]+@[^\s@<>"',;]+$/;

const statusText = (s: Attendee['status']): string =>
  ({ 'needs-action': t('No answer yet'), accepted: t('Accepted'), declined: t('Declined'), tentative: t('Maybe') })[s];

export function openEditor(deps: EditorDeps, target: EditorTarget): void {
  const { ctx, host } = deps;
  const { ev, occ, isNew } = target;
  const viewerTz = ctx.viewerTz();
  const calendars = ctx.store.doc.calendars;
  const base = patchOf(ev, occ);
  const series = !isNew && isSeries(ev);

  // the draft, all in wall time
  const endWall = occ ? occ.wallEnd : addDuration(ev.start, ev.dur);
  let tz = ev.tz;
  let durMin = Math.max(0, wallMinutes(endWall) - wallMinutes(base.start));
  if (Number.isNaN(durMin)) durMin = ev.allDay ? 1440 : 60;
  const repeat0: Repeat = readRule(ev.rrule, dayOfWall(ev.start));
  let ruleTouched = isNew;
  let attendees: Attendee[] = (ev.attendees || []).map((a) => ({ ...a }));
  const attendees0 = JSON.stringify(attendees);

  dialog(host, 'cal-editor', isNew ? t('New event') : t('Event'), (card, close) => {
    const form = el('form', 'cal-form');
    form.noValidate = true;

    const title = el('input', 'cal-input cal-title');
    title.type = 'text';
    title.value = base.title;
    title.placeholder = t('Add a title');
    title.setAttribute('aria-label', t('Title'));
    title.maxLength = 500;
    title.dataset.field = 'title';
    if (isNew) title.dataset.autofocus = '1';

    const when = el('p', 'cal-when');
    when.dataset.field = 'when';

    const allDay = el('input');
    allDay.type = 'checkbox';
    allDay.checked = ev.allDay;
    allDay.dataset.field = 'allDay';
    const allDayLabel = el('label', 'cal-check');
    allDayLabel.append(allDay, t('All day'));

    const mk = (type: 'date' | 'time', value: string, name: string) => {
      const i = el('input', 'cal-input');
      i.type = type;
      i.value = value;
      i.dataset.field = name;
      if (type === 'time') i.step = '300';
      return i;
    };
    const sDate = mk('date', base.start.slice(0, 10), 'startDate');
    const sTime = mk('time', base.start.slice(11, 16) || '09:00', 'startTime');
    // an all-day event's end is shown as its LAST day
    const lastDay = ev.allDay ? shiftWall(endWall.slice(0, 10), -1440) : endWall.slice(0, 10);
    const eDate = mk('date', lastDay < base.start.slice(0, 10) ? base.start.slice(0, 10) : lastDay, 'endDate');
    const eTime = mk('time', endWall.slice(11, 16) || '10:00', 'endTime');
    for (const [i, label] of [[sDate, t('Start date')], [sTime, t('Start time')], [eDate, t('End date')], [eTime, t('End time')]] as const) {
      i.setAttribute('aria-label', label);
    }

    const zoneBtn = button('cal-btn cal-zonebtn', () => {
      popover(host, zoneBtn, 'cal-zonepop', (box, shut) => {
        box.append(zoneList({
          value: tz, at: Date.now(),
          extra: [{ label: t('Floating (same clock time everywhere)'), value: '' }],
          onPick: (z) => { tz = z; shut(); paint(); },
        }));
      });
    });
    zoneBtn.dataset.field = 'zone';

    const repeat = select([
      ['none', t('Does not repeat')], ['daily', t('Daily')], ['weekly', t('Weekly on the same weekday')],
      ['weekdays', t('Every weekday')], ['monthly', t('Monthly on the same date')],
      ['monthly-nth', t('Monthly on the same nth weekday')], ['yearly', t('Yearly')], ['custom', t('Custom…')],
    ], repeat0.kind);
    repeat.dataset.field = 'repeat';
    const custom = el('input', 'cal-input cal-custom');
    custom.type = 'text';
    custom.value = repeat0.kind === 'custom' ? repeat0.custom : '';
    custom.placeholder = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE';
    custom.spellcheck = false;
    custom.setAttribute('aria-label', t('Repeat rule (RRULE)'));
    custom.dataset.field = 'rrule';
    const ruleText = el('span', 'cal-rule');
    ruleText.dataset.field = 'ruleText';

    const ends = select([['never', t('Never')], ['until', t('On date')], ['count', t('After')]], repeat0.end.kind);
    ends.dataset.field = 'ends';
    const untilIn = mk('date', repeat0.end.kind === 'until' ? repeat0.end.date : monthsOn(dayOfWall(base.start), 3), 'until');
    untilIn.setAttribute('aria-label', t('Last date'));
    const countIn = el('input', 'cal-input cal-count');
    countIn.type = 'number';
    countIn.min = '1'; countIn.max = '9999';
    countIn.value = String(repeat0.end.kind === 'count' ? repeat0.end.n : 10);
    countIn.setAttribute('aria-label', t('Number of events'));
    countIn.dataset.field = 'count';
    const countUnit = el('span', 'cal-unit', t('events'));
    const endsRow = field(t('Ends'), ends, untilIn, countIn, countUnit);

    const calSel = select(calendars.map((c) => [c.id, c.name]), target.calId);
    calSel.dataset.field = 'calendar';

    const location = el('input', 'cal-input');
    location.type = 'text';
    location.value = base.location;
    location.maxLength = 1000;
    location.dataset.field = 'location';

    const notes = el('textarea', 'cal-input cal-memo');
    notes.value = base.notes;
    notes.rows = 3;
    notes.dataset.field = 'notes';

    const people = el('div', 'cal-people');
    const addIn = el('input', 'cal-input');
    addIn.type = 'email';
    addIn.placeholder = t('name@example.com');
    addIn.dataset.field = 'attendee';
    const addBtn = button('cal-btn', () => addPerson());
    addBtn.textContent = t('Add');
    addBtn.dataset.act = 'add-attendee';
    const addRow = el('div', 'cal-addrow');
    addRow.append(addIn, addBtn);
    const unsent = el('span', 'cal-hint', t('Invitations are not sent yet.'));
    const peopleBox = el('div', 'cal-peoplebox');
    peopleBox.append(people, addRow, unsent);

    // a join link in the place or the notes, as they are typed
    const join = joinRow(() => ({ x: ev.x, url: ev.url, location: location.value, notes: notes.value }), () => title.value.trim());
    location.addEventListener('input', join.paint);
    notes.addEventListener('input', join.paint);

    const error = el('p', 'cal-error');
    error.setAttribute('role', 'alert');
    error.hidden = true;

    let finder: Finder | null = null;
    const paintPeople = () => {
      people.replaceChildren();
      attendees.forEach((a, i) => {
        const row = el('div', 'cal-person');
        row.append(el('span', 'cal-person-name', a.name ? `${a.name} <${a.addr}>` : a.addr));
        row.append(el('span', `cal-status cal-status-${a.status}`, statusText(a.status)));
        const rm = button('cal-x', () => { attendees.splice(i, 1); paintPeople(); });
        rm.textContent = '×';
        rm.title = t('Remove {who}', { who: a.addr });
        rm.setAttribute('aria-label', rm.title);
        row.append(rm);
        people.append(row);
      });
      unsent.hidden = attendees.length === 0;
      finder?.refresh();
    };
    const addPerson = () => {
      const addr = addIn.value.trim();
      if (!addr) return;
      if (!ADDR.test(addr)) { fail(t('That is not an address.')); addIn.focus(); return; }
      if (attendees.some((a) => a.addr.toLowerCase() === addr.toLowerCase())) { addIn.value = ''; return; }
      attendees.push({ addr, name: '', status: 'needs-action' });
      addIn.value = '';
      error.hidden = true;
      paintPeople();
    };
    addIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addPerson(); } });

    const fail = (text: string) => { error.textContent = text; error.hidden = false; };

    /** the draft's start and end as wall strings; null when a field is not a date or time */
    const times = (): { start: string; end: string; minutes: number } | null => {
      if (!DATE.test(sDate.value) || !DATE.test(eDate.value)) return null;
      if (allDay.checked) {
        const minutes = wallMinutes(eDate.value) + 1440 - wallMinutes(sDate.value);
        return { start: sDate.value, end: wallFromMinutes(wallMinutes(eDate.value) + 1440, true), minutes };
      }
      if (!CLOCK.test(sTime.value) || !CLOCK.test(eTime.value)) return null;
      const start = `${sDate.value}T${sTime.value}`, end = `${eDate.value}T${eTime.value}`;
      return { start, end, minutes: wallMinutes(end) - wallMinutes(start) };
    };

    const currentRepeat = (): Repeat => ({
      kind: repeat.value as RepeatKind,
      end: ends.value === 'until' ? { kind: 'until', date: untilIn.value }
        : ends.value === 'count' ? { kind: 'count', n: Math.max(1, Math.floor(+countIn.value || 1)) } : { kind: 'never' },
      custom: custom.value,
    });
    /** the rule the series would have if saved now, for a series starting on `day` */
    const ruleFor = (day: number): string => (ruleTouched ? buildRule(currentRepeat(), day) : ev.rrule || '');

    function paint() {
      finder?.refresh();
      const day = allDay.checked;
      sTime.hidden = eTime.hidden = day;
      zoneRow.hidden = day;
      zoneBtn.textContent = tz ? `${tz.replace(/_/g, ' ')} · ${fmtOffset(tz, Date.now())}` : t('Floating (same clock time everywhere)');
      const kind = repeat.value as RepeatKind;
      custom.hidden = kind !== 'custom';
      endsRow.hidden = kind === 'none' || kind === 'custom';
      untilIn.hidden = ends.value !== 'until';
      countIn.hidden = countUnit.hidden = ends.value !== 'count';
      const tm = times();
      const rule = tm ? ruleFor(dayOfWall(tm.start)) : '';
      ruleText.textContent = rule ? describeRule(rule) : '';
      ruleText.hidden = !rule;
      if (!tm) { when.textContent = ''; return; }
      const d0 = dayOfWall(tm.start);
      const dayText = fmtDay(d0, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      if (day) {
        const d1 = dayOfWall(eDate.value);
        when.textContent = d1 > d0 ? `${dayText} – ${fmtDay(d1, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}` : dayText;
      } else {
        when.textContent = `${dayText} · ${whenTimes(tm.start, tm.end, tz, viewerTz, deps.tz2())}`;
      }
    }

    // moving the start carries the end with it, so the length is kept
    const startMoved = () => {
      const start = allDay.checked ? sDate.value : `${sDate.value}T${sTime.value}`;
      const m = wallMinutes(start);
      if (!Number.isNaN(m) && DATE.test(sDate.value)) {
        if (allDay.checked) eDate.value = ymd(Math.floor((m + Math.max(1440, durMin) - 1440) / 1440));
        else { const e = wallFromMinutes(m + durMin); eDate.value = e.slice(0, 10); eTime.value = e.slice(11, 16); }
      }
      paint();
    };
    const endMoved = () => { const tm = times(); if (tm && tm.minutes >= 0) durMin = tm.minutes; paint(); };
    sDate.addEventListener('input', startMoved);
    sTime.addEventListener('input', startMoved);
    eDate.addEventListener('input', endMoved);
    eTime.addEventListener('input', endMoved);
    allDay.addEventListener('change', () => {
      if (allDay.checked) durMin = Math.max(1440, Math.ceil(durMin / 1440) * 1440);
      else { durMin = 60; const e = wallFromMinutes(wallMinutes(`${sDate.value}T${sTime.value}`) + 60); if (DATE.test(sDate.value)) { eDate.value = e.slice(0, 10); eTime.value = e.slice(11, 16); } }
      if (allDay.checked && eDate.value < sDate.value) eDate.value = sDate.value;
      paint();
    });
    for (const c of [repeat, ends, custom, untilIn, countIn]) {
      c.addEventListener('input', () => { ruleTouched = true; paint(); });
    }

    // Find a time: free slots for everyone, applied to the start fields (cal-findtime.ts)
    finder = findTimePanel({
      ctx, tz2: deps.tz2, attendees: () => attendees.map((a) => a.addr), durMin: () => durMin, allDay: () => allDay.checked,
      start: () => { const tm = times(); return tm && !allDay.checked ? zonedToInstant(tm.start, tz, viewerTz) : NaN; },
      exclude: isNew ? {} : { id: ev.id, uid: ev.uid },
      apply: (ms) => { const w = instantToWall(ms, tz || viewerTz); sDate.value = w.slice(0, 10); sTime.value = w.slice(11, 16); startMoved(); },
    }, card);

    const zoneRow = field(t('Time zone'), zoneBtn);
    const startRow = field(t('Starts'), sDate, sTime);
    const endRow = field(t('Ends'), eDate, eTime);
    endRow.dataset.row = 'end';
    endsRow.dataset.row = 'repeat-end';
    endsRow.querySelector('label')!.textContent = t('Repeat ends');

    const del = button('cal-btn cal-danger', () => {
      void deleteEvent(deps, target.calId, ev, occ).then((done) => { if (done) close(); });
    });
    del.textContent = t('Delete');
    del.dataset.act = 'delete';
    del.hidden = isNew;
    const cancel = button('cal-btn', close);
    cancel.textContent = t('Cancel');
    const save = el('button', 'm-btn cal-btn m-primary', t('Save'));
    save.type = 'submit';
    save.dataset.act = 'save';
    const foot = el('div', 'cal-foot');
    foot.append(del, el('span', 'cal-grow'), cancel, save);

    form.append(
      title, when, join.node, allDayLabel, startRow, endRow, zoneRow,
      field(t('Repeat'), repeat, custom, ruleText), endsRow,
      field(t('Calendar'), calSel), field(t('Location'), location),
      field(t('Attendees'), peopleBox), field(t('Schedule'), finder.root), field(t('Notes'), notes),
      error, foot,
    );
    card.append(form);
    paintPeople();
    paint();

    let saving = false;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (saving) return;
      saving = true;
      void submit().finally(() => { saving = false; });
    });

    async function submit(): Promise<void> {
      if (addIn.value.trim()) addPerson();
      const tm = times();
      if (!tm) return fail(t('Enter a date and a time.'));
      if (tm.minutes < 0) return fail(t('The end is before the start.'));
      const day = allDay.checked;
      const people = JSON.stringify(attendees) !== attendees0;
      const calId = calSel.value;
      // "this event" can hold a new time, title, place and notes; the rest belongs to the series
      const whole = ruleTouched || day !== ev.allDay || (!day && tz !== ev.tz) || calId !== target.calId || people;
      let scope: Scope = 'all';
      if (series && occ) {
        const a = await askScope(host, t('Save this event, or all events in the series?'),
          whole ? t('Repeat, time zone, calendar and attendees belong to the whole series') : '');
        if (!a) return;
        scope = a;
      }
      // the rule is read against the day the SERIES will start on, not the edited occurrence
      const seriesStart = series && occ && scope === 'all' && day === ev.allDay
        ? shiftWall(ev.start, wallMinutes(tm.start) - wallMinutes(occ.wallStart)) : tm.start;
      const rule = ruleFor(dayOfWall(seriesStart));
      if (ruleTouched && repeat.value === 'custom' && !rule) return fail(t('Enter a repeat rule, or choose another repeat.'));
      const patch: EventPatch = {
        title: title.value.trim(), location: location.value.trim(), notes: notes.value,
        start: tm.start, dur: fmtDuration(tm.minutes, day), allDay: day, tz: day ? '' : tz,
        rrule: rule, ruleTouched,
        ...(people ? { attendees: attendees.map((a) => ({ ...a })) } : {}),
      };
      let done = false;
      ctx.store.commit((doc) => {
        let to = doc.calendars.find((c) => c.id === calId) || doc.calendars.find((c) => c.id === target.calId);
        if (!to && isNew) {
          // a file with no calendar at all: the first event brings one
          to = { id: uid('c'), name: t('Calendar'), color: DEFAULT_CALENDAR_COLOR, tz: '', events: [] };
          doc.calendars.push(to);
        }
        if (!to) return;
        if (isNew) {
          const fresh: CalEvent = { ...ev, start: patch.start };
          applyToAll(fresh, null, patch);
          while (to.events.some((x) => x.id === fresh.id)) fresh.id = uid('e');
          to.events.push(fresh);
          done = true;
          return;
        }
        const live = find(doc, target.calId, ev.id);
        if (!live) return;
        if (scope === 'one' && occ) applyToOne(live.ev, occ, patch);
        else applyToAll(live.ev, occ, patch);
        if (to !== live.cal) {
          live.cal.events.splice(live.at, 1);
          while (to.events.some((x) => x.id === live.ev.id)) live.ev.id = uid('e');
          to.events.push(live.ev);
        }
        done = true;
      }, isNew ? t('New event') : t('Edit event'));
      if (!done) ctx.toast(t('This event is no longer in the calendar.'));
      close();
    }
  });
}

/** A blank event for the editor: a fresh id and uid, in the viewer's zone. */
export function draftEvent(start: string, dur: string, allDay: boolean, tz: string): CalEvent {
  const r = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return { id: uid('e'), uid: `${r}@bento.mail`, title: '', start, tz: allDay ? '' : tz, dur, allDay, seq: 0 };
}
