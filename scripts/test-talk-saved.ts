#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: saved messages, reminders and links to a message, the rules
// without a screen (talk/src/later.ts).
//
//   node scripts/test-talk-saved.ts
//
// All of it is the reader's: kept in the browser by docId, never in the file.
// What this holds:
//
//   STORAGE   what comes back from storage is untrusted (another build, a hand
//             edit, a damaged profile): only well-formed entries survive, an
//             id can never reach an object's prototype, and the count is
//             capped, newest kept.
//   SAVE      save, unsave, the cap, and a reminder that saves its message.
//   REMIND    when "in 20 minutes / 1 hour / 3 hours / tomorrow at 9:00" comes
//             due, which reminders are due (one that came due while the file
//             was closed is due at once), earliest first, and the next one.
//   LINKS     `#m=<id>` is read strictly: anything else in a hash names nothing,
//             and an id a link cannot carry is not offered one.
//   WORDS     a reminder's line is filled in one pass: a peer's name or a
//             channel name that looks like a placeholder stays as written.
//
// Mutant (by hand, 2026-12-21, judged by exit code): in later.ts cleanSaved,
// assign into `{}` instead of `Object.create(null)` → the "__proto__" row goes
// red; in idFromHash, drop the `$` anchor → the LINKS rows for trailing junk
// go red; fillOnce replacing one name after another (as t() does) → the
// WORDS rows go red.

import {
  linkable, linkFor, idFromHash, cleanSaved, savedJson, isSaved, toggleSaved, unsave, setReminder,
  clearReminder, reminderOf, dueReminders, nextReminder, savedList, remindAt, fillOnce, MAX_SAVED, REMIND_CHOICES,
} from '../talk/src/later.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

console.log('bento/talk — saved, reminders, links\n')

// ---- STORAGE ------------------------------------------------------------------
ok(Object.keys(cleanSaved(null)).length === 0 && Object.keys(cleanSaved('x')).length === 0
  && Object.keys(cleanSaved({ items: [1, 2] })).length === 0 && Object.keys(cleanSaved({})).length === 0,
  'nothing stored, or something that is not a map, is nothing saved')
const raw = JSON.parse(JSON.stringify({
  v: 1,
  items: {
    m1: { at: 10 }, m2: { at: 20, remind: 30 }, m3: { at: 'soon' }, m4: { at: -1 }, m5: { at: 5, remind: 'later' },
    m6: null, '': { at: 1 }, ['x'.repeat(201)]: { at: 1 }, m7: { at: Infinity }, m8: { at: 7, remind: -5, extra: '<b>' },
  },
}).replace('"m1"', '"__proto__"'))
const s0 = cleanSaved(raw)
ok(Object.keys(s0).sort().join() === '__proto__,m2,m5,m8', `only well-formed entries survive (${Object.keys(s0).sort().join()})`)
ok(Object.getPrototypeOf(s0) === null && Object.hasOwn(s0, '__proto__') && ({} as Record<string, unknown>).at === undefined
  && isSaved(s0, '__proto__') && !isSaved(s0, 'toString') && !isSaved(s0, 'constructor'),
  'an id named "__proto__" is an ordinary entry, and no inherited name counts as saved')
ok(s0.m5.remind === undefined && s0.m8.remind === undefined && !('extra' in s0.m8) && s0.m2.remind === 30,
  'a reminder that is not a time is dropped, the save kept; unknown fields go')
const many: Record<string, { at: number }> = {}
for (let i = 0; i < MAX_SAVED + 40; i++) many['m' + i] = { at: i }
const capped = cleanSaved({ items: many })
ok(Object.keys(capped).length === MAX_SAVED && isSaved(capped, 'm' + (MAX_SAVED + 39)) && !isSaved(capped, 'm0'),
  `at most ${MAX_SAVED} come back, the newest saved kept`)
ok(JSON.stringify(cleanSaved(JSON.parse(JSON.stringify(savedJson(s0))))) === JSON.stringify(s0), 'what is written reads back the same')

// ---- SAVE -----------------------------------------------------------------------
const s = cleanSaved(null)
ok(toggleSaved(s, 'mA', 100) === 'saved' && isSaved(s, 'mA') && s.mA.at === 100, 'save keeps the id and when')
ok(toggleSaved(s, 'mA', 200) === 'unsaved' && !isSaved(s, 'mA'), 'saving again unsaves')
toggleSaved(s, 'mA', 300); toggleSaved(s, 'mB', 400)
ok(savedList(s).map((x) => x.id).join() === 'mB,mA', 'the list is newest saved first')
const full = cleanSaved({ items: Object.fromEntries(Array.from({ length: MAX_SAVED }, (_, i) => ['m' + i, { at: i }])) })
ok(toggleSaved(full, 'mNew', 1) === 'full' && !isSaved(full, 'mNew'), 'a full list refuses one more')
ok(!setReminder(full, 'mNew2', 50, 1) && !isSaved(full, 'mNew2') && setReminder(full, 'm4', 50, 1),
  'and a reminder that would need room, but not one on a message already saved')
ok(toggleSaved(full, 'm3', 1) === 'unsaved' && toggleSaved(full, 'mNew', 1) === 'saved', 'a full list still unsaves, which makes room')

// ---- REMIND ---------------------------------------------------------------------
const r = cleanSaved(null)
ok(setReminder(r, 'mC', 5000, 10) && isSaved(r, 'mC') && reminderOf(r, 'mC') === 5000, 'a reminder saves its message')
ok(!setReminder(r, 'mC', NaN, 10) && reminderOf(r, 'mC') === 5000, 'a time that is not one is refused')
setReminder(r, 'mD', 3000, 10)
setReminder(r, 'mE', 9000, 10)
toggleSaved(r, 'mF', 11)
ok(nextReminder(r) === 3000, 'the next reminder is the earliest')
ok(dueReminders(r, 2999).length === 0 && dueReminders(r, 3000).join() === 'mD', 'a reminder is due at its time and not before')
ok(dueReminders(r, 1e12).join() === 'mD,mC,mE', 'long overdue (the file was closed) they are all due, earliest first')
clearReminder(r, 'mD')
ok(isSaved(r, 'mD') && reminderOf(r, 'mD') === undefined && nextReminder(r) === 5000, 'a fired or cancelled reminder leaves the message saved')
unsave(r, 'mC')
ok(reminderOf(r, 'mC') === undefined && dueReminders(r, 1e12).join() === 'mE', 'unsaving drops its reminder')
ok(nextReminder(cleanSaved(null)) === undefined, 'with no reminder there is nothing to wait for')
clearReminder(r, 'mNotSaved')
ok(!isSaved(r, 'mNotSaved'), 'cancelling a reminder of an unsaved message saves nothing')

const at = new Date(2026, 11, 21, 23, 50).getTime()
ok(remindAt('m20', at) - at === 20 * 60_000 && remindAt('h1', at) - at === 3_600_000 && remindAt('h3', at) - at === 3 * 3_600_000,
  '20 minutes, 1 hour and 3 hours are that long from now')
const tom = new Date(remindAt('tomorrow', at))
ok(tom.getFullYear() === 2026 && tom.getMonth() === 11 && tom.getDate() === 22 && tom.getHours() === 9 && tom.getMinutes() === 0,
  `tomorrow is 9:00 on the next day, in the reader's time zone (${tom.toString()})`)
const ny = new Date(remindAt('tomorrow', new Date(2026, 11, 31, 8, 0).getTime()))
ok(ny.getFullYear() === 2027 && ny.getMonth() === 0 && ny.getDate() === 1 && ny.getHours() === 9, 'including across a year, even early in the morning')
ok(REMIND_CHOICES.join() === 'm20,h1,h3,tomorrow', 'the choices offered are the four the menu lists')

// ---- LINKS ----------------------------------------------------------------------
ok(linkFor('mab12cd34ef56gh') === '#m=mab12cd34ef56gh' && linkFor('m-starter-1') === '#m=m-starter-1', 'a minted id and a starter id get a link')
ok(linkFor('m<1>') === null && linkFor('a b') === null && linkFor('') === null && linkFor('x'.repeat(65)) === null && !linkable('m/1'),
  'an id a link cannot carry exactly is not offered one')
ok(idFromHash('#m=mab12cd34ef56gh') === 'mab12cd34ef56gh' && idFromHash('#m=m-starter-1') === 'm-starter-1', 'a link names its message')
for (const bad of ['', '#', '#m=', 'm=mab', '#m=mab&x=1', '#m=mab/../x', '#m=%3Cimg%3E', '#m=<img>', '#M=mab', '#mm=mab', '#m=mab ', ' #m=mab', '#m=' + 'x'.repeat(65), '#m=mab\n', '#m=__proto__x?'])
  ok(idFromHash(bad) === null, `the hash ${JSON.stringify(bad)} names nothing`)

// ---- WORDS ----------------------------------------------------------------------
const line = 'Reminder: {name} in #{channel}: “{text}”'
ok(fillOnce(line, { name: 'Ana', channel: 'notes', text: 'hi' }) === 'Reminder: Ana in #notes: “hi”', 'a reminder line is filled in')
ok(fillOnce(line, { name: 'Ana {text}', channel: '{name}', text: 'secret {channel}' }) === 'Reminder: Ana {text} in #{name}: “secret {channel}”',
  'a name, a channel or words that look like a placeholder stay as they were written')
ok(fillOnce('{a} {b} {c}', { a: '$&', b: '$1' }) === '$& $1 {c}', 'a value is never a replacement pattern, and a missing one is left alone')
ok(fillOnce('{__proto__}{toString}', {}) === '{__proto__}{toString}', 'no inherited name is a value')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
