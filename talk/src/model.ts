// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The bento/talk document model. THIS IS THE FORMAT.
//
// One file is one talk: a set of channels with one membership, and the
// messages. The JSON below is what sits in `#bento-doc`, what a saved file
// keeps, and what the sync engine merges (sync/crdt.ts binds the shape:
// `channels` are parent nodes, `messages` child nodes, `text` the merged text).
//
// THREE RULES THE SHAPE FOLLOWS.
//
// 1. A message's `text` is PLAIN TEXT. It is never HTML and is never parsed as
//    HTML; md.ts turns a small markdown subset into nodes built from text. A
//    feature that wants richer content adds a typed field, never markup.
//
// 2. Nothing about the VIEWER is here: what someone has read, which channel
//    they had open, their draft and their display name are theirs (viewer.ts),
//    exactly as locale and theme are. Two people opening one file are two
//    readers. ONE opt-in exception, rule 8.
//
// 3. Reactions are a doc-level MAP, one key per (message, emoji, person), and
//    not a field of the message. As a message field they would be one
//    last-writer-wins value, and two people reacting to the same message at the
//    same moment would lose one of the two. As map keys both survive.
//
// 4. Pins follow rule 3 for the same reason: a doc-level MAP keyed by message
//    id, so two people pinning different messages at the same moment both keep
//    theirs. A pin is the talk's (everyone sees it). What a reader MUTED is
//    rule 2's: theirs, and never here.
//
// 5. Votes follow rule 3 as well. A poll is a typed field of its message
//    (`poll`, fixed once posted); the votes are a doc-level MAP, one key per
//    (message, option, person), so two people voting at the same moment both
//    keep theirs. A vote is a claim, exactly as a reaction is.
// 6. A channel may say its messages DISAPPEAR (`ttl`). That is a rule every
//    copy applies to the document itself, not a filter on what is shown: a
//    message older than its channel's ttl is deleted (expire()), so no saved
//    file or copy holds it (docs/DECISIONS.md "disappearing messages").
// 7. An ARCHIVED channel is the talk's too, and a field of the channel
//    (`archived: { by, at }`), not a map: the engine already keeps a channel's
//    props one register per key, and an archive is one fact about one channel.
//    A post racing an archive is a child node beside a prop, so both land.
//    What a reader STARRED is rule 2's (viewer.ts).
// 8. Read receipts are rule 2's exception, and only for a reader who CHOSE to
//    share them (receipts.ts): a doc-level MAP `seen`, one key per (channel,
//    reader), `"<channelId> <authorId>"` → `{ m, at }`, the newest message that
//    reader has seen there. One key per reader per channel, so two people
//    reading at once never write the same key. Nothing is written for a
//    reader who did not opt in, and opting out deletes their keys. Like
//    `by`, a key's author id is a CLAIM by the copy that wrote it.
//
// Formats are additive (docs/PLATFORM.md §3): every key this build does not
// know is kept through load and save.

import { STAND_IN } from '../../kernel/src/sync/crdt.ts'
import type { CollabCreds, BlobRef } from '../../kernel/src/sync/crdt.ts'
import { DOC_MAPS } from './docclass.ts'
import { parse as parseMd, type Inline } from './md.ts'
import { parseQuery, isEmpty, fold, dayOf, dayPasses, nameMatches, matchRanges, type Query } from './query.ts'

export const FORMAT = 'bento/talk'
export const VERSION = 1

export interface Message {
  id: string
  /** Who wrote it: a per-device author id. A CLAIM, not a proof — nothing
   *  checks it yet, so nothing may rely on it for access. */
  by: string
  /** The author's display name when it was written. */
  name: string
  /** Sender's clock, ms since the epoch. Shown; never used to order. */
  at: number
  text: string
  /** The id of the message this replies to, in the same channel. */
  re?: string
  /** When it was last edited (sender's clock). */
  edited?: number
  /** The author ids (`by`) this message mentions; its text keeps a plain
   *  `@Name`. CLAIMS, exactly as `by` is: nothing may grant access on them. */
  mentions?: string[]
  /** The files this message carries. A file is a NAME and a pointer: its bytes
   *  are in the document's asset pool under `key`, never in the message. */
  files?: FileRef[]
  /** Set on a message brought in by *Import history…* (import.ts): which
   *  messenger's export it came from. Its `by`, `name` and `at` are what that
   *  export said, and `by` is a synthetic `imp-…` id, never a local one. */
  imported?: { from: string }
  /** A poll this message asks. Its `text` carries the question too, as plain
   *  text, so a build that does not know polls still shows something. Fixed
   *  once posted: an edit changes `text` only. See rule 5. */
  poll?: Poll
  [extra: string]: unknown
}

/** A poll as a message carries it. Every field is what the sending copy
 *  wrote: read it through pollOf(), never directly. */
export interface Poll {
  q: string
  /** 2 to MAX_POLL_OPTIONS, each at most MAX_POLL_OPTION characters. A vote
   *  names an option by its INDEX here, which is why the list never changes. */
  options: string[]
  /** more than one option per person */
  multi?: boolean
  [extra: string]: unknown
}

/** One attached file. Every field is whatever the sending copy wrote: the name
 *  is text (never markup, never a path), the type and the size are claims. */
export interface FileRef {
  /** names an entry of `TalkDoc.assets`, which holds the bytes as a data: URI */
  key: string
  name: string
  mime: string
  size: number
  [extra: string]: unknown
}

export interface Channel {
  id: string
  name: string
  topic?: string
  /** Disappearing messages: a message older than this many ms is deleted from
   *  the talk (rule 6). Absent means off. */
  ttl?: number
  /** The last change to `ttl`: the value it set (0 for off), who made it (an
   *  author id: a CLAIM, as `Message.by` is) and when (their clock). ONE
   *  value, so the engine merges it as one register: who, when and what never
   *  come from different people's changes. Shown, never obeyed. */
  ttlSet?: TtlSet
  messages: Message[]
  /** Archived: out of the channel list, read-only on screen, everything kept.
   *  A CLAIM of who did it, as `Pin.by` is. See rule 7. */
  archived?: Archive
  [extra: string]: unknown
}

/** Who last set a channel's disappearing messages, to what, and when. */
export interface TtlSet { ttl: number; by: string; at: number; [extra: string]: unknown }
/** Who archived a channel (a claim) and when (their clock). */
export interface Archive { by: string; at: number }

/** A pinned message: who pinned it (a CLAIM, as `Message.by` is) and when
 *  (their clock). */
export interface Pin { by: string; at: number }

/** How far one reader has read in one channel (rule 8): the id of the newest
 *  message they had seen, when (their clock), and the name they read under.
 *  All of it is the writing copy's claim. */
export interface Seen { m: string; at: number; name?: string; [extra: string]: unknown }

export interface TalkDoc {
  format: typeof FORMAT
  version: number
  /** Stable identity, minted once. Never regenerated. */
  docId: string
  title: string
  created?: string
  modified?: string
  channels: Channel[]
  /** `"<messageId> <emoji> <by>"` → when (sender's clock). See rule 3. */
  reacts?: Record<string, number>
  /** message id → its pin. See rule 4. */
  pins?: Record<string, Pin>
  /** `"<messageId> <optionIndex> <by>"` → when (voter's clock). See rule 5. */
  votes?: Record<string, number>
  /** May the file's thumbnail show the latest messages (preview.ts)? Only
   *  `true` does; absent, or anything else, shows the title and channels. */
  previewText?: boolean
  /** `"<channelId> <authorId>"` → how far that reader has read. Rule 8. */
  seen?: Record<string, Seen>
  assets?: Record<string, string>
  blobs?: Record<string, BlobRef>
  collab?: CollabCreds
  /** A reading copy: opens locked. */
  readonly?: boolean
  template?: boolean
  policy?: string
  [extra: string]: unknown
}

/** The first channel of every talk, and the one heal() restores. A FIXED id:
 *  two replicas that repair an emptied talk at the same moment must make the
 *  same channel, or the merge keeps both. */
export const GENERAL = 'c-general'

/** The quick row: the reactions offered one click away, and the order they are
 *  drawn in before any other. Any single emoji may be a reaction
 *  (isReactionEmoji); a build from before that shows only these six and keeps
 *  every other key it does not draw. */
export const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '✅'] as const

/** How many DIFFERENT emoji one message can carry. Checked by the copy that
 *  reacts, so two people adding a new one at the same moment can pass it by
 *  one; a reaction already there can always be joined or taken back. */
export const MAX_REACTIONS = 20

const SEGMENTER: { segment(s: string): Iterable<unknown> } | null = (() => {
  try { return new Intl.Segmenter(undefined, { granularity: 'grapheme' }) } catch { return null }
})()
/** One pictograph as Unicode's fully qualified form writes it: one drawn as an
 *  emoji by default, alone or with a skin tone; the black flag with a
 *  subdivision tag sequence; one drawn as text by default, with VS16 or a skin
 *  tone. Nothing else may follow it, so no invisible tail (a second VS16, a
 *  stray tag, a trailing ZWJ, a second skin tone, a VS16 an emoji does not
 *  need) can make a key that looks like another's and splits its chip in two. */
const PICT = String.raw`(?:\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]+\u{E007F}|(?=\p{Emoji_Presentation})\p{Extended_Pictographic}\p{Emoji_Modifier}?|(?!\p{Emoji_Presentation})(?=\p{Emoji})\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}))`
/** A flag (two regional indicators), a keycap, or pictographs joined by ZWJ. */
const EMOJI_SEQ = new RegExp(String.raw`^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F\u20E3|${PICT}(?:\u200D${PICT})*)$`, 'u')

/** Whether `s` may be a reaction: exactly ONE emoji, written the one way the
 *  fully qualified form writes it: a plain pictograph, a ZWJ sequence, a
 *  skin-toned one, a flag, a subdivision flag or a keycap, at most 32 UTF-16
 *  units. Text, two emoji, a lone indicator, a bare digit, anything carrying a
 *  control, a space or an invisible tail are not. Reaction keys are
 *  `<message> <emoji> <person>`, so a space in an emoji would forge a key. The
 *  rule is a pattern, so every engine reads it alike; where a grapheme
 *  segmenter exists it must also see one grapheme. */
export function isReactionEmoji(s: unknown): s is string {
  if (typeof s !== 'string' || !s || s.length > 32 || !EMOJI_SEQ.test(s)) return false
  if (!SEGMENTER) return true
  let n = 0
  for (const _ of SEGMENTER.segment(s)) if (++n > 1) return false
  return n === 1
}

const rand = (): string => {
  const b = new Uint8Array(9)
  crypto.getRandomValues(b)
  let s = ''
  for (const x of b) s += x.toString(36).padStart(2, '0')
  return s.slice(0, 14)
}

export const uid = (prefix: string): string => `${prefix}${rand()}`

export function newDocId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `doc-${rand()}${rand()}`
}

export function emptyDoc(title = 'New talk'): TalkDoc {
  const now = new Date().toISOString()
  return {
    format: FORMAT, version: VERSION, docId: newDocId(), title,
    created: now, modified: now,
    channels: [{ id: GENERAL, name: 'general', messages: [] }],
  }
}

// ───────────────────────────────────────────────────────────────── loading

export type ParseResult =
  | { ok: true; doc: TalkDoc; repaired: string[]; frozen?: 'version' }
  | { ok: false; err: 'empty' | 'json' | 'format' | 'shape'; detail: string }

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Read a talk out of the embedded block.
 *
 * THE LOAD CONTRACT: only a block that is truly EMPTY may become a new talk.
 * Anything else that fails to read is somebody's conversation, and replacing
 * it with a fresh one would be a loss the first save makes permanent — so
 * every other failure is reported and the caller refuses to open.
 *
 * Repairs are the ones a talk cannot work without (an id every node needs, a
 * message array every channel needs), are DETERMINISTIC (position-derived, so
 * two readers of one damaged file repair it the same way), and are reported.
 * Nothing else is touched: unknown keys stay where they are.
 */
export function parseDoc(text: string): ParseResult {
  if (!text.trim()) return { ok: false, err: 'empty', detail: '' }
  let raw: unknown
  try { raw = JSON.parse(text) } catch (e) {
    return { ok: false, err: 'json', detail: `The talk inside this file is not readable JSON (${(e as Error).message}).` }
  }
  if (!isObj(raw)) return { ok: false, err: 'shape', detail: 'The talk inside this file is not an object.' }
  if (raw.format !== FORMAT) {
    const f = typeof raw.format === 'string' ? raw.format : 'unknown'
    return { ok: false, err: 'format', detail: `This file holds a "${f}" document, which bento/talk does not open.` }
  }
  if (!Array.isArray(raw.channels)) {
    return { ok: false, err: 'shape', detail: 'This talk has no channel list, so there is nothing to show.' }
  }
  const repaired: string[] = []
  if (foldDottedMapKeys(raw)) repaired.push('map entries written beside their map')
  const doc = raw as unknown as TalkDoc
  if (typeof doc.version !== 'number') { doc.version = VERSION; repaired.push('version') }
  if (typeof doc.title !== 'string') { doc.title = 'Untitled talk'; repaired.push('title') }

  const channelIds = new Set<string>()
  const kept: Channel[] = []
  doc.channels.forEach((c, ci) => {
    if (!isObj(c)) { repaired.push(`channel ${ci} was not an object and was dropped`); return }
    const ch = c as Channel
    if (typeof ch.id !== 'string' || !ch.id || channelIds.has(ch.id)) {
      ch.id = `c-r${ci}`
      repaired.push(`channel ${ci} id`)
    }
    channelIds.add(ch.id)
    if (typeof ch.name !== 'string' || !ch.name) { ch.name = `channel-${ci + 1}`; repaired.push(`channel ${ci} name`) }
    if (!Array.isArray(ch.messages)) { ch.messages = []; repaired.push(`channel ${ci} messages`) }
    const ids = new Set<string>()
    const msgs: Message[] = []
    ch.messages.forEach((m, mi) => {
      if (!isObj(m)) { repaired.push(`message ${ci}/${mi} was not an object and was dropped`); return }
      const msg = m as Message
      if (typeof msg.id !== 'string' || !msg.id || ids.has(msg.id)) {
        msg.id = `m-r${ci}-${mi}`
        repaired.push(`message ${ci}/${mi} id`)
      }
      ids.add(msg.id)
      if (typeof msg.text !== 'string') { msg.text = msg.text == null ? '' : String(msg.text); repaired.push(`message ${ci}/${mi} text`) }
      if (typeof msg.by !== 'string') msg.by = ''
      if (typeof msg.name !== 'string') msg.name = ''
      if (typeof msg.at !== 'number' || !Number.isFinite(msg.at)) msg.at = 0
      msgs.push(msg)
    })
    ch.messages = msgs
    kept.push(ch)
  })
  doc.channels = kept
  if (doc.reacts !== undefined && !isObj(doc.reacts)) { delete doc.reacts; repaired.push('reactions') }
  if (doc.pins !== undefined && !isObj(doc.pins)) { delete doc.pins; repaired.push('pins') }
  if (doc.votes !== undefined && !isObj(doc.votes)) { delete doc.votes; repaired.push('votes') }
  if (doc.seen !== undefined && !isObj(doc.seen)) { delete doc.seen; repaired.push('read receipts') }
  // A newer build's file opens, locked: this build may not understand what it
  // would be rewriting.
  if (doc.version > VERSION) return { ok: true, doc, repaired, frozen: 'version' }
  return { ok: true, doc, repaired }
}

/**
 * Fold a dotted top-level key back into the map it belongs to, in place.
 * Returns how many were folded.
 *
 * THE MIXED-VERSION HAZARD this closes (bento/spaces documents the same one
 * for its own maps). A map added to `DOC_MAPS` after copies exist changes what
 * the sync engine does with that field: a copy on a build whose shape does not
 * list `pins` receives `set k="pins.<id>"`, cannot place it, and writes a
 * literal top-level key named `"pins.<id>"`. Additivity then keeps that key
 * through every save. Here it is put back where it belongs when the file is
 * next opened by a build that knows the map.
 *
 * Never overwrites an entry the map already holds: the folded value is the one
 * an older build could not place, and the placed one is at least as new. A
 * field that is not a map in this file (a newer build's shape) is left alone,
 * and so is the dotted key beside it.
 */
export function foldDottedMapKeys(raw: Record<string, unknown>): number {
  let folded = 0
  for (const k of Object.keys(raw)) {
    const at = k.indexOf('.')
    if (at <= 0) continue
    const field = k.slice(0, at)
    const entry = k.slice(at + 1)
    // (`__proto__` as an entry would set the map's prototype, not a key)
    if (!entry || entry === '__proto__' || !(DOC_MAPS as readonly string[]).includes(field)) continue
    if (raw[field] !== undefined && !isObj(raw[field])) continue
    const map = isObj(raw[field]) ? raw[field] : {}
    if (!Object.hasOwn(map, entry)) map[entry] = raw[k]
    raw[field] = map
    delete raw[k]
    folded++
  }
  return folded
}

// ───────────────────────────────────────────────────────────────── actions
//
// Pure functions over the document. The store runs them inside commit(), the
// rigs run them directly, and `window.bento` exposes the same ones.

export const channelOf = (doc: TalkDoc, id: string): Channel | undefined =>
  doc.channels.find((c) => c.id === id)

export function findMessage(doc: TalkDoc, id: string): { channel: Channel; message: Message } | undefined {
  for (const channel of doc.channels) {
    const message = channel.messages.find((m) => m.id === id)
    if (message) return { channel, message }
  }
  return undefined
}

export interface Author { by: string; name: string }

/** Longest message a composer will send. Far under the relay's frame limit;
 *  it exists so a pasted file does not become one message. */
export const MAX_TEXT = 16_000

/** `files`, when given, are put in the asset pool and named by the message; a
 *  message that carries a file may have no text. */
export function post(doc: TalkDoc, channelId: string, who: Author, text: string, re?: string, now = Date.now(), mentions?: string[], files?: NewFile[]): Message | null {
  const ch = channelOf(doc, channelId)
  const body = text.replace(/\r\n?/g, '\n').slice(0, MAX_TEXT)
  const carried = (files ?? []).filter((f) => fileRefusal(f.size) === null).slice(0, MAX_FILES)
  if (!ch || (!body.trim() && !carried.length)) return null
  const m: Message = { id: uid('m'), by: who.by, name: who.name, at: now, text: body }
  if (re && ch.messages.some((x) => x.id === re)) m.re = re
  if (mentions?.length) m.mentions = [...new Set(mentions)]
  if (carried.length) {
    m.files = carried.map((f) => ({ key: internAsset(doc, f.key, f.dataUri), name: safeFileName(f.name), mime: cleanMime(f.mime), size: f.size }))
  }
  ch.messages.push(m)
  return m
}

/** `mentions`, when given, replaces the message's list (empty removes it);
 *  left out, the list is untouched. */
export function editMessage(doc: TalkDoc, id: string, text: string, now = Date.now(), mentions?: string[]): boolean {
  const hit = findMessage(doc, id)
  const body = text.replace(/\r\n?/g, '\n').slice(0, MAX_TEXT)
  if (!hit || !body.trim()) return false
  const next = mentions && [...new Set(mentions)]
  const same = !next || next.join('\n') === mentionsOf(hit.message).join('\n')
  if (hit.message.text === body && same) return false
  hit.message.text = body
  hit.message.edited = now
  if (next?.length) hit.message.mentions = next
  else if (next) delete hit.message.mentions
  return true
}

export const reactKey = (messageId: string, emoji: string, by: string): string => `${messageId} ${emoji} ${by}`

export function deleteMessage(doc: TalkDoc, id: string): boolean {
  const hit = findMessage(doc, id)
  if (!hit) return false
  hit.channel.messages = hit.channel.messages.filter((m) => m.id !== id)
  // its reactions go with it, or the map only ever grows
  if (doc.reacts) for (const k of Object.keys(doc.reacts)) if (k.startsWith(id + ' ')) delete doc.reacts[k]
  if (doc.pins && Object.hasOwn(doc.pins, id)) delete doc.pins[id]
  dropVotes(doc, id)
  // and so do its files' bytes, unless another message carries the same ones
  dropUnusedAssets(doc, filesOf(hit.message).map((f) => f.key))
  return true
}

/** Add or take back `by`'s `emoji` on a message. Adding needs one emoji
 *  (isReactionEmoji) and room under MAX_REACTIONS unless that emoji is already
 *  there; taking back one's own reaction is always allowed. */
export function toggleReact(doc: TalkDoc, messageId: string, emoji: string, by: string, now = Date.now()): boolean {
  if (typeof emoji !== 'string' || typeof by !== 'string' || !by || /\s/.test(by) || !findMessage(doc, messageId)) return false
  const k = reactKey(messageId, emoji, by)
  const map = (doc.reacts ??= {})
  if (Object.hasOwn(map, k)) { delete map[k]; return true }
  if (!isReactionEmoji(emoji)) return false
  const shown = reactionsOf(doc, messageId)
  if (!shown.some((r) => r.emoji === emoji) && shown.length >= MAX_REACTIONS) return false
  map[k] = now
  return true
}

/** Reactions of one message: emoji → the author ids who chose it. The quick
 *  row's come first in its order, then the others in the order they were
 *  first chosen (sender's clock, then the emoji, so every copy draws one
 *  order). A key whose emoji is not one (isReactionEmoji) is kept, never drawn. */
export function reactionsOf(doc: TalkDoc, messageId: string): Array<{ emoji: string; by: string[] }> {
  const out = new Map<string, { by: string[]; first: number }>()
  const pre = messageId + ' '
  const map = doc.reacts ?? {}
  for (const k of Object.keys(map)) {
    if (!k.startsWith(pre)) continue
    const rest = k.slice(pre.length)
    const at = rest.indexOf(' ')
    if (at <= 0) continue
    const emoji = rest.slice(0, at)
    const who = rest.slice(at + 1)
    if (!who || !isReactionEmoji(emoji)) continue
    const when = typeof map[k] === 'number' && Number.isFinite(map[k]) ? map[k] : Infinity
    const hit = out.get(emoji) ?? { by: [], first: Infinity }
    hit.by.push(who)
    hit.first = Math.min(hit.first, when)
    out.set(emoji, hit)
  }
  const quick = REACTIONS as readonly string[]
  const rank = (e: string): number => { const i = quick.indexOf(e); return i < 0 ? quick.length : i }
  return [...out]
    .sort(([a, x], [b, y]) => rank(a) - rank(b) || (x.first === y.first ? 0 : x.first < y.first ? -1 : 1) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([emoji, r]) => ({ emoji, by: r.by }))
}

/** Every message's reactions, gathered in ONE pass over the map: message id →
 *  emoji → author ids, in the map's order. A paint or an export reads a row's
 *  reactions from this (reactionsIn) instead of asking reactionsOf, which
 *  walks the whole map for each message: at 50,000 messages that walk, once a
 *  row, was most of the time a post or an export took.
 *
 *  It answers exactly what reactionsOf answers, for any key a peer wrote: a key
 *  is filed under every message id that ends at one of its spaces, as
 *  reactionsOf's prefix match would find it. */
export type ReactionIndex = Map<string, Map<string, { by: string[]; first: number }>>

export function reactionIndex(doc: TalkDoc): ReactionIndex {
  const out: ReactionIndex = new Map()
  const map = doc.reacts ?? {}
  // any emoji is a reaction (isReactionEmoji): ask once per distinct string
  const seen = new Map<string, boolean>()
  const isEmoji = (e: string): boolean => {
    let v = seen.get(e)
    if (v === undefined) seen.set(e, (v = isReactionEmoji(e)))
    return v
  }
  for (const k of Object.keys(map)) {
    for (let sp = k.indexOf(' '); sp >= 0;) {
      const next = k.indexOf(' ', sp + 1)
      if (next < 0) break
      if (next > sp + 1 && next - sp - 1 <= 32 && next + 1 < k.length) {
        const emoji = k.slice(sp + 1, next)
        if (isEmoji(emoji)) {
          const id = k.slice(0, sp)
          let per = out.get(id)
          if (!per) out.set(id, (per = new Map()))
          const when = typeof map[k] === 'number' && Number.isFinite(map[k]) ? map[k] : Infinity
          const hit = per.get(emoji)
          if (hit) { hit.by.push(k.slice(next + 1)); hit.first = Math.min(hit.first, when) }
          else per.set(emoji, { by: [k.slice(next + 1)], first: when })
        }
      }
      sp = next
    }
  }
  return out
}

/** One message's reactions from an index: what reactionsOf(doc, id) returns,
 *  in its order (the quick row first, then by first use, then by code). */
export function reactionsIn(index: ReactionIndex, messageId: string): Array<{ emoji: string; by: string[] }> {
  const per = index.get(messageId)
  if (!per) return []
  const quick = REACTIONS as readonly string[]
  const rank = (e: string): number => { const i = quick.indexOf(e); return i < 0 ? quick.length : i }
  return [...per]
    .sort(([a, x], [b, y]) => rank(a) - rank(b) || (x.first === y.first ? 0 : x.first < y.first ? -1 : 1) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([emoji, r]) => ({ emoji, by: [...r.by] }))
}

/** The first message of a channel with each id: what `messages.find` finds,
 *  for a paint or an export that looks up many parents. */
export function messageIndex(ch: Channel): Map<string, Message> {
  const out = new Map<string, Message>()
  for (const m of ch.messages) if (!out.has(m.id)) out.set(m.id, m)
  return out
}

/** A channel name as it is stored: lower case, no spaces, no leading `#`. */
export function cleanChannelName(name: string): string {
  return name.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 40)
}

export function addChannel(doc: TalkDoc, name: string): Channel | null {
  const clean = cleanChannelName(name)
  if (!clean) return null
  const existing = doc.channels.find((c) => c.name === clean)
  if (existing) return existing
  const ch: Channel = { id: uid('c'), name: clean, messages: [] }
  doc.channels.push(ch)
  return ch
}

export function renameChannel(doc: TalkDoc, id: string, name: string): boolean {
  const ch = channelOf(doc, id)
  const clean = cleanChannelName(name)
  if (!ch || !clean || ch.name === clean || doc.channels.some((c) => c.name === clean)) return false
  ch.name = clean
  return true
}

export function setTopic(doc: TalkDoc, id: string, topic: string): boolean {
  const ch = channelOf(doc, id)
  const next = topic.trim().slice(0, 200)
  if (!ch || (ch.topic ?? '') === next) return false
  if (next) ch.topic = next
  else delete ch.topic
  return true
}

/** Remove a channel and its messages. The last channel cannot be removed: a
 *  talk with nowhere to write is not one. */
export function deleteChannel(doc: TalkDoc, id: string): boolean {
  const ch = channelOf(doc, id)
  if (!ch || doc.channels.length <= 1) return false
  for (const m of ch.messages) {
    if (doc.reacts) for (const k of Object.keys(doc.reacts)) if (k.startsWith(m.id + ' ')) delete doc.reacts[k]
  }
  // forwards out of it keep to the rule it has NOW, which only it could tell
  const ttl = ttlOf(ch)
  for (const c of doc.channels) for (const m of c.messages) {
    const f = m.fwd
    if (!isObj(f) || f.from !== id || (typeof f.ttl === 'number' ? f.ttl : 0) === ttl) continue
    const next: Record<string, unknown> = { ...f }
    if (ttl) next.ttl = ttl
    else delete next.ttl
    m.fwd = next
  }
  doc.channels = doc.channels.filter((c) => c.id !== id)
  if (doc.pins) for (const m of ch.messages) if (Object.hasOwn(doc.pins, m.id)) delete doc.pins[m.id]
  for (const m of ch.messages) dropVotes(doc, m.id)
  // how far each reader had read in it goes with it (rule 8)
  if (isObj(doc.seen)) for (const k of Object.keys(doc.seen)) if (k.startsWith(id + ' ')) delete doc.seen[k]
  dropUnusedAssets(doc, ch.messages.flatMap((m) => filesOf(m).map((f) => f.key)))
  return true
}

// ───────────────────────────────────────────────────────────────── archive
//
// Archiving takes a channel out of the list and its composer off the screen,
// and keeps everything: its messages, pins, reactions and files stay, search
// still finds them, and Unarchive puts it back as it was. Delete is still the
// way to remove a channel.
//
// IT IS NOT A LOCK. post() into an archived channel succeeds: through
// `window.bento`, from an older build that does not know the field (it shows
// the channel as a normal one and keeps the field through its saves), and from
// anyone whose post crossed the archive in flight. A refusal here could not be
// enforced on those copies, so the format says only "archived" and the UI is
// what stops writing. `archived` is whatever a peer wrote: an entry that is
// not an object is not an archive (and is kept, as any unknown value is).

/** The channel's archive, or undefined when it is not archived. */
export const archiveOf = (ch: Channel): Archive | undefined => readPin(ch.archived)
export const isArchived = (ch: Channel): boolean => !!archiveOf(ch)

/** Archive a channel. Refused when it is already archived, and when it is the
 *  last channel that is not: a talk with nowhere to write is not one (the rule
 *  deleteChannel follows). Two people can still race to archive the last two;
 *  the screen then offers Unarchive. */
export function archiveChannel(doc: TalkDoc, id: string, by: string, now = Date.now()): boolean {
  const ch = channelOf(doc, id)
  if (!ch || isArchived(ch)) return false
  if (!doc.channels.some((c) => c.id !== id && !isArchived(c))) return false
  ch.archived = { by, at: now }
  return true
}

/** Put an archived channel back in the list. */
export function unarchiveChannel(doc: TalkDoc, id: string): boolean {
  const ch = channelOf(doc, id)
  if (!ch || !isArchived(ch)) return false
  delete ch.archived
  return true
}

// ───────────────────────────────────────────────────────────────── pins
//
// `pins` is whatever a peer wrote, so reading it assumes nothing: an entry
// that is not an object, or whose message is gone, is simply not a pin.

/** Most messages one channel keeps pinned. Checked by the copy that pins, so
 *  two people pinning the last free place at the same moment can leave one
 *  more: the cap bounds a list, it is not a promise. */
export const MAX_PINS = 50

export interface Pinned { message: Message; by: string; at: number }

const readPin = (v: unknown): Pin | undefined =>
  isObj(v) ? { by: typeof v.by === 'string' ? v.by : '', at: typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : 0 } : undefined

export const isPinned = (doc: TalkDoc, messageId: string): boolean =>
  !!doc.pins && Object.hasOwn(doc.pins, messageId) && !!readPin(doc.pins[messageId])

/** A channel's pinned messages, the newest pin first (a pin whose time a Date
 *  cannot hold counts as the oldest: timeOf). A pin whose message is
 *  not in the channel is not listed. Equal times fall back to the message id,
 *  so every copy lists them in one order. */
export function pinsOf(doc: TalkDoc, channelId: string): Pinned[] {
  const ch = channelOf(doc, channelId)
  const pins = doc.pins
  if (!ch || !pins || !isObj(pins)) return []
  const out: Pinned[] = []
  for (const message of ch.messages) {
    if (!Object.hasOwn(pins, message.id)) continue
    const pin = readPin(pins[message.id])
    if (pin) out.push({ message, ...pin })
  }
  return out.sort((a, b) => newestFirst(a.at, b.at) || (a.message.id < b.message.id ? -1 : a.message.id > b.message.id ? 1 : 0))
}

/** Pins of messages that were DELETED are removed. They are already not listed
 *  (pinsOf); this keeps the map from only ever growing. A pin that raced its
 *  message's delete is left by the merge, and goes here with the next local
 *  change (store.tidy).
 *
 *  `gone` decides, and a message that is merely not here is not gone: its pin
 *  can arrive first, and dropping it would unpin it for everyone
 *  (sync/crdt.ts messageGone). */
export function dropDanglingPins(doc: TalkDoc, gone: (messageId: string) => boolean): number {
  const pins = doc.pins
  if (!pins || !isObj(pins)) return 0
  const keys = Object.keys(pins)
  if (!keys.length) return 0
  const ids = new Set<string>()
  for (const c of doc.channels) for (const m of c.messages) ids.add(m.id)
  let n = 0
  for (const k of keys) if (!ids.has(k) && gone(k)) { delete pins[k]; n++ }
  return n
}

/**
 * Pin a message, or unpin it if it is pinned. `by` is recorded and is a claim:
 * anyone who can write can unpin what anyone pinned.
 *
 * 'full': the channel already holds MAX_PINS, and nothing changed.
 * 'none': no such message.
 */
export function togglePin(doc: TalkDoc, messageId: string, by: string, now = Date.now()): 'pinned' | 'unpinned' | 'full' | 'none' {
  const hit = findMessage(doc, messageId)
  if (!hit || messageId === '__proto__') return 'none'
  if (doc.pins !== undefined && !isObj(doc.pins)) delete doc.pins
  const map = (doc.pins ??= {})
  if (Object.hasOwn(map, messageId)) { delete map[messageId]; return 'unpinned' }
  if (pinsOf(doc, hit.channel.id).length >= MAX_PINS) return 'full'
  map[messageId] = { by, at: now }
  return 'pinned'
}

// ───────────────────────────────────────────────────────────────── polls
//
// A poll is a message with a `poll` field: the question and its options,
// fixed once posted. The votes are the doc-level `votes` map (rule 5), one key
// per (message, option index, voter), so concurrent votes merge as reactions
// do. Everything here is a peer's: `poll` may be malformed and `votes` may
// hold anything, so both are read through the functions below.

/** Most options one poll offers. */
export const MAX_POLL_OPTIONS = 10
/** Longest option text, and longest question, in characters. */
export const MAX_POLL_OPTION = 200
export const MAX_POLL_QUESTION = 300

const oneLine = (s: string, max: number): string =>
  // (cut first: a peer's option may be megabytes, and this runs on every paint)
  [...s.slice(0, max * 4).replace(/[\r\n\t]+/g, ' ').replace(UNSEEN, '').replace(/\s+/g, ' ').trim()].slice(0, max).join('')

export const voteKey = (messageId: string, option: number, by: string): string => `${messageId} ${option} ${by}`

/** A message's poll, or undefined when it has none or what it has is not one
 *  this build can show without guessing: a question, and 2 to
 *  MAX_POLL_OPTIONS options that are all text. Options are cut to
 *  MAX_POLL_OPTION characters and never dropped, because a vote names an
 *  option by its index. */
export function pollOf(m: Message): Poll | undefined {
  const p = m.poll
  if (!isObj(p) || typeof p.q !== 'string' || !Array.isArray(p.options)) return undefined
  const opts = p.options as unknown[]
  if (opts.length < 2 || opts.length > MAX_POLL_OPTIONS || !opts.every((o) => typeof o === 'string')) return undefined
  const out: Poll = { q: oneLine(p.q, MAX_POLL_QUESTION), options: (opts as string[]).map((o) => oneLine(o, MAX_POLL_OPTION)) }
  if (p.multi === true) out.multi = true
  return out
}

/** What a person asks for: the question and the options, cleaned. null when
 *  it is not a poll: no question, or fewer than 2 distinct options. Options
 *  past MAX_POLL_OPTIONS are left out. */
export function cleanPoll(q: string, options: string[], multi = false): Poll | null {
  const question = oneLine(q, MAX_POLL_QUESTION)
  const seen = new Set<string>()
  const opts: string[] = []
  for (const o of options) {
    const v = oneLine(o, MAX_POLL_OPTION)
    if (!v || seen.has(v)) continue
    seen.add(v)
    opts.push(v)
  }
  if (!question || opts.length < 2) return null
  const out: Poll = { q: question, options: opts.slice(0, MAX_POLL_OPTIONS) }
  if (multi) out.multi = true
  return out
}

/**
 * The composer's command: `/poll Question? | Option A | Option B`, and
 * `/poll+ …` for a poll where everyone may pick several. Returns null when the
 * text is not the command at all (it is then an ordinary message), 'bad' when
 * it is the command without a question and two options, 'long' when it has
 * more than MAX_POLL_OPTIONS options or one longer than MAX_POLL_OPTION (the
 * dialog refuses those too: what a person typed is never silently dropped).
 */
export function parsePollCommand(text: string): Poll | 'bad' | 'long' | null {
  const m = /^\/poll(\+?)(?:\s+|$)([\s\S]*)$/.exec(text.trim())
  if (!m) return null
  const [q, ...options] = m[2].split('|')
  const poll = cleanPoll(q ?? '', options, m[1] === '+')
  if (!poll) return 'bad'
  const typed = new Set(options.map((o) => o.trim()).filter(Boolean))
  if (typed.size > MAX_POLL_OPTIONS || [...typed].some((o) => [...o].length > MAX_POLL_OPTION)) return 'long'
  return poll
}

/** Post a poll. The message's text is the question, so a build that does not
 *  know polls shows it. */
export function createPoll(doc: TalkDoc, channelId: string, who: Author, q: string, options: string[], multi = false, re?: string, now = Date.now()): Message | null {
  const poll = cleanPoll(q, options, multi)
  if (!poll) return null
  const m = post(doc, channelId, who, poll.q, re, now)
  if (m) m.poll = poll
  return m
}

/** A message's votes from the map, whatever it holds: option index → voter
 *  → when. Indices outside the poll and empty voters are not votes. */
function votesOf(doc: TalkDoc, messageId: string, n: number): Array<Map<string, number>> {
  const out = Array.from({ length: n }, () => new Map<string, number>())
  const map = doc.votes
  if (!isObj(map)) return out
  const pre = messageId + ' '
  for (const k of Object.keys(map)) {
    if (!k.startsWith(pre)) continue
    const rest = k.slice(pre.length)
    const at = rest.indexOf(' ')
    if (at <= 0) continue
    const idx = rest.slice(0, at)
    const by = rest.slice(at + 1)
    if (!/^(?:0|[1-9]\d?)$/.test(idx) || Number(idx) >= n || !by) continue
    const when = map[k]
    out[Number(idx)].set(by, typeof when === 'number' && Number.isFinite(when) ? when : 0)
  }
  return out
}

/**
 * Cast a vote, or take it back when it is already cast.
 *
 * In a single-choice poll a vote also removes this person's vote for every
 * other option of it. Two copies of ONE person voting differently at the same
 * moment can still leave two keys; tally() counts only one of them.
 * False when there is no such poll or option.
 */
export function vote(doc: TalkDoc, messageId: string, option: number, by: string, now = Date.now()): boolean {
  const hit = findMessage(doc, messageId)
  const poll = hit && pollOf(hit.message)
  if (!poll || !by || !Number.isInteger(option) || option < 0 || option >= poll.options.length) return false
  if (doc.votes !== undefined && !isObj(doc.votes)) delete doc.votes
  const map = (doc.votes ??= {})
  const k = voteKey(messageId, option, by)
  if (poll.multi) {
    if (Object.hasOwn(map, k)) delete map[k]
    else map[k] = now
    return true
  }
  // Single choice: what this person has now is what tally() COUNTS, not which
  // keys exist. Two of their copies racing can leave a second, uncounted key;
  // pressing the counted option takes the vote back (every key of theirs
  // goes), and pressing any other one, even the uncounted one, makes it their
  // only vote.
  const counted = tally(doc, messageId)?.options[option]?.by.includes(by) ?? false
  for (let i = 0; i < poll.options.length; i++) delete map[voteKey(messageId, i, by)]
  if (!counted) map[k] = now
  return true
}

export interface Tally {
  poll: Poll
  /** per option, in the poll's order: who chose it */
  options: Array<{ text: string; by: string[] }>
  /** how many people voted at all */
  voters: number
}

/**
 * The results of a message's poll, or undefined when it has none.
 *
 * In a single-choice poll each person counts once: for their LATEST vote,
 * and on equal times for the first option, so every copy counts the same.
 */
export function tally(doc: TalkDoc, messageId: string): Tally | undefined {
  const hit = findMessage(doc, messageId)
  const poll = hit && pollOf(hit.message)
  if (!poll) return undefined
  const per = votesOf(doc, messageId, poll.options.length)
  if (!poll.multi) {
    const best = new Map<string, number>()
    per.forEach((m, i) => {
      for (const [by, at] of m) {
        const j = best.get(by)
        if (j === undefined || at > per[j].get(by)!) best.set(by, i)
      }
    })
    per.forEach((m, i) => { for (const by of [...m.keys()]) if (best.get(by) !== i) m.delete(by) })
  }
  const all = new Set<string>()
  const options = poll.options.map((text, i) => {
    const by = [...per[i].keys()].sort()
    for (const b of by) all.add(b)
    return { text, by }
  })
  return { poll, options, voters: all.size }
}

/** Remove every vote on a message: its delete takes them, or the map only
 *  ever grows. */
export function dropVotes(doc: TalkDoc, messageId: string): void {
  if (!isObj(doc.votes)) return
  const pre = messageId + ' '
  for (const k of Object.keys(doc.votes)) if (k.startsWith(pre)) delete doc.votes[k]
}

// ───────────────────────────────────────────────────────────────── disappearing
//
// A channel's `ttl` is a retention rule over the document: every copy deletes,
// as an ordinary change, each message whose time is more than `ttl` ago. Every
// replica applies the same rule on load, before every write, on a timer and
// after every remote merge, so a message that has expired cannot come back
// through a copy that kept it (DECISIONS.md, "disappearing messages").

const HOUR = 3_600_000
export const DAY = 24 * HOUR
/** What the control offers: off, then 1, 7, 30 and 90 days. */
export const TTL_CHOICES = [0, DAY, 7 * DAY, 30 * DAY, 90 * DAY] as const
/** A ttl shorter than this is read as off: a damaged or hand-made value must
 *  not empty a channel at once. A newer build's other values are obeyed. */
export const MIN_TTL = 60_000
/** A message dated further than this into the future is judged by when this
 *  reader first saw it (disappear.ts), so a wrong clock cannot keep it alive. */
export const FUTURE_SLACK = 10 * 60_000

/** The ttl a channel enforces, in ms, or 0 when it does not. */
export function ttlOf(ch: Channel | undefined): number {
  const v = ch?.ttl
  return typeof v === 'number' && Number.isFinite(v) && v >= MIN_TTL ? v : 0
}

/**
 * Set or clear a channel's disappearing messages. Only TTL_CHOICES are taken;
 * 0 clears. Who and when are recorded either way, in `ttlSet` with the value,
 * so the change can be told ("Ana turned off disappearing messages"). False
 * when nothing changed.
 *
 * `ttl` and `ttlSet` are two fields, so the engine merges them as two
 * registers: two people changing it at once can leave `ttl` from one and
 * `ttlSet` from the other. `ttlChange` then tells nobody's change rather than
 * the wrong one (it requires `ttlSet.ttl` to be the value in force).
 */
export function setTtl(doc: TalkDoc, channelId: string, ttl: number, who: string, now = Date.now()): boolean {
  const ch = channelOf(doc, channelId)
  if (!ch || !(TTL_CHOICES as readonly number[]).includes(ttl) || ttlOf(ch) === ttl) return false
  if (ttl) ch.ttl = ttl
  else delete ch.ttl
  ch.ttlSet = { ttl, by: who, at: now }
  return true
}

/** The change that put the channel's ttl where it is now, or undefined when
 *  none is recorded, it is damaged, or it does not describe the value in force
 *  (a race resolved the two fields differently, or a hand edit). */
export function ttlChange(ch: Channel | undefined): { ttl: number; by: string; at: number } | undefined {
  const s = ch?.ttlSet
  if (!isObj(s)) return undefined
  const { ttl, by, at } = s as Record<string, unknown>
  if (typeof by !== 'string' || typeof at !== 'number' || !Number.isFinite(at) || typeof ttl !== 'number') return undefined
  const was = Number.isFinite(ttl) && ttl >= MIN_TTL ? ttl : 0
  return was === ttlOf(ch) ? { ttl: was, by, at } : undefined
}

/** When a message's time runs from: its `at` (the sender's clock), or, for a
 *  message dated more than FUTURE_SLACK ahead of `now`, when this reader first
 *  saw it if that is earlier. Never `edited`: an edit does not restart a
 *  message's clock, or editing would keep it forever. */
const bornAt = (m: Message, now: number, seen?: (id: string) => number | undefined): number => {
  // a time that is not a number (a peer's op carries anything; parseDoc reads
  // it as 0 too) is no time at all: such a message is due, never immortal
  const at = typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : 0
  if (!(at > now + FUTURE_SLACK)) return at
  const s = seen?.(m.id)
  return typeof s === 'number' && Number.isFinite(s) && s < at ? s : at
}

/**
 * How long a FORWARD's words may live, counted from the original's own time:
 * the ttl of the channel they came from as it is now, or, once that channel
 * is gone, as it was when they were forwarded (`fwd.ttl`). 0: no limit.
 * Without this, forwarding a message out of a disappearing channel would be a
 * way to keep it, for everyone, past the time its channel promised.
 */
export function fwdTtl(doc: TalkDoc, m: Message): number {
  const f = m.fwd
  if (!isObj(f)) return 0
  const src = typeof f.from === 'string' ? channelOf(doc, f.from) : undefined
  return ttlOf(src ?? ({ ttl: f.ttl } as unknown as Channel))
}

/** Will this message disappear: by its own channel's rule, or, for a forward,
 *  by the one its words came from? */
export const fleeting = (doc: TalkDoc, ch: Channel, m: Message): boolean => ttlOf(ch) > 0 || fwdTtl(doc, m) > 0

/** A forward whose original's time is up. */
function fwdDue(doc: TalkDoc, m: Message, now: number, seen?: (id: string) => number | undefined): boolean {
  const ttl = fwdTtl(doc, m)
  if (!ttl) return false
  const at = (m.fwd as { at?: unknown }).at
  // no usable time, or one far in the future: from when it was forwarded
  const from = typeof at === 'number' && Number.isFinite(at) && !(at > now + FUTURE_SLACK) ? at : bornAt(m, now, seen)
  return from + ttl <= now
}

/** The messages expire() would delete now: channel id → message ids. */
export function expiring(doc: TalkDoc, now = Date.now(), seen?: (id: string) => number | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const ch of doc.channels) {
    const ttl = ttlOf(ch)
    const ids = ch.messages.filter((m) => (ttl > 0 && bornAt(m, now, seen) + ttl <= now) || fwdDue(doc, m, now, seen)).map((m) => m.id)
    if (ids.length) out.set(ch.id, ids)
  }
  return out
}

/**
 * Delete every message older than its channel's ttl, with what belongs to it:
 * its reactions, its pin, its poll's votes, and the bytes of files no other
 * message carries. A forward goes when its original's time is up (fwdTtl).
 * Returns how many messages went. A plain change to the document, so the sync
 * engine sends it like any delete (and a delete beats a concurrent edit).
 *
 * `seen` gives this reader's first sight of a message dated in the future.
 */
export function expire(doc: TalkDoc, now = Date.now(), seen?: (id: string) => number | undefined): number {
  let n = 0
  const keys: string[] = []
  for (const [chId, ids] of expiring(doc, now, seen)) {
    const ch = channelOf(doc, chId)!
    const gone = new Set(ids)
    for (const m of ch.messages) if (gone.has(m.id)) keys.push(...filesOf(m).map((f) => f.key))
    ch.messages = ch.messages.filter((m) => !gone.has(m.id))
    if (doc.reacts) for (const k of Object.keys(doc.reacts)) if (gone.has(k.slice(0, k.indexOf(' ')))) delete doc.reacts[k]
    if (isObj(doc.votes)) for (const k of Object.keys(doc.votes)) if (gone.has(k.slice(0, k.indexOf(' ')))) delete doc.votes[k]
    if (isObj(doc.pins)) for (const id of gone) if (Object.hasOwn(doc.pins, id)) delete doc.pins[id]
    n += gone.size
  }
  if (keys.length) dropUnusedAssets(doc, keys)
  return n
}

/**
 * Take the disappearing-message rules of the talk that is OPEN into another
 * copy of it (a recovery snapshot), where the open one was changed later. The
 * snapshot can predate the timer: restoring it would switch the timer off and
 * bring back what it deleted.
 */
export function adoptTtl(next: TalkDoc, open: TalkDoc): void {
  const when = (c: Channel): number => ttlChange(c)?.at ?? 0
  for (const c of next.channels) {
    const o = channelOf(open, c.id)
    if (!o || !(when(o) > when(c))) continue
    if (ttlOf(o)) c.ttl = o.ttl
    else delete c.ttl
    c.ttlSet = JSON.parse(JSON.stringify(o.ttlSet))
  }
}

/**
 * Drop what the saved sync state keeps of messages that are gone, in a
 * talk that has a ttl anywhere: a forward carries its channel's rule into others,
 * and once it is gone nothing says that it did. A change that arrives for a deleted message (its text
 * edited, or its author renamed, on another copy just as it expired) is
 * parked by the engine under `stash`, in case the message comes back, and the
 * state is saved in the file: the words of an expired message with it. An
 * expired message does not come back, so nothing is owed to it. The marks
 * that it was deleted are kept, so no other copy can bring it back either.
 * Returns how many messages' values went.
 */
export function dropParked(doc: TalkDoc): number {
  const sync = doc.collab?.sync as { stash?: unknown; wait?: unknown } | undefined
  if (!sync || !isObj(sync.stash)) return 0
  // a timer turned off since counts: what expired before is still gone
  const timed = doc.channels.some((c) => ttlOf(c) || c.ttlSet || c.messages.some((m) => fwdTtl(doc, m)))
  let n = 0
  // a message's key is "<channel id>\u001f<message id>" (kernel elKey)
  // (with no timer anywhere, a deleted channel's go: it may have had one)
  for (const k of Object.keys(sync.stash)) {
    const i = k.indexOf('\u001f')
    if (i > 0 && (timed || !channelOf(doc, k.slice(0, i)))) { delete sync.stash[k]; n++ }
  }
  // Edits that wait for a message that has not come (kernel SyncStateJSON.wait): it may be one
  // that expired where it was written. Its words go, and the edit's number stays.
  if (Array.isArray(sync.wait)) sync.wait = sync.wait.map((o: Record<string, unknown>) => {
    const k = String(o?.el ?? o?.id ?? ''), i = k.indexOf('\u001f')
    if (!isObj(o) || o.op === 'del' || !(i > 0 && (timed || !channelOf(doc, k.slice(0, i))))) return o
    n++
    return { a: o.a, s: o.s, l: o.l, op: 'del', kind: 'element', id: STAND_IN }
  })
  return n
}

/** Reaction keys whose message is known to be DELETED. A reaction made while
 *  its message was being deleted elsewhere (or expired) survives the merge as
 *  its own key; this finds it. `gone` decides, as for pins: a reaction can
 *  arrive before its message. */
export function danglingReacts(doc: TalkDoc, gone: (messageId: string) => boolean): string[] {
  const reacts = doc.reacts
  if (!isObj(reacts)) return []
  const ids = new Set<string>()
  for (const c of doc.channels) for (const m of c.messages) ids.add(m.id)
  return Object.keys(reacts).filter((k) => {
    const id = k.slice(0, Math.max(0, k.indexOf(' ')))
    return !!id && !ids.has(id) && gone(id)
  })
}

// ───────────────────────────────────────────────────────────────── files
//
// A message names its files; the BYTES live once in the document's asset pool
// (`assets`: key → data: URI), keyed by their content, so the same file sent
// twice is stored once. The pool is classed content (docclass.ts) and the sync
// engine merges it per key: two people attaching at the same moment both keep
// theirs.
//
// EVERYTHING ABOUT A FILE IS WHAT A PEER WROTE. Its name is shown as text and
// made safe before it becomes a download's name; its type is decided from the
// bytes, never from the stored `mime`; and nothing here ever hands the bytes
// to the browser as a document (files.ts).

/**
 * Largest file a message carries.
 *
 * The kernel sends an asset of more than 64 KB (BLOB_INLINE_MAX) as an
 * encrypted blob beside the room, never in an op, and one blob holds 8 MB
 * ENCODED. This stays under that: a file that could be attached and never
 * reach anyone would be worse than a refusal (scripts/test-talk-model.ts
 * holds the two numbers together). A typical bento document fits.
 */
export const MAX_FILE_BYTES = 7 * 1024 * 1024
/** Most files one message carries. */
export const MAX_FILES = 4
/**
 * Most bytes of files a talk holds. Checked by the copy that attaches, so it
 * bounds growth and is not a promise about what a peer wrote.
 *
 * The files are in the document, and every save, recovery snapshot and change
 * handles the whole document. Measured on a fast laptop (2026-11-30): the
 * session's pass after one posted message blocks the page for about 85 ms at
 * 16 MB and 175 ms at 32 MB, and a phone is slower. A talk already over this
 * still opens and saves; it only takes no more files.
 */
export const MAX_POOL_BYTES = 16 * 1024 * 1024
/** Longest file name kept. */
export const MAX_FILE_NAME = 120

/** A file on its way into a message: what the message will say, and the bytes. */
export interface NewFile { key: string; name: string; mime: string; size: number; dataUri: string }

const ASSET_PREFIX = 'data:application/octet-stream;base64,'

/** Bytes as the pool stores them. ONE fixed type, whatever the file was: the
 *  pool never says what its bytes are, so nothing can be told to trust it. */
export function bytesToAsset(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return ASSET_PREFIX + btoa(s)
}

/** The pool key for some bytes: `s` + the first 132 bits of their SHA-256. */
export async function assetKey(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
  return 's' + btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 22)
}

/** The bytes under a pool key, or null when this copy does not hold them (or
 *  holds something that is not base64 bytes). `key` is a peer's text: only an
 *  OWN entry counts, so `__proto__` finds nothing. */
export function assetBytes(doc: TalkDoc, key: string): Uint8Array | null {
  const pool = doc.assets
  if (!isObj(pool) || !Object.hasOwn(pool, key)) return null
  const uri = pool[key]
  const m = typeof uri === 'string' ? /^data:[^;,]*;base64,/.exec(uri) : null
  if (!m) return null
  try {
    const raw = atob((uri as string).slice(m[0].length))
    const out = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
    return out
  } catch { return null }
}

/**
 * Put bytes in the pool under `key` and return the key they ended up under.
 *
 * The same bytes are stored once. A key that is taken by DIFFERENT bytes (a
 * damaged file, or a peer that wrote something else there) is never trusted to
 * be ours: the new bytes get a `~n` variant, because content-addressed storage
 * that believes a wrong key does not fail, it shows another file.
 */
export function internAsset(doc: TalkDoc, key: string, dataUri: string): string {
  if (!isObj(doc.assets)) doc.assets = {}
  const pool = doc.assets
  for (let n = 0; ; n++) {
    const k = n ? `${key}~${n}` : key
    if (!Object.hasOwn(pool, k)) { pool[k] = dataUri; return k }
    if (pool[k] === dataUri) return k
  }
}

/** Why a file of this size cannot be attached, or null when it can. */
export function fileRefusal(size: number): 'empty' | 'too-large' | null {
  if (!(size > 0)) return 'empty'
  return size > MAX_FILE_BYTES ? 'too-large' : null
}

/** A message's files, whatever the field holds: at most 16, each with a key. */
export function filesOf(m: Message): FileRef[] {
  if (!Array.isArray(m.files)) return []
  const out: FileRef[] = []
  for (const f of m.files as unknown[]) {
    if (!isObj(f) || typeof f.key !== 'string' || !f.key) continue
    out.push({
      key: f.key,
      name: typeof f.name === 'string' ? f.name : '',
      mime: typeof f.mime === 'string' ? f.mime : '',
      size: typeof f.size === 'number' && Number.isFinite(f.size) && f.size >= 0 ? f.size : 0,
    })
    if (out.length === 16) break
  }
  return out
}

/** Roughly how many bytes of files the pool holds. */
export function poolBytes(doc: TalkDoc): number {
  let n = 0
  if (isObj(doc.assets)) for (const v of Object.values(doc.assets)) if (typeof v === 'string') n += Math.floor(v.length * 3 / 4)
  return n
}

/**
 * Remove pool entries no message names any more: of `keys`, or of the whole
 * pool when none are given. Returns how many went.
 *
 * Messages are the pool's only users in a talk. The removal is an ordinary
 * change, so it reaches the other copies like the delete that caused it.
 */
export function dropUnusedAssets(doc: TalkDoc, keys?: string[]): number {
  const assets = isObj(doc.assets) ? doc.assets : {}
  // a copy can hold the reference and not the bytes yet: both must go, or the
  // reference fetches a deleted file back
  const blobs = isObj(doc.blobs) ? doc.blobs : {}
  const used = new Set<string>()
  for (const c of doc.channels) for (const m of c.messages) for (const f of filesOf(m)) used.add(f.key)
  let n = 0
  for (const k of new Set(keys ?? [...Object.keys(assets), ...Object.keys(blobs)])) {
    if (used.has(k) || (!Object.hasOwn(assets, k) && !Object.hasOwn(blobs, k))) continue
    delete assets[k]
    delete blobs[k]
    n++
  }
  return n
}

// Controls (C0, DEL, C1), the bidi marks and overrides that make `exe.png`
// read as `gnp.exe`, and the byte-order mark.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** A file name as it is SHOWN: one line, nothing invisible, not endless. Still
 *  a peer's text: put it on screen with textContent. */
export function shownFileName(name: unknown): string {
  const s = (typeof name === 'string' ? name : '').replace(/[\r\n\t]+/g, ' ').replace(UNSEEN, '').trim()
  return [...s].slice(0, 200).join('')
}

/**
 * A file name that is safe to SAVE under: no path separator, no control or
 * bidi character, none of the characters a file system refuses, no leading
 * dot (so never `.`, `..` or a hidden file), no trailing dot or space, not a
 * device name, and not longer than MAX_FILE_NAME with its extension kept.
 * Never empty.
 */
export function safeFileName(name: unknown): string {
  let s = (typeof name === 'string' ? name : '').normalize('NFC')
    .replace(/[\r\n\t]+/g, ' ').replace(UNSEEN, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ').trim()
    .replace(/^\.+/, '').replace(/[. ]+$/, '').trim()
  const chars = [...s]
  if (chars.length > MAX_FILE_NAME) {
    // `.bento.html` is one extension: a clipped document still opens as one
    const ext = /(\.bento\.html|\.[A-Za-z0-9]{1,8})$/i.exec(s)?.[0] ?? ''
    s = chars.slice(0, MAX_FILE_NAME - ext.length).join('').replace(/[. ]+$/, '') + ext
  }
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) s = '_' + s
  return s || 'file'
}

/** A media type as stored: `type/subtype`, lower case, or the unknown type. */
export function cleanMime(mime: unknown): string {
  const s = (typeof mime === 'string' ? mime : '').trim().toLowerCase()
  return /^[a-z0-9][a-z0-9.+-]{0,40}\/[a-z0-9][a-z0-9.+-]{0,60}$/.test(s) ? s : 'application/octet-stream'
}

/** A size in words. English and fixed: this is what the text export writes. */
export function humanBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`
}

// ───────────────────────────────────────────────────────────────── threads
//
// A thread is a root message and every message whose `re` chain leads to it:
// a reply to a reply belongs to the root's thread. There is no thread object
// in the format, only `re`, so a thread is always computed.

/**
 * message id → the id of its thread's root, for every message of a channel.
 *
 * `re` is whatever a peer wrote, so the walk assumes nothing. A parent that is
 * not in the channel (deleted, or never there) ends the walk: the message that
 * named it is a root. A cycle, which no build writes but a file can hold, has
 * no top; its root is the member that comes first in the channel, the same
 * one on every replica.
 */
export function threadRoots(ch: Channel): Map<string, string> {
  const at = new Map<string, number>()
  ch.messages.forEach((m, i) => at.set(m.id, i))
  const roots = new Map<string, string>()
  for (const m of ch.messages) {
    if (roots.has(m.id)) continue
    const path: string[] = []
    const seen = new Set<string>()
    let cur = m
    let root: string
    for (;;) {
      path.push(cur.id)
      seen.add(cur.id)
      const up = typeof cur.re === 'string' ? at.get(cur.re) : undefined
      if (up === undefined) { root = cur.id; break }
      const parent = ch.messages[up]
      const known = roots.get(parent.id)
      if (known !== undefined) { root = known; break }
      if (seen.has(parent.id)) {
        const loop = path.slice(path.indexOf(parent.id))
        root = loop.reduce((a, b) => (at.get(a)! <= at.get(b)! ? a : b))
        break
      }
      cur = parent
    }
    for (const id of path) roots.set(id, root)
  }
  return roots
}

/** The id of the root of the thread a message is in. */
export function threadRoot(doc: TalkDoc, id: string): string | undefined {
  const hit = findMessage(doc, id)
  return hit && threadRoots(hit.channel).get(id)
}

/** The messages of the thread `id` is in: the root first, then its replies in
 *  the channel's order. Empty when there is no such message. */
export function threadOf(doc: TalkDoc, id: string): Message[] {
  const hit = findMessage(doc, id)
  if (!hit) return []
  const roots = threadRoots(hit.channel)
  const root = roots.get(id)
  const out = hit.channel.messages.filter((m) => m.id !== root && roots.get(m.id) === root)
  const top = hit.channel.messages.find((m) => m.id === root)
  return top ? [top, ...out] : out
}

/** The replies of a thread, without its root. */
export const repliesOf = (doc: TalkDoc, rootId: string): Message[] =>
  threadRoot(doc, rootId) === rootId ? threadOf(doc, rootId).slice(1) : []

// ───────────────────────────────────────────────────────────────── mentions
//
// The text keeps a plain `@Name`; `mentions` holds the author ids that were
// picked. Both are claims by the sending copy.

/** A message's mentioned ids, whatever the field holds. */
export const mentionsOf = (m: Message): string[] =>
  Array.isArray(m.mentions) ? m.mentions.filter((x): x is string => typeof x === 'string' && !!x) : []

/** Everyone who has written in this talk: author id → the names they wrote
 *  under, oldest first (the last one is the name to offer). */
export function people(doc: TalkDoc): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const c of doc.channels) {
    for (const m of c.messages) {
      if (!m.by || !m.name) continue
      const names = out.get(m.by)
      if (!names) out.set(m.by, [m.name])
      else if (names.at(-1) !== m.name) { const i = names.indexOf(m.name); if (i >= 0) names.splice(i, 1); names.push(m.name) }
    }
  }
  return out
}

const WORD = /[\p{L}\p{N}_]/u

/** `text` cut into runs, the `@Name` runs for the given names marked. A name
 *  counts only as a whole word after its `@`, and the longest name wins. */
export function splitMentions(text: string, names: string[]): Array<{ v: string; name?: string }> {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length)
  const out: Array<{ v: string; name?: string }> = []
  let from = 0
  let i = sorted.length ? text.indexOf('@') : -1
  while (i >= 0) {
    const name = (i === 0 || !WORD.test(text[i - 1]))
      ? sorted.find((n) => text.startsWith(n, i + 1) && !WORD.test(text[i + 1 + n.length] ?? ' '))
      : undefined
    if (name !== undefined) {
      if (i > from) out.push({ v: text.slice(from, i) })
      out.push({ v: '@' + name, name })
      from = i + 1 + name.length
    }
    i = text.indexOf('@', name !== undefined ? from : i + 1)
  }
  if (from < text.length) out.push({ v: text.slice(from) })
  return out
}

/** Longest list of mentions one message carries. */
export const MAX_MENTIONS = 50

/** The ids to store with `text`: the picked people whose `@Name` is still in
 *  it. A pick the author then deleted is not a mention. */
export function mentionIds(text: string, picks: Author[]): string[] {
  const out: string[] = []
  for (const p of picks) {
    if (!p.by || !p.name || out.includes(p.by)) continue
    if (splitMentions(text, [p.name]).some((r) => r.name !== undefined)) out.push(p.by)
  }
  return out.slice(0, MAX_MENTIONS)
}

// ───────────────────────────────────────────────────────────────── reading

/** The furthest a Date reaches either side of the epoch, in ms (ECMAScript's
 *  time value range). */
export const MAX_TIME = 8.64e15

/**
 * A peer-supplied time as a moment a Date can hold, or 0: "unknown", as
 * parseDoc already makes a time that is not a number.
 *
 * Every time in a talk is a claim by the copy that wrote it, and JSON carries
 * any finite number: `1e300` is one, and `new Date(1e300).toISOString()`
 * throws. Whatever formats or orders a message's, a pin's or a reaction's
 * time goes through this, so no such number can stop the talk from being
 * drawn. The stored value is never changed: the file keeps what was written.
 */
export const timeOf = (at: unknown): number =>
  typeof at === 'number' && Number.isFinite(at) && Math.abs(at) <= MAX_TIME ? at : 0

/** A sort comparator over two peer-supplied times, the newest first. An
 *  unknown time (timeOf's 0) is the oldest of all, older than any real time
 *  before 1970 too; two unknown ones are equal. */
export function newestFirst(a: unknown, b: unknown): number {
  const x = timeOf(a)
  const y = timeOf(b)
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1)
  return y - x
}

export interface SearchHit {
  channel: Channel
  message: Message
  /** where the query's words are in `message.text`: [start, end) ranges of
   *  the original string, sorted and merged (empty when only the name, a
   *  file name or a filter matched) */
  ranges: Array<[number, number]>
  /** the message just before and just after it in its channel, for context */
  prev?: Message
  next?: Message
}

export interface SearchOptions {
  /** the reader's author id, for from:me, mentions:me and @me */
  me?: string
  /** minutes EAST of UTC the reader's days are counted in (before:/after:/on:);
   *  omitted, the runtime's own zone. For tests. */
  tz?: number
}

export interface SearchResult {
  query: Query
  hits: SearchHit[]
  /** how many messages matched, before `limit` */
  total: number
}

/** Messages whose folded text, name and file names hold every word, cached by
 *  message object and checked against what they were made from (an edit
 *  changes the text in place). */
const hayCache = new WeakMap<Message, { src: string; hay: string }>()
function hayOf(m: Message): string {
  const src = [String(m.text ?? ''), String(m.name ?? ''), ...filesOf(m).map((f) => String(f.name ?? '')), ...(pollOf(m)?.options ?? [])].join('\n')
  const hit = hayCache.get(m)
  if (hit && hit.src === src) return hit.hay
  const hay = fold(src)
  hayCache.set(m, { src, hay })
  return hay
}

/** Whether a message's text holds a link, cached as hayOf is: parsing the
 *  markdown of every message on every keystroke of `has:link` is ~200 ms over
 *  50 000 messages, the cached answer a map lookup. */
const linkCache = new WeakMap<Message, { src: string; has: boolean }>()
const hasLink = (m: Message): boolean => {
  const src = String(m.text ?? '')
  const hit = linkCache.get(m)
  if (hit && hit.src === src) return hit.has
  const walk = (ns: Inline[]): boolean => ns.some((n) => n.t === 'link' || ('c' in n && walk(n.c)))
  const has = parseMd(src).some((b) => b.t !== 'pre' && walk(b.c))
  linkCache.set(m, { src, has })
  return has
}

/** The talk searched for `query` (query.ts: words, "phrases", from: in: has:
 *  is:thread mentions: before: after: on:). Runs over the open talk in memory:
 *  search is local by construction, because the relay holds only ciphertext.
 *  Hits are newest first. */
export function searchTalk(doc: TalkDoc, query: string, limit = 200, opts: SearchOptions = {}): SearchResult {
  const q = parseQuery(query)
  const result: SearchResult = { query: q, hits: [], total: 0 }
  if (isEmpty(q)) return result
  const me = opts.me ?? ''

  // in: — a channel named exactly that, else every channel whose name starts so
  let channels = doc.channels
  if (q.in.length) {
    const names = doc.channels.map((c) => fold(String(c.name ?? '')))
    channels = doc.channels.filter((_, i) => q.in.some((w) => names[i] === w || (!names.includes(w) && names[i].startsWith(w))))
  }
  // mentions:<name> — the author ids that have written under such a name
  let mentionIdsWanted: Set<string> | null = null
  if (q.mentions.length) {
    mentionIdsWanted = new Set()
    if (me && q.mentions.includes('me')) mentionIdsWanted.add(me)
    for (const [by, names] of people(doc)) {
      if (q.mentions.some((w) => w !== 'me' && names.some((n) => nameMatches(fold(n), w)))) mentionIdsWanted.add(by)
    }
  }
  const reacted = new Set<string>()
  if (q.has.includes('reaction') && doc.reacts && isObj(doc.reacts)) {
    for (const k of Object.keys(doc.reacts)) { const sp = k.indexOf(' '); if (sp > 0) reacted.add(k.slice(0, sp)) }
  }

  const all: Array<{ channel: Channel; i: number }> = []
  for (const channel of channels) {
    let roots: Map<string, string> | null = null
    let size: Map<string, number> | null = null
    if (q.thread) {
      roots = threadRoots(channel)
      size = new Map()
      for (const r of roots.values()) size.set(r, (size.get(r) ?? 0) + 1)
    }
    channel.messages.forEach((message, i) => {
      if (q.from.length) {
        const n = fold(String(message.name ?? ''))
        // `me` is the reader, never a name: from:me must not find "Melissa"
        if (!q.from.some((w) => (w === 'me' ? !!me && message.by === me : nameMatches(n, w)))) return
      }
      if (mentionIdsWanted && !mentionsOf(message).some((id) => mentionIdsWanted!.has(id))) return
      if (!dayPasses(q, dayOf(message.at, opts.tz))) return
      for (const h of q.has) {
        if (h === 'file' && !filesOf(message).length) return
        if (h === 'pin' && !isPinned(doc, message.id)) return
        if (h === 'reaction' && !reacted.has(message.id)) return
      }
      if (roots && size && (size.get(roots.get(message.id) ?? message.id) ?? 0) < 2) return
      if (q.terms.length) {
        const hay = hayOf(message)
        if (!q.terms.every((w) => hay.includes(w))) return
      }
      // the dearest test last, on what every cheaper one let through
      if (q.has.includes('link') && !hasLink(message)) return
      all.push({ channel, i })
    })
  }
  // an unknown time (timeOf) sorts as the oldest
  all.sort((a, b) => newestFirst(a.channel.messages[a.i].at, b.channel.messages[b.i].at))
  result.total = all.length
  result.hits = all.slice(0, Math.max(0, limit)).map(({ channel, i }) => ({
    channel,
    message: channel.messages[i],
    ranges: matchRanges(String(channel.messages[i].text ?? ''), q.terms),
    prev: channel.messages[i - 1],
    next: channel.messages[i + 1],
  }))
  return result
}

/** Every message matching `query` (see searchTalk), newest first. */
export function search(doc: TalkDoc, query: string, limit = 200, opts: SearchOptions = {}): SearchHit[] {
  return searchTalk(doc, query, limit, opts).hits
}

export const messageCount = (doc: TalkDoc): number =>
  doc.channels.reduce((n, c) => n + c.messages.length, 0)
