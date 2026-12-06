// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The deck's brand (doc.theme.brand) in the slide panel's Deck section: the
// name and the two logos the editor's top bar shows in place of bento/slides.
//
// A logo is a picture. It comes in through the same path as every inserted
// image (shrink.ts), is interned into doc.assets, and is kept only when the
// result is an image data URI (brand.ts isBrandImage), the same rule the
// top bar and every input gate apply.
import type { PropsPanel } from '../panels'
import { row } from './fields'
import { t } from '../../i18n'
import { internAsset, type Brand } from '../../model'
import { isBrandImage, resolveLogo } from '../../brand'
import { shrinkImageFile, shrinkNote } from '../shrink'

/** One undo step: edit a copy of the brand, drop empty fields, and drop the
 *  brand itself when nothing is left. */
function editBrand(p: PropsPanel, mutate: (b: Brand) => void) {
  p.edit(() => {
    const theme = p.store.doc.theme
    const b: Brand = { ...(theme.brand ?? {}) }
    mutate(b)
    for (const k of Object.keys(b) as Array<keyof Brand>) if (b[k] === undefined) delete b[k]
    if (Object.keys(b).length) theme.brand = b
    else delete theme.brand
  }, true)
}

function logoPicker(p: PropsPanel, key: 'logo' | 'logoDark'): HTMLElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'ed-btn ed-brand-pick'
  b.dataset.brand = key
  const src = resolveLogo(p.store.doc, p.store.doc.theme.brand?.[key])
  if (src) {
    const img = document.createElement('img')
    img.className = 'ed-brand-thumb'
    img.alt = ''
    img.src = src
    b.appendChild(img)
  }
  b.append(t('Choose…'))
  b.addEventListener('click', () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) return
      void shrinkImageFile(file).then((r) => {
        if (!isBrandImage(r.dataUrl)) { p.toast(t('That file can’t be used as a logo')); return }
        const note = shrinkNote(r)
        if (note) p.toast(note.photo ? t('Photo stored at {px} px — {before} → {after}', note.vars) : t('Image stored at {px} px — {before} → {after}', note.vars))
        editBrand(p, (br) => {
          br[key] = internAsset(p.store.doc, r.dataUrl)
          // a logo with no name of its own shows alone, not beside "bento/slides"
          if (br.name === undefined) br.name = ''
        })
      })
    })
    input.click()
  })
  return b
}

export function buildBrandProps(p: PropsPanel) {
  const brand = p.store.doc.theme.brand
  const name = document.createElement('input')
  name.type = 'text'
  name.className = 'ed-brand-name'
  name.placeholder = 'bento/slides'
  name.value = brand?.name ?? ''
  name.addEventListener('change', () => editBrand(p, (b) => {
    const v = name.value.trim()
    // empty: the logo alone when there is one, else the default wordmark
    b.name = v || (b.logo || b.logoDark ? '' : undefined)
  }))
  row(p, 'Brand name', name)
  row(p, 'Logo', logoPicker(p, 'logo'))
  row(p, 'Dark logo', logoPicker(p, 'logoDark'))
  if (brand) {
    const rm = document.createElement('button')
    rm.type = 'button'
    rm.className = 'ed-btn ed-btn-block ed-brand-remove'
    rm.textContent = t('Remove brand')
    rm.title = t('Show the bento/slides mark and name again')
    rm.addEventListener('click', () => editBrand(p, (b) => { for (const k of Object.keys(b) as Array<keyof Brand>) delete b[k] }))
    p.host.appendChild(rm)
  }
}
