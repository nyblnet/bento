// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Send later's times (sendlater.ts), pure: no DOM, so the node rig
// (scripts/test-mail-jmap.ts) works them out the same way the picker does.
// All in the viewer's zone; a preset is recomputed when it is picked.

import { t } from './i18n.ts';
import { zonedToInstant, instantToWall } from './ical.ts';
import { dayOfInstant, dowOf, ymd } from './callayout.ts';

export const LATER_MORNING = '08:00';

export interface LaterPreset { id: 'hour' | 'tomorrow' | 'monday'; label: string; at: number }

/** The presets at `now` in zone `tz`: in an hour (to the minute), tomorrow at
 *  8:00, and the next Monday at 8:00 (a week on, when today is Monday). */
export function laterPresets(now: number, tz: string): LaterPreset[] {
  const today = dayOfInstant(now, tz);
  const ahead = (7 + 1 - dowOf(today)) % 7 || 7;
  const at8 = (day: number): number => zonedToInstant(`${ymd(day)}T${LATER_MORNING}`, tz, tz);
  const out: LaterPreset[] = [
    { id: 'hour', label: t('In 1 hour'), at: Math.ceil((now + 3600000) / 60000) * 60000 },
    { id: 'tomorrow', label: t('Tomorrow 8:00'), at: at8(today + 1) },
  ];
  // on a Sunday, Monday 8:00 IS tomorrow 8:00: offered once, not twice
  if (ahead !== 1) out.push({ id: 'monday', label: t('Monday 8:00'), at: at8(today + ahead) });
  return out;
}

/** Why `at` cannot be asked for, or '' when it can: the server holds mail up
 *  to `maxSeconds` ahead of `now`. */
export function laterProblem(at: number, now: number, maxSeconds: number): '' | 'past' | 'far' | 'invalid' {
  if (!Number.isFinite(at)) return 'invalid';
  if (at <= now + 60000) return 'past';
  if (at - now > maxSeconds * 1000) return 'far';
  return '';
}

/** A datetime-local value ('YYYY-MM-DDTHH:MM') for instant `ms` in `tz`. */
export function wallValue(ms: number, tz: string): string {
  return instantToWall(ms, tz).slice(0, 16);
}

/** How far ahead a server holds mail, in words. */
export function holdLimit(seconds: number): string {
  if (seconds >= 2 * 86400) return t('{n} days', { n: Math.floor(seconds / 86400) });
  if (seconds >= 2 * 3600) return t('{n} hours', { n: Math.floor(seconds / 3600) });
  return t('{n} minutes', { n: Math.max(1, Math.floor(seconds / 60)) });
}
