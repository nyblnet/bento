// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The chrome for two commands that place shapes for you: importing a Mermaid
// flowchart (io/mermaid.ts) and "Auto-layout" (tidy.ts, layout.ts). Both are
// one undo step, and both work offline, inside the file.
//
// Wired from main.ts: the More menu, a paste that looks like Mermaid, Shift+L
// on the canvas, and `window.bento.importMermaid` / `bento.autoLayout`.
// `autoLayoutCommand` describes Auto-layout the way a command registry wants
// it (id, words, keys, run), so one can list it without knowing this file.

import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import type { Store } from './store.ts'
import { GRID, type Canvas } from './canvas.ts'
import { MermaidError, readMermaid, type MermaidImport, type MermaidLost } from './io/mermaid.ts'
import { applyTidy, freeSpot, planTidy } from './tidy.ts'
import { isShape, shapeBounds } from './model.ts'
import type { Dir } from './layout.ts'

export interface AutoLayout {
  /** Add a Mermaid flowchart to the open page, on empty paper in view, as one undo
   *  step. What came in, or null when the text was refused (said in a toast). */
  importMermaid(text: string): { nodes: number; links: number; frames: number; lost: MermaidLost[] } | null
  /** The "Import Mermaid…" dialog. */
  mermaidDialog(): void
  /** Lay out the selection, or what is not in order on the page: how many
   *  shapes moved. */
  autoLayout(dir?: Dir | 'auto'): number
}

/** Auto-layout as a command: what a registry (a palette, a shortcut sheet, a
 *  context menu) needs to offer it. The key is handled here, on the canvas,
 *  until one takes it over. */
export interface AutoLayoutCommand {
  id: 'auto-layout'
  group: 'arrange'
  /** English, for searching in English whatever the language */
  en: string
  title: () => string
  keys: string[]
  when: () => boolean
  run: () => void
}

export function autoLayoutCommand(o: { store: Store; layout: AutoLayout }): AutoLayoutCommand {
  return {
    id: 'auto-layout',
    group: 'arrange',
    en: 'Auto-layout',
    title: () => t('Auto-layout'),
    keys: ['Shift+L'],
    when: () => !o.store.readOnly,
    run: () => { o.layout.autoLayout('auto') },
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export function wireAutoLayout(o: { store: Store; canvas: Canvas; toast: (msg: string) => void }): AutoLayout {
  const { store, canvas, toast } = o

  function refused(e: unknown): string {
    switch (e instanceof MermaidError ? e.code : 'empty') {
      case 'not-flowchart': return t('That is not a Mermaid flowchart. Only flowcharts (flowchart or graph) can be imported.')
      case 'too-big': return t('That flowchart is too large to import. Nothing was changed.')
      default: return t('There is nothing to draw in that text.')
    }
  }

  /** Read and place; throws MermaidError, changes nothing when it does. */
  function place(text: string): MermaidImport {
    const got = readMermaid(text, { measure: canvas.measure })
    const v = canvas.viewBox()
    // the middle of the view, or the nearest place there that is empty
    const page0 = store.page
    const taken = page0.shapes.filter(isShape).map(shapeBounds)
    const at = freeSpot(taken, got.w, got.h, v.x + v.w / 2, v.y + v.h / 2, GRID)
    const dx = at.x, dy = at.y
    for (const it of got.items) {
      if (it.kind === 'edge') {
        for (const k of ['from', 'to'] as const) {
          const e = (it as { from: { x?: number; y?: number }; to: { x?: number; y?: number } })[k]
          e.x = (e.x ?? 0) + dx
          e.y = (e.y ?? 0) + dy
        }
      } else {
        const s = it as { x: number; y: number }
        s.x += dx
        s.y += dy
      }
    }
    const page = store.page
    store.change(() => { page.shapes.push(...got.items) })
    const ids = got.items.map((i) => i.id)
    store.select(ids)
    // and in sight: panned to if it is off to one side, zoomed out to if it is larger
    if (got.w > v.w || got.h > v.h) requestAnimationFrame(() => canvas.fit(canvas.contentBounds(new Set(ids))))
    else if (at.x < v.x || at.y < v.y || at.x + got.w > v.x + v.w || at.y + got.h > v.y + v.h) {
      canvas.setCamera({ x: at.x + got.w / 2 - v.w / 2, y: at.y + got.h / 2 - v.h / 2, z: canvas.cam.z })
    }
    return got
  }

  function said(got: MermaidImport): string {
    return t('Imported {nodes} shapes and {links} connectors', { nodes: String(got.nodes + got.frames), links: String(got.links) })
  }

  function lostDialog(got: MermaidImport): void {
    const body = el('div', 'd-form')
    const list = el('ul', 'd-lost')
    // text nodes: a line or a shape name is whatever the text said
    for (const l of got.lost) list.append(el('li', '', `${lostText(l)}${l.names.length ? `: ${l.names.join(', ')}` : ''}`))
    body.append(el('p', 'd-hint', said(got)), el('p', 'd-caption', t('What could not be brought in as it was')), list)
    const done = el('button', 'd-btn d-primary', t('Done'))
    done.type = 'button'
    const dlg = createDialog({ title: t('Import Mermaid'), content: body, actions: [done], onClose: () => canvas.root.focus() })
    done.addEventListener('click', () => dlg.close())
    dlg.open()
  }

  function importMermaid(text: string): ReturnType<AutoLayout['importMermaid']> {
    if (store.readOnly) return null
    canvas.cancelDrag()
    let got: MermaidImport
    try { got = place(text) } catch (e) {
      if (!(e instanceof MermaidError)) throw e
      toast(refused(e))
      return null
    }
    if (got.lost.length) lostDialog(got)
    else toast(said(got))
    return { nodes: got.nodes, links: got.links, frames: got.frames, lost: got.lost }
  }

  function mermaidDialog(): void {
    const body = el('div', 'd-form')
    const ta = el('textarea')
    ta.spellcheck = false
    ta.setAttribute('aria-label', t('Mermaid text'))
    const err = el('p', 'd-err')
    err.setAttribute('role', 'alert')
    body.append(el('p', 'd-hint', t('Paste a Mermaid flowchart. It is laid out and added to this page, as one step you can undo.')), ta, err)
    const go = el('button', 'd-btn d-primary', t('Import'))
    go.type = 'button'
    // closed any way (Escape, the close button, Import): back to the canvas
    const dlg = createDialog({ title: t('Import Mermaid'), content: body, actions: [go], onClose: () => canvas.root.focus() })
    go.addEventListener('click', () => {
      let got: MermaidImport
      try { got = place(ta.value) } catch (e) {
        if (!(e instanceof MermaidError)) throw e
        err.textContent = refused(e)
        return
      }
      dlg.close()
      if (got.lost.length) lostDialog(got)
      else toast(said(got))
    })
    dlg.open()
    ta.focus()
  }

  function autoLayout(dir: Dir | 'auto' = 'auto'): number {
    if (store.readOnly) return 0
    // a drag in progress is put back first: it holds where its shapes were,
    // and would carry them off again, or put them back over the layout on Escape
    canvas.cancelDrag()
    const page = store.page
    const pageWide = !store.selection.size
    const plan = planTidy(page, store.selection, dir)
    if (!plan.groups) { toast(t('Nothing to lay out: Auto-layout arranges shapes joined by connectors.')); return 0 }
    // only groups that change are in the plan
    const n = plan.moves.length
    if (!n && plan.held) { toast(t('Not laid out: its frame would have to grow over shapes that are not in it. Make the frame larger, then try again.')); return 0 }
    if (!n) {
      toast(pageWide ? t('Already in order: nothing moved. Select a diagram to lay it out anyway.') : t('Already in order: nothing moved.'))
      return 0
    }
    store.change(() => { applyTidy(page, plan) })
    toast(t('Laid out {n} shapes', { n: String(n) }))
    // and in sight: what moved, panned to, and zoomed out to if it is larger
    // than the view (never in)
    const moved = new Set([...plan.moves.map((m) => m.id), ...plan.grow.map((g) => g.id)])
    const b = canvas.contentBounds(moved)
    const v = canvas.viewBox()
    if (b && (b.x < v.x || b.y < v.y || b.x + b.w > v.x + v.w || b.y + b.h > v.y + v.h)) canvas.fit(b, canvas.cam.z)
    return n
  }

  // Shift+L on the canvas: before the canvas's own keys, where Shift+L would
  // otherwise also pick the connector tool (as plain L does). The L of layout;
  // a slip from L costs one undo, and the toast says what moved.
  canvas.root.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'l' || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return
    const tg = e.target as HTMLElement | null
    if (tg && (tg.tagName === 'TEXTAREA' || tg.tagName === 'INPUT' || tg.isContentEditable)) return
    e.preventDefault()
    e.stopPropagation()
    autoLayout('auto')
  }, true)

  return { importMermaid, mermaidDialog, autoLayout }
}

function lostText(l: MermaidLost): string {
  const n = { n: String(l.n) }
  switch (l.code) {
    case 'style': return t('{n} style(s) or class(es) left out', n)
    case 'link-style': return t('{n} line style(s) left out', n)
    case 'click': return t('{n} click action(s) or link(s) left out', n)
    case 'config': return t('{n} block(s) of settings left out', n)
    case 'shape': return t('{n} shape(s) drawn as the nearest shape this app has', n)
    case 'tip': return t('{n} line end(s) of a kind this app does not have, drawn as bars', n)
    case 'label-format': return t('{n} label(s) whose formatting was flattened', n)
    case 'label-long': return t('{n} label(s) cut short', n)
    case 'line': return t('{n} line(s) that could not be read, left out', n)
    case 'nesting': return t('{n} subgraph(s) nested too deeply, merged into the one around them', n)
    case 'accessibility': return t('{n} accessibility title(s) or description(s) left out', n)
    case 'edge-id': return t('{n} connector name(s) left out', n)
  }
}
