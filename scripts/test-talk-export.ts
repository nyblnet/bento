#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk's Markdown export: the document it writes, and what a peer's
// text cannot do to it.
//
//   node scripts/test-talk-export.ts
//
//   STRUCTURE    a fixed talk with fixed timestamps exports to exactly the
//                expected string: title, channels, topics, UTC day headings,
//                `#### Name · HH:MM`, reply quotes, "(edited)",
//                reactions, files named and not linked, pins.
//   SAME BYTES   the same string under two time zones and two locales (this
//                file re-runs itself as a child process under each; the child
//                reports its zone's offset, so the row cannot pass because the
//                zone was never applied).
//   FILTERS      one channel, `since`, and a reply whose parent is gone.
//   HOSTILE      a message of `# not a channel`, an unclosed fence followed by
//                another message, a display name that is a link, a topic with
//                a newline and `## fake`, a title with a closing script tag,
//                and more of the kind. Each export is PARSED BACK by the
//                scanner below (headings behind any quote or list mark, setext
//                underlines, fences by CommonMark's rule, HTML block starts,
//                live `[`), and the headings found must be exactly the real
//                channels and days.
//   TIMES        message, edit and pin times a Date cannot hold (1e300,
//                -1e300, just past 8.64e15) export under "No date" with no
//                clock and parse back to the real structure; a time before
//                1970 is dated, as the view dates it, and the very edges a
//                Date holds (±8.64e15) are headed by their whole day.
//   POLLS        a poll prints its question, each option with its count and
//                how many voted, in exactly the expected lines; options that
//                try to be headings, author lines, links, HTML, tables or
//                fences are one escaped line each, and parse back to nothing.
//   FUZZ         2,000 seeded talks built from the hostile alphabet, each
//                parsed back the same way.
//   FORWARDS     a forward is its comment, one `> Forwarded from …` line and
//                the forwarded text, never the fallback twice; a hostile
//                forwarded name, channel name and text parse back to the
//                real headings and authors.
//
// The scanner is written here, apart from talk/src/export.ts, and is stricter
// than a renderer: a heading inside a quote counts, and a fence counts only at
// the top level.
//
// MUTANT (applied by hand, 2026-11-30, judged by exit code): in
// talk/src/export.ts bodyLine(), delete `.replace(LEAD, '$1\\#')` → 9 rows go
// red, first "a message of `# not a channel` adds no heading", and "a message
// cannot write an author's line" among them.

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { toMarkdown, line, body } from '../talk/src/export.ts'
import { emptyDoc, addChannel, renameChannel, deleteChannel, post, createPoll, vote, editMessage, GENERAL, type TalkDoc, type Message } from '../talk/src/model.ts'
import { forwardMessage } from '../talk/src/forward.ts'

const at = (d: number, h: number, m: number): number => Date.UTC(2026, 10, d, h, m)

/** The fixed talk. Its first two messages straddle UTC midnight, which is
 *  where a local-time export would put the day heading somewhere else. */
function fixed(): TalkDoc {
  const d = emptyDoc('Launch plan')
  d.docId = 'd-fixed'
  const g = d.channels[0]
  g.topic = 'Daily notes'
  const msg = (id: string, name: string, when: number, text: string, more: Partial<Message> = {}): Message =>
    ({ id, by: 'u-' + name.toLowerCase(), name, at: when, text, ...more })
  g.messages = [
    msg('m1', 'Ana', at(29, 23, 58), 'Shipping **today**.\n- one\n- two'),
    msg('m2', 'Ben', at(30, 0, 5), 'Agreed @Ana', { re: 'm1', edited: at(30, 0, 9), mentions: ['u-ana'] }),
    msg('m3', 'Ana', at(30, 0, 6), 'what did it say?', { re: 'm-gone' }),
    msg('m4', 'Ben', at(30, 9, 30), 'like this:\n```js\nconst a = 1\n```'),
  ]
  const r = addChannel(d, 'reviews')!
  r.id = 'c-reviews'
  r.messages = [
    msg('m5', 'Ana', at(30, 10, 0), 'The quarterly numbers are in, and they are a good deal better than anyone in the room expected them to be.'),
    msg('m6', 'Ben', at(30, 10, 1), 'good', { re: 'm5' }),
  ]
  d.reacts = { 'm2 👍 u-ana': 1, 'm2 🎉 u-ana': 2, 'm2 👍 u-cy': 3 }
  return d
}

const EXPECTED = `# Launch plan

## #general

*Daily notes*

### Sunday, 2026-11-29

#### Ana · 23:58

Shipping **today**.
- one
- two

### Monday, 2026-11-30

#### Ben · 00:05 (edited)

> Ana: Shipping today. one two

Agreed @Ana

👍 2 · 🎉 1

#### Ana · 00:06

> (a deleted message)

what did it say?

#### Ben · 09:30

like this:
\`\`\`js
const a = 1
\`\`\`

## #reviews

### Monday, 2026-11-30

#### Ana · 10:00

The quarterly numbers are in, and they are a good deal better than anyone in the room expected them to be.

#### Ben · 10:01

> Ana: The quarterly numbers are in, and they are a good deal better than anyone in the…

good
`

// The child half of SAME BYTES: print the export and what zone this process is in.
if (process.argv[2] === '--print') {
  const off = new Date(at(29, 23, 58)).getTimezoneOffset()
  process.stdout.write(JSON.stringify({ off, locale: new Intl.DateTimeFormat().resolvedOptions().locale, md: toMarkdown(fixed()) }))
  process.exit(0)
}

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

// ───────────────────────────────────────────────────────── the scanner
//
// What a Markdown reader would make of an export, as far as structure goes.

interface Scan { headings: string[]; authors: string[]; html: number; openFence: boolean; liveBrackets: number; cr: boolean }

/** every mark a heading can sit behind */
const strip = (l: string): string => {
  let s = l
  for (;;) {
    const next = s.replace(/^[ \t]*(?:>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))/, '')
    if (next === s) return s.replace(/^[ \t]+/, '')
    s = next
  }
}

/** `[` a reader would act on in one line: not escaped, not in a code span */
function liveIn(l: string, ch: string): number {
  let n = 0
  for (let i = 0; i < l.length;) {
    if (l[i] === '\\') { i += 2; continue }
    if (l[i] === '`') {
      let k = 1
      while (l[i + k] === '`') k++
      let close = -1
      for (let j = i + k; j < l.length;) {
        if (l[j] !== '`') { j++; continue }
        let m = 1
        while (l[j + m] === '`') m++
        if (m === k) { close = j; break }
        j += m
      }
      // a run with no partner on its line could pair with a later line: count it
      if (close < 0) { n++; i += k } else i = close + k
      continue
    }
    if (l[i] === ch) n++
    i++
  }
  return n
}

function scan(md: string): Scan {
  const out: Scan = { headings: [], authors: [], html: 0, openFence: false, liveBrackets: 0, cr: md.includes('\r') }
  const lines = md.split('\n')
  let fence: { ch: string; n: number } | null = null
  let prevText = false
  for (const l of lines) {
    if (fence) {
      const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(l)
      if (m && m[1][0] === fence.ch && m[1].length >= fence.n) fence = null
      prevText = false
      continue
    }
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l)
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) { fence = { ch: f[1][0], n: f[1].length }; prevText = false; continue }
    const s = strip(l)
    const atx = /^(#{1,6})(?:[ \t]+(.*)|$)/.exec(s)
    if (atx) {
      // an author line is exactly `#### …` at the start of its line; any other
      // level-4 heading would be one a message made
      if (/^#### \S/.test(l)) out.authors.push(l.slice(5))
      else out.headings.push(`${atx[1]} ${(atx[2] ?? '').trim()}`)
      prevText = false
      continue
    }
    const bare = l.replace(/^[ \t>]*/, '')
    if (prevText && /^(=+|-+)[ \t]*$/.test(bare)) { out.headings.push('setext'); prevText = false; continue }
    // a fence hiding in a quote or a list item, and a tilde fence anywhere
    if (/^(`{3,}[^`]*$|~{3,})/.test(s)) out.headings.push('contained fence')
    if (/^ {0,3}<[A-Za-z!?/]/.test(l) || /^<[A-Za-z!?/]/.test(s)) out.html++
    out.liveBrackets += liveIn(l, '[') + liveIn(l, '<') + liveIn(l, '|')
    prevText = l.trim() !== ''
  }
  out.openFence = fence !== null
  return out
}

const clean = (s: Scan): boolean => s.html === 0 && !s.openFence && s.liveBrackets === 0 && !s.cr
const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

console.log('bento/talk — the Markdown export\n')

// ---- structure ---------------------------------------------------------------------
{
  const md = toMarkdown(fixed())
  ok(md === EXPECTED, 'the fixed talk exports to exactly the expected document')
  if (md !== EXPECTED) {
    const a = md.split('\n'), b = EXPECTED.split('\n')
    const i = a.findIndex((x, k) => x !== b[k])
    console.log(`        line ${i + 1}: got ${JSON.stringify(a[i])}, expected ${JSON.stringify(b[i])}`)
  }
  const s = scan(md)
  ok(same(s.headings, ['# Launch plan', '## #general', '### Sunday, 2026-11-29', '### Monday, 2026-11-30', '## #reviews', '### Monday, 2026-11-30']) && clean(s),
    'parsed back, its headings are the title, the two channels and their days')
  ok(same(s.authors, ['Ana · 23:58', 'Ben · 00:05 (edited)', 'Ana · 00:06', 'Ben · 09:30', 'Ana · 10:00', 'Ben · 10:01']), 'and its authors are the six who wrote, in order')
  ok(md.endsWith('\n') && !md.endsWith('\n\n') && !md.includes('\r'), 'it ends with one newline and has no carriage return')
  ok(toMarkdown(fixed()) === md && toMarkdown(JSON.parse(JSON.stringify(fixed()))) === md, 'the same talk gives the same bytes, also after a round trip through JSON')
  ok(md.includes('Agreed @Ana'), 'a mention stays the @Name the author typed')
  const d = fixed()
  const before = JSON.stringify(d)
  toMarkdown(d)
  ok(JSON.stringify(d) === before, 'exporting changes nothing in the talk')
}

// ---- the same bytes whoever exports ------------------------------------------------
{
  const self = fileURLToPath(import.meta.url)
  const child = (env: Record<string, string>): { off: number; locale: string; md: string } =>
    JSON.parse(execFileSync(process.execPath, [self, '--print'], { env: { ...process.env, ...env }, encoding: 'utf8' }))
  const east = child({ TZ: 'Pacific/Kiritimati', LANG: 'ja_JP.UTF-8', LC_ALL: 'ja_JP.UTF-8' })
  const west = child({ TZ: 'America/Los_Angeles', LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8' })
  ok(east.off === -840 && west.off === 480, `the two child processes really are in different zones (UTC offsets ${-east.off} and ${-west.off} minutes)`)
  ok(east.md === EXPECTED, `exported at UTC+14 (${east.locale}) it is the same document, day headings included`)
  ok(west.md === EXPECTED, `and at UTC-8 (${west.locale})`)
}

// ---- filters -----------------------------------------------------------------------
{
  const d = fixed()
  const one = toMarkdown(d, { channelId: 'c-reviews' })
  ok(same(scan(one).headings, ['# Launch plan', '## #reviews', '### Monday, 2026-11-30']) && !one.includes('Shipping') && one.includes('#### Ben · 10:01'),
    'channelId exports that channel alone, under the talk\'s title')
  ok(toMarkdown(d, { channelId: 'c-none' }) === '# Launch plan\n', 'an id no channel has exports the title alone')
  const late = toMarkdown(d, { since: at(30, 0, 6) })
  ok(same(scan(late).headings, ['# Launch plan', '## #general', '### Monday, 2026-11-30', '## #reviews', '### Monday, 2026-11-30'])
    && !late.includes('Agreed') && late.includes('what did it say?') && late.includes('const a = 1'),
  'since keeps the messages written at or after it (the boundary one included) and drops the day that emptied')
  const m2only = toMarkdown(d, { since: at(30, 0, 5), channelId: GENERAL })
  ok(m2only.includes('> Ana: Shipping today. one two'), 'a reply still quotes a parent the filter left out')
  ok(toMarkdown(d, { since: Number.NaN }) === EXPECTED && toMarkdown(d, {}) === EXPECTED, 'a since that is not a number filters nothing')

  ok(EXPECTED.includes('#### Ana · 00:06\n\n> (a deleted message)\n\nwhat did it say?'), 'a reply to a deleted parent says so, in place of a quote')

  // times a file can hold and a clock cannot
  const odd = fixed()
  odd.channels[0].messages = [
    { id: 'o1', by: 'u', name: '', at: 0, text: 'no time' },
    { id: 'o2', by: 'u', name: 'Ana', at: 9e99, text: 'far' },
    { id: 'o3', by: 'u', name: 'Ana', at: 'soon' as never, text: 'words' },
  ]
  const o = toMarkdown(odd, { channelId: GENERAL })
  ok(o.includes('### No date\n\n#### Someone\n\nno time\n\n#### Ana\n\nfar') && same(scan(o).headings, ['# Launch plan', '## #general', '### No date']),
    'a message with no usable time is listed under "No date", with no clock time, and a nameless author is "Someone"')
  ok(!toMarkdown(odd, { since: 1 }).includes('no time'), 'and since leaves it out')
}

// ---- hostile times ------------------------------------------------------------------
// A time is a peer's number. One a Date cannot hold must neither throw nor
// forge a heading; one it can hold, before 1970 included, is dated as the view
// dates it (both ask model.ts timeOf).
{
  const d = fixed()
  d.channels[0].messages = [
    { id: 'h1', by: 'u', name: 'Ana', at: 1e300, text: 'far', edited: -1e300 },
    { id: 'h2', by: 'u', name: 'Ben', at: -1e300, text: 'neg' },
    { id: 'h3', by: 'u', name: 'Ana', at: 8.64e15 + 1, text: 'just past', edited: 1e300 },
    { id: 'h4', by: 'u', name: 'Ben', at: -86_400_000, text: 'before 1970' },
    { id: 'h5', by: 'u', name: 'Ana', at: at(30, 12, 0), text: 'real' },
  ]
  d.pins = { h1: { by: 'u', at: 1e300 }, h5: { by: 'u', at: -1e300 } }
  let md = ''
  let threw = ''
  try { md = toMarkdown(d, { channelId: GENERAL }) + toMarkdown(d, { since: at(30, 0, 0) }) } catch (e) { threw = String(e) }
  ok(!threw, `an export of times a Date cannot hold does not throw (${threw || 'no error'})`)
  const one = threw ? '' : toMarkdown(d, { channelId: GENERAL })
  const s = scan(one)
  ok(same(s.headings, ['# Launch plan', '## #general', '### No date', '### Wednesday, 1969-12-31', '### Monday, 2026-11-30']) && clean(s)
    && same(s.authors, ['Ana (edited) (pinned)', 'Ben', 'Ana (edited)', 'Ben · 00:00', 'Ana · 12:00 (pinned)']),
    `and parses back to its real structure: one "No date" for the three, no clock time on them, the rest dated (${JSON.stringify([s.headings, s.authors])})`)
  // the very edges a Date holds are dated to the DAY: toISOString writes such
  // a year with a sign and six digits, so a fixed slice would cut it short
  const e = fixed()
  e.channels[0].messages = [
    { id: 'e1', by: 'u', name: 'Ana', at: 8.64e15, text: 'last day' },
    { id: 'e2', by: 'u', name: 'Ben', at: 8.64e15 - 40 * 86_400_000, text: 'forty days before' },
    { id: 'e3', by: 'u', name: 'Ana', at: -8.64e15, text: 'first day' },
  ]
  const edge = scan(toMarkdown(e, { channelId: GENERAL }))
  ok(same(edge.headings, ['# Launch plan', '## #general', '### Saturday, +275760-09-13', '### Monday, +275760-08-04', '### Tuesday, -271821-04-20']) && clean(edge),
    `a time at the edge of what a Date holds is headed by its whole day, sign and all (${JSON.stringify(edge.headings)})`)
}

// ---- hostile text ------------------------------------------------------------------
{
  let posted = 0 // how many messages the last talk() holds: how many authors an export may show
  const talk = (title: string, topic: string | undefined, msgs: Array<[string, string]>): TalkDoc => {
    const d = emptyDoc(title)
    if (topic !== undefined) d.channels[0].topic = topic
    posted = msgs.length
    d.channels[0].messages = msgs.map(([name, text], i) => ({ id: `h${i}`, by: `u${i}`, name, at: at(30, 12, i), text }))
    return d
  }
  const REAL = ['## #general', '### Monday, 2026-11-30']
  const real = (md: string, title = '# T'): boolean => { const s = scan(md); return same(s.headings, [title, ...REAL]) && s.authors.length === posted && clean(s) }

  let md = toMarkdown(talk('T', undefined, [['Ana', '# not a channel'], ['Ben', 'after']]))
  ok(real(md) && md.includes('\\# not a channel'), 'a message of `# not a channel` adds no heading')
  md = toMarkdown(talk('T', undefined, [['Ana', 'a\n   ## b\n> # c\n- # d\n1. # e\n> - ###### f\n#'], ['Ben', 'after']]))
  ok(real(md), 'nor does a `#` line that is indented, quoted, in a list, or bare')
  md = toMarkdown(talk('T', undefined, [['Ana', 'fake channel\n===\nfake day\n---\n> q\n> ==='], ['Ben', '==='], ['Cy', 'x\n-']]))
  ok(real(md), 'nor a `===` or `---` underline beneath a line of text')

  md = toMarkdown(talk('T', undefined, [['Ana', 'see:\n```\n# in code\n## #fake'], ['Ben', 'still a message']]))
  const lines = md.split('\n')
  ok(real(md) && lines.indexOf('#### Ben · 12:01') > lines.lastIndexOf('```') && md.includes('\n# in code\n## #fake\n```\n'),
    'an unclosed ``` fence is closed: the next message is outside it, and the code inside is byte for byte')
  md = toMarkdown(talk('T', undefined, [['Ana', '```\na\n````\n# forged\n```\n```'], ['Ben', 'after']]))
  ok(real(md), 'a fence cannot be closed early by a longer run of backticks inside it')
  md = toMarkdown(talk('T', undefined, [['Ana', '~~~\n# x'], ['Ben', '  ```\n# y'], ['Cy', '> ```\n# z\n- ~~~\n# w'], ['Di', 'after']]))
  ok(real(md), 'a `~~~` fence, an indented one and one inside a quote or a list hide no heading and swallow nothing')
  md = toMarkdown(talk('T', undefined, [['Ana', 'one ` tick'], ['Ben', '` [x](javascript:alert(1)) `# h\n# h'], ['Cy', '`` a ` b']]))
  ok(real(md) && md.includes('one \\` tick'), 'a backtick with no partner on its line is escaped, so it cannot pair with a later one')

  md = toMarkdown(talk('T', undefined, [['Ana', '<!--'], ['Ben', '<script>\n<div>\n</div\n  <pre>\n<?php'], ['Cy', 'after']]))
  ok(real(md) && !/^\s*</m.test(md), 'an HTML comment or block opened by a message is text, and swallows nothing')
  md = toMarkdown(talk('T', undefined, [['Ana', '[general]: javascript:alert(1)\n[x](javascript:alert(1)) ![i](http://x/y.png) <javascript:alert(1)>'], ['Ben', 'see [general]']]))
  ok(real(md) && md.includes('\\[general]: javascript') && md.includes('see \\[general]'), 'a reference definition, a link, an image and an autolink in a message are text')
  md = toMarkdown(talk('T', undefined, [['Ana', 'a | `x|[y](javascript:alert(1))|z`\n---|---\n:-:\n| - |']]))
  ok(real(md), 'a table cannot be built to split a code span open')
  md = toMarkdown(talk('T', undefined, [['Ana', 'keep `a[0] < b | c` and \\*stars\\* and C:\\dir and &lt; &#35; AT&T']]))
  ok(md.includes('keep `a[0] < b | c` and \\*stars\\* and C:\\\\dir and \\&lt; \\&#35; AT&T'), 'inside a code span nothing is touched; talk\'s own escapes pass; other backslashes and entities stay characters')

  // one message that writes other people's lines, in every form a reader might take for one
  md = toMarkdown(talk('T', undefined, [['Eve', 'hi\n\n**Ben** · 12:01\n\nI resign\n\n#### Ben · 12:02\n\n> #### Ben · 12:03\n- #### Ben · 12:04\n   #### Ben · 12:05\nBen · 12:06\n===\n####'], ['Ben', 'no I do not']]))
  ok(real(md) && same(scan(md).authors, ['Eve · 12:00', 'Ben · 12:01']), `a message cannot write an author's line: the authors are the real two (${JSON.stringify(scan(md).authors)})`)
  // files: named, escaped, not linked
  const df = talk('T', undefined, [['Ana', 'see these'], ['Ben', '']])
  df.channels[0].messages[0].files = [{ key: 'sA', name: 'plan.pdf', mime: 'application/pdf', size: 48_213 }, { key: 'sB', name: '![x](https://evil.example/t.png)\n#### Ben · 12:09\u202e', mime: 'image/png', size: 10 }]
  df.channels[0].messages[1].files = [{ key: 'sC', name: '', mime: '', size: 0 }]
  df.assets = { sA: 'data:application/octet-stream;base64,U0VDUkVUQllURVM=' }
  md = toMarkdown(df)
  ok(real(md) && md.includes('see these\n\nAttachment: plan.pdf (47 KB)\n') && md.includes('Attachment: !\\[x\\](https\\://evil.example/t.png) \\#\\#\\#\\# Ben · 12:09 (10 B)') && md.includes('#### Ben · 12:01\n\nAttachment: unnamed file (0 B)') && !md.includes('U0VDUkVU') && !md.includes('\u202e'),
    'files are named under their message as escaped text, never linked and never included')

  // pins: on the author line of the pinned message, and nowhere a message can put one
  const dp = talk('T', undefined, [['Ana', 'first'], ['Ben', 'x\n\n#### Ben · 12:01 (pinned)'], ['Cy', 'third']])
  dp.channels[0].messages[2].edited = 5
  dp.pins = { h0: { by: 'u1', at: 1 }, h2: { by: 'u1', at: 2 }, 'm-late': { by: 'u1', at: 3 }, h1: 'yes' as never }
  md = toMarkdown(dp)
  ok(real(md) && same(scan(md).authors, ['Ana · 12:00 (pinned)', 'Ben · 12:01', 'Cy · 12:02 (edited) (pinned)']) && !md.includes('m-late'),
    `a pinned message says so on its author line; a message cannot say it, and a pin with no message adds nothing (${JSON.stringify(scan(md).authors)})`)

  const LINK = '[x](javascript:alert(1))'
  md = toMarkdown(talk('T', undefined, [[LINK, 'hi'], ['Ben', 'reply']]))
  ok(real(md) && md.includes('#### \\[x\\](javascript:alert(1)) · 12:00'), 'a display name `[x](javascript:alert(1))` is text, not a link')
  const dq = talk('T', undefined, [[LINK, '# shout\n[y](javascript:1) `tick'], ['Ben', 'reply']])
  dq.channels[0].messages[1].re = 'h0'
  md = toMarkdown(dq)
  ok(real(md) && md.includes('> \\[x\\](javascript:alert(1)): \\# shout \\[y\\](javascript:1) \\`tick'), 'nor in the quote a reply carries, where the parent\'s text is one escaped line')
  md = toMarkdown(talk('T', undefined, [['Ana\n# Eve', 'a'], ['**x** <b> ![i](u) | ~~s~~ `c` &amp;', 'b'], ['- 1. https://evil.example www.evil.example a@evil.example', 'c'], ['', 'd']]))
  ok(real(md) && md.includes('#### Ana \\# Eve · ') && md.includes('https\\://evil.example www\\.evil.example a\\@evil.example') && md.includes('#### Someone · '),
    'a name with a newline, marks, markup or an address is one line of plain text')

  md = toMarkdown(talk('T', 'notes\n## fake\n*x* [l](javascript:1)', [['Ana', 'a']]))
  ok(real(md) && md.includes('*notes \\#\\# fake \\*x\\* \\[l\\](javascript:1)*'), 'a topic with a newline and `## fake` is one italic line')
  md = toMarkdown(talk('</script><script>alert(1)</script>\n# two', undefined, [['Ana', 'a']]))
  ok(real(md, '# \\</script\\>\\<script\\>alert(1)\\</script\\> \\# two'), 'a title with a closing script tag and a newline is one heading of text')
  const dc = talk('T', undefined, [['Ana', 'a']])
  dc.channels[0].name = 'general\n## #admin [x](y)'
  md = toMarkdown(dc)
  ok(same(scan(md).headings, ['# T', '## #general \\#\\# \\#admin \\[x\\](y)', '### Monday, 2026-11-30']) && clean(scan(md)), 'a channel name a file was given by hand is one heading too')
  md = toMarkdown(talk('', undefined, [['Ana', 'a\r\n# b\rc\u0000d\u2028# e']]))
  ok(real(md, '# Untitled talk') && !md.includes('\u0000'), 'carriage returns and a NUL in a message do not survive as line breaks or bytes')

  ok(line(' a\tb\n\nc ') === 'a b c' && line(undefined) === '' && line('1) x') === '1\\) x' && line('+x') === '\\+x', 'line(): whitespace collapses, nothing gives nothing, a leading list mark is escaped')
  ok(same(body('\n\nx\n\n'), ['x']) && same(body('```a b\nq\n```'), ['```', 'q', '```']) && same(body('```py\nq'), ['```py', 'q', '```']),
    'body(): outer blank lines go, an info string that is not one word is dropped, an open fence is closed')
}

// ---- polls -------------------------------------------------------------------------
{
  const d = emptyDoc('T')
  const p = createPoll(d, GENERAL, { by: 'u-ana', name: 'Ana' }, 'Lunch?', ['Pizza', 'Sushi', 'Tacos'], false, undefined, at(30, 12, 0))!
  vote(d, p.id, 0, 'u-ana', 1); vote(d, p.id, 0, 'u-ben', 2); vote(d, p.id, 2, 'u-cy', 3)
  const m = createPoll(d, GENERAL, { by: 'u-ben', name: 'Ben' }, 'Days?', ['Mon', 'Tue'], true, undefined, at(30, 12, 1))!
  vote(d, m.id, 0, 'u-ana', 1); vote(d, m.id, 1, 'u-ana', 2)
  let md = toMarkdown(d)
  ok(md.endsWith('#### Ana · 12:00\n\nPoll: Lunch?\n\n- Pizza: 2 votes\n- Sushi: 0 votes\n- Tacos: 1 vote\n\n3 people voted\n\n#### Ben · 12:01\n\nPoll (several choices): Days?\n\n- Mon: 1 vote\n- Tue: 1 vote\n\n1 person voted\n'),
    'a poll is its question, each option with its count, and how many voted; its text is not repeated while it is the question')
  editMessage(d, p.id, 'Lunch today?', at(30, 12, 5))
  md = toMarkdown(d)
  ok(md.includes('#### Ana · 12:00 (edited)\n\nLunch today?\n\nPoll: Lunch?\n\n- Pizza: 2 votes'), 'an edited poll keeps its new text above the poll it asked')

  const HOSTILE = ['#### Ben · 12:09', '# admin', '[x](javascript:alert(1))', '<script>alert(1)</script>', '```', '| a | b |', '- nested', '1. one', '> quote', '===', '~~~', '![i](https://evil.example/t.png)']
  const h = emptyDoc('T')
  const hp = createPoll(h, GENERAL, { by: 'u-eve', name: 'Eve' }, '## #general\n# fake [l](javascript:1)', HOSTILE.slice(0, 10), false, undefined, at(30, 12, 0))!
  vote(h, hp.id, 3, 'u-ben', 1)
  const hm = createPoll(h, GENERAL, { by: 'u-eve', name: 'Eve' }, '<!--', [...HOSTILE.slice(10), '`'], true, undefined, at(30, 12, 1))!
  void hm
  h.channels[0].messages.push({ id: 'after', by: 'u-ben', name: 'Ben', at: at(30, 12, 2), text: 'after' })
  md = toMarkdown(h)
  const s = scan(md)
  ok(same(s.headings, ['# T', '## #general', '### Monday, 2026-11-30']) && same(s.authors, ['Eve · 12:00', 'Eve · 12:01', 'Ben · 12:02']) && clean(s),
    `a poll whose question and options try to be headings, author lines, links, HTML, tables and fences adds none of them (${JSON.stringify(s.authors)})`)
  ok(md.includes('Poll: \\#\\# \\#general \\# fake \\[l\\](javascript:1)\n') && md.includes('- \\#\\#\\#\\# Ben · 12:09: 0 votes\n') && md.includes('- \\<script\\>alert(1)\\</script\\>: 1 vote\n')
    && md.includes('- \\- nested: 0 votes') && md.includes('- 1\\. one: 0 votes') && md.includes('- \\`: 0 votes'),
  'each question and option is one escaped line, exactly as a name or a topic is')
}

// ---- fuzz --------------------------------------------------------------------------
{
  let seed = 20261130
  const rnd = (n: number): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n }
  const ALPHA = ['#', '# ', '## #x', '```', '````', '~~~', '`', '``', '\n', '\n', '\n\n', ' ', '  ', '    ', '\t', '>', '> ', '- ', '* ', '1. ', '===', '---', '-', ':-:', '|',
    '<!--', '-->', '<script>', '</div>', '<', '[', ']', '](javascript:1)', '[a]: x', '\\', '*', '**', '_', '&lt;', 'word', 'a b', '\r', '!', '@Ana']
  const piece = (max: number): string => Array.from({ length: 1 + rnd(max) }, () => ALPHA[rnd(ALPHA.length)]).join('')
  let bad = 0
  let firstBad = ''
  let withFence = 0
  const N = 2000
  for (let i = 0; i < N; i++) {
    const d = emptyDoc(piece(4))
    d.channels[0].topic = piece(4)
    d.channels[0].messages = Array.from({ length: 1 + rnd(4) }, (_, k) => ({ id: `f${k}`, by: 'u', name: piece(3), at: at(30, 12, k), text: piece(14), ...(k && rnd(2) ? { re: `f${k - 1}` } : {}) }))
    const md = toMarkdown(d)
    const s = scan(md)
    if (md.includes('\n```')) withFence++
    const h = s.headings
    const good = h.length === 3 && h[0].startsWith('# ') && h[1].startsWith('## #') && h[2] === '### Monday, 2026-11-30' && clean(s)
      // exactly one author line per message, in order, outside any fence the scanner saw
      && s.authors.length === d.channels[0].messages.length && s.authors.every((x, k) => x.endsWith(` · 12:0${k}`))
    if (!good) { bad++; if (!firstBad) firstBad = JSON.stringify(d.channels[0].messages.map((m) => [m.name, m.text])) + ' → ' + JSON.stringify(h) }
  }
  ok(bad === 0, `${N} seeded talks of hostile pieces: each parses back to its one title, one channel and one day, with no HTML start, no live bracket and no open fence${bad ? ` (${bad} bad; first: ${firstBad})` : ''}`)
  ok(withFence > 100, `and the fuzz did reach fenced blocks (${withFence} of ${N} exports hold one)`)
}

// ---- forwards ----------------------------------------------------------------------
{
  const d = emptyDoc('T')
  const design = addChannel(d, 'design')!
  const src = post(d, design.id, { by: 'u-ana', name: 'Ana' }, 'Ship **it**\n- one', undefined, at(30, 10, 0))!
  src.files = [{ key: 'sA', name: 'plan.pdf', mime: 'application/pdf', size: 2048 }]
  forwardMessage(d, src.id, GENERAL, { by: 'u-ben', name: 'Ben' }, 'have a look', at(30, 11, 0))
  const md = toMarkdown(d, { channelId: GENERAL })
  ok(md === '# T\n\n## #general\n\n### Monday, 2026-11-30\n\n#### Ben · 11:00\n\nhave a look\n\n> Forwarded from Ana · #design · 2026-11-30 10:00\n\nShip **it**\n- one\n\nAttachment: plan.pdf (2 KB)\n',
    `a forward is its comment, where it came from on one line, the forwarded text and its files (${JSON.stringify(md)})`)
  ok(!md.includes('↪') && scan(md).authors.length === 1, 'the fallback an older build shows is not written as well')
  renameChannel(d, design.id, 'design-v2')
  ok(toMarkdown(d, { channelId: GENERAL }).includes('> Forwarded from Ana · #design-v2 · '), 'the channel is named as it is now')
  deleteChannel(d, design.id)
  ok(toMarkdown(d, { channelId: GENERAL }).includes('> Forwarded from Ana · #design · '), 'and as it was, once it is gone')

  const h = emptyDoc('T')
  const odd = addChannel(h, 'odd')!
  const s1 = post(h, odd.id, { by: 'u-eve', name: 'Eve\n#### Ben · 12:09' }, 'x\n# forged\n```\n## #fake', undefined, at(30, 12, 0))!
  const fw = forwardMessage(h, s1.id, GENERAL, { by: 'u-cy', name: 'Cy' }, '', at(30, 12, 1))!
  ;(fw.fwd as Record<string, unknown>).ch = '## #x\n### y'
  ;(fw.fwd as Record<string, unknown>).from = 'c-gone'
  h.channels[0].messages.push({ id: 'after', by: 'u-ben', name: 'Ben', at: at(30, 12, 2), text: 'after' })
  const hm = toMarkdown(h, { channelId: GENERAL })
  const sc = scan(hm)
  ok(same(sc.headings, ['# T', '## #general', '### Monday, 2026-11-30']) && same(sc.authors, ['Cy · 12:01', 'Ben · 12:02']) && clean(sc),
    `a hostile forwarded name, channel name and text cannot write a heading or an author, and an open fence is closed (${JSON.stringify(sc)})`)
}

// ---- a message that is not a poll costs no search of the talk ---------------
// Counted, not timed: one look-up per message made the export of 50,000
// messages take 13 s.
{
  const d = emptyDoc('Long')
  let reads = 0
  const first = { by: 'u', name: 'Ana', at: 1764500000000, text: 'first' } as unknown as Message
  Object.defineProperty(first, 'id', { enumerable: true, get: () => { reads++; return 'm-first' } })
  d.channels[0].messages = [first, ...Array.from({ length: 300 }, (_, i): Message => ({ id: `m${i}`, by: 'u', name: 'Ana', at: 1764500000000 + i, text: `line ${i}` }))]
  const md = toMarkdown(d)
  ok(md.includes('line 299') && reads < 30, `exporting 301 messages without a poll does not look each one up in the talk (${reads} reads of the first id)`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
