#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Auto-advancing standalone slideshow rig (discussion #822).
//
//   node scripts/test-slides-autoadvance.ts
//
// WHAT THIS PROVES (pure, DOM-free, deterministic fake timers):
//   1. Timing resolution (`resolveAutoAdvanceSeconds`, `isDeckAutoAdvanceEnabled`):
//      per-slide override wins over deck default, explicit `slide.autoAdvance = 0`
//      holds manually even when deck auto-advance is on, interactive state slides
//      (`stateOf`) hold manually unless given their own positive timer, and
//      values clamp to [0, 3600] while NaN/negatives stay safe.
//   2. Timer controller (`AutoAdvanceController`): scheduling, reset on
//      re-schedule, user pause/resume/togglePause, automatic suspension
//      (blackout/hidden/overview/follow) kept independent of user pause,
//      clear, re-entrant tick scheduling, and permanent dispose on exit.
//   3. Format, gate, schema, compact round-trip, and CRDT replication:
//      `MODEL_KEYS`, `SLIDE_CHECKS` (`[0, 3600]`), `schema/slides.json`,
//      `compactDoc` → `expandDoc` (preserving explicit `0`), and `SyncState`
//      replication of `doc.present.autoAdvance`, `doc.present.loop`, and
//      `slide.autoAdvance` (set, hold `0`, and delete).

import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AUTO_ADVANCE_MAX,
  AUTO_ADVANCE_MIN,
  AutoAdvanceController,
  isDeckAutoAdvanceEnabled,
  resolveAutoAdvanceSeconds,
} from '../slides/src/autoadvance.ts'
import { emptySlide, newDoc, type BentoDoc } from '../slides/src/model.ts'
import { MODEL_KEYS } from '../slides/src/modelkeys.generated.ts'
import { sanitizeSlide, withDropReport } from '../slides/src/untrusted.ts'
import { compactDoc, expandDoc } from '../slides/src/compact.ts'
import { SyncState } from '../slides/src/sync/crdt.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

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

interface FakeTimer {
  id: number
  at: number
  ms: number
  fn: () => void
  cleared: boolean
}

function fakeClock() {
  let now = 0
  let seq = 0
  const pending: FakeTimer[] = []
  return {
    get now() { return now },
    get live() { return pending.filter((t) => !t.cleared) },
    timers: {
      setTimeout(fn: () => void, ms: number) {
        const entry: FakeTimer = { id: ++seq, at: now + ms, ms, fn, cleared: false }
        pending.push(entry)
        return entry.id
      },
      clearTimeout(id: number) {
        const entry = pending.find((t) => t.id === id)
        if (entry) entry.cleared = true
      },
    },
    advance(ms: number) {
      const target = now + ms
      while (true) {
        const due = pending
          .filter((t) => !t.cleared && t.at <= target)
          .sort((a, b) => a.at - b.at || a.id - b.id)[0]
        if (!due) break
        due.cleared = true
        now = due.at
        due.fn()
      }
      now = target
    },
  }
}

console.log('\n1. resolveAutoAdvanceSeconds & isDeckAutoAdvanceEnabled\n')
{
  ok(AUTO_ADVANCE_MIN === 0 && AUTO_ADVANCE_MAX === 3600, 'bounds are [0, 3600] seconds')
  ok(resolveAutoAdvanceSeconds(undefined, {}) === 0, 'undefined slide resolves to 0')
  ok(resolveAutoAdvanceSeconds({}, {}) === 0, 'slide and deck without autoAdvance resolve to 0')
  ok(resolveAutoAdvanceSeconds({}, { present: { autoAdvance: 5 } }) === 5, 'linear slide inherits doc.present.autoAdvance')
  ok(resolveAutoAdvanceSeconds({}, { present: { autoAdvance: 0.25 } }) === 0.25, 'fractional seconds preserved')
  ok(resolveAutoAdvanceSeconds({}, { present: { autoAdvance: 0 } }) === 0, 'deck autoAdvance 0 resolves to 0')
  ok(resolveAutoAdvanceSeconds({}, { present: { autoAdvance: -4 } }) === 0, 'negative deck autoAdvance clamps to 0')
  ok(resolveAutoAdvanceSeconds({}, { present: { autoAdvance: Number.NaN } }) === 0, 'NaN deck autoAdvance resolves to 0')
  ok(resolveAutoAdvanceSeconds({}, { present: { autoAdvance: 9999 } }) === 3600, 'deck autoAdvance > 3600 clamps to 3600')

  ok(
    resolveAutoAdvanceSeconds({ autoAdvance: 12 }, { present: { autoAdvance: 5 } }) === 12,
    'explicit slide.autoAdvance overrides doc.present.autoAdvance',
  )
  ok(
    resolveAutoAdvanceSeconds({ autoAdvance: 0 }, { present: { autoAdvance: 5 } }) === 0,
    'explicit slide.autoAdvance = 0 holds manually even when deck autoAdvance > 0',
  )
  ok(
    resolveAutoAdvanceSeconds({ autoAdvance: -10 }, { present: { autoAdvance: 5 } }) === 0,
    'negative slide.autoAdvance clamps to 0 (manual hold)',
  )
  ok(
    resolveAutoAdvanceSeconds({ autoAdvance: 5000 }, { present: { autoAdvance: 5 } }) === 3600,
    'slide.autoAdvance > 3600 clamps to 3600',
  )
  ok(
    resolveAutoAdvanceSeconds({ autoAdvance: Number.NaN }, { present: { autoAdvance: 5 } }) === 5,
    'non-finite slide.autoAdvance falls back to deck default',
  )
  ok(
    resolveAutoAdvanceSeconds({ autoAdvance: 3 }, {}) === 3,
    'per-slide autoAdvance works even when deck-wide autoAdvance is absent',
  )

  // Interactive state slides (reached by click)
  ok(
    resolveAutoAdvanceSeconds({ stateOf: 's1' }, { present: { autoAdvance: 5 } }) === 0,
    'interactive state slide defaults to 0 instead of inheriting deck autoAdvance',
  )
  ok(
    resolveAutoAdvanceSeconds({ hidden: true }, { present: { autoAdvance: 5 } }) === 0
      && resolveAutoAdvanceSeconds({ hidden: true, autoAdvance: 3 }, { present: { autoAdvance: 5 } }) === 3,
    'a hidden, link-only slide holds too, unless it has a time of its own',
  )
  ok(
    resolveAutoAdvanceSeconds({ stateOf: 's1', autoAdvance: 3 }, { present: { autoAdvance: 5 } }) === 3,
    'interactive state slide honors explicit slide.autoAdvance > 0',
  )
  ok(
    resolveAutoAdvanceSeconds({ stateOf: 's1', autoAdvance: 0 }, { present: { autoAdvance: 5 } }) === 0,
    'interactive state slide with explicit 0 resolves to 0',
  )

  ok(!isDeckAutoAdvanceEnabled({ slides: [emptySlide({ id: 's1' })] }), 'plain deck is not auto-advance enabled')
  ok(
    isDeckAutoAdvanceEnabled({ slides: [emptySlide({ id: 's1' })], present: { autoAdvance: 5 } }),
    'deck with doc.present.autoAdvance > 0 is enabled',
  )
  ok(
    isDeckAutoAdvanceEnabled({ slides: [emptySlide({ id: 's1' }), emptySlide({ id: 's2', autoAdvance: 4 })] }),
    'deck with any slide.autoAdvance > 0 is enabled',
  )
  ok(
    !isDeckAutoAdvanceEnabled({ slides: [emptySlide({ id: 's1', autoAdvance: 0 })], present: { autoAdvance: 0, loop: true } }),
    'deck with only 0 timings (even with loop) is not auto-advance enabled',
  )
}

console.log('\n2. AutoAdvanceController deterministic scheduling & lifecycle\n')
{
  const clk = fakeClock()
  let ticks = 0
  const ctrl = new AutoAdvanceController(() => { ticks++ }, clk.timers)

  ok(!ctrl.isActive && !ctrl.isPaused && !ctrl.isSuspended && ctrl.currentDelayMs === 0, 'starts idle and unpaused')

  // Basic schedule and fire
  ctrl.schedule(5)
  ok(ctrl.isActive && ctrl.currentDelayMs === 5000 && clk.live.length === 1 && clk.live[0].ms === 5000, 'schedule(5) arms a 5000 ms timer')
  clk.advance(4999)
  ok(ticks === 0 && ctrl.isActive, 'does not fire before delay elapses')
  clk.advance(1)
  ok(ticks === 1 && !ctrl.isActive, 'fires onTick once at exact delay and clears active flag')

  // Re-scheduling cancels the prior timer cleanly (manual nav reset)
  ctrl.schedule(4)
  clk.advance(3000)
  ctrl.schedule(4)
  clk.advance(3000)
  ok(ticks === 1 && ctrl.isActive && clk.live.length === 1, 're-scheduling mid-flight cancels old timer and resets countdown')
  clk.advance(1000)
  ok(ticks === 2, 'fires at the reset deadline')

  // Scheduling 0 / negative / NaN cancels active timer and holds
  ctrl.schedule(2)
  ctrl.schedule(0)
  ok(!ctrl.isActive && ctrl.currentDelayMs === 0 && clk.live.length === 0, 'schedule(0) cancels timer and holds')
  clk.advance(5000)
  ok(ticks === 2, 'nothing fires while held at 0')

  // User pause & resume & togglePause
  ctrl.schedule(3)
  clk.advance(1000)
  ok(ctrl.togglePause() === true && ctrl.isPaused && !ctrl.isActive && clk.live.length === 0, 'togglePause() pauses and cancels timer')
  clk.advance(10_000)
  ok(ticks === 2, 'nothing fires while paused')
  // Moving to another slide while paused records its delay without arming
  ctrl.schedule(1.5)
  ok(ctrl.isPaused && !ctrl.isActive && ctrl.currentDelayMs === 1500, 'schedule() while paused updates delay without arming')
  ok(ctrl.togglePause() === false && !ctrl.isPaused && ctrl.isActive && clk.live[0].ms === 1500, 'togglePause() resumes with the current slide delay')
  clk.advance(1500)
  ok(ticks === 3, 'fires after resumed delay elapses')

  // Suspension independent from user pause
  ctrl.schedule(2)
  ctrl.setSuspended(true)
  ok(ctrl.isSuspended && !ctrl.isActive && clk.live.length === 0, 'setSuspended(true) cancels timer')
  clk.advance(5000)
  ok(ticks === 3, 'nothing fires while suspended')
  ctrl.setSuspended(false)
  ok(!ctrl.isSuspended && ctrl.isActive && clk.live[0].ms === 2000, 'setSuspended(false) re-arms timer')

  // User paused + suspended: lifting suspension must NOT resume while user is paused
  ctrl.pause()
  ctrl.setSuspended(true)
  ctrl.setSuspended(false)
  ok(ctrl.isPaused && !ctrl.isSuspended && !ctrl.isActive, 'lifting suspension keeps user pause intact')
  // User resumes while suspended: must stay inactive until unsuspended
  ctrl.setSuspended(true)
  ctrl.resume()
  ok(!ctrl.isPaused && ctrl.isSuspended && !ctrl.isActive, 'resume while suspended waits until suspension lifts')
  ctrl.setSuspended(false)
  ok(ctrl.isActive, 'arms once both pause and suspension are cleared')

  // Scheduling 0 while suspended then unsuspending does not arm
  ctrl.setSuspended(true)
  ctrl.schedule(0)
  ctrl.setSuspended(false)
  ok(!ctrl.isActive && clk.live.length === 0, 'unsuspending on a 0-second manual slide stays idle')

  // Clear forgets delay
  ctrl.schedule(2)
  ctrl.clear()
  ctrl.setSuspended(true)
  ctrl.setSuspended(false)
  ok(!ctrl.isActive && ctrl.currentDelayMs === 0, 'clear() cancels timer and resets delayMs to 0')

  // Re-entrant onTick scheduling
  let chain = 0
  const reentrant = new AutoAdvanceController(() => {
    chain++
    if (chain < 3) reentrant.schedule(0.5)
    else reentrant.clear()
  }, clk.timers)
  reentrant.schedule(0.5)
  clk.advance(2000)
  ok(chain === 3 && !reentrant.isActive, `re-entrant onTick schedules successive steps cleanly (${chain} ticks)`)

  // Dispose permanently stops controller
  const beforeDispose = ticks
  ctrl.schedule(1)
  ctrl.dispose()
  ok(!ctrl.isActive && clk.live.length === 0, 'dispose() cancels active timer')
  ctrl.schedule(1)
  ctrl.resume()
  ctrl.setSuspended(false)
  clk.advance(5000)
  ok(ticks === beforeDispose && !ctrl.isActive, 'disposed controller ignores subsequent schedule/resume/unsuspend calls')
}

console.log('\n3. Model keys, untrusted gate, JSON Schema, compact & CRDT sync\n')
{
  ok((MODEL_KEYS.slide as readonly string[]).includes('autoAdvance'), 'MODEL_KEYS.slide includes autoAdvance')
  ok((MODEL_KEYS.present as readonly string[]).includes('autoAdvance'), 'MODEL_KEYS.present includes autoAdvance')
  ok((MODEL_KEYS.present as readonly string[]).includes('loop'), 'MODEL_KEYS.present includes loop')

  const sHold = sanitizeSlide({ id: 's1', background: '#FFFFFF', transition: 'fade', notes: '', elements: [], autoAdvance: 0 })
  ok(sHold?.autoAdvance === 0, 'sanitizeSlide keeps explicit autoAdvance: 0')
  const sFrac = sanitizeSlide({ id: 's2', background: '#FFFFFF', transition: 'fade', notes: '', elements: [], autoAdvance: 0.25 })
  ok(sFrac?.autoAdvance === 0.25, 'sanitizeSlide keeps fractional autoAdvance: 0.25')
  const sMax = sanitizeSlide({ id: 's3', background: '#FFFFFF', transition: 'fade', notes: '', elements: [], autoAdvance: 3600 })
  ok(sMax?.autoAdvance === 3600, 'sanitizeSlide keeps upper bound autoAdvance: 3600')
  const sStr = sanitizeSlide({ id: 's4', background: '#FFFFFF', transition: 'fade', notes: '', elements: [], autoAdvance: '10' })
  ok(sStr?.autoAdvance === 10, 'sanitizeSlide coerces numeric string "10" to 10')

  for (const bad of [-1, -0.01, 3601, Number.NaN, Number.POSITIVE_INFINITY, 'fast', true, {}, []]) {
    const { result, dropped } = withDropReport(() =>
      sanitizeSlide({ id: 'sb', background: '#FFFFFF', transition: 'fade', notes: '', elements: [], autoAdvance: bad }),
    )
    ok(
      result !== null && !('autoAdvance' in result) && dropped.some((d) => d.path === '/autoAdvance'),
      `sanitizeSlide drops invalid autoAdvance ${JSON.stringify(bad) ?? String(bad)} and reports /autoAdvance`,
    )
  }

  const schema = JSON.parse(readFileSync(join(root, 'schema/slides.json'), 'utf8'))
  const slideAA = schema.$defs?.slide?.properties?.autoAdvance
  const presAA = schema.$defs?.doc?.properties?.present?.properties?.autoAdvance
  const presLoop = schema.$defs?.doc?.properties?.present?.properties?.loop
  ok(
    slideAA?.type === 'number' && slideAA?.minimum === 0 && slideAA?.maximum === 3600,
    'schema/slides.json declares slide.autoAdvance as number [0, 3600]',
  )
  ok(
    presAA?.type === 'number' && presAA?.minimum === 0 && presAA?.maximum === 3600,
    'schema/slides.json declares doc.present.autoAdvance as number [0, 3600]',
  )
  ok(
    presLoop?.type === 'boolean',
    'schema/slides.json declares doc.present.loop as boolean',
  )

  // Compact round-trip preserves explicit 0, overrides, and present settings
  const doc = newDoc()
  doc.present = { autoAdvance: 5, loop: true }
  doc.slides[0].autoAdvance = 0
  doc.slides.push(emptySlide({ id: 's2', autoAdvance: 12 }))
  doc.slides.push(emptySlide({ id: 's3' }))
  const compact = compactDoc(doc)
  const expanded = expandDoc(compact) as BentoDoc
  ok(
    expanded.present?.autoAdvance === 5 && expanded.present?.loop === true,
    'compactDoc → expandDoc preserves doc.present.autoAdvance and doc.present.loop',
  )
  ok(
    expanded.slides[0].autoAdvance === 0 &&
    expanded.slides[1].autoAdvance === 12 &&
    !('autoAdvance' in expanded.slides[2]),
    'compactDoc → expandDoc preserves slide.autoAdvance 0 and 12 without adding keys to plain slides',
  )

  // Plain doc stays clean (additive)
  const plain = newDoc()
  const plainExpanded = expandDoc(compactDoc(plain)) as BentoDoc
  ok(!('present' in plainExpanded) && !('autoAdvance' in plainExpanded.slides[0]), 'default deck carries no present or autoAdvance keys')

  // CRDT replication across two peers (set, explicit 0, and delete back to inherit)
  const a = new SyncState('peer-a')
  const b = new SyncState('peer-b')
  const docA = structuredClone(plain)
  docA.slides.push(emptySlide({ id: 's2' }))
  const docB = structuredClone(docA)
  a.adopt(docA)
  b.adopt(docB)

  const before1 = structuredClone(docA)
  docA.present = { autoAdvance: 5, loop: true }
  docA.slides[0].autoAdvance = 0
  docA.slides[1].autoAdvance = 12
  const ops1 = a.diff(before1, docA)
  b.apply(docB, ops1)
  ok(
    docB.present?.autoAdvance === 5 &&
    docB.present?.loop === true &&
    docB.slides[0].autoAdvance === 0 &&
    docB.slides[1].autoAdvance === 12,
    'CRDT replicates doc.present.{autoAdvance,loop} and slide.autoAdvance (including 0)',
  )

  const before2 = structuredClone(docA)
  delete docA.slides[0].autoAdvance
  delete docA.present
  const ops2 = a.diff(before2, docA)
  b.apply(docB, ops2)
  ok(
    !('autoAdvance' in docB.slides[0]) && docB.present === undefined,
    'CRDT replicates clearing slide.autoAdvance and doc.present back to defaults',
  )
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
