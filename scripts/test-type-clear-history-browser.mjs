#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// "Clear history…" in bento/type's version history: which deleted words are in the SAVED
// FILE before it, and which after. Two windows of one document, real keys and clicks, and
// a second person who types while the first clears.
//
//   npm --prefix type run build:single
//   node scripts/test-type-clear-history-browser.mjs
//
// PLAYWRIGHT_MODULE / CHROME_PATH: see scripts/lib/type-pair.mjs.
//
// Every "is gone" below is searched for in the same bytes that held the word before
// clearing, so a search that finds nothing at all is a red row, not a green one.
// Fault injection: leave `d.revisions = []` out of clearInFile (history.ts) → every "gone"
// row goes red; make it an ordinary (undoable) edit that restores history → the ⌘Z row.
import { readFileSync } from 'node:fs'
import { openPair, rig } from './lib/type-pair.mjs'

const { ok, run, done } = rig()
const NOTE = 'n1'
const w = await openPair([
  { id: 'p1', text: 'Kept opening. walrusword' },
  { id: 'p2', text: 'heronword' },
  { id: 'c1', kind: 'cell', text: 'otterword', cell: { table: 't1', cols: 2 } },
  { id: 'c2', kind: 'cell', text: 'kept cell', cell: { table: 't1', cols: 2 } },
  { id: 'p3', text: 'Kept with a note.', notes: [{ id: NOTE, at: 17 }] },
  { id: 'p4', text: 'Kept and badgerword', marks: [{ from: 9, to: 19, type: 'del', author: 'Ann', at: '2026-12-01T10:00:00.000Z', id: 's1' }] },
  { id: 'p5', text: 'Kept beside a comment. lynxword' },
  { id: 'p6', text: 'For the other person.' },
], {
  footnotes: { [NOTE]: 'Kept note.' },
  assets: { pic1: 'data:image/png;base64,iVBORw0KGgobentobeaver' },   // no paragraph shows it: a deleted picture
})
const { A, B } = w
for (const p of [A, B]) p.setDefaultTimeout(5000)   // without the command, fail soon
// a loaded document brings no comments (docclass.ts keepLiveHistory), so this one is made here
await A.evaluate((k1) => window.bento.store.commit((d) => { d.comments = { k1 } }), { id: 'k1', block: 'p5', from: 23, to: 31, quote: 'lynxword', messages: [{ id: 'm1', author: 'Ann', at: '2026-12-01T10:00:00.000Z', text: 'Is this right?' }] })
await w.settle()

const save = async (p) => {
  const [d] = await Promise.all([p.waitForEvent('download'), p.keyboard.press('ControlOrMeta+s')])
  return readFileSync(await d.path(), 'utf8')
}
const drawer = async (p) => {
  if (!(await p.locator('.t-hist').count())) await p.keyboard.press('ControlOrMeta+Alt+Shift+KeyH')
  await p.locator('.t-hist').waitFor({ timeout: 5000 })
}
const name = async (p, label) => {
  await drawer(p)
  await p.getByRole('button', { name: 'Name current version…' }).click()
  await p.keyboard.type(label)
  await p.keyboard.press('Enter')
  await p.waitForFunction((l) => window.bento.doc.revisions.some((r) => r.label === l), label, { timeout: 5000 })
  await p.keyboard.press('Escape')
}
/** Select [at,to) and press Backspace. */
const cut = async (id, at, to) => { await w.put(A, id, at, to); await A.keyboard.press('Backspace'); await A.waitForTimeout(120) }
const revisions = (p) => p.evaluate(() => window.bento.doc.revisions.length)
const DELETED = ['walrusword', 'heronword', 'otterword']
let before = '', cleared = ''

await run('before: a named version keeps what was deleted, and the file has it', async () => {
  await name(A, 'First draft'); await name(B, 'Their own')
  await cut('p1', 14, 24); await cut('p2', 0, 9); await cut('c1', 0, 9); await cut('p5', 23, 31)
  await w.settle()
  const text = (await w.body(A)).map((b) => b.text).join('\n')
  ok(!/walrusword|heronword|otterword|lynxword/.test(text), 'the words were deleted with the keyboard')
  ok(await revisions(A) === 1, 'one version is in the file')
  before = await save(A)
  for (const word of DELETED) ok(before.includes(word), `the saved file still holds "${word}"`)
})

await run('the command: the words of bento/spaces, a confirm, and Cancel', async () => {
  await drawer(A)
  const foot = () => A.locator('.t-hist-foot').innerText()
  ok(/History takes \d+ KB of this file\./.test(await foot()) && /Versions include text you have deleted\./.test(await foot()), 'the drawer says what the versions hold and how much they weigh')
  await A.getByRole('button', { name: 'Clear history…' }).click()
  ok(/The past text goes with them, including anything you deleted\. Save the file for it to take effect\./.test(await foot()), 'it warns before it does anything')
  const seen = await A.locator('.t-hist-clear').boundingBox()
  ok(seen && seen.width > 100 && seen.y >= 0 && seen.y + seen.height <= 900, 'the warning and its buttons are on the screen')
  await A.keyboard.press('Enter')   // the focus is on Cancel
  ok(await revisions(A) === 1 && await A.getByRole('button', { name: 'Clear history…' }).count() === 1, 'Enter on the default button cancels')
})

await run('cleared while the other person types', async () => {
  await w.put(B, 'p6', 21)
  const typing = B.keyboard.type(' They go on writing while the history goes.', { delay: 25 })
  await A.getByRole('button', { name: 'Clear history…' }).click()
  await A.locator('.t-hist-clear').getByRole('button', { name: 'Clear history', exact: true }).click()
  await typing
  await w.settle()
  ok(await revisions(A) === 0, 'no version is left')
  ok(await A.getByRole('button', { name: 'Clear history…' }).count() === 0 && await A.locator('.t-hist-row', { hasText: 'In the file' }).count() === 0, 'the drawer lists none and offers no clearing')
  ok((await w.body(A)).find((b) => b.id === 'p6').text.endsWith('while the history goes.') && await w.same(), 'what they typed is here, and both windows hold the same')
  ok(await revisions(B) === 1, 'their copy keeps its own versions')
  await A.keyboard.press('Escape')
})

await run('the saved file afterwards', async () => {
  cleared = await save(A)
  ok(/Kept opening\./.test(cleared) && /while the history goes/.test(cleared), 'the document is in it')
  for (const word of [...DELETED, 'First draft']) ok(!cleared.includes(word), `"${word}" is nowhere in it`)
  // what clearing does NOT take, as the PR and the DECISIONS entry say
  ok(cleared.includes('badgerword'), 'a deletion still waiting for Accept or Reject keeps its words')
  ok(cleared.includes('lynxword'), 'a comment keeps the words it was made on')
  ok(cleared.includes('bentobeaver'), 'the data of a deleted picture stays, as it does without any versions')
})

await run('it stays cleared', async () => {
  await w.put(A, 'p1', 13)
  await A.keyboard.type(' More')
  await A.keyboard.press('ControlOrMeta+z'); await A.keyboard.press('ControlOrMeta+z'); await A.keyboard.press('ControlOrMeta+z')
  await A.waitForTimeout(200)
  ok(await revisions(A) === 0, '⌘Z does not bring the versions back')
  // An undone deletion puts its own words back, as it should; so do this on the file.
  await A.evaluate((d) => window.bento.loadDoc(d), JSON.stringify({ ...JSON.parse(await A.evaluate(() => window.bento.serialize())), revisions: [{ id: 'r9', at: '2026-01-01T00:00:00.000Z', label: 'forged', body: [] }] }))
  ok(await revisions(A) === 0, 'a pasted copy does not bring any in')
})

await run('cleared, then a crash before the save', async () => {
  // a browser of its own: the older file, with its version, opened on another computer
  const ctx = await w.browser.newContext({ viewport: { width: 1440, height: 900 } })
  const url = A.url()
  await ctx.route(url, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: before }))
  const p = await ctx.newPage()
  p.setDefaultTimeout(5000)
  const boot = async () => { await p.goto(url); await p.waitForFunction(() => window.bento?.editor, null, { timeout: 20000 }) }
  await boot()
  ok(await revisions(p) === 1, 'the older file opens with its version')
  await w.put(p, 'p1', 0); await p.keyboard.type('Now '); await p.waitForTimeout(3500)   // a recovery copy WITH the version
  await drawer(p)
  await p.getByRole('button', { name: 'Clear history…' }).click()
  await p.locator('.t-hist-clear').getByRole('button', { name: 'Clear history', exact: true }).click()
  await p.waitForTimeout(400)       // sooner than the 2.5 s after which an edit is kept for recovery
  p.on('dialog', (d) => d.accept())
  await boot()
  ok(await revisions(p) === 1, 'the file on disk still has it')
  await p.locator('.t-recover').getByRole('button', { name: /^Restore/ }).click({ timeout: 8000 })
  await p.waitForTimeout(200)
  ok(await revisions(p) === 0, 'the recovered document has none')
  await ctx.close()
})

ok(w.errors.length === 0, `no errors in either window ${w.errors.join(' | ')}`)
await w.close()
done()
