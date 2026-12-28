// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Text ▸ "Shrink text on overflow": the switch, what it has done, and when it
// cannot do enough. The fitting itself is ../../autofit.ts (rules) and
// ../autofit.ts (the editor's loop).
import type { PropsPanel } from '../panels'
import type { TextElement } from '../../model'
import { t } from '../../i18n'
import { measureElements } from '../../measure'
import { autofitActive, autofitBase, autofitEligible, disableAutofit, enableAutofit, fitSizes, refitNow } from '../../autofit'
import { row, toggle } from './fields'

/** pt as the Size field shows it (1pt = 4/3 px), one decimal */
const pt = (px: number) => String(Math.round(px * 0.75 * 10) / 10)

export function buildAutofit(p: PropsPanel, el: TextElement): void {
  const eligible = autofitEligible(el)
  const cb = toggle(!!el.autofit, (on) => p.mutate(el.id, (e) => {
    if (on) enableAutofit(e as TextElement)
    else disableAutofit(e as TextElement)
  }, true)) as HTMLInputElement
  cb.classList.add('ed-autofit-toggle')
  const line = row(p, 'Shrink text on overflow', cb)
  line.classList.add('ed-autofit-row')
  if (p.store.readOnly) cb.disabled = true
  if (!eligible) {
    cb.disabled = true
    line.title = t('Not available while the size follows a token or a main component')
    return
  }
  if (!autofitActive(el)) return
  const base = autofitBase(el)
  // measured at build time, as Fit height to text is: what size fits now?
  const [fit] = fitSizes([el], p.store.doc, (els) => measureElements(els, p.store.doc).map((m) => m.height))
  // the stored size is not the one that fits: two people changed this box at
  // once (each field merged last-writer-wins, and no copy refits on someone
  // else's op), or the file came that way. Say so, never claim it fits.
  const stale = !!fit && fit.size !== el.fontSize
  const over = !!fit && !stale && fit.over > 1
  const shrunk = el.fontSize < base
  if (!shrunk && !over && !stale) return
  const note = shrunk && !stale ? t('Shrunk from {base} pt to {size} pt to fit', { base: pt(base), size: pt(el.fontSize) }) : ''
  const hint = document.createElement('p')
  hint.className = 'ed-hint ed-status ed-autofit-status' // a state line, not help: never folded behind '?'
  if (stale) {
    hint.classList.add('ed-autofit-over', 'ed-autofit-stale')
    hint.textContent = t('This size no longer fits the text')
    line.title = hint.textContent
    if (!p.store.readOnly) {
      const fix = document.createElement('button')
      fix.type = 'button'
      fix.className = 'ed-btn ed-autofit-refit'
      fix.textContent = t('Fit now')
      fix.addEventListener('click', () => refitNow(p.store, [el.id]))
      hint.append(' ', fix)
    }
  } else {
    if (note) line.title = note
    hint.textContent = note
    if (over) {
      hint.classList.add('ed-autofit-over')
      hint.textContent = [note, t('Still overflows at the smallest size')].filter(Boolean).join(' · ')
    }
  }
  p.host.appendChild(hint)
}
