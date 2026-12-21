// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The one way out. Everything that leaves the open document as text or bytes
// (a save, a password save, window.bento.serialize, a recovery snapshot, an
// export) goes through outgoing() BEFORE any bytes are made, and what is
// written is made from what outgoing() RETURNS:
//
//   1. a document goes through model.ts forFile, which keeps only the listed
//      fields of an account. It removes; it never stops a save;
//      Mail a sync projected into the open document (remote.ts) is left out
//      first: the provider is the record, and the file holds descriptors;
//   2. every string, field names included, is compared with each token this
//      page actually holds. This is EXACT, never a guess, so mail that merely
//      talks about tokens is unaffected. If one is there, nothing is written.
//
// VALUES are compared, not finished text: JSON escapes characters and .ics
// folds lines, and either could hide a token. An encrypted save is checked
// before it is encrypted for the same reason. The result is a COPY (containers
// new, strings shared), so nothing can change between the check and the write:
// the kernel may wait for a permission prompt before it makes the file.
//
// What it cannot see: a token that is encoded inside a string (a base64 MIME
// part, say) or split across two strings.
//
// scripts/test-mail-grants.ts lists every file that writes out of the app, so
// a new way out fails that rig until it is added there and uses this.

import { forFile, type MailDoc } from './model.ts'
import { holdsToken } from './grants.ts'
import { withoutRemote } from './remote.ts'

export class HeldTokenError extends Error {
  /** Where it was found, like `folders[0].title`. Never the token. */
  readonly place: string
  constructor(place: string) {
    super('bento/mail: a sign-in token is in what was about to be written, so nothing was written')
    this.name = 'HeldTokenError'
    this.place = place
  }
}

function checked(v: unknown, place: string): unknown {
  if (typeof v === 'string') {
    if (holdsToken(v)) throw new HeldTokenError(place)
    return v
  }
  if (Array.isArray(v)) return v.map((x, i) => checked(x, `${place}[${i}]`))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v)) {
      if (k === '__proto__') continue
      // a field name that holds a token is never quoted
      if (holdsToken(k)) throw new HeldTokenError(`${place} (a field name)`)
      const x = (v as Record<string, unknown>)[k]
      if (typeof x !== 'function') out[k] = checked(x, place ? `${place}.${k}` : k)
    }
    return out
  }
  return v
}

/** What may be written. Throws HeldTokenError, and then nothing may be.
 *  `doc`: the whole document. `part`: data an export is made from. */
export function outgoing(kind: 'doc', value: MailDoc): MailDoc
export function outgoing<T>(kind: 'part', value: T, place: string): T
export function outgoing(kind: 'doc' | 'part', value: unknown, place = ''): unknown {
  return checked(kind === 'doc' ? forFile(withoutRemote(value as MailDoc)) : value, place)
}
