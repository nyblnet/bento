// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The results: what the owner file has collected, as a summary with charts,
// as a table and one response at a time, narrowed by a filter, and the way
// responses get in (files, pasted codes, a drop).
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
//   4. NEVER COLOUR ALONE: every bar carries its count and its share as text,
//      and every chart (charts.ts) sits over text that says what it shows.
//   5. THE FILTER IS VIEW STATE. It narrows the summary, the table, the
//      single response and both exports (the host is told through onFilter),
//      and it is never written into the document.

import { t, locale } from './i18n.ts'
import { returnAddress } from './returnmail.ts'
import { OTHER_ID, formRev, questions, responseList, type Item, type Response } from './model.ts'
import { FILTER_TYPES, counted, filterResponses, hasLanguageColumn, languageOf, perDay, summarize, summarizeVars, varHead, varMemo } from './results.ts'
import type { VarSummary } from './results.ts'
import { columns, donut, heatmap, slotClass, stacked } from './charts.ts'
import { varsList } from './logic.ts'
import { headingOf } from './heading.ts'
import { languageName } from './lang.ts'
import { MAX_COLLECTOR_FILE_CHARS } from './collectorfile.ts'
import { openPresent } from './present.ts'
import { hasOther } from './logic.ts'
import { attachNode, attachSummary } from './resultsattach.ts'
import { ownerKeyLine } from './trust.ts'
import { answerText as answerWords } from './quizreport.ts'
import { mostMissed, openScoreReport, rightRates, rightRateLine, type RightRate } from './quizresults.ts'
import type { ImportReport, ItemScore, ItemSummary, OptionCount, ResultsFilter, ResultsOpts, Unmount } from './contract.ts'
import { afterClosing } from './rules.ts'

const TEXTS_SHOWN = 50
/** signatures and files drawn in a question's summary */
const SHOWN_ATTACH = 12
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

/** A response's answer as words (quizreport.ts answerText: one builder for
 *  Results, the receipt and the score report). */
export const answerText = (item: Item, r: Response): string => answerWords(item, r.answers)

/** What an import says of the answers it kept to questions that are gone. */
export const strayWords = (n: number): string =>
  t('Answers to questions this form no longer has: {n}. They are kept, and show if the question comes back.', { n })

export function mountResults(root: HTMLElement, o: ResultsOpts): Unmount {
  const store = o.store
  const pfx = `fmr${++mounts}`
  let dead = false
  let busy = false
  let tab: 'summary' | 'responses' | 'individual' = 'summary'
  let revPass = 0
  /** rule 5: what Results is narrowed to */
  let filter: ResultsFilter = { ...(o.filter ?? {}) }
  /** responses marked as a test from this view since the filter last
   *  changed: they stay in the table and the pager, so a tick does not make
   *  the row vanish from under the pointer */
  const keep = new Set<string>()
  /** the response the Individual view is on, and where it was */
  let oneRid: string | null = null
  let oneAt = 0
  let search = ''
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
  exportBtn.addEventListener('click', () => o.exportCSV({ ...filter }))
  // a room sees the summary one question at a time (present.ts)
  const presentBtn = h('button', 'fm-btn', t('Present results'))
  presentBtn.type = 'button'
  presentBtn.dataset.k = 'present'
  let closePresent: (() => void) | null = null
  presentBtn.addEventListener('click', () => {
    if (closePresent) return
    closePresent = openPresent({
      store,
      filter: () => ({ ...filter }),
      opener: presentBtn,
      ingest: async (texts, files) => {
        // an import of Results' own still running would turn this one away
        while (busy && !dead) await new Promise((r) => setTimeout(r, 40))
        if (files.length) await importFiles(files)
        else await importTexts(texts)
        return live.textContent ?? ''
      },
      onClose: () => { closePresent = null },
    })
  })
  bar.append(importBtn, pasteBtn, exportBtn, presentBtn, file)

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

  // ───────────────────────────────────────────────────────────── the filter

  const filterBox = h('div', 'fm-res-filter')
  filterBox.setAttribute('role', 'group')
  filterBox.setAttribute('aria-label', t('Filter responses'))
  const field = (text: string, control: HTMLElement, cls = 'fm-res-field'): HTMLLabelElement => {
    const w = h('label', cls)
    w.append(h('span', 'fm-res-cap', text), control)
    return w
  }
  const fromIn = h('input', 'fm-input fm-res-date')
  fromIn.type = 'date'
  const toIn = h('input', 'fm-input fm-res-date')
  toIn.type = 'date'
  const testsIn = h('input')
  testsIn.type = 'checkbox'
  const testsWrap = h('label', 'fm-res-check')
  testsWrap.append(testsIn, h('span', undefined, t('Include test responses')))
  const qSel = h('select', 'fm-input fm-res-sel')
  const opWord = h('span', 'fm-res-op')
  const vSel = h('select', 'fm-input fm-res-sel')
  vSel.setAttribute('aria-label', t('Answer'))
  const whereWrap = h('div', 'fm-res-where')
  whereWrap.append(field(t('Only responses where'), qSel), opWord, vSel)
  const clearBtn = h('button', 'fm-btn', t('Clear filter'))
  clearBtn.type = 'button'
  const showing = h('p', 'fm-res-showing')
  showing.setAttribute('aria-live', 'polite')
  filterBox.append(field(t('From'), fromIn, 'fm-res-field fm-res-day'), field(t('To'), toIn, 'fm-res-field fm-res-day'), whereWrap, testsWrap, clearBtn)

  const filterOn = (): boolean => !!(filter.from || filter.to || filter.tests || filter.q)

  /** The options a filterable question can be narrowed to, in its order. */
  function choicesOf(item: Item): { id: string; label: string }[] {
    if (item.type === 'yesno') return [{ id: 'yes', label: t('Yes') }, { id: 'no', label: t('No') }]
    const out = (item.options ?? []).map((x) => ({ id: x.id, label: x.label.trim() || x.id }))
    if (hasOther(item)) out.push({ id: OTHER_ID, label: t('Other') })
    return out
  }
  const filterable = (): Item[] => questions(store.doc).filter((q) => FILTER_TYPES.includes(q.type))

  function setFilter(next: ResultsFilter): void {
    const clean: ResultsFilter = {}
    if (next.from) clean.from = next.from
    if (next.to) clean.to = next.to
    if (next.tests) clean.tests = true
    if (next.q && next.v !== undefined) { clean.q = next.q; clean.v = next.v }
    filter = clean
    keep.clear()
    o.onFilter?.({ ...filter })
    paint()
  }

  const readControls = (): ResultsFilter => ({
    from: fromIn.value, to: toIn.value, tests: testsIn.checked, q: qSel.value || undefined, v: vSel.value || undefined,
  })
  fromIn.addEventListener('change', () => setFilter(readControls()))
  toIn.addEventListener('change', () => setFilter(readControls()))
  testsIn.addEventListener('change', () => setFilter(readControls()))
  qSel.addEventListener('change', () => {
    const item = filterable().find((q) => q.id === qSel.value)
    setFilter({ ...readControls(), v: item ? choicesOf(item)[0]?.id : undefined })
  })
  vSel.addEventListener('change', () => setFilter(readControls()))
  clearBtn.addEventListener('click', () => { setFilter({}); fromIn.focus() })

  /** The controls drawn from the filter, a question that is gone dropped. */
  function paintFilter(): void {
    const qs = filterable()
    let item = qs.find((q) => q.id === filter.q)
    let stale = !!filter.q && !item
    if (item && !choicesOf(item).some((c) => c.id === filter.v)) stale = true
    if (stale) {
      item = undefined
      const { q: _q, v: _v, ...rest } = filter
      filter = rest
      o.onFilter?.({ ...filter })
    }
    fromIn.value = filter.from ?? ''
    toIn.value = filter.to ?? ''
    testsIn.checked = filter.tests === true
    const any = h('option', undefined, t('Any question'))
    any.value = ''
    qSel.replaceChildren(any, ...qs.map((q, i) => {
      const opt = h('option', undefined, headingOf(store.doc, q, t('Question {n}', { n: i + 1 })))
      opt.value = q.id
      return opt
    }))
    qSel.value = item?.id ?? ''
    whereWrap.classList.toggle('fm-res-where-none', !qs.length)
    qSel.disabled = !qs.length
    opWord.textContent = item?.type === 'multi' ? t('includes') : t('is')
    vSel.replaceChildren(...(item ? choicesOf(item) : []).map((c) => {
      const opt = h('option', undefined, c.label)
      opt.value = c.id
      return opt
    }))
    vSel.disabled = !item
    opWord.hidden = vSel.hidden = !item
    if (item && filter.v !== undefined) vSel.value = filter.v
    clearBtn.disabled = !filterOn()
  }

  /** The responses the table and the pager list: the filter's, plus the ones
   *  just marked as a test here (see `keep`). Oldest first. */
  const viewList = (): Response[] =>
    filterResponses(store.doc, { ...filter, tests: true }).filter((r) => filter.tests === true || r.test !== true || keep.has(r.rid))

  // ───────────────────────────────────────────────────────────── importing

  function reportText(r: ImportReport, skipped: number): string {
    const rejected = r.rejected + skipped
    const parts: string[] = []
    if (r.added) parts.push(t('Added {n}.', { n: r.added }))
    if (r.updated) parts.push(t('Updated {n}.', { n: r.updated }))
    if (r.duplicate) parts.push(t('{n} already here.', { n: r.duplicate }))
    if (rejected) parts.push(t('{n} could not be opened.', { n: rejected }))
    if (r.stray) parts.push(strayWords(r.stray))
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

  const TABS = ['summary', 'responses', 'individual'] as const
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
    tabBtn.individual.textContent = t('Individual')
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

  function bars(item: Item, counts: OptionCount[], answered: number, slots = false): HTMLElement {
    const list = h('ul', 'fm-res-bars')
    for (const [i, c] of counts.entries()) {
      const share = answered ? Math.round((c.n / answered) * 100) : 0
      const li = h('li', 'fm-res-bar-row')
      const label = h('span', 'fm-res-bar-label', countLabel(item, c))
      label.dir = 'auto'
      const track = h('span', 'fm-res-track')
      track.setAttribute('aria-hidden', 'true')
      const fill = h('span', slots ? `fm-res-fill ${slotClass(i)}` : 'fm-res-fill')
      fill.style.width = `${Math.max(0, Math.min(100, share))}%`
      track.append(fill)
      li.append(label, track, h('span', 'fm-res-bar-n', t('{n} ({share}%)', { n: c.n, share })))
      list.append(li)
    }
    return list
  }

  function chartBox(chart: Element, cls = 'fm-res-chart'): HTMLElement {
    const box = h('div', cls)
    box.append(chart)
    return box
  }

  /** NPS: the number, a stacked bar, and the three groups in words. */
  function npsBlock(n: NonNullable<ItemSummary['nps']>): HTMLElement {
    const all = n.promoters + n.passives + n.detractors
    const share = (x: number): number => (all ? Math.round((x / all) * 100) : 0)
    const box = h('div', 'fm-res-nps')
    const head = h('p', 'fm-res-nps-score')
    const score = Math.round(n.score)
    head.append(h('span', 'fm-res-nps-n', score > 0 ? `+${score}` : score < 0 ? `\u2212${-score}` : '0'), h('span', 'fm-res-dim', t('Net Promoter Score')))
    const parts = [
      { n: n.detractors, cls: 'fm-nps-d', text: t('Detractors (0–6): {n} ({share}%)', { n: n.detractors, share: share(n.detractors) }) },
      { n: n.passives, cls: 'fm-nps-p', text: t('Passives (7–8): {n} ({share}%)', { n: n.passives, share: share(n.passives) }) },
      { n: n.promoters, cls: 'fm-nps-g', text: t('Promoters (9–10): {n} ({share}%)', { n: n.promoters, share: share(n.promoters) }) },
    ]
    const legend = h('ul', 'fm-res-nps-key')
    for (const p of parts) {
      const li = h('li', undefined)
      const dot = h('span', `fm-res-key ${p.cls}`)
      dot.setAttribute('aria-hidden', 'true')
      li.append(dot, p.text)
      legend.append(li)
    }
    box.append(head, chartBox(stacked(parts.map((p) => ({ n: p.n, cls: p.cls, tip: p.text })), { rtl: rtl() })), legend,
      h('p', 'fm-res-dim', t('% promoters minus % detractors')))
    return box
  }

  /** Right to left the charts read from the right, as the bar lists do
   *  (charts.ts rule 5). Read at each paint: the page's direction can change. */
  const rtl = (): boolean => getComputedStyle(root).direction === 'rtl'

  /** Responses per day (or month), by the respondent's clock, over the top. */
  function timelineSection(rs: Response[]): HTMLElement | null {
    const line = perDay(rs)
    if (!line.bins.length) return null
    const sec = h('section', 'fm-res-q fm-res-time')
    const unit = line.unit
    const name = (key: string): string => {
      const [y, m, d] = key.split('-').map(Number)
      // setFullYear: the Date constructor reads a year under 100 as 19xx
      const date = new Date(2000, 0, 1)
      date.setFullYear(y, (m || 1) - 1, d || 1)
      return unit === 'day'
        ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        : unit === 'month'
          ? date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
          : date.toLocaleDateString(undefined, { year: 'numeric' })
    }
    const top = line.bins.reduce((a, b) => (b.n > a.n ? b : a))
    sec.append(
      h('h3', 'fm-res-q-h', unit === 'day' ? t('Responses per day') : unit === 'month' ? t('Responses per month') : t('Responses per year')),
      h('p', 'fm-res-dim', t("By the respondent's clock, which this file cannot check. Busiest: {when} ({n}).", { when: name(top.key), n: top.n })),
      chartBox(columns(line.bins.map((b) => ({ n: b.n, label: name(b.key) })), {
        rtl: rtl(),
        height: 120,
        label: t('{n} responses from {first} to {last}', { n: rs.length, first: name(line.bins[0].key), last: name(line.bins[line.bins.length - 1].key) }),
      })),
    )
    return sec
  }

  function summarySection(s: ItemSummary, rates?: Map<string, RightRate>): HTMLElement {
    const sec = h('section', 'fm-res-q')
    const head = h('h3', 'fm-res-q-h', headingOf(store.doc, s.item, t('Untitled question')))
    head.dir = 'auto'
    sec.append(head, h('p', 'fm-res-dim', t('{n} answered', { n: s.answered })))
    const rate = rates?.get(s.item.id)
    if (rate) sec.append(rightRateLine(rate))
    if (!s.answered) return sec
    if (s.item.type === 'signature' || s.item.type === 'file') sec.append(...attachSummary(s.item, counted(store.doc, filter), SHOWN_ATTACH))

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
    const type = s.item.type
    if (s.nps) sec.append(npsBlock(s.nps))
    if (s.counts?.length) {
      const wheel = type === 'choice' || type === 'dropdown' || type === 'yesno'
      if (wheel) {
        const viz = h('div', 'fm-res-viz')
        const ring = donut(s.counts.map((c) => c.n), {
          center: String(s.answered),
          tips: s.counts.map((c) => `${countLabel(s.item, c)}: ${c.n}`),
        })
        viz.append(ring, bars(s.item, s.counts, s.answered, true))
        sec.append(viz)
      } else {
        if (type === 'multi') {
          // most chosen first; the list under it keeps the form's order
          const order = [...s.counts].sort((a, b) => b.n - a.n)
          sec.append(chartBox(columns(order.map((c) => ({ n: c.n, label: countLabel(s.item, c), tip: `${countLabel(s.item, c)}: ${c.n}` })), { rtl: rtl() })))
        } else if (type === 'scale' || type === 'rating') {
          sec.append(chartBox(columns(s.counts.map((c) => ({ n: c.n, label: c.label })), { ticks: 'all', rtl: rtl() })))
        }
        sec.append(bars(s.item, s.counts, s.answered))
      }
    }
    if (s.bins?.length) {
      const range = (b: { lo: number; hi: number }): string => (b.lo === b.hi ? fmt(b.lo) : `${fmt(b.lo)}–${fmt(b.hi)}`)
      sec.append(chartBox(columns(s.bins.map((b) => ({ n: b.n, label: range(b) })), {
        rtl: rtl(),
        label: s.bins.map((b) => t('{range}: {n}', { range: range(b), n: b.n })).join(', '),
      })))
    }
    if (s.ranks?.length) {
      sec.append(h('p', 'fm-res-dim', t('Average position, best first. Lower is better.')))
      const list = h('ol', 'fm-res-ranks')
      const k = Math.max(1, s.item.options?.length ?? 1)
      for (const r of s.ranks) {
        const li = h('li')
        const name = h('span', undefined, r.label)
        name.dir = 'auto'
        // a short bar: first place every time is full, last every time is a sliver
        const track = h('span', 'fm-res-track fm-res-rank-track')
        track.setAttribute('aria-hidden', 'true')
        const fill = h('span', 'fm-res-fill')
        fill.style.width = `${Math.max(4, Math.round(((k - r.mean + 1) / k) * 100))}%`
        track.append(fill)
        li.append(name, ' ', h('span', 'fm-res-rank-n', t('(average {n})', { n: fmt(r.mean) })), track)
        list.append(li)
      }
      sec.append(list)
    }
    if (s.rows?.length && s.item.options?.length) {
      sec.append(chartBox(heatmap(
        s.rows.map((r) => r.label),
        s.item.options.map((x) => x.label),
        s.rows.map((r) => r.counts.map((c) => c.n)),
      ), 'fm-res-heatbox'))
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

  const scoreOf = (r: Response): { got: number; max: number; per?: Record<string, ItemScore> } | null => {
    try { return o.scoreOf(r) } catch { return null }
  }

  function summaryView(): Node[] {
    const doc = store.doc
    const out: Node[] = []
    const rs = counted(doc, filter)
    if (!rs.length) {
      out.push(h('p', 'fm-res-dim', filterOn()
        ? t('No responses match this filter.')
        : t('Every response here is marked as a test, so there is nothing to summarise.')))
      return out
    }
    const time = timelineSection(rs)
    if (time) out.push(time)
    // each response graded once, for the average and the right rates alike
    const graded = doc.quiz?.on ? rs.map(scoreOf) : []
    if (doc.quiz?.on) {
      const scores = graded.filter((x): x is { got: number; max: number } => !!x)
      if (scores.length) {
        const got = scores.reduce((a, x) => a + x.got, 0) / scores.length
        const max = scores.reduce((a, x) => Math.max(a, x.max), 0)
        out.push(h('p', 'fm-res-score', t('Average score: {got} of {max}', { got: fmt(got), max: fmt(max) })))
      }
    }
    // a form in several languages: which ones its answers came in (they are
    // counted together below, since answers are ids)
    if (hasLanguageColumn(doc)) {
      const by = new Map<string, number>()
      for (const r of rs) { const l = languageOf(r); by.set(l, (by.get(l) ?? 0) + 1) }
      const parts = [...by].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l ? languageName(l, locale()) : t('Not recorded')}: ${n}`)
      out.push(h('p', 'fm-res-dim fm-res-langs', t('Answered in: {list}', { list: parts.join(' · ') })))
    }
    const rates = doc.quiz?.on ? rightRates(graded) : undefined
    const missed = rates ? mostMissed(doc, rates) : null
    if (missed) out.push(missed)
    for (const s of summarize(doc, filter)) out.push(summarySection(s, rates))
    const vars = summarizeVars(doc, filter)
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
    const rows = viewList().reverse()
    if (!rows.length) return [h('p', 'fm-res-dim', t('No responses match this filter.'))]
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
    const langCol = hasLanguageColumn(doc)
    if (langCol) col(t('Language'))
    qs.forEach((q, i) => col(headingOf(store.doc, q, t('Question {n}', { n: i + 1 })), true))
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
      // the time is the respondent's own clock, so this is a claim, and it says so
      if (afterClosing(doc, r.at)) th.append(h('span', 'fm-res-late', t("After closing (by the respondent's clock, which may be wrong)")))
      tr.append(th)
      if (langCol) { const l = languageOf(r); tr.append(h('td', 'fm-res-lang', l ? languageName(l, locale()) : '')) }
      for (const q of qs) {
        const art = attachNode(q, r)
        const td = h('td', undefined, art ? undefined : answerText(q, r))
        if (art) td.append(art)
        td.dir = 'auto'
        tr.append(td)
      }
      for (const v of vars) {
        const n = varsFor(r)[v.id]
        tr.append(h('td', 'fm-res-num', typeof n === 'number' ? fmt(n) : ''))
      }
      if (scores.size) {
        const s = scores.get(r.rid)
        const cell = h('td', 'fm-res-cell-score', s ? t('{got} of {max}', { got: fmt(s.got), max: fmt(s.max) }) : '')
        if (s) {
          const rep = h('button', 'fm-btn fm-res-report', t('Score report…'))
          rep.type = 'button'
          rep.dataset.k = `report:${r.rid}`
          rep.setAttribute('aria-label', t('Score report for the response submitted {when}', { when }))
          rep.addEventListener('click', () => {
            const live = store.doc.responses?.[r.rid]
            const now = live && scoreOf(live)
            if (live && now) openScoreReport(store.doc, live, now, o.saveScoreReport ? () => o.saveScoreReport?.(live) : undefined)
          })
          cell.append(rep)
        }
        tr.append(cell)
      }

      const test = h('input')
      test.type = 'checkbox'
      test.checked = r.test === true
      test.disabled = locked
      test.dataset.k = `test:${r.rid}`
      test.setAttribute('aria-label', t('Test response, submitted {when}', { when }))
      test.addEventListener('change', () => {
        const on = test.checked
        if (on) keep.add(r.rid)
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

  // ───────────────────────────────────────────────────────────── individual

  const oneBar = h('div', 'fm-res-one-bar')
  const searchIn = h('input', 'fm-input fm-res-search')
  searchIn.type = 'search'
  searchIn.dataset.k = 'one-search'
  searchIn.setAttribute('aria-label', t('Find responses containing'))
  searchIn.placeholder = t('Find in responses')
  searchIn.addEventListener('input', () => { search = searchIn.value; paintOne() })
  const prevBtn = h('button', 'fm-btn', t('Previous'))
  prevBtn.type = 'button'
  prevBtn.dataset.k = 'one-prev'
  const nextBtn = h('button', 'fm-btn', t('Next'))
  nextBtn.type = 'button'
  nextBtn.dataset.k = 'one-next'
  const pos = h('span', 'fm-res-pos')
  pos.setAttribute('aria-live', 'polite')
  const printBtn = h('button', 'fm-btn', t('Print this response'))
  printBtn.type = 'button'
  printBtn.dataset.k = 'one-print'
  const pager = h('div', 'fm-res-pager')
  pager.append(prevBtn, pos, nextBtn)
  oneBar.append(searchIn, pager, printBtn)
  const oneCard = h('div', 'fm-res-one')
  prevBtn.addEventListener('click', () => step(-1))
  nextBtn.addEventListener('click', () => step(1))
  printBtn.addEventListener('click', () => {
    const html = document.documentElement
    html.classList.add('fm-print-one')
    window.addEventListener('afterprint', () => html.classList.remove('fm-print-one'), { once: true })
    window.print()
  })

  const haystack = (r: Response): string => {
    const when = Number.isFinite(r.at) ? new Date(r.at).toLocaleString() : ''
    return [when, ...questions(store.doc).map((q) => answerText(q, r))].join('\n').toLocaleLowerCase()
  }
  const oneList = (): Response[] => {
    const needle = search.trim().toLocaleLowerCase()
    const all = viewList()
    return needle ? all.filter((r) => haystack(r).includes(needle)) : all
  }

  function step(d: number): void {
    const list = oneList()
    if (!list.length) return
    const at = Math.min(list.length - 1, Math.max(0, oneAt + d))
    oneRid = list[at].rid
    paintOne()
  }

  function paintOne(): void {
    const list = oneList()
    let i = oneRid ? list.findIndex((r) => r.rid === oneRid) : -1
    if (i < 0) i = Math.min(oneAt, list.length - 1)
    const r = list[i]
    oneAt = Math.max(0, i)
    oneRid = r?.rid ?? null
    if (searchIn.value !== search) searchIn.value = search
    // a button about to switch off hands its focus to its twin
    const lost = document.activeElement
    prevBtn.disabled = !r || i === 0
    nextBtn.disabled = !r || i === list.length - 1
    printBtn.disabled = !r
    if (lost === prevBtn && prevBtn.disabled && !nextBtn.disabled) nextBtn.focus()
    if (lost === nextBtn && nextBtn.disabled && !prevBtn.disabled) prevBtn.focus()
    pos.textContent = r ? t('Response {n} of {m}', { n: i + 1, m: list.length }) : ''
    if (!r) {
      oneCard.replaceChildren(h('p', 'fm-res-dim', search.trim() ? t('No response contains that text.') : t('No responses match this filter.')))
      return
    }
    const doc = store.doc
    const when = Number.isFinite(r.at) ? new Date(r.at).toLocaleString() : t('Unknown time')
    const head = h('h3', 'fm-res-q-h', t('Submitted {when}', { when }))
    if (r.test === true) head.append(' ', h('span', 'fm-res-badge', t('Test')))
    const parts: Node[] = [head]
    // the same claim the table makes: the respondent's clock, which may be wrong
    if (afterClosing(doc, r.at)) parts.push(h('p', 'fm-res-late', t("After closing (by the respondent's clock, which may be wrong)")))
    // the Language column of the table, as a line here
    if (hasLanguageColumn(doc)) {
      const l = languageOf(r)
      parts.push(h('p', 'fm-res-dim fm-res-lang', `${t('Language')}: ${l ? languageName(l, locale()) : t('Not recorded')}`))
    }
    if (doc.quiz?.on) {
      const sc = scoreOf(r)
      if (sc) {
        const line = h('p', 'fm-res-score', t('Score: {got} of {max}', { got: fmt(sc.got), max: fmt(sc.max) }))
        // the table's Score report…, here for the response on screen
        const rep = h('button', 'fm-btn fm-res-report', t('Score report…'))
        rep.type = 'button'
        rep.dataset.k = 'one-report'
        rep.setAttribute('aria-label', t('Score report for the response submitted {when}', { when }))
        rep.addEventListener('click', () => {
          const live = store.doc.responses?.[r.rid]
          const now = live && scoreOf(live)
          if (live && now) openScoreReport(store.doc, live, now, o.saveScoreReport ? () => o.saveScoreReport?.(live) : undefined)
        })
        line.append(' ', rep)
        parts.push(line)
      }
    }
    const dl = h('dl', 'fm-res-answers')
    questions(doc).forEach((q, qi) => {
      const box = h('div', 'fm-res-answer')
      const dt = h('dt', undefined, headingOf(doc, q, t('Question {n}', { n: qi + 1 })))
      dt.dir = 'auto'
      const text = answerText(q, r)
      // a signature drawn from its numbers, a file as a name and a Download
      // button (resultsattach.ts): never opened inline
      const art = text ? attachNode(q, r) : null
      const dd = h('dd', text ? undefined : 'fm-res-dim', art ? undefined : text || t('No answer'))
      if (art) dd.append(art)
      dd.dir = 'auto'
      box.append(dt, dd)
      dl.append(box)
    })
    // a calculation is a column of the table, so it is a line here too
    const vals = varsList(doc).length ? varMemo(doc)(r) : {}
    for (const v of varsList(doc)) {
      const box = h('div', 'fm-res-answer')
      const dt = h('dt', undefined, varHead(v))
      dt.dir = 'auto'
      const n = vals[v.id]
      box.dataset.var = v.id
      box.append(dt, h('dd', 'fm-res-num', typeof n === 'number' ? fmt(n) : ''))
      dl.append(box)
    }
    parts.push(dl)

    const locked = store.readOnly
    const acts = h('div', 'fm-res-acts')
    const test = h('input')
    test.type = 'checkbox'
    test.checked = r.test === true
    test.disabled = locked
    test.dataset.k = 'one-test'
    test.addEventListener('change', () => {
      const on = test.checked
      if (on) keep.add(r.rid)
      store.commit(() => {
        const live = store.doc.responses
        if (!live || !Object.hasOwn(live, r.rid)) return
        if (on) live[r.rid].test = true
        else delete live[r.rid].test
      }, { undoable: false })
    })
    const testWrap = h('label', 'fm-res-check')
    testWrap.append(test, h('span', undefined, t('Test response')))
    const del = h('button', 'fm-btn fm-danger', t('Delete'))
    del.type = 'button'
    del.disabled = locked
    del.dataset.k = 'one-del'
    del.setAttribute('aria-label', t('Delete the response submitted {when}', { when }))
    del.addEventListener('click', () => {
      if (!confirm(t('Delete this response? It cannot be brought back.'))) return
      const near = list[i + 1] ?? list[i - 1]
      oneRid = near?.rid ?? null
      focusNext = near ? 'one-del' : null
      store.commit(() => {
        const live = store.doc.responses
        if (live && Object.hasOwn(live, r.rid)) delete live[r.rid]
      }, { undoable: false })
      focusNext = null
    })
    acts.append(testWrap, del)
    parts.push(acts)
    oneCard.replaceChildren(...parts)
  }

  // Left and Right page through the responses, mirrored right to left, unless
  // a field is taking the keys.
  panel.addEventListener('keydown', (e) => {
    if (tab !== 'individual' || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const target = e.target
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return
    const rtl = getComputedStyle(panel).direction === 'rtl'
    e.preventDefault()
    step((e.key === 'ArrowRight') !== rtl ? 1 : -1)
  })

  // ───────────────────────────────────────────────────────────── painting

  let focusNext: string | null = null

  function paintPanel(): void {
    // a redraw (a ticked Test box, a new response) keeps focus and scroll where they were
    const active = document.activeElement
    const key = focusNext ?? (active instanceof HTMLElement && panel.contains(active) ? active.dataset.k ?? null : null)
    const oldScroll = panel.querySelector<HTMLElement>('.fm-res-scroll')
    const at = oldScroll ? [oldScroll.scrollLeft, oldScroll.scrollTop] : null

    if (tab === 'individual') {
      if (panel.firstChild !== oneBar) panel.replaceChildren(oneBar, oneCard)
      paintOne()
    } else {
      panel.replaceChildren(...(tab === 'summary' ? summaryView() : responsesView()))
    }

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
    // a return address set in Build: say where the codes will arrive
    const to = returnAddress(store.doc.settings)
    empty.append(h('p', 'fm-res-dim', to
      ? t('Respondents can also email their response to {address}. Paste the whole email here, or import it.', { address: to })
      : t('Tip: set “Responses come back to” in Build, and respondents can email their sealed response to you.')))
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
    paintKey()
    exportBtn.disabled = !list.length
    paintNotice(list)
    paintFilter()
    const shown = counted(store.doc, filter).length
    showing.textContent = t('Showing {n} of {m} responses', { n: shown, m: list.length })
    filterBox.hidden = showing.hidden = !list.length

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

  // the owner's half of the trust line: respondents see this fingerprint
  // under the form, so the two can be compared (trust.ts)
  let keyLine = ownerKeyLine(store.doc.collect?.pub)
  let keyPub = store.doc.collect?.pub
  const paintKey = (): void => {
    if (store.doc.collect?.pub === keyPub) return
    keyPub = store.doc.collect?.pub
    const next = ownerKeyLine(keyPub)
    keyLine.replaceWith(next)
    keyLine = next
  }
  frame.append(count, keyLine, bar, pasteBox, live, notice, empty, filterBox, showing, tabsWrap)
  root.replaceChildren(frame)
  paint()
  const off = store.on('doc', paint)

  return () => {
    dead = true
    closePresent?.()
    off()
    document.documentElement.classList.remove('fm-print-one')
    document.removeEventListener('paste', onPaste)
    root.replaceChildren()
  }
}
