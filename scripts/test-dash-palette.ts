#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash command-palette rig — the registry and the matcher, with no DOM.
//
//   node scripts/test-dash-palette.ts     (Node ≥ 23.6 strips types natively)
//
// WHAT THIS PROVES. A palette is a list of promises: every row says "this
// runs X". The failure that matters is silent — a row whose door has moved —
// so the checks are about the ROUTES, not the drawing (the browser rig,
// test-dash-palette-browser.mjs, drives the drawn box):
//
//   1. EVERY ROUTE LANDS ON SOMETHING REAL. An `act` route names a `data-act`
//      that dash/src actually renders; a `key` route is a chord select.ts's
//      map answers (so a listener owns it); a `hook` route is one main.ts
//      supplies in its installPalette call. A command whose button was renamed
//      fails here, not in front of a reader who pressed Enter on it.
//   2. A SHORTCUT CHIP CANNOT LIE. Where a command declares the map's
//      signature for the chord it shows, the map still answers that.
//   3. EVERY LABEL IS IN EVERY CATALOG, non-empty: the palette translates its
//      labels at render time, so a missing row would show English in a
//      Japanese palette with nothing to say so.
//   4. SEARCH SPEAKS BOTH LANGUAGES. In Japanese, 固定 finds Freeze AND
//      "freeze" still does; aliases carry Excel's and Sheets' words.
//   5. ⌘K AND ⇧⌘P ARE THE PALETTE IN THE ONE KEY MAP, ⌘P stays print's, and the
//      shortcut card (generated from the map) lists the palette.

import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  COMMANDS, HOOK_IDS, fuzzy, rank, bumpRecent, chordOf, scoreCommand,
} from '../dash/src/palette.ts'
import { keyToAction, actionSig, describeBindings } from '../dash/src/select.ts'
import { setLocale, t } from '../dash/src/i18n.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = (f: string): string => readFileSync(join(root, 'dash/src', f), 'utf8')

let checks = 0
let failures = 0
function ok(cond: unknown, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const j = (x: unknown): string => JSON.stringify(x)

// ============================================================ 1 · routes
console.log('routes')
{
  const ids = COMMANDS.map((c) => c.id)
  ok(new Set(ids).size === ids.length, `command ids are unique (${ids.length} commands)`)
  ok(ids.length >= 30, 'the palette carries the app’s surface, not a token handful')

  // Every `data-act` dash renders, from every spelling it is rendered with.
  const all = readdirSync(join(root, 'dash/src')).filter((f) => f.endsWith('.ts')).map(src).join('\n')
  const acts = new Set<string>()
  for (const re of [/data-act="([a-z0-9-]+)"/g, /(?:barBtn|iconBtn)\('([a-z0-9-]+)'/g, /dataset\.act = '([a-z0-9-]+)'/g]) {
    for (const m of all.matchAll(re)) acts.add(m[1])
  }
  ok(acts.has('chart') && acts.has('save') && acts.has('help'), `the act sweep sees the bar (${acts.size} acts)`)

  const badAct: string[] = []
  const badKey: string[] = []
  const badSig: string[] = []
  const usedHooks = new Set<string>()
  for (const c of COMMANDS) {
    const r = c.route
    if ('act' in r) { if (!acts.has(r.act)) badAct.push(`${c.id}→${r.act}`) }
    else if ('key' in r) {
      const a = keyToAction({ key: r.key.key, metaKey: !!r.key.mod, shiftKey: !!r.key.shift, altKey: !!r.key.alt })
      if (!a || a.kind === 'palette') badKey.push(c.id)
    } else usedHooks.add(r.hook)
    if (c.sig) {
      const ch = chordOf(c)!
      const a = ch && keyToAction({ key: ch.key, metaKey: !!ch.mod, shiftKey: !!ch.shift, altKey: !!ch.alt })
      if (!a || actionSig(a) !== c.sig) badSig.push(`${c.id}: ${j(ch)} → ${a ? actionSig(a) : null}, wants ${c.sig}`)
    }
  }
  ok(!badAct.length, `every act route names a button dash renders (${j(badAct)})`)
  ok(!badKey.length, `every key route is a chord the key map owns (${j(badKey)})`)
  ok(!badSig.length, `every declared shortcut still means what the chip says (${j(badSig)})`)

  const unusedHooks = HOOK_IDS.filter((h) => !usedHooks.has(h))
  ok(!unusedHooks.length, `every hook is reached by a command (${j(unusedHooks)})`)

  // main.ts supplies every hook in its installPalette call (tsc enforces the
  // Record type; this pins that the call is still THERE).
  const main = src('main.ts')
  const at = main.indexOf('installPalette({')
  ok(at > 0, 'main.ts installs the palette')
  const call = main.slice(at, main.indexOf('\n  })\n', at))
  const missing = HOOK_IDS.filter((h) => !new RegExp(`\\n\\s+${h}: `).test(call))
  ok(!missing.length, `main.ts supplies every hook (${j(missing)})`)
  // …and the verbs ARE the menus' own: the panel's freeze toggle, the column
  // menu's sort, the panel's sections, the ＋ tab's rows.
  ok(/freezeThroughPatch\(/.test(call), 'Freeze goes through the panel’s freezeThroughPatch')
  ok(/grid\.addSort\(/.test(call), 'Sort goes through grid.addSort, as the column menu does')
  ok(/filter: [^\n]*filterHere\(\)/.test(call) && /const filterHere = [\s\S]{0,400}openColumnMenu\(/.test(main), 'Sort and filter… opens the column menu itself')
  ok(/panels\?\.reveal\(t\('Conditional formatting'\)\)/.test(call), 'Conditional formatting opens the panel section the cell menu opens')
  ok(/\.dx-tab-add/.test(main) && /dx-tab-menu-row/.test(main), 'New dataset / spreadsheet press the ＋ tab’s own menu rows')
}

// ============================================================ 2 · catalogs
console.log('catalogs')
{
  const dir = join(root, 'dash/src/i18n')
  const locales = readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'packed.ts')
  ok(locales.length === 8, `eight catalogs (${locales.join(', ')})`)
  for (const f of locales) {
    const mod = await import(pathToFileURL(join(dir, f)).href) as Record<string, Record<string, string>>
    const cat = Object.values(mod)[0]
    const want = [...COMMANDS.map((c) => c.label), 'Command palette', 'Type a command…', 'No matching command']
    const holes = want.filter((k) => typeof cat[k] !== 'string' || !cat[k].trim())
    ok(!holes.length, `${f}: every palette label is translated (${j(holes)})`)
  }
}

// ============================================================ 3 · matching
console.log('matching')
{
  setLocale('en')
  const top = (q: string, n = 1): string[] => rank(COMMANDS, q).slice(0, n).map((c) => c.id)
  ok(fuzzy('', 'anything') === 0 && fuzzy('zz', 'Freeze') === -1, 'fuzzy: empty matches all, a missing letter matches nothing')
  ok(fuzzy('fr', 'Freeze') > fuzzy('fr', 'Transfer'), 'fuzzy: a word start beats a buried run')
  ok(top('freeze')[0] === 'freeze', `"freeze" → Freeze first (${j(top('freeze', 3))})`)
  ok(top('insert sheet', 2).sort().join() === 'new-dataset,new-spreadsheet', `"insert sheet" (Excel’s word) → the two new-sheet commands (${j(top('insert sheet', 3))})`)
  ok(top('export csv')[0] === 'export-csv', `"export csv" → Export CSV (${j(top('export csv', 3))})`)
  ok(top('xlsx', 2).includes('export-xlsx') && top('xlsx', 2).includes('import-xlsx'), `"xlsx" → both Excel doors (${j(top('xlsx', 3))})`)
  ok(top('pivot')[0] === 'pivot', `"pivot" → pivot (${j(top('pivot', 3))})`)
  ok(top('pdf')[0] === 'print', `"pdf" → Print (${j(top('pdf', 3))})`)
  ok(top('version')[0] === 'version-history', `"version" → Version history (${j(top('version', 3))})`)
  ok(rank(COMMANDS, 'qqqqzz').length === 0, 'nonsense matches nothing (the box says “No matching command”)')

  const recent = ['print', 'freeze']
  const empty = rank(COMMANDS, '', recent).map((c) => c.id)
  ok(empty[0] === 'print' && empty[1] === 'freeze' && empty.length === COMMANDS.length,
    'an empty query lists everything, recently used first')
  ok(empty[2] === COMMANDS.find((c) => !recent.includes(c.id))!.id, '…then the registry’s own order')
  let r: string[] = []
  for (let i = 0; i < 12; i++) r = bumpRecent(r, `c${i}`)
  r = bumpRecent(r, 'c5')
  ok(r.length === 8 && r[0] === 'c5' && r.filter((x) => x === 'c5').length === 1, 'recently used: moves to the front, no duplicates, eight kept')

  setLocale('ja')
  ok(t('Freeze up to this column') !== 'Freeze up to this column', 'the Japanese catalog is live')
  const jtop = (q: string): string => rank(COMMANDS, q)[0]?.id ?? ''
  // 固定 is in both 「この列までを固定」 and 「列の固定を解除」, and both are right
  // answers to it; the drawn box then sorts whichever cannot run below.
  const fixed = rank(COMMANDS, '固定').slice(0, 2).map((c) => c.id).sort().join()
  ok(fixed === 'freeze,unfreeze', `ja: 固定 → Freeze and Unfreeze (${fixed})`)
  ok(jtop('freeze') === 'freeze', 'ja: the English word still finds it')
  ok(jtop('ピボット') === 'pivot', 'ja: ピボット → pivot')
  ok(jtop('印刷') === 'print', 'ja: 印刷 → Print')
  const free = COMMANDS.find((c) => c.id === 'freeze')!
  ok(scoreCommand(free, '固定') > 0 && scoreCommand(free, 'lock columns') > 0, 'one command answers its localized label and an English alias')
  setLocale('en')
}

// ============================================================ 4 · keys
console.log('keys')
{
  const k = (key: string, o: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {}): string | null =>
    keyToAction({ key, metaKey: !!o.meta, ctrlKey: !!o.ctrl, shiftKey: !!o.shift, altKey: !!o.alt })?.kind ?? null
  ok(k('k', { meta: true }) === 'palette' && k('k', { ctrl: true }) === 'palette', '⌘K and Ctrl+K open the palette')
  ok(k('P', { meta: true, shift: true }) === 'palette' && k('P', { ctrl: true, shift: true }) === 'palette', '⇧⌘P and Ctrl+Shift+P open the palette')
  ok(k('p', { meta: true }) === null, '⌘P is not claimed by the map — print.ts keeps it')
  ok(k('k') === null && k('K', { shift: true }) === null, 'a bare k types a k')
  ok(k('k', { meta: true, alt: true }) === null, '⌥⌘K is not the palette (a modifier we do not own)')
  const row = describeBindings().find((b) => b.sig === 'palette')
  ok(row && row.chords.some((c) => c.key === 'k') && row.chords.some((c) => c.key === 'p' && c.shift),
    `the shortcut card lists ⌘K and ⇧⌘P (${j(row?.chords)})`)
  const help = src('help.ts')
  ok(/'palette': \['file', 'Command palette — search every action by name'\]/.test(help), 'and names the row in help.ts')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILURE(S)`); process.exit(1) }
