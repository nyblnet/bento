#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Keys typed in a dialog stay in the dialog: the list of what owns the keyboard.
//
//   node scripts/test-slides-dialog-keys.ts
//
// WHAT THIS PROVES. slides/src/editor/keyowner.ts MODAL is the one selector
// for "something over the canvas owns the keyboard". The kernel's shared modal
// (createDialog: Export slides as images, Compress pictures) mounts a root
// class that was missing from it, so Delete, the arrows and the tool letters
// pressed in those dialogs edited the slide behind them. This holds:
//   1. MODAL covers the root class kernel/src/ui/dialog.ts actually mounts
//      (read from the source, so a rename there goes red here);
//   2. every `*-overlay` the slides editor mounts is in MODAL, or named below
//      with the reason it keeps its keys another way;
//   3. every keyboard guard asks modalOpen(): no copy of the selector is left
//      in editor.ts, the hand-coded Delete / arrows / ⌘C / Esc branch waits
//      for it, and Space-to-pan (canvas.ts canGrabSpace) does too;
//   4. modalOpen() asks the root it is given with exactly MODAL.
// The browser rig (test-slides-dialog-keys-browser.mjs) proves the behaviour.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f: string) => readFileSync(join(root, f), 'utf8')
// one module owns the selector (loaded by path, so a tree without it fails a row, not the import)
const ownerPath = join(root, 'slides/src/editor/keyowner.ts')
ok(existsSync(ownerPath), 'slides/src/editor/keyowner.ts owns the selector')
const owner: { MODAL: string; modalOpen: (root?: ParentNode) => boolean } = existsSync(ownerPath)
  ? await import(ownerPath)
  : { MODAL: /const MODAL = '([^']+)'/.exec(read('slides/src/editor/editor.ts'))?.[1] ?? '', modalOpen: () => false }
const { MODAL, modalOpen } = owner
const parts = MODAL.split(',').map((s) => s.trim())

// 1. the kernel dialog's root class
const dialogSrc = read('kernel/src/ui/dialog.ts')
const kernelRoot = /root\.className\s*=\s*'([^']+)'/.exec(dialogSrc)?.[1]
ok(!!kernelRoot, `kernel/src/ui/dialog.ts names its overlay's class (${kernelRoot})`)
ok(!!kernelRoot && parts.includes(`.${kernelRoot}`), `MODAL covers the kernel dialog's .${kernelRoot}`)

// 2. every overlay the editor mounts
const KEEPS_OWN: Record<string, string> = {
  'ed-cmdk-overlay': 'the ⌘K palette: its field stops its keys, and it must still list the commands',
  'ed-keys-overlay': 'the shortcuts sheet is also an .ed-about-overlay',
  'bento-present-overlay': 'present mode: the editor keydown returns while presenting',
}
const files: string[] = []
const walk = (dir: string) => {
  for (const n of readdirSync(join(root, dir))) {
    const p = `${dir}/${n}`
    if (statSync(join(root, p)).isDirectory()) { if (n !== 'i18n') walk(p) }
    else if (p.endsWith('.ts')) files.push(p)
  }
}
walk('slides/src')
const overlays = new Map<string, string>()
for (const f of files) {
  for (const m of read(f).matchAll(/['"` ]((?:ed|bkd|bento)-[a-z-]*overlay)\b/g)) if (!overlays.has(m[1])) overlays.set(m[1], f)
}
ok(overlays.size >= 4, `found the editor's overlays (${[...overlays.keys()].join(', ')})`)
for (const [cls, f] of overlays) {
  ok(parts.includes(`.${cls}`) || cls in KEEPS_OWN, `.${cls} (${f}) owns the keyboard via MODAL${cls in KEEPS_OWN ? ` — or keeps its keys: ${KEEPS_OWN[cls]}` : ''}`)
}
for (const s of ['.ed-about-overlay', '.ed-gate-overlay', '.ed-ctxmenu', '.ed-dropdown.open', 'dialog[open]']) {
  ok(parts.includes(s), `MODAL still covers ${s}`)
}

// 3. every guard asks modalOpen()
const editor = read('slides/src/editor/editor.ts')
ok(!/const MODAL\b/.test(editor) && !/querySelector\(MODAL\)/.test(editor), 'editor.ts keeps no copy of the selector')
ok(parts.includes('.ed-diagrampick'), 'MODAL covers the diagram picker')
const sorter = read('slides/src/editor/sorter.ts')
ok(!/const MODAL\b/.test(sorter) && /if \(modalOpen\(\)/.test(sorter), 'the slide sorter asks modalOpen() too, and keeps no copy')
const wire = editor.slice(editor.indexOf('private wireKeyboard'))
const guard = wire.indexOf('if (modalOpen())')
const del = wire.indexOf("ev.key === 'Delete'")
const copy = wire.indexOf("ev.key.toLowerCase() === 'c'")
const arrows = wire.indexOf("ev.key.startsWith('Arrow')")
ok(guard > 0 && guard < del && guard < copy && guard < arrows, 'the hand-coded Delete / ⌘C / arrow branch waits while a dialog or menu is up')
const canGrab = read('slides/src/editor/canvas.ts')
const grabBody = canGrab.slice(canGrab.indexOf('private canGrabSpace'), canGrab.indexOf('private canGrabSpace') + 600)
ok(/modalOpen\(\)/.test(grabBody), 'Space does not arm the pan while a dialog or menu is up (canGrabSpace)')
ok(/canvasFree = \(\) =>[^\n]*modalOpen\(\)/.test(editor), 'the commands wait for it (canvasFree)')
const typeInto = editor.slice(editor.indexOf('private typeIntoText'), editor.indexOf('private typeIntoText') + 900)
ok(/modalOpen\(\)/.test(typeInto), 'typing at a selected text box waits for it')
const pasteAt = editor.indexOf("document.addEventListener('paste'")
const pasteBody = editor.slice(pasteAt, editor.indexOf('\n    })', pasteAt))
const pasteGuard = pasteBody.indexOf('if (modalOpen())')
ok(pasteAt > 0 && pasteGuard > 0 && pasteGuard < pasteBody.indexOf('this.canvas.ghost') && pasteGuard < pasteBody.indexOf('pasteFromText'),
  '⌘V (the paste event) pastes nothing behind a dialog or menu — not even the ghost move')

// 4. modalOpen asks with exactly MODAL
let asked = ''
const fake = { querySelector: (s: string) => { asked = s; return s.includes('.bkd-overlay') ? {} : null } } as unknown as ParentNode
ok(modalOpen(fake) === true && asked === MODAL, 'modalOpen() queries the given root with MODAL')
const none = { querySelector: () => null } as unknown as ParentNode
ok(modalOpen(none) === false, 'nothing up → the canvas owns the keyboard')

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
