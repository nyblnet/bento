// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Snooze (h), Remind me if no reply (b) and Reply later (l) in the mail view:
// the time picker, the markers on a row, the three commands, and the check
// that brings conversations back when their time comes. The rules and the
// time parser are in snooze.ts (pure); this is the part with a DOM.
//
// The picker is keyboard first, like Superhuman's: type "tomorrow 9am" and
// the resolved time shows under the field as you type; Enter takes it. With
// the field empty, the arrows walk the presets and Enter takes the one lit.
//
// What a message says never reaches markup here: every string is textContent.

import './mail-snooze.css';
import { el } from './chrome.ts';
import { t, locale } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Command } from './commands.ts';
import type { Thread, ThreadIndex } from './thread.ts';
import type { MailDoc } from './model.ts';
import { holdsRemote } from './remote.ts';
import { openDialog, icon, count } from './mail-ui.ts';
import {
  parseWhen, presets, instantOf, timed, snoozeOf, remindOf, laterOf, backOf, dueWakes, applyWakes,
  setField, mineBy, type When, type Timed, type PresetId,
} from './snooze.ts';

/** A picked time as the viewer reads it: "Tue, Dec 22, 9:00 AM". */
export function whenText(w: { wall: string; tz: string }, tz: string): string {
  const ms = instantOf(w);
  const o: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  try { return new Intl.DateTimeFormat(locale(), { ...o, timeZone: tz }).format(ms); }
  catch { return new Intl.DateTimeFormat(undefined, { ...o, timeZone: 'UTC' }).format(ms); }
}

const presetName = (id: PresetId): string => ({
  later: t('Later today'), tomorrow: t('Tomorrow'), weekend: t('This weekend'), nextweek: t('Next week'),
})[id];

/**
 * The time picker. `pick` gets the chosen time; `clear`, when given, is the
 * "Unsnooze" / "Cancel reminder" button for a conversation that has one.
 */
export function openWhenPicker(o: {
  title: string; action: string; tz: string; current: Timed | null;
  pick: (w: When) => void; clear?: { label: string; run: () => void };
}): void {
  const now = Date.now();
  const field = el('input', 'mv-input ms-field');
  field.type = 'text';
  field.autocomplete = 'off';
  field.spellcheck = false;
  field.placeholder = t('Try: tomorrow 9am, mon, in 3 days, dec 24');
  field.setAttribute('aria-label', t('When'));
  field.dataset.autofocus = '';
  const said = el('div', 'ms-said');
  said.setAttribute('aria-live', 'polite');
  const list = el('div', 'ms-presets');
  list.setAttribute('role', 'listbox');
  const choices = presets(now, o.tz);
  let lit = 0;
  let parsed: When | null = null;
  let dlg: { close(): void } | null = null;

  const take = (w: When) => { dlg?.close(); o.pick(w); };
  const paintLit = () => {
    Array.from(list.children).forEach((b, i) => b.setAttribute('aria-selected', String(!field.value.trim() && i === lit)));
  };
  choices.forEach((p) => {
    const b = el('button', 'ms-preset');
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.dataset.preset = p.id;
    b.append(el('span', 'ms-preset-name', presetName(p.id)), el('span', 'ms-preset-when', whenText(p.when, o.tz)));
    b.addEventListener('click', () => take(p.when));
    list.append(b);
  });

  const read = () => {
    const text = field.value.trim();
    parsed = text ? parseWhen(text, Date.now(), o.tz) : null;
    said.classList.remove('ms-bad');
    if (!text) said.textContent = o.current ? t('Now: {when}', { when: whenText(o.current, o.tz) }) : '';
    else if (!parsed) { said.textContent = t('Not a time this understands yet'); said.classList.add('ms-bad'); }
    else if (parsed.at <= Date.now()) { said.textContent = t('{when} has passed', { when: whenText(parsed, o.tz) }); said.classList.add('ms-bad'); parsed = null; }
    else said.textContent = whenText(parsed, o.tz);
    paintLit();
  };
  const go = (): void | false => {
    if (field.value.trim()) { if (!parsed) { field.focus(); return false; } take(parsed); return false; }
    const p = choices[lit];
    if (p) take(p.when);
    return false;
  };
  field.addEventListener('input', read);
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); go(); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !field.value.trim() && choices.length) {
      e.preventDefault();
      lit = (lit + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length;
      paintLit();
    }
  });
  read();
  const actions = [{ label: o.action, kind: 'primary' as const, run: go }];
  dlg = openDialog({
    title: o.title, cls: 'ms-picker', body: [field, said, list],
    actions: o.clear ? [{ label: o.clear.label, run: () => { o.clear!.run(); } }, ...actions] : actions,
  });
}

/** The markers a row carries: why it came back, until when it is snoozed,
 *  when a reminder is due, and Reply later. */
export function snoozeMarks(th: Thread, now: number, tz: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  const pill = (cls: string, text: string, tip = '') => {
    const p = el('span', `mv-pill ms-pill ${cls}`, text);
    if (tip) p.title = tip;
    out.push(p);
  };
  const back = backOf(th);
  if (back) pill('ms-pill-back', back.why === 'remind' ? t('No reply') : back.why === 'snooze' ? t('Snoozed · back') : t('Back'));
  const s = snoozeOf(th);
  if (s && instantOf(s) > now) pill('ms-pill-snoozed', t('Snoozed · {when}', { when: whenText(s, tz) }), t('Back in the inbox then'));
  const r = remindOf(th);
  if (r) pill('ms-pill-remind', t('If no reply · {when}', { when: whenText(r, tz) }), t('Comes back then unless someone replies'));
  if (laterOf(th)) pill('ms-pill-later', t('Reply later'));
  return out;
}

/**
 * The commands and the clock. `leave` is called before a conversation drops
 * out of the list being looked at (snoozing from the inbox).
 */
export function mountSnooze(o: {
  ctx: AppContext; index: () => ThreadIndex; targets: () => Thread[]; me: () => string;
  leave: (ths: Thread[]) => void;
}): { commands: Command[]; check(): void; onlyBack(th: Thread): boolean; archiveBack(th: Thread, also?: (doc: MailDoc) => void): boolean; opened(th: Thread): void } {
  const { ctx } = o;
  const { store } = ctx;
  const ids = (...ths: Thread[]) => new Set(ths.flatMap((th) => th.items.map((it) => it.msg.id)));
  const onlyBack = (th: Thread): boolean => !!backOf(th) && !th.items.some((it) => it.folder.role === 'inbox');

  function snooze() {
    const ths = o.targets();
    if (!ths.length) return;
    const n = ths.length;
    const cur = n === 1 ? snoozeOf(ths[0]) : null;
    const any = ths.some(snoozeOf);
    const tz = ctx.viewerTz();
    openWhenPicker({
      title: t('Snooze until…'), action: t('Snooze'), tz, current: cur,
      pick: (w) => {
        o.leave(ths);
        store.commit((doc) => { setField(doc, ids(...ths), 'snooze', timed(w, Date.now())); setField(doc, ids(...ths), 'back', null); }, t('Snooze'));
        ctx.toast(ths.some(holdsRemote)
          ? t('Snoozed until {when}, while this window stays open: this mail is on your server, not in the file.', { when: whenText(w, tz) })
          : n > 1 ? t('Snoozed {n} conversations until {when}.', { n: count(n), when: whenText(w, tz) })
          : t('Snoozed until {when}.', { when: whenText(w, tz) }), true);
      },
      clear: any ? { label: t('Unsnooze'), run: () => store.commit((doc) => setField(doc, ids(...ths), 'snooze', null), t('Unsnooze')) } : undefined,
    });
  }

  function remind() {
    const ths = o.targets();
    if (!ths.length) return;
    const n = ths.length;
    const cur = n === 1 ? remindOf(ths[0]) : null;
    const any = ths.some(remindOf);
    const tz = ctx.viewerTz();
    openWhenPicker({
      title: t('Remind me if no reply by…'), action: t('Remind me'), tz, current: cur,
      pick: (w) => {
        store.commit((doc) => setField(doc, ids(...ths), 'remind', timed(w, Date.now())), t('Remind me'));
        ctx.toast(ths.some(holdsRemote)
          ? t('If no one replies by {when}, it comes back to the inbox, if this window is still open: this mail is on your server, not in the file.', { when: whenText(w, tz) })
          : t('If no one replies by {when}, it comes back to the inbox.', { when: whenText(w, tz) }));
      },
      clear: any ? { label: t('Cancel reminder'), run: () => store.commit((doc) => setField(doc, ids(...ths), 'remind', null), t('Cancel reminder')) } : undefined,
    });
  }

  function later() {
    const ths = o.targets();
    if (!ths.length) return;
    if (ths.every(laterOf)) {
      store.commit((doc) => setField(doc, ids(...ths), 'later', null), t('Done with Reply later'));
      ctx.toast(t('Taken off Reply later.'), true);
    } else {
      store.commit((doc) => setField(doc, ids(...ths.filter((th) => !laterOf(th))), 'later', { set: Date.now() }), t('Reply later'));
      ctx.toast(ths.some(holdsRemote) ? t('Put on Reply later, while this window stays open: this mail is on your server, not in the file.') : t('Put on Reply later.'), true);
    }
  }

  /** Bring back what is due. Time passing is not an undo step (store.settle). */
  function check() {
    const wakes = dueWakes(o.index(), Date.now(), mineBy(o.me()));
    if (!wakes.length) return;
    store.settle((doc) => applyWakes(doc, wakes));
    const back = new Set(wakes.filter((w) => w.then === 'back').map((w) => w.newest)).size;
    if (back) ctx.toast(back === 1 ? t('A conversation is back in your inbox.') : t('{n} conversations are back in your inbox.', { n: count(back) }));
  }
  setInterval(check, 30_000);
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });

  const cmd = (id: string, label: () => string, key: string, run: () => void): Command => ({ id, group: 'triage', label, keys: [key], view: 'mail', run });
  return {
    commands: [
      cmd('mail.snooze', () => t('Snooze'), 'h', snooze),
      cmd('mail.remind', () => t('Remind me if no reply'), 'b', remind),
      cmd('mail.later', () => t('Reply later, or done with it'), 'l', later),
    ],
    check,
    /** in the inbox only because it came back */
    onlyBack,
    /** Archive on a conversation that is in the inbox only because it came
     *  back (a reminder on mail in Sent): the marker goes, nothing moves. */
    archiveBack(th, also) {
      if (!onlyBack(th)) return false;
      o.leave([th]);
      store.commit((doc) => { setField(doc, ids(th), 'back', null); also?.(doc); }, t('Archive'));
      ctx.toast(t('Archived.'), true);
      return true;
    },
    /** Opening a conversation that came back and has mail in the inbox: it
     *  has been seen, the marker goes and it stays in the inbox. One that is
     *  in the inbox only because of its marker (a reminder on mail in Sent, a
     *  snooze on archived mail) keeps it: opening it to reply must not drop
     *  it from the inbox while it is being read. It goes with e, or a move. */
    opened(th) {
      if (backOf(th) && th.items.some((it) => it.folder.role === 'inbox')) store.settle((doc) => setField(doc, ids(th), 'back', null));
    },
  };
}

/** The sidebar's icon for each virtual list. */
export const sideIcon = (which: 'snoozed' | 'later'): SVGSVGElement => icon(which === 'snoozed' ? 'clock' : 'later');
