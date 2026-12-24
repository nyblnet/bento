#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form template rig.  node scripts/test-form-templates.ts
//
// The gallery's forms (form/src/templates.ts) are the first thing many people
// will build on, so each one is held to what any saved form must be:
//
//   1. IT READS BACK CLEANLY. Through JSON and parseDoc with no repair: a
//      template that needed one would be repaired differently by nothing,
//      but it would say "repaired" to the first person who opened it.
//   2. THE BUILDER HAS NOTHING TO WARN ABOUT. lint() finds no problem: no
//      unlabelled question, no condition on a missing or later question, no
//      choice with one option, no grid without rows.
//   3. EVERY ID IS UNIQUE AND FRESH. Pages and items across the form, options
//      and rows within their item; two calls share no id and no docId, and
//      no template keeps the readable ids it is written with.
//   4. ITS LOGIC STILL POINTS SOMEWHERE. Every condition names an earlier
//      question by its NEW id and, for a choice, one of that question's NEW
//      option ids; a quiz's answer key names the question's own options.
//   5. THE COPY PEOPLE FILL IN WORKS. respondentCopy() makes a form copy that
//      reads back cleanly, with no answer key unless the quiz gives feedback.

import {
  FORMAT, OPTION_TYPES, isSafeId, parseDoc, questions, respondentCopy, allItems, keyTravels,
  type FormDoc, type Cond, type ShowIf,
} from '../form/src/model.ts'
import { lint, visibleIds, validate, score } from '../form/src/logic.ts'
import { TEMPLATES, fresh } from '../form/src/templates.ts'
import { starterDoc } from '../form/src/starter.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const KEY = { v: 1 as const, pub: 'BPUBLICKEYPUBLICKEYPUBLICKEY', priv: 'PRIVATEKEYPRIVATEKEY' }

/** Every id in a form, by where it must be unique. */
function ids(doc: FormDoc): { top: string[]; inner: string[][] } {
  const top: string[] = []
  const inner: string[][] = []
  for (const p of doc.pages) {
    top.push(p.id)
    for (const i of p.items) {
      top.push(i.id)
      inner.push((i.options ?? []).map((o) => o.id), (i.rows ?? []).map((r) => r.id))
    }
  }
  return { top, inner }
}
const allIds = (doc: FormDoc): string[] => {
  const { top, inner } = ids(doc)
  return [...top, ...inner.flat()]
}
const conds = (s: ShowIf | undefined): Cond[] => [...(s?.all ?? []), ...(s?.any ?? [])]

ok(TEMPLATES.length >= 8, `there are at least eight templates (${TEMPLATES.length})`)
ok(new Set(TEMPLATES.map((t) => t.id)).size === TEMPLATES.length, 'each template has its own gallery id')

const titles = new Set<string>()
for (const tpl of TEMPLATES) {
  const doc = tpl.make()
  const name = `${tpl.id} ("${doc.title}")`
  titles.add(doc.title)

  // 1. reads back cleanly
  const res = parseDoc(JSON.stringify(doc))
  ok(res.ok && res.repaired.length === 0 && !res.frozen && doc.format === FORMAT,
    `${name}: parses with no repair${res.ok ? (res.repaired.length ? ` (repaired ${res.repaired.join(', ')})` : '') : ` (${res.err})`}`)
  ok(!doc.collect && !doc.responses && !doc.copy && typeof doc.docId === 'string' && doc.docId.length > 8,
    `${name}: an owner-side form with a docId and no key, responses or copy mark (the caller mints the key)`)

  // 2. nothing to warn about
  const problems = lint(doc)
  ok(problems.length === 0, `${name}: lint() finds nothing (${JSON.stringify(problems)})`)
  ok(questions(doc).length >= 4 && doc.title.trim() !== '' && (doc.description ?? '').trim() !== '',
    `${name}: a title, a description and at least four questions (${questions(doc).length})`)

  // 3. unique, safe, fresh ids
  const { top, inner } = ids(doc)
  ok(new Set(top).size === top.length && inner.every((l) => new Set(l).size === l.length) && allIds(doc).every(isSafeId),
    `${name}: pages and items have unique safe ids, and options and rows within each item`)
  ok(allIds(doc).every((id) => id.length >= 10),
    `${name}: no readable id from the source survives (every id is a fresh uid)`)
  const other = tpl.make()
  const mine = new Set(allIds(doc))
  ok(other.docId !== doc.docId && !allIds(other).some((id) => mine.has(id)),
    `${name}: a second call shares no id and no docId with the first`)
  ok(JSON.stringify({ ...other, docId: 0, created: 0, modified: 0, pages: 0 }) === JSON.stringify({ ...doc, docId: 0, created: 0, modified: 0, pages: 0 })
    && other.pages.length === doc.pages.length && allItems(other).map((i) => i.label).join('\n') === allItems(doc).map((i) => i.label).join('\n'),
  `${name}: and is otherwise the same form`)

  // 4. the logic and the key follow the new ids
  const position = new Map(questions(doc).map((q, n) => [q.id, n]))
  let condCount = 0, condsGood = true
  for (const page of doc.pages) for (const item of [page, ...page.items]) {
    for (const c of conds(item.showIf as ShowIf | undefined)) {
      condCount++
      const target = allItems(doc).find((i) => i.id === c.q)
      if (!target) { condsGood = false; continue }
      if (OPTION_TYPES.includes(target.type) && typeof c.v === 'string' && !target.options?.some((o) => o.id === c.v)) condsGood = false
    }
  }
  ok(condsGood, `${name}: every one of its ${condCount} condition(s) names a question of this form and, for a choice, one of its options`)
  let keysGood = true
  for (const item of allItems(doc)) {
    if (!item.correct || !OPTION_TYPES.includes(item.type)) continue
    if (!item.correct.every((c) => item.options?.some((o) => o.id === c))) keysGood = false
  }
  ok(keysGood, `${name}: an answer key names the question's own options`)
  ok(position.size === questions(doc).length && visibleIds(doc, {}).size > 0 && Array.isArray(validate(doc, {})),
    `${name}: the logic evaluates (an empty response shows a first page and reads its required questions)`)

  // 5. the form copy
  const owned = { ...JSON.parse(JSON.stringify(doc)) as FormDoc, collect: KEY }
  const copy = respondentCopy(owned)
  const copyRes = copy ? parseDoc(JSON.stringify(copy)) : null
  const text = JSON.stringify(copy)
  ok(!!copy && copy.copy === 'form' && !!copyRes?.ok && copyRes.repaired.length === 0 && !text.includes(KEY.priv),
    `${name}: respondentCopy() is a form copy that reads back cleanly with no private key`)
  ok(keyTravels(owned) || !/"correct"|"points"/.test(text), `${name}: the form copy carries no answer key`)
}
ok(titles.size === TEMPLATES.length, 'each template has its own title')

// The ones the gallery promises by name.
const by = (id: string): FormDoc => TEMPLATES.find((t) => t.id === id)!.make()
{
  const fb = by('feedback')
  const nps = questions(fb)[0]
  ok(nps.type === 'scale' && nps.min === 0 && nps.max === 10 && !!nps.minLabel && !!nps.maxLabel,
    'feedback: starts with a 0..10 scale with both ends labelled')
  ok(/main reason/i.test(questions(fb)[1].label), 'feedback: then asks for the main reason')
  const follow = questions(fb).filter((q) => conds(q.showIf).some((c) => c.q === nps.id))
  const low = visibleIds(fb, { [nps.id]: 3 }), high = visibleIds(fb, { [nps.id]: 10 })
  ok(follow.length >= 2 && follow.some((q) => low.has(q.id) && !high.has(q.id)) && follow.some((q) => high.has(q.id) && !low.has(q.id)),
    'feedback: its follow-ups depend on the score (one for a low score, one for a high one)')
}
{
  const qz = by('quiz')
  const keyed = questions(qz).filter((q) => q.correct?.length)
  ok(!!qz.quiz?.on && qz.quiz.feedback !== true && keyed.length >= 4 && keyed.every((q) => typeof q.points === 'number'),
    `quiz: graded by the owner, with points and an answer key on ${keyed.length} questions`)
  // every keyed question answered right scores full marks
  const right: Record<string, string | number | string[]> = {}
  for (const q of keyed) {
    if (q.type === 'multi') right[q.id] = q.correct!
    else if (q.type === 'number') right[q.id] = Number(q.correct![0])
    else right[q.id] = q.correct![0]
  }
  const s = score(qz, right)
  ok(!!s && s.got === s.max && s.max === keyed.reduce((n, q) => n + (q.points ?? 1), 0) && s.max > 0,
    `quiz: answering every keyed question right scores full marks (${s?.got}/${s?.max})`)
  ok(!/"correct"/.test(JSON.stringify(respondentCopy({ ...qz, collect: KEY }))), 'quiz: and the copy people answer holds no key')
}
{
  const hi = by('intake')
  ok(questions(hi).filter((q) => q.type === 'consent' && q.required).length >= 1 && allItems(hi).some((i) => i.type === 'note' && /sealed/i.test(i.label)),
    'health intake: a required consent, and a note that says the answers are sealed')
  const order = by('order')
  const types = new Set(questions(order).map((q) => q.type))
  ok(['dropdown', 'number', 'date', 'email', 'phone'].every((t) => types.has(t as never)), 'order: a dropdown, a number, a date, an email and a phone')
  const course = by('course')
  const ct = new Set(questions(course).map((q) => q.type))
  ok(ct.has('matrix') && ct.has('rating') && ct.has('paragraph'), 'course evaluation: a grid, a rating and a paragraph')
}
{
  // the picnic is the starter, under fresh ids; the starter itself is unchanged
  const pic = by('picnic')
  const st = starterDoc()
  ok(pic.title === st.title && allItems(pic).map((i) => i.label).join('\n') === allItems(st).map((i) => i.label).join('\n')
    && allItems(st).some((i) => i.id === 'q-name') && !allItems(pic).some((i) => i.id === 'q-name'),
  'picnic: the starter\'s questions under fresh ids, and the starter keeps its readable ones')
  const coming = questions(pic).find((q) => q.label === 'Are you coming?')!
  const yes = coming.options!.find((o) => /^Yes/.test(o.label))!.id
  const guests = questions(pic).find((q) => /guests/.test(q.label))!
  ok(visibleIds(pic, { [coming.id]: yes }).has(guests.id) && !visibleIds(pic, {}).has(guests.id),
    'picnic: its follow-up still appears for "Yes" and only then (the condition follows the new ids)')
}
{
  // fresh() on a hand-made form: page conditions too, and a text key kept
  const src: FormDoc = {
    format: FORMAT, version: 1, docId: 'd', title: 'x', pages: [
      { id: 'a', items: [{ id: 'c', type: 'choice', label: 'c', options: [{ id: 'y', label: 'y' }, { id: 'n', label: 'n' }], correct: ['y'] }] },
      { id: 'b', showIf: { any: [{ q: 'c', op: 'is', v: 'n' }] }, items: [{ id: 't', type: 'text', label: 't', correct: ['n'] }] },
    ],
  }
  const f = fresh(src)
  const c = f.pages[0].items[0]
  const n = c.options![1].id
  ok(f.pages[1].showIf?.any?.[0].q === c.id && f.pages[1].showIf?.any?.[0].v === n && c.correct?.[0] === c.options![0].id
    && f.pages[1].items[0].correct?.[0] === 'n' && src.pages[0].items[0].id === 'c',
  'fresh(): a page condition follows the new ids, a text key is left as text, and the source is not changed')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
