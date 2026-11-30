// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The document a fresh file opens with: a few honest sample messages and
// events that show what the app does. Ordinary data; delete it and it is gone.

import { emptyDoc, type MailDoc } from './model.ts';
import { starterMail } from './mailstarter.ts';
import { starterEvents } from './calstarter.ts';

export function starterDoc(now: number, tz: string): MailDoc {
  const doc = emptyDoc();
  doc.title = 'My mail';
  const mail = starterMail(now);
  const put = (role: string, list: typeof mail.inbox) => {
    const f = doc.folders.find((x) => x.role === role);
    if (f) f.messages.push(...list);
  };
  put('inbox', mail.inbox);
  put('sent', mail.sent);
  if (doc.calendars[0]) {
    doc.calendars[0].tz = tz;
    doc.calendars[0].events.push(...starterEvents(now, tz));
  }
  return doc;
}
