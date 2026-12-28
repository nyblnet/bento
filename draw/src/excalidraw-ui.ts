// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Excalidraw in: the file chooser, the paste, and what is said afterwards.
// The reading is io/excalidraw.ts's; this file only puts what it made into
// the drawing, as ONE undo step, and tells the person what did not come.
//
//   - A .excalidraw file adds a page beside the open ones and opens it, as a
//     draw.io file does. The open page is not touched.
//   - A .excalidrawlib, or shapes copied in Excalidraw and pasted here, land on
//     the open page in the middle of the view, selected, ready to be moved.
//
// Every word from the input reaches the screen as a text node.

import { createDialog } from '../../kernel/src/ui/dialog.ts'
import type { Canvas } from './canvas.ts'
import { t } from './i18n.ts'
import { boxInside } from './model.ts'
import type { Store } from './store.ts'
import { COSMETIC, ExcalidrawError, looksExcalidraw, placeRow, readExcalidraw, readExcalidrawText, type ExcalidrawRead, type Lost } from './io/excalidraw.ts'

export { looksExcalidraw }

export interface ExcalidrawIn {
  /** the file chooser, from the More menu */
  pick(): void
  /** add a chosen or dropped file; what came and what was lost, or null if refused */
  importFile(file: Blob, name?: string): Promise<ExcalidrawRead | null>
  /** paste Excalidraw clipboard JSON; false when the text was not Excalidraw's */
  paste(text: string): boolean
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export function wireExcalidraw(store: Store, canvas: Canvas, toast: (msg: string) => void, openingView: () => void): ExcalidrawIn {
  /** Put what was read into the drawing. One undo step either way. */
  function land(got: ExcalidrawRead, pasted: boolean): void {
    if (got.pages.length) {
      store.changeDoc(() => { store.doc.pages.push(...got.pages) })
      store.openPage(got.pages[0].id)
      requestAnimationFrame(openingView)
    } else {
      const v = canvas.viewBox()
      const { items, box } = placeRow(got.groups, v.x + v.w / 2, v.y + v.h / 2)
      store.change(() => { store.page.shapes.push(...items) })
      store.select(items.map((s) => s.id))
      // a library wider than the view is shown whole
      if (box && !boxInside(box, v)) canvas.fit(box)
    }
    const said = got.source === 'library'
      ? t('Added {n} library item(s) to this page', { n: String(got.groups.length) })
      : pasted
        ? t('Pasted {items} items from Excalidraw', { items: String(got.items) })
        : t('Imported {items} items from Excalidraw', { items: String(got.items) })
    // Nearly every Excalidraw drawing is hand-drawn in a hand-drawn font, so
    // losing only that look is said in passing. Anything else that did not
    // come is listed, the look included.
    if (got.lost.some((l) => !COSMETIC.has(l.code))) lostDialog(said, got.lost)
    else if (got.lost.length) toast(t('{said}. Drawn in this app’s own font, with clean lines.', { said }))
    else toast(said)
  }

  function lostDialog(said: string, lost: Lost[]): void {
    const body = el('div', 'd-form')
    const list = el('ul', 'd-lost')
    // text nodes: a name is whatever the input called it
    for (const l of lost) list.append(el('li', '', `${lostText(l)}${l.names.length ? `: ${l.names.join(', ')}` : ''}`))
    body.append(el('p', 'd-hint', said), el('p', 'd-caption', t('What could not be brought in as it was')), list)
    const done = el('button', 'd-btn d-primary', t('Done'))
    done.type = 'button'
    const dlg = createDialog({ title: t('Import from Excalidraw'), content: body, actions: [done] })
    done.addEventListener('click', () => dlg.close())
    // the dialog gives focus back to what had it: make that the canvas, not a
    // menu that has gone
    canvas.root.focus()
    dlg.open()
  }

  async function importFile(file: Blob, name = (file as File).name ?? ''): Promise<ExcalidrawRead | null> {
    if (store.readOnly) return null
    let got: ExcalidrawRead
    try {
      got = readExcalidraw(new Uint8Array(await file.arrayBuffer()), name)
    } catch (e) {
      toast(refused(e))
      return null
    }
    if (store.readOnly) return null
    land(got, false)
    return got
  }

  return {
    pick() {
      const input = el('input')
      input.type = 'file'
      input.accept = '.excalidraw,.excalidrawlib,.json,application/json'
      input.addEventListener('change', () => {
        const f = input.files?.[0]
        if (f) void importFile(f)
        canvas.root.focus()
      })
      input.click()
    },
    importFile,
    paste(text) {
      if (store.readOnly || !looksExcalidraw(text)) return false
      let got: ExcalidrawRead
      try {
        got = readExcalidrawText(text)
      } catch (e) {
        // JSON that only mentions Excalidraw is ordinary text after all
        if (e instanceof ExcalidrawError && e.code === 'not-excalidraw') return false
        toast(refused(e))
        return true
      }
      land(got, true)
      return true
    },
  }
}

function refused(e: unknown): string {
  switch (e instanceof ExcalidrawError ? e.code : 'damaged') {
    case 'not-excalidraw': return t('That is not an Excalidraw file. Save it from Excalidraw as .excalidraw, or export a library as .excalidrawlib.')
    case 'too-big': return t('That file is too large to import. Nothing was changed.')
    case 'empty': return t('There is nothing to import in that file.')
    default: return t('That Excalidraw file is damaged and could not be read. Nothing was changed.')
  }
}

function lostText(l: Lost): string {
  const n = { n: String(l.n) }
  switch (l.code) {
    case 'shape': return t('{n} shape(s) of a kind this app does not have, drawn as rectangles', n)
    case 'picture': return t('{n} picture(s) left out', n)
    case 'ink': return t('{n} freehand drawing(s) left out', n)
    case 'embed': return t('{n} embedded web page(s) left out', n)
    case 'link': return t('{n} link(s) left out', n)
    case 'group': return t('{n} group(s) not kept: their items come in one by one', n)
    case 'font': return t('{n} text(s) in a font this app does not have, drawn in its own', n)
    case 'sketch': return t('{n} hand-drawn item(s) drawn with clean lines', n)
    case 'hatch': return t('{n} hatched fill(s) drawn solid', n)
    case 'color': return t('{n} colour(s) this app cannot use, drawn in the default colour', n)
    case 'tip': return t('{n} line end(s) of a kind this app does not have, drawn as arrows', n)
    case 'tip-outline': return t('{n} hollow line end(s) drawn filled', n)
    case 'end': return t('{n} line end(s) that came loose', n)
    case 'points': return t('{n} line(s) with too many corners, simplified', n)
    case 'reroute': return t('{n} elbow line(s) whose bends this app works out again', n)
    case 'closed': return t('{n} closed line(s) drawn open', n)
    case 'label-place': return t('{n} label(s) that sit somewhere else', n)
    case 'label-long': return t('{n} label(s) cut short', n)
    case 'bad': return t('{n} damaged item(s) left out', n)
  }
}
