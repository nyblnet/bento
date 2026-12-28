#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk: what the file's thumbnail is made of (talk/src/preview.ts).
//
//   node scripts/test-talk-preview.ts
//
// The DOM-free half of the preview: WHICH words of the talk a file manager is
// shown. A thumbnail shows message text to anyone who can browse the folder,
// so the rows that matter most are the privacy ones: messages only when the
// talk opted in with `previewText: true` (nothing else counts as yes), never a
// file's name or bytes, and message text reduced to plain text. The drawing,
// the escaping of what peers wrote, the sealed-talk veto and replace-never-
// append are measured against the built file by scripts/test-talk-browser.mjs
// section 18 (this rig has no DOM).
//
// Mutations, applied by hand and judged by exit code (2026-12-21):
//   · preview.ts previewShowsMessages returns `doc.previewText !== false`
//     (messages by default) → 8 rows go red, "a talk that never chose shows
//     no message" and every "not true is not yes" among them;
//   · previewModel walks the messages from the FIRST → "the last few, in
//     order" and "each with its author" go red;
//   · mostActive returns doc.channels[0] → "the channel drawn is the one
//     written in last", "the last few" and the message rows go red.


const { emptyDoc, post, addChannel, GENERAL, parseDoc } = await import('../talk/src/model.ts')
const { previewModel, previewShowsMessages, setPreviewText, PREVIEW_CHANNELS, PREVIEW_MESSAGES, PREVIEW_BUDGET } = await import('../talk/src/preview.ts')
const { TALK_FIELDS } = await import('../talk/src/docclass.ts')
const { projectForCopy } = await import('../kernel/src/docfields.ts')
const { readingCopy } = await import('../talk/src/share.ts')

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => {
  checks++
  if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`)
}

const ANA = { by: 'u-ana', name: 'Ana' }
const BEN = { by: 'u-ben', name: 'Ben' }
const seed = () => {
  const d = emptyDoc('Launch')
  post(d, GENERAL, ANA, 'old news', undefined, 1000)
  const side = addChannel(d, 'design')!
  for (let i = 1; i <= 6; i++) post(d, side.id, i % 2 ? ANA : BEN, `design note ${i}`, undefined, 2000 + i)
  return { d, side }
}

console.log('bento/talk — what the file preview shows\n')

ok(PREVIEW_BUDGET > 0 && PREVIEW_BUDGET <= 64 * 1024, `the budget is bounded (${PREVIEW_BUDGET} bytes)`)

// ---- the default: title and channels only ----------------------------------------
{
  const { d } = seed()
  ok(d.previewText === undefined && !previewShowsMessages(d), 'a new talk has not chosen, and that is "no"')
  const m = previewModel(d)
  ok(m.title === 'Launch' && m.channels.join() === 'general,design', `title and channel names are shown (${m.channels})`)
  ok(m.messages.length === 0 && m.active === -1 && m.activeName === '', 'a talk that never chose shows no message')
  for (const v of ['true', 1, {}, [true], 'yes'] as unknown[]) {
    const x = { ...d, previewText: v } as typeof d
    ok(!previewShowsMessages(x) && previewModel(x).messages.length === 0, `not true is not yes: previewText ${JSON.stringify(v)} shows no message`)
  }
}

// ---- opted in ----------------------------------------------------------------------
{
  const { d, side } = seed()
  ok(setPreviewText(d, true) && d.previewText === true && previewShowsMessages(d), 'setPreviewText(true) opts in')
  ok(!setPreviewText(d, true), 'and setting it again changes nothing')
  const m = previewModel(d)
  ok(m.activeName === 'design' && m.channels[m.active] === 'design', 'the channel drawn is the one written in last')
  ok(m.messages.map((x) => x.gist).join('|') === 'design note 3|design note 4|design note 5|design note 6' && m.messages.length === PREVIEW_MESSAGES,
    `the last few, in order (${m.messages.map((x) => x.gist)})`)
  ok(m.messages[3]?.name === 'Ben' && m.messages[3]?.initial === 'B' && m.messages[2]?.name === 'Ana', 'each with its author')
  ok(m.messages.every((x) => Number.isInteger(x.tone) && x.tone >= 0 && x.tone < 6), 'avatar colours are one of ours, chosen by author id')
  ok(previewModel(d, 1).messages.length === 1 && previewModel(d, 0).messages.length === 0, 'the budget ladder can ask for fewer, down to none')
  ok(setPreviewText(d, false) && d.previewText === false && previewModel(d).messages.length === 0,
    'turning it off writes false (a value that syncs and saves), and messages go')
  void side
}

// ---- what a message becomes ---------------------------------------------------------
{
  const d = emptyDoc('T')
  setPreviewText(d, true)
  post(d, GENERAL, ANA, '**bold** _it_ `code` > not a quote\n\n- item\n> quoted\nhttps://example.com/x', undefined, 1)
  post(d, GENERAL, { by: 'u-x', name: '<img src=x onerror=alert(1)>\u0000\u202e' }, '<script>alert(1)</scr' + 'ipt> & "q" \'s\'', undefined, 2)
  post(d, GENERAL, ANA, '', undefined, 3, undefined, [{ key: 'sK', name: 'secret-plan.pdf', mime: 'application/pdf', size: 5, dataUri: 'data:application/pdf;base64,AAAA' }])
  post(d, GENERAL, ANA, 'x'.repeat(5000), undefined, 4)
  const [a, b, c, e] = previewModel(d).messages
  ok(!a.gist.includes('**') && !a.gist.includes('`') && a.gist.includes('bold') && a.gist.includes('code') && !/\n/.test(a.gist),
    `markdown is stripped to one plain line (${JSON.stringify(a.gist)})`)
  ok(b.gist === '<script>alert(1)</scr' + 'ipt> & "q" \'s\'' && b.name.startsWith('<img src=x'),
    'hostile text is kept as the characters typed (escaping is the serializer\'s, measured in the browser rig)')
  ok(!/[\u0000-\u001f]/.test(b.name), 'control characters in a name become spaces')
  ok(c.files === 1 && c.gist === '' && !JSON.stringify(c).includes('secret-plan') && !JSON.stringify(c).includes('base64'),
    'a file is counted, never named, and its bytes are nowhere')
  ok([...e.gist].length <= 140 && e.gist.endsWith('…'), `a long message is cut (${[...e.gist].length} characters)`)
  const astral = emptyDoc('T')
  setPreviewText(astral, true)
  post(astral, GENERAL, ANA, '😀'.repeat(10) + 'a'.repeat(119) + '😀'.repeat(20), undefined, 1)
  const cut = previewModel(astral).messages[0].gist
  ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(cut) && cut.endsWith('😀…'),
    `a cut never splits an emoji into a lone surrogate (written as U+FFFD) (${JSON.stringify(cut.slice(-4))})`)
}

// ---- many channels, odd documents -------------------------------------------------------
{
  const d = emptyDoc('Many')
  for (let i = 0; i < 30; i++) addChannel(d, `c${i}`)
  const m = previewModel(d)
  ok(m.channels.length === PREVIEW_CHANNELS && m.more === 31 - PREVIEW_CHANNELS, `${PREVIEW_CHANNELS} channels are listed and the rest counted (+${m.more})`)
  const long = emptyDoc('t'.repeat(1000))
  ok([...previewModel(long).title].length <= 120, 'a long title is cut')
  const r = parseDoc(JSON.stringify({ ...emptyDoc('x'), previewText: true, futureThing: { a: 1 } }))
  ok(r.ok && r.doc.previewText === true && (r.doc as Record<string, unknown>).futureThing !== undefined, 'the field survives a load beside a key this build does not know')
  const odd = parseDoc(JSON.stringify({ ...emptyDoc('x'), previewText: { newer: 'shape' } }))
  ok(odd.ok && JSON.stringify(odd.doc.previewText) === '{"newer":"shape"}' && !previewShowsMessages(odd.doc),
    'a value a newer build wrote is kept as it is, and read as "no"')
}

// ---- the choice is the talk's: every copy carries it ------------------------------------------
{
  ok(TALK_FIELDS.previewText === 'content', 'previewText is content (syncs, and copies carry it)')
  const { d } = seed()
  setPreviewText(d, true)
  ok(readingCopy(d).previewText === true, 'a reading copy keeps the choice')
  ok(projectForCopy(JSON.parse(JSON.stringify(d)), TALK_FIELDS, 'reader').previewText === true, 'so does a view-only copy')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
