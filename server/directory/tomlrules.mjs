// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// What the directory's wrangler.toml may say about where things are kept
// (README.md, "Where it is kept"). scripts/test-directory-stores.ts holds it.

import { STORES } from './src/stores.js'

/**
 * What in a wrangler.toml changes where things are kept, against the exact
 * lines it may have: sentences, [] when none.
 * Anything not named here is refused, a new kind of binding included.
 */
export function tomlProblems(text) {
  const tables = [['', []]]
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('[')) tables.push([line.replace(/\s*#.*$/, ''), []]); else tables[tables.length - 1][1].push(line)
  }
  const out = [], binds = []
  const has = (name, lines) => { const t = tables.filter(([n]) => n === name); return t.length === 1 && t[0][1].join('\n') === lines.join('\n') }
  for (const line of tables[0][1]) if (!/^(name|main|compatibility_date|compatibility_flags|workers_dev|preview_urls|routes) = /.test(line)) out.push(`a top-level setting that is not known here: ${line.split('=')[0].trim()}`)
  if (!has('[observability]', ['enabled = false'])) out.push('[observability] is not exactly enabled = false: Workers Logs would keep request addresses, outside the EU too')
  for (const [name, lines] of tables.slice(1)) {
    if (name === '[[durable_objects.bindings]]') {
      const m = /^name = "(\w+)"\nclass_name = "(\w+)"$/.exec(lines.join('\n'))
      if (m) binds.push(`${m[1]}:${m[2]}`); else out.push('a Durable Object binding with more than a name and a class of this Worker')
    } else if (!['[secrets]', '[observability]', '[vars]', '[[migrations]]'].includes(name)) out.push(`a table that is not known here: ${name}`)
  }
  if (binds.sort().join() !== Object.entries(STORES).map(([b, c]) => `${b}:${c}`).sort().join()) out.push('the Durable Object bindings are not exactly those of src/stores.js')
  return out
}
