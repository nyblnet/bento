// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What in the talk is FOR THIS READER: the Activity inbox and All unreads.
//
// Pure functions over the document, the reader's author id and the reader's
// read marks. Nothing here is stored: an activity item is computed from `re`,
// `mentions` and the thread walk (model.ts threadRoots), and whether it is
// unread comes from the read marks viewer.ts keeps in the browser. Two people
// opening one file get two different inboxes, and the file learns nothing.
//
// Everything a message holds is a peer's claim (model.ts): a mention, a `re`
// and an author id each change only what this reader is SHOWN. The walk
// assumes nothing of them: a parent that is not here, a `re` that names the
// message itself and a hand-made cycle all resolve, and resolve the same way
// on every replica, so the list is the same list for the same inputs.

import { threadRoots, mentionsOf, type TalkDoc, type Channel, type Message } from './model.ts'

/** Why a message is in this reader's inbox, strongest first. */
export type ActivityKind = 'mention' | 'reply' | 'thread'
export const ACTIVITY_KINDS: readonly ActivityKind[] = ['mention', 'reply', 'thread']

export interface ActivityItem {
  channel: Channel
  message: Message
  /** every reason it is here, in ACTIVITY_KINDS order; never empty */
  kinds: ActivityKind[]
  /** the root of the thread it answers, when it is a reply (not a root) */
  root?: string
  /** after this reader's read mark in its channel */
  unread: boolean
}

/** The reader: who they are and what they have read and muted. */
export type ReadMark = (channelId: string) => string | undefined
export type Muted = (channelId: string) => boolean

/**
 * The messages of a channel this reader has not seen, written by someone else.
 * THE unread rule (viewer.ts counts with it too): counted from the read mark's
 * POSITION. No mark yet: every message by someone else. A mark whose message
 * was since deleted: nothing, because the alternative is every old message
 * lighting up at once.
 */
export function unreadIn(ch: Channel, mark: string | undefined, self: string): Message[] {
  if (!ch.messages.length) return []
  if (mark === undefined) return ch.messages.filter((m) => m.by !== self)
  const at = ch.messages.findIndex((m) => m.id === mark)
  if (at < 0) return []
  return ch.messages.slice(at + 1).filter((m) => m.by !== self)
}

const when = (m: Message): number => (typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : 0)

/**
 * This reader's activity, newest first: the messages by someone else that
 * mention them, that reply to a message of theirs, or that answer a thread
 * they wrote in (its root or a reply).
 *
 * A muted channel brings only what mentions the reader, as its badge does
 * (viewer.ts). Order is the sender's clock, newest first; ties go by the
 * channel's place in the talk and then the message's (later first), so it
 * never depends on the order the inputs were built in.
 */
export function activity(doc: TalkDoc, me: string, lastRead: ReadMark, muted: Muted = () => false, limit = Infinity): ActivityItem[] {
  const out: Array<ActivityItem & { c: number; i: number }> = []
  if (!me) return []
  doc.channels.forEach((channel, c) => {
    const msgs = Array.isArray(channel.messages) ? channel.messages : []
    if (!msgs.length) return
    const byId = new Map<string, Message>()
    for (const m of msgs) if (!byId.has(m.id)) byId.set(m.id, m)
    const roots = threadRoots(channel)
    // the threads this reader wrote in: the root of each message of theirs
    const mine = new Set<string>()
    for (const m of msgs) if (m.by === me) mine.add(roots.get(m.id) ?? m.id)
    const unread = new Set(unreadIn(channel, lastRead(channel.id), me))
    const hush = muted(channel.id)
    msgs.forEach((message, i) => {
      if (message.by === me) return
      const kinds: ActivityKind[] = []
      if (mentionsOf(message).includes(me)) kinds.push('mention')
      const parent = typeof message.re === 'string' ? byId.get(message.re) : undefined
      if (parent && parent !== message && parent.by === me) kinds.push('reply')
      const root = roots.get(message.id)
      const reply = root !== undefined && root !== message.id
      if (reply && mine.has(root)) kinds.push('thread')
      if (!kinds.length) return
      if (hush && !kinds.includes('mention')) return
      out.push({ channel, message, kinds, ...(reply ? { root } : {}), unread: unread.has(message), c, i })
    })
  })
  out.sort((a, b) => when(b.message) - when(a.message) || a.c - b.c || b.i - a.i)
  return out.slice(0, limit).map(({ c: _c, i: _i, ...item }) => item)
}

/** How many of this reader's activity items are unread: the sidebar's count. */
export const activityCount = (doc: TalkDoc, me: string, lastRead: ReadMark, muted?: Muted): number =>
  activity(doc, me, lastRead, muted).filter((x) => x.unread).length

export interface ChannelUnread {
  channel: Channel
  /** how many messages are unread here (in a muted channel: the mentions) */
  count: number
  /** how many of them mention the reader */
  mentions: number
  /** the first few of them, oldest first, as the channel shows them */
  first: Message[]
}

/**
 * All unreads: each channel with something this reader has not seen, in the
 * talk's channel order, with its first `n` unread messages. A muted channel is
 * listed only for what mentions the reader, and then with those alone.
 */
export function allUnreads(doc: TalkDoc, me: string, lastRead: ReadMark, muted: Muted = () => false, n = 3): ChannelUnread[] {
  const out: ChannelUnread[] = []
  for (const channel of doc.channels) {
    if (!Array.isArray(channel.messages)) continue
    let list = unreadIn(channel, lastRead(channel.id), me)
    const mentions = list.filter((m) => mentionsOf(m).includes(me)).length
    if (muted(channel.id)) list = list.filter((m) => mentionsOf(m).includes(me))
    if (!list.length) continue
    out.push({ channel, count: list.length, mentions, first: list.slice(0, Math.max(0, n)) })
  }
  return out
}
