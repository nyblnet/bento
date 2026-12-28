// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and replace across the deck: the bar (⌘F, ⌥⌘F / Ctrl+H). The search
// itself is findreplace.ts, DOM-free; this is the chrome around it.
//
// A floating bar at the top inline-end of the canvas, as in every editor that
// has one. Typing counts and highlights without moving you; Enter (or F3, or
// ⌘G while the bar has focus) walks the hits across slides, selecting the
// element, opening the notes for a notes hit. Replace walks first and only
// then replaces (Word's rule: you see what you change); Replace all is ONE
// store.commit, so one undo step and ordinary CRDT ops. Read-only viewers get
// Find without the Replace row.
//
// The query and the replacement live in memory only: a sealed deck's words
// must not reach localStorage. The three toggles (case, whole words, regex)
// are a viewer preference and are remembered.
//
// ⌘F while a text box or table cell is being edited: canvas.ts stops the
// keydown at the contenteditable, so the command list never sees it. A window
// CAPTURE listener takes exactly that case (a contenteditable inside the
// stage) and nothing else, so dialogs and fields keep the command list's rules.

import type { Store } from '../store'
import { t } from '../i18n'
import { lsJson, lsSetJson } from '../../../kernel/src/storage.ts'
import { MOD } from './commands'
import type { NotesPaneHandle } from './notespane'
import { slideNumber } from '../a11y'
import { HIT_CAP, compileQuery, fieldKey, findAll, findInPlain, replaceAll, replaceHit, type FindHit, type FindOpts } from '../findreplace'

/** ⌘F on a Mac (Ctrl+F there is the text fields' forward-character), Ctrl+F elsewhere */
export const isFindChord = (ev: KeyboardEvent) =>
  (MOD === '⌘' ? ev.metaKey : ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'f'
/** ⌥⌘F on a Mac (⌥ turns f into ƒ, so the physical key); Ctrl+H elsewhere,
 *  as Office and Google do. Never Ctrl+Alt+F: that is AltGr+F on many layouts. */
export const isReplaceChord = (ev: KeyboardEvent) => MOD === '⌘'
  ? ev.metaKey && ev.altKey && !ev.shiftKey && ev.code === 'KeyF'
  : ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey && ev.key.toLowerCase() === 'h'

export interface FindBar {
  open(o?: { replace?: boolean; seed?: string }): void
  close(): void
  readonly isOpen: boolean
}

const OPTS_KEY = 'bento-find-opts'
const svg = (d: string) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const ICON = {
  up: svg('<path d="m18 15-6-6-6 6"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  close: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  more: svg('<path d="m9 6 6 6-6 6"/>'),
}

/** a rendered text node run, for mapping a match back onto the canvas */
interface Run { node: Text; from: number }

export function mountFindBar(ctx: { store: Store; host: HTMLElement; notes: NotesPaneHandle; toast: (m: string) => void; signal: AbortSignal }): FindBar {
  const { store, host, notes, signal } = ctx
  const opts: FindOpts = { matchCase: false, wholeWord: false, regex: false, ...lsJson<Partial<FindOpts>>(OPTS_KEY, {}) }

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string) => { const n = document.createElement(tag); n.className = cls; return n }
  const iconBtn = (cls: string, icon: string, label: string) => {
    const b = el('button', `ed-find-btn ${cls}`)
    b.type = 'button'
    b.innerHTML = icon // a constant from this file, never document content
    b.setAttribute('aria-label', label)
    b.title = label
    return b
  }

  const bar = el('div', 'ed-find')
  bar.setAttribute('role', 'search')
  bar.setAttribute('aria-label', t('Find and replace'))
  bar.hidden = true

  // row 1: [›] [query] [count] [↑][↓] [Aa][ab][.*] [×]
  const row1 = el('div', 'ed-find-row')
  const expand = iconBtn('ed-find-expand', ICON.more, t('Replace'))
  expand.setAttribute('aria-expanded', 'false')
  const qWrap = el('div', 'ed-find-field')
  const q = el('input', 'ed-find-q')
  q.type = 'text'
  q.dir = 'auto'
  q.spellcheck = false
  q.autocomplete = 'off'
  q.placeholder = t('Find')
  q.setAttribute('aria-label', t('Find'))
  const count = el('span', 'ed-find-count')
  count.setAttribute('aria-live', 'polite')
  count.id = 'ed-find-count'
  q.setAttribute('aria-describedby', count.id)
  qWrap.append(q, count)
  const prevB = iconBtn('ed-find-prev', ICON.up, t('Previous'))
  const nextB = iconBtn('ed-find-next', ICON.down, t('Next'))
  const toggle = (cls: string, text: string, label: string, key: keyof FindOpts) => {
    const b = el('button', `ed-find-btn ed-find-opt ${cls}`)
    b.type = 'button'
    b.textContent = text
    b.setAttribute('aria-label', label)
    b.title = label
    const paint = () => b.setAttribute('aria-pressed', String(opts[key]))
    paint()
    b.addEventListener('click', () => {
      opts[key] = !opts[key]
      paint()
      lsSetJson(OPTS_KEY, opts)
      current = -1
      refresh()
    })
    return b
  }
  const caseB = toggle('ed-find-case', 'Aa', t('Match case'), 'matchCase')
  const wordB = toggle('ed-find-word', 'ab', t('Whole words'), 'wholeWord')
  const reB = toggle('ed-find-re', '.*', t('Use a regular expression'), 'regex')
  const opts1 = el('div', 'ed-find-opts')
  opts1.append(caseB, wordB, reB)
  const closeB = iconBtn('ed-find-close', ICON.close, t('Done'))
  // the buttons wrap as ONE cluster under the query when the canvas is narrow,
  // never one by one (a lone arrow or × on a line of its own)
  const tools1 = el('div', 'ed-find-tools')
  tools1.append(prevB, nextB, opts1, closeB)
  row1.append(expand, qWrap, tools1)

  // row 2: [replacement] [Replace] [Replace all]
  const row2 = el('div', 'ed-find-row ed-find-rrow')
  row2.hidden = true
  const r = el('input', 'ed-find-r')
  r.type = 'text'
  r.dir = 'auto'
  r.spellcheck = false
  r.autocomplete = 'off'
  r.placeholder = t('Replace with')
  r.setAttribute('aria-label', t('Replace with'))
  const oneB = el('button', 'ed-btn ed-find-one')
  oneB.type = 'button'
  oneB.textContent = t('Replace')
  const allB = el('button', 'ed-btn ed-find-all')
  allB.type = 'button'
  allB.textContent = t('Replace all')
  const tools2 = el('div', 'ed-find-tools')
  tools2.append(oneB, allB)
  row2.append(r, tools2)

  // where the current hit is: "Slide 3 · Speaker notes"
  const where = el('div', 'ed-find-where')

  bar.append(row1, row2, where)
  host.appendChild(bar)
  // the accessibility pane shares the corner and sits below this (styles.css)
  new ResizeObserver(() => { if (bar.offsetHeight) host.style.setProperty('--find-h', `${bar.offsetHeight}px`) }).observe(bar)

  // --- state ---------------------------------------------------------------
  let re: RegExp | null = null
  let hits: FindHit[] = []
  /** index into hits; -1 = none */
  let current = -1
  /** the current hit has been navigated to (Replace's first press only shows) */
  let shown = false
  /** a slide change we made ourselves, not the viewer */
  let steering = false
  let opener: HTMLElement | null = null
  /** the bar's last act changed the deck: ⌘Z here takes that back, not the field's typing */
  let deckUndo = false

  const slideIndex = (id: string) => store.doc.slides.findIndex((s) => s.id === id)
  const keyOf = (h: FindHit) => `${fieldKey(h.field)}#${h.ord}`

  const setReplaceRow = (on: boolean) => {
    const can = on && !store.readOnly
    row2.hidden = !can
    expand.setAttribute('aria-expanded', String(can))
    bar.classList.toggle('ed-find-replacing', can)
  }

  /** the first hit at or after the slide in front of the viewer */
  const nearest = () => {
    const at = store.currentIndex
    const i = hits.findIndex((h) => slideIndex(h.field.slideId) >= at)
    return i < 0 ? (hits.length ? 0 : -1) : i
  }

  const paintCount = (error: boolean) => {
    if (error) q.setAttribute('aria-invalid', 'true')
    else q.removeAttribute('aria-invalid')
    bar.classList.toggle('ed-find-miss', error || (!!re && !hits.length))
    const total = hits.length >= HIT_CAP ? `${HIT_CAP}+` : String(hits.length)
    count.textContent = error ? t('Not a valid pattern')
      : !re ? ''
      : !hits.length ? t('No results')
      : t('{n} of {total}', { n: current + 1, total })
    const none = !hits.length
    prevB.disabled = none
    nextB.disabled = none
    const writable = !store.readOnly
    const replaceable = hits.some((h) => h.replaceable)
    allB.disabled = !writable || !re || !replaceable
    oneB.disabled = !writable || !re || !replaceable
    setReplaceRow(expand.getAttribute('aria-expanded') === 'true')
    expand.hidden = store.readOnly
    paintWhere()
  }

  const paintWhere = () => {
    const h = hits[current]
    if (!h || !shown) { where.textContent = ''; where.hidden = true; return }
    const slide = store.doc.slides[slideIndex(h.field.slideId)]
    // the number the sidebar shows (`3·` unnumbered, `—` hidden and uncounted);
    // a state goes by its parent's
    const n = slideNumber(store.doc, slideIndex(slide?.stateOf ?? h.field.slideId))
    const parts = [t('Slide {n}', { n })]
    // a hidden slide has no number to be told apart by
    if ((slide?.stateOf || n === '—') && slide?.name) parts.push(slide.name)
    const k = h.field.kind
    if (k === 'notes') parts.push(t('Speaker notes'))
    else if (k === 'comment') parts.push(t('Comments'))
    else if (k === 'cell') parts.push(t('Table'))
    else if (k === 'chart') parts.push(t('Chart'))
    else if (k === 'code') parts.push(t('Code'))
    where.textContent = parts.join(' · ')
    where.hidden = false
  }

  /** Re-run the search. Keeps the current hit by identity when it survives. */
  const refresh = (keep?: string) => {
    const c = compileQuery(q.value, opts)
    re = c.re
    const was = keep ?? (hits[current] ? keyOf(hits[current]) : '')
    hits = re ? findAll(store.doc, re) : []
    const same = was ? hits.findIndex((h) => keyOf(h) === was) : -1
    if (same >= 0) current = same
    else { current = nearest(); shown = false }
    paintCount(c.error)
    paintHighlights()
  }

  let timer = 0
  const later = () => { if (!isOpen) return; clearTimeout(timer); timer = window.setTimeout(() => refresh(), 100) }

  // --- the canvas: selection, highlights ------------------------------------
  const hasHighlights = () => typeof Highlight === 'function' && typeof CSS !== 'undefined' && !!CSS.highlights

  const clearHighlights = () => {
    if (!hasHighlights()) return
    CSS.highlights.delete('bento-find')
    CSS.highlights.delete('bento-find-current')
  }

  /** The text nodes of a rendered box, and its visible text with a line
   *  break at every block edge — the same shape findreplace reads. */
  const textOf = (root: Element): { text: string; runs: Run[]; breaks: Set<number> } => {
    let text = ''
    const runs: Run[] = []
    const breaks = new Set<number>()
    const brk = () => { if (text && !breaks.has(text.length - 1)) { breaks.add(text.length); text += '\n' } }
    const walk = (n: Node) => {
      if (n.nodeType === Node.TEXT_NODE) { runs.push({ node: n as Text, from: text.length }); text += (n as Text).data; return }
      if (!(n instanceof Element)) return
      const block = /^(BR|DIV|P|LI|UL|OL|H[1-6])$/.test(n.tagName)
      if (block) brk()
      for (const c of n.childNodes) walk(c)
      if (block && n.tagName !== 'BR') brk()
    }
    walk(root)
    return { text, runs, breaks }
  }

  const rangeAt = (runs: Run[], start: number, end: number): Range | null => {
    const pos = (i: number, atEnd: boolean) => {
      for (const r of runs) {
        const len = r.node.data.length
        if (i > r.from + len || (i === r.from + len && !atEnd)) continue
        if (i >= r.from) return { node: r.node, off: i - r.from }
      }
      return null
    }
    const a = pos(start, false), b = pos(end, true)
    if (!a || !b) return null
    const range = document.createRange()
    range.setStart(a.node, a.off)
    range.setEnd(b.node, b.off)
    return range
  }

  /** the rendered box a hit lives in, on the stage (never a thumbnail) */
  const nodeFor = (h: FindHit): Element | null => {
    const f = h.field
    if (f.kind === 'notes' || f.kind === 'comment' || f.kind === 'chart') return null
    const box = host.querySelector(`.ed-stage-scale [data-el-id="${CSS.escape(f.elId)}"]`)
    if (!box) return null
    if (f.kind === 'cell') return box.querySelector(`td[data-r="${f.r}"][data-c="${f.c}"]`)
    return box.querySelector('.bento-text-inner')
  }

  /** the raw model text of a field, to tell whether the canvas shows it as written */
  const rawOf = (h: FindHit): string => {
    const f = h.field
    if (f.kind !== 'text' && f.kind !== 'cell') return ''
    const e = store.element(f.elId) as unknown as { html?: string; rows?: Array<{ cells: Array<{ html: string }> }> } | undefined
    return (f.kind === 'cell' ? e?.rows?.[f.r]?.cells?.[f.c]?.html : e?.html) ?? ''
  }

  const paintHighlights = () => {
    clearHighlights()
    if (!isOpen || !re || !hasHighlights()) return
    const here = store.slide?.id
    const all = new Highlight()
    const cur = new Highlight()
    // one field at a time: its hits on the visible slide
    const byField = new Map<string, FindHit[]>()
    for (const h of hits) {
      if (h.field.slideId !== here) continue
      const k = fieldKey(h.field)
      byField.set(k, [...(byField.get(k) ?? []), h])
    }
    for (const fh of byField.values()) {
      const node = nodeFor(fh[0])
      if (!node) continue
      // fields and formulas render as something else than the model holds:
      // the selection is the cue there, never a highlight in the wrong place
      if (/\{\{|\$|\\\(|\\\[/.test(rawOf(fh[0]))) continue
      const { text, runs, breaks } = textOf(node)
      const ms = findInPlain(text, re).filter((m) => { for (let i = m.start; i < m.end; i++) if (breaks.has(i)) return false; return true })
      if (ms.length !== fh.length) continue // the canvas is not showing what the model holds (yet)
      ms.forEach((m, i) => {
        const range = rangeAt(runs, m.start, m.end)
        if (!range) return
        if (shown && hits[current] === fh[i]) cur.add(range)
        else all.add(range)
      })
    }
    CSS.highlights.set('bento-find', all)
    CSS.highlights.set('bento-find-current', cur)
  }

  /** after the canvas has re-rendered for a slide or selection change */
  const afterPaint = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn))

  // --- walking ---------------------------------------------------------------
  const show = (i: number) => {
    const h = hits[i]
    if (!h) return
    current = i
    shown = true
    const idx = slideIndex(h.field.slideId)
    steering = true
    try {
      if (idx >= 0 && idx !== store.currentIndex) store.goTo(idx)
      const f = h.field
      if (f.kind === 'notes') {
        store.select([])
        // a textarea folds CRLF to LF, so its offsets run one short per CRLF before them
        const raw = store.doc.slides[idx]?.notes ?? ''
        const at = (n: number) => n - (raw.slice(0, n).match(/\r\n/g)?.length ?? 0)
        notes.reveal(at(h.start), at(h.end))
      }
      else if (f.kind === 'comment') store.select(f.elId && store.element(f.elId) ? [f.elId] : [])
      else store.select([f.elId])
    } finally { steering = false }
    paintCount(false)
    afterPaint(() => {
      paintHighlights()
      const node = nodeFor(h) ?? (h.field.kind !== 'notes' && 'elId' in h.field && h.field.elId
        ? host.querySelector(`.ed-stage-scale [data-el-id="${CSS.escape(h.field.elId)}"]`) : null)
      node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    })
  }

  const step = (dir: 1 | -1) => {
    clearTimeout(timer)
    refresh() // the query typed just now counts
    if (!hits.length) return
    if (current < 0) current = nearest()
    if (!shown && dir === 1) { show(current); return }
    show((current + dir + hits.length) % hits.length)
  }

  const replaceOne = () => {
    clearTimeout(timer)
    refresh()
    if (store.readOnly || !re || !hits.length) return
    // the first press shows what would change; only a shown hit is replaced
    let i = current
    if (!hits[i]?.replaceable) {
      const n = hits.findIndex((h, k) => k >= Math.max(i, 0) && h.replaceable)
      i = n >= 0 ? n : hits.findIndex((h) => h.replaceable)
      if (i < 0) return
      shown = false
    }
    if (!shown || i !== current) { show(i); return }
    const h = hits[i]
    const rx = re
    let put: number | null = null
    store.commit(() => { put = replaceHit(store.doc, h, rx, r.value, opts) })
    if (put !== null) deckUndo = true
    if (put === null) { refresh(); return }
    // on to the next hit, past the text just written (which may match again)
    const fk = fieldKey(h.field)
    refresh('')
    const after = h.start + (put as number)
    const next = hits.findIndex((x, k) => k >= i && !(fieldKey(x.field) === fk && x.start < after))
    if (next >= 0) show(next)
    else if (hits.length) show(0)
    else { shown = false; paintCount(false) }
  }

  const replaceEvery = () => {
    clearTimeout(timer)
    refresh()
    if (store.readOnly || !re) return
    const rx = re
    let n = 0
    store.commit(() => { n = replaceAll(store.doc, rx, r.value, opts) })
    if (n) deckUndo = true
    ctx.toast(t('Replaced: {n}', { n }))
    shown = false
    refresh('')
  }

  // --- open / close ----------------------------------------------------------
  let isOpen = false

  /** text selected where ⌘F was pressed, if it makes a sensible query */
  const selectedText = (): string => {
    const a = document.activeElement
    let s = ''
    if ((a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && !bar.contains(a)) {
      try { s = a.value.slice(a.selectionStart ?? 0, a.selectionEnd ?? 0) } catch { s = '' }
    } else {
      const sel = window.getSelection()
      const at = sel?.anchorNode
      if (sel && !sel.isCollapsed && at && (at instanceof Element ? at : at.parentElement)?.closest('.ed-stage-scale')) s = sel.toString()
    }
    return s && s.length <= 80 && !/\n/.test(s) ? s : ''
  }

  const open = (o: { replace?: boolean; seed?: string } = {}) => {
    const seed = o.seed ?? selectedText()
    if (!isOpen) {
      const a = document.activeElement
      opener = a instanceof HTMLElement && a !== document.body && !bar.contains(a) ? a : null
    }
    if (seed) q.value = seed
    if (o.replace) setReplaceRow(true)
    bar.hidden = false
    isOpen = true
    q.focus({ preventScroll: true })
    q.select()
    clearTimeout(timer)
    refresh()
  }

  const close = () => {
    if (!isOpen) return
    isOpen = false
    deckUndo = false
    clearTimeout(timer)
    bar.hidden = true
    clearHighlights()
    shown = false
    const back = opener
    opener = null
    // the element the caret came from, unless it is gone or was the box being edited
    if (back?.isConnected && !back.closest('.ed-stage-scale')) back.focus({ preventScroll: true })
    else if (bar.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
  }

  // --- wiring ----------------------------------------------------------------
  q.addEventListener('input', () => { current = -1; shown = false; deckUndo = false; later() })
  r.addEventListener('input', () => { deckUndo = false })
  prevB.addEventListener('click', () => step(-1))
  nextB.addEventListener('click', () => step(1))
  closeB.addEventListener('click', close)
  expand.addEventListener('click', () => {
    const on = expand.getAttribute('aria-expanded') !== 'true'
    setReplaceRow(on)
    if (on) r.focus({ preventScroll: true })
  })
  oneB.addEventListener('click', replaceOne)
  allB.addEventListener('click', replaceEvery)

  bar.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.keyCode === 229) return // Enter ends an IME composition
    const mod = ev.metaKey || ev.ctrlKey
    const own = () => { ev.preventDefault(); ev.stopPropagation() }
    if (ev.key === 'Escape') { own(); close(); return }
    if (ev.key === 'F3') { own(); step(ev.shiftKey ? -1 : 1); return }
    // ⌘G is Group on the canvas; inside the bar it is the browser's Find next
    if (mod && !ev.altKey && ev.key.toLowerCase() === 'g') { own(); step(ev.shiftKey ? -1 : 1); return }
    // ⌘Z right after a Replace takes the replace back; once the viewer types, it is the field's again
    if (mod && !ev.altKey && deckUndo && !store.readOnly) {
      const k = ev.key.toLowerCase()
      if (k === 'z' && !ev.shiftKey) { own(); store.undo(); return }
      if ((k === 'z' && ev.shiftKey) || k === 'y') { own(); store.redo(); return }
    }
    if (ev.key === 'Enter') {
      if (ev.target === q) { own(); step(ev.shiftKey ? -1 : 1); return }
      if (ev.target === r) { own(); if (mod) replaceEvery(); else replaceOne(); return }
    }
    // keys typed at a button here are not the canvas's tools (R, Delete…)
    if (!mod && !(ev.target instanceof HTMLInputElement)) ev.stopPropagation()
  })

  // ⌘F / ⌥⌘F while a box or a cell on the stage is being edited
  window.addEventListener('keydown', (ev) => {
    if (!isFindChord(ev) && !isReplaceChord(ev)) return
    const tg = ev.target
    if (!(tg instanceof Element) || !tg.closest('.ed-stage-scale') || !tg.closest('[contenteditable="true"]')) return
    ev.preventDefault()
    ev.stopPropagation()
    const seed = selectedText()
    open({ replace: isReplaceChord(ev), seed: seed || undefined })
  }, { capture: true, signal })

  const offs = [
    store.on('doc', later),
    store.on('current', () => {
      if (!isOpen) return
      if (!steering) { shown = false; current = -1 } // the viewer moved: count from where they are
      later()
    }),
  ]
  signal.addEventListener('abort', () => { offs.forEach((off) => off()); clearTimeout(timer); clearHighlights() }, { once: true })

  return { open, close, get isOpen() { return isOpen } }
}
