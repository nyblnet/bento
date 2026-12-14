// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Dual-window presenter mode rig (GitHub discussion #959):
//   node scripts/test-slides-audience-window.ts
//
// WHAT THIS PROVES (DOM-free, fast tier):
//   1. Curtain toggle state (none ↔ black ↔ white) switches cleanly without
//      flashing the slide when jumping black ⇄ white.
//   2. Speaker View and Audience Stage key classifiers handle navigation,
//      black/white curtain, laser (repeat-guarded), reduced motion, grid,
//      modifiers, layered Esc (grid → exit in main window; fullscreen → stay
//      alive in audience popup), and suppress S inside the audience popup.
//   3. DualWindowSession handles popup-blocked rejection (no half-mounted
//      state), external popup close, and idempotent exit.
//   4. Privacy & architecture pins: no Window Management permission
//      (getScreenDetails), no speaker notes in audience popup DOM, Reveal
//      keyboard disabled in audience popup, toasts routed to Speaker View,
//      sealed-title rule honored by audienceWindowTitle, cross-realm anim
//      checks, and both Slideshow menu + ⌘K expose the entry point while
//      preserving existing workflows.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DualWindowSession,
  audienceWindowFeatures,
  classifySpeakerKey,
  classifyStageKey,
  shouldExitOnFullscreenLeave,
  shouldShowAudienceFsHint,
  toggleCurtain,
} from '../slides/src/audiencewindow.ts'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (p: string) => readFileSync(join(root, p), 'utf8')

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

console.log('\n1. curtain state (black / white)\n')
{
  ok(toggleCurtain('none', 'black') === 'black', 'none + B → black')
  ok(toggleCurtain('black', 'black') === 'none', 'black + B → none')
  ok(toggleCurtain('none', 'white') === 'white', 'none + W → white')
  ok(toggleCurtain('white', 'white') === 'none', 'white + W → none')
  ok(toggleCurtain('black', 'white') === 'white', 'black + W → white directly')
  ok(toggleCurtain('white', 'black') === 'black', 'white + B → black directly')
}

console.log('\n2. speaker view key classification\n')
{
  const main = { gridOpen: false, isMainWindow: true }
  const mainGrid = { gridOpen: true, isMainWindow: true }
  const popup = { gridOpen: false, isMainWindow: false }
  ok(classifySpeakerKey({ key: 'ArrowRight' }, main) === 'next', 'ArrowRight → next')
  ok(classifySpeakerKey({ key: 'PageDown' }, main) === 'next', 'PageDown → next')
  ok(classifySpeakerKey({ key: ' ' }, main) === 'next', 'Space → next')
  ok(classifySpeakerKey({ key: 'n' }, main) === 'next', 'n → next')
  ok(classifySpeakerKey({ key: 'ArrowLeft' }, main) === 'prev', 'ArrowLeft → prev')
  ok(classifySpeakerKey({ key: 'PageUp' }, main) === 'prev', 'PageUp → prev')
  ok(classifySpeakerKey({ key: 'p' }, main) === 'prev', 'p → prev')
  ok(classifySpeakerKey({ key: 'Home' }, main) === 'first', 'Home → first')
  ok(classifySpeakerKey({ key: 'End' }, main) === 'last', 'End → last')
  ok(classifySpeakerKey({ key: 'b' }, main) === 'black', 'b → black')
  ok(classifySpeakerKey({ key: 'W' }, main) === 'white', 'W → white')
  ok(classifySpeakerKey({ key: 'm' }, main) === 'reduce', 'm → reduce')
  ok(classifySpeakerKey({ key: 'g' }, main) === 'grid', 'g → grid')
  ok(classifySpeakerKey({ key: 'l' }, main) === 'laser', 'l → laser')
  ok(classifySpeakerKey({ key: 'l', repeat: true }, main) === null, 'l repeat is ignored')
  ok(classifySpeakerKey({ key: 'Escape' }, mainGrid) === 'grid', 'Esc with grid open closes grid first')
  ok(classifySpeakerKey({ key: 'Escape' }, main) === 'exit', 'Esc in main-window speaker view exits show')
  ok(classifySpeakerKey({ key: 'Escape' }, popup) === null, 'Esc in legacy popup without grid stays inert')
  ok(classifySpeakerKey({ key: 'b', metaKey: true }, main) === null, '⌘B stays with browser')
  ok(classifySpeakerKey({ key: 'p', ctrlKey: true }, main) === null, 'Ctrl+P stays with browser')
  ok(classifySpeakerKey({ key: 'ArrowRight', altKey: true }, main) === null, 'Alt+→ stays with browser')
}

console.log('\n3. stage (audience) key classification\n')
{
  const single = { overviewOpen: false, isAudiencePopup: false, isFullscreen: false }
  const audWin = { overviewOpen: false, isAudiencePopup: true, isFullscreen: false }
  const audFs = { overviewOpen: false, isAudiencePopup: true, isFullscreen: true }
  const overview = { overviewOpen: true, isAudiencePopup: true, isFullscreen: false }
  ok(classifyStageKey({ key: 's' }, single) === 'speaker', 'single window: S opens speaker popup')
  ok(classifyStageKey({ key: 's' }, audWin) === null, 'audience popup: S never opens speaker view on audience screen')
  ok(classifyStageKey({ key: 'S' }, audFs) === null, 'audience popup fullscreen: S never leaks speaker view')
  ok(classifyStageKey({ key: 'Escape' }, single) === 'exit', 'single window: Esc exits')
  ok(classifyStageKey({ key: 'Escape' }, audWin) === 'exit', 'audience popup (windowed): Esc exits')
  ok(classifyStageKey({ key: 'Escape' }, audFs) === null, 'audience popup (fullscreen): Esc lets browser leave fullscreen without killing show')
  ok(classifyStageKey({ key: 'Escape' }, overview) === null, 'overview open: Esc lets Reveal close overview first')
  ok(classifyStageKey({ key: 'f' }, audWin) === 'fullscreen', 'audience popup: F toggles fullscreen')
  ok(classifyStageKey({ key: 'w' }, audWin) === 'white', 'audience popup: W toggles white screen')
  ok(classifyStageKey({ key: 'b' }, audWin) === 'black', 'audience popup: B toggles black screen')
  ok(classifyStageKey({ key: 'ArrowRight' }, audWin) === 'next', 'audience popup: → advances slide')
  ok(classifyStageKey({ key: 'ArrowLeft' }, audWin) === 'prev', 'audience popup: ← rewinds slide')
  ok(classifyStageKey({ key: '', keyCode: 32 }, audWin) === 'next', 'legacy keyCode 32 (Space) → next')
  ok(classifyStageKey({ key: 'Home' }, audWin) === 'first', 'audience popup: Home → first')
  ok(classifyStageKey({ key: 'End' }, audWin) === 'last', 'audience popup: End → last')
  ok(classifyStageKey({ key: 'r', metaKey: true }, audWin) === null, '⌘R stays with browser')
}

console.log('\n4. window features & fullscreen policy\n')
{
  ok(audienceWindowFeatures(1440, 900) === 'width=1123,height=702', `1440×900 → ${audienceWindowFeatures(1440, 900)}`)
  ok(audienceWindowFeatures(640, 480) === 'width=800,height=520', `small screen clamps to floor (${audienceWindowFeatures(640, 480)})`)
  ok(audienceWindowFeatures(3840, 2160) === 'width=1280,height=800', `4K screen clamps to cap (${audienceWindowFeatures(3840, 2160)})`)
  ok(shouldExitOnFullscreenLeave({ wentFullscreen: true, exited: false, openingSpeaker: false, isAudiencePopup: false }), 'single window: leaving fullscreen ends show')
  ok(!shouldExitOnFullscreenLeave({ wentFullscreen: true, exited: false, openingSpeaker: false, isAudiencePopup: true }), 'audience popup: leaving fullscreen keeps show alive')
  ok(!shouldExitOnFullscreenLeave({ wentFullscreen: true, exited: false, openingSpeaker: true, isAudiencePopup: false }), 'opening legacy speaker guards fullscreen bounce')
  ok(shouldShowAudienceFsHint({ isAudiencePopup: true, isFullscreen: false }), 'audience popup windowed shows fullscreen hint')
  ok(!shouldShowAudienceFsHint({ isAudiencePopup: true, isFullscreen: true }), 'audience popup fullscreen hides fullscreen hint')
  ok(!shouldShowAudienceFsHint({ isAudiencePopup: false, isFullscreen: false }), 'single-window mode never shows audience fullscreen hint')
}

console.log('\n5. dual-window lifecycle state machine\n')
{
  const s = new DualWindowSession()
  const blocked = s.start(() => false, 2)
  ok(!blocked.ok && blocked.reason === 'popup-blocked' && !s.active && !s.audienceOpen, 'blocked popup fails cleanly with no active session')
  const started = s.start(() => true, 2)
  ok(started.ok && s.active && s.audienceOpen && s.slideIndex === 2, 'start opens active dual-window session on requested slide')
  const dup = s.start(() => true, 0)
  ok(!dup.ok && dup.reason === 'already-active', 'second start while active is refused')
  s.setSlide(4)
  ok(s.toggleCurtain('black') === 'black' && s.curtain === 'black', 'curtain toggles to black')
  const ext = s.onAudienceClosed()
  ok(ext.shouldExit && ext.lastIndex === 4 && !s.active && s.curtain === 'none', 'closing audience popup triggers exit on last slide')
  ok(!s.onAudienceClosed().shouldExit, 'repeated audience-close is idempotent')

  const s2 = new DualWindowSession()
  s2.start(() => true, 1)
  s2.setSlide(3)
  const ex1 = s2.exit()
  ok(ex1.wasActive && ex1.shouldCloseAudience && ex1.lastIndex === 3, 'exit from speaker view closes audience popup and reports slide 3')
  const ex2 = s2.exit()
  ok(!ex2.wasActive && !ex2.shouldCloseAudience, 'repeated exit is idempotent')
}

console.log('\n6. privacy, wiring & cross-window source pins\n')
{
  const screens = read('slides/src/screens.ts')
  const present = read('slides/src/present.ts')
  const editor = read('slides/src/editor/editor.ts')
  const wintitle = read('slides/src/wintitle.ts')
  const anim = read('kernel/src/anim.ts')
  const charts = read('kernel/src/charts.ts')
  const aw = read('slides/src/audiencewindow.ts')

  ok(!/getScreenDetails/.test(screens + present + aw + editor), 'no getScreenDetails / window-management permission anywhere')
  ok(/openAudienceWindow/.test(screens) && /'bento-audience'/.test(screens), 'screens.ts opens the named bento-audience popup')
  ok(/#bento-fonts/.test(screens), 'screens.ts syncs embedded @font-face styles into popup windows')
  ok(/if \(slide\.notes && !isAudiencePopup\)/.test(present), 'present.ts omits <aside class="notes"> inside the audience popup')
  ok(/keyboard:\s*!isAudiencePopup/.test(present), 'present.ts disables Reveal global keyboard when driving an audience popup')
  ok(/isAudiencePopup && speakerHost \? speakerHost : overlay/.test(present), 'present.ts routes presenter toasts to Speaker View, never the audience popup')
  ok(/export function audienceWindowTitle/.test(wintitle) && /titleSealed\(\)/.test(wintitle), 'wintitle.ts guards audienceWindowTitle with titleSealed()')
  ok(/Present in audience window/.test(editor) && /present-audience-window/.test(editor), 'editor.ts exposes Present in audience window in menu and ⌘K')
  ok(/Present in this tab/.test(editor) && /Open speaker view/.test(editor), 'editor.ts preserves existing single-screen and legacy speaker workflows')
  ok(/function isStyleElement/.test(anim) && /nodeType\s*===\s*1/.test(anim) && !/\btarget instanceof NodeList\b/.test(anim), 'kernel/src/anim.ts uses cross-realm element and list checks')
  ok(/host\.ownerDocument/.test(charts), 'kernel/src/charts.ts binds tooltips and pan listeners to host.ownerDocument')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
