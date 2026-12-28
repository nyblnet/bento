// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// What wrangler.toml may say about where things are kept (README.md, "Where it
// is kept"), for the directory and for the sign-in host. Every table and every
// top-level setting has to be named here: anything else is refused, so a new
// kind of storage or log is a decision, not an oversight. It reads the plain
// TOML those two files use, one setting to a line; a value that runs over
// several lines is refused. scripts/test-directory-stores.ts holds it.

import { STORES } from './src/stores.js'

/** A line without its comment and outer space; a # inside quotes stays. */
const bare = (line) => /^((?:"(?:[^"\\]|\\.)*"|'[^']*'|[^"'#])*)/.exec(line)[1].trim()

/** [[table name, [[key, value], …]], …], the top level first under ''; `out` takes what does not read. */
function tablesOf(text, out) {
  const tables = [['', []]]
  for (const raw of text.split(/\r?\n/)) {
    const line = bare(raw)
    if (!line) continue
    if (/"""|'''/.test(line)) { out.push('a value over several lines: write it on one'); break }
    const kv = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line)
    if (/^\[\[?[^\]]+\]\]?$/.test(line)) tables.push([line, []])
    else if (kv) tables[tables.length - 1][1].push([kv[1], kv[2]])
    else { out.push(`a line that does not read: ${line.slice(0, 40)}`); break }
  }
  return tables
}

function common(tables, out, { top, known }) {
  for (const [k] of tables[0][1]) if (!top.includes(k)) out.push(`a top-level setting that is not known here: ${k}`)
  for (const [name] of tables.slice(1)) if (!known.includes(name)) out.push(`a table that is not known here: ${name}`)
  const logs = tables.filter(([n]) => n === '[observability]')
  if (logs.length !== 1 || JSON.stringify(logs[0][1]) !== '[["enabled","false"]]') out.push('[observability] is not exactly enabled = false: Workers Logs would keep request addresses, outside the EU too')
}
const TOP = ['name', 'main', 'compatibility_date', 'compatibility_flags', 'workers_dev', 'preview_urls', 'routes']

/** The directory's wrangler.toml: what is wrong with it, as sentences; [] when nothing is. */
export function tomlProblems(text) {
  const out = [], tables = tablesOf(text, out)
  common(tables, out, { top: TOP, known: ['[secrets]', '[observability]', '[vars]', '[[durable_objects.bindings]]', '[[migrations]]'] })
  const q = (v) => /^"(\w+)"$/.exec(v ?? '')?.[1]
  const exact = (rows, keys) => rows.length === keys.length && rows.every(([k], i) => k === keys[i])
  const binds = [], made = []
  for (const [name, rows] of tables) {
    const val = Object.fromEntries(rows)
    if (name === '[[durable_objects.bindings]]') {
      if (exact(rows, ['name', 'class_name']) && q(val.name) && q(val.class_name)) binds.push(`${q(val.name)}:${q(val.class_name)}`)
      else out.push('a Durable Object binding is not just a name and a class of this Worker')
    }
    if (name === '[[migrations]]') {
      const c = /^\["(\w+)"\]$/.exec(val.new_sqlite_classes ?? '')
      if (exact(rows, ['tag', 'new_sqlite_classes']) && q(val.tag) && c) made.push(c[1])
      else out.push('a migration does something else than add one class: it could delete, rename or take over stored objects')
    }
    if (name === '[vars]') {
      for (const k of ['DEV', 'DEV_CLOCK_SKEW_MS']) if (k in val) out.push(`${k} is set: it is for a local directory only`)
      if (val.MAILER !== '"ses"') out.push('MAILER is not "ses": anything else is for a local directory only')
    }
  }
  if (binds.sort().join() !== Object.entries(STORES).map(([b, c]) => `${b}:${c}`).sort().join()) out.push('the Durable Object bindings are not exactly those of src/stores.js')
  if (made.sort().join() !== Object.values(STORES).sort().join()) out.push('the migrations do not add exactly the classes of src/stores.js, once each')
  return out
}

/** The sign-in host's wrangler.toml, which has static files and no storage at all. */
export function signinTomlProblems(text) {
  const out = [], tables = tablesOf(text, out)
  common(tables, out, { top: TOP, known: ['[observability]', '[assets]'] })
  return out
}
