// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * File ▸ Replace fonts… — the dialog. Every family the deck uses, one row
 * each: a sample in that face, how often and where, whether viewers get it
 * (Embedded / Not embedded), and a Keep | <font> picker. Replace fonts writes
 * every choice in ONE store.commit (one undo step, ordinary register ops).
 * The logic is ../fontswap.ts; nothing here decides what changes.
 *
 * Document content (family names, stacks) reaches the DOM only through
 * textContent and CSSOM properties — never markup or attribute text.
 */

import { createDialog } from '../../../kernel/src/ui/dialog.ts'
import '../../../kernel/src/ui/dialog.css'
import { t } from '../i18n'
import type { Store } from '../store'
import type { BentoDoc, Slide } from '../model'
import { fieldContext } from '../render'
import { firstFamily } from '../fonts'
import { embeddedTarget, fontTargets, fontsInDeck, replaceFonts, type FontTarget } from '../fontswap'

const MAX_SLIDES = 8

/** The slide numbers the sidebar shows: a state reads as its parent. */
function slideList(doc: BentoDoc, ids: readonly string[]): string {
  const nums: number[] = []
  for (const id of ids) {
    let s: Slide | undefined = doc.slides.find((x) => x.id === id)
    if (s?.stateOf) s = doc.slides.find((x) => x.id === s!.stateOf) ?? s
    if (!s) continue
    const n = Math.max(1, fieldContext(doc, s).page)
    if (!nums.includes(n)) nums.push(n)
  }
  nums.sort((a, b) => a - b)
  const shown = nums.slice(0, MAX_SLIDES).join(', ')
  return nums.length > MAX_SLIDES ? `${shown}, …` : shown
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export function openReplaceFontsDialog(store: Store, toast: (m: string) => void): void {
  if (store.readOnly) return
  const doc = store.doc
  const uses = fontsInDeck(doc)
  const targets = fontTargets(doc, uses)
  const label = (tg: FontTarget) => (tg.kind === 'embedded' || tg.kind === 'builtin' ? t('{name} (embedded)', { name: tg.label }) : tg.label)

  const body = el('div', 'ed-fontswap')
  const list = el('div', 'ed-fontswap-list')
  body.appendChild(list)

  const cancel = el('button', 'ed-btn ed-fontswap-cancel', t('Cancel'))
  cancel.type = 'button'
  const go = el('button', 'ed-btn ed-btn-primary ed-primary', t('Replace fonts'))
  go.type = 'button'
  go.disabled = true

  // per row: the select, the targets it offers by value, and the one-click face
  const rows: Array<{ key: string; sel: HTMLSelectElement; quick: FontTarget | null }> = []
  const refresh = () => { go.disabled = !rows.some((r) => r.sel.value !== '') }

  for (const use of uses) {
    const row = el('div', 'ed-fontswap-row')
    row.dataset.family = use.key
    const info = el('div', 'ed-fontswap-info')
    const sample = el('span', 'ed-fontswap-sample', use.name)
    sample.style.fontFamily = use.stack // CSSOM: an invalid stack is ignored, never parsed as markup
    sample.title = use.stack
    const meta = el('div', 'ed-fontswap-meta')
    const bits = [use.count === 1 ? t('1 use') : t('{n} uses', { n: String(use.count) })]
    const slides = slideList(doc, use.slideIds)
    if (slides) bits.push(/^\d+$/.test(slides) ? t('Slide {n}', { n: slides }) : t('Slides {list}', { list: slides }))
    if (use.theme) bits.push(t('Theme'))
    if (use.layouts > 0) bits.push(t('Layouts'))
    meta.textContent = bits.join(' · ')
    const head = el('div', 'ed-fontswap-head')
    head.appendChild(sample)
    if (use.status !== 'system') {
      const chip = el('span', `ed-fontswap-chip ed-fontswap-${use.status}`, use.status === 'embedded' ? t('Embedded') : t('Not embedded'))
      if (use.status === 'not-embedded') chip.title = t('Viewers who do not have this font installed see the next font in its list.')
      head.appendChild(chip)
    }
    info.append(head, meta)

    const controls = el('div', 'ed-fontswap-controls')
    const sel = el('select', 'ed-fontswap-select')
    sel.setAttribute('aria-label', use.name)
    const keep = el('option', undefined, t('Keep'))
    keep.value = ''
    sel.appendChild(keep)
    // one option per family; returns the option's value
    const offered = new Map<string, string>()
    const offer = (tg: FontTarget): string => {
      const fam = firstFamily(tg.stack)
      const had = offered.get(fam)
      if (had !== undefined) return had
      offered.set(fam, tg.stack)
      const o = el('option', undefined, label(tg))
      o.value = tg.stack
      o.style.fontFamily = tg.stack // previews itself, as the panel's font picker does
      sel.appendChild(o)
      return tg.stack
    }
    for (const tg of targets) if (firstFamily(tg.stack) !== use.key) offer(tg)
    sel.addEventListener('change', refresh)
    controls.appendChild(sel)

    const quick = use.status === 'not-embedded' ? embeddedTarget(doc, use) : null
    if (quick) {
      const btn = el('button', 'ed-btn ed-fontswap-quick', t('Use an embedded font'))
      btn.type = 'button'
      btn.title = label(quick)
      btn.addEventListener('click', () => {
        sel.value = offer(quick) // a built-in face is not in the list until it is chosen
        refresh()
        sel.focus()
      })
      controls.appendChild(btn)
    }
    row.append(info, controls)
    list.appendChild(row)
    rows.push({ key: use.key, sel, quick })
  }

  const dlg = createDialog({ title: t('Replace fonts'), content: body, actions: [cancel, go] })
  dlg.card.classList.add('ed-fontswap-card')
  cancel.addEventListener('click', () => dlg.close())
  go.addEventListener('click', () => {
    const map = new Map<string, string>()
    const add: Array<NonNullable<FontTarget['font']>> = []
    for (const r of rows) {
      if (!r.sel.value) continue
      map.set(r.key, r.sel.value)
      // the built-in face is declared whichever option names it
      if (r.quick?.font && firstFamily(r.sel.value) === firstFamily(r.quick.stack)) add.push(r.quick.font)
    }
    if (!map.size) return
    let places = 0
    let declared: string | undefined
    // one commit, planned against the live doc: a peer's op that landed while
    // the dialog was open is part of what gets replaced
    store.commit(() => {
      const before = store.doc.fonts?.length ?? 0
      const n = replaceFonts(store.doc, map, add)
      const fonts = store.doc.fonts ?? []
      places = n - (fonts.length - before) // a declared face is not a place
      if (fonts.length > before) declared = fonts[fonts.length - 1].family
    })
    dlg.close()
    if (places === 1) toast(t('1 place now uses the new font — ⌘Z undoes'))
    else if (places > 1) toast(t('{n} places now use the new fonts — ⌘Z undoes', { n: String(places) }))
    else if (declared) toast(t('“{name}” embedded in this file', { name: declared }))
  })
  dlg.open()
}
