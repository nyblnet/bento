// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The builder: the owner's editor for the questions, the logic and the quiz.
//
// Laid out as slides is: an outline of pages and questions on the start side
// (slides' slide list), the form itself in the middle as the respondent will
// see it (slides' canvas), and an inspector on the end side with Question |
// Logic | Form tabs (slides' Format | Animate | Interact). The insert tools
// sit in the app bar. Selection is viewer state and never enters the file.
// The selected card edits in place; the others are pictures of themselves,
// each one button that selects it.
//
// Rules this module holds:
//
//   1. EVERY EDIT GOES THROUGH store.commit, so there is one undo stack.
//   2. TYPING NEVER LOSES THE CARET. A text edit commits on `input` and the
//      resulting 'doc' event runs only the "soft" updaters (names, numbers,
//      lint), which touch nothing the person is typing in. A structural
//      change (add, remove, move, retype, undo) redraws the column and puts
//      focus back on the same control, found by its key.
//   3. IDS NEVER CHANGE WHEN A LABEL DOES. Answers are keyed by item and
//      option id; only Duplicate mints new ones.
//   4. NOTHING IS PARSED AS MARKUP: textContent, value and setAttribute only.
//   5. CONDITIONS ARE DATA and may only name an EARLIER question.

import { t } from './i18n.ts'
import {
  HAS_OPTIONS, ITEM_TYPES, OPTION_TYPES, OTHER_ID, OTHER_TYPES, MAX_ITEMS, MAX_LABEL, MAX_OPTIONS, MAX_PAGES, MAX_TEXT_ANSWER,
  RATING_DEFAULT_MAX, RATING_MAX_MAX, RATING_MIN_MAX, allItems, newItem, uid,
  type Cond, type CondOp, type Item, type ItemType, type Option, type Page, type ShowIf,
} from './model.ts'
import { hasOther, lint, ratingMax } from './logic.ts'
import type { BuilderOpts, Lint, Unmount } from './contract.ts'
import { glyph } from './icons.ts'
import { duplicate, duplicateItems, duplicatePage, deleteItems, inFormOrder, itemsFromOutline, moveToPage, pasteOptions, setRequired } from './ops.ts'
import { isOutline, parseList, parseOutline } from './outline.ts'
import { composing, first, openContextMenu, openTypeMenu } from './quickmenu.ts'
import { createPanel, type Panel } from '../../kernel/src/ui/panel.ts'
import { createMenu, type Menu } from '../../kernel/src/ui/menu.ts'
import { attachTooltip } from '../../kernel/src/ui/tooltip.ts'
import '../../kernel/src/ui/panel.css'
import '../../kernel/src/ui/tooltip.css'
import './builder.css'
import './fastbuild.css'

const SCALE_MIN = 0
const SCALE_MAX = 10
const NAME_MAX = 60

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement

/** What the inspector is showing: the whole form, one page, or one item. */
type Sel = { kind: 'form' } | { kind: 'page'; id: string } | { kind: 'item'; id: string }
type InspTab = 'question' | 'logic' | 'form'

const isKnown = (item: Item): boolean => (ITEM_TYPES as readonly string[]).includes(item.type)
const isQuestion = (item: Item): boolean => isKnown(item) && item.type !== 'note'

/** The types a quiz can grade. An order, a grid, an address or a consent box
 *  has no right answer to key in, so the quiz editor is not offered there. */
const GRADED: readonly ItemType[] = ['text', 'paragraph', 'choice', 'multi', 'dropdown', 'scale', 'number', 'date', 'yesno', 'rating']

const parseNum = (s: string): number | undefined => {
  if (s.trim() === '') return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

/** The operators that make sense for a question of this type. */
function opsFor(item: Item | undefined): CondOp[] {
  switch (item?.type) {
    case 'choice': case 'dropdown': return ['is', 'isNot', 'answered', 'empty']
    case 'multi': return ['has', 'answered', 'empty']
    case 'number': case 'scale': return ['is', 'isNot', 'lt', 'gt', 'answered', 'empty']
    // `has` and the comparisons mean nothing for free text or a date in logic.ts
    case 'text': case 'paragraph': case 'date': return ['is', 'isNot', 'answered', 'empty']
    case 'yesno': return ['is', 'isNot', 'answered', 'empty']
    case 'rating': return ['is', 'lt', 'gt', 'answered', 'empty']
    // a ranking, a grid, a time, an address or a consent box: answered or not
    default: return ['answered', 'empty']
  }
}

/** Change a question's type, keeping what still applies (label, help,
 *  required) and dropping the fields the new type has no use for. */
function retype(item: Item, type: ItemType): void {
  const was = item.type
  if (was === type) return
  item.type = type
  const optionsBefore = OPTION_TYPES.includes(was)
  // a list of options stays a list of options: a choice turned into a ranking keeps what was typed
  if (HAS_OPTIONS.includes(type)) {
    if (!Array.isArray(item.options) || !item.options.length) item.options = newItem(type).options
  } else {
    delete item.options
  }
  // a key of option ids stays right between option types; anything else was text
  if (OPTION_TYPES.includes(type) ? !optionsBefore : optionsBefore) delete item.correct
  if (type === 'matrix') {
    if (!Array.isArray(item.rows) || !item.rows.length) item.rows = newItem(type).rows
  } else {
    delete item.rows
    delete item.multiple
  }
  if (!OTHER_TYPES.includes(type)) delete item.other
  // a number's range, a scale's ends and a rating's top share two fields and mean different things
  delete item.min
  delete item.max
  if (type === 'scale') { item.min = 1; item.max = 5 }
  if (type === 'rating') item.max = RATING_DEFAULT_MAX
  if (type !== 'scale' && type !== 'rating') { delete item.minLabel; delete item.maxLabel }
  if (type !== 'text' && type !== 'paragraph') delete item.maxLength
  if (type === 'note') delete item.required
  if (!GRADED.includes(type)) { delete item.points; delete item.correct }
}

export function mountBuilder(root: HTMLElement, o: BuilderOpts): Unmount {
  const store = o.store
  /** true while one of this view's own text edits is being committed */
  let own = false
  /** the control a structural change wants focused after the redraw */
  let wantFocus: string | null = null
  let keys = new Map<string, Control>()
  let soft: Array<() => void> = []
  let growers: HTMLTextAreaElement[] = []
  let num = new Map<string, number>()
  let dis = store.readOnly
  /** the outline's rows, by `row:<id>`, for focus after a redraw */
  let rowEls = new Map<string, HTMLElement>()
  /** tooltips and menus drawn by the last render, undone by the next */
  let tips: Array<() => void> = []
  let toolTips: Array<() => void> = []
  let menus: Menu[] = []
  // A first item selected, so a fresh form opens on something to edit.
  const firstItem = allItems(store.doc)[0]
  let sel: Sel = firstItem ? { kind: 'item', id: firstItem.id } : { kind: 'form' }
  /** Items picked together in the outline (Ctrl/Cmd-click, Shift-click,
   *  Shift+Arrow). Viewer state, like `sel`, which stays its anchor. Two or
   *  more make the bulk bar appear. */
  let multi = new Set<string>()
  /** closes the "/" type menu, while one is open */
  let closeQuick: (() => void) | null = null
  /** when the keyboard last opened a context menu: the browser may follow
   *  Shift+F10 with a contextmenu event of its own */
  let kbdMenuAt = 0
  let tab: InspTab = sel.kind === 'form' ? 'form' : 'question'

  // ───────────────────────────────────────────────────────────── commits

  /** A change to the shape of the form: redraws. */
  const change = (fn: () => void, focus?: string): void => {
    if (focus) wantFocus = focus
    store.commit(fn)
    // the redraw has used it; a commit that was refused must not leave it behind
    wantFocus = null
  }
  /** A change the DOM already shows (typed text, a ticked box): no redraw. */
  const edit = (fn: () => void): void => {
    own = true
    try { store.commit(fn) } finally { own = false }
  }

  // ───────────────────────────────────────────────────────────── naming

  function renumber(): void {
    num = new Map()
    let n = 0
    for (const item of allItems(store.doc)) if (isQuestion(item)) num.set(item.id, ++n)
  }

  const kindOf = (item: Item): string =>
    !isKnown(item) ? t('Unknown item') : item.type === 'note' ? t('Text block') : t('Question {n}', { n: num.get(item.id) ?? 0 })

  /** What a question is called in a button's name and in a warning. */
  function nameOf(item: Item): string {
    const label = item.label.trim().replace(/\s+/g, ' ')
    if (!label) return kindOf(item)
    return label.length > NAME_MAX ? `${label.slice(0, NAME_MAX)}…` : label
  }

  const typeName = (type: string): string => {
    switch (type) {
      case 'text': return t('Short answer')
      case 'paragraph': return t('Paragraph')
      case 'choice': return t('Multiple choice')
      case 'multi': return t('Checkboxes')
      case 'dropdown': return t('Dropdown')
      case 'scale': return t('Scale')
      case 'number': return t('Number')
      case 'date': return t('Date')
      case 'yesno': return t('Yes / No')
      case 'rating': return t('Rating')
      case 'ranking': return t('Ranking')
      case 'matrix': return t('Grid')
      case 'time': return t('Time')
      case 'email': return t('Email')
      case 'url': return t('Web address')
      case 'phone': return t('Phone')
      case 'consent': return t('Consent')
      case 'note': return t('Text block')
      default: return t('Unknown type')
    }
  }

  const opName = (op: string): string => {
    switch (op) {
      case 'is': return t('is')
      case 'isNot': return t('is not')
      case 'has': return t('includes')
      case 'lt': return t('is less than')
      case 'gt': return t('is more than')
      case 'answered': return t('is answered')
      case 'empty': return t('is not answered')
      default: return op
    }
  }

  // ───────────────────────────────────────────────────────────── controls

  function reg<T extends Control>(el: T, key: string): T {
    el.dataset.k = key
    keys.set(key, el)
    if (dis) el.disabled = true
    return el
  }

  const setAttr = (el: HTMLElement, name: string, value: string): void => {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }
  const setText = (el: HTMLElement, value: string): void => {
    if (el.textContent !== value) el.textContent = value
  }

  /** A button. `aria` is re-read on every soft update, so a name that quotes
   *  a question's label follows that label as it is typed. */
  function button(key: string, text: string, onClick: () => void, aria?: () => string, cls = ''): HTMLButtonElement {
    const b = reg(h('button', `fm-btn ${cls}`.trim(), text), key)
    b.type = 'button'
    b.addEventListener('click', onClick)
    if (aria) soft.push(() => setAttr(b, 'aria-label', aria()))
    return b
  }

  /** An icon button: its name is the tooltip and the accessible name. */
  function iconButton(key: string, icon: string, tip: string, onClick: () => void, aria?: () => string, cls = ''): HTMLButtonElement {
    const b = reg(h('button', `fmb-icon-btn ${cls}`.trim()), key)
    b.type = 'button'
    b.append(glyph(icon, 16))
    b.setAttribute('aria-label', tip)
    b.addEventListener('click', onClick)
    if (aria) soft.push(() => setAttr(b, 'aria-label', aria()))
    tips.push(attachTooltip(b, tip))
    return b
  }

  function field(label: string, control: HTMLElement, cls = ''): HTMLLabelElement {
    const l = h('label', `fm-build-field ${cls}`.trim())
    l.append(h('span', 'fm-build-cap', label), control)
    return l
  }

  function textInput(key: string, value: string, onInput: (v: string) => void, max = MAX_LABEL): HTMLInputElement {
    const i = reg(h('input', 'fm-input'), key)
    i.type = 'text'
    i.dir = 'auto'
    i.maxLength = max
    i.value = value
    i.addEventListener('input', () => onInput(i.value))
    return i
  }

  const grow = (ta: HTMLTextAreaElement): void => {
    ta.style.height = 'auto'
    // zero while the tab is hidden: leave the stylesheet's height alone then
    if (ta.scrollHeight) ta.style.height = `${ta.scrollHeight + 2}px`
  }

  function textArea(key: string, value: string, onInput: (v: string) => void): HTMLTextAreaElement {
    const ta = reg(h('textarea', 'fm-input fm-build-grow'), key)
    ta.rows = 1
    ta.dir = 'auto'
    ta.maxLength = MAX_LABEL
    ta.value = value
    ta.addEventListener('input', () => { grow(ta); onInput(ta.value) })
    growers.push(ta)
    return ta
  }

  function numInput(key: string, value: number | undefined, onInput: (v: number | undefined) => void): HTMLInputElement {
    const i = reg(h('input', 'fm-input fm-build-num-in'), key)
    i.type = 'number'
    i.inputMode = 'decimal'
    i.step = 'any'
    i.value = typeof value === 'number' ? String(value) : ''
    i.addEventListener('input', () => onInput(parseNum(i.value)))
    return i
  }

  function checkbox(key: string, label: string, checked: boolean, onChange: (v: boolean) => void): HTMLLabelElement {
    const i = reg(h('input'), key)
    i.type = 'checkbox'
    i.checked = checked
    i.addEventListener('change', () => onChange(i.checked))
    const l = h('label', 'fm-build-check')
    l.append(i, h('span', undefined, label))
    return l
  }

  /** A select whose values are positions in `opts`: document ids and labels
   *  never become attribute values that something could match on. */
  function select(key: string, opts: string[], current: number, onChange: (index: number) => void): HTMLSelectElement {
    const s = reg(h('select', 'fm-input'), key)
    opts.forEach((text, i) => {
      const e = h('option', undefined, text)
      e.value = String(i)
      s.append(e)
    })
    s.selectedIndex = current
    s.addEventListener('change', () => onChange(s.selectedIndex))
    return s
  }

  // ───────────────────────────────────────────────────────────── lint

  function lintText(l: Lint): string {
    const doc = store.doc
    if (l.code === 'noQuestions') return t('This form has no questions yet')
    const item = l.item ? allItems(doc).find((i) => i.id === l.item) : undefined
    const pageAt = l.item ? doc.pages.findIndex((p) => p.id === l.item) : -1
    const name = item ? nameOf(item) : pageAt >= 0 ? t('Page {n}', { n: pageAt + 1 }) : t('A question')
    switch (l.code) {
      case 'noLabel': return item ? t('{kind} has no label', { kind: kindOf(item) }) : t('{name} has no label', { name })
      case 'fewOptions':
        return item?.type === 'matrix' ? t('{name} needs at least two columns', { name }) : t('{name} needs at least two options', { name })
      case 'noRows': return t('{name} needs at least one row', { name })
      case 'condMissing': return t('{name} depends on a question that no longer exists', { name })
      case 'condLater': return t('{name} depends on a question that comes after it', { name })
      default: return t('{name} needs attention', { name })
    }
  }

  // ───────────────────────────────────────────────────────────── conditions

  /**
   * The "show only if" editor of an item or a page. `order` is every question
   * in form order and `upTo` how many of them come before this holder: only
   * those are offered (rule 5).
   */
  function condEditor(scope: string, holder: Item | Page, isPage: boolean, order: Item[], upTo: number): HTMLElement | null {
    const all = Array.isArray(holder.showIf?.all) ? holder.showIf.all : []
    const any = Array.isArray(holder.showIf?.any) ? holder.showIf.any : []
    // A document from another tool may use both lists. This editor edits one;
    // the other is kept as it is and said to exist.
    const mixed = all.length > 0 && any.length > 0
    const mode: 'all' | 'any' = !all.length && any.length ? 'any' : 'all'
    const rows = mode === 'any' ? any : all
    if (!rows.length && !upTo) return null

    const put = (next: Cond[], m: 'all' | 'any'): void => {
      const s: ShowIf = {}
      if (next.length) s[m] = next
      if (mixed && m === 'all') s.any = any
      if (s.all || s.any) holder.showIf = s
      else delete holder.showIf
    }

    const box = h('div', 'fm-build-cond')
    const addKey = `${scope}|cond:add`
    const add = (): void => {
      const q = order[upTo - 1]
      if (!q) return
      change(() => put([...rows, { q: q.id, op: opsFor(q)[0] }], mode), `${scope}|cond:${rows.length}:q`)
    }

    if (!rows.length) {
      box.append(button(addKey, isPage ? t('Show this page only if…') : t('Show this question only if…'), add,
        isPage ? undefined : () => t('Show only if…: {name}', { name: nameOf(holder as Item) }), 'fm-quiet'))
      return box
    }

    const head = h('div', 'fm-build-cond-head')
    head.append(h('span', 'fm-build-cap', isPage ? t('Show this page only if') : t('Show this question only if')))
    const modeSel = select(`${scope}|cond:mode`, [t('all of these are true'), t('any of these is true')], mode === 'any' ? 1 : 0,
      (i) => change(() => put(rows, i === 1 ? 'any' : 'all')))
    modeSel.setAttribute('aria-label', t('How the conditions combine'))
    if (mixed) modeSel.disabled = true
    head.append(modeSel)
    box.append(head)

    rows.forEach((cond, ri) => {
      const k = `${scope}|cond:${ri}`
      const row = h('div', 'fm-build-cond-row')
      row.setAttribute('role', 'group')
      row.setAttribute('aria-label', t('Condition {n}', { n: ri + 1 }))

      const at = order.findIndex((q) => q.id === cond.q)
      const offered = at >= 0 && at < upTo
      const target = at >= 0 ? order[at] : undefined
      const qText = (q: Item): string => `${num.get(q.id) ?? ''}. ${nameOf(q)}`
      const qNames = order.slice(0, upTo).map(qText)
      // a condition on a missing or later question is shown for what it is, not silently repointed
      if (!offered) qNames.push(at >= 0 ? t('(a later question)') : t('(a missing question)'))
      const qSel = select(`${k}:q`, qNames, offered ? at : upTo, (i) => {
        const q = order[i]
        if (!q || i >= upTo) return
        change(() => {
          cond.q = q.id
          if (!opsFor(q).includes(cond.op)) cond.op = opsFor(q)[0]
          delete cond.v
        })
      })
      qSel.setAttribute('aria-label', t('Question'))
      soft.push(() => { for (let i = 0; i < upTo; i++) if (qSel.options[i]) setText(qSel.options[i], qText(order[i])) })

      const ops = opsFor(offered ? target : undefined)
      if (!ops.includes(cond.op)) ops.unshift(cond.op)
      const opSel = select(`${k}:op`, ops.map(opName), ops.indexOf(cond.op), (i) => change(() => {
        cond.op = ops[i]
        if (cond.op === 'answered' || cond.op === 'empty') delete cond.v
      }))
      opSel.setAttribute('aria-label', t('Comparison'))
      row.append(qSel, opSel)

      if (cond.op !== 'answered' && cond.op !== 'empty') {
        const valueName = t('Value')
        if (target && OPTION_TYPES.includes(target.type)) {
          // "Other" can be tested like any option; its id is the reserved one
          const opts: Option[] = [...(target.options ?? []), ...(hasOther(target) ? [{ id: OTHER_ID, label: t('Other') }] : [])]
          const cur = opts.findIndex((x) => x.id === cond.v)
          const vSel = select(`${k}:v`, [t('Choose…'), ...opts.map((x) => x.label)], cur + 1, (i) => edit(() => {
            if (i > 0 && opts[i - 1]) cond.v = opts[i - 1].id
            else delete cond.v
          }))
          vSel.setAttribute('aria-label', valueName)
          soft.push(() => opts.forEach((x, i) => { if (vSel.options[i + 1]) setText(vSel.options[i + 1], x.label) }))
          row.append(vSel)
        } else if (target?.type === 'yesno') {
          const values = ['yes', 'no']
          const vSel = select(`${k}:v`, [t('Choose…'), t('Yes'), t('No')], values.indexOf(String(cond.v)) + 1, (i) => edit(() => {
            if (i > 0) cond.v = values[i - 1]
            else delete cond.v
          }))
          vSel.setAttribute('aria-label', valueName)
          row.append(vSel)
        } else if (target && (target.type === 'number' || target.type === 'scale' || target.type === 'rating')) {
          const v = numInput(`${k}:v`, typeof cond.v === 'number' ? cond.v : parseNum(String(cond.v ?? '')), (n) => edit(() => {
            if (n === undefined) delete cond.v
            else cond.v = n
          }))
          v.setAttribute('aria-label', valueName)
          row.append(v)
        } else {
          const v = textInput(`${k}:v`, cond.v === undefined ? '' : String(cond.v), (s) => edit(() => {
            if (s === '') delete cond.v
            else cond.v = s
          }))
          if (target?.type === 'date') { v.type = 'date'; v.removeAttribute('dir') }
          v.setAttribute('aria-label', valueName)
          row.append(v)
        }
      }

      row.append(iconButton(`${k}:del`, 'close', t('Remove'), () => {
        const next = rows.filter((_, i) => i !== ri)
        change(() => put(next, mode), next.length ? `${scope}|cond:${Math.min(ri, next.length - 1)}:q` : addKey)
      }, () => t('Remove condition {n}', { n: ri + 1 })))
      box.append(row)
    })

    if (mixed) {
      box.append(h('p', 'fm-build-hint', t('and at least one of {n} further conditions that were set outside this editor', { n: any.length })))
    }
    const more = button(addKey, t('Add condition'), add, undefined, 'fm-quiet')
    if (!upTo) more.disabled = true
    box.append(more)
    return box
  }

  // ───────────────────────────────────────────────────────────── a question

  type ListKind = 'option' | 'row' | 'column'

  /** The sentences of one list editor. Whole sentences per kind: a word
   *  spliced into a shared sentence does not survive translation. */
  function listWords(kind: ListKind): {
    group: string; one(n: number): string; up(label: string): string; down(label: string): string
    remove(label: string): string; add: string; addTo(name: string): string
  } {
    if (kind === 'row') {
      return {
        group: t('Rows'), one: (n) => t('Row {n}', { n }),
        up: (label) => t('Move row up: {label}', { label }), down: (label) => t('Move row down: {label}', { label }),
        remove: (label) => t('Remove row: {label}', { label }), add: t('Add row'), addTo: (name) => t('Add row: {name}', { name }),
      }
    }
    if (kind === 'column') {
      return {
        group: t('Columns'), one: (n) => t('Column {n}', { n }),
        up: (label) => t('Move column up: {label}', { label }), down: (label) => t('Move column down: {label}', { label }),
        remove: (label) => t('Remove column: {label}', { label }), add: t('Add column'), addTo: (name) => t('Add column: {name}', { name }),
      }
    }
    return {
      group: t('Options'), one: (n) => t('Option {n}', { n }),
      up: (label) => t('Move option up: {label}', { label }), down: (label) => t('Move option down: {label}', { label }),
      remove: (label) => t('Remove option: {label}', { label }), add: t('Add option'), addTo: (name) => t('Add option: {name}', { name }),
    }
  }

  /** The editor of `item.options` (options, or a grid's columns) or of
   *  `item.rows`. Ids are minted once and never follow a label (rule 3). */
  function listEditor(item: Item, key: 'options' | 'rows', kind: ListKind, quiz: boolean): HTMLElement {
    const w = listWords(kind)
    const tag = key === 'rows' ? 'row' : 'opt'
    const box = h('div', 'fm-build-opts')
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', w.group)
    // a grid shows two lists, so each says which it is
    if (kind !== 'option') box.append(h('span', 'fm-build-cap', w.group))
    const opts: Option[] = (Array.isArray(item[key]) ? item[key] : []) as Option[]
    const optName = (i: number): string => opts[i].label.trim() || w.one(i + 1)
    const addKey = `${item.id}|add${tag}`

    opts.forEach((opt, i) => {
      const k = `${item.id}|${tag}:${opt.id}`
      const row = h('div', 'fm-build-opt')
      if (quiz) {
        const correct = checkbox(`${k}:correct`, t('Correct'), !!item.correct?.includes(opt.id), (on) => edit(() => {
          const set = new Set(Array.isArray(item.correct) ? item.correct : [])
          if (on) set.add(opt.id)
          else set.delete(opt.id)
          // kept in option order, so the key reads the same however it was ticked
          const next = opts.filter((x) => set.has(x.id)).map((x) => x.id)
          if (next.length) item.correct = next
          else delete item.correct
        }))
        const input = correct.querySelector('input') as HTMLInputElement
        soft.push(() => setAttr(input, 'aria-label', t('Correct answer: {label}', { label: optName(i) })))
        row.append(correct)
      }
      const label = textInput(`${k}:label`, opt.label, (v) => edit(() => { opt.label = v }))
      label.setAttribute('aria-label', w.one(i + 1))
      label.addEventListener('paste', (e) => pasteList(e, item, key, i, w))
      row.append(label)

      const move = (by: 1 | -1): void => change(() => {
        const j = i + by
        if (j < 0 || j >= opts.length) return
        opts[i] = opts[j]
        opts[j] = opt
      }, `${k}:${by < 0 ? 'up' : 'down'}`)
      const up = iconButton(`${k}:up`, 'up', t('Up'), () => move(-1), () => w.up(optName(i)))
      const down = iconButton(`${k}:down`, 'down', t('Down'), () => move(1), () => w.down(optName(i)))
      if (i === 0) up.disabled = true
      if (i === opts.length - 1) down.disabled = true
      const del = iconButton(`${k}:del`, 'close', t('Remove'), () => {
        const after = opts[i + 1] ?? opts[i - 1]
        change(() => {
          opts.splice(i, 1)
          if (key === 'options' && Array.isArray(item.correct)) {
            item.correct = item.correct.filter((c) => c !== opt.id)
            if (!item.correct.length) delete item.correct
          }
        }, after ? `${item.id}|${tag}:${after.id}:label` : addKey)
      }, () => w.remove(optName(i)))
      // a picture of the respondent's control in front of each option
      const kindMark = kind === 'row' ? 'fmb-opt-row' : item.type === 'multi' || (item.type === 'matrix' && item.multiple) ? 'fmb-pv-box'
        : item.type === 'ranking' || item.type === 'dropdown' ? 'fmb-pv-n' : 'fmb-pv-dot'
      const lead = h('span', `fmb-opt-lead ${kindMark}`, kindMark === 'fmb-pv-n' ? String(i + 1) : '')
      lead.setAttribute('aria-hidden', 'true')
      row.prepend(lead)
      row.append(up, down, del)
      box.append(row)
    })

    const add = button(addKey, w.add, () => {
      const opt = { id: uid(key === 'rows' ? 'r' : 'o'), label: w.one(opts.length + 1) }
      change(() => {
        if (Array.isArray(item[key])) (item[key] as Option[]).push(opt)
        else item[key] = [opt]
      }, `${item.id}|${tag}:${opt.id}:label`)
    }, () => w.addTo(nameOf(item)), 'fm-quiet')
    if (opts.length >= MAX_OPTIONS) add.disabled = true
    box.append(add)
    return box
  }

  /** A rating's top (1..max) and the words under its two ends. */
  function ratingEditor(item: Item): HTMLElement {
    const box = h('div', 'fm-build-row')
    const hint = h('p', 'fm-build-hint', t('A rating runs from 1 to a whole number between {min} and {max}.', { min: RATING_MIN_MAX, max: RATING_MAX_MAX }))
    hint.id = `fmb-${item.id}-rating`
    const top = reg(h('input', 'fm-input fm-build-num-in'), `${item.id}|max`)
    top.type = 'number'
    top.inputMode = 'numeric'
    top.min = String(RATING_MIN_MAX)
    top.max = String(RATING_MAX_MAX)
    top.step = '1'
    top.value = String(ratingMax(item))
    top.setAttribute('aria-describedby', hint.id)
    // only a usable top is stored; the field keeps what was typed and says so
    top.addEventListener('input', () => {
      const n = parseNum(top.value)
      const ok = n !== undefined && Number.isInteger(n) && n >= RATING_MIN_MAX && n <= RATING_MAX_MAX
      if (ok) top.removeAttribute('aria-invalid')
      else top.setAttribute('aria-invalid', 'true')
      if (ok) edit(() => { item.max = n as number })
    })
    box.append(
      field(t('Highest rating'), top, 'fm-build-narrow'),
      field(t('Label for the low end'), textInput(`${item.id}|minLabel`, item.minLabel ?? '', (v) => edit(() => {
        if (v) item.minLabel = v
        else delete item.minLabel
      }))),
      field(t('Label for the high end'), textInput(`${item.id}|maxLabel`, item.maxLabel ?? '', (v) => edit(() => {
        if (v) item.maxLabel = v
        else delete item.maxLabel
      }))),
    )
    const wrap = h('div')
    wrap.append(box, hint)
    return wrap
  }

  function scaleEditor(item: Item): HTMLElement {
    const box = h('div', 'fm-build-row')
    const hint = h('p', 'fm-build-hint', t('Whole numbers from {min} to {max}, the second larger than the first.', { min: SCALE_MIN, max: SCALE_MAX }))
    hint.id = `fmb-${item.id}-scale`
    const from = reg(h('input', 'fm-input fm-build-num-in'), `${item.id}|min`)
    const to = reg(h('input', 'fm-input fm-build-num-in'), `${item.id}|max`)
    ;[from, to].forEach((i, n) => {
      i.type = 'number'
      i.inputMode = 'numeric'
      i.min = String(SCALE_MIN)
      i.max = String(SCALE_MAX)
      i.step = '1'
      i.value = String((n ? item.max : item.min) ?? (n ? 5 : 1))
      i.setAttribute('aria-describedby', hint.id)
      // Only a valid pair is stored: a half-typed range must never reach the
      // form people fill in. The field keeps what was typed and says so.
      i.addEventListener('input', () => {
        const a = parseNum(from.value)
        const b = parseNum(to.value)
        const ok = a !== undefined && b !== undefined && Number.isInteger(a) && Number.isInteger(b) &&
          a >= SCALE_MIN && b <= SCALE_MAX && b > a
        for (const e of [from, to]) {
          if (ok) e.removeAttribute('aria-invalid')
          else e.setAttribute('aria-invalid', 'true')
        }
        if (ok) edit(() => { item.min = a as number; item.max = b as number })
      })
    })
    box.append(
      field(t('From'), from, 'fm-build-narrow'),
      field(t('To'), to, 'fm-build-narrow'),
      field(t('Label for the low end'), textInput(`${item.id}|minLabel`, item.minLabel ?? '', (v) => edit(() => {
        if (v) item.minLabel = v
        else delete item.minLabel
      }))),
      field(t('Label for the high end'), textInput(`${item.id}|maxLabel`, item.maxLabel ?? '', (v) => edit(() => {
        if (v) item.maxLabel = v
        else delete item.maxLabel
      }))),
    )
    const wrap = h('div')
    wrap.append(box, hint)
    return wrap
  }

  function quizEditor(item: Item): HTMLElement {
    const box = h('div', 'fm-build-row fm-build-quiz')
    const points = numInput(`${item.id}|points`, item.points, (n) => edit(() => {
      if (n === undefined || n < 0) delete item.points
      else item.points = n
    }))
    points.min = '0'
    box.append(field(t('Points'), points, 'fm-build-narrow'))
    if (item.type === 'yesno') {
      const values = ['yes', 'no']
      const cur = Array.isArray(item.correct) ? values.indexOf(item.correct[0]) : -1
      box.append(field(t('Correct answer'), select(`${item.id}|correct`, [t('None'), t('Yes'), t('No')], cur + 1, (i) => edit(() => {
        if (i > 0) item.correct = [values[i - 1]]
        else delete item.correct
      })), 'fm-build-narrow'))
    } else if (!OPTION_TYPES.includes(item.type)) {
      const accepted = textInput(`${item.id}|correct`, Array.isArray(item.correct) ? item.correct.join(', ') : '', (v) => edit(() => {
        const list = v.split(',').map((s) => s.trim()).filter(Boolean)
        if (list.length) item.correct = list
        else delete item.correct
      }))
      box.append(field(t('Accepted answers (comma separated)'), accepted))
    }
    return box
  }

  // ───────────────────────────────────────────────────────────── selection

  /** What a click on a card or an outline row points at. */
  const pageOf = (id: string): Page | undefined => store.doc.pages.find((p) => p.items.some((i) => i.id === id))
  const itemOf = (id: string): Item | undefined => allItems(store.doc).find((i) => i.id === id)

  /** Selection is viewer state: it never enters the document. */
  function pick(next: Sel, focusKey?: string): void {
    const had = multi.size > 0
    multi.clear()
    if (sameSel(sel, next) && !focusKey && !had) return
    sel = next
    if (next.kind === 'form') tab = 'form'
    else if (tab === 'form') tab = 'question'
    if (focusKey) wantFocus = focusKey
    render()
    wantFocus = null
    const card = canvasEl.querySelector<HTMLElement>(selector(next))
    if (card) scrollIntoViewIfNeeded(card)
  }
  const sameSel = (a: Sel, b: Sel): boolean => a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '')
  const selector = (s: Sel): string =>
    s.kind === 'item' ? `[data-item="${cssEsc(s.id)}"]` : s.kind === 'page' ? `[data-page="${cssEsc(s.id)}"]` : '[data-head]'
  const cssEsc = (s: string): string => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'))

  function scrollIntoViewIfNeeded(el: HTMLElement): void {
    const box = canvasEl.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    if (r.top >= box.top && r.bottom <= box.bottom) return
    el.scrollIntoView({ block: r.height > box.height * 0.8 ? 'start' : 'nearest', behavior: reduced() ? 'auto' : 'smooth' })
  }
  const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  /** Where a new item goes: after the selected one, else at the end of the
   *  selected page, else at the end of the last page. */
  function insertAt(): { page: Page; at: number } {
    const pages = store.doc.pages
    if (sel.kind === 'item') {
      const page = pageOf(sel.id)
      if (page) return { page, at: page.items.findIndex((i) => i.id === (sel as { id: string }).id) + 1 }
    }
    if (sel.kind === 'page') {
      const page = pages.find((p) => p.id === (sel as { id: string }).id)
      if (page) return { page, at: page.items.length }
    }
    const page = pages[pages.length - 1]
    return { page, at: page.items.length }
  }

  function addItem(type: ItemType, where?: { page: Page; at: number }): void {
    if (dis || allItems(store.doc).length >= MAX_ITEMS) return
    if (!store.doc.pages.length) return
    const item = newItem(type)
    const { page, at } = where ?? insertAt()
    multi.clear()
    sel = { kind: 'item', id: item.id }
    if (tab === 'form') tab = 'question'
    change(() => { page.items.splice(at, 0, item) }, `${item.id}|label`)
    const card = canvasEl.querySelector<HTMLElement>(selector(sel))
    if (card) scrollIntoViewIfNeeded(card)
  }

  function moveItem(item: Item, by: 1 | -1): void {
    const pages = store.doc.pages
    const page = pageOf(item.id)
    if (!page) return
    const idx = page.items.indexOf(item)
    change(() => {
      const to = idx + by
      if (to >= 0 && to < page.items.length) {
        page.items[idx] = page.items[to]
        page.items[to] = item
        return
      }
      // past the end of its page: onto the neighbouring page
      const next = pages[pages.indexOf(page) + by]
      if (!next) return
      page.items.splice(idx, 1)
      if (by < 0) next.items.push(item)
      else next.items.unshift(item)
    }, wantFocus ?? undefined)
  }

  /** Put `id` before `beforeId` (or at the end of `pageId` when null). */
  function moveTo(id: string, pageId: string, beforeId: string | null): void {
    const from = pageOf(id)
    const item = itemOf(id)
    const to = store.doc.pages.find((p) => p.id === pageId)
    if (!from || !item || !to || id === beforeId) return
    change(() => {
      from.items.splice(from.items.indexOf(item), 1)
      const at = beforeId ? to.items.findIndex((i) => i.id === beforeId) : -1
      to.items.splice(at < 0 ? to.items.length : at, 0, item)
    })
  }

  function removeItem(item: Item): void {
    const page = pageOf(item.id)
    if (!page) return
    const idx = page.items.indexOf(item)
    const near = page.items[idx + 1] ?? page.items[idx - 1]
    sel = near ? { kind: 'item', id: near.id } : { kind: 'page', id: page.id }
    change(() => { page.items.splice(idx, 1) }, near ? `row:${near.id}` : `row:${page.id}`)
  }

  function duplicateItem(item: Item): void {
    const page = pageOf(item.id)
    if (!page || allItems(store.doc).length >= MAX_ITEMS) return
    const copy = duplicate(item)
    sel = { kind: 'item', id: copy.id }
    change(() => { page.items.splice(page.items.indexOf(item) + 1, 0, copy) }, `${copy.id}|label`)
  }

  function addPage(): void {
    if (dis || store.doc.pages.length >= MAX_PAGES) return
    const page: Page = { id: uid('p'), items: [] }
    // after the page holding the selection, so "a new page here" means here
    const cur = sel
    const holder = cur.kind === 'page' ? cur.id : cur.kind === 'item' ? pageOf(cur.id)?.id : undefined
    const at = holder ? store.doc.pages.findIndex((p) => p.id === holder) + 1 || store.doc.pages.length : store.doc.pages.length
    sel = { kind: 'page', id: page.id }
    change(() => { store.doc.pages.splice(at, 0, page) }, `${page.id}|title`)
  }

  function removePage(page: Page): void {
    const pages = store.doc.pages
    const pi = pages.indexOf(page)
    if (pages.length < 2) return
    if (page.items.length && !confirm(t('Delete this page and the {n} items on it?', { n: page.items.length }))) return
    const near = pages[pi + 1] ?? pages[pi - 1]
    sel = { kind: 'page', id: near.id }
    change(() => { store.doc.pages.splice(pi, 1) }, `row:${near.id}`)
  }

  // ───────────────────────────────────────────────────────────── the bar's tools

  /** The insert tools in the app bar: the common types as icons, every type in
   *  a menu. Drawn once per mount; enabled state follows the document. */
  const COMMON: ItemType[] = ['text', 'paragraph', 'choice', 'multi', 'dropdown', 'scale', 'rating', 'date']
  let toolButtons: HTMLButtonElement[] = []
  let moreMenu: Menu | null = null
  function drawTools(): void {
    const into = o.tools
    if (!into) return
    into.replaceChildren()
    toolButtons = []
    const group = h('div', 'fm-tools-group')
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', t('Add question'))
    for (const type of COMMON) {
      const b = h('button', 'fm-tool')
      b.type = 'button'
      b.dataset.add = type
      b.setAttribute('aria-label', t('Add question: {type}', { type: typeName(type) }))
      b.append(glyph(type, 18))
      b.addEventListener('click', () => addItem(type))
      toolTips.push(attachTooltip(b, typeName(type), { placement: 'bottom' }))
      toolButtons.push(b)
      group.append(b)
    }
    moreMenu = createMenu('', t('More question types'), {
      fill: (_menu, _close) => {
        for (const type of ITEM_TYPES) {
          const row = moreMenu!.item(typeName(type), () => addItem(type), { off: dis })
          row.prepend(glyph(type, 16))
        }
      },
    })
    moreMenu.trigger.classList.add('fm-tool', 'fm-tool-more')
    moreMenu.trigger.append(glyph('plus', 18))
    moreMenu.trigger.setAttribute('aria-label', t('More question types'))
    toolTips.push(attachTooltip(moreMenu.trigger, t('More question types'), { placement: 'bottom' }))
    toolButtons.push(moreMenu.trigger)
    const sep = h('span', 'fm-tools-sep')
    const pageBtn = h('button', 'fm-tool')
    pageBtn.type = 'button'
    pageBtn.dataset.add = 'page'
    pageBtn.setAttribute('aria-label', t('Add page'))
    pageBtn.append(glyph('page', 18))
    pageBtn.addEventListener('click', addPage)
    toolTips.push(attachTooltip(pageBtn, t('Add page'), { placement: 'bottom' }))
    toolButtons.push(pageBtn)
    into.append(group, moreMenu.root, sep, pageBtn)
  }
  function paintTools(): void {
    const full = allItems(store.doc).length >= MAX_ITEMS
    for (const b of toolButtons) {
      b.disabled = dis || (b.dataset.add === 'page' ? store.doc.pages.length >= MAX_PAGES : full)
    }
  }

  // ───────────────────────────────────────────────────────────── the outline

  function outline(): HTMLElement {
    const doc = store.doc
    const box = h('div', 'fmb-outline-in')
    const head = h('div', 'fmb-side-head')
    head.append(h('h2', 'fmb-side-title', t('Questions')))
    const count = h('span', 'fmb-side-count')
    soft.push(() => setText(count, String(allItems(store.doc).filter(isQuestion).length)))
    head.append(count)
    box.append(head)

    // what needs fixing, kept current by a soft updater
    const lintBox = h('section', 'fmb-lint')
    lintBox.hidden = true
    soft.push(() => {
      let found: Lint[] = []
      try { found = lint(store.doc) } catch { found = [] }
      lintBox.hidden = !found.length
      const ul = h('ul')
      const marked = new Set<string>()
      for (const l of found) {
        const li = h('li')
        const target = l.item ? l.item : null
        if (target && (itemOf(target) || doc.pages.some((p) => p.id === target))) {
          const b = h('button', 'fmb-lint-link', lintText(l))
          b.type = 'button'
          b.prepend(glyph('alert', 14))
          b.addEventListener('click', () => {
            const isPage = store.doc.pages.some((p) => p.id === target)
            pick(isPage ? { kind: 'page', id: target } : { kind: 'item', id: target }, isPage ? `${target}|title` : `${target}|label`)
          })
          li.append(b)
        } else {
          li.textContent = lintText(l)
        }
        ul.append(li)
        if (l.item) marked.add(l.item)
      }
      lintBox.replaceChildren(h('h3', 'fmb-lint-h', t('To fix')), ul)
      for (const m of frame.querySelectorAll<HTMLElement>('[data-mark]')) {
        const on = marked.has(m.dataset.mark ?? '')
        m.hidden = !on
        setAttr(m, 'title', on ? t('Needs attention') : '')
        setAttr(m, 'aria-label', on ? t('Needs attention') : '')
      }
    })
    box.append(lintBox)

    const list = h('ol', 'fmb-tree')
    list.setAttribute('role', 'tree')
    list.setAttribute('aria-label', t('Questions'))
    const formRow = row('form', 'form', t('Form'), sel.kind === 'form', () => pick({ kind: 'form' }))
    soft.push(() => setText(formRow.querySelector('.fmb-row-label') as HTMLElement, store.doc.title.trim() || t('Untitled form')))
    list.append(formRow)

    let n = 0
    doc.pages.forEach((page, pi) => {
      const pageRow = row(page.id, 'page', '', sel.kind === 'page' && sel.id === page.id, () => pick({ kind: 'page', id: page.id }))
      pageRow.classList.add('fmb-row-page')
      pageRow.dataset.droppage = page.id
      const pl = pageRow.querySelector('.fmb-row-label') as HTMLElement
      soft.push(() => setText(pl, typeof page.title === 'string' && page.title.trim()
        ? t('Page {n}: {title}', { n: pi + 1, title: page.title.trim() })
        : t('Page {n}', { n: pi + 1 })))
      if (page.showIf) pageRow.append(badge('branch', t('Shown only if…')))
      pageRow.append(mark(page.id))
      list.append(pageRow)
      for (const item of page.items) {
        const q = isQuestion(item)
        if (q) n++
        const r = row(item.id, isKnown(item) ? item.type : 'unknown', '', sel.kind === 'item' && sel.id === item.id,
          (e) => rowClick(e, item.id))
        if (multi.size > 1 && multi.has(item.id)) {
          r.classList.add('fmb-row-multi')
          r.setAttribute('aria-selected', 'true')
        }
        r.dataset.dropitem = item.id
        r.dataset.inpage = page.id
        r.classList.add('fmb-row-item')
        const num = h('span', 'fmb-row-num', q ? String(n) : '')
        r.querySelector('.fmb-row-icon')?.before(num)
        const lab = r.querySelector('.fmb-row-label') as HTMLElement
        soft.push(() => setText(lab, item.label.trim().replace(/\s+/g, ' ') || kindOf(item)))
        soft.push(() => lab.classList.toggle('fmb-row-empty', !item.label.trim()))
        if (item.required) r.append(badge('req', t('Required')))
        if (item.showIf) r.append(badge('branch', t('Shown only if…')))
        r.append(mark(item.id))
        if (!dis) wireDrag(r, item.id)
        list.append(r)
      }
    })
    if (!dis) wireDrop(list)
    list.addEventListener('keydown', treeKeys)
    list.setAttribute('aria-multiselectable', 'true')
    list.addEventListener('contextmenu', (e) => {
      const r = (e.target as HTMLElement).closest<HTMLElement>('.fmb-row')
      const id = r?.dataset.row
      if (!r || !id || id === 'form' || dis) return
      e.preventDefault()
      if (kbdEcho()) return
      contextFor(id, e.clientX, e.clientY, r)
    })
    if (multi.size > 1 && !dis) box.append(bulkBar())
    box.append(list)

    const foot = h('div', 'fmb-side-foot')
    const addP = h('button', 'fmb-ghost-btn')
    addP.type = 'button'
    addP.append(glyph('page', 16), h('span', '', t('Add page')))
    reg(addP, 'form|addpage')
    addP.addEventListener('click', addPage)
    if (doc.pages.length >= MAX_PAGES) addP.disabled = true
    foot.append(addP)
    box.append(foot)
    return box
  }

  function badge(kind: 'branch' | 'req', label: string): HTMLElement {
    const b = h('span', `fmb-row-badge fmb-badge-${kind}`)
    b.title = label
    b.setAttribute('aria-label', label)
    if (kind === 'branch') b.append(glyph('branch', 13))
    else b.textContent = '*'
    return b
  }
  function mark(id: string): HTMLElement {
    const m = h('span', 'fmb-mark')
    m.hidden = true
    m.dataset.mark = id
    m.append(glyph('alert', 14))
    return m
  }

  /** One row of the outline: a treeitem with one tab stop for the whole tree. */
  function row(id: string, icon: string, label: string, on: boolean, pick: (e: MouseEvent) => void): HTMLLIElement {
    const li = h('li', 'fmb-row')
    li.setAttribute('role', 'treeitem')
    li.setAttribute('aria-selected', String(on))
    li.dataset.row = id
    li.tabIndex = on ? 0 : -1
    if (on) li.classList.add('on')
    li.append(h('span', 'fmb-row-icon'), h('span', 'fmb-row-label', label))
    li.querySelector('.fmb-row-icon')?.append(glyph(icon, 15))
    li.addEventListener('click', pick)
    rowEls.set(`row:${id}`, li)
    return li
  }

  function treeKeys(e: KeyboardEvent): void {
    const li = (e.target as HTMLElement).closest<HTMLLIElement>('.fmb-row')
    if (!li) return
    const all = [...li.parentElement!.querySelectorAll<HTMLLIElement>('.fmb-row')]
    const i = all.indexOf(li)
    const id = li.dataset.row ?? ''
    const item = itemOf(id)
    if (fastKeys(e, li, all, id, item)) return
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && item && !dis) {
      e.preventDefault()
      wantFocus = `row:${id}`
      moveItem(item, e.key === 'ArrowUp' ? -1 : 1)
      wantFocus = null
      return
    }
    let to = -1
    if (e.key === 'ArrowDown') to = Math.min(all.length - 1, i + 1)
    else if (e.key === 'ArrowUp') to = Math.max(0, i - 1)
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = all.length - 1
    else if (e.key === 'Enter') {
      e.preventDefault()
      const key = item ? `${id}|label` : id === 'form' ? 'form|title' : `${id}|title`
      keys.get(key)?.focus()
      return
    }
    if (to < 0) return
    e.preventDefault()
    all[to].click()
    rowEls.get(`row:${all[to].dataset.row}`)?.focus()
  }

  // Drag to reorder, in the outline. A drag is a convenience: Alt+Arrow and the
  // card's move buttons do the same from the keyboard.
  let dragging: string | null = null
  function wireDrag(r: HTMLElement, id: string): void {
    r.draggable = true
    r.addEventListener('dragstart', (e) => {
      dragging = id
      r.classList.add('fmb-dragging')
      e.dataTransfer?.setData('text/plain', '')
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
    })
    r.addEventListener('dragend', () => {
      dragging = null
      r.classList.remove('fmb-dragging')
      clearDropMarks()
    })
  }
  function clearDropMarks(): void {
    for (const x of frame.querySelectorAll('.fmb-drop-before, .fmb-drop-after')) x.classList.remove('fmb-drop-before', 'fmb-drop-after')
  }
  /** Where a drop at `e` lands: before an item, or at the end of a page. */
  function dropTarget(e: DragEvent): { page: string; before: string | null; mark: HTMLElement; after: boolean } | null {
    const r = (e.target as HTMLElement).closest<HTMLElement>('.fmb-row')
    if (!r) return null
    if (r.dataset.droppage) {
      // onto a page row: to the top of that page
      const page = store.doc.pages.find((p) => p.id === r.dataset.droppage)
      if (!page) return null
      return { page: page.id, before: page.items[0]?.id ?? null, mark: r, after: true }
    }
    const id = r.dataset.dropitem
    const pageId = r.dataset.inpage
    if (!id || !pageId) return null
    const box = r.getBoundingClientRect()
    const below = e.clientY > box.top + box.height / 2
    if (!below) return { page: pageId, before: id, mark: r, after: false }
    const page = store.doc.pages.find((p) => p.id === pageId)
    const next = page ? page.items[page.items.findIndex((i) => i.id === id) + 1] : undefined
    return { page: pageId, before: next?.id ?? null, mark: r, after: true }
  }
  function wireDrop(list: HTMLElement): void {
    list.addEventListener('dragover', (e) => {
      if (!dragging) return
      const at = dropTarget(e)
      if (!at) return
      e.preventDefault()
      clearDropMarks()
      at.mark.classList.add(at.after ? 'fmb-drop-after' : 'fmb-drop-before')
    })
    list.addEventListener('dragleave', (e) => { if (!list.contains(e.relatedTarget as Node)) clearDropMarks() })
    list.addEventListener('drop', (e) => {
      if (!dragging) return
      const at = dropTarget(e)
      e.preventDefault()
      clearDropMarks()
      const id = dragging
      dragging = null
      if (at && at.before !== id) moveTo(id, at.page, at.before)
    })
  }

  // ───────────────────────────────────────────────────────────── the canvas

  /** The words a respondent's empty control shows, in the builder's preview. */
  const placeholderFor = (type: string): string => {
    switch (type) {
      case 'text': return t('Short answer')
      case 'paragraph': return t('Long answer')
      case 'number': return t('Number')
      case 'email': return t('Email')
      case 'url': return t('Web address')
      case 'phone': return t('Phone')
      case 'date': return t('Date')
      case 'time': return t('Time')
      default: return ''
    }
  }

  /** A still picture of the control a respondent will get. Never focusable:
   *  it is a drawing, and the card's own button is how it is reached. */
  function preview(item: Item, editing: boolean): HTMLElement {
    const box = h('div', 'fmb-pv')
    box.setAttribute('aria-hidden', 'true')
    const type = item.type
    const opts = Array.isArray(item.options) ? item.options : []
    const line = (cls: string, text: string): HTMLElement => {
      const d = h('div', `fmb-pv-line ${cls}`)
      d.append(h('span', 'fmb-pv-ph', text))
      return d
    }
    switch (type) {
      case 'text': case 'email': case 'url': case 'phone': case 'number': case 'date': case 'time':
        box.append(line(`fmb-pv-${type}`, placeholderFor(type)))
        if (type === 'date' || type === 'time') box.lastElementChild?.append(glyph(type, 15))
        break
      case 'paragraph':
        box.append(line('fmb-pv-long', placeholderFor(type)))
        break
      case 'choice': case 'multi': {
        if (editing) break
        for (const o of opts.slice(0, 8)) {
          const r = h('div', 'fmb-pv-opt')
          r.append(h('span', type === 'multi' ? 'fmb-pv-box' : 'fmb-pv-dot'), h('span', '', o.label || '—'))
          box.append(r)
        }
        if (opts.length > 8) box.append(h('div', 'fmb-pv-more', t('and {n} more', { n: opts.length - 8 })))
        if (hasOther(item)) {
          const r = h('div', 'fmb-pv-opt')
          r.append(h('span', type === 'multi' ? 'fmb-pv-box' : 'fmb-pv-dot'), h('span', 'fmb-pv-ph', t('Other…')))
          box.append(r)
        }
        break
      }
      case 'dropdown': {
        if (editing) break
        const d = line('fmb-pv-select', opts[0]?.label || t('Choose…'))
        d.append(glyph('down', 14))
        box.append(d)
        break
      }
      case 'ranking': {
        if (editing) break
        opts.slice(0, 8).forEach((o, i) => {
          const r = h('div', 'fmb-pv-opt fmb-pv-rank')
          r.append(h('span', 'fmb-pv-n', String(i + 1)), h('span', '', o.label || '—'))
          box.append(r)
        })
        break
      }
      case 'scale': case 'rating': {
        const lo = type === 'scale' ? (typeof item.min === 'number' ? item.min : 1) : 1
        const hi = type === 'scale' ? (typeof item.max === 'number' ? item.max : 5) : ratingMax(item)
        const steps = h('div', `fmb-pv-steps fmb-pv-${type}`)
        for (let v = lo; v <= hi && v - lo < 11; v++) {
          const s = h('span', 'fmb-pv-step')
          if (type === 'rating') s.append(glyph('rating', 18))
          else s.textContent = String(v)
          steps.append(s)
        }
        box.append(steps)
        if (item.minLabel || item.maxLabel) {
          const ends = h('div', 'fmb-pv-ends')
          ends.append(h('span', '', item.minLabel ?? ''), h('span', '', item.maxLabel ?? ''))
          box.append(ends)
        }
        break
      }
      case 'yesno': {
        const r = h('div', 'fmb-pv-pills')
        r.append(h('span', 'fmb-pv-pill', t('Yes')), h('span', 'fmb-pv-pill', t('No')))
        box.append(r)
        break
      }
      case 'consent': {
        const r = h('div', 'fmb-pv-opt')
        r.append(h('span', 'fmb-pv-box'), h('span', 'fmb-pv-ph', t('I agree')))
        box.append(r)
        break
      }
      case 'matrix': {
        if (editing) break
        const rowsL = Array.isArray(item.rows) ? item.rows : []
        const table = h('div', 'fmb-pv-grid')
        table.style.setProperty('--cols', String(Math.min(opts.length, 6)))
        table.append(h('span', ''))
        for (const c of opts.slice(0, 6)) table.append(h('span', 'fmb-pv-gh', c.label))
        for (const r of rowsL.slice(0, 5)) {
          table.append(h('span', 'fmb-pv-gr', r.label))
          for (let i = 0; i < Math.min(opts.length, 6); i++) {
            const c = h('span', 'fmb-pv-gc')
            c.append(h('span', item.multiple ? 'fmb-pv-box' : 'fmb-pv-dot'))
            table.append(c)
          }
        }
        box.append(table)
        break
      }
      default:
        break
    }
    return box
  }

  function card(page: Page, item: Item, order: Item[], upTo: number, first: boolean, last: boolean, full: boolean): HTMLElement {
    const id = item.id
    const on = sel.kind === 'item' && sel.id === id
    const quiz = !!store.doc.quiz?.on
    const el = h('article', `fmb-card${on ? ' on' : ''}${multi.size > 1 && multi.has(id) ? ' fmb-card-multi' : ''}`)
    el.dataset.item = id
    el.setAttribute('aria-label', '')
    soft.push(() => setAttr(el, 'aria-label', `${kindOf(item)}: ${nameOf(item)}`))

    const head = h('div', 'fmb-card-head')
    const kind = h('span', 'fmb-card-kind')
    kind.append(glyph(isKnown(item) ? item.type : 'unknown', 14), h('span', '', ''))
    soft.push(() => setText(kind.lastElementChild as HTMLElement, isQuestion(item) ? `${kindOf(item)} · ${typeName(item.type)}` : kindOf(item)))
    head.append(kind)
    if (item.showIf) {
      const b = h('span', 'fmb-card-flag')
      b.append(glyph('branch', 13), h('span', '', t('Conditional')))
      head.append(b)
    }
    if (quiz && typeof item.points === 'number') head.append(h('span', 'fmb-card-flag', t('{n} pts', { n: item.points })))
    head.append(mark(id))
    el.append(head)

    if (!on) {
      // A still card: the label, the help and a picture of the control. The
      // whole card is one button that selects it.
      const label = h('div', 'fmb-card-label')
      soft.push(() => {
        setText(label, item.label.trim() || (item.type === 'note' ? t('Text block') : t('Untitled question')))
        label.classList.toggle('fmb-empty', !item.label.trim())
      })
      if (item.required && isQuestion(item)) {
        const req = h('span', 'fmb-req', ' *')
        req.setAttribute('aria-hidden', 'true')
        label.after(req)
        el.append(label, req)
      } else {
        el.append(label)
      }
      if (item.help) el.append(h('p', 'fmb-card-help', item.help))
      if (isKnown(item) && item.type !== 'note') el.append(preview(item, false))
      if (!isKnown(item)) el.append(h('p', 'fmb-card-help', t('A question type this version does not know. It is kept as it is.')))
      const hit = reg(h('button', 'fmb-card-hit'), `${id}|hit`)
      hit.type = 'button'
      hit.disabled = false
      soft.push(() => setAttr(hit, 'aria-label', t('Edit: {name}', { name: nameOf(item) })))
      hit.addEventListener('click', () => pick({ kind: 'item', id }, `${id}|label`))
      el.append(hit)
      return el
    }

    // The selected card edits in place.
    const label = textArea(`${id}|label`, item.label, (v) => edit(() => { item.label = v }))
    label.classList.add('fmb-ghost', 'fmb-ghost-label')
    label.placeholder = item.type === 'note' ? t('Text') : item.type === 'consent' ? t('Statement to agree to') : t('Question')
    label.setAttribute('aria-label', label.placeholder)
    if (!dis) {
      // "/" in an empty label: pick this question's type from a filtered menu
      label.addEventListener('beforeinput', (e) => {
        if (e.inputType !== 'insertText' || e.data !== '/' || e.isComposing || label.value !== '') return
        e.preventDefault()
        quickInsert(label, `${id}|label`, (type) => {
          if (type === item.type) keys.get(`${id}|label`)?.focus()
          else change(() => retype(item, type), `${id}|label`)
        })
      })
      // an outline pasted into an empty label becomes questions, this one first
      label.addEventListener('paste', (e) => {
        if (label.value !== '' || item.type === 'note') return
        const text = e.clipboardData?.getData('text/plain') ?? ''
        if (!isOutline(parseOutline(text))) return
        const page = pageOf(id)
        if (!page) return
        e.preventDefault()
        pasteOutline(text, { page, at: page.items.indexOf(item) }, item)
      })
    }
    el.append(label)
    if (isKnown(item)) {
      const help = textInput(`${id}|help`, item.help ?? '', (v) => edit(() => {
        if (v) item.help = v
        else delete item.help
      }))
      help.classList.add('fmb-ghost', 'fmb-ghost-help')
      help.placeholder = t('Help text (optional)')
      help.setAttribute('aria-label', t('Help text (optional)'))
      el.append(help)
    }

    if (OPTION_TYPES.includes(item.type)) el.append(listEditor(item, 'options', 'option', quiz))
    if (OTHER_TYPES.includes(item.type)) {
      // a redraw, not a soft edit: a later question's condition may list this one's options
      el.append(checkbox(`${id}|other`, t('Add "Other" with a text field'), item.other === true, (v) => change(() => {
        if (v) item.other = true
        else delete item.other
      }, `${id}|other`)))
    }
    if (item.type === 'ranking') el.append(listEditor(item, 'options', 'option', false))
    if (item.type === 'matrix') {
      const two = h('div', 'fmb-two')
      two.append(listEditor(item, 'rows', 'row', false), listEditor(item, 'options', 'column', false))
      el.append(two)
    }
    if (isKnown(item) && item.type !== 'note') el.append(preview(item, true))

    // the card's foot: the switches and actions a question has
    const foot = h('div', 'fmb-card-foot')
    if (isQuestion(item)) {
      foot.append(toggle(`${id}|required`, t('Required'), item.required === true, (v) => change(() => {
        if (v) item.required = true
        else delete item.required
      }, `${id}|required`)))
    }
    const acts = h('div', 'fmb-card-acts')
    const up = iconButton(`${id}|up`, 'up', t('Move up'), () => { wantFocus = `${id}|up`; moveItem(item, -1); wantFocus = null },
      () => t('Move up: {name}', { name: nameOf(item) }))
    const down = iconButton(`${id}|down`, 'down', t('Move down'), () => { wantFocus = `${id}|down`; moveItem(item, 1); wantFocus = null },
      () => t('Move down: {name}', { name: nameOf(item) }))
    if (first) up.disabled = true
    if (last) down.disabled = true
    const dup = iconButton(`${id}|dup`, 'copy', t('Duplicate'), () => duplicateItem(item), () => t('Duplicate: {name}', { name: nameOf(item) }))
    if (full) dup.disabled = true
    const del = iconButton(`${id}|del`, 'trash', t('Delete'), () => removeItem(item), () => t('Delete: {name}', { name: nameOf(item) }), 'fmb-danger')
    acts.append(up, down, h('span', 'fmb-acts-sep'), dup, del)
    foot.append(acts)
    el.append(foot)
    void page; void order; void upTo
    return el
  }

  function pageBand(page: Page, pi: number, pages: number): HTMLElement {
    const on = sel.kind === 'page' && sel.id === page.id
    const band = h('section', `fmb-page${on ? ' on' : ''}`)
    band.dataset.page = page.id
    const top = h('div', 'fmb-page-top')
    top.append(h('span', 'fmb-page-tag', pages > 1 ? t('Page {n} of {total}', { n: pi + 1, total: pages }) : t('Page {n}', { n: pi + 1 })))
    if (page.showIf) {
      const b = h('span', 'fmb-card-flag')
      b.append(glyph('branch', 13), h('span', '', t('Conditional')))
      top.append(b)
    }
    top.append(mark(page.id))
    const acts = h('div', 'fmb-card-acts')
    const logic = iconButton(`${page.id}|logic`, 'branch', t('Show this page only if…'), () => { tab = 'logic'; pick({ kind: 'page', id: page.id }); render() })
    acts.append(logic)
    const dupP = iconButton(`${page.id}|dup`, 'copy', t('Duplicate page'), () => dupPage(page, `${page.id}|dup`),
      () => t('Duplicate page {n}', { n: pi + 1 }))
    if (!pageRoom(page)) dupP.disabled = true
    acts.append(dupP)
    if (pages > 1) {
      acts.append(iconButton(`${page.id}|del`, 'trash', t('Delete page'), () => removePage(page), () => t('Delete page {n}', { n: pi + 1 }), 'fmb-danger'))
    }
    top.append(acts)
    band.append(top)
    const title = textInput(`${page.id}|title`, typeof page.title === 'string' ? page.title : '', (v) => edit(() => {
      if (v) page.title = v
      else delete page.title
    }))
    title.classList.add('fmb-ghost', 'fmb-ghost-page')
    title.placeholder = t('Page title (optional)')
    title.setAttribute('aria-label', t('Page {n} title', { n: pi + 1 }))
    title.addEventListener('focus', () => { if (!(sel.kind === 'page' && sel.id === page.id)) { sel = { kind: 'page', id: page.id }; paintSelection() } })
    band.append(title)
    return band
  }

  function canvas(): HTMLElement {
    const doc = store.doc
    const paper = h('div', 'fmb-paper')

    // the form's own header: its title and description, edited in place
    const head = h('section', `fmb-head${sel.kind === 'form' ? ' on' : ''}`)
    head.dataset.head = ''
    const title = textInput('form|title', doc.title, (v) => edit(() => { store.doc.title = v }), 300)
    title.classList.add('fmb-ghost', 'fmb-ghost-title')
    title.placeholder = t('Untitled form')
    title.setAttribute('aria-label', t('Form title'))
    const desc = textArea('form|desc', doc.description ?? '', (v) => edit(() => {
      if (v) store.doc.description = v
      else delete store.doc.description
    }))
    desc.classList.add('fmb-ghost', 'fmb-ghost-desc')
    desc.placeholder = t('Description (optional)')
    desc.setAttribute('aria-label', t('Description (optional)'))
    for (const f of [title, desc]) f.addEventListener('focus', () => { if (sel.kind !== 'form') { sel = { kind: 'form' }; tab = 'form'; paintSelection() } })
    head.append(title, desc)
    if (doc.quiz?.on) {
      const q = h('p', 'fmb-head-note')
      q.append(glyph('quiz', 14), h('span', '', doc.quiz.feedback ? t('Quiz: respondents see their score at once') : t('Quiz: graded here, in your file')))
      head.append(q)
    }
    paper.append(head)

    const order = allItems(doc).filter(isQuestion)
    const total = allItems(doc).length
    const full = total >= MAX_ITEMS
    let seenQuestions = 0
    let seenItems = 0
    doc.pages.forEach((page, pi) => {
      paper.append(pageBand(page, pi, doc.pages.length))
      const list = h('div', 'fmb-items')
      for (const item of page.items) {
        list.append(card(page, item, order, seenQuestions, seenItems === 0, seenItems === total - 1, full))
        seenItems++
        if (isQuestion(item)) seenQuestions++
      }
      if (!page.items.length) {
        const empty = h('p', 'fmb-page-empty', t('This page has no questions yet. Add one from the bar or below.'))
        list.append(empty)
      }
      paper.append(list)
      // every page ends in a menu of every type, added at that page's end
      const add = createMenu('', t('Add question'), {
        fill: () => {
          for (const type of ITEM_TYPES) {
            const r = add.item(typeName(type), () => addItem(type, { page, at: page.items.length }), { off: dis || full })
            r.prepend(glyph(type, 16))
          }
        },
      })
      menus.push(add)
      add.trigger.classList.add('fmb-add-btn')
      add.trigger.append(glyph('plus', 16), h('span', '', doc.pages.length > 1 ? t('Add question to page {n}', { n: pi + 1 }) : t('Add question')))
      reg(add.trigger, `${page.id}|addq`)
      if (dis || full) add.trigger.disabled = true
      // "/" on the add button: the type menu, filtered as you type
      add.trigger.addEventListener('keydown', (e) => {
        if (e.key !== '/' || composing(e) || e.ctrlKey || e.metaKey || e.altKey || add.trigger.disabled) return
        e.preventDefault()
        add.close()
        quickInsert(add.trigger, `${page.id}|addq`, (type) => addItem(type, { page, at: page.items.length }))
      })
      const addRow = h('div', 'fmb-add-row')
      addRow.append(add.root)
      paper.append(addRow)
    })

    // The palette: every type by its plain name, added after the selection.
    const pal = h('section', 'fmb-palette')
    pal.setAttribute('aria-label', t('Add question'))
    pal.append(h('h2', 'fmb-palette-h', t('Add a question')))
    const grid = h('div', 'fmb-palette-grid')
    for (const type of ITEM_TYPES) {
      const b = reg(h('button', 'fmb-tile'), `pal:${type}`)
      b.type = 'button'
      b.append(glyph(type, 18), h('span', '', typeName(type)))
      b.addEventListener('click', () => addItem(type))
      if (full) b.disabled = true
      grid.append(b)
    }
    pal.append(grid)
    paper.append(pal)
    return paper
  }

  // ───────────────────────────────────────────────────────────── the inspector

  function section(title: string, ...body: Array<HTMLElement | null>): HTMLElement {
    const s = h('section', 'fmb-sec')
    s.append(h('h3', 'fmb-sec-h', title))
    for (const b of body) if (b) s.append(b)
    return s
  }

  function inspector(): HTMLElement {
    const box = h('div', 'fmb-insp-in')
    const doc = store.doc
    const item = sel.kind === 'item' ? itemOf(sel.id) : undefined
    const page = sel.kind === 'page' ? doc.pages.find((p) => p.id === (sel as { id: string }).id) : undefined
    if (sel.kind === 'item' && !item) sel = { kind: 'form' }
    if (sel.kind === 'page' && !page) sel = { kind: 'form' }
    if (sel.kind === 'form') tab = 'form'

    // the three tabs, as slides' Format | Animate | Interact
    const tabs = h('div', 'fmb-tabs')
    tabs.setAttribute('role', 'tablist')
    tabs.setAttribute('aria-label', t('Properties'))
    const TABS: Array<[InspTab, string, string]> = [['question', t('Question'), 'build'], ['logic', t('Logic'), 'branch'], ['form', t('Form'), 'form']]
    for (const [k, name, ic] of TABS) {
      const b = reg(h('button', `fmb-tab${tab === k ? ' on' : ''}`), `tab:${k}`)
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.setAttribute('aria-selected', String(tab === k))
      b.tabIndex = tab === k ? 0 : -1
      b.append(glyph(ic, 15), h('span', '', k === 'question' && page ? t('Page') : name))
      const off = k !== 'form' && sel.kind === 'form'
      if (off) b.disabled = true
      b.disabled = off
      b.addEventListener('click', () => { if (tab !== k) { tab = k; wantFocus = `tab:${k}`; render(); wantFocus = null } })
      tabs.append(b)
    }
    tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      const on = TABS.map(([k]) => k).filter((k) => !(k !== 'form' && sel.kind === 'form'))
      const at = on.indexOf(tab)
      const rtl = getComputedStyle(tabs).direction === 'rtl'
      const step = (e.key === 'ArrowRight') !== rtl ? 1 : -1
      tab = on[(at + step + on.length) % on.length]
      e.preventDefault()
      wantFocus = `tab:${tab}`
      render()
      wantFocus = null
    })
    box.append(tabs)

    // a header naming what is selected, as slides' "Slide 1 · …" line
    const who = h('div', 'fmb-who')
    const whoIcon = h('span', 'fmb-who-icon')
    const whoName = h('span', 'fmb-who-name')
    const whoSub = h('span', 'fmb-who-sub')
    if (item) {
      whoIcon.append(glyph(isKnown(item) ? item.type : 'unknown', 16))
      soft.push(() => { setText(whoName, kindOf(item)); setText(whoSub, nameOf(item) === kindOf(item) ? '' : nameOf(item)) })
    } else if (page) {
      const pi = doc.pages.indexOf(page)
      whoIcon.append(glyph('page', 16))
      setText(whoName, t('Page {n}', { n: pi + 1 }))
      soft.push(() => setText(whoSub, typeof page.title === 'string' ? page.title : ''))
    } else {
      whoIcon.append(glyph('form', 16))
      setText(whoName, t('Form'))
      soft.push(() => setText(whoSub, store.doc.title))
    }
    who.append(whoIcon, whoName, whoSub)
    box.append(who)

    const body = h('div', 'fmb-insp-body')
    body.setAttribute('role', 'tabpanel')
    if (tab === 'form') body.append(...formPanel())
    else if (tab === 'logic') body.append(...logicPanel(item, page))
    else if (item) body.append(...questionPanel(item))
    else if (page) body.append(...pagePanel(page))
    box.append(body)
    return box
  }

  function questionPanel(item: Item): HTMLElement[] {
    const id = item.id
    const out: HTMLElement[] = []
    const types: string[] = [...ITEM_TYPES]
    // a type from a newer build is kept as it is until the owner picks another
    if (!isKnown(item)) types.unshift(item.type)
    const typeSel = select(`${id}|type`, types.map(typeName), types.indexOf(item.type), (i) => {
      const type = types[i] as ItemType
      if ((ITEM_TYPES as readonly string[]).includes(type)) change(() => retype(item, type), `${id}|type`)
    })
    typeSel.setAttribute('aria-label', t('Type'))
    const basics: Array<HTMLElement | null> = [prop(t('Type'), typeSel)]
    if (isQuestion(item)) {
      basics.push(toggle(`${id}|required2`, t('Required'), item.required === true, (v) => change(() => {
        if (v) item.required = true
        else delete item.required
      }, `${id}|required2`)))
    }
    out.push(section(t('Question'), ...basics))

    if (item.type === 'scale') out.push(section(t('Scale'), scaleEditor(item)))
    if (item.type === 'rating') out.push(section(t('Rating'), ratingEditor(item)))
    if (item.type === 'number') {
      out.push(section(t('Validation'),
        prop(t('Smallest allowed'), numInput(`${id}|min`, item.min, (n) => edit(() => {
          if (n === undefined) delete item.min
          else item.min = n
        }))),
        prop(t('Largest allowed'), numInput(`${id}|max`, item.max, (n) => edit(() => {
          if (n === undefined) delete item.max
          else item.max = n
        }))),
      ))
    }
    if (item.type === 'text' || item.type === 'paragraph') {
      const max = numInput(`${id}|maxLength`, item.maxLength, (n) => edit(() => {
        if (n === undefined || !Number.isInteger(n) || n < 1 || n > MAX_TEXT_ANSWER) delete item.maxLength
        else item.maxLength = n
      }))
      max.min = '1'
      max.step = '1'
      max.inputMode = 'numeric'
      out.push(section(t('Validation'), prop(t('Longest answer'), max, t('Longest answer, in characters (optional)'))))
    }
    if (item.type === 'matrix') {
      out.push(section(t('Answers'), checkbox(`${id}|multiple`, t('Allow several answers in each row'), item.multiple === true, (v) => change(() => {
        if (v) item.multiple = true
        else delete item.multiple
      }, `${id}|multiple`))))
    }
    if (store.doc.quiz?.on && isQuestion(item) && GRADED.includes(item.type)) {
      out.push(section(t('Quiz'), quizEditor(item),
        OPTION_TYPES.includes(item.type) ? h('p', 'fmb-hint', t('Tick the correct options on the card.')) : null))
    }
    return out
  }

  function pagePanel(page: Page): HTMLElement[] {
    const pi = store.doc.pages.indexOf(page)
    const title = textInput(`${page.id}|title2`, typeof page.title === 'string' ? page.title : '', (v) => edit(() => {
      if (v) page.title = v
      else delete page.title
    }))
    const out = [section(t('Page'), prop(t('Page title (optional)'), title),
      h('p', 'fmb-hint', t('{n} items on this page', { n: page.items.length })))]
    if (store.doc.pages.length > 1) {
      const del = button(`${page.id}|del2`, t('Delete page'), () => removePage(page), () => t('Delete page {n}', { n: pi + 1 }), 'fm-quiet fm-danger')
      out.push(section(t('Danger zone'), del))
    }
    return out
  }

  function logicPanel(item: Item | undefined, page: Page | undefined): HTMLElement[] {
    const doc = store.doc
    const order = allItems(doc).filter(isQuestion)
    if (item) {
      const upTo = order.filter((q) => {
        // the questions that come before this item, in form order
        const all = allItems(doc)
        return all.indexOf(q) < all.indexOf(item)
      }).length
      const cond = condEditor(item.id, item, false, order, upTo)
      return [section(t('Conditions'),
        cond ?? h('p', 'fmb-hint', t('Conditions can only look at earlier questions, and this is the first one.')),
        h('p', 'fmb-hint', t('A hidden question is not asked, and its answer is not sent.')))]
    }
    if (page) {
      const pi = doc.pages.indexOf(page)
      const upTo = doc.pages.slice(0, pi).flatMap((p) => p.items).filter(isQuestion).length
      const cond = condEditor(page.id, page, true, order, upTo)
      return [section(t('Conditions'),
        cond ?? h('p', 'fmb-hint', t('Conditions can only look at earlier questions, and this page has none before it.')),
        h('p', 'fmb-hint', t('A hidden page is skipped, with every question on it.')))]
    }
    return []
  }

  function formPanel(): HTMLElement[] {
    const doc = store.doc
    const quiz = section(t('Quiz'), toggle('form|quiz', t('This is a quiz'), !!doc.quiz?.on, (on) => change(() => {
      store.doc.quiz = { ...store.doc.quiz, on }
    }, 'form|quiz')))
    if (doc.quiz?.on) {
      quiz.append(checkbox('form|feedback',
        t('Show respondents their score at once (the answer key travels inside the form)'),
        !!doc.quiz.feedback, (on) => change(() => { store.doc.quiz = { ...store.doc.quiz, on: true, feedback: on } }, 'form|feedback')))
    }
    const confirmMsg = textArea('form|confirm', doc.settings?.confirm ?? '', (v) => edit(() => {
      const s = (store.doc.settings ??= {})
      if (v) s.confirm = v
      else delete s.confirm
    }))
    const after = section(t('Responses'),
      toggle('form|progress', t('Show progress'), doc.settings?.progress !== false, (on) => edit(() => {
        const s = (store.doc.settings ??= {})
        if (on) delete s.progress
        else s.progress = false
      })),
      prop(t('Confirmation message'), confirmMsg),
    )
    const stats = h('p', 'fmb-hint')
    soft.push(() => setText(stats, t('{q} questions on {p} pages', { q: allItems(store.doc).filter(isQuestion).length, p: store.doc.pages.length })))
    return [section(t('Form'), stats), after, quiz]
  }

  /** A labelled row of the inspector: the label above, the control under it. */
  function prop(label: string, control: HTMLElement, tip?: string): HTMLElement {
    const l = h('label', 'fmb-prop')
    const cap = h('span', 'fmb-prop-cap', label)
    if (tip) cap.title = tip
    l.append(cap, control)
    return l
  }

  /** A switch: a native checkbox with role=switch, drawn as slides' toggles. */
  function toggle(key: string, label: string, checked: boolean, onChange: (v: boolean) => void): HTMLLabelElement {
    const i = reg(h('input', 'fmb-switch'), key)
    i.type = 'checkbox'
    i.setAttribute('role', 'switch')
    i.checked = checked
    i.addEventListener('change', () => onChange(i.checked))
    const l = h('label', 'fmb-toggle')
    l.append(h('span', '', label), i)
    return l
  }

  // ───────────────────────────────────────────────────────────── drawing

  /** Where focus goes when the control it was on is gone or disabled. */
  function fallback(key: string): string {
    if (key.startsWith('row:')) return `row:${sel.kind === 'form' ? 'form' : sel.id}`
    const bar = key.indexOf('|')
    const scope = key.slice(0, bar)
    const opt = /^(opt|row):([^:]+):/.exec(key.slice(bar + 1))
    return opt ? `${scope}|${opt[1]}:${opt[2]}:label` : `${scope}|label`
  }

  /** The outline's and the canvas's "on" marks, without a redraw: used when
   *  focus moves into a field of another card's band (the page and form
   *  headers are always editable). */
  function paintSelection(): void {
    if (multi.size) {
      multi.clear()
      for (const x of frame.querySelectorAll('.fmb-row-multi, .fmb-card-multi')) x.classList.remove('fmb-row-multi', 'fmb-card-multi')
      frame.querySelector('.fmb-bulk')?.remove()
    }
    for (const r of frame.querySelectorAll<HTMLElement>('.fmb-row')) {
      const on = (sel.kind === 'form' && r.dataset.row === 'form') || ('id' in sel && r.dataset.row === sel.id)
      r.classList.toggle('on', on)
      r.setAttribute('aria-selected', String(on))
      r.tabIndex = on ? 0 : -1
    }
    for (const c of canvasEl.querySelectorAll<HTMLElement>('.fmb-head, .fmb-page')) {
      c.classList.toggle('on', c.matches(selector(sel)))
    }
    // the inspector follows; a redraw of it alone keeps the caret where it is
    inspEl.replaceChildren(inspector())
    for (const fn of soft) fn()
  }

  function render(): void {
    const active = document.activeElement
    let key = wantFocus
    wantFocus = null
    let caret: [number, number] | null = null
    if (!key && active instanceof HTMLElement && frame.contains(active)) {
      key = active.dataset.k ?? (active.dataset.row ? `row:${active.dataset.row}` : null)
      if (active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === 'text')) {
        caret = [active.selectionStart ?? active.value.length, active.selectionEnd ?? active.value.length]
      }
    }
    closeQuick?.()
    multi = new Set(inFormOrder(store.doc, multi))
    for (const off of tips) off()
    tips = []
    for (const m of menus) m.destroy()
    menus = []
    dis = store.readOnly
    keys = new Map()
    rowEls = new Map()
    soft = []
    growers = []
    renumber()
    if (sel.kind === 'item' && !itemOf(sel.id)) sel = { kind: 'form' }
    if (sel.kind === 'page' && !store.doc.pages.some((p) => p.id === (sel as { id: string }).id)) sel = { kind: 'form' }
    const top = canvasEl.scrollTop
    outlineEl.replaceChildren(outline())
    canvasEl.replaceChildren(canvas())
    inspEl.replaceChildren(inspector())
    canvasEl.scrollTop = top
    if (o.tools && !toolButtons.length) drawTools()
    paintTools()
    for (const ta of growers) grow(ta)
    for (const fn of soft) fn()
    if (!key) return
    let el: HTMLElement | undefined = keys.get(key) ?? rowEls.get(key)
    if (!el || (el as Control).disabled) el = keys.get(fallback(key)) ?? rowEls.get(fallback(key))
    if (!el || (el as Control).disabled) return
    el.focus({ preventScroll: false })
    if (caret && (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text'))) {
      try { el.setSelectionRange(caret[0], caret[1]) } catch { /* not a field with a caret */ }
    }
  }

  // ───────────────────────────────────────────────────────────── building fast
  //
  // "/" for a type, a pasted list or outline, many items at once, a context
  // menu. Each change is one commit, so each is one undo step.

  /** A field the person types in: its own paste, context menu and Esc. */
  const typing = (el: Element | null): boolean =>
    el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable) ||
    (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(el.type))

  /** A short note of what an action did, read out politely. */
  let toastTimer = 0
  function say(text: string): void {
    toastEl.textContent = text
    toastEl.classList.add('on')
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => { toastEl.classList.remove('on'); toastEl.textContent = '' }, 5000)
  }

  /** A contextmenu event the browser sends after the Shift+F10 that already
   *  opened a menu: not a second request. */
  const kbdEcho = (): boolean => Date.now() - kbdMenuAt < 500 && !!frame.querySelector('[data-ctx]')

  const focusKey = (key: string): void => { (keys.get(key) ?? rowEls.get(key))?.focus() }

  /** The "/" type menu under `anchor`; Esc puts focus back on `back`. */
  function quickInsert(anchor: HTMLElement, back: string, pick: (type: ItemType) => void): void {
    if (dis) return
    closeQuick?.()
    closeQuick = openTypeMenu(frame, anchor, ITEM_TYPES.map((type) => ({ type, name: typeName(type) })),
      { filter: t('Filter question types'), list: t('Question types'), none: t('No question type matches') },
      (type) => pick(type as ItemType),
      (how) => { closeQuick = null; if (how === 'escape') focusKey(back) })
  }

  /** Questions from pasted text, at `where`; `replace` is an empty question
   *  the first of them takes the place (and the id) of. One undo step. */
  function pasteOutline(text: string, where: { page: Page; at: number }, replace?: Item): void {
    if (dis) return
    const room = MAX_ITEMS - allItems(store.doc).length + (replace ? 1 : 0)
    const o = parseOutline(text, room)
    if (!o.questions.length) {
      if (o.dropped) say(t('This form is full'))
      return
    }
    const items = itemsFromOutline(o)
    if (replace) {
      // the type the person already chose stays, unless the outline says
      // otherwise: a plain line keeps a rating a rating (its range too), and
      // a list of options keeps a dropdown or ranking what it is
      const q0 = o.questions[0]
      if (q0.type === 'text' && !q0.options) {
        const keep = JSON.parse(JSON.stringify(replace)) as Item
        keep.label = q0.label
        if (q0.required) keep.required = true
        items[0] = keep
      } else {
        if (q0.type === 'choice' && ['dropdown', 'ranking', 'multi'].includes(replace.type)) items[0].type = replace.type
        items[0].id = replace.id
        if (replace.help) items[0].help = replace.help
        if (replace.showIf) items[0].showIf = replace.showIf
      }
    }
    change(() => {
      const { page } = where
      const at = replace ? page.items.indexOf(replace) : Math.min(where.at, page.items.length)
      page.items.splice(at < 0 ? page.items.length : at, replace && at >= 0 ? 1 : 0, ...items)
      multi.clear()
      sel = { kind: 'item', id: items[0].id }
      if (tab === 'form') tab = 'question'
      wantFocus = `${items[0].id}|label`
    })
    say(o.dropped ? t('Questions added: {n}. The form had no room for {m} more.', { n: items.length, m: o.dropped })
      : t('Questions added: {n}', { n: items.length }))
    const card = canvasEl.querySelector<HTMLElement>(selector(sel))
    if (card) scrollIntoViewIfNeeded(card)
  }

  /** Several lines pasted into one option: one option each. */
  function pasteList(e: ClipboardEvent, item: Item, key: 'options' | 'rows', i: number, w: ReturnType<typeof listWords>): void {
    if (dis) return
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (!/\n/.test(text.trim())) return
    const lines = parseList(text)
    if (lines.length < 2) return
    const list = item[key]
    if (!Array.isArray(list)) return
    e.preventDefault()
    // a default name, in English (newItem's) or in the reader's language (Add option's)
    const en = key === 'rows' ? 'Row' : item.type === 'matrix' ? 'Column' : 'Option'
    const isDefault = (label: string, at: number): boolean => label === w.one(at + 1) || label === `${en} ${at + 1}`
    // an option a condition or the answer key names is the author's, default name or not
    const named = new Set<string>(Array.isArray(item.correct) ? item.correct : [])
    for (const holder of [...store.doc.pages, ...allItems(store.doc)]) {
      for (const c of [...(holder.showIf?.all ?? []), ...(holder.showIf?.any ?? [])]) if (c.q === item.id && typeof c.v === 'string') named.add(c.v)
    }
    const tag = key === 'rows' ? 'row' : 'opt'
    change(() => {
      const landed = pasteOptions(list as Option[], i, lines, isDefault, (id) => named.has(id), key === 'rows' ? 'r' : 'o')
      const last = landed[landed.length - 1]
      if (last) wantFocus = `${item.id}|${tag}:${last}:label`
    })
  }

  /** Whether the form has room for a copy of `page`. */
  const pageRoom = (page: Page): boolean =>
    store.doc.pages.length < MAX_PAGES && allItems(store.doc).length + page.items.length <= MAX_ITEMS

  function dupPage(page: Page, focus: 'row' | string): void {
    if (dis) return
    if (!pageRoom(page)) { say(t('This form has no room for another copy of this page')); return }
    change(() => {
      const copy = duplicatePage(store.doc, page.id)
      if (!copy) return
      multi.clear()
      sel = { kind: 'page', id: copy.id }
      if (tab === 'form') tab = 'question'
      wantFocus = focus === 'row' ? `row:${copy.id}` : `${copy.id}|dup`
    })
    say(t('Page duplicated'))
  }

  // ─── many at once

  /** What an action on `id` acts on: every picked item when `id` is one of
   *  them, else `id` alone. */
  const targetsOf = (id: string): string[] => (multi.size > 1 && multi.has(id) ? inFormOrder(store.doc, multi) : [id])

  /** Redraw, keeping focus on outline row `id`. */
  function redrawOn(id: string): void {
    wantFocus = `row:${id}`
    render()
    wantFocus = null
  }

  function rowClick(e: MouseEvent, id: string): void {
    if (!dis && (e.ctrlKey || e.metaKey)) {
      if (!multi.size && sel.kind === 'item') multi.add(sel.id)
      if (multi.has(id)) multi.delete(id)
      else multi.add(id)
      // the inspector shows the anchor; when it leaves the set, the first of the rest
      if (sel.kind !== 'item' || !multi.has(sel.id)) {
        const f = inFormOrder(store.doc, multi)[0]
        if (f) sel = { kind: 'item', id: f }
      }
      redrawOn(id)
      return
    }
    if (!dis && e.shiftKey && sel.kind === 'item') { extendTo(id); return }
    pick({ kind: 'item', id })
  }

  /** Pick every item from the anchor (the selection) to `id`. */
  function extendTo(id: string): void {
    const anchor = sel.kind === 'item' ? sel.id : id
    if (sel.kind !== 'item') sel = { kind: 'item', id }
    const order = allItems(store.doc).map((i) => i.id)
    const a = order.indexOf(anchor)
    const b = order.indexOf(id)
    if (a < 0 || b < 0) return
    multi = new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1))
    redrawOn(id)
  }

  /** The outline's own keys for picking several and for the context menu.
   *  True when the key was used. */
  function fastKeys(e: KeyboardEvent, li: HTMLLIElement, all: HTMLLIElement[], id: string, item: Item | undefined): boolean {
    if (composing(e)) return true
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      if (id === 'form' || dis) return false
      e.preventDefault()
      kbdMenuAt = Date.now()
      const r = li.getBoundingClientRect()
      contextFor(id, r.left + 24, r.bottom - 4, li)
      return true
    }
    if (dis || !item) {
      if (e.key === 'Escape' && multi.size) { e.preventDefault(); multi.clear(); redrawOn(id); return true }
      return false
    }
    if (e.shiftKey && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const items = all.filter((r) => !!itemOf(r.dataset.row ?? ''))
      const next = items[items.indexOf(li) + (e.key === 'ArrowDown' ? 1 : -1)]
      if (next?.dataset.row) {
        if (sel.kind !== 'item') sel = { kind: 'item', id }
        extendTo(next.dataset.row)
      }
      return true
    }
    if ((e.ctrlKey || e.metaKey) && e.key === ' ') {
      e.preventDefault()
      rowClick(new MouseEvent('click', { ctrlKey: true }), id)
      return true
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      bulkDelete(targetsOf(id))
      return true
    }
    if (e.key === 'Escape' && multi.size) {
      e.preventDefault()
      multi.clear()
      redrawOn(id)
      return true
    }
    return false
  }

  function bulkRequired(ids: string[], on: boolean): void {
    if (dis) return
    change(() => { setRequired(store.doc, ids, on) })
  }

  function bulkMove(ids: string[], pageId: string): void {
    if (dis || !ids.length) return
    change(() => {
      moveToPage(store.doc, ids, pageId)
      wantFocus = `row:${ids[0]}`
    })
    say(t('Moved: {n}', { n: ids.length }))
  }

  function bulkDuplicate(ids: string[]): void {
    if (dis || !ids.length) return
    if (allItems(store.doc).length + ids.length > MAX_ITEMS) { say(t('This form is full')); return }
    change(() => {
      const copies = duplicateItems(store.doc, ids)
      if (!copies.length) return
      multi = copies.length > 1 ? new Set(copies.map((c) => c.id)) : new Set()
      sel = { kind: 'item', id: copies[0].id }
      wantFocus = `row:${copies[0].id}`
    })
    say(t('Duplicated: {n}', { n: ids.length }))
  }

  function bulkDelete(ids: string[]): void {
    if (dis || !ids.length) return
    if (ids.length > 1 && !confirm(t('Delete the {n} selected items?', { n: ids.length }))) return
    const gone = new Set(ids)
    const order = allItems(store.doc)
    const lastAt = order.findIndex((i) => i.id === ids[ids.length - 1])
    const near = order.slice(lastAt + 1).find((i) => !gone.has(i.id)) ?? order.slice(0, lastAt).reverse().find((i) => !gone.has(i.id))
    const holder = pageOf(ids[0])
    change(() => {
      deleteItems(store.doc, ids)
      multi.clear()
      sel = near ? { kind: 'item', id: near.id } : holder ? { kind: 'page', id: holder.id } : { kind: 'form' }
      wantFocus = `row:${near ? near.id : holder ? holder.id : 'form'}`
    })
    say(t('Deleted: {n}', { n: ids.length }))
  }

  const pageName = (p: Page, pi: number): string =>
    typeof p.title === 'string' && p.title.trim() ? t('Page {n}: {title}', { n: pi + 1, title: p.title.trim() }) : t('Page {n}', { n: pi + 1 })

  /** One row per page; the page every one of `ids` is already on is off. */
  function pageRows(m: Menu, ids: string[]): void {
    store.doc.pages.forEach((p, pi) => {
      const here = ids.every((id) => p.items.some((i) => i.id === id))
      m.item(pageName(p, pi), () => bulkMove(ids, p.id), { off: here })
    })
  }

  /** The bar over the outline while several items are picked. */
  function bulkBar(): HTMLElement {
    const ids = inFormOrder(store.doc, multi)
    const bar = h('section', 'fmb-bulk')
    bar.setAttribute('aria-label', t('Selected items'))
    const head = h('div', 'fmb-bulk-head')
    head.append(h('span', 'fmb-bulk-count', t('{n} selected', { n: ids.length })),
      iconButton('bulk|clear', 'close', t('Clear selection'), () => { multi.clear(); redrawOn(sel.kind === 'item' ? sel.id : ids[0]) }))
    const acts = h('div', 'fmb-bulk-acts')
    const qs = ids.map(itemOf).filter((i): i is Item => !!i && isQuestion(i))
    const allReq = qs.length > 0 && qs.every((q) => q.required === true)
    const req = button('bulk|req', allReq ? t('Make optional') : t('Make required'), () => bulkRequired(ids, !allReq), undefined, 'fmb-bulk-btn')
    if (!qs.length) req.disabled = true
    acts.append(req)
    if (store.doc.pages.length > 1) {
      const move = createMenu(t('Move to page…'), t('Move to page…'), { fill: () => pageRows(move, ids) })
      menus.push(move)
      move.trigger.classList.add('fm-btn', 'fmb-bulk-btn')
      reg(move.trigger, 'bulk|move')
      acts.append(move.root)
    }
    const dup = button('bulk|dup', t('Duplicate'), () => bulkDuplicate(ids), undefined, 'fmb-bulk-btn')
    if (allItems(store.doc).length + ids.length > MAX_ITEMS) dup.disabled = true
    acts.append(dup, button('bulk|del', t('Delete'), () => bulkDelete(ids), undefined, 'fmb-bulk-btn fm-danger'))
    bar.append(head, acts)
    return bar
  }

  /** The item or page a canvas element belongs to. */
  function canvasTarget(el: HTMLElement): { id: string; el: HTMLElement } | null {
    const card = el.closest<HTMLElement>('[data-item]')
    if (card?.dataset.item) return { id: card.dataset.item, el }
    const band = el.closest<HTMLElement>('[data-page]')
    if (band?.dataset.page) return { id: band.dataset.page, el }
    return null
  }

  /** The context menu of an item (or of every picked item) or of a page. */
  function contextFor(id: string, x: number, y: number, from: HTMLElement): void {
    if (dis) return
    const page = store.doc.pages.find((p) => p.id === id)
    const item = page ? undefined : itemOf(id)
    if (!page && !item) return
    const back = (): void => {
      if (from.isConnected) from.focus()
      else focusKey(`row:${id}`)
    }
    openContextMenu(frame, x, y, page ? t('Page actions') : t('Question actions'), (m) => {
      if (page) {
        m.item(t('Duplicate page'), () => dupPage(page, 'row'), { off: !pageRoom(page) })
        if (store.doc.pages.length > 1) m.item(t('Delete page'), () => removePage(page))
        return
      }
      const ids = targetsOf(id)
      const qs = ids.map(itemOf).filter((i): i is Item => !!i && isQuestion(i))
      const allReq = qs.length > 0 && qs.every((q) => q.required === true)
      if (qs.length) m.item(allReq ? t('Make optional') : t('Make required'), () => bulkRequired(ids, !allReq))
      if (store.doc.pages.length > 1) {
        m.item(t('Move to page…'), () => {
          m.menu.replaceChildren()
          pageRows(m, ids)
          first(m)
        }, { keepOpen: true })
      }
      m.item(t('Duplicate'), () => bulkDuplicate(ids), { off: allItems(store.doc).length + ids.length > MAX_ITEMS })
      m.separator()
      m.item(ids.length > 1 ? t('Delete {n} items', { n: ids.length }) : t('Delete'), () => bulkDelete(ids))
    }, back)
  }

  // ───────────────────────────────────────────────────────────── the frame

  const frame = h('div', 'fmb')
  frame.dataset.builder = ''
  const outlineEl = h('nav', 'fmb-outline')
  outlineEl.setAttribute('aria-label', t('Questions'))
  const canvasEl = h('div', 'fmb-canvas')
  canvasEl.setAttribute('role', 'region')
  canvasEl.setAttribute('aria-label', t('Form'))
  const inspEl = h('div', 'fmb-insp')
  const left = createPanel({
    content: outlineEl, side: 'start', defaultWidth: 256, minWidth: 200, maxWidth: 420,
    storageKey: 'bento-form-outline', label: t('Questions'),
  })
  const right = createPanel({
    content: inspEl, side: 'end', defaultWidth: 312, minWidth: 264, maxWidth: 480,
    storageKey: 'bento-form-inspector', label: t('Properties'),
  })
  const nameToggle = (p: Panel, show: string, hide: string): void => {
    const b = p.resizer.querySelector<HTMLButtonElement>('.bkp-toggle')
    if (!b) return
    const paint = (): void => {
      const label = p.collapsed ? show : hide
      b.setAttribute('aria-label', label)
      b.title = label
    }
    paint()
    p.onChange(paint)
  }
  nameToggle(left, t('Show questions'), t('Hide questions'))
  nameToggle(right, t('Show properties'), t('Hide properties'))
  const toastEl = h('div', 'fmb-toast')
  toastEl.setAttribute('role', 'status')
  toastEl.setAttribute('aria-live', 'polite')
  frame.append(left.root, canvasEl, right.root, toastEl)
  root.classList.add('fm-panel-build')
  root.append(frame)

  // Esc in the canvas, outside a field: back to the form's own settings.
  canvasEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || sel.kind === 'form') return
    const tgt = e.target as HTMLElement
    if (tgt.closest('.bkm')) return
    e.preventDefault()
    const was = 'id' in sel ? sel.id : ''
    pick({ kind: 'form' }, `row:${was}`)
  })
  // A click on the canvas's empty margin leaves the selection where it is: a
  // stray click must never throw away what the inspector shows.

  // A right-click (or Shift+F10, or the context-menu key) on a card or a page
  // band: that item's or that page's actions. Inside a text field the
  // browser's own menu stays: it holds spelling and paste.
  canvasEl.addEventListener('contextmenu', (e) => {
    const tgt = e.target as HTMLElement
    if (dis || typing(tgt) || tgt.closest('.bkm')) return
    const at = canvasTarget(tgt)
    if (!at) return
    e.preventDefault()
    if (kbdEcho()) return
    contextFor(at.id, e.clientX, e.clientY, at.el)
  })
  canvasEl.addEventListener('keydown', (e) => {
    if (!(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) || composing(e)) return
    const tgt = e.target as HTMLElement
    if (dis || typing(tgt) || tgt.closest('.bkm')) return
    const at = canvasTarget(tgt)
    if (!at) return
    e.preventDefault()
    kbdMenuAt = Date.now()
    const r = tgt.getBoundingClientRect()
    contextFor(at.id, r.left + 16, r.top + Math.min(r.height, 28), tgt)
  })
  // Text pasted onto the form (not into a field) becomes questions, after the selection.
  const onPaste = (e: ClipboardEvent): void => {
    const tgt = e.target as HTMLElement | null
    if (dis || !tgt || typing(tgt) || !(tgt === document.body || frame.contains(tgt)) || tgt.closest('.bkm, [data-quick]')) return
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (!text.trim()) return
    e.preventDefault()
    pasteOutline(text, insertAt())
  }
  document.addEventListener('paste', onPaste)

  const off = store.on('doc', () => {
    if (!own) { render(); return }
    renumber()
    for (const fn of soft) fn()
  })
  render()

  return () => {
    off()
    closeQuick?.()
    document.removeEventListener('paste', onPaste)
    window.clearTimeout(toastTimer)
    for (const t0 of tips) t0()
    for (const t0 of toolTips) t0()
    for (const m of menus) m.destroy()
    moreMenu?.destroy()
    left.destroy()
    right.destroy()
    if (o.tools) o.tools.replaceChildren()
    root.classList.remove('fm-panel-build')
    root.replaceChildren()
  }
}
