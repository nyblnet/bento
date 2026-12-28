#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A WORKBOOK OF THIS BUILD IN THE ONE BEFORE IT: opened there, a cell typed in, saved, and opened here again, nothing of it is lost. The
// code of the build before is the real one, out of git (as in test-dash-dates-oldshell.ts); a new field of the format gets a row here.
//
//   node scripts/test-dash-older.ts
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { shallowFetch } from './lib/ci-fetch.mjs'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let checks = 0, failures = 0
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }

/** the build before the fields below */
const BEFORE = 'd33aab8bdd012ca21c327878e7c5716039166cba'
const ROOT = resolve(import.meta.dirname, '..'), git = (...a: string[]): string => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const has = (): boolean => { try { git('cat-file', '-e', `${BEFORE}^{commit}`); return true } catch { return false } }
// (other rigs fetch at the same moment, and git lets one of them do it at a time)
for (let n = 0; n < 6 && !has(); n++) { if (n) execFileSync('sleep', [String(n)]); try { const why = shallowFetch(ROOT, ['origin', BEFORE]); if (why) { console.log(`  (not in this clone and not fetched: ${why}. Run: git fetch origin ${BEFORE})`); break } } catch (e) { console.log(`  (fetch ${n + 1} failed: ${String((e as Error).message).split('\n')[0]})`) } }
eq(has(), true, 'the build before is here to test against')
if (has()) {
  const dir = mkdtempSync(join(tmpdir(), 'dash-before-'))
  execFileSync('sh', ['-c', 'git -C "$1" archive "$2" dash/src kernel/src | tar -x -C "$3"', 'sh', ROOT, BEFORE, dir])
  const old = (p: string): Promise<Any> => import(pathToFileURL(join(dir, 'dash/src', p)).href)
  const M = await old('model.ts'), S = await old('store.ts'), now = await import('../dash/src/model.ts') as Any
  const FIELDS: Record<string, Any> = {
    'a pivot from cells': { cells: { A1: { v: 'k' }, B1: { v: 'n' }, A2: { v: 'a' }, B2: { v: 2 } }, sheets: [{ id: 'p', name: 'P', kind: 'pivot', pivot: { from: 's', rows: ['c1'], cols: [], values: [{ col: 'c2', fn: 'sum' }], cells: { ref: 'A1:B2', cols: { c1: 'A:A', c2: 'B:B' }, head: false } } }] },
    'conditional formats of a spreadsheet': { cells: { A1: { v: 5 }, A2: { v: 9 } }, sheet: { 'cfRule:a': { n: 1, ref: 'A1:A9', rule: { kind: 'cellValue', op: '>', value: 7, style: { bg: '#ff0000' } } }, 'cfRule:b': { n: 2, ref: 'A:A,C1', rule: { kind: 'formula', f: '=$A1>B$2', style: { bold: true }, stopIfTrue: true } } } },
    'fonts, sizes, struck out, height of the text': { cells: { A1: { v: 'Title', font: 'Georgia', size: 22, strike: true, valign: 'top' }, B1: { v: 1, size: 8 } }, data: { cells: { 'a:1': { font: 'Tahoma', strike: true } } } },
  }
  for (const [what, x] of Object.entries(FIELDS)) {
    const doc = { format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'older', title: 'T', created: '2026-12-01T00:00:00.000Z', modified: '2026-12-01T00:00:00.000Z', names: {}, sheets: [{ id: 's', name: 'S', kind: 'canvas', ...x.sheet, cells: x.cells }, { id: 't', name: 'T', kind: 'table', rids: [[1, 1]], steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }], data: { a: { enc: 'raw', v: ['x'] } }, ...x.data }, ...x.sheets ?? []] }
    const there = M.parseDoc(JSON.stringify(doc)), was = JSON.stringify(there.doc?.sheets)
    eq([there.ok, there.repairs ?? [], was], [true, [], JSON.stringify(doc.sheets)], `${what}: opened in the build before, everything is there`)
    const store = new S.Store(there.doc), cell = store.doc.sheets[0].cells.A1
    store.commit({ op: 'setCanvasCells', sheet: 's', cells: { A1: { ...cell, v: 'typed', bold: true }, C9: { v: 'new' } } }); store.undo(); store.redo()
    const back = now.parseDoc(JSON.stringify(store.doc))
    eq([back.ok, back.doc.sheets], [true, [{ ...doc.sheets[0], cells: { ...x.cells, A1: { ...x.cells.A1, v: 'typed', bold: true }, C9: { v: 'new' } } }, ...doc.sheets.slice(1)]], `${what}: changed and saved there, and nothing is lost here`)
  }
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
