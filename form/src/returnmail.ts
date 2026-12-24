// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Email my response": the respondent's own email app carries the sealed code
// back to the address the owner put in `settings.returnTo`. Pure functions
// only (the done screen's link is built in fill.ts); scripts/test-form-seal.ts
// pins them.
//
// Rules this module holds:
//
//   1. THE ADDRESS IS AUTHOR TEXT, so it is checked again here, at render,
//      whatever the file says: a conservative grammar (ASCII letters, digits
//      and `. _ + -` before the @, dotted labels after it), bounded, and it
//      must also pass logic.ts's email check. Anything else, including any
//      `? & # % = ,`, whitespace or line break that could add a header or a
//      second recipient to the mailto: URL, is simply not offered.
//   2. EVERY PART OF THE URL IS encodeURIComponent'd: the local part, the
//      domain, the subject and the body. The @ is the only character written
//      raw, between two parts the grammar already allows.
//   3. THE MAIL CARRIES ONLY CIPHERTEXT. The body is a sentence and the code
//      (seal.ts encodeCode); the mail provider can read neither the answers
//      nor anything the respondent did not see.
//   4. A URL TOO LONG FOR AN EMAIL APP IS NEVER HANDED TO ONE. Past
//      MAILTO_MAX (MAILTO_MAX_WINDOWS on Windows, see mailtoMax) the link carries a short note asking for the downloaded
//      response file to be attached instead (viaFile), and the caller saves
//      that file first. A silently truncated code would be a response lost.

import { isEmail } from './logic.ts'

/** The longest `settings.returnTo` that is offered (RFC 5321's path limit). */
export const MAX_RETURN_TO = 254

/**
 * The longest mailto: URL handed to an email app, in characters.
 *
 * The smallest sealed code is about 2,200 characters (a 1 KiB bucket plus the
 * envelope around it, in base64url), so the oft-quoted ~2,000 of very old
 * Windows hand-offs would never carry a code at all. Browsers accept far
 * longer URLs (Chromium 2 MB, Firefox and Safari tens of thousands), and so do
 * Apple Mail, Thunderbird, Gmail as the registered handler, and the Android and
 * iOS share intents. 6,000 carries the 1 KiB and 2 KiB buckets (codes of about
 * 2.2k and 4.0k characters: the forms most people answer) with room for the
 * subject and the sentence, and sends anything larger the attach-a-file way.
 */
export const MAILTO_MAX = 6000

/**
 * The longest mailto: URL handed to an email app on Windows. Chromium (Chrome,
 * Edge) does not pass an external-protocol URL longer than 2,048 characters
 * to Windows at all (platform_util_win.cc, kMaxUrlLength; crbug.com/727909):
 * the click silently opens nothing. Classic Outlook also cuts long mailto:
 * bodies. Even the smallest code (about 2,100 characters) is past that, so on
 * Windows every response goes the attach-the-file way, whose link is short.
 */
export const MAILTO_MAX_WINDOWS = 2000

/** What the browser says about the computer it runs on (a Navigator). */
export interface PlatformHints {
  platform?: string
  userAgent?: string
  userAgentData?: { platform?: string } | null
}

/** The mailto: limit for the computer `nav` describes: MAILTO_MAX_WINDOWS on
 *  Windows (any of the three hints saying so), MAILTO_MAX anywhere else. */
export function mailtoMax(nav: PlatformHints | undefined): number {
  const said = [nav?.userAgentData?.platform, nav?.platform, nav?.userAgent]
  return said.some((s) => typeof s === 'string' && /\bWin(?:dows|32|64)\b/.test(s)) ? MAILTO_MAX_WINDOWS : MAILTO_MAX
}

/** The subject's form title is cut to this many characters. */
const MAX_SUBJECT_TITLE = 120

const LOCAL = /^[A-Za-z0-9_+-]+(?:\.[A-Za-z0-9_+-]+)*$/
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/

/** True when `s` is an address this build will put in a mailto: link (rule 1). */
export function isReturnAddress(s: unknown): s is string {
  if (typeof s !== 'string' || s.length > MAX_RETURN_TO || !isEmail(s)) return false
  const at = s.indexOf('@')
  if (at < 1 || at !== s.lastIndexOf('@')) return false
  const local = s.slice(0, at), domain = s.slice(at + 1)
  if (local.length > 64 || !LOCAL.test(local)) return false
  const labels = domain.split('.')
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return false
  // the last label is a name, never a number (no "user@10.0.0.1")
  return /[A-Za-z]/.test(labels[labels.length - 1])
}

/** The form's return address when it is one to offer, else null. */
export function returnAddress(settings: { returnTo?: unknown } | undefined): string | null {
  const v = settings?.returnTo
  return isReturnAddress(v) ? v : null
}

export interface ReturnMailWords {
  /** The subject, already localized, e.g. "Team survey — response". */
  subject: string
  /** The sentence above the code. */
  body: string
  /** The whole body when the code does not fit and the file goes instead. */
  bodyFile: string
}

export interface ReturnMail {
  href: string
  /** The code did not fit (rule 4): the body asks for the file instead. */
  viaFile: boolean
}

/** Cut author text to a length without splitting a surrogate pair, and onto one line. */
export function subjectTitle(title: string): string {
  const one = String(title ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()
  const cut = Array.from(one)
  return cut.length > MAX_SUBJECT_TITLE ? `${cut.slice(0, MAX_SUBJECT_TITLE - 1).join('')}…` : one
}

const href = (to: string, subject: string, body: string): string => {
  const at = to.indexOf('@')
  return `mailto:${encodeURIComponent(to.slice(0, at))}@${encodeURIComponent(to.slice(at + 1))}`
    + `?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

/**
 * The mailto: link that sends `code` to `to`, or null when `to` is not an
 * address to offer. Line breaks are CRLF (RFC 6068).
 */
export function returnMail(to: string, code: string, words: ReturnMailWords, max = MAILTO_MAX): ReturnMail | null {
  if (!isReturnAddress(to)) return null
  const subject = words.subject.replace(/[\r\n]+/g, ' ')
  const full = href(to, subject, `${words.body}\r\n\r\n${code}\r\n`)
  if (full.length <= max) return { href: full, viaFile: false }
  return { href: href(to, subject, words.bodyFile), viaFile: true }
}
