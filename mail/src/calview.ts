// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The calendar view: month, week, 3 days, day and agenda over the document's
// calendars, and a search across them (calsearch.ts). Day and 3 days are the
// week grid with fewer columns, not a second grid. Which one is open is viewer
// state; with none chosen, a phone-width view opens on the day.
//
// THE RULE THE VIEW IS BUILT ON. An event is WALL TIME plus an IANA zone, and
// the zone the viewer reads in is viewer state (ctx.viewerTz(), never in the
// file). Every instant drawn here comes from the engine (ical.ts expand,
// zonedToInstant, instantToWall) with the viewer's zone passed explicitly;
// the machine's own zone is never consulted, so the same file reads the same
// on any device set to "show as Tokyo".
//
// HOSTILE INPUT. A calendar may come from a stranger's invitation. Titles,
// places and notes are only ever text (no markup API is used in this view),
// and no amount of events may hang it: only the visible window is expanded,
// under a per-event limit, a total cap and a time budget, and a day lays out
// a bounded number of events however many it holds.
//
// No network request is made from this view.

import './calview.css';
import { el, button } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext, View } from './ctx.ts';
import { withKey, type Command } from './commands.ts';
import type { Calendar, MailDoc } from './model.ts';
import { DEFAULT_CALENDAR_COLOR, uid } from './model.ts';
import { outgoing, HeldTokenError } from './outgoing.ts';
import { expand, instantToWall, parseIcs, serializeIcs, zonedToInstant, type CalEvent, type Occurrence } from './ical.ts';
import {
  DAY_MS, HOUR_MS, addMonths, axisIndex, civilFromDay, dayFromCivil, dayOfInstant, dayOfWall, daySlots, dayStart,
  instantOfRow, layoutColumns, monthGrid, placeWeekRow, rowOfInstant, wallMinutes, weekAxis, weekStartOf, ymd,
  type DaySlots, type RowItem,
} from './callayout.ts';
import { fmtDuration } from './cal-edit.ts';
import {
  ask, closeTop, deviceZone, dialog, download, fmtDay, fmtHour, fmtOffset, fmtTime, localeWeekStart, overlayOpen,
  popover, select, validZone, whenTimes, zoneCity, zoneList,
} from './cal-ui.ts';
import { commitTimeChange, deleteEvent, draftEvent, openEditor, type EditorDeps } from './cal-editor.ts';
import { openQuickAdd } from './cal-quickadd.ts';
import { countByDay, cursorStep, dayInView, dayLabel, type CalMode } from './cal-a11y.ts';
import { registerFindTime } from './cal-findtime.ts';
import { offHours } from './findtime.ts';
import { firstUpcoming, searchEvents, type EventHit } from './calsearch.ts';
import { wireCalendarMenus } from './calctx.ts';

type Mode = 'month' | 'week' | '3day' | 'day' | 'agenda';
const MODES: readonly Mode[] = ['day', '3day', 'week', 'month', 'agenda'];
/** the modes drawn as the hour grid */
const isGrid = (m: Mode): boolean => m === 'week' || m === '3day' || m === 'day';

/** One occurrence to draw. */
interface Item {
  ev: CalEvent; cal: Calendar; occ: Occurrence;
  /** the civil days it covers, read in the viewer's zone */
  startDay: number; endDay: number;
  /** drawn as a bar across days (all-day, or longer than its day) */
  bar: boolean;
  color: string;
  title: string;
}

const HOUR_PX = 48;
const NARROW = 800;
/** below this width, with no mode chosen, the calendar opens on one day */
const PHONE = 600;
/** the most occurrences one render draws from; past it the view says so */
const MAX_ITEMS = 6000;
/** the most time one gathering may take before it stops and says so */
const BUDGET_MS = 400;
/** the most timed events one day column lays out */
const MAX_BLOCKS = 48;
const HEX = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const PALETTE = ['#3B82F6', '#0EA5A4', '#22A06B', '#D97706', '#E5484D', '#D6409F', '#8B5CF6', '#64748B', '#A16207', '#0891B2'];

const mem = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

export function mountCalendarView(root: HTMLElement, ctx: AppContext): View {
  const { store } = ctx;
  root.classList.add('cal-root');

  // ─────────────────────────────────────────────────────────── viewer state
  const prefsKey = (): string => `bento-mail-cal-${store.doc.docId}`;
  /** the mode the viewer picked; null: none yet, and the width decides */
  let chosen: Mode | null = null;
  let mode: Mode = 'month';
  let hidden = new Set<string>();
  let tz2: string | null = null;
  const defaultMode = (): Mode => {
    const w = root.clientWidth || window.innerWidth || 0;
    return w > 0 && w < PHONE ? 'day' : 'month';
  };
  const loadPrefs = () => {
    chosen = null; hidden = new Set(); tz2 = null;
    try {
      const p = JSON.parse(mem.get(prefsKey()) || '{}') as Record<string, unknown>;
      if (MODES.includes(p.mode as Mode)) chosen = p.mode as Mode;
      if (Array.isArray(p.hidden)) hidden = new Set(p.hidden.filter((x): x is string => typeof x === 'string').slice(0, 500));
      if (typeof p.tz2 === 'string' && validZone(p.tz2)) tz2 = p.tz2;
    } catch { /* unreadable preferences are no preferences */ }
    mode = chosen ?? defaultMode();
  };
  // the mode is written only once chosen, so an unchosen one keeps following the width
  const savePrefs = () => mem.set(prefsKey(), JSON.stringify({ ...(chosen ? { mode: chosen } : {}), hidden: [...hidden], tz2 }));
  let prefsFor = store.doc.docId;
  loadPrefs();

  const tz = (): string => ctx.viewerTz();
  const today = (): number => dayOfInstant(Date.now(), tz());
  let anchor = today();
  /** the keyboard's day cursor (cal-a11y.ts): always a day that is drawn */
  let focusDay = anchor;
  let miniMonth = anchor;
  let agendaDays = 90;
  let narrow = false;
  let sideOpen = false;
  let weekScroll = -1;
  let truncated = false;
  let importNotes: string[] = [];
  let dragging = false;

  const deps: EditorDeps = { host: root, ctx, tz2: () => tz2 };

  // ─────────────────────────────────────────────────────────────── skeleton
  const bar = el('div', 'cal-bar');
  const body = el('div', 'cal-body');
  const side = el('aside', 'cal-side');
  const main = el('div', 'cal-main');
  const notesBox = el('div', 'cal-notes');
  const stage = el('div', 'cal-stage');
  const scrim = el('div', 'cal-scrim');
  scrim.addEventListener('click', () => { sideOpen = false; paintChrome(); });
  main.append(notesBox, stage);
  body.append(side, scrim, main);
  // a day or an event focused any way (a click, Tab) is where the day cursor is:
  // the next arrow steps from it, and Enter opens it (cal-a11y.ts)
  stage.addEventListener('focusin', (e) => {
    const n = e.target as HTMLElement;
    const day = n.closest<HTMLElement>('[role="gridcell"][data-day]')?.dataset.day
      ?? (n.classList.contains('cal-block') ? n.closest<HTMLElement>('.cal-daycol[data-day]')?.dataset.day : undefined);
    if (!day) return;
    focusDay = dayOfWall(day);
    for (const c of Array.from(stage.querySelectorAll<HTMLElement>('[role="gridcell"]'))) c.tabIndex = c.dataset.day === day ? 0 : -1;
  });
  const fileIn = el('input');
  fileIn.type = 'file';
  fileIn.multiple = true;
  fileIn.accept = '.ics,.ical,.ifb,text/calendar';
  fileIn.hidden = true;
  fileIn.dataset.act = 'import-file';
  fileIn.addEventListener('change', () => {
    const files = [...(fileIn.files || [])];
    fileIn.value = '';
    void importFiles(files);
  });
  root.append(bar, body, fileIn);

  // ───────────────────────────────────────────────────────────── the toolbar
  const tool = (cls: string, label: string, tip: string, act: string, fn: () => void): HTMLButtonElement => {
    const b = button(`cal-btn ${cls}`.trim(), fn);
    b.textContent = label;
    if (tip) b.title = tip;
    b.dataset.act = act;
    return b;
  };
  const sideBtn = tool('cal-narrow-only cal-icon', '☰', '', 'side', () => { sideOpen = !sideOpen; paintChrome(); });
  const todayBtn = tool('cal-outline', '', '', 'today', () => go(today()));
  const prevBtn = tool('cal-icon', '‹', '', 'prev', () => step(-1));
  const nextBtn = tool('cal-icon', '›', '', 'next', () => step(1));
  const titleEl = el('h2', 'cal-period');
  const seg = el('div', 'm-seg cal-modes');
  seg.setAttribute('role', 'group');
  const modeBtns = {} as Record<Mode, HTMLButtonElement>;
  for (const m of MODES) {
    const b = button('m-segbtn', () => setMode(m));
    b.dataset.mode = m;
    modeBtns[m] = b;
    seg.append(b);
  }
  const zoneBtn = tool('cal-outline cal-zonectl', '', '', 'zone', () => openZoneMenu());
  const newBtn = tool('m-primary', '', '', 'new', () => newEvent());
  const quickBtn = tool('cal-wide-only cal-outline', '', '', 'quick', () => quickAdd());
  const importBtn = tool('cal-wide-only', '', '', 'import', () => fileIn.click());
  const exportBtn = tool('cal-wide-only', '', '', 'export', () => openExportMenu(exportBtn));
  const moreBtn = tool('cal-narrow-only cal-icon', '⋯', '', 'more', () => {
    popover(root, moreBtn, 'cal-menu', (box, close) => {
      const item = (label: string, fn: () => void) => { const b = button('cal-menuitem', () => { close(); fn(); }); b.textContent = label; box.append(b); };
      item(t('Import .ics'), () => fileIn.click());
      item(t('Export .ics'), () => openExportMenu(moreBtn));
      item(t('Quick add event'), () => quickAdd());
    });
  });
  const notice = el('span', 'cal-notice');
  const searchIn = el('input', 'cal-search');
  searchIn.type = 'search';
  searchIn.dataset.field = 'cal-search';
  searchIn.autocomplete = 'off';
  searchIn.spellcheck = false;
  bar.append(sideBtn, todayBtn, prevBtn, nextBtn, titleEl, notice, el('span', 'cal-grow'), searchIn, seg, zoneBtn, importBtn, exportBtn, moreBtn, quickBtn, newBtn);

  /** Labels, tooltips and pressed states: everything in the bar that is text, repainted (not rebuilt) so focus stays put. */
  function paintChrome() {
    const z = tz();
    sideBtn.title = t('Calendars');
    sideBtn.setAttribute('aria-label', t('Calendars'));
    todayBtn.textContent = t('Today');
    todayBtn.title = fmtDay(today(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    prevBtn.title = t('Previous'); prevBtn.setAttribute('aria-label', t('Previous'));
    nextBtn.title = t('Next'); nextBtn.setAttribute('aria-label', t('Next'));
    const names: Record<Mode, string> = { day: t('Day'), '3day': t('3 days'), week: t('Week'), month: t('Month'), agenda: t('Agenda') };
    const short: Record<Mode, string> = { day: t('Day'), '3day': t('3d'), week: t('Wk'), month: t('Mo'), agenda: t('List') };
    for (const m of MODES) {
      modeBtns[m].textContent = narrow ? short[m] : names[m];
      modeBtns[m].title = withKey(names[m], ctx.commands.keyText(`cal.${m}`));
      modeBtns[m].setAttribute('aria-label', names[m]);
      modeBtns[m].setAttribute('aria-pressed', String(m === mode && !searching()));
    }
    searchIn.placeholder = t('Search events');
    searchIn.title = withKey(t('Search events'), ctx.commands.keyText('cal.search'));
    searchIn.setAttribute('aria-label', t('Search events'));
    zoneBtn.textContent = tz2 ? `${zoneCity(z)} + ${zoneCity(tz2)}` : zoneCity(z);
    zoneBtn.title = t('Times are shown in {zone} ({offset})', { zone: z.replace(/_/g, ' '), offset: fmtOffset(z, Date.now()) });
    newBtn.textContent = narrow ? '＋' : t('New event');
    newBtn.title = t('New event (N)');
    newBtn.setAttribute('aria-label', t('New event'));
    quickBtn.textContent = t('Quick add');
    quickBtn.title = t('Quick add event (n)');
    importBtn.textContent = t('Import .ics');
    importBtn.title = t('Add events from .ics files (or drop them on the calendar)');
    exportBtn.textContent = t('Export .ics');
    moreBtn.title = t('More'); moreBtn.setAttribute('aria-label', t('More'));
    titleEl.textContent = periodTitle();
    notice.textContent = truncated ? t('Too many events: not all are shown') : '';
    notice.hidden = !truncated;
    root.classList.toggle('cal-narrow', narrow);
    root.classList.toggle('cal-side-open', narrow && sideOpen);
  }

  const weekStart = (): number => localeWeekStart();
  /** How many day columns the hour grid shows: day and 3 days say; the week, at this width. */
  const weekSpan = (): number => (mode === 'day' ? 1 : mode === '3day' ? 3 : !narrow ? 7 : root.clientWidth >= 520 ? 3 : 1);
  /** The first day the hour grid shows: a whole week starts on the locale's first day, the rest on the anchor. */
  const weekFirst = (): number => (mode === 'week' && weekSpan() === 7 ? weekStartOf(anchor, weekStart()) : anchor);

  function periodTitle(): string {
    const range = (a: number, b: number): string => {
      const [ya, ma] = civilFromDay(a), [yb, mb] = civilFromDay(b);
      const first = fmtDay(a, ya !== yb ? { day: 'numeric', month: 'short', year: 'numeric' } : ma !== mb ? { day: 'numeric', month: 'short' } : { day: 'numeric' });
      return a === b ? fmtDay(a, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
        : `${first} – ${fmtDay(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    };
    if (mode === 'month') return fmtDay(anchor, { month: 'long', year: 'numeric' });
    if (isGrid(mode)) return range(weekFirst(), weekFirst() + weekSpan() - 1);
    return range(anchor, anchor + agendaDays - 1);
  }

  function go(day: number) { closeSearch(); anchor = day; focusDay = day; miniMonth = day; agendaDays = 90; render(); }
  function step(dir: number) {
    if (mode === 'month') {
      const [y, m] = civilFromDay(addMonths(anchor, dir));
      go(dayFromCivil(y, m, 1));
    } else if (isGrid(mode)) go(anchor + dir * weekSpan());
    else go(anchor + dir * 30);
  }
  function setMode(m: Mode) {
    // between the grid modes the hours stay where they were scrolled to
    if (mode !== m && isGrid(m) && !isGrid(mode)) weekScroll = -1;
    // the new view opens on the day the cursor is on
    if (mode !== 'agenda' && inView(focusDay)) { anchor = focusDay; miniMonth = focusDay; }
    mode = m;
    chosen = m;
    savePrefs();
    closeSearch();
    render();
  }

  // ─────────────────────────────────────────────────────── gathering events
  let cacheKey = '';
  let cacheItems: Item[] = [];

  /** Every visible occurrence in [from, to), in the viewer's zone. Bounded: see MAX_ITEMS and BUDGET_MS. */
  function collect(from: number, to: number, perEvent: number): Item[] {
    const vtz = tz();
    const key = `${store.rev}|${from}|${to}|${vtz}|${perEvent}|${[...hidden].join(',')}`;
    if (key === cacheKey) return cacheItems;
    const out: Item[] = [];
    const t0 = performance.now();
    truncated = false;
    let seen = 0;
    outer:
    for (const cal of store.doc.calendars) {
      if (hidden.has(cal.id)) continue;
      const color = HEX.test(cal.color) ? cal.color : DEFAULT_CALENDAR_COLOR;
      for (const ev of cal.events) {
        if ((++seen & 255) === 0 && performance.now() - t0 > BUDGET_MS) { truncated = true; break outer; }
        for (const occ of expand(ev, from, to, vtz, perEvent)) {
          if (out.length >= MAX_ITEMS) { truncated = true; break outer; }
          let startDay: number, endDay: number;
          if (occ.allDay) {
            startDay = dayOfWall(occ.wallStart);
            endDay = Math.max(startDay, dayOfWall(occ.wallEnd) - 1);
          } else {
            startDay = dayOfInstant(occ.start, vtz);
            endDay = occ.end > occ.start ? dayOfInstant(occ.end - 1, vtz) : startDay;
          }
          if (Number.isNaN(startDay) || Number.isNaN(endDay)) continue;
          const o = ev.overrides?.[occ.key];
          const title = (typeof o?.title === 'string' ? o.title : ev.title) || t('(No title)');
          out.push({ ev, cal, occ, startDay, endDay, bar: occ.allDay || endDay > startDay, color, title });
        }
      }
    }
    out.sort((a, b) => a.occ.start - b.occ.start || a.occ.end - b.occ.end);
    cacheKey = key;
    cacheItems = out;
    return out;
  }

  const timeOf = (it: Item): string => (it.occ.allDay ? '' : fmtTime(it.occ.start, tz()));
  /** The tooltip of an event: its title, when (in every zone that matters), and where. */
  function tipOf(it: Item): string {
    const lines = [it.title];
    if (it.occ.allDay) {
      const a = dayOfWall(it.occ.wallStart), b = dayOfWall(it.occ.wallEnd) - 1;
      const f: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
      lines.push(b > a ? `${fmtDay(a, f)} – ${fmtDay(b, f)}` : fmtDay(a, f));
    } else {
      lines.push(whenTimes(it.occ.wallStart, it.occ.wallEnd, it.ev.tz, tz(), tz2));
    }
    const o = it.ev.overrides?.[it.occ.key];
    const where = o?.location ?? it.ev.location;
    if (where) lines.push(where);
    if (it.cal.name) lines.push(it.cal.name);
    return lines.join('\n');
  }

  const open = (it: Item) => openEditor(deps, { calId: it.cal.id, ev: it.ev, occ: it.occ, isNew: false });

  /** The calendar a new event goes into: the first visible one. */
  const homeCalendar = (): string => (store.doc.calendars.find((c) => !hidden.has(c.id)) || store.doc.calendars[0])?.id ?? '';

  function newEvent(start?: string, dur?: string, allDay = false) {
    const vtz = tz();
    if (!start) {
      // the next whole hour on the viewer's clock, on the day in view when that is not today
      const now = instantToWall(Date.now(), vtz);
      const day = mode !== 'agenda' && anchor !== today() ? anchor : dayOfWall(now);
      const hour = day === dayOfWall(now) ? Math.min(23, +now.slice(11, 13) + 1) : 9;
      start = `${ymd(day)}T${String(hour).padStart(2, '0')}:00`;
    }
    openEditor(deps, { calId: homeCalendar(), ev: draftEvent(start, dur || (allDay ? 'P1D' : 'PT1H'), allDay, vtz), occ: null, isNew: true });
  }

  /** Quick add (cal-quickadd.ts): one line of words; the grid then jumps to the event and focuses it. */
  function quickAdd() {
    openQuickAdd({
      host: root, anchor: newBtn, ctx, calendarId: homeCalendar,
      details: (ev, calId) => openEditor(deps, { calId, ev, occ: null, isNew: true }),
      created: (ev) => {
        const day = ev.allDay ? dayOfWall(ev.start) : dayOfInstant(zonedToInstant(ev.start, ev.tz, tz()), tz());
        if (mode === 'agenda') go(day); else { anchor = day; miniMonth = day; render(); }
        const node = stage.querySelector(`[data-ev="${CSS.escape(ev.id)}"]`) as HTMLElement | null;
        node?.focus();
        ctx.toast(t('Event added'));
      },
    });
  }

  /** the occurrence each drawn event shows: for its right-click menu */
  const shownItem = new WeakMap<HTMLElement, Item>();

  /** A button showing one event. */
  function chip(it: Item, cls: string): HTMLButtonElement {
    const b = button(`cal-ev ${cls}`.trim(), () => open(it));
    b.style.setProperty('--ev', it.color);
    b.title = tipOf(it);
    b.dataset.ev = it.ev.id;
    b.dataset.key = it.occ.key;
    shownItem.set(b, it);
    if (it.ev.status === 'tentative') b.classList.add('cal-tentative');
    return b;
  }

  // ─────────────────────────────────────────────────────────────────── month
  function renderMonth() {
    const vtz = tz();
    const [y, m] = civilFromDay(anchor);
    const grid = monthGrid(y, m, weekStart());
    const items = collect(dayStart(grid.start, vtz), dayStart(grid.start + 42, vtz), 64);
    const now = today();
    const box = el('div', 'cal-month');
    box.setAttribute('role', 'grid');
    box.setAttribute('aria-label', fmtDay(anchor, { month: 'long', year: 'numeric' }));
    const head = el('div', 'cal-mhead');
    head.setAttribute('role', 'row');
    for (let i = 0; i < 7; i++) {
      const wd = el('div', 'cal-mwd', fmtDay(grid.start + i, { weekday: narrow ? 'narrow' : 'short' }));
      wd.setAttribute('role', 'columnheader');
      wd.setAttribute('aria-label', fmtDay(grid.start + i, { weekday: 'long' }));
      head.append(wd);
    }
    box.append(head);
    const perDay = countByDay(items, grid.start, 42);
    const rowH = Math.max(0, (stage.clientHeight - 30) / 6);
    const cap = rowH ? Math.max(1, Math.min(12, Math.floor((rowH - 30) / 22))) : 3;
    const rowItems: RowItem[] = items.map((it, id) => ({ id, startDay: it.startDay, endDay: it.endDay, bar: it.bar, order: it.occ.start }));
    for (let r = 0; r < 6; r++) {
      const first = grid.start + r * 7;
      const row = el('div', 'cal-mrow');
      row.setAttribute('role', 'row');
      row.style.setProperty('--cal-lanes', String(cap));
      const lay = narrow ? null : placeWeekRow(rowItems, first, 7, cap);
      for (let c = 0; c < 7; c++) {
        const day = first + c;
        const [, dm, dd] = civilFromDay(day);
        const cell = el('div', 'cal-mcell');
        cell.style.setProperty('--c', String(c));
        cell.dataset.day = ymd(day);
        if (dm !== m) cell.classList.add('cal-out');
        if (day === now) cell.classList.add('cal-today');
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('aria-label', dayLabel(fmtDay(day, { weekday: 'long', day: 'numeric', month: 'long' }), perDay[day - grid.start], day === now));
        if (day === now) cell.setAttribute('aria-current', 'date');
        cell.tabIndex = day === focusDay ? 0 : -1;
        const num = button('cal-daynum', () => { anchor = day; focusDay = day; miniMonth = day; setMode('week'); });
        num.tabIndex = -1;
        num.textContent = dd === 1 && !narrow ? fmtDay(day, { day: 'numeric', month: 'short' }) : String(dd);
        num.title = fmtDay(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        cell.append(num);
        if (narrow) {
          const mine = items.filter((it) => it.startDay <= day && it.endDay >= day);
          const dots = el('div', 'cal-dots');
          for (const it of mine.slice(0, 4)) {
            const d = el('span', 'cal-dot');
            d.style.setProperty('--ev', it.color);
            dots.append(d);
          }
          if (mine.length > 4) dots.append(el('span', 'cal-dotmore', `+${mine.length - 4}`));
          cell.append(dots);
          cell.addEventListener('click', (e) => { if (e.target === num) return; dayList(day, cell.getBoundingClientRect()); });
        } else {
          cell.addEventListener('click', (e) => { if (e.target === cell) newEvent(ymd(day), 'P1D', true); });
        }
        row.append(cell);
      }
      if (lay) {
        for (const p of lay.placed) {
          if (p.hidden) continue;
          const it = items[p.id];
          const b = chip(it, it.bar ? 'cal-bar-ev' : 'cal-chip');
          // for the mouse: the cell's name counts it, and Enter lists it (cal-a11y.ts)
          b.tabIndex = -1;
          b.setAttribute('aria-hidden', 'true');
          b.style.gridColumn = `${p.col0 + 1} / ${p.col1 + 2}`;
          b.style.gridRow = String(p.lane + 2);
          if (p.contL) b.classList.add('cal-cont-l');
          if (p.contR) b.classList.add('cal-cont-r');
          if (it.bar) {
            const time = !it.occ.allDay && !p.contL ? timeOf(it) : '';
            if (time) b.append(el('span', 'cal-ev-time', time));
            b.append(el('span', 'cal-ev-title', it.title));
          } else {
            b.append(el('span', 'cal-dot'), el('span', 'cal-ev-time', timeOf(it)), el('span', 'cal-ev-title', it.title));
          }
          row.append(b);
        }
        lay.more.forEach((n, c) => {
          if (!n) return;
          const day = first + c;
          const b = button('cal-more', () => dayList(day, b.getBoundingClientRect()));
          b.textContent = t('+{n} more', { n });
          b.tabIndex = -1;
          b.setAttribute('aria-hidden', 'true');
          b.style.gridColumn = String(c + 1);
          b.style.gridRow = String(cap + 1);
          b.dataset.day = ymd(day);
          row.append(b);
        });
      }
      box.append(row);
    }
    stage.replaceChildren(box);
  }

  /** Everything on one day, as a list in a popover. */
  function dayList(day: number, at: DOMRect) {
    const vtz = tz();
    const items = collect(dayStart(day, vtz), dayStart(day + 1, vtz), 64);
    popover(root, at, 'cal-daylist', (box, close) => {
      const head = el('div', 'cal-pophead');
      head.append(el('strong', '', fmtDay(day, { weekday: 'long', day: 'numeric', month: 'long' })));
      const x = button('cal-x', close);
      x.textContent = '×';
      x.title = t('Close');
      x.setAttribute('aria-label', t('Close'));
      head.append(x);
      box.append(head);
      const list = el('div', 'cal-daylist-items');
      const SHOWN = 200;
      for (const it of items.slice(0, SHOWN)) {
        const b = chip(it, 'cal-chip');
        b.addEventListener('click', close);
        b.append(el('span', 'cal-dot'), el('span', 'cal-ev-time', it.occ.allDay ? t('All day') : timeOf(it)), el('span', 'cal-ev-title', it.title));
        list.append(b);
      }
      if (items.length > SHOWN) list.append(el('div', 'cal-muted', t('…and {n} more', { n: items.length - SHOWN })));
      if (!items.length) list.append(el('div', 'cal-muted', t('Nothing planned')));
      box.append(list);
      const add = button('cal-btn cal-outline', () => { close(); newEvent(ymd(day), 'P1D', true); });
      add.textContent = t('New event');
      add.dataset.act = 'new-on-day';
      box.append(add);
    });
  }

  // ──────────────────────────────────────────────────────────────────── week
  interface WeekCtx { days: DaySlots[]; axis: string[]; index: Map<string, number>; cols: HTMLElement[] }
  let wk: WeekCtx | null = null;

  function renderWeek() {
    const vtz = tz();
    const n = weekSpan();
    const first = weekFirst();
    const days = Array.from({ length: n }, (_, i) => daySlots(first + i, vtz));
    const axis = weekAxis(days);
    const index = axisIndex(axis);
    const from = days[0].start, to = days[n - 1].end;
    const items = collect(from, to, 64);
    const nowMs = Date.now();
    const now = dayOfInstant(nowMs, vtz);
    const old = stage.querySelector('.cal-week') as HTMLElement | null;
    if (old && weekScroll >= 0) weekScroll = old.scrollTop;

    const box = el('div', 'cal-week');
    box.style.setProperty('--cal-n', String(n));
    box.style.setProperty('--cal-gutters', tz2 ? '52px 52px' : '52px');
    box.style.setProperty('--cal-hour', `${HOUR_PX}px`);

    // the head: zone names over the gutters, then one heading per day
    const head = el('div', 'cal-wk-head');
    head.setAttribute('role', 'grid');
    head.setAttribute('aria-label', periodTitle());
    const headRow = el('div', 'cal-wk-hrow');
    headRow.setAttribute('role', 'row');
    head.append(headRow);
    const zones = tz2 ? [tz2, vtz] : [vtz];
    for (const z of zones) {
      const c = el('div', 'cal-wk-corner', fmtOffset(z, from + 12 * HOUR_MS));
      c.title = z.replace(/_/g, ' ');
      c.setAttribute('aria-hidden', 'true');
      headRow.append(c);
    }
    const overflow = new Array<number>(n).fill(0);
    const heads: HTMLElement[] = [];
    const perDay = countByDay(items, first, n);
    days.forEach((d) => {
      const h = el('div', 'cal-wk-day');
      if (d.day === now) h.classList.add('cal-today');
      h.append(el('span', 'cal-wk-wd', fmtDay(d.day, { weekday: 'short' })), el('span', 'cal-wk-num', fmtDay(d.day, { day: 'numeric' })));
      h.title = fmtDay(d.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      h.dataset.day = ymd(d.day);
      h.setAttribute('role', 'gridcell');
      h.setAttribute('aria-label', dayLabel(fmtDay(d.day, { weekday: 'long', day: 'numeric', month: 'long' }), perDay[d.day - first], d.day === now));
      if (d.day === now) h.setAttribute('aria-current', 'date');
      h.tabIndex = d.day === focusDay ? 0 : -1;
      heads.push(h);
      headRow.append(h);
    });

    // the all-day row: all-day events, and timed ones a day long or longer
    const isBar = (it: Item) => it.occ.allDay || it.occ.end - it.occ.start >= DAY_MS;
    const bars = items.filter(isBar);
    const lay = placeWeekRow(bars.map((it, id) => ({ id, startDay: it.startDay, endDay: it.endDay, bar: true, order: it.occ.start })), first, n, 4);
    const lanes = Math.min(4, Math.max(1, lay.lanes));
    const all = el('div', 'cal-wk-all');
    for (let i = 0; i < zones.length; i++) all.append(el('div', 'cal-wk-corner', i === zones.length - 1 ? t('all-day') : ''));
    const allGrid = el('div', 'cal-wk-allgrid');
    allGrid.style.setProperty('--cal-lanes', String(lanes));
    for (let c = 0; c < n; c++) {
      const cell = el('div', 'cal-wk-allcell');
      cell.style.setProperty('--c', String(c));
      cell.dataset.day = ymd(first + c);
      cell.addEventListener('click', (e) => { if (e.target === cell) newEvent(ymd(first + c), 'P1D', true); });
      allGrid.append(cell);
    }
    for (const p of lay.placed) {
      if (p.hidden) continue;
      const it = bars[p.id];
      const b = chip(it, 'cal-bar-ev');
      b.style.gridColumn = `${p.col0 + 1} / ${p.col1 + 2}`;
      b.style.gridRow = String(p.lane + 1);
      if (p.contL) b.classList.add('cal-cont-l');
      if (p.contR) b.classList.add('cal-cont-r');
      b.append(el('span', 'cal-ev-title', it.title));
      allGrid.append(b);
    }
    lay.more.forEach((count, c) => {
      if (!count) return;
      const b = button('cal-more', () => dayList(first + c, b.getBoundingClientRect()));
      b.textContent = t('+{n} more', { n: count });
      b.style.gridColumn = String(c + 1);
      b.style.gridRow = String(lanes);
      allGrid.append(b);
    });
    all.append(allGrid);
    const top = el('div', 'cal-wk-top');
    top.append(head, all);

    // the hour grid
    const grid = el('div', 'cal-wk-body');
    grid.style.height = `${axis.length * HOUR_PX}px`;
    const ref = days.find((d) => d.day === now) || days[0];
    zones.forEach((z, zi) => {
      const g = el('div', 'cal-gutter');
      axis.forEach((key, row) => {
        if (row === 0) return;
        let label = '';
        if (zi === zones.length - 1) label = fmtHour(+key.slice(0, 2));
        else {
          // the second zone reads the same instants, on the reference day
          const slot = ref.slots.find((s) => s.key === key);
          if (slot) label = fmtTime(slot.instant, z);
        }
        const l = el('div', 'cal-hourlabel', label);
        l.style.top = `${row * HOUR_PX}px`;
        g.append(l);
      });
      grid.append(g);
    });
    const cols: HTMLElement[] = [];
    days.forEach((d, di) => {
      const col = el('div', 'cal-daycol');
      col.dataset.day = ymd(d.day);
      if (d.day === now) col.classList.add('cal-today');
      // rows this day does not have (the hour the clocks skip, or another day's repeated hour)
      const have = new Set(d.slots.map((s) => s.key));
      axis.forEach((key, row) => {
        if (have.has(key)) return;
        const gap = el('div', 'cal-gap');
        gap.style.top = `${row * HOUR_PX}px`;
        gap.title = key.endsWith('#0') ? t('The clocks skip this hour on this day') : t('This hour happens twice on another day this week');
        col.append(gap);
      });
      // the hours outside the owner's working hours (findtime.ts), when the file sets them
      if (store.doc.workHours) for (const [a, b] of offHours(store.doc.workHours, d.start, d.end, vtz)) {
        const off = el('div', 'cal-off');
        const r0 = rowOfInstant(d, index, a), r1 = rowOfInstant(d, index, b);
        off.style.top = `${r0 * HOUR_PX}px`;
        off.style.height = `${(r1 - r0) * HOUR_PX}px`;
        col.append(off);
      }
      const mine = items.filter((it) => !isBar(it) && it.occ.start < d.end && (it.occ.end > d.start || (it.occ.end === it.occ.start && it.occ.start >= d.start)));
      const shown = mine.slice(0, MAX_BLOCKS);
      overflow[di] = mine.length - shown.length;
      const spans = shown.map((it) => ({ start: Math.max(it.occ.start, d.start), end: Math.min(it.occ.end, d.end) }));
      const slots = layoutColumns(spans, HOUR_MS / 2);
      shown.forEach((it, i) => {
        const r0 = rowOfInstant(d, index, spans[i].start);
        const r1 = Math.max(rowOfInstant(d, index, spans[i].end), r0 + 0.4);
        const s = slots[i];
        const b = el('div', 'cal-ev cal-block');
        b.tabIndex = 0;
        b.setAttribute('role', 'button');
        b.style.setProperty('--ev', it.color);
        b.style.top = `${r0 * HOUR_PX}px`;
        b.style.height = `${Math.max(18, (r1 - r0) * HOUR_PX - 2)}px`;
        b.style.left = `calc((100% - 10px) * ${s.col / s.cols})`;
        b.style.width = `calc((100% - 10px) * ${s.span / s.cols} - 2px)`;
        b.title = tipOf(it);
        b.dataset.ev = it.ev.id;
        b.dataset.key = it.occ.key;
        shownItem.set(b, it);
        if ((r1 - r0) * HOUR_PX < 34) b.classList.add('cal-short');
        if (it.occ.start < d.start) b.classList.add('cal-cont-t');
        if (it.ev.status === 'tentative') b.classList.add('cal-tentative');
        b.append(el('span', 'cal-ev-title', it.title));
        b.append(el('span', 'cal-ev-time', it.occ.end > it.occ.start ? `${fmtTime(it.occ.start, vtz)} – ${fmtTime(it.occ.end, vtz)}` : fmtTime(it.occ.start, vtz)));
        const endsHere = it.occ.end <= d.end;
        if (endsHere) b.append(el('span', 'cal-grip'));
        b.addEventListener('mousedown', (e) => startBlockDrag(e, it, di, b, endsHere && (e.target as HTMLElement).classList.contains('cal-grip')));
        b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(it); } });
        col.append(b);
      });
      if (d.day === now && nowMs >= d.start && nowMs < d.end) {
        const line = el('div', 'cal-now');
        line.style.top = `${rowOfInstant(d, index, nowMs) * HOUR_PX}px`;
        col.append(line);
      }
      col.addEventListener('mousedown', (e) => { if (e.target === col || (e.target as HTMLElement).classList.contains('cal-gap')) startCreateDrag(e, di); });
      cols.push(col);
      grid.append(col);
    });
    overflow.forEach((count, di) => {
      if (!count) return;
      const b = button('cal-more', () => dayList(days[di].day, b.getBoundingClientRect()));
      b.textContent = `+${count}`;
      b.title = t('{n} more events on this day', { n: count });
      heads[di].append(b);
    });
    box.append(top, grid);
    box.addEventListener('scroll', () => { weekScroll = box.scrollTop; });
    stage.replaceChildren(box);
    wk = { days, axis, index, cols };
    // open on the working day: 07:00 at the top
    if (weekScroll < 0) weekScroll = Math.max(0, (axis.indexOf('07#0') < 0 ? 7 : axis.indexOf('07#0')) * HOUR_PX - 8);
    box.scrollTop = weekScroll;
  }

  // drags in the hour grid (mouse events; rows snap to a quarter hour)
  const rowAt = (col: HTMLElement, clientY: number): number => (clientY - col.getBoundingClientRect().top) / HOUR_PX;
  const snap = (row: number): number => Math.round(row * 4) / 4;
  const colAt = (w: WeekCtx, clientX: number): number => {
    for (let i = 0; i < w.cols.length; i++) if (clientX < w.cols[i].getBoundingClientRect().right) return i;
    return w.cols.length - 1;
  };
  /** Follow the mouse until it is released; `done(moved)` runs once. */
  function track(e0: MouseEvent, move: (e: MouseEvent) => void, done: (e: MouseEvent, moved: boolean) => void) {
    let moved = false;
    const onMove = (e: MouseEvent) => {
      if (!moved && Math.abs(e.clientX - e0.clientX) + Math.abs(e.clientY - e0.clientY) < 4) return;
      moved = true;
      dragging = true;
      e.preventDefault();
      move(e);
    };
    const onUp = (e: MouseEvent) => {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
      dragging = false;
      done(e, moved);
    };
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mouseup', onUp, true);
  }

  function startCreateDrag(e0: MouseEvent, di: number) {
    if (e0.button !== 0 || !wk) return;
    const w = wk, col = w.cols[di], d = w.days[di];
    e0.preventDefault();
    const r0 = Math.floor(rowAt(col, e0.clientY) * 4) / 4;
    const ghost = el('div', 'cal-ghost');
    const clampRow = (r: number) => Math.min(w.axis.length, Math.max(0, r));
    track(e0, (e) => {
      const r1 = clampRow(snap(rowAt(col, e.clientY)));
      const a = Math.min(r0, r1), b = Math.max(r0, r1, a + 0.25);
      ghost.style.top = `${a * HOUR_PX}px`;
      ghost.style.height = `${(b - a) * HOUR_PX}px`;
      if (!ghost.isConnected) col.append(ghost);
    }, (e, moved) => {
      ghost.remove();
      let a: number, b: number;
      if (moved) {
        const r1 = clampRow(snap(rowAt(col, e.clientY)));
        a = Math.min(r0, r1); b = Math.max(r0, r1, a + 0.25);
      } else {
        a = Math.floor(rowAt(col, e0.clientY) * 2) / 2; b = a + 1;
      }
      const vtz = tz();
      const start = instantToWall(instantOfRow(d, w.axis, a), vtz);
      const end = instantToWall(instantOfRow(d, w.axis, clampRow(b)), vtz);
      const minutes = Math.max(15, wallMinutes(end) - wallMinutes(start));
      newEvent(start, fmtDuration(minutes, false));
    });
  }

  function startBlockDrag(e0: MouseEvent, it: Item, di0: number, block: HTMLElement, resize: boolean) {
    if (e0.button !== 0 || !wk) return;
    const w = wk;
    e0.preventDefault();
    e0.stopPropagation();
    const zone = it.ev.tz || tz();
    const top0 = parseFloat(block.style.top) / HOUR_PX;
    const bottom0 = top0 + (parseFloat(block.style.height) + 2) / HOUR_PX;
    const p0 = snap(rowAt(w.cols[di0], e0.clientY));
    const pointer = (e: MouseEvent): { di: number; row: number } => {
      const di = resize ? di0 : colAt(w, e.clientX);
      return { di, row: Math.min(w.axis.length, Math.max(0, snap(rowAt(w.cols[di], e.clientY)))) };
    };
    track(e0, (e) => {
      const p = pointer(e);
      block.classList.add('cal-dragging');
      if (resize) {
        block.style.height = `${Math.max(0.25, p.row - top0) * HOUR_PX - 2}px`;
      } else {
        if (block.parentElement !== w.cols[p.di]) w.cols[p.di].append(block);
        block.style.left = '0'; block.style.width = 'calc(100% - 10px)';
        block.style.top = `${(top0 + p.row - p0) * HOUR_PX}px`;
      }
    }, (e, moved) => {
      if (!moved) { open(it); return; }
      const p = pointer(e);
      let start = it.occ.wallStart, dur = it.ev.overrides?.[it.occ.key]?.dur ?? it.ev.dur;
      if (resize) {
        const endRow = Math.max(top0 + 0.25, p.row);
        if (endRow === bottom0) { render(); return; }
        const end = instantToWall(instantOfRow(w.days[di0], w.axis, endRow), zone);
        dur = fmtDuration(Math.max(15, wallMinutes(end) - wallMinutes(it.occ.wallStart)), false);
      } else {
        const delta = instantOfRow(w.days[p.di], w.axis, p.row) - instantOfRow(w.days[di0], w.axis, p0);
        if (delta === 0) { render(); return; }
        start = instantToWall(it.occ.start + delta, zone);
        dur = fmtDuration(wallMinutes(it.occ.wallEnd) - wallMinutes(it.occ.wallStart), false);
      }
      void commitTimeChange(deps, it.cal.id, it.ev, it.occ, start, dur, resize ? t('Resize event') : t('Move event'))
        .then((done) => { if (!done) render(); });
    });
  }

  // ────────────────────────────────────────────────────────────────── agenda
  function renderAgenda() {
    const vtz = tz();
    const from = dayStart(anchor, vtz), to = dayStart(anchor + agendaDays, vtz);
    const items = collect(from, to, agendaDays + 8);
    const now = today();
    const box = el('div', 'cal-agenda');
    const byDay = new Map<number, Item[]>();
    let rows = 0;
    const MAX_ROWS = 3000;
    for (const it of items) {
      for (let d = Math.max(it.startDay, anchor); d <= Math.min(it.endDay, anchor + agendaDays - 1) && rows < MAX_ROWS; d++, rows++) {
        let list = byDay.get(d);
        if (!list) byDay.set(d, list = []);
        list.push(it);
      }
    }
    for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
      const sec = el('section', 'cal-ag-day');
      if (day === now) sec.classList.add('cal-today');
      const h = el('h3', 'cal-ag-date');
      h.append(el('span', 'cal-ag-num', fmtDay(day, { day: 'numeric' })),
               el('span', 'cal-ag-wd', fmtDay(day, { weekday: 'long' })),
               el('span', 'cal-ag-month', fmtDay(day, { month: 'long', year: 'numeric' })));
      if (day === now) h.append(el('span', 'cal-ag-tag', t('Today')));
      sec.append(h);
      const list = el('div', 'cal-ag-list');
      for (const it of byDay.get(day)!) {
        const b = chip(it, 'cal-ag-row');
        let when: string;
        if (it.occ.allDay || (it.startDay < day && it.endDay > day)) when = t('All day');
        else if (it.startDay < day) when = t('Until {time}', { time: fmtTime(it.occ.end, vtz) });
        else if (it.endDay > day) when = t('From {time}', { time: fmtTime(it.occ.start, vtz) });
        else when = it.occ.end > it.occ.start ? `${fmtTime(it.occ.start, vtz)} – ${fmtTime(it.occ.end, vtz)}` : fmtTime(it.occ.start, vtz);
        const o = it.ev.overrides?.[it.occ.key];
        const where = o?.location ?? it.ev.location ?? '';
        const text = el('span', 'cal-ag-text');
        text.append(el('span', 'cal-ev-title', it.title));
        const sub: string[] = [];
        // an event held in another zone says what its own clock reads
        if (!it.occ.allDay && it.ev.tz && it.ev.tz !== vtz) sub.push(`${fmtTime(it.occ.start, it.ev.tz)} ${zoneCity(it.ev.tz)}`);
        if (where) sub.push(where);
        if (sub.length) text.append(el('span', 'cal-ag-sub', sub.join(' · ')));
        b.append(el('span', 'cal-ag-time', when), el('span', 'cal-dot'), text, el('span', 'cal-ag-cal', it.cal.name));
        list.append(b);
      }
      sec.append(list);
      box.append(sec);
    }
    if (!byDay.size) box.append(el('p', 'cal-empty', t('Nothing planned in these {n} days.', { n: agendaDays })));
    if (rows >= MAX_ROWS) box.append(el('p', 'cal-muted', t('Too many events: not all are shown')));
    const more = button('cal-btn cal-outline cal-loadmore', () => { agendaDays += 90; render(); });
    more.textContent = t('Load more');
    more.dataset.act = 'load-more';
    box.append(more);
    const old = stage.querySelector('.cal-agenda') as HTMLElement | null;
    const keep = old ? old.scrollTop : 0;
    stage.replaceChildren(box);
    box.scrollTop = keep;
  }

  // ────────────────────────────────────────────────────────────────── search
  // The search field filters every calendar, a year either side of today
  // (calsearch.ts); while it holds words the stage lists the matches as an
  // agenda. ↑ ↓ choose one, Enter (or a click) shows it in the grid, Esc
  // clears the field.
  let hits: EventHit[] = [];
  let hitAt = -1;
  let hitsTruncated = false;
  let searchedFor = '';
  const searching = (): boolean => searchIn.value.trim() !== '';
  function closeSearch() {
    if (!searchIn.value) return;
    searchIn.value = '';
    searchedFor = '';
  }
  const hitDay = (h: EventHit): number => (h.occ.allDay ? dayOfWall(h.occ.wallStart) : dayOfInstant(h.occ.start, tz()));

  function runSearch() {
    const q = searchIn.value.trim();
    const key = `${store.rev}|${tz()}|${q}`;
    if (key === searchedFor) return;
    searchedFor = key;
    const vtz = tz();
    const d = today();
    const res = searchEvents(store.doc.calendars, q, { from: dayStart(d - 366, vtz), to: dayStart(d + 367, vtz), tz: vtz, now: Date.now(), limit: 300 });
    hits = res.hits;
    hitsTruncated = res.truncated;
    hitAt = firstUpcoming(hits, Date.now());
  }

  function renderSearch() {
    runSearch();
    const vtz = tz();
    const now = today();
    const box = el('div', 'cal-agenda cal-results');
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', t('Events matching “{q}”', { q: searchIn.value.trim() }));
    const head = el('p', 'cal-muted cal-results-head',
      hits.length ? t('{n} matching events, a year either side of today', { n: hits.length }) : t('No events match “{q}”.', { q: searchIn.value.trim() }));
    box.append(head);
    let sec: HTMLElement | null = null, list: HTMLElement | null = null, lastDay = NaN;
    const calName = new Map(store.doc.calendars.map((c) => [c.id, c]));
    hits.forEach((h, i) => {
      const day = hitDay(h);
      if (day !== lastDay || !list) {
        lastDay = day;
        sec = el('section', 'cal-ag-day');
        if (day === now) sec.classList.add('cal-today');
        const hd = el('h3', 'cal-ag-date');
        hd.append(el('span', 'cal-ag-num', fmtDay(day, { day: 'numeric' })),
                  el('span', 'cal-ag-wd', fmtDay(day, { weekday: 'long' })),
                  el('span', 'cal-ag-month', fmtDay(day, { month: 'long', year: 'numeric' })));
        list = el('div', 'cal-ag-list');
        sec.append(hd, list);
        box.append(sec);
      }
      const cal = calName.get(h.calId);
      const b = button('cal-ev cal-ag-row cal-hit', () => jumpTo(i));
      b.style.setProperty('--ev', cal && HEX.test(cal.color) ? cal.color : DEFAULT_CALENDAR_COLOR);
      b.dataset.ev = h.ev.id;
      b.dataset.key = h.occ.key;
      b.dataset.day = ymd(day);
      b.tabIndex = -1;
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(i === hitAt));
      if (i === hitAt) b.classList.add('cal-active');
      const when = h.occ.allDay ? t('All day')
        : h.occ.end > h.occ.start ? `${fmtTime(h.occ.start, vtz)} – ${fmtTime(h.occ.end, vtz)}` : fmtTime(h.occ.start, vtz);
      const text = el('span', 'cal-ag-text');
      text.append(el('span', 'cal-ev-title', h.title || t('(No title)')));
      if (h.location) text.append(el('span', 'cal-ag-sub', h.location));
      b.append(el('span', 'cal-ag-time', when), el('span', 'cal-dot'), text, el('span', 'cal-ag-cal', cal?.name ?? ''));
      list!.append(b);
    });
    if (hitsTruncated) box.append(el('p', 'cal-muted', t('Too many events: not all are shown')));
    stage.replaceChildren(box);
    box.querySelector('.cal-active')?.scrollIntoView({ block: 'center' });
  }

  function moveHit(dir: number) {
    if (!hits.length) return;
    hitAt = Math.max(0, Math.min(hits.length - 1, hitAt + dir));
    for (const b of stage.querySelectorAll<HTMLElement>('.cal-hit')) {
      const on = b.dataset.ev === hits[hitAt].ev.id && b.dataset.key === hits[hitAt].occ.key;
      b.classList.toggle('cal-active', on);
      b.setAttribute('aria-selected', String(on));
      if (on) b.scrollIntoView({ block: 'nearest' });
    }
  }

  /** Close the search and show hit `i` in the grid, focused. */
  function jumpTo(i: number) {
    const h = hits[i];
    if (!h) return;
    const day = hitDay(h);
    closeSearch();
    if (hidden.has(h.calId)) { hidden.delete(h.calId); savePrefs(); }
    // the agenda has no place to point at: show the day, without making it the saved choice
    if (mode === 'agenda') mode = 'day';
    if (isGrid(mode) && !h.occ.allDay) {
      // the hours scrolled so the event sits a little below the top
      const [hh, mm] = instantToWall(h.occ.start, tz()).slice(11, 16).split(':').map(Number);
      weekScroll = Math.max(0, (hh + mm / 60) * HOUR_PX - HOUR_PX);
    }
    anchor = day; miniMonth = day; agendaDays = 90;
    render();
    const q = `[data-ev="${CSS.escape(h.ev.id)}"][data-key="${CSS.escape(h.occ.key)}"]`;
    const target = stage.querySelector<HTMLElement>(q);
    if (target) {
      target.classList.add('cal-found');
      target.focus({ preventScroll: isGrid(mode) });
      window.setTimeout(() => target.classList.remove('cal-found'), 2400);
    } else searchIn.blur();
  }

  searchIn.addEventListener('input', () => { if (!searching()) searchedFor = ''; render(); });
  searchIn.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveHit(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (searching()) jumpTo(hitAt); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (searchIn.value) { closeSearch(); render(); } else searchIn.blur();
    }
  });

  // ───────────────────────────────────────────────────────────────── sidebar
  function renderSide() {
    const frag: HTMLElement[] = [];
    // the month navigator
    const [y, m] = civilFromDay(miniMonth);
    const grid = monthGrid(y, m, weekStart());
    const mini = el('div', 'cal-mini');
    const mh = el('div', 'cal-mini-head');
    const mp = button('cal-btn cal-icon', () => { miniMonth = addMonths(dayFromCivil(y, m, 1), -1); renderSide(); });
    mp.textContent = '‹'; mp.title = t('Previous month'); mp.setAttribute('aria-label', mp.title);
    const mn = button('cal-btn cal-icon', () => { miniMonth = addMonths(dayFromCivil(y, m, 1), 1); renderSide(); });
    mn.textContent = '›'; mn.title = t('Next month'); mn.setAttribute('aria-label', mn.title);
    mh.append(el('span', 'cal-mini-title', fmtDay(dayFromCivil(y, m, 1), { month: 'long', year: 'numeric' })), mp, mn);
    const mg = el('div', 'cal-mini-grid');
    mg.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 7; i++) mg.append(el('span', 'cal-mini-wd', fmtDay(grid.start + i, { weekday: 'narrow' })));
    const now = today();
    let lo = anchor, hi = anchor;
    if (isGrid(mode)) { lo = weekFirst(); hi = lo + weekSpan() - 1; }
    for (const day of grid.days) {
      const [, dm, dd] = civilFromDay(day);
      const b = button('cal-mini-day', () => { sideOpen = false; go(day); });
      b.textContent = String(dd);
      b.dataset.day = ymd(day);
      // for the mouse: the keyboard and assistive technology have the main grid (cal-a11y.ts)
      b.tabIndex = -1;
      if (dm !== m) b.classList.add('cal-out');
      if (day === now) b.classList.add('cal-today');
      if (day >= lo && day <= hi) b.classList.add('cal-sel');
      mg.append(b);
    }
    mini.append(mh, mg);
    frag.push(mini);

    // the calendars
    const head = el('div', 'cal-side-head');
    head.append(el('span', '', t('Calendars')));
    const add = button('cal-btn cal-icon', () => addCalendar());
    add.textContent = '＋';
    add.title = t('Add a calendar');
    add.setAttribute('aria-label', add.title);
    add.dataset.act = 'add-calendar';
    head.append(add);
    frag.push(head);
    const list = el('div', 'cal-cals');
    for (const cal of store.doc.calendars) {
      const row = el('div', 'cal-cal');
      row.dataset.cal = cal.id;
      row.style.setProperty('--ev', HEX.test(cal.color) ? cal.color : DEFAULT_CALENDAR_COLOR);
      const label = el('label', 'cal-cal-label');
      const box = el('input', 'cal-cal-box');
      box.type = 'checkbox';
      box.checked = !hidden.has(cal.id);
      box.addEventListener('change', () => {
        if (box.checked) hidden.delete(cal.id); else hidden.add(cal.id);
        savePrefs();
        render();
      });
      label.append(box, el('span', 'cal-cal-name', cal.name));
      const more = button('cal-btn cal-icon cal-cal-more', () => calendarMenu(cal, more));
      more.textContent = '⋯';
      more.title = t('Rename, colour or delete {name}', { name: cal.name });
      more.setAttribute('aria-label', more.title);
      row.append(label, more);
      list.append(row);
    }
    if (!store.doc.calendars.length) list.append(el('div', 'cal-muted', t('No calendars yet')));
    frag.push(list);
    side.replaceChildren(...frag);
  }

  function addCalendar() {
    const used = new Set(store.doc.calendars.map((c) => c.color.toLowerCase()));
    const color = PALETTE.find((c) => !used.has(c.toLowerCase())) || PALETTE[store.doc.calendars.length % PALETTE.length];
    const id = uid('c');
    store.commit((doc) => { doc.calendars.push({ id, name: t('New calendar'), color, tz: '', events: [] }); }, t('Add calendar'));
    const row = side.querySelector(`[data-cal="${CSS.escape(id)}"] .cal-cal-more`) as HTMLElement | null;
    const cal = store.doc.calendars.find((c) => c.id === id);
    if (row && cal) calendarMenu(cal, row);
  }

  const liveCal = (doc: MailDoc, id: string): Calendar | undefined => doc.calendars.find((c) => c.id === id);

  function calendarMenu(cal: Calendar, anchorEl: HTMLElement) {
    popover(root, anchorEl, 'cal-calmenu', (box, close) => {
      const name = el('input', 'cal-input');
      name.type = 'text';
      name.value = cal.name;
      name.maxLength = 200;
      name.setAttribute('aria-label', t('Calendar name'));
      name.dataset.field = 'cal-name';
      const rename = () => {
        const v = name.value.trim();
        const live = liveCal(store.doc, cal.id);
        if (!v || !live || v === live.name) return;
        store.commit((doc) => { const c = liveCal(doc, cal.id); if (c) c.name = v; }, t('Rename calendar'));
      };
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); rename(); close(); } });
      name.addEventListener('blur', rename);
      const sw = el('div', 'cal-swatches');
      for (const c of PALETTE) {
        const b = button('cal-swatch', () => {
          store.commit((doc) => { const x = liveCal(doc, cal.id); if (x) x.color = c; }, t('Recolour calendar'));
          close();
        });
        b.style.setProperty('--ev', c);
        b.title = c;
        b.setAttribute('aria-label', t('Colour {hex}', { hex: c }));
        b.setAttribute('aria-pressed', String(c.toLowerCase() === cal.color.toLowerCase()));
        b.dataset.color = c;
        sw.append(b);
      }
      const del = button('cal-btn cal-danger', () => {
        close();
        void (async () => {
          const live = liveCal(store.doc, cal.id);
          if (!live) return;
          if (live.events.length) {
            const a = await ask(root, t('Delete “{name}” and its {n} events?', { name: live.name, n: live.events.length }),
              [{ value: 'yes', label: t('Delete'), danger: true, primary: true }]);
            if (a !== 'yes') return;
          }
          store.commit((doc) => { doc.calendars = doc.calendars.filter((c) => c.id !== cal.id); }, t('Delete calendar'));
          hidden.delete(cal.id);
          savePrefs();
        })();
      });
      del.textContent = t('Delete calendar');
      del.dataset.act = 'delete-calendar';
      box.append(name, sw, del);
    });
  }

  // ───────────────────────────────────────────────────────────────── zones
  function setViewerZone(z: string | null) {
    if (z) mem.set('bento-mail-tz', z); else mem.del('bento-mail-tz');
    // "today" is a different day in another zone only when the anchor WAS today
    anchor = Math.abs(anchor - today()) <= 1 ? today() : anchor;
    miniMonth = anchor;
    render();
  }

  function openZoneMenu(second = false) {
    popover(root, zoneBtn, 'cal-zonepop', (box, close) => {
      const head = el('div', 'cal-pophead');
      head.append(el('strong', '', second ? t('Second time zone') : t('Show times in')));
      box.append(head);
      box.append(zoneList({
        value: second ? tz2 || '' : tz(), at: Date.now(),
        extra: second ? [] : [{ label: t('Use this device’s zone'), hint: zoneCity(deviceZone()), value: '@device' }],
        onPick: (z) => {
          close();
          if (second) { tz2 = z === tz() ? null : z; savePrefs(); render(); }
          else setViewerZone(z === '@device' ? null : z);
        },
      }));
      if (!second) {
        const foot = el('div', 'cal-popfoot');
        const b = button('cal-btn cal-outline', () => {
          close();
          if (tz2) { tz2 = null; savePrefs(); render(); } else openZoneMenu(true);
        });
        b.textContent = tz2 ? t('Remove the second zone ({zone})', { zone: zoneCity(tz2) }) : t('Add a second zone');
        b.title = t('A second hour column in the week view, and a second time on event details');
        b.dataset.act = 'second-zone';
        foot.append(b);
        box.append(foot);
      }
    });
  }

  // ─────────────────────────────────────────────────────── import and export
  async function importFiles(files: File[]) {
    const ics = files.filter((f) => f.size <= 64 * 1024 * 1024).slice(0, 50);
    if (!ics.length) { if (files.length) ctx.toast(t('That file is too large to import.')); return; }
    const incoming: CalEvent[] = [];
    const notes: string[] = [];
    for (const f of ics) {
      let text = '';
      try { text = await f.text(); } catch { notes.push(t('{file} could not be read', { file: f.name })); continue; }
      const parsed = parseIcs(text);
      incoming.push(...parsed.events);
      for (const n of parsed.notes) notes.push(ics.length > 1 ? `${f.name}: ${n}` : n);
      if (!parsed.events.length && !parsed.notes.length) notes.push(t('{file} holds no events', { file: f.name }));
    }
    if (!incoming.length) {
      importNotes = notes.slice(0, 60);
      ctx.toast(t('No events were found to import.'));
      render();
      return;
    }
    let calId = homeCalendar();
    if (store.doc.calendars.length > 1) {
      const picked = await pickCalendar(t('Import {n} events into', { n: incoming.length }), t('Import'), calId);
      if (!picked) return;
      calId = picked;
    }
    const res = { added: 0, updated: 0, skipped: 0 };
    store.commit((doc) => {
      let to = doc.calendars.find((c) => c.id === calId);
      if (!to) {
        to = { id: uid('c'), name: t('Calendar'), color: DEFAULT_CALENDAR_COLOR, tz: '', events: [] };
        doc.calendars.push(to);
      }
      // one index of every stored event by uid, so 20,000 events merge in one pass
      const byUid = new Map<string, { cal: Calendar; at: number }>();
      for (const c of doc.calendars) c.events.forEach((e, at) => { if (!byUid.has(e.uid)) byUid.set(e.uid, { cal: c, at }); });
      const ids = new Set(to.events.map((e) => e.id));
      for (const ev of incoming) {
        const have = byUid.get(ev.uid);
        if (have) {
          const stored = have.cal.events[have.at];
          if (ev.seq < stored.seq) { res.skipped++; continue; }
          have.cal.events[have.at] = { ...ev, id: stored.id };
          res.updated++;
        } else {
          let id = ev.id || uid('e');
          while (ids.has(id)) id = uid('e');
          ids.add(id);
          to.events.push({ ...ev, id });
          byUid.set(ev.uid, { cal: to, at: to.events.length - 1 });
          res.added++;
        }
      }
    }, t('Import events'));
    hidden.delete(calId);
    savePrefs();
    importNotes = notes.slice(0, 60);
    ctx.toast(t('Imported {n}, updated {m}, skipped {k}', { n: res.added, m: res.updated, k: res.skipped }));
    render();
  }

  /** Choose one of the calendars; null when dismissed. */
  function pickCalendar(text: string, action: string, value: string): Promise<string | null> {
    return new Promise((resolve) => {
      let answer: string | null = null;
      dialog(root, 'cal-ask', text, (card, close) => {
        card.append(el('p', 'cal-ask-text', text));
        const sel = select(store.doc.calendars.map((c) => [c.id, c.name]), value);
        sel.dataset.field = 'pick-calendar';
        sel.dataset.autofocus = '1';
        sel.setAttribute('aria-label', t('Calendar'));
        const row = el('div', 'cal-ask-row');
        const go2 = button('cal-btn m-primary', () => { answer = sel.value; close(); });
        go2.textContent = action;
        go2.dataset.choice = 'ok';
        const cancel = button('cal-btn', close);
        cancel.textContent = t('Cancel');
        row.append(go2, cancel);
        card.append(sel, row);
      }, () => resolve(answer));
    });
  }

  function exportEvents(name: string, events: CalEvent[]) {
    if (!events.length) { ctx.toast(t('There are no events to export.')); return; }
    const safe = name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'calendar';
    let out: { name: string; events: CalEvent[] };
    try { out = outgoing('part', { name, events }, 'calendar'); } catch (e) {
      if (!(e instanceof HeldTokenError)) throw e;
      ctx.chrome.alert(t('Not exported. A sign-in token is in this calendar, at {place}. Remove it, then export again.', { place: e.place }));
      return;
    }
    ctx.chrome.alert('');
    download(`${safe}.ics`, serializeIcs(out.events, { name: out.name }), 'text/calendar;charset=utf-8');
    ctx.toast(t('Exported {n} events', { n: events.length }));
  }

  function openExportMenu(anchorEl: HTMLElement) {
    popover(root, anchorEl, 'cal-menu', (box, close) => {
      const item = (label: string, act: string, fn: () => void) => {
        const b = button('cal-menuitem', () => { close(); fn(); });
        b.textContent = label;
        b.dataset.act = act;
        box.append(b);
      };
      const visible = store.doc.calendars.filter((c) => !hidden.has(c.id));
      item(t('All visible calendars'), 'export-all', () => exportEvents(store.doc.title || t('Calendar'), visible.flatMap((c) => c.events)));
      for (const c of store.doc.calendars) item(c.name, `export-${c.id}`, () => exportEvents(c.name, c.events));
    });
  }

  // dropping .ics files anywhere on the view imports them
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  root.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); root.classList.add('cal-drop'); } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget as Node | null)) root.classList.remove('cal-drop'); });
  root.addEventListener('drop', (e) => {
    root.classList.remove('cal-drop');
    if (!hasFiles(e)) return;
    e.preventDefault();
    void importFiles([...(e.dataTransfer?.files || [])]);
  });

  function renderNotes() {
    notesBox.replaceChildren();
    notesBox.hidden = importNotes.length === 0;
    if (!importNotes.length) return;
    const head = el('div', 'cal-notes-head');
    head.append(el('strong', '', t('Notes from the import')));
    const x = button('cal-x', () => { importNotes = []; renderNotes(); });
    x.textContent = '×';
    x.title = t('Dismiss');
    x.setAttribute('aria-label', t('Dismiss'));
    x.dataset.act = 'dismiss-notes';
    head.append(x);
    const list = el('ul', 'cal-notes-list');
    for (const n of importNotes) list.append(el('li', '', n));
    notesBox.append(head, list);
  }

  // ────────────────────────────────────────────────────────────────── render
  function render() {
    if (root.hidden) return;
    if (store.doc.docId !== prefsFor) { prefsFor = store.doc.docId; loadPrefs(); }
    const w = root.clientWidth;
    if (w > 0) narrow = w < NARROW;
    if (!chosen) mode = defaultMode();
    wk = null;
    // the cursor stays on a drawn day; focus in the grid survives the redraw
    const had = document.activeElement as HTMLElement | null;
    const hadFocus = !!had && stage.contains(had);
    const hadEv = hadFocus && had.classList.contains('cal-block') ? `${had.dataset.ev}|${had.dataset.key}` : '';
    if (!inView(focusDay)) focusDay = inView(today()) ? today() : mode === 'month' ? (() => { const [y, m] = civilFromDay(anchor); return dayFromCivil(y, m, 1); })() : weekFirst();
    renderNotes();
    paintChrome();          // sets the layout classes the stage is measured under
    if (searching()) renderSearch();
    else if (mode === 'month') renderMonth(); else if (isGrid(mode)) renderWeek(); else renderAgenda();
    renderSide();
    paintChrome();          // the title and the "not all shown" notice depend on what was gathered
    if (hadFocus && !stage.contains(document.activeElement)) {
      const ev = hadEv ? [...stage.querySelectorAll<HTMLElement>('.cal-block')].find((b) => `${b.dataset.ev}|${b.dataset.key}` === hadEv) : undefined;
      if (ev) ev.focus({ preventScroll: true }); else focusCursor();
    }
  }

  // ─────────────────────────────────────────────── the keyboard's day cursor
  // day and 3 days are the week grid with fewer columns: the cursor walks them as a week
  const cursorMode = (): CalMode => (mode === 'month' || mode === 'agenda' ? mode : 'week');
  const inView = (day: number): boolean => dayInView(day, cursorMode(), anchor, weekFirst(), weekSpan());
  const cursorCell = (): HTMLElement | null => stage.querySelector<HTMLElement>(`[role="gridcell"][data-day="${ymd(focusDay)}"]`);

  /** Focus the cursor day's cell, and make it the grid's one tab stop. */
  function focusCursor(): boolean {
    const cell = cursorCell();
    if (!cell) return false;
    for (const c of Array.from(stage.querySelectorAll<HTMLElement>('[role="gridcell"]'))) c.tabIndex = c === cell ? 0 : -1;
    cell.focus({ preventScroll: true });
    return true;
  }

  /** Move the cursor to `day`, moving the period when it is not drawn. */
  function moveCursor(day: number) {
    focusDay = day;
    if (!inView(day)) { anchor = day; miniMonth = day; agendaDays = 90; render(); }
    focusCursor();
  }

  /** Enter on a day: the day's events when it has some, otherwise a new one on it. */
  function openDay() {
    const cell = cursorCell();
    const vtz = tz();
    if (!cell) return;
    if (collect(dayStart(focusDay, vtz), dayStart(focusDay + 1, vtz), 64).length) dayList(focusDay, cell.getBoundingClientRect());
    else newEvent(ymd(focusDay), 'P1D', true);
  }

  /** The cursor keys, in month and week. True when the key was the cursor's. */
  function cursorKey(e: KeyboardEvent): boolean {
    if (mode === 'agenda' || searching()) return false;
    const a = document.activeElement as HTMLElement | null;
    const onBlock = a && stage.contains(a) && a.classList.contains('cal-block') ? a : null;
    if (isGrid(mode) && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      // up and down walk the cursor day's events; up from the first is the day again
      // from an event: its own day's column, and that day becomes the cursor
      const col = onBlock?.closest<HTMLElement>('.cal-daycol') ?? stage.querySelector<HTMLElement>(`.cal-daycol[data-day="${ymd(focusDay)}"]`);
      if (onBlock && col?.dataset.day) focusDay = dayOfWall(col.dataset.day);
      const blocks = col ? Array.from(col.querySelectorAll<HTMLElement>('.cal-block')) : [];
      const at = onBlock ? blocks.indexOf(onBlock) : -1;
      const next = e.key === 'ArrowDown' ? blocks[at + 1] : at > 0 ? blocks[at - 1] : null;
      if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'ArrowUp') focusCursor();
      return true;
    }
    if ((e.key === 'Enter' || e.key === ' ') && a?.getAttribute('role') === 'gridcell' && stage.contains(a)) { openDay(); return true; }
    const first = mode === 'month' ? weekStartOf(focusDay, weekStart()) : weekFirst();
    const to = cursorStep(e.key, cursorMode(), focusDay, first, weekSpan());
    if (to === null) return false;
    moveCursor(to);
    return true;
  }

  store.on(() => { cacheKey = ''; if (!dragging) render(); });

  let sized = 0;
  let lastW = 0, lastH = 0;
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      const w = root.clientWidth, h = root.clientHeight;
      if (!w || (w === lastW && h === lastH)) return;
      lastW = w; lastH = h;
      cancelAnimationFrame(sized);
      sized = requestAnimationFrame(() => { if (!dragging && !overlayOpen()) render(); });
    }).observe(root);
  }
  // the now line, and "today" at midnight
  window.setInterval(() => {
    if (root.hidden || dragging || overlayOpen() || document.visibilityState === 'hidden') return;
    if (!searching() && (isGrid(mode) || mode === 'month')) render();
  }, 60000);

  // Keys are commands (commands.ts).
  const cal = (id: string, label: () => string, keys: string[], run: () => void): Command =>
    ({ id, group: 'calendar', label, keys, view: 'calendar', run });
  registerFindTime(ctx);
  ctx.commands.add(
    cal('cal.today', () => t('Go to today'), ['t'], () => go(today())),
    cal('cal.day', () => t('Day'), ['d'], () => setMode('day')),
    cal('cal.3day', () => t('3 days'), ['x'], () => setMode('3day')),
    cal('cal.week', () => t('Week'), ['w'], () => setMode('week')),
    cal('cal.month', () => t('Month'), ['m'], () => setMode('month')),
    cal('cal.agenda', () => t('Agenda'), ['a'], () => setMode('agenda')),
    cal('cal.search', () => t('Search events'), ['/'], () => { searchIn.focus(); searchIn.select(); }),
    cal('cal.quick', () => t('Quick add event'), ['n'], () => quickAdd()),
    cal('cal.new', () => t('New event'), ['N'], () => newEvent()),
    { id: 'cal.prev', group: 'calendar', label: () => t('Previous period'), shown: 'PgUp', view: 'calendar', run: () => step(-1) },
    { id: 'cal.next', group: 'calendar', label: () => t('Next period'), shown: 'PgDn', view: 'calendar', run: () => step(1) },
    { id: 'cal.cursor', group: 'calendar', label: () => t('Move between days and events'), shown: '← → ↑ ↓', view: 'calendar', run: () => { if (!focusCursor()) moveCursor(focusDay); } },
    { id: 'cal.open-day', group: 'calendar', label: () => t('Open the day, or add an event to it'), shown: '↵', view: 'calendar', run: () => openDay() },
    { id: 'file.import-ics', group: 'file', label: () => t('Import calendar'), run: () => { ctx.show('calendar'); fileIn.click(); } },
    { id: 'file.export-ics', group: 'file', label: () => t('Export calendars'), run: () => {
      const visible = store.doc.calendars.filter((c) => !hidden.has(c.id));
      exportEvents(store.doc.title || t('Calendar'), visible.flatMap((c) => c.events));
    } },
  );

  // Right-click, long-press and Shift+F10 menus on an event (calctx.ts).
  wireCalendarMenus<Item>({
    ctx, root,
    itemOf: (node) => shownItem.get(node),
    titleOf: (it) => it.title,
    edit: open,
    duplicate(it) {
      store.commit((doc) => {
        const cal = doc.calendars.find((c) => c.id === it.cal.id);
        const live = cal?.events.find((e) => e.id === it.ev.id);
        if (!cal || !live) return;
        const copy = draftEvent(live.start, live.dur, live.allDay, live.tz || tz());
        const twin: CalEvent = { ...structuredClone(live), id: copy.id, uid: copy.uid, seq: 0 };
        delete twin.stamp;
        // a copy is a new event of your own: nobody has answered it, and
        // whoever organised the original did not organise this one
        delete twin.organizer;
        if (twin.attendees) twin.attendees = twin.attendees.map((a) => ({ ...a, status: 'needs-action' as const }));
        while (cal.events.some((e) => e.id === twin.id)) twin.id = uid('e');
        cal.events.push(twin);
      }, t('Duplicate event'));
      ctx.toast(t('Event duplicated. Undo with ⌘Z.'));
    },
    remove: (it) => { void deleteEvent(deps, it.cal.id, it.ev, it.occ); },
    exportIcs: (it) => exportEvents(it.title, [it.ev]),
  });

  return {
    shown() { render(); },
    busy: () => overlayOpen(),
    key(e) {
      if (e.key === 'Escape') {
        if (closeTop()) return true;
        if (sideOpen) { sideOpen = false; paintChrome(); return true; }
        // the results stay up when the cursor leaves the field; Esc still clears them
        if (searching()) { closeSearch(); render(); return true; }
        return false;
      }
      if (overlayOpen() || e.defaultPrevented) return false;
      if (cursorKey(e)) return true;
      // the agenda has no grid: the arrows and the page keys change the period
      switch (e.key) {
        case 'ArrowLeft': case 'PageUp': step(-1); return true;
        case 'ArrowRight': case 'PageDown': step(1); return true;
        default: return false;
      }
    },
  };
}
