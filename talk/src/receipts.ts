// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Read receipts, OPT-IN (model.ts rule 8). Pure functions over the document:
// the rigs run them directly, seenui.ts runs them inside store.commit().
//
// THE BARGAIN, which the UI says in words:
//   · OFF by default. Nothing is written for a reader who did not turn it on.
//   · A reader who turns it on writes how far they have read, one key per
//     channel, and sees how far the others who share have read. A reader who
//     does not share sees nobody's (reciprocity, as in Signal).
//   · Turning it off deletes this reader's keys from the talk. Copies of the
//     file saved before that keep them: the receipts are in the file.
//
// `seen` is whatever a peer wrote: a key can name anyone's author id and any
// message, exactly as a message's `by` can. Reading it assumes nothing, and a
// receipt changes only what is drawn, never what anyone may do.
//
// ONE KEY PER (channel, reader): `"<channelId> <authorId>"`. Two people
// reading at the same moment write two keys, and the map merges per key
// (docclass.ts DOC_MAPS), so neither loses theirs. One reader on two devices
// is two author ids, and so two keys.

import { people, type Author, type Seen, type TalkDoc } from './model.ts'

/** A reader's receipts are written at most this often per channel. The
 *  newest one waits, so the last thing read is the one that lands. */
export const SEEN_EVERY = 10_000

/** Longest name a receipt keeps. */
const MAX_NAME = 60

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/** An id a key can be made of: no space (the separator), not empty. */
const keyable = (id: string): boolean => typeof id === 'string' && !!id && !id.includes(' ')

export const seenKey = (channelId: string, by: string): string => `${channelId} ${by}`

// Controls, bidi overrides and the byte-order mark: a name is one line of
// text that cannot turn what follows it around.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** A name as a receipt stores and shows it: one line, nothing invisible, not
 *  endless. Still a peer's text: it goes on screen with textContent. */
export function seenName(v: unknown): string {
  const s = (typeof v === 'string' ? v : '').replace(/[\r\n\t]+/g, ' ').replace(UNSEEN, '').trim()
  return [...s].slice(0, MAX_NAME).join('')
}

/** One stored receipt as this build reads it, or undefined when it is not one. */
export function readSeen(v: unknown): Seen | undefined {
  if (!isObj(v) || typeof v.m !== 'string' || !v.m) return undefined
  // a time a Date cannot hold is unknown, not shown as one
  const at = typeof v.at === 'number' && Math.abs(v.at) <= 8.64e15 ? v.at : 0
  const name = seenName(v.name)
  return name ? { m: v.m, at, name } : { m: v.m, at }
}

/** This reader's receipt in a channel, as stored. */
export function mySeen(doc: TalkDoc, channelId: string, by: string): Seen | undefined {
  const map = doc.seen
  const k = seenKey(channelId, by)
  return isObj(map) && Object.hasOwn(map, k) ? readSeen(map[k]) : undefined
}

/**
 * Record that `who` has read `channelId` up to `messageId`. False, and nothing
 * written, when the message is not in that channel, an id cannot be a key, or
 * the receipt already says so. The caller decides WHETHER to write (opted in,
 * not a locked copy, not too soon: `seenWait`); this decides what.
 */
export function writeSeen(doc: TalkDoc, channelId: string, who: Author, messageId: string, now = Date.now()): boolean {
  if (!keyable(channelId) || !keyable(who.by)) return false
  const ch = doc.channels.find((c) => c.id === channelId)
  if (!ch || !ch.messages.some((m) => m.id === messageId)) return false
  if (mySeen(doc, channelId, who.by)?.m === messageId) return false
  if (doc.seen !== undefined && !isObj(doc.seen)) delete doc.seen
  const map = (doc.seen ??= {})
  const name = seenName(who.name)
  map[seenKey(channelId, who.by)] = name ? { m: messageId, at: now, name } : { m: messageId, at: now }
  return true
}

/** Remove every receipt of `by`, in every channel (turning receipts off).
 *  Returns how many went. */
export function clearSeen(doc: TalkDoc, by: string): number {
  const map = doc.seen
  if (!isObj(map) || !keyable(by)) return 0
  const tail = ' ' + by
  let n = 0
  for (const k of Object.keys(map)) {
    if (!k.endsWith(tail) || k.length === tail.length) continue
    // a channel id has no space, so `k` is exactly "<channel> <by>"
    if (k.slice(0, -tail.length).includes(' ')) continue
    delete map[k]
    n++
  }
  if (!Object.keys(map).length) delete doc.seen
  return n
}

/**
 * Receipts whose CHANNEL is known to be deleted are removed. A channel's own
 * delete takes its keys (model.ts deleteChannel); this catches a receipt that
 * raced that delete. `gone` decides, as for pins: a channel that is merely
 * not here may still be on its way.
 */
export function dropDanglingSeen(doc: TalkDoc, gone: (channelId: string) => boolean): number {
  const map = doc.seen
  if (!isObj(map)) return 0
  const here = new Set(doc.channels.map((c) => c.id))
  let n = 0
  for (const k of Object.keys(map)) {
    const at = k.indexOf(' ')
    if (at <= 0) continue
    const ch = k.slice(0, at)
    if (!here.has(ch) && gone(ch)) { delete map[k]; n++ }
  }
  return n
}

/** One reader's receipt in a channel, resolved against the messages here. */
export interface Reader {
  by: string
  /** the name to show: the receipt's, else the newest they wrote under, else '' */
  name: string
  /** the message they had read up to, and its place in the channel */
  m: string
  index: number
  at: number
}

/** Every receipt in a channel whose message is here, newest receipt first
 *  (ties by author id, so every copy lists them in one order). A receipt for
 *  a message that is not here (deleted, or not arrived) says nothing yet. */
export function readersOf(doc: TalkDoc, channelId: string): Reader[] {
  const map = doc.seen
  const ch = doc.channels.find((c) => c.id === channelId)
  if (!isObj(map) || !ch) return []
  const index = new Map<string, number>()
  ch.messages.forEach((m, i) => index.set(m.id, i))
  const pre = channelId + ' '
  let names: Map<string, string[]> | undefined
  const out: Reader[] = []
  for (const k of Object.keys(map)) {
    if (!k.startsWith(pre)) continue
    const by = k.slice(pre.length)
    if (!keyable(by)) continue
    const s = readSeen(map[k])
    const i = s && index.get(s.m)
    if (!s || i === undefined) continue
    const name = s.name || seenName((names ??= people(doc)).get(by)?.at(-1))
    out.push({ by, name, m: s.m, index: i, at: s.at })
  }
  return out.sort((a, b) => b.at - a.at || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0))
}

/** The readers who have read a message: their receipt is at it or after it.
 *  `self` is left out (you know what you have read). */
export function seenBy(doc: TalkDoc, channelId: string, messageId: string, self = ''): Reader[] {
  const ch = doc.channels.find((c) => c.id === channelId)
  const at = ch ? ch.messages.findIndex((m) => m.id === messageId) : -1
  if (at < 0) return []
  return readersOf(doc, channelId).filter((r) => r.index >= at && r.by !== self)
}

/** How long to wait before the next receipt in a channel may be written, given
 *  when the last one was (undefined: never). 0 means now. */
export function seenWait(last: number | undefined, now: number): number {
  if (last === undefined) return 0
  const left = last + SEEN_EVERY - now
  return left > 0 ? left : 0
}
