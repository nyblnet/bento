// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Check accessibility (File ▸ Document, or ⌘K): the deck's findings from
 * a11y.ts in a pane over the canvas's top inline-end corner, grouped by
 * slide. A row takes you to what it is about (slide and selection); its
 * buttons fix it — each fix ONE store.commit, so one ⌘Z undoes it and a
 * shared deck sends ordinary ops. Read-only, the list stays and the buttons
 * go.
 *
 * Not a modal: the canvas keeps its keys and its clicks while the pane is
 * open, and the list follows the deck live (a fix, an undo, a remote edit).
 * Keys typed INSIDE the pane stay in the pane — an arrow there moves through
 * the list, never the selected element — except ⌘/Ctrl shortcuts (⌘Z works).
 *
 * Contrast is judged where the glyphs are: each text is rendered offscreen,
 * unturned, and its line boxes handed to contrast.ts — as the inspector's
 * own reading does on the canvas.
 *
 * Document content only ever reaches the DOM as textContent.
 */
import { checkDeck, readingOrderFix, deckDir, titleOf, slideNumber, type Env, type Finding, type FixKind } from '../a11y'
import type { Area } from './inspector/contrast'
import type { Slide, TextElement } from '../model'
import type { Store } from '../store'
import { fieldContext, renderElement, resolveFields } from '../render'
import { labelIn } from './layerrows'
import { ICONS } from '../icons'
import { t } from '../i18n'

export interface A11yDeps {
  store: Store
  /** the editor root: the pane mounts on its canvas area */
  root: HTMLElement
  /** the properties panel's host (.ed-props) */
  props: HTMLElement
  /** show the properties panel when it is collapsed */
  openRight: () => void
  /** the editor's own delete, with its cascades (frames, component mains) */
  deleteSelection: () => void
  toast: (message: string) => void
}

let open: { close: (restore: boolean) => void; shown: () => boolean } | null = null

/** Open the pane, or close it when it is open (one instance). */
export function openA11yCheck(deps: A11yDeps, opener?: HTMLElement | null): void {
  // a pane the editor's rebuild (a language switch) took away is closed, not toggled
  if (open && !open.shown()) open.close(false)
  if (open) { open.close(true); return }
  open = mount(deps, opener ?? null)
}

/** For the rules: a text's html with its fields resolved for its slide. */
const textFor = (store: Store) => (html: string, slide: Slide) => resolveFields(html, fieldContext(store.doc, slide))

/**
 * Glyph boxes of many texts in one layout: every text not yet measured is
 * rendered into one offscreen slide-sized host, unturned, and read back as
 * line boxes relative to its own box. Cached by what shapes its lines.
 */
function glyphMeter(store: Store) {
  const cache = new Map<string, Area[] | null>()
  const keyOf = (el: TextElement, slide: Slide) =>
    JSON.stringify([textFor(store)(el.html, slide), el.w, el.h, el.fontSize, el.fontFamily, el.fontWeight, el.lineHeight, el.letterSpacing, el.align, el.valign, el.placeholder, el.textStroke, el.boxPadding, el.boxStrokeWidth, el.boxStroke, store.doc.theme.fontFamily])
  const prime = () => {
    // bounded, but never below what this deck needs: a cap under the deck's own size would re-measure everything on every refresh
    let texts = 0
    for (const slide of store.doc.slides) for (const el of slide.elements) if (el.type === 'text') texts++
    if (cache.size > Math.max(4000, 2 * texts)) cache.clear()
    const todo: { key: string; el: TextElement; slide: Slide }[] = []
    const seen = new Set<string>()
    for (const slide of store.doc.slides) for (const el of slide.elements) {
      if (el.type !== 'text') continue
      const key = keyOf(el, slide)
      if (!cache.has(key) && !seen.has(key)) { seen.add(key); todo.push({ key, el, slide }) }
    }
    if (!todo.length) return
    const host = document.createElement('div')
    host.className = 'bento-slide'
    host.setAttribute('aria-hidden', 'true')
    host.style.cssText = `position:fixed;left:-100000px;top:0;width:${store.doc.size.width}px;height:${store.doc.size.height}px;visibility:hidden;contain:strict;pointer-events:none`
    const nodes = todo.map(({ el, slide }) => {
      const node = renderElement({ ...el, x: 0, y: 0, rotation: 0, opacity: 1, fx: undefined, shadow: undefined, blur: undefined }, store.doc, { hidePlaceholders: true, fields: fieldContext(store.doc, slide) })
      host.appendChild(node)
      return node
    })
    document.body.appendChild(host)
    try {
      const range = document.createRange()
      todo.forEach(({ key }, i) => {
        const node = nodes[i]
        const box = node.getBoundingClientRect()
        const rects: DOMRect[] = []
        const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue
          range.selectNodeContents(n)
          rects.push(...range.getClientRects())
        }
        const areas = rects.filter((r) => r.width > 0.5 && r.height > 0.5)
          .map((r) => ({ x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height }))
        cache.set(key, areas.length ? areas : null)
      })
    } finally {
      host.remove()
    }
  }
  const areas = (el: TextElement, slide: Slide): Area[] | null | undefined => {
    const a = cache.get(keyOf(el, slide))
    if (a === undefined) return undefined
    return a && a.map((r) => ({ x: el.x + r.x, y: el.y + r.y, w: r.w, h: r.h }))
  }
  return { prime, areas, clear: () => cache.clear() }
}

/** The row's sentence. English keys, translated here (never at module level). */
function message(f: Finding, store: Store): string {
  switch (f.rule) {
    case 'alt': return t('No alt text')
    case 'contrast': return `${t('Contrast {ratio}:1', { ratio: (f.ratio ?? 0).toFixed(2) })} · ${t('Fails')}`
    case 'title': return t('Slide has no title')
    case 'dup-title': return t('Same title as slide {n}', { n: slideNumber(store.doc, f.other ?? 0) })
    case 'small': return t('Text is very small')
    case 'order': return t('Read in a different order than shown')
    case 'empty': return t('Empty text box')
    case 'color-only': return t('Chart tells series apart by colour alone')
    case 'motion': return t('Moves without end')
    case 'autoplay': return t('Plays on its own without controls')
  }
}

function fixLabel(k: FixKind): string {
  switch (k) {
    case 'alt-field': return t('Add alt text')
    case 'decorative': return t('Mark decorative')
    case 'use-title': return t('Use as title')
    case 'order': return t('Fix order')
    case 'legend': return t('Add legend')
    case 'controls': return t('Show controls')
    case 'delete': return t('Delete')
  }
}

const LEVEL_CLASS = ['is-err', 'is-warn', 'is-tip'] as const

function mount(deps: A11yDeps, opener: HTMLElement | null) {
  const { store } = deps
  const meter = glyphMeter(store)
  const text = textFor(store)
  const env: Env = { text, areas: meter.areas }

  const pane = document.createElement('section')
  pane.className = 'ed-a11y-pane'
  pane.setAttribute('role', 'dialog')
  pane.setAttribute('aria-modal', 'false')
  const head = document.createElement('header')
  head.className = 'ed-a11y-head'
  const h = document.createElement('h2')
  h.id = 'ed-a11y-title'
  h.textContent = t('Check accessibility')
  pane.setAttribute('aria-labelledby', h.id)
  const count = document.createElement('span')
  count.className = 'ed-a11y-count'
  count.setAttribute('role', 'status')
  const x = document.createElement('button')
  x.type = 'button'
  x.className = 'ed-btn ed-a11y-x'
  x.innerHTML = ICONS.close
  x.setAttribute('aria-label', t('Hide'))
  x.title = t('Hide')
  x.addEventListener('click', () => close(true))
  head.append(h, count, x)
  const list = document.createElement('ul')
  list.className = 'ed-a11y-list'
  const none = document.createElement('p')
  none.className = 'ed-a11y-none'
  none.textContent = t('No issues found')
  pane.append(head, list, none)
  ;(deps.root.querySelector('.ed-canvas-wrap') ?? deps.root).appendChild(pane)

  let findings: Finding[] = []

  /** Take the slide, then select what the finding is about. */
  const go = (f: Finding): Slide | null => {
    const i = store.doc.slides.findIndex((s) => s.id === f.slideId)
    if (i < 0) return null
    store.goTo(i)
    const slide = store.doc.slides[i]
    const ids = f.ids ?? [f.elId ?? f.candidate]
    store.select(ids.filter((id): id is string => !!id && slide.elements.some((e) => e.id === id)))
    requestAnimationFrame(() => requestAnimationFrame(dodge))
    return slide
  }

  /**
   * Keep what a row selected in view: when the pane covers it, the pane moves
   * to the other corner (or, as a phone's bottom sheet, to the top) — the one
   * that covers less of it.
   */
  const dodge = () => {
    if (!pane.isConnected) return
    const nodes = store.selection.map((id) => deps.root.querySelector<HTMLElement>(`.ed-stage-scale [data-el-id="${CSS.escape(id)}"]`)).filter((n): n is HTMLElement => !!n)
    if (!nodes.length) return
    const rs = nodes.map((n) => n.getBoundingClientRect())
    const sel = { l: Math.min(...rs.map((r) => r.left)), t: Math.min(...rs.map((r) => r.top)), r: Math.max(...rs.map((r) => r.right)), b: Math.max(...rs.map((r) => r.bottom)) }
    const covered = () => {
      const p = pane.getBoundingClientRect()
      return Math.max(0, Math.min(p.right, sel.r) - Math.max(p.left, sel.l)) * Math.max(0, Math.min(p.bottom, sel.b) - Math.max(p.top, sel.t))
    }
    const here = covered()
    if (!here) return
    pane.classList.toggle('is-alt')
    if (covered() >= here) pane.classList.toggle('is-alt')
  }

  const fix = (f: Finding, kind: FixKind) => {
    if (store.readOnly) return
    const slide = go(f)
    if (!slide) return
    const el = () => store.slide.elements.find((e) => e.id === (f.elId ?? f.candidate))
    switch (kind) {
      case 'alt-field': revealAltField(deps); return
      case 'decorative': store.commit(() => {
        // a group's pictures all at once; one that has been described since keeps its words
        for (const e of store.slide.elements) if ((f.ids ?? [f.elId]).includes(e.id) && e.alt === undefined) e.alt = ''
      }); break
      case 'use-title': store.commit(() => { const e = el(); if (e && e.type === 'text') e.role = 'title' }); break
      case 'order': store.commit(() => {
        const next = readingOrderFix(store.slide, deckDir(store.doc), env)
        if (next) store.slide.elements = next
      }); break
      case 'legend': store.commit(() => { const e = el(); if (e?.type === 'chart') e.option.legend = { bottom: 0 } }); break
      case 'controls': store.commit(() => { const e = el(); if (e?.type === 'media') e.controls = true }); break
      case 'delete': deps.deleteSelection(); break
    }
    refresh()
  }

  /** Where focus is in the list, to find it again after a rebuild. */
  const spot = () => {
    const a = document.activeElement as HTMLElement | null
    if (!a || !list.contains(a)) return null
    const row = a.closest<HTMLElement>('[data-key]')
    const all = [...list.querySelectorAll<HTMLElement>('[data-key]')]
    return { key: row?.dataset.key, part: a.dataset.part, index: row ? all.indexOf(row) : -1 }
  }
  const restore = (s: ReturnType<typeof spot>) => {
    if (!s) return
    const rows = [...list.querySelectorAll<HTMLElement>('[data-key]')]
    const row = rows.find((r) => r.dataset.key === s.key)
    const target = row?.querySelector<HTMLElement>(`[data-part="${s.part}"]`) ?? row?.querySelector<HTMLElement>('[data-part="go"]')
      ?? rows[Math.min(Math.max(0, s.index), rows.length - 1)]?.querySelector<HTMLElement>('[data-part="go"]')
      ?? x
    target.focus({ preventScroll: false })
  }

  const markCurrent = () => {
    const cur = store.slide?.id
    const sel = new Set(store.selection)
    for (const row of list.querySelectorAll<HTMLElement>('.ed-a11y-row')) {
      row.classList.toggle('is-current', row.dataset.slide === cur && !!row.dataset.el && sel.has(row.dataset.el))
    }
    for (const g of list.querySelectorAll<HTMLElement>('.ed-a11y-group')) g.classList.toggle('is-current', g.dataset.slide === cur)
  }

  const render = () => {
    const at = spot()
    list.replaceChildren()
    const ro = store.readOnly
    let group: HTMLUListElement | null = null, groupSlide = ''
    for (const f of findings) {
      const slide = store.doc.slides[f.slideIndex]
      if (!slide) continue
      if (f.slideId !== groupSlide) {
        groupSlide = f.slideId
        const li = document.createElement('li')
        li.className = 'ed-a11y-group'
        li.dataset.slide = f.slideId
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'ed-a11y-slide'
        const title = titleOf(slide, text)
        // the sidebar's number; a state reads as the sidebar marks it (⤷ n, or its name)
        const num = slideNumber(store.doc, f.slideIndex)
        b.textContent = (slide.stateOf ? num : t('Slide {n}', { n: num })) + (title ? ` · ${title}` : '')
        b.addEventListener('click', () => { const i = store.doc.slides.findIndex((s) => s.id === f.slideId); if (i >= 0) { store.goTo(i); store.select([]) } })
        group = document.createElement('ul')
        li.append(b, group)
        list.appendChild(li)
      }
      const row = document.createElement('li')
      row.className = 'ed-a11y-row'
      row.dataset.key = f.key
      row.dataset.slide = f.slideId
      if (f.elId) row.dataset.el = f.elId
      const dot = document.createElement('span')
      dot.className = `ed-a11y-dot ${LEVEL_CLASS[f.level]}`
      dot.setAttribute('aria-hidden', 'true')
      const main = document.createElement('button')
      main.type = 'button'
      main.className = 'ed-a11y-go'
      main.dataset.part = 'go'
      const msg = document.createElement('span')
      msg.className = 'ed-a11y-msg'
      msg.textContent = message(f, store)
      main.appendChild(msg)
      const el = f.elId ? slide.elements.find((e) => e.id === f.elId) : undefined
      if (el) {
        const what = document.createElement('span')
        what.className = 'ed-a11y-what'
        const many = Math.max(f.ids?.length ?? 1, f.count ?? 1)
        what.textContent = many > 1 ? t('{n} elements', { n: many }) : labelIn(slide, el, t)
        main.appendChild(what)
      }
      main.addEventListener('click', () => go(f))
      row.append(dot, main)
      if (!ro && f.fixes.length) {
        const fixes = document.createElement('div')
        fixes.className = 'ed-a11y-fixes'
        for (const k of f.fixes) {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = 'ed-a11y-fix'
          b.dataset.part = k
          b.textContent = fixLabel(k)
          b.addEventListener('click', () => fix(f, k))
          fixes.appendChild(b)
        }
        row.appendChild(fixes)
      }
      group!.appendChild(row)
    }
    count.textContent = t('Issues: {n}', { n: findings.length })
    none.hidden = findings.length > 0
    list.hidden = findings.length === 0
    markCurrent()
    restore(at)
  }

  const refresh = () => {
    clearTimeout(timer)
    if (!pane.isConnected) { close(false); return } // the editor rebuilt its chrome (a language switch)
    meter.prime()
    findings = checkDeck(store.doc, env)
    render()
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 250) }
  const offs = [
    store.on('doc', soon),
    store.on('slides', soon),
    store.on('replace', () => { meter.clear(); soon() }),
    store.on('selection', markCurrent),
    store.on('current', markCurrent),
  ]

  // a face that arrives after the first measure moves the line boxes: measure again
  const refont = () => { meter.clear(); soon() }
  document.fonts?.addEventListener('loadingdone', refont)
  offs.push(() => document.fonts?.removeEventListener('loadingdone', refont))

  // Not a modal: a press anywhere outside the pane hands the keyboard back to
  // the editor (the canvas takes no focus of its own, so a button in the pane
  // would keep it, and the pane keeps its keys to itself).
  const release = (ev: Event) => {
    const a = document.activeElement
    if (a instanceof HTMLElement && pane.contains(a) && !pane.contains(ev.target as Node)) a.blur()
  }
  document.addEventListener('pointerdown', release, true)
  document.addEventListener('mousedown', release, true)
  offs.push(() => { document.removeEventListener('pointerdown', release, true); document.removeEventListener('mousedown', release, true) })

  pane.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault(); ev.stopPropagation()
      close(true)
      return
    }
    // ⌘/Ctrl shortcuts (undo, save, the palette) still reach the editor
    if (ev.metaKey || ev.ctrlKey) return
    ev.stopPropagation()
    const buttons = [...list.querySelectorAll<HTMLElement>('button')]
    const i = buttons.indexOf(document.activeElement as HTMLElement)
    const to = ev.key === 'ArrowDown' ? i + 1 : ev.key === 'ArrowUp' ? i - 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? buttons.length - 1 : null
    if (to === null || !buttons.length) return
    ev.preventDefault()
    buttons[i < 0 ? 0 : Math.max(0, Math.min(buttons.length - 1, to))].focus()
  })

  function close(restoreFocus: boolean) {
    clearTimeout(timer)
    offs.forEach((off) => off())
    pane.remove()
    if (open === handle) open = null
    if (restoreFocus && opener?.isConnected && opener !== document.body) opener.focus()
  }
  const handle = { close, shown: () => pane.isConnected }

  refresh()
  ;(list.querySelector<HTMLElement>('[data-part="go"]') ?? x).focus()
  return handle
}

/**
 * Add alt text: the inspector's own field (Format ▸ Export), shown and
 * focused — the panel opened if collapsed, the Format tab chosen, the Export
 * section unfolded. DOM only: the panel needs no API for it.
 */
function revealAltField(deps: A11yDeps) {
  const p = deps.props
  if (p.classList.contains('ed-collapsed')) deps.openRight()
  const attempt = (left: number) => requestAnimationFrame(() => {
    if (p.dataset.tab !== 'format') p.querySelector<HTMLElement>('.ed-tabs [role=tab]')?.click()
    const inp = p.querySelector<HTMLInputElement>('.ed-a11y-alt')
    if (!inp) {
      if (left > 0) attempt(left - 1)
      else deps.toast(t('Alternative text'))
      return
    }
    const body = inp.closest<HTMLElement>('.ed-section-body')
    const header = body?.previousElementSibling as HTMLElement | null
    if (body && header?.classList.contains('closed')) header.click()
    inp.focus({ preventScroll: true })
    inp.scrollIntoView({ block: 'nearest' })
  })
  attempt(10)
}
