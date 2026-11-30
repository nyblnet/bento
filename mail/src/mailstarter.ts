// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The mail a new file opens with: a handful of messages that show what the
// app does, each one real RFC 5322 source like any imported message.
//
// Deterministic for a given `now` (ids, Message-IDs and dates all derive from
// it), and every address is on a reserved example domain.

import { buildMessage, summarize, bytesToBinary, type Address } from './mime.ts';
import type { MessageFlags, StoredMessage } from './model.ts';

const ME: Address = { name: 'You', addr: 'you@example.com' };
const ANA: Address = { name: 'Ana Ruiz', addr: 'ana@example.org' };
const BEN: Address = { name: 'Ben Okafor', addr: 'ben@example.com' };
const MEI: Address = { name: 'Mei Tanaka', addr: 'mei@example.org' };
const CHIDI: Address = { name: 'Chidi Sato', addr: 'chidi@example.com' };
const HELLO: Address = { name: 'bento/mail', addr: 'hello@example.com' };

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const two = (n: number) => String(n).padStart(2, '0');

/** 20261130T150000Z */
function icalUtc(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}00Z`;
}

const utf8 = (s: string) => bytesToBinary(new TextEncoder().encode(s));

export function starterMail(now: number): { inbox: StoredMessage[]; sent: StoredMessage[] } {
  const tag = Math.floor(now / 1000).toString(36);
  let n = 0;
  const stored = (source: string, flags: MessageFlags = {}): StoredMessage => {
    const id = `m-start-${tag}-${++n}`;
    // buildMessage draws its multipart boundaries at random; name them after
    // the message instead, so the same `now` gives the same bytes.
    const seen: string[] = [];
    const raw = source.replace(/=_bento_[0-9a-f]{24}/g, (b) => {
      if (!seen.includes(b)) seen.push(b);
      return `=_bento_${id}_${seen.indexOf(b)}`;
    });
    return { id, raw, sum: summarize(raw), flags, labels: [], added: now };
  };
  const mid = (name: string, host: string) => `${name}.${tag}@${host}`;

  // ── a conversation: a question, the reply kept in Sent, and the answer
  const lisbon1 = mid('lisbon-1', 'example.org');
  const lisbon2 = mid('lisbon-2', 'example.com');
  const lisbon3 = mid('lisbon-3', 'example.org');
  const ask = stored(buildMessage({
    from: ANA, to: [ME], subject: 'Lisbon in March: which week?', date: now - 3 * DAY, messageId: lisbon1,
    text: 'Hi,\n\nThe venue can hold either the week of the 9th or the week of the 16th. The 16th is cheaper, but Ben is away until the 18th.\n\nWhich do you prefer? I need to tell them by Friday.\n\nAna\n',
  }), { seen: true, answered: true });
  const reply = stored(buildMessage({
    from: ME, to: [ANA], cc: [BEN], subject: 'Re: Lisbon in March: which week?', date: now - 3 * DAY + 5 * HOUR,
    messageId: lisbon2, inReplyTo: lisbon1, references: [lisbon1],
    text: 'The 9th. I would rather pay a little more than start without Ben.\n\nOn the earlier message, Ana Ruiz wrote:\n> The venue can hold either the week of the 9th or the week of the 16th.\n> The 16th is cheaper, but Ben is away until the 18th.\n',
  }), { seen: true });
  const answer = stored(buildMessage({
    from: ANA, to: [ME], cc: [BEN], subject: 'Re: Lisbon in March: which week?', date: now - 26 * HOUR,
    messageId: lisbon3, inReplyTo: lisbon2, references: [lisbon1, lisbon2],
    text: 'Booked: Monday the 9th to Thursday the 12th. I will send the travel details next week.\n\nAna\n',
  }));

  // ── an attachment
  const notes = stored(buildMessage({
    from: BEN, to: [ME], subject: 'Notes from Thursday', date: now - 2 * DAY - 2 * HOUR, messageId: mid('notes', 'example.com'),
    text: 'The notes are attached as a plain text file.\n\nAn attachment is never opened for you: it stays inside the message until you save it.\n\nBen\n',
    attachments: [{
      filename: 'thursday-notes.txt', type: 'text/plain',
      bytes: new TextEncoder().encode('Thursday\n\n1. Budget: approved as sent.\n2. Hiring: two interviews next week.\n3. Next meeting: the 12th, same room.\n'),
    }],
  }), { seen: true });

  // ── a short one, starred
  const dinner = stored(buildMessage({
    from: MEI, to: [ME], subject: 'Dinner on Saturday?', date: now - 20 * HOUR, messageId: mid('dinner', 'example.org'),
    text: 'We found the place with the long table. Eight o’clock, if that works for you two.\n\nMei\n',
  }), { seen: true, star: true });

  // ── a newsletter: HTML with a remote picture, a tracking pixel and a link
  //    whose text names one site while it opens another. Assembled by hand,
  //    because buildMessage writes plain text only.
  const newsDate = new Date(now - 7 * HOUR).toUTCString().replace('GMT', '+0000');
  const newsletter = stored(utf8([
    'From: The Weekly Crumb <news@example.org>',
    'To: you@example.com',
    'Subject: Five loaves worth the oven this week',
    `Date: ${newsDate}`,
    `Message-ID: <${mid('crumb', 'example.org')}>`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="crumb-boundary"',
    '',
    '--crumb-boundary',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'THE WEEKLY CRUMB',
    '',
    'Five loaves worth the oven this week: a seeded rye, a potato sourdough,',
    'a milk loaf, a focaccia and a plain white tin loaf that is better than it sounds.',
    '',
    'Manage your account: https://login.example.org/account',
    '',
    '--crumb-boundary',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<html><body style="margin:0;background:#f6f1e7">',
    '<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">',
    '<table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;font-family:Georgia,serif;color:#3b2f1e">',
    '<tr><td><img src="https://images.example.org/crumb/header.png" width="560" height="160" alt="A loaf on a wooden board"></td></tr>',
    '<tr><td style="padding:24px 32px">',
    '<h1 style="font-size:24px;margin:0 0 12px">Five loaves worth the oven this week</h1>',
    '<p style="font-size:15px;line-height:1.6">A seeded rye, a potato sourdough, a milk loaf, a focaccia, and a plain white tin loaf that is better than it sounds.</p>',
    '<p style="font-size:15px;line-height:1.6">Pictures in this message come from the sender&#39;s server, so they are not loaded until you ask. The one-pixel image that reports when you opened it is removed either way.</p>',
    '<p style="font-size:15px;line-height:1.6">Manage your account at <a href="https://login.example.org/account">www.example.com/account</a>. Links are listed under the message: this one says one site and opens another, and you are shown where it really goes first.</p>',
    '</td></tr></table>',
    '</td></tr></table>',
    '<img src="https://track.example.org/open.gif?u=you" width="1" height="1" alt="">',
    '</body></html>',
    '',
    '--crumb-boundary--',
    '',
  ].join('\r\n')));

  // ── a meeting invitation, two days out
  const start = Math.floor((now + 2 * DAY) / HOUR) * HOUR;
  const invite = stored(buildMessage({
    from: CHIDI, to: [ME, ANA], subject: 'Invitation: Quarterly planning', date: now - 3 * HOUR, messageId: mid('planning', 'example.com'),
    text: 'You are invited to Quarterly planning.\n\nWe will go through the three proposals and pick one. Agenda to follow.\n\nChidi\n',
    calendar: {
      method: 'REQUEST',
      text: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//example.com//planner//EN',
        'METHOD:REQUEST',
        'BEGIN:VEVENT',
        `UID:${mid('planning-event', 'example.com')}`,
        `DTSTAMP:${icalUtc(now - 3 * HOUR)}`,
        `DTSTART:${icalUtc(start)}`,
        `DTEND:${icalUtc(start + HOUR)}`,
        'SEQUENCE:0',
        'SUMMARY:Quarterly planning',
        'LOCATION:Room 4',
        'ORGANIZER;CN=Chidi Sato:mailto:chidi@example.com',
        'ATTENDEE;CN=You;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:you@example.com',
        'ATTENDEE;CN=Ana Ruiz;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ana@example.org',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    },
  }));

  // ── the welcome, newest so it is on top
  const welcome = stored(buildMessage({
    from: HELLO, to: [ME], subject: 'This file is your mailbox', date: now - 5 * MIN, messageId: mid('welcome', 'example.com'),
    text: [
      'Welcome to bento/mail.',
      '',
      'The file you have open is the mailbox. The messages below are stored inside it, with the app that reads them, so it opens anywhere, offline, with nothing installed and no account. Save it (the button at the top right) and the mail goes wherever the file goes.',
      '',
      'A few things to try:',
      '',
      '- Import: drop .eml or .mbox files anywhere on this window, or use Import in the sidebar. An export from another mail program works.',
      '- Search: press / and type. Try from:ana, has:attachment or is:unread.',
      '- Keys: j and k move, Enter opens, e archives, # deletes, r replies, c writes a new message.',
      '- Open "Five loaves worth the oven this week" to see how remote pictures, tracking pixels and misleading links are handled.',
      '',
      'This file has no account to send from yet. A message you write is kept in Drafts, or downloaded as a .eml file you can send from another program.',
      '',
      'These sample messages are ordinary mail: delete them when you are done.',
      '',
    ].join('\n'),
  }));

  return { inbox: [welcome, invite, newsletter, dinner, answer, notes, ask], sent: [reply] };
}
