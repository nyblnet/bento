// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What a fresh shell opens with: a talk that explains itself in the place a
// talk explains things — as messages.
//
// The starter is a real document, not a tour overlay: every line below is an
// ordinary message its reader can reply to, react to or delete, so the first
// thing anyone learns is that this is a conversation they own.

import { emptyDoc, GENERAL, type Message, type TalkDoc } from './model.ts'

/** The starter's messages are written by the app, under an author id nobody
 *  else has. */
export const STARTER_AUTHOR = 'bento'

const LINES = [
  'Welcome. This file is a talk: the conversation, the viewer and the composer in one HTML file. It opens with no network, and what is written here is saved in the file itself.',
  'Write below and press **Enter**. Text takes a little markdown: `**bold**`, `*italic*`, `> quote`, `- list`, and backticks around code. Hover a message to react, reply, edit or delete.',
  'To talk with someone else, press **Share → Start live session**, then **Share → Save an invite copy…** and send them that file. Every open copy joins the same talk, end-to-end encrypted: the relay only ever carries sealed messages.',
  'Press **Save** (⌘S) to keep the conversation in this file. Delete these messages whenever you like — they are just messages.',
]

export function starterDoc(now = Date.now()): TalkDoc {
  const doc = emptyDoc('New talk')
  const general = doc.channels.find((c) => c.id === GENERAL)!
  general.topic = 'Start here'
  general.messages = LINES.map((text, i): Message => ({
    id: `m-starter-${i + 1}`, by: STARTER_AUTHOR, name: 'bento/talk', at: now + i, text,
  }))
  return doc
}
