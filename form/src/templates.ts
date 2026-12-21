// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The template gallery's documents: a handful of real forms to start from.
//
// Each template is written here with short readable ids, so the logic and the
// answer key read plainly, and `fresh()` then gives every page, item, option
// and row a new random id, rewriting the conditions and the answer key to
// match. So two forms made from one template never share an id, and nothing
// here can collide with a form the person already has.
//
// The CONTENT is the author's text, in English, like anything a person types
// into the builder: it is not translated. The gallery's names and one-line
// descriptions are interface strings and live in gallery.ts, through t().
//
// This module is pure (no DOM, no i18n) so a node rig can hold every template
// to the parser and the linter (scripts/test-form-templates.ts).

import { emptyDoc, uid, OPTION_TYPES, type Cond, type FormDoc, type Item, type Page, type ShowIf } from './model.ts'
import { starterDoc } from './starter.ts'

export type TemplateId =
  | 'rsvp' | 'feedback' | 'job' | 'order' | 'quiz' | 'intake' | 'course' | 'picnic'

export interface Template {
  id: TemplateId
  make: () => FormDoc
}

// ───────────────────────────────────────────────────────────── fresh ids

/** The same document with every page, item, option and row id replaced by a
 *  fresh one; conditions and answer keys follow their targets. */
export function fresh(doc: FormDoc): FormDoc {
  const itemIds = new Map<string, string>()
  const optionIds = new Map<string, Map<string, string>>()
  for (const page of doc.pages) {
    for (const item of page.items) {
      itemIds.set(item.id, uid('q'))
      const own = new Map<string, string>()
      for (const o of item.options ?? []) own.set(o.id, uid('o'))
      optionIds.set(item.id, own)
    }
  }
  const cond = (c: Cond): Cond => {
    const out: Cond = { ...c, q: itemIds.get(c.q) ?? c.q }
    if (typeof c.v === 'string') out.v = optionIds.get(c.q)?.get(c.v) ?? c.v
    return out
  }
  const showIf = (s: ShowIf | undefined): ShowIf | undefined => {
    if (!s) return undefined
    const out: ShowIf = {}
    if (s.all) out.all = s.all.map(cond)
    if (s.any) out.any = s.any.map(cond)
    return out
  }
  const pages: Page[] = doc.pages.map((page) => {
    const p: Page = { ...page, id: uid('p'), items: page.items.map((item) => {
      const own = optionIds.get(item.id)!
      const next: Item = { ...item, id: itemIds.get(item.id)! }
      if (item.options) next.options = item.options.map((o) => ({ ...o, id: own.get(o.id)! }))
      if (item.rows) next.rows = item.rows.map((r) => ({ ...r, id: uid('r') }))
      if (item.showIf) next.showIf = showIf(item.showIf)
      if (item.correct && OPTION_TYPES.includes(item.type)) next.correct = item.correct.map((c) => own.get(c) ?? c)
      return next
    }) }
    if (page.showIf) p.showIf = showIf(page.showIf)
    return p
  })
  return { ...doc, pages }
}

// ───────────────────────────────────────────────────────────── helpers

const opts = (...labels: string[]): { id: string; label: string }[] =>
  labels.map((label, i) => ({ id: `o${i + 1}`, label }))

const form = (title: string, description: string, pages: Page[], confirm: string): FormDoc => {
  const doc = emptyDoc(title)
  doc.description = description
  doc.pages = pages
  doc.settings = { confirm, progress: true }
  return doc
}

// ───────────────────────────────────────────────────────────── the forms

function rsvp(): FormDoc {
  const yes = { all: [{ q: 'coming', op: 'is' as const, v: 'o1' }] }
  return form('Event RSVP', 'You are invited. Please let us know by Friday whether you can come.', [{
    id: 'p1',
    items: [
      { id: 'name', type: 'text', label: 'Your name', required: true, maxLength: 120 },
      { id: 'email', type: 'email', label: 'Your email', help: 'Only for news about the event.', required: true },
      { id: 'coming', type: 'choice', label: 'Can you come?', required: true, options: opts('Yes, I will be there', 'Sorry, I cannot make it', 'Not sure yet') },
      { id: 'guests', type: 'number', label: 'How many guests are you bringing?', help: 'Not counting yourself.', min: 0, max: 4, showIf: yes },
      { id: 'arrive', type: 'time', label: 'Roughly when will you arrive?', showIf: yes },
      { id: 'diet', type: 'multi', label: 'Any dietary needs?', options: opts('Vegetarian', 'Vegan', 'No gluten', 'No nuts'), other: true, showIf: yes },
      { id: 'note', type: 'paragraph', label: 'Anything else we should know?', maxLength: 2000 },
    ],
  }], 'Thank you. We have your answer.')
}

function feedback(): FormDoc {
  const low = { all: [{ q: 'nps', op: 'lt' as const, v: 7 }] }
  const high = { all: [{ q: 'nps', op: 'gt' as const, v: 8 }] }
  return form('Customer feedback', 'Two minutes to tell us how we are doing. Every answer is read.', [
    {
      id: 'p1',
      title: 'Your experience',
      items: [
        { id: 'nps', type: 'scale', label: 'How likely are you to recommend us to a friend or colleague?', required: true, min: 0, max: 10, minLabel: 'Not at all likely', maxLabel: 'Extremely likely' },
        { id: 'reason', type: 'paragraph', label: 'What is the main reason for your score?', required: true, maxLength: 2000 },
        { id: 'better', type: 'paragraph', label: 'What is the one thing we could do better?', maxLength: 2000, showIf: low },
        { id: 'quote', type: 'yesno', label: 'May we quote your answer on our website?', showIf: high },
        { id: 'used', type: 'multi', label: 'Which of these have you used?', options: opts('The shop', 'Delivery', 'Customer support', 'Returns'), other: true },
      ],
    },
    {
      id: 'p2',
      title: 'Staying in touch',
      items: [
        { id: 'contact', type: 'yesno', label: 'May we contact you about your answers?' },
        { id: 'email', type: 'email', label: 'Your email', required: true, showIf: { all: [{ q: 'contact', op: 'is', v: 'yes' }] } },
      ],
    },
  ], 'Thank you for your feedback.')
}

function job(): FormDoc {
  return form('Job application', 'Apply for a role with us. It takes about ten minutes.', [
    {
      id: 'p1',
      title: 'About you',
      items: [
        { id: 'name', type: 'text', label: 'Full name', required: true, maxLength: 120 },
        { id: 'email', type: 'email', label: 'Email', required: true },
        { id: 'phone', type: 'phone', label: 'Phone' },
        { id: 'link', type: 'url', label: 'Portfolio, LinkedIn or personal website' },
      ],
    },
    {
      id: 'p2',
      title: 'The role',
      items: [
        { id: 'role', type: 'dropdown', label: 'Which role are you applying for?', required: true, options: opts('Software engineer', 'Product designer', 'Customer success', 'Operations') },
        { id: 'years', type: 'number', label: 'Years of relevant experience', min: 0, max: 60 },
        { id: 'start', type: 'date', label: 'Earliest start date' },
        { id: 'remote', type: 'choice', label: 'Where would you like to work?', required: true, options: opts('In the office', 'Remote', 'A mix of both') },
        { id: 'why', type: 'paragraph', label: 'Why do you want this role?', required: true, maxLength: 4000 },
      ],
    },
    {
      id: 'p3',
      title: 'Last step',
      items: [
        { id: 'heard', type: 'choice', label: 'How did you hear about us?', options: opts('A job board', 'A friend', 'Social media'), other: true },
        { id: 'ok', type: 'consent', label: 'I agree that my answers are kept for this application and deleted after twelve months.', required: true },
      ],
    },
  ], 'Thank you for applying. We will be in touch within two weeks.')
}

function order(): FormDoc {
  const delivery = { all: [{ q: 'how', op: 'is' as const, v: 'o2' }] }
  return form('Order form', 'Place your order below. We confirm every order by email before we charge anything.', [
    {
      id: 'p1',
      title: 'Your order',
      items: [
        { id: 'product', type: 'dropdown', label: 'Product', required: true, options: opts('Coffee beans, 250 g', 'Coffee beans, 1 kg', 'Tea sampler', 'Gift box') },
        { id: 'qty', type: 'number', label: 'Quantity', required: true, min: 1, max: 50 },
        { id: 'how', type: 'choice', label: 'Pick-up or delivery?', required: true, options: opts('Pick-up', 'Delivery') },
        { id: 'address', type: 'paragraph', label: 'Delivery address', required: true, maxLength: 500, showIf: delivery },
        { id: 'when', type: 'date', label: 'Preferred date', required: true },
      ],
    },
    {
      id: 'p2',
      title: 'Your details',
      items: [
        { id: 'name', type: 'text', label: 'Name', required: true, maxLength: 120 },
        { id: 'email', type: 'email', label: 'Email', required: true },
        { id: 'phone', type: 'phone', label: 'Phone', help: 'In case we need to reach you about the order.' },
        { id: 'note', type: 'paragraph', label: 'Notes for us', maxLength: 1000 },
      ],
    },
  ], 'Thank you. Your order is in; we will confirm it by email.')
}

function quiz(): FormDoc {
  const doc = form('General knowledge quiz', 'Five questions, eight points. Your score is worked out when the quiz is marked.', [{
    id: 'p1',
    items: [
      { id: 'name', type: 'text', label: 'Your name', required: true, maxLength: 120 },
      { id: 'planet', type: 'choice', label: 'Which planet is closest to the Sun?', required: true, options: opts('Venus', 'Mercury', 'Mars', 'Earth'), points: 1, correct: ['o2'] },
      { id: 'primes', type: 'multi', label: 'Which of these are prime numbers?', help: 'Choose every one that is.', required: true, options: opts('2', '9', '11', '15', '17'), points: 2, correct: ['o1', 'o3', 'o5'] },
      { id: 'capital', type: 'text', label: 'What is the capital of Australia?', required: true, maxLength: 120, points: 2, correct: ['Canberra'] },
      { id: 'water', type: 'number', label: 'At how many degrees Celsius does water boil at sea level?', required: true, points: 1, correct: ['100'] },
      { id: 'author', type: 'dropdown', label: 'Who wrote "Pride and Prejudice"?', required: true, options: opts('Charlotte Brontë', 'Jane Austen', 'George Eliot', 'Mary Shelley'), points: 2, correct: ['o2'] },
    ],
  }], 'Thank you. Your answers are in.')
  doc.quiz = { on: true, feedback: false }
  return doc
}

function intake(): FormDoc {
  const meds = { all: [{ q: 'takes', op: 'is' as const, v: 'yes' }] }
  return form('Health intake and consent', 'Please complete this before your first appointment.', [
    {
      id: 'p1',
      title: 'About you',
      items: [
        { id: 'privacy', type: 'note', label: 'Your answers are sealed on this device before they leave it. Only the clinic\'s own copy of this form can open them, not whoever passes the file on.' },
        { id: 'name', type: 'text', label: 'Full name', required: true, maxLength: 120 },
        { id: 'born', type: 'date', label: 'Date of birth', required: true },
        { id: 'phone', type: 'phone', label: 'Phone', required: true },
        { id: 'emergency', type: 'text', label: 'Emergency contact: name and phone', maxLength: 200 },
      ],
    },
    {
      id: 'p2',
      title: 'Your health',
      items: [
        { id: 'reason', type: 'paragraph', label: 'What brings you in?', required: true, maxLength: 4000 },
        { id: 'conditions', type: 'multi', label: 'Do you have any of these conditions?', options: opts('Asthma', 'Diabetes', 'Heart condition', 'High blood pressure', 'None of these'), other: true },
        { id: 'allergies', type: 'paragraph', label: 'Allergies, including to medicines', maxLength: 2000 },
        { id: 'takes', type: 'yesno', label: 'Are you currently taking any medication?', required: true },
        { id: 'meds', type: 'paragraph', label: 'Which medication, and how much?', required: true, maxLength: 2000, showIf: meds },
        { id: 'pain', type: 'scale', label: 'How much pain are you in today?', min: 0, max: 10, minLabel: 'None', maxLabel: 'Worst imaginable' },
      ],
    },
    {
      id: 'p3',
      title: 'Consent',
      items: [
        { id: 'consent', type: 'consent', label: 'I consent to assessment and treatment, and confirm that what I have written is true to the best of my knowledge.', required: true },
        { id: 'records', type: 'consent', label: 'I agree that my answers are kept in my clinical record.', required: true },
      ],
    },
  ], 'Thank you. Your answers are sealed; only the clinic can open them.')
}

function course(): FormDoc {
  return form('Course evaluation', 'Tell us how the course went. Answers are anonymous unless you choose to add your name.', [{
    id: 'p1',
    items: [
      {
        id: 'grid', type: 'matrix', label: 'How much do you agree with each statement?', required: true,
        rows: [
          { id: 'r1', label: 'The goals of the course were clear' },
          { id: 'r2', label: 'The material was well organised' },
          { id: 'r3', label: 'The pace was right for me' },
          { id: 'r4', label: 'I could get help when I needed it' },
        ],
        options: opts('Disagree', 'Somewhat disagree', 'Neutral', 'Somewhat agree', 'Agree'),
      },
      { id: 'overall', type: 'rating', label: 'Overall, how would you rate the course?', required: true, max: 5 },
      { id: 'best', type: 'paragraph', label: 'What worked best?', maxLength: 2000 },
      { id: 'change', type: 'paragraph', label: 'What one thing would you change?', maxLength: 2000 },
      { id: 'again', type: 'yesno', label: 'Would you recommend this course to others?' },
      { id: 'name', type: 'text', label: 'Your name (optional)', maxLength: 120 },
    ],
  }], 'Thank you for helping us improve the course.')
}

// ───────────────────────────────────────────────────────────── the list

/** In gallery order. The picnic is the form a fresh shell opens with. */
export const TEMPLATES: readonly Template[] = [
  { id: 'rsvp', make: () => fresh(rsvp()) },
  { id: 'feedback', make: () => fresh(feedback()) },
  { id: 'job', make: () => fresh(job()) },
  { id: 'order', make: () => fresh(order()) },
  { id: 'quiz', make: () => fresh(quiz()) },
  { id: 'intake', make: () => fresh(intake()) },
  { id: 'course', make: () => fresh(course()) },
  { id: 'picnic', make: () => fresh(starterDoc()) },
]
