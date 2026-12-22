// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// MATHS, THE DOM HALF: a formula drawn, the `math` block, and the inline
// `$…$` chips an editable block shows. The pure half — where formulas are,
// the limits, the engine's output read back against an allowlist — is
// mathtex.ts, which this builds on and never bypasses.
//
// ————— NOTHING IS BUILT AS A STRING —————————————————————————————————————————
//
// Every node comes from createElementNS over the checked tree, every character
// from createTextNode. The engine's MathML never meets innerHTML here; a
// formula out of a mailed file can at most be a formula.
//
// ————— AN INLINE CHIP IS ITS SOURCE, DRAWN AS ITS FORMULA ————————————————————
//
// In an EDITABLE block, `$x^2$` is drawn as the formula — but the block's
// `innerHTML` is written to the model on every keystroke (editor.ts), and the
// caret offsets, the Enter split, the format bar and the calc ghost all count
// the host's TEXT. So a chip's light DOM is exactly the source text, `$x^2$`,
// inside a non-editable span, and the formula is drawn in the span's SHADOW
// root, which shows instead of its light children and never serializes:
//
//   · `textContent` is unchanged, so every offset the editor counts is right;
//   · `readInline` (tags.ts) unwraps the span, so the model never sees it;
//   · if a span ever did leak into `html`, sanitizeInline strips its class and
//     `contenteditable`, canonicalize drops the bare span, and the text is left
//     — it fails back to prose, the rule tags.ts set for its chips.
//
// Clicking a chip unfolds it back into text with the caret in it (the way
// Obsidian edits maths); leaving the block draws it again (`settleInline`).
// A reading view, print and the file-manager still are not editable, and get
// the MathML in the light DOM, which a still keeps.

import { texToTree, scanMath, mathEndingAt, escSource, unknownCommand, type MathTree, type MathResult } from './mathtex.ts'
import { TAG_CLASS, decorateTags, readInline } from './tags.ts'
import { textOf, sanitizeInline } from './sanitize.ts'
import { t } from './i18n'
import type { Block } from './model'

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'
const SVG_NS = 'http://www.w3.org/2000/svg'

/** class of an inline formula chip; `MATH_CHIP_D` marks a `$$…$$` one */
export const MATH_CHIP = 'sp-imath'
const MATH_CHIP_D = 'sp-imath-d'

/** The checked tree → DOM. Elements and attributes come only from the tree,
 *  which only holds what mathtex.ts's allowlist admitted. */
export function buildMath(tree: MathTree): Element {
  const el = document.createElementNS(tree.ns === 's' ? SVG_NS : MATHML_NS, tree.tag)
  for (const [k, v] of tree.attrs) el.setAttribute(k, v)
  for (const kid of tree.kids) el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : buildMath(kid))
  return el
}

/** A formula as a `<math>` element, or the reason it is not one. */
export function drawMath(src: string, display: boolean): { el: Element; unknown: boolean } | { why: string } {
  const r: MathResult = texToTree(src, display)
  return r.ok ? { el: buildMath(r.tree), unknown: r.unknown } : { why: r.why }
}

/** Why a formula did not render, in the reader's language. */
export function mathWhy(why: string): string {
  switch (why) {
    case 'too-long': return t('the formula is too long')
    case 'too-deep': return t('braces nested too deeply')
    case 'too-large': return t('the formula is too large')
    case 'unsafe': return t('the engine produced something unexpected')
    // the engine's own words — the unknown command (`\foo`) or a parser
    // message — exactly as slides shows them
    default: return why
  }
}

// ---- the math block -------------------------------------------------------------

/**
 * Fill a `math` block's element. Reading surfaces get the formula and nothing
 * else; the editor also gets the source field (a monospace `data-edit` seat,
 * so caret navigation, focus and the block keymap all find it) and the hint
 * line under it. The source field is always in the DOM and shown by CSS while
 * the block has focus (`:focus-within`), so arrowing into the block opens it.
 */
export function renderMathBlock(el: HTMLElement, b: Block, editable: boolean): void {
  const src = textOf(b.html ?? '')
  const view = document.createElement('div')
  view.className = 'sp-math-view'
  el.appendChild(view)
  paintMathView(view, src, editable)
  if (!editable) return

  const edit = document.createElement('div')
  edit.className = 'sp-math-edit'
  const code = document.createElement('code')
  code.className = 'sp-math-src'
  code.contentEditable = 'true'
  code.dataset.edit = b.id
  code.dir = 'ltr'
  code.spellcheck = false
  code.setAttribute('autocapitalize', 'off')
  code.setAttribute('aria-label', t('Equation source (TeX)'))
  code.dataset.ph = t('Type a TeX formula, like E = mc^2')
  code.textContent = src
  if (!src) code.dataset.empty = '1'
  const foot = document.createElement('div')
  foot.className = 'sp-math-foot'
  const hint = document.createElement('span')
  hint.className = 'sp-math-hint'
  hint.setAttribute('aria-live', 'polite')
  const keys = document.createElement('span')
  keys.className = 'sp-math-keys'
  keys.textContent = t('⇧↵ new line · ↵ done')
  foot.append(hint, keys)
  edit.append(code, foot)
  el.appendChild(edit)
  paintHint(hint, src)

  // a press on the formula opens its source, caret at the end
  view.addEventListener('mousedown', (e) => {
    e.preventDefault()
    code.focus()
    const r = document.createRange()
    r.selectNodeContents(code)
    r.collapse(false)
    const sel = getSelection()
    sel?.removeAllRanges()
    sel?.addRange(r)
  })
}

/** The rendered side of a math block: the formula, or its source as typed. */
function paintMathView(view: HTMLElement, src: string, editable: boolean): void {
  view.replaceChildren()
  view.classList.remove('sp-math-bad', 'sp-math-none')
  if (!src.trim()) {
    view.classList.add('sp-math-none')
    // the empty block says what it is in the editor; on paper it is nothing
    if (editable) view.textContent = t('Empty equation')
    return
  }
  const d = drawMath(src, true)
  if ('el' in d) { view.appendChild(d.el); return }
  // NEVER THROWS, NEVER BLANKS: the source exactly as typed, monospace, so a
  // reader still has the formula — the promise `$…$` makes in slides too
  view.classList.add('sp-math-bad')
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = src
  pre.appendChild(code)
  view.appendChild(pre)
}

function paintHint(hint: HTMLElement, src: string): void {
  let what = ''
  if (src.trim()) {
    const d = texToTree(src, true)
    if (!d.ok) what = mathWhy(d.why)
    else if (d.unknown) what = unknownCommand(src, true) ?? ''
  }
  hint.textContent = what ? t('Not rendered: {what}', { what }) : ''
  hint.hidden = !what
}

/**
 * The editor's wiring for a math block's source field, modelled on a code
 * block's (editor.ts wireCode): the model takes the field's TEXT, html-escaped,
 * through the store's typing run — one run, one undo step, one collaboration
 * text batch — and the formula above it redraws as you type.
 */
export function wireMathSource(
  host: HTMLElement,
  write: (html: string) => void,
  endRun: () => void,
  painting: () => boolean,
): void {
  const block = host.closest<HTMLElement>('.sp-b-math')
  const view = block?.querySelector<HTMLElement>(':scope > .sp-math-view')
  const hint = block?.querySelector<HTMLElement>('.sp-math-hint')
  let frame = 0
  const redraw = () => {
    frame = 0
    const src = host.textContent ?? ''
    if (view) paintMathView(view, src, true)
    if (hint) paintHint(hint, src)
  }
  host.addEventListener('input', () => {
    if (painting()) return
    const text = host.textContent ?? ''
    if (text) delete host.dataset.empty
    else host.dataset.empty = '1'
    write(escSource(text))
    if (!frame) frame = requestAnimationFrame(redraw)
  })
  // a source field holds TEXT: rich paste would put markup in the DOM that
  // `textContent` then flattens unpredictably, so it is inserted as text
  host.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain')
    if (text === undefined) return
    e.preventDefault()
    document.execCommand('insertText', false, text)
  })
  host.addEventListener('blur', () => {
    if (painting()) return
    endRun()
    if (frame) { cancelAnimationFrame(frame); redraw() }
  })
}

// ---- inline formulas ---------------------------------------------------------------

/** elements a formula is never looked for inside */
const SKIP = new Set(['A', 'CODE', 'SCRIPT', 'STYLE', 'TEXTAREA', 'PRE'])

/**
 * Draw every `$…$` and `$$…$$` in already-sanitized content as its formula,
 * in place. A token the engine refuses stays as the text it is. Idempotent: a
 * chip is never descended into.
 */
export function decorateMath(host: HTMLElement, editable: boolean): void {
  if (typeof document === 'undefined') return
  if ((host.textContent ?? '').indexOf('$') < 0) return
  const walk = (node: Node): void => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement
        if (!SKIP.has(el.tagName) && !el.classList.contains(MATH_CHIP) && el.namespaceURI !== MATHML_NS) walk(el)
        continue
      }
      if (child.nodeType !== Node.TEXT_NODE) continue
      const text = child.nodeValue ?? ''
      const hits = scanMath(text)
      if (!hits.length) continue
      const frag = document.createDocumentFragment()
      let cut = 0
      for (const h of hits) {
        const chip = mathChip(text.slice(h.at, h.end), h.src, h.display, editable)
        if (!chip) continue
        if (h.at > cut) frag.appendChild(document.createTextNode(text.slice(cut, h.at)))
        frag.appendChild(chip)
        cut = h.end
      }
      if (!cut) continue
      if (cut < text.length) frag.appendChild(document.createTextNode(text.slice(cut)))
      child.parentNode?.replaceChild(frag, child)
    }
  }
  walk(host)
}

/** One chip, or null when the formula does not render (it stays text). */
function mathChip(token: string, src: string, display: boolean, editable: boolean): HTMLElement | null {
  const d = drawMath(src, display)
  if (!('el' in d)) return null
  const chip = document.createElement('span')
  chip.className = display ? `${MATH_CHIP} ${MATH_CHIP_D}` : MATH_CHIP
  if (!editable) {
    chip.appendChild(d.el)
    return chip
  }
  chip.contentEditable = 'false'
  chip.textContent = token
  // the shadow root shows INSTEAD of the light text, and never serializes
  const shadow = chip.attachShadow({ mode: 'open' })
  shadow.appendChild(d.el)
  chip.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    unfold(chip, display ? 2 : 1)
  })
  return chip
}

/** A chip back into its text, the caret just inside the closing delimiter. */
function unfold(chip: HTMLElement, back: number): void {
  const host = chip.closest<HTMLElement>('[contenteditable="true"]')
  const text = document.createTextNode(chip.textContent ?? '')
  chip.replaceWith(text)
  host?.focus()
  const r = document.createRange()
  r.setStart(text, Math.max(0, text.length - back))
  r.collapse(true)
  const sel = getSelection()
  sel?.removeAllRanges()
  sel?.addRange(r)
}

/** Every chip under `root` back into the text it stands for. For a copy of an
 *  editable host about to become html (editor.ts splitAtCaret). */
export function unchip(root: ParentNode): void {
  for (const chip of [...root.querySelectorAll<HTMLElement>('.' + MATH_CHIP)]) {
    chip.replaceWith(document.createTextNode(chip.textContent ?? ''))
  }
}

/**
 * A copy or cut inside one line that holds a formula. The browser serializes
 * what is DRAWN, and a shadow host's light text is not: "Only $y^2$ here" went
 * on the clipboard as "Only  here", so cutting a line and pasting it lost the
 * formula. Its source goes instead, in both flavours. Returns whether it wrote.
 */
export function copyFormulas(e: ClipboardEvent, editable: boolean): boolean {
  const sel = getSelection()
  if (e.defaultPrevented || !e.clipboardData || !sel?.rangeCount || sel.isCollapsed) return false
  const r = sel.getRangeAt(0)
  const at = r.commonAncestorContainer
  if (!(at instanceof HTMLElement ? at : at.parentElement)?.closest('[data-edit],[data-cell]')) return false
  const box = document.createElement('div')
  box.append(r.cloneContents())
  if (!box.querySelector('.' + MATH_CHIP)) return false
  const html = readInline(box)
  e.preventDefault()
  e.clipboardData.setData('text/html', sanitizeInline(html))
  e.clipboardData.setData('text/plain', textOf(html.replace(/<br\s*\/?>/gi, '\n')).replace(/\u00a0/g, ' '))
  if (e.type === 'cut' && editable) document.execCommand('delete')
  return true
}

/**
 * Settle an editable host when the caret leaves it: take every chip apart —
 * formulas and tags — and draw both again from the text. Formulas FIRST,
 * because a tag chip is an element and would split a `$…$` that held one.
 * This is what editor.ts calls on blur, where it used to call redecorateTags.
 */
export function settleInline(host: HTMLElement): void {
  if (typeof document === 'undefined') return
  unchip(host)
  for (const chip of [...host.querySelectorAll('.' + TAG_CLASS)]) {
    while (chip.firstChild) chip.parentNode!.insertBefore(chip.firstChild, chip)
    chip.remove()
  }
  host.normalize()
  decorateMath(host, true)
  decorateTags(host)
}

/**
 * THE LIVE CONVERSION: a `$` just typed that closes a formula draws it at
 * once, caret after it — `$x^2$` becomes the formula on the keystroke that
 * finishes it. Nothing reaches the model: the chip's text is the text that
 * was typed. Returns whether it drew one.
 */
export function liveMath(host: HTMLElement, e: Event): boolean {
  const data = (e as InputEvent).data
  if (typeof data !== 'string' || !data.endsWith('$')) return false
  // never under an input method: rewriting the text it is composing breaks it
  if ((e as InputEvent).isComposing) return false
  const sel = getSelection()
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return false
  const node = sel.anchorNode
  if (!node || node.nodeType !== Node.TEXT_NODE || !host.contains(node)) return false
  for (let p = node.parentElement; p && p !== host; p = p.parentElement) {
    if (SKIP.has(p.tagName) || p.classList.contains(MATH_CHIP)) return false
  }
  const text = node.nodeValue ?? ''
  const hit = mathEndingAt(text, sel.anchorOffset)
  if (!hit) return false
  const chip = mathChip(text.slice(hit.at, hit.end), hit.src, false, true)
  if (!chip) return false
  const tail = (node as Text).splitText(hit.end)
  const mid = (node as Text).splitText(hit.at)
  mid.replaceWith(chip)
  const r = document.createRange()
  r.setStart(tail, 0)
  r.collapse(true)
  sel.removeAllRanges()
  sel.addRange(r)
  return true
}

/**
 * ⌘⇧E — Notion's shortcut for an inline equation. On a selection, the words
 * become `$words$` (typed through the engine, so the caret, the `input` event
 * and the typing run all follow, and it is one undo step); with nothing
 * selected, `$$` is typed with the caret between, ready for the formula.
 * A selection holding a `$` or a line break is refused: it cannot be one
 * formula. Returns whether it acted.
 */
export function wrapAsMath(host: HTMLElement, endRun: () => void): boolean {
  const sel = getSelection()
  if (!sel || !sel.rangeCount) return false
  const r = sel.getRangeAt(0)
  if (!host.contains(r.startContainer) || !host.contains(r.endContainer)) return false
  endRun()
  if (r.collapsed) {
    document.execCommand('insertText', false, '$$')
    const s2 = getSelection()
    if (s2?.anchorNode?.nodeType === Node.TEXT_NODE && s2.anchorOffset > 0) {
      const back = document.createRange()
      back.setStart(s2.anchorNode, s2.anchorOffset - 1)
      back.collapse(true)
      s2.removeAllRanges()
      s2.addRange(back)
    }
    return true
  }
  const raw = r.toString().replace(/\u00a0/g, ' ')
  const src = raw.trim()
  if (!src || /[$\n]/.test(src) || src.length > 1000) return false
  const lead = raw.slice(0, raw.indexOf(src))
  const trail = raw.slice(raw.indexOf(src) + src.length)
  // the formula ends the first insertion, so the live conversion draws it on
  // that `input` event; the space the selection carried goes in after it
  document.execCommand('insertText', false, `${lead}$${src}$`)
  if (trail) document.execCommand('insertText', false, trail)
  endRun()
  return true
}
