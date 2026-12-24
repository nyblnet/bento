// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The calendar's day cursor: the pure part (calview.ts draws and focuses).
//
// THE GRID. Month is role=grid: a row of column headers, six rows of seven
// gridcells, each named "Monday 22 December, 3 events". The week view's day
// headings are the same kind of grid, one row. One cell is in the Tab order
// (roving tabindex): the cursor day.
//
// THE KEYS. Arrows move the cursor a day (left, right) or a week (up, down in
// month); in the week view up and down walk the cursor day's events. Home and
// End go to the start and end of the week, PageUp and PageDown move a whole
// month or week and keep the cursor on the same date where there is one.
// Enter on a day with events lists them; on an empty day it adds one. The
// cursor never leaves what is drawn: a step off the grid moves the period.
//
// The event chips in the month grid are drawn over the cells for the mouse
// and hidden from assistive technology: the cell's name counts them, and
// Enter lists them as real buttons.

import { t } from './i18n.ts';
import { addMonths, civilFromDay } from './callayout.ts';

export type CalMode = 'month' | 'week' | 'agenda';

/** "Monday 22 December, 3 events". `dayText` is the formatted date. */
export function dayLabel(dayText: string, events: number, today: boolean): string {
  const n = events === 0 ? t('no events') : events === 1 ? t('1 event') : t('{n} events', { n: events });
  return today ? t('{day}, today, {events}', { day: dayText, events: n }) : t('{day}, {events}', { day: dayText, events: n });
}

/** How many occurrences touch each day of [first, first + n). */
export function countByDay(items: readonly { startDay: number; endDay: number }[], first: number, n: number): number[] {
  const out = new Array<number>(n).fill(0);
  for (const it of items) {
    const a = Math.max(it.startDay, first), b = Math.min(it.endDay, first + n - 1);
    for (let d = a; d <= b; d++) out[d - first]++;
  }
  return out;
}

/**
 * Where a key moves the day cursor, or null when the key is not a cursor key
 * in this mode. `weekFirst` is the first day of the cursor's week (month) or
 * of the drawn span (week); `span` the days the week view draws.
 */
export function cursorStep(key: string, mode: CalMode, day: number, weekFirst: number, span: number): number | null {
  if (mode === 'agenda') return null;
  switch (key) {
    case 'ArrowLeft': return day - 1;
    case 'ArrowRight': return day + 1;
    case 'ArrowUp': return mode === 'month' ? day - 7 : null;
    case 'ArrowDown': return mode === 'month' ? day + 7 : null;
    case 'Home': return weekFirst;
    case 'End': return weekFirst + (mode === 'month' ? 6 : span - 1);
    case 'PageUp': return mode === 'month' ? addMonths(day, -1) : day - span;
    case 'PageDown': return mode === 'month' ? addMonths(day, 1) : day + span;
    default: return null;
  }
}

/** Is `day` drawn by the period around `anchor`? */
export function dayInView(day: number, mode: CalMode, anchor: number, weekFirst: number, span: number): boolean {
  if (mode === 'month') {
    const [y, m] = civilFromDay(day), [ay, am] = civilFromDay(anchor);
    return y === ay && m === am;
  }
  if (mode === 'week') return day >= weekFirst && day < weekFirst + span;
  return true;
}
