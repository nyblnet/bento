// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What a fresh shell opens with: a small, real form that shows what the app
// does by being one.
//
// An event sign-up over two pages: a required choice, two follow-ups that only
// appear for people who are coming (logic is data, model.ts rule 3), a scale
// and a free paragraph. The ids are fixed and readable so a rig, a script or a
// person reading the JSON can name a question; the docId is fresh every time,
// because each opened starter is somebody's own new form.

import { emptyDoc, type FormDoc } from './model.ts'

export function starterDoc(): FormDoc {
  const doc = emptyDoc('Team picnic sign-up')
  doc.description = 'Saturday 14 June, from noon, at the lake. Tell us whether you are coming so we know how much to bring.'
  const coming = { all: [{ q: 'q-coming', op: 'is' as const, v: 'o-yes' }] }
  doc.pages = [
    {
      id: 'p-you',
      title: 'About you',
      items: [
        {
          id: 'n-intro', type: 'note',
          label: 'Two short pages. The second one only asks what applies to you.',
        },
        { id: 'q-name', type: 'text', label: 'Your name', required: true, maxLength: 120 },
        {
          id: 'q-coming', type: 'choice', label: 'Are you coming?', required: true,
          options: [
            { id: 'o-yes', label: 'Yes, I will be there' },
            { id: 'o-no', label: 'No, I cannot make it' },
            { id: 'o-maybe', label: 'Not sure yet' },
          ],
        },
        {
          id: 'q-guests', type: 'number', label: 'How many guests are you bringing?',
          help: 'Not counting yourself.', min: 0, max: 5, showIf: coming,
        },
        {
          id: 'q-food', type: 'multi', label: 'Anything we should know about food?',
          options: [
            { id: 'o-vegetarian', label: 'Vegetarian' },
            { id: 'o-vegan', label: 'Vegan' },
            { id: 'o-gluten', label: 'No gluten' },
            { id: 'o-nuts', label: 'No nuts' },
          ],
          showIf: coming,
        },
      ],
    },
    {
      id: 'p-more',
      title: 'One more thing',
      items: [
        {
          id: 'q-keen', type: 'scale', label: 'How much are you looking forward to it?',
          min: 1, max: 5, minLabel: 'Not much', maxLabel: 'A lot',
        },
        { id: 'q-note', type: 'paragraph', label: 'Anything else you want to tell us?', maxLength: 2000 },
      ],
    },
  ]
  doc.settings = { confirm: 'Thank you. Your answer is sealed: send it back to the organiser.', progress: true }
  return doc
}
