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
//   dashdoc.ts      the responses as a bento/dash document   (pure)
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
//   cleanAnswers(doc, answers): Answers
//       only answers to visible questions, of the right type for their item,
//       with unknown option ids removed and empty values dropped.
//   validate(doc, answers): Problem[]
//       over visible questions only, in form order.
//   score(doc, answers): Score | null
//       null when the quiz is off or the document carries no answer key.
//   lint(doc): Lint[]
//       what the builder warns about: a question with no label, a choice with
//       fewer than two options, a condition naming a missing or LATER question.

export type ProblemCode = 'required' | 'tooLong' | 'notNumber' | 'tooSmall' | 'tooLarge' | 'badDate' | 'badOption'
export interface Problem { item: string; code: ProblemCode }

export interface ItemScore { got: number; max: number; right: boolean }
export interface Score { got: number; max: number; per: Record<string, ItemScore> }

export type LintCode = 'noLabel' | 'fewOptions' | 'condMissing' | 'condLater' | 'noQuestions'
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
//   readEnvelopes(text): Envelope[]  every envelope found in a pasted text or
//       a file's text: a file's JSON, one code, or several codes separated by
//       whitespace. Shape-checked; junk is skipped, never thrown on.
//   fingerprint(pub): Promise<string>  a short display hash of the collect key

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
}

export const RESPONSE_FILE_EXT = '.bento-response'
export const CODE_PREFIX = 'bento-form-response:1:'

// ───────────────────────────────────────────────────────────────── results.ts
//
//   summarize(doc): ItemSummary[]   one per question, test responses left out
//   toCSV(doc): string              RFC 4180, CRLF, a header row; one row per
//                                   response; shaped for bento/dash's importer
//   counted(doc): Response[]        the responses a summary counts
//
// dashdoc.ts
//
//   toDashDoc(doc): object          the counted responses as a complete
//                                   bento/dash document: one dataset, typed
//                                   columns, the CSV's rows and headers

export interface OptionCount { id: string; label: string; n: number }
export interface ItemSummary {
  item: Item
  /** responses that answered this question */
  answered: number
  /** choice / multi / dropdown: per option, in the item's order. scale: per step. */
  counts?: OptionCount[]
  /** number / scale */
  mean?: number
  median?: number
  min?: number
  max?: number
  /** text / paragraph / date: the answers, newest first */
  texts?: string[]
}

// ───────────────────────────────────────────────────────────────── views

/** What Submit hands back to fill mode. */
export interface Submitted {
  envelope: Envelope
  /** the pasteable form of the same envelope */
  code: string
  /** the rid, shown as the receipt */
  rid: string
  /** set when the document grades itself (practice quiz) */
  score?: { got: number; max: number }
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
}

export interface BuilderOpts {
  store: Store
}

export interface ImportReport {
  added: number
  updated: number
  duplicate: number
  /** envelopes for another form, undecryptable, or not a response */
  rejected: number
}

export interface ResultsOpts {
  store: Store
  /** Open every envelope found in these texts and add what is readable. */
  importTexts(texts: string[]): Promise<ImportReport>
  exportCSV(): void
  /** Grade one response, when the owner file has an answer key. */
  scoreOf(r: Response): { got: number; max: number } | null
}

/** Every view is mounted into an element and torn down by the function it
 *  returns. A view redraws itself on the store's 'doc' event. */
export type Unmount = () => void

//   fill.ts          export function mountFill(root: HTMLElement, o: FillOpts): Unmount
//   builder.ts       export function mountBuilder(root: HTMLElement, o: BuilderOpts): Unmount
//   resultsview.ts   export function mountResults(root: HTMLElement, o: ResultsOpts): Unmount
