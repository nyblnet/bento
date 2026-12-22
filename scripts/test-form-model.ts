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

import {
  FORMAT, ITEM_TYPES, MAX_OPTIONS, MAX_TEXT_ANSWER, OTHER_ID, VERSION, newItem, otherKey, isSafeId,
  MAX_SEALED, MAX_SEALED_BYTES, absorbSealed, holdsSealed, appendSealed, collectorCopy, duplicateAsNew, isOwnerFile, readSealed, sealedFull, sealingId,
  parseDoc, respondentCopy, formRev, readAnswer, readResponse, acceptResponse, responseList,
  type FormDoc, type Response,
} from '../form/src/model.ts'
import { starterDoc } from '../form/src/starter.ts'
import type { Envelope } from '../form/src/contract.ts'
import { mintCollectKey, seal, open, encodeFileMany, readEnvelopes } from '../form/src/seal.ts'
import { buildPrompt, extractJson, readDraft, draftSource, draftSummary, orphanedResponses, mergeDraft, carriesKey, formatGuide, TYPE_NOTES, DRAFT_STRIPPED } from '../form/src/aiprompt.ts'
import { envelopesFromFileText, looksLikeHtml, readCollectorFile, MAX_COLLECTOR_FILE_CHARS } from '../form/src/collectorfile.ts'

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
  ok(!!r && J(r.answers) === J({ q1: 'Ada', q4: 3 }), 'answers to unknown ids and to notes are dropped')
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

H('Draft with AI: the prompt, and a pasted reply that can never take the file over')
{
  const cur = starterDoc()
  cur.collect = { v: 1, pub: 'PUBKEY', priv: 'PRIVATE-KEY-SECRET' }
  cur.responses = { r1: { rid: 'r1', at: 1, rev: 'x', answers: { 'q-name': 'Ada' } } }
  const guide = formatGuide()
  ok(ITEM_TYPES.every((t) => guide.includes(`"${t}"`) && typeof TYPE_NOTES[t] === 'string' && TYPE_NOTES[t].length > 10),
    'the format guide names every ITEM_TYPE, each with a note')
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
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
