// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Calendar layout: the arithmetic behind the month grid, the week grid and
// the overlap columns. Pure (no DOM), so the rig runs it under node.
//
// THE RULE. Nothing here reads the machine's zone. A day is a civil date (a
// day number, days since 1970-01-01), and the only way from a day to an
// instant or back is through ical.ts with an explicit zone. `Date` local
// methods are never used.

import { zonedToInstant, instantToWall } from './ical.ts';

export const MIN_MS = 60000;
export const HOUR_MS = 3600000;
export const DAY_MS = 86400000;

const mod = (a: number, b: number): number => ((a % b) + b) % b;
const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

// ───────────────────────────────────────────────────────────── civil dates

/** Day number (days since 1970-01-01) of a proleptic Gregorian date. */
export function dayFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDay(n: number): [number, number, number] {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}

/** Weekday of a day number, 0 = Sunday. */
export const dowOf = (n: number): number => mod(n + 4, 7);

export function daysInMonth(y: number, m: number): number {
  return dayFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - dayFromCivil(y, m, 1);
}

/** 'YYYY-MM-DD' of a day number. */
export function ymd(n: number): string {
  const [y, m, d] = civilFromDay(n);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

const WALL = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/;

/** Day number of a wall string ('YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM'); NaN when it is neither. */
export function dayOfWall(wall: string): number {
  const m = WALL.exec(wall);
  return m ? dayFromCivil(+m[1], +m[2], +m[3]) : NaN;
}

/** Minutes since 1970-01-01T00:00 ON THE WALL CLOCK; a date reads as its midnight. */
export function wallMinutes(wall: string): number {
  const m = WALL.exec(wall);
  if (!m) return NaN;
  return dayFromCivil(+m[1], +m[2], +m[3]) * 1440 + (m[4] === undefined ? 0 : +m[4] * 60 + +m[5]);
}

export function wallFromMinutes(min: number, dateOnly = false): string {
  const day = Math.floor(min / 1440);
  if (dateOnly) return ymd(day);
  const r = min - day * 1440;
  return `${ymd(day)}T${pad(Math.floor(r / 60))}:${pad(r % 60)}`;
}

/** The same day of the month `n` months on, clamped to that month's length. */
export function addMonths(day: number, n: number): number {
  const [y, m, d] = civilFromDay(day);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12), nm = mod(idx, 12) + 1;
  return dayFromCivil(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

// ─────────────────────────────────────────────────────────── days and zones

/** The civil day an instant falls on, read in `tz`. */
export function dayOfInstant(ms: number, tz: string): number {
  return dayOfWall(instantToWall(ms, tz));
}

/** The first instant of a civil day in `tz` (a midnight the clocks skip resolves to the first real instant after it). */
export function dayStart(day: number, tz: string): number {
  return zonedToInstant(`${ymd(day)}T00:00`, tz, tz);
}

// ─────────────────────────────────────────────────────────────── month grid

export interface MonthGrid { start: number; days: number[] }

/** Six weeks covering the month, starting on `weekStart` (0 = Sunday). */
export function monthGrid(year: number, month: number, weekStart: number): MonthGrid {
  const first = dayFromCivil(year, month, 1);
  const start = first - mod(dowOf(first) - weekStart, 7);
  return { start, days: Array.from({ length: 42 }, (_, i) => start + i) };
}

/** The first day of the week `day` is in. */
export const weekStartOf = (day: number, weekStart: number): number => day - mod(dowOf(day) - weekStart, 7);

// ─────────────────────────────────────────────────── bars and chips in a row

/** One thing to place in a row of days. `bar` items (all-day, multi-day) go first. */
export interface RowItem { id: number; startDay: number; endDay: number; bar: boolean; order: number }
export interface Placed {
  id: number;
  /** first and last column, inside the row */
  col0: number; col1: number;
  lane: number;
  /** the item began before this row / goes on after it */
  contL: boolean; contR: boolean;
  /** pushed out by the lane cap; counted in `more` for each day it covers */
  hidden: boolean;
}
export interface RowLayout { placed: Placed[]; more: number[]; lanes: number }

/**
 * Lay the items that touch `[rowStart, rowStart + nDays)` into lanes. An item
 * that spans rows gets one segment per row (call this once per row); inside a
 * row it keeps one lane across all its days. At most `cap` lanes are shown:
 * when a day needs more, its last visible lane is given up for the "+N more"
 * line, and whatever sat there is counted in N.
 */
export function placeWeekRow(items: RowItem[], rowStart: number, nDays: number, cap: number): RowLayout {
  const rowEnd = rowStart + nDays - 1;
  const mine = items.filter((it) => it.endDay >= rowStart && it.startDay <= rowEnd && it.endDay >= it.startDay);
  const c0 = (it: RowItem) => Math.max(it.startDay, rowStart) - rowStart;
  const c1 = (it: RowItem) => Math.min(it.endDay, rowEnd) - rowStart;
  mine.sort((a, b) =>
    (a.bar === b.bar ? 0 : a.bar ? -1 : 1)
    || c0(a) - c0(b)
    || (c1(b) - c0(b)) - (c1(a) - c0(a))
    || a.order - b.order
    || a.id - b.id);
  const lanes: number[] = [];               // one bitmask of taken days per lane
  const placed: Placed[] = [];
  for (const it of mine) {
    const a = c0(it), b = c1(it);
    let mask = 0;
    for (let c = a; c <= b; c++) mask |= 1 << c;
    let lane = 0;
    while (lane < lanes.length && (lanes[lane] & mask) !== 0) lane++;
    lanes[lane] = (lanes[lane] || 0) | mask;
    placed.push({ id: it.id, col0: a, col1: b, lane, contL: it.startDay < rowStart, contR: it.endDay > rowEnd, hidden: false });
  }
  const more = new Array<number>(nDays).fill(0);
  const limit = Math.max(1, cap);
  if (lanes.length > limit) {
    const over = new Array<boolean>(nDays).fill(false);
    for (const p of placed) if (p.lane >= limit) for (let c = p.col0; c <= p.col1; c++) over[c] = true;
    for (const p of placed) {
      if (p.lane >= limit) p.hidden = true;
      else if (p.lane === limit - 1) for (let c = p.col0; c <= p.col1; c++) if (over[c]) { p.hidden = true; break; }
      if (p.hidden) for (let c = p.col0; c <= p.col1; c++) more[c]++;
    }
  }
  return { placed, more, lanes: lanes.length };
}

// ────────────────────────────────────────────────────────── overlap columns

export interface Span { start: number; end: number }
export interface ColumnSlot {
  col: number;
  /** how many columns the group of events this one overlaps with needs */
  cols: number;
  /** columns this one may widen across (free to its right) */
  span: number;
}

/**
 * Side-by-side columns for events that overlap in time. Events that touch
 * (one ends when the next starts) do not overlap. `minLen` is the shortest
 * an event is treated as, so a zero-length event still takes a slot.
 */
export function layoutColumns(spans: Span[], minLen = 0): ColumnSlot[] {
  const floorLen = Math.max(1, minLen);
  const endOf = (s: Span) => Math.max(s.end, s.start + floorLen);
  const order = spans.map((_, i) => i).sort((a, b) => spans[a].start - spans[b].start || endOf(spans[b]) - endOf(spans[a]) || a - b);
  const out: ColumnSlot[] = spans.map(() => ({ col: 0, cols: 1, span: 1 }));
  let group: number[] = [];
  let colEnds: number[] = [];
  let groupEnd = -Infinity;
  const close = () => {
    const cols = colEnds.length;
    for (const i of group) {
      out[i].cols = cols;
      let span = 1;
      for (let c = out[i].col + 1; c < cols; c++) {
        let free = true;
        for (const j of group) {
          if (out[j].col === c && spans[j].start < endOf(spans[i]) && endOf(spans[j]) > spans[i].start) { free = false; break; }
        }
        if (!free) break;
        span++;
      }
      out[i].span = span;
    }
    group = []; colEnds = []; groupEnd = -Infinity;
  };
  for (const i of order) {
    const s = spans[i];
    if (group.length && s.start >= groupEnd) close();
    let col = 0;
    while (col < colEnds.length && colEnds[col] > s.start) col++;
    colEnds[col] = endOf(s);
    out[i].col = col;
    group.push(i);
    groupEnd = Math.max(groupEnd, endOf(s));
  }
  if (group.length) close();
  return out;
}

// ─────────────────────────────────────────────────── the hours of one day
//
// A day in a zone that changes its clocks has 23 or 25 hours. The week grid
// positions by INSTANT and labels by WALL time: each day is cut into hour
// slots from its first instant, and each slot is named by the wall hour it
// starts in ('02', and '02' again for the hour the clocks repeat). The grid's
// rows are the union of the visible days' slot names, in clock order, so
// 10:00 sits on the same row in every column: a day that skips 02:00 has a
// hole on that row, and a week containing a repeated hour gains a row that
// only the day that has it fills.

export interface Slot {
  /** `HH#n`: the wall hour, and which time round (0, or 1 for a repeated hour) */
  key: string;
  hour: number;
  instant: number;
}
export interface DaySlots { day: number; start: number; end: number; slots: Slot[] }

export function daySlots(day: number, tz: string): DaySlots {
  const start = dayStart(day, tz);
  const end = dayStart(day + 1, tz);
  const slots: Slot[] = [];
  const seen = new Map<number, number>();
  for (let t = start, i = 0; t < end && i < 30; t += HOUR_MS, i++) {
    const wall = instantToWall(t, tz);
    const hour = +wall.slice(11, 13) || 0;
    const n = seen.get(hour) || 0;
    seen.set(hour, n + 1);
    slots.push({ key: `${pad(hour)}#${n}`, hour, instant: t });
  }
  return { day, start, end, slots };
}

/** The rows of a grid showing these days: every slot name any of them has, in clock order. */
export function weekAxis(days: DaySlots[]): string[] {
  const keys = new Set<string>();
  for (const d of days) for (const s of d.slots) keys.add(s.key);
  return [...keys].sort();
}

export const axisIndex = (axis: string[]): Map<string, number> => new Map(axis.map((k, i) => [k, i]));

/** The (fractional) row an instant is drawn at in this day's column; clamped to the day. */
export function rowOfInstant(ds: DaySlots, index: Map<string, number>, ms: number): number {
  if (!ds.slots.length) return 0;
  const t = Math.min(ds.end, Math.max(ds.start, ms));
  const i = Math.min(ds.slots.length - 1, Math.floor((t - ds.start) / HOUR_MS));
  const slot = ds.slots[i];
  const frac = Math.min(1, (t - slot.instant) / HOUR_MS);
  return (index.get(slot.key) ?? i) + frac;
}

/** The instant a (fractional) row stands for in this day's column. A row this day does not have gives the next instant it does. */
export function instantOfRow(ds: DaySlots, axis: string[], row: number): number {
  if (!ds.slots.length) return ds.start;
  const r = Math.min(axis.length, Math.max(0, row));
  if (r >= axis.length) return ds.end;
  const ai = Math.floor(r);
  const slot = ds.slots.find((s) => s.key === axis[ai]);
  if (slot) return Math.min(ds.end, slot.instant + (r - ai) * HOUR_MS);
  const next = ds.slots.find((s) => s.key > axis[ai]);
  return next ? next.instant : ds.end;
}
