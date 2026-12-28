// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Vector point-to-point morph for Pen / path shapes in Chromium (#1113).
//
//   npm run build:single --prefix slides && node scripts/test-slides-path-morph-browser.mjs
//
// WHAT THIS PROVES, on the packaged single-file shell:
//   1. Closed path morph across different vertex counts AND different pathBox
//      viewBoxes interpolates <path d> smoothly mid-transition (not equal to
//      start or end, valid SVG geometry strictly between start and rest)
//      alongside fill/stroke/rotation/box morph, and settles byte-for-byte to
//      the destination resting `d`.
//   2. Open curved path morph with `lineEnd: 'arrow'` stays open (no Z) while
//      morphing, preserves `<marker>` tip `<path d>` inside `<defs>` untouched,
//      and settles cleanly back to its exact shortened resting `d`.
//   3. Multi-layer paint stack (`fills` + `strokes`, including an aligned
//      stroke's clipPath/mask outline) morphs every outline `<path>` in sync
//      and settles byte-for-byte at rest.
//   4. Reverse morph (ArrowLeft) interpolates back smoothly; reduced motion
//      (M mid-morph and navigating with reduced motion active) snaps directly
//      to the destination path.
//   5. Editor Morph Preview scrubber interpolates `<path d>` smoothly across
//      repeated scrubs (50% -> 25% -> 50% -> 100%) without corrupting the
//      resting `d` or marker paths, and restores byte-for-byte at 100%.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const between = (v, a, b) => v > Math.min(a, b) + 0.5 && v < Math.max(a, b) - 0.5
const rgb = (s) => (/rgba?\(([^)]+)\)/.exec(s ?? '')?.[1] ?? '').split(/[\s,]+/).slice(0, 3).map(Number)

const pathEl = (id, x, y, w, h, d, extra = {}) => ({
  id, type: 'shape', shape: 'path', x, y, w, h, rotation: 0, opacity: 1,
  fill: '#ff0000', stroke: '#111111', strokeWidth: 3, radius: 0, d, ...extra,
})

// Slide 1: triangle in [0,0,100,100], 1-seg open curve with arrow tip, multi-layer triangle with inside stroke
const TRI_D = 'M 50 0 L 100 100 L 0 100 Z'
const PENT_D = 'M 120 10 L 215 80 L 178 190 L 62 190 L 25 80 Z' // in pathBox [20, 10, 200, 200]
const CURVE_A = 'M 10 90 Q 100 0 190 90'
const CURVE_B = 'M 10 20 C 70 120 130 0 190 80 C 210 110 180 140 160 130'
const STACK_A = 'M 50 0 L 100 100 L 0 100 Z'
const STACK_B = 'M 0 0 L 100 0 L 100 100 L 0 100 Z'

const slides = [
  {
    id: 's1', background: '#ffffff', notes: '', transition: 'none', elements: [
      pathEl('P1', 60, 80, 180, 180, TRI_D, { pathBox: [0, 0, 100, 100], fill: '#ff0000', stroke: '#0000ff', strokeWidth: 4, rotation: 0 }),
      pathEl('P2', 420, 100, 240, 140, CURVE_A, { pathBox: [0, 0, 220, 150], fill: 'none', stroke: '#cc3300', strokeWidth: 4, lineEnd: 'arrow' }),
      pathEl('P3', 760, 100, 200, 200, STACK_A, {
        pathBox: [0, 0, 100, 100],
        fills: [{ color: '#ff0000' }, { color: 'rgba(0,0,255,0.4)' }],
        strokes: [{ color: '#000000', width: 8, align: 'inside' }, { color: '#ffaa00', width: 2 }],
        fill: 'rgba(0,0,255,0.4)', stroke: '#ffaa00', strokeWidth: 2,
      }),
    ],
  },
  {
    id: 's2', background: '#ffffff', notes: '', transition: 'morph', elements: [
      pathEl('P1', 220, 160, 260, 220, PENT_D, { pathBox: [20, 10, 200, 200], fill: '#0000ff', stroke: '#00aa00', strokeWidth: 8, rotation: 25 }),
      pathEl('P2', 520, 140, 280, 180, CURVE_B, { pathBox: [0, 0, 220, 150], fill: 'none', stroke: '#0066cc', strokeWidth: 6, lineEnd: 'arrow' }),
      pathEl('P3', 860, 160, 220, 220, STACK_B, {
        pathBox: [0, 0, 100, 100],
        fills: [{ color: '#00ff00' }, { color: 'rgba(255,255,0,0.4)' }],
        strokes: [{ color: '#333333', width: 12, align: 'inside' }, { color: '#00ccff', width: 4 }],
        fill: 'rgba(255,255,0,0.4)', stroke: '#00ccff', strokeWidth: 4,
      }),
    ],
  },
]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('bento-slideshow-started', '1')
      localStorage.setItem('bento-reduce-motion', 'off')
      localStorage.setItem('bento-side-view', 'layers')
    } catch {}
  })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))

  await p.goto(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url).href)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'), null, { timeout: 20000 })
  await p.evaluate((slides) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.present = { ...(d.present ?? {}), morphSeconds: 1 }
    d.slides = slides
    window.bento.loadDoc(JSON.stringify(d))
  }, slides)
  await p.waitForTimeout(400)

  const goSlide = async (i) => {
    await p.evaluate((i) => window.bento.store?.goTo ? window.bento.store.goTo(i) : document.querySelectorAll('.ed-sidebar .ed-thumb')[i]?.click(), i)
    await p.waitForTimeout(250)
  }

  // Capture resting path strings on Slide 2 from the editor before starting present
  await goSlide(1)
  const editorRest = await p.evaluate(() => {
    const q = (id) => document.querySelector(`.ed-stage-scale [data-el-id="${id}"] > svg`)
    const p1 = q('P1'), p2 = q('P2'), p3 = q('P3')
    return {
      p1: p1?.querySelector(':scope > path')?.getAttribute('d') ?? '',
      p2: p2?.querySelector(':scope > path')?.getAttribute('d') ?? '',
      p2Marker: p2?.querySelector('defs marker path')?.getAttribute('d') ?? '',
      p3All: [...(p3?.querySelectorAll(':scope > path, :scope > defs > clipPath > path, :scope > defs > mask > path') ?? [])].map((n) => n.getAttribute('d')),
    }
  })
  ok(editorRest.p1 === PENT_D, `Slide 2 P1 renders destination pentagon path (${editorRest.p1})`)
  ok(!!editorRest.p2 && !/z\s*$/i.test(editorRest.p2) && !!editorRest.p2Marker, 'Slide 2 P2 renders open tipped curve with arrow marker in <defs>')
  ok(editorRest.p3All.length >= 4 && editorRest.p3All.every((d) => d === STACK_B), `Slide 2 P3 renders multi-layer + clipPath paths (${editorRest.p3All.length} outline paths)`)

  console.log('\npresent mode: forward morph (manual clock)\n')
  await goSlide(0)
  await p.evaluate(() => window.bento.anim.setManual(true))
  await p.keyboard.press('F5')
  await p.waitForFunction(() => document.querySelector('.bento-present-overlay .reveal .slides > section'), null, { timeout: 10000 })
  await p.waitForTimeout(400)

  const tick = (secs) => p.evaluate((s) => {
    let left = s
    while (left > 1e-9) { const d = Math.min(0.05, left); window.bento.anim.tick(d); left -= d }
  }, secs)

  const readPresent = () => p.evaluate(() => {
    const sec = document.querySelector('.bento-present-overlay section.present')
    if (!sec) return null
    const readSvg = (id) => {
      const host = sec.querySelector(`[data-el-id="${id}"]`)
      const svg = host?.querySelector(':scope > svg')
      const path = svg?.querySelector(':scope > path')
      const all = [...(svg?.querySelectorAll(':scope > path, :scope > defs > clipPath > path, :scope > defs > mask > path') ?? [])]
      const markerD = svg?.querySelector('defs marker path')?.getAttribute('d') ?? null
      let totalLen = 0
      let midPt = null
      if (path) {
        try {
          totalLen = path.getTotalLength()
          const pt = path.getPointAtLength(totalLen * 0.5)
          midPt = { x: pt.x, y: pt.y }
        } catch {}
      }
      return {
        d: path?.getAttribute('d') ?? '',
        fill: path?.getAttribute('fill') ?? '',
        stroke: path?.getAttribute('stroke') ?? '',
        transform: host?.style.transform ?? '',
        allD: all.map((n) => n.getAttribute('d') ?? ''),
        markerD,
        totalLen,
        midPt,
      }
    }
    return { p1: readSvg('P1'), p2: readSvg('P2'), p3: readSvg('P3') }
  })

  const s1Rest = await readPresent()
  ok(s1Rest?.p1.d === TRI_D, 'Slide 1 starts at rest with triangle path')

  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(120)
  await tick(0.4)
  const mid = await readPresent()
  ok(!!mid, 'captured mid-morph frame on Slide 2')

  // P1: closed path across vertex counts & pathBox + paint + box transform
  ok(mid.p1.d !== TRI_D && mid.p1.d !== PENT_D && mid.p1.d.startsWith('M ') && mid.p1.d.includes(' C ') && mid.p1.d.endsWith(' Z'),
    `P1 mid-morph <path d> is interpolated closed cubic path (${mid.p1.d.slice(0, 60)}…)`)
  ok(mid.p1.totalLen > 100 && Number.isFinite(mid.p1.midPt?.x), `P1 mid-morph SVG path has valid geometry (len=${mid.p1.totalLen.toFixed(1)})`)
  const p1Rgb = rgb(mid.p1.fill)
  ok(p1Rgb.length === 3 && between(p1Rgb[0], 255, 0) && between(p1Rgb[2], 0, 255),
    `P1 fill colour morphs alongside path (${mid.p1.fill})`)
  const p1StrokeRgb = rgb(mid.p1.stroke)
  ok(p1StrokeRgb.length === 3 && between(p1StrokeRgb[1], 0, 170) && between(p1StrokeRgb[2], 255, 0),
    `P1 stroke colour morphs alongside path (${mid.p1.stroke})`)
  ok(/translate\(/.test(mid.p1.transform) && /rotate\(/.test(mid.p1.transform),
    `P1 box position/scale/rotation morph alongside path (${mid.p1.transform})`)

  // P2: open curved path with arrow tip
  ok(mid.p2.d !== CURVE_A && mid.p2.d !== editorRest.p2 && !/z\s*$/i.test(mid.p2.d) && mid.p2.totalLen > 50,
    `P2 open curved path interpolates and stays open without Z (len=${mid.p2.totalLen.toFixed(1)})`)
  ok(mid.p2.markerD === editorRest.p2Marker,
    `P2 <marker> tip path in <defs> is never overwritten mid-morph (${mid.p2.markerD})`)

  // P3: multi-layer paint stack + inside-stroke clipPath
  ok(
    mid.p3.allD.length >= 4 &&
    mid.p3.allD[0] !== STACK_A &&
    mid.p3.allD[0] !== STACK_B &&
    mid.p3.allD.every((d) => d === mid.p3.allD[0]),
    `P3 all ${mid.p3.allD.length} paint-stack + clipPath outline paths morph in lockstep`,
  )

  // Settle to rest
  await tick(2)
  const end = await readPresent()
  ok(end.p1.d === PENT_D, 'P1 settles byte-for-byte to destination pentagon d')
  ok(end.p2.d === editorRest.p2 && end.p2.markerD === editorRest.p2Marker,
    'P2 settles byte-for-byte to exact shortened resting d with marker intact')
  ok(end.p3.allD.every((d) => d === STACK_B), 'P3 paint-stack + clipPath paths all settle byte-for-byte to destination d')

  console.log('\npresent mode: reverse morph & reduced motion\n')
  await p.keyboard.press('ArrowLeft')
  await p.waitForTimeout(120)
  await tick(0.4)
  const revMid = await readPresent()
  ok(revMid.p1.d !== TRI_D && revMid.p1.d !== PENT_D && revMid.p1.totalLen > 100,
    'reverse morph (ArrowLeft) interpolates P1 back toward triangle')
  // Press M mid-morph: reduced motion snaps immediately to Slide 1 resting path!
  await p.keyboard.press('m')
  await p.waitForTimeout(150)
  const afterM = await readPresent()
  ok(afterM.p1.d === TRI_D, 'pressing M mid-morph snaps P1 immediately to destination resting d')

  // Advance forward while reduced motion is ON: snaps directly to Slide 2 destination path
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(150)
  const rmForward = await readPresent()
  ok(rmForward.p1.d === PENT_D && rmForward.p2.d === editorRest.p2 && rmForward.p3.allD.every((d) => d === STACK_B),
    'advancing with reduced motion active snaps directly to destination paths without tweening')

  // Exit present mode and restore motion pref
  await p.keyboard.press('m')
  await p.waitForTimeout(100)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  await p.evaluate(() => window.bento.anim.setManual(false))

  console.log('\neditor Morph Preview scrubber\n')
  await goSlide(1)
  await p.locator('.ed-side-layers .ed-layer[data-id="P1"]').click()
  await p.waitForTimeout(200)
  await p.locator('.ed-props .ed-tabs [role="tab"]', { hasText: /^Animate$/i }).click()
  await p.waitForTimeout(200)

  const range = p.locator('.ed-props .ed-morph-preview')
  ok(await range.count() === 1, 'Animate tab offers Morph Preview scrubber on Slide 2')

  const scrub = async (val) => {
    await range.evaluate((r, v) => { r.value = String(v); r.dispatchEvent(new Event('input')) }, val)
    return p.evaluate(() => {
      const q = (id) => document.querySelector(`.ed-stage-scale [data-el-id="${id}"] > svg`)
      const p1 = q('P1'), p2 = q('P2'), p3 = q('P3')
      return {
        p1: p1?.querySelector(':scope > path')?.getAttribute('d') ?? '',
        p2: p2?.querySelector(':scope > path')?.getAttribute('d') ?? '',
        p2Marker: p2?.querySelector('defs marker path')?.getAttribute('d') ?? '',
        p3All: [...(p3?.querySelectorAll(':scope > path, :scope > defs > clipPath > path, :scope > defs > mask > path') ?? [])].map((n) => n.getAttribute('d') ?? ''),
      }
    })
  }

  const pv50a = await scrub(50)
  ok(pv50a.p1 !== TRI_D && pv50a.p1 !== PENT_D && pv50a.p1.startsWith('M ') && pv50a.p1.endsWith(' Z'),
    'Preview at 50% interpolates P1 closed path')
  ok(pv50a.p2 !== CURVE_A && pv50a.p2 !== editorRest.p2 && !/z\s*$/i.test(pv50a.p2) && pv50a.p2Marker === editorRest.p2Marker,
    'Preview at 50% interpolates P2 open path and leaves marker untouched')
  ok(pv50a.p3All.length >= 4 && pv50a.p3All[0] !== STACK_B && pv50a.p3All.every((d) => d === pv50a.p3All[0]),
    'Preview at 50% interpolates all P3 stack + clipPath paths in sync')

  const pv25 = await scrub(25)
  ok(pv25.p1 !== pv50a.p1 && pv25.p1 !== PENT_D && pv25.p1 !== TRI_D, 'Preview at 25% produces distinct intermediate path')

  const pv50b = await scrub(50)
  ok(pv50b.p1 === pv50a.p1 && pv50b.p2 === pv50a.p2,
    'scrubbing back to 50% yields identical path strings (resting d not corrupted)')

  const pv100 = await scrub(100)
  ok(pv100.p1 === PENT_D && pv100.p2 === editorRest.p2 && pv100.p3All.every((d) => d === STACK_B),
    'scrubbing to 100% restores all paths byte-for-byte to resting d')

  // Scrub one more time and blur to verify clean exit
  await scrub(40)
  await range.evaluate((r) => r.dispatchEvent(new Event('blur')))
  await p.waitForTimeout(200)
  const afterBlur = await p.evaluate(() => document.querySelector('.ed-stage-scale [data-el-id="P1"] > svg > path')?.getAttribute('d') ?? '')
  ok(afterBlur === PENT_D, 'blurring Preview slider re-renders P1 cleanly at rest')

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
