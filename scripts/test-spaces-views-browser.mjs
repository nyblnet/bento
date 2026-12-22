// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Finding, moving and the views of bento/spaces, driven by a person's keyboard
// and mouse: ⌘K, ⌘F, dragging a block by its grip, dragging a page in the
// tree, dragging a card across the board, and walking a table with ⇥ and ⏎.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-views-browser.mjs
//
// The companion of scripts/test-spaces-editing-browser.mjs (typing, markdown,
// ⏎/⌫, the / menu, [[ and marks); the harness, the fixture and the reasons for
// both are in scripts/lib/spaces-editing.mjs and the head of that rig.
//
// EVERY DRAG HERE IS A REAL ONE. HTML5 drag and drop starts only from trusted
// pointer movement, so `page.mouse` presses, travels and releases, and
// Chromium itself produces dragstart → dragover → drop. A result is read twice:
// from the MODEL (the order of `blocks`, a page's `parent`, an issue's status)
// and from the SCREEN (getBoundingClientRect order and containment), because a
// model that changed under a page that did not repaint is still a bug.
import { boot, done, ok } from './lib/spaces-editing.mjs'

// Wide: the fixture's board has six status columns, and at 1280 the last two
// are past the window's edge, where no drag can reach them without scrolling.
const { p, ctx, browser, errors, fresh, open, model, until, focusEnd, centre, drag, MOD } = await boot({ viewport: { width: 1920, height: 1000 } })

// ── ⌘K quick open ────────────────────────────────────────────────────────────
console.log('\n⌘K quick open\n')
{
  await open('p-home')
  await p.keyboard.press(`${MOD}+k`)
  ok(await until(() => document.activeElement?.matches('[role=dialog] input.sp-find') ?? false),
    '⌘K with nothing selected opens the search, focused')
  await p.keyboard.type('quagga')
  ok(await until(() => [...document.querySelectorAll('[role=dialog] .sp-result')].some((r) => r.textContent.includes('Zebra crossing notes'))),
    '  a word from the BODY of a page finds that page')
  const results = await p.locator('[role=dialog] .sp-result').count()
  ok(results === 1, `  and only that page (${results} result${results === 1 ? '' : 's'})`)
  await p.keyboard.press('Enter')
  ok(await until(() => !!document.querySelector('[data-page-title="p-zebra"]')), '⏎ opens it')
  ok(await until(() => !document.querySelector('[role=dialog] input.sp-find')), '  and the search closes')
  ok(await p.locator('.sp-tree a[aria-current="page"]').getAttribute('href') === '#p/p-zebra', '  and the tree marks it as the page you are on')

  // ↓ walks the results
  await open('p-home')
  await p.keyboard.press(`${MOD}+k`)
  await until(() => document.activeElement?.matches('[role=dialog] input.sp-find') ?? false)
  await p.keyboard.type('issue')
  ok(await until(() => document.querySelectorAll('[role=dialog] .sp-result').length >= 4), '"issue" finds the four issues')
  const sel = () => p.locator('[role=dialog] .sp-result.sp-sel strong').textContent({ timeout: 1000 }).catch(() => null)
  const firstTitle = await sel()
  await p.keyboard.press('ArrowDown')
  const secondTitle = await sel()
  ok(!!secondTitle && firstTitle !== secondTitle, `  ↓ moves the highlight (${firstTitle} → ${secondTitle})`)
  await p.keyboard.press('Enter')
  const opened = await until((t) => document.querySelector('[data-page-title]')?.textContent === t, secondTitle)
  ok(opened, `  ⏎ opens the highlighted one ("${secondTitle}")`)
  await p.keyboard.press(`${MOD}+k`)
  await until(() => !!document.querySelector('[role=dialog] input.sp-find'))
  await p.keyboard.press('Escape')
  ok(await until(() => !document.querySelector('[role=dialog] input.sp-find')), 'Esc closes the search')
}

// ── ⌘F find ─────────────────────────────────────────────────────────────────
console.log('\n⌘F find\n')
{
  const FIND = '.sp-findbar input[aria-label="Find"]'
  await open('p-home')
  await p.keyboard.press(`${MOD}+f`)
  ok(await until(() => document.activeElement?.matches('.sp-findbar input[aria-label="Find"]') ?? false), '⌘F opens the find bar, focused')
  await p.keyboard.type('quagga')
  ok(await until(() => document.querySelector('.sp-findcount')?.textContent === '1 found'), '  it counts the matches across the space ("1 found")')
  await p.keyboard.press('Enter')
  ok(await until(() => !!document.querySelector('[data-page-title="p-zebra"]')), '⏎ goes to the page holding the match')
  ok(await until(() => document.querySelector('[data-block-id="z1"]')?.classList.contains('sp-hit')), '  and lights the block that holds it')
  // the block was below the first screen: arriving must bring it into view
  ok(await until(() => {
    const r = document.querySelector('[data-block-id="z1"]').getBoundingClientRect()
    return r.top >= 0 && r.bottom <= innerHeight
  }), '  scrolled into view (measured, the block is inside the window)')
  ok(await until(() => document.querySelector('.sp-findcount')?.textContent === '1 of 1'), '  and the count says which match this is ("1 of 1")')

  // several matches: ⏎ steps through them in order
  await p.locator(FIND).click()
  await p.keyboard.press(`${MOD}+a`)
  await p.keyboard.type('Filler line 2')
  ok(await until(() => document.querySelector('.sp-findcount')?.textContent === '11 found'),
    `"Filler line 2" counts every occurrence, 2 and 20–29 (${await p.locator('.sp-findcount').textContent()})`)
  await p.keyboard.press('Enter')
  ok(await until(() => document.querySelector('[data-block-id="zf1"]')?.classList.contains('sp-hit')), '  ⏎ lights the first')
  await p.keyboard.press('Enter')
  ok(await until(() => document.querySelector('[data-block-id="zf19"]')?.classList.contains('sp-hit')), '  ⏎ again the second')
  await p.keyboard.press('Shift+Enter')
  ok(await until(() => document.querySelector('.sp-findcount')?.textContent === '1 of 11'), '  ⇧⏎ goes back')
  await p.keyboard.press('Escape')
  ok(await until(() => !document.querySelector('.sp-findbar')), 'Esc closes the find bar')
}

// ── dragging a block by its grip ─────────────────────────────────────────────
console.log('\ndrag a block\n')
{
  const { pageId, ids } = await fresh('Reorder', ['Alpha', 'Bravo', 'Charlie', 'Delta'].map((html) => ({ type: 'p', html })))
  const [A, B, C, D] = ids
  const order = () => model((pg) => window.blocksOn(pg).map((b) => b.html), pageId)
  const onScreen = () => p.evaluate((xs) => xs
    .map((x) => ({ x, top: document.querySelector(`[data-block-id="${x}"]`).getBoundingClientRect().top }))
    .sort((a, b) => a.top - b.top).map((r) => document.querySelector(`[data-edit="${r.x}"]`).textContent), ids)

  const grip = (id) => `[data-block-id="${id}"] > .sp-gutter > .sp-ghost[draggable="true"]`
  const dragBlock = async (moved, onto) => {
    // hover the block first: the grip is the margin's, revealed on hover
    await p.locator(`[data-block-id="${moved}"]`).hover()
    const from = await centre(grip(moved))
    const to = await centre(`[data-block-id="${onto}"]`)
    await drag(from, to)
  }

  await dragBlock(C, A)
  ok(await until((pg) => window.blocksOn(pg).map((b) => b.html).join() === 'Alpha,Charlie,Bravo,Delta', pageId),
    `dragging Charlie's grip onto Alpha moves it to just after Alpha (model: ${(await order()).join(', ')})`)
  ok((await onScreen()).join() === 'Alpha,Charlie,Bravo,Delta', `  and the page draws it there (screen: ${(await onScreen()).join(', ')})`)
  await dragBlock(A, D)
  ok(await until((pg) => window.blocksOn(pg).map((b) => b.html).join() === 'Charlie,Bravo,Delta,Alpha', pageId),
    `dragging Alpha DOWN onto Delta moves it to the end (model: ${(await order()).join(', ')})`)
  ok((await onScreen()).join() === 'Charlie,Bravo,Delta,Alpha', `  and on screen (${(await onScreen()).join(', ')})`)
  ok(await p.locator('.sp-dropline, .sp-dragging').count() === 0, '  and no drop line or dragging mark is left behind')
  await p.keyboard.press('Escape')
  await focusEnd(B)
  await p.keyboard.press(`${MOD}+z`)
  ok(await until((pg) => window.blocksOn(pg).map((b) => b.html).join() === 'Alpha,Charlie,Bravo,Delta', pageId),
    '⌘Z undoes one drag, exactly')

  // a container carries its body
  const t = await fresh('Reorder toggle', [
    { type: 'toggle', html: 'Fold', open: true, id: 'tg' }, { type: 'p', html: 'inside', parent: 'tg' }, { type: 'p', html: 'after' },
  ])
  await dragBlock(t.ids[0], t.ids[2])
  ok(await until((pg) => {
    const b = window.blocksOn(pg)
    return b.map((x) => x.html).join() === 'after,Fold,inside' && b[2].parent === b[1].id
  }, t.pageId), 'dragging a toggle moves its body with it, still inside it')
}

// ── the page tree ────────────────────────────────────────────────────────────
console.log('\ndrag a page in the tree\n')
{
  await open('p-home')
  // Counted, not trusted: the sidebar is emptied and refilled on every change
  // to the tree, and its drop listener used to be added on each refill. By now
  // the rig has painted the tree dozens of times.
  const cdp = await ctx.newCDPSession(p)
  const { result: side } = await cdp.send('Runtime.evaluate', { expression: 'document.querySelector("nav.sp-side")' })
  const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: side.objectId })
  const drops = listeners.filter((l) => l.type === 'drop').length
  ok(drops === 1, `the sidebar has ONE drop listener after many repaints of the tree (${drops})`)
  await cdp.detach()
  const row = (id) => `.sp-tree a.sp-treelink[href="#p/${id}"]`
  await drag(await centre(row('p-tree-b')), await centre(row('p-tree-a')))
  ok(await until(() => window.bento.getPage('p-tree-b')?.parent === 'p-tree-a'),
    'dropping Tree Bravo on Tree Alpha makes it Alpha\'s child page')
  const geo = await p.evaluate(([a, b]) => {
    const ra = document.querySelector(a)?.querySelector('span:not(.sp-tree-ico)')?.getBoundingClientRect()
    const rb = document.querySelector(b)?.querySelector('span:not(.sp-tree-ico)')?.getBoundingClientRect()
    const rows = [...document.querySelectorAll('.sp-tree a.sp-treelink')].map((x) => x.getAttribute('href'))
    return { aLeft: ra?.left, bLeft: rb?.left, next: rows[rows.indexOf('#p/p-tree-a') + 1] }
  }, [row('p-tree-a'), row('p-tree-b')])
  ok(geo.next === '#p/p-tree-b' && geo.bLeft > geo.aLeft + 4,
    `  and the tree draws it under Alpha, indented (${Math.round(geo.aLeft)} → ${Math.round(geo.bLeft)})`)
  // and back out: the empty sidebar below the tree makes a page top-level
  const below = await p.evaluate(() => {
    const side = document.querySelector('.sp-tree').closest('aside, nav, .sp-side, [class*="side"]') ?? document.querySelector('.sp-tree').parentElement
    const s = side.getBoundingClientRect()
    const last = [...side.querySelectorAll('.sp-tree, .sp-archived')].pop().getBoundingClientRect()
    return { x: s.left + s.width / 2, y: Math.min(s.bottom - 20, last.bottom + 40) }
  })
  await drag(await centre(row('p-tree-b')), below)
  ok(await until(() => !window.bento.getPage('p-tree-b')?.parent), 'dropping it on the empty sidebar below makes it top-level again')
  // ONE drop is ONE step: the sidebar's drop listener used to be added again
  // on every repaint of the tree, so a drop committed once per paint since boot
  await p.keyboard.press(`${MOD}+z`)
  ok(await until(() => window.bento.getPage('p-tree-b')?.parent === 'p-tree-a'), '  and one ⌘Z puts it back under Alpha: one drop, one undo step')
  await p.keyboard.press(`${MOD}+Shift+z`)
  ok(await until(() => !window.bento.getPage('p-tree-b')?.parent), '  ⇧⌘Z takes it out again')
  // a page cannot be dropped into its own subtree
  await drag(await centre(row('p-tree-a')), await centre(row('p-tree-b')))
  await until(() => window.bento.getPage('p-tree-a')?.parent === 'p-tree-b')
  await drag(await centre(row('p-tree-b')), await centre(row('p-tree-a')))
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))))
  const cyc = await model(() => [window.bento.getPage('p-tree-a')?.parent, window.bento.getPage('p-tree-b')?.parent ?? null])
  ok(cyc[0] === 'p-tree-b' && cyc[1] === null, `dropping a page into its own child is refused, nothing changes (Alpha under ${cyc[0]}, Bravo under ${cyc[1]})`)
}

// ── the board ────────────────────────────────────────────────────────────────
console.log('\nthe board\n')
{
  await open('p-board')
  const status = (id) => model((x) => window.bento.getPage(x).blocks.find((b) => b.type === 'prop' && b.key === 'status')?.value, id)
  const card = (id) => `.sp-issue[data-issue="${id}"]`
  const col = (g) => `.sp-col[data-group="${g}"]`
  ok(await p.locator(`${col('todo')} ${card('i1')}`).count() === 1, 'the board draws First issue in the Todo column')
  const done = await p.locator(col('done')).boundingBox()
  await drag(await centre(card('i1')), { x: done.x + done.width / 2, y: done.y + done.height - 12 })
  ok(await until((x) => window.bento.getPage(x).blocks.find((b) => b.type === 'prop' && b.key === 'status')?.value === 'done', 'i1'),
    `dragging its card to the Done column sets its status to done (got ${await status('i1')})`)
  ok(await until(([c, k]) => {
    const r = document.querySelector(c)?.getBoundingClientRect()
    const k2 = document.querySelector(k)?.getBoundingClientRect()
    return r && k2 && k2.left >= r.left && k2.right <= r.right && k2.top >= r.top && k2.bottom <= r.bottom
  }, [col('done'), card('i1')]), '  and the card is drawn inside the Done column (measured)')
  const label = await model(() => window.bento.getPage('i1').blocks.find((b) => b.key === 'status')?.html)
  ok(/Done/.test(label ?? ''), `  the readable form an older build shows moves with it (${JSON.stringify(label)})`)
  ok(await status('i2') === 'todo' && await status('i3') === 'doing', '  and no other card moved')
  // within a column: the hand order is the order of doc.pages
  const doing = await p.locator(col('doing')).boundingBox()
  await drag(await centre(card('i2')), { x: doing.x + doing.width / 2, y: doing.y + doing.height - 12 })
  ok(await until((x) => window.bento.getPage(x).blocks.find((b) => b.key === 'status')?.value === 'doing', 'i2'), 'a second card dragged into In progress')
  const third = await centre(card('i3'))
  const i3box = await p.locator(card('i3')).boundingBox()
  await drag(await centre(card('i2')), { x: third.x, y: i3box.y + 4 })
  const inOrder = await until(([a, b]) => {
    const ra = document.querySelector(a)?.getBoundingClientRect(), rb = document.querySelector(b)?.getBoundingClientRect()
    return ra && rb && ra.top < rb.top
  }, [card('i2'), card('i3')])
  ok(inOrder, 'dropping it on the top half of Third issue puts it above Third issue (measured)')
  await p.keyboard.press(`${MOD}+z`)
  ok(await until(() => {
    const pages = window.bento.doc.pages.map((x) => x.id)
    return pages.indexOf('i3') < pages.indexOf('i2')
  }), '⌘Z puts the hand order back in one step')
}

// ── the table view and the table block ───────────────────────────────────────
console.log('\ntables\n')
{
  await open('p-table')
  const cell = (pg) => `.sp-view-table [data-cell-page="${pg}"][data-cell-field="status"]`
  ok(await p.locator('.sp-view-table tbody tr').count() === 4, 'the table view has a row per issue')
  await p.locator(cell('i3')).focus()
  await p.keyboard.press('Tab')
  await p.keyboard.press('Tab')
  const at = await model(() => document.activeElement?.getAttribute('data-cell-page'))
  const rowsOrder = await model(() => [...document.querySelectorAll('.sp-view-table tbody [data-cell-page]')].map((b) => b.getAttribute('data-cell-page')))
  const next = rowsOrder[rowsOrder.indexOf('i3') + 1]
  ok(!!next && at === next, `⇥ walks down the status column to the next row's cell (${at})`)
  await p.keyboard.press('Enter')
  ok(await until(() => [...document.querySelectorAll('[role=menu] [role=menuitem], [role=menu] [role=menuitemradio]')].some((r) => /Cancelled/.test(r.textContent))),
    '⏎ on a cell opens its value picker')
  // ↓ walks the options (the kernel menu's own keys); stop on Cancelled
  let steps = 0
  while (steps++ < 10 && !(await model(() => /Cancelled/.test(document.activeElement?.closest('[role=menuitem]')?.textContent ?? '')))) {
    await p.keyboard.press('ArrowDown')
  }
  await p.keyboard.press('Enter')
  ok(await until((x) => window.bento.getPage(x).blocks.find((b) => b.key === 'status')?.value === 'cancelled', next),
    `  ↓ and ⏎ choose a value: that page's status is now cancelled (${next})`)
  ok(await until((x) => /Cancelled/.test(document.querySelector(`.sp-view-table [data-cell-page="${x}"][data-cell-field="status"]`)?.textContent ?? ''), next),
    '  and the cell shows it')

  // the TABLE BLOCK is a grid you type into
  const { ids } = await fresh('Grid', [{ type: 'table', rows: [['', ''], ['', '']], cols: [1, 1], colAlign: ['', ''] }])
  const T = ids[0]
  const seat = (r, c) => `[data-cell="${T}"][data-r="${r}"][data-c="${c}"]`
  await p.locator(seat(0, 0)).click()
  const rows = () => model((x) => window.blockOf(x)?.rows, T)
  const inSeat = (r, c) => until(([x, r, c]) => {
    const a = document.activeElement
    return a?.dataset.cell === x && a.dataset.r === String(r) && a.dataset.c === String(c)
  }, [T, r, c])
  ok(await inSeat(0, 0), 'a click puts the caret in a cell')
  await p.keyboard.type('a')
  await p.keyboard.press('Tab')
  ok(await inSeat(0, 1), '⇥ moves to the next cell')
  await p.keyboard.type('b')
  await p.keyboard.press('Tab')
  ok(await inSeat(1, 0), '⇥ at the end of a row wraps to the next row')
  await p.keyboard.type('c')
  await p.keyboard.press('Enter')
  ok(await until((x) => window.blockOf(x)?.rows?.length === 3, T), '⏎ on the last row adds a row')
  ok(await inSeat(2, 0), '  and moves down into it, same column')
  await p.keyboard.type('d')
  await p.keyboard.press('Shift+Tab')
  ok(await inSeat(1, 1), '⇧⇥ goes back a cell, across the row boundary')
  await p.keyboard.type('e')
  ok(await until((x) => JSON.stringify(window.blockOf(x)?.rows) === JSON.stringify([['a', 'b'], ['c', 'e'], ['d', '']]), T),
    `what was typed is in the right cells (${JSON.stringify(await rows())})`)
  const drawn = await p.evaluate((x) => [...document.querySelectorAll(`[data-cell="${x}"]`)].map((td) => {
    const r = td.getBoundingClientRect()
    return { t: td.textContent, r: td.dataset.r, c: td.dataset.c, x: Math.round(r.left), y: Math.round(r.top) }
  }), T)
  const at00 = drawn.find((d) => d.r === '0' && d.c === '0'), at11 = drawn.find((d) => d.r === '1' && d.c === '1')
  ok(at00 && at11 && at11.x > at00.x && at11.y > at00.y && at11.t === 'e', '  and drawn as a grid: cell (1,1) is right of and below (0,0)')
  await p.keyboard.press('Tab')
  ok(await inSeat(2, 0), '⇥ walks on into the last row')
  await p.keyboard.press('Tab')
  ok(await inSeat(2, 1) && await model((x) => window.blockOf(x)?.rows?.length, T) === 3, '⇥ to the last cell does not add a row yet')
  await p.keyboard.press('Tab')
  ok(await until((x) => window.blockOf(x)?.rows?.length === 4, T), '⇥ OFF the last cell adds a row, which is how a table is filled in')
  ok(await inSeat(3, 0), '  and starts it at its first cell')
}

ok(errors.length === 0, `no uncaught error in the page${errors.length ? ': ' + errors.join(' | ') : ''}`)
await browser.close()
done('views')
