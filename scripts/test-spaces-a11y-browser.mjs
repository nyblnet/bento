// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Spaces through Chromium's accessibility tree: landmarks, the page tree, and
// the basics an axe run would flag — measured in the built single file.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-a11y-browser.mjs
//
// No axe-core: it is not in any node_modules here and the rigs take no network.
// The rules below are the targeted half of axe that this app can break, read
// off the tree the browser actually builds (CDP Accessibility.getFullAXTree),
// not off attributes we wrote:
//   1. LANDMARKS — one banner, one main NAMED for the page in view, the page
//      list as a navigation landmark holding a tree.
//   2. THE TREE — role tree/treeitem, aria-level, setsize/posinset, expanded on
//      a page that owns pages, selected on the page in view, ONE tab stop
//      (roving tabindex), and the WAI-ARIA keys with trusted key presses:
//      ↓ ↑ Home End → ← type-ahead Enter, with folding hiding the subtree from
//      the accessibility tree (not just from the eye).
//   3. EVERY CONTROL HAS A NAME — buttons, links, menu items, tree items,
//      checkboxes, text fields, options — on five page shapes, with a menu
//      open and with a dialog open.
//   4. images: every <img> has alt (or is presentational); role=img is named.
//   5. no duplicate ids, and every aria-labelledby/-describedby/-controls
//      points at an element that exists.
//   6. dialogs are aria-modal and named; menus are role=menu, named, rows
//      menuitem.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const NAMED = new Set([
  'button', 'link', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'treeitem', 'checkbox', 'radio',
  'textbox', 'searchbox', 'combobox', 'tab', 'switch', 'option', 'slider', 'spinbutton', 'tree', 'menu', 'dialog',
])

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await ctx.route(/^https?:/, (r) => r.abort())
const p = await ctx.newPage()
p.on('pageerror', (e) => ok(false, `no page error (${e.message})`))
p.on('dialog', (d) => void d.dismiss())
// A missing control fails a row in seconds; it must never hang the run.
p.setDefaultTimeout(4000)
await p.goto(SHELL)
await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
try {
  const cdp = await ctx.newCDPSession(p)
  await cdp.send('Accessibility.enable')

  /** The live accessibility tree, each node with its DOM element's class for messages. */
  async function ax() {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const by = new Map(nodes.map((n) => [n.nodeId, n]))
    const prop = (n, k) => n.properties?.find((x) => x.name === k)?.value?.value
    return nodes.filter((n) => !n.ignored).map((n) => ({
      id: n.nodeId, role: n.role?.value ?? '', name: (n.name?.value ?? '').trim(), dom: n.backendDOMNodeId,
      level: prop(n, 'level'), expanded: prop(n, 'expanded'), selected: prop(n, 'selected'),
      focused: prop(n, 'focused'), modal: prop(n, 'modal'),
      parent: n.parentId, by,
    }))
  }
  async function describe(backendNodeId) {
    try {
      const { node } = await cdp.send('DOM.describeNode', { backendNodeId })
      const a = node.attributes ?? []
      const attr = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : '' }
      return `<${node.localName}${attr('class') ? '.' + attr('class').split(/\s+/).join('.') : ''}${attr('title') ? ` title="${attr('title')}"` : ''}>`
    } catch { return '<?>' }
  }
  const ancestors = (n, all) => {
    const out = []
    const byId = new Map(all.map((x) => [x.id, x]))
    for (let q = byId.get(n.parent); q; q = byId.get(q.parent)) out.push(q)
    return out
  }

  /** Rules 3–5, on whatever is on screen now. */
  async function basics(where) {
    const nodes = await ax()
    const unnamed = []
    for (const n of nodes) {
      if (NAMED.has(n.role) && !n.name) unnamed.push(`${n.role} ${await describe(n.dom)}`)
      if ((n.role === 'image' || n.role === 'img') && !n.name) {
        const d = await describe(n.dom)
        // an inline icon <svg> with no role is not an image anyone announced; an
        // <img> or an explicit role=img with no name is
        if (!d.startsWith('<svg')) unnamed.push(`image ${d}`)
      }
    }
    ok(!unnamed.length, `${where}: every control has an accessible name${unnamed.length ? ` — ${[...new Set(unnamed)].slice(0, 6).join(', ')}` : ''}`)
    const dom = await p.evaluate(() => {
      const ids = {}
      for (const e of document.querySelectorAll('[id]')) ids[e.id] = (ids[e.id] ?? 0) + 1
      const dup = Object.entries(ids).filter(([, n]) => n > 1).map(([k]) => k)
      const dangling = []
      for (const k of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
        for (const e of document.querySelectorAll(`[${k}]`)) {
          for (const ref of e.getAttribute(k).split(/\s+/).filter(Boolean)) {
            if (!document.getElementById(ref)) dangling.push(`${k}=${ref} on ${e.className || e.tagName}`)
          }
        }
      }
      const noAlt = [...document.querySelectorAll('img:not([alt])')].filter((i) => i.getAttribute('role') !== 'presentation' && !i.closest('[aria-hidden="true"]')).map((i) => i.className || i.src.slice(0, 40))
      return { dup, dangling, noAlt }
    })
    ok(!dom.dup.length, `${where}: no duplicate ids${dom.dup.length ? ` — ${dom.dup.slice(0, 6).join(', ')}` : ''}`)
    ok(!dom.dangling.length, `${where}: every aria reference resolves${dom.dangling.length ? ` — ${dom.dangling.slice(0, 4).join(', ')}` : ''}`)
    ok(!dom.noAlt.length, `${where}: every <img> has alt${dom.noAlt.length ? ` — ${dom.noAlt.slice(0, 4).join(', ')}` : ''}`)
    return nodes
  }

  const go = async (id) => {
    await p.evaluate((id) => { location.hash = `#p/${id}` }, id)
    // the row marked as the page in view — the sidebar's own mark, so this
    // waits the same way on a build without the tree's aria
    await p.waitForFunction((id) => document.querySelector(`.sp-tree a.sp-here[href="#p/${id}"]`), id)
    await p.waitForTimeout(60)
  }

  // ---- 1. landmarks ---------------------------------------------------------------
  console.log('\nlandmarks')
  await go('sd-tracker')
  let nodes = await ax()
  const lm = (role) => nodes.filter((n) => n.role === role)
  ok(lm('banner').length === 1, 'one banner (the top bar)')
  ok(lm('main').length === 1 && lm('main')[0].name === 'Tracker', `one main, named for the page in view ("${lm('main')[0]?.name}")`)
  const nav = lm('navigation').find((n) => n.name === 'Pages')
  ok(!!nav, 'the page list is a navigation landmark named Pages')
  const treeNode = nodes.find((n) => n.role === 'tree')
  ok(treeNode && treeNode.name === 'Pages' && ancestors(treeNode, nodes).includes(nav), '…holding a tree named Pages')
  await go('sd-writing')
  nodes = await ax()
  ok(lm('main')[0]?.name === 'Writing', 'the main landmark follows the page ("Writing")')

  // ---- 2. the tree ---------------------------------------------------------------------
  console.log('\nthe page tree')
  const items = () => nodes.filter((n) => n.role === 'treeitem')
  let ti = items()
  ok(ti.length >= 10, `every page is a treeitem (${ti.length})`)
  const tracker = ti.find((n) => n.name.startsWith('Tracker'))
  const child = ti.find((n) => n.name.startsWith('Drag me'))
  ok(tracker?.level === 1 && child?.level === 2, 'aria-level: Tracker 1, its issue pages 2')
  ok(tracker?.expanded === true, 'Tracker owns pages: expanded')
  ok(ti.find((n) => n.name.startsWith('Writing'))?.selected === true && ti.filter((n) => n.selected).length === 1, 'the page in view is the one selected item')
  const set = await p.evaluate(() => {
    const a = document.querySelector('.sp-tree [data-tree-page="sd-2q"]')
    return [a.getAttribute('aria-posinset'), a.getAttribute('aria-setsize')]
  })
  ok(set[0] === '2' && set[1] === '5', `"Drag me…" is item 2 of 5 among its siblings (${set.join(' of ')})`)
  const stops = await p.evaluate(() => [...document.querySelectorAll('[role="tree"] [tabindex="0"], [role="tree"] a:not([tabindex]), [role="tree"] button:not([tabindex="-1"])')].length)
  ok(stops === 1, `the tree is ONE tab stop (${stops})`)

  // Tab into it from the control before it
  await p.focus('.sp-newmenu .bkm-trigger')
  await p.keyboard.press('Tab')
  const focused = async () => p.evaluate(() => document.activeElement?.dataset?.treePage ?? document.activeElement?.className)
  ok(await focused() === 'sd-writing', 'Tab lands on the page in view')
  await p.keyboard.press('ArrowDown')
  ok(await focused() === 'sd-media', '↓ next page')
  await p.keyboard.press('ArrowUp')
  ok(await focused() === 'sd-writing', '↑ previous page')
  await p.keyboard.press('End')
  ok(await focused() === 'sd-limits', 'End: the last page')
  await p.keyboard.press('Home')
  ok(await focused() === 'sd-home', 'Home: the first page')
  await p.keyboard.press('t')
  ok(await focused() === 'sd-media', 'type-ahead "t" → "Tables, pictures and clips"')
  await p.keyboard.press('t')
  ok(await focused() === 'sd-tracker', '"t" again → "Tracker"')
  await p.keyboard.press('ArrowRight')
  ok(await focused() === 'sd-2k', '→ on an open parent steps to its first child')
  await p.keyboard.press('ArrowLeft')
  ok(await focused() === 'sd-tracker', '← on a child steps out to its parent')
  await p.keyboard.press('ArrowLeft')
  nodes = await ax()
  ti = items()
  ok(ti.find((n) => n.name.startsWith('Tracker'))?.expanded === false, '← on an open parent folds it: aria-expanded false')
  ok(!ti.some((n) => n.name.startsWith('Drag me')), '…and its pages leave the accessibility tree')
  const folded = await p.evaluate(() => {
    const tw = document.querySelector('.sp-tree [data-tree-page="sd-tracker"] .sp-tree-tw')
    const r = tw.getBoundingClientRect()
    return r.width > 0 && getComputedStyle(tw).display !== 'none'
  })
  ok(folded, '…and the folded row shows its twisty')
  await p.keyboard.press('ArrowDown')
  ok(await focused() === 'sd-journal', '↓ from a folded parent skips its pages')
  await p.keyboard.press('ArrowUp')
  await p.keyboard.press('ArrowRight')
  nodes = await ax()
  ok(items().find((n) => n.name.startsWith('Tracker'))?.expanded === true && items().some((n) => n.name.startsWith('Drag me')), '→ unfolds it again')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(60)
  ok(await p.evaluate(() => document.querySelector('.sp-tree [aria-selected="true"]')?.dataset.treePage) === 'sd-tracker', 'Enter opens the page')
  ok(await focused() === 'sd-tracker', '…and focus stays on its row through the repaint')
  const ring = await p.evaluate(() => {
    const a = document.activeElement
    const s = getComputedStyle(a)
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), visible: a.matches(':focus-visible') }
  })
  ok(ring.visible && ring.style === 'solid' && ring.width >= 2, `the focused row shows the focus ring (${ring.style} ${ring.width}px)`)

  // ---- 3-6. names, images, ids, on several page shapes --------------------------------
  console.log('\nthe basics, page by page')
  for (const [id, what] of [['sd-home', 'Welcome (to-dos)'], ['sd-writing', 'Writing (every text block)'], ['sd-media', 'Tables, pictures and clips'], ['sd-tracker', 'Tracker (a board)'], ['sd-2k', 'an issue page (fields)']]) {
    await go(id)
    await basics(what)
  }

  console.log('\nmenus and dialogs')
  await go('sd-writing')
  const blk = await p.evaluate(() => {
    const h = [...document.querySelectorAll('.sp-main [data-edit]')][2]
    const r = h.getBoundingClientRect()
    return { x: r.left + 30, y: r.top + 8 }
  })
  await p.mouse.click(blk.x, blk.y, { button: 'right' })
  await p.waitForTimeout(60)
  nodes = await basics('a context menu open')
  const menuNode = nodes.find((n) => n.role === 'menu' && n.name === 'Block options')
  ok(!!menuNode, 'the context menu is role=menu, named "Block options"')
  ok(nodes.filter((n) => n.role === 'menuitem' && ancestors(n, nodes).includes(menuNode)).length >= 6, '…with its rows as menuitems')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Control+k')
  await p.waitForTimeout(60)
  nodes = await basics('the search dialog open')
  const dlg = nodes.find((n) => n.role === 'dialog')
  ok(dlg && dlg.name && dlg.modal === true, `a dialog is modal and named ("${dlg?.name}")`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(60)


  // ---- one-line menus: each thing is heard once ---------------------------------
  // The sentence that was drawn under a name is a tooltip now, and a value stands
  // at the row's end. In the tree: the name is the name alone, the rest its
  // description.
  console.log('\nmenu rows, as they are read out')
  await p.keyboard.press('Escape')
  await go('sd-writing')
  const line = await p.evaluate(() => window.bento.insertBlocks('sd-writing', null, [{ type: 'p', html: '' }])[0])
  await p.locator(`[data-edit="${line}"]`).click()
  await p.keyboard.type('/')
  await p.waitForSelector('.sp-slash .sp-result, .sp-pop [data-insert]')
  const heard = (n) => ({ name: n.name, desc: n.by.get(n.id).description?.value ?? '' })
  const slash = (await ax()).filter((n) => n.role === 'option').map(heard)
  const drawn = await p.evaluate(() => [...document.querySelectorAll('.sp-pop [data-insert]')].map((b) => b.querySelector('.sp-result-name, strong').textContent))
  ok(slash.length === drawn.length && slash.every((o, i) => o.name === drawn[i]), `the / menu: a kind is named by its name alone (${JSON.stringify(slash.find((o, i) => o.name !== drawn[i]) ?? slash[0])})`)
  ok(slash.length > 10 && slash.every((o) => o.desc && !o.name.includes(o.desc)), 'and what it says besides, a sentence or a Markdown trigger, is its description, once')
  await p.keyboard.type('warning')
  await p.waitForTimeout(60)
  const found = await p.evaluate(() => [...document.querySelectorAll('.sp-pop [data-insert]')].map((b) => b.dataset.insert))
  ok(found.length === 1 && /callout/.test(found[0]), `a word that no kind is called finds the one it describes: "warning" (${found.join(', ')})`)
  await p.keyboard.press('Escape')
  await p.locator('.sp-treelink.sp-here .sp-rowmore').click({ force: true })
  await p.waitForSelector('.bkm-open .bkm-item')
  const design = (await ax()).filter((n) => n.role === 'menuitem').map(heard).find((r) => r.name.startsWith('Design'))
  ok(design?.name === 'Design' && /^Inherited/.test(design.desc), `a row that reports a value: "Design", and the value after it (${JSON.stringify(design)})`)
  await p.keyboard.press('Escape')
} catch (e) {
  ok(false, `the run reached its end (stopped at: ${String(e?.message ?? e).split('\n')[0]})`)
}
await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
