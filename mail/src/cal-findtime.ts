// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Find a time", inside the event dialog: the next free slots for the owner
// and the event's attendees, within the owner's working hours, and a timeline
// row per person across the chosen slot's day, read in the viewer's zone and
// a second one. The arithmetic is findtime.ts; this file only draws it.
//
// What is known about other people is what the FILE knows (invitations from
// them, meetings with them), so every attendee row says "partial", or that
// nothing is known. Nothing is fetched: no free/busy server is asked.
//
// Keyboard: the slots are a listbox. ↑ ↓ (and ← →) move, Home and End jump,
// Enter or Space puts the event at that slot; ⌥F opens the panel (a command,
// so the shortcut sheet lists it). Every text here is set with textContent:
// addresses come from strangers' invitations.

import './findtime.css';
import { el, button } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { DAY_MS, HOUR_MS, dayOfInstant, dayStart } from './callayout.ts';
import { fmtDay, fmtTime, zoneCity } from './cal-ui.ts';
import { alignUp, defaultHours, findTimes, offHours, workIntervals, type Exclude, type FindResult, type Iv } from './findtime.ts';

export interface FinderHost {
  ctx: AppContext;
  /** the second zone the calendar shows beside the viewer's, if any */
  tz2(): string | null;
  /** the event's attendees' addresses, as the dialog has them now */
  attendees(): string[];
  /** the event's length in minutes */
  durMin(): number;
  allDay(): boolean;
  /** the event's current start as an instant (NaN when the fields are not a time) */
  start(): number;
  /** the event being edited, so it never blocks itself */
  exclude: Exclude;
  /** put the event at this instant (the dialog keeps its length) */
  apply(ms: number): void;
}

export interface Finder { root: HTMLElement; refresh(): void; open(): void }

/** The open dialog's finder, for the ⌥F command. */
let active: Finder | null = null;

/** The command: listed in the shortcut sheet, run by ⌥F inside the event dialog. */
export function registerFindTime(ctx: AppContext): void {
  ctx.commands.add({
    id: 'cal.find-time', group: 'calendar', view: 'calendar', shown: '⌥F',
    label: () => t('Find a time for the open event (then ↑ ↓ and ↵)'),
    enabled: () => !!active && active.root.isConnected,
    run: () => active?.open(),
  });
}

const DAYS_AHEAD = 14;
const LIMIT = 12;

export function findTimePanel(h: FinderHost, card: HTMLElement): Finder {
  const vtz = (): string => h.ctx.viewerTz();
  const root = el('div', 'ft-root');
  const toggle = button('cal-btn ft-toggle', () => { if (panel.hidden) open(); else { panel.hidden = true; paintToggle(); } });
  toggle.dataset.act = 'find-time';
  const panel = el('div', 'ft-panel');
  panel.hidden = true;
  panel.setAttribute('role', 'group');
  root.append(toggle, panel);

  const step = el('select', 'cal-input ft-step');
  for (const m of [15, 30]) { const o = el('option', '', t('every {n} min', { n: m })); o.value = String(m); step.append(o); }
  step.value = '30';
  step.dataset.field = 'ft-step';
  step.setAttribute('aria-label', t('Slots start'));
  const theirBox = el('input');
  theirBox.type = 'checkbox';
  theirBox.dataset.field = 'ft-their';
  const theirLabel = el('label', 'cal-check ft-their');
  theirLabel.append(theirBox, t('Also within their working hours (9 to 5 in their zone)'));
  const opts = el('div', 'ft-opts');
  opts.append(step, theirLabel);
  const note = el('p', 'cal-hint ft-note');
  const list = el('div', 'ft-slots');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', t('Free times'));
  const empty = el('p', 'cal-hint ft-empty');
  const timeline = el('div', 'ft-timeline');
  panel.append(opts, note, list, empty, timeline);

  let result: FindResult | null = null;
  let key = '';
  let cur = 0;
  let chosen = -1;
  /** the start a slot last put the event at: that move must not re-base the list it came from */
  let applied = NaN;
  let fromDay = NaN;

  function paintToggle() {
    toggle.textContent = panel.hidden ? t('Find a time') : t('Hide free times');
    toggle.title = t('Free times for you and the attendees, from this file (⌥F)');
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
  }

  function compute(force: boolean) {
    if (panel.hidden) return;
    const people = h.attendees();
    const s = h.start();
    // the day the search starts from follows the start fields, except after a slot set them
    if (s !== applied) fromDay = Number.isFinite(s) ? dayOfInstant(s, vtz()) : NaN;
    const k = JSON.stringify([people, h.durMin(), step.value, theirBox.checked, h.allDay(), h.ctx.store.rev, vtz(), fromDay]);
    if (!force && k === key) return;
    key = k;
    if (h.allDay()) { result = null; paint(); return; }
    const now = Date.now();
    const day = Number.isFinite(fromDay) ? dayStart(fromDay, vtz()) : now;
    result = findTimes({
      doc: h.ctx.store.doc, people, from: Math.max(now, day), days: DAYS_AHEAD,
      durMin: Math.max(5, h.durMin() || 60), stepMin: +step.value, viewerTz: vtz(), exclude: h.exclude,
      theirHours: theirBox.checked, limit: LIMIT,
    });
    cur = 0;
    chosen = -1;
    paint();
  }

  /** the zones to show a slot in besides the viewer's: each attendee's known one */
  const otherZones = (): string[] => {
    const out: string[] = [];
    for (const p of result?.people ?? []) if (p.zone && p.zone !== vtz() && !out.includes(p.zone)) out.push(p.zone);
    return out;
  };

  function paint() {
    paintToggle();
    list.replaceChildren();
    timeline.replaceChildren();
    if (h.allDay()) {
      note.textContent = t('Find a time is for events with a start and an end time.');
      empty.hidden = true; opts.hidden = true;
      return;
    }
    opts.hidden = false;
    const r = result;
    if (!r) return;
    theirLabel.hidden = !r.people.some((p) => p.zone);
    const lines = [t('From this file: your calendars in full; other people only where an event here names them.')];
    if (!r.hoursSet) lines.push(t('Working hours are not set (Preferences): Monday to Friday, 9 to 5, assumed.'));
    note.textContent = lines.join(' ');
    empty.hidden = r.slots.length > 0;
    empty.textContent = t('No free time in the next {n} days.', { n: DAYS_AHEAD });
    const zones = otherZones();
    r.slots.forEach(([s, e], i) => {
      const o = el('button', 'ft-slot');
      o.type = 'button';
      o.setAttribute('role', 'option');
      o.dataset.start = String(s);
      o.tabIndex = i === cur ? 0 : -1;
      o.setAttribute('aria-selected', String(i === chosen));
      const day = dayOfInstant(s, vtz());
      o.append(el('span', 'ft-slot-day', fmtDay(day, { weekday: 'short', day: 'numeric', month: 'short' })),
        el('span', 'ft-slot-time', `${fmtTime(s, vtz())} – ${fmtTime(e, vtz())}`));
      for (const z of zones) {
        const other = dayOfInstant(s, z) !== day ? ` (${fmtDay(dayOfInstant(s, z), { weekday: 'short' })})` : '';
        o.append(el('span', 'ft-slot-zone', `${fmtTime(s, z)} ${zoneCity(z)}${other}`));
      }
      o.addEventListener('click', () => use(i));
      o.addEventListener('focus', () => { if (cur !== i) { cur = i; roving(); paintTimeline(); } });
      list.append(o);
    });
    paintTimeline();
  }

  const slots = (): HTMLButtonElement[] => [...list.querySelectorAll<HTMLButtonElement>('.ft-slot')];
  function roving() { slots().forEach((b, i) => { b.tabIndex = i === cur ? 0 : -1; }); }

  function use(i: number) {
    const r = result;
    if (!r || !r.slots[i]) return;
    cur = i;
    chosen = i;
    applied = r.slots[i][0];
    h.apply(r.slots[i][0]);
    slots().forEach((b, j) => b.setAttribute('aria-selected', String(j === i)));
    roving();
    slots()[i]?.focus();
    paintTimeline();
  }

  list.addEventListener('keydown', (e) => {
    const n = result?.slots.length ?? 0;
    if (!n) return;
    let next = cur;
    switch (e.key) {
      case 'ArrowDown': case 'ArrowRight': next = Math.min(n - 1, cur + 1); break;
      case 'ArrowUp': case 'ArrowLeft': next = Math.max(0, cur - 1); break;
      case 'Home': next = 0; break;
      case 'End': next = n - 1; break;
      case 'Enter': case ' ': e.preventDefault(); e.stopPropagation(); use(cur); return;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    cur = next;
    roving();
    slots()[cur]?.focus();
    paintTimeline();
  });

  /** A row per person across the focused slot's day, in the viewer's zone. */
  function paintTimeline() {
    timeline.replaceChildren();
    const r = result;
    if (!r) return;
    const z = vtz();
    const focus = r.slots[cur];
    const day = focus ? dayOfInstant(focus[0], z) : (Number.isFinite(h.start()) ? dayOfInstant(h.start(), z) : dayOfInstant(Date.now(), z));
    const day0 = dayStart(day, z), day1 = dayStart(day + 1, z);
    const hours = h.ctx.store.doc.workHours ?? defaultHours('');
    // the window drawn: the working day and the slot, an hour either side, on whole hours (the whole day when there is neither)
    const work = workIntervals(hours, day0, day1, z);
    let lo = Math.min(work[0]?.[0] ?? Infinity, focus && focus[0] < day1 ? focus[0] : Infinity);
    let hi = Math.max(work.at(-1)?.[1] ?? -Infinity, focus && focus[0] < day1 ? Math.min(day1, focus[1]) : -Infinity);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = day0 + HOUR_MS; hi = day1 - HOUR_MS; }
    const d0 = Math.max(day0, alignUp(lo - 2 * HOUR_MS + 1, 60, z));
    const d1 = Math.min(day1, alignUp(hi + HOUR_MS, 60, z));
    const span = d1 - d0 || DAY_MS;
    const every = span >= 10 * HOUR_MS ? 3 : span >= 5 * HOUR_MS ? 2 : 1;
    const pct = (ms: number) => `${(Math.min(d1, Math.max(d0, ms)) - d0) / span * 100}%`;
    const width = (a: number, b: number) => `${(Math.min(d1, b) - Math.max(d0, a)) / span * 100}%`;
    const second = h.tz2() || otherZones()[0] || '';

    timeline.append(el('div', 'ft-tl-day', fmtDay(day, { weekday: 'long', day: 'numeric', month: 'long' })));
    const scale = el('div', 'ft-row ft-scale');
    const scaleName = el('div', 'ft-name');
    scaleName.append(el('span', '', zoneCity(z)));
    if (second && second !== z) scaleName.append(el('span', 'ft-second', zoneCity(second)));
    const ticks = el('div', 'ft-track ft-ticks');
    for (let at = alignUp(d0, every * 60, z), n = 0; at < d1 && n < 30; at = alignUp(at + every * HOUR_MS, every * 60, z), n++) {
      if (d1 - at < HOUR_MS / 2) break;
      const tick = el('div', 'ft-tick');
      tick.style.left = pct(at);
      tick.append(el('span', '', fmtTime(at, z)));
      if (second && second !== z) tick.append(el('span', 'ft-second', fmtTime(at, second)));
      ticks.append(tick);
    }
    scale.append(scaleName, ticks);
    timeline.append(scale);

    const row = (name: string, sub: string, busy: Iv[], off: Iv[], kind: string) => {
      const rEl = el('div', `ft-row ft-person ${kind}`.trim());
      const n = el('div', 'ft-name');
      n.append(el('span', 'ft-who', name));
      if (sub) n.append(el('span', 'ft-sub', sub));
      n.title = sub ? `${name}\n${sub}` : name;
      const track = el('div', 'ft-track');
      for (const [a, b] of off) {
        if (b <= d0 || a >= d1) continue;
        const o = el('div', 'ft-off');
        o.style.left = pct(a); o.style.width = width(a, b);
        track.append(o);
      }
      for (const [a, b] of busy) {
        if (b <= d0 || a >= d1) continue;
        const o = el('div', 'ft-busy');
        o.style.left = pct(a); o.style.width = width(a, b);
        o.title = `${t('Busy')} ${fmtTime(a, z)} – ${fmtTime(b, z)}`;
        track.append(o);
      }
      if (focus) {
        const s = el('div', 'ft-pick');
        s.style.left = pct(focus[0]); s.style.width = width(focus[0], focus[1]);
        track.append(s);
      }
      rEl.append(n, track);
      timeline.append(rEl);
    };
    row(t('You'), '', r.owner, offHours(hours, d0, d1, z), 'ft-me');
    for (const p of r.people) {
      const what = !p.known ? t('nothing known') : p.known === 1 ? t('partial: 1 event in this file') : t('partial: {n} events in this file', { n: p.known });
      const sub = p.zone ? `${zoneCity(p.zone)} · ${what}` : what;
      const off = p.zone && theirBox.checked ? offHours(defaultHours(p.zone), d0, d1, p.zone) : [];
      row(p.addr, sub, p.busy, off, p.known ? '' : 'ft-unknown');
    }
  }

  step.addEventListener('change', () => compute(false));
  theirBox.addEventListener('change', () => compute(false));

  function open() {
    if (panel.hidden) { panel.hidden = false; compute(true); }
    paintToggle();
    (slots()[cur] ?? step).focus();
  }

  card.addEventListener('keydown', (e) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === 'KeyF') {
      e.preventDefault();
      e.stopPropagation();
      h.ctx.commands.run('cal.find-time');
    }
  });

  paintToggle();
  const finder: Finder = { root, refresh: () => compute(false), open };
  active = finder;
  return finder;
}

