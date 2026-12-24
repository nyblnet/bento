// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The keys and the button for mind maps (mindmap.ts does the work).
//
// ON A TOPIC (a shape marked as one), and only there:
//   Tab          add a child topic, selected and ready to type into
//   Enter        add a sibling after it (on the root: a child)
//   Shift+Tab    select its parent
//   Shift+Enter  edit its label (as do F2 and a double click)
// While a topic's label is being typed, Tab and Enter commit it and then do
// the same; Shift+Enter is a new line and Escape just commits.
//
// TAB STILL WALKS. On any other shape Tab walks the shapes in reading order,
// as before. A walk that arrives on a topic carries on through it: the topic
// it selected takes Tab as "next" until something else selects it (a click,
// a new topic), so a keyboard walk is never caught in a map. Shift+Tab on a
// root, which has no parent, walks back.
//
// The button: a "+" just past a selected topic, on the side its map grows
// toward, adds a child as Tab does. The More menu has "New mind map" and
// "Add child topic", which also turns any one shape into a map's root.

import './mindmap.css'
import { t } from './i18n.ts'
import type { Store } from './store.ts'
import type { Canvas } from './canvas.ts'
import { isEdge, itemOf, shapeBounds, uid, type Item } from './model.ts'
import { addChild, addSibling, fitTopic, isTopic, mapOf, newRoot, parentOf, type Added } from './mindmap.ts'

export interface MindUi {
  /** A new map: a root topic in view, its label ready to type. Its id. */
  newMap(): string | null
  /** Add a child to (or a sibling after) a shape; the new topic's id. */
  addChild(id: string): string | null
  addSibling(id: string): string | null
  /** Whether the "Add child topic" command applies to the selection. */
  canAddChild(): boolean
  /** The canvas committed a label: fit the topic, inside that change. */
  onLabel(id: string): void
  /** Put the button where the selected topic is now. */
  sync(): void
}

export function wireMindMap(o: { store: Store; canvas: Canvas; toast: (msg: string) => void }): MindUi {
  const { store, canvas, toast } = o
  const root = canvas.root
  /** the topic the last Tab walk selected: Tab there walks on */
  let walked: string | null = null
  /** a Tab this module let through to the canvas's walk, not yet landed */
  let walking = false

  const one = (): Item | null => {
    if (store.selection.size !== 1) return null
    return itemOf(store.page, [...store.selection][0]) ?? null
  }
  const editor = (): HTMLTextAreaElement | null => root.querySelector('textarea.d-edit')

  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'd-mm-add'
  btn.tabIndex = -1
  btn.hidden = true
  btn.textContent = '+'
  root.append(btn)
  // the canvas must not take this press for the start of a drag or a marquee
  btn.addEventListener('pointerdown', (e) => { e.stopPropagation() })
  btn.addEventListener('dblclick', (e) => { e.stopPropagation() })
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    const it = one()
    if (it) child(it.id)
  })

  function grow(how: 'child' | 'sibling', id: string): string | null {
    if (store.readOnly) return null
    canvas.cancelDrag()
    const ids = { topic: uid('s'), edge: uid('e') }
    let got: Added | null = null
    store.change(() => { got = how === 'child' ? addChild(store.page, id, ids) : addSibling(store.page, id, ids) })
    const g = got as Added | null
    if (!g) return null
    walked = null
    store.select([g.id])
    canvas.reveal(g.id)
    canvas.editText(g.id)
    sync()
    return g.id
  }
  const child = (id: string): string | null => grow('child', id)
  const sibling = (id: string): string | null => grow('sibling', id)

  function newMap(): string | null {
    if (store.readOnly) return null
    canvas.cancelDrag()
    const v = canvas.viewBox()
    const r = newRoot(store.page, uid('s'), v.x + v.w / 2, v.y + v.h / 2)
    r.text = t('Central topic')
    store.change(() => { store.page.shapes.push(r) })
    walked = null
    store.select([r.id])
    canvas.reveal(r.id)
    canvas.editText(r.id)
    toast(t('Tab adds a child topic, Enter a sibling, Shift+Tab goes to the parent.'))
    return r.id
  }

  function canAddChild(): boolean {
    const it = one()
    return !store.readOnly && !!it && !isEdge(it) && it.kind !== 'frame' && it.locked !== true
  }

  /** Where the button goes: past the side the map grows toward, in canvas px. */
  function sync(): void {
    const it = one()
    const show = !!it && isTopic(it) && it.locked !== true && !store.readOnly && canvas.tool.t === 'select' && !editor()
    if (!show) { btn.hidden = true; return }
    // the box it is drawn in, so a turned topic's button stays outside it
    const s = shapeBounds(it)
    const dir = mapOf(store.page, it.id)?.dir ?? 'LR'
    const out = 38
    const c = canvas.toScreen({ x: s.x + s.w / 2, y: s.y + s.h / 2 })
    const z = canvas.cam.z
    const p = dir === 'LR' ? { x: c.x + (s.w * z) / 2 + out, y: c.y } : dir === 'RL' ? { x: c.x - (s.w * z) / 2 - out, y: c.y }
      : dir === 'TB' ? { x: c.x, y: c.y + (s.h * z) / 2 + out } : { x: c.x, y: c.y - (s.h * z) / 2 - out }
    btn.style.left = `${Math.round(p.x)}px`
    btn.style.top = `${Math.round(p.y)}px`
    const label = t('Add a child topic (Tab)')
    btn.setAttribute('aria-label', label)
    btn.title = label
    btn.hidden = false
  }
  const later = (): void => { requestAnimationFrame(sync) }

  store.on('view', sync)
  store.on('doc', sync)
  // hidden while the canvas is being pressed on (a drag moves the topic
  // without telling anyone until it ends), back after
  root.addEventListener('pointerdown', (e) => { if (e.target !== btn) { btn.hidden = true; walked = null } }, true)
  root.addEventListener('pointerup', later, true)
  root.addEventListener('focusin', later)
  root.addEventListener('focusout', later)

  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' && e.key !== 'Enter') return
    if (e.metaKey || e.ctrlKey || e.altKey || store.readOnly || canvas.tool.t !== 'select') return
    // an input method's Enter picks a word; it is not ours
    if (e.isComposing || e.keyCode === 229) return
    const tg = e.target as HTMLElement | null
    const typing = !!tg && tg === editor()
    if (!typing && tg !== root) return
    const it = one()
    // the canvas walks after this; what it lands on is noted after that (below)
    const walkOn = (): void => { walking = true }
    if (!it || !isTopic(it) || it.locked === true) {
      if (e.key === 'Tab' && !typing) walkOn()
      return
    }
    if (e.key === 'Enter' && e.shiftKey) return // a new line, or (not typing) edit the label
    if (!typing && e.key === 'Tab' && walked === it.id) { walkOn(); return }
    const up = e.key === 'Tab' && e.shiftKey ? parentOf(store.page, it.id) : undefined
    if (e.key === 'Tab' && e.shiftKey && !up && !typing) { walkOn(); return }
    e.preventDefault()
    e.stopPropagation()
    if (typing) {
      // commit what was typed (one step), then act
      tg!.blur()
      root.focus({ preventScroll: true })
    }
    if (e.key === 'Tab' && e.shiftKey) {
      if (up) { walked = null; store.select([up]); canvas.reveal(up) }
      return
    }
    if (e.key === 'Tab') child(it.id)
    else sibling(it.id)
  }, true)
  // after the canvas's own handler (same element, added later): where a walk landed
  root.addEventListener('keydown', () => {
    if (!walking) return
    walking = false
    const n = one()
    walked = n ? n.id : null
  })

  return {
    newMap,
    addChild: child,
    addSibling: sibling,
    canAddChild,
    onLabel: (id) => { fitTopic(store.page, id, canvas.measure) },
    sync,
  }
}
