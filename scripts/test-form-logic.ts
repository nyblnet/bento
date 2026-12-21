#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form logic rig.  node scripts/test-form-logic.ts
//
// What this pins, and why each matters:
//
//   1. A HIDDEN ANSWER DOES NOT EXIST. A respondent who answered a question
//      and then changed an earlier answer so it disappeared must not have
//      that answer sealed, validated, scored or used to steer what follows.
//   2. CONDITIONS LOOK BACKWARDS ONLY. A reference to a later (or missing)
//      question reads as unanswered, so the form can never loop or depend on
//      evaluation order.
//   3. EVERY PROBLEM CODE AND EVERY SCORING RULE has a row that goes red when
//      it is removed.

import { FORMAT, MAX_TEXT_ANSWER, OTHER_ID, type Answers, type FormDoc, type Item, type Page } from '../form/src/model.ts'
import { resolveRecall, answerWords, readFragment, prefillAnswers, prefillFragment, freeParam, recallReadable, RECALL_BLANK, PREFILL_MAX_PAIRS, PREFILL_MAX_VALUE, PREFILL_MAX_CHARS } from '../form/src/recall.ts'
import { visibleIds, cleanAnswers, validate, score, lint, ratingMax, otherText, isTime, isEmail, isWebUrl, isPhone } from '../form/src/logic.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string) => console.log(`\n=== ${s} ===`)
const J = (v: unknown) => JSON.stringify(v)

const form = (pages: Page[], over: Record<string, unknown> = {}): FormDoc =>
  ({ format: FORMAT, version: 1, docId: 'doc-1', title: 'T', pages, ...over }) as FormDoc
const one = (items: Item[], over: Record<string, unknown> = {}) => form([{ id: 'p1', items }], over)
const vis = (d: FormDoc, a: Answers) => [...visibleIds(d, a)].join(' ')
const opts = (...ids: string[]) => ids.map((id) => ({ id, label: id.toUpperCase() }))
const codes = (d: FormDoc, a: Answers) => validate(d, a).map((p) => `${p.item}:${p.code}`).join(' ')

H('visibility: one condition of each kind')
{
  const d = one([
    { id: 'name', type: 'text', label: 'Name' },
    { id: 'pet', type: 'choice', label: 'Pet', options: opts('cat', 'dog') },
    { id: 'likes', type: 'multi', label: 'Likes', options: opts('a', 'b', 'c') },
    { id: 'age', type: 'number', label: 'Age' },
    { id: 'isText', type: 'note', label: '', showIf: { all: [{ q: 'name', op: 'is', v: '  ADA ' }] } },
    { id: 'isOpt', type: 'note', label: '', showIf: { all: [{ q: 'pet', op: 'is', v: 'cat' }] } },
    { id: 'isNum', type: 'note', label: '', showIf: { all: [{ q: 'age', op: 'is', v: 30 }] } },
    { id: 'isNot', type: 'note', label: '', showIf: { all: [{ q: 'pet', op: 'isNot', v: 'cat' }] } },
    { id: 'has', type: 'note', label: '', showIf: { all: [{ q: 'likes', op: 'has', v: 'b' }] } },
    { id: 'lt', type: 'note', label: '', showIf: { all: [{ q: 'age', op: 'lt', v: 18 }] } },
    { id: 'gt', type: 'note', label: '', showIf: { all: [{ q: 'age', op: 'gt', v: 18 }] } },
    { id: 'answered', type: 'note', label: '', showIf: { all: [{ q: 'name', op: 'answered' }] } },
    { id: 'empty', type: 'note', label: '', showIf: { all: [{ q: 'name', op: 'empty' }] } },
  ])
  const base = 'p1 name pet likes age'
  ok(vis(d, {}) === `${base} isNot empty`, 'nothing answered: only isNot and empty hold')
  ok(vis(d, { name: 'ada' }) === `${base} isText isNot answered`, '`is` on text is trimmed and case-insensitive; `answered` holds')
  ok(vis(d, { name: 'adam' }) === `${base} isNot answered`, '`is` on text does not match a different word')
  ok(vis(d, { name: '   ' }) === `${base} isNot empty`, 'a blank text answer is unanswered')
  ok(vis(d, { pet: 'cat' }) === `${base} isOpt empty`, '`is` on a choice matches the option id; `isNot` then fails')
  ok(vis(d, { pet: 'dog' }) === `${base} isNot empty`, '`isNot` holds for another option')
  ok(vis(d, { pet: 'CAT' }) === `${base} isNot empty`, 'an option id is matched exactly, and an unknown one is unanswered')
  ok(vis(d, { age: 30 }) === `${base} isNum isNot gt empty`, '`is` on a number is equality; `gt` holds')
  ok(vis(d, { age: 18 }) === `${base} isNot empty`, 'neither lt nor gt holds at the boundary')
  ok(vis(d, { age: 5 }) === `${base} isNot lt empty`, '`lt` holds below')
  ok(vis(d, { likes: ['a', 'b'] }) === `${base} isNot has empty`, '`has` holds when the option is among those chosen')
  ok(vis(d, { likes: ['a', 'c'] }) === `${base} isNot empty`, '`has` fails when it is not')
  const numText = one([
    { id: 'age', type: 'number', label: '' },
    { id: 'x', type: 'note', label: '', showIf: { all: [{ q: 'age', op: 'is', v: '30' }, { q: 'age', op: 'gt', v: '18' }] } },
  ])
  ok(vis(numText, { age: 30 }) === 'p1 age x', 'a condition value written as numeric text compares as a number')
}

H('visibility: all / any, pages, chains, forward references')
{
  const both: Item[] = [
    { id: 'a', type: 'text', label: '' },
    { id: 'b', type: 'text', label: '' },
    { id: 'all', type: 'note', label: '', showIf: { all: [{ q: 'a', op: 'answered' }, { q: 'b', op: 'answered' }] } },
    { id: 'any', type: 'note', label: '', showIf: { any: [{ q: 'a', op: 'answered' }, { q: 'b', op: 'answered' }] } },
    { id: 'mix', type: 'note', label: '', showIf: { all: [{ q: 'a', op: 'answered' }], any: [{ q: 'b', op: 'is', v: 'x' }, { q: 'b', op: 'is', v: 'y' }] } },
    { id: 'none', type: 'note', label: '', showIf: { all: [], any: [] } },
  ]
  const d = one(both)
  ok(vis(d, {}) === 'p1 a b none', 'empty all and any = always shown')
  ok(vis(d, { a: '1' }) === 'p1 a b any none', '`all` needs every condition; `any` needs one')
  ok(vis(d, { a: '1', b: 'y' }) === 'p1 a b all any mix none', 'all and any together: every all AND at least one any')
  ok(vis(d, { b: 'y' }) === 'p1 a b any none', 'a satisfied any does not rescue a failed all')

  const paged = form([
    { id: 'p1', items: [{ id: 'kind', type: 'choice', label: '', options: opts('biz', 'home') }] },
    { id: 'p2', showIf: { all: [{ q: 'kind', op: 'is', v: 'biz' }] }, items: [
      { id: 'vat', type: 'text', label: '' },
      { id: 'n', type: 'note', label: '' },
    ] },
    { id: 'p3', items: [{ id: 'thanks', type: 'note', label: '', showIf: { all: [{ q: 'vat', op: 'answered' }] } }] },
  ])
  ok(vis(paged, { kind: 'biz', vat: 'X1' }) === 'p1 kind p2 vat n p3 thanks', 'a shown page shows its items')
  ok(vis(paged, { kind: 'home', vat: 'X1' }) === 'p1 kind p3', 'a hidden page hides its items, and its answers steer nothing after it')

  const chain = one([
    { id: 'a', type: 'choice', label: '', options: opts('y', 'n') },
    { id: 'b', type: 'choice', label: '', options: opts('y', 'n'), showIf: { all: [{ q: 'a', op: 'is', v: 'y' }] } },
    { id: 'c', type: 'text', label: '', showIf: { all: [{ q: 'b', op: 'is', v: 'y' }] } },
    { id: 'd', type: 'note', label: '', showIf: { all: [{ q: 'b', op: 'isNot', v: 'y' }] } },
    { id: 'e', type: 'note', label: '', showIf: { all: [{ q: 'c', op: 'empty' }] } },
  ])
  ok(vis(chain, { a: 'y', b: 'y', c: 'hi' }) === 'p1 a b c', 'a chain opens link by link')
  ok(vis(chain, { a: 'n', b: 'y', c: 'hi' }) === 'p1 a d e', 'hiding the first link hides the rest; a hidden question is unanswered (isNot and empty hold)')

  const fwd = form([
    { id: 'p1', showIf: { all: [{ q: 'late', op: 'empty' }] }, items: [
      { id: 'self', type: 'text', label: '', showIf: { all: [{ q: 'self', op: 'empty' }] } },
      { id: 'early', type: 'note', label: '', showIf: { all: [{ q: 'late', op: 'answered' }] } },
      { id: 'early2', type: 'note', label: '', showIf: { all: [{ q: 'late', op: 'isNot', v: 'x' }] } },
      { id: 'late', type: 'text', label: '' },
      { id: 'ghost', type: 'note', label: '', showIf: { all: [{ q: 'nowhere', op: 'answered' }] } },
      { id: 'ghost2', type: 'note', label: '', showIf: { all: [{ q: 'nowhere', op: 'empty' }] } },
    ] },
  ])
  ok(vis(fwd, { late: 'x', self: 'x' }) === 'p1 self early2 late ghost2', 'a later, own or missing question reads as unanswered whatever was answered')

  const broken = one([
    { id: 'a', type: 'text', label: '' },
    { id: 'b', type: 'note', label: '', showIf: { all: [null, { q: 'a', op: 'matches', v: 'x' }] } as never },
    { id: 'c', type: 'note', label: '', showIf: { all: 'yes', any: 7 } as never },
    { id: 'd', type: 'note', label: '', showIf: 'always' as never },
    { id: 'e', type: 'note', label: '', showIf: { all: [{ q: 'a', op: 'is' }] } },
  ])
  ok(vis(broken, { a: 'x' }) === 'p1 a c d', 'a malformed condition is false, a malformed showIf is ignored, and nothing throws')
  ok(vis(one([{ id: 'a', type: 'text', label: '' }]), null as never) === 'p1 a', 'answers that are not an object are no answers')
}

H('cleanAnswers: only what a response should carry')
{
  const d = form([
    { id: 'p1', items: [
      { id: 't', type: 'text', label: '' },
      { id: 'c', type: 'choice', label: '', options: opts('y', 'n') },
      { id: 'm', type: 'multi', label: '', options: opts('a', 'b', 'c') },
      { id: 'n', type: 'number', label: '' },
      { id: 's', type: 'scale', label: '' },
      { id: 'dt', type: 'date', label: '' },
      { id: 'note', type: 'note', label: '' },
      { id: 'hid', type: 'text', label: '', showIf: { all: [{ q: 'c', op: 'is', v: 'y' }] } },
    ] },
    { id: 'p2', showIf: { all: [{ q: 'c', op: 'is', v: 'y' }] }, items: [{ id: 'onHidden', type: 'text', label: '' }] },
  ])
  const full: Answers = { t: 'hi', c: 'n', m: ['a', 'c'], n: 2.5, s: 4, dt: '2026-11-30', hid: 'secret', onHidden: 'secret' }
  ok(J(cleanAnswers(d, full)) === J({ t: 'hi', c: 'n', m: ['a', 'c'], n: 2.5, s: 4, dt: '2026-11-30' }), 'answers to a hidden question and to a hidden page are dropped')
  ok(J(cleanAnswers(d, { ...full, c: 'y' })) === J({ t: 'hi', c: 'y', m: ['a', 'c'], n: 2.5, s: 4, dt: '2026-11-30', hid: 'secret', onHidden: 'secret' }), 'and kept, in form order, once their condition holds')
  ok(J(cleanAnswers(d, { t: '  ', m: [], dt: '', c: '' })) === J({}), 'empty values are dropped')
  ok(J(cleanAnswers(d, { m: ['a', 'zzz', 'a', 7] as never, c: 'zzz' })) === J({ m: ['a'] }), 'unknown option ids are removed, repeats collapse, an unknown single choice is dropped')
  ok(J(cleanAnswers(d, { t: 5, c: ['y'], m: 'a', n: 'abc', s: 2.5, dt: 20261130 } as never)) === J({}), 'answers of the wrong type are dropped')
  ok(J(cleanAnswers(d, { n: ' 12.5 ', s: '3' } as never)) === J({ n: 12.5, s: 3 }), 'numeric text from an input becomes a number')
  ok(J(cleanAnswers(d, { s: 6 })) === J({}) && J(cleanAnswers(d, { s: 0 })) === J({}), 'a scale step off the scale is dropped')
  ok(J(cleanAnswers(d, { note: 'x', ghost: 'x', t: 'k' })) === J({ t: 'k' }), 'answers to notes and to unknown ids are dropped')
  const proto = JSON.parse('{"__proto__":{"t":"inherited"},"c":"n"}')
  ok(J(cleanAnswers(d, proto)) === J({ c: 'n' }), 'only own keys of the answers are read')
  const inherited = Object.create({ t: 'inherited' }) as Answers
  ok(J(cleanAnswers(d, inherited)) === J({}), 'an inherited answer is not an answer')
}

H('validate: every problem code')
{
  const d = one([
    { id: 't', type: 'text', label: '', required: true, maxLength: 5 },
    { id: 'p', type: 'paragraph', label: '' },
    { id: 'n', type: 'number', label: '', min: 0, max: 10 },
    { id: 's', type: 'scale', label: '' },
    { id: 's2', type: 'scale', label: '', min: 0, max: 10 },
    { id: 'dt', type: 'date', label: '' },
    { id: 'c', type: 'choice', label: '', options: opts('y', 'n'), required: true },
    { id: 'dd', type: 'dropdown', label: '', options: opts('y', 'n') },
    { id: 'm', type: 'multi', label: '', options: opts('a', 'b'), required: true },
    { id: 'note', type: 'note', label: '', required: true },
  ])
  const good: Answers = { t: 'abcde', n: 10, s: 5, s2: 0, dt: '2024-02-29', c: 'y', dd: 'n', m: ['a'] }
  ok(codes(d, good) === '', 'a fully valid set has no problems (and a note is never required)')
  ok(codes(d, {}) === 't:required c:required m:required', 'required: shown, required, no answer; in form order')
  ok(codes(d, { ...good, t: '   ', m: [] }) === 't:required m:required', 'required: a blank string and an empty list are no answer')
  ok(codes(d, { ...good, t: 'abcdef' }) === 't:tooLong', 'tooLong: over the item\'s maxLength')
  ok(codes(d, { ...good, p: 'x'.repeat(MAX_TEXT_ANSWER) }) === '' && codes(d, { ...good, p: 'x'.repeat(MAX_TEXT_ANSWER + 1) }) === 'p:tooLong', 'tooLong: the model cap applies when the item sets none')
  ok(codes(one([{ id: 't', type: 'text', label: '', maxLength: MAX_TEXT_ANSWER * 2 }]), { t: 'x'.repeat(MAX_TEXT_ANSWER + 1) }) === 't:tooLong', 'tooLong: an item cannot raise the cap above the model\'s')
  ok(codes(d, { ...good, n: 'ten' } as never) === 'n:notNumber' && codes(d, { ...good, n: NaN }) === 'n:notNumber' && codes(d, { ...good, n: Infinity }) === 'n:notNumber', 'notNumber: text, NaN and Infinity')
  ok(codes(d, { ...good, n: '7.5' } as never) === '', 'numeric text is a number')
  ok(codes(d, { ...good, n: -0.1 }) === 'n:tooSmall' && codes(d, { ...good, n: 0 }) === '', 'tooSmall: below min, min itself allowed')
  ok(codes(d, { ...good, n: 10.1 }) === 'n:tooLarge', 'tooLarge: above max')
  ok(codes(d, { ...good, s: 0 }) === 's:tooSmall' && codes(d, { ...good, s: 6 }) === 's:tooLarge' && codes(d, { ...good, s: 1 }) === '', 'scale defaults to 1..5')
  ok(codes(d, { ...good, s2: 11 }) === 's2:tooLarge' && codes(d, { ...good, s2: -1 }) === 's2:tooSmall' && codes(d, { ...good, s2: 10 }) === '', 'scale honours its own ends')
  ok(codes(d, { ...good, s: 2.5 }) === 's:notNumber', 'a scale answer must be a whole step')
  for (const bad of ['2023-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-1-5', '30/11/2026', '2026-11-30T00:00', '0000-01-01', '1900-02-29']) {
    ok(codes(d, { ...good, dt: bad }) === 'dt:badDate', `badDate: ${bad}`)
  }
  for (const fine of ['2000-02-29', '2026-12-31', '2026-04-30']) ok(codes(d, { ...good, dt: fine }) === '', `a real date: ${fine}`)
  ok(codes(d, { ...good, c: 'maybe' }) === 'c:badOption' && codes(d, { ...good, dd: 'maybe' }) === 'dd:badOption', 'badOption: an unknown choice / dropdown id')
  ok(codes(d, { ...good, m: ['a', 'zzz'] }) === 'm:badOption' && codes(d, { ...good, m: 'a' } as never) === 'm:badOption', 'badOption: an unknown id among several, or not a list')
  ok(J(validate(d, { ...good, t: 'abcdef', n: 99 })) === J([{ item: 't', code: 'tooLong' }, { item: 'n', code: 'tooLarge' }]), 'problems come back as { item, code } in form order')

  const cond = form([
    { id: 'p1', items: [
      { id: 'c', type: 'choice', label: '', options: opts('y', 'n') },
      { id: 'why', type: 'text', label: '', required: true, showIf: { all: [{ q: 'c', op: 'is', v: 'y' }] } },
    ] },
    { id: 'p2', showIf: { all: [{ q: 'c', op: 'is', v: 'y' }] }, items: [{ id: 'more', type: 'number', label: '', required: true }] },
  ])
  ok(codes(cond, { c: 'n' }) === '' && codes(cond, { c: 'n', more: 'junk' } as never) === '', 'a hidden question is neither required nor checked')
  ok(codes(cond, { c: 'y' }) === 'why:required more:required', 'and is both once shown')
}

H('score')
{
  const items: Item[] = [
    { id: 'c', type: 'choice', label: '', options: opts('a', 'b', 'c'), correct: ['b', 'c'], points: 2 },
    { id: 'dd', type: 'dropdown', label: '', options: opts('a', 'b'), correct: ['a'] },
    { id: 'm', type: 'multi', label: '', options: opts('a', 'b', 'c'), correct: ['a', 'c'], points: 3 },
    { id: 't', type: 'text', label: '', correct: [' Paris ', 'paname'], points: 5 },
    { id: 'p', type: 'paragraph', label: '', correct: ['yes'] },
    { id: 'n', type: 'number', label: '', correct: ['42', '4.2e1', '7'], points: 4 },
    { id: 's', type: 'scale', label: '', correct: ['3'] },
    { id: 'free', type: 'text', label: '' },
    { id: 'h', type: 'text', label: '', correct: ['x'], points: 100, showIf: { all: [{ q: 'c', op: 'is', v: 'a' }] } },
  ]
  const d = one(items, { quiz: { on: true } })
  const all: Answers = { c: 'c', dd: 'a', m: ['c', 'a'], t: 'PARIS', p: ' Yes', n: 42, s: 3, free: 'anything', h: 'x' }
  const full = score(d, all)!
  ok(full.got === 17 && full.max === 17, `everything right scores the lot (${full.got}/${full.max}); points default to 1`)
  ok(J(Object.keys(full.per)) === J(['c', 'dd', 'm', 't', 'p', 'n', 's']), 'per-item scores cover keyed, shown items only')
  ok(J(full.per.m) === J({ got: 3, max: 3, right: true }), 'a per-item score is { got, max, right }')
  const none = score(d, {})!
  ok(none.got === 0 && none.max === 17 && Object.values(none.per).every((p) => !p.right && p.got === 0), 'nothing answered: zero of the same maximum')

  const got = (a: Answers) => score(d, a)!.got
  ok(got({ c: 'b' }) === 2 && got({ c: 'a' }) === 0, 'choice: right when the answer is any of the correct ids')
  ok(got({ dd: 'a' }) === 1 && got({ dd: 'b' }) === 0, 'dropdown likewise')
  ok(got({ m: ['a', 'c'] }) === 3, 'multi: the exact set is right')
  ok(got({ m: ['a'] }) === 0, 'multi: a subset is wrong')
  ok(got({ m: ['a', 'b', 'c'] }) === 0, 'multi: a superset is wrong')
  ok(got({ m: ['a', 'b'] }) === 0, 'multi: the right size with a wrong member is wrong')
  ok(got({ t: '  paname ' }) === 5 && got({ t: 'Pari' }) === 0, 'text: trimmed, case-insensitive, any accepted entry')
  ok(got({ p: 'YES' }) === 1, 'paragraph likewise')
  ok(got({ n: 7 }) === 4 && got({ n: 42.0 }) === 4 && got({ n: 41 }) === 0, 'number: equal to Number() of any entry')
  ok(got({ s: 3 }) === 1 && got({ s: 4 }) === 0, 'scale likewise')

  const shownH = score(d, { c: 'a', h: 'x' })!
  ok(shownH.max === 117 && shownH.got === 100 && shownH.per.h.right, 'a conditional item counts once it is shown')
  const hiddenH = score(d, { c: 'b', h: 'x' })!
  ok(hiddenH.max === 17 && hiddenH.got === 2 && !Object.hasOwn(hiddenH.per, 'h'), 'a hidden item counts neither got nor max, even when answered right')

  ok(score(one(items), all) === null, 'no quiz block: null')
  ok(score(one(items, { quiz: { on: false, feedback: true } }), all) === null, 'quiz off: null')
  const stripped = items.map(({ correct: _c, points: _p, ...rest }) => rest as Item)
  ok(score(one(stripped, { quiz: { on: true } }), all) === null, 'quiz on but no answer key in this copy: null')
  ok(score(one([{ id: 't', type: 'text', label: '', correct: [] }], { quiz: { on: true } }), { t: 'x' }) === null, 'an empty key is no key')
  const onlyHidden = one([
    { id: 'a', type: 'text', label: '' },
    { id: 'h', type: 'text', label: '', correct: ['x'], showIf: { all: [{ q: 'a', op: 'answered' }] } },
  ], { quiz: { on: true } })
  ok(J(score(onlyHidden, {})) === J({ got: 0, max: 0, per: {} }), 'a key that exists but is hidden: a score of 0/0, not null')
  const zero = score(one([{ id: 't', type: 'text', label: '', correct: ['x'], points: 0 }, { id: 'u', type: 'text', label: '', correct: ['x'], points: -5 as number }], { quiz: { on: true } }), { t: 'x', u: 'x' })!
  ok(zero.per.t.max === 0 && zero.per.t.right && zero.per.u.max === 1, 'zero points is allowed; nonsense points fall back to 1')
}

H('lint: what the builder warns about')
{
  const tags = (d: FormDoc) => lint(d).map((l) => `${l.item ?? '-'}:${l.code}`).join(' ')
  ok(tags(one([])) === '-:noQuestions', 'noQuestions: an empty form')
  ok(tags(one([{ id: 'n', type: 'note', label: 'hello' }])) === '-:noQuestions', 'noQuestions: notes alone are not questions')
  ok(J(lint(one([]))) === J([{ code: 'noQuestions' }]), 'a form-level warning carries no item')
  ok(tags(one([{ id: 'a', type: 'text', label: '  ' }, { id: 'n', type: 'note', label: '' }])) === 'a:noLabel', 'noLabel: a question with a blank label (an empty note is not a question)')
  ok(tags(one([
    { id: 'a', type: 'choice', label: 'x', options: opts('only') },
    { id: 'b', type: 'multi', label: 'x', options: [] },
    { id: 'c', type: 'dropdown', label: 'x' },
    { id: 'd', type: 'choice', label: 'x', options: opts('one', 'two') },
  ])) === 'a:fewOptions b:fewOptions c:fewOptions', 'fewOptions: fewer than two options, or none at all')
  const d = form([
    { id: 'p1', showIf: { all: [{ q: 'a', op: 'answered' }] }, items: [
      { id: 'a', type: 'text', label: 'x', showIf: { all: [{ q: 'a', op: 'empty' }] } },
      { id: 'note', type: 'note', label: 'x' },
      { id: 'b', type: 'text', label: 'x', showIf: { all: [{ q: 'a', op: 'answered' }], any: [{ q: 'c', op: 'answered' }, { q: 'c', op: 'empty' }, { q: 'gone', op: 'answered' }] } },
      { id: 'c', type: 'text', label: 'x', showIf: { any: [{ q: 'note', op: 'answered' }] } },
    ] },
    { id: 'p2', showIf: { all: [{ q: 'c', op: 'answered' }] }, items: [
      { id: 'e', type: 'text', label: 'x', showIf: { all: [{ q: 'a', op: 'answered' }, { q: 'c', op: 'answered' }] } },
    ] },
    { id: 'p3', showIf: { any: [{ q: 'f', op: 'answered' }, { q: 'nowhere', op: 'answered' }] }, items: [{ id: 'f', type: 'text', label: 'x' }] },
  ])
  ok(tags(d) === 'p1:condLater a:condLater b:condLater b:condMissing c:condMissing p3:condLater p3:condMissing',
    `condLater / condMissing: own, later, missing and note references, pages reported by page id, one per place and code (${tags(d)})`)
  const clean = form([
    { id: 'p1', items: [{ id: 'a', type: 'choice', label: 'x', options: opts('y', 'n') }] },
    { id: 'p2', showIf: { all: [{ q: 'a', op: 'is', v: 'y' }] }, items: [{ id: 'b', type: 'text', label: 'x', showIf: { all: [{ q: 'a', op: 'answered' }] } }] },
  ])
  ok(lint(clean).length === 0, 'a sound form has no warnings')
}

// ───────────────────────────────────────────── the second batch of types

const GRID: Item = { id: 'g', type: 'matrix', label: 'Grid', rows: opts('r1', 'r2'), options: opts('c1', 'c2', 'c3') }
const GRIDM: Item = { ...GRID, id: 'gm', multiple: true }
const RANK: Item = { id: 'rk', type: 'ranking', label: 'Rank', options: opts('a', 'b', 'c') }
const A = (v: unknown) => v as Answers

H('new types: what counts as an answer (cleanAnswers)')
{
  const d = one([
    { id: 'yn', type: 'yesno', label: '' }, { id: 'rt', type: 'rating', label: '' }, RANK, GRID, GRIDM,
    { id: 'tm', type: 'time', label: '' }, { id: 'em', type: 'email', label: '' }, { id: 'ur', type: 'url', label: '' },
    { id: 'ph', type: 'phone', label: '' }, { id: 'ok', type: 'consent', label: '' },
  ])
  const clean = (a: unknown) => J(cleanAnswers(d, A(a)))
  ok(clean({ yn: 'yes' }) === J({ yn: 'yes' }) && clean({ yn: 'no' }) === J({ yn: 'no' }), 'yesno: yes and no are answers')
  ok(clean({ yn: 'YES' }) === '{}' && clean({ yn: true }) === '{}' && clean({ yn: 'maybe' }) === '{}', 'yesno: nothing else is')
  ok(clean({ rt: 1 }) === J({ rt: 1 }) && clean({ rt: 5 }) === J({ rt: 5 }) && clean({ rt: '3' }) === J({ rt: 3 }), 'rating: 1..5 by default, numeric text read as its number')
  ok(clean({ rt: 0 }) === '{}' && clean({ rt: 6 }) === '{}' && clean({ rt: 2.5 }) === '{}' && clean({ rt: 'x' }) === '{}', 'rating: off the scale, a fraction or a word is no answer')
  ok(clean({ rk: ['c', 'a', 'b'] }) === J({ rk: ['c', 'a', 'b'] }), 'ranking: a full order is kept as given')
  for (const [name, v] of [['a missing option', ['a', 'b']], ['a repeat', ['a', 'a', 'b']], ['an unknown option', ['a', 'b', 'z']], ['an extra', ['a', 'b', 'c', 'a']], ['a string', 'abc'], ['an empty list', []], ['a non-string member', ['a', 'b', 3]]] as const) {
    ok(clean({ rk: v }) === '{}', `ranking: ${name} is no answer`)
  }
  ok(clean({ g: { r1: 'c1', r2: 'c3' } }) === J({ g: { r1: 'c1', r2: 'c3' } }), 'matrix: one column per row')
  ok(clean({ g: { r2: 'c2', r1: 'zz', gone: 'c1' } }) === J({ g: { r2: 'c2' } }), 'matrix: an unknown column or row is removed, the rest kept')
  ok(clean({ g: { r1: ['c1'] } }) === '{}' && clean({ g: {} }) === '{}' && clean({ g: 'c1' }) === '{}' && clean({ g: ['c1'] }) === '{}' && clean({ g: 3 }) === '{}', 'matrix: a list in a single-answer row, an empty grid or a non-object is no answer')
  ok(clean({ gm: { r1: ['c3', 'c1', 'c3', 'zz'], r2: [] } }) === J({ gm: { r1: ['c3', 'c1'] } }), 'matrix (multiple): unknown columns and repeats removed, an emptied row dropped')
  ok(clean({ gm: { r1: 'c1' } }) === '{}', 'matrix (multiple): a bare string in a row is no answer')
  ok(clean({ g: Object.create({ r1: 'c1' }) }) === '{}', 'matrix: an inherited row is not an answer')
  ok(clean({ tm: ' 09:30 ', em: ' a@b.co ', ur: ' https://x.org ', ph: ' 555 0100 ' }) === J({ tm: '09:30', em: 'a@b.co', ur: 'https://x.org', ph: '555 0100' }), 'time, email, url, phone: kept, trimmed')
  ok(clean({ tm: 'soon', em: 'nope' }) === J({ tm: 'soon', em: 'nope' }), 'and kept even when malformed, so validate can report it')
  ok(clean({ tm: '  ', em: 7, ur: ['x'], ph: null }) === '{}', 'blank or wrong-typed: no answer')
  ok(clean({ ok: 'yes' }) === J({ ok: 'yes' }) && clean({ ok: 'no' }) === '{}' && clean({ ok: true }) === '{}', 'consent: only "yes" is an answer')
  ok(ratingMax({ id: 'x', type: 'rating', label: '' }) === 5 && ratingMax({ id: 'x', type: 'rating', label: '', max: 10 }) === 10 && ratingMax({ id: 'x', type: 'rating', label: '', max: 3 }) === 3,
    'ratingMax: default 5, and 3..10 honoured')
  ok([2, 11, 4.5, '7' as unknown as number, -1].every((max) => ratingMax({ id: 'x', type: 'rating', label: '', max }) === 5), 'ratingMax: anything outside 3..10 falls back to 5')
  const unknown = one([{ id: 'u', type: 'hologram' as Item['type'], label: 'x', required: true }])
  ok(J(cleanAnswers(unknown, { u: 'x' })) === '{}' && vis(unknown, {}) === 'p1 u', 'an unknown type is shown and takes no answer')
  ok(codes(unknown, {}) === '' && codes(unknown, { u: 'x' }) === '', 'and is never asked for one: `required` on a type this build cannot render must not block Submit')
}

H('new types: "Other" on choice and multi')
{
  const d = one([
    { id: 'c', type: 'choice', label: '', other: true, options: opts('a', 'b') },
    { id: 'm', type: 'multi', label: '', other: true, options: opts('a', 'b') },
    { id: 'p', type: 'choice', label: '', options: opts('a', 'b') },
    { id: 'dd', type: 'dropdown', label: '', other: true, options: opts('a', 'b') },
    { id: 'isOther', type: 'note', label: '', showIf: { all: [{ q: 'c', op: 'is', v: OTHER_ID }] } },
    { id: 'hasOther', type: 'note', label: '', showIf: { all: [{ q: 'm', op: 'has', v: OTHER_ID }] } },
  ])
  const clean = (a: unknown) => J(cleanAnswers(d, A(a)))
  ok(clean({ c: OTHER_ID, 'c~other': 'Third' }) === J({ c: OTHER_ID, 'c~other': 'Third' }), 'choice: the reserved id and its text travel together')
  ok(clean({ m: ['a', OTHER_ID], 'm~other': 'More' }) === J({ m: ['a', OTHER_ID], 'm~other': 'More' }), 'multi likewise, beside real options')
  ok(clean({ c: 'a', 'c~other': 'left over' }) === J({ c: 'a' }), 'the text is dropped when "Other" is not the choice')
  ok(clean({ m: ['a'], 'm~other': 'left over' }) === J({ m: ['a'] }) && clean({ 'c~other': 'orphan' }) === '{}', 'and when "Other" is not ticked, or nothing is chosen at all')
  ok(clean({ c: OTHER_ID, 'c~other': '   ' }) === J({ c: OTHER_ID }) && clean({ c: OTHER_ID, 'c~other': 7 }) === J({ c: OTHER_ID }), 'a blank or non-string text is not carried')
  ok(clean({ p: OTHER_ID, 'p~other': 'x' }) === '{}' && clean({ dd: OTHER_ID, 'dd~other': 'x' }) === '{}', 'a question without `other: true`, and a dropdown, do not accept the reserved id')
  ok(vis(d, A({ c: OTHER_ID })) === 'p1 c m p dd isOther' && vis(d, A({ m: ['a', OTHER_ID] })) === 'p1 c m p dd hasOther', 'a condition can test for "Other" by its reserved id')
  ok(codes(d, A({ c: OTHER_ID, 'c~other': 'x', m: [OTHER_ID], 'm~other': 'y' })) === '', 'validate: "Other" with text is fine')
  ok(codes(d, A({ c: OTHER_ID })) === 'c:otherEmpty' && codes(d, A({ m: ['a', OTHER_ID], 'm~other': '  ' })) === 'm:otherEmpty', 'otherEmpty: "Other" chosen with no text')
  ok(codes(d, A({ c: OTHER_ID, 'c~other': 'x'.repeat(MAX_TEXT_ANSWER + 1) })) === 'c:tooLong', 'tooLong: an oversize "Other" text')
  ok(codes(d, A({ c: 'a', 'c~other': '' })) === '' && codes(d, A({ p: OTHER_ID })) === 'p:badOption' && codes(d, A({ dd: OTHER_ID })) === 'dd:badOption', 'no text needed without "Other"; the reserved id is a bad option where it is not offered')
  const item = d.pages[0].items[0]
  ok(otherText(item, { c: OTHER_ID, 'c~other': 'T' }) === 'T' && otherText(item, { c: 'a', 'c~other': 'T' }) === undefined && otherText(d.pages[0].items[2], { p: OTHER_ID, 'p~other': 'T' }) === undefined,
    'otherText: the text only while "Other" is chosen on a question that offers it')
  ok(otherText(item, Object.create({ c: OTHER_ID, 'c~other': 'T' })) === undefined && otherText(item, null) === undefined, 'otherText reads own keys only')
}

H('new types: conditions')
{
  const d = one([
    { id: 'yn', type: 'yesno', label: '' }, { id: 'rt', type: 'rating', label: '', max: 10 }, RANK, GRID,
    { id: 'tm', type: 'time', label: '' }, { id: 'ok', type: 'consent', label: '' },
    { id: 'ynIs', type: 'note', label: '', showIf: { all: [{ q: 'yn', op: 'is', v: 'yes' }] } },
    { id: 'ynNot', type: 'note', label: '', showIf: { all: [{ q: 'yn', op: 'isNot', v: 'yes' }] } },
    { id: 'rtIs', type: 'note', label: '', showIf: { all: [{ q: 'rt', op: 'is', v: 7 }] } },
    { id: 'rtLt', type: 'note', label: '', showIf: { all: [{ q: 'rt', op: 'lt', v: 4 }] } },
    { id: 'rtGt', type: 'note', label: '', showIf: { all: [{ q: 'rt', op: 'gt', v: 8 }] } },
    { id: 'rkAns', type: 'note', label: '', showIf: { all: [{ q: 'rk', op: 'answered' }] } },
    { id: 'gAns', type: 'note', label: '', showIf: { all: [{ q: 'g', op: 'answered' }] } },
    { id: 'gIs', type: 'note', label: '', showIf: { any: [{ q: 'g', op: 'is', v: 'c1' }, { q: 'g', op: 'has', v: 'c1' }, { q: 'rk', op: 'is', v: 'a' }, { q: 'rk', op: 'has', v: 'a' }] } },
    { id: 'tmEmpty', type: 'note', label: '', showIf: { all: [{ q: 'tm', op: 'empty' }] } },
    { id: 'okAns', type: 'note', label: '', showIf: { all: [{ q: 'ok', op: 'answered' }] } },
  ])
  const base = 'p1 yn rt rk g tm ok'
  ok(vis(d, {}) === `${base} ynNot tmEmpty`, 'nothing answered: only isNot and empty hold')
  ok(vis(d, { yn: 'yes' }) === `${base} ynIs tmEmpty` && vis(d, { yn: 'no' }) === `${base} ynNot tmEmpty`, 'yesno: is / isNot against yes and no')
  ok(vis(d, { rt: 7 }) === `${base} ynNot rtIs tmEmpty`, 'rating: `is` is equality')
  ok(vis(d, { rt: 3 }) === `${base} ynNot rtLt tmEmpty` && vis(d, { rt: 9 }) === `${base} ynNot rtGt tmEmpty` && vis(d, { rt: 4 }) === `${base} ynNot tmEmpty`, 'rating: lt and gt, neither at the boundary')
  ok(vis(d, { rt: 11 }) === `${base} ynNot tmEmpty`, 'rating: a value off its scale is unanswered')
  ok(vis(d, { rk: ['a', 'b', 'c'] }) === `${base} ynNot rkAns tmEmpty`, 'ranking: answered by a full order; `is` and `has` never hold for it')
  ok(vis(d, { rk: ['a', 'b'] }) === `${base} ynNot tmEmpty`, 'ranking: a partial order is unanswered')
  ok(vis(d, A({ g: { r1: 'c1' } })) === `${base} ynNot gAns tmEmpty`, 'matrix: answered once any row is; `is` and `has` never hold for it')
  ok(vis(d, { tm: '10:00', ok: 'yes' }) === `${base} ynNot okAns`, 'time and consent: answered / empty')
}

H('new types: validate, one row per problem code')
{
  const req = (type: Item['type'], more: Record<string, unknown> = {}) => one([{ id: 'q', type, label: '', required: true, ...more } as Item])
  const opt = (type: Item['type'], more: Record<string, unknown> = {}) => one([{ id: 'q', type, label: '', ...more } as Item])
  for (const type of ['yesno', 'rating', 'time', 'email', 'url', 'phone', 'consent'] as const) {
    ok(codes(req(type), {}) === 'q:required' && codes(opt(type), {}) === '', `${type}: required when empty, and only when required`)
  }
  ok(codes(req('ranking', { options: opts('a', 'b') }), {}) === 'q:required' && codes(opt('ranking', { options: opts('a', 'b') }), {}) === '', 'ranking: an untouched order is unanswered, so required applies')
  ok(codes(req('consent'), { q: 'yes' }) === '' && codes(opt('consent'), { q: 'no' }) === 'q:badOption', 'consent: "yes" passes; any other word is a bad option')
  ok(codes(opt('yesno'), { q: 'yes' }) === '' && codes(opt('yesno'), { q: 'no' }) === '' && codes(opt('yesno'), { q: 'maybe' }) === 'q:badOption', 'yesno: badOption for anything but yes / no')
  ok(codes(opt('rating'), { q: 5 }) === '' && codes(opt('rating'), { q: 0 }) === 'q:tooSmall' && codes(opt('rating'), { q: 6 }) === 'q:tooLarge' && codes(opt('rating'), { q: 2.5 }) === 'q:notNumber', 'rating: tooSmall, tooLarge, notNumber')
  ok(codes(opt('rating', { max: 10 }), { q: 10 }) === '' && codes(opt('rating', { max: 3 }), { q: 4 }) === 'q:tooLarge', 'rating: its own top is honoured')
  const rk = opt('ranking', { options: opts('a', 'b', 'c') })
  ok(codes(rk, { q: ['b', 'c', 'a'] }) === '', 'ranking: a permutation passes')
  ok(codes(rk, { q: ['a', 'b'] }) === 'q:badOption' && codes(rk, { q: ['a', 'a', 'b'] }) === 'q:badOption' && codes(rk, { q: ['a', 'b', 'z'] }) === 'q:badOption' && codes(rk, { q: 'a' }) === 'q:badOption',
    'ranking: badOption when short, repeated, unknown or not a list')

  const g = one([GRID]), gr = one([{ ...GRID, required: true }]), gm = one([{ ...GRIDM, required: true }])
  ok(codes(g, {}) === '' && codes(g, A({ g: { r1: 'c1' } })) === '', 'matrix: optional, empty or partly answered is fine')
  ok(codes(gr, {}) === 'g:required' && codes(gr, A({ g: {} })) === 'g:required' && codes(gr, A({ g: { r1: 'c1' } })) === 'g:required', 'matrix: required means EVERY row')
  ok(codes(gr, A({ g: { r1: 'c1', r2: 'c2' } })) === '', 'matrix: every row answered passes')
  ok(codes(g, A({ g: { r1: 'zz' } })) === 'g:badOption' && codes(g, A({ g: { gone: 'c1' } })) === 'g:badOption' && codes(g, A({ g: { r1: ['c1'] } })) === 'g:badOption' && codes(g, A({ g: 'c1' })) === 'g:badOption',
    'matrix: badOption for an unknown column, an unknown row, a list in a single row, or a non-object')
  ok(codes(gm, A({ gm: { r1: ['c1', 'c2'], r2: ['c3'] } })) === '' && codes(gm, A({ gm: { r1: ['c1'] } })) === 'gm:required', 'matrix (multiple): lists pass; required still means every row')
  ok(codes(gm, A({ gm: { r1: 'c1', r2: ['c1'] } })) === 'gm:badOption' && codes(gm, A({ gm: { r1: [], r2: ['c1'] } })) === 'gm:badOption' && codes(gm, A({ gm: { r1: ['zz'], r2: ['c1'] } })) === 'gm:badOption',
    'matrix (multiple): badOption for a bare string, an empty list or an unknown column')

  for (const s of ['00:00', '09:05', '14:30', '23:59']) ok(isTime(s) && codes(opt('time'), { q: s }) === '', `time: ${s} passes`)
  for (const s of ['24:00', '12:60', '9:30', '09:30:00', '0930', 'noon', '12:3']) ok(!isTime(s) && codes(opt('time'), { q: s }) === 'q:badTime', `badTime: ${s}`)
  for (const s of ['a@b.co', 'first.last+tag@sub.example.org']) ok(isEmail(s) && codes(opt('email'), { q: s }) === '', `email: ${s} passes`)
  for (const s of ['plain', 'a@b', '@b.co', 'a@.co', 'a b@c.de', 'a@b@c.de', `${'x'.repeat(250)}@b.co`]) ok(!isEmail(s) && codes(opt('email'), { q: s }) === 'q:badEmail', `badEmail: ${s.slice(0, 20)}`)
  for (const s of ['https://example.org', 'http://example.org/a?b=c#d', 'HTTPS://EXAMPLE.ORG']) ok(isWebUrl(s) && codes(opt('url'), { q: s }) === '', `url: ${s} passes`)
  for (const s of ['example.org', 'ftp://example.org', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'mailto:a@b.co', 'http://', 'https://exa mple.org', `https://e.org/${'x'.repeat(2000)}`]) {
    ok(!isWebUrl(s) && codes(opt('url'), { q: s }) === 'q:badUrl', `badUrl: ${s.slice(0, 24)}`)
  }
  for (const s of ['555 0100', '+44 (0)20 7946-0958', '123456']) ok(isPhone(s) && codes(opt('phone'), { q: s }) === '', `phone: ${s} passes`)
  for (const s of ['12345', '555-CALL-NOW', '+ - ( )', '555.010.0100', '5'.repeat(41)]) ok(!isPhone(s) && codes(opt('phone'), { q: s }) === 'q:badPhone', `badPhone: ${s.slice(0, 20)}`)

  const hidden = one([
    { id: 'a', type: 'yesno', label: '' },
    { id: 'e', type: 'email', label: '', required: true, showIf: { all: [{ q: 'a', op: 'is', v: 'yes' }] } },
  ])
  ok(codes(hidden, { a: 'no', e: 'nope' }) === '' && codes(hidden, { a: 'yes', e: 'nope' }) === 'e:badEmail' && J(cleanAnswers(hidden, { a: 'no', e: 'x@y.zz' })) === J({ a: 'no' }),
    'a hidden new-type question is neither validated nor kept')
}

H('new types: scoring')
{
  const quiz = (items: Item[]) => one(items, { quiz: { on: true } })
  const yn = quiz([{ id: 'q', type: 'yesno', label: '', correct: ['yes'], points: 2 }])
  ok(score(yn, { q: 'yes' })!.got === 2 && score(yn, { q: 'no' })!.got === 0 && score(yn, {})!.got === 0 && score(yn, {})!.max === 2, 'yesno is graded against its key')
  const rt = quiz([{ id: 'q', type: 'rating', label: '', correct: ['4', '5'] }])
  ok(score(rt, { q: 4 })!.per.q.right && score(rt, { q: 5 })!.per.q.right && !score(rt, { q: 3 })!.per.q.right, 'rating is graded like a number: any accepted value')
  const never = quiz([{ ...RANK, correct: ['a', 'b', 'c'] }, { ...GRID, correct: ['c1'] }])
  const s = score(never, A({ rk: ['a', 'b', 'c'], g: { r1: 'c1', r2: 'c1' } }))!
  ok(!s.per.rk.right && !s.per.g.right && s.got === 0, 'a ranking and a matrix are never right, even with a key someone wrote by hand')
}

H('new types: lint')
{
  const tags = (d: FormDoc) => lint(d).map((l) => `${l.item ?? '-'}:${l.code}`).join(' ')
  ok(tags(one([
    { id: 'a', type: 'ranking', label: 'x', options: opts('only') },
    { id: 'b', type: 'matrix', label: 'x', rows: opts('r'), options: opts('only') },
    { id: 'c', type: 'matrix', label: 'x', rows: [], options: opts('one', 'two') },
    { id: 'd', type: 'matrix', label: 'x' },
    { ...GRID, id: 'e' }, { ...RANK, id: 'f' },
    { id: 'h', type: 'yesno', label: 'x' }, { id: 'i', type: 'consent', label: '' },
  ])) === 'a:fewOptions b:fewOptions c:noRows d:fewOptions d:noRows i:noLabel', 'fewOptions for a ranking or a grid with under two options; noRows for a grid with none; noLabel for a consent with no statement')
}

H('recall: tokens resolve to earlier answers, as text')
{
  const d = form([
    { id: 'p1', items: [
      { id: 'nm', type: 'text', label: 'Name' },
      { id: 'pet', type: 'choice', label: 'Pet', options: opts('cat', 'dog'), other: true },
      { id: 'likes', type: 'multi', label: 'Likes', options: opts('a', 'b', 'c') },
      { id: 'yn', type: 'yesno', label: 'Ok' },
      { id: 'age', type: 'number', label: 'Age' },
      { id: 'src', type: 'hidden', label: '', param: 'from' },
      { id: 'n1', type: 'note', label: 'note' },
      { id: 'self', type: 'text', label: 'Me: {{self}}' },
    ] },
    { id: 'p2', items: [{ id: 'later', type: 'text', label: 'Later', showIf: { all: [{ q: 'yn', op: 'is', v: 'yes' }] } }] },
  ])
  const a = cleanAnswers(d, { nm: '<b>Ada</b>', pet: 'dog', likes: ['c', 'a'], yn: 'no', age: 42, src: 'mail', later: 'secret' })
  const at = 7 // the position of `self`
  ok(resolveRecall(d, 'Hi {{nm}}!', a, at) === 'Hi <b>Ada</b>!', 'a text answer is recalled exactly as typed; markup stays text')
  ok(resolveRecall(d, '{{pet}} / {{likes}} / {{yn}} / {{age}} / {{src}}', a, at) === 'DOG / A, C / No / 42 / mail',
    'an option by its label, several comma-joined in option order, yes/no in words, a number as given, a hidden field\'s value')
  ok(resolveRecall(d, '{{nm}}', a, at, { yes: 'Ja', no: 'Nein', other: 'Andere' }) === '<b>Ada</b>' &&
    resolveRecall(d, '{{yn}}', a, at, { yes: 'Ja', no: 'Nein', other: 'Andere' }) === 'Nein', 'yes and no come in the reader\'s words')
  ok(resolveRecall(d, '[{{self}}]', a, at) === `[${RECALL_BLANK}]`, 'the item itself reads as a blank')
  ok(resolveRecall(d, '[{{later}}]', a, at) === `[${RECALL_BLANK}]` && resolveRecall(d, '[{{later}}]', a, null) === `[${RECALL_BLANK}]`,
    'a later question reads as a blank, and so does a question not shown, even after every question (its answer is not in cleanAnswers)')
  ok(resolveRecall(d, '[{{gone}}] [{{n1}}]', a, null) === `[${RECALL_BLANK}] [${RECALL_BLANK}]`, 'a missing question and a text block read as blanks')
  ok(resolveRecall(d, 'Thanks {{nm}}', a, null) === 'Thanks <b>Ada</b>', 'the confirmation (after every question) recalls any shown answer')
  ok(resolveRecall(d, '{{age}}', {}, at) === RECALL_BLANK, 'an unanswered question reads as a blank')
  ok(resolveRecall(d, '{{ nm }} {nm} {{nm', a, at) === '{{ nm }} {nm} {{nm', 'anything that is not exactly a token is left as written')
  const other = cleanAnswers(d, { pet: '~other', 'pet~other': 'Ferret' })
  ok(answerWords(d.pages[0].items[1], other) === 'Ferret', '"Other" recalls the text typed beside it')
  const long = resolveRecall(d, '{{nm}}', { nm: 'x'.repeat(5000) }, at)
  ok(long.length === 201 && long.endsWith('…'), 'a long answer is cut short')
  ok(recallReadable('Hi {{nm}} {{zz}}', (id) => (id === 'nm' ? 'Q1: Name' : null)) === 'Hi [Q1: Name] {{zz}}', 'the owner reads a token as the question it names')
}

H('recall and hidden fields: lint')
{
  const tags = (d: FormDoc) => lint(d).map((l) => `${l.item ?? '-'}:${l.code}`).join(' ')
  ok(tags(one([
    { id: 'a', type: 'text', label: 'A {{b}}' },
    { id: 'b', type: 'text', label: 'B', help: 'about {{b}}' },
    { id: 'c', type: 'note', label: '{{missing}} {{a}}' },
    { id: 'd', type: 'text', label: '{{c}}' },
    { id: 'h1', type: 'hidden', label: '', param: 'src' },
    { id: 'h2', type: 'hidden', label: '', param: 'src' },
    { id: 'h3', type: 'hidden', label: '' },
    { id: 'h4', type: 'hidden', label: '', param: 'no spaces' },
  ], { settings: { confirm: 'Bye {{nobody}} {{d}}' } })) === 'a:recallLater b:recallLater c:recallMissing d:recallMissing h2:paramTaken h3:noParam h4:noParam -:recallMissing',
  'a token naming a later question or itself, a missing question or a text block, a hidden field without a usable or unique name; a hidden field\'s empty label is not a fault')
  // a link names a question by its id, so a hidden field called like one would fill that question instead
  ok(tags(one([
    { id: 'age', type: 'number', label: 'Age' },
    { id: 'h', type: 'hidden', label: '', param: 'age' },
    { id: 'self', type: 'hidden', label: '', param: 'self' },
  ])) === 'h:paramTaken', 'a hidden field named like another question\'s id is a clash; named like its own id is not')
}

H('hidden fields: answers and validation')
{
  const d = one([{ id: 'h', type: 'hidden', label: '', param: 'src', required: true }, { id: 't', type: 'text', label: 'T' }])
  ok(J(cleanAnswers(d, { h: 'x', t: 'y' })) === '{"h":"x","t":"y"}', 'a hidden field\'s value is kept like a short answer')
  ok(J(cleanAnswers(d, { h: 7 })) === '{}' && J(cleanAnswers(d, { h: '  ' })) === '{}', 'a non-text or blank value is no answer')
  ok(codes(d, {}) === '' && codes(d, { h: 'x'.repeat(MAX_TEXT_ANSWER + 1) }) === '', 'a hidden field is never a problem: nobody could fix it')
}

H('prefill: the URL fragment, bounded and validated')
{
  ok(J(readFragment('#a=1&b=two%20words&c=x+y&d=%E0%A4&=nokey&e')) === '[["a","1"],["b","two words"],["c","x y"],["e",""]]',
    'pairs are decoded; a malformed escape and an empty key are skipped; nothing throws')
  ok(readFragment('a=1').length === 1 && readFragment('').length === 0 && readFragment(undefined).length === 0, 'with or without its #')
  ok(readFragment('#' + Array.from({ length: PREFILL_MAX_PAIRS + 20 }, (_, i) => `k${i}=v`).join('&')).length === PREFILL_MAX_PAIRS, 'at most PREFILL_MAX_PAIRS pairs')
  ok(readFragment(`#a=${'x'.repeat(PREFILL_MAX_VALUE + 1)}&b=1`).map((p) => p[0]).join() === 'b', 'an oversize value is ignored')
  ok(readFragment(`#a=1&b=${'x'.repeat(PREFILL_MAX_CHARS)}`).length === 0, 'an oversize fragment is not read at all')

  const d = one([
    { id: 'nm', type: 'text', label: 'Name', maxLength: 5 },
    { id: 'pet', type: 'choice', label: 'Pet', options: [{ id: 'c', label: 'Cat' }, { id: 'd', label: 'Dog' }] },
    { id: 'likes', type: 'multi', label: 'Likes', options: [{ id: 'a', label: 'Apples' }, { id: 'b', label: 'Bread' }] },
    { id: 'yn', type: 'yesno', label: 'Ok' },
    { id: 'age', type: 'number', label: 'Age' },
    { id: 'ok', type: 'consent', label: 'Agree' },
    { id: 'rk', type: 'ranking', label: 'Order', options: opts('x', 'y') },
    { id: 'src', type: 'hidden', label: '', param: 'from' },
  ])
  const p = (h: string) => J(prefillAnswers(d, readFragment(h)))
  ok(p('#nm=Ada&pet=Dog&likes=Bread&likes=a&yn=YES&age=42&from=mail') === '{"nm":"Ada","pet":"d","likes":["b","a"],"yn":"yes","age":42,"src":"mail"}',
    'text, a choice by its exact label, a multi by repeated keys (label or id), yes/no, a number, and a hidden field by its param')
  ok(p('#pet=d&src=byid') === '{"pet":"d","src":"byid"}', 'a choice by its option id, a hidden field by its item id')
  ok(p('#pet=Ferret&age=lots&yn=maybe&nm=TooLongName&ok=yes&rk=x&__proto__=1&constructor=1&unknown=1') === '{}',
    'an unknown option, a non-number, a bad yes/no, text over maxLength, a consent, a ranking, prototype keys and unknown keys fill nothing')
  ok(p('#nm=<img src=x onerror=alert(1)>') === '{}' && p('#from=<b>x</b>') === '{"src":"<b>x</b>"}', 'a value is data: kept as the text it is, never parsed')
  ok(p('#pet=Cat&pet=Dog') === '{"pet":"c"}', 'a single answer takes the first usable pair')
  ok(prefillFragment(d, { nm: 'A&B', likes: ['a', 'b'], src: 'x y', ok: 'yes', nope: '1' }) === '#nm=A%26B&likes=a&likes=b&from=x%20y',
    'the builder\'s link ending: encoded, a multi repeated, a hidden field by its param, a consent never')
  ok(J(prefillAnswers(d, readFragment(prefillFragment(d, { pet: 'c', likes: ['b'], src: 'q' })))) === '{"pet":"c","likes":["b"],"src":"q"}', 'and it reads back as it was written')
  const dt = one([{ id: 'dd', type: 'date', label: 'Day' }, { id: 'tt', type: 'time', label: 'At' }])
  ok(J(prefillAnswers(dt, readFragment('#dd=notadate&tt=25:99'))) === '{}' && J(prefillAnswers(dt, readFragment('#dd=2026-02-30&tt=9:00'))) === '{}'
    && J(prefillAnswers(dt, readFragment('#dd=2026-12-21&tt=09:30'))) === '{"dd":"2026-12-21","tt":"09:30"}',
  'a date or a time is filled in only when its box can show it: a malformed one would be an error on a field that looks empty')
  ok(freeParam(d) === 'field1' && freeParam(one([{ id: 'h', type: 'hidden', label: '', param: 'field1' }])) === 'field2', 'a new hidden field gets a name nobody uses')
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
