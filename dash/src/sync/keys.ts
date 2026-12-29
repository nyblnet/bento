// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A workbook gets its keys when it is first shared.
//
// It is made with some, switched off (`on: false, shared: false`), as every shipped version makes a document without
// any one that joins; they never open a room. The first share replaces them (online.ts `startSharing`).
//
// The workbook's other windows, and a file here that was not saved since, still hold the first ones. They find the new
// ones in a record that only a holder of the first can open: it goes to the windows with the word that sharing is on
// (session.ts `announceSharing`), and stays in this browser.
//
// A PORT of the same functions in kernel/src/sync/online.ts, like the rest of dash's transport (online.ts says why).
// The record is ONE format, under one name: scripts/test-dash-first-share.ts opens each side's with the other.

import { lsDel, lsGet, lsSet } from '../../../kernel/src/storage.ts'
import { carryThroughRotation } from '../../../kernel/src/docfields.ts'
import { b64u, mintCollab, type CollabBlock, type CollabCreds } from './online.ts'

export interface SealedKeys { room: string; i: string; d: string }
export interface NextKeys { creds: Omit<CollabCreds, 'shared'>; sealed: SealedKeys }

/** the id in a room's address, whatever the relay (as in kernel/src/sync/keyproof.ts) */
function roomIdOf(room: string | undefined): string | null {
  if (typeof room !== 'string' || !room) return null
  const seg = room.split('?')[0].split('/').filter(Boolean).pop()
  return seg && /^[A-Za-z0-9_-]+$/.test(seg) ? seg : null
}
const keptAs = (room: string): string => `bento-share-${roomIdOf(room) ?? ''}`
const kept = (room: string): (Partial<SealedKeys> & { reset?: unknown }) | null => { try { return JSON.parse(lsGet(keptAs(room)) ?? 'null') } catch { return null } }
const sealKey = (old: CollabBlock): Promise<CryptoKey> => crypto.subtle.importKey('raw', b64u.dec(old.key) as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])

/** Access to this room was reset from this browser: nothing leads there any more, and no window joins it. (`heard`: also
 *  where the browser stores nothing.) */
const heard = new Set<string>()
export const wasReset = (room: string): boolean => heard.has(keptAs(room)) || kept(room)?.reset === true
export const hearReset = (room: string): void => { if (roomIdOf(room)) heard.add(keptAs(room)) }
export const noteReset = (room: string): void => { hearReset(room); lsSet(keptAs(room), '{"reset":true}') }
/** Does this copy speak for the workbook itself: its owner's, or one from before there were owners? (Not an invited or a
 *  view-only one.) Only such a one notes a reset, and can take keys of its own. */
export const ownCopy = (c: CollabBlock): boolean => c.role !== 'reader' && (c.role as string) !== 'audience' && (!!c.ownerPriv || !c.invite)
/** Has this copy the keys from before access was reset in this browser? It stays off, whoever it was made for. */
export const hasOldKeys = (c: CollabBlock | undefined): boolean => !!c?.room && !neverSharedYet(c) && wasReset(c.room)
/** Can this browser keep a record at all? */
export const stores = (): boolean => { const k = 'bento-share-?', can = lsSet(k, '?'.repeat(80)); lsDel(k); return can }
/** Which room this one took the place of, for a copy from before that is loaded over this window. An address, no key. */
export const cameFrom = (room: string): string | null => lsGet(`bento-share-was-${roomIdOf(room) ?? ''}`)
export const noteFrom = (room: string, was: string): void => { lsSet(`bento-share-was-${roomIdOf(room) ?? ''}`, was) }
export const keepKeys = (sealed: SealedKeys): void => { lsSet(keptAs(sealed.room), JSON.stringify(sealed)) }

/** The keys this browser already shares this workbook with, if it was shared from here. */
export async function keptKeys(old: CollabBlock): Promise<NextKeys | null> {
  const sealed = kept(old.room), creds = sealed && await openKeys(old, sealed)
  return creds && !wasReset(creds.room) ? { creds, sealed: sealed as SealedKeys } : null
}

/** The keys this workbook is shared with from now on, the same in every window. Null when it keeps those it has: it was
 *  shared before, or this copy is not its owner's. */
export async function nextKeys(old: CollabBlock | undefined): Promise<NextKeys | null> {
  if (!old || !neverSharedYet(old) || old.v !== 2 || !old.ownerPriv) return null
  const had = await keptKeys(old)
  if (had) return had
  const { shared: _shared, ...creds } = await mintCollab(), sealed = await seal(old, creds)
  const other = await keptKeys(old) // another window may have been quicker
  if (other) return other
  if (sealed.d) keepKeys(sealed)
  return { creds, sealed }
}

/** `creds` for whoever holds `old`. (With a key that is none nobody does: the workbook gets good ones, and tells no window.) */
export async function seal(old: CollabBlock, creds: NextKeys['creds']): Promise<SealedKeys> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  try {
    const d = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(old), new TextEncoder().encode(JSON.stringify(creds)))
    return { room: old.room, i: b64u.enc(iv), d: b64u.enc(new Uint8Array(d)) }
  } catch { return { room: old.room, i: '', d: '' } }
}

/** Open such a record with the keys it replaces. Null: it is not for them, or not whole. */
export async function openKeys(old: CollabBlock, s: unknown): Promise<NextKeys['creds'] | null> {
  const { room: was, i, d } = (s && typeof s === 'object' ? s : {}) as Partial<SealedKeys>
  if (was !== old.room || typeof i !== 'string' || typeof d !== 'string') return null
  try {
    const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u.dec(i) as BufferSource }, await sealKey(old), b64u.dec(d) as BufferSource)
    const { room, key, owner, ownerPriv } = JSON.parse(new TextDecoder().decode(text)) as CollabCreds
    // a room is its owner's: any other pair would open nothing
    const commit = b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', b64u.dec(owner) as BufferSource)))
    if (roomIdOf(room) !== `w${commit}` || typeof key !== 'string' || typeof ownerPriv !== 'string') return null
    return { room, key, on: false, v: 2, owner, ownerPriv, role: 'writer' }
  } catch { return null }
}

/** `old` with other keys, and with what a workbook keeps through that (docfields.ts). */
export const withKeys = (old: CollabBlock, creds: CollabBlock): CollabBlock => carryThroughRotation({ ...creds }, old)

export const neverSharedYet = (c: CollabBlock | undefined): boolean => c?.on === false && c.shared === false
