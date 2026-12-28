// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The File menu groups its rows by section, and every row of every bar menu
// can be reached, at desktop and phone sizes.
//
//   npm run build:single --prefix type && node scripts/test-type-menus-browser.mjs
//
// WHY. A merge of the open type branches put 31 rows in one File/⋯ list,
// 1019px tall: at 1440×900 the last six (About among them) sat below the
// screen with no way to scroll to them, and rows sharing an `order` from
// different branches interleaved. The grouping itself is pinned in node
// (scripts/test-type-menus.ts); this proves it in the built shell:
//
//   1. the rows the app registers today land under the right captions, in
//      section order, with About last;
//   2. with 40 rows in the menu — more than any merge so far — every row can
//      be scrolled to and is the element actually under its own centre, at
//      1440×900, 1280×720 and on a phone (390×844), in light and dark;
//   3. the menu never runs past the bottom of the viewport or its edges.
//
// Rows are added to the OPEN menu as plain DOM for (2): the menu's height is
// measured from the space under it, not from its content, so this tests the
// thing a merge changes — the number of rows — against the real CSS and the
// real fitting code.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const SIZES = [
  { name: '1440×900', viewport: { width: 1440, height: 900 } },
  { name: '1280×720', viewport: { width: 1280, height: 720 } },
  { name: 'phone 390×844', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // ── 1. the real menu's sections
  {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await p.route(/^https?:/, (r) => r.abort())
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.getElementById('mark'))
    // every row below opens the File menu; without it, say so rather than time out
    if (!(await p.locator('#fileMenu').count())) { ok(false, 'the bar has a File menu'); process.exit(1) }
    await p.click('#mark')
    await p.waitForFunction(() => !document.getElementById('fileMenu').hidden)
    const layout = await p.evaluate(() => {
      const out = []
      for (const el of document.getElementById('fileMenu').children) {
        if (el.getAttribute('role') !== 'group') continue
        const cap = el.querySelector(':scope > .t-menu-cap')
        out.push({
          cap: cap?.textContent, role: cap?.getAttribute('role'),
          named: !!cap && el.getAttribute('aria-label') === cap.textContent,
          rows: [...el.querySelectorAll(':scope > button[role=menuitem]')].map((b) => b.textContent.trim()),
        })
      }
      return out
    })
    const caps = layout.map((s) => s.cap)
    console.log('  File menu: ' + layout.map((s) => `${s.cap}[${s.rows.join(' | ')}]`).join('  '))
    const order = ['New', 'Open and import', 'Export', 'Review', 'Page', 'View', 'Tools', 'Document']
    ok(caps.every((c, i) => i === 0 || order.indexOf(c) > order.indexOf(caps[i - 1])) && caps.every((c) => order.includes(c)),
      `captions appear in section order (${caps.join(', ')})`)
    const sec = (c) => layout.find((s) => s.cap === c)?.rows ?? []
    ok(sec('Open and import').some((r) => /BibTeX/.test(r)), 'Import BibTeX… is under Open and import')
    ok(sec('Export').some((r) => /Mail merge/.test(r)) && /Print/.test(sec('Export')[0] ?? ''), 'Export: Print first, Mail merge with it')
    ok(sec('Review').slice(0, 3).join('|').match(/Snapshot.*Review changes.*Sign/) && sec('Review').some((r) => /Compare/.test(r)),
      'Review: Snapshot, Review changes, Sign, then Compare with a file')
    ok(sec('View').some((r) => /comments/i.test(r)), 'the comments toggle is under View')
    ok(sec('Tools').some((r) => /\{\{/.test(r)), 'Turn {{…}} tokens into fields is under Tools')
    ok(caps[caps.length - 1] === 'Document' && /About/.test(sec('Document').at(-1) ?? ''), 'About is the last row')
    ok(layout.every((s) => s.role === 'presentation'), 'captions are presentation, not items')
    ok(layout.length > 0 && layout.every((s) => s.named), 'each section is a role=group named after its caption (aria-label, in its own case)')
    const cdp = await p.context().newCDPSession(p)
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const groups = nodes.filter((n) => n.role?.value === 'group' && !n.ignored).map((n) => n.name?.value)
    ok(groups.includes('Export') && groups.includes('Review'), `the accessibility tree names the groups (${groups.join(', ')})`)
    ok(layout.every((s) => s.rows.length > 0), 'no empty section is drawn')
    await p.close()
  }

  // ── safe area: the home indicator's inset comes off the menu's height.
  // env() cannot be set in Chromium, so the variable it feeds is overridden.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const p = await ctx.newPage()
    await p.route(/^https?:/, (r) => r.abort())
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.getElementById('mark'))
    const h = async () => {
      await p.click('#mark'); await p.waitForFunction(() => !document.getElementById('fileMenu').hidden); await p.waitForTimeout(50)
      const v = await p.evaluate(() => { const m = document.getElementById('fileMenu'); return { mh: parseFloat(m.style.maxHeight), top: m.getBoundingClientRect().top } })
      await p.keyboard.press('Escape'); await p.waitForTimeout(30)
      return v
    }
    const plain = await h()
    await p.evaluate(() => document.documentElement.style.setProperty('--t-safe-bottom', '34px'))
    const inset = await h()
    ok(Math.round(plain.mh - inset.mh) === 34, `a 34px bottom inset takes 34px off the open menu (${plain.mh} → ${inset.mh})`)
    ok(inset.top + inset.mh <= 844 - 34, 'the menu ends above the home indicator')
    await ctx.close()
  }

  // ── 2/3. reachability with a long menu
  for (const size of SIZES) {
    for (const scheme of ['light', 'dark']) {
      const ctx = await browser.newContext({ ...size, colorScheme: scheme })
      const p = await ctx.newPage()
      await p.route(/^https?:/, (r) => r.abort())
      await p.goto(SHELL)
      await p.waitForFunction(() => window.bento?.doc && document.getElementById('mark'))
      for (const [trig, menu] of [['#mark', 'fileMenu'], ['#saveMore', 'saveMenu']]) {
        if (!(await p.locator(trig).isVisible())) continue
        await p.click(trig)
        await p.waitForFunction((id) => !document.getElementById(id).hidden, menu)
        // 40 more rows and a few captions, styled exactly as the menu's own
        const n = await p.evaluate((id) => {
          const m = document.getElementById(id)
          for (let i = 0; i < 40; i++) {
            if (i % 8 === 0) { const c = document.createElement('div'); c.className = 't-menu-cap'; c.textContent = `Section ${i / 8}`; m.appendChild(c) }
            const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem')
            b.dataset.probe = String(i); b.innerHTML = '<span class="t-ico"></span><span></span>'
            b.lastChild.textContent = `Probe row ${i} with a label long enough to matter`
            m.appendChild(b)
          }
          return m.querySelectorAll('button').length
        }, menu)
        await p.waitForTimeout(50)
        const r = await p.evaluate((id) => {
          const m = document.getElementById(id)
          const vh = window.visualViewport?.height ?? innerHeight, vw = innerWidth
          const mr = m.getBoundingClientRect()
          let reach = 0, miss = []
          const rows = [...m.querySelectorAll('button')]
          for (const b of rows) {
            b.scrollIntoView({ block: 'nearest' })
            const br = b.getBoundingClientRect()
            const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2)
            if (hit && (hit === b || b.contains(hit)) && br.bottom <= vh + 0.5 && br.top >= 0) reach++
            else miss.push(b.textContent.trim().slice(0, 30))
          }
          return {
            rows: rows.length, reach, miss: miss.slice(0, 3),
            bottom: mr.bottom, vh, left: mr.left, right: mr.right, vw,
            scrolls: m.scrollHeight > m.clientHeight + 1,
          }
        }, menu)
        const tag = `${size.name} ${scheme}, #${menu} (${n} rows)`
        ok(r.reach === r.rows, `${tag}: every row reachable (${r.reach}/${r.rows})${r.miss.length ? ' missing ' + r.miss.join('; ') : ''}`)
        ok(r.bottom <= r.vh + 0.5, `${tag}: the menu ends inside the viewport (${r.bottom.toFixed(0)} ≤ ${r.vh})`)
        ok(r.left >= -0.5 && r.right <= r.vw + 0.5, `${tag}: no horizontal clipping (${r.left.toFixed(0)}..${r.right.toFixed(0)} of ${r.vw})`)
        ok(r.scrolls, `${tag}: a long menu scrolls inside itself`)
        await p.keyboard.press('Escape')
      }
      await ctx.close()
    }
  }
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
