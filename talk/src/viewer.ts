// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What belongs to the READER, not to the talk: their name, their author id,
// what they have read, which channels they muted, and what they were in the
// middle of typing.
//
// None of it is ever written into the document. Two people opening the same
// file are two readers — the same rule the suite follows for locale, theme and
// reduced motion — and a read mark saved into a shared file would tell
// everyone what one person had seen. The one exception is a reader's own
// choice: with read receipts turned on (`sharesSeen`, kept here), receipts.ts
// writes how far they have read into the talk (model.ts rule 8).
//
// Storage goes through the kernel's guarded accessors: reading `localStorage`
// can throw (blocked site data, sandboxed frames), and a preference must never
// take the conversation down with it. Everything here degrades to "not
// remembered".

import { lsGet, lsSet, lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { FUTURE_SLACK, uid, mentionsOf, type TalkDoc, type Author, type Message } from './model.ts'
import { unreadIn } from './activity.ts'

const NAME_KEY = 'bento-author' // shared with the suite's comment author name
const ID_KEY = 'bento-talk-author-id'

let memoId = ''

/** This device's author id. Minted once per browser profile; a claim, not a
 *  proof (model.ts Message.by). */
export function authorId(): string {
  if (memoId) return memoId
  memoId = lsGet(ID_KEY) ?? ''
  if (!memoId) { memoId = uid('u'); lsSet(ID_KEY, memoId) }
  return memoId
}

export const authorName = (): string => (lsGet(NAME_KEY) ?? '').trim()
export function setAuthorName(name: string): void { lsSet(NAME_KEY, name.trim().slice(0, 60)) }

export const me = (): Author => ({ by: authorId(), name: authorName() || 'Guest' })

interface Marks { read: Record<string, string>; readAt?: Record<string, number>; channel?: string; drafts?: Record<string, string>; muted?: Record<string, true>; notify?: true; starred?: Record<string, true>; receipts?: boolean }

const key = (docId: string): string => `bento-talk-view-${docId}`
const load = (docId: string): Marks => {
  const m = lsJson<Marks>(key(docId), { read: {} })
  return m && typeof m === 'object' && m.read && typeof m.read === 'object' ? m : { read: {} }
}
const save = (docId: string, m: Marks): void => { lsSetJson(key(docId), m) }

/** The id of the last message this reader has seen in a channel. */
export const lastRead = (docId: string, channelId: string): string | undefined => load(docId).read[channelId]

/** A message's time, 0 when it is none or lies further ahead than a clock can
 *  honestly be wrong: one such message would mark everything after it read. */
const clockOf = (m: Message, now: number): number =>
  typeof m.at === 'number' && Number.isFinite(m.at) && m.at <= now + FUTURE_SLACK ? m.at : 0

/**
 * The read mark to count from: the last message this reader has seen that is
 * still here. In a channel whose messages disappear, the marked message goes
 * sooner or later, and whatever came after it is still unread. The mark keeps
 * the time of the newest message seen (`readAt`), and what is newer counts.
 * undefined: nothing seen is left, so everything here is new. A mark from
 * before `readAt` was kept answers the id that is gone (nothing is called
 * unread, as ever).
 */
export function readMark(doc: TalkDoc, channelId: string): string | undefined {
  const m = load(doc.docId)
  const mark = m.read[channelId]
  const msgs = doc.channels.find((c) => c.id === channelId)?.messages ?? []
  if (mark === undefined || !msgs.length || msgs.some((x) => x.id === mark)) return mark
  const upTo = m.readAt && typeof m.readAt === 'object' && Object.hasOwn(m.readAt, channelId) ? m.readAt[channelId] : undefined
  if (typeof upTo !== 'number') return mark
  const now = Date.now()
  const first = msgs.findIndex((x) => clockOf(x, now) > upTo)
  return first < 0 ? msgs.at(-1)!.id : msgs[first - 1]?.id
}

export function markRead(doc: TalkDoc, channelId: string): void {
  const ch = doc.channels.find((c) => c.id === channelId)
  const last = ch?.messages.at(-1)?.id
  const m = load(doc.docId)
  if (!ch || !last || m.read[channelId] === last) return
  const now = Date.now()
  m.read[channelId] = last
  const at = m.readAt && typeof m.readAt === 'object' ? m.readAt : {}
  at[channelId] = ch.messages.reduce((n, x) => Math.max(n, clockOf(x, now)), 0)
  m.readAt = at
  save(doc.docId, m)
}

/**
 * Messages in a channel this reader has not seen, written by someone else.
 *
 * Counted from the read mark's POSITION, or, when its message is gone, from
 * where it was (readMark).
 */
export function unreadCount(doc: TalkDoc, channelId: string, self = authorId()): number {
  return unread(doc, channelId, self).length
}

/** How many of those unread messages mention this reader. A mention is a
 *  claim by its sender (model.ts): it earns a stronger badge, nothing else. */
export function mentionCount(doc: TalkDoc, channelId: string, self = authorId()): number {
  return unread(doc, channelId, self).filter((m) => mentionsOf(m).includes(self)).length
}

function unread(doc: TalkDoc, channelId: string, self: string): Message[] {
  const ch = doc.channels.find((c) => c.id === channelId)
  // one rule for the badges and the Activity inbox (activity.ts)
  return ch ? unreadIn(ch, readMark(doc, channelId), self) : []
}

export const rememberedChannel = (docId: string): string | undefined => load(docId).channel
export function rememberChannel(docId: string, channelId: string): void {
  const m = load(docId)
  if (m.channel === channelId) return
  m.channel = channelId
  save(docId, m)
}

export const draft = (docId: string, channelId: string): string => load(docId).drafts?.[channelId] ?? ''
export function setDraft(docId: string, channelId: string, text: string): void {
  const m = load(docId)
  const drafts = (m.drafts ??= {})
  if (text) drafts[channelId] = text.slice(0, 16_000)
  else delete drafts[channelId]
  save(docId, m)
}

/** Has this reader muted the channel? A muted channel shows no unread count
 *  (a mention of the reader still shows). Nobody else is told, and it is not
 *  in the file: muting says what one person would rather not follow. */
export const isMuted = (docId: string, channelId: string): boolean => {
  const muted = load(docId).muted
  return !!muted && typeof muted === 'object' && Object.hasOwn(muted, channelId) && muted[channelId] === true
}
export function setMuted(docId: string, channelId: string, on: boolean): void {
  const m = load(docId)
  const muted = m.muted && typeof m.muted === 'object' ? m.muted : {}
  if (on) muted[channelId] = true
  else delete muted[channelId]
  m.muted = muted
  save(docId, m)
}

/** Has this reader asked for desktop notifications (a mention of them, a
 *  reply to them, while the tab is hidden) from this talk? Off until they
 *  turn it on, in this browser only, and never in the file. */
export const notifyOn = (docId: string): boolean => load(docId).notify === true
export function setNotify(docId: string, on: boolean): void {
  const m = load(docId)
  if (on) m.notify = true
  else delete m.notify
  save(docId, m)
}

/** Everything in every channel is read (Shift+Esc). */
export function markAllRead(doc: TalkDoc): void {
  for (const c of doc.channels) markRead(doc, c.id)
}

/** Has this reader starred the channel? A starred channel is listed first,
 *  under Starred. Like mute it is the reader's: kept in this browser by
 *  `docId`, never in the file, and nobody else is told. */
export const isStarred = (docId: string, channelId: string): boolean => {
  const starred = load(docId).starred
  return !!starred && typeof starred === 'object' && Object.hasOwn(starred, channelId) && starred[channelId] === true
}
/** Every channel this reader starred, read once (the sidebar asks about each
 *  channel on every paint). */
export function starredIds(docId: string): Set<string> {
  const starred = load(docId).starred
  if (!starred || typeof starred !== 'object') return new Set()
  return new Set(Object.keys(starred).filter((id) => starred[id] === true))
}
export function setStarred(docId: string, channelId: string, on: boolean): void {
  const m = load(docId)
  const starred = m.starred && typeof m.starred === 'object' ? m.starred : {}
  if (on) starred[channelId] = true
  else delete starred[channelId]
  m.starred = starred
  save(docId, m)
}

/** Has this reader chosen to share read receipts in this talk? OFF unless
 *  they turned it on. The choice is theirs, kept in this browser by `docId`;
 *  what it shares is in the file (model.ts rule 8, receipts.ts). */
export const sharesSeen = (docId: string): boolean => load(docId).receipts === true
export function setSharesSeen(docId: string, on: boolean): void {
  const m = load(docId)
  if (on) m.receipts = true
  else delete m.receipts
  save(docId, m)
}
