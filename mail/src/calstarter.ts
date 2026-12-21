// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The starter calendar: a handful of events around "now", so a new file opens
// on a calendar that shows what the view can do (a series, an all-day event,
// one that spans days, one held in another zone, one with attendees).
//
// Deterministic: the same `now` and zone give the same events, ids included.
// Every start is WALL time in the event's own zone.

import type { CalEvent } from './ical.ts';
import { dayOfInstant, dowOf, ymd } from './callayout.ts';

export function starterEvents(now: number, tz: string): CalEvent[] {
  const today = dayOfInstant(now, tz);
  const monday = today - ((dowOf(today) + 6) % 7);
  // "another zone" must really be another one, wherever the viewer is
  const away = tz === 'Asia/Tokyo' ? 'America/New_York' : 'Asia/Tokyo';
  const at = (day: number, time: string) => `${ymd(day)}T${time}`;
  const ev = (n: number, over: Partial<CalEvent> & Pick<CalEvent, 'title' | 'start' | 'dur'>): CalEvent => ({
    id: `e-starter-${n}`, uid: `starter-${n}@bento.mail`, tz, allDay: false, seq: 0, ...over,
  });
  return [
    ev(1, {
      title: 'Weekly planning', start: at(monday - 28, '09:30'), dur: 'PT45M', rrule: 'FREQ=WEEKLY',
      notes: 'Every Monday at 09:30 on this clock, whatever the season does to it.',
    }),
    ev(2, { title: 'Lunch with Sam', start: at(today, '12:30'), dur: 'PT1H', location: 'Café Lumen' }),
    ev(3, {
      title: 'Design review', start: at(today + 1, '17:00'), tz: away, dur: 'PT1H',
      notes: `Held on ${away.split('/').pop()!.replace(/_/g, ' ')} time: the event keeps its own clock, and yours is shown beside it.`,
    }),
    ev(4, {
      title: 'Quarterly review', start: at(today + 2, '14:00'), dur: 'PT1H30M', location: 'Room 4',
      organizer: { addr: 'ana@example.com', name: 'Ana Ruiz' },
      attendees: [
        { addr: 'ana@example.com', name: 'Ana Ruiz', status: 'accepted' },
        { addr: 'bo@example.com', name: 'Bo Lindqvist', status: 'tentative' },
        { addr: 'chidi@example.com', name: 'Chidi Okafor', status: 'needs-action' },
      ],
    }),
    ev(5, { title: 'Mira’s birthday', start: ymd(today + 3), tz: '', dur: 'P1D', allDay: true, rrule: 'FREQ=YEARLY' }),
    ev(6, { title: 'Lisbon offsite', start: ymd(today + 8), tz: '', dur: 'P3D', allDay: true, location: 'Lisbon' }),
    ev(7, {
      title: 'Morning run', start: at(monday - 27, '07:00'), tz: '', dur: 'PT40M', rrule: 'FREQ=WEEKLY;BYDAY=TU,TH',
      notes: 'A floating event: 07:00 wherever you are.',
    }),
  ];
}
