// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Undo of a deleted message: what is held, and how it goes back. Pure and
// DOM-free (scripts/test-talk-undo.ts runs it on the sync engine); the toast
// that offers it is undotoast.ts.
//
// THE DELETE IS REAL AT ONCE, AND UNDO IS A NEW CHANGE.
//
// The sync engine allows a node to come back under its own id: a delete is a
// tombstone, and an insert stamped after it out-ranks it ("undo-of-delete is a
// fresh ins carrying the full node", kernel/src/sync/crdt.ts). So a message is
// deleted the moment its author confirms, everywhere, exactly as before; Undo
// puts the SAME message back, and every copy brings it back under its id. What
// keeps its id keeps everything that points at it: replies' `re`, its pin and
// its reactions are keys on that id and are written back beside it.
//
// The alternative, hiding it here and deleting later, was refused: until the
// later delete the message would still be in the talk (in a save, in the
// recovery copy, at every other copy), and a closed tab or a crash would keep a
// message its author had deleted. Here a save during the undo window writes
// the talk without it, and the held copy lives only in this tab's memory: it
// is never saved, never kept in the browser, and gone when the toast is.
//
// What it costs: other people see the message leave and come back.

import type { BlobRef } from '../../kernel/src/sync/crdt.ts'
import {
  channelOf, deleteMessage, filesOf, findMessage, internAsset,
  type Message, type TalkDoc,
} from './model.ts'

/** Everything a deleted message took with it. Memory only, never saved. */
export interface Held {
  /** the talk it was deleted from: never restored into another one */
  docId: string
  channelId: string
  /** the ids of the messages before it and after it, nearest first, and its
   *  index then: where it goes back, whichever of them are still there */
  prev: string[]
  next: string[]
  index: number
  message: Message
  /** its pin, as it was stored */
  pin?: unknown
  /** its reaction keys (everyone's), as they were stored */
  reacts: Record<string, number>
  /** and, of a poll, its votes */
  votes: Record<string, number>
  /** the pool entries its files named: bytes, and references to bytes this
   *  copy did not hold */
  assets: Record<string, string>
  blobs: Record<string, BlobRef>
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Delete a message as deleteMessage does, and hand back what it took. Null
 *  when there is no such message (nothing changed). */
export function deleteHeld(doc: TalkDoc, id: string): Held | null {
  const hit = findMessage(doc, id)
  if (!hit) return null
  const index = hit.channel.messages.indexOf(hit.message)
  const held: Held = {
    docId: doc.docId,
    channelId: hit.channel.id,
    prev: hit.channel.messages.slice(0, index).map((m) => m.id).reverse(),
    next: hit.channel.messages.slice(index + 1).map((m) => m.id),
    index,
    message: clone(hit.message),
    reacts: {},
    votes: {},
    assets: {},
    blobs: {},
  }
  if (isObj(doc.pins) && Object.hasOwn(doc.pins, id)) held.pin = clone(doc.pins[id])
  if (isObj(doc.reacts)) for (const [k, v] of Object.entries(doc.reacts)) if (k.startsWith(id + ' ')) held.reacts[k] = v
  if (isObj(doc.votes)) for (const [k, v] of Object.entries(doc.votes)) if (k.startsWith(id + ' ')) held.votes[k] = v
  for (const f of filesOf(hit.message)) {
    if (isObj(doc.assets) && typeof doc.assets[f.key] === 'string') held.assets[f.key] = doc.assets[f.key] as string
    else if (isObj(doc.blobs) && isObj(doc.blobs[f.key])) held.blobs[f.key] = clone(doc.blobs[f.key] as BlobRef)
  }
  deleteMessage(doc, id)
  return held
}

/**
 * Put a held message back: the same id, where it was, with its files, its pin
 * its reactions and, of a poll, its votes.
 *
 * 'gone': its talk or its channel is not here any more (nothing changed).
 * 'here': a message with its id already is (nothing changed).
 */
export function restoreHeld(doc: TalkDoc, held: Held): 'restored' | 'gone' | 'here' {
  if (doc.docId !== held.docId) return 'gone'
  const ch = channelOf(doc, held.channelId)
  if (!ch) return 'gone'
  const id = held.message.id
  if (findMessage(doc, id)) return 'here'
  const m = clone(held.message)

  // the bytes first: a message never comes back naming a file it cannot show
  if (Array.isArray(m.files)) {
    for (const f of m.files as unknown[]) {
      if (!isObj(f) || typeof f.key !== 'string') continue
      const k = f.key
      const uri = held.assets[k]
      if (uri !== undefined) {
        // the same key may name other bytes by now; then these go in beside them
        if (!isObj(doc.assets) || !Object.hasOwn(doc.assets, k)) (doc.assets = isObj(doc.assets) ? doc.assets : {})[k] = uri
        else if (doc.assets[k] !== uri) f.key = internAsset(doc, k, uri)
      } else if (held.blobs[k] && !(isObj(doc.assets) && Object.hasOwn(doc.assets, k))) {
        // this copy only ever held the reference: put that back, unless one is there
        const blobs = (doc.blobs = isObj(doc.blobs) ? doc.blobs : {}) as Record<string, BlobRef>
        if (!Object.hasOwn(blobs, k)) blobs[k] = clone(held.blobs[k])
      }
    }
  }

  // where it was: after the nearest message before it that is still here, else
  // before the nearest one after it, else at its old index. (An index alone
  // is wrong once a message before it has gone: it would land after a later one.)
  const pos = new Map(ch.messages.map((x, i) => [x.id, i]))
  const before = held.prev.find((x) => pos.has(x))
  const after = before === undefined ? held.next.find((x) => pos.has(x)) : undefined
  const at = before !== undefined ? pos.get(before)! + 1
    : after !== undefined ? pos.get(after)!
      : Math.min(held.index, ch.messages.length)
  ch.messages.splice(at, 0, m)

  if (held.pin !== undefined) {
    if (doc.pins !== undefined && !isObj(doc.pins)) delete doc.pins
    const pins = (doc.pins ??= {}) as Record<string, unknown>
    if (!Object.hasOwn(pins, id)) pins[id] = clone(held.pin)
  }
  const keys = Object.entries(held.reacts)
  if (keys.length) {
    if (doc.reacts !== undefined && !isObj(doc.reacts)) delete doc.reacts
    const reacts = (doc.reacts ??= {})
    for (const [k, v] of keys) if (!Object.hasOwn(reacts, k)) reacts[k] = v
  }
  const cast = Object.entries(held.votes)
  if (cast.length) {
    if (doc.votes !== undefined && !isObj(doc.votes)) delete doc.votes
    const votes = (doc.votes ??= {})
    for (const [k, v] of cast) if (!Object.hasOwn(votes, k)) votes[k] = v
  }
  return 'restored'
}
