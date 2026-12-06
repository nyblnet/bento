// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The deck's brand (doc.theme.brand) in the slide panel's Deck section: the
// name and the two logos the editor's top bar shows in place of bento/slides.
//
// A logo is a picture. It comes in through the same path as every inserted
// image (shrink.ts) and is kept, inline in theme.brand, only when the result
// is an image data URI within the cap (brand.ts isBrandImage), the same rule
// the top bar and every input gate apply.
//
// The document may hold anything under theme.brand (a file, a collaborator):
// these rows read only its valid fields, and an edit starts from those.
import type { PropsPanel } from '../panels'
import { row } from './fields'
import { t } from '../../i18n'
import type { Brand } from '../../model'
import { cleanBrand, isBrandImage, isValidName, resolveLogo } from '../../brand'
import { shrinkImageFile, shrinkNote } from '../shrink'

/** One undo step: edit the brand's valid fields, drop empty ones, and drop
 *  the brand itself when nothing is left. */
function editBrand(p: PropsPanel, mutate: (b: Brand) => void) {
  p.edit(() => {
    const theme = p.store.doc.theme
    const b = cleanBrand(theme.brand)
    mutate(b)
    for (const k of Object.keys(b) as Array<keyof Brand>) if (b[k] === undefined) delete b[k]
    if (Object.keys(b).length) theme.brand = b
    else delete theme.brand
  }, true)
}

function logoPicker(p: PropsPanel, key: 'logo' | 'logoDark', current: Brand): HTMLElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'ed-btn ed-brand-pick'
  b.dataset.brand = key
  const src = resolveLogo(current[key])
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
          br[key] = r.dataUrl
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
  const raw = p.store.doc.theme.brand
  const brand = cleanBrand(raw)
  const name = document.createElement('input')
  name.type = 'text'
  name.className = 'ed-brand-name'
  name.placeholder = 'bento/slides'
  name.value = isValidName(brand.name) ? brand.name : ''
  name.addEventListener('change', () => editBrand(p, (b) => {
    const v = name.value.trim()
    // empty: the logo alone when there is one, else the default wordmark
    b.name = v || (b.logo || b.logoDark ? '' : undefined)
  }))
  row(p, 'Brand name', name)
  row(p, 'Logo', logoPicker(p, 'logo', brand))
  row(p, 'Dark logo', logoPicker(p, 'logoDark', brand))
  if (raw !== undefined) {
    const rm = document.createElement('button')
    rm.type = 'button'
    rm.className = 'ed-btn ed-btn-block ed-brand-remove'
    rm.textContent = t('Remove brand')
    rm.title = t('Show the bento/slides mark and name again')
    rm.addEventListener('click', () => editBrand(p, (b) => { for (const k of Object.keys(b) as Array<keyof Brand>) delete b[k] }))
    p.host.appendChild(rm)
  }
}
