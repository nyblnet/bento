// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Shadow and blur.
import { tokenWrap, tokenPicker } from './tokenbind'
import { paintRow } from './paintrow'
import { tokenName } from '../../tokens'
import type { PropsPanel } from '../panels'
import type { ShadowSpec, SlideElement } from '../../model'
import { SHADOW_PRESETS, optLabel, roving, relOf } from './controls'
import { applyRel } from './numexpr'
import { section, mini } from './fields'
import { t } from '../../i18n'
import { ICONS } from '../../icons'
import { colorAlpha } from './color'
import { endPreview, previewShadow } from '../fxpreview'

/** Shadow — added and removed from its header; a preset to start from,
 *  then the concrete values (per layer when stacked). */
export function buildShadow(p: PropsPanel, el: SlideElement) {
  const first = Object.keys(SHADOW_PRESETS)[0]
  // Figma's Effects row: ⠿ (shadow tokens) and + on the header; the shadow a
  // row — its chip opens the editor, 👁 hides it (kept), − removes it
  section(p, t('Shadow'), el.shadow ? undefined
    : { add: true, hint: t('Add shadow'), run: () => { openFx.add(`${el.id}:shadow`); p.mutate(el.id, (e) => { e.shadow = { ...SHADOW_PRESETS[first] }; delete e.shadowHidden }, true) } },
  (anchor) => tokenPicker(p, el, 'shadow', ['shadow'])(anchor))
  if (!el.shadow) return
  const current = Object.entries(SHADOW_PRESETS).find(([, p]) => JSON.stringify(p) === JSON.stringify(el.shadow))?.[0] ?? 'custom'
  const sh0 = Array.isArray(el.shadow) ? el.shadow[0] : el.shadow
  const bound = tokenName(el.themeRefs?.shadow)
  const editor = effectChip(p, `${el.id}:shadow`, bound ?? (current === 'custom' ? t('Drop shadow') : `${t('Drop shadow')} · ${optLabel(current)}`),
    (sw) => { sw.style.boxShadow = `${(sh0.x ?? 0) / 4}px ${(sh0.y ?? 0) / 4}px ${sh0.blur / 4}px ${sh0.color}` },
    { hidden: !!el.shadowHidden, toggle: () => p.mutate(el.id, (e) => { if (e.shadowHidden) delete e.shadowHidden; else e.shadowHidden = true }, true) },
    () => p.mutate(el.id, (e) => { delete e.shadow; delete e.shadowHidden; delete e.themeRefs?.shadow }, true),
    // the chip's arrows step through the presets, as the tiles' do
    (by) => {
      const keys = Object.keys(SHADOW_PRESETS), i = keys.indexOf(current)
      const key = keys[i < 0 ? (by > 0 ? 0 : keys.length - 1) : (i + by + keys.length) % keys.length]
      p.mutate(el.id, (e) => { e.shadow = { ...SHADOW_PRESETS[key] } }, true)
    })
  if (!editor) return
  // The presets as tiles: each one SHOWS its shadow, its name under it —
  // one click, all visible, where a dropdown of words hid what they meant.
  const tiles = document.createElement('div')
  tiles.className = 'ed-shadow-tiles'
  tiles.setAttribute('role', 'radiogroup')
  tiles.setAttribute('aria-label', t('Shadow'))
  for (const [key, sh] of Object.entries(SHADOW_PRESETS)) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'ed-shadow-tile'
    b.setAttribute('role', 'radio')
    b.setAttribute('aria-checked', String(key === current))
    const swatch = document.createElement('span')
    swatch.className = 'ed-shadow-swatch'
    // the preset drawn at a quarter of its size, so all four fit a tile
    swatch.style.boxShadow = `${(sh.x ?? 0) / 4}px ${(sh.y ?? 0) / 4}px ${sh.blur / 4}px ${sh.color}`
    const name = document.createElement('span')
    name.textContent = optLabel(key)
    b.append(swatch, name)
    b.addEventListener('click', () => { endPreview(); if (key !== current) p.mutate(el.id, (e) => { e.shadow = { ...SHADOW_PRESETS[key] } }, true) })
    // pointing at a preset shows it on the element; nothing is written
    b.addEventListener('pointerenter', () => previewShadow(el, p.store.doc, SHADOW_PRESETS[key]))
    b.addEventListener('pointerleave', endPreview)
    tiles.appendChild(b)
  }
  roving(tiles, 'radio')
  // a bound shadow says so on its pill; binding itself is the header's ⠿
  editor.appendChild(bound ? tokenWrap(p, tiles, el, 'shadow', ['shadow']) : tiles)
  // editing any value turns a preset into 'custom' on the next rebuild
  const shadows = Array.isArray(el.shadow) ? el.shadow : [el.shadow]
  const setShadow = (i: number, patch: Record<string, unknown>, fin = true) =>
    p.mutate(el.id, (e) => {
      const arr = Array.isArray(e.shadow) ? [...e.shadow] : e.shadow ? [e.shadow] : []
      arr[i] = { ...arr[i], ...patch }
      e.shadow = Array.isArray(e.shadow) ? arr : arr[0]
    }, fin)
  shadows.forEach((sh, i) => {
    if (shadows.length > 1) {
      const cap = document.createElement('div')
      cap.className = 'ed-shadow-cap'
      cap.textContent = t('Shadow {n}', { n: i + 1 })
      editor.appendChild(cap)
    }
    const grid = document.createElement('div')
    grid.className = 'ed-grid3'
    grid.append(
      mini(t('X'), sh.x ?? 0, (v, fin) => setShadow(i, { x: v }, fin)),
      mini(t('Y'), sh.y ?? 0, (v, fin) => setShadow(i, { y: v }, fin)),
      mini(t('Blur'), sh.blur, (v, fin) => setShadow(i, { blur: Math.max(v, 0) }, fin), ICONS.blur, { min: 0 }),
    )
    editor.appendChild(grid)
    const color = colorAlpha(p, sh.color, (v, fin) => setShadow(i, { color: v }, fin))
    color.classList.add('ed-line')
    editor.appendChild(color)
  })
}

/** Which effect rows have their editor open — kept across rebuilds. */
const openFx = new Set<string>()

/**
 * An effect as Figma lists it: a chip (a preview and its name) that opens
 * the effect's settings under the row, then 👁 and −. Returns the settings
 * box to fill, or null while it is closed.
 */
function effectChip(p: PropsPanel, key: string, label: string, paint: (swatch: HTMLElement) => void, eye: { hidden: boolean; toggle: () => void }, remove: () => void, step?: (by: 1 | -1) => void): HTMLElement | null {
  const chip = document.createElement('button')
  chip.type = 'button'
  chip.className = 'ed-btn ed-effect-chip'
  const sw = document.createElement('span')
  sw.className = 'ed-effect-swatch'
  paint(sw)
  const name = document.createElement('span')
  name.className = 'ed-effect-name'
  name.textContent = label
  chip.append(sw, name)
  const open = openFx.has(key)
  chip.setAttribute('aria-expanded', String(open))
  chip.title = t('Edit {what}', { what: label })
  chip.addEventListener('click', () => {
    if (openFx.has(key)) openFx.delete(key)
    else openFx.add(key)
    p.rebuild(true)
  })
  if (step) chip.dataset.arrows = '' // controls.ts ownsArrows
  if (step) chip.addEventListener('keydown', (e) => {
    const back = getComputedStyle(chip).direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
    const by = e.key === back || e.key === 'ArrowUp' ? -1 : e.key.startsWith('Arrow') ? 1 : 0
    if (!by) return
    e.preventDefault()
    e.stopPropagation() // the step rebuilds the panel: the chip is gone before the editor's guard could see it
    step(by)
  })
  paintRow(p, chip, eye, remove)
  if (!open) return null
  const box = document.createElement('div')
  box.className = 'ed-effect-editor'
  p.host.appendChild(box)
  return box
}

/** Blur on the element and the frosted glass behind it — one optional layer. */
export function buildBlur(p: PropsPanel, el: SlideElement) {
  const on = !!(el.blur || el.backdropFilter)
  section(p, t('Blur'), on ? undefined
    : { add: true, hint: t('Add blur'), run: () => { openFx.add(`${el.id}:blur`); p.mutate(el.id, (e) => { e.blur = 4; delete e.blurHidden }, true) } },
  (anchor) => tokenPicker(p, el, 'blur', ['number'])(anchor))
  if (!on) return
  const label = [el.blur ? `${t('Layer blur')} · ${el.blur}` : '', el.backdropFilter ? `${t('Blur behind')} · ${el.backdropFilter}` : ''].filter(Boolean).join(' · ')
  const editor = effectChip(p, `${el.id}:blur`, label, (sw) => { sw.innerHTML = ICONS.blur },
    { hidden: !!el.blurHidden, toggle: () => p.mutate(el.id, (e) => { if (e.blurHidden) delete e.blurHidden; else e.blurHidden = true }, true) },
    () => p.mutate(el.id, (e) => { delete e.blur; delete e.backdropFilter; delete e.blurHidden }, true))
  if (!editor) return
  const grid = document.createElement('div')
  grid.className = 'ed-grid2'
  grid.append(
    mini(t('Blur'), el.blur ?? 0, (v, fin) => p.mutate(el.id, (e) => {
      if (v > 0) e.blur = v
      else delete e.blur
    }, fin), undefined, { min: 0 }),
    mini(t('Behind'), el.backdropFilter ?? 0, (v, fin) => p.mutate(el.id, (e) => {
      if (v > 0) e.backdropFilter = v
      else delete e.backdropFilter
    }, fin), undefined, { min: 0 }),
  )
  grid.lastElementChild!.setAttribute('title', t('Blur behind'))
  editor.appendChild(grid)
}

const each = (p: PropsPanel, els: SlideElement[], fn: (e: SlideElement) => void, final: boolean) =>
  p.edit(() => {
    for (const item of els) {
      const live = p.store.element(item.id)
      if (live) fn(live)
    }
  }, final)

const multiKey = (els: SlideElement[], kind: string) => `${els.map((e) => e.id).sort().join(',')}:${kind}`
const firstSpec = (e: SlideElement): ShadowSpec | undefined => Array.isArray(e.shadow) ? e.shadow[0] : e.shadow

/** Shadow for a multi-selection: shared chip, presets, X/Y/Blur and colour. */
export function buildMultiShadow(p: PropsPanel, els: SlideElement[]) {
  const first = Object.keys(SHADOW_PRESETS)[0]
  const shadowed = els.filter((e) => !!firstSpec(e))
  const fxKey = multiKey(els, 'shadow')
  section(p, t('Shadow'), shadowed.length ? undefined
    : {
      add: true,
      hint: t('Add shadow'),
      run: () => {
        openFx.add(fxKey)
        each(p, els, (e) => {
          e.shadow = { ...SHADOW_PRESETS[first] }
          delete e.shadowHidden
          delete e.themeRefs?.shadow
        }, true)
      },
    })
  if (!shadowed.length) return
  const allSame = els.every((e) => JSON.stringify(e.shadow) === JSON.stringify(els[0].shadow))
  const current = allSame ? Object.entries(SHADOW_PRESETS).find(([, s]) => JSON.stringify(s) === JSON.stringify(els[0].shadow))?.[0] : undefined
  const bound0 = tokenName(els[0].themeRefs?.shadow)
  const bound = bound0 && els.every((e) => tokenName(e.themeRefs?.shadow) === bound0) ? bound0 : undefined
  const sh0 = firstSpec(shadowed[0])!
  const chipLabel = !allSame ? t('Mixed') : bound ?? (current ? `${t('Drop shadow')} · ${optLabel(current)}` : t('Drop shadow'))
  const allHidden = shadowed.every((e) => !!e.shadowHidden)
  const editor = effectChip(p, fxKey, chipLabel,
    (sw) => { sw.style.boxShadow = `${(sh0.x ?? 0) / 4}px ${(sh0.y ?? 0) / 4}px ${sh0.blur / 4}px ${sh0.color}` },
    {
      hidden: allHidden,
      toggle: () => each(p, els, (e) => { if (allHidden) delete e.shadowHidden; else e.shadowHidden = true }, true),
    },
    () => each(p, els, (e) => { delete e.shadow; delete e.shadowHidden; delete e.themeRefs?.shadow }, true),
    (by) => {
      const keys = Object.keys(SHADOW_PRESETS), i = current ? keys.indexOf(current) : -1
      const key = keys[i < 0 ? (by > 0 ? 0 : keys.length - 1) : (i + by + keys.length) % keys.length]
      each(p, els, (e) => { e.shadow = { ...SHADOW_PRESETS[key] }; delete e.themeRefs?.shadow }, true)
    })
  if (!editor) return
  const tiles = document.createElement('div')
  tiles.className = 'ed-shadow-tiles'
  tiles.setAttribute('role', 'radiogroup')
  tiles.setAttribute('aria-label', t('Shadow'))
  for (const [key, sh] of Object.entries(SHADOW_PRESETS)) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'ed-shadow-tile'
    b.setAttribute('role', 'radio')
    b.setAttribute('aria-checked', String(key === current))
    const swatch = document.createElement('span')
    swatch.className = 'ed-shadow-swatch'
    swatch.style.boxShadow = `${(sh.x ?? 0) / 4}px ${(sh.y ?? 0) / 4}px ${sh.blur / 4}px ${sh.color}`
    const name = document.createElement('span')
    name.textContent = optLabel(key)
    b.append(swatch, name)
    b.addEventListener('click', () => {
      endPreview()
      if (key !== current) each(p, els, (e) => { e.shadow = { ...SHADOW_PRESETS[key] }; delete e.themeRefs?.shadow }, true)
    })
    b.addEventListener('pointerenter', () => previewShadow(els, p.store.doc, SHADOW_PRESETS[key]))
    b.addEventListener('pointerleave', endPreview)
    tiles.appendChild(b)
  }
  roving(tiles, 'radio')
  editor.appendChild(tiles)

  const allHave = shadowed.length === els.length
  const setShadowAll = (patch: (cur: ShadowSpec, i: number) => Partial<ShadowSpec>, fin: boolean) =>
    each(p, els, (e) => {
      const i = els.findIndex((x) => x.id === e.id)
      if (Array.isArray(e.shadow) && e.shadow.length) {
        const arr = [...e.shadow]
        arr[0] = { ...arr[0], ...patch(arr[0], i) }
        e.shadow = arr
      } else {
        const base: ShadowSpec = e.shadow && !Array.isArray(e.shadow) ? e.shadow : { ...SHADOW_PRESETS[first] }
        e.shadow = { ...base, ...patch(base, i) }
      }
      delete e.themeRefs?.shadow
    }, fin)

  const shadowNum = (label: string, key: 'x' | 'y' | 'blur', icon?: string, min?: number) => {
    const defVal = key === 'blur' ? SHADOW_PRESETS[first].blur : (SHADOW_PRESETS[first][key] ?? 0)
    const vals = els.map((e) => {
      const s = firstSpec(e)
      return s ? (key === 'blur' ? s.blur : (s[key] ?? 0)) : NaN
    })
    const mixed = !allHave || vals.some((v) => Number.isNaN(v) || Math.abs(v - vals[0]) > 1e-9)
    const wrap = mini(label, mixed ? NaN : vals[0], (v, fin) => {
      const rel = !mixed ? null : fin ? relOf(input) : { op: '+' as const, x: v }
      setShadowAll((_cur, i) => {
        const raw = rel ? applyRel(rel, Number.isNaN(vals[i]) ? defVal : vals[i]) : v
        return { [key]: min !== undefined ? Math.max(raw, min) : raw }
      }, fin)
    }, icon, !mixed && min !== undefined ? { min } : undefined)
    const input = wrap.querySelector('input')!
    return wrap
  }

  const grid = document.createElement('div')
  grid.className = 'ed-grid3'
  grid.append(
    shadowNum(t('X'), 'x'),
    shadowNum(t('Y'), 'y'),
    shadowNum(t('Blur'), 'blur', ICONS.blur, 0),
  )
  editor.appendChild(grid)

  const colors = els.map((e) => firstSpec(e)?.color ?? '')
  const colorMixed = !allHave || colors.some((c) => c !== colors[0])
  const col = colorAlpha(p, sh0.color, (v, fin) => setShadowAll(() => ({ color: v }), fin))
  if (colorMixed) {
    col.classList.add('ed-color-mixed')
    const hex = col.querySelector<HTMLInputElement>('.ed-color-hex')
    if (hex) { hex.value = ''; hex.placeholder = t('Mixed') }
  }
  col.classList.add('ed-line')
  editor.appendChild(col)
}

/** Blur and backdrop blur for a multi-selection. */
export function buildMultiBlur(p: PropsPanel, els: SlideElement[]) {
  const blurred = els.filter((e) => !!(e.blur || e.backdropFilter))
  const fxKey = multiKey(els, 'blur')
  section(p, t('Blur'), blurred.length ? undefined
    : {
      add: true,
      hint: t('Add blur'),
      run: () => {
        openFx.add(fxKey)
        each(p, els, (e) => { e.blur = 4; delete e.blurHidden; delete e.themeRefs?.blur }, true)
      },
    })
  if (!blurred.length) return
  const blurs = els.map((e) => e.blur ?? 0)
  const behinds = els.map((e) => e.backdropFilter ?? 0)
  const blurMixed = blurs.some((v) => Math.abs(v - blurs[0]) > 1e-9)
  const behindMixed = behinds.some((v) => Math.abs(v - behinds[0]) > 1e-9)
  const label = blurMixed || behindMixed
    ? t('Mixed')
    : [blurs[0] ? `${t('Layer blur')} · ${blurs[0]}` : '', behinds[0] ? `${t('Blur behind')} · ${behinds[0]}` : ''].filter(Boolean).join(' · ')
  const allHidden = blurred.every((e) => !!e.blurHidden)
  const editor = effectChip(p, fxKey, label, (sw) => { sw.innerHTML = ICONS.blur },
    {
      hidden: allHidden,
      toggle: () => each(p, els, (e) => { if (allHidden) delete e.blurHidden; else e.blurHidden = true }, true),
    },
    () => each(p, els, (e) => { delete e.blur; delete e.backdropFilter; delete e.blurHidden; delete e.themeRefs?.blur }, true))
  if (!editor) return
  const blurField = (fieldLabel: string, key: 'blur' | 'backdropFilter', vals: number[], mixed: boolean) => {
    const wrap = mini(fieldLabel, mixed ? NaN : vals[0], (v, fin) => {
      const rel = !mixed ? null : fin ? relOf(input) : { op: '+' as const, x: v }
      each(p, els, (e) => {
        const i = els.findIndex((x) => x.id === e.id)
        const next = Math.max(rel ? applyRel(rel, vals[i]) : v, 0)
        if (next > 0) e[key] = next
        else delete e[key]
        if (key === 'blur') delete e.themeRefs?.blur
      }, fin)
    }, undefined, mixed ? undefined : { min: 0 })
    const input = wrap.querySelector('input')!
    return wrap
  }
  const grid = document.createElement('div')
  grid.className = 'ed-grid2'
  grid.append(
    blurField(t('Blur'), 'blur', blurs, blurMixed),
    blurField(t('Behind'), 'backdropFilter', behinds, behindMixed),
  )
  grid.lastElementChild!.setAttribute('title', t('Blur behind'))
  editor.appendChild(grid)
}
