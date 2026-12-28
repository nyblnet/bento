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

import { FORMAT, MAX_TEXT_ANSWER, OTHER_ID, parseDoc, type Answers, type FormDoc, type Item, type Page } from '../form/src/model.ts'
import * as attach from '../form/src/attach.ts'
import { visibleIds, cleanAnswers, validate, score, lint, ratingMax, otherText, isTime, isEmail, isWebUrl, isPhone, pathOf, endingFor, varsOf, storedVars, fillVars } from '../form/src/logic.ts'
import { compilePattern, safeShape, patternCap, isClosed, afterClosing, PATTERN_PRESETS } from '../form/src/rules.ts'
import { resolveRecall, answerWords, readFragment, prefillAnswers, prefillFragment, freeParam, recallReadable, RECALL_BLANK, PREFILL_MAX_PAIRS, PREFILL_MAX_VALUE, PREFILL_MAX_CHARS } from '../form/src/recall.ts'
import {
  bestLanguage, chromeLocaleFor, localize, entries, progress, setEntry, addLanguage, removeLanguage,
  translationJSON, applyTranslationJSON, languageName, isMultilingual, isRtlLanguage,
} from '../form/src/lang.ts'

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

H('validation rules: how many boxes are ticked')
{
  const M = (over: Record<string, unknown>) => one([{ id: 'm', type: 'multi', label: 'M', options: opts('a', 'b', 'c', 'd'), ...over }])
  const two = M({ minPick: 2 })
  ok(codes(two, { m: ['a'] }) === 'm:tooFew', 'minPick 2: one ticked is tooFew')
  ok(codes(two, { m: ['a', 'b'] }) === '' && codes(two, { m: ['a', 'b', 'c'] }) === '', 'minPick 2: two or three ticked pass (control)')
  ok(codes(two, {}) === '', 'a rule does not make an optional question required: nothing ticked passes')
  ok(codes(M({ minPick: 2, required: true }), {}) === 'm:required', 'required and empty is still `required`, not tooFew')
  ok(codes(two, { m: ['a', 'a'] }) === 'm:tooFew', 'the same option twice counts once')
  const most = M({ maxPick: 2 })
  ok(codes(most, { m: ['a', 'b', 'c'] }) === 'm:tooMany' && codes(most, { m: ['a', 'b'] }) === '', 'maxPick 2: three is tooMany, two passes')
  const exact = M({ minPick: 2, maxPick: 2 })
  ok(codes(exact, { m: ['a'] }) === 'm:tooFew' && codes(exact, { m: ['a', 'b', 'c'] }) === 'm:tooMany' && codes(exact, { m: ['c', 'd'] }) === '',
    'minPick = maxPick asks for exactly that many')
  ok(codes(M({ minPick: 9 }), { m: ['a', 'b', 'c', 'd'] }) === '' && codes(M({ minPick: 9 }), { m: ['a', 'b', 'c'] }) === 'm:tooFew',
    'a minimum above what is offered asks for all of them, never the impossible')
  const oth = one([{ id: 'm', type: 'multi', label: 'M', other: true, options: opts('a', 'b'), minPick: 3 }])
  ok(codes(oth, { m: ['a', 'b', OTHER_ID], 'm~other': 'x' }) === '' && codes(oth, { m: ['a', 'b'] }) === 'm:tooFew', '"Other" counts as a pick, and as one of the options offered')
  ok(codes(M({ minPick: 3, maxPick: 2 }), { m: ['a'] }) === '', 'a minimum above the maximum is no rule at all (parseDoc drops both)')
  ok(codes(M({ minPick: 'two' }), { m: ['a'] }) === '' && codes(M({ minPick: 1.5 }), { m: [] }) === '', 'a non-integer limit is ignored')
}

H('validation rules: text length and pattern')
{
  const T = (over: Record<string, unknown>, type = 'text') => one([{ id: 't', type, label: 'T', ...over } as Item])
  const short = T({ minLength: 3 })
  ok(codes(short, { t: 'ab' }) === 't:tooShort' && codes(short, { t: 'abc' }) === '', 'minLength 3: two characters are tooShort, three pass')
  ok(codes(short, { t: '  ab  ' }) === 't:tooShort', 'spaces around an answer do not count towards its length')
  ok(codes(short, { t: '😀😀😀' }) === '' && codes(short, { t: '😀😀' }) === 't:tooShort', 'length is counted in characters as a person reads them (code points), not UTF-16 units')
  ok(codes(T({ minLength: 3 }, 'paragraph'), { t: 'ab' }) === 't:tooShort', 'a paragraph takes minLength too')
  ok(codes(T({ minLength: 3, maxLength: 4 }), { t: 'abcde' }) === 't:tooLong', 'too long is still tooLong')
  const digits = T({ pattern: PATTERN_PRESETS.digits })
  ok(codes(digits, { t: '12345' }) === '' && codes(digits, { t: '12a45' }) === 't:noMatch', 'the Digits preset: digits pass, a letter is noMatch')
  ok(codes(digits, { t: ' 123 ' }) === '', 'the pattern reads the trimmed answer')
  ok(codes(digits, { t: '123\nabc' }) === 't:noMatch' && codes(T({ pattern: 'a' }), { t: 'xax' }) === 't:noMatch', 'the pattern must match the WHOLE answer, not a part of it')
  const letters = T({ pattern: PATTERN_PRESETS.letters })
  ok(codes(letters, { t: 'Ünïcødé日本' }) === '' && codes(letters, { t: 'abc1' }) === 't:noMatch', 'the Letters preset is Unicode-aware (\\p{L} with the u flag)')
  ok(codes(T({ pattern: PATTERN_PRESETS.alnum }), { t: 'Zürich2026' }) === '' && codes(T({ pattern: PATTERN_PRESETS.alnum }), { t: 'a-b' }) === 't:noMatch', 'the Letters and digits preset')
  ok(codes(T({ pattern: '[A-Z]{2}[0-9]{4}', patternHint: 'Like AB1234' }), { t: 'AB1234' }) === '' && codes(T({ pattern: '[A-Z]{2}[0-9]{4}' }), { t: 'AB123' }) === 't:noMatch', 'a custom pattern')
  ok(codes(T({ pattern: 'a)|(b' }), { t: 'abcdef' }) === '', 'a pattern that would escape its anchoring wrapper is not used')
  ok(codes(T({ pattern: '([a-' }), { t: 'anything' }) === '' && compilePattern('([a-') === null, 'an invalid pattern is ignored at fill time')
  ok(codes(T({ pattern: 1234 }), { t: 'x' }) === '', 'a pattern that is not text is ignored')
  ok(codes(T({ pattern: '\\d+' }), { t: '' }) === '', 'an empty answer to an optional question is never matched')
  const evil = T({ pattern: '(a+)+b' })
  const t0 = Date.now()
  ok(codes(evil, { t: 'a'.repeat(5000) }) === '' && Date.now() - t0 < 200, `a catastrophic-backtracking pattern ((a+)+b) is refused, not run: 5000 characters answered in ${Date.now() - t0} ms`)
  for (const p of ['(a|aa)*c', '(?:x(a|b))+', '(a*)*', '(\\d+){2,}', '(a)\\1', '(?<n>a)\\k<n>']) ok(compilePattern(p) === null, `unsafe shape refused: ${p}`)
  for (const p of ['[A-Z]{2}[0-9]{4}', '(\\+\\d{1,3} )?\\d+', '(abc)+', '(\\d{3}-){2}\\d{4}', '[(|)]+', '\\p{Lu}\\p{Ll}*', '[^\\]]+']) ok(compilePattern(p) !== null, `safe shape kept: ${p}`)
  ok(!safeShape('(a') && !safeShape('a)') && !safeShape('[a') && !safeShape('a\\'), 'unbalanced parentheses, an open class or a trailing backslash are refused')
  // the length cap: a pattern is never run on more than MAX_TEXT_ANSWER characters
  const huge = 'a'.repeat(MAX_TEXT_ANSWER + 1)
  ok(codes(T({ pattern: '[0-9]+' }), { t: huge }) === 't:tooLong', 'past the length cap the answer is tooLong and the pattern is not run')
  const t1 = Date.now()
  ok(codes(T({ pattern: '[a-z]+' }), { t: 'a'.repeat(MAX_TEXT_ANSWER) }) === '' && Date.now() - t1 < 200, `a safe pattern on an answer at the cap stays fast (${Date.now() - t1} ms)`)
  ok(compilePattern('x'.repeat(201)) === null, 'a pattern longer than 200 characters is not used')
  // polynomial backtracking: a run of unbounded repeats is only run on as long an answer as its shape can read in good time
  for (const [p, mk] of [
    ['\\d*\\d*\\d*\\d*\\d*\\d*x', (n: number) => '1'.repeat(n)],
    ['.*.*.*.*.*.*.*', (n: number) => 'a'.repeat(n) + '\nb'],
    ['\\w+\\w+\\w+y', (n: number) => 'a'.repeat(n)],
  ] as Array<[string, (n: number) => string]>) {
    const cap = patternCap(p)
    ok(cap >= 32 && cap < 1000, `${p}: its shape caps the answers it reads (${cap} characters)`)
    const t2 = Date.now()
    const atCap = codes(T({ pattern: p }), { t: mk(cap - 2) })
    const tAt = Date.now() - t2
    ok(atCap === 't:noMatch' && tAt < 1500, `${p}: an answer at its cap is still checked (noMatch) in ${tAt} ms`)
    const t3 = Date.now()
    const past = codes(T({ pattern: p }), { t: mk(MAX_TEXT_ANSWER - 10) })
    ok(past === '' && Date.now() - t3 < 200, `${p}: an answer past its cap is not run (${Date.now() - t3} ms; without the cap this hangs the page)`)
  }
  for (const p of ['(?:a{1,40}){1,40}', '(a?){26}a{26}', '(a|b){3}', 'a{1,1000}a{1,1000}a{1,1000}', '\\d*\\d*\\d*\\d*\\d*\\d*\\d*\\d*x']) ok(compilePattern(p) === null, `a shape that backtracks too much even on short answers is refused: ${p}`)
  ok(patternCap('[0-9]+') === MAX_TEXT_ANSWER && patternCap('[^@\\s]+@[^@\\s]+\\.[^@\\s]+') > 254, 'one repeat reads up to the length cap; an e-mail-like shape reads any real address')
  // the presets work in any alphabet
  ok(codes(T({ pattern: PATTERN_PRESETS.letters }), { t: 'हिन्दी' }) === '' && codes(T({ pattern: PATTERN_PRESETS.letters }), { t: 'كَتَبَ' }) === '',
    'Letters only accepts letters with their marks (Devanagari vowel signs, Arabic harakat)')
  ok(codes(T({ pattern: PATTERN_PRESETS.digits }), { t: '٢٠٢٦' }) === '' && codes(T({ pattern: PATTERN_PRESETS.digits }), { t: '½' }) === 't:noMatch',
    'Digits only accepts any script\'s digits, not other numerals')
  ok(codes(T({ pattern: PATTERN_PRESETS.alnum }), { t: 'नमस्ते२०' }) === '', 'Letters and digits works in any alphabet')
}

H('validation rules: whole numbers and dates')
{
  const N = one([{ id: 'n', type: 'number', label: 'N', integer: true }])
  ok(codes(N, { n: 2.5 }) === 'n:notInteger' && codes(N, { n: 3 }) === '' && codes(N, { n: '4' }) === '', 'integer: 2.5 is notInteger, 3 and "4" pass')
  ok(codes(one([{ id: 'n', type: 'number', label: 'N' }]), { n: 2.5 }) === '', 'without integer a fraction passes (control)')
  ok(codes(one([{ id: 'n', type: 'number', label: 'N', integer: true, min: 1 }]), { n: 0.5 }) === 'n:notInteger', 'notInteger is said before the range')
  const D = one([{ id: 'd', type: 'date', label: 'D', minDate: '2026-01-10', maxDate: '2026-01-20' }])
  ok(codes(D, { d: '2026-01-09' }) === 'd:tooEarly' && codes(D, { d: '2026-01-21' }) === 'd:tooLate', 'before minDate is tooEarly, after maxDate tooLate')
  ok(codes(D, { d: '2026-01-10' }) === '' && codes(D, { d: '2026-01-20' }) === '' && codes(D, { d: '2026-01-15' }) === '', 'both ends are inclusive')
  ok(codes(D, { d: '2026-02-30' }) === 'd:badDate', 'a date that does not exist is still badDate')
  ok(codes(one([{ id: 'd', type: 'date', label: 'D', minDate: '2026-02-30' }]), { d: '2000-01-01' }) === '', 'an unreal bound is ignored')
  ok(codes(one([{ id: 'd', type: 'date', label: 'D', minDate: '2026-03-01', maxDate: '2026-01-01' }]), { d: '2026-02-01' }) === '', 'a minimum after the maximum is no rule at all')
}

H('validation rules: a hidden question\'s rules do not apply')
{
  const d = one([
    { id: 'go', type: 'yesno', label: 'Go' },
    { id: 'm', type: 'multi', label: 'M', options: opts('a', 'b'), minPick: 2, showIf: { all: [{ q: 'go', op: 'is', v: 'yes' }] } },
  ])
  ok(codes(d, { go: 'no', m: ['a'] }) === '' && codes(d, { go: 'yes', m: ['a'] }) === 'm:tooFew', 'a rule on a hidden question is not checked; shown, it is')
}

H('validation rules: lint')
{
  const tags = (d: FormDoc) => lint(d).map((l) => `${l.item ?? '-'}:${l.code}`).join(' ')
  ok(tags(one([
    { id: 'a', type: 'text', label: 'x', pattern: '([a-' },
    { id: 'b', type: 'paragraph', label: 'x', pattern: '(a+)+$' },
    { id: 'c', type: 'text', label: 'x', pattern: '[0-9]+' },
    { id: 'e', type: 'number', label: 'x', pattern: '([a-' },
  ])) === 'a:badPattern b:badPattern', 'an invalid or unsafe pattern on a text or paragraph is linted badPattern; a good one, or one on another type, is not')
}

H('closing: the switch, the time, and the respondent\'s clock')
{
  const at = Date.parse('2026-12-24T12:00:00Z')
  ok(!isClosed(one([]), at) && isClosed(one([], { settings: { closed: true } }), at), 'closed: true closes; no settings is open')
  const timed = one([], { settings: { closesAt: '2026-12-24T12:00:00.000Z' } })
  ok(!isClosed(timed, at - 1) && isClosed(timed, at) && isClosed(timed, at + 1), 'closesAt closes at that instant and after it')
  ok(!isClosed(one([], { settings: { closesAt: 'soon' } }), at) && !isClosed(one([], { settings: { closed: 'yes' } }), at), 'an unreadable time or a non-boolean switch does not close')
  ok(afterClosing(timed, at + 60_000) && !afterClosing(timed, at - 60_000) && !afterClosing(one([]), at), 'a response timed after closesAt is marked; before, or with no closing time, it is not')}

H('branching: the path follows jumps and next, forward only')
{
  const YN = { id: 'own', type: 'yesno', label: 'Own a pet?' } as Item
  const pages = (): Page[] => [
    { id: 'p1', items: [YN], jumps: [{ if: { all: [{ q: 'own', op: 'is', v: 'no' }] }, to: 'p3' }] },
    { id: 'p2', items: [{ id: 'petName', type: 'text', label: 'Name', required: true }] },
    { id: 'p3', items: [{ id: 'email', type: 'email', label: 'Email' }] },
  ]
  const d = form(pages())
  ok(J(pathOf(d, {})) === '["p1","p2","p3"]', 'no jump holds: every page in order')
  ok(J(pathOf(d, { own: 'yes' })) === '["p1","p2","p3"]', 'a jump whose condition fails falls through to the next page')
  ok(J(pathOf(d, { own: 'no' })) === '["p1","p3"]', 'answering No jumps past page 2')
  ok(!visibleIds(d, { own: 'no' }).has('p2') && !visibleIds(d, { own: 'no' }).has('petName'), 'a page off the path and its questions are hidden')
  ok(J(cleanAnswers(d, { own: 'no', petName: 'Rex', email: 'a@b.co' })) === '{"own":"no","email":"a@b.co"}', 'an answer on a skipped page is dropped')
  ok(codes(d, { own: 'no' }) === '', 'a required question on a skipped page does not block submit')
  ok(codes(d, { own: 'yes' }) === 'petName:required', '…but blocks when its page is on the path')

  const sub = form(pages().map((p) => (p.id === 'p1' ? { ...p, jumps: [{ if: { all: [{ q: 'own', op: 'is', v: 'no' }] }, to: 'submit' }] } : p)))
  ok(J(pathOf(sub, { own: 'no' })) === '["p1"]', "a jump to 'submit' ends the path")
  const nx = form(pages().map((p) => (p.id === 'p1' ? { ...p, jumps: undefined, next: 'p3' } : p)))
  ok(J(pathOf(nx, {})) === '["p1","p3"]', 'next sends every respondent to its page')
  const nxs = form(pages().map((p) => (p.id === 'p2' ? { ...p, next: 'submit' } : p)))
  ok(J(pathOf(nxs, { own: 'yes' })) === '["p1","p2"]', "next: 'submit' ends after its page")
  const both = form(pages().map((p) => (p.id === 'p1' ? { ...p, next: 'p2' } : p)))
  ok(J(pathOf(both, { own: 'no' })) === '["p1","p3"]' && J(pathOf(both, { own: 'yes' })) === '["p1","p2","p3"]', 'a matching jump wins over next')

  const first = form([
    { id: 'p1', items: [YN], jumps: [
      { if: { all: [{ q: 'own', op: 'answered' }] }, to: 'p4' },
      { if: { all: [{ q: 'own', op: 'is', v: 'no' }] }, to: 'p3' },
    ] },
    { id: 'p2', items: [{ id: 'a', type: 'text', label: 'a' }] },
    { id: 'p3', items: [{ id: 'b', type: 'text', label: 'b' }] },
    { id: 'p4', items: [{ id: 'c', type: 'text', label: 'c' }] },
  ])
  ok(J(pathOf(first, { own: 'no' })) === '["p1","p4"]', 'the first jump that holds wins')

  const bad = (to: string) => form([
    { id: 'p1', items: [{ id: 'x', type: 'text', label: 'x' }] },
    { id: 'p2', items: [YN], jumps: [{ if: {}, to }, { if: { all: [{ q: 'own', op: 'is', v: 'no' }] }, to: 'p4' }], next: to },
    { id: 'p3', items: [{ id: 'y', type: 'text', label: 'y' }] },
    { id: 'p4', items: [{ id: 'z', type: 'text', label: 'z' }] },
  ])
  for (const [to, why] of [['p2', 'itself'], ['p1', 'an earlier page'], ['gone', 'a missing page']]) {
    ok(J(pathOf(bad(to), { own: 'no' })) === '["p1","p2","p4"]' && J(pathOf(bad(to), { own: 'yes' })) === '["p1","p2","p3","p4"]',
      `a jump and a next to ${why} are ignored and fall through: no loop`)
  }

  const gated = form([
    { id: 'p1', items: [YN], jumps: [{ if: { all: [{ q: 'own', op: 'is', v: 'no' }] }, to: 'p2' }] },
    { id: 'p2', items: [{ id: 'a', type: 'text', label: 'a' }], showIf: { all: [{ q: 'own', op: 'is', v: 'yes' }] } },
    { id: 'p3', items: [{ id: 'b', type: 'text', label: 'b' }] },
  ])
  ok(J(pathOf(gated, { own: 'no' })) === '["p1","p3"]', 'a destination whose own condition fails passes on to the next shown page')

  const later = form([
    { id: 'p1', items: [{ id: 'x', type: 'text', label: 'x' }], jumps: [{ if: { all: [{ q: 'late', op: 'empty' }] }, to: 'p3' }] },
    { id: 'p2', items: [{ id: 'late', type: 'text', label: 'late' }] },
    { id: 'p3', items: [] },
  ])
  ok(J(pathOf(later, { late: 'filled' })) === '["p1","p3"]', 'a jump condition on a later question reads it as unanswered')

  const junk = form([
    { id: 'p1', items: [YN], jumps: [null, 'p3', { to: 'p3' }, { if: 'yes', to: 'p3' }, { if: {}, to: 7 }] as never, next: 42 as never },
    { id: 'p2', items: [] },
  ])
  ok(J(pathOf(junk, { own: 'no' })) === '["p1","p2"]', 'malformed jumps and next are ignored, never thrown on')
  const quiz = form(pages().map((p) => (p.id === 'p2' ? { ...p, items: [{ id: 'petName', type: 'text', label: 'Name', correct: ['rex'] }] } : p)), { quiz: { on: true } })
  ok(score(quiz, { own: 'no', petName: 'rex' })!.max === 0, 'a question on a skipped page is not scored')
}

H('branching: endings')
{
  const d = form([{ id: 'p1', items: [{ id: 'own', type: 'yesno', label: 'Own?' }] }, { id: 'p2', items: [{ id: 'n', type: 'number', label: 'n' }] }], {
    endings: [
      { id: 'e1', title: 'No pets', text: 'Thanks anyway', showIf: { all: [{ q: 'own', op: 'is', v: 'no' }] } },
      { id: 'e2', text: 'Many', showIf: { all: [{ q: 'n', op: 'gt', v: 3 }] } },
      { id: 'e3', text: 'Default' },
    ],
  })
  ok(endingFor(d, { own: 'no' })?.id === 'e1', 'the first ending whose condition holds')
  ok(endingFor(d, { own: 'yes', n: 5 })?.id === 'e2', 'a later ending when an earlier one does not hold')
  ok(endingFor(d, { own: 'yes', n: 1 })?.id === 'e3', 'an ending with no condition always matches')
  const none = form(d.pages, { endings: [{ id: 'e1', text: 'x', showIf: { all: [{ q: 'own', op: 'is', v: 'no' }] } }] })
  ok(endingFor(none, { own: 'yes' }) === undefined && endingFor(form(d.pages), {}) === undefined, 'no ending matches: undefined (the confirmation message)')
  const skipped = form([
    { id: 'p1', items: [{ id: 'own', type: 'yesno', label: 'Own?' }], jumps: [{ if: { all: [{ q: 'own', op: 'is', v: 'no' }] }, to: 'submit' }] },
    { id: 'p2', items: [{ id: 'n', type: 'number', label: 'n' }] },
  ], { endings: [{ id: 'big', text: 'x', showIf: { all: [{ q: 'n', op: 'gt', v: 3 }] } }, { id: 'rest', text: 'y' }] })
  ok(endingFor(skipped, { own: 'no', n: 9 })?.id === 'rest', 'an ending reads only answers on the path')
  ok(endingFor(form(d.pages, { endings: 'nope' }), {}) === undefined && endingFor(form(d.pages, { endings: [null, { id: 'k' }, { id: 'ok', text: '' }] }), {})?.id === 'ok',
    'malformed endings are skipped')
}

H('branching: lint')
{
  const tags = (d: FormDoc) => lint(d).map((l) => `${l.item ?? '-'}:${l.code}`).join(' ')
  const q = (id: string): Item => ({ id, type: 'text', label: id })
  ok(tags(form([
    { id: 'p1', items: [q('a')], jumps: [{ if: { all: [{ q: 'a', op: 'answered' }] }, to: 'p3' }] },
    { id: 'p2', items: [q('b')] },
    { id: 'p3', items: [q('c')] },
  ])) === '', 'a valid jump raises nothing')
  ok(tags(form([
    { id: 'p1', items: [q('a')], next: 'gone' },
    { id: 'p2', items: [q('b')], jumps: [{ if: { all: [{ q: 'a', op: 'answered' }] }, to: 'p1' }] },
  ])) === 'p1:flowMissing p2:flowBack', 'next to a missing page; a jump to an earlier page')
  ok(tags(form([
    { id: 'p1', items: [q('a')], jumps: [{ if: { all: [{ q: 'b', op: 'answered' }] }, to: 'p2' }, { if: { all: [{ q: 'zz', op: 'answered' }] }, to: 'p2' }] },
    { id: 'p2', items: [q('b')] },
  ])) === 'p1:flowCondLater p1:flowCondMissing', 'a jump condition on a question after the page, and on a missing one')
  ok(tags(form([
    { id: 'p1', items: [q('a')], next: 'p3' },
    { id: 'p2', items: [q('b')] },
    { id: 'p3', items: [q('c')] },
  ])) === 'p2:pageUnreachable', 'a page every path skips is unreachable')
  ok(tags(form([
    { id: 'p1', items: [q('a')], next: 'p3' },
    { id: 'p2', items: [q('b')] },
    { id: 'p3', items: [q('c')], showIf: { all: [{ q: 'a', op: 'answered' }] } },
    { id: 'p4', items: [q('d')] },
  ])) === 'p2:pageUnreachable', 'a destination with a condition may pass on to the page after it (reachable)')
  ok(tags(form([{ id: 'p1', items: [q('a')] }], {
    endings: [{ id: 'e1', text: 'x', showIf: { all: [{ q: 'gone', op: 'answered' }] } }, { id: 'e2', text: 'y', showIf: { all: [{ q: 'a', op: 'answered' }] } }],
  })) === 'e1:endingCondMissing', 'an ending condition on a missing question')
}

H('calculations: sums')
{
  const d = one([
    { id: 'pick', type: 'choice', label: 'Pick', options: [{ id: 'a', label: 'A', add: { s: 3, t: 1 } }, { id: 'b', label: 'B', add: { s: -1 } }] },
    { id: 'many', type: 'multi', label: 'Many', options: [{ id: 'x', label: 'X', add: { s: 2 } }, { id: 'y', label: 'Y', add: { s: 5 } }, { id: 'z', label: 'Z' }] },
    { id: 'drop', type: 'dropdown', label: 'Drop', options: [{ id: 'd1', label: 'D1', add: { t: 10 } }, { id: 'd2', label: 'D2' }] },
    { id: 'yn', type: 'yesno', label: 'YN', addYes: { s: 100 }, addNo: { t: -4 } },
    { id: 'qty', type: 'number', label: 'Qty', addAnswer: { t: 2.5 } },
    { id: 'sc', type: 'scale', label: 'Scale', min: 1, max: 5, addAnswer: { s: 1 } },
    { id: 'rt', type: 'rating', label: 'Rating', addAnswer: { s: -0.1 } },
  ], { vars: [{ id: 's', name: 'Score' }, { id: 't', name: 'Total', start: 7 }] })
  ok(J(varsOf(d, {})) === J({ s: 0, t: 7 }), 'no answers: each variable is its start (default 0)')
  ok(J(varsOf(d, { pick: 'a' })) === J({ s: 3, t: 8 }), 'a chosen option adds to every variable it names')
  ok(varsOf(d, { many: ['x', 'y', 'z'] }).s === 7, 'a multi adds once per ticked option')
  ok(varsOf(d, { drop: 'd1' }).t === 17, 'a dropdown option adds')
  ok(J(varsOf(d, { yn: 'yes' })) === J({ s: 100, t: 7 }) && J(varsOf(d, { yn: 'no' })) === J({ s: 0, t: 3 }), 'yes/no adds addYes or addNo')
  ok(varsOf(d, { qty: 4 }).t === 17 && varsOf(d, { qty: '4' }).t === 17, 'a number adds the answer times its factor')
  ok(varsOf(d, { sc: 4 }).s === 4 && varsOf(d, { sc: 9 }).s === 0, 'a scale adds its step; an off-scale step adds nothing')
  ok(varsOf(d, { rt: 3 }).s === -0.3, 'float noise is rounded away (3 x -0.1 = -0.3)')
  ok(varsOf(d, { pick: 'nope', many: 'x', yn: 'maybe' }).s === 0, 'an answer that is not an answer adds nothing')
  const odd = one([{ id: 'c', type: 'choice', label: 'C', options: [{ id: 'a', label: 'A', add: { s: 'NaN', ['__proto__']: 5, u: 1e12, v: Infinity } as never }] }],
    { vars: [{ id: 's', name: 'S' }, { id: 'u', name: 'U' }, { id: 'v', name: 'V' }, null, { id: 's', name: 'again' }] })
  ok(J(varsOf(odd, { c: 'a' })) === J({ s: 0, u: 0, v: 0 }), 'a non-number, an out-of-bounds or infinite add is ignored; a repeated or broken variable is skipped')
}

H('calculations: hidden and off-path answers add nothing')
{
  const d = form([
    { id: 'p1', items: [
      { id: 'go', type: 'yesno', label: 'Go?', addYes: { s: 1 } },
      { id: 'hid', type: 'number', label: 'Hidden', addAnswer: { s: 10 }, showIf: { all: [{ q: 'go', op: 'is', v: 'yes' }] } },
    ], jumps: [{ if: { all: [{ q: 'go', op: 'is', v: 'no' }] }, to: 'p3' }] },
    { id: 'p2', items: [{ id: 'mid', type: 'choice', label: 'Mid', options: [{ id: 'm', label: 'M', add: { s: 50 } }] }] },
    { id: 'p3', items: [{ id: 'end', type: 'number', label: 'End', addAnswer: { s: 1 } }] },
  ], { vars: [{ id: 's', name: 'S' }] })
  ok(varsOf(d, { go: 'yes', hid: 2, mid: 'm', end: 3 }).s === 74, 'every shown answer on the path adds (1 + 20 + 50 + 3)')
  ok(varsOf(d, { go: 'no', hid: 2, mid: 'm', end: 3 }).s === 3, 'a hidden question and a page off the path add nothing')
  ok(storedVars(d, { go: 'no', mid: 'm', end: 3 }).s === 53, 'storedVars sums what a stored response holds without re-running the logic')
}

H('calculations: conditions on variables')
{
  const vars = [{ id: 's', name: 'Score' }]
  const d = form([
    { id: 'p1', items: [
      { id: 'a', type: 'choice', label: 'A', options: [{ id: 'hi', label: 'Hi', add: { s: 8 } }, { id: 'lo', label: 'Lo', add: { s: 2 } }] },
      { id: 'big', type: 'note', label: '', showIf: { all: [{ q: 'var:s', op: 'gt', v: 7 }] } },
      { id: 'two', type: 'note', label: '', showIf: { all: [{ q: 'var:s', op: 'is', v: 2 }] } },
      { id: 'small', type: 'note', label: '', showIf: { all: [{ q: 'var:s', op: 'lt', v: 5 }] } },
      { id: 'bad', type: 'note', label: '', showIf: { all: [{ q: 'var:s', op: 'isNot', v: 99 }] } },
      { id: 'gone', type: 'note', label: '', showIf: { all: [{ q: 'var:zz', op: 'lt', v: 100 }] } },
      { id: 'b', type: 'number', label: 'B', addAnswer: { s: 1 } },
    ], jumps: [{ if: { all: [{ q: 'var:s', op: 'gt', v: 20 }] }, to: 'p3' }] },
    { id: 'p2', items: [{ id: 'c', type: 'text', label: 'C' }] },
    { id: 'p3', items: [{ id: 'd', type: 'text', label: 'D' }] },
  ], {
    vars,
    endings: [
      { id: 'top', title: 'Top', text: 'Score {{var:s}}', showIf: { all: [{ q: 'var:s', op: 'gt', v: 7 }] } },
      { id: 'rest', text: 'Keep going' },
    ],
  })
  ok(vis(d, { a: 'hi' }) === 'p1 a big b p2 c p3 d', 'gt on a variable shows; lt does not')
  ok(vis(d, { a: 'lo' }) === 'p1 a two small b p2 c p3 d', 'is and lt on a variable')
  ok(!vis(d, {}).includes('bad') && !vis(d, {}).includes('gone'), 'isNot is not a variable comparison (false, as in an older build); a missing variable is false')
  ok(vis(d, { a: 'lo', b: 1 }).includes('small'), 'a condition reads the variable as it stands BEFORE it (b comes later)')
  ok(J(pathOf(d, { a: 'hi', b: 13 })) === J(['p1', 'p3']) && J(pathOf(d, { a: 'hi', b: 12 })) === J(['p1', 'p2', 'p3']), 'a jump on a variable: > 20 skips page 2')
  ok(endingFor(d, { a: 'hi' })?.id === 'top' && endingFor(d, { a: 'lo' })?.id === 'rest', 'an outcome ending on a variable')
  ok(endingFor(d, { a: 'lo', b: 6 })?.id === 'top', 'an ending reads the variable over every answer on the path')
  const show = (n: number) => String(n)
  ok(fillVars('Your total: {{var:s}}!', varsOf(d, { a: 'hi', b: 34 }), show) === 'Your total: 42!', 'fillVars fills a token with the value')
  ok(fillVars('{{var:zz}} / {{s}} / {{var:s}}', { s: 1 }, show) === '___ / {{s}} / 1', 'an unknown variable is a blank; a recall token is left alone')
  ok(fillVars('{{var:s}}', undefined, show, '') === '', 'no values: the token reads as the blank given')
}

H('calculations: lint')
{
  const tags = (d: FormDoc) => lint(d).map((l) => `${l.item ?? '-'}:${l.code}`).join(' ')
  const vars = [{ id: 's', name: 'Score' }]
  ok(tags(one([{ id: 'a', type: 'choice', label: 'A', options: [{ id: 'x', label: 'X', add: { s: 1 } }, { id: 'y', label: 'Y' }], showIf: { all: [{ q: 'var:s', op: 'gt', v: 1 }] } }], { vars })) === '',
    'a variable a choice changes, tested in a condition, raises nothing (no condMissing)')
  ok(tags(one([{ id: 'a', type: 'text', label: 'A' }], { vars })) === 's:varUnused', 'a variable no answer changes')
  ok(tags(one([{ id: 'a', type: 'yesno', label: 'A', addYes: { s: 0 } }], { vars })) === 's:varUnused', 'adding 0 does not count as a change')
  ok(tags(form([{ id: 'p1', items: [
    { id: 'a', type: 'number', label: 'A', addAnswer: { s: 1, gone: 2 } },
    { id: 'b', type: 'text', label: 'B', showIf: { all: [{ q: 'var:nope', op: 'gt', v: 1 }] } },
  ], jumps: [{ if: { all: [{ q: 'var:nope', op: 'gt', v: 1 }] }, to: 'submit' }] }], {
    vars,
    settings: { confirm: 'Total {{var:what}}' },
    endings: [{ id: 'e1', text: '{{var:x}}' }, { id: 'e2', text: 'ok {{var:s}}', showIf: { all: [{ q: 'var:y', op: 'lt', v: 1 }] } }],
  })) === 'p1:varMissing a:varMissing b:varMissing e1:varMissing e2:varMissing -:varMissing',
    'a missing variable in an add map, a condition, a jump, an ending token, an ending condition and the confirmation')
}

H('signature and file: the answer grammar (attach.ts)')
{
  const A2 = attach
  ok(J(A2.parseSigPath('M10 20L30 40M0 0L600 200')) === J([[[10, 20], [30, 40]], [[0, 0], [600, 200]]]), 'a drawn path parses into its strokes')
  const junk = ['', 'L1 2', 'M1 2 L3 4', 'M1,2L3 4', 'M601 2', 'M1 201', 'M1 2Z', 'M-1 2', 'M1.5 2', 'M01 2', 'm1 2', 'M1 2L3', 'M1 2"/><script>alert(1)</script>',
    'M1 2\nL3 4', ' M1 2', `M1 1${'L1 1'.repeat(5000)}`, 12, null, ['M1 2'], { d: 'M1 2' }]
  ok(junk.every((v) => A2.parseSigPath(v) === null), `the path grammar refuses everything else: ${junk.length} near misses, markup, decimals, Z, out of the box, too long`)
  const big = Array.from({ length: 40 }, (_, s) => Array.from({ length: 400 }, (_, i) => [i * 1.5 + 0.4, 100 + Math.sin(i + s) * 90]))
  const path = A2.sigPath(big)
  ok(path.length <= A2.SIG_MAX_CHARS && A2.parseSigPath(path) !== null && path.startsWith('M0 '), `sigPath rounds, clamps and stays within ${A2.SIG_MAX_CHARS} characters, and what it writes parses (${path.length})`)
  const one = A2.sigPath([Array.from({ length: 5000 }, (_, i) => [(i * 7) % 600, (i * 13) % 200])])
  ok(one.length > A2.SIG_MAX_CHARS - 20 && one.length <= A2.SIG_MAX_CHARS && A2.parseSigPath(one)?.length === 1, `one stroke too long for the budget is cut where the budget ends, not dropped (${one.length})`)
  ok(A2.sigPath([[[5.4, 5.6]]]) === 'M5 6L5 6' && A2.sigPath([[[-50, 900]]]) === 'M0 200L0 200' && A2.sigPath([]) === '', 'a dot is a zero-length line; points are clamped into the box; no strokes is no path')
  ok(A2.typedSig('  Ada Lovelace ') === 'typed:Ada Lovelace' && A2.typedName('typed:Ada') === 'Ada' && A2.typedName('typed:   ') === null
    && A2.typedName('typed:a\u0000b') === null && A2.typedName(`typed:${'x'.repeat(201)}`) === null && A2.isSignature('typed:Ada') && !A2.isSignature('Ada'),
  'a typed signature is the prefix and the name: blank, control characters and over-long names are not one')

  const bytes = new Uint8Array(1000).map((_, i) => (i * 7) % 256)
  const f = A2.encodeFile({ name: 'scan.pdf', type: 'application/pdf', size: bytes.length, data: A2.bytesToB64(bytes) })
  const back = A2.readFile(f)!
  ok(J(Object.keys(f)) === J(['name', 'type', 'size', 'd0']) && back.name === 'scan.pdf' && back.size === 1000 && J([...A2.b64ToBytes(back.data)]) === J([...bytes]),
    'a file answer round-trips: name, type, size and every byte')
  const max = A2.encodeFile({ name: `${'n'.repeat(300)}.bin`, type: 'x', size: A2.MAX_FILE_BYTES, data: A2.bytesToB64(new Uint8Array(A2.MAX_FILE_BYTES)) })
  ok(Object.keys(max).length < 200 && Object.values(max).every((v) => typeof v === 'string' ? v.length <= 64 : v.length <= 200 && v.every((x) => x.length <= 64))
    && A2.readFile(max)?.name.length === 255 && A2.readFile(max)?.type === 'application/octet-stream',
  'the largest file is grid-shaped: under 200 keys, every string at most 64, every list at most 200 (what an older readAnswer keeps); the name is cut to 255, an odd type becomes octet-stream')
  const bad = [
    { ...f, size: '999' }, { ...f, size: '01000' }, { ...f, size: 1000 }, { ...f, type: 'pdf' }, { ...f, extra: 'x' }, { ...f, d1: [] },
    { ...f, d0: [...(f.d0 as string[]).slice(0, -1), '!!!!'] }, { ...f, name: [] }, { ...f, name: ['a\u0001'] }, { ...f, name: 'scan.pdf' },
    { name: ['a'], type: 'a/b', size: String(A2.MAX_FILE_BYTES + 1) }, 'scan.pdf', ['a'], null,
  ]
  ok(bad.every((v) => A2.readFile(v) === null), `readFile refuses ${bad.length} near misses: a wrong size, a stray key, broken base64, a bad name, over the limit`)

  const item = (over: Partial<Item> = {}): Item => ({ id: 'f', type: 'file', label: 'F', ...over })
  ok(A2.acceptsFile(item(), 'x.exe', '') && A2.acceptsFile(item({ accept: ['.PDF'] }), 'A.pdf', '') && !A2.acceptsFile(item({ accept: ['.pdf'] }), 'a.pdf.exe', '')
    && A2.acceptsFile(item({ accept: ['image/*'] }), 'p', 'image/png') && !A2.acceptsFile(item({ accept: ['image/png'] }), 'p.png', 'image/jpeg')
    && J(A2.parseAccept('pdf, .JPG image/* <b> ,,')) === J(['.pdf', '.jpg', 'image/*']),
  'accept: extensions, exact and wildcard MIME types; nothing means any file; the builder\'s text is read leniently and junk dropped')
  // review: what is checked when a file is picked is what is stored and validated
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ok(A2.cleanMime(DOCX) === 'application/octet-stream' && J(A2.parseAccept(`.docx ${DOCX} application/pdf`)) === J(['.docx', 'application/pdf']),
    'a MIME type too long to store (so stored as octet-stream) is not offered as an accepted type: picked and sent are judged alike')
  const longName = A2.cleanFileName(`${'\u00e9'.repeat(300)}.pdf`)
  ok(longName.length === A2.MAX_FILE_NAME && longName.endsWith('.pdf') && A2.acceptsFile(item({ accept: ['.pdf'] }), longName, 'application/pdf')
    && A2.cleanFileName(`${'\u{1F600}'.repeat(200)}.pdf`).length <= A2.MAX_FILE_NAME && !/[\ud800-\udbff]\.pdf$/.test(A2.cleanFileName(`${'\u{1F600}'.repeat(200)}.pdf`)),
  'a name cut to fit keeps its extension, so a file accepted by it when picked is still accepted when sent; no half surrogate is left at the cut')
  const spoof = A2.encodeFile({ name: 'invoice\u202Efdp.exe', type: 'application/pdf', size: 3, data: 'YWJj' })
  const raw = { ...spoof, name: ['invoice\u202Efdp.exe'] }
  ok(A2.readFile(spoof)?.name === 'invoicefdp.exe' && A2.readFile(raw)?.name === 'invoicefdp.exe' && A2.safeDownloadName('a\u202Egnp.exe') === 'agnp.exe'
    && A2.typedSig('Ada\tLove\u2067lace') === 'typed:AdaLovelace' && A2.isSignature(A2.typedSig('Ada\tLovelace')) && A2.typedName('typed:\u202Eevil') === 'evil',
  'direction marks never reach a file name, a download name or a typed name shown to the owner; a pasted tab cannot make a typed signature invalid')
  ok(A2.fileMax(item()) === A2.MAX_FILE_BYTES && A2.fileMax(item({ maxSize: 2048 })) === 2048 && A2.fileMax(item({ maxSize: 10 ** 9 })) === A2.MAX_FILE_BYTES && A2.fileMax(item({ maxSize: 1.5 })) === A2.MAX_FILE_BYTES,
    'maxSize is honoured within 1..MAX_FILE_BYTES and ignored otherwise')
  ok(A2.safeDownloadName('../../etc/passwd') === '_.._etc_passwd' && A2.safeDownloadName('...') === 'file' && A2.safeDownloadName('a<b>:"c".pdf') === 'a_b___c_.pdf',
    'a download name has no folders, no reserved characters and no leading dot')
}

H('signature and file: clean, validate, score')
{
  const bytes = (n: number) => attach.bytesToB64(new Uint8Array(n))
  const file = (name: string, n: number, type = '') => attach.encodeFile({ name, type, size: n, data: bytes(n) })
  const d = one([
    { id: 's', type: 'signature', label: 'S', required: true },
    { id: 'f', type: 'file', label: 'F', required: true, accept: ['.pdf'], maxSize: 2000 },
  ])
  ok(codes(d, {}) === 's:required f:required', 'a required signature and a required file')
  ok(codes(d, { s: 'M1 1L2 2', f: file('a.pdf', 100) }) === '' && codes(d, { s: 'typed:Ada', f: file('a.pdf', 100) }) === '', 'a drawn or a typed signature, and a file that fits, are fine')
  ok(codes(d, { s: 'Ada', f: file('a.exe', 100) }) === 's:badSignature f:fileType', 'a signature in neither form is badSignature; a type not accepted is fileType')
  ok(codes(d, { s: 'M1 1', f: file('a.pdf', 2001) }) === 'f:fileTooLarge' && codes(d, { s: 'M1 1', f: { name: ['a.pdf'] } }) === 'f:badFile', 'over the question\'s size is fileTooLarge; a broken answer is badFile')
  const three = one([1, 2, 3].map((n) => ({ id: `f${n}`, type: 'file', label: '' } as Item)))
  const big = { f1: file('a', attach.MAX_FILE_BYTES), f2: file('b', attach.MAX_FILE_BYTES), f3: file('c', 10) }
  ok(codes(three, { f1: big.f1, f3: big.f3 }) === '' && codes(three, big) === 'f3:filesTooLarge',
    'files that each fit but not together: filesTooLarge, on the last one answered')
  ok(attach.answersBytes(cleanAnswers(three, { f1: big.f1, f3: big.f3 })) <= attach.MAX_ANSWERS_BYTES, 'and the largest file allowed leaves room in one sealed response')
  ok(J(cleanAnswers(d, { s: 'M1 1"/><x', f: { ...file('a.pdf', 3), extra: '1' } })) === '{}' && J(Object.keys(cleanAnswers(d, { s: 'typed:Ada', f: file('a.pdf', 3) }))) === J(['s', 'f']),
    'cleanAnswers keeps only an exact signature and an exact file answer')
  const quiz = one([{ id: 's', type: 'signature', label: '', correct: ['typed:Ada'] }], { quiz: { on: true } })
  ok(score(quiz, { s: 'typed:Ada' })!.per.s.right === false, 'a signature is never "right", even with a key typed by hand')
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

H('content languages: picking one')
{
  ok(bestLanguage(['en', 'de', 'fr'], ['de-AT', 'en']) === 'de', 'de-AT reads the German content (primary subtag)')
  ok(bestLanguage(['en', 'de-CH'], ['de']) === 'de-CH', 'de reads de-CH')
  ok(bestLanguage(['en', 'pt', 'pt-BR'], ['pt-BR']) === 'pt-BR', 'an exact match wins over a primary one')
  ok(bestLanguage(['en', 'de'], ['ja', 'fr']) === 'en', 'no match: the base language')
  ok(bestLanguage(['en', 'de'], ['ja', 'DE']) === 'de', 'preferences are tried in order, case-insensitively')
  ok(bestLanguage(['en', 'zh-Hans', 'zh-Hant'], ['zh-TW']) === 'zh-Hant' && bestLanguage(['en', 'zh-Hans', 'zh-Hant'], ['zh-CN']) === 'zh-Hans'
    && bestLanguage(['en', 'zh-Hant'], ['zh-CN']) === 'zh-Hant', 'Chinese follows the script: zh-TW reads zh-Hant even listed second, and any Chinese beats none')
  const chrome = ['en', 'ja', 'zh-Hans', 'zh-Hant', 'es', 'fr', 'de', 'it', 'pt']
  ok(chromeLocaleFor('de-AT', chrome) === 'de' && chromeLocaleFor('pt-BR', chrome) === 'pt' && chromeLocaleFor('fr', chrome) === 'fr', 'the chrome follows to the nearest catalog')
  ok(chromeLocaleFor('zh-TW', chrome) === 'zh-Hant' && chromeLocaleFor('zh', chrome) === 'zh-Hans' && chromeLocaleFor('zh-Hant', chrome) === 'zh-Hant', 'Chinese by script')
  ok(chromeLocaleFor('nl', chrome) === null, 'a language with no catalog leaves the chrome alone')
  ok(languageName('de') === 'Deutsch' && languageName('de', 'en') === 'German', 'languages are named in themselves, or in the language asked')
  ok(languageName('qq-zzzz-x') === 'qq-zzzz-x' || typeof languageName('qq-zzzz-x') === 'string', 'an unknown code falls back without throwing')
  ok(isRtlLanguage('ar') && isRtlLanguage('he-IL') && !isRtlLanguage('de'), 'right-to-left content languages are known')
}

H('content languages: the text of a string in a language, with fallback')
{
  const d = one([
    { id: 'q', type: 'choice', label: 'Colour', help: 'Pick one', options: opts('r', 'b'),
      tr: { de: { label: 'Farbe', options: { r: 'Rot', b: '  ' } } } },
    { id: 's', type: 'scale', label: 'Mood', min: 1, max: 5, minLabel: 'Low', maxLabel: 'High', tr: { de: { minLabel: 'Tief' } } },
    { id: 'm', type: 'matrix', label: 'Grid', rows: opts('x'), options: opts('c1', 'c2'), tr: { de: { rows: { x: 'Zeile' } } } },
  ], { languages: ['en', 'de'], description: 'Desc', settings: { confirm: 'Thanks' }, tr: { de: { title: 'Titel', confirm: 'Danke' } } })
  const de = localize(d, 'de')
  ok(de !== d && de.title === 'Titel' && de.description === 'Desc' && de.settings?.confirm === 'Danke', 'form strings translate, and an untranslated one falls back to the base')
  const [q, sc, m] = de.pages[0].items
  ok(q.label === 'Farbe' && q.help === 'Pick one', 'a question translates string by string')
  ok(q.options![0].label === 'Rot' && q.options![1].label === 'B', 'an option translates; a blank translation falls back')
  ok(sc.minLabel === 'Tief' && sc.maxLabel === 'High' && m.rows![0].label === 'Zeile', 'scale ends and matrix rows translate')
  ok(J(de.pages[0].items.map((i) => [i.id, i.options?.map((o) => o.id)])) === J(d.pages[0].items.map((i) => [i.id, i.options?.map((o) => o.id)])), 'ids are untouched, so answers to the translated form are answers to the form')
  ok(d.pages[0].items[0].label === 'Colour', 'the form itself is not changed')
  ok(localize(d, 'en') === d && localize(d, 'fr') === d && localize(one([]), 'de').title === 'T', 'the base, an unknown language and a one-language form are the form itself')
  ok(isMultilingual(d) && !isMultilingual(one([])) && !isMultilingual(one([], { languages: ['en'] })), 'a form is multilingual with two languages or more')
}

H('content languages: the strings a translator sees, and setting them')
{
  const d = one([
    { id: 'q', type: 'choice', label: 'Colour', options: opts('r', 'b'), tr: { de: { label: 'Farbe' } } },
    { id: 'e', type: 'text', label: '' },
  ], { languages: ['en', 'de'], description: 'D' })
  const keys = entries(d, 'de').map((e) => e.key)
  ok(J(keys) === J(['title', 'description', 'item:q:label', 'item:q:option:r', 'item:q:option:b']), 'every string with base text, in reading order; empty ones are left out')
  ok(J(progress(d, 'de')) === J({ done: 1, total: 5 }), 'progress counts the translated strings')
  ok(setEntry(d, 'de', 'item:q:option:r', 'Rot') && (d.pages[0].items[0].tr as any).de.options.r === 'Rot', 'setEntry writes an option translation')
  ok(setEntry(d, 'de', 'title', 'Titel') && (d.tr as any).de.title === 'Titel', 'and a form string')
  ok(!setEntry(d, 'de', 'item:q:option:zz', 'x') && !setEntry(d, 'de', 'item:nope:label', 'x') && !setEntry(d, 'de', 'item:q:bogus', 'x'), 'a key the form does not have changes nothing')
  ok(!setEntry(d, '__proto__', 'title', 'x') && Object.getPrototypeOf(d.tr) === Object.prototype, 'nor does a language that is not a code')
  setEntry(d, 'de', 'item:q:option:r', '')
  setEntry(d, 'de', 'item:q:label', ' ')
  ok(d.pages[0].items[0].tr === undefined, 'clearing the last translation of an item removes its tr entirely')
  setEntry(d, 'de', 'title', '')
  ok(d.tr === undefined, 'and of the form')
}

H('content languages: adding, removing, and the JSON hand-off')
{
  const d = one([{ id: 'q', type: 'choice', label: 'Colour', options: opts('r') }])
  ok(addLanguage(d, 'de', 'en') && J(d.languages) === J(['en', 'de']), 'the first language added names the base too')
  ok(!addLanguage(d, 'DE', 'en') && !addLanguage(d, 'not a code', 'en'), 'a language already there, or not a code, is refused')
  ok(addLanguage(d, 'fr', 'xx') && J(d.languages) === J(['en', 'de', 'fr']), 'later ones are appended; the base stays')
  setEntry(d, 'de', 'item:q:label', 'Farbe')
  setEntry(d, 'fr', 'item:q:label', 'Couleur')
  const json = translationJSON(d, 'de')
  const parsed = JSON.parse(json)
  ok(parsed.format === 'bento/form-translation' && parsed.from === 'en' && parsed.to === 'de' && parsed.strings['item:q:label'].source === 'Colour' && parsed.strings['item:q:label'].text === 'Farbe', 'Copy for translation: source and text per key')
  parsed.strings['item:q:option:r'].text = 'Rot'
  parsed.strings['item:gone:label'] = { source: 'x', text: 'y' }
  const res = applyTranslationJSON(d, JSON.stringify(parsed), 'fr')
  ok(res.ok && res.lang === 'de' && res.applied === 2 && res.skipped === 2, 'Paste translation: the language the JSON names; unknown keys and empty texts skipped and counted')
  ok(localize(d, 'de').pages[0].items[0].options![0].label === 'Rot', 'and the pasted text shows')
  ok(applyTranslationJSON(d, JSON.stringify({ 'item:q:label': 'Couleur !' }), 'fr').ok && localize(d, 'fr').pages[0].items[0].label === 'Couleur !', 'a plain key-to-text map reads too')
  ok(!applyTranslationJSON(d, '{nope', 'de').ok && !applyTranslationJSON(d, '[]', 'de').ok && !applyTranslationJSON(d, JSON.stringify({ format: 'bento/form-translation', to: 'en', strings: {} }), 'de').ok, 'junk, or a translation into the base, is refused')
  removeLanguage(d, 'de')
  ok(J(d.languages) === J(['en', 'fr']) && !(d.pages[0].items[0].tr as any).de, 'removing a language drops its translations')
  removeLanguage(d, 'en')
  ok(J(d.languages) === J(['en', 'fr']), 'the base cannot be removed')
  removeLanguage(d, 'fr')
  ok(d.languages === undefined && d.pages[0].items[0].tr === undefined, 'removing the last other language leaves a form in one language, as it was')
}

H('where languages (#1253) meet endings, closing, validation (#1184, #1180) and recall (#1211)')
{
  const d = one([
    { id: 'nm', type: 'text', label: 'Your name' },
    { id: 'hi', type: 'text', label: 'Hello {{nm}}', pattern: '[0-9]+', patternHint: 'Digits only, please' },
  ], {
    languages: ['en', 'de'],
    settings: { closedMessage: 'We are closed', confirm: 'Thanks {{nm}}, you scored {{var:s}}' },
    endings: [{ id: 'e1', title: 'Well done {{nm}}', text: 'Score {{var:s}}' }],
  })
  ok(setEntry(d, 'de', 'ending:e1:title', 'Gut gemacht {{nm}}') && setEntry(d, 'de', 'ending:e1:text', 'Punkte {{var:s}}')
    && setEntry(d, 'de', 'closed', 'Geschlossen') && setEntry(d, 'de', 'item:hi:patternHint', 'Nur Ziffern')
    && setEntry(d, 'de', 'item:hi:label', 'Hallo {{nm}}') && !setEntry(d, 'de', 'ending:gone:title', 'x'),
    'an ending\'s title and text, the closed message and a pattern hint take a translation; an ending that is not there does not')
  const keys = entries(d, 'de').map((e) => e.key)
  ok(['ending:e1:title', 'ending:e1:text', 'closed', 'item:hi:patternHint'].every((k) => keys.includes(k)), `the translator is shown them (${keys.join(' ')})`)
  const de = localize(d, 'de')
  ok(de.endings![0].title === 'Gut gemacht {{nm}}' && de.endings![0].text === 'Punkte {{var:s}}' && de.settings!.closedMessage === 'Geschlossen'
    && de.pages[0].items[1].patternHint === 'Nur Ziffern' && de.pages[0].items[1].label === 'Hallo {{nm}}',
  'a German reader gets the ending, the closed message and the hint in German, with the tokens kept for recall and calculations to fill')
  ok(resolveRecall(de, de.pages[0].items[1].label, { nm: 'Ada' }, 1) === 'Hallo Ada', 'a translated label recalls the answer: translated first, then resolved')
  setEntry(d, 'de', 'item:hi:label', 'Hallo du')
  setEntry(d, 'de', 'ending:e1:text', 'Gut')
  const lost = localize(d, 'de')
  ok(lost.pages[0].items[1].label === 'Hello {{nm}}' && lost.endings![0].text === 'Score {{var:s}}',
    'a translation that dropped a token is not shown: the base text keeps the answer and the number')
  const parsed = parseDoc(JSON.stringify({ ...d, endings: [{ id: 'e1', text: 'x', tr: { de: { title: 5, text: 'ok' }, 'not a code!': {} } }] }))
  ok(parsed.ok && J(parsed.doc.endings![0].tr) === J({ de: { text: 'ok' } }) && parsed.repaired.some((r) => r.startsWith('ending 1: tr')),
    `an ending's translations are repaired like the rest (${parsed.ok ? J(parsed.repaired) : ''})`)
  const q = one([{ id: 'yn', type: 'yesno', label: 'Sky blue?', correct: ['yes'], feedbackRight: 'Right!', feedbackWrong: 'Look up.' }], { languages: ['en', 'fr'] })
  ok(setEntry(q, 'fr', 'item:yn:feedbackRight', 'Bravo !') && setEntry(q, 'fr', 'item:yn:feedbackWrong', 'Regardez en haut.')
    && entries(q, 'fr').some((e) => e.key === 'item:yn:feedbackWrong'), 'a quiz question\'s feedback (#1278) is a translator\'s entry')
  const fr = localize(q, 'fr').pages[0].items[0]
  ok(fr.feedbackRight === 'Bravo !' && fr.feedbackWrong === 'Regardez en haut.', 'and a French reader is told it in French')
  removeLanguage(d, 'de')
  ok(d.endings![0].tr === undefined && !J(d).includes('Geschlossen'), 'removing a language removes its endings and closed message too')
}

H('score: per item detail carries the feedback for its outcome')
{
  const d = one([
    { id: 'c', type: 'choice', label: 'Pick', options: opts('a', 'b'), correct: ['a'], points: 2, feedbackRight: '  Well done.  ', feedbackWrong: 'It was a.' },
    { id: 't', type: 'text', label: 'Say', correct: ['yes'], feedbackRight: 'Only right text' },
    { id: 'n', type: 'number', label: 'N', correct: ['3'], feedbackWrong: '   ' },
    { id: 'u', type: 'text', label: 'Ungraded', feedbackRight: 'never used' },
  ], { quiz: { on: true } })
  const right = score(d, A({ c: 'a', t: 'YES', n: 3, u: 'x' }))!
  ok(right.per.c.right && right.per.c.feedback === 'Well done.', 'right: feedbackRight, trimmed')
  ok(right.per.t.feedback === 'Only right text', 'right text answer: its feedbackRight')
  ok(!Object.hasOwn(right.per.n, 'feedback'), 'blank feedback is no feedback')
  ok(!Object.hasOwn(right.per, 'u'), 'an item with no key is not graded, whatever feedback it holds')
  const wrong = score(d, A({ c: 'b', t: 'no' }))!
  ok(!wrong.per.c.right && wrong.per.c.feedback === 'It was a.' && wrong.per.c.got === 0 && wrong.per.c.max === 2, 'wrong: feedbackWrong, with the points it was worth')
  ok(!Object.hasOwn(wrong.per.t, 'feedback'), 'wrong with only a feedbackRight written: no feedback')
  ok(!wrong.per.n.right && !Object.hasOwn(wrong.per.n, 'feedback'), 'unanswered counts as wrong, and gets no blank feedback')
  const odd = one([{ id: 'c', type: 'choice', label: 'Pick', options: opts('a', 'b'), correct: ['a'], feedbackRight: 7 as unknown as string }], { quiz: { on: true } })
  ok(!Object.hasOwn(score(odd, A({ c: 'a' }))!.per.c, 'feedback'), 'a feedback that is not text is never handed on')
}

H('lint: a rule on an option that is gone, an ending that recalls a question that is gone')
{
  const d: FormDoc = { format: 'bento/form', version: 1, docId: 'x', title: 'T', endings: [{ id: 'e1', title: 'Bye {{nope}}', text: 'ok {{c}}' }, { id: 'e2', text: 'x', showIf: { all: [{ q: 'c', op: 'is', v: 'zz' }] } }],
    pages: [{ id: 'p1', jumps: [{ if: { all: [{ q: 'c', op: 'is', v: 'zz' }] }, to: 'p2' }], items: [{ id: 'c', type: 'choice', label: 'C', other: true, options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }] },
      { id: 'p2', showIf: { all: [{ q: 'c', op: 'isNot', v: 'zz' }] }, items: [{ id: 't', type: 'text', label: 'T', showIf: { any: [{ q: 'c', op: 'is', v: 'a' }, { q: 'c', op: 'is', v: '~other' }, { q: 'c', op: 'is' }, { q: 'c', op: 'answered', v: 'zz' }] } }] }] }
  const found = lint(d).map((l) => `${l.code}:${l.item ?? ''}`)
  ok(['condOption:p1', 'condOption:p2', 'condOption:e2', 'recallMissing:e1'].every((x) => found.includes(x)), `each is named by its page or ending (${found.join()})`)
  ok(!found.includes('condOption:t') && !found.includes('recallMissing:e2'), 'a live option, "Other", a rule not finished yet and one that only asks for an answer are not')
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
