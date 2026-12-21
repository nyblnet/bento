// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Working hours, in Preferences. Unlike the rest of Preferences they are NOT
// viewer state: they describe the mailbox's owner, so they are saved in the
// file (doc.workHours, model.ts) and travel with it. Each change is one
// store.commit, so ⌘Z takes it back.
//
// A small weekly grid: a checkbox per weekday, its time ranges as native time
// inputs (+ adds a range, × removes one), and the zone they are read in. All
// native controls: Tab, Space and typing operate every one of them. A change
// to a range is committed on `change`; a range whose end is not after its
// start is marked and not saved. Fields of the stored value this build does
// not know (a newer writer's) are carried over untouched.

import './findtime.css';
import { el, button } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { WEEKDAYS, type Weekday, type WorkHours } from './model.ts';
import { defaultHours } from './findtime.ts';
import { fmtDay, localeWeekStart } from './cal-ui.ts';

const CLOCK = /^\d{2}:\d{2}$/;

/** The day number of some date on weekday `i` (1970-01-04 was a Sunday). */
const sampleDay = (i: number): number => 3 + i;

export function workHoursSection(ctx: AppContext): HTMLElement {
  const box = el('section', 'wh-root');
  box.setAttribute('aria-label', t('Working hours'));

  /** the stored value the grid shows, so an undo (or any other writer) repaints it */
  let painted = '';
  /** a comparison key only: nothing here leaves the app */
  const keyOf = (h: WorkHours | undefined): string => JSON.stringify(h ?? null);
  let own = false;
  const commit = (fn: (h: WorkHours) => WorkHours | undefined, label = t('Working hours')) => {
    own = true;
    try {
      ctx.store.commit((doc) => {
        const cur = doc.workHours;
        const next = fn(cur ? { ...cur, days: { ...cur.days } } : defaultHours(''));
        if (next) doc.workHours = next; else delete doc.workHours;
      }, label);
    } finally { own = false; }
    painted = keyOf(ctx.store.doc.workHours);
  };
  const off = ctx.store.on(() => {
    if (!box.isConnected) { off(); return; }
    if (own || keyOf(ctx.store.doc.workHours) === painted) return;
    const at = document.activeElement as HTMLElement | null;
    paint(at && box.contains(at) ? at.dataset.focus : undefined);
  });

  function paint(focus?: string) {
    box.replaceChildren();
    const hours = ctx.store.doc.workHours;
    painted = keyOf(hours);
    const head = el('div', 'm-pref');
    head.append(el('span', 'm-pref-k', t('Working hours')));
    const onOff = button('cal-btn wh-onoff', () => {
      if (ctx.store.doc.workHours) commit(() => undefined, t('Turn off working hours'));
      else commit(() => defaultHours(''), t('Set working hours'));
      paint('onoff');
    });
    onOff.dataset.act = 'work-hours';
    onOff.dataset.focus = 'onoff';
    onOff.textContent = hours ? t('Turn off') : t('Set working hours');
    head.append(onOff);
    box.append(head);
    const hint = el('p', 'cal-hint wh-hint', hours
      ? t('Saved in this mailbox: they describe you and travel with the file. The week view shades the hours outside them, and Find a time keeps to them.')
      : t('Not set. Find a time assumes Monday to Friday, 9 to 5.'));
    box.append(hint);
    if (!hours) { restore(focus); return; }

    // the zone the ranges are read in
    const zoneRow = el('div', 'm-pref wh-zone');
    zoneRow.append(el('label', 'm-pref-k', t('Hours are in')));
    const pick = el('select', 'mv-input m-pref-zone');
    pick.setAttribute('aria-label', t('Working hours time zone'));
    pick.dataset.field = 'wh-zone';
    pick.dataset.focus = 'zone';
    const own = el('option', '', t('The zone you read in'));
    own.value = '';
    pick.append(own);
    let zones: string[] = [];
    try { zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []; } catch { /* old engine */ }
    if (hours.tz && !zones.includes(hours.tz)) zones.unshift(hours.tz);
    for (const z of zones) { const o = el('option', '', z.replace(/_/g, ' ')); o.value = z; pick.append(o); }
    pick.value = hours.tz;
    pick.addEventListener('change', () => commit((h) => ({ ...h, tz: pick.value })));
    zoneRow.append(pick);
    box.append(zoneRow);

    const grid = el('div', 'wh-grid');
    const first = localeWeekStart();
    for (let k = 0; k < 7; k++) {
      const i = (first + k) % 7;
      const d: Weekday = WEEKDAYS[i];
      const ranges = hours.days[d] ?? [];
      const row = el('div', 'wh-day');
      row.dataset.day = d;
      const on = el('input');
      on.type = 'checkbox';
      on.checked = ranges.length > 0;
      on.dataset.focus = `${d}-on`;
      const name = el('label', 'cal-check wh-name');
      name.append(on, fmtDay(sampleDay(i), { weekday: 'long' }));
      on.addEventListener('change', () => {
        commit((h) => ({ ...h, days: { ...h.days, [d]: on.checked ? [['09:00', '17:00']] : [] } }));
        paint(`${d}-on`);
      });
      const rs = el('div', 'wh-ranges');
      if (!ranges.length) rs.append(el('span', 'cal-hint', t('Not working')));
      ranges.forEach(([a, b], j) => {
        const r = el('span', 'wh-range');
        const mk = (v: string, label: string, f: string) => {
          const inp = el('input', 'cal-input wh-time');
          inp.type = 'time';
          inp.step = '900';
          inp.value = v === '24:00' ? '23:59' : v;
          inp.setAttribute('aria-label', label);
          inp.dataset.focus = f;
          return inp;
        };
        const dayName = fmtDay(sampleDay(i), { weekday: 'long' });
        const s = mk(a, t('{day}: from', { day: dayName }), `${d}-${j}-s`);
        const e = mk(b, t('{day}: until', { day: dayName }), `${d}-${j}-e`);
        s.dataset.field = `wh-${d}-${j}-start`;
        e.dataset.field = `wh-${d}-${j}-end`;
        const save = () => {
          const ok = CLOCK.test(s.value) && CLOCK.test(e.value) && s.value < e.value;
          s.setAttribute('aria-invalid', String(!ok));
          e.setAttribute('aria-invalid', String(!ok));
          if (!ok) return;
          // 23:59 typed back as the end of a day that ran to midnight keeps meaning midnight
          const end = e.value === '23:59' && b === '24:00' ? '24:00' : e.value;
          commit((h) => {
            const list = [...(h.days[d] ?? [])];
            list[j] = [s.value, end];
            list.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
            return { ...h, days: { ...h.days, [d]: list } };
          });
        };
        s.addEventListener('change', save);
        e.addEventListener('change', save);
        const rm = button('cal-x', () => {
          commit((h) => ({ ...h, days: { ...h.days, [d]: (h.days[d] ?? []).filter((_, x) => x !== j) } }));
          paint(`${d}-on`);
        });
        rm.dataset.focus = `${d}-${j}-x`;
        rm.textContent = '×';
        rm.title = t('Remove this range');
        rm.setAttribute('aria-label', t('{day}: remove a range', { day: dayName }));
        r.append(s, el('span', 'wh-dash', '–'), e, rm);
        rs.append(r);
      });
      const add = button('cal-x wh-add', () => {
        commit((h) => {
          const list = [...(h.days[d] ?? [])];
          const last = list.at(-1);
          const from = last && last[1] < '23:00' ? last[1] : '09:00';
          const to = `${String(Math.min(24, +from.slice(0, 2) + 1)).padStart(2, '0')}:${from.slice(3)}`;
          list.push([from, to === '24:00' || to > '24:00' ? '24:00' : to]);
          return { ...h, days: { ...h.days, [d]: list } };
        });
        const n = (ctx.store.doc.workHours?.days[d] ?? []).length;
        paint(`${d}-${n - 1}-s`);
      });
      add.dataset.focus = `${d}-add`;
      add.textContent = '+';
      add.title = t('Add a range');
      add.setAttribute('aria-label', t('{day}: add a range', { day: fmtDay(sampleDay(i), { weekday: 'long' }) }));
      row.append(name, rs, add);
      grid.append(row);
    }
    box.append(grid);
    restore(focus);
  }

  const restore = (focus?: string) => {
    if (!focus) return;
    box.querySelector<HTMLElement>(`[data-focus="${focus}"]`)?.focus();
  };

  paint();
  return box;
}
