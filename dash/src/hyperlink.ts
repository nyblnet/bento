// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Which HYPERLINK addresses may ever be opened, and the one way they are.
//
// A DOCUMENT IS ATTACKER-CONTROLLED. `=HYPERLINK("javascript:…", "Invoice")`
// or a `data:text/html,…` address is a cell that LOOKS like a link and runs
// script if followed. So the address a formula computes is never written into
// the page as an `href` (nothing in the grid's markup carries it at all); it
// is read back from the recalculation at the moment of the click, parsed with
// the URL parser, and opened only when the PARSED scheme is http, https or
// mailto. Everything else renders as the plain label it already is.
//
// OPENED WITH noopener AND noreferrer, so the opened page gets no handle back
// into the workbook and learns nothing about where it was opened from. No
// fetch, no preview, nothing on the network until the person asks.

const SCHEMES = new Set(['http:', 'https:', 'mailto:'])

/** The address normalised by the URL parser, or null when it must not open. */
export function safeLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s || s.length > 2048) return null
  // Control characters and whitespace inside an address are how a scheme is
  // disguised from a naive check ("java\tscript:"); none belongs in a link.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f]/.test(s)) return null
  let u: URL
  try { u = new URL(s) } catch { return null }
  if (!SCHEMES.has(u.protocol)) return null
  if (u.protocol !== 'mailto:' && !u.hostname) return null
  return u.href
}

/**
 * Open a link the safe way. Returns whether it was opened — false for an
 * address `safeLink` refuses, which is then simply not a link.
 */
export function openLink(raw: unknown, win: Pick<Window, 'open'> = window): boolean {
  const href = safeLink(raw)
  if (!href) return false
  win.open(href, '_blank', 'noopener,noreferrer')
  return true
}
