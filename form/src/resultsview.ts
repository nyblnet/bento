// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The results: what the owner file has collected, as a summary and as a table,
// and the way responses get in (files, pasted codes, a drop).
//
// Rules this module holds:
//
//   1. A RESPONSE IS A STRANGER'S DATA. Every answer is shown with
//      textContent; nothing a respondent wrote is ever parsed as markup, and
//      an answer of the wrong shape is shown as text or not at all.
//   2. THIS VIEW OPENS NOTHING ITSELF. Imported text goes to the host's
//      importTexts, which owns the key; the view only reports what came back.
//   3. MARKING A TEST AND DELETING ARE NOT UNDOABLE EDITS: responses never
//      roll back with an undo (store.ts), so they are committed as such, and
//      a delete asks first.
//   4. NEVER COLOUR ALONE: every bar carries its count and its share as text.

import { t } from './i18n.ts'
import { OPTION_TYPES, OTHER_ID, formRev, optionLabel, questions, responseList, type Item, type Response } from './model.ts'
import { counted, summarize, summarizeVars, varHead, varMemo } from './results.ts'
import type { VarSummary } from './results.ts'
import { varsList } from './logic.ts'
import { MAX_COLLECTOR_FILE_CHARS } from './collectorfile.ts'
import { cleanAnswer, otherText } from './logic.ts'
import type { ImportReport, ItemSummary, OptionCount, ResultsOpts, Unmount } from './contract.ts'

const TEXTS_SHOWN = 50
/** A collector file holds thousands of responses and the shell around them;
 *  anything larger is not one, and reading it would only stall the page. */
const MAX_FILE_BYTES = MAX_COLLECTOR_FILE_CHARS
const ACCEPT = '.bento-response,.json,.txt,.html,application/json,text/plain,text/html'

let mounts = 0

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const fmt = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 2 })

function answerText(item: Item, r: Response): string {
  const all: unknown = r.answers
  if (!all || typeof all !== 'object' || !Object.hasOwn(all, item.id)) return ''
  const a: unknown = (all as Record<string, unknown>)[item.id]
  const one = (v: unknown): string => {
    if (OPTION_TYPES.includes(item.type) && v === OTHER_ID) {
      const text = otherText(item, all)
      return text === undefined ? t('Other') : t('Other: {text}', { text })
    }
    return OPTION_TYPES.includes(item.type) ? optionLabel(item, String(v)) : String(v)
  }
  if (item.type === 'yesno' || item.type === 'consent') return a === 'yes' ? t('Yes') : a === 'no' ? t('No') : ''
  if (item.type === 'ranking') {
    // an order that is not a full one is not an answer (logic.ts), so it is not shown as one
    const order = cleanAnswer(item, a)
    return Array.isArray(order) ? order.map((id, i) => `${i + 1}. ${optionLabel(item, id)}`).join('\n') : ''
  }
  if (item.type === 'matrix') {
    const grid = cleanAnswer(item, a)
    if (!grid || typeof grid !== 'object' || Array.isArray(grid)) return ''
    return (item.rows ?? []).filter((row) => Object.hasOwn(grid, row.id)).map((row) => {
      const x = grid[row.id]
      return `${row.label}: ${(Array.isArray(x) ? x : [x]).map((id) => optionLabel(item, id)).join(', ')}`
    }).join('\n')
  }
  if (Array.isArray(a)) return a.map(one).join(', ')
  if (typeof a === 'string' || typeof a === 'number') return one(a)
  return ''
}

export function mountResults(root: HTMLElement, o: ResultsOpts): Unmount {
  const store = o.store
  const pfx = `fmr${++mounts}`
  let dead = false
  let busy = false
  let tab: 'summary' | 'responses' = 'summary'
  let revPass = 0
  /** questions whose full list of text answers is open */
  const showAll = new Set<string>()

  const frame = h('div', 'fm-res')
  frame.dataset.results = ''

  // ───────────────────────────────────────────────────────────── the top

  const count = h('p', 'fm-res-count')
  const bar = h('div', 'fm-res-bar')

  const file = h('input')
  file.type = 'file'
  file.multiple = true
  file.accept = ACCEPT
  file.hidden = true
  file.tabIndex = -1
  file.addEventListener('change', () => {
    const files = [...(file.files ?? [])]
    // cleared so that choosing the same file twice in a row still fires
    file.value = ''
    void importFiles(files)
  })

  const importBtn = h('button', 'fm-btn fm-primary', t('Import responses…'))
  importBtn.type = 'button'
  importBtn.addEventListener('click', () => file.click())

  const pasteBtn = h('button', 'fm-btn', t('Paste response codes…'))
  pasteBtn.type = 'button'
  pasteBtn.setAttribute('aria-expanded', 'false')
  pasteBtn.setAttribute('aria-controls', `${pfx}-paste`)

  const exportBtn = h('button', 'fm-btn', t('Export CSV'))
  exportBtn.type = 'button'
  exportBtn.addEventListener('click', () => o.exportCSV())
  bar.append(importBtn, pasteBtn, exportBtn, file)

  const pasteBox = h('div', 'fm-res-paste')
  pasteBox.id = `${pfx}-paste`
  pasteBox.hidden = true
  const pasteLabel = h('label', 'fm-res-cap', t('Response codes, one or many'))
  pasteLabel.htmlFor = `${pfx}-codes`
  const pasteArea = h('textarea', 'fm-input fm-res-codes')
  pasteArea.id = `${pfx}-codes`
  pasteArea.rows = 4
  pasteArea.spellcheck = false
  const addBtn = h('button', 'fm-btn fm-primary', t('Add'))
  addBtn.type = 'button'
  addBtn.addEventListener('click', () => {
    const text = pasteArea.value
    if (!text.trim()) { pasteArea.focus(); return }
    void importTexts([text]).then((ok) => { if (ok && !dead) pasteArea.value = '' })
  })
  pasteBox.append(pasteLabel, pasteArea, addBtn)
  pasteBtn.addEventListener('click', () => {
    pasteBox.hidden = !pasteBox.hidden
    pasteBtn.setAttribute('aria-expanded', String(!pasteBox.hidden))
    if (!pasteBox.hidden) pasteArea.focus()
  })

  const live = h('p', 'fm-res-live')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('role', 'status')
  const notice = h('p', 'fm-res-notice')
  notice.hidden = true

  // ───────────────────────────────────────────────────────────── importing

  function reportText(r: ImportReport, skipped: number): string {
    const rejected = r.rejected + skipped
    const parts: string[] = []
    if (r.added) parts.push(t('Added {n}.', { n: r.added }))
    if (r.updated) parts.push(t('Updated {n}.', { n: r.updated }))
    if (r.duplicate) parts.push(t('{n} already here.', { n: r.duplicate }))
    if (rejected) parts.push(t('{n} could not be opened.', { n: rejected }))
    return parts.length ? parts.join(' ') : t('No responses were found in that.')
  }

  /** Resolves true when the host took the texts (whatever it made of them). */
  async function importTexts(texts: string[], skipped = 0): Promise<boolean> {
    if (busy || dead) return false
    if (!texts.length && !skipped) return false
    busy = true
    live.textContent = t('Opening…')
    try {
      const report: ImportReport = texts.length
        ? await o.importTexts(texts)
        : { added: 0, updated: 0, duplicate: 0, rejected: 0 }
      if (!dead) live.textContent = reportText(report, skipped)
      return true
    } catch {
      if (!dead) live.textContent = t('The responses could not be read. Nothing was added.')
      return false
    } finally {
      busy = false
    }
  }

  async function importFiles(files: File[]): Promise<void> {
    const texts: string[] = []
    let skipped = 0
    for (const f of files) {
      if (f.size > MAX_FILE_BYTES) { skipped++; continue }
      try { texts.push(await f.text()) } catch { skipped++ }
    }
    await importTexts(texts, skipped)
  }

  const carries = (dt: DataTransfer | null): boolean =>
    !!dt && [...dt.types].some((x) => x === 'Files' || x === 'text/plain')

  frame.addEventListener('dragover', (e) => {
    if (!carries(e.dataTransfer)) return
    e.preventDefault()
    frame.classList.add('fm-res-drop')
  })
  frame.addEventListener('dragleave', (e) => {
    if (!(e.relatedTarget instanceof Node) || !frame.contains(e.relatedTarget)) frame.classList.remove('fm-res-drop')
  })
  frame.addEventListener('drop', (e) => {
    if (!carries(e.dataTransfer)) return
    e.preventDefault()
    frame.classList.remove('fm-res-drop')
    const files = [...(e.dataTransfer?.files ?? [])]
    if (files.length) { void importFiles(files); return }
    const text = e.dataTransfer?.getData('text/plain') ?? ''
    if (text.trim()) void importTexts([text])
  })

  // A paste anywhere on the results (not into a field) is an import. Listened
  // for on the document because a paste lands on whatever has focus, which is
  // often the page body.
  const onPaste = (e: ClipboardEvent): void => {
    if (!frame.isConnected || !frame.getClientRects().length) return
    const target = e.target
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)) return
    if (target instanceof Node && !frame.contains(target) && target !== document.body && target !== document.documentElement) return
    const files = [...(e.clipboardData?.files ?? [])]
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (files.length) { e.preventDefault(); void importFiles(files); return }
    if (text.trim()) { e.preventDefault(); void importTexts([text]) }
  }
  document.addEventListener('paste', onPaste)

  // ───────────────────────────────────────────────────────────── the tabs

  const empty = h('div', 'fm-res-empty')
  const tabsWrap = h('div', 'fm-res-views')
  const tablist = h('div', 'fm-res-tabs')
  tablist.setAttribute('role', 'tablist')
  tablist.setAttribute('aria-label', t('Results'))
  const panel = h('div', 'fm-res-panel')
  panel.setAttribute('role', 'tabpanel')
  panel.id = `${pfx}-panel`
  panel.tabIndex = 0

  const TABS = ['summary', 'responses'] as const
  const tabBtn = {} as Record<typeof TABS[number], HTMLButtonElement>
  for (const k of TABS) {
    const b = h('button', 'fm-res-tab')
    b.type = 'button'
    b.id = `${pfx}-tab-${k}`
    b.setAttribute('role', 'tab')
    b.setAttribute('aria-controls', panel.id)
    b.addEventListener('click', () => select(k, false))
    tabBtn[k] = b
    tablist.append(b)
  }
  tablist.addEventListener('keydown', (e) => {
    const rtl = getComputedStyle(tablist).direction === 'rtl'
    const at = TABS.indexOf(tab)
    let to = -1
    if (e.key === 'ArrowRight') to = at + (rtl ? -1 : 1)
    else if (e.key === 'ArrowLeft') to = at + (rtl ? 1 : -1)
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = TABS.length - 1
    else return
    e.preventDefault()
    select(TABS[(to + TABS.length) % TABS.length], true)
  })
  tabsWrap.append(tablist, panel)

  function select(k: typeof TABS[number], focus: boolean): void {
    tab = k
    paintTabs()
    paintPanel()
    if (focus) tabBtn[k].focus()
  }

  function paintTabs(): void {
    tabBtn.summary.textContent = t('Summary')
    tabBtn.responses.textContent = t('Responses')
    for (const k of TABS) {
      const on = k === tab
      tabBtn[k].setAttribute('aria-selected', String(on))
      tabBtn[k].tabIndex = on ? 0 : -1
      tabBtn[k].classList.toggle('on', on)
    }
    panel.setAttribute('aria-labelledby', tabBtn[tab].id)
  }

  // ───────────────────────────────────────────────────────────── summary

  /** The fixed rows results.ts names in English, in the reader's language. */
  function countLabel(item: Item, c: OptionCount): string {
    if (item.type === 'yesno') return c.id === 'yes' ? t('Yes') : t('No')
    if (item.type === 'consent') return t('Agreed')
    return c.id === OTHER_ID ? t('Other') : c.label
  }

  function bars(item: Item, counts: OptionCount[], answered: number): HTMLElement {
    const list = h('ul', 'fm-res-bars')
    for (const c of counts) {
      const share = answered ? Math.round((c.n / answered) * 100) : 0
      const li = h('li', 'fm-res-bar-row')
      const label = h('span', 'fm-res-bar-label', countLabel(item, c))
      label.dir = 'auto'
      const track = h('span', 'fm-res-track')
      track.setAttribute('aria-hidden', 'true')
      const fill = h('span', 'fm-res-fill')
      fill.style.width = `${Math.max(0, Math.min(100, share))}%`
      track.append(fill)
      li.append(label, track, h('span', 'fm-res-bar-n', t('{n} ({share}%)', { n: c.n, share })))
      list.append(li)
    }
    return list
  }

  function summarySection(s: ItemSummary): HTMLElement {
    const sec = h('section', 'fm-res-q')
    const head = h('h3', 'fm-res-q-h', s.item.label.trim() || t('Untitled question'))
    head.dir = 'auto'
    sec.append(head, h('p', 'fm-res-dim', t('{n} answered', { n: s.answered })))
    if (!s.answered) return sec

    if (typeof s.mean === 'number') {
      const dl = h('dl', 'fm-res-stats')
      const pairs: [string, number | undefined][] = [
        [t('Mean'), s.mean], [t('Median'), s.median], [t('Lowest'), s.min], [t('Highest'), s.max],
      ]
      for (const [name, v] of pairs) {
        if (typeof v !== 'number') continue
        const cell = h('div')
        cell.append(h('dt', undefined, name), h('dd', undefined, fmt(v)))
        dl.append(cell)
      }
      sec.append(dl)
    }
    if (s.counts?.length) sec.append(bars(s.item, s.counts, s.answered))
    if (s.ranks?.length) {
      sec.append(h('p', 'fm-res-dim', t('Average position, best first. Lower is better.')))
      const list = h('ol', 'fm-res-ranks')
      for (const r of s.ranks) {
        const li = h('li')
        const name = h('span', undefined, r.label)
        name.dir = 'auto'
        li.append(name, ' ', h('span', 'fm-res-rank-n', t('(average {n})', { n: fmt(r.mean) })))
        list.append(li)
      }
      sec.append(list)
    }
    for (const row of s.rows ?? []) {
      const head = h('h4', 'fm-res-sub', row.label)
      head.dir = 'auto'
      sec.append(head, h('p', 'fm-res-dim', t('{n} answered', { n: row.answered })), bars(s.item, row.counts, row.answered))
    }
    if (s.otherTexts?.length) {
      sec.append(h('h4', 'fm-res-sub', t('Other answers')))
      const list = h('ul', 'fm-res-texts')
      for (const text of s.otherTexts.slice(0, TEXTS_SHOWN)) {
        const li = h('li', undefined, text)
        li.dir = 'auto'
        list.append(li)
      }
      sec.append(list)
      if (s.otherTexts.length > TEXTS_SHOWN) {
        sec.append(h('p', 'fm-res-dim', t('Showing the newest {shown} of {n}. The CSV export has them all.', { shown: TEXTS_SHOWN, n: s.otherTexts.length })))
      }
    }
    if (s.texts?.length) {
      const all = showAll.has(s.item.id)
      const list = h('ul', 'fm-res-texts')
      for (const text of all ? s.texts : s.texts.slice(0, TEXTS_SHOWN)) {
        const li = h('li', undefined, text)
        li.dir = 'auto'
        list.append(li)
      }
      sec.append(list)
      if (!all && s.texts.length > TEXTS_SHOWN) {
        const more = h('button', 'fm-btn', t('Show all {n}', { n: s.texts.length }))
        more.type = 'button'
        more.dataset.k = `all:${s.item.id}`
        more.addEventListener('click', () => {
          showAll.add(s.item.id)
          paintPanel()
          panel.focus()
        })
        sec.append(more)
      }
    }
    return sec
  }

  /** A calculated variable's stat block (results.ts summarizeVars). */
  function varSection(s: VarSummary): HTMLElement {
    const sec = h('section', 'fm-res-q fm-res-var')
    const head = h('h3', 'fm-res-q-h', varHead(s.v))
    head.dir = 'auto'
    sec.append(head, h('p', 'fm-res-dim', t('Responses: {n}', { n: s.n })))
    if (!s.n) return sec
    const dl = h('dl', 'fm-res-stats')
    const pairs: [string, number | undefined][] = [
      [t('Mean'), s.mean], [t('Median'), s.median], [t('Lowest'), s.min], [t('Highest'), s.max],
    ]
    for (const [name, v] of pairs) {
      if (typeof v !== 'number') continue
      const cell = h('div')
      cell.append(h('dt', undefined, name), h('dd', undefined, fmt(v)))
      dl.append(cell)
    }
    sec.append(dl)
    return sec
  }

  const scoreOf = (r: Response): { got: number; max: number } | null => {
    try { return o.scoreOf(r) } catch { return null }
  }

  function summaryView(): Node[] {
    const doc = store.doc
    const out: Node[] = []
    const rs = counted(doc)
    if (!rs.length) {
      out.push(h('p', 'fm-res-dim', t('Every response here is marked as a test, so there is nothing to summarise.')))
      return out
    }
    if (doc.quiz?.on) {
      const scores = rs.map(scoreOf).filter((x): x is { got: number; max: number } => !!x)
      if (scores.length) {
        const got = scores.reduce((a, x) => a + x.got, 0) / scores.length
        const max = scores.reduce((a, x) => Math.max(a, x.max), 0)
        out.push(h('p', 'fm-res-score', t('Average score: {got} of {max}', { got: fmt(got), max: fmt(max) })))
      }
    }
    for (const s of summarize(doc)) out.push(summarySection(s))
    const vars = summarizeVars(doc)
    if (vars.length) {
      out.push(h('h2', 'fm-res-q-h fm-res-calc-h', t('Calculations')))
      for (const s of vars) out.push(varSection(s))
    }
    return out
  }

  // ───────────────────────────────────────────────────────────── responses

  function responsesView(): Node[] {
    const doc = store.doc
    const qs = questions(doc)
    const rows = responseList(doc).reverse()
    const scores = new Map<string, { got: number; max: number }>()
    if (doc.quiz?.on) for (const r of rows) { const s = scoreOf(r); if (s) scores.set(r.rid, s) }
    const locked = store.readOnly

    const table = h('table', 'fm-res-table')
    table.append(h('caption', 'fm-res-sr', t('Every response, newest first')))
    const headRow = h('tr')
    const col = (text: string, user = false): void => {
      const th = h('th', undefined, text)
      th.scope = 'col'
      if (user) th.dir = 'auto'
      headRow.append(th)
    }
    col(t('Submitted'))
    qs.forEach((q, i) => col(q.label.trim() || t('Question {n}', { n: i + 1 }), true))
    const vars = varsList(doc)
    const varsFor = varMemo(doc)
    for (const v of vars) col(varHead(v), true)
    if (scores.size) col(t('Score'))
    col(t('Test'))
    col(t('Delete'))
    const thead = h('thead')
    thead.append(headRow)

    const tbody = h('tbody')
    rows.forEach((r, ri) => {
      const tr = h('tr')
      if (r.test === true) tr.classList.add('fm-res-test')
      const when = Number.isFinite(r.at) ? new Date(r.at).toLocaleString() : t('Unknown time')
      const th = h('th', undefined, when)
      th.scope = 'row'
      tr.append(th)
      for (const q of qs) {
        const td = h('td', undefined, answerText(q, r))
        td.dir = 'auto'
        tr.append(td)
      }
      for (const v of vars) {
        const n = varsFor(r)[v.id]
        tr.append(h('td', 'fm-res-num', typeof n === 'number' ? fmt(n) : ''))
      }
      if (scores.size) {
        const s = scores.get(r.rid)
        tr.append(h('td', undefined, s ? t('{got} of {max}', { got: fmt(s.got), max: fmt(s.max) }) : ''))
      }

      const test = h('input')
      test.type = 'checkbox'
      test.checked = r.test === true
      test.disabled = locked
      test.dataset.k = `test:${r.rid}`
      test.setAttribute('aria-label', t('Test response, submitted {when}', { when }))
      test.addEventListener('change', () => {
        const on = test.checked
        store.commit(() => {
          const live = store.doc.responses
          if (!live || !Object.hasOwn(live, r.rid)) return
          if (on) live[r.rid].test = true
          else delete live[r.rid].test
        }, { undoable: false })
      })
      const testCell = h('td', 'fm-res-cell-act')
      testCell.append(test)

      const del = h('button', 'fm-btn fm-danger', t('Delete'))
      del.type = 'button'
      del.disabled = locked
      del.dataset.k = `del:${r.rid}`
      del.setAttribute('aria-label', t('Delete the response submitted {when}', { when }))
      del.addEventListener('click', () => {
        if (!confirm(t('Delete this response? It cannot be brought back.'))) return
        // focus has to land somewhere that still exists once the row is gone
        const near = rows[ri + 1] ?? rows[ri - 1]
        focusNext = near ? `del:${near.rid}` : null
        store.commit(() => {
          const live = store.doc.responses
          if (live && Object.hasOwn(live, r.rid)) delete live[r.rid]
        }, { undoable: false })
        focusNext = null
      })
      const delCell = h('td', 'fm-res-cell-act')
      delCell.append(del)
      tr.append(testCell, delCell)
      tbody.append(tr)
    })
    table.append(thead, tbody)

    // a wide table scrolls inside its own box, and that box is reachable by keyboard
    const scroller = h('div', 'fm-res-scroll')
    scroller.tabIndex = 0
    scroller.setAttribute('role', 'region')
    scroller.setAttribute('aria-label', t('Responses table'))
    scroller.append(table)
    return [scroller]
  }

  // ───────────────────────────────────────────────────────────── painting

  let focusNext: string | null = null

  function paintPanel(): void {
    // a redraw (a ticked Test box, a new response) keeps focus and scroll where they were
    const active = document.activeElement
    const key = focusNext ?? (active instanceof HTMLElement && panel.contains(active) ? active.dataset.k ?? null : null)
    const oldScroll = panel.querySelector<HTMLElement>('.fm-res-scroll')
    const at = oldScroll ? [oldScroll.scrollLeft, oldScroll.scrollTop] : null

    panel.replaceChildren(...(tab === 'summary' ? summaryView() : responsesView()))

    const scroller = panel.querySelector<HTMLElement>('.fm-res-scroll')
    if (scroller && at) { scroller.scrollLeft = at[0]; scroller.scrollTop = at[1] }
    if (!key) return
    for (const el of panel.querySelectorAll<HTMLElement>('[data-k]')) {
      if (el.dataset.k === key) { el.focus(); return }
    }
    if (focusNext !== null || (active instanceof HTMLElement && !active.isConnected)) panel.focus()
  }

  function paintEmpty(): void {
    const steps = h('ol')
    steps.append(
      h('li', undefined, t('Save the form for respondents from the menu.')),
      h('li', undefined, t('Send that file to the people you want answers from.')),
      h('li', undefined, t('Import the response files they send back, here.')),
    )
    empty.replaceChildren(
      h('h2', 'fm-res-q-h', t('No responses yet')),
      h('p', 'fm-res-dim', t('Responses come back to you by hand, sealed so that only this file can open them.')),
      steps,
    )
  }

  function paintNotice(list: Response[]): void {
    const pass = ++revPass
    if (!list.length) { notice.hidden = true; return }
    void formRev(store.doc).then((rev) => {
      if (dead || pass !== revPass) return
      const n = list.filter((r) => r.rev !== rev).length
      notice.hidden = !n
      notice.textContent = !n ? '' : n === 1
        ? t('1 response answered an earlier version of this form')
        : t('{n} responses answered an earlier version of this form', { n })
    }).catch(() => { /* no revision, no notice */ })
  }

  function paint(): void {
    const list = responseList(store.doc)
    const tests = list.filter((r) => r.test === true).length
    let line = list.length === 1 ? t('1 response') : t('{n} responses', { n: list.length })
    if (tests) line += ` · ${t('{n} marked as a test and left out of the summary and the export', { n: tests })}`
    count.textContent = line
    exportBtn.disabled = !list.length
    paintNotice(list)

    const none = !list.length
    empty.hidden = !none
    tabsWrap.hidden = none
    if (none) {
      // the last row was just deleted from under the keyboard: do not drop focus on the floor
      const lost = panel.contains(document.activeElement)
      paintEmpty()
      panel.replaceChildren()
      if (lost) importBtn.focus()
      return
    }
    paintTabs()
    paintPanel()
  }

  frame.append(count, bar, pasteBox, live, notice, empty, tabsWrap)
  root.replaceChildren(frame)
  paint()
  const off = store.on('doc', paint)

  return () => {
    dead = true
    off()
    document.removeEventListener('paste', onPaste)
    root.replaceChildren()
  }
}
