// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// How the view says WHEN: day dividers, a message's time, "last reply …".
//
// Every time it is given is a peer's claim (model.ts timeOf). A number a Date
// cannot hold — 1e300, -1e300, anything past ±8.64e15 — or one that is not a
// number at all, as a live op can deliver before any repair, is "unknown":
// shown as such, never formatted. Formatting one would throw (toISOString) or
// print "Invalid Date", and one such message would stop the whole channel from
// being drawn for everyone who has the talk. The stored value is not touched.

import { t } from './i18n.ts'
import { timeOf } from './model.ts'

/** The local calendar day of a time, as a key; '' for an unknown time. */
export function dayKey(at: unknown): string {
  const v = timeOf(at)
  if (!v) return ''
  const d = new Date(v)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/** "Today", "Yesterday" or a short date; "Unknown time" for an unknown one. */
export function dayLabel(at: unknown): string {
  const v = timeOf(at)
  if (!v) return t('Unknown time')
  const d = new Date(v)
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (dayKey(v) === dayKey(today.getTime())) return t('Today')
  if (dayKey(v) === dayKey(yesterday.getTime())) return t('Yesterday')
  // a year before 1 is written with its era: without it, 1 BC and AD 2 would
  // both read as a bare positive year
  return d.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
    era: d.getFullYear() < 1 ? 'short' : undefined,
  })
}

/** The local time of day; '' for an unknown time. */
export const clock = (at: unknown): string => {
  const v = timeOf(at)
  return v ? new Date(v).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''
}

/** Day and time in one, for a list away from the day dividers (search, pins,
 *  a thread's last reply). */
export const stamp = (at: unknown): string =>
  timeOf(at) ? (dayLabel(at) + ' ' + clock(at)).trim() : t('Unknown time')

/** A message's `<time>`: its clock, with the full moment as its machine value
 *  and tip, or "Unknown time" and neither. */
export function timeEl(at: unknown, cls: string): HTMLTimeElement {
  const tm = document.createElement('time')
  tm.className = cls
  const v = timeOf(at)
  tm.textContent = v ? clock(v) : t('Unknown time')
  if (v) { const d = new Date(v); tm.dateTime = d.toISOString(); tm.title = d.toLocaleString() }
  return tm
}
