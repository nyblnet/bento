// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// ⌘S while a field is being typed in.
//
// The page's own text is in the document with every letter. Most FIELDS are
// not: a property, a caption, an alias, the title in About, a canvas's name are
// one edit each, written when the field is left. So ⌘S in one of them saved a
// file without it, and called it saved.
//
// The field is left and entered again, which runs exactly what leaving it
// always runs. Entering it again is not decoration: a letter typed with nothing
// focused is a shortcut ("[" folds the page list).

const FIELD = 'input:not([type=checkbox], [type=radio], [type=button], [type=file]), textarea, .sp-canvas-title'

export function settleField(): void {
  const a = document.activeElement
  if (!(a instanceof HTMLElement) || !a.matches(FIELD)) return
  const input = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ? a : null
  const at = input && caretOf(input)
  const sel = getSelection()
  const range = !input && sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null
  // a panel may draw itself anew when its field is written: the field to go
  // back to is then the one in the same place
  const home = a.closest<HTMLElement>('.sp-insp, .sp-main, [role="dialog"]')
  const nth = home ? [...home.querySelectorAll(FIELD)].indexOf(a) : -1
  a.blur()
  const back = a.isConnected ? a : home?.querySelectorAll<HTMLElement>(FIELD)[nth]
  if (!back || back.className !== a.className) return
  back.focus()
  if (at && (back instanceof HTMLInputElement || back instanceof HTMLTextAreaElement)) {
    try { back.setSelectionRange(at[0], at[1]) } catch { /* a number field has no caret to set */ }
  } else if (range && sel && back === a) { sel.removeAllRanges(); sel.addRange(range) }
}

function caretOf(i: HTMLInputElement | HTMLTextAreaElement): [number, number] | null {
  return i.selectionStart === null ? null : [i.selectionStart, i.selectionEnd ?? i.selectionStart]
}
