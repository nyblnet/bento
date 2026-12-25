// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Small pieces the mail view is built from: icons, a dialog, a menu, date and
// size formatting, downloads, and the viewer's own settings.
//
// Everything is built with DOM APIs and textContent. Icons are drawn with
// createElementNS from path data written here; no markup string is parsed.

import { el } from './chrome.ts';
import { t, locale } from './i18n.ts';
import { wallTime, dayStart } from './search.ts';
import type { AppContext } from './ctx.ts';
import { outgoing, HeldTokenError } from './outgoing.ts';
import { bytesToBinary, type ParsedMessage } from './mime.ts';
import { fileName } from './files.ts';

// ─────────────────────────────────────────────────────────────────── icons

const PATHS: Record<string, string[]> = {
  inbox: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'],
  drafts: ['M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z', 'M13 2v7h7'],
  sent: ['M22 2 11 13', 'M22 2l-7 20-4-9-9-4 20-7z'],
  archive: ['M21 8v13H3V8', 'M1 3h22v5H1z', 'M10 12h4'],
  spam: ['M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86L7.86 2z', 'M12 8v4', 'M12 16h.01'],
  trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
  folder: ['M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'],
  tag: ['M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z', 'M7 7h.01'],
  star: ['M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z'],
  clip: ['M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48'],
  calendar: ['M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M16 2v4', 'M8 2v4', 'M3 10h18'],
  reply: ['M9 14 4 9l5-5', 'M20 20v-7a4 4 0 0 0-4-4H4'],
  replyall: ['M7 14 2 9l5-5', 'M12 14 7 9l5-5', 'M22 20v-7a4 4 0 0 0-4-4H8'],
  forward: ['M15 14l5-5-5-5', 'M4 20v-7a4 4 0 0 1 4-4h12'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35'],
  plus: ['M12 5v14', 'M5 12h14'],
  back: ['M15 18l-6-6 6-6'],
  down: ['M6 9l6 6 6-6'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
  import: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M17 8l-5-5-5 5', 'M12 3v12'],
  mail: ['M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M22 6l-10 7L2 6'],
  code: ['M16 18l6-6-6-6', 'M8 6l-6 6 6 6'],
  close: ['M18 6 6 18', 'M6 6l12 12'],
  compose: ['M12 20h9', 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z'],
  more: ['M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', 'M19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', 'M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z'],
  warn: ['M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z', 'M12 9v4', 'M12 17h.01'],
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M21 15l-5-5L5 21'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
  check: ['M20 6 9 17l-5-5'],
  print: ['M6 9V2h12v7', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v8H6z'],
  edit: ['M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z'],
  keyboard: ['M4.5 6h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z', 'M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10'],
  lock: ['M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M7 11V7a5 5 0 0 1 10 0v4'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
  bell: ['M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9', 'M13.73 21a2 2 0 0 1-3.46 0'],
  later: ['M9 14 4 9l5-5', 'M20 20v-7a4 4 0 0 0-4-4H4', 'M17 2v4', 'M15 4h4'],
  screen: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M16 11l2 2 4-4'],
  screenout: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M17 8l5 5', 'M22 8l-5 5'],
  note: ['M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5z', 'M15 3v6h6', 'M7 13h8', 'M7 17h5'],
  merge: ['M6 3v18', 'M6 9a9 9 0 0 0 9 9h3', 'M15 15l3 3-3 3'],
  person: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  mute: ['M13.73 21a2 2 0 0 1-3.46 0', 'M18.63 13A17.89 17.89 0 0 1 18 8', 'M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14', 'M18 8a6 6 0 0 0-9.33-5', 'M1 1l22 22'],
  block: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M4.93 4.93l14.14 14.14'],
  link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
  offline: ['M22.6 16.9A5 5 0 0 0 18 10h-1.3A8 8 0 0 0 9.9 5.1', 'M5 5a8 8 0 0 0 4 15h9a5 5 0 0 0 1.7-.3', 'M1 1l22 22'],
  schedule: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
};

const SVG = 'http://www.w3.org/2000/svg';

// A list draws an icon or two per row: each is built once, then copied.
const iconMade = new Map<string, SVGSVGElement>();
export function icon(name: string, size = 16): SVGSVGElement {
  const key = `${name}|${size}`;
  const made = iconMade.get(key);
  if (made) return made.cloneNode(true) as SVGSVGElement;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('mv-ico', `mv-ico-${name}`);
  for (const d of PATHS[name] ?? []) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  iconMade.set(key, svg.cloneNode(true) as SVGSVGElement);
  return svg;
}

/** A button with an icon and, optionally, a label. `tip` is its tooltip and accessible name. */
export function iconButton(name: string, tip: string, onClick: (e: MouseEvent) => void, label = ''): HTMLButtonElement {
  const b = el('button', label ? 'mv-btn' : 'mv-btn mv-iconbtn');
  b.type = 'button';
  b.append(icon(name));
  if (label) b.append(el('span', 'mv-btn-label', label));
  b.title = tip;
  b.setAttribute('aria-label', tip);
  b.addEventListener('click', onClick);
  return b;
}

export function textButton(label: string, onClick: (e: MouseEvent) => void, cls = ''): HTMLButtonElement {
  const b = el('button', `mv-btn ${cls}`.trim(), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

// ──────────────────────────────────────────────────────── dialogs and menus

/** Open overlays, innermost last. Esc closes the last one. */
const overlays: Array<() => void> = [];

/** True while a closed dialog hands focus back: that is no choice of the
 *  person's, so what gets it must not take it for one (the list's cursor). */
let returning = false;
export const focusReturning = (): boolean => returning;

export const overlayOpen = (): boolean => overlays.length > 0;

/** Close the innermost dialog or menu. False when there is none. */
export function closeTop(): boolean {
  const close = overlays[overlays.length - 1];
  if (!close) return false;
  close();
  return true;
}

export interface DialogAction {
  label: string;
  kind?: 'primary' | 'danger';
  /** return false to keep the dialog open */
  run: () => void | false;
  tip?: string;
}

export interface Dialog { box: HTMLElement; close(): void }

export function openDialog(opts: {
  title: string; cls?: string; body: Array<Node | string>; actions: DialogAction[];
  /** the label of the button that only closes; '' for none */
  cancel?: string; onClose?: () => void;
  /** asked before Esc or a press outside closes it; return false to stay open */
  mayDismiss?: () => boolean;
}): Dialog {
  const back = el('div', 'mv-overlay');
  const box = el('div', `mv-dialog ${opts.cls ?? ''}`.trim());
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', opts.title);
  const head = el('div', 'mv-dialog-head');
  head.append(el('h2', 'mv-dialog-title', opts.title));
  const body = el('div', 'mv-dialog-body');
  body.append(...opts.body);
  const foot = el('div', 'mv-dialog-foot');
  const before = document.activeElement as HTMLElement | null;
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    const i = overlays.indexOf(dismiss);
    if (i >= 0) overlays.splice(i, 1);
    back.remove();
    opts.onClose?.();
    returning = true;
    try { before?.focus?.(); } catch { /* gone */ } finally { returning = false; }
    // What had it may have been drawn anew meanwhile. Under another dialog the
    // focus must not fall through to the page behind.
    const under = Array.from(document.querySelectorAll<HTMLElement>('.mv-overlay')).at(-1);
    if (under && !under.contains(document.activeElement)) under.querySelector<HTMLElement>('button, input, textarea, select')?.focus();
  };
  const cancel = opts.cancel ?? t('Cancel');
  if (cancel) foot.append(textButton(cancel, close, 'mv-dialog-cancel'));
  for (const a of opts.actions) {
    const b = textButton(a.label, () => { if (a.run() !== false) close(); },
      a.kind === 'primary' ? 'mv-primary' : a.kind === 'danger' ? 'mv-danger' : '');
    if (a.tip) b.title = a.tip;
    foot.append(b);
  }
  box.append(head, body, foot);
  back.append(box);
  const dismiss = () => { if (!opts.mayDismiss || opts.mayDismiss()) close(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) dismiss(); });
  back.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); return; }
    // keep Tab inside the dialog
    if (e.key === 'Tab') {
      const f = Array.from(box.querySelectorAll<HTMLElement>('button, input, textarea, select, [tabindex]'))
        // a hidden control cannot take the focus, so it is not an end of the ring
        .filter((n) => !n.hasAttribute('disabled') && n.tabIndex >= 0 && n.getClientRects().length > 0);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  document.body.append(back);
  overlays.push(dismiss);
  const focus = box.querySelector<HTMLElement>('[data-autofocus]')
    ?? box.querySelector<HTMLElement>('input, textarea')
    ?? foot.querySelector<HTMLElement>('.mv-primary')
    ?? foot.querySelector<HTMLElement>('button');
  focus?.focus();
  return { box, close };
}

/** A yes/no question. */
export function confirmDialog(title: string, text: string, yes: string, run: () => void, danger = false): void {
  openDialog({ title, body: [el('p', 'mv-dialog-text', text)], actions: [{ label: yes, kind: danger ? 'danger' : 'primary', run }] });
}

export interface MenuItem {
  label: string;
  icon?: string;
  /** a colour dot (hex, already validated) */
  dot?: string;
  checked?: boolean;
  tip?: string;
  run: () => void;
}

/** A menu under `anchor`. Closes on a choice, an outside press, or Esc. */
export function openMenu(anchor: HTMLElement, items: MenuItem[], heading = ''): void {
  const menu = el('div', 'mv-menu');
  menu.setAttribute('role', 'menu');
  if (heading) menu.append(el('div', 'mv-menu-head', heading));
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    const i = overlays.indexOf(close);
    if (i >= 0) overlays.splice(i, 1);
    menu.remove();
    removeEventListener('mousedown', outside, true);
    removeEventListener('resize', close);
  };
  const outside = (e: Event) => { if (!menu.contains(e.target as Node)) close(); };
  for (const it of items) {
    const b = el('button', 'mv-menu-item');
    b.type = 'button';
    b.setAttribute('role', it.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (it.checked !== undefined) b.setAttribute('aria-checked', String(it.checked));
    if (it.dot) { const d = el('span', 'mv-dot'); d.style.background = it.dot; b.append(d); }
    else if (it.icon) b.append(icon(it.icon));
    b.append(el('span', 'mv-menu-label', it.label));
    if (it.checked) b.append(icon('check', 14));
    if (it.tip) b.title = it.tip;
    b.addEventListener('click', () => { close(); it.run(); });
    menu.append(b);
  }
  if (!items.length) menu.append(el('div', 'mv-menu-empty', t('Nothing to choose from')));
  menu.addEventListener('keydown', (e) => {
    const list = Array.from(menu.querySelectorAll<HTMLElement>('.mv-menu-item'));
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(at + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(at - 1 + list.length) % list.length]?.focus(); }
  });
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  const top = r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  overlays.push(close);
  addEventListener('mousedown', outside, true);
  addEventListener('resize', close);
  menu.querySelector<HTMLElement>('.mv-menu-item')?.focus();
}

// ───────────────────────────────────────────────────────── dates and sizes

function intlLocale(): string | undefined {
  const l = locale();
  try { return Intl.DateTimeFormat.supportedLocalesOf([l]).length ? l : undefined; } catch { return undefined; }
}

const formats = new Map<string, Intl.DateTimeFormat>();
function dateFormat(kind: string, tz: string, o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${kind}|${tz}|${locale()}`;
  let f = formats.get(key);
  if (!f) {
    try { f = new Intl.DateTimeFormat(intlLocale(), { ...o, timeZone: tz }); }
    catch { f = new Intl.DateTimeFormat(undefined, o); }
    formats.set(key, f);
  }
  return f;
}

/** Where today and this year begin and end in `tz`, worked out once per `now`:
 *  a list then dates each row by comparing numbers, not by asking Intl. */
let todayFor = { now: NaN, tz: '', d0: 0, d1: 0, y0: 0, y1: 0 };
function today(now: number, tz: string) {
  if (todayFor.now === now && todayFor.tz === tz) return todayFor;
  const w = wallTime(now, tz);
  const next = new Date(Date.UTC(w.y, w.mo - 1, w.d + 1));
  todayFor = {
    now, tz,
    d0: dayStart(w.y, w.mo, w.d, tz), d1: dayStart(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), tz),
    y0: dayStart(w.y, 1, 1, tz), y1: dayStart(w.y + 1, 1, 1, tz),
  };
  return todayFor;
}

/** A list date: the time today, the day this year, the full date before that. */
export function listDate(ms: number, tz: string, now: number): string {
  if (!(ms > 0)) return '';
  const b = today(now, tz);
  if (ms >= b.d0 && ms < b.d1) return dateFormat('time', tz, { hour: 'numeric', minute: '2-digit' }).format(ms);
  if (ms >= b.y0 && ms < b.y1) return dateFormat('day', tz, { month: 'short', day: 'numeric' }).format(ms);
  return dateFormat('date', tz, { year: 'numeric', month: 'short', day: 'numeric' }).format(ms);
}

/** A full date and time with the zone named, for a message header. */
export function fullDate(ms: number, tz: string): string {
  if (!(ms > 0)) return '';
  return dateFormat('full', tz, {
    weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(ms);
}

// One formatter per language: making an Intl.NumberFormat costs more than
// drawing the row it is for, and a list draws hundreds.
const numbers = new Map<string, Intl.NumberFormat>();
export function count(n: number): string {
  try {
    const key = locale();
    let f = numbers.get(key);
    if (!f) numbers.set(key, f = new Intl.NumberFormat(intlLocale()));
    return f.format(n);
  } catch { return String(n); }
}

const sizeFormats = new Map<string, Intl.NumberFormat>();
export function byteSize(n: number): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
  let u = 0, v = n;
  while (v >= 1000 && u < units.length - 1) { v /= 1000; u++; }
  try {
    // one formatter per shape: making one per call is what a long list pays for
    const loc = intlLocale(), digits = v < 10 && u ? 1 : 0;
    const key = `${loc ?? ''}|${u}|${digits}`;
    let f = sizeFormats.get(key);
    if (!f) {
      f = new Intl.NumberFormat(loc, { style: 'unit', unit: units[u], unitDisplay: u ? 'short' : 'long', maximumFractionDigits: digits });
      sizeFormats.set(key, f);
    }
    return f.format(v);
  } catch { return `${Math.round(v)} ${['B', 'kB', 'MB', 'GB'][u]}`; }
}

// ─────────────────────────────────────────────────────────────── downloads

/** Data an export is made from, checked (outgoing.ts); null, with a message
 *  that stays on screen, when it holds a sign-in token. */
export function exportOut<T>(ctx: AppContext, value: T, place: string): T | null {
  try {
    const out = outgoing('part', value, place);
    ctx.chrome.alert('');
    return out;
  } catch (e) {
    if (!(e instanceof HeldTokenError)) throw e;
    ctx.chrome.alert(t('Not saved. A sign-in token is in what you are saving, at {place}.', { place: e.place }));
    return null;
  }
}

/** What a message says once decoded: its source may hide it in base64 or
 *  quoted-printable, so a check of the source alone is not enough. */
export function decoded(p: ParsedMessage): unknown {
  return {
    headers: p.headers, people: [p.from, p.to, p.cc, p.bcc, p.replyTo],
    subject: p.subject, text: p.text, html: p.html, calendar: p.calendar.map((c) => c.text),
    files: [...p.attachments, ...p.inline].map((f) => ({ name: f.filename, content: bytesToBinary(f.bytes) })),
  };
}

/** Hand bytes to the browser as a file to save. Nothing is opened or rendered. */
export function download(bytes: Uint8Array, filename: string, type: string): void {
  // application/octet-stream unless the caller names a type it built itself:
  // a saved attachment must never be something the browser decides to show.
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file name made safe to save under: no path, no control or
 *  bidirectional-control characters, never empty (files.ts `fileName`). */
export function safeName(name: string, fallback: string): string {
  return fileName(name, fallback);
}

// ─────────────────────────────────────────────────────────── viewer settings

export const mem = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
/** A colour from the file, or '' when it is not a plain hex colour. */
export const hex = (c: unknown): string => (typeof c === 'string' && HEX.test(c) ? c : '');

export const LABEL_COLORS = ['#E5484D', '#F76B15', '#F5A623', '#30A46C', '#12A594', '#3E63DD', '#8E4EC6', '#D6409F', '#6F7785'];
