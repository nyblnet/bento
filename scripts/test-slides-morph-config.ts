// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Per-element morph configuration (`TextElement.morph` & `CodeElement.morph`:
// duration, animatePath, infinite), themeable blueprint path color
// (`theme.morphPathColor`), and reading-order spatial stagger: model helpers,
// tight validation bounds [0.1, 30], schema parity, compact round-trip, and
// CRDT replication.
//
//   slides/node_modules/.bin/esbuild scripts/test-slides-morph-config.ts --bundle --platform=node --format=esm --outfile=/tmp/test-slides-morph-config.mjs && node /tmp/test-slides-morph-config.mjs

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  defaultCode,
  defaultShape,
  defaultText,
  emptySlide,
  newDoc,
  type BentoDoc,
  type CodeElement,
  type TextElement,
} from '../slides/src/model.ts'
import {
  MORPH_PATH_BLUE_DARK,
  MORPH_PATH_BLUE_LIGHT,
  MORPH_PATH_EXIT_DARK,
  MORPH_PATH_EXIT_LIGHT,
  blueprintLift,
  createDisposableScope,
  elementMorph,
  removedLayoutTray,
  layoutTokenBoxes,
  morphCurve,
  morphExitColorFor,
  morphPathColorFor,
  resolveMorphDuration,
  shouldAnimatePath,
  spatialStagger,
} from '../slides/src/blueprint.ts'
import { cubicAt } from '../kernel/src/geom.ts'
import { MODEL_KEYS } from '../slides/src/modelkeys.generated.ts'
import { sanitizeElement, sanitizeSlide, withDropReport } from '../slides/src/untrusted.ts'
import { compactDoc, expandDoc } from '../slides/src/compact.ts'
import { SyncState } from '../slides/src/sync/crdt.ts'

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) {
    failures++
    console.log(`  FAIL  ${msg}`)
  } else {
    console.log(`  ok    ${msg}`)
  }
}

console.log('\n1. elementMorph & resolveMorphDuration resolution and clamping\n')
{
  const base: Pick<BentoDoc, 'present'> = {}
  ok(resolveMorphDuration(base) === 0.65, 'default with no deck or element override is 0.65s')
  ok(resolveMorphDuration({ present: { morphSeconds: 2.2 } }) === 2.2, 'inherits doc.present.morphSeconds')
  ok(resolveMorphDuration({ present: { morphSeconds: 9 } }) === 6, 'deck-level morphSeconds stays clamped at 6s')
  ok(resolveMorphDuration({ present: { morphSeconds: 0.01 } }) === 0.1, 'deck-level morphSeconds clamps at 0.1s')

  ok(resolveMorphDuration({ present: { morphSeconds: 1.5 } }, { duration: 8.5 }) === 8.5, 'per-element duration overrides doc.present.morphSeconds up to 30s')
  ok(resolveMorphDuration(base, { duration: 30 }) === 30, 'per-element duration allows 30s')
  ok(resolveMorphDuration(base, { duration: 45 }) === 30, 'per-element duration clamps above 30s to 30s')
  ok(resolveMorphDuration(base, { duration: 0.02 }) === 0.1, 'per-element duration clamps below 0.1s to 0.1s')
  ok(resolveMorphDuration({ present: { morphSeconds: 2 } }, { animatePath: true }) === 2, 'element.morph without duration falls back to doc.present.morphSeconds')
  ok(resolveMorphDuration(base, { duration: Number.NaN }) === 0.65, 'NaN element duration falls back to deck default')

  const txt = defaultText({ morph: { duration: 3.5, animatePath: true } })
  const code = defaultCode({ morph: { duration: 5, infinite: true } })
  const shape = defaultShape('rect')
  ok(elementMorph(txt)?.duration === 3.5, 'elementMorph reads TextElement.morph')
  ok(elementMorph(code)?.infinite === true, 'elementMorph reads CodeElement.morph')
  ok(elementMorph(shape) === undefined, 'elementMorph returns undefined for non-text/code elements')
}

console.log('\n2. morphCurve Bézier geometry\n')
{
  const from = { x: 100, y: 200 }
  const to = { x: 500, y: 200 }
  const c = morphCurve(from, to)
  const p0 = cubicAt(from, c.control1, c.control2, to, 0)
  const pm = cubicAt(from, c.control1, c.control2, to, 0.5)
  const p1 = cubicAt(from, c.control1, c.control2, to, 1)
  ok(Math.abs(p0.x - from.x) < 1e-6 && Math.abs(p0.y - from.y) < 1e-6, 'curve starts at from')
  ok(Math.abs(p1.x - to.x) < 1e-6 && Math.abs(p1.y - to.y) < 1e-6, 'curve ends at to')
  ok(Math.abs(pm.x - 300) < 1e-6 && pm.y > 200, `rightward chord bows downward (${pm.y.toFixed(1)} > 200)`)

  const rev = morphCurve(to, from)
  const rm = cubicAt(to, rev.control1, rev.control2, from, 0.5)
  ok(rm.y < 200 && Math.abs((pm.y - 200) + (rm.y - 200)) < 1e-6, `leftward swap bows symmetrically upward (${rm.y.toFixed(1)} < 200)`)
  ok(/^M100 200 C/.test(c.d) && c.d.endsWith('500 200'), 'SVG cubic path string formatted cleanly')
  ok(!shouldAnimatePath({ x: 100, y: 200 }, { x: 100, y: 200 }), 'stationary pair has no path vector')
  ok(!shouldAnimatePath({ x: 100, y: 200 }, { x: 101, y: 201 }), 'sub-2px jitter has no path vector')
  ok(shouldAnimatePath({ x: 100, y: 200 }, { x: 102, y: 200 }), '2px+ movement has a path vector')
}

console.log('\n3. untrusted gate, modelkeys, and JSON Schema\n')
{
  ok(!(MODEL_KEYS.slide as readonly string[]).includes('morph'), 'MODEL_KEYS.slide does NOT include morph')
  ok((MODEL_KEYS.element.text as readonly string[]).includes('morph'), 'MODEL_KEYS.element.text includes morph')
  ok((MODEL_KEYS.element.code as readonly string[]).includes('morph'), 'MODEL_KEYS.element.code includes morph')
  ok(!(MODEL_KEYS.element.shape as readonly string[]).includes('morph'), 'MODEL_KEYS.element.shape does NOT include morph')
  ok(JSON.stringify(MODEL_KEYS.morph) === JSON.stringify(['animatePath', 'duration', 'infinite']), 'MODEL_KEYS.morph has exact keys')
  ok((MODEL_KEYS.theme as readonly string[]).includes('morphPathColor'), 'MODEL_KEYS.theme includes morphPathColor')
  ok((MODEL_KEYS.theme as readonly string[]).includes('morphExitColor'), 'MODEL_KEYS.theme includes morphExitColor')

  const validText = sanitizeElement({
    ...defaultText({ id: 'eq', html: '<p>$x+3=7$</p>' }),
    morph: { duration: 4.5, animatePath: true, infinite: true },
  }) as TextElement | null
  ok(validText?.morph?.duration === 4.5 && validText.morph.animatePath === true && validText.morph.infinite === true, 'valid TextElement.morph survives sanitizeElement')

  const validCode = sanitizeElement({
    ...defaultCode({ id: 'c1', content: 'const x = 1' }),
    morph: { duration: 30, animatePath: true },
  }) as CodeElement | null
  ok(validCode?.morph?.duration === 30 && validCode.morph.animatePath === true, 'valid CodeElement.morph survives sanitizeElement up to 30s')

  const edgeLow = sanitizeElement({
    ...defaultText({ id: 'eq2', html: '<p>$a$</p>' }),
    morph: { duration: 0.1 },
  }) as TextElement | null
  ok(edgeLow?.morph?.duration === 0.1, 'tight lower bound 0.1 accepted')

  const { result: outOfBounds, dropped } = withDropReport(() => sanitizeElement({
    ...defaultText({ id: 'eq3', html: '<p>$a$</p>' }),
    morph: { duration: 30.5, animatePath: 'yes', infinite: 1, bogus: true },
  }))
  const oob = outOfBounds as TextElement | null
  ok(oob?.morph?.duration === undefined, 'duration > 30 is dropped by tight gate')
  ok(oob?.morph?.animatePath === undefined && oob?.morph?.infinite === undefined, 'non-boolean flags dropped')
  ok(dropped.some((d) => d.path === '/morph/duration') && dropped.some((d) => d.path === '/morph/bogus'), 'drop report names invalid and unknown keys')

  const tooLow = sanitizeElement({
    ...defaultText({ id: 'eq4', html: '<p>$a$</p>' }),
    morph: { duration: 0.05 },
  }) as TextElement | null
  ok(tooLow?.morph?.duration === undefined, 'duration < 0.1 is dropped by tight gate')

  const { result: shapeWithMorph, dropped: shapeDrops } = withDropReport(() => sanitizeElement({
    ...defaultShape('rect', { id: 'box' }),
    morph: { duration: 4, animatePath: true },
  }))
  ok(!('morph' in (shapeWithMorph ?? {})) && shapeDrops.some((d) => d.path === '/morph'), 'morph on ShapeElement is rejected by untrusted gate')

  const { result: slideWithMorph, dropped: slideDrops } = withDropReport(() => sanitizeSlide({
    id: 's2', background: '#FFFFFF', transition: 'morph', notes: '', elements: [],
    morph: { duration: 4 },
  }))
  ok(!('morph' in (slideWithMorph ?? {})) && slideDrops.some((d) => d.path === '/morph'), 'morph on Slide is rejected by untrusted gate')

  const schema = JSON.parse(readFileSync(join(process.cwd(), 'schema/slides.json'), 'utf8'))
  const textMorph = schema.$defs.text.properties.morph
  const codeMorph = schema.$defs.code.properties.morph
  ok(
    textMorph?.properties?.duration?.minimum === 0.1 &&
    textMorph?.properties?.duration?.maximum === 30 &&
    textMorph?.properties?.animatePath?.type === 'boolean' &&
    textMorph?.properties?.infinite?.type === 'boolean' &&
    codeMorph?.properties?.duration?.maximum === 30 &&
    !schema.$defs.slide.properties.morph &&
    !schema.$defs.shape.properties.morph,
    'schema/slides.json carries morph with [0.1, 30] bounds on text & code only',
  )
  ok(
    schema.$defs?.theme?.properties?.morphPathColor?.type === 'string' &&
    schema.$defs?.theme?.properties?.morphExitColor?.type === 'string',
    'schema/slides.json carries theme.morphPathColor and theme.morphExitColor',
  )
}

console.log('\n4. morphPathColorFor and spatialStagger\n')
{
  const doc = newDoc()
  ok(
    morphPathColorFor(doc, { background: '#FFFFFF' }) === MORPH_PATH_BLUE_LIGHT,
    `light slide defaults to blueprint blue (${MORPH_PATH_BLUE_LIGHT})`,
  )
  ok(
    morphPathColorFor(doc, { background: '#111827' }) === MORPH_PATH_BLUE_DARK,
    `dark slide defaults to bright blueprint blue (${MORPH_PATH_BLUE_DARK})`,
  )
  doc.theme.morphPathColor = '#0F766E'
  ok(
    morphPathColorFor(doc, { background: '#FFFFFF' }) === '#0F766E' &&
    morphPathColorFor(doc, { background: '#111827' }) === '#0F766E',
    'doc.theme.morphPathColor overrides blueprint blue on light and dark slides',
  )

  const syms = [
    { id: 'row2', x: 100, y: 80 },
    { id: 'row1-right', x: 260, y: 10 },
    { id: 'row1-left', x: 100, y: 14 }, // same 24px row band as row1-right
  ]
  const symPlan = spatialStagger(syms, (s) => ({ x: s.x, y: s.y }), 4, 0.45, 24)
  const dL = symPlan.get(syms[2])!
  const dR = symPlan.get(syms[1])!
  const d2 = symPlan.get(syms[0])!
  ok(Math.abs(dL.delay) < 1e-6 && dL.delay < dR.delay && dR.delay < d2.delay, 'reading-order sort orders row1-left → row1-right → row2')
  ok(Math.abs(d2.delay - 4 * 0.45) < 1e-6 && Math.abs(d2.delay + d2.duration - 4) < 1e-6, '45% token stagger finishes cleanly at totalDuration')

  const solo = spatialStagger([syms[0]], (it) => ({ x: it.x, y: it.y }), 2.5, 0.45, 24)
  ok(solo.get(syms[0])!.delay === 0 && solo.get(syms[0])!.duration === 2.5, 'single token gets zero delay and full duration')

  ok(
    morphExitColorFor(doc, { background: '#FFFFFF' }) === MORPH_PATH_EXIT_LIGHT &&
    morphExitColorFor(doc, { background: '#111827' }) === MORPH_PATH_EXIT_DARK,
    'morphExitColorFor adapts warm redline accent to light vs dark slide',
  )
  doc.theme.morphExitColor = '#B91C1C'
  ok(
    morphExitColorFor(doc, { background: '#FFFFFF' }) === '#B91C1C' &&
    morphExitColorFor(doc, { background: '#111827' }) === '#B91C1C',
    'doc.theme.morphExitColor overrides redline default on light and dark slides',
  )

  const boxes = layoutTokenBoxes([
    { x: 100, y: 60, w: 50, h: 20 }, // second line -> sorted last
    { x: 148, y: 21, w: 30, h: 19 }, // 8px gap after first -> merges with first
    { x: 260, y: 20, w: 30, h: 20 }, // 82px gap -> stays separate box on same line
    { x: 100, y: 20, w: 40, h: 20 },
    { x: 0, y: 0, w: 0, h: 10 }, // degenerate -> ignored
  ], 1.0, 2.0, 0.3, 4, 2)
  ok(boxes.length === 3, `layoutTokenBoxes merges adjacent same-line tokens into 3 timed boxes (got ${boxes.length})`)
  ok(
    boxes[0].rect.x === 96 && boxes[0].rect.y === 18 && boxes[0].rect.w === 86 && boxes[0].rect.h === 24,
    'merged box computes union bounds plus padding',
  )
  ok(
    Math.abs(boxes[0].delay - 1.0) < 1e-6 &&
    boxes[0].delay < boxes[1].delay && boxes[1].delay < boxes[2].delay &&
    Math.abs(boxes[2].delay + boxes[2].duration - 3.0) < 1e-6,
    'layoutTokenBoxes assigns single-pass reading-order stagger inside [startDelay, startDelay + totalDuration]',
  )

  let disposed = 0
  const scope = createDisposableScope()
  scope.add(() => { disposed += 1 })
  scope.add(() => { disposed += 10 })
  scope.dispose()
  scope.dispose()
  ok(disposed === 11, 'createDisposableScope runs each registered disposable once')
  ok(
    blueprintLift(0) === 1 && Math.abs(blueprintLift(0.5) - 1.08) < 1e-6 && Math.abs(blueprintLift(1) - 1) < 1e-6,
    'blueprintLift peaks at 1.08 mid-flight and returns cleanly to 1 at rest',
  )

  const slideSize = { width: 1280, height: 720 }
  const trayBelow = removedLayoutTray(
    [{ x: 100, y: 120, w: 100, h: 30 }, { x: 240, y: 120, w: 80, h: 30 }],
    { x: 100, y: 100, w: 400, h: 160 },
    slideSize,
    'left',
  )
  ok(
    trayBelow.side === 'below' &&
    trayBelow.slots.length === 2 &&
    trayBelow.slots[0].y >= 260 &&
    trayBelow.slots[1].x > trayBelow.slots[0].x &&
    trayBelow.slots[0].y === trayBelow.slots[1].y,
    'layoutRemovedTray parks chips horizontally below element when space permits',
  )

  const trayAbove = removedLayoutTray(
    [{ x: 100, y: 620, w: 120, h: 30 }],
    { x: 100, y: 560, w: 400, h: 140 },
    slideSize,
    'center',
  )
  ok(
    trayAbove.side === 'above' && trayAbove.slots[0].y + 30 * trayAbove.scale <= 560,
    'layoutRemovedTray flips automatically above element near bottom slide edge',
  )

  const trayWrap = removedLayoutTray(
    [
      { x: 0, y: 0, w: 200, h: 24 },
      { x: 0, y: 0, w: 200, h: 24 },
      { x: 0, y: 0, w: 200, h: 24 },
    ],
    { x: 100, y: 100, w: 360, h: 120 },
    slideSize,
    'left',
  )
  ok(
    trayWrap.slots[2].y > trayWrap.slots[0].y && trayWrap.slots[2].x === trayWrap.slots[0].x,
    'layoutRemovedTray wraps overflow deleted runs onto a second row cleanly',
  )
}

console.log('\n5. compact round-trip and CRDT replication\n')
{
  const doc = newDoc()
  doc.theme.morphPathColor = '#0F766E'
  doc.theme.morphExitColor = '#B91C1C'
  const eq = defaultText({ id: 'eq', html: '<p>$x + 3 = 7$</p>', morph: { duration: 3.2, animatePath: true, infinite: true } })
  const code = defaultCode({ id: 'c1', content: 'const a = 1', morph: { duration: 4, animatePath: true } })
  doc.slides.push(emptySlide({
    id: 's2',
    transition: 'morph',
    elements: [eq, code],
  }))
  const compact = compactDoc(doc)
  const expanded = expandDoc(compact) as unknown as BentoDoc
  ok(
    JSON.stringify((expanded.slides[1].elements[0] as TextElement).morph) === JSON.stringify({ duration: 3.2, animatePath: true, infinite: true }) &&
    JSON.stringify((expanded.slides[1].elements[1] as CodeElement).morph) === JSON.stringify({ duration: 4, animatePath: true }),
    'TextElement.morph and CodeElement.morph survive compactDoc → expandDoc untouched',
  )
  ok(
    expanded.theme.morphPathColor === '#0F766E' && expanded.theme.morphExitColor === '#B91C1C',
    'theme.morphPathColor and theme.morphExitColor survive compactDoc → expandDoc untouched',
  )

  const a = new SyncState('peer-a')
  const b = new SyncState('peer-b')
  const docA = structuredClone(doc)
  const docB = structuredClone(doc)
  delete (docB.slides[1].elements[0] as TextElement).morph
  delete (docB.slides[1].elements[1] as CodeElement).morph
  delete docB.theme.morphPathColor
  delete docB.theme.morphExitColor
  a.adopt(docB)
  b.adopt(docB)
  const ops = a.diff(docB, docA)
  b.apply(docB, ops)
  ok(
    JSON.stringify((docB.slides[1].elements[0] as TextElement).morph) === JSON.stringify({ duration: 3.2, animatePath: true, infinite: true }) &&
    JSON.stringify((docB.slides[1].elements[1] as CodeElement).morph) === JSON.stringify({ duration: 4, animatePath: true }),
    'CRDT replicates element.morph across peers',
  )
  ok(
    docB.theme.morphPathColor === '#0F766E' && docB.theme.morphExitColor === '#B91C1C',
    'CRDT replicates theme.morphPathColor and theme.morphExitColor across peers',
  )
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
