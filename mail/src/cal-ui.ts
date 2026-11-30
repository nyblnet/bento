// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Calendar view plumbing: date and time text (always through Intl with an
// explicit zone), the zone list, and the two floating surfaces (a popover
// anchored to a control, a dialog over the view).
//
// Everything is built with DOM APIs and textContent. Event titles, places and
// zone names come from strangers' invitations and are never parsed as markup.

import { el, button } from './chrome.ts';
import { t, locale } from './i18n.ts';
import { zonedToInstant } from './ical.ts';
import { DAY_MS, dayOfInstant } from './callayout.ts';

// ─────────────────────────────────────────────────────────────── formatting

/** The locale dates and times are written in: the browser's regional one when it is the interface language, else the interface language. */
export function fmtLocale(): string {
  let ui = 'en';
  try { ui = locale(); } catch { /* engine not ready */ }
  const nav = typeof navigator !== 'undefined' && navigator.language ? navigator.language : ui;
  const pick = nav.toLowerCase().split('-')[0] === ui.toLowerCase().split('-')[0] ? nav : ui;
  try { new Intl.DateTimeFormat(pick); return pick; } catch { /* a pseudo-locale */ }
  try { new Intl.DateTimeFormat(nav); return nav; } catch { return 'en'; }
}

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const loc = fmtLocale();
  const key = loc + JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) {
    try { f = new Intl.DateTimeFormat(loc, opts); }
    catch { f = new Intl.DateTimeFormat(loc, { ...opts, timeZone: 'UTC' }); }
    if (cache.size > 400) cache.clear();
    cache.set(key, f);
  }
  return f;
}

/** "9:30 AM" on a 12-hour clock, "09:30" on a 24-hour one. */
const clock = (): Intl.DateTimeFormatOptions => ({ hour: hour12() ? 'numeric' : '2-digit', minute: '2-digit' });

/** A clock time of an instant, read in `tz`. */
export const fmtTime = (ms: number, tz: string): string => dtf({ ...clock(), timeZone: tz }).format(ms);
/** A civil day (day number) in the given parts. */
export const fmtDay = (day: number, opts: Intl.DateTimeFormatOptions): string => dtf({ ...opts, timeZone: 'UTC' }).format(day * DAY_MS);

/** Does the viewer's locale write times on a 12-hour clock? */
export function hour12(): boolean {
  return !!dtf({ hour: 'numeric', timeZone: 'UTC' }).resolvedOptions().hour12;
}

/** The label of an hour row: "9 AM" on a 12-hour clock, "09:00" on a 24-hour one. */
export function fmtHour(hour: number): string {
  const ms = hour * 3600000;
  return hour12() ? dtf({ hour: 'numeric', timeZone: 'UTC' }).format(ms) : dtf({ hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(ms);
}

/** "GMT+1" for a zone at an instant. */
export function fmtOffset(tz: string, ms: number): string {
  try {
    const part = dtf({ timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(ms).find((p) => p.type === 'timeZoneName');
    return part ? part.value : '';
  } catch { return ''; }
}

/** The short name a zone goes by: its city. */
export function zoneCity(tz: string): string {
  if (!tz) return t('Floating');
  return (tz.split('/').pop() || tz).replace(/_/g, ' ');
}

/** The weekday the locale's week starts on (0 = Sunday); Monday when the browser cannot say. */
export function localeWeekStart(): number {
  try {
    const loc = new Intl.Locale(fmtLocale()) as Intl.Locale & { getWeekInfo?: () => { firstDay?: number }; weekInfo?: { firstDay?: number } };
    const info = typeof loc.getWeekInfo === 'function' ? loc.getWeekInfo() : loc.weekInfo;
    const first = info?.firstDay;
    if (typeof first === 'number' && first >= 1 && first <= 7) return first % 7;
  } catch { /* fall through */ }
  return 1;
}

/**
 * When an event is, in every zone that matters: its own, the viewer's, and the
 * second zone when one is shown. "10:00 – 11:00 Berlin · 18:00 – 19:00 Tokyo".
 * One zone gives a bare time range.
 */
export function whenTimes(startWall: string, endWall: string, tz: string, viewerTz: string, tz2: string | null): string {
  const s = zonedToInstant(startWall, tz, viewerTz), e = zonedToInstant(endWall, tz, viewerTz);
  if (Number.isNaN(s) || Number.isNaN(e)) return '';
  const zones: string[] = [];
  for (const z of [tz, viewerTz, tz2]) if (z && !zones.includes(z)) zones.push(z);
  const home = dayOfInstant(s, zones[0]);
  const one = (z: string, named: boolean): string => {
    const range = e > s ? `${fmtTime(s, z)} – ${fmtTime(e, z)}` : fmtTime(s, z);
    const day = dayOfInstant(s, z);
    const other = day !== home ? ` (${fmtDay(day, { weekday: 'short' })})` : '';
    return named ? `${range} ${zoneCity(z)}${other}` : range;
  };
  return zones.map((z) => one(z, zones.length > 1)).join(' · ');
}

// ───────────────────────────────────────────────────────────────── zones

const RENAMED: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Kiev': 'Europe/Kyiv', 'America/Godthab': 'America/Nuuk', 'Atlantic/Faeroe': 'Atlantic/Faroe', 'Pacific/Truk': 'Pacific/Chuuk',
  'Pacific/Ponape': 'Pacific/Pohnpei', 'America/Buenos_Aires': 'America/Argentina/Buenos_Aires', 'Asia/Dacca': 'Asia/Dhaka',
};

let zoneCache: string[] | null = null;
export function allZones(): string[] {
  if (zoneCache) return zoneCache;
  let list: string[] = [];
  try {
    const f = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
    if (f) list = f('timeZone');
  } catch { list = []; }
  if (!list.length) {
    list = ['Africa/Cairo', 'Africa/Johannesburg', 'Africa/Lagos', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
            'America/Mexico_City', 'America/New_York', 'America/Sao_Paulo', 'America/Toronto', 'Asia/Dubai', 'Asia/Hong_Kong',
            'Asia/Kolkata', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/Berlin', 'Europe/London',
            'Europe/Madrid', 'Europe/Paris', 'Europe/Stockholm', 'Pacific/Auckland'];
  }
  // browsers still list some zones under names their cities gave up; offer today's name where the browser knows it
  list = list.map((z) => (RENAMED[z] && validZone(RENAMED[z]) ? RENAMED[z] : z));
  if (!list.includes('UTC')) list.push('UTC');
  list = [...new Set(list)].sort();
  zoneCache = list;
  return list;
}

export function validZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

export function deviceZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

const norm = (s: string): string => s.toLowerCase().replace(/[_/]/g, ' ');

/**
 * A searchable zone list. `extra` are rows above the zones (Floating, "this
 * device's zone"). The offset beside each zone is the one in force at `at`.
 */
export function zoneList(opts: {
  value: string;
  at: number;
  extra?: Array<{ label: string; hint?: string; value: string }>;
  onPick(value: string): void;
}): HTMLElement {
  const box = el('div', 'cal-zones');
  const search = el('input', 'cal-input cal-zone-search');
  search.type = 'search';
  search.placeholder = t('Search time zones');
  search.setAttribute('aria-label', t('Search time zones'));
  const list = el('div', 'cal-zone-list');
  list.setAttribute('role', 'listbox');
  const SHOWN = 80;
  const paint = () => {
    const q = norm(search.value.trim());
    list.replaceChildren();
    const row = (label: string, hint: string, value: string) => {
      const b = button('cal-zone-row', () => opts.onPick(value));
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(value === opts.value));
      b.dataset.zone = value;
      b.append(el('span', 'cal-zone-name', label), el('span', 'cal-zone-off', hint));
      list.append(b);
    };
    for (const x of opts.extra || []) if (!q || norm(x.label).includes(q)) row(x.label, x.hint || '', x.value);
    const zones = allZones();
    const hits = q ? zones.filter((z) => norm(z).includes(q)) : zones;
    // the current zone first, so the list opens on it
    const ordered = !q && opts.value && hits.includes(opts.value) ? [opts.value, ...hits.filter((z) => z !== opts.value)] : hits;
    for (const z of ordered.slice(0, SHOWN)) row(z.replace(/_/g, ' '), fmtOffset(z, opts.at), z);
    if (ordered.length > SHOWN) list.append(el('div', 'cal-zone-more', t('{n} more: type to search', { n: ordered.length - SHOWN })));
    if (!list.childElementCount) list.append(el('div', 'cal-zone-more', t('No time zone matches')));
  };
  search.addEventListener('input', paint);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); (list.querySelector('.cal-zone-row') as HTMLButtonElement | null)?.click(); }
  });
  paint();
  box.append(search, list);
  return box;
}

// ────────────────────────────────────────────────────── popovers and dialogs

interface Layer { node: HTMLElement; close(): void }
const layers: Layer[] = [];

/** Is a popover or dialog open? */
export const overlayOpen = (): boolean => layers.length > 0;

/** Close the top popover or dialog; false when there was none. */
export function closeTop(): boolean {
  const top = layers.at(-1);
  if (!top) return false;
  top.close();
  return true;
}

export function closeAll(): void { while (closeTop()) { /* each close pops one */ } }

function addLayer(node: HTMLElement, onClose?: () => void): () => void {
  let closed = false;
  const before = document.activeElement as HTMLElement | null;
  const layer: Layer = {
    node,
    close() {
      if (closed) return;
      closed = true;
      // anything opened above this one goes with it
      const at = layers.indexOf(layer);
      for (const above of layers.slice(at + 1).reverse()) above.close();
      layers.splice(layers.indexOf(layer), 1);
      node.remove();
      document.removeEventListener('mousedown', outside, true);
      onClose?.();
      if (before && before.isConnected) before.focus({ preventScroll: true });
    },
  };
  const outside = (e: MouseEvent) => {
    if (!node.classList.contains('cal-pop')) return;
    const target = e.target as Node;
    if (node.contains(target)) return;
    // a click inside a layer opened above this one is not "outside"
    if (layers.slice(layers.indexOf(layer) + 1).some((l) => l.node.contains(target))) return;
    layer.close();
  };
  document.addEventListener('mousedown', outside, true);
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); layer.close(); }
  });
  layers.push(layer);
  return layer.close;
}

/**
 * A popover under (or over) `anchor`. `build` fills it and gets the close
 * function. A click outside or Esc closes it.
 */
export function popover(host: HTMLElement, anchor: HTMLElement | DOMRect, cls: string,
                        build: (box: HTMLElement, close: () => void) => void, onClose?: () => void): () => void {
  const box = el('div', `cal-pop ${cls}`.trim());
  box.tabIndex = -1;
  host.append(box);
  const close = addLayer(box, onClose);
  build(box, close);
  const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
  const w = box.offsetWidth, h = box.offsetHeight;
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  let left = Math.min(r.left, vw - w - 8);
  let top = r.bottom + 4;
  if (top + h > vh - 8) top = r.top - h - 4 >= 8 ? r.top - h - 4 : Math.max(8, vh - h - 8);
  left = Math.max(8, left);
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  const first = box.querySelector('input, select, textarea, button') as HTMLElement | null;
  (first || box).focus({ preventScroll: true });
  return close;
}

/** A dialog over the view. Esc, or a click on the dimmed surround, closes it. */
export function dialog(host: HTMLElement, cls: string, label: string,
                       build: (card: HTMLElement, close: () => void) => void, onClose?: () => void): () => void {
  const back = el('div', 'cal-backdrop');
  const card = el('div', `cal-dialog ${cls}`.trim());
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', label);
  card.tabIndex = -1;
  back.append(card);
  host.append(back);
  const close = addLayer(back, onClose);
  // mousedown AND mouseup on the surround: a text selection dragged out of a
  // field must not dismiss the dialog
  let downOnBack = false;
  back.addEventListener('mousedown', (e) => { downOnBack = e.target === back; });
  back.addEventListener('click', (e) => { if (e.target === back && downOnBack) close(); });
  build(card, close);
  const first = card.querySelector('[data-autofocus]') as HTMLElement | null;
  (first || card).focus({ preventScroll: true });
  return close;
}

export interface Choice { value: string; label: string; primary?: boolean; danger?: boolean; disabled?: boolean; hint?: string }

/** Ask one question with a button per answer; null when dismissed. */
export function ask(host: HTMLElement, text: string, choices: Choice[]): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    dialog(host, 'cal-ask', text, (card, close) => {
      card.append(el('p', 'cal-ask-text', text));
      const row = el('div', 'cal-ask-row');
      for (const c of choices) {
        const b = button(`cal-btn ${c.primary ? 'm-primary' : ''} ${c.danger ? 'cal-danger' : ''}`.trim(), () => { answer = c.value; close(); });
        b.textContent = c.label;
        b.dataset.choice = c.value;
        if (c.hint) b.title = c.hint;
        if (c.disabled) b.disabled = true;
        if (c.primary) b.dataset.autofocus = '1';
        row.append(b);
      }
      const cancel = button('cal-btn', close);
      cancel.textContent = t('Cancel');
      cancel.dataset.choice = '';
      row.append(cancel);
      card.append(row);
    }, () => resolve(answer));
  });
}

/** A labelled row of a form: `<label>` text on the left, the control(s) on the right. */
export function field(label: string, ...controls: Array<HTMLElement | string>): HTMLElement {
  const row = el('div', 'cal-field');
  const lab = el('label', 'cal-label', label);
  const body = el('div', 'cal-controls');
  body.append(...controls);
  const first = body.querySelector('input, select, textarea, button') as HTMLElement | null;
  if (first) {
    if (!first.id) first.id = `cal-f${++fieldSeq}`;
    lab.htmlFor = first.id;
  }
  row.append(lab, body);
  return row;
}
let fieldSeq = 0;

export function select(options: Array<[string, string]>, value: string): HTMLSelectElement {
  const s = el('select', 'cal-input');
  for (const [v, label] of options) {
    const o = el('option', '', label);
    o.value = v;
    s.append(o);
  }
  s.value = value;
  return s;
}

/** Offer a file made in the page as a download. Nothing leaves the machine. */
export function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a');
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
