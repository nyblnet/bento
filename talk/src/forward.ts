// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Forwarding a message, and `#channel` in message text. Pure and DOM-free:
// the view (forwardui.ts) and the export call these, and
// scripts/test-talk-model.ts drives them directly.
//
// A FORWARD IS AN ORDINARY MESSAGE of the channel it was sent to, written by
// the person who forwarded it, with one optional field more:
//
//   fwd: { from, id, name, at, text, ch }
//
// the channel id and message id it came from, the original author's name and
// time, the original's text as it was when forwarded (at most MAX_TEXT), and
// the channel's name then. Everything in it is a CLAIM by the forwarding copy,
// exactly as `name` and `by` are: it decides how a message is drawn and
// nothing else.
//
// THREE CHOICES, each made so a build that predates `fwd` still does right:
//
// 1. The forwarded FILES are the forward's own `files`, the same refs under
//    the same pool keys (not `fwd.files`). The pool is counted by `files`
//    alone, in this build and every older one (model.ts dropUnusedAssets,
//    keep.ts), so deleting the original keeps the bytes the forward still
//    names on every copy; an older build shows the files; and the copy that
//    forwarded puts the bytes back if a delete races the forward, as it does
//    for a file it attached (keep.ts restore).
//
// 2. The message's `text` is the comment followed by a plain-text FALLBACK
//    an older build shows as a quote: "↪ Forwarded from Ana in #design:" and
//    the original's first lines. It is derived from `fwd` alone
//    (fallbackText), and in English whatever the forwarder's interface
//    language, so this build recognises it byte for byte and strips it
//    (commentOf); text an older build edited no longer ends with it, and is
//    then shown whole. Nothing is lost either way.
//
// 3. Forwarding a forward that carries no comment of its own forwards the
//    ORIGINAL (its `fwd` is copied), as Slack and Signal do: a chain of
//    forwards still says who wrote the words.

import { findMessage, channelOf, filesOf, ttlOf, fwdTtl, uid, MAX_TEXT, MAX_FILES, type Author, type Channel, type Message, type TalkDoc, type FileRef } from './model.ts'

/** Where a forwarded message came from, and what it said then. */
export interface Fwd {
  /** the channel id it was in */
  from: string
  /** its message id: the card jumps there while it still exists */
  id: string
  /** its author's display name, a claim */
  name: string
  /** its author's clock */
  at: number
  /** its plain text when it was forwarded, at most MAX_TEXT */
  text: string
  /** the channel's name when it was forwarded */
  ch: string
  /** the source channel's disappearing-message time then, if it had one: the
   *  forward goes when the original does (model.ts fwdTtl) */
  ttl?: number
}

/** How much of the original the plain-text fallback quotes. */
export const FALLBACK_CHARS = 600

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** A message's `fwd`, whatever the field holds: null when it is not one.
 *  `text` is cut to MAX_TEXT here too, since a peer may have written more. */
export function fwdOf(m: Message): Fwd | null {
  const f = m.fwd
  if (!isObj(f) || typeof f.id !== 'string' || !f.id) return null
  return {
    from: str(f.from),
    id: f.id,
    name: str(f.name),
    // a time a Date cannot hold is unknown, not drawn as one
    at: typeof f.at === 'number' && Math.abs(f.at) <= 8.64e15 ? f.at : 0,
    text: [...str(f.text)].slice(0, MAX_TEXT).join(''),
    ch: str(f.ch),
    ...(typeof f.ttl === 'number' && Number.isFinite(f.ttl) ? { ttl: f.ttl } : {}),
  }
}

/** One line of a name: no line breaks, no runs of space. */
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

/**
 * What an older build shows for a forward: one line saying where it came
 * from, then the start of the original as a quote. ENGLISH and derived from
 * `fwd` alone, so every build writes the same bytes for the same forward and
 * this one can recognise them (commentOf).
 */
export function fallbackText(f: Fwd): string {
  const who = oneLine(f.name) || 'Someone'
  const where = oneLine(f.ch)
  const head = `↪ Forwarded from ${who}${where ? ` in #${where}` : ''}:`
  const chars = [...f.text.replace(/\r\n?/g, '\n').trim()]
  const cut = chars.length > FALLBACK_CHARS ? chars.slice(0, FALLBACK_CHARS).join('').trimEnd() + '…' : chars.join('')
  if (!cut) return head
  return head + '\n' + cut.split('\n').map((l) => '> ' + l).join('\n')
}

/** The text a forward's sender wrote around it: `text` with the fallback taken
 *  off. Text that does not end with the fallback (an older build edited it) is
 *  returned whole. A message that is not a forward is its text. */
export function commentOf(m: Message): string {
  const f = fwdOf(m)
  if (!f) return m.text
  const fb = fallbackText(f)
  if (m.text === fb) return ''
  if (m.text.endsWith('\n\n' + fb)) return m.text.slice(0, -(fb.length + 2))
  return m.text
}

/** The text a forward stores: the comment, then the fallback. Never empty. */
export function forwardText(comment: string, f: Fwd): string {
  const fb = fallbackText(f)
  const room = Math.max(0, MAX_TEXT - fb.length - 2)
  const c = comment.replace(/\r\n?/g, '\n').trim().slice(0, room)
  return c ? c + '\n\n' + fb : fb
}

/**
 * Forward message `srcId` into channel `toId` as `who`, with an optional
 * comment. Returns the new message, or null when either is not here.
 *
 * Its files are the original's refs under the same pool keys: nothing is
 * copied, and the pool now has two users of those bytes.
 */
export function forwardMessage(doc: TalkDoc, srcId: string, toId: string, who: Author, comment = '', now = Date.now()): Message | null {
  const hit = findMessage(doc, srcId)
  const to = channelOf(doc, toId)
  if (!hit || !to) return null
  const src = hit.message
  const inner = fwdOf(src)
  const own = commentOf(src)
  const f: Fwd = inner && !own.trim()
    ? inner
    : { from: hit.channel.id, id: src.id, name: src.name, at: src.at, text: [...own].slice(0, MAX_TEXT).join(''), ch: hit.channel.name }
  // words that are themselves a forward keep the time they came with
  const ttl = f === inner ? fwdTtl(doc, src) : ttlOf(hit.channel)
  if (ttl) f.ttl = ttl
  const m: Message = { id: uid('m'), by: who.by, name: who.name, at: now, text: forwardText(comment, f), fwd: { ...f } }
  const files: FileRef[] = filesOf(src).slice(0, MAX_FILES).map((x) => ({ key: x.key, name: x.name, mime: x.mime, size: x.size }))
  if (files.length) m.files = files
  to.messages.push(m)
  return m
}

/** Edit a forward's comment: the fallback is kept, so older builds still show
 *  what was forwarded. A message that is not a forward gets `comment` as is. */
export function withComment(m: Message, comment: string): string {
  const f = fwdOf(m)
  return f ? forwardText(comment, f) : comment
}

// ───────────────────────────────────────────────────────────── #channel

const NAME_CHAR = /[\p{L}\p{N}_-]/u

/** `text` cut into runs, the `#name` runs for channels in `names` marked. A
 *  name counts only after a non-word character (or at the start) and before
 *  one that cannot be part of a channel name; the longest name wins. Like a
 *  mention, a link is drawn from plain text at render time: nothing is
 *  stored for it. */
export function splitChannels(text: string, names: string[]): Array<{ v: string; ch?: string }> {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length)
  const out: Array<{ v: string; ch?: string }> = []
  let from = 0
  let i = sorted.length ? text.indexOf('#') : -1
  while (i >= 0) {
    const ok = i === 0 || !/[\p{L}\p{N}_&#]/u.test(text[i - 1])
    const name = ok ? sorted.find((n) => text.startsWith(n, i + 1) && !NAME_CHAR.test(text[i + 1 + n.length] ?? ' ')) : undefined
    if (name !== undefined) {
      if (i > from) out.push({ v: text.slice(from, i) })
      out.push({ v: '#' + name, ch: name })
      from = i + 1 + name.length
    }
    i = text.indexOf('#', name !== undefined ? from : i + 1)
  }
  if (from < text.length) out.push({ v: text.slice(from) })
  return out
}

/** The channel names `text` links to, of those in `names`, in order, once. */
export function channelRefs(text: string, names: string[]): string[] {
  if (!text.includes('#')) return []
  const out: string[] = []
  for (const r of splitChannels(text, names)) if (r.ch !== undefined && !out.includes(r.ch)) out.push(r.ch)
  return out
}

/** The channels whose name contains `query`, those that start with it first,
 *  at most `max`. The CHANNELS, not their names: two people adding one name at
 *  the same moment leave two channels of it, and a forward goes to the one
 *  that was picked. */
export function channelMatches(doc: TalkDoc, query: string, max = 8): Channel[] {
  const q = query.toLowerCase()
  return doc.channels.filter((c) => c.name.includes(q))
    .sort((a, b) => Number(!a.name.startsWith(q)) - Number(!b.name.startsWith(q)) || a.name.localeCompare(b.name))
    .slice(0, max)
}

/** The names the `#` list offers for `query`, each once: a link is by name. */
export const channelChoices = (doc: TalkDoc, query: string, max = 8): string[] =>
  [...new Set(channelMatches(doc, query, Infinity).map((c) => c.name))].slice(0, max)
