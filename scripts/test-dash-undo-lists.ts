#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// One step that takes away measures and views with sheets, undone: every one of
// them is back. The live session tries a step on a copy first, and the copy
// shared these two lists with the workbook on screen: all but the last measure
// were gone before the step read what an undo has to bring back.
//
//   node scripts/test-dash-undo-lists.ts
import { registerHooks } from 'node:module'
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { Store } = await import('../dash/src/store.ts')
const { starterDoc } = await import('../dash/src/starter.ts')
const { SyncSession } = await import('../dash/src/sync/session.ts')

let checks = 0, failures = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

const permutations = <T>(l: T[]): T[][] => l.length < 2 ? [l] : l.flatMap((x, i) => permutations([...l.slice(0, i), ...l.slice(i + 1)]).map((p) => [x, ...p]))
for (const live of [false, true]) {
  const bad: string[] = []
  for (const order of permutations(['sheets', 'measures', 'props', 'views'])) {
    const doc = starterDoc() as Any
    const one = Object.values(doc.measures)[0] as Any, view = doc.views[0]
    for (const name of ['Second', 'Third']) doc.measures[name] = { ...one, name }
    doc.views.push({ ...view, id: 'view-2', name: 'Another' }, { ...view, id: 'view-3', name: 'A third' })
    const store = new Store(doc)
    if (live) new SyncSession(store)
    const lists = () => JSON.stringify([Object.entries(store.doc.measures ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)), (store.doc as Any).views, (store.doc as Any).story, store.doc.sheets.map((s) => s.id)])
    const before = lists(), [first, ...rest] = doc.sheets as Any[]
    const parts: Record<string, Any[]> = {
      sheets: [{ op: 'setSheet', id: first.id, sheet: { id: first.id, name: 'Sheet1', kind: 'canvas', cells: {} } }, ...rest.map((s) => ({ op: 'setSheet', id: s.id, sheet: undefined }))],
      measures: Object.keys(doc.measures).map((name) => ({ op: 'setMeasure', name, measure: undefined })),
      views: ['view-2', 'view-3'].map((id) => ({ op: 'setView', id, view: undefined })),
      props: [{ op: 'setDocProps', props: {}, drop: ['story'] }],
    }
    store.commit(order.flatMap((k) => parts[k]))
    if (Object.keys(store.doc.measures ?? {}).length || (store.doc as Any).views.length !== 1) bad.push(`${order}: not taken away`)
    store.undo()
    if (lists() !== before) bad.push(`${order.join(' ')}: ${Object.keys(store.doc.measures ?? {})}; ${(store.doc as Any).views?.map((v: Any) => v.id)}`)
  }
  ok(!bad.length, `${live ? 'with a live session' : 'by itself'}: every measure, view and sheet is back, whatever the order${bad.length ? ` (${bad.length} of 24: ${bad.slice(0, 2).join(' | ')})` : ''}`)
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
