// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT AN EXCEL FILE LOST ON THE WAY, IN OR OUT, AS A LIST SOMEBODY CAN WEIGH. One finding under the other, a wrong number stood between
// a renamed sheet and a merged cell. Three groups: what gives other numbers or checks otherwise comes first and is never folded away;
// what is not carried; what is kept and looks different. Only what is in this file, with how many of a kind and where the first are.
//
// Before an export the list is shown if one of the first two groups has anything in it, and Download is a button on it. "Do not ask
// again" is for this workbook in this browser, and holds until something new would be lost.

import { openDialog } from './dialog.ts'
import { t } from './i18n.ts'
import './excellist.css'

export interface Listed { code?: string; sheet?: string; column?: string; message: string }
export type Group = 'differs' | 'gone' | 'changed'

/** What gives other numbers, or lets through what Excel refuses (or the other way round) */
const DIFFERS = new Set(['formula-differs', 'formula-not-live', 'data-validation', 'defined-name', 'filter', 'coerce-failed', 'mixed-types', 'date-1900-bug'])
/** What the other program has nothing for, and gets nothing of */
const GONE = new Set(['part-dropped', 'pivot-values', 'link-dropped', 'protection-dropped', 'chart-dropped', 'sheet-skipped', 'groups-dropped', 'conditional-format', 'print-setup', 'cell-format', 'look-dropped', 'formula-column'])
export const groupOf = (f: Listed): Group => (DIFFERS.has(f.code ?? '') ? 'differs' : GONE.has(f.code ?? '') ? 'gone' : 'changed')
const ORDER: Group[] = ['differs', 'gone', 'changed']
const title = (g: Group): string => (g === 'differs' ? t('Different numbers or rules') : g === 'gone' ? t('Not carried over') : t('Kept, but changed'))
/** so many of a group are shown without folding it */
const OPEN = 6
/** …and so many of one kind */
const FEW = 3

export function grouped(list: readonly Listed[]): Array<{ group: Group; items: Listed[] }> {
  return ORDER.map((group) => ({ group, items: list.filter((f) => groupOf(f) === group) })).filter((g) => g.items.length)
}
/** "Different numbers or rules: 2 · Not carried over: 1" */
export const summary = (list: readonly Listed[]): string => grouped(list).map((g) => `${title(g.group)}: ${g.items.length}`).join(' · ')

function body(list: readonly Listed[]): HTMLElement {
  const box = document.createElement('div')
  box.className = 'dxl-list'
  for (const { group, items } of grouped(list)) {
    const d = document.createElement(group === 'differs' ? 'div' : 'details'), head = document.createElement(group === 'differs' ? 'h3' : 'summary'), ul = document.createElement('ul')
    d.className = `dxl-group dxl-${group}`
    if (group !== 'differs') (d as HTMLDetailsElement).open = items.length <= OPEN
    head.textContent = `${title(group)} (${items.length})`
    const put = (to: HTMLElement, f: Listed): void => { const li = document.createElement('li'); li.textContent = f.message; to.append(li) } // (text of the file: never as markup)
    // Of one kind the first few, and how many more there are. What gives other numbers is all there. (Macros, pictures, notes: each is
    // another thing.)
    const kinds = new Map<string, Listed[]>()
    for (const f of items) { const k = f.code === 'part-dropped' ? f.message : f.code ?? '', l = kinds.get(k); if (l) l.push(f); else kinds.set(k, [f]) }
    for (const l of kinds.values()) {
      const some = group === 'differs' || l.length <= FEW + 1 ? l.length : FEW
      for (const f of l.slice(0, some)) put(ul, f)
      if (some === l.length) continue
      const li = document.createElement('li'), more = document.createElement('details'), s = document.createElement('summary'), rest = document.createElement('ul')
      s.textContent = t('And {n} more of this kind', { n: l.length - some })
      for (const f of l.slice(some)) put(rest, f)
      more.append(s, rest)
      li.append(more)
      ul.append(li)
    }
    d.append(head, ul)
    box.append(d)
  }
  return box
}

/** The last import of this window, to be looked at again. */
let last: { name: string; list: readonly Listed[] } | null = null
export const keepImport = (name: string, list: readonly Listed[]): void => { last = { name, list } }
export const hasImport = (): boolean => last !== null

export function showImport(): boolean {
  if (!last) return false
  const { name, list } = last, d = openDialog(t('What the import changed'))
  d.card.classList.add('dxl-card')
  d.card.append(d.h(t('What the import changed')), d.note(list.length ? t('“{name}”, as it is in dash. The Excel file itself is not touched.', { name }) : t('“{name}” came in as it was.', { name })), body(list), d.actions(d.button(t('Close'), d.close)))
  d.mount()
  return true
}

// --- before an export ----------------------------------------------------------

const KEY = 'bento-dash-excel-ok:'
const hash = (s: string): string => { let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) }
/** what is lost, by its own words: one more of a kind is asked about again, rather than another "2026" let through (and no name of anybody's is kept in the browser) */
const keyOf = (f: Listed): string => hash([f.code, f.sheet, f.column, f.message].join('\u0001'))
const known = (docId: string): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(KEY + docId) ?? '[]') as string[]) } catch { return new Set() } }

/** True: write the file. Asks only if something counts otherwise or is left out that was not waved through before. */
export function askExport(docId: string, list: readonly Listed[]): Promise<boolean> {
  const lost = list.filter((f) => groupOf(f) !== 'changed'), before = known(docId)
  if (!lost.length || lost.every((f) => before.has(keyOf(f)))) return Promise.resolve(true)
  return new Promise((done) => {
    const d = openDialog(t('Export to Excel'))
    let again = true, answered = false
    const answer = (yes: boolean): void => {
      if (answered) return
      answered = true
      if (yes && !again) try { localStorage.setItem(KEY + docId, JSON.stringify([...new Set([...before, ...lost.map(keyOf)])])) } catch { /* it asks again */ }
      d.close()
      done(yes)
    }
    const go = d.button(t('Download'), () => answer(true))
    go.classList.add('dxl-go')
    d.card.classList.add('dxl-card')
    d.card.append(d.h(t('Export to Excel')), d.note(t('This workbook has something that Excel does not have, or that works differently there.')), body(list),
      d.check(t('Do not ask again for this workbook, unless something else would be lost'), false, (v) => { again = !v }), d.actions(go, d.button(t('Cancel'), () => answer(false))))
    // (Escape, a click beside it, or another dialog in its place: no)
    new MutationObserver((_, o) => { if (!d.back.isConnected) { o.disconnect(); answer(false) } }).observe(document.body, { childList: true })
    d.mount()
    go.focus()
  })
}

// --- the strip above the grid --------------------------------------------------

/** A few lines stand there as they are. Of more, what counts otherwise, and how many there are of the rest: they are in the list. */
export function importStrip(name: string, list: readonly Listed[], all: readonly Listed[] = list): Array<{ message: string; action?: { label: string; run: () => void } }> {
  keepImport(name, all)
  if (list.length <= 4) return list.map((f) => ({ message: f.message }))
  return [...list.filter((f) => groupOf(f) === 'differs').map((f) => ({ message: f.message })), { message: summary(all), action: { label: t('Show the list'), run: () => { showImport() } } }]
}
