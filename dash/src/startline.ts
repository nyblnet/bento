// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "This is an example to play with." One quiet line at the foot of the window
// while the untouched example is open, with the way to begin with nothing.
//
// Shown only for the example this app makes when its file holds no document, so
// never for a saved, shared or received file, nor a template: main.ts knows
// that at boot, and nothing about it is written into the document. It goes with
// the first change, with sharing and with a save. slides, spaces and dash have
// the same line in the same words.
//
// IN THE LAYOUT, AT THE BOTTOM. It covers nothing, and when it goes nothing
// above it moves: at the top, the first letter typed would have pulled the page
// up under the caret, or the row under the pointer.

import { t } from './i18n.ts'

export function startLine(startEmpty: () => void, keep: () => void): HTMLElement {
  const line = document.createElement('div')
  line.className = 'dx-startline'
  line.setAttribute('role', 'note')
  const text = document.createElement('span')
  text.textContent = t('This is an example to play with.')
  const button = (label: string, act: string, run: () => void): HTMLButtonElement => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'dx-btn'
    b.dataset.start = act
    b.textContent = label
    b.addEventListener('click', run)
    return b
  }
  line.append(text, button(t('Start empty'), 'empty', startEmpty), button(t('Keep it'), 'keep', keep))
  return line
}
