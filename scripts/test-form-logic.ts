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

import { FORMAT, MAX_TEXT_ANSWER, type Answers, type FormDoc, type Item, type Page } from '../form/src/model.ts'
import { visibleIds, cleanAnswers, validate, score, lint } from '../form/src/logic.ts'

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

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
