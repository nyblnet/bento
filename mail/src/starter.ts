// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The document a fresh file opens with: a few honest sample events
// that show what the app does. Ordinary data; delete it and it is gone.

import { emptyDoc, type MailDoc } from './model.ts';
import { starterEvents } from './calstarter.ts';

export function starterDoc(now: number, tz: string): MailDoc {
  const doc = emptyDoc();
  doc.title = 'My mail';
  if (doc.calendars[0]) {
    doc.calendars[0].tz = tz;
    doc.calendars[0].events.push(...starterEvents(now, tz));
  }
  return doc;
}
