// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Boot. Read the embedded form, decide which of the three copies this file is,
// and wire it to the file: save, recovery, the copies, the sealed responses.
//
// bento/form is a form that is a FILE (docs/PLATFORM.md §1). An OWNER FILE
// boots into the bar and its three tabs (Build, Preview, Results). A FORM COPY
// (`copy: 'form'`) boots straight into fill mode and has no way to the other
// two: the private key and the responses are simply not in it. A COLLECTOR
// (`copy: 'collector'`) is fill mode in a loop, one device and many people; it
// keeps each response sealed, so the device cannot read what it collected.
//
// NOTHING HERE TOUCHES THE NETWORK. A response travels as a file or a pasted
// code, by whatever channel its sender chooses; this build has no update
// check and no live session, so a form never phones home.

import './styles.css'
import './views.css'
import './results.css'
import './rules.css'
import './flow.css'
import './present.css'
import './calc.css'
import './a11y.css'
import './attach.css'
import './recall.css'
import './quiz.css'
import './devicepreview.css'
import './kiosk.css'
import './design.css'
import '../../kernel/src/ui/menu.css'
import '../../kernel/src/ui/dialog.css'
import './history.css'
import './share.css'
import { configureApp } from '../../kernel/src/app.ts'
import {
  capturePristine, readEmbeddedDoc, parseEnvelope, saveFile, serializeAuto, serializeFile,
  adoptFileHandle, readDiskVersion, reconnectHandle, openedFileName, suggestedFileName, pickerIdFor,
  FileChangedOnDiskError, writeUpdatedFileAs, hasFileHandle, isBodySealed, downloadFile, setEncryptionPassword,
  registerPreview,
} from '../../kernel/src/save.ts'
import { SaveQueue } from '../../kernel/src/savequeue.ts'
import { startTheme, setTheme, themeChoice, THEME_CHOICES, type ThemeChoice } from '../../kernel/src/theme.ts'
import { putRecovery, getRecovery, clearRecovery, pruneOld, noticeRecovery, onLateRecovery, type Snapshot } from '../../kernel/src/autosave.ts'
import { docContentKey } from '../../kernel/src/docfields.ts'
import { lsJson, lsSetJson, lsDel } from '../../kernel/src/storage.ts'
import { createMenu } from '../../kernel/src/ui/menu.ts'
import { attachTooltip } from '../../kernel/src/ui/tooltip.ts'
import '../../kernel/src/ui/tooltip.css'
import { glyph } from './icons.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t, locale, setLocale, localeChoices, applyDirection, i18nApi } from './i18n.ts'
import {
  FORMAT, parseDoc, isOwnerFile, sealingId, kioskIdle, kioskReturn, respondentCopy, collectorCopy, appendSealed, absorbSealed, holdsSealed, readSealed, sealedFull, duplicateAsNew, formRev, keyTravels, uid,
  readResponse, acceptResponse, strayAnswers, responseList,
  type Answers, type FormDoc, type Response,
} from './model.ts'
import {
  RESPONSE_FILE_EXT,
  type CollectState, type FillOpts, type ImportReport, type ResultsFilter, type SealedPayload, type Submitted, type Unmount,
} from './contract.ts'
import { Store } from './store.ts'
import { starterDoc } from './starter.ts'
import { openGallery } from './gallery.ts'
import { score as scoreAnswers } from './logic.ts'
import { mintCollectKey, fingerprint, seal, open as openEnvelope, encodeCode, encodeFile, encodeFileMany, readEnvelopes } from './seal.ts'
import { envelopesFromFileText, looksLikeHtml, readCollectorFile, MAX_COLLECTOR_FILE_CHARS } from './collectorfile.ts'
import { counted, toCSV } from './results.ts'
import { toDashDoc } from './dashdoc.ts'
import { forgetView, mountFill } from './fill.ts'
import { prefillAnswers, readFragment } from './recall.ts'
import { mountDevicePreview } from './devicepreview.ts'
import { isClosed } from './rules.ts'
import { mountStart, watchIdle, canFullscreen, isFullscreen, toggleFullscreen } from './kiosk.ts'
import { mountBuilder } from './builder.ts'
import { mountResults, strayWords } from './resultsview.ts'
import { scoreReportHtml } from './quizreport.ts'
import { passwordGate, passwordFeature } from './password.ts'
import { buildFormPreview } from './preview.ts'
import { blankSheet, printSheet } from './print.ts'
import { installShortcutKey, openShortcuts } from './shortcuts.ts'
import { contentPicker, markContent, type ContentPicker } from './langpicker.ts'
import { openTranslate } from './translate.ts'
import { versionHistory } from './history.ts'
import { openShareSheet } from './share.ts'
import { openAiDraft } from './aidraft.ts'

// Baked from package.json by the build (vite `define`). Read here rather than
// from the kernel's update module, which this slice deliberately leaves out.
declare const __APP_VERSION__: string
const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0'

// Tell the kernel who this app is, before any kernel module is used.
configureApp({
  appId: 'bento-form',
  appName: 'bento/form',
  manifestUrl: 'https://bento.page/releases/form/manifest.json',
})

// The pristine capture comes BEFORE any DOM change: saves re-serialise the
// captured clone, so nothing the app draws afterwards reaches a saved file.
capturePristine()
// Every save writes a still of the form for thumbnailers (preview.ts); the
// kernel writes none into a password-protected file.
registerPreview((d) => buildFormPreview(d as unknown as FormDoc))
// The theme AFTER it, for exactly that reason: a reader's preference must not
// travel inside a file they save.
startTheme()
// The chrome's language and direction, AFTER it too: they follow the reader
// (docs/PLATFORM.md §8) and never enter a file.
applyDirection()

type BentoWindow = { bento?: unknown }
const publish = (api: unknown): void => { (window as unknown as BentoWindow).bento = api }

// ───────────────────────────────────────────────────────────── small DOM

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** A 20×20 line icon, built node by node: nothing in this file is parsed as markup. */
function icon(paths: string[], dots: number[] = []): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('width', '16')
  svg.setAttribute('height', '16')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', d)
    p.setAttribute('fill', 'none')
    p.setAttribute('stroke', 'currentColor')
    p.setAttribute('stroke-width', '1.7')
    p.setAttribute('stroke-linecap', 'round')
    p.setAttribute('stroke-linejoin', 'round')
    svg.append(p)
  }
  for (const cx of dots) {
    const c = document.createElementNS(SVG_NS, 'circle')
    c.setAttribute('cx', String(cx))
    c.setAttribute('cy', '10')
    c.setAttribute('r', '1.6')
    c.setAttribute('fill', 'currentColor')
    svg.append(c)
  }
  return svg
}

const ICON = {
  undo: (): SVGElement => icon(['M8 5L3 10l5 5', 'M3 10h9a5 5 0 015 5']),
  redo: (): SVGElement => icon(['M12 5l5 5-5 5', 'M17 10H8a5 5 0 00-5 5']),
  save: (): SVGElement => icon(['M4 4h9l3 3v9H4z', 'M7 4v4h5V4', 'M7 16v-5h6v5']),
  out: (): SVGElement => icon(['M10 3v9', 'M6 8.5l4 4 4-4', 'M4 16h12']),
  send: (): SVGElement => icon(['M3 10l14-6-5 13-3-5z', 'M9 12l8-8']),
  more: (): SVGElement => icon([], [4, 10, 16]),
  print: (): SVGElement => icon(['M6 7V3h8v4', 'M6 14H4V8h12v6h-2', 'M6 11h8v6H6z']),
  full: (): SVGElement => icon(['M3 8V3h5', 'M12 3h5v5', 'M17 12v5h-5', 'M8 17H3v-5']),
}

/** The suite's mark and this app's wordmark. */
function brand(): HTMLElement {
  const wrap = h('span', 'fm-mark')
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 32 32')
  svg.setAttribute('width', '20')
  svg.setAttribute('height', '20')
  svg.setAttribute('aria-hidden', 'true')
  const rect = (x: number, y: number, w: number, ht: number, rx: number, fill: string): void => {
    const r = document.createElementNS(SVG_NS, 'rect')
    for (const [k, v] of Object.entries({ x, y, width: w, height: ht, rx, fill })) r.setAttribute(k, String(v))
    svg.append(r)
  }
  rect(0, 0, 32, 32, 7, '#16273E')
  rect(5, 5, 7, 22, 2.5, '#5E7699')
  rect(14, 5, 13, 10, 2.5, '#FF9E8A')
  rect(14, 17, 13, 10, 2.5, '#F0EBE0')
  const word = h('b', 'fm-word')
  word.append('bento', h('span', '', '/'), 'form')
  wrap.append(svg, word)
  return wrap
}

/** A bar button: an icon and a label the narrow layout can drop (styles.css). */
function barButton(label: string, ic: SVGElement | null, tip = label, cls = ''): HTMLButtonElement {
  const b = h('button', `fm-bar-btn${cls ? ' ' + cls : ''}`)
  b.type = 'button'
  b.setAttribute('aria-label', tip)
  if (ic) b.append(ic)
  b.append(h('span', 'fm-label', label))
  return b
}

/** Give a bar button its words again, in the language now chosen. */
function relabel(b: HTMLButtonElement, label: string): void {
  b.setAttribute('aria-label', label)
  const span = b.querySelector('.fm-label')
  if (span) span.textContent = label
}

/** A line under the bar that stays until dismissed. */
function notice(into: HTMLElement, text: string, action?: { label: string; run: () => void }): HTMLElement {
  const n = h('div', 'fm-notice')
  n.append(h('span', '', text))
  if (action) {
    const a = h('button', 'fm-bar-btn', action.label)
    a.type = 'button'
    a.onclick = () => { action.run(); n.remove() }
    n.append(a)
  }
  const x = h('button', 'fm-bar-btn fm-icon', '×')
  x.type = 'button'
  x.title = t('Dismiss')
  x.setAttribute('aria-label', t('Dismiss'))
  x.onclick = () => n.remove()
  n.append(x)
  into.append(n)
  return n
}

/** A name a file system accepts, from a title somebody typed. */
const fileBase = (title: string): string =>
  title.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Form'

const NEWER = (): string => t('This file was written by a newer version of bento/form. It is open read-only so nothing is lost.')

// ───────────────────────────────────────────────────────────── refusal

/** Say why the file was not opened, and stop. Built from text nodes: `detail`
 *  can quote the file. */
function refuse(detail: string): void {
  const card = h('div', 'fm-refusal')
  card.append(
    h('h1', '', t('This file could not be opened')),
    h('p', '', detail),
    h('p', '', t('Nothing has been changed. Close this tab rather than saving over it.')),
  )
  document.body.replaceChildren(card)
  document.title = 'bento/form'
  // the loader's contract: a deliberate refusal is a started app
  publish({ format: FORMAT, refused: true })
}

// ───────────────────────────────────────────────────────────── fill wiring

/**
 * What fill mode asks of the boot code, for the form copy and for the owner's
 * Preview alike. `doc` is the document being answered: the revision and the
 * seal are bound to exactly what the respondent was shown.
 */
function fillOpts(doc: FormDoc, preview: boolean, content?: ContentPicker | null): FillOpts {
  const draftKey = `bento-form-draft-${doc.docId}`
  return {
    doc,
    preview,
    submit: async (answers: Answers): Promise<Submitted> => {
      const pub = doc.collect?.pub
      if (!pub) throw new Error('This form has no collection key.')
      const rev = await formRev(doc)
      const rid = uid('r')
      const payload: SealedPayload = { rid, at: Date.now(), rev, answers, ...(content ? { lang: content.current() } : {}) }
      const envelope = await seal(payload, { docId: sealingId(doc), pub })
      // Only a practice quiz grades itself: otherwise the key is not in this copy.
      // graded on the words the reader saw: their language's feedback (lang.ts)
      const s = keyTravels(doc) ? scoreAnswers(content ? content.view() : doc, answers) : null
      // the question by question review never stays on a collector: the next person would see it
      const review = s && doc.copy !== 'collector' ? { review: { answers, per: s.per } } : {}
      return { envelope, code: encodeCode(envelope), rid, at: payload.at, ...(s ? { score: { got: s.got, max: s.max }, ...review } : {}) }
    },
    saveResponseFile: (s: Submitted): void => {
      downloadFile(encodeFile(s.envelope), `${fileBase(doc.title)} response${RESPONSE_FILE_EXT}`)
    },
    copyText: async (text: string): Promise<boolean> => {
      try {
        if (!navigator.clipboard) return false
        await navigator.clipboard.writeText(text)
        return true
      } catch { return false }
    },
    // A draft is viewer state (this browser's storage), never the file's. The
    // owner's preview keeps none: trying a form out must leave nothing behind.
    loadDraft: (): Answers | null => (preview ? null : lsJson<Answers | null>(draftKey, null)),
    saveDraft: (answers: Answers | null): void => {
      if (preview) return
      if (answers) lsSetJson(draftKey, answers)
      else lsDel(draftKey)
    },
    // read, never written: the link the form was opened with (recall.ts)
    prefill: (): Answers => prefillAnswers(doc, readFragment(location.hash)),
  }
}

/** Fill a language picker. Each language is named in itself. */
function paintLanguages(lang: HTMLSelectElement): void {
  lang.title = t('Language')
  lang.setAttribute('aria-label', t('Language'))
  lang.replaceChildren()
  for (const c of localeChoices()) {
    const o = h('option', '', c.label)
    o.value = c.code
    o.lang = c.code
    o.selected = c.code === locale()
    lang.append(o)
  }
}

/** The header's language select changed: the form's own languages when it
 *  has several (langpicker.ts), else the chrome's. Returns whether to redraw. */
function pickLanguage(lang: HTMLSelectElement, content: ContentPicker | null): boolean {
  if (content) return content.choose(lang.value)
  if (lang.value === locale()) return false
  setLocale(lang.value)
  applyDirection()
  return true
}

/** what is holding a language picker off now */
const holds = new WeakMap<HTMLSelectElement, number>()
/** Run a submit, or the reading of a picked file, with the language picker
 *  off: a redraw while a response is being sealed would put the answers back,
 *  to be sent in a second time, and one during a read would lose the file. */
async function holdingLanguage<T>(lang: HTMLSelectElement, run: () => Promise<T>): Promise<T> {
  holds.set(lang, (holds.get(lang) ?? 0) + 1)
  lang.disabled = true
  try { return await run() } finally {
    const left = (holds.get(lang) ?? 1) - 1
    holds.set(lang, left)
    // a file read and a seal can overlap: the last one to end lets go
    if (!left) lang.disabled = false
  }
}

/**
 * How long a collector waits for another window's save, and how long its own
 * may take, before the page says so. Nothing already started is ever cancelled.
 * Measured on the real app with a real file handle (OPFS), IndexedDB and lock:
 * a small collector held the lock for up to 36 ms, a full 32 MB one for up to
 * 1.6 s on a CPU slowed six times. This is five times that. A network or cloud
 * drive was not measured: one slower than this only brings the warning up.
 */
const SAVE_LIMIT_MS = 8000
/** How often a response that is only in the window is tried again. */
const SAVE_RETRY_MS = 15000

/** Gave up WAITING for the lock: nothing was read or written. */
class LockBusyError extends Error {}

/** The form copy: the whole page is the form. No bar, no builder, no results. */
function bootFill(doc: FormDoc, frozen?: 'version'): void {
  document.getElementById('bento-splash')?.remove()
  const app = document.getElementById('app')!
  const page = h('div', 'fm-fillpage')
  const head = h('header', 'fm-fillbar')
  // The people answering are the ones most likely to need another language,
  // and they have no menu: the choice sits in the header, as a plain select.
  const lang = h('select', 'fm-lang')
  const printBtn = barButton('', ICON.print(), '', 'fm-print-btn')
  printBtn.dataset.printBlank = ''
  // in the content language the reader chose (const content, below)
  printBtn.addEventListener('click', () => printSheet(blankSheet(content ? content.view() : doc)))
  head.append(brand(), lang, printBtn)
  const notices = h('div', 'fm-notices')
  const main = h('main', 'fm-fillmain')
  page.append(head, notices, main)
  app.replaceChildren(page)
  const content = contentPicker(doc)
  document.title = content?.view().title || doc.title || 'bento/form'

  const base = fillOpts(doc, false, content)
  /** the response sealed in this window, kept so that a change of language on
   *  the page that hands it back does not lose it */
  let sealed: Submitted | null = null
  const opts: FillOpts = {
    ...base,
    reading: (done) => { void holdingLanguage(lang, () => done) },
    submit: (answers) => holdingLanguage(lang, async () => (sealed = await base.submit(answers))),
  }
  let unmount: Unmount | null = null

  /** Everything this page says in the reader's language. Runs at boot and
   *  again whenever the language changes. */
  const paint = (): void => {
    if (content) content.paint(lang)
    else paintLanguages(lang)
    markContent(main, doc, content)
    relabel(printBtn, t('Print blank form…'))
    notices.replaceChildren()
    if (frozen) notice(notices, t('This form was made with a newer version of bento/form. Some questions may not appear here; ask its sender which version to use.'))
    // Fill mode keeps its answers across the remount by its own draft seam:
    // unmounting writes the draft, mounting reads it. A response already
    // sealed is handed back as it was; sealing it twice would make two.
    const done = sealed && main.querySelector('.fm-fill-done') ? sealed : null
    unmount?.()
    const shown = content ? { ...opts, doc: content.view() } : opts
    unmount = mountFill(main, done ? { ...shown, resume: done } : shown)
  }
  lang.onchange = () => {
    if (!pickLanguage(lang, content)) return
    if (content) document.title = content.view().title || 'bento/form'
    paint()
    lang.focus()
  }
  paint()
  installShortcutKey(() => 'fill')
  publish({ format: FORMAT, version: APP_VERSION, get doc() { return doc }, mode: 'fill' })
}

// ───────────────────────────────────────────────────────────── the collector

/**
 * The collector: the form, over and over, on one device. Each response is
 * sealed at Submit and the envelope is all that is kept: in this document,
 * and before the confirmation shows, in the file itself (once Save has picked
 * it, where the browser can rewrite a file) and in the browser's recovery
 * store, which is ciphertext too. There is no draft, and no call that could
 * read a response: the private key was never in this file.
 */
function bootCollector(doc: FormDoc, repaired: string[], frozen?: 'version'): void {
  document.getElementById('bento-splash')?.remove()
  const app = document.getElementById('app')!
  const page = h('div', 'fm-fillpage')
  const head = h('header', 'fm-fillbar fm-collectbar')
  const tally = h('span', 'fm-collect-count')
  tally.dataset.collected = ''
  const statusLine = h('span', 'fm-status')
  statusLine.setAttribute('role', 'status')
  statusLine.setAttribute('aria-live', 'polite')
  const handBtn = barButton('', ICON.out())
  handBtn.dataset.handover = ''
  const saveBtn = barButton('', ICON.save(), '', 'fm-primary')
  const lang = h('select', 'fm-lang')
  const fullBtn = barButton('', ICON.full())
  fullBtn.dataset.fullscreen = ''
  fullBtn.hidden = !canFullscreen()
  const right = h('div', 'fm-right')
  right.append(lang, fullBtn, handBtn, saveBtn)
  head.append(brand(), tally, statusLine, right)
  const notices = h('div', 'fm-notices')
  const main = h('main', 'fm-fillmain')
  // Stays for as long as a response is in this window and nowhere else. It is
  // a state, not an event, so it cannot be dismissed or missed.
  const risk = h('div', 'fm-notice fm-collect-risk')
  const riskWords = h('span')
  riskWords.setAttribute('role', 'alert')
  const riskBtn = h('button', 'fm-bar-btn')
  riskBtn.type = 'button'
  risk.append(riskWords, riskBtn)
  risk.hidden = true
  page.append(head, risk, notices, main)
  app.replaceChildren(page)
  document.title = doc.title || 'bento/form'

  let revision = 0
  let dirty = false
  /** the revision the recovery store holds */
  let keptRevision = -1
  /** a copy was downloaded, which this page cannot check */
  let downloaded = false
  /** saves under way, and how many of them are past their limit */
  let writing = 0
  let overdue = 0
  /** the last try ended waiting for another window's save */
  let blocked = false
  /** this browser gave no lock: as before, the warning shows and nothing waits */
  let lockless = false
  /** what a downloaded file holds, and what somebody said they checked */
  let exported = new Set<string>()
  let checked = new Set<string>()
  const watchers = new Set<() => void>()
  const atRisk = (): boolean => dirty && keptRevision !== revision
  const allIn = (cts: Set<string>): boolean => !!doc.sealed?.length && doc.sealed.every((e) => cts.has(e.ct))
  const collectState = (): CollectState => {
    const phase = !atRisk() ? 'kept' : writing > overdue ? 'saving' : 'unsaved'
    return { phase, exported: allIn(exported), next: phase === 'kept' || allIn(checked) || lockless }
  }
  /** Time one save. It is never cancelled: past its limit, the page says so. */
  const begin = (): (() => void) => {
    let late = false
    writing++
    const timer = window.setTimeout(() => { late = true; overdue++; paint() }, SAVE_LIMIT_MS)
    return () => {
      window.clearTimeout(timer)
      writing--
      if (late) overdue--
      paint()
    }
  }
  const status = (text: string): void => { statusLine.textContent = text }
  /** what the page has to say, as words that can be said again in another language */
  const said: (() => string)[] = []
  const say = (words: () => string): void => { said.push(words); notice(notices, words()) }
  const paint = (): void => {
    const n = doc.sealed?.length ?? 0
    tally.textContent = t('{n} sealed response(s) on this device', { n })
    handBtn.disabled = n === 0
    saveBtn.disabled = !!frozen
    saveBtn.classList.toggle('fm-dirty', dirty)
    // A save under way hides nothing once it is past its limit. A copy read
    // back from the browser is safe, but a stuck file is still worth saying.
    const inBrowserOnly = !atRisk() && dirty && overdue > 0 && hasFileHandle()
    risk.hidden = !inBrowserOnly && collectState().phase !== 'unsaved'
    if (!risk.hidden) {
      const words = inBrowserOnly ? t('These responses are kept in this browser, but not in the file yet. A save is still under way.')
        : downloaded || allIn(exported) ? t('A copy was downloaded, but this page cannot check it. Make sure you have it before closing this window.')
        : overdue > 0 ? t('Not saved yet: a save is taking a long time. Some responses are only in this window. Keep it open.')
        : blocked ? t('Not saved yet: another window is still saving. Some responses are only in this window. Keep it open and try again.')
        : t('Some responses are only in this window. Before closing it, press Save, or save the responses as their own file.')
      if (riskWords.textContent !== words) riskWords.textContent = words
      riskBtn.textContent = t('Save responses…')
    }
    for (const fn of [...watchers]) fn()
  }

  const saves = new SaveQueue<FormDoc>({ getDocument: () => doc, getRevision: () => revision })
  // ONE COLLECTOR CAN BE OPEN IN SEVERAL WINDOWS, each with responses the
  // others lack. So no place is written over before everything it holds has
  // been taken in (absorbSealed), and both steps run under one lock shared by
  // the windows. Anything that cannot be taken in stops the write.

  /** Run alone among this collector's windows. `alone` is false where the
   *  browser has no locks. `run` is started once, whatever happens.
   *
   *  ONLY THE WAIT HAS A LIMIT. A save that has started keeps the lock until
   *  its own calls finish, however long that is: its write could still land,
   *  so nothing here steals or lets go of the lock, or writes without it.
   *  `started` and `gaveUp` are set in one step each and each checks the
   *  other, so a lock that arrives as the wait runs out either runs or is
   *  given back unused, and never both. */
  const exclusive = async <T>(run: (alone: boolean) => Promise<T>): Promise<T> => {
    let started = false
    let gaveUp = false
    const once = (alone: boolean): Promise<T> => { started = true; return run(alone) }
    if (navigator.locks) {
      const wait = new AbortController()
      const timer = window.setTimeout(() => {
        if (started) return
        gaveUp = true
        wait.abort()
      }, SAVE_LIMIT_MS)
      try {
        return await navigator.locks.request(`bento-form-collector-${doc.docId}`, { signal: wait.signal }, () => {
          if (gaveUp) throw new LockBusyError()
          window.clearTimeout(timer)
          blocked = false
          return once(true)
        }) as T
      } catch (err) {
        if (started) throw err
        if (gaveUp) { blocked = true; throw new LockBusyError() }
        // no lock to be had on this origin: as where there are none
      } finally { window.clearTimeout(timer) }
    }
    lockless = true
    return once(false)
  }
  const absorb = (list: unknown): boolean => {
    const had = doc.sealed?.length ?? 0
    const all = absorbSealed(doc, list)
    // the count on the bar (and the start screen) says it at once
    if ((doc.sealed?.length ?? 0) !== had) { revision++; dirty = true; downloaded = false; paint() }
    return all
  }

  /** Whether a list read back from somewhere has every response this window has. */
  const complete = (list: unknown): boolean =>
    holdsSealed(readSealed(list, sealingId(doc)).kept, doc.sealed ?? [])
  const browserHolds = async (): Promise<boolean> => {
    const snap = await getRecovery(doc.docId)
    return !!snap && complete((JSON.parse(snap.json) as { sealed?: unknown }).sealed)
  }
  /** Read the held file back. Any failure to read is "no". */
  const fileHolds = async (): Promise<boolean> => {
    try {
      const there = readCollectorFile((await readDiskVersion()).html, sealingId(doc))
      return there.ok && there.docId === doc.docId && complete(there.envelopes)
    } catch { return false }
  }

  /** Merge with the browser's copy and keep the union there. Under the lock. */
  const keepNow = async (alone: boolean): Promise<boolean> => {
    // not kept until this run shows that it is
    keptRevision = -1
    if (frozen || isBodySealed()) return false
    try {
      const snap = await getRecovery(doc.docId)
      if (snap) {
        let raw: { sealed?: unknown } | null = null
        try { raw = JSON.parse(snap.json) as { sealed?: unknown } } catch { /* unreadable: nothing in it to lose */ }
        if (!absorb(raw?.sealed)) return false
      }
      const at = revision
      const stored = await putRecovery(doc) && await browserHolds()
      // without a lock another window may have written between the read and
      // the write, so this is a copy but not one to rely on
      if (stored && alone) keptRevision = at
      return stored && alone
    } catch { return false }
  }

  /** The file a first Save writes to. Picked here, not by saveFile, which
   *  writes over the chosen file without reading it. */
  let reconnect = true
  const pickFile = async (): Promise<boolean> => {
    type Handle = NonNullable<Parameters<typeof adoptFileHandle>[0]>
    const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<Handle> }).showSaveFilePicker
    if (!picker) return true // no file access: saveFile downloads a copy
    const known = reconnect ? await reconnectHandle(doc) : null
    if (known) { adoptFileHandle(known); return true }
    try {
      adoptFileHandle(await picker.call(window, {
        suggestedName: openedFileName() ?? suggestedFileName(doc),
        id: pickerIdFor('in-place'),
        types: [{ description: 'bento/form', accept: { 'text/html': ['.bento.html'] } }],
      }))
      return true
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return false
      throw err
    }
  }

  /** Take in what the held file has, and make that read the one the write is
   *  checked against. Throws, and lets go of the file, when it must not be
   *  written over, so the next Save asks for another. Under the lock. */
  const mergeFile = async (): Promise<void> => {
    // "saved" until now rested on this file: not again until a read shows it
    if (doc.sealed?.length) dirty = true
    try {
      let disk: Awaited<ReturnType<typeof readDiskVersion>>
      try { disk = await readDiskVersion() } catch {
        throw new Error(t('That file could not be read, so nothing was written. Save under another name.'))
      }
      if (disk.html.trim()) {
        const there = readCollectorFile(disk.html, sealingId(doc))
        if (!there.ok || there.docId !== doc.docId || there.newer) {
          throw new Error(t('That file is not this collector. Nothing was written. Save under another name.'))
        }
        if (!absorb(there.envelopes)) throw new Error(t('This collector is full. Save the responses for the owner, and collect the rest with a fresh copy.'))
      }
      disk.accept()
    } catch (err) {
      // a remembered handle would come straight back to the same refusal
      reconnect = false
      adoptFileHandle(null)
      throw err
    }
  }

  /** Whether the file now holds everything this document does. */
  const save = async (quiet: boolean): Promise<boolean> => {
    if (frozen) return false
    // whatever an earlier save said is not about this one
    status(quiet ? '' : t('Saving…'))
    let end = (): void => {}
    try {
      // Before the lock, and before the clock: a picker can stay open for minutes, and the other
      // windows must still be able to keep what they collect. A sealed
      // collector's file cannot be read here, so it keeps the plain path, with
      // the kernel's own refusal when the file has changed.
      if (!isBodySealed() && !hasFileHandle() && !(await pickFile())) { status(''); return false }
      end = begin()
      return await exclusive(async (alone) => {
        await keepNow(alone)
        for (let tries = 0; ; tries++) {
          if (hasFileHandle() && !isBodySealed()) await mergeFile()
          try {
            const out = await saves.run(() => { if (!quiet) status(t('Saving…')) }, (snapshot) => saveFile(snapshot))
            if (!out || out.value === 'cancelled') { if (!quiet) status(''); return false }
            if (out.value === 'downloaded') {
              // not counted as saved: nothing here can tell whether it arrived
              downloaded = out.isCurrent()
              if (!quiet) status(t('Downloaded an updated copy'))
              return false
            }
            const current = out.isCurrent()
            // a write that returned is not proof: read the file back
            if (!isBodySealed() && !(await fileHolds())) {
              if (tries < 2) continue
              throw new Error(t('The file does not hold every response. Save the responses as their own file.'))
            }
            if (current && out.isCurrent()) dirty = false
            if (!quiet) status(dirty ? '' : t('Saved'))
            return !dirty
          } catch (err) {
            // it changed between the read and the write: read it again
            if (!(err instanceof FileChangedOnDiskError) || isBodySealed() || tries >= 2) throw err
          }
        }
      })
    } catch (err) {
      if (err instanceof LockBusyError) {
        if (!quiet) status(t('Not saved yet: another window is still saving. Try again.'))
        return false
      }
      status(t('Could not save: {why}', { why: (err as Error)?.message ?? String(err) }))
      // what was just taken in from the file belongs in the browser's copy too
      await keep()
      return false
    } finally {
      end()
      paint()
    }
  }

  /** Never rejects: by the time it runs the response is already in the
   *  document, and a submit that failed here would be sent in twice. */
  const keep = async (): Promise<boolean> => {
    const end = begin()
    try { return await exclusive(keepNow) } catch { return false } finally { end() }
  }

  /** Keep what this window holds, in its usual place. One at a time: a call
   *  during a run makes that run go round once more. It only ever stores
   *  envelopes the document already has, so trying again adds nothing. */
  let storing = false
  let again = false
  const store = async (): Promise<void> => {
    again = true
    if (storing) return
    storing = true
    try {
      while (again) {
        again = false
        // save() merges the browser's copy first, under the same lock
        if (hasFileHandle()) await save(true)
        else await keep()
      }
    } finally {
      storing = false
      paint()
    }
  }
  window.setInterval(() => { if (atRisk() && !writing) void store() }, SAVE_RETRY_MS)

  /** "Saved" is only true while it stays true: another device, or an older
   *  build in another window, can write over either copy. Looked at again
   *  whenever somebody comes back to this window. */
  const recheck = async (): Promise<void> => {
    if (frozen || writing || !doc.sealed?.length) return
    await keep()
    if (!hasFileHandle() || isBodySealed()) return
    if (!(await exclusive(fileHolds))) { dirty = true; paint() }
  }

  const content = contentPicker(doc, { remember: false })
  if (content) document.title = content.view().title || document.title
  const base = fillOpts(doc, false, content)
  // NOTHING A PERSON TYPED IS EVER STORED UNSEALED. A change of language draws
  // the form again, and what was typed crosses that redraw in `held`: taken
  // only while `redrawing`, emptied by the mount that follows. A copy kept any
  // longer could give one person's answers to the next.
  let redrawing = false
  let held: Answers | null = null
  /** the response on the screen after Submit, until the next person starts: a
   *  redraw comes back to it, never to an empty form */
  let current: Submitted | null = null
  // KIOSK (kiosk.ts). Between people the collector rests on a start screen.
  // An unfinished form left alone asks "Are you still there?" and then is
  // dropped unsealed; a kept response goes back to the start by itself. Both
  // leave the device as the start screen found it, in the language it opened
  // in: nothing of one person reaches the next.
  let starting = true
  let sealing = false
  const bootLocale = locale()
  /** The next person's language is the one the collector opened in, the form's
   *  and the chrome's, not the one the last person picked. True if it moved. */
  const resetLanguage = (): boolean => {
    let moved = false
    if (content?.reset()) { document.title = content.view().title || document.title; moved = true }
    if (locale() !== bootLocale) { setLocale(bootLocale); applyDirection(); moved = true }
    return moved
  }
  const toStart = (): void => {
    // back to the start (auto-return, idle expiry): the next person's view is the form's own
    forgetView(doc.docId)
    current = null
    held = null
    starting = true
    status('')
    // the answers are not handed over (no redraw is under way): they are dropped
    unmount?.()
    unmount = null
    // the language the collector opened in, the form's and the chrome's
    resetLanguage()
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    window.scrollTo(0, 0)
    draw()
    main.querySelector<HTMLElement>('[data-kiosk-go]')?.focus()
  }
  const opts: FillOpts = {
    ...base,
    loadDraft: () => { const a = held; held = null; return a },
    saveDraft: (answers) => { if (redrawing) held = answers },
    reading: (done) => { void holdingLanguage(lang, () => done) },
    submit: (answers) => holdingLanguage(lang, async () => {
      if (frozen) throw new Error('This collector is open read-only.')
      if (sealedFull(doc)) {
        say(() => t('This collector is full. Save the responses for the owner, and collect the rest with a fresh copy.'))
        throw new Error('This collector is full.')
      }
      sealing = true
      const s = await base.submit(answers).finally(() => { sealing = false })
      if (appendSealed(doc, [s.envelope]) !== 1) throw new Error('The response could not be kept.')
      revision++
      dirty = true
      downloaded = false
      // Sealed and held: fill mode clears the answers now. Keeping it goes on
      // by itself, so a save that never ends can never hold the answers here.
      current = { ...s, code: '' }
      void store()
      return current
    }),
    collector: {
      onNext: () => {
        current = null
        starting = false
        status('')
        idle.reset()
        // the next person starts in the language the collector opened in, not
        // the one the last person picked (fill.ts rule 6)
        if (resetLanguage()) {
          draw()
          main.querySelector<HTMLElement>('.fm-fill-title')?.focus()
        }
      },
      onClear: () => {
        if (!resetLanguage()) return
        draw()
        main.querySelector<HTMLElement>('.fm-fill-title')?.focus()
      },
      ...(kioskReturn(doc) > 0 ? { returnAfter: kioskReturn(doc), toStart } : {}),
      state: collectState,
      watch: (fn) => { watchers.add(fn); return () => { watchers.delete(fn) } },
      retry: () => { void store() },
      exportAll: () => exportAll(),
      confirmExport: () => { if (allIn(exported)) { checked = new Set(exported); paint() } },
    },
  }
  let unmount: Unmount | null = null
  /** Everything this page says in the reader's language, as in bootFill. */
  const draw = (): void => {
    if (content) content.paint(lang)
    else paintLanguages(lang)
    markContent(main, doc, content)
    relabel(saveBtn, t('Save'))
    relabel(handBtn, t('Save responses…'))
    handBtn.title = t('Save the sealed responses as a file for the form\'s owner')
    handBtn.setAttribute('aria-label', handBtn.title)
    notices.replaceChildren()
    for (const words of said) notice(notices, words())
    status('')
    paint()
    redrawing = true
    try { unmount?.() } finally { redrawing = false }
    const shown = (): FillOpts => content ? { ...opts, doc: content.view() } : opts
    // a closed form has no one to start: its closed screen is the whole page
    unmount = starting && !current && !isClosed(doc, Date.now()) ? mountStart(main, {
      doc: content ? content.view() : doc,
      count: () => doc.sealed?.length ?? 0,
      canStart: () => collectState().next,
      watch: (fn) => { watchers.add(fn); return () => { watchers.delete(fn) } },
      start: () => {
        starting = false
        unmount?.()
        unmount = mountFill(main, shown())
        idle.reset()
        main.querySelector<HTMLElement>('.fm-fill-title')?.focus()
      },
    }) : mountFill(main, current ? { ...shown(), resume: current } : shown())
    held = null
    relabel(fullBtn, isFullscreen() ? t('Exit full screen') : t('Full screen'))
  }
  const idle = watchIdle({
    minutes: kioskIdle(doc),
    page,
    active: () => !starting && !current && !sealing && !isClosed(doc, Date.now()),
    expire: toStart,
  })
  fullBtn.onclick = () => { void toggleFullscreen() }
  document.addEventListener('fullscreenchange', () => relabel(fullBtn, isFullscreen() ? t('Exit full screen') : t('Full screen')))
  lang.onchange = () => {
    if (!pickLanguage(lang, content)) return
    if (content) document.title = content.view().title || document.title
    draw()
    lang.focus()
  }

  saveBtn.onclick = () => { void save(false) }
  riskBtn.onclick = () => exportAll()
  window.addEventListener('focus', () => {
    void recheck().catch((err) => {
      // could not look: nothing new is known about the file
      if (!(err instanceof LockBusyError)) { dirty = true; paint() }
    })
  })
  /** Every sealed response this window holds, in the file the owner already
   *  imports (a response is known by its id, so importing it twice adds it
   *  once). A download: it never touches the file Save writes to, and it
   *  proves nothing, so nothing stops being "not saved" because of it. */
  function exportAll(): void {
    if (!doc.sealed?.length) return
    downloadFile(encodeFileMany(doc.sealed), `${fileBase(doc.title)} responses${RESPONSE_FILE_EXT}`)
    exported = new Set(doc.sealed.map((e) => e.ct))
    status(t('Give that file to the form\'s owner. Only they can open what is in it.'))
    paint()
  }
  handBtn.onclick = () => exportAll()
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); void save(false) }
  })
  installShortcutKey(() => 'collector')
  window.addEventListener('beforeunload', (e) => {
    if (atRisk()) e.preventDefault()
  })

  if (frozen) said.push(NEWER)
  if (repaired.length) said.push(() => t('{n} damaged item(s) in this file were repaired on opening.', { n: repaired.length }))
  draw()
  main.querySelector<HTMLElement>('[data-kiosk-go]')?.focus()
  // what the browser kept comes back BEFORE old snapshots are pruned
  void keep().finally(() => { void pruneOld() })
  publish({
    format: FORMAT, version: APP_VERSION, mode: 'collector',
    get doc() { return doc },
    // the bytes a save would write: sealed responses, and no key to open them
    serialize: () => serializeFile(doc),
  })
}

// ───────────────────────────────────────────────────────────── the owner file

type Tab = 'build' | 'preview' | 'results'
const TABS: readonly Tab[] = ['build', 'preview', 'results']

function bootOwner(doc: FormDoc, repaired: string[], frozen: 'version' | undefined, fromStarter: boolean): void {
  document.getElementById('bento-splash')?.remove()
  const store = new Store(doc)
  if (frozen) store.readOnly = true

  const saves = new SaveQueue<FormDoc>({ getDocument: () => store.doc, getRevision: () => store.revision })

  // ─────────────────────────────────────────────────────────── chrome

  const root = h('div', 'fm-root')
  const bar = h('header', 'fm-bar')
  const title = h('span', 'fm-title')
  // the author's words: they take their own direction, whatever the chrome's
  title.dir = 'auto'
  const tablist = h('div', 'fm-tabs')
  tablist.setAttribute('role', 'tablist')
  tablist.setAttribute('aria-label', t('Views'))
  const statusLine = h('span', 'fm-status')
  statusLine.setAttribute('role', 'status')
  statusLine.setAttribute('aria-live', 'polite')
  const right = h('div', 'fm-right')
  // The bar is slides': the mark and the title, history, the insert tools in
  // the middle (the builder fills them), the views, then Save and the menu.
  const history = h('div', 'fm-history')
  const undoBtn = barButton(t('Undo'), ICON.undo(), t('Undo'), 'fm-icon-only')
  const redoBtn = barButton(t('Redo'), ICON.redo(), t('Redo'), 'fm-icon-only')
  history.append(undoBtn, redoBtn)
  const tools = h('div', 'fm-tools')
  const saveBtn = barButton(t('Save'), ICON.save(), t('Save'), 'fm-primary')
  const sendBtn = barButton(t('Send'), ICON.send(), t('Send this form…'))
  sendBtn.dataset.send = ''
  const menu = createMenu('', t('More'), { alignEnd: true, fill: () => fillMenu() })
  menu.trigger.classList.add('fm-bar-btn', 'fm-icon')
  menu.trigger.append(ICON.more())
  right.append(sendBtn, saveBtn, menu.root)
  const titleBtn = h('button', 'fm-title-btn')
  titleBtn.type = 'button'
  titleBtn.append(title)
  titleBtn.addEventListener('click', () => {
    show('build')
    const f = panels.querySelector<HTMLInputElement>('[data-k="form|title"]')
    f?.focus()
    f?.select()
  })
  const barTips: Array<() => void> = []
  const tipFor = (b: HTMLElement, text: string): void => { barTips.push(attachTooltip(b, text, { placement: 'bottom' })) }
  bar.append(brand(), titleBtn, history, tools, tablist, statusLine, right)
  const notices = h('div', 'fm-notices')
  const panels = h('div', 'fm-panels')
  root.append(bar, notices, panels)
  document.getElementById('app')!.replaceChildren(root)

  let statusTimer = 0
  const status = (text: string, ms = 5000): void => {
    statusLine.textContent = text
    window.clearTimeout(statusTimer)
    if (text) statusTimer = window.setTimeout(() => { statusLine.textContent = '' }, ms)
  }

  // ─────────────────────────────────────────────────────────── tabs

  const tabLabel = (tab: Tab): string => {
    if (tab === 'build') return t('Build')
    if (tab === 'preview') return t('Preview')
    const n = responseList(store.doc).length
    return n ? t('Results ({n})', { n }) : t('Results')
  }
  const tabBtn = {} as Record<Tab, HTMLButtonElement>
  const panel = {} as Record<Tab, HTMLElement>
  for (const tab of TABS) {
    const b = h('button', 'fm-tab')
    b.type = 'button'
    b.dataset.icon = tab === 'build' ? 'build' : tab === 'preview' ? 'eye' : 'chart'
    b.id = `fm-tab-${tab}`
    b.dataset.tab = tab
    b.setAttribute('role', 'tab')
    b.setAttribute('aria-controls', `fm-panel-${tab}`)
    b.onclick = () => show(tab)
    tabBtn[tab] = b
    tablist.append(b)
    const p = h('section', 'fm-panel')
    p.id = `fm-panel-${tab}`
    p.setAttribute('role', 'tabpanel')
    p.setAttribute('aria-labelledby', b.id)
    p.hidden = true
    panel[tab] = p
    panels.append(p)
  }
  // The tablist pattern: one tab stop, arrows move AND activate.
  tablist.addEventListener('keydown', (e) => {
    const at = TABS.indexOf((e.target as HTMLElement).dataset?.tab as Tab)
    if (at < 0) return
    const rtl = getComputedStyle(tablist).direction === 'rtl'
    let to = -1
    if (e.key === 'ArrowRight') to = at + (rtl ? -1 : 1)
    else if (e.key === 'ArrowLeft') to = at + (rtl ? 1 : -1)
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = TABS.length - 1
    if (to === -1) return
    e.preventDefault()
    const tab = TABS[(to + TABS.length) % TABS.length]
    show(tab)
    tabBtn[tab].focus()
  })

  let active: Tab | null = null
  let unmount: Unmount | null = null

  /** What Results is filtered to: view state of this window, never saved.
   *  Both exports apply it, the CSV and the bento/dash hand-off alike. */
  let resultsFilter: ResultsFilter = {}
  const resultsOpts = {
    store,
    importTexts: (texts: string[]) => importTexts(texts),
    exportCSV: (filter?: ResultsFilter): void => {
      // The BOM is what makes spreadsheet apps read the file as UTF-8.
      downloadFile('﻿' + toCSV(store.doc, filter ?? resultsFilter), `${fileBase(store.doc.title)} responses.csv`)
    },
    get filter(): ResultsFilter { return resultsFilter },
    onFilter: (f: ResultsFilter): void => { resultsFilter = f },
    scoreOf: (r: Response) => scoreAnswers(store.doc, r.answers),
    saveScoreReport: (r: Response): void => {
      const s = scoreAnswers(store.doc, r.answers)
      if (!s) return
      const at = Number.isFinite(r.at) ? new Date(r.at) : null
      const stamp = at ? `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}${String(at.getMinutes()).padStart(2, '0')}${String(at.getSeconds()).padStart(2, '0')}` : r.rid.slice(-6)
      downloadFile(scoreReportHtml(store.doc, r, s), `${fileBase(store.doc.title)} score report ${stamp}.html`)
    },
  }

  /** What a respondent would hold right now. Preview shows THAT document, not
   *  the owner file: an answer key that does not travel is not in it either. */
  const previewDoc = (): FormDoc =>
    respondentCopy(store.doc) ?? (JSON.parse(JSON.stringify(store.doc)) as FormDoc)

  const mount = (tab: Tab): void => {
    unmount?.()
    unmount = null
    const into = panel[tab]
    into.replaceChildren()
    if (tab === 'build') unmount = mountBuilder(into, { store, tools, translate: () => openTranslate({ store, status }) })
    else if (tab === 'preview') {
      // opened afresh, it shows the form as set, not as it was last tried here
      forgetView(store.doc.docId)
      unmount = mountDevicePreview(into, (screen, narrow) => mountFill(screen, { ...fillOpts(previewDoc(), true), narrow }))
    }
    else unmount = mountResults(into, resultsOpts)
  }

  function show(tab: Tab): void {
    if (active === tab) return
    active = tab
    for (const k of TABS) {
      const on = k === tab
      tabBtn[k].setAttribute('aria-selected', String(on))
      tabBtn[k].tabIndex = on ? 0 : -1
      tabBtn[k].classList.toggle('on', on)
      panel[k].hidden = !on
      if (!on) panel[k].replaceChildren()
    }
    mount(tab)
  }

  /** The bar's fixed words. Set here rather than where the bar is built, so a
   *  change of language can set them again. */
  const paintLabels = (): void => {
    tablist.setAttribute('aria-label', t('Views'))
    relabel(undoBtn, t('Undo'))
    relabel(redoBtn, t('Redo'))
    relabel(saveBtn, t('Save'))
    relabel(sendBtn, t('Send this form…'))
    const sendWord = sendBtn.querySelector('.fm-label')
    if (sendWord) sendWord.textContent = t('Send')
    menu.trigger.title = ''
    menu.trigger.setAttribute('aria-label', t('More'))
    for (const off of barTips.splice(0)) off()
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    tipFor(undoBtn, `${t('Undo')} (${mac ? '⌘Z' : 'Ctrl+Z'})`)
    tipFor(redoBtn, `${t('Redo')} (${mac ? '⇧⌘Z' : 'Ctrl+Y'})`)
    tipFor(saveBtn, `${t('Save')} (${mac ? '⌘S' : 'Ctrl+S'})`)
    tipFor(sendBtn, t('Send this form…'))
    tipFor(titleBtn, t('Rename the form'))
    tipFor(menu.trigger, t('More'))
  }

  const paintChrome = (): void => {
    title.textContent = store.doc.title || t('Untitled form')
    // neutral while sealed, like the saved file's own <title> and its file name
    const name = isBodySealed() ? 'bento/form' : `${store.doc.title || t('Untitled form')} · bento/form`
    document.title = `${store.dirty ? '• ' : ''}${name}`
    for (const tab of TABS) {
      const b = tabBtn[tab]
      const text = tabLabel(tab)
      if (b.lastChild?.textContent !== text || !b.firstChild) b.replaceChildren(glyph(b.dataset.icon ?? '', 15), h('span', '', text))
      // the words can be hidden at narrow widths (styles.css): the name stays
      if (b.getAttribute('aria-label') !== text) b.setAttribute('aria-label', text)
    }
    undoBtn.disabled = store.readOnly || !store.canUndo()
    redoBtn.disabled = store.readOnly || !store.canRedo()
    saveBtn.disabled = !!frozen
    saveBtn.classList.toggle('fm-dirty', store.dirty)
  }
  store.on('doc', () => {
    paintChrome()
    // the preview is a copy taken when the tab opened; a change under it
    // (undo from the bar, a replaced document) makes that copy stale
    if (active === 'preview') mount('preview')
  })
  store.on('dirty', paintChrome)

  // ─────────────────────────────────────────────────────────── the key
  //
  // An owner file holds the key pair its responses are sealed to. A file with
  // none (a fresh starter) gets one minted here. Minting is not an edit, so it
  // must not mark an untouched form unsaved; but the key IS something only a
  // save keeps, so the moment a copy sealed to it leaves this window the file
  // is marked unsaved (see saveForRespondents).

  /** true while this window holds a key that no saved file holds yet */
  let keyUnsaved = false
  let minting: Promise<boolean> | null = null
  const ensureKey = (): Promise<boolean> => {
    if (store.doc.collect?.pub && store.doc.collect.priv) return Promise.resolve(true)
    if (store.readOnly) return Promise.resolve(false)
    minting ??= mintCollectKey().then(
      (key) => {
        const wasDirty = store.dirty
        store.commit(() => { store.doc.collect = { v: 1, pub: key.pub, priv: key.priv } }, { undoable: false })
        if (!wasDirty) store.setDirty(false)
        keyUnsaved = true
        minting = null
        return true
      },
      () => {
        minting = null
        notice(notices, t('This browser could not make the key that seals answers, so this form cannot collect yet.'))
        return false
      },
    )
    return minting
  }

  // ─────────────────────────────────────────────────────────── saving

  /** false until this document is known to be in a file: a starter's recovery
   *  snapshot is keyed by a docId no later window will ever ask for. */
  let onDisk = !fromStarter

  const doSave = async (quiet = false): Promise<void> => {
    if (frozen) { status(t('This file is open read-only; it is not saved over.')); return }
    let outcome
    try {
      outcome = await saves.run(
        () => { if (!quiet) status(t('Saving…')) },
        (snapshot) => saveFile(snapshot),
      )
    } catch (err) {
      status(t('Could not save: {why}', { why: (err as Error)?.message ?? String(err) }))
      return
    }
    if (!outcome || outcome.value === 'cancelled') { if (!quiet) status(''); return }
    onDisk = true
    if (outcome.doc.collect?.priv) keyUnsaved = false
    // Clear the unsaved mark only if the bytes written are still the form: a
    // response imported while the write was in flight is not in the file.
    if (outcome.isCurrent()) store.setDirty(false)
    void clearRecovery(store.doc.docId)
    // a save is a checkpoint in Version history; the quiet ones are spaced out
    versions.keep(!quiet)
    if (!quiet) status(outcome.value === 'downloaded' ? t('Downloaded an updated copy') : t('Saved'))
  }

  /** The name a plain copy is offered under: the kernel's, except while this
   *  file is sealed, when the kernel's is neutral and the copy keeps its title. */
  const copyName = (copy: FormDoc, suffix: string): string =>
    isBodySealed() ? `${fileBase(copy.title).replace(/\s+/g, '_')}-${suffix}.bento.html` : suggestedFileName(copy, suffix)

  /** Write an export. The picked handle is NEVER kept (writeUpdatedFileAs's
   *  default): if it were, the next ⌘S would write the owner file, private
   *  key and responses included, over the copy that was just sent out. */
  const writeCopy = async (copy: FormDoc, suffix: string, done: string, plain = false): Promise<boolean> => {
    try {
      // serializeAuto follows the held password. `plain` is for the one copy
      // that must not: the form copy, which other people have to open.
      const html = plain ? serializeFile(copy) : await serializeAuto(copy)
      // While the owner file is sealed the kernel suggests a neutral file name;
      // a plain copy carries its title anyway, so it keeps a name of its own.
      const suggestedName = plain && isBodySealed() ? copyName(copy, suffix) : undefined
      const ok = await writeUpdatedFileAs(html, copy, { suffix, suggestedName })
      if (ok) status(done, 9000)
      return ok
    } catch (err) {
      status(t('Could not save: {why}', { why: (err as Error)?.message ?? String(err) }))
      return false
    }
  }

  const saveForRespondents = async (): Promise<boolean> => {
    if (!(await ensureKey()) && !store.doc.collect?.pub) { status(t('This form has no key to seal answers with.')); return false }
    const copy = respondentCopy(store.doc)
    if (!copy) { status(t('This form has no key to seal answers with.')); return false }
    // NEVER under the owner's password, and never carrying it: respondents
    // must be able to open this file, and it holds nothing the password guards.
    const ok = await writeCopy(copy, 'form', t('Form copy saved. Send that file to the people who should answer.'), true)
    if (ok && keyUnsaved) {
      // Answers to that copy can only be opened with the key in THIS window.
      store.setDirty(true)
      status(t('Form copy saved. Now save this file too: it holds the key that opens the answers.'), 12000)
    }
    return ok
  }

  /** The collector: like the form copy, always plain (a protected owner file's
   *  password must never be needed, or known, on a collecting device). */
  const saveCollector = async (): Promise<boolean> => {
    const copy = (await ensureKey()) || store.doc.collect?.pub ? collectorCopy(store.doc) : null
    if (!copy) { status(t('This form has no key to seal answers with.')); return false }
    const ok = await writeCopy(copy, 'collector', t('Collector saved. Open that file on the device people will use.'), true)
    if (ok && keyUnsaved) {
      store.setDirty(true)
      status(t('Collector saved. Now save this file too: it holds the key that opens the answers.'), 12000)
    }
    return ok
  }

  // ─────────────────────────────────────────────────────────── send (share.ts)

  const openSend = (): void => {
    const sheet = openShareSheet({
      doc: () => store.doc,
      ensureKey,
      fingerprint,
      copyName: () => copyName(store.doc, 'form'),
      protectedOwner: () => isBodySealed(),
      saveForm: saveForRespondents,
      saveCollector,
      keyUnsaved: () => keyUnsaved,
      // the message names this key: answers sealed to it open only with a saved key
      keyShared: () => { if (keyUnsaved) store.setDirty(true) },
      goTo: (tab) => { sheet.close(); show(tab); tabBtn[tab].focus() },
    })
  }
  sendBtn.onclick = openSend

  const duplicate = (): Promise<void> => duplicateFrom(store.doc)

  /** Another owner file holding `src`'s questions (the open form's, or a
   *  draft's) under a new identity and a new key. */
  const duplicateFrom = async (src: FormDoc): Promise<void> => {
    const copy = duplicateAsNew(src)
    try {
      const key = await mintCollectKey()
      copy.collect = { v: 1, pub: key.pub, priv: key.priv }
    } catch {
      status(t('This browser could not make a key for the new form.'))
      return
    }
    // Another OWNER file (it has a private key): it goes through the
    // encryption-aware path, so a duplicate of a protected form is written
    // under the same password, as the other apps' identity forks are.
    await writeCopy(copy, 'copy', isBodySealed()
      ? t('New form saved with the same password. Open that file to use it; you are still in the original.')
      : t('New form saved. Open that file to use it; you are still in the original.'))
  }

  /** A template from the gallery: a NEW owner file, like a duplicate (its own
   *  docId and a key minted the same way), never the open form. It is written
   *  without this file's password: it holds nothing that password guards. */
  const fromTemplate = async (doc: FormDoc): Promise<void> => {
    try {
      const key = await mintCollectKey()
      doc.collect = { v: 1, pub: key.pub, priv: key.priv }
    } catch {
      status(t('This browser could not make a key for the new form.'))
      return
    }
    try {
      const ok = await writeUpdatedFileAs(serializeFile(doc), doc, { suggestedName: `${fileBase(doc.title).replace(/\s+/g, '_')}.bento.html` })
      if (ok) {
        status(isBodySealed()
          ? t('New form "{title}" saved, without this file\'s password. Open that file to use it; you are still in this one.', { title: doc.title })
          : t('New form "{title}" saved. Open that file to use it; you are still in this one.', { title: doc.title }), 9000)
      }
    } catch (err) {
      status(t('Could not save: {why}', { why: (err as Error)?.message ?? String(err) }))
    }
  }
  const templates = (): void => openGallery((doc) => { void fromTemplate(doc) }, menu.trigger)
  // A fresh starter says where the templates are, once.
  if (fromStarter && !frozen) {
    notice(notices, t('This is a sample form. Change it, or start from a template.'), { label: t('Start from a template…'), run: templates })
  }

  // ─────────────────────────────────────────────────────────── responses

  const importTexts = async (texts: string[]): Promise<ImportReport> => {
    const report: ImportReport = { added: 0, updated: 0, duplicate: 0, rejected: 0 }
    const priv = store.doc.collect?.priv
    const docId = store.doc.docId
    const read: Response[] = []
    for (const text of texts) {
      // a collector file handed back whole is read as text, never as a page
      const envelopes = looksLikeHtml(text) ? envelopesFromFileText(text, docId) : readEnvelopes(text)
      for (const env of envelopes) {
        // What comes out of an envelope is data from a stranger: opened with
        // this form's key only, then judged as a response, or counted rejected.
        const payload = priv && !store.readOnly ? await openEnvelope(env, { docId, priv }) : null
        const r = payload === null ? null : readResponse(store.doc, payload)
        if (r) read.push(r)
        else report.rejected++
      }
    }
    if (!read.length) return report
    const apply = (): void => {
      const taken = new Set<string>()
      for (const r of read) {
        const how = acceptResponse(store.doc, r)
        report[how]++
        if (how !== 'duplicate') taken.add(r.rid)
      }
      // said of what is in the file now, not of what was sent
      const stray = [...taken].reduce((n, rid) => n + strayAnswers(store.doc, store.doc.responses![rid]), 0)
      if (stray) report.stray = stray
    }
    // One commit per import, and none at all when nothing changed: importing
    // the same file twice must not mark the form unsaved.
    const probe = JSON.parse(JSON.stringify({ responses: store.doc.responses ?? {} })) as FormDoc
    let changes = 0
    for (const r of read) if (acceptResponse(probe, r) !== 'duplicate') changes++
    if (changes) store.commit(apply, { undoable: false })
    else report.duplicate += read.length
    if (report.added) password.responseArrived()
    return report
  }

  const reportText = (r: ImportReport): string => {
    const parts: string[] = []
    if (r.added) parts.push(t('{n} added', { n: r.added }))
    if (r.updated) parts.push(t('{n} updated', { n: r.updated }))
    if (r.duplicate) parts.push(t('{n} already here', { n: r.duplicate }))
    if (r.stray) parts.push(strayWords(r.stray))
    if (r.rejected) parts.push(t('{n} not for this form or unreadable', { n: r.rejected }))
    return parts.length ? parts.join(' · ') : t('No responses found in that.')
  }

  // A response file dropped anywhere on the owner window. The results view's
  // own drop target, if it has one, gets the event first and prevents this.
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault() })
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return
    const handled = e.defaultPrevented
    // never let the browser navigate away from an unsaved form to a dropped file
    e.preventDefault()
    if (handled) return
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.size <= MAX_COLLECTOR_FILE_CHARS)
    if (!files.length) return
    void Promise.all(files.map((f) => f.text().catch(() => ''))).then(async (texts) => {
      show('results')
      status(reportText(await importTexts(texts)), 9000)
    })
  })

  // ─────────────────────────────────────────────────────────── JSON

  /** The document as a tool should be handed it: no private key, no answers. */
  const forClipboard = (): FormDoc => {
    const out = JSON.parse(JSON.stringify(store.doc)) as FormDoc
    delete out.responses
    delete out.collab
    if (out.collect) out.collect = { v: 1, pub: out.collect.pub }
    return out
  }

  /**
   * A document from OUTSIDE the file (pasted JSON, a recovery snapshot) on its
   * way into the open form. It must be a readable owner-side form. It never
   * brings its own identity, key or responses: store.replaceDoc keeps the open
   * file's, so pasted JSON cannot repoint this form at another key.
   */
  const gate = (json: string): FormDoc | null => {
    const res = parseDoc(json)
    if (!res.ok || res.frozen || !isOwnerFile(res.doc)) return null
    return res.doc
  }

  const replaceFromJson = (): void => {
    const body = h('div', 'fm-dialog')
    const ta = h('textarea', 'fm-json')
    ta.rows = 12
    ta.spellcheck = false
    ta.placeholder = '{ "format": "bento/form", … }'
    ta.setAttribute('aria-label', t('Form JSON'))
    const problem = h('p', 'fm-dialog-problem')
    problem.setAttribute('role', 'alert')
    body.append(
      h('p', '', t('The questions are replaced. The responses already collected and this form\'s key stay as they are.')),
      ta, problem,
    )
    const cancel = h('button', 'fm-bar-btn', t('Cancel'))
    cancel.type = 'button'
    const ok = h('button', 'fm-bar-btn fm-primary', t('Replace'))
    ok.type = 'button'
    const d = createDialog({ title: t('Replace this form from JSON'), content: body, actions: [cancel, ok] })
    cancel.onclick = () => d.close()
    ok.onclick = () => {
      const next = gate(ta.value)
      if (!next) { problem.textContent = t('That is not a bento/form document.'); return }
      d.close()
      store.replaceDoc(next)
      status(t('Form replaced. Undo brings the old one back.'))
    }
    d.open()
    ta.focus()
  }

  // ─────────────────────────────────────────────────────────── version history

  const versions = versionHistory({ store, gate, status })

  // ─────────────────────────────────────────────────────────── the password

  const password = passwordFeature({
    docId: () => store.doc.docId,
    readOnly: () => store.readOnly,
    notices,
    changed: (say) => {
      // whatever the browser kept is not this file any more (and is deleted
      // when a password is set), so leaving asks first
      keptRevision = -1
      store.setDirty(true)
      paintChrome()
      status(say, 9000)
    },
  })

  /** The responses as bento/dash document JSON, or null (and a reason on the
   *  status line) when there are none to hand over. */
  function dashJson(): string | null {
    if (!counted(store.doc, resultsFilter).length) { status(t('There are no responses to hand to bento/dash yet.')); return null }
    return JSON.stringify(toDashDoc(store.doc, resultsFilter))
  }

  // ─────────────────────────────────────────────────────────── the menu

  function fillMenu(): void {
    menu.menu.replaceChildren()
    const locked = store.readOnly
    menu.item(t('Send this form…'), openSend, { hint: t('Save the copy to send, and see how the answers come back') })
    menu.item(t('Save form for respondents…'), () => { void saveForRespondents() }, {
      hint: t('The copy people fill in: no key, no answers'), off: locked && !store.doc.collect?.pub,
    })
    menu.item(t('Save collector for one shared device…'), () => { void saveCollector() }, {
      hint: t('One device, many people: it cannot read what it collects'), off: locked && !store.doc.collect?.pub,
    })
    menu.item(t('Duplicate as new form…'), () => { void duplicate() }, { hint: t('The same questions, a new identity, no answers') })
    menu.item(t('New form from template…'), templates, { hint: t('A ready-made form, written to a new file') })
    menu.item(t('Print blank form…'), () => printSheet(blankSheet(store.doc)), { hint: t('Every question, to answer on paper') })
    menu.item(t('Translate…'), () => openTranslate({ store, status }), { hint: t('The form in other languages, for people to answer in theirs') })
    versions.menuItem(menu)
    menu.separator()
    password.menuItems(menu)
    menu.separator()
    menu.item(t('Copy document JSON'), () => {
      const json = JSON.stringify(forClipboard(), null, 2)
      if (!navigator.clipboard) { status(t('The browser did not allow copying.')); return }
      navigator.clipboard.writeText(json).then(
        () => status(t('Form JSON copied (without the key or the answers)')),
        () => status(t('The browser did not allow copying.')),
      )
    })
    menu.item(t('Replace from JSON…'), () => replaceFromJson(), { off: locked })
    menu.item(t('Draft with AI…'), () => openAiDraft({ store, status, saveAsNew: duplicateFrom, opener: menu.trigger }), {
      hint: t('Any chat assistant. This file sends nothing anywhere.'), off: locked,
    })
    menu.separator()
    // The typed hand-off to bento/dash (dashdoc.ts). Refused, not just greyed,
    // when there is nothing to hand over: the handler is also reachable late.
    const none = counted(store.doc, resultsFilter).length === 0
    const dashHint = none ? t('There are no responses yet') : t('A workbook of the answers, with typed columns')
    menu.item(t('Copy responses for bento/dash'), () => {
      const json = dashJson()
      if (json === null) return
      if (!navigator.clipboard) { status(t('The browser did not allow copying.')); return }
      navigator.clipboard.writeText(json).then(
        () => status(t('Copied. In bento/dash, use Replace from JSON.'), 9000),
        () => status(t('The browser did not allow copying.')),
      )
    }, { hint: dashHint, off: none })
    menu.item(t('Save responses as a bento/dash data file…'), () => {
      const json = dashJson()
      if (json !== null) downloadFile(json, `${fileBase(store.doc.title)} responses.bento-dash.json`)
    }, { hint: dashHint, off: none })
    menu.separator()
    const labels: Record<ThemeChoice, string> = {
      auto: t('Theme: match the system'), light: t('Theme: light'), dark: t('Theme: dark'),
    }
    for (const c of THEME_CHOICES) menu.item(labels[c], () => { setTheme(c) }, { selected: c === themeChoice() })
    menu.separator()
    // the item is hidden with its menu: the sheet hands focus back to More, not to the page
    menu.item(t('Keyboard shortcuts'), () => { menu.trigger.focus(); openShortcuts(active ?? 'build') }, { hint: t('Or press ? outside a text field') })
    menu.separator()
    // Each language is named in itself, so the row is readable to the person
    // who needs it; the heading says what the rows are.
    menu.menu.append(h('div', 'fm-menu-heading', t('Language')))
    for (const c of localeChoices()) {
      const row = menu.item(c.label, () => chooseLanguage(c.code), { selected: c.code === locale() })
      row.lang = c.code
      row.dataset.lang = c.code
    }
  }

  /** The chrome is built in the reader's language, so it is drawn again: the
   *  bar's words, and the view that is showing. The document is not touched. */
  function chooseLanguage(code: string): void {
    if (code === locale()) return
    setLocale(code)
    applyDirection()
    paintLabels()
    paintChrome()
    if (active) mount(active)
  }

  // ─────────────────────────────────────────────────────────── keys

  undoBtn.onclick = () => store.undo()
  redoBtn.onclick = () => store.redo()
  saveBtn.onclick = () => { void doSave() }

  /** Whether the browser has an undo of its own there. A list, a tick box, a
   *  switch, a slider or a colour has none, so ⌘Z there is the form's. */
  const NO_UNDO = ['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file', 'image']
  const inTextField = (el: EventTarget | null): boolean => {
    const n = el as HTMLElement | null
    if (!n) return false
    // only where the form is built: in Preview and Results a tick is an answer or
    // a filter, and undoing an edit from there would change what nobody is looking at
    const building = active === 'build' && !n.closest('[role="dialog"], dialog')
    if (!building) return n.tagName === 'SELECT' || n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.isContentEditable
    if (n instanceof HTMLInputElement) return !NO_UNDO.includes(n.type)
    return n.tagName === 'TEXTAREA' || n.isContentEditable
  }
  installShortcutKey(() => active ?? 'build')
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return
    const key = e.key.toLowerCase()
    if (key === 's') {
      e.preventDefault()
      void doSave()
    } else if (key === 'z' || key === 'y') {
      // inside a text field ⌘Z is the field's own undo
      if (inTextField(e.target)) return
      e.preventDefault()
      if (key === 'y' || e.shiftKey) store.redo()
      else store.undo()
    }
  })

  // ─────────────────────────────────────────────────────────── recovery
  //
  // An imported response is in memory and, until the next save, nowhere else.
  // The recovery snapshot (IndexedDB, keyed by docId) keeps it across a closed
  // tab; where the browser can rewrite the file itself, the file is quietly
  // kept current instead.

  let autosaveTimer = 0
  /** the revision the recovery snapshot holds, when one was really stored */
  let keptRevision = -1
  const autosave = (): void => {
    window.clearTimeout(autosaveTimer)
    autosaveTimer = window.setTimeout(() => {
      if (store.readOnly || !store.dirty) return
      if (hasFileHandle()) { void doSave(true); return }
      // never a sealed form's plaintext into IndexedDB (PLATFORM §4)
      if (isBodySealed()) return
      const revision = store.revision
      void putRecovery(store.doc).then((stored) => { if (stored) keptRevision = revision })
      versions.keep(false)
    }, 2500)
  }
  store.on('doc', autosave)
  store.on('dirty', autosave)
  // this browser has no room for a recovery copy: said once, and it goes when one is kept
  let noCopy: HTMLElement | undefined
  noticeRecovery({
    docId: () => store.doc.docId,
    show: (kind) => { noCopy = notice(notices, kind === 'too-large' ? t('This document is too large for a recovery copy in this browser. Save the file to keep your changes.') : t('There is no room for a recovery copy on this device. Save the file to keep your changes.')); noCopy.setAttribute('role', 'status') },
    hide: () => noCopy?.remove(),
  })
  // Ask before leaving when something would really be lost: unsaved, and not
  // in a recovery snapshot a later window could find.
  window.addEventListener('beforeunload', (e) => {
    if (store.dirty && !store.readOnly && (!onDisk || keptRevision !== store.revision)) e.preventDefault()
  })
  void pruneOld()
  // A SEALED FORM IS NEVER OFFERED A PLAINTEXT COPY, and one an unprotected
  // session left for this docId is deleted (PLATFORM §4).
  if (isBodySealed()) { void clearRecovery(store.doc.docId); versions.purge() }
  else if (!store.readOnly && !fromStarter) void checkRecovery()
  if (!store.readOnly && !fromStarter) onLateRecovery((snap, opened) => { if (snap.docId === store.doc.docId) return checkRecovery(snap, opened as FormDoc) })

  /** `late`: a copy that could not be read when the form was opened, as `opened` */
  async function checkRecovery(late?: Snapshot, opened?: FormDoc): Promise<void> {
    const snap = late ?? await getRecovery(store.doc.docId, store.doc)
    if (!snap) return
    const recovered = gate(snap.json)
    if (!recovered) return
    const file = opened ?? store.doc
    if (docContentKey(recovered, { collab: 'capability' }) === docContentKey(file, { collab: 'capability' })) return
    const extra = responseList(recovered).filter((r) => !Object.hasOwn(file.responses ?? {}, r.rid)).length
    notice(
      notices,
      extra > 0
        ? t('This browser kept {n} response(s) that are not in this file.', { n: extra })
        : t('This browser kept a different version of this form than the file holds.'),
      { label: t('Restore'), run: () => restore(recovered) },
    )
  }

  /** Bring a recovery snapshot back. The questions go through replaceDoc
   *  (undoable; the store keeps the live key and responses), then the
   *  snapshot's responses are merged in one by one, judged like any import. */
  function restore(recovered: FormDoc): void {
    const theirs = Object.values(recovered.responses ?? {})
    const theirKey = recovered.collect
    store.replaceDoc(recovered)
    store.commit(() => {
      // A key minted in this window and never saved cannot be the one any
      // copy was sealed to; the snapshot's key may be.
      if (keyUnsaved && theirKey?.pub && theirKey.priv) {
        store.doc.collect = theirKey
        keyUnsaved = false
      }
      for (const raw of theirs) {
        const r = readResponse(store.doc, raw)
        if (!r) continue
        if (raw.test === true) r.test = true
        acceptResponse(store.doc, r)
      }
    }, { undoable: false })
    status(t('Restored. Save to keep it in the file.'))
  }

  // ─────────────────────────────────────────────────────────── go

  paintLabels()
  if (frozen) notice(notices, NEWER())
  if (repaired.length) notice(notices, t('{n} damaged item(s) in this file were repaired on opening.', { n: repaired.length }))
  paintChrome()
  show('build')
  void ensureKey()

  // The scripting surface (PLATFORM §7). `doc` is the live document, key
  // and responses included; the clipboard copy is the one that leaves them out.
  publish({
    format: FORMAT,
    version: APP_VERSION,
    get doc() { return store.doc },
    // `serialize()` is the PLAIN path, so on a protected form it throws rather
    // than hand a script the answers unencrypted inside bytes that look like a
    // save. `serializeAuto()` is the bytes a save writes, as in the other apps.
    serialize: () => {
      if (isBodySealed()) throw new Error('bento/form: this form is password-protected, and serialize() is the unencrypted path. Use serializeAuto() for the bytes a save writes.')
      return serializeFile(store.doc)
    },
    serializeAuto: () => serializeAuto(store.doc),
    get sealed() { return isBodySealed() },
    loadDoc: (json: string | object): boolean => {
      const next = gate(typeof json === 'string' ? json : JSON.stringify(json))
      if (!next || store.readOnly) return false
      store.replaceDoc(next)
      return true
    },
    respondentCopy: () => respondentCopy(store.doc),
    collectorCopy: () => collectorCopy(store.doc),
    // the form copy as a whole file, for tests and scripts
    serializeCopy: (): string | null => {
      const copy = respondentCopy(store.doc)
      return copy ? serializeFile(copy) : null
    },
    serializeCollector: (): string | null => {
      const copy = collectorCopy(store.doc)
      return copy ? serializeFile(copy) : null
    },
    importResponses: (texts: string[]) => importTexts(texts),
    // what Export CSV would write: the filter Results shows applies
    toCSV: () => toCSV(store.doc, resultsFilter),
    // the language engine, so `bento.i18n.setLocale('x-pseudo')` can audit
    i18n: i18nApi,
    // the counted responses as a bento/dash document (dashdoc.ts)
    toDashDoc: () => toDashDoc(store.doc, resultsFilter),
  })
}

// ───────────────────────────────────────────────────────────── boot
//
// Last in the file on purpose: the constants above are module-level `const`s,
// and a boot that ran before them would read them uninitialised.

const embedded = readEmbeddedDoc() ?? ''

/** Boot what a file holds, plain or just decrypted. `sealedWith` is the
 *  password that opened it, held from here on by a file that saves itself. */
function openText(text: string, sealedWith?: string): void {
  const res = parseDoc(text)
  if (res.ok) {
    if (res.doc.copy === 'form') bootFill(res.doc, res.frozen)
    else {
      // held by the kernel BEFORE a file that saves itself boots, so its first
      // autosave already knows not to keep a copy, and every save stays
      // encrypted. (This app never writes a collector that way; one that was
      // is still kept as it was found.)
      if (sealedWith !== undefined) setEncryptionPassword(sealedWith)
      if (isOwnerFile(res.doc)) bootOwner(res.doc, res.repaired, res.frozen, false)
      else bootCollector(res.doc, res.repaired, res.frozen)
    }
  }
  // THE ONLY path to the starter: a shell with nothing in it. Never an
  // envelope's plaintext: an empty form would sit one save away from
  // overwriting the encrypted one.
  else if (res.err === 'empty' && sealedWith === undefined) bootOwner(starterDoc(), [], undefined, true)
  else refuse(res.detail || t('The form inside this file is empty.'))
}

const envelope = parseEnvelope(embedded)
if (envelope?.kdf) {
  // Sealed to a document key, not a password: no password opens it, and this
  // build has no other way in. Refused rather than asked for one forever.
  refuse(t('This form is sealed in a way this version of bento/form cannot open.'))
} else if (envelope) {
  // A password-protected form (docs/PLATFORM.md §4). The shell's loader looks
  // for `window.bento` to know the app started, and a form waiting at its gate
  // has no document to publish: `locked` is the suite's shape for that.
  publish({ format: FORMAT, version: APP_VERSION, locked: true })
  passwordGate(envelope, (json, pass) => openText(json, pass))
} else openText(embedded)
