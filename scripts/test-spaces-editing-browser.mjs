// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The editing core of bento/spaces, driven by a person's keyboard and mouse.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-editing-browser.mjs
//
// WHY THIS EXISTS. Every rig spaces had before this one drove the model from
// node, or drove the CHROME (menus, fields, saving) in a browser. Nothing typed
// into a page. So the things a person does a thousand times a day — type a
// line, press ⏎, turn `# ` into a heading, open the / menu, link a page with
// `[[` — were covered by nothing but whoever last clicked around, and the one
// time that was measured it found every markdown trigger in the app dead since
// the first release (editor.ts autoformat: a typed trailing space arrives as
// U+00A0, and the node test assigned textContent with a real space, a path no
// keystroke takes).
//
// So this drives the BUILT single file in Chromium with Playwright's TRUSTED
// input — page.keyboard and page.mouse, the events a hand produces — and
// asserts on two things only:
//   · the DOCUMENT MODEL, read through window.bento (docs/spaces-agents.md);
//   · RENDERED GEOMETRY (getBoundingClientRect), never a style read back.
// Every wait is for a model or DOM state, never a fixed sleep, so a slow
// machine is slower rather than red.
//
// The rig loads its own fixture through bento.loadDoc, so a change to the
// starter space cannot move what it measures. Each scenario writes a fresh page
// with the agent verbs and opens it from the sidebar the way a person would.
//
// THE VIEWS — ⌘K, ⌘F, drag-reorder, the page tree, the board and the table
// view — are scripts/test-spaces-views-browser.mjs, beside this one.
import { readFileSync } from 'node:fs'
import { boot, done, ok } from './lib/spaces-editing.mjs'

const { p, browser, errors, fresh, open, model, until, types, htmlOf, focusEnd, MOD } = await boot()
const caretIn = (id) => until((x) => window.caretBlock() === x, id)

// ── typing, and a typing run is ONE undo step ─────────────────────────────────
console.log('\ntyping and undo\n')
{
  const { pageId, ids } = await fresh('Typing', [{ type: 'p', html: '' }])
  await focusEnd(ids[0])
  await p.keyboard.type('Hello world, typed by hand')
  ok(await until((x) => htmlOf(x) === 'Hello world, typed by hand', ids[0]),
    'typed text reaches the model, verbatim')
  const shown = await p.locator(`[data-edit="${ids[0]}"]`).textContent()
  ok(shown === 'Hello world, typed by hand', 'and is what the page shows')
  // After ⌘Z the caret should still be in the block. Where it is not, the
  // rig puts it back by hand, so the rows after it still test UNDO rather than
  // repeating one caret failure (and waiting for it) four times.
  let caretKept = true
  const keep = async (msg) => {
    const kept = (msg || caretKept) && await caretIn(ids[0])
    if (msg) { ok(kept, msg); caretKept &&= kept }
    if (!kept) await focusEnd(ids[0])
  }
  await p.keyboard.press(`${MOD}+z`)
  ok(await until((x) => htmlOf(x) === '', ids[0]),
    'ONE ⌘Z takes the whole typing run away (a run is one undo step, not one per key)')
  ok(await model((id) => !!bento.getPage(id), pageId), '  and only the run: the page made before it is still there')
  await keep('  and the caret stays in the block, so typing can go on')
  await p.keyboard.press(`${MOD}+Shift+z`)
  ok(await until((x) => htmlOf(x) === 'Hello world, typed by hand', ids[0]), '⇧⌘Z puts the whole run back')
  await keep('  with the caret still in the block')
  await p.keyboard.press(`${MOD}+z`)
  ok(await until((x) => htmlOf(x) === '', ids[0]), '⌘Z again takes it away again')
  await keep()
  await p.keyboard.press(`${MOD}+y`)
  ok(await until((x) => htmlOf(x) === 'Hello world, typed by hand', ids[0]), '⌘Y redoes as ⇧⌘Z does')
  // an undo or a redo closes the run, so what is typed after it is a run of
  // its own: one ⌘Z takes back the second and only the second
  await keep()
  await p.keyboard.type(' — and more')
  ok(await until((x) => htmlOf(x).endsWith(' — and more'), ids[0]), 'typing on after a redo appends to the block')
  await p.keyboard.press(`${MOD}+z`)
  ok(await until((x) => htmlOf(x) === 'Hello world, typed by hand', ids[0]), '  and ⌘Z takes back only that second run')
}

// ── markdown shortcuts ───────────────────────────────────────────────────────
// Every space-completed trigger in blocks.ts SPECS. The table is the rig's, not
// derived: a trigger that silently stopped existing must fail here. The other
// direction IS derived — every `md:` pattern in the registry must be typed by
// some row below — so a trigger added without a row fails here too. (A toggle
// has no trigger: `> ` is the quote. The / menu section makes one.)
console.log('\nmarkdown shortcuts\n')
{
  const CASES = [
    { typed: '# ', type: 'h1', tag: 'H1' },
    { typed: '## ', type: 'h2', tag: 'H2' },
    { typed: '### ', type: 'h3', tag: 'H3' },
    { typed: '- ', type: 'bullet', tag: 'LI', list: 'UL' },
    { typed: '* ', type: 'bullet', tag: 'LI', list: 'UL' },
    { typed: '1. ', type: 'number', tag: 'LI', list: 'OL' },
    { typed: '[] ', type: 'todo', extra: { done: false } },
    { typed: '[ ] ', type: 'todo', extra: { done: false } },
    { typed: '> ', type: 'quote', tag: 'BLOCKQUOTE' },
    { typed: '``` ', type: 'code' },
    { typed: '```py ', type: 'code', extra: { lang: 'py' } },
    { typed: '--- ', type: 'divider' },
    { typed: '```mermaid ', type: 'diagram', host: false },
    { typed: '$$ ', type: 'math' },
    { typed: '$$x^2$$', type: 'math', html: 'x^2' },
    { typed: '[!note] ', type: 'callout', extra: { tone: 'note' }, tag: 'ASIDE' },
    { typed: '[!warning] ', type: 'callout', extra: { tone: 'warning' }, tag: 'ASIDE' },
  ]
  const registry = readFileSync(new URL('../spaces/src/blocks.ts', import.meta.url), 'utf8')
    .split('\n').filter((l) => l.includes('md: ['))
    .flatMap((l) => [...l.slice(l.indexOf('md: [')).matchAll(/\/((?:\\.|\[(?:\\.|[^\]])*\]|[^/\\\n])+)\/([a-z]*)/g)])
    .map((m) => new RegExp(m[1], m[2]))
  const untyped = registry.filter((re) => !CASES.some((c) => re.test(c.typed)))
  ok(registry.length >= 12 && untyped.length === 0,
    `every markdown trigger in blocks.ts is typed by a row here (${registry.length} patterns${untyped.length ? `; no row for ${untyped.join(' ')}` : ''})`)
  const blocks = CASES.map(() => ({ type: 'p', html: '' }))
  const { ids } = await fresh('Markdown', [...blocks, { type: 'p', html: '' }])
  for (const [i, c] of CASES.entries()) {
    const id = ids[i]
    await focusEnd(id)
    await p.keyboard.type(c.typed)
    const got = await until(([x, type]) => window.typeOf(x) === type, [id, c.type])
    const b = await model((x) => window.blockOf(x), id)
    const extraOk = Object.entries(c.extra ?? {}).every(([k, v]) => b?.[k] === v)
    ok(got && extraOk && (b.html ?? '') === (c.html ?? ''),
      `"${c.typed.replace(/ $/, '␠')}" turns the line into ${c.type}${c.extra ? ' ' + JSON.stringify(c.extra) : ''}, and the trigger is not left as text (got ${b?.type} ${JSON.stringify(b?.html)})`)
    // the caret follows the conversion into the new block — and this is also
    // the rig's sync point: the editor refocuses after a paint, so a click
    // made before that lands would have its focus taken back
    if (c.host === false) {
      // no text host: its source is edited in a field of its own, which takes the caret
      ok(await until((x) => !!document.activeElement?.closest(`[data-block-id="${x}"]`) && document.activeElement.matches('textarea'), id), '  and the caret is in its source')
    } else if (c.type !== 'divider') {
      ok(await caretIn(id), '  and the caret is still in it')
    }
    if (c.tag) {
      const tag = await p.evaluate(([x, list]) => {
        const node = document.querySelector(`[data-block-id="${x}"]`)
        const host = node?.matches('li, h1, h2, h3, blockquote, aside') ? node : node?.querySelector('li, h1, h2, h3, blockquote, aside')
        return { tag: host?.tagName, list: list ? node?.closest(list.toLowerCase())?.tagName : undefined }
      }, [id, c.list])
      ok(tag.tag === c.tag && (!c.list || tag.list === c.list), `  and renders as <${c.tag.toLowerCase()}>${c.list ? ` in a <${c.list.toLowerCase()}>` : ''} (got ${tag.tag}${c.list ? '/' + tag.list : ''})`)
    }
  }
  // the caret stays in the converted block: what is typed next is its text
  await focusEnd(ids[0])
  await p.keyboard.type('Title')
  ok(await until((x) => htmlOf(x) === 'Title', ids[0]), 'the caret is in the converted heading: what is typed next is its text')

  // NEGATIVES. A trigger is a whole line's prefix completed by a space —
  // never a substring, never without the space.
  const { ids: neg } = await fresh('Not markdown', [{ type: 'p', html: '' }, { type: 'p', html: '' }, { type: 'p', html: '' }])
  await focusEnd(neg[0]); await p.keyboard.type('#hashtag')
  await focusEnd(neg[1]); await p.keyboard.type('x # not a heading')
  await focusEnd(neg[2]); await p.keyboard.type('-dash')
  await until((x) => htmlOf(x) === '-dash', neg[2])
  const negTypes = await types(neg)
  ok(negTypes.every((x) => x === 'p'), `"#hashtag", "x # …" and "-dash" stay paragraphs (got ${negTypes.join(', ')})`)
}

// ── ⏎ and ⌫ at block edges ───────────────────────────────────────────────────
console.log('\nEnter and Backspace\n')
{
  // After ⏎ or a merging ⌫ the editor repaints and puts the caret back on the
  // next frame. Waiting for the caret is both an assertion (it must land in
  // the right block) and the rig's sync point: a key sent before it lands
  // would go to the page body, which no person is fast enough to do.
  const blocksOf = (pg) => model((x) => window.blocksOn(x).map((b) => ({ id: b.id, type: b.type, parent: b.parent, html: b.html ?? '' })), pg)

  const { pageId, ids } = await fresh('Splitting', [{ type: 'p', html: 'HelloWorld' }])
  await focusEnd(ids[0])
  for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('Enter')
  ok(await until((pg) => window.blocksOn(pg).length === 2, pageId), '⏎ in the middle of a paragraph makes two blocks')
  let bs = await blocksOf(pageId)
  ok(bs[0]?.html === 'Hello' && bs[1]?.html === 'World' && bs[1]?.type === 'p',
    `the text before the caret stays, the text after moves down (got ${JSON.stringify(bs.map((b) => b.html))})`)
  ok(await caretIn(bs[1].id), '  and the caret moves into the new block')
  await p.keyboard.type('+')
  ok(await until((x) => htmlOf(x) === '+World', bs[1].id), '  at its START')
  await p.keyboard.press('Backspace')
  ok(await until((x) => htmlOf(x) === 'World', bs[1].id), '⌫ inside text deletes one character')
  await p.keyboard.press('Backspace')
  ok(await until((pg) => window.blocksOn(pg).length === 1, pageId), '⌫ at the start of a block merges it into the one above')
  bs = await blocksOf(pageId)
  ok(bs[0]?.html === 'HelloWorld', `the merged text is whole (got ${JSON.stringify(bs[0]?.html)})`)
  ok(await caretIn(ids[0]), '  and the caret is in the block above')
  await p.keyboard.type('|')
  ok(await until((x) => htmlOf(x) === 'Hello|World', ids[0]), '  at the seam')
  await p.keyboard.press(`${MOD}+z`)
  await p.keyboard.press(`${MOD}+z`)
  ok(await until((pg) => { const b = window.blocksOn(pg); return b.length === 2 && b[0].html === 'Hello' && b[1].html === 'World' }, pageId),
    '⌘Z ⌘Z (the "|", then the merge) puts the two blocks back, one step each')

  // ⏎ at the end of a heading continues in a paragraph
  const h = await fresh('Heading enter', [{ type: 'h2', html: 'A heading' }])
  await focusEnd(h.ids[0])
  await p.keyboard.press('Enter')
  ok(await until((pg) => window.blocksOn(pg).length === 2, h.pageId), '⏎ at the end of a heading makes a new block')
  const after = (await blocksOf(h.pageId))[1]
  ok(after?.type === 'p' && after.html === '', `  an empty paragraph, not another heading (got ${after?.type})`)
  ok(await caretIn(after.id), '  with the caret in it')
  await p.keyboard.press('Backspace')
  ok(await until((pg) => window.blocksOn(pg).length === 1, h.pageId), '⌫ on that empty paragraph merges it away again')
  ok(await caretIn(h.ids[0]), '  and the caret goes back to the end of the heading')

  // ⌫ on an EMPTY heading turns it back into a paragraph; it does not delete it
  const e2 = await fresh('Empty heading', [{ type: 'p', html: 'Above' }, { type: 'h1', html: '' }])
  await focusEnd(e2.ids[1])
  await p.keyboard.press('Backspace')
  ok(await until((x) => window.typeOf(x) === 'p', e2.ids[1]), '⌫ on an EMPTY heading turns it into a paragraph')
  ok((await blocksOf(e2.pageId)).length === 2, '  and keeps the block (no merge on that keystroke)')
  ok(await caretIn(e2.ids[1]), '  with the caret still in it')
  await p.keyboard.press('Backspace')
  ok(await until((pg) => window.blocksOn(pg).length === 1, e2.pageId), '  and the next ⌫ merges it into the block above')

  // lists: ⏎ continues the list, ⏎ on an empty item leaves it
  const l = await fresh('List', [{ type: 'bullet', html: 'one' }])
  await focusEnd(l.ids[0])
  await p.keyboard.press('Enter')
  ok(await until((pg) => window.blocksOn(pg).length === 2, l.pageId), '⏎ at the end of a bullet makes a new item')
  bs = await blocksOf(l.pageId)
  ok(bs[1].type === 'bullet', `  another bullet (got ${bs[1].type})`)
  await caretIn(bs[1].id)
  await p.keyboard.type('two')
  await p.keyboard.press('Enter')
  ok(await until((pg) => window.blocksOn(pg).length === 3, l.pageId), '⏎ again makes a third, empty bullet')
  bs = await blocksOf(l.pageId)
  await caretIn(bs[2].id)
  await p.keyboard.press('Enter')
  const exitList = await until((pg) => { const b = window.blocksOn(pg); return b.length === 3 && b[2].type === 'p' }, l.pageId)
  bs = await blocksOf(l.pageId)
  ok(exitList, `⏎ on an EMPTY bullet leaves the list: the item becomes a paragraph, no fourth bullet (got ${bs.map((b) => b.type).join(', ')})`)
  // what follows only means something once the item has left the list; on a
  // build where it did not, it is one red row rather than three slow ones
  if (exitList) {
    ok(await caretIn(bs[2].id), '  and the caret stays in it')
    await p.keyboard.type('prose')
    ok(await until((x) => htmlOf(x) === 'prose', bs[2].id), '  so what is typed next is prose')
    const items = await p.evaluate(() => [...document.querySelectorAll('.sp-main ul > li, .sp-main ol > li')].map((li) => li.textContent.trim()))
    ok(items.includes('one') && items.includes('two') && !items.includes('prose'), `  drawn outside the list (list items: ${JSON.stringify(items)})`)
  } else ok(false, '  (its caret, its text and where it is drawn: not checked, the item never left the list)')

  // a nested empty item steps OUT one level first, and stays a list item
  const n = await fresh('Nested list', [{ type: 'bullet', html: 'parent', id: 'np' }, { type: 'bullet', html: '', id: 'nc', parent: 'np' }])
  await focusEnd(n.ids[1])
  await p.keyboard.press('Enter')
  const nb = await until((pg) => { const b = window.blocksOn(pg); return b.length === 2 && !b[1].parent && b[1].type === 'bullet' }, n.pageId)
  bs = await blocksOf(n.pageId)
  ok(nb, `⏎ on an empty NESTED bullet outdents it one level, still a bullet (got ${bs.map((b) => `${b.type}${b.parent ? ' (nested)' : ''}`).join(', ')})`)
  if (nb) {
    ok(await caretIn(n.ids[1]), '  with the caret still in it')
    const indent = await p.evaluate(([a, b]) => {
      const r = (x) => document.querySelector(`[data-edit="${x}"]`)?.getBoundingClientRect().left
      return [r(a), r(b)]
    }, n.ids)
    ok(Math.abs(indent[0] - indent[1]) < 1, `  and is drawn at its parent's indent (${indent.map(Math.round).join(' vs ')})`)
  } else ok(false, '  (its caret and indent: not checked, the item was not outdented)')

  // the item's EFFECTIVE parent decides, not whatever `parent` names: here it
  // names a bullet drawn below it, the item is drawn top-level, and ⏎ must take
  // it out of the list rather than refuse an outdent with "not nested"
  await open('p-stale')
  await focusEnd('st1')
  await p.keyboard.press('Enter')
  ok(await until(() => window.typeOf('st1') === 'p'),
    `⏎ on an empty item whose stored parent sits below it (a merge's leftover) leaves the list (got ${(await types(['st1']))[0]})`)

  // to-dos too: an empty to-do + ⏎ is a paragraph
  const td = await fresh('Todos', [{ type: 'todo', html: 'task', done: false }, { type: 'todo', html: '', done: false }])
  await focusEnd(td.ids[1])
  await p.keyboard.press('Enter')
  ok(await until((pg) => { const b = window.blocksOn(pg); return b.length === 2 && b[1].type === 'p' }, td.pageId),
    '⏎ on an empty to-do leaves the list as well')
}

// ── the / menu ───────────────────────────────────────────────────────────────
console.log('\nthe / menu\n')
{
  const { ids } = await fresh('Slash', [{ type: 'p', html: '' }, { type: 'p', html: '' }, { type: 'p', html: '' }])
  await focusEnd(ids[0])
  await p.keyboard.press('/')
  ok(await until(() => document.activeElement?.matches('.sp-pop[role=listbox] input.sp-find') ?? false),
    '/ on an empty line opens the block menu with the filter focused')
  const all = await p.locator('.sp-pop[role=listbox] [role=option]').count()
  ok(all >= 10, `  and it lists the block types (${all} options)`)
  await p.keyboard.type('head')
  ok(await until(() => [...document.querySelectorAll('.sp-pop[role=listbox] [role=option]')].length === 6),
    'typing filters it: "head" leaves the three headings and the three toggle headings')
  const first = await p.locator('.sp-pop [role=option].sp-sel').getAttribute('data-insert')
  await p.keyboard.press('ArrowDown')
  const second = await p.locator('.sp-pop [role=option].sp-sel').getAttribute('data-insert')
  ok(first !== second && !!second, `↓ moves the highlight (${first} → ${second})`)
  await p.keyboard.press('Enter')
  ok(await until((x) => { const b = window.blockOf(x); return b?.type === 'h2' && !b.html }, ids[0]),
    '⏎ turns the line into the highlighted type (Heading 2), and the "/" is not left in it')
  ok(await p.locator('.sp-pop[role=listbox]').count() === 0, '  and the menu is gone')
  ok(await until((x) => window.caretBlock() === x, ids[0]),
    '  and the caret is back in the block')

  // Escape closes, and changes nothing
  await focusEnd(ids[1])
  await p.keyboard.press('/')
  await until(() => !!document.querySelector('.sp-pop[role=listbox]'))
  await p.keyboard.press('Escape')
  ok(await until(() => !document.querySelector('.sp-pop[role=listbox]')), 'Esc closes the / menu')
  ok(await until((x) => window.caretBlock() === x, ids[1]), '  and gives the caret back')
  ok((await types([ids[1]]))[0] === 'p', '  and the block is still a paragraph')

  // a toggle has no markdown trigger; the / menu is how one is made
  await focusEnd(ids[2])
  await p.keyboard.press('/')
  await until(() => !!document.querySelector('.sp-pop[role=listbox] input.sp-find'))
  await p.keyboard.type('toggle')
  await until(() => document.querySelector('.sp-pop [role=option].sp-sel')?.getAttribute('data-insert') !== null)
  await p.keyboard.press('Enter')
  ok(await until((x) => window.typeOf(x) === 'toggle', ids[2]),
    '/toggle ⏎ makes a toggle')
}

// ── [[ links a page ─────────────────────────────────────────────────────────
console.log('\n[[ page links\n')
{
  const { ids } = await fresh('Linking', [{ type: 'p', html: '' }])
  await focusEnd(ids[0])
  await p.keyboard.type('See [[')
  ok(await until(() => document.activeElement?.matches('[role=dialog] input.sp-find') ?? false), '[[ opens the page picker with its search focused')
  await p.keyboard.type('zebra')
  ok(await until(() => [...document.querySelectorAll('[role=dialog] .sp-result')].some((r) => r.textContent.includes('Zebra crossing notes'))),
    '  typing finds the page by title')
  await p.keyboard.press('Enter')
  ok(await until((x) => /^See <a href="#p\/p-zebra">Zebra crossing notes<\/a>/.test(htmlOf(x)), ids[0]),
    `picking it writes a link to that page in place of the [[ (got ${JSON.stringify(await htmlOf(ids[0]))})`)
  const link = p.locator(`[data-edit="${ids[0]}"] a[href="#p/p-zebra"]`)
  if (await link.count()) await link.click()
  ok(await until(() => !!document.querySelector('[data-page-title="p-zebra"]')), 'clicking the link opens the linked page')
}

// ── inline formatting ───────────────────────────────────────────────────────
console.log('\ninline formatting\n')
{
  const { ids } = await fresh('Marks', [{ type: 'p', html: 'bold then italic then colour' }])
  const word = async (w) => {
    // a double-click selects one word, exactly as a person would
    const box = await p.evaluate(([id, w]) => {
      const host = document.querySelector(`[data-edit="${id}"]`)
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.data.indexOf(w)
        if (i < 0) continue
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length)
        const b = r.getBoundingClientRect()
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
      }
      return null
    }, [ids[0], w])
    await p.mouse.dblclick(box.x, box.y)
    await until((w) => getSelection()?.toString().trim() === w, w)
  }
  await word('bold')
  await p.keyboard.press(`${MOD}+b`)
  ok(await until((x) => htmlOf(x).startsWith('<strong>bold</strong>'), ids[0]), `⌘B bolds the selected word (got ${JSON.stringify(await htmlOf(ids[0]))})`)
  await word('italic')
  await p.keyboard.press(`${MOD}+i`)
  ok(await until((x) => htmlOf(x).includes('<em>italic</em>'), ids[0]), '⌘I italicises the selected word')
  await word('colour')
  const bar = p.locator('.sp-fmt')
  ok(await until(() => !!document.querySelector('.sp-fmt')), 'selecting words shows the formatting bar')
  const geo = await p.evaluate(() => {
    const r = getSelection().getRangeAt(0).getBoundingClientRect()
    const b = document.querySelector('.sp-fmt').getBoundingClientRect()
    return { sel: { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, bar: { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width } }
  })
  ok(geo.bar.w > 0 && (geo.bar.bottom <= geo.sel.top + 1 || geo.bar.top >= geo.sel.bottom - 1),
    `  beside the selection, never over it (bar ${Math.round(geo.bar.top)}–${Math.round(geo.bar.bottom)}, selection ${Math.round(geo.sel.top)}–${Math.round(geo.sel.bottom)})`)
  await bar.locator('button[aria-label="Color"]').click()
  const red = bar.locator('button.sp-fmt-sw.sp-fg-red')
  ok(await until(() => !!document.querySelector('.sp-fmt .sp-fmt-sw.sp-fg-red')), '  its Color button opens the palette')
  await red.click()
  ok(await until((x) => htmlOf(x).includes('<span class="sp-fg-red">colour</span>'), ids[0]),
    `a swatch colours the selected text (got ${JSON.stringify(await htmlOf(ids[0]))})`)
  const ink = await p.evaluate((id) => {
    const host = document.querySelector(`[data-edit="${id}"]`)
    const span = host.querySelector('span.sp-fg-red')
    return span ? [getComputedStyle(span).color, getComputedStyle(host).color] : null
  }, ids[0])
  ok(ink && ink[0] !== ink[1], `  and it renders in a different ink from the paragraph (${ink?.join(' vs ')})`)
  // one action, one step
  await p.keyboard.press(`${MOD}+z`)
  ok(await until((x) => !htmlOf(x).includes('sp-fg-red') && htmlOf(x).includes('<em>italic</em>'), ids[0]),
    '⌘Z takes away the colour alone, one step')
}

// ── reading view ─────────────────────────────────────────────────────────────
console.log('\nreading view\n')
{
  const { ids, pageId } = await fresh('Reading', [{ type: 'p', html: 'Read me' }, { type: 'p', html: '' }])
  // Something for BOTH ⌘Z and ⇧⌘Z to act on, each checked on its own: an edit
  // typed and then undone leaves " now" on the redo stack and the page's own
  // making on the undo stack. (Pressed as a pair and checked once, an undo and
  // a redo cancel out, and a reading view that obeyed both would pass.)
  await focusEnd(ids[0])
  await p.keyboard.type(' now')
  await until((x) => htmlOf(x) === 'Read me now', ids[0])
  await p.keyboard.press(`${MOD}+z`)
  await until((x) => htmlOf(x) === 'Read me', ids[0])
  const settle = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))))
  const before = await model((pg) => JSON.stringify(window.blocksOn(pg)), pageId)
  const pages = await model(() => window.bento.doc.pages.length)
  await p.locator('.sp-readtoggle').click()
  ok(await until(() => !!document.querySelector('.sp-reading') && document.querySelector('.sp-readtoggle')?.getAttribute('aria-pressed') === 'true'),
    'the eye switches to reading view')
  const editable = await p.evaluate(() => [...document.querySelectorAll('[data-edit], [data-cell]')].filter((n) => n.isContentEditable).length)
  ok(editable === 0, `no block is editable in reading view (${editable} editable)`)
  ok(await p.locator('.sp-gutter').count() === 0, '  and there is no drag grip or + in the margin')
  const box = await p.locator(`[data-block-id="${ids[0]}"]`).boundingBox()
  await p.mouse.click(box.x + box.width - 4, box.y + box.height / 2)
  await p.keyboard.type('xyz')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Backspace')
  await p.keyboard.press(`${MOD}+b`)
  const b2 = await p.locator(`[data-block-id="${ids[1]}"]`).boundingBox()
  await p.mouse.click(b2.x + 4, b2.y + b2.height / 2)
  await p.keyboard.press('/')
  // the keys a reader's hand can still reach: undo, redo, new page, new
  // issue, today's journal entry (which makes the page when it is missing)
  const unchanged = async () => { await settle(); return await model((pg) => JSON.stringify(window.blocksOn(pg)), pageId) === before }
  await p.keyboard.press(`${MOD}+z`)
  ok(await unchanged(), '⌘Z undoes nothing in reading view')
  await p.keyboard.press(`${MOD}+Shift+z`)
  ok(await unchanged(), '⇧⌘Z redoes nothing in reading view (" now" waits on the redo stack)')
  await p.keyboard.press(`${MOD}+y`)
  ok(await unchanged(), '⌘Y redoes nothing either')
  await p.keyboard.press(`${MOD}+Alt+n`)
  await p.keyboard.press(`${MOD}+Shift+i`)
  await p.keyboard.press(`${MOD}+Shift+j`)
  // every key above is handled synchronously; a frame lets any repaint land
  await settle()
  const after = await model((pg) => JSON.stringify(window.blocksOn(pg)), pageId)
  ok(after === before, 'typing, ⏎, ⌫ and ⌘B change nothing in reading view')
  ok(await p.locator('.sp-pop[role=listbox]').count() === 0, '  and / opens no block menu')
  ok(await model(() => window.bento.doc.pages.length) === pages && await until((pg) => !!document.querySelector(`[data-page-title="${pg}"]`), pageId),
    '  nor do ⌘Z, ⇧⌘Z, ⌘⌥N, ⇧⌘I or ⇧⌘J: no undo, no new page, issue or journal entry, still on this page')
  // ⌘F still finds in reading view, but Replace all is an edit: the pair is
  // not drawn, and the button refuses even if it is reached
  await p.keyboard.press(`${MOD}+f`)
  ok(await until(() => document.activeElement?.matches('.sp-findbar input[aria-label="Find"]') ?? false), '⌘F opens the find bar in reading view')
  await p.keyboard.type('Read')
  ok(await until(() => /found/.test(document.querySelector('.sp-findcount')?.textContent ?? '')), '  and finds')
  const repBoxes = await p.evaluate(() => [...document.querySelectorAll('.sp-findbar input[aria-label="Replace with"], .sp-findbar button[aria-label="Replace all"]')]
    .map((n) => n.getBoundingClientRect()).map((r) => r.width * r.height))
  ok(repBoxes.length === 2 && repBoxes.every((a) => a === 0), `  but draws no Replace field or Replace all button (areas ${repBoxes.join(', ')})`)
  p.once('dialog', (d) => d.accept())
  await p.evaluate(() => {
    document.querySelector('.sp-findbar input[aria-label="Replace with"]').value = 'Wrote'
    document.querySelector('.sp-findbar button[aria-label="Replace all"]').click()
  })
  ok(await unchanged(), '  and Replace all, reached anyway, changes nothing')
  await p.locator('.sp-findbar input[aria-label="Find"]').focus()
  await p.keyboard.press('Escape')
  ok(await until(() => !document.querySelector('.sp-findbar')), 'Esc in the find bar closes it')
  ok(!!(await p.locator('.sp-app.sp-reading').count()), '  and only it: the reader is still in reading view')
  await p.keyboard.press('Escape')
  ok(await until(() => !document.querySelector('.sp-reading')), 'Esc leaves reading view')
  const editableAgain = await p.evaluate((id) => document.querySelector(`[data-edit="${id}"]`)?.isContentEditable, ids[0])
  ok(editableAgain === true, '  and the page is editable again')
  await focusEnd(ids[0])
  await p.keyboard.press(`${MOD}+Shift+z`)
  ok(await until((x) => htmlOf(x) === 'Read me now', ids[0]), '  where ⇧⌘Z works again: the edit undone before reading comes back')
}

ok(errors.length === 0, `no uncaught error in the page${errors.length ? ': ' + errors.join(' | ') : ''}`)
await browser.close()
done('editing')
