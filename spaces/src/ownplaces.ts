// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHERE A SPACE HOLDS WORDS IN A VALUE THAT TRAVELS WHOLE. No DOM.
//
// The text of a line merges letter by letter. These do not: of two written apart one stands. kernel/src/ownwords.ts keeps what
// this copy's own person wrote in them; here is how each is made of places, and how it is written. (scripts/test-spaces-typed-stands.ts)
import { GridWatch, nameGrid } from '../../kernel/src/gridwords.ts'
import { byId, byKey, NamedWatch, single, words, type Parts, type WordsHost } from '../../kernel/src/ownwords.ts'
import { DOC_NODE } from '../../kernel/src/sync/crdt.ts'
import { fieldByKey, propHtml } from './fields.ts'
import { rebaseText } from './remotetext.ts'
import { TABLE_MAX_COLS, TABLE_MAX_ROWS, tableOf, writeTable, type Block, type SpacesDoc } from './model.ts'
import { titleResolver } from './relations.ts'

type Rec = Record<string, unknown>
const SEP = '\u001f'
const remarks = byId('replies', ['resolved']), templates = byId()
/** by who has the value: the space, a page, a block */
const PLACES: Record<'doc' | 'page' | 'block', Record<string, Parts>> = {
  doc: { title: single, footnotes: byKey, templates },
  page: { title: single, aliases: words, comments: remarks },
  block: { comments: remarks, value: single, caption: single, alt: single, title: single, desc: single, url: single, site: single },
}
const grid = (b: Rec): string[][] => tableOf(b as unknown as Block).rows

export function placesOf(doc: () => SpacesDoc): WordsHost {
  return {
    keys: new Set(['rows', ...Object.values(PLACES).flatMap((p) => Object.keys(p))]),
    said: new Set(['html', 'rows', 'value', 'caption', 'alt', 'title', 'desc', 'url', 'comments', 'src']),
    watch(k, item, node) {
      if (k === 'rows') return item.type === 'table' ? (rows, r, names) => new GridWatch(grid({ rows }), r, names, { most: [TABLE_MAX_ROWS, TABLE_MAX_COLS], id: String(item.id), read: (v) => grid({ rows: v }) }) : undefined
      const parts = PLACES[node === DOC_NODE ? 'doc' : node.includes(SEP) ? 'block' : 'page'][k]
      if (!parts || (k === 'value' && item.type !== 'prop')) return undefined
      return (value, r) => new NamedWatch(parts, value, r)
    },
    name: (k, item, before, had, after, gone) => (k === 'rows' && item.type === 'table' ? nameGrid(grid({ rows: before }), had, grid({ rows: after }), gone, String(item.id)) : undefined),
    rebase: rebaseText,
    put(k, item, value) {
      const b = item as unknown as Block
      if (k === 'rows') {
        // a column that came back has no width or side of its own yet
        const t = tableOf(b), rows = value as string[][], w = rows[0]?.length ?? 1
        const fit = <T>(l: readonly T[], x: T): T[] => Array.from({ length: w }, (_, i) => l[i] ?? x)
        writeTable(b, { ...t, rows, cols: fit(t.cols, 1), colAlign: fit(t.colAlign, '') })
        return
      }
      if (k === 'value') {
        item.value = value ?? ''
        const f = fieldByKey(doc(), String(item.key ?? ''))
        if (f) b.html = propHtml(f, item.value, titleResolver(doc()))
        return
      }
      if (value === undefined) { if (k === 'title') item.title = ''; else delete item[k] } else item[k] = value
    },
  }
}
