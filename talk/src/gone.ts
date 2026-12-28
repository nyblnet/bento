// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "This channel was deleted": what is said beside a text field whose place in
// the talk went away while somebody was writing in it.
//
// THE FIELD STAYS WHERE IT IS, the same node: the letter being typed, the caret
// and a composition go on in it, and nowhere else. It only cannot be sent any
// more. The view (view.ts, "gone") decides when; this is the notice.
//
// The words are put on the page as a new `role="alert"` each time they change,
// which is what a screen reader reads out without being asked; the buttons are
// outside it, reached by Tab.

export interface GoneAct { label: string; run: () => void }

export interface GoneNotice {
  el: HTMLElement
  /** say `words`, with `acts` beside them; the same again changes nothing */
  show(words: string, acts: GoneAct[]): void
  hide(): void
}

/** A notice; its words get the id `<id>Words`, for a field to be described by. */
export function goneNotice(id: string): GoneNotice {
  const el = document.createElement('div')
  el.className = 'tk-gone'
  el.id = id
  el.hidden = true
  let said = ''
  let now: GoneAct[] = []
  return {
    el,
    show(words, acts) {
      const sig = JSON.stringify([words, acts.map((a) => a.label)])
      el.hidden = false
      now = acts // the same button may lead elsewhere by now
      if (sig === said) return
      const same = said !== '' && (JSON.parse(said) as [string])[0] === words
      said = sig
      if (!same) {
        const p = document.createElement('p')
        p.id = id + 'Words'
        p.setAttribute('role', 'alert')
        p.textContent = words
        el.querySelector('p')?.remove()
        el.prepend(p)
      }
      el.querySelector('div')?.remove()
      const row = document.createElement('div')
      for (const [i, a] of acts.entries()) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'tk-btn'
        b.textContent = a.label
        b.onclick = () => now[i]?.run()
        row.append(b)
      }
      el.append(row)
    },
    hide() {
      if (el.hidden) return
      el.hidden = true
      el.replaceChildren()
      said = ''
    },
  }
}
