// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The emoji UI: the picker (search, categories, the reader's frequently used),
// the :shortcode: list in a composer, the composer's emoji button, and the
// "who reacted" line on a reaction chip. view.ts hooks these in; what is an
// emoji and what a reaction may be stay in model.ts, the finding in
// emoji-find.ts.
//
// EVERYTHING DRAWN HERE THAT A PERSON WROTE is text: an emoji someone reacted
// with and every name are set with textContent, never as markup. The emoji
// themselves come from the system's font; nothing is fetched.

import { t } from './i18n.ts'
import { emojiIndex, findEmoji, shortcodeQuery, typedShortcode, whoReacted, type EmojiEntry } from './emoji-find.ts'
import './emoji.css'

export interface EmojiHost {
  docId(): string
  readOnly(): boolean
  /** an author id's display name, '' when nobody here knows it */
  nameOf(id: string): string
  self(): string
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const SMILE = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M7 12c1.5 2 4.5 2 6 0" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/><circle cx="7.5" cy="8" r="1" fill="currentColor"/><circle cx="12.5" cy="8" r="1" fill="currentColor"/></svg>'

/** each category's tab, in the table's order */
const CAT_ICONS = ['😀', '👋', '🐻', '🍔', '✈️', '⚽', '💡', '🔣', '🏁']

function catLabel(name: string): string {
  switch (name) {
    case 'Smileys & Emotion': return t('Smileys & Emotion')
    case 'People & Body': return t('People & Body')
    case 'Animals & Nature': return t('Animals & Nature')
    case 'Food & Drink': return t('Food & Drink')
    case 'Travel & Places': return t('Travel & Places')
    case 'Activities': return t('Activities')
    case 'Objects': return t('Objects')
    case 'Symbols': return t('Symbols')
    case 'Flags': return t('Flags')
    default: return name
  }
}

// ---- frequently used: the reader's, in this browser, by docId ----------------

const RECENT_KEY = (docId: string): string => `bento-talk:emoji:${docId}`
const RECENT_MAX = 24

function recentRead(docId: string): Array<[string, number, number]> {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY(docId)) ?? '[]') as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter((r): r is [string, number, number] =>
      Array.isArray(r) && typeof r[0] === 'string' && r[0].length <= 32 && typeof r[1] === 'number' && typeof r[2] === 'number')
  } catch { return [] }
}

/** The emoji this reader picked most in this talk, most first. */
export function frequent(docId: string, n = 16): string[] {
  return recentRead(docId)
    .sort((a, b) => b[1] - a[1] || b[2] - a[2])
    .slice(0, n)
    .map((r) => r[0])
}

export function rememberEmoji(docId: string, emoji: string): void {
  try {
    const list = recentRead(docId)
    const hit = list.find((r) => r[0] === emoji)
    if (hit) { hit[1]++; hit[2] = Date.now() } else list.push([emoji, 1, Date.now()])
    list.sort((a, b) => b[1] - a[1] || b[2] - a[2])
    localStorage.setItem(RECENT_KEY(docId), JSON.stringify(list.slice(0, RECENT_MAX)))
  } catch { /* storage refused: the picker simply remembers nothing */ }
}

// ---- the UI -------------------------------------------------------------------

export class EmojiUi {
  private host: EmojiHost
  private pop: { box: HTMLElement; anchor: HTMLElement; off: () => void } | null = null
  /** the open :shortcode: list */
  private ac: { input: HTMLTextAreaElement; box: HTMLElement; items: EmojiEntry[]; on: number } | null = null
  private tip: HTMLElement | null = null
  private tipFor: HTMLElement | null = null
  /** whether a composer's last change was a typed colon (beforeinput) */
  private typedColon = new WeakMap<HTMLTextAreaElement, boolean>()

  constructor(host: EmojiHost) { this.host = host }

  // ---- the picker -------------------------------------------------------------

  get isOpen(): boolean { return !!this.pop }

  /** Open the picker beside `anchor`; a second press on the same anchor shuts
   *  it. `onPick` gets one emoji from the table. */
  open(anchor: HTMLElement, onPick: (emoji: string) => void): void {
    if (this.pop?.anchor === anchor) { this.close(); return }
    this.close()
    const box = el('div', 'tk-emoji-pop')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-label', t('Emoji'))
    const search = el('input', 'tk-emoji-search')
    search.type = 'search'
    search.spellcheck = false
    search.placeholder = t('Search emoji')
    search.setAttribute('aria-label', t('Search emoji'))
    const tabs = el('div', 'tk-emoji-tabs')
    tabs.setAttribute('role', 'toolbar')
    const grid = el('div', 'tk-emoji-grid')
    const foot = el('div', 'tk-emoji-foot')
    const footEmoji = el('span', 'tk-emoji-foot-e')
    const footCode = el('span', 'tk-emoji-foot-c')
    foot.append(footEmoji, footCode)
    box.append(search, tabs, grid, foot)

    const docId = this.host.docId()
    // To the button it was opened from, before the picker goes. A message's own
    // buttons are drawn only while it has the focus: so the message first.
    const back = (): void => { anchor.closest<HTMLElement>('.tk-msg')?.focus({ preventScroll: true }); anchor.focus({ preventScroll: true }) }
    const pick = (emoji: string): void => {
      rememberEmoji(docId, emoji)
      back()
      this.close()
      onPick(emoji)
    }
    const button = (emoji: string, code: string): HTMLButtonElement => {
      const b = el('button', 'tk-emoji', emoji)
      b.type = 'button'
      b.title = code ? `:${code}:` : emoji
      b.setAttribute('aria-label', code ? code.replace(/_/g, ' ') : emoji)
      b.onclick = () => pick(emoji)
      b.onmouseenter = b.onfocus = () => { footEmoji.textContent = emoji; footCode.textContent = code ? `:${code}:` : '' }
      return b
    }
    const section = (label: string, items: Array<{ emoji: string; code: string }>, id: string): HTMLElement => {
      const s = el('section', 'tk-emoji-sec')
      s.dataset.cat = id
      s.appendChild(el('h3', 'tk-emoji-h', label))
      const g = el('div', 'tk-emoji-cells')
      for (const it of items) g.appendChild(button(it.emoji, it.code))
      s.appendChild(g)
      return s
    }
    const idx = emojiIndex()
    const all = (): void => {
      const secs: HTMLElement[] = []
      const freq = frequent(docId)
      if (freq.length) secs.push(section(t('Frequently used'), freq.map((e) => ({ emoji: e, code: idx.codeOf.get(e) ?? '' })), 'freq'))
      idx.cats.forEach((c, i) => secs.push(section(catLabel(c.name), c.items.map((e) => ({ emoji: e.emoji, code: e.codes[0] })), String(i))))
      grid.replaceChildren(...secs)
    }
    const tab = (icon: string, label: string, id: string): void => {
      const b = el('button', 'tk-emoji-tab', icon)
      b.type = 'button'
      b.title = label
      b.setAttribute('aria-label', label)
      b.onclick = () => {
        if (search.value) { search.value = ''; all() }
        grid.querySelector<HTMLElement>(`[data-cat="${id}"]`)?.scrollIntoView({ block: 'start' })
      }
      tabs.appendChild(b)
    }
    tab('🕘', t('Frequently used'), 'freq')
    idx.cats.forEach((c, i) => tab(CAT_ICONS[i] ?? '•', catLabel(c.name), String(i)))
    all()

    search.oninput = () => {
      const q = search.value.trim()
      if (!q) { all(); return }
      const hits = findEmoji(q, 240)
      if (!hits.length) { grid.replaceChildren(el('p', 'tk-emoji-none', t('No emoji found'))); return }
      grid.replaceChildren(section(t('Search results'), hits.map((e) => ({ emoji: e.emoji, code: e.codes[0] })), 'hits'))
    }
    search.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); grid.querySelector<HTMLButtonElement>('.tk-emoji')?.click() }
      else if (e.key === 'ArrowDown') { e.preventDefault(); grid.querySelector<HTMLButtonElement>('.tk-emoji')?.focus() }
    }
    grid.onkeydown = (e) => {
      const on = e.target as HTMLElement
      if (!on.classList.contains('tk-emoji')) return
      const cells = [...grid.querySelectorAll<HTMLElement>('.tk-emoji')]
      const i = cells.indexOf(on)
      const cols = Math.max(1, Math.round((on.parentElement?.clientWidth ?? 1) / Math.max(1, on.offsetWidth)))
      const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowDown' ? i + cols : e.key === 'ArrowUp' ? i - cols : -2
      if (to === -2) return
      e.preventDefault()
      if (to < 0) search.focus()
      else cells[Math.min(to, cells.length - 1)]?.focus()
    }
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); this.close() }
    })

    document.body.appendChild(box)
    this.place(box, anchor)
    const outside = (e: Event): void => {
      const n = e.target as Node
      if (!box.contains(n) && !anchor.contains(n)) this.close()
    }
    const replace = (): void => { if (this.pop?.box === box) this.place(box, anchor) }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', replace)
    this.pop = {
      box, anchor,
      off: () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', replace) },
    }
    anchor.setAttribute('aria-expanded', 'true')
    search.focus({ preventScroll: true })
  }

  close(): void {
    if (!this.pop) return
    this.pop.off()
    this.pop.box.remove()
    this.pop.anchor.setAttribute('aria-expanded', 'false')
    this.pop = null
  }

  /** Beside the anchor, above it when there is room, inside the window. A
   *  phone draws it as a sheet at the bottom (emoji.css). */
  private place(box: HTMLElement, anchor: HTMLElement): void {
    if (window.matchMedia('(max-width: 700px)').matches) { box.style.left = box.style.top = ''; return }
    const r = anchor.getBoundingClientRect()
    const w = box.offsetWidth, h = box.offsetHeight
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))
    const top = r.top - h - 6 >= 8 ? r.top - h - 6 : Math.min(r.bottom + 6, window.innerHeight - h - 8)
    box.style.left = `${Math.round(left)}px`
    box.style.top = `${Math.round(Math.max(8, top))}px`
  }

  // ---- the composer -----------------------------------------------------------

  /** An emoji button in a composer, before its send button: picks into the
   *  text at the caret. */
  composerButton(form: HTMLFormElement, input: HTMLTextAreaElement, idPrefix: string): HTMLButtonElement {
    const b = el('button', 'tk-btn tk-icon tk-emoji-btn')
    b.type = 'button'
    b.id = idPrefix + 'Emoji'
    b.innerHTML = SMILE // a constant
    b.setAttribute('aria-haspopup', 'dialog')
    b.setAttribute('aria-expanded', 'false')
    this.label(b)
    b.onclick = () => this.open(b, (emoji) => insertAt(input, emoji))
    // a whole :code: becomes its emoji only as its closing colon is typed, not
    // when a Backspace, a paste or an undo happens to leave one before the caret
    input.addEventListener('beforeinput', (e) => {
      this.typedColon.set(input, e.inputType === 'insertText' && !!e.data?.endsWith(':'))
    })
    const send = form.querySelector('button[type="submit"]')
    form.insertBefore(b, send)
    return b
  }

  /** Words on a composer button, again when the language changes. */
  label(b: HTMLElement): void {
    b.title = t('Emoji')
    b.setAttribute('aria-label', t('Emoji'))
  }

  /** Called as a composer's text changes: a whole `:code:` becomes its emoji;
   *  a colon and two characters open, refill or close the list. */
  input(input: HTMLTextAreaElement): void {
    if (this.host.readOnly()) { this.acClose(); return }
    const caret = input.selectionStart
    const before = input.value.slice(0, caret)
    const colon = this.typedColon.get(input) ?? false
    this.typedColon.delete(input)
    const typed = colon ? typedShortcode(before) : null
    if (typed) {
      this.acClose()
      const start = caret - typed.code.length - 2
      input.setRangeText(typed.emoji, start, caret, 'end')
      input.dispatchEvent(new Event('input')) // grow, draft: as if it had been typed
      return
    }
    const q = shortcodeQuery(before)
    const items = q ? rankFrequent(findEmoji(q, 40), frequent(this.host.docId())).slice(0, 8) : []
    if (!items.length) { this.acClose(); return }
    let box = this.ac?.input === input ? this.ac.box : null
    if (!box) {
      this.acClose()
      box = el('div', 'tk-mentions tk-shortcodes')
      box.setAttribute('role', 'listbox')
      box.setAttribute('aria-label', t('Emoji'))
      input.parentElement!.appendChild(box)
    }
    const on = Math.min(this.ac?.input === input ? this.ac.on : 0, items.length - 1)
    this.ac = { input, box, items, on }
    box.replaceChildren(...items.map((e, i) => {
      const b = el('button', 'tk-mention' + (i === on ? ' on' : ''))
      b.type = 'button'
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(i === on))
      b.appendChild(el('span', 'tk-shortcode-e', e.emoji))
      b.appendChild(el('span', '', `:${e.codes[0]}:`))
      b.onmousedown = (ev) => ev.preventDefault() // the composer keeps its focus
      b.onclick = () => this.acPick(i)
      return b
    }))
  }

  /** A key pressed in a composer while the list is open. True: it was the list's. */
  key(e: KeyboardEvent): boolean {
    const ac = this.ac
    if (!ac || e.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      ac.on = (ac.on + (e.key === 'ArrowDown' ? 1 : ac.items.length - 1)) % ac.items.length
      ;[...ac.box.children].forEach((b, i) => {
        b.classList.toggle('on', i === ac.on)
        b.setAttribute('aria-selected', String(i === ac.on))
      })
    } else if (e.key === 'Enter' || e.key === 'Tab') this.acPick(ac.on)
    else if (e.key === 'Escape') this.acClose()
    else return false
    e.preventDefault()
    return true
  }

  private acPick(i: number): void {
    const ac = this.ac
    const hit = ac?.items[i]
    if (!ac || !hit) return
    const { input } = ac
    const caret = input.selectionStart
    const start = input.value.lastIndexOf(':', caret - 1)
    this.acClose()
    if (start < 0) return
    rememberEmoji(this.host.docId(), hit.emoji)
    input.setRangeText(hit.emoji, start, caret, 'end')
    input.focus()
    input.dispatchEvent(new Event('input'))
  }

  acClose(): void {
    this.ac?.box.remove()
    this.ac = null
  }

  // ---- who reacted ------------------------------------------------------------

  /** Hovering, focusing, long-pressing or right-clicking a reaction chip says
   *  who chose it. */
  who(chip: HTMLElement, emoji: string, by: string[]): void {
    const text = (): string => whoReacted(by, emoji, (id) => this.host.nameOf(id), this.host.self(), {
      one: (a, e) => t('{name} reacted with {emoji}', { name: a, emoji: e }),
      two: (a, b, e) => t('{a} and {b} reacted with {emoji}', { a, b, emoji: e }),
      many: (a, b, n, e) => n === 1
        ? t('{a}, {b} and 1 other reacted with {emoji}', { a, b, emoji: e })
        : t('{a}, {b} and {n} others reacted with {emoji}', { a, b, n, emoji: e }),
      you: t('You'),
      someone: t('Someone'),
    })
    const show = (): void => this.showTip(chip, text())
    const hide = (): void => this.hideTip(chip)
    chip.addEventListener('mouseenter', show)
    chip.addEventListener('focus', show)
    chip.addEventListener('mouseleave', hide)
    chip.addEventListener('blur', hide)
    chip.addEventListener('contextmenu', (e) => { e.preventDefault(); show() })
    // a long press on a touch screen, where there is no hover
    let timer = 0
    let held = false
    chip.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return
      held = false
      clearTimeout(timer)
      timer = window.setTimeout(() => { held = true; show() }, 450)
    })
    const stop = (): void => clearTimeout(timer)
    chip.addEventListener('pointerup', stop)
    chip.addEventListener('pointercancel', stop)
    chip.addEventListener('pointerleave', stop)
    // the press that showed the names does not also toggle the reaction
    chip.addEventListener('click', (e) => { if (held) { held = false; e.preventDefault(); e.stopImmediatePropagation() } }, true)
    chip.setAttribute('aria-describedby', 'tkWho')
    chip.dataset.emoji = emoji
    // the row is drawn again when anyone reacts; a chip it threw away under
    // the pointer gets no mouseleave, so its words must not stay up
    queueMicrotask(() => { if (this.tipFor && !this.tipFor.isConnected) this.hideTip(this.tipFor) })
  }

  private showTip(chip: HTMLElement, text: string): void {
    let tip = this.tip
    if (!tip || !tip.isConnected) {
      tip = el('div', 'tk-who')
      tip.id = 'tkWho'
      tip.setAttribute('role', 'tooltip')
      document.body.appendChild(tip)
      this.tip = tip
    }
    tip.textContent = text
    tip.hidden = false
    this.tipFor = chip
    const r = chip.getBoundingClientRect()
    const w = tip.offsetWidth, h = tip.offsetHeight
    tip.style.left = `${Math.round(Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8)))}px`
    tip.style.top = `${Math.round(r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6)}px`
  }

  private hideTip(chip: HTMLElement): void {
    if (this.tip && this.tipFor === chip) { this.tip.hidden = true; this.tipFor = null }
  }
}

/** Put `text` at the caret, as if it had been typed. */
function insertAt(input: HTMLTextAreaElement, text: string): void {
  input.focus()
  input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
  input.dispatchEvent(new Event('input'))
}

/** The reader's frequently used first, then the search's order. */
function rankFrequent(hits: EmojiEntry[], freq: string[]): EmojiEntry[] {
  const at = (e: EmojiEntry): number => { const i = freq.indexOf(e.emoji); return i < 0 ? Infinity : i }
  return hits.map((e, i) => [e, i] as const).sort((a, b) => (at(a[0]) - at(b[0])) || a[1] - b[1]).map((x) => x[0])
}

