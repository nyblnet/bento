#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The composer's formatting commands (talk/src/format.ts), text in → text out.
//
//   node scripts/test-talk-composer.ts
//
// Each command writes talk's own markdown around a selection, and each result
// is parsed back through md.ts: the rig holds that what the toolbar writes is
// what the reader is then shown (bold is drawn bold, a block is a block), that
// a command applied twice gives the text back, that it only ever adds or
// takes away MARKS (2,000 seeded texts and selections: nothing anyone wrote
// is lost or changed), and that the keys are the ones the help card names
// and none the talk already answers to (⌘S, ⌘K).
//
// Mutations, each applied alone and judged by this rig's exit code
// (2026-12-21): format.ts around() and wrapped() without the odd-run test for
// `*` → "italic inside bold…" and "bold text selected with its marks…" go red
// (bold is taken for italic and stripped); inline() wrapping `sel` instead of
// lead + core + trail → "spaces stay outside" goes red (md.ts reads `** it **`
// as nothing it draws bold); block() with `before` always '' → the two
// mid-line block rows go red.

import { applyFormat, editedText, formatForKey, FORMATS, type FormatId } from '../talk/src/format.ts'
import { parse, type Inline, type Block } from '../talk/src/md.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const j = (v: unknown): string => JSON.stringify(v)
const kinds = (ns: Inline[]): string => ns.map((n) => ('c' in n ? `${n.t}(${kinds(n.c)})` : n.t)).join(' ')
const shape = (bs: Block[]): string => bs.map((b) => (b.t === 'pre' ? 'pre' : `${b.t}[${kinds(b.c)}]`)).join(' ')

/** Run a command on `src`, where `[` and `]` mark the selection (or `|` a caret). */
function run(src: string, id: FormatId): { text: string; sel: string; caret: string } {
  const caret = src.indexOf('|')
  let value: string, a: number, b: number
  if (caret >= 0) { value = src.slice(0, caret) + src.slice(caret + 1); a = b = caret }
  else { a = src.indexOf('['); b = src.indexOf(']') - 1; value = src.replace('[', '').replace(']', '') }
  const e = applyFormat(value, a, b, id)
  const text = editedText(value, e)
  return { text, sel: text.slice(e.selStart, e.selEnd), caret: text.slice(0, e.selStart) + '|' + text.slice(e.selEnd) }
}

console.log('bento/talk — the composer\'s formatting\n')

// ---- each command, and what the reader is shown ------------------------------------
const cases: Array<[FormatId, string, string, string, string]> = [
  // id, input with selection, text written, the selection after, what md.ts draws
  ['bold', 'make [this] loud', 'make **this** loud', 'this', 'p[text b(text) text]'],
  ['italic', 'make [this] lean', 'make *this* lean', 'this', 'p[text i(text) text]'],
  ['strike', 'make [this] gone', 'make ~~this~~ gone', 'this', 'p[text s(text) text]'],
  ['code', 'run [npm ci] now', 'run `npm ci` now', 'npm ci', 'p[text code text]'],
  ['bold', 'say[ it ]out', 'say **it** out', 'it', 'p[text b(text) text]'],
]
for (const [id, src, want, sel, drawn] of cases) {
  const r = run(src, id)
  ok(r.text === want && r.sel === sel && shape(parse(r.text)) === drawn,
    `${id}: ${j(src)} → ${j(r.text)}, ${j(r.sel)} still selected, drawn ${shape(parse(r.text))}`)
}
ok(run('say[ it ]out', 'bold').text === 'say **it** out', 'spaces stay outside the marks (md.ts needs an opener to touch its word)')

// an empty selection: the marks, the caret between them; the same key again takes them away
for (const id of ['bold', 'italic', 'strike', 'code'] as const) {
  const r = run('hi |', id)
  const back = run(r.caret, id)
  ok(back.text === 'hi ' && back.caret === 'hi |', `${id}: a caret gets an empty pair (${j(r.caret)}) and the key again takes it back`)
}

// toggles: twice is the text it started from, and so is the marked text selected whole
for (const id of ['bold', 'italic', 'strike', 'code'] as const) {
  const once = run('a [word] b', id)
  const at = once.text.indexOf(once.sel)
  const again = applyFormat(once.text, at, at + once.sel.length, id)
  ok(editedText(once.text, again) === 'a word b', `${id} twice is no ${id} (${j(once.text)})`)
  const m = once.text.slice(2, at)
  const whole = applyFormat(once.text, 2, at + once.sel.length + m.length, id)
  ok(editedText(once.text, whole) === 'a word b', `${id} with its marks selected takes them off`)
}
// italic and bold are told apart by the run of stars, as md.ts tells them apart
ok(run('**[x]**', 'italic').text === '***x***' && shape(parse('***x***')) === 'p[b(i(text))]', 'italic inside bold adds a star and reads as both')
ok(run('***[x]***', 'italic').text === '**x**', 'italic off inside bold leaves the bold')
ok(run('***[x]***', 'bold').text === '*x*', 'bold off inside italic leaves the italic')
ok(run('[**x**]', 'italic').text === '***x***', 'bold text selected with its marks is not taken for italic')

// inline code cannot hold a backtick: a block can
const tick = run('[a `b` c]', 'code')
ok(tick.text === '```\na `b` c\n```' && shape(parse(tick.text)) === 'pre', `code around a backtick becomes a block (${j(tick.text)})`)

// several lines: each line its own mark, a list marker kept in front
const multi = run('[- one\n- two\n\nthree]', 'bold')
ok(multi.text === '- **one**\n- **two**\n\n**three**' && shape(parse(multi.text)) === 'li[b(text)] li[b(text)] p[b(text)]',
  `bold over three lines marks each (${j(multi.text)})`)
const unmulti = applyFormat(multi.text, 0, multi.text.length, 'bold')
ok(editedText(multi.text, unmulti) === '- one\n- two\n\nthree', 'and again takes each off')

// ---- blocks ------------------------------------------------------------------------
const blk = run('look: [x = 1\ny = 2]', 'codeblock')
ok(blk.text === 'look: \n```\nx = 1\ny = 2\n```' && blk.sel === 'x = 1\ny = 2' && shape(parse(blk.text)) === 'p[text] pre',
  `a block started mid-line puts its fences on lines of their own (${j(blk.text)})`)
const empty = run('|', 'codeblock')
ok(empty.text === '```\n\n```' && empty.caret === '```\n|\n```', 'an empty block puts the caret inside it')
const before = run('a|b', 'codeblock')
ok(before.text === 'a\n```\n\n```\nb' && parse(before.text).some((b) => b.t === 'pre'), `a block at a caret mid-line closes on its own line too (${j(before.text)})`)
ok(run('[```\nk\n```]', 'codeblock').text === 'k', 'a whole block selected comes out of its fences')
// pressed twice, as a toolbar is: the second press has what the first left
// selected (the block's text, not its fences) and must take the block away,
// not fence it again inside itself
{
  for (const src of ['[x = 1]', 'look: [x = 1\ny = 2]', 'a [b] c']) {
    const value = src.replace('[', '').replace(']', '')
    const e1 = applyFormat(value, src.indexOf('['), src.indexOf(']') - 1, 'codeblock')
    const once = editedText(value, e1)
    const e2 = applyFormat(once, e1.selStart, e1.selEnd, 'codeblock')
    const twice = editedText(once, e2)
    ok(!twice.includes('```') && twice.replace(/\s/g, '') === value.replace(/\s/g, '') && twice.slice(e2.selStart, e2.selEnd) === once.slice(e1.selStart, e1.selEnd),
      `code block pressed twice on ${j(src)} takes the fences away again (${j(once)} → ${j(twice)})`)
  }
  const inner = run('```js\n[x]\n```', 'codeblock')
  ok(inner.text === 'x', `the text of a block with a language, selected, comes out of its fences (${j(inner.text)})`)
  const fake = run('```\n[a\n```\nb]\n```', 'codeblock')
  ok(fake.text.split('\n').filter((l) => /^```/.test(l)).length > 2, `a selection that itself holds a closing fence is not taken for a block's text (${j(fake.text)})`)
}

const q = run('first\nse[cond\nthi]rd', 'quote')
ok(q.text === 'first\n> second\n> third' && shape(parse(q.text)) === 'p[text] quote[text] quote[text]', `quote takes every line the selection touches (${j(q.text)})`)
ok(editedText(q.text, applyFormat(q.text, 7, q.text.length, 'quote')) === 'first\nsecond\nthird', 'and again unquotes them')
const l = run('milk\n\neggs|', 'list')
ok(l.text === 'milk\n\n- eggs' && l.caret === 'milk\n\n- eggs|', `list at a caret makes its line an item, the caret keeps its place (${j(l.caret)})`)
const ls = run('[milk\n\neggs]', 'list')
ok(ls.text === '- milk\n\n- eggs' && shape(parse(ls.text)) === 'li[text] li[text]', 'list over lines leaves a blank line blank')
ok(run('|', 'list').caret === '- |', 'list on an empty box starts an item')
ok(run('- a|', 'list').caret === 'a|', 'list on an item takes the marker off')
ok(run('[line\n]next', 'quote').text === '> line\nnext', 'a selection ending at a line start does not take that line')

// ---- what someone wrote is never changed, only marked -----------------------------
const hostile = '<img src=x onerror=alert(1)> javascript:alert(1) [x](javascript:y)'
for (const id of FORMATS.map((f) => f.id)) {
  const r = applyFormat(hostile, 0, hostile.length, id)
  const text = editedText(hostile, r)
  const bs = parse(text)
  const links: string[] = []
  const walk = (ns: Inline[]): void => { for (const n of ns) { if (n.t === 'link') links.push(n.href); else if ('c' in n) walk(n.c) } }
  for (const b of bs) if (b.t !== 'pre') walk(b.c)
  ok(text.includes(hostile) && links.length === 0, `${id} around hostile text keeps it exactly and makes no link (${j(text)})`)
}

// seeded: any text, any selection, any command — only marks come or go
let seed = 0x7a1c
const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
const ALPHA = 'ab *_~`>-\n\\<é😀'
const strip = (s: string): string => s.replace(/[*~`>\-\s]/g, '')
let bad = ''
for (let n = 0; n < 2000 && !bad; n++) {
  const len = Math.floor(rnd() * 24)
  let s = ''
  for (let i = 0; i < len; i++) s += ALPHA[Math.floor(rnd() * ALPHA.length)]
  const a = Math.floor(rnd() * (s.length + 1))
  const b = a + Math.floor(rnd() * (s.length - a + 1))
  const id = FORMATS[Math.floor(rnd() * FORMATS.length)].id
  const e = applyFormat(s, a, b, id)
  const out = editedText(s, e)
  if (strip(out) !== strip(s)) bad = `${id} ${j(s)} [${a},${b}) → ${j(out)}`
  else if (!(e.selStart >= 0 && e.selStart <= e.selEnd && e.selEnd <= out.length)) bad = `selection out of range: ${id} ${j(s)} → ${e.selStart},${e.selEnd}`
}
ok(!bad, `2,000 seeded texts and selections: only marks come or go, and the selection stays in the text${bad ? ' — ' + bad : ''}`)

// ---- the keys ------------------------------------------------------------------------
const key = (code: string, shiftKey = false, altKey = false, mod = true, k = code.replace(/^Key/, '').toLowerCase().replace(/^digit/, '')) => formatForKey({ key: k, code, shiftKey, altKey }, mod)
ok(key('KeyB') === 'bold' && key('KeyI') === 'italic' && key('KeyX', true) === 'strike' && key('KeyE') === 'code'
  && key('KeyE', true) === 'codeblock' && key('Digit9', true) === 'quote' && key('Digit8', true) === 'list',
  '⌘B ⌘I ⌘⇧X ⌘E ⌘⇧E ⌘⇧9 ⌘⇧8 are the seven commands')
ok(key('KeyB', false, false, false) === undefined && key('KeyB', false, true) === undefined && key('KeyX') === undefined,
  'no modifier, Alt (AltGr types letters), or ⌘X (cut) is not a command')
ok(key('KeyS') === undefined && key('KeyK') === undefined && key('KeyZ') === undefined && key('KeyC') === undefined && key('KeyV') === undefined,
  'save, search, undo, copy and paste stay theirs')
ok(new Set(FORMATS.map((f) => f.code + f.shift)).size === FORMATS.length, 'no two commands share a key')
// the letter the layout types decides, not where the key is: Dvorak's B is on
// the US N key, and the key there types B; a Cyrillic layout types no Latin
// letter, so there the key's place decides
ok(formatForKey({ key: 'b', code: 'KeyN', shiftKey: false, altKey: false }, true) === 'bold'
  && formatForKey({ key: 'x', code: 'KeyB', shiftKey: false, altKey: false }, true) === undefined,
  'a letter is the letter the layout types (Dvorak ⌘B is bold, the US B key typing x is not)')
// Dvorak types `.` on the US E key, `,` on W and `'` on Q: ⌘. is not code
ok(formatForKey({ key: '.', code: 'KeyE', shiftKey: false, altKey: false }, true) === undefined
  && formatForKey({ key: '>', code: 'KeyE', shiftKey: true, altKey: false }, true) === undefined
  && formatForKey({ key: ',', code: 'KeyB', shiftKey: false, altKey: false }, true) === undefined,
  'a letter key that types punctuation on this layout (Dvorak ⌘.) is no command')
ok(formatForKey({ key: 'и', code: 'KeyB', shiftKey: false, altKey: false }, true) === 'bold'
  && formatForKey({ key: '(', code: 'Digit9', shiftKey: true, altKey: false }, true) === 'quote',
  'a key with no Latin letter, and a digit under Shift, go by the key\'s place')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
