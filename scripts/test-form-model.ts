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
import { MAX_LINES, MAX_PASTE, isOutline, parseList, parseOutline } from '../form/src/outline.ts'
import { duplicatePage, duplicateItems, moveToPage, pasteOptions, setRequired, deleteItems, itemsFromOutline } from '../form/src/ops.ts'
import { MAX_ITEMS, MAX_LABEL } from '../form/src/model.ts'
import type { Envelope } from '../form/src/contract.ts'
import { mintCollectKey, seal, open, encodeFileMany, readEnvelopes } from '../form/src/seal.ts'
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

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
