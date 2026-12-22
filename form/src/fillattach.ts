// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Fill mode's two controls that are not fields: a signature pad and a file
// picker. fill.ts makes the fieldset (its legend, help and error line) and
// hands it here.
//
// Rules this module holds:
//
//   1. THE KEYBOARD CAN ALWAYS SIGN. The pad takes a mouse, a finger or a pen
//      (pointer events); beside it, typing a name is a signature too, and the
//      one replaces the other. Clear empties both.
//   2. NOTHING IS PARSED AS MARKUP. The strokes are numbers set as path data
//      built by attach.ts; a typed name is textContent of an SVG text node; a
//      file's name is textContent.
//   3. A FILE IS JUDGED BEFORE IT IS READ. A type the question does not accept
//      or a size over its limit is refused at once and never read; only a file
//      that fits is read and becomes the answer.

import { t } from './i18n.ts'
import type { Answer, Item } from './model.ts'
import type { ProblemCode } from './contract.ts'
import {
  SIG_H, SIG_MAX_NAME, SIG_W, acceptList, acceptsFile, bytesToB64, cleanFileName, cleanMime, encodeFile, fileMax, parseSigPath, readFile, sigPath,
  typedName, typedSig, type Point, type Strokes,
} from './attach.ts'

const SVG = 'http://www.w3.org/2000/svg'

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): SVGElementTagNameMap[K] => {
  const e = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  return e
}

/** A byte count as a person reads it. */
export function sizeText(n: number): string {
  if (n < 1024) return t('{n} bytes', { n })
  return t('{n} KB', { n: (n / 1024).toLocaleString(undefined, { maximumFractionDigits: n < 10 * 1024 ? 1 : 0 }) })
}

/** The accepted types, as the question lists them. */
export const acceptText = (item: Item): string => acceptList(item).join(', ')

/** A signature drawn into an <svg> 600 x 200, for fill mode and the results.
 *  `strokes` come from parseSigPath or the pad, so they are numbers only. */
export function sigArt(strokes: Strokes | null, name: string | null): SVGSVGElement {
  const art = svg('svg', { viewBox: `0 0 ${SIG_W} ${SIG_H}`, class: 'fm-sig-art', 'aria-hidden': 'true', focusable: 'false' })
  const path = svg('path', { class: 'fm-sig-ink', d: strokes ? sigPath(strokes) : '' })
  art.append(path)
  if (name) {
    const text = svg('text', { class: 'fm-sig-typed', x: String(SIG_W / 2), y: '128', 'text-anchor': 'middle' })
    // a name is fitted to the box: by an estimate of its width in ems (a wide
    // character, CJK for one, is a whole em), and when even the smallest size
    // would not fit, squeezed into it
    let ems = 0
    for (const ch of name) ems += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\ud840-\ud8bf]/.test(ch) ? 1 : 0.55
    const room = SIG_W - 60
    const size = Math.max(18, Math.min(64, Math.floor(room / Math.max(1, ems))))
    text.setAttribute('font-size', String(size))
    if (ems * size > room) {
      text.setAttribute('textLength', String(room))
      text.setAttribute('lengthAdjust', 'spacingAndGlyphs')
    }
    text.textContent = name
    art.append(text)
  }
  return art
}

export interface AttachHost {
  item: Item
  /** the fieldset fill.ts made: legend, help and error line already in it */
  fs: HTMLFieldSetElement
  base: string
  label: string
  current: Answer | undefined
  set(v: Answer | undefined): void
  /** a file refused before it was read (null: no longer) */
  refuse(code: ProblemCode | null): void
  /** false once the form was cleared or taken down: what a slow read brings
   *  after that belongs to somebody who has gone */
  alive(): boolean
  /** a file is being read; resolves false when it could not be, true when it is
   *  in or no longer wanted. Next, Back and Submit wait for it. */
  reading(done: Promise<boolean>): void
}

export interface AttachControl {
  focus(): void
}

// ───────────────────────────────────────────────────────────────── signature

export function signatureControl(o: AttachHost): AttachControl {
  const { fs, base } = o
  const had = typeof o.current === 'string' ? o.current : ''
  let strokes: Strokes = parseSigPath(had) ?? []
  let name = typedName(had) ?? ''
  let pen: Point[] | null = null

  const pad = h('div', 'fm-sig-pad')
  pad.dataset.sigPad = ''
  const hint = h('p', 'fm-fill-help', t('Draw your signature in the box with a mouse, finger or pen, or type your name below.'))
  hint.id = `${base}-sighint`
  const line = h('div', 'fm-sig-line')
  line.setAttribute('aria-hidden', 'true')
  const status = h('p', 'fm-fill-sr')
  status.setAttribute('aria-live', 'polite')
  pad.append(line)

  const typed = h('input', 'fm-input fm-sig-name')
  typed.type = 'text'
  typed.id = `${base}-name`
  typed.dir = 'auto'
  typed.maxLength = SIG_MAX_NAME
  typed.autocomplete = 'off'
  typed.value = name
  typed.setAttribute('aria-describedby', hint.id)
  const typedLabel = h('label', 'fm-sig-name-label', t('Or type your full name to sign'))
  typedLabel.htmlFor = typed.id

  const clear = h('button', 'fm-btn fm-fill-clear', t('Clear signature'))
  clear.type = 'button'
  clear.setAttribute('aria-label', t('Clear signature: {label}', { label: o.label }))

  let art = sigArt(null, null)
  pad.prepend(art)
  const draw = (): void => {
    const next = sigArt(strokes.length || pen ? [...strokes, ...(pen ? [pen] : [])] : null, strokes.length ? null : name.trim() || null)
    art.replaceWith(next)
    art = next
    pad.classList.toggle('fm-sig-signed', strokes.length > 0 || !!name.trim())
    clear.disabled = !strokes.length && !name.trim()
  }
  const commit = (): void => {
    const path = sigPath(strokes)
    o.set(path ? path : name.trim() ? typedSig(name) : undefined)
  }

  const at = (e: PointerEvent): Point => {
    const r = pad.getBoundingClientRect()
    return [((e.clientX - r.left) / Math.max(1, r.width)) * SIG_W, ((e.clientY - r.top) / Math.max(1, r.height)) * SIG_H]
  }
  pad.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    try { pad.setPointerCapture(e.pointerId) } catch { /* a synthetic pointer has nothing to capture */ }
    // drawing replaces a typed name (rule 1)
    if (name) { name = ''; typed.value = '' }
    pen = [at(e)]
    draw()
  })
  pad.addEventListener('pointermove', (e) => {
    if (!pen) return
    const all = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    for (const c of all.length ? all : [e]) pen.push(at(c))
    draw()
  })
  const lift = (): void => {
    if (!pen) return
    strokes.push(pen)
    pen = null
    // what is kept is what the answer holds, so the pad shows exactly that
    strokes = parseSigPath(sigPath(strokes)) ?? []
    draw()
    commit()
    status.textContent = t('Signature drawn.')
  }
  pad.addEventListener('pointerup', lift)
  pad.addEventListener('pointercancel', lift)
  pad.addEventListener('lostpointercapture', lift)

  typed.addEventListener('input', () => {
    name = typed.value
    // typing a name replaces a drawing (rule 1)
    if (name.trim() && strokes.length) strokes = []
    draw()
    commit()
  })
  clear.addEventListener('click', () => {
    strokes = []
    name = ''
    typed.value = ''
    draw()
    commit()
    status.textContent = t('Signature cleared.')
    typed.focus()
  })

  const nameRow = h('div', 'fm-sig-type')
  nameRow.append(typedLabel, typed)
  const tools = h('div', 'fm-sig-tools')
  tools.append(clear)
  fs.append(hint, pad, tools, nameRow, status)
  draw()
  return { focus: () => typed.focus() }
}

// ───────────────────────────────────────────────────────────────── file

export function fileControl(o: AttachHost): AttachControl {
  const { fs, base, item } = o
  const input = h('input', 'fm-fill-file-input')
  input.type = 'file'
  input.id = `${base}-file`
  const list = acceptList(item)
  if (list.length) input.accept = list.join(',')
  input.setAttribute('aria-label', t('Choose a file: {label}', { label: o.label }))
  const pick = h('label', 'fm-btn fm-fill-file-pick')
  pick.htmlFor = input.id
  // the input carries the name; the label is only what is clicked
  pick.setAttribute('aria-hidden', 'true')

  const limits = h('p', 'fm-fill-help', list.length
    ? t('One file, up to {size}. Accepted: {types}.', { size: sizeText(fileMax(item)), types: acceptText(item) })
    : t('One file, up to {size}.', { size: sizeText(fileMax(item)) }))
  limits.id = `${base}-limits`
  input.setAttribute('aria-describedby', limits.id)

  const chip = h('div', 'fm-fill-file-chip')
  chip.dataset.fileChip = ''
  const status = h('p', 'fm-fill-sr')
  status.setAttribute('aria-live', 'polite')

  /** the latest pick: a slower earlier read never lands over it, and is let
   *  go of at once, so nothing waits for a file nobody is sending */
  let turn = 0
  let letGo: ((done: boolean) => void) | null = null
  const show = (): void => {
    const f = readFile(o.current)
    chip.replaceChildren()
    chip.hidden = !f
    pick.textContent = f ? t('Replace file…') : t('Choose a file…')
    if (!f) return
    const nameEl = h('span', 'fm-fill-file-name', f.name)
    nameEl.dir = 'auto'
    const remove = h('button', 'fm-btn fm-fill-file-remove', t('Remove'))
    remove.type = 'button'
    remove.setAttribute('aria-label', t('Remove {name}', { name: f.name }))
    remove.addEventListener('click', () => {
      o.current = undefined
      o.set(undefined)
      o.refuse(null)
      show()
      status.textContent = t('File removed.')
      input.focus()
    })
    chip.append(nameEl, h('span', 'fm-fill-file-size', sizeText(f.size)), remove)
  }

  input.addEventListener('change', () => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    // rule 3: judged before it is read
    // by the name and type it will be stored under: what the validator reads
    if (!acceptsFile(item, cleanFileName(file.name), cleanMime(file.type))) { o.refuse('fileType'); return }
    if (file.size > fileMax(item)) { o.refuse('fileTooLarge'); return }
    const mine = ++turn
    letGo?.(true)
    // said on the screen: on a phone, or from a synced folder, this can take a while
    const shown = h('span', 'fm-fill-file-name', t('Reading {name}…', { name: file.name }))
    shown.dir = 'auto'
    chip.replaceChildren(shown)
    chip.hidden = false
    const read = file.arrayBuffer().then((buf) => {
      if (mine !== turn || !o.alive()) return true
      const v = encodeFile({ name: file.name, type: file.type, size: buf.byteLength, data: bytesToB64(new Uint8Array(buf)) })
      o.refuse(null)
      o.current = v
      o.set(v)
      show()
      status.textContent = t('Attached {name}.', { name: file.name })
      return true
    }, () => {
      if (mine !== turn || !o.alive()) return true
      show()
      o.refuse('badFile')
      return false
    })
    o.reading(new Promise<boolean>((done) => { letGo = done; void read.then(done, () => done(false)) }))
  })

  const row = h('div', 'fm-fill-file')
  row.append(input, pick)
  fs.append(limits, row, chip, status)
  show()
  return { focus: () => input.focus() }
}
