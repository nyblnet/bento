// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Reading the sealed responses out of a COLLECTOR FILE that was handed back
// to the form's owner. Pure: text in, envelopes out.
//
// THE FILE IS NEVER PARSED AS HTML, RENDERED OR RUN. It came from another
// device; all that is wanted from it is one JSON block. So it is read as a
// string: find the one `#bento-doc` block the way a saved shell writes it,
// JSON.parse its body, and keep only exact-shape envelopes sealed for THIS
// form. Whether an envelope is really a response is decided later, by opening
// it with the owner's key.
//
// Strict on purpose. A shape this module does not expect (two blocks, a block
// inside a comment, a body holding `<`) is "could not be read", never a guess:
// the owner can always ask for the `.bento-response` file instead.

import { FORMAT, VERSION, MAX_SEALED_BYTES, readSealed } from './model.ts'
import type { Envelope } from './contract.ts'

/** The most text a collector file can be: its envelopes, and room for the
 *  shell and the questions. More is refused by its length alone. */
export const MAX_COLLECTOR_FILE_CHARS = MAX_SEALED_BYTES + 8 * 1024 * 1024

/** Exactly what kernel save writes; `<` never occurs in a block's body (it is
 *  written as a backslash-u escape), so the body ends at the first `<`. */
// Both are joined at run time: neither literal may sit in the bundle, where the
// closer would end the script carrying this code and the opener would read as
// a second block to this very scanner.
const OPEN = ['<scr', 'ipt type="application/bento+json" id="bento', '-doc">'].join('')
const CLOSE = ['</scr', 'ipt>'].join('')

export type CollectorFile =
  | { ok: true; /** which collector it is */ docId: unknown; envelopes: Envelope[]; /** entries of `sealed` that were not kept */ dropped: number; /** written by a newer build: never write over it */ newer: boolean }
  | { ok: false }

const NO: CollectorFile = { ok: false }

/** Whether a text is a file to read with this module rather than a response
 *  file or pasted codes. */
export const looksLikeHtml = (text: string): boolean => typeof text === 'string' && text.trimStart()[0] === '<'

/** The body of the one `#bento-doc` block, or null. */
function blockBody(text: string): string | null {
  let at = -1
  for (let i = text.indexOf(OPEN); i !== -1; i = text.indexOf(OPEN, i + 1)) {
    // an opener inside a comment is text, not a block
    if (text.lastIndexOf('<!--', i) > text.lastIndexOf('-->', i)) continue
    if (at !== -1) return null // two blocks: which one is the form is a guess
    at = i
  }
  if (at === -1) return null
  const start = at + OPEN.length
  const end = text.indexOf('<', start)
  if (end === -1 || !text.startsWith(CLOSE, end)) return null
  return text.slice(start, end)
}

/**
 * Read a collector file's text for the form `formId` (the owner file's docId). `ok: false` for anything
 * that is not this form's collector file: too large, no block, an ambiguous or
 * unterminated block, not JSON, another format (a password-protected file's
 * block is a `bento/enc` envelope), another form, or no `sealed` list.
 * Never throws.
 */
export function readCollectorFile(text: string, formId: string): CollectorFile {
  if (typeof text !== 'string' || text.length > MAX_COLLECTOR_FILE_CHARS) return NO
  if (typeof formId !== 'string' || !formId) return NO
  const body = blockBody(text)
  if (body === null) return NO
  let raw: unknown
  try { raw = JSON.parse(body) } catch { return NO }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NO
  const doc = raw as Record<string, unknown>
  // own properties only: JSON.parse makes `__proto__` an own key, never a prototype
  const own = (k: string): unknown => (Object.hasOwn(doc, k) ? doc[k] : undefined)
  if (own('format') !== FORMAT || own('copy') !== 'collector' || own('collects') !== formId) return NO
  const sealed = own('sealed')
  if (!Array.isArray(sealed)) return NO
  const { kept, dropped } = readSealed(sealed, formId)
  const version = own('version')
  return { ok: true, docId: own('docId'), envelopes: kept, dropped, newer: typeof version !== 'number' || version > VERSION }
}

/** The envelopes alone; an unreadable file is an empty list. */
export function envelopesFromFileText(text: string, formId: string): Envelope[] {
  const r = readCollectorFile(text, formId)
  return r.ok ? r.envelopes : []
}
