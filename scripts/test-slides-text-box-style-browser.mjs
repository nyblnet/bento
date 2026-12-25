// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TextElement box styling (#571) end to end in Chromium:
//
//   npm run build:single --prefix slides && node scripts/test-slides-text-box-style-browser.mjs
//
// WHAT THIS PROVES, on the packaged shell:
//   1. Inspector: unstyled text shows a flat Box + header; + adds fill/padding/
//      radius in one undo step; adding/editing border, width, radius, padding
//      and fill updates the live canvas; removing fill then border returns to
//      transparent unstyled state; de-DE at 1280px fits with zero overflow.
//   2. Inline editing: double-clicking a styled text box keeps its background,
//      border, radius and padding intact while typing, and committing multi-line
//      text grows height including padding + border chrome.
//   3. Measurement: measure() and Fit height to text account for boxPadding and
//      boxStrokeWidth, and validate() reports zero text-overflow after fitting.
//   4. Present mode & morph: box fill, border, radius and padding render in the
//      show, tween smoothly mid-morph (manual clock + editor Morph Preview),
//      and land on exact destination styles at rest.
//   5. Persistence & security: serialize() -> file reload keeps box styles;
//      hostile url() values in boxFill/boxStroke make zero network requests and
//      never paint at the render sink.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.SHELL_HTML || fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const rgb = (s) => (/rgba?\(([^)]+)\)/.exec(s ?? '')?.[1] ?? '').split(/[\s,]+/).slice(0, 3).map(Number)
const between = (v, a, b) => Number.isFinite(v) && v > Math.min(a, b) + 0.5 && v < Math.max(a, b) - 0.5
const isTransparent = (s) => !s || s === 'transparent' || /rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(s)

const textEl = (id, x, y, w, h, html, extra = {}) => ({
  id, type: 'text', x, y, w, h, rotation: 0, opacity: 1,
  html, fontSize: 28, fontFamily: 'system-ui, sans-serif', fontWeight: 400,
  color: '#111111', align: 'left', valign: 'top', lineHeight: 1.25,
  ...extra,
})

const tmp = mkdtempSync(join(tmpdir(), 'bento-textbox-style-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // ── 1. Inspector + inline edit + measurement ────────────────────────────
  console.log('\n1. inspector & live canvas\n')
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('bento-slideshow-started', '1')
      localStorage.setItem('bento-panel-tab', '"format"')
      localStorage.setItem('bento-reduce-motion', 'off')
      localStorage.setItem('bento-side-view', 'layers')
    } catch {}
  })
  const blockedUrls = []
  await ctx.route(/^https?:/, (r) => { blockedUrls.push(r.request().url()); r.abort() })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))

  const longCopy = 'A quick brown fox jumps over the lazy dog across several wrapped lines inside a text box.'
  await p.evaluate((els) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = [{ id: 's1', background: '#ffffff', transition: 'none', notes: '', elements: els }]
    window.bento.loadDoc(JSON.stringify(d))
  }, [
    textEl('plain', 80, 80, 320, 120, 'Plain text box'),
    textEl('editme', 460, 80, 320, 120, 'Edit me', {
      boxFill: '#E8F0FE', boxStroke: '#1A73E8', boxStrokeWidth: 2, boxRadius: 10, boxPadding: 14,
    }),
    textEl('mPlain', 80, 280, 240, 80, longCopy),
    textEl('mPadded', 460, 280, 240, 80, longCopy, {
      boxFill: '#F3F0EA', boxStroke: '#111111', boxStrokeWidth: 4, boxRadius: 8, boxPadding: 24,
    }),
  ])
  await p.waitForTimeout(350)

  const selectEl = async (id) => {
    await p.evaluate((id) => document.querySelector(`.ed-layer[data-id="${id}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true })), id)
    await p.waitForTimeout(250)
  }
  const canvasStyle = (id) => p.evaluate((id) => {
    const n = document.querySelector(`.ed-stage-scale [data-el-id="${id}"]`)
    if (!n) return null
    const cs = getComputedStyle(n)
    return {
      bg: cs.backgroundColor,
      bw: cs.borderTopWidth,
      bc: cs.borderTopColor,
      bs: cs.borderTopStyle,
      rad: cs.borderTopLeftRadius,
      pad: cs.paddingTop,
      sizing: cs.boxSizing,
    }
  }, id)
  const modelEl = (id) => p.evaluate((id) => window.bento.doc.slides[0].elements.find((e) => e.id === id), id)

  await selectEl('plain')
  const boxHead = p.locator('.ed-props .ed-section[data-key="Box"]')
  const hasBoxSection = (await boxHead.count()) === 1
  ok(hasBoxSection, 'unstyled text box shows a Box section header')

  if (hasBoxSection) {
    const collapsed = await boxHead.evaluate((h) => h.classList.contains('ed-sec-empty') && h.classList.contains('ed-sec-flat'))
    ok(collapsed, 'unstyled Box header starts collapsed and flat (+ only)')

    const addBtn = boxHead.locator('.ed-sec-act:not(.ed-sec-cat)')
    await addBtn.click()
    await p.waitForTimeout(250)

    const afterAdd = await modelEl('plain')
    const stAdd = await canvasStyle('plain')
    ok(!!afterAdd?.boxFill && afterAdd.boxPadding === 12 && afterAdd.boxRadius === 8, `clicking + sets default fill, padding 12 and radius 8 (${JSON.stringify({ f: afterAdd?.boxFill, p: afterAdd?.boxPadding, r: afterAdd?.boxRadius })})`)
    ok(!!stAdd && !isTransparent(stAdd.bg) && stAdd.pad === '12px' && stAdd.rad === '8px' && stAdd.sizing === 'border-box', `live canvas renders box background, padding, radius and border-box (${JSON.stringify(stAdd)})`)

    // Undo reverts all 3 properties in one step; redo restores them
    await p.keyboard.press(`${MOD}+z`)
    await p.waitForTimeout(250)
    const afterUndo = await modelEl('plain')
    ok(!afterUndo?.boxFill && afterUndo?.boxPadding === undefined && afterUndo?.boxRadius === undefined, 'one undo removes all default box properties')
    await p.keyboard.press(`${MOD}+Shift+z`)
    await p.waitForTimeout(250)
    const afterRedo = await modelEl('plain')
    ok(!!afterRedo?.boxFill && afterRedo?.boxPadding === 12 && afterRedo?.boxRadius === 8, 'redo restores default box properties')

    // Add border
    const addBorderBtn = p.locator('.ed-props [data-box-add="stroke"]')
    ok((await addBorderBtn.count()) === 1, 'Add border button is shown when border is unset')
    if (await addBorderBtn.count()) {
      await addBorderBtn.click()
      await p.waitForTimeout(250)
    }
    const stBorder = await canvasStyle('plain')
    ok(!!stBorder && stBorder.bw === '2px' && stBorder.bs === 'solid' && !isTransparent(stBorder.bc), `Add border draws 2px solid border on canvas (${JSON.stringify(stBorder)})`)

    // Edit fill colour, border width, radius, padding
    const fillHex = p.locator('.ed-props [data-box-part="fill"] .ed-color-hex')
    if (await fillHex.count()) {
      await fillHex.fill('ffeedd')
      await fillHex.press('Enter')
      await p.waitForTimeout(200)
    }
    const setMini = async (title, val) => {
      const inp = p.locator(`.ed-props label.ed-mini[title="${title}"] input`)
      if (await inp.count()) {
        await inp.fill(String(val))
        await inp.press('Enter')
        await p.waitForTimeout(200)
      }
    }
    await setMini('Border width', 4)
    await setMini('Corner radius', 16)
    await setMini('Padding', 20)

    const stEdited = await canvasStyle('plain')
    const mEdited = await modelEl('plain')
    ok(mEdited?.boxFill?.toLowerCase() === '#ffeedd' && stEdited?.bg === 'rgb(255, 238, 221)', `editing fill hex updates model and canvas (${mEdited?.boxFill} / ${stEdited?.bg})`)
    ok(mEdited?.boxStrokeWidth === 4 && stEdited?.bw === '4px', `editing Border width updates model and canvas (${mEdited?.boxStrokeWidth} / ${stEdited?.bw})`)
    ok(mEdited?.boxRadius === 16 && stEdited?.rad === '16px', `editing Corner radius updates model and canvas (${mEdited?.boxRadius} / ${stEdited?.rad})`)
    ok(mEdited?.boxPadding === 20 && stEdited?.pad === '20px', `editing Padding updates model and canvas (${mEdited?.boxPadding} / ${stEdited?.pad})`)

    // Remove fill -> border remains; remove border -> back to transparent collapsed state
    const rmFill = p.locator('.ed-props [data-box-part="fill"] .ed-paint-remove')
    if (await rmFill.count()) { await rmFill.click(); await p.waitForTimeout(250) }
    const stNoFill = await canvasStyle('plain')
    const mNoFill = await modelEl('plain')
    ok(mNoFill?.boxFill === undefined && isTransparent(stNoFill?.bg) && stNoFill?.bw === '4px', `removing fill leaves border intact (${JSON.stringify(stNoFill)})`)

    const rmBorder = p.locator('.ed-props [data-box-part="stroke"] .ed-paint-remove')
    if (await rmBorder.count()) { await rmBorder.click(); await p.waitForTimeout(250) }
    const stCleared = await canvasStyle('plain')
    const mCleared = await modelEl('plain')
    const collapsedAgain = await p.locator('.ed-props .ed-section[data-key="Box"]').evaluate((h) => h.classList.contains('ed-sec-empty'))
    ok(mCleared?.boxFill === undefined && mCleared?.boxStroke === undefined && mCleared?.boxStrokeWidth === undefined && mCleared?.boxRadius === undefined && mCleared?.boxPadding === undefined, 'removing both fill and border clears all 5 box keys')
    ok(isTransparent(stCleared?.bg) && stCleared?.bw === '0px' && collapsedAgain, 'canvas returns transparent and Box header collapses back to +')
  } else {
    ok(false, 'Box inspector workflow skipped because Box section is absent')
  }

  // ── 2. Inline editing keeps box styles & grows outer height ─────────────
  console.log('\n2. inline editing\n')
  await selectEl('editme')
  const beforeEditH = (await modelEl('editme'))?.h ?? 0
  await p.locator('.ed-stage-scale [data-el-id="editme"]').dblclick()
  await p.waitForTimeout(250)
  const duringEdit = await p.evaluate(() => {
    const n = document.querySelector('.ed-stage-scale [data-el-id="editme"]')
    const cs = n ? getComputedStyle(n) : null
    return {
      editing: !!n?.classList.contains('bento-editing'),
      bg: cs?.backgroundColor ?? '',
      bw: cs?.borderTopWidth ?? '',
      rad: cs?.borderTopLeftRadius ?? '',
      pad: cs?.paddingTop ?? '',
    }
  })
  ok(duringEdit.editing && duringEdit.bg === 'rgb(232, 240, 254)' && duringEdit.bw === '2px' && duringEdit.rad === '10px' && duringEdit.pad === '14px', `box styles stay intact during inline editing (${JSON.stringify(duringEdit)})`)
  await p.keyboard.press('End')
  for (let i = 0; i < 4; i++) {
    await p.keyboard.press('Enter')
    await p.keyboard.type(`Extra line ${i + 1}`)
  }
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  const afterEdit = await modelEl('editme')
  const editOverflow = await p.evaluate(() => (window.bento.validate()?.findings ?? []).filter((f) => f.elementId === 'editme' && f.code === 'text-overflow'))
  ok((afterEdit?.h ?? 0) > beforeEditH && editOverflow.length === 0, `committing multi-line inline edit grows outer height cleanly (${beforeEditH} -> ${afterEdit?.h}, overflow=${editOverflow.length})`)

  // ── 3. Measure & Fit height to text ─────────────────────────────────────
  console.log('\n3. measure & fit height to text\n')
  const measured = await p.evaluate(() => ({
    plain: window.bento.measure('mPlain'),
    padded: window.bento.measure('mPadded'),
  }))
  const diffH = (measured.padded?.height ?? 0) - (measured.plain?.height ?? 0)
  ok(diffH >= 56, `measure() accounts for boxPadding + boxStrokeWidth (${measured.plain?.height} vs ${measured.padded?.height}, diff=${diffH}px >= 56px)`)

  await selectEl('mPadded')
  const fitBtn = p.locator('.ed-props button[title="Fit height to text"], .ed-props button[aria-label="Fit height to text"]')
  if (await fitBtn.count()) {
    await fitBtn.first().click()
    await p.waitForTimeout(250)
  } else {
    await p.locator('.ed-props button', { hasText: /Fit height/i }).first().click().catch(() => {})
    await p.waitForTimeout(250)
  }
  const afterFit = await modelEl('mPadded')
  const paddedOverflow = await p.evaluate(() => (window.bento.validate()?.findings ?? []).filter((f) => f.elementId === 'mPadded' && f.code === 'text-overflow'))
  ok((afterFit?.h ?? 0) >= (measured.padded?.height ?? 9999) && paddedOverflow.length === 0, `Fit height to text eliminates text-overflow on padded/bordered box (h=${afterFit?.h}, overflow=${paddedOverflow.length})`)

  // ── 4. Present mode & morph interpolation ───────────────────────────────
  console.log('\n4. present mode & morph\n')
  await p.evaluate((slides) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = slides
    window.bento.loadDoc(JSON.stringify(d))
  }, [
    {
      id: 'ms1', background: '#ffffff', transition: 'none', notes: '',
      elements: [textEl('M', 120, 120, 420, 140, 'Morphing box', {
        boxFill: '#ff0000', boxStroke: '#0000ff', boxStrokeWidth: 2, boxRadius: 4, boxPadding: 8,
      })],
    },
    {
      id: 'ms2', background: '#ffffff', transition: 'morph', notes: '',
      elements: [textEl('M', 520, 260, 460, 180, 'Morphing box', {
        boxFill: '#00ff00', boxStroke: '#ffff00', boxStrokeWidth: 10, boxRadius: 20, boxPadding: 24,
      })],
    },
  ])
  await p.waitForTimeout(350)

  await p.evaluate(() => window.bento.anim.setManual(true))
  await p.keyboard.press('F5')
  await p.waitForFunction(() => document.querySelector('.bento-present-overlay .reveal .slides > section'), null, { timeout: 10000 })
  await p.waitForTimeout(350)

  const tick = (secs) => p.evaluate((s) => { for (let t = 0; t < s; t += 0.02) window.bento.anim.tick(0.02) }, secs)
  const presentBox = () => p.evaluate(() => {
    const list = [...document.querySelectorAll('.bento-present-overlay [data-el-id="M"]')]
    const n = list.find((x) => x.closest('section.present')) ?? list[0]
    if (!n) return null
    const cs = getComputedStyle(n)
    return {
      bg: cs.backgroundColor,
      bc: cs.borderTopColor,
      bw: parseFloat(cs.borderTopWidth),
      rad: parseFloat(cs.borderTopLeftRadius),
      pad: parseFloat(cs.paddingTop),
    }
  })

  const startShow = await presentBox()
  ok(startShow?.bg === 'rgb(255, 0, 0)' && startShow?.bc === 'rgb(0, 0, 255)' && startShow?.bw === 2 && startShow?.rad === 4 && startShow?.pad === 8, `present mode draws source box styles (${JSON.stringify(startShow)})`)

  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(120)
  await tick(0.3)
  const midShow = await presentBox()
  const midBg = rgb(midShow?.bg)
  const midBc = rgb(midShow?.bc)
  ok(midBg.length === 3 && between(midBg[0], 255, 0) && between(midBg[1], 0, 255), `mid-morph boxFill interpolates smoothly (${midShow?.bg})`)
  ok(midBc.length === 3 && between(midBc[0], 0, 255) && between(midBc[2], 255, 0), `mid-morph boxStroke interpolates smoothly (${midShow?.bc})`)
  ok(between(midShow?.bw, 2, 10) && between(midShow?.rad, 4, 20) && between(midShow?.pad, 8, 24), `mid-morph width, radius and padding interpolate (${JSON.stringify({ bw: midShow?.bw, rad: midShow?.rad, pad: midShow?.pad })})`)

  await tick(2)
  const endShow = await presentBox()
  ok(endShow?.bg === 'rgb(0, 255, 0)' && endShow?.bc === 'rgb(255, 255, 0)' && endShow?.bw === 10 && endShow?.rad === 20 && endShow?.pad === 24, `morph settles on exact destination box styles (${JSON.stringify(endShow)})`)

  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  await p.evaluate(() => window.bento.anim.setManual(false))

  // Editor Morph Preview scrubber
  await p.evaluate(() => window.bento.store?.goTo ? window.bento.store.goTo(1) : document.querySelectorAll('.ed-sidebar .ed-thumb')[1]?.click())
  await p.waitForTimeout(300)
  await selectEl('M')
  await p.locator('.ed-props .ed-tabs [role="tab"]', { hasText: /^Animate$/i }).click()
  await p.waitForTimeout(250)
  const range = p.locator('.ed-props .ed-morph-preview')
  if (await range.count()) {
    await range.evaluate((r) => { r.value = '50'; r.dispatchEvent(new Event('input')) })
    const pv = await canvasStyle('M')
    const pvBg = rgb(pv?.bg)
    ok(pvBg.length === 3 && between(pvBg[0], 255, 0) && between(pvBg[1], 0, 255), `editor Morph Preview interpolates text box fill at 50% (${pv?.bg})`)
    await range.evaluate((r) => r.dispatchEvent(new Event('pointerup')))
    await p.waitForTimeout(200)
  } else {
    ok(false, 'editor Morph Preview range not found')
  }

  // ── 5. Save/reload persistence & render-sink CSS egress security ────────
  console.log('\n5. save/reload & render-sink security\n')
  const savedHtml = await p.evaluate(() => window.bento.serialize())
  const savedFile = join(tmp, 'saved-box.bento.html')
  writeFileSync(savedFile, savedHtml, 'utf8')

  const p2 = await ctx.newPage()
  p2.on('pageerror', (e) => errors.push(e.message))
  await p2.goto('file://' + savedFile)
  await p2.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id="M"]'))
  const reloaded = await p2.evaluate(() => {
    const el = window.bento.doc.slides[0].elements.find((e) => e.id === 'M')
    const n = document.querySelector('.ed-stage-scale [data-el-id="M"]')
    const cs = n ? getComputedStyle(n) : null
    return { el, bg: cs?.backgroundColor, bw: cs?.borderTopWidth, rad: cs?.borderTopLeftRadius, pad: cs?.paddingTop }
  })
  ok(reloaded.el?.boxFill === '#ff0000' && reloaded.el?.boxStroke === '#0000ff' && reloaded.el?.boxStrokeWidth === 2 && reloaded.el?.boxRadius === 4 && reloaded.el?.boxPadding === 8, 'saved .bento.html preserves all 5 box fields on reload')
  ok(reloaded.bg === 'rgb(255, 0, 0)' && reloaded.bw === '2px' && reloaded.rad === '4px' && reloaded.pad === '8px', 'reloaded .bento.html renders box styles on canvas')
  await p2.close()

  // Hostile file-open test: raw JSON spliced directly into #bento-doc (bypasses loadDoc)
  const hostileDoc = await p.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = [{
      id: 'hs1', background: '#ffffff', transition: 'none', notes: '',
      elements: [{
        id: 'evil', type: 'text', x: 100, y: 100, w: 360, h: 120, rotation: 0, opacity: 1,
        html: 'Hostile', fontSize: 28, fontFamily: 'system-ui, sans-serif', fontWeight: 400,
        color: '#111111', align: 'left', valign: 'top', lineHeight: 1.25,
        boxFill: 'url(http://h.t/bg.png)',
        boxStroke: 'url(http://h.t/bd.png)',
        boxStrokeWidth: 4,
        boxRadius: 8,
        boxPadding: 12,
      }],
    }]
    return d
  })
  const shellRaw = readFileSync(SHELL, 'utf8')
  const docJson = JSON.stringify(hostileDoc).replace(/</g, '\\u003c')
  const hostileHtml = shellRaw.replace(/(<script[^>]*id="bento-doc"[^>]*>)[\s\S]*?(<\/script>)/, `$1${docJson}$2`)
  const hostileFile = join(tmp, 'hostile-box.bento.html')
  writeFileSync(hostileFile, hostileHtml, 'utf8')

  blockedUrls.length = 0
  const p3 = await ctx.newPage()
  p3.on('pageerror', (e) => errors.push(e.message))
  await p3.goto('file://' + hostileFile)
  await p3.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id="evil"]'))
  await p3.waitForTimeout(300)
  const evilStyle = await p3.evaluate(() => {
    const n = document.querySelector('.ed-stage-scale [data-el-id="evil"]')
    const cs = n ? getComputedStyle(n) : null
    return { bg: cs?.backgroundColor, bgImg: cs?.backgroundImage, bw: cs?.borderTopWidth }
  })
  const hostileHits = blockedUrls.filter((u) => u.includes('h.t'))
  ok(hostileHits.length === 0, `hostile url() in boxFill/boxStroke triggers zero network requests (got ${hostileHits.length})`)
  ok(isTransparent(evilStyle.bg) && evilStyle.bgImg === 'none' && evilStyle.bw === '0px', `render sink blocks hostile url() in boxFill/boxStroke (${JSON.stringify(evilStyle)})`)
  await p3.close()
  await ctx.close()

  // ── 6. de-DE 1280px layout fit ──────────────────────────────────────────
  console.log('\n6. de-DE 1280px layout fit\n')
  const deCtx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 900 } })
  await deCtx.addInitScript(() => {
    try {
      localStorage.setItem('bento-slideshow-started', '1')
      localStorage.setItem('bento-panel-tab', '"format"')
      localStorage.setItem('bento-side-view', 'layers')
    } catch {}
  })
  await deCtx.route(/^https?:/, (r) => r.abort())
  const pDe = await deCtx.newPage()
  pDe.on('pageerror', (e) => errors.push(e.message))
  await pDe.goto('file://' + SHELL)
  await pDe.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
  await pDe.evaluate((el) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = [{ id: 's1', background: '#ffffff', transition: 'none', notes: '', elements: [el] }]
    window.bento.loadDoc(JSON.stringify(d))
  }, textEl('deBox', 100, 100, 400, 140, 'Hallo Box', {
    boxFill: '#F3F0EA', boxStroke: '#111111', boxStrokeWidth: 2, boxRadius: 8, boxPadding: 12,
  }))
  await pDe.waitForTimeout(350)
  await pDe.evaluate(() => document.querySelector('.ed-layer[data-id="deBox"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await pDe.waitForTimeout(300)

  const deFit = await pDe.evaluate(() => {
    const props = document.querySelector('.ed-props')
    const head = document.querySelector('.ed-props .ed-section[data-key="Box"]')
    if (!props || !head) return { found: false }
    const body = head.nextElementSibling
    const pr = props.getBoundingClientRect()
    const overflow = []
    for (const el of [head, ...(body ? body.querySelectorAll('*') : [])]) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.right > pr.right + 1.5) overflow.push(`${el.className}:${Math.round(r.right - pr.right)}px`)
    }
    const overlap = []
    for (const m of body ? body.querySelectorAll('.ed-mini') : []) {
      const sp = m.querySelector(':scope > span')?.getBoundingClientRect()
      const inp = m.querySelector('input')
      if (sp && inp) {
        const f = inp.getBoundingClientRect()
        if (sp.right > f.left + parseFloat(getComputedStyle(inp).paddingLeft) + 0.5) overlap.push(m.title || sp.textContent)
      }
    }
    return {
      found: true,
      overflow,
      overlap,
      hasDeWords: (body?.textContent ?? '').includes('Hintergrund') && (body?.textContent ?? '').includes('Rahmen'),
    }
  })
  ok(deFit.found && deFit.hasDeWords, 'de-DE Box section renders localized Hintergrund and Rahmen')
  ok(deFit.found && deFit.overflow.length === 0, `de-DE 1280px Box section stays inside panel (${deFit.overflow?.join(', ') || '0 overflow'})`)
  ok(deFit.found && deFit.overlap.length === 0, `de-DE 1280px Box numeric fields have zero label overlap (${deFit.overlap?.join(', ') || '0 overlap'})`)

  await deCtx.close()
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
