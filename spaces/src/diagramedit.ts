// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// EDITING A DIAGRAM BLOCK: its Mermaid source in a monospace textarea above
// the drawing, which redraws as you type.
//
// Wired by the editor with a few lines (a field, wire() after every paint, open() where a
// fresh block would take the caret) and otherwise self-contained, because
// editor.ts is the file every parallel change collides in.
//
// THE MODEL, AND WHY IT SURVIVES A REPAINT. The editor repaints the whole page
// on undo and on a structural change, and a repaint
// throws away every node — this textarea included. So the open diagram, the
// caret and "was it focused" live HERE, not in the DOM, and wire() puts the
// editor back exactly where it was. The text always comes from the block: an
// undo or a collaborator's keystrokes arrive as the new source.
//
// ONE TYPING RUN = ONE UNDO. Every keystroke goes through `store.runEdit`,
// exactly as typing in a paragraph does, so the kernel CRDT sees `html`
// change and merges it as text, and ⌘Z takes back the run.
//
// ERRORS DO NOT BLANK THE PICTURE. While a line is half typed (`A --`) the
// parser drops it; drawing that would make the diagram flicker apart with
// every keystroke. So a source with an error keeps the last drawing that
// worked on screen, dimmed, and the status line names the line and what the
// parser said. Notes (a decoration this build ignores) draw normally.

import type { Store } from './store'
import { t } from './i18n.ts'
import { diagramHtml, diagramSource } from './diagram/source.ts'
import { moveUnit } from './remotetext.ts'
import { diagramBody, issueLine, modelOf } from './diagram/block.ts'

export interface DiagramEditHost {
  store: () => Store
  /** the page surface with the focus */
  main: () => HTMLElement
  /** may diagrams be edited right now (not reading view, not read-only) */
  editable: () => boolean
  /** turn a block into another type, caret in it (the editor's setType) */
  setType?: (id: string, type: string) => void
}

/** How long typing pauses before the drawing catches up. */
const REDRAW_MS = 180

export class DiagramEditor {
  /** the block whose source is open, across repaints */
  private openId: string | null = null
  /** where the caret was, so a repaint (undo, a collaborator) puts it back */
  private sel: [number, number] = [0, 0]
  private focused = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private host: DiagramEditHost) {}

  /** After every paint: make each diagram clickable, and restore an open one. */
  wire(view: HTMLElement, aside = false): void {
    if (!this.host.editable()) { if (!aside) this.openId = null; return }
    let found = false
    for (const el of view.querySelectorAll<HTMLElement>('.sp-b-diagram[data-block-id]')) {
      const id = el.dataset.blockId!
      el.addEventListener('click', (e) => {
        // the drawing (or its note) opens the source; the gutter, the panel
        // and anything else in the block keep their own clicks
        if (!(e.target as Element).closest?.('.sp-dg-body')) return
        if (this.openId !== id) this.open(id)
        else this.textarea(el)?.focus()
      })
      el.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === el.querySelector('.sp-dg-body')) {
          e.preventDefault()
          this.open(id)
        }
      })
      if (!aside && id === this.openId) { found = true; this.mount(el, id, this.focused) }
    }
    // the open block left the page (deleted, undone away, another page shown)
    if (!found && !aside) this.openId = null
  }

  /**
   * Open the source of a diagram block, caret at the end. Returns false when
   * `id` is not a diagram on the page, so the caller can try something else.
   */
  open(id: string): boolean {
    const el = this.host.main().querySelector<HTMLElement>(`.sp-b-diagram[data-block-id="${CSS.escape(id)}"]`)
    if (!el || !this.host.editable()) return false
    if (this.openId && this.openId !== id) this.close(false)
    this.openId = id
    this.was = this.host.store().block(id)?.html
    const src = diagramSource(this.host.store().block(id)?.html)
    this.sel = [src.length, src.length]
    this.mount(el, id, true)
    return true
  }

  /** Close the open source, if any; `focusBlock` returns focus to the drawing. */
  close(focusBlock: boolean): void {
    const id = this.openId
    if (!id) return
    this.openId = null
    this.focused = false
    clearTimeout(this.timer)
    this.host.store().endRun()
    const el = this.host.main().querySelector<HTMLElement>(`.sp-b-diagram[data-block-id="${CSS.escape(id)}"]`)
    if (!el) return
    el.classList.remove('sp-dg-editing')
    el.querySelector('.sp-dg-edit')?.remove()
    this.redraw(el, id, false)
    if (focusBlock) el.querySelector<HTMLElement>('.sp-dg-body')?.focus()
  }

  /** has the open source been changed since it was opened? */
  get changed(): boolean { return !!this.openId && this.host.store().block(this.openId)?.html !== this.was }
  private was: string | undefined

  /** Is the diagram whose source is open somewhere under `root`? */
  openIn(root: ParentNode): boolean {
    return !!this.openId && !!root.querySelector(`.sp-b-diagram[data-block-id="${CSS.escape(this.openId)}"]`)
  }

  /** Somebody else changed the source that is open here: the new text goes into
   *  the field, and the caret stays beside the letter it was beside. */
  arrive(id: string, before: string, after: string): boolean {
    const el = this.openId === id ? this.host.main().querySelector<HTMLElement>(`.sp-b-diagram[data-block-id="${CSS.escape(id)}"]`) : null
    const ta = el && this.textarea(el)
    if (!el || !ta) return false
    this.sel = [moveUnit(before, after, ta.selectionStart), moveUnit(before, after, ta.selectionEnd)]
    ta.value = diagramSource(after)
    ta.setSelectionRange(this.sel[0], this.sel[1])
    ta.style.height = 'auto'
    ta.style.height = `${ta.scrollHeight + 2}px`
    this.redraw(el, id, true)
    return true
  }

  private textarea(el: HTMLElement): HTMLTextAreaElement | null {
    return el.querySelector<HTMLTextAreaElement>('.sp-dg-src')
  }

  /** Build the source panel into a freshly painted block. */
  private mount(el: HTMLElement, id: string, focus: boolean): void {
    const s = this.host.store()
    el.classList.add('sp-dg-editing')
    el.querySelector('.sp-dg-edit')?.remove()

    const panel = document.createElement('div')
    panel.className = 'sp-dg-edit'
    const head = document.createElement('div')
    head.className = 'sp-dg-head'
    const tag = document.createElement('span')
    tag.className = 'sp-dg-tag'
    // a NAME, not a word to translate: the language the source is written in
    tag.textContent = 'Mermaid'
    const done = document.createElement('button')
    done.type = 'button'
    done.className = 'sp-btn sp-dg-done'
    done.textContent = t('Done')
    done.addEventListener('click', () => this.close(true))
    head.append(tag, done)

    const ta = document.createElement('textarea')
    ta.className = 'sp-dg-src'
    ta.spellcheck = false
    ta.setAttribute('autocapitalize', 'off')
    ta.setAttribute('autocomplete', 'off')
    ta.setAttribute('aria-label', t('Diagram source, in Mermaid'))
    // what a first line looks like, in Mermaid's own words (not translated:
    // it is source, and its keywords are English in every locale)
    ta.placeholder = 'flowchart LR\n  A[Start] --> B[Finish]'
    ta.value = diagramSource(s.block(id)?.html)

    const status = document.createElement('div')
    status.className = 'sp-dg-status'
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    panel.append(head, ta, status)
    el.insertBefore(panel, el.querySelector('.sp-dg-body'))

    const grow = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px` }
    const keep = () => { this.sel = [ta.selectionStart, ta.selectionEnd] }
    const input = () => {
      keep()
      grow()
      s.runEdit(id, () => { const b = s.block(id); if (b) b.html = diagramHtml(ta.value) })
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.redraw(el, id, true), REDRAW_MS)
    }
    ta.addEventListener('input', input)
    ta.addEventListener('keyup', keep)
    ta.addEventListener('mouseup', keep)
    ta.addEventListener('focus', () => { this.focused = true })
    ta.addEventListener('blur', () => {
      // a REPAINT also blurs (the node is gone); only a real blur counts
      if (!ta.isConnected) return
      this.focused = false
      // leaving the block closes it — the drawing is what the page is for
      setTimeout(() => {
        if (this.openId !== id || !ta.isConnected) return
        if (!el.contains(document.activeElement)) this.close(false)
      }, 0)
    })
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(true); return }
      // ⌫ in an EMPTY source does what it does in any other empty block that
      // is not a paragraph: the block becomes an empty paragraph (one commit,
      // one undo). Without it an emptied diagram could only be removed through
      // the gutter menu.
      if (e.key === 'Backspace' && !ta.value && this.host.setType && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        this.openId = null
        this.focused = false
        clearTimeout(this.timer)
        s.endRun()
        this.host.setType(id, 'p')
        return
      }
      // ⇥ indents (Mermaid is written indented); ⇧⇥ leaves, as everywhere
      if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end')
        input()
      }
    })

    this.redraw(el, id, true, status)
    grow()
    if (focus) {
      ta.focus()
      const n = ta.value.length
      ta.setSelectionRange(Math.min(this.sel[0], n), Math.min(this.sel[1], n))
    }
  }

  /**
   * Redraw the block's drawing from its source. While editing, a source with
   * an error keeps the drawing that is there and says which line.
   */
  private redraw(el: HTMLElement, id: string, editing: boolean, statusEl?: HTMLElement): void {
    const source = diagramSource(this.host.store().block(id)?.html)
    const model = modelOf(source)
    const status = statusEl ?? el.querySelector<HTMLElement>('.sp-dg-status')
    const errors = model.issues.filter((i) => i.error)
    const old = el.querySelector<HTMLElement>('.sp-dg-body')
    const hasDrawing = !!old?.querySelector('svg')
    const keepOld = editing && model.kind === 'flowchart' && errors.length > 0 && hasDrawing
    if (old && keepOld) {
      old.classList.add('sp-dg-stale')
    } else {
      const body = diagramBody(model, source, true)
      body.tabIndex = 0
      body.setAttribute('role', 'button')
      body.title = t('Edit the diagram')
      if (old) old.replaceWith(body); else el.appendChild(body)
    }
    if (!status) return
    status.replaceChildren()
    status.classList.toggle('sp-dg-bad', errors.length > 0 && model.kind === 'flowchart')
    if (model.kind === 'other') return // the note in the body says it
    const shown = errors.length ? errors : model.issues
    if (!shown.length) return
    const lead = document.createElement('span')
    lead.className = 'sp-dg-lead'
    lead.textContent = errors.length
      ? (keepOld ? t('Not drawn yet — showing the last drawing that worked.') : t('Part of this could not be drawn.'))
      : t('Drawn, leaving out what is not supported here:')
    status.append(lead, issueLine(shown[0]))
    if (shown.length > 1) {
      const more = document.createElement('span')
      more.className = 'sp-dg-more'
      more.textContent = t('and {n} more', { n: shown.length - 1 })
      more.title = shown.slice(1).map((i) => (i.line ? `${i.line}: ${i.message}` : i.message)).join('\n')
      status.append(more)
    }
  }
}
