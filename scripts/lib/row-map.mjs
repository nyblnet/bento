// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A rig's rows and sections, read from its output.
//
// A rig that supports sections prints each section's header with its key in
// braces (`=== a title {t2}`) and runs only the keys named in its *_ONLY
// variable, refusing a key it does not have (parseOnly). rowsOf reads the
// `ok` / `FAIL` rows of a run with the section each sat in.

/**
 * The rows of a run: [{ key, ok, text }], `key` the section's braced key (null
 * before any). A header with no braced key ends the section, unless
 * `subheaders` (a rig whose own headers sit inside its keyed rows, as the
 * tripwire rig's do).
 */
export function rowsOf(output, { subheaders = false } = {}) {
  const rows = []
  let key = null
  for (const line of output.split('\n')) {
    const h = /^=== .*\{([\w-]+)\}\s*$/.exec(line)
    if (h) { key = h[1]; continue }
    if (/^=== /.test(line)) { if (!subheaders) key = null; continue }
    const r = /^\s+(ok|FAIL)\s+(.*)$/.exec(line)
    if (r) rows.push({ key, ok: r[1] === 'ok', text: r[2] })
  }
  return rows
}

/** A rig's *_ONLY variable against the keys it has: { only, unknown }. */
export function parseOnly(value, known) {
  const only = String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return { only, unknown: only.filter((k) => !known.includes(k)) }
}
