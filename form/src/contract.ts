// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The seams between the modules of bento/form: what the pure modules export,
// and what the three views take from the boot code. Types only; nothing here
// runs.
//
//   logic.ts        visibility, validation, scoring          (pure)
//   seal.ts         the sealed response envelope             (WebCrypto)
//   results.ts      summaries and CSV                        (pure)
//   collectorfile.ts  the envelopes inside a collector file  (pure)
//   dashdoc.ts      the responses as a bento/dash document   (pure)
//   lang.ts         content languages: pick, resolve, edit   (pure)
//   fill.ts         fill mode: the form people answer        (DOM)
//   builder.ts      the owner's editor                       (DOM)
//   resultsview.ts  the owner's results                      (DOM)
//   main.ts         boot, save, the bar, the three tabs      (DOM + kernel)

import type { Answers, FormDoc, Item, Response } from './model.ts'
import type { Store } from './store.ts'

// ───────────────────────────────────────────────────────────────── logic.ts
//
//   visibleIds(doc, answers): Set<string>
//       ids of the pages AND items shown for these answers. A condition on a
//       hidden or unanswered question is false (except `empty`, which is true).
//       A page off the respondent's path (pathOf) is hidden, and so is every
//       item on it: its answers are dropped by cleanAnswers and not validated.
//   pathOf(doc, answers): string[]
//       the page ids visited, in order. Start at the first shown page; after
//       page P apply P.jumps in order (the first whose `if` holds), then
//       P.next, then the next page. A destination that is not a LATER page
//       (P itself, an earlier page, a missing one) is ignored and the next
//       rule decides, so no loop is possible. 'submit' ends the path. A
//       destination whose own showIf fails passes on to the next shown page.
//   endingFor(doc, answers): Ending | undefined
//       the first of doc.endings whose showIf holds (absent = always),
//       reading only answers on the path; undefined = settings.confirm.
//   cleanAnswers(doc, answers): Answers
//       only answers to visible questions, of the right type for their item,
//       with unknown option ids removed and empty values dropped. For a choice
//       or multi with `other: true` whose answer holds OTHER_ID, the typed
//       text rides along under otherKey(item.id); otherwise that key is
//       dropped. A ranking is kept only as a full permutation; a matrix keeps
//       its known rows and columns.
//   otherText(item, answers): string | undefined
//       the text beside "Other" in a stored response, when "Other" is chosen.
//   validate(doc, answers): Problem[]
//       over visible questions only, in form order. A required matrix needs
//       every row answered. The time / email / url / phone checks are FORMAT
//       checks only: they never reach for the network.
//   score(doc, answers): Score | null
//       null when the quiz is off or the document carries no answer key.
//       A ranking and a matrix are never right: they have no key to match.
//       Each graded item's entry carries the feedback text for its outcome.
//   lint(doc): Lint[]
//       what the builder warns about: a question with no label, a choice,
//       ranking or matrix with fewer than two options, a matrix with no rows,
//       a condition naming a missing or LATER question; a recall token
//       naming a missing or LATER question (or the item itself); a hidden
//       field with no name, or a name another hidden field has; a text question
//       whose pattern fill mode will not use. Branching: a jump
//       or `next` to a missing page (flowMissing) or to this or an earlier
//       page (flowBack), a jump condition on a missing question
//       (flowCondMissing) or one after the page (flowCondLater), an ending
//       condition on a missing question (endingCondMissing, `item` = the
//       ending's id), and a page no path can reach (pageUnreachable, best
//       effort). Branching warnings name the page's id in `item`.
//       Calculations: a condition, `{{var:…}}` token or add map naming a
//       variable that is not there (varMissing), a variable nothing changes
//       (varUnused, `item` = the variable's id).
//   varsOf(doc, answers): Record<varId, number>
//       each variable's start plus what the answers ON THE PATH add: an
//       option's `add` when it is chosen (each ticked option of a multi),
//       `addYes` / `addNo`, and answer x `addAnswer` for a number, scale or
//       rating. Rounded to 12 significant digits.
//   storedVars(doc, answers): the same over a stored response, logic not re-run.
//   ratingMax(item): number         the top of a rating (1..max)
//   hasOther(item): boolean         whether the question offers "Other"

export type ProblemCode =
  | 'required' | 'tooLong' | 'notNumber' | 'tooSmall' | 'tooLarge' | 'badDate' | 'badOption'
  | 'badTime' | 'badEmail' | 'badUrl' | 'badPhone'
  /** "Other" is chosen and its text is empty */
  | 'otherEmpty'
  /** validation rules (rules.ts). multi: fewer than `minPick` / more than
   *  `maxPick` ticked. text / paragraph: shorter than `minLength`; does not
   *  match `pattern` (an unusable pattern is never reported). number: not a
   *  whole number when `integer`. date: before `minDate` / after `maxDate`. */
  | 'tooFew' | 'tooMany' | 'tooShort' | 'noMatch' | 'notInteger' | 'tooEarly' | 'tooLate'
  /** a signature that is neither a drawn path nor a typed name (attach.ts) */
  | 'badSignature'
  /** a file answer that is not one; a file of a type the question does not
   *  accept; a file over the question's size; files that together do not
   *  fit one sealed response (reported on the last file answered) */
  | 'badFile' | 'fileType' | 'fileTooLarge' | 'filesTooLarge'
export interface Problem { item: string; code: ProblemCode }

export interface ItemScore {
  got: number
  max: number
  right: boolean
  /** the author's feedbackRight / feedbackWrong for this outcome, trimmed;
   *  absent when they wrote none (or this copy does not carry it) */
  feedback?: string
}
export interface Score { got: number; max: number; per: Record<string, ItemScore> }

/** badPattern: a text question's `pattern` does not compile, or has a shape
 *  that could backtrack without bound; fill mode does not use it. */
export type LintCode = 'noLabel' | 'fewOptions' | 'noRows' | 'condMissing' | 'condLater' | 'condOption' | 'noQuestions' | 'badPattern'
  | 'flowMissing' | 'flowBack' | 'flowCondMissing' | 'flowCondLater' | 'endingCondMissing' | 'pageUnreachable'
  | 'varMissing' | 'varUnused'
  /** a recall token names a question that does not exist (or a text block) */
  | 'recallMissing'
  /** a recall token names a question that comes later, or the item itself */
  | 'recallLater'
  /** a hidden field has no usable name (`param`) */
  | 'noParam'
  /** a hidden field's name is already another hidden field's */
  | 'paramTaken'
export interface Lint { item?: string; code: LintCode }

// ───────────────────────────────────────────────────────────────── seal.ts
//
//   mintCollectKey(): Promise<{ pub: string; priv: string }>
//   seal(payload: SealedPayload, to: { docId: string; pub: string }): Promise<Envelope>
//   open(env: Envelope, key: { docId: string; priv: string }): Promise<unknown | null>
//       the parsed plaintext, or null for ANY failure (wrong form, wrong key,
//       tampered, malformed, oversize). Never throws.
//   encodeCode(env): string          one line of text a person can paste
//   encodeFile(env): string          the JSON text of a `.bento-response` file
//   encodeFileMany(envs): string     the same file holding many: a JSON array
//   readEnvelopes(text): Envelope[]  every envelope found in a pasted text or
//       a file's text: a file's JSON, one code, or several codes separated by
//       whitespace. Shape-checked; junk is skipped, never thrown on.
//   fingerprint(pub): Promise<string>  a short display hash of the collect key
//
// The envelope's shape check (isEnvelope) and its bounds live in model.ts: a
// collector file holds envelopes, so they are part of the format.

// ───────────────────────────────────────────────────────────────── collectorfile.ts
//
//   readCollectorFile(text, formId): { ok: true; envelopes; dropped } | { ok: false }
//       the sealed envelopes of a collector file's TEXT, for the form `formId`
//       (the owner file's docId; the collector file has its own).
//       A bounded string scan for the one #bento-doc block; the file is never
//       parsed as HTML. Not this form's collector file, in any way: ok false.
//   envelopesFromFileText(text, formId): Envelope[]   the same, [] when unreadable
//   looksLikeHtml(text): boolean     a file for this module, not a response file

/** `v: 1` is frozen: ephemeral ECDH P-256, HKDF-SHA-256
 *  (info "bento/form/seal/v1"), AES-GCM-256, AAD = docId + "\n" + rev. */
export interface Envelope {
  t: 'bento-form-response'
  v: 1
  /** the form's docId */
  form: string
  /** the form revision answered (also bound as AAD) */
  rev: string
  /** the ephemeral public key, raw P-256 point, base64url */
  e: string
  iv: string
  ct: string
}

/** What is inside the seal. */
export interface SealedPayload {
  rid: string
  at: number
  rev: string
  answers: Answers
  /** the content language it was answered in, when the form has several
   *  (model.ts rule 8); older builds leave it out, and older readers drop it */
  lang?: string
}

export const RESPONSE_FILE_EXT = '.bento-response'
export const CODE_PREFIX = 'bento-form-response:1:'

// ───────────────────────────────────────────────────────────────── results.ts
//
//   summarize(doc): ItemSummary[]   one per question, test responses left out
//   toCSV(doc): string              RFC 4180, CRLF, a header row; one row per
//                                   response; shaped for bento/dash's importer.
//                                   yesno and consent: TRUE / FALSE (consent:
//                                   TRUE or empty). ranking: a column per
//                                   option holding its rank. matrix: a column
//                                   per row (labels joined by "; " when
//                                   `multiple`). "Other": a `label: Other`
//                                   column holding the typed text.
//   counted(doc, filter?): Response[]  the responses a summary counts
//   filterResponses(doc, filter?): Response[]
//                                   the responses a ResultsFilter keeps, oldest
//                                   first. Test responses are left out unless
//                                   `tests` is set. summarize, toCSV and
//                                   toDashDoc take the same filter.
//   perDay(responses): Timeline     responses per day by the respondent's
//                                   clock (read in the viewer's time zone),
//                                   gaps filled with zero; by month when the
//                                   span is longer than a year, by year past
//                                   twenty; years outside 0001..9999 left out
//   histogram(nums): Bin[]          number answers in columns: one per value
//                                   for a few whole numbers, else 4..10 even
//                                   bins of a round width
//
// dashdoc.ts
//
//   toDashDoc(doc, filter?): object the counted responses as a complete
//                                   bento/dash document: one dataset, typed
//                                   columns, the CSV's rows and headers

/** What the owner chose to look at on Results. VIEW STATE: never saved into
 *  the document, never sent anywhere. */
export interface ResultsFilter {
  /** the first and last day kept, YYYY-MM-DD, inclusive, by the respondent's
   *  clock read in the viewer's time zone. A response with no readable time
   *  is left out once either is set. */
  from?: string
  to?: string
  /** keep the responses marked as a test (off by default) */
  tests?: boolean
  /** keep only the responses whose answer to question `q` is option `v`
   *  (choice, dropdown, yes / no: 'yes' | 'no') or includes it (multi). A `q`
   *  that names no such question is ignored. */
  q?: string
  v?: string
}

/** One column of a histogram: answers from `lo` up to `hi` (the last column
 *  includes `hi`; a column of one value has lo === hi). */
export interface Bin { lo: number; hi: number; n: number }
/** Net Promoter Score of a 0..10 scale: promoters 9-10, passives 7-8,
 *  detractors 0-6; score = % promoters - % detractors (-100..100). */
export interface Nps { promoters: number; passives: number; detractors: number; score: number }
export interface Timeline { unit: 'day' | 'month' | 'year'; bins: { key: string; n: number }[] }

export interface OptionCount { id: string; label: string; n: number }
/** ranking: one option's average position (1 = first). */
export interface RankMean { id: string; label: string; mean: number }
/** matrix: one row, counted against the columns. */
export interface RowSummary { id: string; label: string; answered: number; counts: OptionCount[] }
export interface ItemSummary {
  item: Item
  /** responses that answered this question */
  answered: number
  /** choice / multi / dropdown: per option, in the item's order, then an
   *  "Other" row (id OTHER_ID, label 'Other') when the question offers it.
   *  scale / rating: per step. yesno: ids 'yes' and 'no' (labels 'Yes', 'No').
   *  consent: one row, id 'yes' (label 'Agreed'). The labels of these fixed
   *  rows are English; a view translates them by id. */
  counts?: OptionCount[]
  /** number / scale / rating */
  mean?: number
  median?: number
  min?: number
  max?: number
  /** number: the answers in columns (histogram) */
  bins?: Bin[]
  /** scale running exactly 0..10 */
  nps?: Nps
  /** text / paragraph / date / time / email / url / phone: the answers,
   *  newest first */
  texts?: string[]
  /** choice / multi with "Other": what was typed beside it, newest first */
  otherTexts?: string[]
  /** ranking: average rank per option, best (lowest) first; an option nobody
   *  ranked has no row. Ties keep the item's order. */
  ranks?: RankMean[]
  /** matrix: per row, in the item's order */
  rows?: RowSummary[]
}

// ───────────────────────────────────────────────────────────────── views

/** What Submit hands back to fill mode. */
export interface Submitted {
  envelope: Envelope
  /** the pasteable form of the same envelope; empty from a collector, which
   *  keeps the envelope itself and hands nothing back */
  code: string
  /** the rid, shown as the receipt */
  rid: string
  /** set when the document grades itself (practice quiz) */
  score?: { got: number; max: number }
  /** the answers as sealed, kept in this window only for the respondent's own
   *  printed receipt (print.ts). Set by fill mode on a form copy, never on a
   *  collector; never stored, never sent. */
  answers?: Answers
  /** when the answers were sealed (ms), for the same receipt: the time inside
   *  the envelope, not the time Print was pressed */
  at?: number
  /** the id of the ending these answers reached (endingFor); set by fill
   *  mode itself, so a redraw after Submit shows the same ending */
  ending?: string
  /** every calculated variable's value for these answers (varsOf); set by
   *  fill mode itself, for the `{{var:…}}` tokens of the screen after Submit */
  vars?: Record<string, number>
  /** set with `score`, never from a collector: what the done page goes over
   *  question by question. Memory only, like the rest of this object. */
  review?: { answers: Answers; per: Record<string, ItemScore> }
}

export interface FillOpts {
  doc: FormDoc
  /** true inside the owner file's Preview tab: Submit validates and shows the
   *  confirmation, seals nothing, and says it is a preview. */
  preview: boolean
  /** Seal these answers. Rejects only on a crypto failure. */
  submit(answers: Answers): Promise<Submitted>
  /** Offer the envelope as a `.bento-response` download. */
  saveResponseFile(s: Submitted): void
  /** Put text on the clipboard; resolves false when the browser refuses. */
  copyText(text: string): Promise<boolean>
  /** A draft in progress, restored on open (viewer state; never in the file). */
  loadDraft(): Answers | null
  saveDraft(answers: Answers | null): void
  /** A picked file is being read; `done` settles when none is. The host keeps
   *  the language picker off meanwhile: a redraw would take the pick with it. */
  reading?(done: Promise<void>): void
  /** A response this window already sealed: mount on the page that hands it
   *  back, not on an empty form. Set when fill mode is drawn again in another
   *  language after Submit. */
  resume?: Submitted
  /** Set on a collector copy: one device, many people. submit() resolves as
   *  soon as the response is sealed and held; where it is kept is the host's
   *  business, reported through `state`. The answers are gone from the page by
   *  then, and the screen that follows never leads back to them. The host
   *  stores no drafts in this mode. Unmounting always hands it the answers
   *  through saveDraft, so it can redraw the form in another language with
   *  them, from memory. */
  collector?: CollectorHost
  /** The answers the link this form was opened with fills in (recall.ts
   *  prefillAnswers over the URL fragment). Called again whenever a new
   *  person starts, so a value comes fresh from the link each time and never
   *  from the previous person's edits. A draft wins over it, except for a
   *  hidden field, which only the link can set. */
  prefill?: () => Answers
  /** Whether fill lays out for a narrow screen, where that is not the
   *  window's width: the owner's device preview draws fill into a 390px
   *  frame on a wide window. Absent: the window's width decides. */
  narrow?: NarrowSource
}

/** "Is the screen fill is drawn on narrow?", and word when that changes. */
export interface NarrowSource {
  matches(): boolean
  /** Called whenever matches() may have changed. Returns the unsubscribe. */
  watch(fn: () => void): () => void
}

/** Where the responses this window holds are. */
export interface CollectState {
  /** kept: a read back showed them in the file or the browser's copy.
   *  saving: a save is under way, within its time limit. unsaved: neither. */
  phase: 'saving' | 'kept' | 'unsaved'
  /** every one of them is in a file that was downloaded: not proof it arrived */
  exported: boolean
  /** the next person may start */
  next: boolean
}

export interface CollectorHost {
  onNext(): void
  /** "Clear and start over": back to the language the collector opened in. */
  onClear(): void
  state(): CollectState
  /** Called whenever state() may have changed. Returns the unsubscribe. */
  watch(fn: () => void): () => void
  /** Try again to keep what is already sealed. Never seals anything. */
  retry(): void
  /** Download every sealed response this window holds. */
  exportAll(): void
  /** Somebody looked, and the downloaded file is there. */
  confirmExport(): void
  /** Kiosk: seconds the confirmation of a KEPT response stays before
   *  toStart() runs by itself. Absent: it stays until somebody moves on. */
  returnAfter?: number
  toStart?(): void
}

export interface BuilderOpts {
  store: Store
  /** A slot in the app bar for the builder's insert tools: filled on mount,
   *  emptied on unmount. */
  tools?: HTMLElement
  /** Open "Translate…" (the host's dialog); the Form tab offers it. */
  translate?: () => void
}

export interface ImportReport {
  added: number
  updated: number
  duplicate: number
  /** envelopes for another form, undecryptable, or not a response */
  rejected: number
  /** answers taken in that no question of the form asks now (model.ts readResponse) */
  stray?: number
}

export interface ResultsOpts {
  store: Store
  /** Open every envelope found in these texts and add what is readable. */
  importTexts(texts: string[]): Promise<ImportReport>
  /** Download the CSV of the responses this filter keeps. */
  exportCSV(filter?: ResultsFilter): void
  /** The filter the view now shows, each time it changes: the host's other
   *  exports (bento/dash) apply it. View state only. */
  onFilter?(filter: ResultsFilter): void
  /** The filter to start with (the last one this window showed). */
  filter?: ResultsFilter
  /** Grade one response, when the owner file has an answer key. `per` is
   *  the item by item detail (logic.ts score). */
  scoreOf(r: Response): { got: number; max: number; per?: Record<string, ItemScore> } | null
  /** Download one response's score report: a static HTML file (quizreport.ts). */
  saveScoreReport?(r: Response): void
}

/** Every view is mounted into an element and torn down by the function it
 *  returns. A view redraws itself on the store's 'doc' event. */
export type Unmount = () => void

//   fill.ts          export function mountFill(root: HTMLElement, o: FillOpts): Unmount
//   builder.ts       export function mountBuilder(root: HTMLElement, o: BuilderOpts): Unmount
//   resultsview.ts   export function mountResults(root: HTMLElement, o: ResultsOpts): Unmount
//   theme.ts         export const THEMES: readonly ThemePreset[]   (built-in looks, by stable id)
//                    export function themeName(id: string): string  (a preset's name, translated)
//                    export function applyTheme(root: HTMLElement, theme: unknown, scheme?): ResolvedTheme
//                    (fill.ts calls it on its own root; a builder sets doc.theme and previews)
