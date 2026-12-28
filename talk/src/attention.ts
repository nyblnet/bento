// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What asks for the reader's attention, decided without a DOM: the tab
// title's prefix, the app badge, and which newly arrived message earns a
// desktop notification and in which words. attentionui.ts puts these on
// screen; scripts/test-talk-attention.ts holds them.
//
// ALL OF IT IS THE READER'S. Counts come from the read marks in viewer.ts
// (this browser, by docId) and nothing here is written into the talk.
//
// THE TITLE FOLLOWS SLACK, not Discord. "(N) " when N unread messages mention
// you, else "* " when anything unread waits in a channel you did not mute,
// else nothing. A number for every unread message in a busy talk is a number
// that is never zero and soon ignored; a number only for what names you is one
// worth looking at, and a mark says "something new" without asking. Discord's
// count is the same idea (mentions only); Slack's star adds the quiet "there is
// more", which is what a muted channel must never trigger. A mention in a muted
// channel still counts, as its badge in the sidebar still shows (viewer.ts).
//
// A SEALED TALK SAYS NOTHING. The tab title stays the neutral "bento/talk"
// (as the saved file's own <title> does), no badge is set, and a notification
// reads "New mention" / "New reply" under "bento/talk" with no name, channel
// or text. A notification leaves the page: the system keeps it in its own
// history, shows it on a locked screen and mirrors it to other devices, out of
// reach of the password the talk's holder chose. That it arrived at all is the
// least it can say and still be useful.

import { plain } from './md.ts'
import { mentionsOf, type Channel, type Message, type TalkDoc } from './model.ts'

export interface Counts {
  /** unread messages by others, in channels the reader did not mute */
  unread: number
  /** unread messages that mention the reader, in every channel */
  mentions: number
}

/** What the counts need to know about the reader, per channel. */
export interface ReaderMarks {
  unread(channelId: string): number
  mentions(channelId: string): number
  muted(channelId: string): boolean
}

/**
 * The reader's counts over the whole talk. `reading` is the channel the reader
 * is looking at right now (on screen, scrolled to the end, the tab visible):
 * it counts nothing, as its sidebar badge does not.
 */
export function countAttention(channels: readonly Pick<Channel, 'id'>[], marks: ReaderMarks, reading: string | null = null): Counts {
  const out: Counts = { unread: 0, mentions: 0 }
  for (const c of channels) {
    if (c.id === reading) continue
    out.mentions += marks.mentions(c.id)
    if (!marks.muted(c.id)) out.unread += marks.unread(c.id)
  }
  return out
}

/** The tab title's prefix: "(N) " for mentions, "* " for anything else. */
export function titlePrefix(c: Counts): string {
  if (c.mentions > 0) return `(${c.mentions > 99 ? '99+' : c.mentions}) `
  return c.unread > 0 ? '* ' : ''
}

/** The tab's title. Sealed: the neutral name and nothing else. */
export function tabTitle(talkTitle: string, c: Counts, sealed: boolean): string {
  if (sealed) return 'bento/talk'
  return `${titlePrefix(c)}${talkTitle} — bento/talk`
}

/** The app badge (an installed app's dock or taskbar icon): a number for
 *  mentions, a plain mark for other unread, none when there is nothing or the
 *  talk is sealed. */
export function badgeOf(c: Counts, sealed: boolean): number | 'mark' | null {
  if (sealed) return null
  if (c.mentions > 0) return c.mentions
  return c.unread > 0 ? 'mark' : null
}

// ─────────────────────────────────────────────────────────── notifications

export type Why = 'mention' | 'reply'

/** Why a message is for this reader: it mentions them, or answers one of
 *  theirs. Both are claims by the copy that sent it (model.ts), which is all a
 *  notification needs: it changes nothing but what is shown. */
export function whyFor(ch: Channel, m: Message, self: string): Why | null {
  if (!self || m.by === self) return null
  if (mentionsOf(m).includes(self)) return 'mention'
  if (m.re) {
    const parent = ch.messages.find((x) => x.id === m.re)
    if (parent && parent.by === self) return 'reply'
  }
  return null
}

/** How many of a channel's newest messages are looked at for arrivals. */
const TAIL = 50
/** A message the sender says is older than this is history arriving, not news. */
export const STALE_MS = 15 * 60_000

/**
 * The messages that arrived since the last look. The first look only learns
 * what is there: opening a talk is not news. Only each channel's newest TAIL
 * messages are looked at, so a long talk costs the same on every change.
 */
export class Arrivals {
  private seen = new Set<string>()
  private primed = false

  take(doc: TalkDoc): Array<{ channel: Channel; message: Message }> {
    const out: Array<{ channel: Channel; message: Message }> = []
    for (const channel of doc.channels) {
      const tail = channel.messages.slice(-TAIL)
      for (const message of tail) {
        if (this.seen.has(message.id)) continue
        this.seen.add(message.id)
        if (this.primed) out.push({ channel, message })
      }
    }
    this.primed = true
    return out
  }
}

export interface NoticeIn {
  why: Why
  sealed: boolean
  /** the sender's name, as their copy wrote it */
  name: string
  text: string
  /** how many files the message carries */
  files: number
  channelName: string
  talkTitle: string
}

/** The words that are this app's, already said in the reader's language. */
export interface NoticeWords {
  mention: string
  reply: string
  /** for a message that is only files: "{n} file(s)" said */
  files: (n: number) => string
}

/**
 * One line of someone else's text, never longer than `max` characters.
 *
 * A system notification draws its title and body as ONE run of text, the
 * sender's name glued to the message: a name holding a right-to-left override
 * (U+202E) or an unclosed isolate would turn the rest of the line around, so
 * "Ana: pay 100" could read as something else. Those direction controls are
 * dropped (the in-page list keeps each name in its own element, notifications
 * cannot). And the cut counts code points, never halving an emoji into a lone
 * surrogate; a half left by md.ts `plain`'s own cut goes too.
 */
const oneLine = (s: string, max: number): string => {
  const flat = String(s ?? '')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replace(/\s+/g, ' ').trim()
  const cps = Array.from(flat)
  return cps.length > max ? cps.slice(0, max - 1).join('') + '…' : flat
}

/**
 * A notification's title and body. Plain text only: the body is the sender's
 * name and the message with its markdown marks dropped (md.ts `plain`), cut
 * short. A system notification shows text as text, and nothing here builds
 * markup either. Sealed: neutral words only (see the head of this file).
 */
export function noticeOf(n: NoticeIn, w: NoticeWords): { title: string; body: string } {
  if (n.sealed) return { title: 'bento/talk', body: n.why === 'mention' ? w.mention : w.reply }
  const who = oneLine(n.name, 60) || '?'
  const gist = oneLine(plain(n.text, 160), 160) || (n.files > 0 ? w.files(n.files) : '')
  const where = oneLine('#' + n.channelName, 60)
  const talk = oneLine(n.talkTitle, 60)
  return { title: talk ? `${where} — ${talk}` : where, body: gist ? `${who}: ${gist}` : who }
}

/** One notification per channel on screen at a time: a newer one replaces it. */
export const noticeTag = (docId: string, channelId: string): string => `bento-talk ${docId} ${channelId}`
