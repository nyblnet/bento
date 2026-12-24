// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The templates gallery, and the card an empty page offers it from.
//
// The gallery is the kernel's dialog holding a grid of buttons, one per
// template (templates.ts), each with a live thumbnail drawn by svg.ts: the
// same renderer, and so the same escaping, as the canvas. Arrows move between
// them, a letter jumps to the next name that starts with it, Enter or a click
// inserts, and the canvas has the focus again when it closes.
//
// The card shows only on an empty page of a drawing that can be edited. It
// lets clicks through everywhere but its button, so a double-click on the
// paper behind it still makes a note.

import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import type { Store } from './store.ts'
import type { Canvas } from './canvas.ts'
import { TEMPLATES, insertTemplate, templateOf, templateSvg, type Template } from './templates.ts'
import './gallery.css'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export interface Templates {
  /** open the gallery */
  open(): void
  /** insert a template by id (scripting); what `insertTemplate` returns */
  insert(id: string): { pageId: string; ids: string[] } | null
  /** say the card's words again, in the language just chosen */
  relabel(): void
}

export function wireTemplates(store: Store, canvas: Canvas, stage: HTMLElement): Templates {
  // ── the card on an empty page
  const card = el('div', 'd-start')
  const head = el('p', 'd-start-head')
  const go = el('button', 'd-btn d-primary')
  go.type = 'button'
  const or = el('p', 'd-hint')
  card.append(head, go, or)
  go.addEventListener('click', () => open())
  stage.append(card)
  const relabel = (): void => {
    head.textContent = t('This page is empty')
    go.textContent = t('Start from a template…')
    or.textContent = t('or double-click the paper for a sticky note')
  }
  const paint = (): void => { card.hidden = store.readOnly || store.page.shapes.length > 0 }
  relabel()
  paint()
  store.on('doc', paint)
  store.on('view', paint)

  /** After an insert: show all of it (on a phone, as a drawing opens there:
   *  readable before whole), and give the canvas the keys. */
  const land = (got: { ids: string[] } | null): void => {
    if (!got) return
    // a frame after the page has been drawn: a new page is mounted then
    requestAnimationFrame(() => {
      if (canvas.small) canvas.start()
      else canvas.fit(canvas.contentBounds(new Set(got.ids)))
      canvas.root.focus({ preventScroll: true })
    })
  }
  const insert = (id: string): { pageId: string; ids: string[] } | null => {
    const tpl = templateOf(id)
    const got = tpl ? insertTemplate(store, tpl) : null
    land(got)
    return got
  }

  // ── the gallery
  let isOpen = false
  function open(): void {
    // one gallery at a time: a second would stack on the first, and one Escape
    // would close both
    if (store.readOnly || isOpen) return
    isOpen = true
    const body = el('div', 'd-tpl-body')
    const where = el('p', 'd-hint', store.page.shapes.length
      ? t('It goes on a new page, so nothing on this one moves.')
      : t('It goes on this page.'))
    const grid = el('div', 'd-tpls')
    grid.setAttribute('role', 'group')
    grid.setAttribute('aria-label', t('Templates'))
    const buttons: HTMLButtonElement[] = []
    let chosen: Template | null = null
    const dlg = createDialog({
      title: t('Templates'),
      content: body,
      onClose: () => {
        isOpen = false
        // the dialog has put the focus back on its opener; the canvas is where
        // the keys belong now, whether a template came or not
        canvas.root.focus({ preventScroll: true })
        if (chosen) land(insertTemplate(store, chosen))
      },
    })
    dlg.card.classList.add('d-tpl-card')
    for (const tpl of TEMPLATES) {
      const b = el('button', 'd-tpl')
      b.type = 'button'
      b.dataset.id = tpl.id
      const pic = el('span', 'd-tpl-pic')
      // svg.ts output: every word in it was escaped there, every colour checked
      pic.innerHTML = templateSvg(tpl, canvas.measure, store.doc.router)
      const svg = pic.firstElementChild
      if (svg) {
        svg.setAttribute('width', '100%')
        svg.setAttribute('height', '100%')
        svg.setAttribute('aria-hidden', 'true')
        svg.removeAttribute('role')
      }
      b.append(pic, el('span', 'd-tpl-name', t(tpl.name)), el('span', 'd-tpl-blurb', t(tpl.blurb)))
      b.addEventListener('click', () => { chosen = tpl; dlg.close() })
      buttons.push(b)
      grid.append(b)
    }
    grid.addEventListener('keydown', (e) => {
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      if (at < 0 || e.metaKey || e.ctrlKey || e.altKey) return
      // columns as laid out now: the grid reflows with the window
      const top = buttons[0].offsetTop
      const cols = Math.max(1, buttons.filter((b) => b.offsetTop === top).length)
      const rtl = getComputedStyle(grid).direction === 'rtl'
      const step: Record<string, number> = {
        ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: cols, ArrowUp: -cols, Home: -at, End: buttons.length - 1 - at,
      }
      let next = -1
      if (e.key in step) next = Math.min(buttons.length - 1, Math.max(0, at + step[e.key]))
      else if (e.key.length === 1 && /\S/.test(e.key)) {
        // a letter: the next template whose name starts with it
        const k = e.key.toLocaleLowerCase()
        for (let i = 1; i <= buttons.length; i++) {
          const j = (at + i) % buttons.length
          if (t(TEMPLATES[j].name).toLocaleLowerCase().startsWith(k)) { next = j; break }
        }
      }
      if (next < 0) return
      e.preventDefault()
      e.stopPropagation()
      buttons[next].focus()
    })
    body.append(where, grid)
    dlg.open()
    buttons[0]?.focus()
  }

  return { open, insert, relabel: () => { relabel(); paint() } }
}
