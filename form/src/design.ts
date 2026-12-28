// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The builder's Design panel: how the form looks to the people answering it
// (theme.ts), and whether it opens one question at a time.
//
// Rules this module holds:
//
//   1. EVERY CHANGE IS ONE COMMIT through the builder's change/edit, so ⌘Z
//      takes back exactly one choice. Dragging a colour picker previews live
//      and commits once, when the picker lets go.
//   2. THE THEME STYLES THE PREVIEW CARD ONLY. applyTheme() is given the
//      card's own root; the builder around it keeps the suite's palette.
//   3. A WARNING, NEVER A REFUSAL. A colour fill mode will not use is kept as
//      the owner chose it, and the panel says, in words and a ratio, why the
//      respondent will see the default instead (themecheck.ts).
//   4. NOTHING THE DOCUMENT HOLDS BECOMES MARKUP OR CSS. Titles and labels go
//      in by textContent; colours reach a style only through readTheme().

import { locale, t } from './i18n.ts'
import { ITEM_TYPES, THEME_CORNERS, THEME_FONTS, THEME_HEADERS, allItems, isHexColour, readTheme, type Item, type Theme } from './model.ts'
import { applyTheme, THEMES, themeName } from './theme.ts'
import { accentVerdict, backgroundVerdict, presetOf, withPreset, DEFAULT_ACCENT, DEFAULT_BACKGROUND, type Verdict } from './themecheck.ts'
import type { Store } from './store.ts'

type Control = HTMLInputElement | HTMLSelectElement | HTMLButtonElement

export interface DesignCtx {
  store: Store
  /** a change that redraws the builder, then focuses the control keyed `focus` */
  change: (fn: () => void, focus?: string) => void
  /** a change the panel already shows: no redraw */
  edit: (fn: () => void) => void
  /** register a control under a focus key (and disable it when read-only) */
  reg: <T extends Control>(el: T, key: string) => T
  /** run `fn` after every change the builder does not redraw for */
  soft: (fn: () => void) => void
}

let panels = 0

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const fontName = (v: string): string => {
  switch (v) {
    case 'serif': return t('Serif')
    case 'rounded': return t('Rounded')
    case 'mono': return t('Mono')
    default: return t('System')
  }
}
const cornerName = (v: string): string => {
  switch (v) {
    case 'square': return t('Square')
    case 'round': return t('Round')
    default: return t('Soft')
  }
}
const headerName = (v: string): string => {
  switch (v) {
    case 'solid': return t('Solid accent')
    case 'plain': return t('Plain')
    default: return t('Tinted')
  }
}

function ratioText(n: number): string {
  try {
    return new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.floor(n * 10) / 10)
  } catch {
    return (Math.floor(n * 10) / 10).toFixed(1)
  }
}

/** The words beside a colour: never the colour of the words alone (a mark too). */
function verdictText(v: Verdict): string {
  return v.ok
    ? t('AA ok ({ratio}:1)', { ratio: ratioText(v.ratio) })
    : t('Too low: {ratio}:1, needs {need}:1. Respondents see the default colour instead.', { ratio: ratioText(v.ratio), need: ratioText(v.need) })
}

export function designPanel(c: DesignCtx): HTMLElement {
  const { store } = c
  const pfx = `fmd${++panels}`
  const doc = store.doc
  const theme = (): Theme | undefined => store.doc.theme
  /** Set (or with undefined, remove) one field of the theme, keeping the rest. */
  const setField = (k: keyof Theme & string, v: string | undefined): void => {
    const th: Theme = { ...(store.doc.theme ?? {}) }
    if (v === undefined) delete th[k]
    else th[k] = v
    if (Object.keys(th).length) store.doc.theme = th
    else delete store.doc.theme
  }

  const sec = h('section', 'fm-build-settings fm-design')
  sec.dataset.design = ''
  const head = h('div', 'fm-design-head')
  head.append(h('h2', 'fm-build-h', t('Design')))
  const reset = c.reg(h('button', 'fm-btn fm-quiet', t('Reset theme to default')), 'design|reset')
  reset.type = 'button'
  reset.addEventListener('click', () => {
    if (store.doc.theme === undefined) return
    c.change(() => { delete store.doc.theme }, 'design|reset')
  })
  head.append(reset)
  sec.append(head)

  const body = h('div', 'fm-design-body')
  const controls = h('div', 'fm-design-controls')
  body.append(controls)
  sec.append(body)

  // ── the presets: one radiogroup, one tab stop, arrows move and choose
  const groupCap = h('span', 'fm-build-cap', t('Theme'))
  groupCap.id = `${pfx}-themes`
  const group = h('div', 'fm-design-swatches')
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-labelledby', groupCap.id)
  const current = presetOf(doc.theme)
  const choose = (id: string): void => {
    if (presetOf(store.doc.theme) === id) return
    c.change(() => { store.doc.theme = withPreset(store.doc.theme, id) }, `design|preset:${id}`)
  }
  const radios: HTMLButtonElement[] = []
  THEMES.forEach((p, i) => {
    const b = c.reg(h('button', 'fm-design-swatch'), `design|preset:${p.id}`)
    b.type = 'button'
    b.setAttribute('role', 'radio')
    const on = current === p.id
    b.setAttribute('aria-checked', String(on))
    b.tabIndex = on || (!current && i === 0) ? 0 : -1
    b.dataset.preset = p.id
    // the preset's own colours (this module's constants, never the document's)
    const chip = h('span', 'fm-design-chip')
    chip.setAttribute('aria-hidden', 'true')
    chip.style.background = p.theme.background ?? DEFAULT_BACKGROUND
    const dot = h('span', 'fm-design-dot')
    dot.style.background = p.theme.accent ?? DEFAULT_ACCENT
    chip.append(dot)
    const tick = h('span', 'fm-design-tick')
    tick.setAttribute('aria-hidden', 'true')
    b.append(chip, h('span', 'fm-design-swatch-name', themeName(p.id)), tick)
    b.addEventListener('click', () => choose(p.id))
    b.addEventListener('keydown', (e) => {
      // Alt+Left is the browser's Back, ⌘/Ctrl+arrows are the system's: not a choice
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const rtl = getComputedStyle(group).direction === 'rtl'
      let to = -1
      if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) to = (i + 1) % THEMES.length
      else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) to = (i - 1 + THEMES.length) % THEMES.length
      else if (e.key === 'Home') to = 0
      else if (e.key === 'End') to = THEMES.length - 1
      if (to < 0) return
      e.preventDefault()
      if (radios[to].disabled) return
      choose(THEMES[to].id)
      // a commit that did nothing (already chosen) still moves the focus
      radios[to].focus()
    })
    radios.push(b)
    group.append(b)
  })
  const groupWrap = h('div', 'fm-build-field fm-design-group')
  groupWrap.append(groupCap, group)
  controls.append(groupWrap)

  // ── the two colours: a picker, its hex, and what fill mode will make of it
  const refresh: Array<(th: Theme | undefined) => void> = []
  const colour = (key: 'accent' | 'background', label: string, hexLabel: string, fallback: string, verdict: (th: unknown) => Verdict | null): HTMLElement => {
    const wrap = h('div', 'fm-build-field fm-design-colour')
    const cap = h('span', 'fm-build-cap', label)
    cap.id = `${pfx}-${key}`
    const row = h('div', 'fm-design-colour-row')
    const pick = c.reg(h('input', 'fm-design-picker'), `design|${key}`)
    pick.type = 'color'
    pick.setAttribute('aria-labelledby', cap.id)
    const hex = c.reg(h('input', 'fm-input fm-design-hex'), `design|${key}-hex`)
    hex.type = 'text'
    hex.dir = 'ltr'
    hex.spellcheck = false
    hex.autocomplete = 'off'
    // room for a pasted value with a space either side; trimmed before it is read
    hex.maxLength = 9
    hex.placeholder = t('Default')
    hex.setAttribute('aria-label', hexLabel)
    const say = h('p', 'fm-design-verdict')
    say.id = `${pfx}-${key}-say`
    say.setAttribute('aria-live', 'polite')
    pick.setAttribute('aria-describedby', say.id)
    hex.setAttribute('aria-describedby', say.id)
    row.append(pick, hex)
    wrap.append(cap, row, say)

    // `say` is a live region: it is written only when what it says changes,
    // or a screen reader repeats the verdict on every keystroke elsewhere
    const tell = (state: string, text: string): void => {
      if (say.dataset.state !== state) say.dataset.state = state
      if (say.textContent !== text) say.textContent = text
      if (say.hidden !== !text) say.hidden = !text
    }
    const show = (th: Theme | undefined, typing = false): void => {
      const v = readTheme(th)[key]
      if (document.activeElement !== pick && pick.value !== (v ?? fallback)) pick.value = v ?? fallback
      if (!typing && document.activeElement !== hex) {
        if (hex.value !== (v ?? '')) hex.value = v ?? ''
        hex.removeAttribute('aria-invalid')
      }
      const vd = verdict(th)
      tell(vd ? (vd.ok ? 'ok' : 'low') : 'none', vd ? verdictText(vd) : '')
    }
    refresh.push((th) => show(th))
    // live while dragging; one commit when the picker lets go (rule 1)
    pick.addEventListener('input', () => {
      const th = { ...(store.doc.theme ?? {}), [key]: pick.value }
      hex.value = pick.value
      paint(th)
      for (const r of refresh) r(th)
    })
    pick.addEventListener('change', () => {
      if (readTheme(store.doc.theme)[key] === pick.value.toLowerCase()) return
      c.change(() => setField(key, pick.value.toLowerCase()), `design|${key}`)
    })
    hex.addEventListener('input', () => {
      let v = hex.value.trim()
      if (/^[0-9a-f]{6}$/i.test(v)) v = `#${v}`
      if (v === '') {
        hex.removeAttribute('aria-invalid')
        if (readTheme(store.doc.theme)[key] !== undefined || store.doc.theme?.[key] !== undefined) c.edit(() => setField(key, undefined))
        return
      }
      if (!isHexColour(v)) {
        hex.setAttribute('aria-invalid', 'true')
        tell('bad', t('Use #rrggbb, for example #0a6a94.'))
        return
      }
      hex.setAttribute('aria-invalid', 'false')
      v = v.toLowerCase()
      if (readTheme(store.doc.theme)[key] !== v) c.edit(() => setField(key, v))
      else show(store.doc.theme, true)
    })
    // a half-typed value is not kept: leaving the field shows what is stored
    hex.addEventListener('blur', () => show(store.doc.theme))
    return wrap
  }
  const colours = h('div', 'fm-design-row')
  colours.append(
    colour('accent', t('Accent colour'), t('Accent colour (hex)'), DEFAULT_ACCENT, accentVerdict),
    colour('background', t('Background colour'), t('Background colour (hex)'), DEFAULT_BACKGROUND, backgroundVerdict),
  )
  controls.append(colours)

  // ── font, corners, header: a select each, values are positions in the list
  const pickOne = (key: 'font' | 'corners' | 'header', label: string, list: readonly string[], name: (v: string) => string, fallback: string): HTMLElement => {
    const l = h('label', 'fm-build-field fm-build-narrow')
    const s = c.reg(h('select', 'fm-input'), `design|${key}`)
    list.forEach((v, i) => {
      const o = h('option', undefined, name(v))
      o.value = String(i)
      s.append(o)
    })
    const have = readTheme(doc.theme)[key] ?? fallback
    s.selectedIndex = Math.max(0, list.indexOf(have))
    s.addEventListener('change', () => {
      const v = list[s.selectedIndex]
      if (v === undefined || readTheme(store.doc.theme)[key] === v) return
      c.change(() => setField(key, v), `design|${key}`)
    })
    l.append(h('span', 'fm-build-cap', label), s)
    return l
  }
  const words = h('div', 'fm-design-row')
  words.append(
    pickOne('font', t('Font'), THEME_FONTS, fontName, 'system'),
    pickOne('corners', t('Corners'), THEME_CORNERS, cornerName, 'soft'),
    pickOne('header', t('Header'), THEME_HEADERS, headerName, 'tint'),
  )
  controls.append(words)

  // ── one question at a time
  const one = c.reg(h('input'), 'design|one')
  one.type = 'checkbox'
  one.checked = doc.settings?.oneAtATime === true
  const oneHelp = h('span', 'fm-design-help', t('Respondents see one question per screen, with Enter to go on. They can still switch to whole pages.'))
  oneHelp.id = `${pfx}-one-help`
  one.setAttribute('aria-describedby', oneHelp.id)
  one.addEventListener('change', () => c.edit(() => {
    const s = (store.doc.settings ??= {})
    if (one.checked) s.oneAtATime = true
    else delete s.oneAtATime
  }))
  const oneLabel = h('label', 'fm-build-check fm-design-one')
  oneLabel.append(one, h('span', undefined, t('One question at a time')))
  const oneWrap = h('div', 'fm-design-onewrap')
  oneWrap.append(oneLabel, oneHelp)
  controls.append(oneWrap)

  // ── the live preview: the form's title and first question, themed (rule 2)
  const fig = h('figure', 'fm-design-figure')
  const figCap = h('figcaption', 'fm-build-cap', t('Preview'))
  const pv = h('div', 'fm-design-pv')
  pv.dataset.designPreview = ''
  // a picture of the form, not a second form: nothing in it takes focus or is read twice
  pv.setAttribute('aria-hidden', 'true')
  pv.inert = true
  const pvHead = h('div', 'fm-design-pv-head')
  const pvTitle = h('div', 'fm-design-pv-title')
  pvTitle.dir = 'auto'
  pvHead.append(pvTitle)
  const pvBar = h('div', 'fm-design-pv-bar')
  pvBar.append(h('span', 'fm-design-pv-fill'))
  const pvCard = h('div', 'fm-design-pv-card')
  const pvLabel = h('div', 'fm-design-pv-label')
  pvLabel.dir = 'auto'
  const pvOpts = h('div', 'fm-design-pv-opts')
  const pvBtn = h('span', 'fm-design-pv-btn', t('Next'))
  pvCard.append(pvLabel, pvOpts)
  pv.append(pvHead, pvBar, pvCard, pvBtn)
  fig.append(figCap, pv)
  body.append(fig)

  const firstQuestion = (): Item | undefined =>
    allItems(store.doc).find((i) => (ITEM_TYPES as readonly string[]).includes(i.type) && i.type !== 'note')

  function paint(th: Theme | undefined): void {
    // as a reader in light mode sees it: the theme as written, and what the
    // verdicts beside the colours are about (a dark reader gets it lifted)
    applyTheme(pv, th ?? {}, 'light')
    const d = store.doc
    pvTitle.textContent = d.title.trim() || t('Untitled form')
    const q = firstQuestion()
    pvLabel.textContent = q?.label.trim() || t('A question')
    const opts = Array.isArray(q?.options) ? q.options.slice(0, 3) : []
    pvOpts.replaceChildren(...opts.map((o, i) => {
      const row = h('div', `fm-design-pv-opt${i === 0 ? ' fm-design-pv-on' : ''}`)
      row.append(h('span', 'fm-design-pv-radio'))
      const text = h('span', undefined, typeof o.label === 'string' ? o.label : '')
      text.dir = 'auto'
      row.append(text)
      return row
    }))
    if (!opts.length) pvOpts.append(h('div', 'fm-design-pv-field'))
  }

  const repaint = (): void => {
    paint(theme())
    for (const r of refresh) r(theme())
  }
  c.soft(() => {
    one.checked = store.doc.settings?.oneAtATime === true
    repaint()
  })
  return sec
}
