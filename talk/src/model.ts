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
//    readers.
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
// Formats are additive (docs/PLATFORM.md §3): every key this build does not
// know is kept through load and save.

import type { CollabCreds, BlobRef } from '../../kernel/src/sync/crdt.ts'
import { DOC_MAPS } from './docclass.ts'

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
  [extra: string]: unknown
}

export interface Channel {
  id: string
  name: string
  topic?: string
  messages: Message[]
  [extra: string]: unknown
}

/** A pinned message: who pinned it (a CLAIM, as `Message.by` is) and when
 *  (their clock). */
export interface Pin { by: string; at: number }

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

/** The reactions offered. A short fixed set keeps the map's keys bounded and
 *  the picker one row. */
export const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '✅'] as const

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

export function post(doc: TalkDoc, channelId: string, who: Author, text: string, re?: string, now = Date.now(), mentions?: string[]): Message | null {
  const ch = channelOf(doc, channelId)
  const body = text.replace(/\r\n?/g, '\n').slice(0, MAX_TEXT)
  if (!ch || !body.trim()) return null
  const m: Message = { id: uid('m'), by: who.by, name: who.name, at: now, text: body }
  if (re && ch.messages.some((x) => x.id === re)) m.re = re
  if (mentions?.length) m.mentions = [...new Set(mentions)]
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
  dropDanglingPins(doc)
  return true
}

export function toggleReact(doc: TalkDoc, messageId: string, emoji: string, by: string, now = Date.now()): boolean {
  if (!findMessage(doc, messageId) || !(REACTIONS as readonly string[]).includes(emoji)) return false
  const k = reactKey(messageId, emoji, by)
  const map = (doc.reacts ??= {})
  if (Object.hasOwn(map, k)) delete map[k]
  else map[k] = now
  return true
}

/** Reactions of one message: emoji → the author ids who chose it, in the
 *  fixed order of REACTIONS. */
export function reactionsOf(doc: TalkDoc, messageId: string): Array<{ emoji: string; by: string[] }> {
  const out = new Map<string, string[]>()
  const pre = messageId + ' '
  for (const k of Object.keys(doc.reacts ?? {})) {
    if (!k.startsWith(pre)) continue
    const rest = k.slice(pre.length)
    const at = rest.indexOf(' ')
    if (at <= 0) continue
    const emoji = rest.slice(0, at)
    const list = out.get(emoji) ?? []
    list.push(rest.slice(at + 1))
    out.set(emoji, list)
  }
  return (REACTIONS as readonly string[]).filter((e) => out.has(e)).map((emoji) => ({ emoji, by: out.get(emoji)! }))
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
  doc.channels = doc.channels.filter((c) => c.id !== id)
  dropDanglingPins(doc)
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

/** A channel's pinned messages, the newest pin first. A pin whose message is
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
  return out.sort((a, b) => b.at - a.at || (a.message.id < b.message.id ? -1 : a.message.id > b.message.id ? 1 : 0))
}

/** Pins whose message no longer exists are removed. They are already not
 *  listed (pinsOf); this keeps the map from only ever growing, and runs when
 *  someone pins, unpins or deletes. A pin that raced its message's delete is
 *  left by the merge and goes here. */
export function dropDanglingPins(doc: TalkDoc): number {
  const pins = doc.pins
  if (!pins || !isObj(pins)) return 0
  const keys = Object.keys(pins)
  if (!keys.length) return 0
  const ids = new Set<string>()
  for (const c of doc.channels) for (const m of c.messages) ids.add(m.id)
  let n = 0
  for (const k of keys) if (!ids.has(k)) { delete pins[k]; n++ }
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
  dropDanglingPins(doc)
  const map = (doc.pins ??= {})
  if (Object.hasOwn(map, messageId)) { delete map[messageId]; return 'unpinned' }
  if (pinsOf(doc, hit.channel.id).length >= MAX_PINS) return 'full'
  map[messageId] = { by, at: now }
  return 'pinned'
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

export interface SearchHit { channel: Channel; message: Message }

/** Every message whose text or author contains every word of `query`. Runs
 *  over the open talk in memory: search is local by construction, because the
 *  relay holds only ciphertext. */
export function search(doc: TalkDoc, query: string, limit = 200): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: SearchHit[] = []
  for (const channel of doc.channels) {
    for (const message of channel.messages) {
      const hay = (message.text + '\n' + message.name).toLowerCase()
      if (words.every((w) => hay.includes(w))) out.push({ channel, message })
    }
  }
  out.sort((a, b) => b.message.at - a.message.at)
  return out.slice(0, limit)
}

export const messageCount = (doc: TalkDoc): number =>
  doc.channels.reduce((n, c) => n + c.messages.length, 0)

/** The whole talk as markdown-ish plain text, one channel after another. */
export function toPlainText(doc: TalkDoc): string {
  const out: string[] = [`# ${doc.title}`, '']
  for (const c of doc.channels) {
    out.push(`## #${c.name}`, '')
    for (const m of c.messages) {
      const when = m.at ? new Date(m.at).toISOString().replace('T', ' ').slice(0, 16) : ''
      out.push(`**${m.name || 'someone'}** ${when}`.trim(), m.text, '')
    }
  }
  return out.join('\n')
}
