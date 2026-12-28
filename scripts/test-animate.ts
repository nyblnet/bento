#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// High-level Promise + CancellationHandle animation primitives.
//
//   node scripts/test-animate.ts
//
// Guards kernel/src/animate.ts and its kernel/src/anim.ts ticker/snap hooks:
//   - scalar & color animate(from, to) with Tick metadata & spring overshoot
//   - delay + immediate painting
//   - cancel modes: settle (default), discard, revert, explicit vs parent default
//   - cancel during delay (never stranded at `from`) and pre-cancelled parent
//   - wait() & frames() on the shared anim ticker (timeScale + clean activeCount)
//   - animateStyle() on HTML/SVG/MathML (settle during delay, discard, revert)
//   - run() sequential flows with CancelSentinel abort, finally, Promise.all, real errors
//   - deadline wall-clock safety net (off in manual mode, settles when rAF stalls)

import { anim } from '../kernel/src/anim.ts'
import { animate, animateStyle, createHandle, frames, run, wait, type AnimationResult, type Tick } from '../kernel/src/animate.ts'

const FAILS: string[] = []
const check = (name: string, cond: boolean) => {
  if (!cond) FAILS.push(name)
  console.log(`${cond ? '  ok  ' : ' FAIL '} ${name}`)
}

// Minimal DOM stand-ins matching scripts/test-anim-elements.ts
class FakeElement {
  tagName = 'DIV'
  style: Record<string, string> = {}
  attrs = new Map<string, string>()
  setAttribute(k: string, v: string) { this.attrs.set(k, v) }
  getAttribute(k: string) { return this.attrs.get(k) ?? null }
}
class FakeHTML extends FakeElement { tagName = 'DIV' }
class FakeSVG extends FakeElement { tagName = 'SVG' }
class FakeMathML extends FakeElement { tagName = 'MI' }
const g: any = globalThis
g.Element = FakeElement
g.HTMLElement = FakeHTML
g.SVGElement = FakeSVG
g.MathMLElement = FakeMathML
g.getComputedStyle = (n: any) => ({
  opacity: n.style?.opacity ?? '1',
  color: n.style?.color ?? 'rgb(0, 0, 0)',
  strokeDashoffset: n.style?.strokeDashoffset ?? '0',
  transform: n.style?.transform ?? 'none',
  display: 'block',
})
g.requestAnimationFrame = () => 0
g.cancelAnimationFrame = () => {}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

anim.setManual(true)
anim.setTimeScale(1)

// 1. Scalar animate() progress, Tick fields, spring overshoot, onSettle, activeCount
{
  let val = -1
  let lastTick: Tick | null = null
  let settles = 0
  const a = animate(0, 100, {
    duration: 1,
    ease: 'spring',
    onUpdate(v, tick) {
      val = v
      lastTick = tick
    },
    onSettle() {
      settles++
    },
  })
  check('activeCount increments while running', anim.activeCount === 1)
  anim.tick(0.78)
  check('spring overshoots > 100 around t=0.78', val > 101.5 && val < 102)
  check('Tick reports elapsed, dt, progress, duration',
    lastTick !== null &&
    Math.abs((lastTick as Tick).elapsed - 0.78) < 1e-6 &&
    Math.abs((lastTick as Tick).dt - 0.78) < 1e-6 &&
    Math.abs((lastTick as Tick).progress - 0.78) < 1e-6 &&
    (lastTick as Tick).duration === 1)
  anim.tick(0.22)
  const res: AnimationResult = await a
  check('spring settles exactly at to=100', val === 100)
  check('onSettle fires once on completion', settles === 1)
  check('resolved result is not cancelled', res.cancelled === false)
  check('activeCount returns to 0 after completion', anim.activeCount === 0)
}

// 2. Color interpolation, custom lerp, and duration=0 instant settle
{
  let col = ''
  const c = animate('#000000', '#ffffff', {
    duration: 1,
    ease: 'linear',
    onUpdate(v) { col = v },
  })
  anim.tick(0.5)
  check('color interpolates midpoint', /^rgba\(128,\s*128,\s*128,\s*1\)$/.test(col))
  anim.tick(0.5)
  await c
  check('color settles to final hex string', col === '#ffffff')

  let point = { x: 0, y: 0 }
  const p = animate({ x: 0, y: 0 }, { x: 10, y: 20 }, {
    duration: 1,
    ease: 'linear',
    lerp: (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }),
    onUpdate(v) { point = v },
  })
  anim.tick(0.25)
  check('custom lerp interpolates object', point.x === 2.5 && point.y === 5)
  anim.tick(0.75)
  await p

  let z = 0
  let zSettle = 0
  const zr = await animate(0, 42, {
    duration: 0,
    onUpdate(v) { z = v },
    onSettle() { zSettle++ },
  })
  check('duration=0 settles synchronously', z === 42 && zSettle === 1 && zr.cancelled === false)
  check('activeCount stays 0 after duration=0', anim.activeCount === 0)
}

// 3. Delay with immediate: false vs immediate: true
{
  let vNoImm = -1
  const a1 = animate(10, 50, {
    duration: 1,
    delay: 0.5,
    ease: 'linear',
    onUpdate(v) { vNoImm = v },
  })
  check('immediate=false does not paint before delay elapses', vNoImm === -1)
  anim.tick(0.4)
  check('still untouched during delay', vNoImm === -1)
  anim.tick(0.6) // 0.1 into delay remaining -> 0.5 into duration
  check('carries leftover dt across delay boundary', Math.abs(vNoImm - 30) < 1e-6)
  anim.tick(0.5)
  await a1
  check('delayed animation completes at to', vNoImm === 50)

  let vImm = -1
  const a2 = animate(10, 50, {
    duration: 1,
    delay: 0.5,
    immediate: true,
    onUpdate(v) { vImm = v },
  })
  check('immediate=true paints from immediately', vImm === 10)
  anim.tick(1.5)
  await a2
  check('immediate=true finishes at to', vImm === 50)
}

// 4. Cancellation modes: settle (default), discard, revert, explicit vs parent default, delay cancel, re-entrancy
{
  // default settle
  let sVal = 0
  let sSettle = 0
  const aSettle = animate(0, 100, {
    duration: 1,
    ease: 'linear',
    onUpdate(v) { sVal = v },
    onSettle() { sSettle++ },
  })
  anim.tick(0.3)
  aSettle.cancel()
  const r1 = await aSettle
  check('default cancel() settles to to and runs onSettle', sVal === 100 && sSettle === 1 && r1.cancelled && r1.mode === 'settle')

  // discard
  let dVal = 0
  let dSettle = 0
  const aDiscard = animate(0, 100, {
    duration: 1,
    ease: 'linear',
    onUpdate(v) { dVal = v },
    onSettle() { dSettle++ },
  })
  anim.tick(0.4)
  aDiscard.cancel('discard')
  const r2 = await aDiscard
  check('cancel(discard) leaves mid-flight value and skips onSettle', Math.abs(dVal - 40) < 1e-6 && dSettle === 0 && r2.mode === 'discard')

  // revert
  let rVal = 0
  let rSettle = 0
  const aRevert = animate(10, 90, {
    duration: 1,
    ease: 'linear',
    onUpdate(v) { rVal = v },
    onSettle() { rSettle++ },
  })
  anim.tick(0.5)
  aRevert.cancel('revert')
  const r3 = await aRevert
  check('cancel(revert) restores from and skips onSettle', rVal === 10 && rSettle === 0 && r3.mode === 'revert')

  // custom onRevert
  let customReverted = false
  const aCustomRev = animate(0, 10, {
    duration: 1,
    onUpdate() {},
    onRevert() { customReverted = true },
  })
  aCustomRev.cancel('revert')
  await aCustomRev
  check('custom onRevert hook runs on revert', customReverted)

  // parent.cancel() (no explicit arg) honors child's onCancelMode: 'discard'
  const p1 = createHandle()
  let childVal = 0
  const c1 = animate(0, 100, {
    duration: 1,
    ease: 'linear',
    parent: p1,
    onCancelMode: 'discard',
    onUpdate(v) { childVal = v },
  })
  anim.tick(0.25)
  p1.cancel()
  const rc1 = await c1
  check('parent.cancel() honors child onCancelMode=discard', Math.abs(childVal - 25) < 1e-6 && rc1.mode === 'discard')

  // parent.cancel('settle') (explicit) overrides child's onCancelMode: 'discard'
  const p2 = createHandle()
  let childVal2 = 0
  const c2 = animate(0, 100, {
    duration: 1,
    ease: 'linear',
    parent: p2,
    onCancelMode: 'discard',
    onUpdate(v) { childVal2 = v },
  })
  anim.tick(0.25)
  p2.cancel('settle')
  const rc2 = await c2
  check('parent.cancel(settle) overrides child onCancelMode=discard', childVal2 === 100 && rc2.mode === 'settle')

  // cancel during delay with immediate: true must settle to `to` (never stranded at `from`)
  let delayVal = -1
  const aDelay = animate(0, 1, {
    duration: 1,
    delay: 0.5,
    immediate: true,
    onUpdate(v) { delayVal = v },
  })
  check('immediate sets 0 during delay', delayVal === 0)
  aDelay.cancel()
  await aDelay
  check('cancel during delay settles to 1', delayVal === 1)

  // already-cancelled parent resolves immediately with expected mode
  const pre = createHandle()
  pre.cancel()
  let preVal = -1
  let preSettle = 0
  const aPre = animate(0, 77, {
    parent: pre,
    onUpdate(v) { preVal = v },
    onSettle() { preSettle++ },
  })
  const rPre = await aPre
  check('pre-cancelled parent settles immediately', preVal === 77 && preSettle === 1 && rPre.cancelled && rPre.mode === 'settle')

  // re-entrant cancel inside onUpdate does not double-fire onSettle
  let reSettles = 0
  let hRe!: ReturnType<typeof animate>
  hRe = animate(0, 1, {
    duration: 0.5,
    onUpdate() { hRe.cancel('settle') },
    onSettle() { reSettles++ },
  })
  anim.tick(0.6)
  await hRe
  check('re-entrant cancel inside onUpdate fires onSettle only once', reSettles === 1)

  // onCancelled notifies before and immediately after cancellation
  const cbHandle = createHandle()
  const seenModes: Array<string | undefined> = []
  cbHandle.onCancelled((m) => seenModes.push(m))
  cbHandle.cancel('discard')
  cbHandle.onCancelled((m) => seenModes.push(`late:${m}`))
  check('onCancelled fires on cancel and immediately if already cancelled',
    seenModes.length === 2 && seenModes[0] === 'discard' && seenModes[1] === 'late:discard')

  check('activeCount back to 0 after cancel tests', anim.activeCount === 0)
}

// 5. wait() and setTimeScale()
{
  let done = false
  const w = wait(1).then(() => { done = true })
  anim.setTimeScale(2)
  anim.tick(0.25) // 0.5s scaled
  await flush()
  check('wait still pending before duration', !done)
  anim.tick(0.25) // 1.0s scaled
  await w
  check('wait finishes obeying timeScale', done)
  anim.setTimeScale(1)

  const pw = createHandle()
  const w2 = wait(5, pw)
  pw.cancel('discard')
  const rw2 = await w2
  check('wait cancels cleanly with mode', rw2.cancelled && rw2.mode === 'discard')
  check('activeCount 0 after waits', anim.activeCount === 0)
}

// 6. frames() unbounded loop + stop() + cancel()
{
  let ticks = 0
  let totalElapsed = 0
  let stoppedFlag: boolean | null = null
  const f = frames((tick, stop) => {
    ticks++
    totalElapsed = tick.elapsed
    if (ticks === 3) stop()
  }, {
    onStop(cancelled) { stoppedFlag = cancelled },
  })
  check('frames active while running', anim.activeCount === 1)
  anim.tick(0.1)
  anim.tick(0.2)
  anim.tick(0.3)
  const rf = await f
  check('frames ticks until stop()', ticks === 3 && Math.abs(totalElapsed - 0.6) < 1e-6)
  check('frames stop() passes cancelled=false', stoppedFlag === false && rf.cancelled === false)
  check('frames cleans up activeCount', anim.activeCount === 0)

  let cancelModeGot: string | undefined
  const f2 = frames(() => {}, {
    onStop(cancelled, mode) { if (cancelled) cancelModeGot = mode },
  })
  anim.tick(0.1)
  f2.cancel('discard')
  const rf2 = await f2
  check('frames cancel passes cancelled=true and mode', cancelModeGot === 'discard' && rf2.cancelled && rf2.mode === 'discard')
  check('activeCount 0 after frames', anim.activeCount === 0)
}

// 7. animateStyle() on HTML, MathML, SVG: normal completion, settle during delay, discard, revert
{
  const htmlNormal = new FakeHTML() as unknown as Element
  let normalSettles = 0
  const s0 = animateStyle(htmlNormal, { opacity: 0 }, { opacity: 1 }, {
    duration: 1,
    ease: 'linear',
    onSettle() { normalSettles++ },
  })
  anim.tick(0.5)
  anim.tick(0.5)
  const r0 = await s0
  check('animateStyle normal completion reaches to and calls onSettle',
    (htmlNormal as any).style.opacity === '1' && normalSettles === 1 && r0.cancelled === false)

  const mi = new FakeMathML() as unknown as Element
  let settled = 0
  const s1 = animateStyle(mi, { opacity: 0, y: 16 }, { opacity: 1, y: 0 }, {
    duration: 1,
    delay: 0.5,
    onSettle() { settled++ },
  })
  check('animateStyle during delay holds from-state', (mi as any).style.opacity === '0')
  s1.cancel('settle')
  await s1
  check('animateStyle cancel(settle) during delay snaps to target', (mi as any).style.opacity === '1' && settled === 1)

  const div = new FakeHTML() as unknown as Element
  let discSettle = 0
  const s2 = animateStyle(div, { opacity: 0 }, { opacity: 1 }, {
    duration: 1,
    ease: 'linear',
    onSettle() { discSettle++ },
  })
  anim.tick(0.4)
  s2.cancel('discard')
  await s2
  const midOp = parseFloat((div as any).style.opacity)
  check('animateStyle cancel(discard) leaves intermediate style and skips onSettle', midOp > 0.35 && midOp < 0.45 && discSettle === 0)

  const svg = new FakeSVG() as unknown as Element
  const s3 = animateStyle(svg, { opacity: 0.2 }, { opacity: 0.9 }, {
    duration: 1,
    ease: 'linear',
  })
  anim.tick(0.5)
  s3.cancel('revert')
  await s3
  check('animateStyle cancel(revert) restores from', Math.abs(parseFloat((svg as any).style.opacity) - 0.2) < 1e-6)
  check('activeCount 0 after animateStyle', anim.activeCount === 0)
}

// 8. run() sequential flow, cancellation mid-step, finally, Promise.all, real errors
{
  // Full 3-step sequence
  const log: string[] = []
  let finallyCount = 0
  const seq = run(async (ctx) => {
    try {
      await ctx.animate(0, 10, { duration: 1, ease: 'linear', onUpdate: (v) => log.push(`a:${v}`) })
      await ctx.wait(0.5)
      await ctx.animate(10, 20, { duration: 1, ease: 'linear', onUpdate: (v) => log.push(`b:${v}`) })
    } finally {
      finallyCount++
    }
  })
  anim.tick(0.5)
  anim.tick(0.5) // finishes step 1
  await flush()
  anim.tick(0.5) // finishes wait
  await flush()
  anim.tick(0.5)
  anim.tick(0.5) // finishes step 2
  const rSeq = await seq
  check('run() completes 3-step sequence in order',
    rSeq.cancelled === false &&
    finallyCount === 1 &&
    log.includes('a:10') &&
    log.includes('b:20') &&
    log.indexOf('a:10') < log.indexOf('b:20'))

  // Cancel during step 1 -> settles step 1, skips step 2, runs finally once, no unhandled rejection
  let step2Ran = false
  let fin = 0
  let vCancel = 0
  const pRun = createHandle()
  const seqCancel = run(pRun, async (ctx) => {
    try {
      await ctx.animate(0, 100, { duration: 1, ease: 'linear', onUpdate: (v) => { vCancel = v } })
      await ctx.wait(0.5)
      step2Ran = true
    } finally {
      fin++
    }
  })
  anim.tick(0.2)
  pRun.cancel('settle')
  const rCancel = await seqCancel
  check('run() cancel during step 1 settles step 1, skips rest, runs finally',
    rCancel.cancelled && rCancel.mode === 'settle' && vCancel === 100 && !step2Ran && fin === 1)

  // Promise.all inside run()
  let aVal = 0, bVal = 0, parFin = 0
  const seqPar = run(async (ctx) => {
    try {
      await Promise.all([
        ctx.animate(0, 10, { duration: 1, onUpdate: (v) => { aVal = v } }),
        ctx.animate(0, 20, { duration: 2, onUpdate: (v) => { bVal = v } }),
      ])
    } finally {
      parFin++
    }
  })
  anim.tick(0.5)
  seqPar.cancel('settle')
  const rPar = await seqPar
  check('run() Promise.all cancels and settles both', rPar.cancelled && aVal === 10 && bVal === 20 && parFin === 1)

  // Real error propagates as rejection
  let caughtErr: unknown = null
  const errRun = run(async (ctx) => {
    await ctx.animate(0, 1, { duration: 0.2, onUpdate() {} })
    throw new Error('real-boom')
  })
  anim.tick(0.2)
  await flush()
  try {
    await errRun
  } catch (e) {
    caughtErr = e
  }
  check('run() rethrows non-cancel errors', caughtErr instanceof Error && caughtErr.message === 'real-boom')
  check('activeCount 0 after run() tests', anim.activeCount === 0)
}

// 9. deadline safety net: silent in manual mode, settles in non-manual stalled-rAF mode
{
  let manualVal = 0
  const dManual = animate(0, 100, {
    duration: 0.02,
    deadline: 10,
    onUpdate(v) { manualVal = v },
  })
  await new Promise((r) => setTimeout(r, 60))
  check('deadline does NOT fire in manual mode', manualVal === 0 && !dManual.cancelled)
  dManual.cancel('discard')
  await dManual

  anim.setManual(false)
  let stalledVal = 0
  let stalledSettles = 0
  const dLive = animate(0, 100, {
    duration: 0.02,
    deadline: 20,
    onUpdate(v) { stalledVal = v },
    onSettle() { stalledSettles++ },
  })
  const resLive = await dLive
  check('deadline settles animation when rAF stalls in non-manual mode',
    stalledVal === 100 && stalledSettles === 1 && resLive.cancelled && resLive.mode === 'settle')
  anim.setManual(true)
}

anim.setManual(false)
console.log(FAILS.length ? `\n${FAILS.length} FAILED` : '\nall passed')
process.exit(FAILS.length ? 1 : 0)
