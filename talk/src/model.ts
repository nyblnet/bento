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
// Formats are additive (docs/PLATFORM.md §3): every key this build does not
// know is kept through load and save.

import type { CollabCreds, BlobRef } from '../../kernel/src/sync/crdt.ts'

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
  [extra: string]: unknown
}

export interface Channel {
  id: string
  name: string
  topic?: string
  messages: Message[]
  [extra: string]: unknown
}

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
  // A newer build's file opens, locked: this build may not understand what it
  // would be rewriting.
  if (doc.version > VERSION) return { ok: true, doc, repaired, frozen: 'version' }
  return { ok: true, doc, repaired }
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

export function post(doc: TalkDoc, channelId: string, who: Author, text: string, re?: string, now = Date.now()): Message | null {
  const ch = channelOf(doc, channelId)
  const body = text.replace(/\r\n?/g, '\n').slice(0, MAX_TEXT)
  if (!ch || !body.trim()) return null
  const m: Message = { id: uid('m'), by: who.by, name: who.name, at: now, text: body }
  if (re && ch.messages.some((x) => x.id === re)) m.re = re
  ch.messages.push(m)
  return m
}

export function editMessage(doc: TalkDoc, id: string, text: string, now = Date.now()): boolean {
  const hit = findMessage(doc, id)
  const body = text.replace(/\r\n?/g, '\n').slice(0, MAX_TEXT)
  if (!hit || !body.trim() || hit.message.text === body) return false
  hit.message.text = body
  hit.message.edited = now
  return true
}

export const reactKey = (messageId: string, emoji: string, by: string): string => `${messageId} ${emoji} ${by}`

export function deleteMessage(doc: TalkDoc, id: string): boolean {
  const hit = findMessage(doc, id)
  if (!hit) return false
  hit.channel.messages = hit.channel.messages.filter((m) => m.id !== id)
  // its reactions go with it, or the map only ever grows
  if (doc.reacts) for (const k of Object.keys(doc.reacts)) if (k.startsWith(id + ' ')) delete doc.reacts[k]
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
  return true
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
