#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Field kinds in an OLDER dash — the format-additivity half of
// test-dash-links.ts.
//
//   node scripts/test-dash-links-oldshell.ts
//
// THE QUESTION. A workbook saved by this build carries columns an older build
// has never seen: `kind: 'link'` with `to`/`inverseOf`, lookups and rollups
// with `via`/`field`/`agg`, multi-select `options`, rating `max`, and CELLS
// THAT ARE ARRAYS (a link's rids, a multi's options). A file travels, and an
// older copy of dash will open it (PLATFORM §3). It must open, show each
// column as its base type, and save it back WITHOUT LOSING a field or a cell —
// including after somebody edits something else in it.
//
// This is the measurement docs/dash-unified.md cites: the first draft put the
// kinds in `type`, and the day-before build could not boot the file. Here
// `type` stays a base type every build knows.
//
// THE OLD CODE IS THE REAL OLD CODE: `git archive` of dash/src and kernel/src
// at two pinned points, imported by Node directly —
//
//   dash-v0.2.0   the oldest tagged dash milestone with the Store
//   OLD_MAIN      main as this change branched from it
//
// A ref that cannot be had is a FAILURE, never a skip.

import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { shallowFetch } from './lib/ci-fetch.mjs'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const ROOT = resolve(import.meta.dirname, '..')
const OLD_MAIN = '2fffc69df1bbd25415813eef452e0ec7d082498f'
const REFS: Array<{ name: string; ref: string; fetch: string[] }> = [
  { name: 'dash-v0.2.0', ref: 'refs/tags/dash-v0.2.0', fetch: ['tag', 'dash-v0.2.0'] },
  { name: 'main@2fffc69d', ref: OLD_MAIN, fetch: [OLD_MAIN] },
]

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const J = JSON.stringify

const git = (...args: string[]) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const has = (ref: string): boolean => { try { git('cat-file', '-e', `${ref}^{commit}`); return true } catch { return false } }

function extract(r: typeof REFS[number]): string | null {
  // Another oldshell rig (test-dash-dates-oldshell.ts) fetches the same tag in
  // the same CI job, and two concurrent shallow fetches race for .git/shallow.lock:
  // the loser fails. So a failed fetch is retried, and the ref may simply have
  // arrived through the other rig's fetch meanwhile.
  for (let attempt = 0; attempt < 6 && !has(r.ref); attempt++) {
    if (attempt) execFileSync('sleep', [String(attempt)])
    try {
      const why = shallowFetch(ROOT, ['origin', ...r.fetch])
      if (why) { console.log(`  (${r.name} is not in this clone and was not fetched: ${why}. Run: git fetch origin ${r.fetch.join(' ')})`); break }
    } catch (e) {
      console.log(`  (fetch of ${r.name} failed, attempt ${attempt + 1}: ${String((e as Error).message).split('\n')[0]})`)
    }
  }
  if (!has(r.ref)) return null
  const dir = mkdtempSync(join(tmpdir(), 'dash-old-links-'))
  execFileSync('sh', ['-c', `git -C "$1" archive "$2" dash/src kernel/src | tar -x -C "$3"`, 'sh', ROOT, r.ref, dir])
  return dir
}

// ------------------------------------------------- the file THIS build writes
const { installDom } = await import('./lib/dash-dom.ts')
installDom()
const NEW = await import('../dash/src/model.ts')
const { Store } = await import('../dash/src/store.ts')
const { kindPatches } = await import('../dash/src/kinds.ts')
const { setLinkPatches, derivedVectors } = await import('../dash/src/links.ts')
type DashDoc = import('../dash/src/model.ts').DashDoc
type TableSheet = import('../dash/src/model.ts').TableSheet

// Built through THIS build's own commands, so the fixture is what a user's
// clicks produce — not a hand-written guess at it.
const base = {
  format: 'bento/dash', version: 1, policy: 'bento-dash-1',
  docId: 'old-shell-links', title: 'Links for an old shell',
  created: '2026-12-01T00:00:00.000Z', modified: '2026-12-01T12:00:00.000Z',
  sheets: [
    {
      id: 'clients', name: 'Clients', kind: 'table', rids: [[1, 3]], steps: [],
      columns: [{ id: 'name', name: 'Name', type: 'text' }, { id: 'spent', name: 'Spent', type: 'text' }, { id: 'web', name: 'Web', type: 'text' }],
      data: {
        name: { enc: 'dict', dict: ['Ada', 'Bo', 'Cy'], idx: [0, 1, 2] },
        spent: { enc: 'raw', v: [null, null, null] },
        web: { enc: 'raw', v: ['https://ada.example', 'javascript:alert(1)', null] },
      },
    },
    {
      id: 'orders', name: 'Orders', kind: 'table', rids: [[10, 3]], steps: [],
      columns: [
        { id: 'item', name: 'Item', type: 'text' }, { id: 'amount', name: 'Amount', type: 'number' },
        { id: 'client', name: 'Client', type: 'text' }, { id: 'tags', name: 'Tags', type: 'text' },
        { id: 'stars', name: 'Stars', type: 'text' }, { id: 'took', name: 'Took', type: 'number' },
      ],
      data: {
        item: { enc: 'raw', v: ['Tea', 'Cake', 'Jam'] },
        amount: { enc: 'raw', v: [3, 5, 7] },
        client: { enc: 'raw', v: ['Ada', 'Ada, Bo', null] },
        tags: { enc: 'raw', v: ['hot, sweet', 'sweet', null] },
        stars: { enc: 'raw', v: ['4', null, '2'] },
        took: { enc: 'raw', v: [90, 5400, null] },
      },
    },
  ],
}
const store = new Store(NEW.parseDoc(JSON.stringify(base)).doc as DashDoc)
const tbl = (id: string) => store.doc.sheets.find((s) => s.id === id) as TableSheet
const colOf = (s: string, c: string) => tbl(s).columns.find((x) => x.id === c)!
store.commit(kindPatches(store.doc, tbl('orders'), colOf('orders', 'client'), 'link', { to: 'clients' }))
store.commit(kindPatches(store.doc, tbl('orders'), colOf('orders', 'tags'), 'multi'))
store.commit(kindPatches(store.doc, tbl('orders'), colOf('orders', 'stars'), 'rating'))
store.commit(kindPatches(store.doc, tbl('orders'), colOf('orders', 'took'), 'duration'))
store.commit(kindPatches(store.doc, tbl('clients'), colOf('clients', 'web'), 'url'))
const mirror = tbl('clients').columns.find((c) => c.inverseOf)!
store.commit(kindPatches(store.doc, tbl('clients'), colOf('clients', 'spent'), 'rollup', { via: mirror.id, field: 'amount', agg: 'sum' }))
store.commit(setLinkPatches(store.doc, tbl('orders'), colOf('orders', 'client'), 12, [3]))
const json = JSON.stringify(store.doc)
const doc = JSON.parse(json) as DashDoc
const sheets = (d: DashDoc) => J(d.sheets)

ok(colOf('orders', 'client').kind === 'link' && J((doc.sheets[1] as TableSheet).data.client) === '{"enc":"raw","v":[[1],[1,2],[3]]}' &&
  J(derivedVectors(store.doc, tbl('clients')).vectors.get('spent')) === '[8,5,7]',
  'the fixture carries every new shape (array link cells, a mirror, a rollup, multi, rating, duration, url) — so the rows below test something')
ok(['link', 'multi', 'rating', 'duration', 'url', 'rollup'].every((k) => doc.sheets.some((s) => (s as TableSheet).columns?.some((c) => c.kind === k))),
  'all six kinds are in the file')

for (const r of REFS) {
  console.log(`\n${r.name}`)
  const dir = extract(r)
  ok(dir !== null, `the old code is here to test against (${r.ref})`)
  if (!dir) continue
  const mod = async (p: string) => import(pathToFileURL(join(dir, 'dash/src', p)).href)
  const M = await mod('model.ts')

  // 1. it opens, with nothing repaired away
  const parsed = M.parseDoc(json)
  ok(parsed.ok === true, 'the old build opens the file')
  if (!parsed.ok) continue
  ok(sheets(parsed.doc) === sheets(doc), 'every column field and every array cell arrives exactly as written')
  ok(!(parsed.repairs ?? []).length, `parse reports no repair   (got ${J(parsed.repairs ?? [])})`)

  // 2. it saves back unchanged
  const saved = M.parseDoc(JSON.stringify(parsed.doc))
  ok(saved.ok && sheets(saved.doc) === sheets(doc), 'and saves it back unchanged')

  // 3. its header and cell text do not throw on the new columns, and show a base type
  const F = await mod('format.ts')
  let threw = ''
  const labels: string[] = []
  try {
    for (const s of parsed.doc.sheets) for (const c of (s as TableSheet).columns ?? []) {
      labels.push(F.TYPE_LABEL[c.type])
      const d = (s as TableSheet).data[c.id]
      for (const v of d?.enc === 'raw' ? d.v : []) F.formatValue(v, c)
    }
  } catch (e) { threw = String(e) }
  ok(threw === '' && labels.every((l) => typeof l === 'string' && l.length > 0),
    `every column has a type label there and every cell formats ${threw}`)

  // 4. an edit elsewhere in the old build leaves every kind field and cell alone
  const S = await mod('store.ts')
  const old = new S.Store(parsed.doc)
  old.commit({ op: 'setCells', sheet: 'orders', col: 'item', rids: [10], v: ['Green tea'] })
  old.commit({ op: 'setColumn', sheet: 'orders', col: 'client', patch: { name: 'Customer' } })
  const after = JSON.parse(JSON.stringify(old.doc)) as DashDoc
  const o = after.sheets.find((s) => s.id === 'orders') as TableSheet
  const before = doc.sheets.find((s) => s.id === 'orders') as TableSheet
  const cl = o.columns.find((c) => c.id === 'client')!
  ok(cl.name === 'Customer' && cl.kind === 'link' && cl.to === 'clients', 'renaming the link column there keeps kind and to')
  ok(J(o.data.client) === J(before.data.client) && J(o.data.tags) === J(before.data.tags), 'array cells are untouched by an edit beside them')
  ok(J(after.sheets.find((s) => s.id === 'clients')) === J(doc.sheets.find((s) => s.id === 'clients')),
    'the other table — mirror and rollup columns included — is byte-identical')

  // 5. and THIS build reads the old build's save as the links it was
  const back = NEW.parseDoc(JSON.stringify(after))
  ok(back.ok && J(derivedVectors(back.doc, back.doc.sheets.find((s: { id: string }) => s.id === 'clients')).vectors.get('spent')) === '[8,5,7]',
    'reopened here, the rollup still sums through the link')

  // 6. the old recalculation runs over a table with array cells
  const FM = await mod('formula.ts').catch(() => null)
  if (FM?.recalc) {
    let rthrew = ''
    try { FM.recalc(o, after.modified) } catch (e) { rthrew = String(e) }
    ok(rthrew === '', `the old recalculation does not throw on array cells ${rthrew}`)
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) {
  console.log(`${failures} FAILED`)
  process.exit(1)
}
