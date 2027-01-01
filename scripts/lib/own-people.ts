// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// People in one space (people.ts, with spaces' own Store and SyncSession).
import { use } from './people.ts'
export * from './people.ts'
const { Store } = await import('../../spaces/src/store.ts') as any
const { SyncSession } = await import('../../spaces/src/sync/session.ts') as any
const { wordsOf } = await import('../../spaces/src/lostwords.ts') as any

/** what no person types */
const NAMES = new Set(['id', 'key', 'type', 'at', 'author', 'docId', 'format', 'home', 'created', 'modified'])
use({
  Store, Session: SyncSession, wordsOf,
  nodes: (doc) => new Map(doc.pages.flatMap((p: any) => [[p.id, JSON.stringify({ ...p, blocks: 0 })], ...p.blocks.map((b: any) => [b.id, JSON.stringify(b)])])),
  says(doc) {
    const { collab: _c, trail: _t, revisions: _r, pages, ...top } = doc
    // a table and a property say their words a second time in `html`
    return [...pages.flatMap(({ blocks, ...head }: any) => [head, ...blocks.flatMap(({ html, ...own }: any) => [own, ...(own.rows || own.type === 'prop' ? [] : [{ html }])])]), top]
  },
  typed: (k) => !NAMES.has(k),
  lines: (doc) => doc.pages.flatMap((p: any) => p.blocks.filter((b: any) => b.type === 'p').map((b: any) => [b.id, String(b.html)])),
  endRun: (store) => store.endRun(),
  pageTells: true,
})
