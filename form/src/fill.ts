// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Fill mode: the form as the people answering it meet it.
//
// Rules this module holds:
//
//   1. NOTHING IS PARSED AS MARKUP. Every label, option, help text and answer
//      reaches the page through textContent / value / setAttribute.
//   2. A HIDDEN QUESTION IS NOT IN THE DOM, and its answer is not validated or
//      submitted (cleanAnswers runs before both). The answer is kept in memory
//      so that showing the question again brings it back.
//   3. THE CONTROL BEING TYPED IN IS NEVER REBUILT. A change adds or removes
//      question nodes around it; it does not redraw the page.
//   4. VALIDATION WAITS FOR Next OR Submit. Nothing is judged mid-keystroke.
//   5. A DRAFT IS VIEWER STATE: it goes to the host's saveDraft, never into
//      the document, and never from a preview.
//   6. ON A COLLECTOR NOTHING OF ONE PERSON REACHES THE NEXT. The answers are
//      dropped from memory the moment they are sealed, and the confirmation
//      shows no code, no receipt and no file. What the link filled in is
//      taken from the link again for the next person (o.prefill).
//   7. TWO PRESENTATIONS, ONE FORM. All of a page at once, or one question at
//      a time; the owner picks where a form starts (settings.oneAtATime), the
//      respondent can switch either way, and the answers, the validation and
//      the submit are the same in both. Keys are a shortcut, never the only
//      way: Enter goes on, a letter picks an option, and every one of those
//      has a button or a native control beside it. A letter works only while
//      its question has focus. Next and Back put focus in the question they
//      show; opening the form moves no focus, so a screen reader starts at the
//      title and the words under it, not past them.
//   8. THE THEME STYLES THE FILL ROOT ONLY (theme.ts), never the page around.
//   9. A RECALLED ANSWER IS TEXT (recall.ts): it reaches a label through
//      textContent, and is brought up to date as earlier answers change,
//      without touching the control being typed in (rule 3).

import { t } from './i18n.ts'
import {
  ITEM_TYPES, MAX_TEXT_ANSWER, OTHER_ID, otherKey, readAnswer,
  type Answer, type Answers, type Ending, type Item, type MatrixAnswer, type Page,
} from './model.ts'
import { cleanAnswers, endingFor, fillVars, hasOther, ratingMax, scaleRange, score, validate, varsList, varsOf, visibleIds } from './logic.ts'
import { dateRange, isClosed } from './rules.ts'
import { hasRecall, positions, resolveRecall, type RecallWords } from './recall.ts'
import { reviewList } from './quizreport.ts'
import type { FillOpts, ItemScore, NarrowSource, Problem, Submitted, Unmount } from './contract.ts'
import { trustLine } from './trust.ts'
import { printSheet, receiptSheet } from './print.ts'
import { closedScreen, previewClosedNotice, ruleHint, ruleMessage } from './fillrules.ts'
import { acceptText, fileControl, signatureControl, sizeText } from './fillattach.ts'
import { returnMailAction, returnMailDemo } from './returnmailview.ts'
import { autoReturn } from './kiosk.ts'
import { applyTheme } from './theme.ts'
import { bytesToB64, encodeFile, fileMax } from './attach.ts'

const DRAFT_DELAY = 400
/** The text beside "Other" is a few words, not an essay. */
const OTHER_MAX = 500
/** Below this the grid of a matrix becomes one group per row. */
const NARROW = '(max-width: 559.98px)'

let mounts = 0

/** The window's width decides narrowness, unless the host says otherwise. */
function windowNarrow(): NarrowSource {
  const mql = window.matchMedia(NARROW)
  return {
    matches: () => mql.matches,
    watch: (fn) => {
      mql.addEventListener('change', fn)
      return () => mql.removeEventListener('change', fn)
    },
  }
}

/** The presentation a respondent switched to, by form, for as long as the
 *  page is open: a change of language redraws fill mode and must not undo it.
 *  Viewer state: never in the file, never in storage. */
const chosenView = new Map<string, boolean>()

/** A collector's next person starts where the form starts, not where the last
 *  person switched to (rule 6): the host calls this between people. */
export function forgetView(docId: string): void {
  chosenView.delete(docId)
}

/** Fields a letter key types into rather than picks with (rule 7). */
const TEXT_INPUTS = new Set(['text', 'email', 'url', 'tel', 'number', 'date', 'time', 'search', 'password', 'datetime-local', 'month', 'week'])
const typesText = (el: EventTarget | null): boolean =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ||
  (el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type)) ||
  (el instanceof HTMLElement && el.isContentEditable)

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** One rendered question. */
interface QNode {
  el: HTMLElement
  focus(): void
  setError(msg: string | null): void
  /** the id an error-summary link points at */
  anchor: string
  /** let go of anything that outlives the node (a media-query listener) */
  dispose?(): void
  /** one question at a time: what letter keys A, B, C… pick, in order */
  keys?: HTMLInputElement[]
  /** a file question: its answer or its read changed outside the control */
  refresh?(v: Answer | undefined, attached: boolean): void
}

export function mountFill(root: HTMLElement, o: FillOpts): Unmount {
  const doc = o.doc
  const pfx = `fmf${++mounts}`
  const answers: Answers = {}
  /** item id -> the message under its field */
  const problems = new Map<string, string>()
  /** number fields holding text the browser could not read as a number */
  const badNumber = new Set<string>()
  const nodes = new Map<string, QNode>()

  let dead = false
  let busy = false
  let draftTimer: ReturnType<typeof setTimeout> | undefined
  /** the files being read, by question (a redrawn question finds its own), and
   *  the move (Next, Back, Submit) waiting for them, if any: one at a time,
   *  and only the one that is current may let go */
  const reads = new Map<string, { name: string; done: Promise<boolean>; end: (ok: boolean) => void }>()
  let idle: (() => void) | null = null
  let hold: object | null = null
  /** questions whose last pick was refused while another file was being read */
  const refused = new Set<string>()
  let unwatch: (() => void) | undefined
  let vis = new Set<string>()
  let pageId: string | null = null
  /** every rendered text that recalls an answer, and where it sits */
  let recalls: Array<{ el: HTMLElement; tpl: string; at: number | null }> = []
  const pos = positions(doc)
  /** rule 7: the presentation, and (one at a time) the question shown */
  let oneAt = chosenView.get(doc.docId) ?? doc.settings?.oneAtATime === true
  let itemId: string | null = null
  /** which way the last step went, for the transition */
  let entering: 'next' | 'back' | null = null

  // the parts of the form that change as answers change
  let titleEl: HTMLElement | null = null
  let summaryEl: HTMLElement | null = null
  let progressEl: HTMLElement | null = null
  let progressText: HTMLElement | null = null
  let progressFill: HTMLElement | null = null
  let themeNote: HTMLElement | null = null
  let headingEl: HTMLElement | null = null
  let itemsEl: HTMLElement | null = null
  let backBtn: HTMLButtonElement | null = null
  let nextBtn: HTMLButtonElement | null = null
  let submitBtn: HTMLButtonElement | null = null

  const host = h('div', 'fm-fill')
  root.replaceChildren(host)
  /** the column inside the themed root that every screen is drawn into */
  const col = h('div', 'fm-fill-col')
  host.append(col)

  // rule 8: the theme, again whenever the reader's palette changes
  // A host that draws fill in a palette of its own (the device preview's Dark)
  // says so with data-scheme on an ancestor; else the reader's palette decides.
  const schemeHost = root.closest<HTMLElement>('[data-scheme]')
  const paintTheme = (): void => {
    const own = schemeHost?.dataset.scheme
    const r = applyTheme(host, doc.theme, own === 'dark' || own === 'light' ? own : undefined)
    if (!themeNote) return
    // only the owner is told: a respondent gets the readable default, silently
    const words: string[] = []
    if (o.preview && r.refused.includes('background')) words.push(t("This theme's background is not used: the text on it would be hard to read."))
    if (o.preview && r.refused.includes('accent')) words.push(t("This theme's accent colour is not used: it would not stand out from the background."))
    themeNote.textContent = words.join(' ')
    themeNote.hidden = !words.length
  }
  paintTheme()
  const themeWatch = new MutationObserver(paintTheme)
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  if (schemeHost) themeWatch.observe(schemeHost, { attributes: true, attributeFilter: ['data-scheme'] })

  // ───────────────────────────────────────────────────────────── answers

  const known = (item: Item): boolean => (ITEM_TYPES as readonly string[]).includes(item.type)
  const isQuestion = (item: Item): boolean => known(item) && item.type !== 'note'

  function restoreDraft(): void {
    if (o.preview) return
    let draft: Answers | null = null
    try { draft = o.loadDraft() } catch { draft = null }
    if (!draft || typeof draft !== 'object') return
    // a draft came out of storage: it is read like a stranger's answers
    for (const page of doc.pages) for (const item of page.items) {
      if (!isQuestion(item)) continue
      if (Object.hasOwn(draft, item.id)) {
        const v = readAnswer(draft[item.id])
        if (v !== undefined) answers[item.id] = v
      }
      const k = otherKey(item.id)
      if (hasOther(item) && Object.hasOwn(draft, k)) {
        const text: unknown = draft[k]
        if (typeof text === 'string' && text.length <= MAX_TEXT_ANSWER) answers[k] = text
      }
    }
  }

  /** What the link fills in (rule 6). A draft wins over it, except for a
   *  hidden field, which nothing but the link can set. */
  function applyPrefill(): void {
    let given: Answers = {}
    try { given = o.prefill?.() ?? {} } catch { given = {} }
    for (const page of doc.pages) for (const item of page.items) {
      if (!Object.hasOwn(given, item.id)) continue
      const v = readAnswer(given[item.id])
      if (v === undefined) continue
      if (item.type === 'hidden' || !Object.hasOwn(answers, item.id)) answers[item.id] = v
    }
  }

  // ───────────────────────────────────────────────────────────── recall

  const words = (): RecallWords => ({ yes: t('Yes'), no: t('No'), other: t('Other') })

  /** `tpl` as the respondent reads it at item position `at` (null: after
   *  every question). Only answers to shown questions are recalled. */
  function recall(tpl: string, at: number | null, clean?: Answers): string {
    if (!hasRecall(tpl)) return tpl
    return resolveRecall(doc, tpl, clean ?? cleanAnswers(doc, answers), at, words(), pos)
  }

  /** Put `tpl` into `el` as text, and keep it current (rule 9). */
  function recallInto(el: HTMLElement, tpl: string, at: number | null): void {
    el.textContent = recall(tpl, at)
    if (hasRecall(tpl)) recalls.push({ el, tpl, at })
  }

  function updateRecalls(): void {
    recalls = recalls.filter((r) => r.el.isConnected)
    if (!recalls.length) return
    const clean = cleanAnswers(doc, answers)
    for (const r of recalls) {
      const text = recall(r.tpl, r.at, clean)
      if (r.el.textContent !== text) r.el.textContent = text
    }
  }


  function scheduleDraft(): void {
    if (o.preview) return
    clearTimeout(draftTimer)
    draftTimer = setTimeout(() => {
      draftTimer = undefined
      try { o.saveDraft({ ...answers }) } catch { /* a draft that cannot be kept is not an error to show */ }
    }, DRAFT_DELAY)
  }

  function setAnswer(id: string, v: Answer | undefined): void {
    const none = v === undefined || v === '' || (typeof v === 'object' && !(Array.isArray(v) ? v : Object.keys(v)).length)
    if (none) delete answers[id]
    else answers[id] = v
    refresh()
    scheduleDraft()
  }

  // ───────────────────────────────────────────────────────────── pages

  /** The pages there is something to show on, in order: the respondent's
   *  path (logic.ts pathOf), so Next follows a jump, Back walks the path
   *  back and the progress counts only the pages this respondent sees. */
  function shownPages(): Page[] {
    return doc.pages.filter((p) => vis.has(p.id) && p.items.some((i) => vis.has(i.id) && i.type !== 'hidden'))
  }

  /** One at a time: the questions (and notes) there are to show, in order. */
  function steps(): Item[] {
    return shownPages().flatMap((p) => p.items.filter((i) => vis.has(i.id) && i.type !== 'hidden'))
  }

  const pageOf = (id: string | null): Page | undefined => doc.pages.find((p) => p.items.some((i) => i.id === id))

  function refresh(): void {
    vis = visibleIds(doc, answers)
    if (oneAt) {
      const list = steps()
      if (!list.some((i) => i.id === itemId)) {
        // the question being shown stopped applying: land on the nearest one that does
        const all = doc.pages.flatMap((p) => p.items)
        const at = all.findIndex((i) => i.id === itemId)
        const before = list.filter((i) => all.indexOf(i) < at).length
        itemId = list.length ? list[Math.min(before, list.length - 1)].id : null
        pageId = pageOf(itemId)?.id ?? null
        renderPage()
      } else syncPage()
      updateNav()
      return
    }
    const pages = shownPages()
    if (!pages.some((p) => p.id === pageId)) {
      // the page being shown stopped applying: land on the nearest one that does
      const at = doc.pages.findIndex((p) => p.id === pageId)
      const before = pages.filter((p) => doc.pages.indexOf(p) < at).length
      pageId = pages.length ? pages[Math.min(before, pages.length - 1)].id : null
      renderPage()
    } else {
      syncPage()
    }
    updateNav()
    updateRecalls()
  }

  /** Forget every rendered question. */
  function dropNodes(): void {
    for (const n of nodes.values()) n.dispose?.()
    nodes.clear()
  }

  function renderPage(): void {
    dropNodes()
    badNumber.clear()
    itemsEl?.replaceChildren()
    syncPage()
  }

  /** Bring the rendered questions in line with what is visible, touching only
   *  the nodes that appear or disappear (rule 3). */
  function syncPage(): void {
    if (!itemsEl) return
    const page = doc.pages.find((p) => p.id === pageId)
    const want: QNode[] = []
    for (const item of page?.items ?? []) {
      let n = nodes.get(item.id)
      // a hidden field has nothing to show: its value came with the link
      if (vis.has(item.id) && item.type !== 'hidden' && (!oneAt || item.id === itemId)) {
        if (!n) {
          n = buildItem(item)
          nodes.set(item.id, n)
          n.setError(problems.get(item.id) ?? null)
        }
        want.push(n)
      } else if (n) {
        n.el.remove()
        n.dispose?.()
        nodes.delete(item.id)
        badNumber.delete(item.id)
      }
    }
    let next: Node | null = null
    for (let i = want.length - 1; i >= 0; i--) {
      const el = want[i].el
      if (el.parentNode !== itemsEl || el.nextSibling !== next) itemsEl.insertBefore(el, next)
      next = el
    }
    if (entering) {
      // the transition: restarted on purpose, and nothing under reduced motion (views.css)
      const dir = entering
      entering = null
      delete itemsEl.dataset.enter
      void itemsEl.offsetWidth
      itemsEl.dataset.enter = dir
    }
  }

  function setProgress(text: string, part: number): void {
    if (!progressEl || !progressText || !progressFill) return
    const show = !!text && doc.settings?.progress !== false
    progressEl.hidden = !show
    progressText.textContent = show ? text : ''
    progressFill.style.inlineSize = `${Math.round(Math.max(0, Math.min(1, part)) * 1000) / 10}%`
  }

  function updateNav(): void {
    const pages = shownPages()
    const idx = pages.findIndex((p) => p.id === pageId)
    if (oneAt) {
      const list = steps()
      const at = list.findIndex((i) => i.id === itemId)
      const end = at < 0 || at >= list.length - 1
      if (backBtn) backBtn.hidden = at <= 0
      if (nextBtn) nextBtn.hidden = end
      if (submitBtn) submitBtn.hidden = !end
      setProgress(list.length > 1 ? t('Question {n} of {total}', { n: at + 1, total: list.length }) : '', (at + 1) / Math.max(1, list.length))
    } else {
      const last = idx < 0 || idx >= pages.length - 1
      if (backBtn) backBtn.hidden = idx <= 0
      if (nextBtn) nextBtn.hidden = last
      if (submitBtn) submitBtn.hidden = !last
      setProgress(pages.length > 1 ? t('Page {n} of {total}', { n: idx + 1, total: pages.length }) : '', (idx + 1) / Math.max(1, pages.length))
    }
    if (headingEl) {
      const page = pages[idx]
      const title = typeof page?.title === 'string' ? page.title.trim() : ''
      const text = title || (pages.length > 1 ? t('Page {n}', { n: idx + 1 }) : '')
      if (headingEl.textContent !== text) headingEl.textContent = text
      headingEl.hidden = !text
    }
  }

  function goTo(id: string): void {
    pageId = id
    renderPage()
    updateNav()
  }

  /** That read is over: in, given up, or (ok false) not readable. */
  function endRead(id: string, ok: boolean): void {
    const r = reads.get(id)
    if (!r) return
    reads.delete(id)
    r.end(ok)
    if (!reads.size) { idle?.(); idle = null }
  }

  /** Nobody wants any of them, nor the move that waited (cleared, taken down). */
  function dropReads(): void {
    hold = null
    refused.clear()
    for (const id of [...reads.keys()]) endRead(id, true)
  }

  /** Read a picked file into its question's answer, whichever control draws the
   *  question by then. A later pick, Remove or Clear takes its place. */
  function readPick(item: Item, file: File): void {
    endRead(item.id, true)
    refused.delete(item.id)
    let end: (ok: boolean) => void = () => {}
    const mine = { name: file.name, done: new Promise<boolean>((r) => { end = r }), end: (ok: boolean) => end(ok) }
    reads.set(item.id, mine)
    if (!idle) o.reading?.(new Promise<void>((r) => { idle = r }))
    const mineStill = (): boolean => reads.get(item.id) === mine
    void file.arrayBuffer().then((buf) => encodeFile({ name: file.name, type: file.type, size: buf.byteLength, data: bytesToB64(new Uint8Array(buf)) })).then((v) => {
      if (!mineStill()) return
      endRead(item.id, true)
      setAnswer(item.id, v)
      const node = nodes.get(item.id)
      node?.refresh?.(v, true)
      if (!refused.delete(item.id)) node?.setError(null)
    }, () => {
      if (!mineStill()) return
      // one nobody is asked for any more stops nothing
      const asked = vis.has(item.id)
      endRead(item.id, !asked)
      const node = nodes.get(item.id)
      node?.refresh?.(answers[item.id], false)
      if (asked) node?.setError(message({ item: item.id, code: 'badFile' }, item))
    })
  }

  /** Run `then` once every file being read is in, or not at all when one could
   *  not be read (its question says so) or the form was cleared meanwhile. */
  function afterReads(then: () => void): void {
    if (hold) return
    const mine = hold = {}
    const settle = async (): Promise<void> => {
      let ok = true
      // looked at again after each wait: another file may have been picked meanwhile
      while (ok && reads.size && hold === mine) ok = (await Promise.all([...reads.values()].map((r) => r.done))).every(Boolean)
      if (dead || hold !== mine) return
      hold = null
      if (ok) then()
    }
    void settle()
  }

  function goToItem(id: string, dir: 'next' | 'back' | null): void {
    itemId = id
    pageId = pageOf(id)?.id ?? null
    entering = dir
    renderPage()
    updateNav()
  }

  function step(by: 1 | -1): void {
    if (reads.size) { afterReads(() => step(by)); return }
    if (oneAt) {
      const list = steps()
      const to = list[list.findIndex((i) => i.id === itemId) + by]
      if (!to) return
      if (by === 1 && !check('item')) return
      if (summaryEl) summaryEl.hidden = true
      goToItem(to.id, by === 1 ? 'next' : 'back')
      // focus goes to the question itself: its label is what is read out, and
      // it is where the next key press belongs
      nodes.get(to.id)?.focus()
      itemsEl?.scrollIntoView({ block: 'nearest' })
      return
    }
    const pages = shownPages()
    const idx = pages.findIndex((p) => p.id === pageId)
    const to = pages[idx + by]
    if (!to) return
    if (by === 1 && !check('page')) return
    if (summaryEl) summaryEl.hidden = true
    goTo(to.id)
    // focus goes to the new page's heading so a screen reader starts there
    headingEl?.focus()
    headingEl?.scrollIntoView({ block: 'start' })
  }

  // ───────────────────────────────────────────────────────────── validation

  function message(p: Problem, item: Item | undefined): string {
    switch (p.code) {
      case 'required':
        if (item?.type === 'multi') return t('Choose at least one option.')
        if (item?.type === 'matrix') return t('Answer every row.')
        if (item?.type === 'ranking') return t('Put these in order, or tick "Keep this order".')
        if (item?.type === 'consent') return t('Tick the box to continue.')
        if (item?.type === 'signature') return t('Sign in the box, or type your name.')
        if (item?.type === 'file') return t('Choose a file to upload.')
        if (item?.type === 'choice' || item?.type === 'dropdown' || item?.type === 'scale' ||
            item?.type === 'yesno' || item?.type === 'rating') return t('Choose an option.')
        return t('This question needs an answer.')
      case 'tooLong':
        return typeof item?.maxLength === 'number'
          ? t('This answer is too long. Use {n} characters or fewer.', { n: item.maxLength })
          : t('This answer is too long.')
      case 'notNumber': return t('Enter a number, using digits only.')
      case 'tooSmall':
        return typeof item?.min === 'number' ? t('Enter {n} or more.', { n: item.min }) : t('This number is too small.')
      case 'tooLarge':
        return typeof item?.max === 'number' ? t('Enter {n} or less.', { n: item.max }) : t('This number is too large.')
      case 'badDate': return t('Enter a real date.')
      case 'badOption': return t('Choose one of the listed options.')
      case 'badTime': return t('Enter a time, like 14:30.')
      case 'badEmail': return t('Enter an email address, like name@example.com.')
      case 'badUrl': return t('Enter a web address that starts with http:// or https://.')
      case 'badPhone': return t('Enter a phone number: digits, spaces and + - ( ) only, with at least 6 digits.')
      case 'otherEmpty': return t('Say what your other answer is.')
      case 'badSignature': return t('Sign again: draw in the box, or type your name.')
      case 'badFile': return t('This file could not be read. Choose it again.')
      case 'fileType': return item ? t('This type of file is not accepted. Choose one of: {types}.', { types: acceptText(item) }) : t('This type of file is not accepted.')
      case 'fileTooLarge': return t('This file is too large. Choose a file of {size} or less.', { size: sizeText(item ? fileMax(item) : 0) })
      case 'filesTooLarge': return t('Your files together are too large to send. Remove one, or choose smaller files.')
      default: return (item && ruleMessage(p.code, item)) || t('Check this answer.')
    }
  }

  /** Validate the current page or everything visible; show what is wrong.
   *  True when there is nothing to fix. */
  function check(scope: 'item' | 'page' | 'all'): boolean {
    vis = visibleIds(doc, answers)
    const found = new Map<string, Problem>()
    for (const p of validate(doc, cleanAnswers(doc, answers))) if (!found.has(p.item)) found.set(p.item, p)
    // A number field with unreadable text has an empty value, so the pure
    // validator cannot see it; the browser can.
    for (const id of badNumber) if (vis.has(id)) found.set(id, { item: id, code: 'notNumber' })

    const list: { item: Item; text: string }[] = []
    for (const page of doc.pages) {
      if (scope === 'page' && page.id !== pageId) continue
      for (const item of page.items) {
        if (scope === 'item' && item.id !== itemId) continue
        const p = found.get(item.id)
        if (p) list.push({ item, text: message(p, item) })
      }
    }
    problems.clear()
    for (const p of list) problems.set(p.item.id, p.text)
    for (const [id, n] of nodes) n.setError(problems.get(id) ?? null)
    showSummary(list)
    return !list.length
  }

  function showSummary(list: { item: Item; text: string }[]): void {
    if (!summaryEl) return
    summaryEl.replaceChildren()
    summaryEl.hidden = !list.length
    if (!list.length) return
    summaryEl.append(h('h2', 'fm-fill-summary-h', list.length === 1
      ? t('One answer needs attention')
      : t('{n} answers need attention', { n: list.length })))
    const ul = h('ul')
    for (const p of list) {
      const a = h('a', undefined, `${labelOf(p.item)}: ${p.text}`)
      a.dir = 'auto'
      a.href = `#${pfx}-${p.item.id}`
      a.addEventListener('click', (e) => { e.preventDefault(); focusItem(p.item.id) })
      const li = h('li')
      li.append(a)
      ul.append(li)
    }
    summaryEl.append(ul)
    summaryEl.focus()
    summaryEl.scrollIntoView({ block: 'start' })
  }

  function focusItem(id: string): void {
    const page = doc.pages.find((p) => p.items.some((i) => i.id === id))
    if (!page) return
    if (oneAt) { if (id !== itemId) goToItem(id, null) } else if (page.id !== pageId) goTo(page.id)
    nodes.get(id)?.focus()
  }

  function showFailure(): void {
    if (!summaryEl) return
    summaryEl.replaceChildren(
      h('h2', 'fm-fill-summary-h', t('Your answers could not be sealed')),
      h('p', undefined, t('Nothing was saved or sent. Try again.')),
    )
    summaryEl.hidden = false
    summaryEl.focus()
  }

  // ───────────────────────────────────────────────────────────── questions

  const labelOf = (item: Item): string => recall(item.label, pos.get(item.id) ?? null).trim() || t('Untitled question')

  function buildItem(item: Item): QNode {
    const base = `${pfx}-${item.id}`
    const wrap = h('div', 'fm-fill-q')
    wrap.dataset.item = item.id

    // A text block, or a type this build does not know: its words, no control.
    if (!isQuestion(item)) {
      wrap.classList.add('fm-fill-note')
      const p = h('p', 'fm-fill-note-text')
      recallInto(p, item.label, pos.get(item.id) ?? null)
      p.dir = 'auto'
      p.id = base
      p.tabIndex = -1
      wrap.append(p)
      if (known(item) && item.help) {
        const help = h('p', 'fm-fill-help')
        recallInto(help, item.help, pos.get(item.id) ?? null)
        help.dir = 'auto'
        wrap.append(help)
      }
      return { el: wrap, anchor: base, focus: () => p.focus(), setError: () => {} }
    }

    const required = item.required === true
    const describedBy: string[] = []
    const heads: HTMLElement[] = []

    const caption = (into: HTMLElement): void => {
      const text = h('span')
      if (item.label.trim()) recallInto(text, item.label, pos.get(item.id) ?? null)
      else text.textContent = labelOf(item)
      text.dir = 'auto'
      into.append(text)
      // words, not an asterisk: "required" has to survive a screen reader and a translation
      if (required) into.append(' ', h('span', 'fm-fill-req', t('(required)')))
    }
    if (item.help) {
      const help = h('p', 'fm-fill-help')
      recallInto(help, item.help, pos.get(item.id) ?? null)
      help.dir = 'auto'
      help.id = `${base}-help`
      describedBy.push(help.id)
      heads.push(help)
    }
    const rule = ruleHint(item)
    if (rule) {
      const hint = h('p', 'fm-fill-help', rule)
      hint.id = `${base}-hint`
      describedBy.push(hint.id)
      heads.push(hint)
    }
    const err = h('p', 'fm-fill-err')
    err.id = `${base}-err`
    err.hidden = true
    heads.push(err)

    /** what carries aria-describedby, and what carries aria-invalid */
    let described: HTMLElement = wrap
    let invalid: HTMLElement[] = []
    let focusEl = (): void => {}
    let refreshEl: QNode['refresh']
    const optLabels = new WeakMap<HTMLInputElement, HTMLElement>()
    const cur = answers[item.id]

    const single = (control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): void => {
      const label = h('label', 'fm-fill-label')
      label.htmlFor = base
      caption(label)
      control.id = base
      control.classList.add('fm-input')
      if (required) control.setAttribute('aria-required', 'true')
      wrap.append(label, ...heads, control)
      described = control
      invalid = [control]
      focusEl = () => control.focus()
    }

    const group = (role: 'radiogroup' | 'group'): HTMLFieldSetElement => {
      const fs = h('fieldset', 'fm-fill-group')
      fs.id = base
      fs.tabIndex = -1
      // radiogroup is the role that may carry aria-required and aria-invalid
      if (role === 'radiogroup') {
        fs.setAttribute('role', 'radiogroup')
        if (required) fs.setAttribute('aria-required', 'true')
      }
      const legend = h('legend', 'fm-fill-label')
      caption(legend)
      // an explicit role can cost a fieldset its legend-given name; name it outright
      legend.id = `${base}-legend`
      fs.setAttribute('aria-labelledby', legend.id)
      fs.append(legend, ...heads)
      wrap.append(fs)
      described = fs
      return fs
    }

    const pick = (type: 'radio' | 'checkbox', i: number, text: string, checked: boolean): HTMLInputElement => {
      const input = h('input')
      input.type = type
      input.name = base
      input.id = `${base}-${i}`
      input.checked = checked
      const label = h('label', 'fm-fill-opt')
      const span = h('span', undefined, text)
      span.dir = 'auto'
      label.append(input, span)
      label.htmlFor = input.id
      optLabels.set(input, label)
      return input
    }
    const labelFor = (input: HTMLInputElement): HTMLElement => optLabels.get(input) as HTMLElement

    /** One at a time (rule 7): A, B, C… beside the options, and on them as
     *  their shortcut. The letter is a shortcut only; the option is still a
     *  native control with its own label. The badge shows while the letter
     *  works, which is while the question has focus (views.css). A dropdown
     *  has none: on a list, letters are the browser's own way to find a row. */
    let keys: QNode['keys']
    const keyed = (inputs: HTMLInputElement[]): void => {
      if (!oneAt) return
      inputs.slice(0, 26).forEach((input, n) => {
        const letter = String.fromCharCode(65 + n)
        input.setAttribute('aria-keyshortcuts', letter)
        const badge = h('span', 'fm-fill-key', letter)
        badge.setAttribute('aria-hidden', 'true')
        input.after(badge)
      })
      keys = inputs.slice(0, 26)
    }

    const clearButton = (inputs: HTMLInputElement[]): HTMLButtonElement => {
      // a radio cannot be unchosen with the keyboard or the mouse; an optional
      // question has to offer a way back to "no answer"
      const b = h('button', 'fm-btn fm-fill-clear', t('Clear answer'))
      b.type = 'button'
      b.setAttribute('aria-label', t('Clear answer: {label}', { label: labelOf(item) }))
      b.addEventListener('click', () => {
        for (const i of inputs) i.checked = false
        setAnswer(item.id, undefined)
      })
      return b
    }

    /** The "Other" row of a choice or multi: one more pick, and the text
     *  field that says what the other thing is. The text is kept under its
     *  own key, and cleanAnswers drops it whenever "Other" is not chosen. */
    const otherRow = (type: 'radio' | 'checkbox', i: number, checked: boolean, choose: () => void): { input: HTMLInputElement; row: HTMLElement } => {
      const input = pick(type, i, t('Other'), checked)
      const k = otherKey(item.id)
      const text = h('input', 'fm-input fm-fill-other-text')
      text.type = 'text'
      text.dir = 'auto'
      text.maxLength = OTHER_MAX
      text.autocomplete = 'off'
      text.setAttribute('aria-label', t('Other: {label}', { label: labelOf(item) }))
      const had = answers[k]
      text.value = typeof had === 'string' ? had : ''
      text.addEventListener('input', () => {
        // typing an "other" answer is choosing it
        if (text.value && !input.checked) { input.checked = true; choose() }
        setAnswer(k, text.value)
      })
      const row = h('div', 'fm-fill-other')
      row.append(labelFor(input), text)
      return { input, row }
    }

    /** A one-line field of a type the browser has a keyboard for. */
    const typed = (type: string, mode: string | null, value: unknown): HTMLInputElement => {
      const input = h('input')
      input.type = type
      if (mode) input.inputMode = mode
      // an answer to a stranger's form is not something to offer from, or save to, autofill
      input.autocomplete = 'off'
      input.spellcheck = false
      input.setAttribute('autocapitalize', 'none')
      input.value = typeof value === 'string' ? value : ''
      const read = (): void => setAnswer(item.id, input.value)
      input.addEventListener('input', read)
      input.addEventListener('change', read)
      single(input)
      return input
    }

    let dispose: (() => void) | undefined

    switch (item.type) {
      case 'paragraph': {
        const ta = h('textarea')
        ta.rows = 4
        ta.dir = 'auto'
        ta.value = typeof cur === 'string' ? cur : ''
        ta.addEventListener('input', () => setAnswer(item.id, ta.value))
        single(ta)
        break
      }
      case 'dropdown': {
        const sel = h('select')
        const none = h('option', undefined, t('Choose…'))
        none.value = ''
        sel.append(none)
        const opts = item.options ?? []
        opts.forEach((opt, i) => {
          const e = h('option', undefined, opt.label)
          // the option's index, not its id, is the DOM value: ids stay out of markup
          e.value = String(i)
          if (cur === opt.id) e.selected = true
          sel.append(e)
        })
        sel.addEventListener('change', () => setAnswer(item.id, sel.value === '' ? undefined : opts[Number(sel.value)]?.id))
        single(sel)
        break
      }
      case 'number': {
        const input = h('input')
        input.type = 'number'
        input.inputMode = 'decimal'
        input.step = 'any'
        if (typeof item.min === 'number') input.min = String(item.min)
        if (typeof item.max === 'number') input.max = String(item.max)
        if (item.integer === true) { input.step = '1'; input.inputMode = 'numeric' }
        input.value = typeof cur === 'number' ? String(cur) : ''
        input.addEventListener('input', () => {
          if (input.validity.badInput) badNumber.add(item.id)
          else badNumber.delete(item.id)
          const n = input.value === '' ? NaN : Number(input.value)
          setAnswer(item.id, Number.isFinite(n) ? n : undefined)
        })
        single(input)
        break
      }
      case 'date': {
        const input = h('input')
        input.type = 'date'
        const range = dateRange(item)
        if (range.min) input.min = range.min
        if (range.max) input.max = range.max
        input.value = typeof cur === 'string' ? cur : ''
        // `change` as well: some date pickers commit without an input event
        const read = (): void => setAnswer(item.id, input.value)
        input.addEventListener('input', read)
        input.addEventListener('change', read)
        single(input)
        break
      }
      case 'choice': {
        const fs = group('radiogroup')
        const opts = item.options ?? []
        const inputs = opts.map((opt, i) => {
          const input = pick('radio', i, opt.label, cur === opt.id)
          input.addEventListener('change', () => { if (input.checked) setAnswer(item.id, opt.id) })
          return input
        })
        const list = h('div', 'fm-fill-opts')
        list.append(...inputs.map(labelFor))
        if (hasOther(item)) {
          const choose = (): void => setAnswer(item.id, OTHER_ID)
          const other = otherRow('radio', inputs.length, cur === OTHER_ID, choose)
          other.input.addEventListener('change', () => { if (other.input.checked) choose() })
          inputs.push(other.input)
          list.append(other.row)
        }
        fs.append(list)
        if (!required && inputs.length) fs.append(clearButton(inputs))
        keyed(inputs)
        invalid = [fs]
        focusEl = () => (inputs.find((i) => i.checked) ?? inputs[0] ?? fs).focus()
        break
      }
      case 'multi': {
        const fs = group('group')
        const opts = item.options ?? []
        const chosen = Array.isArray(cur) ? cur : []
        const inputs = opts.map((opt, i) => pick('checkbox', i, opt.label, chosen.includes(opt.id)))
        let otherInput: HTMLInputElement | null = null
        const read = (): void => {
          const ids = opts.filter((_, i) => inputs[i].checked).map((x) => x.id)
          if (otherInput?.checked) ids.push(OTHER_ID)
          setAnswer(item.id, ids)
        }
        for (const input of inputs) input.addEventListener('change', read)
        const list = h('div', 'fm-fill-opts')
        list.append(...inputs.map(labelFor))
        if (hasOther(item)) {
          const other = otherRow('checkbox', inputs.length, chosen.includes(OTHER_ID), read)
          otherInput = other.input
          otherInput.addEventListener('change', read)
          inputs.push(otherInput)
          list.append(other.row)
        }
        fs.append(list)
        keyed(inputs)
        invalid = inputs
        focusEl = () => (inputs[0] ?? fs).focus()
        break
      }
      case 'scale':
      case 'rating': {
        const fs = group('radiogroup')
        // the same ends the validator and the results use
        const { min, max } = item.type === 'rating' ? { min: 1, max: ratingMax(item) } : scaleRange(item)
        const row = h('div', 'fm-fill-scale')
        // a rating is a row of numbered boxes: the number is the label, never a star or a colour
        if (item.type === 'rating') row.classList.add('fm-fill-rate')
        const inputs: HTMLInputElement[] = []
        const steps = h('div', 'fm-fill-steps')
        for (let v = min; v <= max; v++) {
          const input = pick('radio', v - min, String(v), cur === v)
          input.addEventListener('change', () => { if (input.checked) setAnswer(item.id, v) })
          inputs.push(input)
          const label = labelFor(input)
          label.classList.add('fm-fill-step')
          steps.append(label)
        }
        // the end labels are read out with the group, and sit beside the row
        const ends: HTMLElement[] = []
        for (const [text, cls] of [[item.minLabel, 'fm-fill-end-min'], [item.maxLabel, 'fm-fill-end-max']] as const) {
          const e = h('span', `fm-fill-end ${cls}`, typeof text === 'string' ? text : '')
          e.dir = 'auto'
          ends.push(e)
        }
        if (ends[0].textContent || ends[1].textContent) {
          const hint = h('span', 'fm-fill-sr', t('{min} means {minLabel}, {max} means {maxLabel}.', {
            min, max, minLabel: ends[0].textContent || String(min), maxLabel: ends[1].textContent || String(max),
          }))
          hint.id = `${base}-ends`
          describedBy.push(hint.id)
          fs.append(hint)
          for (const e of ends) e.setAttribute('aria-hidden', 'true')
        }
        row.append(ends[0], steps, ends[1])
        fs.append(row)
        if (!required) fs.append(clearButton(inputs))
        invalid = [fs]
        focusEl = () => (inputs.find((i) => i.checked) ?? inputs[0] ?? fs).focus()
        break
      }
      case 'yesno': {
        const fs = group('radiogroup')
        const inputs = (['yes', 'no'] as const).map((v, i) => {
          const input = pick('radio', i, v === 'yes' ? t('Yes') : t('No'), cur === v)
          input.addEventListener('change', () => { if (input.checked) setAnswer(item.id, v) })
          return input
        })
        const list = h('div', 'fm-fill-opts')
        list.append(...inputs.map(labelFor))
        fs.append(list)
        if (!required) fs.append(clearButton(inputs))
        keyed(inputs)
        invalid = [fs]
        focusEl = () => (inputs.find((i) => i.checked) ?? inputs[0]).focus()
        break
      }
      case 'consent': {
        // one box whose label is the statement itself
        const input = h('input')
        input.type = 'checkbox'
        input.id = base
        input.checked = cur === 'yes'
        if (required) input.setAttribute('aria-required', 'true')
        input.addEventListener('change', () => setAnswer(item.id, input.checked ? 'yes' : undefined))
        const label = h('label', 'fm-fill-opt fm-fill-consent')
        label.htmlFor = base
        const words = h('span', 'fm-fill-consent-text')
        caption(words)
        label.append(input, words)
        wrap.append(label, ...heads)
        described = input
        invalid = [input]
        focusEl = () => input.focus()
        break
      }
      case 'time': {
        const input = typed('time', null, cur)
        input.removeAttribute('autocapitalize')
        break
      }
      case 'email': typed('email', 'email', cur); break
      case 'url': typed('url', 'url', cur); break
      case 'phone': typed('tel', 'tel', cur); break
      case 'ranking': {
        const fs = group('group')
        const opts = item.options ?? []
        const total = opts.length
        const nameOfId = (id: string): string => opts.find((x) => x.id === id)?.label.trim() || t('Untitled option')
        const ids = new Set(opts.map((x) => x.id))
        const ranked = Array.isArray(cur) && cur.length === ids.size && new Set(cur).size === ids.size && cur.every((x) => ids.has(x))
        // The item's own order is only where the list starts. It is not an
        // answer until the respondent moves something or says it stands.
        const order: string[] = ranked ? [...(cur as string[])] : opts.map((x) => x.id)

        const hint = h('p', 'fm-fill-help', t('Put these in order with the Move up and Move down buttons. Number 1 comes first.'))
        hint.id = `${base}-rank`
        describedBy.push(hint.id)
        const live = h('p', 'fm-fill-sr')
        live.setAttribute('aria-live', 'polite')
        const keep = pick('checkbox', total, t('Keep this order'), ranked)
        keep.addEventListener('change', () => setAnswer(item.id, keep.checked ? [...order] : undefined))

        const list = h('ol', 'fm-fill-rank')
        // list-style: none costs a list its role in some screen readers
        list.setAttribute('role', 'list')
        const names: HTMLElement[] = []
        const ups: HTMLButtonElement[] = []
        const downs: HTMLButtonElement[] = []
        const paint = (): void => {
          order.forEach((id, i) => {
            const label = nameOfId(id)
            names[i].textContent = label
            ups[i].setAttribute('aria-label', t('Move {label} up. It is number {n} of {total}.', { label, n: i + 1, total }))
            downs[i].setAttribute('aria-label', t('Move {label} down. It is number {n} of {total}.', { label, n: i + 1, total }))
          })
        }
        const move = (i: number, by: 1 | -1): void => {
          const j = i + by
          if (j < 0 || j >= total) return
          const id = order[i]
          order[i] = order[j]
          order[j] = id
          // The rows stay where they are and trade their words, so nothing
          // holding focus is taken out of the page; focus then follows the
          // option that moved.
          paint()
          keep.checked = true
          setAnswer(item.id, [...order])
          live.textContent = t('{label} is now number {n} of {total}.', { label: nameOfId(id), n: j + 1, total })
          const same = by < 0 ? ups[j] : downs[j]
          const turn = by < 0 ? downs[j] : ups[j]
          ;(same.disabled ? turn : same).focus()
        }
        opts.forEach((_, i) => {
          const li = h('li', 'fm-fill-rank-row')
          const name = h('span', 'fm-fill-rank-name')
          name.dir = 'auto'
          const up = h('button', 'fm-btn fm-fill-rank-btn', t('Move up'))
          const down = h('button', 'fm-btn fm-fill-rank-btn', t('Move down'))
          up.type = 'button'
          down.type = 'button'
          up.disabled = i === 0
          down.disabled = i === total - 1
          up.addEventListener('click', () => move(i, -1))
          down.addEventListener('click', () => move(i, 1))
          names.push(name)
          ups.push(up)
          downs.push(down)
          li.append(h('span', 'fm-fill-rank-n', `${i + 1}.`), name, up, down)
          list.append(li)
        })
        paint()
        fs.append(hint, list)
        if (total) fs.append(labelFor(keep))
        fs.append(live)
        invalid = [keep]
        focusEl = () => (downs.find((b) => !b.disabled) ?? (total ? keep : fs)).focus()
        break
      }
      case 'matrix': {
        const fs = group('group')
        const rows = item.rows ?? []
        const cols = item.options ?? []
        const multiple = item.multiple === true
        const rowName = (i: number): string => rows[i].label.trim() || t('Row {n}', { n: i + 1 })
        const colName = (i: number): string => cols[i].label.trim() || t('Column {n}', { n: i + 1 })
        const state = (): MatrixAnswer => {
          const a = answers[item.id]
          return a && typeof a === 'object' && !Array.isArray(a) ? a : {}
        }
        const at = (rowId: string): string | string[] | undefined => {
          const a = state()
          return Object.hasOwn(a, rowId) ? a[rowId] : undefined
        }
        let inputs: HTMLInputElement[] = []
        const cell = (ri: number, ci: number): HTMLInputElement => {
          const row = rows[ri], col = cols[ci]
          const input = h('input')
          input.type = multiple ? 'checkbox' : 'radio'
          // one name per row: a row of radios is one group, with its own arrow keys
          input.name = `${base}-r${ri}`
          input.id = `${base}-r${ri}-c${ci}`
          const had = at(row.id)
          input.checked = Array.isArray(had) ? had.includes(col.id) : had === col.id
          input.addEventListener('change', () => {
            const next: MatrixAnswer = { ...state() }
            if (!multiple) {
              if (input.checked) next[row.id] = col.id
            } else {
              const was = at(row.id)
              const set = new Set(Array.isArray(was) ? was : [])
              if (input.checked) set.add(col.id)
              else set.delete(col.id)
              // kept in column order, so the answer reads the same however it was ticked
              const list = cols.filter((c) => set.has(c.id)).map((c) => c.id)
              if (list.length) next[row.id] = list
              else delete next[row.id]
            }
            setAnswer(item.id, next)
          })
          inputs.push(input)
          return input
        }
        const holder = h('div', 'fm-fill-matrix')
        const draw = (narrow: boolean): void => {
          inputs = []
          if (narrow) {
            // a grid does not fit a phone: the same questions, one group per row
            holder.replaceChildren(...rows.map((_, ri) => {
              const sub = h('fieldset', 'fm-fill-group fm-fill-matrix-row')
              if (!multiple) sub.setAttribute('role', 'radiogroup')
              const legend = h('legend', 'fm-fill-matrix-legend', rowName(ri))
              legend.dir = 'auto'
              legend.id = `${base}-r${ri}-legend`
              sub.setAttribute('aria-labelledby', legend.id)
              const list = h('div', 'fm-fill-opts')
              cols.forEach((_c, ci) => {
                const input = cell(ri, ci)
                const label = h('label', 'fm-fill-opt')
                const span = h('span', undefined, colName(ci))
                span.dir = 'auto'
                label.htmlFor = input.id
                label.append(input, span)
                list.append(label)
              })
              sub.append(legend, list)
              return sub
            }))
            return
          }
          const table = h('table', 'fm-fill-grid')
          const head = h('tr')
          head.append(h('td'))
          cols.forEach((_c, ci) => {
            const th = h('th', undefined, colName(ci))
            th.scope = 'col'
            th.dir = 'auto'
            head.append(th)
          })
          const thead = h('thead')
          thead.append(head)
          const tbody = h('tbody')
          rows.forEach((_r, ri) => {
            const tr = h('tr')
            const th = h('th', undefined, rowName(ri))
            th.scope = 'row'
            th.dir = 'auto'
            tr.append(th)
            cols.forEach((_c, ci) => {
              const input = cell(ri, ci)
              // the control's own name carries both headers, so it reads whole out of table mode too
              input.setAttribute('aria-label', t('{row}: {option}', { row: rowName(ri), option: colName(ci) }))
              const label = h('label', 'fm-fill-cell')
              label.append(input)
              const td = h('td')
              td.append(label)
              tr.append(td)
            })
            tbody.append(tr)
          })
          table.append(thead, tbody)
          const scroller = h('div', 'fm-fill-grid-scroll')
          scroller.append(table)
          holder.replaceChildren(scroller)
        }
        const width = o.narrow ?? windowNarrow()
        dispose = width.watch(() => draw(width.matches()))
        draw(width.matches())
        fs.append(holder)
        if (!required && rows.length && cols.length) {
          const clear = clearButton([])
          clear.addEventListener('click', () => { for (const i of inputs) i.checked = false })
          fs.append(clear)
        }
        invalid = [fs]
        focusEl = () => (inputs.find((i) => i.checked) ?? inputs[0] ?? fs).focus()
        break
      }
      case 'signature':
      case 'file': {
        const fs = group('group')
        const make = item.type === 'signature' ? signatureControl : fileControl
        const ctl = make({
          item, fs, base, label: labelOf(item), current: cur,
          set: (v) => setAnswer(item.id, v),
          // a refused pick is said at once and attaches nothing; what is
          // attached (or nothing, for an optional question) is still the answer
          refuse: (code) => {
            // what the person meant to send is not settled: a move waiting to go stays
            if (code) { hold = null; if (reads.has(item.id)) refused.add(item.id) }
            nodes.get(item.id)?.setError(code ? message({ item: item.id, code }, item) : null)
          },
          read: (file) => readPick(item, file),
          pending: () => reads.get(item.id)?.name ?? null,
          cancel: () => { hold = null; endRead(item.id, true) },
        })
        invalid = [fs]
        focusEl = () => ctl.focus()
        refreshEl = ctl.refresh
        break
      }
      default: {
        const input = h('input')
        input.type = 'text'
        input.dir = 'auto'
        input.value = typeof cur === 'string' ? cur : ''
        input.addEventListener('input', () => setAnswer(item.id, input.value))
        single(input)
      }
    }

    const describe = (withErr: boolean): void => {
      const ids = withErr ? [...describedBy, err.id] : describedBy
      if (ids.length) described.setAttribute('aria-describedby', ids.join(' '))
      else described.removeAttribute('aria-describedby')
    }
    describe(false)

    return {
      el: wrap,
      anchor: base,
      focus: () => focusEl(),
      ...(dispose ? { dispose } : {}),
      ...(keys ? { keys } : {}),
      ...(refreshEl ? { refresh: refreshEl } : {}),
      setError(msg) {
        err.hidden = !msg
        // "Error:" in words: the red is not the only signal
        err.textContent = msg ? t('Error: {message}', { message: msg }) : ''
        wrap.classList.toggle('fm-fill-bad', !!msg)
        describe(!!msg)
        for (const e of invalid) {
          if (msg) e.setAttribute('aria-invalid', 'true')
          else e.removeAttribute('aria-invalid')
        }
      },
    }
  }

  // ───────────────────────────────────────────────────────────── the form

  /** Where the form opens, or where it was when the presentation changed. */
  function showForm(keep = false): void {
    unwatch?.()
    unwatch = undefined
    recalls = []
    dropNodes()
    badNumber.clear()
    // a closed form shows its message, not its questions; the owner's preview still lets them try it
    if (!o.preview && isClosed(doc, Date.now())) { col.replaceChildren(closedScreen(doc)); return }

    // the header card: what the form is, and the one choice about how to see it
    const head = h('header', 'fm-fill-head')
    titleEl = h('h1', 'fm-fill-title', doc.title.trim() || t('Untitled form'))
    titleEl.dir = 'auto'
    titleEl.tabIndex = -1
    head.append(titleEl)
    if (doc.description) {
      const d = h('p', 'fm-fill-desc', doc.description)
      d.dir = 'auto'
      head.append(d)
    }
    // the key's fingerprint, in the header card where the form says who it is from
    if (!o.preview) head.append(trustLine(doc.collect?.pub))
    else if (isClosed(doc, Date.now())) head.append(previewClosedNotice())
    themeNote = h('p', 'fm-fill-themenote')
    themeNote.hidden = true
    head.append(themeNote)
    paintTheme()
    vis = visibleIds(doc, answers)
    if (steps().length > 1) {
      // rule 7: a toggle, in words, whose state is its pressed look and its
      // tick, never colour alone
      const view = h('button', 'fm-btn fm-fill-view')
      view.type = 'button'
      view.dataset.oneAtATime = ''
      view.setAttribute('aria-pressed', String(oneAt))
      const tick = h('span', 'fm-fill-view-tick')
      tick.setAttribute('aria-hidden', 'true')
      view.append(tick, h('span', undefined, t('One question at a time')))
      view.addEventListener('click', () => switchView())
      head.append(view)
    }

    const form = h('form', 'fm-fill-form')
    form.noValidate = true
    // rule 6: the browser neither restores these fields on a reload nor offers
    // one person's entries to the next
    if (o.collector) form.autocomplete = 'off'
    form.dataset.fill = ''
    form.dataset.view = oneAt ? 'one' : 'pages'

    summaryEl = h('div', 'fm-fill-summary')
    summaryEl.setAttribute('role', 'alert')
    summaryEl.tabIndex = -1
    summaryEl.hidden = true

    // "Page 2 of 4" in words, and a bar that shows the same thing to the eye
    progressEl = h('div', 'fm-fill-progress')
    progressText = h('p', 'fm-fill-progress-text')
    const bar = h('div', 'fm-fill-bar')
    bar.setAttribute('aria-hidden', 'true')
    progressFill = h('div', 'fm-fill-bar-fill')
    bar.append(progressFill)
    progressEl.append(progressText, bar)
    headingEl = h('h2', 'fm-fill-page')
    headingEl.dir = 'auto'
    headingEl.tabIndex = -1
    itemsEl = h('div', 'fm-fill-items')

    backBtn = h('button', 'fm-btn', t('Back'))
    backBtn.type = 'button'
    backBtn.addEventListener('click', () => step(-1))
    nextBtn = h('button', 'fm-btn fm-primary', t('Next'))
    nextBtn.type = 'button'
    nextBtn.addEventListener('click', () => step(1))
    submitBtn = h('button', 'fm-btn fm-primary fm-fill-submit', t('Submit'))
    submitBtn.type = 'submit'
    const nav = h('div', 'fm-fill-nav')
    nav.append(backBtn, nextBtn, submitBtn)
    if (o.collector) {
      // somebody who walks away part way through leaves nothing on the screen
      const clear = h('button', 'fm-btn', t('Clear and start over'))
      clear.type = 'button'
      clear.dataset.clearAll = ''
      clear.addEventListener('click', startOver)
      nav.append(clear)
    }

    form.append(summaryEl, progressEl, headingEl, itemsEl, nav)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      // Enter in a text field submits the form; on an earlier page that means Next
      if (nextBtn && !nextBtn.hidden) step(1)
      else void submit()
    })
    form.addEventListener('keydown', onEnter)
    form.addEventListener('keydown', onLetter)
    col.replaceChildren(head, form)

    if (!keep || !pageId) pageId = shownPages()[0]?.id ?? null
    if (oneAt) {
      // land on the first question of the page that was showing, or on the
      // question that was showing, if there was one
      const list = steps()
      const from = keep && list.find((i) => i.id === itemId) ? itemId
        : list.find((i) => pageOf(i.id)?.id === pageId)?.id ?? list[0]?.id ?? null
      itemId = from
      pageId = pageOf(itemId)?.id ?? pageId
    }
    renderPage()
    updateNav()
  }

  /** The respondent's switch between the two presentations (rule 7). Every
   *  answer stays; the place in the form is kept as nearly as it can be. */
  function switchView(): void {
    if (reads.size) { afterReads(switchView); return }
    oneAt = !oneAt
    chosenView.set(doc.docId, oneAt)
    problems.clear()
    showForm(true)
    col.querySelector<HTMLButtonElement>('[data-one-at-a-time]')?.focus()
  }

  /** One at a time: Enter goes on (Submit on the last), Shift+Enter is a new
   *  line in a paragraph. Buttons, links and lists keep their own Enter. */
  function onEnter(e: KeyboardEvent): void {
    if (!oneAt || e.key !== 'Enter' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
    const el = e.target
    if (el instanceof HTMLTextAreaElement) { if (e.shiftKey) return }
    else if (!(el instanceof HTMLInputElement) || e.shiftKey) return
    e.preventDefault()
    if (nextBtn && !nextBtn.hidden) step(1)
    else void submit()
  }

  /** One at a time: a letter picks the option it stands beside, ONLY while the
   *  question has focus (WCAG 2.1.4). A single key that worked from the page or
   *  the header would answer for somebody who speaks to their computer, or who
   *  leaned on a key. Never one being typed into "Other". */
  function onLetter(e: KeyboardEvent): void {
    if (!oneAt || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
    if (!/^[a-z]$/i.test(e.key)) return
    const node = itemId ? nodes.get(itemId) : undefined
    if (!node?.keys || !(e.target instanceof Node) || !node.el.contains(e.target) || typesText(e.target)) return
    const input = node.keys[e.key.toUpperCase().charCodeAt(0) - 65]
    if (!input) return
    e.preventDefault()
    if (input.type === 'radio') { if (!input.checked) { input.checked = true; input.dispatchEvent(new Event('change', { bubbles: true })) } }
    else { input.checked = !input.checked; input.dispatchEvent(new Event('change', { bubbles: true })) }
    input.focus()
  }

  async function submit(): Promise<void> {
    if (busy) return
    if (reads.size) { afterReads(() => { void submit() }); return }
    if (!check('all')) return
    const clean = cleanAnswers(doc, answers)
    const end = endingFor(doc, clean)
    const vals = varsList(doc).length ? varsOf(doc, clean) : undefined
    if (o.preview) { showPreviewDone(end, vals, clean); return }
    // it may have closed while this person was answering
    if (isClosed(doc, Date.now())) { col.replaceChildren(closedScreen(doc)); return }
    busy = true
    if (submitBtn) submitBtn.disabled = true
    try {
      const done = await o.submit(clean)
      if (dead) return
      // kept on the response the host holds, so a redraw shows the same ending
      if (end) done.ending = end.id
      if (vals) done.vars = vals
      clearTimeout(draftTimer)
      draftTimer = undefined
      try { o.saveDraft(null) } catch { /* nothing to show */ }
      if (o.collector) showCollected(done)
      else {
        // kept on the Submitted, which the host hands back on a redraw, so the
        // receipt survives a change of language (never on a collector: rule 6)
        done.answers = clean
        showDone(done)
      }
    } catch {
      if (!dead) showFailure()
    } finally {
      busy = false
      if (submitBtn) submitBtn.disabled = false
    }
  }

  function startOver(): void {
    // a file the last person picked and that is still being read is not the next one's
    dropReads()
    for (const k of Object.keys(answers)) delete answers[k]
    if (o.collector) {
      // nor is their view of the form, nor their language (rule 6)
      forgetView(doc.docId)
      oneAt = doc.settings?.oneAtATime === true
      o.collector.onClear()
      if (dead) return
    }
    // what the link filled in comes from the link again, never from the last person
    applyPrefill()
    problems.clear()
    showForm()
    titleEl?.focus()
  }

  // ───────────────────────────────────────────────────────────── afterwards

  /** The ending a sealed response reached, found again by its id. */
  const endingById = (id: string | undefined): Ending | undefined =>
    id === undefined ? undefined : (Array.isArray(doc.endings) ? doc.endings : []).find((e) => e?.id === id)

  /** Author text after Submit: its `{{var:…}}` tokens filled in, then its
   *  recalled answers (rule 9) from `given`, the answers that were sealed. A
   *  collector passes none: the screen waits for the next person, who must
   *  not read this one's answers on it (rule 6). Plain text, for textContent
   *  only; a recalled answer is never read for tokens again. */
  const afterText = (text: string, vals: Record<string, number> | undefined, given: Answers | undefined): string =>
    recall(fillVars(text, vals, (n) => n.toLocaleString(undefined, { maximumFractionDigits: 2 })), null, o.collector ? {} : given ?? {})

  /** The heading after Submit: the ending's title, else the confirmation. */
  const doneTitle = (e: Ending | undefined, vals: Record<string, number> | undefined, given: Answers | undefined): string =>
    afterText((typeof e?.title === 'string' ? e.title.trim() : '') || doc.settings?.confirm?.trim() || '', vals, given).trim() || t('Your answers are sealed.')

  /** The ending's own words under the heading (author text: textContent). */
  function endingText(e: Ending | undefined, vals: Record<string, number> | undefined, given: Answers | undefined): HTMLElement[] {
    if (!e || typeof e.text !== 'string' || !e.text.trim()) return []
    const p = h('p', 'fm-fill-ending', afterText(e.text, vals, given))
    p.dir = 'auto'
    p.dataset.ending = ''
    return [p]
  }

  /** A practice quiz, question by question (quizreport.ts): the score's
   *  detail, after the score line. Nothing when this copy grades nothing. */
  function quizReview(review: { answers: Answers; per: Record<string, ItemScore> } | undefined): HTMLElement[] {
    if (!review || !Object.keys(review.per).length) return []
    const list = reviewList(doc, review.answers, review.per)
    list.dataset.quizReview = ''
    return [h('h2', 'fm-quiz-h', t('Question by question')), list]
  }

  function showPreviewDone(end: Ending | undefined, vals: Record<string, number> | undefined, given: Answers): void {
    const box = h('div', 'fm-fill-done')
    const head = h('h1', 'fm-fill-title', doneTitle(end, vals, given))
    head.dir = 'auto'
    head.tabIndex = -1
    const again = h('button', 'fm-btn', t('Start over'))
    again.type = 'button'
    again.addEventListener('click', startOver)
    box.append(head, ...endingText(end, vals, given), h('p', 'fm-fill-mode', t('This is a preview. Nothing was sealed or saved.')))
    // the preview holds what a respondent would: a key only when it travels
    const s = score(doc, given)
    if (s) box.append(h('p', 'fm-fill-score', t('You scored {got} of {max}', { got: s.got, max: s.max })))
    // in the order the real done screen keeps: the email action, then the review
    const demo = returnMailDemo(doc)
    if (demo) box.append(demo)
    if (s) box.append(...quizReview({ answers: given, per: s.per }))
    box.append(again)
    col.replaceChildren(box)
    head.focus()
  }

  /** After a collector's Submit (rule 6). The response is sealed and its
   *  answers are gone; this screen says where it is, and only leads on. It is
   *  updated in place, so a change of state never takes the focus away. */
  function showCollected(s: Submitted): void {
    const c = o.collector
    if (!c) return
    for (const k of Object.keys(answers)) delete answers[k]
    problems.clear()
    // the fields still hold what was typed, so they go too
    dropNodes()
    badNumber.clear()
    const box = h('div', 'fm-fill-done')
    const head = h('h1', 'fm-fill-title')
    head.dir = 'auto'
    head.tabIndex = -1
    const says = h('p', 'fm-fill-mode')
    says.setAttribute('role', 'status')
    const button = (cls: string, words: string, run: () => void): HTMLButtonElement => {
      const b = h('button', cls, words)
      b.type = 'button'
      b.addEventListener('click', run)
      return b
    }
    const next = button('fm-btn fm-primary', t('Next person'), () => {
      if (!c.state().next) return
      c.onNext()
      // the host drew the form again (another language): that mount starts blank
      if (dead) return
      startOver()
    })
    next.dataset.nextPerson = ''
    const retry = button('fm-btn', t('Try again'), () => c.retry())
    retry.dataset.retry = ''
    const exp = button('fm-btn', t('Save responses…'), () => c.exportAll())
    exp.dataset.export = ''
    const tick = h('input')
    tick.type = 'checkbox'
    tick.dataset.checked = ''
    tick.addEventListener('change', () => { if (tick.checked) c.confirmExport() })
    const checked = h('label', 'fm-fill-opt')
    checked.append(tick, h('span', undefined, t('I have checked that the downloaded file is there.')))
    const acts = h('div', 'fm-fill-nav')
    acts.append(next, retry, exp)
    const end = endingById(s.ending)
    box.append(head, ...endingText(end, s.vars, {}))
    if (s.score) box.append(h('p', 'fm-fill-score', t('You scored {got} of {max}', { got: s.score.got, max: s.score.max })))
    box.append(says, checked, acts)
    // Kiosk: once the response is KEPT, and only while it stays kept, the
    // screen goes back to the start by itself. Not saved yet holds it here.
    const back = autoReturn(c.returnAfter, c.toStart)
    if (back) box.append(back.el)

    const update = (): void => {
      const st = c.state()
      box.dataset.phase = st.phase
      const title = st.phase === 'kept' ? doneTitle(end, s.vars, {})
        : st.phase === 'saving' ? t('Saving…') : t('Not saved yet')
      if (head.textContent !== title) head.textContent = title
      const words = st.phase === 'kept' ? t('They are kept sealed on this device. Nobody using it can read them.')
        : st.phase === 'saving' ? t('Your answers are sealed. Please wait while they are saved.')
        : st.exported ? t('Your answers are sealed, but only in this window. Check that the downloaded file is there, or try again.')
        : t('Your answers are sealed, but only in this window. Keep it open. Try again, or save the responses as their own file.')
      if (says.textContent !== words) says.textContent = words
      const unsaved = st.phase === 'unsaved'
      next.disabled = !st.next
      retry.hidden = exp.hidden = !unsaved
      checked.hidden = !unsaved || !st.exported
      // a later response is not in a file somebody checked before it
      if (!st.exported) tick.checked = false
      back?.run(st.phase === 'kept')
    }
    unwatch?.()
    const stopWatch = c.watch(update)
    unwatch = () => { stopWatch(); back?.run(false) }
    update()
    col.replaceChildren(box)
    head.focus()
  }

  function showDone(s: Submitted): void {
    const box = h('div', 'fm-fill-done')
    const end = endingById(s.ending)
    const given = s.answers
    const head = h('h1', 'fm-fill-title', doneTitle(end, s.vars, given))
    head.dir = 'auto'
    head.tabIndex = -1
    box.append(head, ...endingText(end, s.vars, given))

    const receipt = h('p', 'fm-fill-receipt')
    receipt.append(t('Receipt:'), ' ', h('code', undefined, s.rid))
    box.append(receipt)
    if (s.score) box.append(h('p', 'fm-fill-score', t('You scored {got} of {max}', { got: s.score.got, max: s.score.max })))
    const review = quizReview(s.review)

    // This version has no server: the sealed response travels back by hand.
    box.append(h('h2', 'fm-fill-page', t('One more step')))
    box.append(h('p', undefined, t('Send this response back to whoever gave you the form. Only they can open it.')))

    const status = h('p', 'fm-fill-status')
    status.setAttribute('role', 'status')

    const code = h('textarea', 'fm-input fm-fill-code')
    code.readOnly = true
    code.rows = 4
    code.value = s.code
    code.dataset.responseCode = ''
    code.setAttribute('aria-label', t('Response code'))
    code.spellcheck = false
    const details = h('details', 'fm-fill-details')
    details.append(h('summary', undefined, t('Show response code')), code)

    const save = h('button', 'fm-btn fm-primary', t('Save response file'))
    save.type = 'button'
    save.addEventListener('click', () => o.saveResponseFile(s))
    const copy = h('button', 'fm-btn', t('Copy response code'))
    copy.type = 'button'
    copy.addEventListener('click', () => {
      void (async () => {
        let ok = false
        try { ok = await o.copyText(s.code) } catch { ok = false }
        if (dead) return
        if (ok) { status.textContent = t('Copied'); return }
        // the clipboard said no: hand over the text itself, ready to copy
        details.open = true
        code.focus()
        code.select()
        status.textContent = t('Copying was blocked. The code is selected below: copy it by hand.')
      })()
    })
    const again = h('button', 'fm-btn', t('Fill in again'))
    again.type = 'button'
    again.addEventListener('click', startOver)

    const acts = h('div', 'fm-fill-nav')
    acts.append(save, copy)
    // the owner asked for answers by email: that becomes the first action
    const mail = returnMailAction(doc, s.code, () => o.saveResponseFile(s))
    if (mail) { save.classList.remove('fm-primary'); acts.prepend(mail.link) }
    const more = h('div', 'fm-fill-nav')
    // a copy for the person's own records, in place of an e-mailed one
    if (given) {
      const print = h('button', 'fm-btn', t('Print my answers'))
      print.type = 'button'
      print.dataset.printReceipt = ''
      print.addEventListener('click', () => printSheet(receiptSheet(doc, given, s.rid, s.at ? new Date(s.at) : undefined)))
      more.append(print)
    }
    more.append(again)
    box.append(acts)
    if (mail) box.append(mail.note)
    box.append(status, details, ...review, more)
    col.replaceChildren(box)
    head.focus()
  }

  restoreDraft()
  applyPrefill()
  if (o.resume && !o.preview) { if (o.collector) showCollected(o.resume); else showDone(o.resume) }
  else showForm()

  return () => {
    dead = true
    dropReads()
    unwatch?.()
    // an answer typed in the last moments still reaches the draft. A collector
    // has no draft, so its host is always handed the answers here: it holds
    // them in memory across a redraw in another language, and nowhere else.
    if (draftTimer !== undefined || o.collector) {
      clearTimeout(draftTimer)
      try { o.saveDraft({ ...answers }) } catch { /* nothing to show */ }
    }
    dropNodes()
    themeWatch.disconnect()
    root.replaceChildren()
  }
}
