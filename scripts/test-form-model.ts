#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form model rig.  node scripts/test-form-model.ts
//
// Three properties, each of which fails SILENTLY:
//
//   1. THE LOAD CONTRACT. Only an empty block may become a new form; any
//      other unreadable block is somebody's form and somebody's responses,
//      and is refused rather than replaced.
//   2. THE FORM COPY CARRIES NOTHING OF THE OWNER'S. The private key, the
//      responses and (unless the quiz gives feedback) the answer key must not
//      appear ANYWHERE in the copy people are handed. Checked on the
//      serialized bytes, and on documents where those fields are absent too:
//      a strip that only works when the field is present is half a strip.
//   3. A COLLECTOR HOLDS CIPHERTEXT AND NOTHING OF THE OWNER'S. It is the form
//      copy under its own docId; its envelope list keeps exact-shape envelopes
//      for its form only; and a file handed back is read as text.
//   4. A RESPONSE IS A STRANGER'S DATA. readResponse keeps an exact, bounded
//      shape and drops the rest.
//   5. A VERSION RESTORE NEVER ROLLS RESPONSES BACK. Restoring a kept version
//      (history.ts, through store.replaceDoc) brings back its questions and
//      keeps every response the file holds now, the key and the docId; one
//      undo brings the newer questions back, the responses still there.
//   6. A THEME IS LOOKS, AND A STRANGER'S DATA. Only #rrggbb colours and this
//      build's own words reach CSS; a colour the text cannot be read on is
//      refused; every copy carries the theme and the one-at-a-time default;
//      and neither changes the revision, so restyling orphans no response.

import {
  FORMAT, ITEM_TYPES, MAX_OPTIONS, MAX_TEXT_ANSWER, OTHER_ID, VERSION, newItem, otherKey, isSafeId,
  MAX_SEALED, MAX_SEALED_BYTES, absorbSealed, holdsSealed, appendSealed, collectorCopy, duplicateAsNew, isOwnerFile, readSealed, sealedFull, sealingId,
  KEY_FIELDS, MAX_FEEDBACK, parseDoc, respondentCopy, formRev, readAnswer, readResponse, strayAnswers, MAX_RESPONSE_BYTES, acceptResponse, responseList, MAX_ENDINGS, MAX_JUMPS, MAX_VARS, MAX_ADD,
  kioskIdle, kioskReturn, KIOSK_IDLE_DEFAULT, KIOSK_IDLE_MAX, KIOSK_RETURN_DEFAULT, KIOSK_RETURN_MAX,
  type FormDoc, type Response,
} from '../form/src/model.ts'
import { visibleIds } from '../form/src/logic.ts'
import { starterDoc } from '../form/src/starter.ts'
import { previewContent, PREVIEW_QUESTIONS, PREVIEW_OPTIONS } from '../form/src/preview.ts'
import * as attach from '../form/src/attach.ts'
import { MAX_LINES, MAX_PASTE, isOutline, parseList, parseOutline } from '../form/src/outline.ts'
import { namedOptions, duplicatePage, duplicateItems, moveToPage, pasteOptions, setRequired, deleteItems, itemsFromOutline } from '../form/src/ops.ts'
import { MAX_ITEMS } from '../form/src/model.ts'
import type { Envelope } from '../form/src/contract.ts'
import { mintCollectKey, seal, open, encodeFileMany, readEnvelopes } from '../form/src/seal.ts'
import { MAX_LANGUAGES, MAX_LABEL, isLangCode } from '../form/src/model.ts'
import { buildPrompt, extractJson, readDraft, draftSource, draftSummary, orphanedResponses, mergeDraft, dropsAttached, keepsAttached, carriesKey, formatGuide, TYPE_NOTES, DRAFT_STRIPPED } from '../form/src/aiprompt.ts'
import { envelopesFromFileText, looksLikeHtml, readCollectorFile, MAX_COLLECTOR_FILE_CHARS } from '../form/src/collectorfile.ts'
import { Store } from '../form/src/store.ts'
import { questionsKey, versionOf, heldResponses, HELD } from '../form/src/history.ts'
import { invitation, lintLines } from '../form/src/share.ts'

/** The revision of the starter form as origin/main computed it BEFORE the
 *  second batch of question types landed. Adding types is additive: a form
 *  that uses none of them must keep its revision, or every response already
 *  collected for it would read as answering "an earlier version". */
const STARTER_REV = 'x9nEVOK45mgUpYy2ZViT7g'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string) => console.log(`\n=== ${s} ===`)
const J = (v: unknown) => JSON.stringify(v)

const PRIV = 'PRIVATE-KEY-MATERIAL-zq81'
const PUB = 'PUBLIC-KEY-MATERIAL'

const pages = () => [
  { id: 'p1', title: 'About you', items: [
    { id: 'q1', type: 'text', label: 'Your name', required: true },
    { id: 'q2', type: 'choice', label: 'Colour', options: [{ id: 'o1', label: 'Red' }, { id: 'o2', label: 'Blue' }], correct: ['o2'], points: 3 },
    { id: 'n1', type: 'note', label: 'Nearly done.' },
  ] },
  { id: 'p2', items: [
    { id: 'q3', type: 'multi', label: 'Toppings', options: [{ id: 'a', label: 'Ham' }, { id: 'b', label: 'Corn' }], showIf: { all: [{ q: 'q2', op: 'is', v: 'o2' }] } },
    { id: 'q4', type: 'number', label: 'How many', correct: ['42'] },
  ] },
]

/** An owner file with every owner-only thing in it. */
const owner = (over: Record<string, unknown> = {}): FormDoc => ({
  format: FORMAT, version: 1, docId: 'doc-1', title: 'Lunch',
  pages: pages(),
  quiz: { on: true },
  collect: { v: 1, pub: PUB, priv: PRIV },
  responses: {
    r1: { rid: 'r1', at: 1000, rev: 'rv', answers: { q1: 'SECRET-ANSWER-Ada', q2: 'o1', q4: 7 } },
    r2: { rid: 'r2', at: 2000, rev: 'rv', answers: { q1: 'SECRET-ANSWER-Grace' }, test: true },
  },
  collab: { key: 'COLLAB-ROOM-KEY' },
  readonly: true, template: true,
  ...over,
} as unknown as FormDoc)

const text = (over: Record<string, unknown> = {}) => J(owner(over))

H('the load contract: an unreadable file never becomes an empty form')
{
  const e = parseDoc('')
  ok(!e.ok && e.err === 'empty', 'an empty block is the only path to a new form')
  const w = parseDoc('  \n\t ')
  ok(!w.ok && w.err === 'empty', 'whitespace counts as empty')
  const bad = parseDoc('{not json')
  ok(!bad.ok && bad.err === 'json', 'malformed JSON is refused')
  const arr = parseDoc('[]')
  ok(!arr.ok && arr.err === 'shape', 'JSON that is not an object is refused')
  const slides = parseDoc(J({ format: 'bento/slides', slides: [] }))
  ok(!slides.ok && slides.err === 'format', 'another app\'s document is refused')
  ok(!slides.ok && slides.detail.includes('bento/slides'), 'and the refusal names the format it found')
  const noPages = parseDoc(J({ format: FORMAT, title: 'x' }))
  ok(!noPages.ok && noPages.err === 'shape', 'a form with no pages is refused')
  const notArr = parseDoc(J({ format: FORMAT, pages: {} }))
  ok(!notArr.ok && notArr.err === 'shape', 'pages that are not a list are refused')
  const good = parseDoc(text())
  ok(good.ok && good.repaired.length === 0 && good.frozen === undefined, 'a well-formed owner file loads with nothing repaired')
  ok(good.ok && good.doc.collect?.priv === PRIV && Object.keys(good.doc.responses ?? {}).length === 2, 'and keeps its key and its responses')
}

H('repairs are deterministic and reported')
{
  const damaged = J({
    format: FORMAT, docId: 'doc-1',
    pages: [
      { id: 'p1', items: [
        { id: 'q1', type: 'text', label: 'a' },
        { id: 'q1', type: 'text' },
        { id: 'bad id!', type: 'choice', label: 'c', options: [{ id: 'o1', label: 'x' }, { id: 'o1' }, 'junk'] },
        'junk',
        { id: '__proto__', type: 7, label: 'd' },
      ] },
      'junk',
      { id: 'p1', items: 'nope' },
    ],
    responses: [],
    copy: 'other',
  })
  const a = parseDoc(damaged), b = parseDoc(damaged)
  ok(a.ok && b.ok && J(a.doc) === J(b.doc), 'two readers of one damaged file end with the same document')
  ok(a.ok && b.ok && J(a.repaired) === J(b.repaired) && a.repaired.length > 0, 'and report the same repairs')
  if (a.ok) {
    const ids = a.doc.pages.flatMap((p) => [p.id, ...p.items.map((i) => i.id)])
    ok(new Set(ids).size === ids.length, 'every page and item id is unique afterwards')
    ok(J(ids) === J(['p1', 'q1', 'q1_2', 'q1_3', 'q1_4', 'p2']), `ids are derived from position (${ids.join(' ')})`)
    ok(a.repaired.includes('version') && a.repaired.includes('title') && a.repaired.includes('responses') && a.repaired.includes('copy'),
      'top-level repairs are named')
    ok(a.repaired.includes('page 1 item 2: id') && a.repaired.includes('page 1 item 2: label'), 'item repairs say where')
    const opts = a.doc.pages[0].items[2].options ?? []
    ok(J(opts.map((o) => o.id)) === J(['o1', 'o2']) && opts[1].label === '', 'a duplicate option id is replaced by its position')
    ok(a.doc.pages[0].items[3].type === 'note', 'an item with no usable type becomes a note')
    ok(a.doc.responses === undefined && a.doc.copy === undefined, 'unusable responses and an unknown copy kind are removed')
  }
  const noDoc = parseDoc(J({ format: FORMAT, pages: [] }))
  ok(noDoc.ok && noDoc.doc.pages.length === 1 && noDoc.repaired.includes('pages') && noDoc.repaired.includes('docId'),
    'an empty page list gets one page, and a missing docId is minted and reported')
}

H('unknown fields survive; a newer version is frozen')
{
  const p = parseDoc(text({
    future: { a: [1, 2] },
    pages: [{ id: 'p1', mood: 'calm', items: [{ id: 'q1', type: 'text', label: 'x', sparkle: 9, options: 'kept-as-is' }, { id: 'q2', type: 'hologram', label: 'y', rows: [1] }] }],
  }))
  ok(p.ok && J(p.doc.future) === J({ a: [1, 2] }), 'an unknown top-level field is preserved')
  ok(p.ok && p.doc.pages[0].mood === 'calm' && p.doc.pages[0].items[0].sparkle === 9, 'unknown page and item fields are preserved')
  ok(p.ok && (p.doc.pages[0].items[1].type as string) === 'hologram' && J(p.doc.pages[0].items[1].rows) === J([1]) && p.repaired.length === 0,
    'an unknown item type is kept as data, not repaired')
  const newer = parseDoc(text({ version: 2 }))
  ok(newer.ok && newer.frozen === 'version' && newer.doc.version === 2, 'a newer version loads frozen, its version untouched')
  const same = parseDoc(text({ version: 1 }))
  ok(same.ok && same.frozen === undefined, 'the current version is not frozen')
}

H('a form copy carries no private key and no responses, whatever the file says')
{
  const p = parseDoc(text({ copy: 'form' }))
  ok(p.ok && p.doc.collect?.priv === undefined && p.doc.collect?.pub === PUB, 'collect.priv is dropped on parse, pub kept')
  ok(p.ok && p.doc.responses === undefined, 'responses are dropped on parse')
  ok(p.ok && p.repaired.includes('collect.priv') && p.repaired.includes('responses'), 'and both are reported')
  ok(p.ok && !J(p.doc).includes(PRIV) && !J(p.doc).includes('SECRET-ANSWER'), 'neither appears anywhere in the parsed document')
  const clean = parseDoc(J(respondentCopy(owner())))
  ok(clean.ok && clean.repaired.length === 0 && clean.doc.copy === 'form', 'a real form copy parses with nothing to repair')
  const noKey = parseDoc(text({ copy: 'form', collect: undefined }))
  ok(!noKey.ok && noKey.err === 'shape', 'a form copy with no key is refused, not opened unable to seal')
  const badKey = parseDoc(text({ copy: 'form', collect: { v: 1, pub: 5 } }))
  ok(!badKey.ok && badKey.err === 'shape', 'a form copy with an unusable key is refused')
  const ownerBadKey = parseDoc(text({ collect: { v: 1, pub: 5 } }))
  ok(ownerBadKey.ok && ownerBadKey.doc.collect === undefined && ownerBadKey.repaired.includes('collect'), 'an owner file with an unusable key loses it and says so')
}

H('respondentCopy: the one place a form copy is made')
{
  const src = owner()
  const before = J(src)
  const c = respondentCopy(src)!
  const out = J(c)
  ok(J(src) === before, 'the owner document is not changed')
  ok(c.copy === 'form', 'the copy is marked as a form')
  ok(c.responses === undefined && !Object.hasOwn(c, 'responses'), 'responses are gone')
  ok(J(c.collect) === J({ v: 1, pub: PUB }), 'collect holds the public key only')
  ok(!Object.hasOwn(c, 'collab'), 'the collab block is gone')
  ok(!Object.hasOwn(c, 'readonly') && !Object.hasOwn(c, 'template'), 'readonly and template do not travel')
  ok(c.pages.every((p) => p.items.every((i) => !Object.hasOwn(i, 'correct') && !Object.hasOwn(i, 'points'))), 'the answer key is gone when the quiz gives no feedback')
  ok(c.docId === src.docId && c.title === src.title && J(c.pages[1].items[0].showIf) === J(src.pages[1].items[0].showIf), 'identity, title and logic are kept')

  // the leak row: nothing of the owner's survives anywhere in the bytes
  ok(!out.includes(PRIV), 'the private key string appears nowhere in the copy')
  ok(!out.includes('SECRET-ANSWER'), 'no response answer string appears anywhere in the copy')
  ok(!out.includes('COLLAB-ROOM-KEY'), 'the collab key appears nowhere in the copy')
  ok(!out.includes('"correct"') && !out.includes('"points"'), 'no answer key field appears anywhere in the copy')

  const fb = respondentCopy(owner({ quiz: { on: true, feedback: true } }))!
  ok(J(fb.pages[0].items[1].correct) === J(['o2']) && fb.pages[0].items[1].points === 3, 'with instant feedback the answer key travels')
  ok(!J(fb).includes(PRIV) && !J(fb).includes('SECRET-ANSWER'), 'and the private key and responses still do not')
  const off = respondentCopy(owner({ quiz: { on: false, feedback: true } }))!
  ok(!J(off).includes('"correct"'), 'feedback without the quiz on does not carry the key')
}

H('quiz feedback travels exactly as the answer key does')
{
  const withFb = (quiz: Record<string, unknown>): FormDoc => {
    const d = owner({ quiz })
    Object.assign(d.pages[0].items[1], { feedbackRight: 'FB-RIGHT-blue', feedbackWrong: 'FB-WRONG-<b>red</b>' })
    return d
  }
  const graded = J(respondentCopy(withFb({ on: true }))!)
  ok(!graded.includes('FB-RIGHT') && !graded.includes('FB-WRONG') && !graded.includes('"feedbackRight"') && !graded.includes('"feedbackWrong"'),
    'a graded quiz: neither feedback text appears anywhere in the form copy')
  const practice = respondentCopy(withFb({ on: true, feedback: true }))!
  ok(practice.pages[0].items[1].feedbackRight === 'FB-RIGHT-blue' && practice.pages[0].items[1].feedbackWrong === 'FB-WRONG-<b>red</b>',
    'a practice quiz: the feedback travels with the key, unchanged')
  ok(!J(respondentCopy(withFb({ on: false, feedback: true }))!).includes('FB-RIGHT'), 'quiz off: the feedback stays home too')
  const plain = owner()
  ok(await formRev(withFb({ on: true })) === await formRev(plain), 'feedback is not part of the revision: adding it orphans no response')
  ok(await formRev(respondentCopy(withFb({ on: true }))!) === await formRev(withFb({ on: true })), 'graded owner file and its form copy still agree on the revision')
  ok(KEY_FIELDS.includes('feedbackRight') && KEY_FIELDS.includes('feedbackWrong'), 'KEY_FIELDS names both feedback fields')
  // where content languages (#1253) meet the feedback: its translations are the key's too
  const withTr = (quiz: Record<string, unknown>): FormDoc => {
    const d = withFb(quiz)
    d.languages = ['en', 'de']
    Object.assign(d.pages[0].items[1], { tr: { de: { label: 'Frage', feedbackRight: 'DE-RIGHT-blau', feedbackWrong: 'DE-WRONG-rot' } } })
    return d
  }
  const gTr = respondentCopy(withTr({ on: true }))!
  ok(!J(gTr).includes('DE-RIGHT') && !J(gTr).includes('DE-WRONG') && J(gTr.pages[0].items[1].tr) === J({ de: { label: 'Frage' } }),
    `a graded quiz: no translated feedback either, the translated label stays (${J(gTr.pages[0].items[1].tr)})`)
  const pTr = respondentCopy(withTr({ on: true, feedback: true }))!
  ok(J(pTr.pages[0].items[1].tr) === J({ de: { label: 'Frage', feedbackRight: 'DE-RIGHT-blau', feedbackWrong: 'DE-WRONG-rot' } }),
    'a practice quiz: the translated feedback travels with the key')
  ok(await formRev(withTr({ on: true })) === await formRev(plain), 'translated feedback is not part of the revision either')

  // the load repairs: a non-string goes, an over-long text is cut, both reported
  const d = owner()
  Object.assign(d.pages[0].items[1], { feedbackRight: 42, feedbackWrong: 'x'.repeat(MAX_FEEDBACK + 10) })
  const r = parseDoc(J(d))
  ok(r.ok && !Object.hasOwn(r.doc.pages[0].items[1], 'feedbackRight') && r.repaired.includes('page 1 item 2: feedbackRight'), 'a non-string feedback is dropped and reported')
  ok(r.ok && r.doc.pages[0].items[1].feedbackWrong?.length === MAX_FEEDBACK && r.repaired.includes('page 1 item 2: feedbackWrong'), 'an over-long feedback is cut to MAX_FEEDBACK and reported')
  const fine = owner()
  Object.assign(fine.pages[0].items[1], { feedbackRight: 'Yes!' })
  const rf = parseDoc(J(fine))
  ok(rf.ok && rf.doc.pages[0].items[1].feedbackRight === 'Yes!' && !rf.repaired.some((x) => x.includes('feedback')), 'a well-formed feedback loads untouched')
}

H('respondentCopy when the owner-only fields are ABSENT')
{
  const bare: FormDoc = { format: FORMAT, version: 1, docId: 'doc-2', title: 'Bare', pages: [{ id: 'p1', items: [{ id: 'q1', type: 'text', label: 'x' }] }], collect: { v: 1, pub: PUB } }
  const c = respondentCopy(bare)
  ok(!!c && c.copy === 'form' && J(c.collect) === J({ v: 1, pub: PUB }), 'no priv, no responses, no collab, no quiz: still a form copy')
  ok(!!c && J(Object.keys(c).sort()) === J(['collect', 'copy', 'docId', 'format', 'pages', 'title', 'version']), 'and it gains no fields the owner file lacked')
  ok(!!c && J(c.pages) === J(bare.pages), 'items without an answer key are untouched')
  ok(respondentCopy({ ...bare, collect: undefined }) === null, 'no collection key at all: null, the caller mints one first')
  ok(respondentCopy({ ...bare, collect: { v: 1, pub: '' } }) === null, 'an empty public key: null')
  const emptyMap = respondentCopy({ ...bare, responses: {} })
  ok(!!emptyMap && !Object.hasOwn(emptyMap, 'responses'), 'an empty responses map is removed too')
}

H('formRev names the question set both copies hold')
{
  const o = owner()
  const rev = await formRev(o)
  ok(/^[A-Za-z0-9_-]{22}$/.test(rev), `the revision is 22 base64url characters (${rev})`)
  ok(await formRev(respondentCopy(o)!) === rev, 'owner file and form copy agree (key not travelling)')
  const fb = owner({ quiz: { on: true, feedback: true } })
  ok(await formRev(fb) === rev && await formRev(respondentCopy(fb)!) === rev, 'and agree when the answer key travels')
  const parsed = parseDoc(J(respondentCopy(o)))
  ok(parsed.ok && await formRev(parsed.doc) === rev, 'and after the copy is saved and read back')
  ok(await formRev(owner({ responses: {}, title: 'Other', collect: { v: 1, pub: 'x' } })) === rev, 'responses, title and keys are not part of it')
  const edit = async (fn: (d: FormDoc) => void) => { const d = owner(); fn(d); return formRev(d) }
  ok(await edit((d) => { d.pages[0].items[0].label = 'Your full name' }) !== rev, 'a changed label changes it')
  ok(await edit((d) => { d.pages[0].items[1].options![1].label = 'Navy' }) !== rev, 'a changed option label changes it')
  ok(await edit((d) => { d.pages[0].items[1].options!.push({ id: 'o3', label: 'Green' }) }) !== rev, 'an added option changes it')
  ok(await edit((d) => { d.pages[1].items[0].showIf = { all: [{ q: 'q2', op: 'is', v: 'o1' }] } }) !== rev, 'a changed showIf changes it')
  ok(await edit((d) => { d.pages[1].showIf = { any: [{ q: 'q1', op: 'answered' }] } }) !== rev, 'a page-level showIf changes it')
  ok(await edit((d) => { d.pages[0].items[1].correct = ['o1']; d.pages[0].items[1].points = 9 }) === rev, 'a changed answer key does not')
}

H('readResponse: an exact, bounded shape from a stranger')
{
  const d = owner()
  const base = { rid: 'r9', at: 5, rev: 'rv', answers: { q1: 'Ada' } }
  ok(J(readResponse(d, base)) === J(base), 'a plain response reads back as itself')
  for (const [name, v] of [['null', null], ['a string', 'x'], ['a number', 3], ['an array', [base]], ['undefined', undefined]] as const) {
    ok(readResponse(d, v) === null, `${name} is not a response`)
  }
  ok(readResponse(d, { ...base, rid: '__proto__' }) === null, 'a rid of __proto__ is refused')
  ok(readResponse(d, { ...base, rid: 'has space' }) === null && readResponse(d, { ...base, rid: 7 }) === null, 'an unsafe or non-string rid is refused')
  ok(readResponse(d, { ...base, at: '5' }) === null && readResponse(d, { ...base, at: Infinity }) === null && readResponse(d, { ...base, at: NaN }) === null, 'a time that is not a finite number is refused')
  ok(readResponse(d, { ...base, rev: 'x'.repeat(65) }) === null && readResponse(d, { ...base, rev: 1 }) === null, 'an oversize or non-string revision is refused')
  ok(readResponse(d, { ...base, answers: ['Ada'] }) === null && readResponse(d, { ...base, answers: null }) === null, 'answers that are not an object are refused')

  const r = readResponse(d, { ...base, answers: { q1: 'Ada', ghost: 'boo', n1: 'to a note', q4: 3 } })
  ok(!!r && J(r.answers) === J({ q1: 'Ada', ghost: 'boo', q4: 3 }) && strayAnswers(d, r) === 1,
    'an answer to a question the form does not have now is kept and counted; one to a note is dropped')
  const t = readResponse(d, { ...base, answers: { q1: { deep: 1 }, q2: true, q3: ['a', 5], q4: null } })
  ok(!!t && J(t.answers) === J({}), 'answers of the wrong type are dropped')
  const big = readResponse(d, { ...base, answers: { q1: 'x'.repeat(MAX_TEXT_ANSWER + 1), q3: ['y'.repeat(65)], q4: Infinity } })
  ok(!!big && J(big.answers) === J({}), 'oversize strings, oversize option ids and non-finite numbers are dropped')
  const edge = readResponse(d, { ...base, answers: { q1: 'x'.repeat(MAX_TEXT_ANSWER) } })
  ok(!!edge && (edge.answers.q1 as string).length === MAX_TEXT_ANSWER, 'a string exactly at the cap is kept')

  // JSON.parse makes "__proto__" an OWN key; it must not become a prototype or an answer
  const hostile = JSON.parse('{"rid":"r9","at":5,"rev":"rv","answers":{"__proto__":{"q1":"injected"},"constructor":"x","q1":"Ada"}}')
  const h = readResponse(d, hostile)
  ok(!!h && J(Object.keys(h.answers)) === J(['q1']) && Object.getPrototypeOf(h.answers) === Object.prototype, 'a __proto__ key is dropped and the answers keep a plain prototype')
  ok(({} as Record<string, unknown>).q1 === undefined, 'and nothing reached Object.prototype')
  const extra = readResponse(d, { ...base, test: true, admin: true, __proto__: { test: true } })
  ok(!!extra && J(Object.keys(extra).sort()) === J(['answers', 'at', 'rev', 'rid']), 'extra fields, `test` among them, are not carried in')
}

H('acceptResponse: added, updated, duplicate')
{
  const d = owner({ responses: undefined })
  const r = (at: number, name: string): Response => ({ rid: 'r1', at, rev: 'rv', answers: { q1: name } })
  ok(acceptResponse(d, r(100, 'first')) === 'added' && d.responses!.r1.answers.q1 === 'first', 'a new rid is added (and the map is created when absent)')
  ok(acceptResponse(d, r(100, 'first')) === 'duplicate', 'the same response again is a duplicate')
  ok(acceptResponse(d, r(50, 'older')) === 'duplicate' && d.responses!.r1.answers.q1 === 'first', 'an older one with the same rid does not replace it')
  ok(acceptResponse(d, r(200, 'newer')) === 'updated' && d.responses!.r1.answers.q1 === 'newer', 'a newer one replaces it')
  ok(d.responses!.r1.test === undefined, 'a response not marked as a test does not become one')
  d.responses!.r1.test = true
  ok(acceptResponse(d, r(300, 'newest')) === 'updated' && d.responses!.r1.test === true && d.responses!.r1.answers.q1 === 'newest', 'an update keeps the owner\'s test mark')
  ok(acceptResponse(d, { rid: 'constructor', at: 1, rev: 'rv', answers: {} }) === 'added' && Object.hasOwn(d.responses!, 'constructor'), 'a rid that names an Object.prototype member is still just a key')
  ok(J(responseList(d).map((x) => x.rid)) === J(['constructor', 'r1']), 'responseList is oldest first')
}

H('the second batch of types is additive to version 1')
{
  ok(VERSION === 1, 'the format version is still 1')
  ok(await formRev(starterDoc()) === STARTER_REV, `the starter form keeps the revision it had before the new types (${await formRev(starterDoc())})`)
  ok(J(ITEM_TYPES.slice(0, 8)) === J(['text', 'paragraph', 'choice', 'multi', 'dropdown', 'scale', 'number', 'date']) && ITEM_TYPES.includes('note'),
    'the first types are all still known')
  for (const type of ['text', 'paragraph', 'choice', 'multi', 'dropdown', 'scale', 'number', 'date', 'note'] as const) {
    const keys = Object.keys(newItem(type)).sort().join()
    const want = type === 'scale' ? 'id,label,max,min,type' : ['choice', 'multi', 'dropdown'].includes(type) ? 'id,label,options,type' : 'id,label,type'
    ok(keys === want, `a new ${type} item gained no default field (${keys})`)
  }
  for (const type of ['yesno', 'rating', 'ranking', 'matrix', 'time', 'email', 'url', 'phone', 'consent'] as const) {
    ok((ITEM_TYPES as readonly string[]).includes(type), `${type} is a known type`)
  }
  const m = newItem('matrix'), r = newItem('ranking')
  ok(m.rows!.length >= 1 && m.options!.length >= 2 && [...m.rows!, ...m.options!].every((o) => isSafeId(o.id)), 'a new matrix has rows and columns with safe ids')
  ok(r.options!.length >= 2 && newItem('rating').max === 5, 'a new ranking has options; a new rating tops out at 5')
  ok(!isSafeId(OTHER_ID) && !isSafeId(otherKey('q1')), 'the reserved "Other" id and its text key are outside the safe-id alphabet, so neither can be a real id')

  // an old document, with none of the new types or fields, reads back byte for byte
  const old = J({ format: FORMAT, version: 1, docId: 'd', title: 't', pages: pages() })
  const back = parseDoc(old)
  ok(back.ok && back.repaired.length === 0 && J(back.doc) === old, 'a document from before this change parses unchanged, nothing repaired')

  const damaged = parseDoc(J({ format: FORMAT, version: 1, docId: 'd', title: 't', pages: [{ id: 'p1', items: [
    { id: 'm', type: 'matrix', label: 'g', rows: [{ id: 'r1', label: 'a' }, { id: 'r1' }, 'junk', { id: '__proto__', label: 'p' }], options: 'nope' },
    { id: 'k', type: 'ranking', label: 'k' },
    { id: 'y', type: 'yesno', label: 'y', rows: 'kept', options: 'kept' },
  ] }] }))
  ok(damaged.ok && J(damaged.doc.pages[0].items[0].rows!.map((x) => x.id)) === J(['r1', 'r2', 'r3']) && J(damaged.doc.pages[0].items[0].options) === '[]',
    'matrix rows are repaired like options: unique safe ids by position, never __proto__; unusable columns become an empty list')
  ok(damaged.ok && J(damaged.doc.pages[0].items[1].options) === '[]' && damaged.repaired.includes('page 1 item 2: options'), 'a ranking with no options gets an empty list, reported')
  ok(damaged.ok && damaged.doc.pages[0].items[2].rows as unknown === 'kept' && damaged.doc.pages[0].items[2].options as unknown === 'kept',
    'fields a type does not use are left exactly as they were')
}

H('readResponse: a matrix answer and the "Other" text, from a stranger')
{
  const d = {
    format: FORMAT, version: 1, docId: 'doc-1', title: 'T',
    pages: [{ id: 'p1', items: [
      { id: 'g', type: 'matrix', label: 'Grid', rows: [{ id: 'r1', label: 'A' }, { id: 'r2', label: 'B' }], options: [{ id: 'c1', label: '1' }, { id: 'c2', label: '2' }] },
      { id: 'c', type: 'choice', label: 'Pick', other: true, options: [{ id: 'o1', label: 'One' }] },
      { id: 'm', type: 'multi', label: 'Many', other: true, options: [{ id: 'o1', label: 'One' }] },
      { id: 'plain', type: 'choice', label: 'No other', options: [{ id: 'o1', label: 'One' }] },
      { id: 'drop', type: 'dropdown', label: 'Dropdown', other: true, options: [{ id: 'o1', label: 'One' }] },
      { id: 'rk', type: 'ranking', label: 'Rank', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] },
      { id: 'n', type: 'note', label: 'note', other: true },
    ] }],
  } as unknown as FormDoc
  const base = { rid: 'r9', at: 5, rev: 'rv' }
  const read = (answers: unknown) => readResponse(d, { ...base, answers })
  const good = read({ g: { r1: 'c1', r2: ['c1', 'c2'] }, c: OTHER_ID, 'c~other': 'A third way', m: ['o1', OTHER_ID], 'm~other': 'Else', rk: ['b', 'a'] })
  ok(!!good && J(good.answers) === J({ g: { r1: 'c1', r2: ['c1', 'c2'] }, c: OTHER_ID, 'c~other': 'A third way', m: ['o1', OTHER_ID], 'm~other': 'Else', rk: ['b', 'a'] }),
    'a matrix answer, a ranking and the "Other" text of a question that offers it are kept')

  // matrix: bounded, safe keys, bounded values, nothing of a bad one kept
  const proto = readResponse(d, JSON.parse('{"rid":"r9","at":5,"rev":"rv","answers":{"g":{"__proto__":{"r1":"c1"},"r1":"c1"}}}'))
  ok(!!proto && !Object.hasOwn(proto.answers, 'g'), 'a matrix answer with a __proto__ row is dropped whole')
  ok(({} as Record<string, unknown>).r1 === undefined, 'and nothing reached Object.prototype')
  const kept = read(JSON.parse('{"g":{"constructor":"c1","r1":"c1"}}'))
  ok(!!kept && Object.getPrototypeOf(kept.answers.g) === Object.prototype && J(Object.keys(kept.answers.g as object)) === J(['constructor', 'r1']),
    'a row named like an Object.prototype member is only a key, on a plain rebuilt object')
  const src = { r1: 'c1' }
  ok(readAnswer(src) !== src && J(readAnswer(src)) === J(src), 'a matrix answer is rebuilt, not passed through')
  for (const [name, v] of [
    ['a row key that is not a safe id', { 'r 1': 'c1' }],
    ['a row key with a "~"', { 'r1~other': 'c1' }],
    ['an empty row key', { '': 'c1' }],
    ['a 65-character row key', { ['r'.repeat(65)]: 'c1' }],
    ['a number for a column', { r1: 1 }],
    ['null for a column', { r1: null }],
    ['a nested object', { r1: { c1: true } }],
    ['a nested list of lists', { r1: [['c1']] }],
    ['a 65-character column id', { r1: 'c'.repeat(65) }],
    ['a 65-character column id in a list', { r1: ['c'.repeat(65)] }],
    ['a column list longer than MAX_OPTIONS', { r1: Array.from({ length: MAX_OPTIONS + 1 }, () => 'c1') }],
    ['more rows than MAX_OPTIONS', Object.fromEntries(Array.from({ length: MAX_OPTIONS + 1 }, (_, i) => [`r${i}`, 'c1']))],
  ] as const) {
    const r = read({ g: v, c: 'o1' })
    ok(!!r && J(r.answers) === J({ c: 'o1' }), `matrix: ${name} drops the answer (and only it)`)
  }
  const edge = read({ g: Object.fromEntries(Array.from({ length: MAX_OPTIONS }, (_, i) => [`r${i}`, 'c1'])) })
  ok(!!edge && Object.keys(edge.answers.g as object).length === MAX_OPTIONS, 'exactly MAX_OPTIONS rows are kept')
  ok(readAnswer(null) === undefined && readAnswer(true) === undefined && readAnswer(undefined) === undefined && readAnswer([1]) === undefined,
    'null, a boolean, undefined and a list of non-strings are no answer')

  // "Other": exactly the derived key, only for a question that offers it
  const o = read({ 'plain~other': 'x', 'drop~other': 'x', 'n~other': 'x', 'ghost~other': 'x', 'g~other': 'x', 'c~other~other': 'x', 'c~OTHER': 'x', '~other': 'x', c: 'o1' })
  ok(!!o && J(o.answers) === J({ c: 'o1' }), 'an "Other" key for a question without it, a dropdown, a note, a matrix, a missing question, or any other "~" key is dropped')
  const types = read({ 'c~other': ['list'], 'm~other': { deep: 1 } })
  ok(!!types && J(types.answers) === J({}), 'an "Other" text that is not a string is dropped')
  const big = read({ 'c~other': 'x'.repeat(MAX_TEXT_ANSWER + 1), 'm~other': 'x'.repeat(MAX_TEXT_ANSWER) })
  ok(!!big && !Object.hasOwn(big.answers, 'c~other') && (big.answers['m~other'] as string).length === MAX_TEXT_ANSWER, 'an oversize "Other" text is dropped; one at the cap is kept')
  const alone = read({ 'c~other': 'text with no choice' })
  ok(!!alone && J(alone.answers) === J({ 'c~other': 'text with no choice' }), 'readResponse keeps the text as data even without the choice (cleanAnswers is what ties them)')
  const off = readResponse({ ...d, pages: [{ id: 'p1', items: [{ id: 'c', type: 'choice', label: 'Pick', other: 'yes', options: [] }] }] } as unknown as FormDoc, { ...base, answers: { 'c~other': 'x' } })
  ok(!!off && J(off.answers) === J({}), 'only `other: true` opens the key; a truthy string does not')
}

H('collectorCopy: the form copy, marked, under its own docId')
{
  for (const [name, d] of [['with every owner field', owner()], ['with the owner fields absent', owner({ responses: undefined, quiz: undefined })]] as const) {
    const c = collectorCopy(d)!
    const f = respondentCopy(d)!
    const s = J(c)
    ok(!s.includes(PRIV) && !s.includes('SECRET-ANSWER') && s.includes(PUB), `${name}: no private key and no answer anywhere in it; the public key is`)
    ok(c.copy === 'collector' && !isOwnerFile(c) && J(c.sealed) === '[]', `${name}: marked, not an owner file, nothing collected`)
    ok(c.docId !== d.docId && !!c.docId && c.collects === d.docId && sealingId(c) === d.docId, `${name}: its own docId, and answers are sealed for the owner's`)
    ok(J({ ...c, copy: 0, docId: 0, collects: 0, sealed: 0 }) === J({ ...f, copy: 0, docId: 0, collects: 0, sealed: 0 }), `${name}: otherwise exactly the form copy`)
    ok(await formRev(c) === await formRev(d), `${name}: the same revision as the owner file`)
  }
  ok(collectorCopy(owner())!.docId !== collectorCopy(owner())!.docId, 'two collectors never share a docId')
  ok(collectorCopy(owner({ collect: undefined })) === null, 'no key, no collector')
  const back = respondentCopy(collectorCopy(owner())!)!
  ok(!('collects' in back) && !('sealed' in back), 'a form copy made from one carries neither of its fields')
  const dup = duplicateAsNew(collectorCopy(owner())!)
  ok(!('collects' in dup) && !('sealed' in dup) && !('copy' in dup), 'nor does a duplicate')
}

H('the envelope list: ciphertext for this form only, append-only, bounded')
const key = await mintCollectKey()
const real = owner({ collect: { v: 1, pub: key.pub, priv: key.priv } })
const rev = await formRev(real)
const sealFor = (rid: string, form = real.docId): Promise<Envelope> =>
  seal({ rid, at: 1, rev, answers: { q1: `TYPED-${rid}` } }, { docId: form, pub: key.pub })
const e1 = await sealFor('ra'), e2 = await sealFor('rb'), e3 = await sealFor('rc'), foreign = await sealFor('rd', 'doc-other')
{
  const c = collectorCopy(real)!
  ok(appendSealed(c, [e1]) === 1 && appendSealed(c, [e2, e1]) === 1 && J(c.sealed) === J([e1, e2]), 'envelopes append in order, each ciphertext once')
  ok(appendSealed(c, [foreign]) === 0 && appendSealed(c, [await sealFor('re', c.docId)]) === 0 && c.sealed!.length === 2, 'one sealed for another form, or for the collector\'s own docId, is not kept')
  ok(appendSealed(c, [{ ...e3, answers: { q1: 'PLAIN' } } as unknown as Envelope]) === 0 && !J(c).includes('PLAIN'), 'an envelope with an eighth field is not kept: no plaintext rides along')
  ok(appendSealed(c, [{ ...e3, zz: 'PLAIN' } as unknown as Envelope]) === 0 && !J(c).includes('PLAIN'), 'nor when that field sorts after all seven')
  ok(!J(c).includes('TYPED-') && !J(c).includes(key.priv), 'nothing typed, and no private key, is anywhere in the collector')
  const opened = await open(c.sealed![0], { docId: real.docId, priv: key.priv }) as { answers: Record<string, string> } | null
  ok(opened?.answers.q1 === 'TYPED-ra', 'and the owner\'s key opens what it holds (the control)')

  const p = parseDoc(J({ ...c, sealed: [e1, 'junk', null, { ...e2, extra: 1 }, foreign, e1, e2] }))
  ok(p.ok && J(p.doc.sealed) === J([e1, e2]) && p.repaired.includes('sealed: 5 dropped'), 'on load only exact envelopes for this form stay, and the rest is counted')
  const absent = parseDoc(J({ ...c, sealed: undefined }))
  ok(absent.ok && J(absent.doc.sealed) === '[]', 'a collector with no list at all loads with an empty one')
  const planted = parseDoc(J({ ...c, collect: { ...c.collect, priv: PRIV }, responses: owner().responses }))
  ok(planted.ok && !J(planted.doc).includes(PRIV) && !J(planted.doc).includes('SECRET-ANSWER'), 'a private key or responses planted in a collector are dropped on load')
  for (const collects of [undefined, '', 7, 'x'.repeat(257)]) {
    ok(!parseDoc(J({ ...c, collects })).ok, `a collector whose form is ${J(collects)?.slice(0, 12)} is refused, not guessed`)
  }
  ok(!parseDoc(J({ ...c, collect: undefined })).ok, 'a collector with no public key is refused')
  for (const copy of [undefined, 'form']) {
    const o = parseDoc(J({ ...real, copy, sealed: [e1], collects: 'x' }))
    ok(o.ok && !('sealed' in o.doc) && !('collects' in o.doc), `copy ${J(copy)}: neither field stays on a copy that is not a collector`)
  }

  const many = Array.from({ length: MAX_SEALED + 1 }, (_, i) => ({ ...e1, ct: String(i).padStart(6, 'A') + e1.ct.slice(6) }))
  const capped = readSealed(many, real.docId)
  ok(capped.kept.length === MAX_SEALED && capped.dropped === 1, `at most ${MAX_SEALED} are kept`)
  const full = collectorCopy(real)!
  full.sealed = many.slice(0, MAX_SEALED - 1)
  ok(!sealedFull(full) && appendSealed(full, [many[MAX_SEALED - 1]]) === 1 && sealedFull(full) && appendSealed(full, [e2]) === 0, 'full is known before a response is lost to it')
  const low = collectorCopy(real)!
  low.sealed = [e1]
  ok(absorbSealed(low, [e2, 'junk', foreign]) && J(low.sealed) === J([e1, e2]) && absorbSealed(low, undefined), 'absorbing another copy takes in what it has; junk and no list at all lose nothing')
  const union = collectorCopy(real)!
  union.sealed = [e1, e3]
  const left = [...union.sealed], right = [e2, e3]
  ok(absorbSealed(union, right) && union.sealed.length === 3 && holdsSealed(union.sealed, left) && holdsSealed(union.sealed, right) && !holdsSealed(left, right),
    'the union holds everything either side held, each once')
  ok(!absorbSealed(full, [e2]) && full.sealed!.length === MAX_SEALED, 'and says no when there is no room, so the other copy is not written over')
  const near = collectorCopy(real)!
  near.sealed = many.slice(0, MAX_SEALED - 1)
  ok(!absorbSealed(near, [e1, e2]) && near.sealed.length === MAX_SEALED - 1 && !sealedFull(near), 'all or nothing: a union one too many changes nothing here either')
  const fat = { ...e1, ct: 'B'.repeat(600_000) }
  const bytes = readSealed(Array.from({ length: 80 }, (_, i) => ({ ...fat, ct: String(i).padStart(4, 'B') + fat.ct.slice(4) })), real.docId)
  ok(bytes.kept.length > 10 && bytes.kept.length < 80 && bytes.bytes <= MAX_SEALED_BYTES, 'and never more than the byte cap')
}

H('a collector file handed back is read as text')
{
  const c = collectorCopy(real)!
  appendSealed(c, [e1, e2])
  const block = (body: string): string => `<script type="application/bento+json" id="bento-doc">${body}</script>`
  const esc = (d: unknown): string => J(d).replace(/</g, '\\u003c')
  const page = (body: string): string => `<!doctype html><html><body>${body}</body></html>`
  const good = page(block(esc(c)))
  ok(looksLikeHtml(good) && J(envelopesFromFileText(good, real.docId)) === J([e1, e2]), 'its envelopes come out, in order')
  ok(J(readEnvelopes(encodeFileMany([e1, e2]))) === J([e1, e2]) && !looksLikeHtml(encodeFileMany([e1, e2])), 'and the response file it can save instead holds the same ones')
  const refused: [string, string][] = [
    ['two document blocks', page(block(esc(c)) + block(esc(c)))],
    ['a block inside a comment', page(`<!-- ${block(esc(c))} -->`)],
    ['an unterminated block', page('<script type="application/bento+json" id="bento-doc">' + esc(c))],
    ['a body that is not JSON', page(block('{nope'))],
    ['a form copy', page(block(esc(respondentCopy(real))))],
    ['a form copy with a planted list', page(block(esc({ ...respondentCopy(real), collects: real.docId, sealed: [e1] })))],
    ['another form\'s collector', page(block(esc({ ...c, collects: 'doc-other' })))],
    ['a password-protected file', page(block(esc({ format: 'bento/enc', v: 1 })))],
    ['a page with no document', page('hello')],
    ['a file past the size cap', good + ' '.repeat(MAX_COLLECTOR_FILE_CHARS)],
  ]
  for (const [name, t] of refused) ok(!readCollectorFile(t, real.docId).ok, `${name}: refused`)
  const ver = (version: unknown) => { const x = readCollectorFile(page(block(esc({ ...c, version }))), real.docId); return x.ok && x.newer }
  ok(ver(VERSION) === false && ver(VERSION + 1) === true && ver(undefined) === true, 'a newer version, or none, is marked as not to be written over')
  ok(readCollectorFile(page(block(esc({ ...c, docId: 'anything-at-all' }))), real.docId).ok, 'the file\'s own docId is not what ties it to the form')
}

H('the thumbnail still shows a copy\'s first questions, and an owner file\'s title and count only')
{
  const SECRET = 'Zebra Answer Forty-Two'
  const owner: FormDoc = {
    format: FORMAT, version: VERSION, docId: 'doc-still', title: 'Still life', description: 'Owner-only words',
    collect: { v: 1, pub: 'PUB', priv: 'PRIVATE-KEY-MATERIAL' },
    pages: [{ id: 'p1', items: [
      { id: 'q1', type: 'choice', label: 'First question', required: true, options: ['A', 'B', 'C', 'D', 'E', 'F'].map((l) => ({ id: `o${l}`, label: l })) },
      { id: 'n1', type: 'note', label: 'A note' },
      { id: 'q2', type: 'text', label: 'Second' }, { id: 'q3', type: 'text', label: 'Third' },
      { id: 'q4', type: 'text', label: 'Fourth' }, { id: 'q5', type: 'text', label: 'Fifth' },
    ] }, { id: 'p2', items: [{ id: 'q6', type: 'text', label: 'On page two' }] }],
    responses: { r1: { rid: 'r1', at: 1, rev: 'x', answers: { q2: SECRET } } },
  }
  const o = previewContent(owner)
  ok(o.kind === 'owner' && o.title === 'Still life' && o.count === 6 && !J(o).includes(SECRET) && !J(o).includes('PRIVATE') && !J(o).includes('First question') && !J(o).includes('Owner-only'),
    `an owner file: the title and the question count, no answer, key, label or description (${J(o)})`)
  const c = previewContent(respondentCopy(owner)!)
  ok(c.kind === 'copy' && c.questions.length === PREVIEW_QUESTIONS && c.questions[0].label === 'First question' && c.questions[0].required
    && c.questions[0].options.length === PREVIEW_OPTIONS && c.questions[0].more === 2 && c.more === 1 && c.description === 'Owner-only words'
    && !J(c).includes('A note') && !J(c).includes('On page two'),
  `a form copy: the first page's first questions, options cut with a count, no note, nothing from page two (${J(c)})`)
  const grid = previewContent({ ...respondentCopy(owner)!, pages: [{ id: 'p1', items: [
    { id: 'g', type: 'matrix', label: 'Grid', rows: [{ id: 'r1', label: 'Food' }, { id: 'r2', label: 'Venue' }], options: [{ id: 'c1', label: 'Bad' }, { id: 'c2', label: 'Good' }] },
  ] }] })
  ok(grid.kind === 'copy' && J(grid.questions[0].options) === J(['Food', 'Venue']),
    `a grid shows the rows it asks about, not its column headings (${J(grid)})`)
  const col = previewContent({ ...collectorCopy(owner)!, sealed: [{ v: 1, ct: SECRET } as unknown as Envelope] })
  ok(col.kind === 'copy' && !J(col).includes(SECRET), 'a collector: the same, and nothing of what it collected')
  // where the still (#1178) meets recall and hidden fields (#1211)
  const rc = previewContent({ ...respondentCopy(owner)!, pages: [{ id: 'p1', items: [
    { id: 'src', type: 'hidden', label: '', param: 'source' },
    { id: 'nm', type: 'text', label: 'Your name' },
    { id: 'hi', type: 'text', label: 'Hello {{nm}}, from {{src}}?' },
  ] }] })
  ok(rc.kind === 'copy' && rc.questions.length === 2 && rc.questions[0].label === 'Your name' && rc.questions[1].label === 'Hello ___, from ___?' && !J(rc).includes('{{'),
    `a still leaves a hidden field out and shows a recalled answer as a blank, never its token (${J(rc)})`)
}

H('validation rules and closing: parse and repair')
{
  const base = { format: FORMAT, version: 1, docId: 'doc-rules', title: 'R' }
  const good = {
    ...base,
    settings: { closed: true, closesAt: '2026-12-24T12:00:00.000Z', closedMessage: 'Thanks, we are full.' },
    pages: [{ id: 'p1', items: [
      { id: 'm', type: 'multi', label: 'M', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], minPick: 1, maxPick: 2 },
      { id: 't', type: 'text', label: 'T', minLength: 2, maxLength: 10, pattern: '[0-9]+', patternHint: 'Digits, please' },
      { id: 'u', type: 'text', label: 'U', pattern: '([a-' },
      { id: 'n', type: 'number', label: 'N', integer: true },
      { id: 'n2', type: 'number', label: 'N2', integer: false },
      { id: 'd', type: 'date', label: 'D', minDate: '2026-01-01', maxDate: '2026-12-31' },
    ] }],
  }
  const g = parseDoc(JSON.stringify(good))
  ok(g.ok && g.repaired.length === 0 && J(g.doc) === J(good), 'well-formed rules and closing fields parse unchanged, nothing repaired')
  ok(g.ok && g.doc.pages[0].items[2].pattern === '([a-', 'a pattern that does not compile is KEPT (it may be a newer engine\'s syntax); fill ignores it and lint says so')

  const bad = {
    ...base,
    settings: { closed: 'yes', closesAt: 'next tuesday', closedMessage: 42, confirm: 'kept' },
    pages: [{ id: 'p1', items: [
      { id: 'm1', type: 'multi', label: '', minPick: 0, maxPick: 2.5 },
      { id: 'm2', type: 'multi', label: '', minPick: 3, maxPick: 2 },
      { id: 't1', type: 'text', label: '', minLength: -1, pattern: 'x'.repeat(201), patternHint: ['no'] },
      { id: 't2', type: 'text', label: '', minLength: 9, maxLength: 4, pattern: 7 },
      { id: 'n', type: 'number', label: '', integer: 'true' },
      { id: 'd1', type: 'date', label: '', minDate: '2026-02-30', maxDate: 20261231 },
      { id: 'd2', type: 'date', label: '', minDate: '2026-12-31', maxDate: '2026-01-01' },
    ] }],
  }
  const a = parseDoc(JSON.stringify(bad))
  const b = parseDoc(JSON.stringify(bad))
  ok(a.ok && b.ok && J(a.doc) === J(b.doc) && J(a.repaired) === J(b.repaired), 'repairs are deterministic: two readers of one damaged file agree')
  const it = (id: string) => (a.ok ? a.doc.pages[0].items.find((i) => i.id === id) : undefined) as Record<string, unknown>
  const want = [
    'page 1 item 1: minPick', 'page 1 item 1: maxPick', 'page 1 item 2: minPick', 'page 1 item 2: maxPick',
    'page 1 item 3: minLength', 'page 1 item 3: pattern', 'page 1 item 3: patternHint',
    'page 1 item 4: minLength', 'page 1 item 4: pattern', 'page 1 item 5: integer',
    'page 1 item 6: minDate', 'page 1 item 6: maxDate', 'page 1 item 7: minDate', 'page 1 item 7: maxDate',
    'settings.closed', 'settings.closesAt', 'settings.closedMessage',
  ]
  ok(a.ok && want.every((w) => a.repaired.includes(w)), `every malformed rule is dropped and reported (${a.ok ? a.repaired.join('; ') : ''})`)
  ok(a.ok && ['m1', 'm2', 't1', 'n', 'd1', 'd2'].every((id) => !['minPick', 'maxPick', 'minLength', 'pattern', 'patternHint', 'integer', 'minDate', 'maxDate'].some((k) => k in it(id))),
    'nothing malformed survives')
  ok(a.ok && it('t2').maxLength === 4 && !('minLength' in it('t2')), 'a minLength above maxLength drops the minimum and keeps the maximum the older build already enforced')
  ok(a.ok && a.doc.settings?.confirm === 'kept' && Object.keys(a.doc.settings ?? {}).join() === 'confirm', 'other settings stay as they were')
  const notObj = parseDoc(JSON.stringify({ ...base, settings: 'odd', pages: [] }))
  ok(notObj.ok && notObj.doc.settings === undefined && notObj.repaired.includes('settings'), 'settings that are not an object go, and are reported (no closing to read)')

  // the copies: rules and closing travel; they are the respondent's to meet
  const owner = { ...(g.ok ? g.doc : good), collect: { v: 1, pub: 'PUB', priv: 'PRIV' } } as FormDoc
  const copy = respondentCopy(owner)!
  ok(copy.settings?.closed === true && copy.settings?.closesAt === good.settings.closesAt && copy.settings?.closedMessage === good.settings.closedMessage,
    'the form copy carries the closing switch, time and message')
  ok(J(copy.pages) === J(owner.pages), 'the form copy carries every rule')
}

H('validation rules and closing: the revision')
{
  const base = { format: FORMAT, version: 1, docId: 'doc-rev', title: 'R', pages: [{ id: 'p1', items: [{ id: 'm', type: 'multi', label: 'M', options: [{ id: 'a', label: 'A' }] }] }] } as unknown as FormDoc
  const r0 = await formRev(base)
  const closed = await formRev({ ...base, settings: { closed: true, closesAt: '2026-12-24T12:00:00.000Z', closedMessage: 'x' } })
  ok(r0 === closed, 'closing a form does not change its revision: responses already in stay current')
  const ruled = await formRev({ ...base, pages: [{ id: 'p1', items: [{ ...base.pages[0].items[0], minPick: 1 }] }] })
  ok(ruled !== r0, 'a rule is part of the question, so it is part of the revision (like maxLength)')}

H('branching and endings: kept, repaired, reported, carried, revised')
{
  const JUMP = { if: { all: [{ q: 'q1', op: 'answered' }] }, to: 'p2', why: 'newer-key' }
  const flow = (over: Record<string, unknown> = {}) => owner({
    pages: [{ ...pages()[0], jumps: [JUMP], next: 'submit' }, pages()[1]],
    endings: [{ id: 'e1', title: 'Thanks', text: 'Bye', showIf: { all: [{ q: 'q1', op: 'answered' }] }, mood: 'warm' }],
    ...over,
  })
  const good = parseDoc(J(flow()))
  ok(good.ok && good.repaired.length === 0, 'valid jumps, next and endings need no repair')
  ok(good.ok && J(good.doc.pages[0].jumps) === J([JUMP]) && good.doc.pages[0].next === 'submit', 'valid jumps and next are kept, unknown keys too')
  ok(good.ok && good.doc.endings?.[0].mood === 'warm' && good.doc.endings[0].title === 'Thanks', 'an ending keeps its fields and unknown keys')
  const dangling = parseDoc(J(owner({ pages: [{ ...pages()[0], next: 'p9', jumps: [{ if: {}, to: 'p1' }] }, pages()[1]] })))
  ok(dangling.ok && dangling.repaired.length === 0 && dangling.doc.pages[0].next === 'p9' && dangling.doc.pages[0].jumps?.length === 1,
    'a dangling or backward target is data, not damage: kept (lint warns, logic ignores it)')

  const bad = parseDoc(J(owner({
    pages: [
      { ...pages()[0], next: 'bad id!', jumps: [JUMP, null, { to: 'p2' }, { if: 'x', to: 'p2' }, { if: {}, to: 5 }, { if: {}, to: 'submit' }] },
      { ...pages()[1], jumps: 'nope', next: 3 },
    ],
    endings: [{ id: 'e1', text: 5, title: 9, showIf: 'x' }, 'junk', { id: 'e1', text: 'dup' }, { text: 'no id' }],
  })))
  ok(bad.ok, 'malformed branching never refuses the file')
  if (bad.ok) {
    const d = bad.doc
    ok(J(d.pages[0].jumps) === J([JUMP, { if: {}, to: 'submit' }]), 'jumps that are not jumps are dropped, the rest kept in order')
    ok(d.pages[0].next === undefined && d.pages[1].next === undefined && d.pages[1].jumps === undefined, 'a next that is not a destination, and jumps that are not a list, are dropped')
    ok(J(d.endings?.map((e) => [e.id, e.text, e.title ?? null, e.showIf ?? null])) === J([['e1', '', null, null], ['end2', 'dup', null, null], ['end3', 'no id', null, null]]),
      'endings: junk dropped, a duplicate or missing id renumbered by position, a bad text, title or condition repaired')
    ok(J(bad.repaired) === J(['page 1: next', 'page 1: jumps: 4 dropped', 'page 2: next', 'page 2: jumps', 'endings: 1 dropped',
      'ending 1: text', 'ending 1: title', 'ending 1: showIf', 'ending 2: id', 'ending 3: id']), `every repair is reported (${bad.repaired.join(', ')})`)
    const again = parseDoc(J(owner({ pages: [{ ...pages()[0], next: 'bad id!', jumps: [JUMP, null] }, pages()[1]], endings: [{ text: 'x' }] })))
    const twice = parseDoc(J(owner({ pages: [{ ...pages()[0], next: 'bad id!', jumps: [JUMP, null] }, pages()[1]], endings: [{ text: 'x' }] })))
    ok(again.ok && twice.ok && J(again.doc) === J(twice.doc), 'repairs are deterministic')
  }
  const notList = parseDoc(J(owner({ endings: { id: 'e1', text: 'x' } })))
  ok(notList.ok && notList.doc.endings === undefined && notList.repaired.includes('endings'), 'endings that are not a list are dropped and reported')
  const many = parseDoc(J(owner({
    pages: [{ ...pages()[0], jumps: Array.from({ length: MAX_JUMPS + 5 }, () => JUMP) }, pages()[1]],
    endings: Array.from({ length: MAX_ENDINGS + 3 }, (_, i) => ({ id: `e${i}`, text: 't' })),
  })))
  ok(many.ok && many.doc.pages[0].jumps?.length === MAX_JUMPS && many.doc.endings?.length === MAX_ENDINGS &&
    many.repaired.includes('page 1: jumps: 5 dropped') && many.repaired.includes('endings: 3 dropped'), 'jumps and endings are bounded, and the cut is reported')

  const copy = respondentCopy(flow())!
  ok(J(copy.pages[0].jumps) === J([JUMP]) && copy.pages[0].next === 'submit' && J(copy.endings) === J(flow().endings), 'the form copy carries the jumps, next and endings')
  ok(J(collectorCopy(flow())!.endings) === J(flow().endings), 'and so does a collector copy')

  const rev = await formRev(owner())
  ok(await formRev(flow({ pages: pages() })) === rev, 'endings are NOT part of the revision: rewording an ending orphans no response')
  ok(await formRev(owner({ pages: [{ ...pages()[0], jumps: [JUMP] }, pages()[1]] })) !== rev, 'a jump is part of it')
  ok(await formRev(owner({ pages: [{ ...pages()[0], next: 'submit' }, pages()[1]] })) !== rev, 'a next is part of it')
  ok(await formRev(respondentCopy(flow())!) === await formRev(flow()), 'owner file and form copy agree with branching and endings')
}

H('calculations: kept, repaired, reported, carried, revised')
{
  const VARS = [{ id: 's', name: 'Score', start: 2, unit: 'pts' }, { id: 't', name: 'Total' }]
  const calc = (over: Record<string, unknown> = {}) => owner({
    vars: VARS,
    pages: [
      { ...pages()[0], items: [
        pages()[0].items[0],
        { id: 'q2', type: 'choice', label: 'Colour', options: [{ id: 'o1', label: 'Red', add: { s: 3 } }, { id: 'o2', label: 'Blue', add: { s: -1, t: 0.5 } }], correct: ['o2'], points: 3 },
        { id: 'yn', type: 'yesno', label: 'Ok?', addYes: { t: 4 }, addNo: { s: 1 } },
      ], jumps: [{ if: { all: [{ q: 'var:s', op: 'gt', v: 3 }] }, to: 'submit' }] },
      { ...pages()[1], items: [pages()[1].items[0], { id: 'q4', type: 'number', label: 'How many', addAnswer: { t: 2 } }] },
    ],
    endings: [{ id: 'e1', text: 'You got {{var:s}}', showIf: { all: [{ q: 'var:s', op: 'gt', v: 7 }] } }],
    settings: { confirm: 'Total: {{var:t}}' },
    ...over,
  })
  const good = parseDoc(J(calc()))
  ok(good.ok && good.repaired.length === 0, 'valid variables and add maps need no repair')
  ok(good.ok && J(good.doc.vars) === J(VARS) && J(good.doc.pages[0].items[1].options?.[1].add) === J({ s: -1, t: 0.5 }) &&
    J(good.doc.pages[1].items[1].addAnswer) === J({ t: 2 }), 'variables (unknown keys too) and every add map are kept')
  const dangling = parseDoc(J(calc({ vars: [VARS[1]] })))
  ok(dangling.ok && dangling.repaired.length === 0 && J(dangling.doc.pages[0].items[1].options?.[0].add) === J({ s: 3 }),
    'an add naming a variable that is not there is data, not damage: kept (lint warns)')

  const bad = parseDoc(J(owner({
    vars: [{ id: 's', name: 7, start: 'x' }, 'junk', { id: 's', name: 'dup' }, { name: 'no id', start: MAX_ADD * 10 }],
    pages: [{ ...pages()[0], items: [
      { id: 'q2', type: 'choice', label: 'C', options: [{ id: 'o1', label: 'A', add: { s: 'NaN', 'bad id!': 1, t: 2 } }, { id: 'o2', label: 'B', add: [1] }] },
      { id: 'yn', type: 'yesno', label: 'Y', addYes: 'x', addNo: { s: Infinity } },
    ] }],
  })))
  ok(bad.ok, 'malformed calculations never refuse the file')
  if (bad.ok) {
    const d = bad.doc
    ok(J(d.vars?.map((v) => [v.id, v.name, v.start ?? null])) === J([['s', '', null], ['v2', 'dup', null], ['v3', 'no id', null]]),
      'variables: junk dropped, a duplicate or missing id renumbered by position, a bad name or start repaired')
    const items = d.pages[0].items
    ok(J(items[0].options?.[0].add) === J({ t: 2 }) && items[0].options?.[1].add === undefined && items[1].addYes === undefined && items[1].addNo === undefined,
      'an add map keeps only safe ids with bounded finite numbers; one left empty, or not a map, is dropped')
    ok(J(bad.repaired) === J(['page 1 item 1 option 1: add', 'page 1 item 1 option 2: add', 'page 1 item 2: addYes', 'page 1 item 2: addNo',
      'vars: 1 dropped', 'variable 1: name', 'variable 1: start', 'variable 2: id', 'variable 3: id', 'variable 3: start']), `every repair is reported (${bad.repaired.join(', ')})`)
  }
  const many = parseDoc(J(owner({ vars: Array.from({ length: MAX_VARS + 4 }, (_, i) => ({ id: `v${i}`, name: 'n' })) })))
  ok(many.ok && many.doc.vars?.length === MAX_VARS && many.repaired.includes('vars: 4 dropped'), 'variables are bounded, and the cut is reported')
  const notList = parseDoc(J(owner({ vars: { id: 's' } })))
  ok(notList.ok && notList.doc.vars === undefined && notList.repaired.includes('vars'), 'variables that are not a list are dropped and reported')
  const clash = parseDoc(J(owner({ vars: [{ id: 'q2', name: 'same as a question' }, { id: 'p1', name: 'same as a page' }] })))
  ok(clash.ok && J(clash.doc.vars?.map((v) => v.id)) === J(['v1', 'v2']) && clash.repaired.includes('variable 1: id') && clash.repaired.includes('variable 2: id'),
    `a variable id a question or page already holds is renumbered and reported: the builder and lint address them all by id (${clash.ok ? J(clash.doc.vars) : ''})`)

  const copy = respondentCopy(calc())!
  ok(J(copy.vars) === J(VARS) && J(copy.pages[0].items[1].options?.[0].add) === J({ s: 3 }) && J(copy.pages[0].items[2].addYes) === J({ t: 4 }) &&
    copy.settings?.confirm === 'Total: {{var:t}}', 'the form copy carries the variables and what answers add (fill mode computes them)')
  ok(copy.pages[0].items[1].correct === undefined && copy.pages[0].items[1].options?.[1].add !== undefined, 'stripping the answer key leaves the add maps')
  ok(J(collectorCopy(calc())!.vars) === J(VARS), 'and so does a collector copy')

  const rev = await formRev(calc())
  const reweighted = calc()
  reweighted.pages[0].items[1].options![0].add = { s: 30 }
  reweighted.pages[0].items[2].addYes = { s: 1 }
  delete reweighted.pages[1].items[1].addAnswer
  ok(await formRev(reweighted) === rev && await formRev(calc({ vars: [] })) === rev, 're-weighting an answer or changing the variables orphans no response (not in the revision)')
  ok(await formRev(calc({ pages: pages() })) === await formRev(owner()), 'a form with add maps has the revision of the same form without them')
  ok(await formRev(respondentCopy(calc())!) === rev, 'owner file and form copy agree with calculations')
}

H('signature and file: additive, and they survive an older build')
{
  const items = [
    { id: 's', type: 'signature', label: 'Sign' },
    { id: 'f', type: 'file', label: 'Scan', accept: ['.pdf'], maxSize: 4096 },
    { id: 'x', type: 'paragraph', label: 'Notes' },
  ]
  const text = J({ format: FORMAT, version: 1, docId: 'd-sig', title: 't', pages: [{ id: 'p1', items }], collect: { v: 1, pub: 'k', priv: 'p' } })
  const r = parseDoc(text)
  ok(r.ok && r.repaired.length === 0 && J(r.doc) === text && VERSION === 1, 'a form with a signature and a file question parses unchanged at version 1, nothing repaired')
  const copy = r.ok ? respondentCopy(r.doc) : null
  ok(J(copy?.pages[0].items[1]) === J(items[1]), 'the form copy carries the file question\'s accept and maxSize')
  ok(Object.keys(newItem('signature')).sort().join() === 'id,label,type' && Object.keys(newItem('file')).sort().join() === 'id,label,type', 'new signature and file items carry no default field')

  // The largest file answer, a long drawn signature and a long text: through
  // readAnswer and readResponse (unchanged from the build before these types,
  // so an older owner file keeps them as they are), then sealed and opened.
  const file = attach.encodeFile({ name: 'scan.pdf', type: 'application/pdf', size: attach.MAX_FILE_BYTES, data: attach.bytesToB64(new Uint8Array(attach.MAX_FILE_BYTES).fill(200)) })
  const sig = attach.sigPath([Array.from({ length: 3000 }, (_, i) => [(i * 7) % 600, (i * 13) % 200])])
  ok(J(readAnswer(file)) === J(file) && readAnswer(sig) === sig && sig.length > 10_000, 'readAnswer keeps the largest file answer and a long signature as they are')
  if (r.ok) {
    const answers = { s: sig, f: file, x: 'y'.repeat(20_000) }
    const back = readResponse(r.doc, { rid: 'r1', at: 1, rev: 'v', answers })
    ok(J(back?.answers) === J(answers), 'readResponse keeps all three')
    const key = await mintCollectKey()
    const env = await seal({ rid: 'r1', at: 1, rev: 'v', answers }, { docId: 'd-sig', pub: key.pub })
    const opened = await open(env, { docId: 'd-sig', priv: key.priv })
    ok(J(readResponse(r.doc, opened)?.answers) === J(answers), 'a response that big still seals into one envelope and opens back whole')
  }
}

H('hidden fields: a new item type, additive')
{
  ok(ITEM_TYPES.includes('hidden'), 'hidden is an item type')
  const fresh = newItem('hidden')
  ok(fresh.label === '' && isSafeId(fresh.param), 'a new hidden field has an empty label and its name in param')
  const doc = {
    format: FORMAT, version: 1, docId: 'doc-h', title: 'H', collect: { v: 1, pub: PUB, priv: PRIV },
    pages: [{ id: 'p1', items: [
      { id: 'name', type: 'text', label: 'Name {{src1}}' },
      { id: 'src1', type: 'hidden', label: '', param: 'src', future: { kept: true } },
    ] }],
    settings: { confirm: 'Thanks {{name}}' },
  }
  const r = parseDoc(JSON.stringify(doc))
  ok(r.ok && r.repaired.length === 0, `a document with a hidden field reads with no repair (${r.ok ? J(r.repaired) : r.err})`)
  if (r.ok) {
    const again = parseDoc(JSON.stringify(r.doc))
    const h = again.ok ? again.doc.pages[0].items[1] : null
    ok(!!h && h.type === 'hidden' && h.param === 'src' && h.label === '' && J(h.future) === '{"kept":true}' &&
      again.ok && again.doc.pages[0].items[0].label === 'Name {{src1}}' && again.doc.settings?.confirm === 'Thanks {{name}}',
    'it round-trips: type, param, empty label, unknown fields and raw recall tokens kept')
    const copy = respondentCopy(r.doc)!
    const ch = copy.pages[0].items[1]
    ok(ch.type === 'hidden' && ch.param === 'src' && copy.settings?.confirm === 'Thanks {{name}}' && !J(copy).includes(PRIV),
      'respondentCopy keeps the hidden field (the copy must fill it) and the tokens, and no private key')
    const col = collectorCopy(r.doc)!
    ok(col.pages[0].items[1].param === 'src', 'so does the collector copy')
    const resp = readResponse(r.doc, { rid: 'rid1', at: 1, rev: 'x', answers: { src1: 'newsletter', name: 'Ada', stranger: 'x' } })
    ok(!!resp && resp.answers.src1 === 'newsletter' && strayAnswers(r.doc, resp) === 1, 'a response carries the hidden field\'s value, keyed by its id')
  }
  // what an OLDER build sees: an unknown type kept as data, shown as a note
  // with its label. The label is empty, so no field name reaches a respondent.
  const older = parseDoc(JSON.stringify({ ...doc, pages: [{ id: 'p1', items: [{ id: 'x', type: 'hidden-v9', label: '', param: 'src' }] }] }))
  ok(older.ok && older.doc.pages[0].items[0].type === 'hidden-v9' && older.doc.pages[0].items[0].param === 'src' && older.repaired.length === 0,
    'an item type a build does not know keeps its type and fields, unrepaired (the rule an older build applies to hidden)')
}

H('content languages (rule 8): parse, repair, copies, revision')
{
  const tr = () => owner({
    languages: ['en', 'de'],
    tr: { de: { title: 'Mittagessen', description: 'Kurz', confirm: 'Danke', future: 'kept' } },
    pages: pages().map((p, pi) => ({
      ...p,
      ...(pi === 0 ? { tr: { de: { title: 'Über Sie' } } } : {}),
      items: p.items.map((i) => i.id === 'q2'
        ? { ...i, tr: { de: { label: 'Farbe', options: { o1: 'Rot', o2: 'Blau' }, help: 'Eine', extra: 1 } } }
        : i.id === 'q1' ? { ...i, tr: { de: { label: 'Ihr Name' } } } : i),
    })),
  })
  const good = parseDoc(J(tr()))
  ok(good.ok && good.repaired.length === 0, 'a well-formed translated form parses with no repairs')
  ok(good.ok && J(good.doc.tr) === J(tr().tr) && J(good.doc.pages[0].items[1].tr) === J(tr().pages[0].items[1].tr), 'translations and their unknown fields survive a round trip')
  ok(isLangCode('de') && isLangCode('zh-Hant') && isLangCode('pt-BR') && !isLangCode('__proto__') && !isLangCode('d') && !isLangCode('en_US') && !isLangCode(7), 'isLangCode takes BCP 47 shapes only')

  const bad = J(owner({
    languages: ['en', 'EN', 'de', 'not a code', 7, 'fr'],
    tr: { de: { title: 5, description: 'ok' }, PROTO: { title: 'x' }, xx_bad: { title: 'y' }, fr: 'not an object' },
    pages: [{ id: 'p1', tr: 'junk', items: [
      { id: 'q1', type: 'choice', label: 'L', options: [{ id: 'o1', label: 'A' }],
        tr: { de: { label: 'x'.repeat(MAX_LABEL + 1), options: { o1: 'Ä', 'bad id': 'z', o2: 3 }, rows: 'nope' } } },
    ] }],
  })).replace('"PROTO"', '"__proto__"')
  ok(bad.includes('"__proto__":{"title"'), '(the fixture carries a __proto__ language key as JSON does)')
  const a = parseDoc(bad), b = parseDoc(bad)
  ok(a.ok && b.ok && J(a.doc) === J(b.doc) && J(a.repaired) === J(b.repaired), 'repairs to translations are deterministic')
  if (a.ok) {
    ok(J(a.doc.languages) === J(['en', 'de', 'fr']), 'languages: codes only, each once (case-insensitive), in order')
    ok(a.repaired.includes('languages'), 'and the repair is reported')
    ok(J(Object.keys(a.doc.tr ?? {})) === J(['de']) && a.doc.tr!.de.title === undefined && a.doc.tr!.de.description === 'ok', 'doc tr: a non-code key, a non-object entry and a non-text field are dropped; the rest stays')
    ok(Object.getPrototypeOf(a.doc.tr) === Object.prototype, 'a __proto__ language key never becomes a prototype')
    ok(a.doc.pages[0].tr === undefined, 'a page tr that is not a map is dropped')
    const it = a.doc.pages[0].items[0].tr!.de
    ok(it.label === undefined && J(it.options) === J({ o1: 'Ä' }) && it.rows === undefined, 'item tr: an oversize label, a bad option id or value and a non-map list are dropped')
    ok(a.repaired.some((r) => r.startsWith('page 1 item 1: tr de options')), 'each drop is reported by where it was')
  }
  const many = parseDoc(J(owner({ languages: Array.from({ length: MAX_LANGUAGES + 5 }, (_, i) => `l${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`) })))
  ok(many.ok && many.doc.languages!.length === MAX_LANGUAGES, `at most ${MAX_LANGUAGES} languages are kept`)
  const none = parseDoc(J(owner({ languages: 'en' })))
  ok(none.ok && none.doc.languages === undefined && none.repaired.includes('languages'), 'languages that is not a list is dropped and reported')

  const copy = respondentCopy(tr())!
  ok(J(copy.languages) === J(['en', 'de']) && J(copy.tr) === J(tr().tr) && J(copy.pages[0].items[1].tr) === J(tr().pages[0].items[1].tr) && J(copy.pages[0].tr) === J(tr().pages[0].tr), 'the form copy carries the languages and every translation')
  ok(J(collectorCopy(tr())!.tr) === J(tr().tr), 'and so does the collector')
  const plain = owner()
  const rev = await formRev(plain)
  ok(await formRev(tr()) === rev, 'translations do not change the revision: a response in any language answers the same ids')
  ok(await formRev(copy) === rev, 'and the form copy agrees')
}

H('readResponse keeps the language a response was given in')
{
  const d = owner()
  const base = { rid: 'r9', at: 5, rev: 'rv', answers: { q1: 'Ada' } }
  ok(readResponse(d, { ...base, lang: 'de' })?.lang === 'de', 'a well-formed code is kept')
  ok(J(Object.keys(readResponse(d, { ...base, lang: 'de' })!).sort()) === J(['answers', 'at', 'lang', 'rev', 'rid']), 'and is the only field it adds')
  for (const bad of ['__proto__', 'x'.repeat(40), 7, { de: 1 }, '<b>']) ok(readResponse(d, { ...base, lang: bad })!.lang === undefined, `a language of ${J(bad).slice(0, 20)} is dropped, the response kept`)
}

// ───────────────────────────────────────────── 5. version history restores
{
  const now = starterDoc()
  now.collect = { v: 1, pub: 'PUB', priv: 'PRIV' }
  const version = JSON.parse(JSON.stringify(now)) as FormDoc
  version.title = 'Older title'
  version.pages[0].items[0].label = 'Older wording'
  version.responses = { 'r-old': { rid: 'r-old', at: 1, rev: 'x', answers: {} } }
  version.collect = { v: 1, pub: 'OTHER', priv: 'OTHERPRIV' }
  ok(questionsKey(version) !== questionsKey(now), 'questionsKey sees a changed title or question')
  const same = JSON.parse(JSON.stringify(now)) as FormDoc
  same.responses = { a: { rid: 'a', at: 2, rev: 'y', answers: {} } }
  same.modified = '2030-01-01T00:00:00.000Z'
  ok(questionsKey(same) === questionsKey(now), 'questionsKey ignores responses, the key and the modified time (nothing a restore changes)')

  const store = new Store(now)
  // a response that arrived AFTER the version was kept
  store.commit(() => { store.doc.responses = { 'r-new': { rid: 'r-new', at: 3, rev: 'z', answers: {} } } }, { undoable: false })
  const newerTitle = store.doc.title
  store.replaceDoc(version)
  ok(store.doc.title === 'Older title' && store.doc.pages[0].items[0].label === 'Older wording', 'a restore brings back the version\'s questions')
  ok(JSON.stringify(Object.keys(store.doc.responses ?? {})) === '["r-new"]', 'a restore keeps the responses the file holds now, and brings back none of the version\'s')
  ok(store.doc.collect?.priv === 'PRIV' && store.doc.docId === now.docId, 'a restore keeps the file\'s key and identity')
  store.undo()
  ok(store.doc.title === newerTitle && Object.hasOwn(store.doc.responses ?? {}, 'r-new') && !store.canUndo(), 'ONE undo brings the newer questions back, the response still there')

  // a kept version holds the questions and the COUNT of responses, never the
  // answers: a deleted response must not live on in the browser's versions
  const live = starterDoc()
  live.responses = {
    'r-1': { rid: 'r-1', at: 1, rev: 'x', answers: { q: 'SECRET-ANSWER' } as never },
    'r-2': { rid: 'r-2', at: 2, rev: 'x', answers: {} },
  }
  const kept = versionOf(live)
  ok(kept.responses === undefined && !JSON.stringify(kept).includes('SECRET-ANSWER') && heldResponses(kept) === 2,
    `a version keeps no response, only how many there were (${JSON.stringify(kept[HELD])})`)
  live.title = 'Edited after the version was kept'
  ok(kept.title !== live.title && questionsKey(kept) !== questionsKey(live), 'a version is a copy taken when it is kept, not the live document')
  ok(questionsKey(versionOf(starterDoc())) === questionsKey({ ...versionOf(starterDoc()), [HELD]: 7 } as FormDoc), 'the count is not a question: it never makes two versions differ')
  const legacy = starterDoc()
  legacy.responses = { a: { rid: 'a', at: 1, rev: 'x', answers: {} } }
  ok(heldResponses(legacy) === 1 && heldResponses({ ...legacy, [HELD]: -3 } as FormDoc) === 1, 'a version without a usable count counts its own responses')
}

H('the "Send this form" sheet says only what is safe to paste')
{
  const msg = invitation({ title: real.title, fileName: 'Picnic-form.bento.html', fingerprint: 'a1b2-c3d4-e5f6-0718' })
  ok(msg.startsWith(real.title + '\n') && msg.includes('"Picnic-form.bento.html"') && msg.includes('Key fingerprint: a1b2-c3d4-e5f6-0718') && msg.includes('under the form\'s title'),
    'the invitation holds the title, the file name and the key fingerprint')
  ok(!!real.collect?.priv && !msg.includes(real.collect.priv) && !msg.includes(real.collect.pub) && !msg.includes(real.docId),
    'and neither key nor the docId')
  const none = invitation({ title: '  ', fileName: 'x.bento.html', fingerprint: '' })
  ok(none.startsWith('Untitled form\n') && !/Key fingerprint/.test(none), 'an untitled form is named so, and no key line is made up when there is no key')
  const bad = starterDoc()
  bad.pages[0].items[1].label = ''
  const lines = lintLines(bad)
  ok(lines.length >= 1 && /^Question 1 has no label$/.test(lines[0]), `a lint problem reads as the builder words it (${JSON.stringify(lines)})`)
  ok(lintLines(starterDoc()).length === 0, 'the starter form has nothing to fix')
}

H('Draft with AI: the prompt, and a pasted reply that can never take the file over')
{
  const cur = starterDoc()
  cur.collect = { v: 1, pub: 'PUBKEY', priv: 'PRIVATE-KEY-SECRET' }
  cur.responses = { r1: { rid: 'r1', at: 1, rev: 'x', answers: { 'q-name': 'Ada' } } }
  const guide = formatGuide()
  ok(ITEM_TYPES.every((t) => guide.includes(`"${t}"`) && typeof TYPE_NOTES[t] === 'string' && TYPE_NOTES[t].length > 10),
    'the format guide names every ITEM_TYPE, each with a note')
  ok(['"param"', '"accept"', '"maxSize"', '"minLength"', '"pattern"', '"patternHint"', '"minPick"', '"maxPick"', '"integer"', '"minDate"', '"maxDate"'].every((f) => guide.includes(f))
    && /"signature":/.test(guide) && /"file":/.test(guide) && /"hidden":/.test(guide),
    'the guide describes the hidden field\'s name, the file\'s accept and size, the signature, and every validation rule an item may carry')
  const fresh = buildPrompt('a cooking class feedback form', 'new', cur)
  const better = buildPrompt('shorter please', 'improve', cur)
  ok(fresh.includes('a cooking class feedback form') && fresh.includes(guide) && /ONE JSON OBJECT ONLY/.test(fresh),
    'a new-form prompt holds the description, the format and the one-object instruction')
  ok(!fresh.includes(cur.pages[0].items[0].label) && !fresh.includes('"pages":[{'),
    'a new-form prompt does not carry the current form')
  ok(better.includes(draftSource(cur)) && better.includes(cur.pages[0].items[0].label),
    'an improve prompt carries the current form\'s JSON')
  ok(!better.includes('PRIVATE-KEY-SECRET') && !better.includes('PUBKEY') && !better.includes(cur.docId) && !better.includes('"Ada"'),
    'and never its private key, public key, docId or responses')

  const form = { format: 'bento/form', version: 1, title: 'Cooking class', pages: [{ id: 'p1', items: [
    { id: 'q1', type: 'rating', label: 'How was it?', max: 5 },
    { id: 'q2', type: 'paragraph', label: 'What would you change?' },
  ] }] }
  const body = JSON.stringify(form, null, 2)
  const replies: [string, string][] = [
    ['bare JSON', body],
    ['a ```json fence after prose', `Sure! Here is your form:\n\n\`\`\`json\n${body}\n\`\`\`\n\nLet me know {if} you want changes.`],
    ['a bare ``` fence', `\`\`\`\n${body}\n\`\`\``],
    ['prose with stray braces first', `Using {curly} notes, the form is: ${body} — enjoy {it}.`],
  ]
  for (const [name, text] of replies) {
    const got = extractJson(text)
    ok(got !== null && JSON.stringify(JSON.parse(got)) === JSON.stringify(form), `extraction from ${name}`)
  }
  ok(extractJson('no json here, sorry') === null && extractJson('{ "a": ') === null, 'a reply with no object gives nothing')

  const hostile = { ...form, docId: 'attacker-doc', collect: { v: 1, pub: 'EVIL', priv: 'EVIL' }, responses: { x: { rid: 'x', at: 1, rev: 'r', answers: {} } },
    copy: 'form', collects: 'other', sealed: [], collab: { room: 'x' }, format: 'something/else', version: 99 }
  const r = readDraft(`\`\`\`json\n${JSON.stringify(hostile)}\n\`\`\``)
  ok(r.ok && r.doc.format === FORMAT && r.doc.version === VERSION, 'format and version are forced to this build\'s (a draft is never frozen)')
  ok(r.ok && !('collect' in r.doc) && !('responses' in r.doc) && !('copy' in r.doc) && !('collects' in r.doc) && !('sealed' in r.doc) && !('collab' in r.doc) && r.doc.docId !== 'attacker-doc',
    'identity, key, responses and copy marks are stripped from a reply')
  ok(r.ok && ['docId', 'collect', 'responses', 'copy', 'collects', 'sealed', 'collab'].every((k) => r.stripped.includes(k)) && DRAFT_STRIPPED.length >= 6,
    `and named (${r.ok ? r.stripped.join(',') : ''})`)
  ok(r.ok && isOwnerFile(r.doc), 'so a pasted "copy": "form" cannot make the owner file a form copy')
  const s = r.ok ? draftSummary(r.doc) : null
  ok(!!s && s.title === 'Cooking class' && s.pages === 1 && s.questions === 2 && s.unknown === 0, 'the summary counts pages and questions')
  const bad = readDraft('```json\n{"title": "x", "pages": "nope"}\n```')
  ok(!bad.ok && bad.err === 'shape' && /no pages/.test(bad.detail), 'a reply parseDoc refuses is refused with its error')
  ok(!readDraft('').ok && readDraft('just words').ok === false, 'an empty or wordy reply is refused')
  const rep = readDraft(JSON.stringify({ title: 'x', pages: [{ items: [{ type: 'choice', label: 'A', options: [{ label: 'a' }, { label: 'b' }] }, { type: 'warp', label: 'B' }] }] }))
  ok(rep.ok && rep.repaired.length > 0 && draftSummary(rep.doc).unknown === 1, 'repairs are reported and an unknown type is counted')
  const items = readDraft(JSON.stringify({ title: 'x', items: [{ id: 'a', type: 'text', label: 'A' }] }))
  ok(items.ok && items.doc.pages.length === 1 && items.doc.pages[0].items.length === 1, 'a reply that forgot the pages gets one')
  ok(readDraft('{"title":"<img src=x onerror=alert(1)>","pages":[]}').ok, 'markup in a reply is only text (shown with textContent)')

  const keep = readDraft(JSON.stringify({ title: 'y', pages: [{ id: 'p', items: [{ id: 'q-name', type: 'text', label: 'Name' }] }] }))
  const drop = readDraft(JSON.stringify(form))
  ok(keep.ok && drop.ok && orphanedResponses(cur, keep.doc) === 0 && orphanedResponses(cur, drop.doc) === 1,
    'a draft that drops an answered question counts the responses it orphans')

  // review: what the reply may not set, what Replace keeps, and replies the first pass misread
  const tags = readDraft(JSON.stringify({ ...form, policy: 'bento/evil', revisions: [{ at: 1 }], trail: ['x'] }))
  ok(tags.ok && !('policy' in tags.doc) && !('revisions' in tags.doc) && !('trail' in tags.doc) && ['policy', 'revisions', 'trail'].every((k) => tags.stripped.includes(k)),
    'a reply cannot set the kernel\'s file tags (policy, revisions, trail) either')
  ok(extractJson(`Start with a { and end with a }? No: type { first. ${body}`) !== null
    && JSON.stringify(JSON.parse(extractJson(`An unclosed { in the prose, then ${body}`) ?? 'null')) === JSON.stringify(form),
    'an unclosed brace in the prose before the form does not hide the form')
  const snippet = `A condition looks like {"q": "q1", "op": "answered"}. The form:\n\n${body}`
  ok(JSON.stringify(JSON.parse(extractJson(snippet) ?? 'null')) === JSON.stringify(form),
    'an example object before the form is passed over for the form itself')
  ok(extractJson('only {"a": 1} here') === '{"a": 1}', 'with no form in sight, the first object is still the answer')
  const old = { ...cur, responses: { ...cur.responses, r2: { rid: 'r2', at: 2, rev: 'y', answers: { 'long-gone': 'x' } } } }
  const sameQs = readDraft(JSON.stringify({ title: 'same', pages: cur.pages }))
  ok(sameQs.ok && orphanedResponses(old, sameQs.doc) === 0,
    'answers to a question deleted long ago are not counted against a draft that keeps every current question')
  const owned = { ...cur, settings: { confirm: 'Thanks!' }, policy: 'bento/deflate-b64', newerField: { keep: true }, created: '2026-01-01T00:00:00.000Z' }
  const m = keep.ok ? mergeDraft(owned as typeof cur, keep.doc) : null
  ok(!!m && m.docId === cur.docId && m.title === 'y' && m.pages.length === 1 && m.settings?.confirm === 'Thanks!' && m.policy === 'bento/deflate-b64'
    && JSON.stringify(m.newerField) === '{"keep":true}' && m.created === owned.created && JSON.stringify(m.collect) === JSON.stringify(cur.collect) && !('responses' in m),
    'Replace keeps the file\'s identity, tags, settings (when the draft has none) and fields a newer build added')
  const withSettings = readDraft(JSON.stringify({ title: 'z', settings: { confirm: 'Merci' }, pages: [] }))
  const m2 = withSettings.ok ? mergeDraft(owned as typeof cur, withSettings.doc) : null
  ok(!!m2 && m2.settings?.confirm === 'Merci' && !('quiz' in m2) && m2.description === undefined,
    'and the draft\'s own settings, quiz and description win')

  // what the prompt tells an assistant: a marker in every field a draft cannot change
  const marked = structuredClone(cur) as typeof cur & Record<string, unknown>
  Object.assign(marked, { docId: 'MARK-id', created: 'MARK-created', policy: 'MARK-policy', collab: { key: 'MARK-collab' }, trail: ['MARK-trail'],
    someFutureOwnerField: 'MARK-future', settings: { confirm: 'Thanks!', progress: false, ownerOnlyLater: 'MARK-setting' } })
  marked.collect = { v: 1, pub: 'MARK-pub', priv: 'MARK-priv' }
  marked.responses = { r1: { rid: 'MARK-rid', at: 1, rev: 'x', answers: { 'q-name': 'MARK-answer' } } }
  const told = buildPrompt('x', 'improve', marked)
  ok(!told.includes('MARK-') && told.includes('Thanks!') && told.includes(marked.pages[0].items[0].label),
    `an improve prompt holds the questions and nothing a draft cannot change, a field this build does not know included (${told.match(/MARK-\w+/g)?.join() ?? 'no marker'})`)
  const quizzed = structuredClone(cur)
  quizzed.quiz = { on: true }
  ok(!carriesKey(quizzed), 'a quiz with no answers set yet has no key to warn about')
  quizzed.pages[0].items[0].correct = ['MARK-correct']
  ok(carriesKey(quizzed) && buildPrompt('x', 'improve', quizzed).includes('MARK-correct') && !buildPrompt('x', 'new', quizzed).includes('MARK-correct'),
    'an answer key is told apart, stays in an improve prompt (or the reply would drop it) and is never in a new-form prompt')
  const words = structuredClone(cur)
  words.pages[0].items[0].feedbackWrong = 'It was Paris.'
  ok(carriesKey(words), 'feedback written for a question counts too: it may say the answer')

  // settings: a draft sets its own two and loses none of the owner's
  const mine = { ...cur, settings: { confirm: 'Old', ownerOnlyLater: { keep: true } } } as typeof cur
  const pushy = readDraft(JSON.stringify({ title: 'z', settings: { confirm: 'New', ownerOnlyLater: 'EVIL', other: 1 }, pages: [] }))
  const m3 = pushy.ok ? mergeDraft(mine, pushy.doc) : null
  ok(!!m3 && JSON.stringify(m3.settings) === JSON.stringify({ confirm: 'New', ownerOnlyLater: { keep: true } }) && pushy.ok && pushy.stripped.includes('settings.ownerOnlyLater'),
    `a reply that brings settings changes the message and neither drops nor sets the owner's other ones (${JSON.stringify(m3?.settings)})`)
  // with the settings other features added: where responses go, closing, the kiosk's timings
  const busy = { ...cur, settings: { confirm: 'Old', returnTo: 'owner@example.org', closesAt: '2030-01-01T00:00:00.000Z', kioskIdle: 7 } } as typeof cur
  const steer = readDraft(JSON.stringify({ title: 'z', settings: { confirm: 'New', returnTo: 'someone-else@example.net', closed: true }, pages: [] }))
  const m4 = steer.ok ? mergeDraft(busy, steer.doc) : null
  ok(!!m4 && m4.settings?.returnTo === 'owner@example.org' && m4.settings?.closesAt === '2030-01-01T00:00:00.000Z' && m4.settings?.kioskIdle === 7 && !m4.settings?.closed && m4.settings?.confirm === 'New',
    `a pasted reply cannot send the responses to another address, close the form or lose its timings (${JSON.stringify(m4?.settings)})`)
  ok(!buildPrompt('x', 'improve', busy).includes('owner@example.org'), 'and the prompt does not tell the assistant the owner\'s address')
  // the form's look (#1142): its theme and where it starts (one question at a time) are the owner's
  const THEME = { accent: '#0a6a94', background: '#e8f2f8', header: 'solid' }
  const styled = { ...cur, theme: THEME, settings: { confirm: 'Old', oneAtATime: true } } as typeof cur
  const plain = readDraft(JSON.stringify({ title: 'z', pages: [] }))
  const m5 = plain.ok ? mergeDraft(styled, plain.doc) : null
  const restyle = readDraft(JSON.stringify({ title: 'z', theme: { accent: '#ff0000', background: '#000000' }, settings: { confirm: 'New', oneAtATime: false }, pages: [] }))
  const m6 = restyle.ok ? mergeDraft(styled, restyle.doc) : null
  const bare = { ...cur, settings: undefined } as typeof cur
  delete (bare as Record<string, unknown>).theme
  const m7 = restyle.ok ? mergeDraft(bare, restyle.doc) : null
  ok(!!m5 && JSON.stringify(m5.theme) === JSON.stringify(THEME) && m5.settings?.oneAtATime === true
    && !!m6 && JSON.stringify(m6.theme) === JSON.stringify(THEME) && m6.settings?.oneAtATime === true && m6.settings?.confirm === 'New'
    && !!m7 && m7.theme === undefined && m7.settings?.oneAtATime === undefined && m7.settings?.confirm === 'New'
    && !buildPrompt('x', 'improve', styled).includes('#e8f2f8') && !buildPrompt('x', 'improve', styled).includes('oneAtATime'),
  `Replace keeps the theme and "one question at a time", a pasted reply sets neither (with or without them on file), and the prompt shows neither (${JSON.stringify({ m6: [m6?.theme, m6?.settings], m7: [m7?.theme, m7?.settings] })})`)
}

// ---- the collector's kiosk timings (settings.kioskIdle / kioskReturn)
{
  const withSettings = (settings: unknown) => {
    const d = starterDoc()
    return parseDoc(JSON.stringify({ ...d, settings }))
  }
  const none = withSettings({ confirm: 'Thanks' })
  ok(none.ok && !none.repaired.length && kioskIdle(none.doc) === KIOSK_IDLE_DEFAULT && kioskReturn(none.doc) === KIOSK_RETURN_DEFAULT
    && KIOSK_IDLE_DEFAULT === 3 && KIOSK_RETURN_DEFAULT === 10,
  'absent, the kiosk timings are the defaults (3 minutes, 10 seconds) and nothing is repaired')
  const zero = withSettings({ kioskIdle: 0, kioskReturn: 0 })
  ok(zero.ok && !zero.repaired.length && kioskIdle(zero.doc) === 0 && kioskReturn(zero.doc) === 0, '0 is "never", kept as written')
  const cases: [unknown, unknown, number | undefined, number | undefined][] = [
    [-5, -1, 0, 0],
    [1e9, 1e9, KIOSK_IDLE_MAX, KIOSK_RETURN_MAX],
    [2.6, 4.4, 3, 4],
    ['5', true, undefined, undefined],
    [null, {}, undefined, undefined],
    [Number.NaN, [], undefined, undefined],
  ]
  for (const [idle, back, wantIdle, wantBack] of cases) {
    const r = withSettings({ kioskIdle: idle, kioskReturn: back, extra: 'kept' })
    if (!r.ok) { ok(false, `kiosk ${JSON.stringify([idle, back])}: opens`); continue }
    const s = r.doc.settings!
    ok(s.kioskIdle === wantIdle && s.kioskReturn === wantBack && s.extra === 'kept'
      && r.repaired.includes('settings.kioskIdle') && r.repaired.includes('settings.kioskReturn')
      && kioskIdle(r.doc) === (wantIdle ?? KIOSK_IDLE_DEFAULT) && kioskReturn(r.doc) === (wantBack ?? KIOSK_RETURN_DEFAULT),
    `kiosk timings ${JSON.stringify([idle, back])} are repaired to ${JSON.stringify([wantIdle, wantBack])}, reported, the rest of settings kept`)
  }
  const again = withSettings({ kioskIdle: 2.6 })
  const twice = again.ok ? parseDoc(JSON.stringify(again.doc)) : null
  ok(!!twice?.ok && !twice.repaired.length && twice.doc.settings?.kioskIdle === 3, 'a repaired timing reads back unchanged (deterministic, once)')
  const odd = withSettings('not an object')
  ok(odd.ok && kioskIdle(odd.doc) === KIOSK_IDLE_DEFAULT && odd.doc.settings === undefined && odd.repaired.includes('settings'), 'settings that are not an object go (reported), and the defaults apply')
  // they travel: the people at the device are the ones they are for
  const owner = withSettings({ kioskIdle: 7, kioskReturn: 25 })
  if (owner.ok) {
    owner.doc.collect = { v: 1, pub: 'pub', priv: 'priv' }
    const col = collectorCopy(owner.doc)
    ok(col?.settings?.kioskIdle === 7 && col.settings.kioskReturn === 25 && respondentCopy(owner.doc)?.settings?.kioskIdle === 7,
      'the timings travel in the form copy and the collector')
  }
}

H('a theme: validated on load, carried by every copy, outside the revision')
{
  // reached through the namespace, so a build without themes fails these rows rather than the import
  const M = await import('../form/src/model.ts') as Record<string, unknown>
  const readTheme = (typeof M.readTheme === 'function' ? M.readTheme : () => ({ missing: true })) as (v: unknown) => Record<string, unknown>
  const T = await import('../form/src/theme.ts').catch(() => null)
  ok(T !== null, 'theme.ts loads')
  const load = (over: Record<string, unknown>) => {
    const r = parseDoc(J({ format: FORMAT, version: 1, docId: 'd-th', title: 'T', pages: pages(), ...over }))
    if (!r.ok) throw new Error('did not load')
    return r
  }
  const th = load({ theme: { accent: '#AbCdEf', background: 'red', font: 'serif', corners: 7, header: 'neon', later: { x: 1 } } })
  ok(J(th.doc.theme) === J({ accent: '#AbCdEf', font: 'serif', header: 'neon', later: { x: 1 } })
    && th.repaired.includes('theme.background') && th.repaired.includes('theme.corners'),
  `a colour that is not #rrggbb and a word of the wrong type go, and are reported; an unknown word and key stay as data (${J(th.doc.theme)} ${J(th.repaired)})`)
  ok(J(readTheme(th.doc.theme)) === J({ accent: '#abcdef', font: 'serif' }), `readTheme passes only known fields with valid values (${J(readTheme(th.doc.theme))})`)
  const junk = load({ theme: 'ocean' })
  ok(junk.doc.theme === undefined && junk.repaired.includes('theme'), 'a theme that is not an object goes, and is reported')
  const bare = load({})
  ok(bare.doc.theme === undefined && !bare.repaired.some((x) => x.startsWith('theme') || x.startsWith('settings')), 'no theme and no settings: nothing repaired (the absent case)')
  const hostile = ['#fff;}body{color:red', 'url(x)', 'var(--x)', '#12345g', '#1234567', ' #123456', '#123456 ', 'expression(1)', '#abc', 123456, null, ['#123456'], { r: 1 }]
  const words = ['serif;}', 'Serif', 'x'.repeat(40), '1abc', 'mono\n', 7, true]
  let leaked: unknown[] = []
  for (const v of hostile) {
    const r = load({ theme: { accent: v, background: v } })
    const clean = readTheme(r.doc.theme)
    if (r.doc.theme?.accent !== undefined || r.doc.theme?.background !== undefined || clean.accent !== undefined || clean.background !== undefined) leaked.push(v)
  }
  for (const v of words) {
    const r = load({ theme: { font: v, corners: v, header: v } })
    if (r.doc.theme?.font !== undefined || r.doc.theme?.corners !== undefined || r.doc.theme?.header !== undefined) leaked.push(v)
  }
  ok(leaked.length === 0, `no hostile colour or word survives the load (${J(leaked)})`)
  ok(J(readTheme({ __proto__: { accent: '#123456' } })) === '{}' && J(readTheme(null)) === '{}' && J(readTheme([1])) === '{}',
    'readTheme reads own fields only, and never throws on junk')

  const one = load({ settings: { progress: true, oneAtATime: 'yes' } })
  ok(one.doc.settings?.oneAtATime === undefined && one.doc.settings?.progress === true && one.repaired.includes('settings.oneAtATime'),
    'settings.oneAtATime that is not a boolean goes, and is reported')
  const on = load({ settings: { oneAtATime: true } })
  ok(on.doc.settings?.oneAtATime === true && !on.repaired.length, 'oneAtATime: true is kept as it is')
  const badSettings = load({ settings: 'all' })
  ok(badSettings.doc.settings === undefined && badSettings.repaired.includes('settings'), 'settings that are not an object go, and are reported')

  const theme = { accent: '#0a6a94', background: '#e8f2f8', font: 'rounded', corners: 'round', header: 'solid' }
  const styled = owner({ theme, settings: { oneAtATime: true } })
  const c = respondentCopy(styled)!
  const k = collectorCopy(styled)!
  ok(J(c.theme) === J(theme) && c.settings?.oneAtATime === true && J(k.theme) === J(theme) && k.settings?.oneAtATime === true,
    'the form copy and the collector carry the theme and the one-at-a-time default')
  const plain = await formRev(owner())
  ok(await formRev(styled) === plain && await formRev(c) === plain && await formRev(k) === plain,
    'a theme and the one-at-a-time default leave the revision as it was: restyling orphans no response')

  if (T) {
    const { THEMES, themeName, resolveTheme, contrast, TEXT_CONTRAST, MARK_CONTRAST } = T
    ok(Math.abs(contrast('#000000', '#ffffff') - 21) < 1e-9 && Math.abs(contrast('#777777', '#777777') - 1) < 1e-9, 'contrast is the WCAG ratio (21 and 1 at the ends)')
    const ids = THEMES.map((p) => p.id)
    ok(J(ids) === J(['paper', 'ocean', 'forest', 'sunset', 'ink', 'mono']) && ids.every((id) => themeName(id) !== '') && themeName('nope') === '',
      `the presets, each with a name (${J(ids)})`)
    const fails: string[] = []
    for (const p of THEMES) {
      if (J(readTheme(p.theme)) !== J(p.theme)) fails.push(`${p.id}: not a valid theme`)
      for (const reader of ['light', 'dark'] as const) {
        const r = resolveTheme(p.theme, reader)
        if (r.refused.length) fails.push(`${p.id} (${reader}): refused ${r.refused}`)
        const v = r.vars
        for (const [bg, inks] of [[v['--fm-bg'], ['--ink', '--muted']], [v['--fm-card'], ['--ink', '--ink-2', '--muted', '--bad']], [v['--fm-head-bg'], ['--fm-head-ink', '--fm-head-muted']]] as const) {
          for (const ink of inks) if (contrast(v[ink], bg) < TEXT_CONTRAST) fails.push(`${p.id} (${reader}): ${ink} on ${bg}`)
        }
        if (contrast(v['--fm-on-btn'], v['--fm-btn']) < TEXT_CONTRAST) fails.push(`${p.id} (${reader}): button text`)
        for (const bg of [v['--fm-bg'], v['--fm-card']]) if (contrast(v['--fm-mark'], bg) < MARK_CONTRAST) fails.push(`${p.id} (${reader}): mark on ${bg}`)
      }
    }
    ok(fails.length === 0, `every preset passes AA in both reader modes: text 4.5:1, marks 3:1 (${J(fails)})`)
    const ink = THEMES.find((p) => p.id === 'ink')!.theme
    ok(resolveTheme(ink, 'light').scheme === 'dark' && resolveTheme(THEMES[0].theme, 'dark').scheme === 'dark'
      && resolveTheme(THEMES[0].theme, 'dark').used.background === undefined && resolveTheme(THEMES[0].theme, 'dark').refused.length === 0,
    'a dark theme is dark for every reader; a light one yields to a reader in dark mode, which is not a refusal')
    const def = resolveTheme(undefined, 'light')
    const yellow = resolveTheme({ accent: '#ffff00' }, 'light')
    const grey = resolveTheme({ background: '#777777' }, 'light')
    ok(J(yellow.refused) === '["accent"]' && yellow.vars['--fm-mark'] === def.vars['--fm-mark'] && yellow.vars['--fm-btn'] === def.vars['--fm-btn'],
      'an accent that would not stand out (yellow on white) is refused and the default is used')
    ok(J(grey.refused) === '["background"]' && grey.vars['--fm-bg'] === def.vars['--fm-bg'],
      'a background the text cannot be read on (mid grey) is refused and the default is used')
    const odd: string[] = []
    for (const v of [...hostile, ...words]) {
      const r = resolveTheme({ accent: v, background: v, font: v, corners: v, header: v }, 'light')
      if (J(r.vars) !== J(def.vars)) odd.push(J(v))
    }
    const colourVars = Object.entries(resolveTheme(THEMES[1].theme, 'light').vars).filter(([k]) => !/font|radius|hover/.test(k))
    ok(odd.length === 0 && colourVars.every(([, x]) => /^#[0-9a-f]{6}$/.test(x)),
      `hostile values change nothing fill mode is given, and every colour it is given is #rrggbb (${J(odd)})`)
  }
}


H('the Design panel\'s helpers: the verdict is theme.ts\'s own, a preset keeps unknown keys')
{
  // reached through dynamic imports, so a build without the panel fails these rows rather than the import
  const C = await import('../form/src/themecheck.ts').catch(() => null)
  const T = await import('../form/src/theme.ts').catch(() => null)
  ok(C !== null && T !== null, 'themecheck.ts loads')
  if (C && T) {
    // over a sweep of colours, "ok" is exactly what fill mode does, and the ratio shown agrees with it
    const disagree: string[] = []
    let refusedA = 0, refusedB = 0
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      const hex = '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')
      for (const bg of [undefined, '#f6f1e7', '#14171d']) {
        const theme = { accent: hex, ...(bg ? { background: bg } : {}) }
        const a = C.accentVerdict(theme)
        const used = !T.resolveTheme(theme, 'light').refused.includes('accent')
        if (!a || a.ok !== used || a.ok !== (a.ratio >= a.need)) disagree.push(`accent ${hex} on ${bg}`)
        if (!used) refusedA++
      }
      const v = C.backgroundVerdict({ background: hex })
      const usedB = !T.resolveTheme({ background: hex }, 'light').refused.includes('background')
      if (!v || v.ok !== usedB || v.ok !== (v.ratio >= v.need) || v.need !== T.TEXT_CONTRAST) disagree.push(`background ${hex}`)
      if (!usedB) refusedB++
    }
    ok(disagree.length === 0 && refusedA > 0 && refusedB > 0,
      `the verdict says "ok" exactly when fill mode uses the colour, and its ratio meets its need exactly then (216 colours x 3 pages; ${refusedA} accents and ${refusedB} backgrounds refused; disagree ${J(disagree.slice(0, 5))})`)
    const y = C.accentVerdict({ accent: '#ffff00' })
    ok(!!y && !y.ok && y.need === 3 && y.ratio > 1 && y.ratio < 1.2, `yellow on white is too low, with its ratio (${J(y)})`)
    ok(C.accentVerdict({}) === null && C.backgroundVerdict({ background: 'red' }) === null && C.accentVerdict('x') === null,
      'no colour (or one readTheme drops) has no verdict')
    ok(T.THEMES.every((p) => C.presetOf(p.theme) === p.id && C.accentVerdict(p.theme)?.ok && C.backgroundVerdict(p.theme)?.ok),
      'each preset is recognised as itself, and both its colours pass')
    const kept = C.withPreset({ accent: '#123456', font: 'future-font', later: { x: 1 } }, 'forest')
    ok(J(kept) === J({ later: { x: 1 }, ...T.THEMES[2].theme }) && C.presetOf(kept) === 'forest',
      `choosing a preset replaces its five fields and keeps a key this build does not know (${J(kept)})`)
    ok(C.presetOf({ ...T.THEMES[2].theme, accent: '#000000' }) === null && C.presetOf(undefined) === null,
      'a preset with one field changed is no longer that preset; no theme is none')
    ok(J(C.withPreset(undefined, 'nope')) === undefined && C.withPreset(undefined, 'ink')?.background === '#14171d',
      'an id that is not a preset changes nothing')
  }
}

// ── 5. PASTED TEXT IS READ AS PLAIN STRUCTURE, AND BOUNDED. outline.ts turns a
//      pasted list into options and a pasted outline into questions; ops.ts
//      applies them, and the builder's bulk actions, to a document.
{
  console.log('\noutline: pasted lists and outlines')
  ok(JSON.stringify(parseList('- Red\n* Green\n\n• Blue\n1. Cyan\na) Magenta\n(b) Navy\n[ ] Teal\n[x] Lime\n( ) Plum\n  Olive  \n---\n***\n')) ===
    '["Red","Green","Blue","Cyan","Magenta","Navy","Teal","Lime","Plum","Olive"]',
  'a list: one option per non-empty line, every kind of marker stripped, rules and blank lines dropped')
  ok(JSON.stringify(parseList('-5 degrees\n*important*\n10.5 kg')) === '["-5 degrees","*important*","10.5 kg"]',
    'a marker needs a space after it: "-5", "*important*" and "10.5" are text')
  ok(parseList('a\nb\nc', 2).length === 2 && parseList(Array.from({ length: 400 }, (_, i) => `o${i}`).join('\n')).length === MAX_OPTIONS,
    'a list stops at the cap it is given, and at MAX_OPTIONS by default')
  ok(parseList('x'.repeat(MAX_LABEL + 50))[0].length === MAX_LABEL, 'an option is cut at MAX_LABEL')

  const o = parseOutline('1. Question?\n- a\n- b\n2. Another *\n3) Pick some\n  - [ ] x\n  - [x] y\n\n---\n# Part two\nQ4: Plain one\n(5) Last\n( ) yes\n( ) no')
  const shape = o.questions.map((q) => [q.type, q.label, q.required === true, (q.options ?? []).join('|')])
  ok(JSON.stringify(shape) === JSON.stringify([
    ['choice', 'Question?', false, 'a|b'],
    ['text', 'Another', true, ''],
    ['multi', 'Pick some', false, 'x|y'],
    ['note', 'Part two', false, ''],
    ['text', 'Plain one', false, ''],
    ['choice', 'Last', false, 'yes|no'],
  ]) && o.dropped === 0, `an outline: numbered lines are questions, bullets under them options, "[ ]" makes checkboxes, a trailing * required, a heading a text block, junk lines skipped (${JSON.stringify(shape)})`)

  const nested = parseOutline('- Name *\n- Diet\n    - Vegan\n    - None\n- Notes')
  ok(JSON.stringify(nested.questions.map((q) => [q.label, q.required === true, q.options?.length ?? 0])) === '[["Name",true,0],["Diet",false,2],["Notes",false,0]]',
    'a bulleted list of questions: only a deeper bullet is an option')
  const plain = parseOutline('Favourite colour?\n   red\n   blue\nWhy?')
  ok(plain.questions.length === 2 && plain.questions[0].options?.join() === 'red,blue' && plain.questions[1].type === 'text',
    'plain lines: an indented one under a question is its option, the next at the same depth a question')
  ok(parseOutline('**Bold question** *').questions[0].label === 'Bold question' && parseOutline('**Bold question** *').questions[0].required === true
    && parseOutline('**Just bold**').questions[0].required !== true && parseOutline('Rate 5*').questions[0].required === true
    && parseOutline('***\n* \n•\n   \n#  \n1. ').questions.length === 0,
  'bold around a label is dropped and not read as required; a line of only markers or rules makes nothing')
  const many = parseOutline(Array.from({ length: 30 }, (_, i) => `${i + 1}. Q${i}`).join('\n'), 10)
  ok(many.questions.length === 10 && many.dropped === 20 && parseOutline(Array.from({ length: MAX_ITEMS + 5 }, (_, i) => `Q${i}`).join('\n')).questions.length === MAX_ITEMS,
    'questions stop at the room given (the rest counted as dropped), and at MAX_ITEMS by default')
  const wide = parseOutline('Q?\n' + Array.from({ length: MAX_OPTIONS + 7 }, (_, i) => `- o${i}`).join('\n'))
  ok(wide.questions[0].options?.length === MAX_OPTIONS && wide.droppedOptions === 7, 'one question\'s options stop at MAX_OPTIONS, the rest counted')
  ok(parseOutline('1. ' + 'y'.repeat(MAX_LABEL * 2)).questions[0].label.length === MAX_LABEL, 'a question label is cut at MAX_LABEL')
  ok(parseOutline('Q\n'.repeat(MAX_LINES + 100), MAX_LINES + 100).questions.length === MAX_LINES
    && parseOutline('Q'.repeat(MAX_PASTE + 10) + '\nNext').questions.length === 1,
  'the text read is capped by lines and by length: what is past the cap is not read')
  ok(parseOutline('<img src=x onerror=alert(1)>\n- <b>x</b>').questions[0].label === '<img src=x onerror=alert(1)>',
    'markup is kept as the plain text it is (the builder sets it with value and textContent)')
  ok(JSON.stringify(parseList('J. K. Rowling\nA. Lincoln\nI. Newton')) === '["J. K. Rowling","A. Lincoln","I. Newton"]'
    && JSON.stringify(parseList('A. Apple\nB. Banana\nC. Cherry')) === '["Apple","Banana","Cherry"]'
    && JSON.stringify(parseList('Ann\nb) Bob')) === '["Ann","b) Bob"]'
    && JSON.stringify(parseOutline('Author?\n- Tolkien\n- J. K. Rowling').questions[0].options) === '["Tolkien","J. K. Rowling"]',
  'a letter is a marker only in its place in a run from "a" after a marked line: an initial ("J. K. Rowling", "A. Lincoln") is kept')
  ok(parseList('\u200b\n\u200b\u200b\nx').join() === 'x' && parseOutline('\u200b\n\u2060').questions.length === 0,
    'a line of invisible format characters only (zero-width space, word joiner) is junk, not an empty option or question')
  ok(!isOutline(parseOutline('Just one line')) && isOutline(parseOutline('One\nTwo')) && isOutline(parseOutline('One?\n- a')),
    'isOutline: one plain line is words for a label; two questions, or options, are an outline')

  console.log('\nops: what the builder does with them')
  const items = itemsFromOutline(o)
  ok(items.length === 6 && new Set(items.map((i) => i.id)).size === 6 && items.every((i) => isSafeId(i.id))
    && items[0].options?.map((x) => x.label).join() === 'a,b' && items[1].required === true && items[3].type === 'note' && !('required' in items[3]),
  'itemsFromOutline makes items under fresh safe ids, options and required as parsed')

  const mk = (): FormDoc => ({
    format: FORMAT, version: VERSION, docId: 'd', title: 't', created: '', modified: '',
    pages: [
      { id: 'p1', items: [{ id: 'a', type: 'text', label: 'A' }, { id: 'b', type: 'note', label: 'B' }, { id: 'c', type: 'text', label: 'C', required: true }] },
      { id: 'p2', title: 'Two', items: [
        { id: 'd', type: 'choice', label: 'D', options: [{ id: 'd1', label: 'Y' }, { id: 'd2', label: 'N' }] },
        { id: 'e', type: 'text', label: 'E', showIf: { all: [{ q: 'd', op: 'is', v: 'd1' }, { q: 'a', op: 'answered' }] } },
      ] },
    ],
  } as unknown as FormDoc)
  const d1 = mk()
  const cp = duplicatePage(d1, 'p2')!
  const e2 = cp.items[1]
  ok(d1.pages.length === 3 && d1.pages[2] === cp && cp.title === 'Two' && cp.items[0].id !== 'd' && e2.showIf?.all?.[0].q === cp.items[0].id
    && e2.showIf.all[0].v === cp.items[0].options![0].id && e2.showIf.all[1].q === 'a' && d1.pages[1].items[1].showIf?.all?.[0].q === 'd',
  'duplicatePage: right after the page, fresh ids, a condition between copied items follows the copies, one on an earlier page stays, the original untouched')
  const d2 = mk()
  ok(setRequired(d2, ['a', 'b', 'c'], true) === 1 && d2.pages[0].items[0].required === true && !('required' in d2.pages[0].items[1])
    && setRequired(d2, ['a', 'c'], false) === 2 && !('required' in d2.pages[0].items[2]),
  'setRequired skips a text block and counts only what changed')
  const d2b = mk()
  d2b.pages[0].items.push({ id: 'u', type: 'later-type' as never, label: 'U', required: true })
  ok(setRequired(d2b, ['u', 'a'], false) === 0 && d2b.pages[0].items[3].required === true
    && setRequired(d2b, ['u'], true) === 0 && setRequired(d2b, ['a', 'u'], true) === 1,
  'setRequired leaves an item of a type this version does not know as it is, on or off')
  const d3 = mk()
  ok(moveToPage(d3, ['c', 'a'], 'p2') === 2 && d3.pages[0].items.map((i) => i.id).join() === 'b' && d3.pages[1].items.map((i) => i.id).join() === 'd,e,a,c',
    'moveToPage moves in form order, to the end of the page')
  const d4 = mk()
  const copies = duplicateItems(d4, ['d', 'e'])
  ok(copies.length === 2 && d4.pages[1].items.map((i) => i.id).slice(0, 2).join() === 'd,e' && copies[1].showIf?.all?.[0].q === copies[0].id,
    'duplicateItems puts the copies after the last original, conditions among them following')
  ok(deleteItems(d4, ['a', 'zzz', copies[0].id]) === 2, 'deleteItems removes what it names and ignores the rest')
  const list = [{ id: 'x1', label: 'Option 1' }, { id: 'x2', label: 'Option 2' }, { id: 'x3', label: 'Mine' }, { id: 'x4', label: 'Option 4' }]
  const def = (l: string, i: number): boolean => l === `Option ${i + 1}`
  const landed = pasteOptions(list, 0, ['R', 'G', 'B'], def, (id) => id === 'x4', 'o')
  ok(list.map((x) => x.label).join() === 'R,G,B,Mine,Option 4' && list[0].id === 'x1' && landed.length === 3 && landed[0] === 'x1',
    'pasteOptions: the default option pasted into takes the first line and keeps its id; untouched defaults after it go unless a condition names them')
  const typed = [{ id: 'y1', label: 'Kept' }]
  pasteOptions(typed, 0, ['p', 'q'], def, () => false, 'o')
  ok(typed.map((x) => x.label).join() === 'Kept,p,q', 'pasteOptions: an option holding the author\'s words keeps them; the lines go after it')
  const full = Array.from({ length: MAX_OPTIONS - 1 }, (_, i) => ({ id: `z${i}`, label: `z${i}` }))
  pasteOptions(full, 0, ['1', '2', '3'], def, () => false, 'o')
  ok(full.length === MAX_OPTIONS, 'pasteOptions never goes past MAX_OPTIONS')
}

H('Review of the combined branch: answers, options and logic that must not go missing')
{
  const base: FormDoc = { format: FORMAT, version: 1, docId: 'rv', title: 'T', pages: [{ id: 'p1', items: [{ id: 'q2', type: 'text', label: 'City' }] }] }
  // a response that arrives while its question is deleted
  const sent = { rid: 'r1', at: 5, rev: 'v', answers: { q1: 'Ann', q2: 'Rome', pick: '~other', 'pick~other': 'Mine' } }
  const inDoc = structuredClone(base)
  const r1 = readResponse(inDoc, sent)!
  ok(acceptResponse(inDoc, r1) === 'added' && J(inDoc.responses?.r1.answers) === J(sent.answers) && strayAnswers(inDoc, r1) === 2,
    'answers to deleted questions are kept, the text beside "Other" too, and counted once each')
  ok(acceptResponse(inDoc, readResponse(inDoc, sent)!) === 'duplicate', 'and the same response again is still a duplicate')
  const older = structuredClone(base)
  older.responses = { r1: { rid: 'r1', at: 5, rev: 'v', answers: { q2: 'Edited' }, test: true } }
  ok(acceptResponse(older, r1) === 'updated' && older.responses.r1.answers.q1 === 'Ann' && older.responses.r1.answers.q2 === 'Edited' && older.responses.r1.test === true,
    'imported again, a response brings back only the answers an older build had dropped')
  const flood = readResponse(base, { ...sent, answers: Object.fromEntries(Array.from({ length: MAX_ITEMS + 50 }, (_, i) => [`x${i}`, 'y'])) })!
  ok(Object.keys(flood.answers).length === MAX_ITEMS, 'one response brings at most MAX_ITEMS of them')
  const piled = structuredClone(base)
  let grown = 0
  for (let n = 0; n < 60; n++) {
    const part = readResponse(piled, { ...sent, answers: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`y${n}_${i}`, 'z'.repeat(500)])) })!
    if (acceptResponse(piled, part) !== 'duplicate') grown++
  }
  const size = J(piled.responses!.r1.answers).length
  ok(grown >= 2 && strayAnswers(piled, piled.responses!.r1) <= MAX_ITEMS && size <= MAX_RESPONSE_BYTES, `nor more in pieces, the same response sent again with others each time (${grown} of 60 taken, ${size} bytes)`)

  // a pasted list of options
  const opt = (id: string, label: string): { id: string; label: string } => ({ id, label })
  const forms: FormDoc = { ...base, vars: [{ id: 'v', name: 'S' }], endings: [{ id: 'e', text: 'x', showIf: { all: [{ q: 'd', op: 'is', v: 'o3' }] } }], pages: [
    { id: 'p1', jumps: [{ if: { all: [{ q: 'd', op: 'is', v: 'o2' }] }, to: 'p3' }], items: [{ id: 'd', type: 'dropdown', label: 'D', tr: { fr: { options: { o5: 'Cinq' } } },
      options: [opt('o1', 'Option 1'), opt('o2', 'Option 2'), opt('o3', 'Option 3'), { ...opt('o4', 'Option 4'), add: { v: 5 } }, opt('o5', 'Option 5'), opt('o6', 'Option 6')] }] },
    { id: 'p2', items: [] }, { id: 'p3', items: [] }] }
  ok(J([...namedOptions(forms, forms.pages[0].items[0])].sort()) === J(['o2', 'o3', 'o4', 'o5']), 'an option a jump, an ending, a calculation or a translation speaks of is never dropped as an untouched default')

  // a copied page
  const paged: FormDoc = { ...base, pages: [{ id: 'p1', jumps: [{ if: { all: [{ q: 'c', op: 'is', v: 'b' }] }, to: 'p2' }], items: [
    { id: 'c', type: 'choice', label: 'Colour', options: [opt('a', 'Red'), opt('b', 'Blue')], tr: { fr: { label: 'Couleur', options: { a: 'Rouge', b: 'Bleu' } } } },
    { id: 'w', type: 'text', label: 'Why {{c}}?', help: 'not {{zz}}', tr: { fr: { label: 'Pourquoi {{c}} ?' } } }] }, { id: 'p2', items: [] }] }
  const cp = duplicatePage(paged, 'p1')!
  const [c2, w2] = cp.items
  const cond = cp.jumps![0].if.all![0]
  ok(cond.q === c2.id && cond.v === c2.options![1].id && c2.id !== 'c', "a duplicated page's rules test the copy's questions")
  ok(w2.label === `Why {{${c2.id}}}?` && w2.help === 'not {{zz}}' && w2.tr!.fr.label === `Pourquoi {{${c2.id}}} ?`, 'and its recalled answers are the copy\'s, in every language')
  ok(J(c2.tr!.fr.options) === J({ [c2.options![0].id]: 'Rouge', [c2.options![1].id]: 'Bleu' }) && paged.pages[0].items[0].tr!.fr.options!.a === 'Rouge', "and its options keep their translations; the original's are untouched")

  // Replace questions
  const cur: FormDoc = { ...paged, title: 'Old', languages: ['en', 'fr'], tr: { fr: { title: 'Ancien', confirm: 'Merci' } }, settings: { confirm: 'Thanks' }, vars: [{ id: 'v', name: 'S' }], endings: [{ id: 'e', text: 'Old end' }],
    pages: [{ ...paged.pages[0], next: 'submit', items: [{ ...paged.pages[0].items[0], feedbackWrong: 'No', options: [{ ...opt('a', 'Red'), add: { v: 2 } }, opt('b', 'Blue')] }] }, { id: 'p2', items: [] }] }
  const better = readDraft(J({ title: 'New title', pages: [{ id: 'p1', items: [{ id: 'c', type: 'choice', label: 'Colour', options: [opt('a', 'Crimson'), opt('b', 'Blue'), opt('n', 'Green')] }] }, { id: 'p2', items: [] }] }))
  const kept = better.ok ? mergeDraft(cur, better.doc, true) : null
  const q = kept?.pages[0].items[0]
  ok(!!kept && J(kept.pages[0].jumps) === J(cur.pages[0].jumps) && kept.pages[0].next === 'submit' && J(q!.options![0].add) === J({ v: 2 }) && q!.feedbackWrong === 'No' && kept.endings?.length === 1,
    'an improved form keeps the branching, weights, feedback and endings its reply left out')
  ok(J(q!.tr) === J({ fr: { label: 'Couleur', options: { b: 'Bleu' } } }) && J(kept!.tr) === J({ fr: { confirm: 'Merci' } }), `and only the translations of words that did not change (${J(q!.tr)} ${J(kept!.tr)})`)
  const other = readDraft(J({ title: 'Cooking', pages: [{ id: 'p1', items: [{ id: 'c', type: 'choice', label: 'Dish', options: [opt('a', 'Soup'), opt('b', 'Pie')] }] }] }))
  const swapped = other.ok ? mergeDraft(cur, other.doc) : null
  ok(!!swapped && dropsAttached(cur, false) && !swapped.endings && !swapped.vars && !swapped.tr && !swapped.languages && swapped.settings?.confirm === 'Thanks',
    'a new form does not wear the old one\'s endings, calculations or translations')
  // assistants say p1, q1, "Your name" whatever the form is about
  const booking: FormDoc = { ...base, title: 'Booking', vars: [{ id: 'v', name: 'Cost' }], endings: [{ id: 'e', text: 'Booked!' }], pages: [
    { id: 'p1', next: 'p3', items: [{ id: 'q1', type: 'text', label: 'Your name' }] },
    { id: 'p2', items: [{ id: 'q2', type: 'choice', label: 'Room', feedbackWrong: 'Old words', options: [{ ...opt('a', 'Yes'), add: { v: 10 } }, opt('b', 'No')] }] }, { id: 'p3', items: [] }] }
  const job = readDraft(J({ title: 'Job', pages: [{ id: 'p1', items: [{ id: 'q1', type: 'text', label: 'Your name' }] },
    { id: 'p2', items: [{ id: 'q2', type: 'choice', label: 'May you work here?', required: true, options: [opt('a', 'Yes'), opt('b', 'No')] }] }, { id: 'p3', items: [{ id: 'q3', type: 'text', label: 'Why us?' }] }] }))
  const hired = job.ok ? mergeDraft(booking, job.doc) : null
  ok(!!hired && job.ok && J(hired.pages) === J(job.doc.pages) && !hired.endings && !hired.vars && J([...visibleIds(hired, { q1: 'Ann' })].filter((x) => /^q/.test(x))) === J(['q1', 'q2', 'q3']),
    'nor its branching, weights or feedback, though it reuses every id and opens with the same question: all its questions are asked')
  ok(!dropsAttached(cur, true) && !dropsAttached(base, false) && dropsAttached(booking, false), 'asked to improve, nothing goes; with nothing attached there is nothing to say')
  ok(better.ok && keepsAttached(cur, better.doc) && job.ok && !keepsAttached(base, job.doc), 'and what an improved form got back is said, only when something was')
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
