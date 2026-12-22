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
//   5. CONDITIONS ARE DATA and may only name an EARLIER question (or a
//      calculation).
//
// Where the editors live: the card edits the words and the options; the
// inspector's Question tab holds the type, validation, a file's options,
// "Insert answer…", what each answer adds to a calculation and the quiz; its
// Logic tab the conditions, "Go to a page based on the answer", a page's
// "After this page" rules and the flow; its Form tab everything that belongs
// to the whole form (closing, endings, calculations, where responses come
// back, the collector, Prefilled link…, Translate…, Design).

import { t } from './i18n.ts'
import { MAX_FILE_BYTES, acceptList, parseAccept } from './attach.ts'
import {
  HAS_OPTIONS, ITEM_TYPES, OPTION_TYPES, OTHER_ID, OTHER_TYPES, MAX_ITEMS, MAX_LABEL, MAX_OPTIONS, MAX_PAGES, MAX_TEXT_ANSWER, PATTERN_MAX,
  KEY_FIELDS, MAX_ENDINGS, MAX_FEEDBACK, MAX_JUMPS, RATING_DEFAULT_MAX, RATING_MAX_MAX, RATING_MIN_MAX, SUBMIT, allItems, isSafeId, newItem, uid,
  ADD_ANSWER_TYPES, ADD_KEYS, MAX_ADD, MAX_VARS, varOfRef, varRef,
  type Adds, type Cond, type CondOp, type Ending, type Item, type ItemType, type Option, type Page, type ShowIf, type Var,
  KIOSK_IDLE_DEFAULT, KIOSK_IDLE_MAX, KIOSK_RETURN_DEFAULT, KIOSK_RETURN_MAX, kioskValue,
} from './model.ts'
import { addsTo, hasOther, lint, ratingMax, varsList } from './logic.ts'
import { PATTERN_PRESETS, compilePattern, dropRules, isClosed, presetOf, type PatternPreset } from './rules.ts'
import { freeParam, paramOf, recallReadable } from './recall.ts'
import { openPrefillDialog, recallHint, withInsert, type RecallChoice } from './recallui.ts'
import type { BuilderOpts, Lint, Unmount } from './contract.ts'
import { isReturnAddress, MAX_RETURN_TO } from './returnmail.ts'
import { designPanel } from './design.ts'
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
import './builderport.css'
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
    case 'text': case 'paragraph': case 'date': case 'hidden': return ['is', 'isNot', 'answered', 'empty']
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
  dropRules(item)
  if (type !== 'file') { delete item.accept; delete item.maxSize }
  if (type === 'note') delete item.required
  if (!GRADED.includes(type)) for (const k of KEY_FIELDS) delete item[k]
  // what an answer adds belongs to the kind of answer
  if (type !== 'yesno') { delete item.addYes; delete item.addNo }
  if (!ADD_ANSWER_TYPES.includes(type)) delete item.addAnswer
  if (!OPTION_TYPES.includes(type) && Array.isArray(item.options)) for (const o of item.options) delete o.add
  retypeHidden(item, was, type)
}

/** A hidden field keeps its name in `param` and an EMPTY label: a build that
 *  does not know the type shows the label to respondents (DECISIONS.md
 *  2026-12-21). Its name comes from the label it had, and goes back to it. */
function retypeHidden(item: Item, was: string, type: ItemType): void {
  if (type === 'hidden') {
    const slug = item.label.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64)
    if (!isSafeId(item.param)) item.param = slug || 'field1'
    item.label = ''
    delete item.help
    delete item.required
  } else if (was === 'hidden') {
    if (!item.label.trim() && isSafeId(item.param)) item.label = item.param
    delete item.param
  }
}

/** The comparisons a calculation offers. An older build reads a condition on
 *  a calculation as one on an unanswered question, for which these three are
 *  all false (`is not` would be true, so it is not offered). */
const VAR_OPS: CondOp[] = ['is', 'lt', 'gt']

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
  /** where the inspector's soft updaters start in `soft` */
  let inspSoft = 0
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
    !isKnown(item) ? t('Unknown item') : item.type === 'note' ? t('Text block')
      : item.type === 'hidden' ? t('Hidden field') : t('Question {n}', { n: num.get(item.id) ?? 0 })

  /** What a question is called in a button's name and in a warning. */
  function nameOf(item: Item): string {
    if (item.type === 'hidden') return paramOf(item)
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
      case 'signature': return t('Signature')
      case 'file': return t('File upload')
      case 'note': return t('Text block')
      case 'hidden': return t('Hidden field')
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

  /** settings.returnTo: where "Email my response" sends a sealed code. */
  function returnToField(): HTMLElement {
    const hint = h('p', 'fm-build-hint')
    hint.id = 'fm-returnto-hint'
    const say = (v: string): void => setText(hint, v && !isReturnAddress(v)
      ? t('Respondents will not be offered this address. Use a plain address such as name@example.com.')
      : t('After submitting, respondents can email you their response. The email carries only sealed text that this file alone can open.'))
    const input = textInput('form|returnTo', store.doc.settings?.returnTo ?? '', (v) => {
      const a = v.trim()
      say(a)
      edit(() => {
        const s = (store.doc.settings ??= {})
        if (a) s.returnTo = a
        else delete s.returnTo
      })
    }, MAX_RETURN_TO)
    input.type = 'email'
    input.autocomplete = 'email'
    input.setAttribute('aria-describedby', hint.id)
    say(input.value.trim())
    const wrap = h('div', 'fm-build-returnto')
    wrap.append(field(t('Responses come back to (email, optional)'), input), hint)
    return wrap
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
    const flow = flowLintText(l)
    if (flow) return flow
    const calc = calcLintText(l)
    if (calc) return calc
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
      case 'badPattern': return t('{name} has a pattern that cannot be used, so answers are not checked against it', { name })
      case 'recallMissing':
        return l.item ? t('{name} recalls an answer to a question that does not exist', { name }) : t('The confirmation message recalls an answer to a question that does not exist')
      case 'recallLater': return t('{name} recalls an answer that is not given until later', { name })
      case 'noParam': return t('{name} needs a name made of letters, digits, - or _', { name: kindOf(item ?? { id: '', type: 'hidden', label: '' }) })
      case 'paramTaken': return t('Another hidden field is already called {name}', { name })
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

      const { qSel, target: offeredTarget, seen: target, isVar } = qSelect(k, cond, order, upTo)
      const ops = isVar ? [...VAR_OPS] : opsFor(offeredTarget)
      if (!ops.includes(cond.op)) ops.unshift(cond.op)
      const opSel = select(`${k}:op`, ops.map(opName), ops.indexOf(cond.op), (i) => change(() => {
        cond.op = ops[i]
        if (cond.op === 'answered' || cond.op === 'empty') delete cond.v
      }))
      opSel.setAttribute('aria-label', t('Comparison'))
      row.append(qSel, opSel)

      if (cond.op !== 'answered' && cond.op !== 'empty') {
        const valueName = t('Value')
        if (isVar) {
          const v = numInput(`${k}:v`, typeof cond.v === 'number' ? cond.v : parseNum(String(cond.v ?? '')), (n) => edit(() => {
            if (n === undefined) delete cond.v
            else cond.v = n
          }))
          v.setAttribute('aria-label', valueName)
          row.append(v)
        } else if (target && OPTION_TYPES.includes(target.type)) {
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

      row.append(button(`${k}:del`, t('Remove'), () => {
        const next = rows.filter((_, i) => i !== ri)
        change(() => put(next, mode), next.length ? `${scope}|cond:${Math.min(ri, next.length - 1)}:q` : addKey)
      }, () => t('Remove condition {n}', { n: ri + 1 }), 'fm-quiet'))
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

  /**
   * The [question] select of one condition: the first `upTo` questions of
   * `order`, then the calculations (in a group of their own, so they read as
   * what they are). A condition on a missing or later question, or a missing
   * calculation, is shown for what it is, not silently repointed.
   */
  function qSelect(k: string, cond: Cond, order: Item[], upTo: number, refocus?: string): { qSel: HTMLSelectElement; target: Item | undefined; seen: Item | undefined; isVar: boolean } {
    const vars = varsList(store.doc)
    const vid = varOfRef(cond.q)
    const vi = vid === undefined ? -1 : vars.findIndex((v) => v.id === vid)
    const at = vid === undefined ? order.findIndex((q) => q.id === cond.q) : -1
    const offered = at >= 0 && at < upTo
    const qText = (q: Item): string => `${num.get(q.id) ?? ''}. ${nameOf(q)}`
    const names = order.slice(0, upTo).map(qText)
    const known = offered || vi >= 0
    if (!known) names.push(vid !== undefined ? t('(a missing calculation)') : at >= 0 ? t('(a later question)') : t('(a missing question)'))
    const base = names.length
    names.push(...vars.map(varName))
    const qSel = select(`${k}:q`, names, offered ? at : vi >= 0 ? base + vi : upTo, (i) => {
      const q = i < upTo ? order[i] : undefined
      const v = i >= base ? vars[i - base] : undefined
      if (!q && !v) return
      change(() => {
        if (q) {
          cond.q = q.id
          if (!opsFor(q).includes(cond.op)) cond.op = opsFor(q)[0]
        } else if (v) {
          // from a question, "is more than" is the usual test of a score
          if (vid === undefined || !VAR_OPS.includes(cond.op)) cond.op = 'gt'
          cond.q = varRef(v.id)
        }
        delete cond.v
      }, refocus)
    })
    if (vars.length) {
      const group = h('optgroup')
      group.label = t('Calculations')
      const picked = qSel.selectedIndex
      group.append(...[...qSel.options].slice(base))
      qSel.append(group)
      qSel.selectedIndex = picked
    }
    qSel.setAttribute('aria-label', vars.length ? t('Question or calculation') : t('Question'))
    soft.push(() => {
      for (let i = 0; i < upTo; i++) if (qSel.options[i]) setText(qSel.options[i], qText(order[i]))
      vars.forEach((v, j) => { if (qSel.options[base + j]) setText(qSel.options[base + j], varName(v)) })
    })
    // `target` is the question when it is offered; `seen` also when it comes later
    return { qSel, target: offered ? order[at] : undefined, seen: at >= 0 ? order[at] : undefined, isVar: vi >= 0 }
  }

  // ───────────────────────────────────────────────────────────── calculations
  //
  // Self-contained: the Calculations editor in Settings and the "adds to"
  // rows under an option, a yes/no question and a number, scale or rating.

  const varName = (v: Var): string => {
    const raw = typeof v.name === 'string' ? v.name.trim().replace(/\s+/g, ' ') : ''
    return raw ? (raw.length > NAME_MAX ? `${raw.slice(0, NAME_MAX)}…` : raw) : t('Untitled calculation')
  }

  /** The variables, each with its name, its start, the token that shows it,
   *  and Remove; then "Add calculation". */
  function calcEditor(): HTMLElement {
    const doc = store.doc
    const vars = Array.isArray(doc.vars) ? doc.vars : []
    const box = h('div', 'fm-calc')
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', t('Calculations'))
    box.append(h('h3', 'fm-build-h', t('Calculations')),
      h('p', 'fm-build-hint', t('A calculation adds up what the answers are worth: a score, a price, a personality type. Set what each answer adds on the question, test it in a condition or an ending, and show it after Submit with its token.')))
    // the form copy computes these, so their weights are readable in it; points are not in it at all
    if (vars.length) box.append(h('p', 'fm-build-hint fm-calc-open', t('What each answer adds travels inside the form, and anyone who has the file can find it. In a graded quiz, use points instead: they stay in this file.')))
    vars.forEach((v, vi) => {
      if (!v || typeof v !== 'object') return
      const row = h('div', 'fm-calc-var')
      row.setAttribute('role', 'group')
      row.setAttribute('aria-label', t('Calculation {n}', { n: vi + 1 }))
      row.dataset.var = String(vi)
      const name = textInput(`${v.id}|label`, typeof v.name === 'string' ? v.name : '', (x) => edit(() => { v.name = x }), 120)
      const start = numInput(`${v.id}|start`, typeof v.start === 'number' ? v.start : undefined, (n) => edit(() => {
        if (n === undefined || n === 0 || Math.abs(n) > MAX_ADD) delete v.start
        else v.start = n
      }))
      start.placeholder = '0'
      const token = h('code', 'fm-calc-token', `{{var:${v.id}}}`)
      const show = h('span', 'fm-calc-show')
      show.append(h('span', 'fm-build-cap', t('Show it with')), token)
      row.append(
        field(t('Calculation name'), name),
        field(t('Starts at'), start, 'fm-build-narrow'),
        show,
        button(`${v.id}|del`, t('Remove'), () => {
          const rest = vars.filter((_, i) => i !== vi)
          const near = rest[Math.min(vi, rest.length - 1)]
          change(() => {
            if (rest.length) store.doc.vars = rest
            else delete store.doc.vars
            // what answers add to it goes with it; a condition on it stays, and lint says so
            for (const item of allItems(store.doc)) {
              for (const key of ADD_KEYS) dropAdd(item, key, v.id)
              if (Array.isArray(item.options)) for (const o of item.options) dropAdd(o, 'add', v.id)
            }
          }, near ? `${near.id}|label` : 'form|var:add')
        }, () => t('Remove calculation: {name}', { name: varName(v) }), 'fm-quiet fm-danger'),
      )
      box.append(row)
    })
    const add = button('form|var:add', t('Add calculation'), () => {
      const v: Var = { id: uid('v'), name: t('Calculation {n}', { n: vars.length + 1 }) }
      change(() => { store.doc.vars = [...vars, v] }, `${v.id}|label`)
    }, undefined, 'fm-quiet')
    if (vars.length >= MAX_VARS) add.disabled = true
    box.append(add)
    return box
  }

  function dropAdd(o: Record<string, unknown>, key: string, id: string): void {
    const m = o[key]
    if (!m || typeof m !== 'object' || Array.isArray(m) || !Object.hasOwn(m, id)) return
    delete (m as Adds)[id]
    if (!Object.keys(m).length) delete o[key]
  }

  /**
   * One row of "adds to" inputs: a number per calculation, stored in
   * `holder[key]` under the variable's id. Empty or 0 removes the entry. A
   * number past MAX_ADD removes it too (never the shorter number typed on the
   * way to it), and the field says so. null while the
   * form has no calculations.
   */
  function addsRow(k: string, holder: Record<string, unknown>, key: string, caption: string, aria: (calc: string) => string): HTMLElement | null {
    const vars = varsList(store.doc)
    if (!vars.length) return null
    const row = h('div', 'fm-calc-adds')
    row.setAttribute('role', 'group')
    row.append(h('span', 'fm-calc-cap', caption))
    soft.push(() => setAttr(row, 'aria-label', caption))
    for (const v of vars) {
      const input = numInput(`${k}:add:${v.id}`, addsTo(holder[key], v.id), (n) => {
        const ok = n === undefined || Math.abs(n) <= MAX_ADD
        if (ok) input.removeAttribute('aria-invalid')
        else input.setAttribute('aria-invalid', 'true')
        edit(() => {
          const cur = holder[key]
          const m: Adds = cur && typeof cur === 'object' && !Array.isArray(cur) ? cur as Adds : {}
          // a number too big adds nothing (not what was typed before it)
          if (!ok || n === undefined || n === 0) delete m[v.id]
          else m[v.id] = n
          if (Object.keys(m).length) holder[key] = m
          else delete holder[key]
        })
      })
      input.placeholder = '0'
      input.classList.add('fm-calc-in')
      soft.push(() => setAttr(input, 'aria-label', aria(varName(v))))
      const l = h('label', 'fm-calc-one')
      const name = h('span', 'fm-calc-name')
      soft.push(() => setText(name, varName(v)))
      l.append(name, input)
      row.append(l)
    }
    return row
  }

  /** What a yes/no, number, scale or rating answer adds (its options' rows
   *  are listEditor's). null when there is nothing to show. */
  function itemAdds(item: Item): HTMLElement | null {
    if (item.type === 'yesno') {
      const yes = addsRow(`${item.id}|yes`, item, 'addYes', t('Yes adds'),
        (calc) => once(t('Yes adds to {calc}: {name}', slots('calc', 'name')), { calc, name: nameOf(item) }))
      const no = addsRow(`${item.id}|no`, item, 'addNo', t('No adds'),
        (calc) => once(t('No adds to {calc}: {name}', slots('calc', 'name')), { calc, name: nameOf(item) }))
      if (!yes || !no) return null
      const box = h('div', 'fm-calc-item')
      box.append(yes, no)
      return box
    }
    if (ADD_ANSWER_TYPES.includes(item.type)) {
      return addsRow(`${item.id}|answer`, item, 'addAnswer', t('The answer times this adds'),
        (calc) => once(t('The answer times this adds to {calc}: {name}', slots('calc', 'name')), { calc, name: nameOf(item) }))
    }
    return null
  }

  // ───────────────────────────────────────────────────────────── branching
  //
  // Self-contained: the "After this page" editor, the per-question "go to a
  // page based on the answer" shortcut, the endings editor and the flow
  // overview. Each is called from one short line in card() or build().

  /** "Page 2" or "Page 2: Title", for a destination or a warning. */
  function pageName(p: Page): string {
    const n = store.doc.pages.indexOf(p) + 1
    const raw = typeof p.title === 'string' ? p.title.trim().replace(/\s+/g, ' ') : ''
    const title = raw.length > NAME_MAX ? `${raw.slice(0, NAME_MAX)}…` : raw
    return title ? t('Page {n}: {title}', { n, title }) : t('Page {n}', { n })
  }

  /** The one condition of a rule this editor can show, or null when the
   *  rule was written with more (by hand, or by another tool). */
  function single(s: unknown): Cond | null {
    if (!s || typeof s !== 'object') return null
    const { all, any } = s as ShowIf
    if (Array.isArray(any) && any.length) return null
    return Array.isArray(all) && all.length === 1 && all[0] && typeof all[0] === 'object' ? all[0] : null
  }
  const noConds = (s: unknown): boolean => {
    if (!s || typeof s !== 'object') return true
    const { all, any } = s as ShowIf
    return !(Array.isArray(all) && all.length) && !(Array.isArray(any) && any.length)
  }

  /** The controls of one condition, [question] [comparison] [value?],
   *  offering the first `upTo` questions of `order` (as condEditor does). */
  function condControls(k: string, cond: Cond, order: Item[], upTo: number): HTMLElement[] {
    const { qSel, target, isVar } = qSelect(k, cond, order, upTo, `${k}:q`)
    const ops = isVar ? [...VAR_OPS] : opsFor(target)
    if (!ops.includes(cond.op)) ops.unshift(cond.op)
    const opSel = select(`${k}:op`, ops.map(opName), ops.indexOf(cond.op), (i) => change(() => {
      cond.op = ops[i]
      if (cond.op === 'answered' || cond.op === 'empty') delete cond.v
    }, `${k}:op`))
    opSel.setAttribute('aria-label', t('Comparison'))
    const out: HTMLElement[] = [qSel, opSel]
    if (cond.op === 'answered' || cond.op === 'empty') return out
    let v: HTMLElement
    const choose = (names: string[], ids: string[]): HTMLSelectElement =>
      select(`${k}:v`, [t('Choose…'), ...names], ids.indexOf(String(cond.v)) + 1, (i) => edit(() => {
        if (i > 0 && ids[i - 1] !== undefined) cond.v = ids[i - 1]
        else delete cond.v
      }))
    if (!isVar && target && OPTION_TYPES.includes(target.type)) {
      const opts: Option[] = [...(target.options ?? []), ...(hasOther(target) ? [{ id: OTHER_ID, label: t('Other') }] : [])]
      v = choose(opts.map((x) => x.label), opts.map((x) => x.id))
    } else if (target?.type === 'yesno') {
      v = choose([t('Yes'), t('No')], ['yes', 'no'])
    } else if (isVar || (target && (target.type === 'number' || target.type === 'scale' || target.type === 'rating'))) {
      v = numInput(`${k}:v`, typeof cond.v === 'number' ? cond.v : parseNum(String(cond.v ?? '')), (n) => edit(() => {
        if (n === undefined) delete cond.v
        else cond.v = n
      }))
    } else {
      const ti = textInput(`${k}:v`, cond.v === undefined ? '' : String(cond.v), (s) => edit(() => {
        if (s === '') delete cond.v
        else cond.v = s
      }))
      if (target?.type === 'date') { ti.type = 'date'; ti.removeAttribute('dir') }
      v = ti
    }
    v.setAttribute('aria-label', t('Value'))
    out.push(v)
    return out
  }

  /**
   * A destination picker: the pages after `pi`, then Submit, after any
   * `lead` entries. A destination that is missing or not later is shown for
   * what it is (it is ignored when the form is filled), not silently moved.
   * `onPick` gets undefined for a lead entry.
   */
  function destSelect(key: string, pi: number, lead: string[], current: string | undefined, onPick: (to: string | undefined, i: number) => void): HTMLSelectElement {
    const pages = store.doc.pages
    const later = pages.slice(pi + 1)
    const ids = [...later.map((p) => p.id), SUBMIT]
    const names = (): string[] => [...lead, ...later.map(pageName), t('Submit')]
    const list = names()
    let at = current === undefined ? 0 : ids.indexOf(current)
    if (current !== undefined) {
      if (at >= 0) at += lead.length
      else {
        list.push(pages.some((p) => p.id === current) ? t('(an earlier page)') : t('(a missing page)'))
        at = list.length - 1
      }
    }
    const sel = select(key, list, at, (i) => {
      if (i < lead.length) onPick(undefined, i)
      else if (ids[i - lead.length] !== undefined) onPick(ids[i - lead.length], i)
    })
    soft.push(() => names().forEach((n, i) => { if (sel.options[i]) setText(sel.options[i], n) }))
    return sel
  }

  /** What happens after a page: its jump rules, then where it goes otherwise.
   *  `upTo` = the questions on this page or an earlier one. */
  function afterEditor(page: Page, pi: number, order: Item[], upTo: number): HTMLElement | null {
    const pages = store.doc.pages
    const jumps = Array.isArray(page.jumps) ? page.jumps : []
    if (pi >= pages.length - 1 && !jumps.length && page.next === undefined) return null
    const box = h('div', 'fm-flow')
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', t('After page {n}', { n: pi + 1 }))
    box.dataset.after = page.id
    box.append(h('span', 'fm-build-cap', t('After this page')))
    const scope = `${page.id}|jump`

    jumps.forEach((jump, ji) => {
      const k = `${scope}:${ji}`
      const row = h('div', 'fm-build-cond-row fm-flow-rule')
      row.setAttribute('role', 'group')
      row.setAttribute('aria-label', t('Rule {n}', { n: ji + 1 }))
      const cond = single(jump?.if)
      row.append(h('span', 'fm-flow-word', t('If')))
      if (cond) row.append(...condControls(k, cond, order, upTo))
      else row.append(h('span', 'fm-build-hint', noConds(jump?.if) ? t('always') : t('conditions set outside this editor hold')))
      row.append(h('span', 'fm-flow-word', t('go to')))
      const to = destSelect(`${k}:to`, pi, [], typeof jump?.to === 'string' ? jump.to : undefined, (dest) => {
        if (dest !== undefined) change(() => { jump.to = dest }, `${k}:to`)
      })
      to.setAttribute('aria-label', t('Go to'))
      row.append(to)
      row.append(button(`${k}:del`, t('Remove'), () => {
        const rest = jumps.filter((_, i) => i !== ji)
        change(() => {
          if (rest.length) page.jumps = rest
          else delete page.jumps
        }, rest.length ? `${scope}:${Math.min(ji, rest.length - 1)}:to` : `${scope}:add`)
      }, () => t('Remove rule {n}', { n: ji + 1 }), 'fm-quiet'))
      box.append(row)
    })

    const add = button(`${scope}:add`, t('Add rule'), () => {
      const q = order[upTo - 1]
      if (!q) return
      const to = pages[pi + 1]?.id ?? SUBMIT
      change(() => { page.jumps = [...jumps, { if: { all: [{ q: q.id, op: opsFor(q)[0] }] }, to }] }, `${scope}:${jumps.length}:q`)
    }, () => t('Add a rule after page {n}', { n: pi + 1 }), 'fm-quiet')
    if (!upTo || jumps.length >= MAX_JUMPS) add.disabled = true
    box.append(add)

    const next = destSelect(`${page.id}|next`, pi, [t('Next page')], page.next, (dest) => change(() => {
      if (dest === undefined) delete page.next
      else page.next = dest
    }, `${page.id}|next`))
    box.append(field(jumps.length ? t('Otherwise go to') : t('Go to'), next, 'fm-build-narrow'))
    return box
  }

  /** On a choice, dropdown or yes/no question: one rule per answer, each
   *  going to the next page for the owner to repoint. */
  function branchShortcut(page: Page, item: Item): HTMLElement | null {
    if (item.type !== 'choice' && item.type !== 'dropdown' && item.type !== 'yesno') return null
    const pages = store.doc.pages
    const pi = pages.indexOf(page)
    if (pi < 0 || pi >= pages.length - 1) return null
    const values = item.type === 'yesno' ? ['yes', 'no']
      : [...(item.options ?? []).map((x) => x.id), ...(hasOther(item) ? [OTHER_ID] : [])]
    const jumps = Array.isArray(page.jumps) ? page.jumps : []
    // once there are rules on this question, they are edited after the page
    if (jumps.some((j) => single(j?.if)?.q === item.id)) return null
    const b = button(`${item.id}|branch`, t('Go to a page based on the answer'), () => {
      const to = pages[pi + 1].id
      // the rules it makes are edited after the page: its Logic tab
      sel = { kind: 'page', id: page.id }
      tab = 'logic'
      change(() => {
        page.jumps = [...jumps, ...values.map((v) => ({ if: { all: [{ q: item.id, op: 'is' as const, v }] }, to }))].slice(0, MAX_JUMPS)
      }, `${page.id}|jump:${jumps.length}:to`)
    }, () => t('Go to a page based on the answer: {name}', { name: nameOf(item) }), 'fm-quiet fm-flow-branch')
    if (!values.length || jumps.length + values.length > MAX_JUMPS) b.disabled = true
    return b
  }

  /** The endings: after Submit, the first whose condition holds replaces the
   *  confirmation message. Conditions may name any question. */
  function endingsEditor(order: Item[]): HTMLElement {
    const doc = store.doc
    const endings = Array.isArray(doc.endings) ? doc.endings : []
    const box = h('div', 'fm-flow-endings')
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', t('Endings'))
    box.append(h('h3', 'fm-build-h', t('Endings')),
      h('p', 'fm-build-hint', t('After Submit, the first ending whose condition holds is shown instead of the confirmation message.')))
    endings.forEach((e, ei) => {
      const card = h('div', 'fm-flow-ending')
      card.setAttribute('role', 'group')
      card.setAttribute('aria-label', t('Ending {n}', { n: ei + 1 }))
      card.dataset.ending = e.id
      card.append(
        field(t('Ending title'), textInput(`${e.id}|label`, typeof e.title === 'string' ? e.title : '', (v) => edit(() => {
          if (v) e.title = v
          else delete e.title
        }), 300)),
        field(t('Ending text'), textArea(`${e.id}|text`, typeof e.text === 'string' ? e.text : '', (v) => edit(() => { e.text = v }))),
      )
      const cond = single(e.showIf)
      const k = `${e.id}|cond`
      if (noConds(e.showIf)) {
        const add = button(`${k}:add`, t('Show this ending only if…'), () => {
          const q = order[order.length - 1]
          if (q) change(() => { e.showIf = { all: [{ q: q.id, op: opsFor(q)[0] }] } }, `${k}:0:q`)
        }, () => t('Show this ending only if…: {name}', { name: typeof e.title === 'string' && e.title.trim() ? e.title.trim() : t('Ending {n}', { n: ei + 1 }) }), 'fm-quiet')
        if (!order.length) add.disabled = true
        card.append(add)
      } else {
        const row = h('div', 'fm-build-cond-row')
        row.setAttribute('role', 'group')
        row.setAttribute('aria-label', t('Show this ending when'))
        row.append(h('span', 'fm-flow-word', t('Show this ending when')))
        if (cond) row.append(...condControls(`${k}:0`, cond, order, order.length))
        else row.append(h('span', 'fm-build-hint', t('conditions set outside this editor hold')))
        row.append(button(`${k}:del`, t('Remove'), () => change(() => { delete e.showIf }, `${k}:add`),
          () => t('Remove the condition of ending {n}', { n: ei + 1 }), 'fm-quiet'))
        card.append(row)
      }
      card.append(button(`${e.id}|del`, t('Remove ending'), () => {
        const rest = endings.filter((_, i) => i !== ei)
        const near = rest[Math.min(ei, rest.length - 1)]
        change(() => {
          if (rest.length) store.doc.endings = rest
          else delete store.doc.endings
        }, near ? `${near.id}|label` : 'form|ending:add')
      }, () => t('Remove ending {n}', { n: ei + 1 }), 'fm-quiet fm-danger'))
      box.append(card)
    })
    const add = button('form|ending:add', t('Add ending'), () => {
      const e: Ending = { id: uid('end'), text: '' }
      change(() => { store.doc.endings = [...endings, e] }, `${e.id}|label`)
    }, undefined, 'fm-quiet')
    if (endings.length >= MAX_ENDINGS) add.disabled = true
    box.append(add)
    return box
  }

  /** A condition in words, for the flow overview. */
  function condWords(s: unknown): string {
    const c = single(s)
    if (!c) return noConds(s) ? t('always') : t('conditions set outside this editor hold')
    const vid = varOfRef(c.q)
    if (vid !== undefined) {
      const v = varsList(store.doc).find((x) => x.id === vid)
      return `${v ? varName(v) : t('(a missing calculation)')} ${opName(c.op)} ${c.v === undefined ? '…' : String(c.v)}`
    }
    const q = allItems(store.doc).find((i) => i.id === c.q)
    const name = q ? nameOf(q) : t('(a missing question)')
    if (c.op === 'answered' || c.op === 'empty') return `${name} ${opName(c.op)}`
    const v = c.v === undefined ? '…'
      : q?.type === 'yesno' ? (c.v === 'yes' ? t('Yes') : c.v === 'no' ? t('No') : String(c.v))
      : c.v === OTHER_ID ? t('Other')
      : q && OPTION_TYPES.includes(q.type) ? (q.options ?? []).find((x) => x.id === c.v)?.label ?? String(c.v)
      : String(c.v)
    return `${name} ${opName(c.op)} ${v}`
  }

  /** t() with author text in more than one slot, filled in one pass: t()
   *  fills its slots one after another, so a question named "{dest}" would
   *  otherwise take the destination's words into its own. Call it as
   *  once(t(en, slots('a', 'b')), { a, b }). */
  function slots(...keys: string[]): Record<string, string> {
    return Object.fromEntries(keys.map((k) => [k, `\u0000${k}\u0000`]))
  }
  function once(said: string, vars: Record<string, string>): string {
    return said.replace(/\u0000(\w+)\u0000/g, (m, k: string) => vars[k] ?? m)
  }

  /** Where each page can go, in words; null while nothing branches. Plain
   *  text throughout: labels and titles are author content. */
  function flowOverview(): HTMLElement | null {
    const doc = store.doc
    if (!doc.pages.some((p) => (Array.isArray(p.jumps) && p.jumps.length) || p.next !== undefined)) return null
    const box = h('section', 'fm-flow-map')
    box.append(h('h2', 'fm-build-h', t('Flow')))
    const list = h('ol', 'fm-flow-list')
    box.append(list)
    const destName = (pi: number, to: unknown): string => {
      if (to === SUBMIT) return t('Submit')
      const j = doc.pages.findIndex((p) => p.id === to)
      return j > pi ? pageName(doc.pages[j]) : j >= 0 ? t('(an earlier page)') : t('(a missing page)')
    }
    const paint = (): void => {
      list.replaceChildren(...doc.pages.map((p, pi) => {
        const li = h('li')
        li.append(h('strong', undefined, pageName(p)))
        const ul = h('ul')
        const jumps = Array.isArray(p.jumps) ? p.jumps : []
        for (const j of jumps) ul.append(h('li', undefined, once(t('If {cond}: {dest}', slots('cond', 'dest')), { cond: condWords(j?.if), dest: destName(pi, j?.to) })))
        const then = p.next !== undefined ? destName(pi, p.next) : pi < doc.pages.length - 1 ? pageName(doc.pages[pi + 1]) : t('Submit')
        ul.append(h('li', undefined, jumps.length ? t('Otherwise: {dest}', { dest: then }) : t('Then: {dest}', { dest: then })))
        li.append(ul)
        return li
      }))
    }
    paint()
    soft.push(paint)
    return box
  }

  /** The words of a calculation warning, or null for any other code. */
  function calcLintText(l: Lint): string | null {
    const doc = store.doc
    if (l.code === 'varUnused') {
      const v = varsList(doc).find((x) => x.id === l.item)
      return t('No answer changes {name} yet', { name: v ? varName(v) : t('A calculation') })
    }
    if (l.code !== 'varMissing') return null
    if (!l.item) return t('The confirmation message shows a calculation that does not exist')
    const item = allItems(doc).find((i) => i.id === l.item)
    const page = doc.pages.find((p) => p.id === l.item)
    const ei = (Array.isArray(doc.endings) ? doc.endings : []).findIndex((e) => e?.id === l.item)
    const e = ei >= 0 ? doc.endings?.[ei] : undefined
    const title = typeof e?.title === 'string' ? e.title.trim() : ''
    const name = item ? nameOf(item) : page ? pageName(page) : e ? title || t('Ending {n}', { n: ei + 1 }) : t('A question')
    return t('{name} uses a calculation that does not exist', { name })
  }

  /** The words of a branching warning, or null for any other code. */
  function flowLintText(l: Lint): string | null {
    const doc = store.doc
    const page = doc.pages.find((p) => p.id === l.item)
    const name = page ? pageName(page) : t('A page')
    switch (l.code) {
      case 'flowMissing': return t('{name} goes to a page that no longer exists', { name })
      case 'flowBack': return t('{name} goes back to itself or an earlier page, which is ignored', { name })
      case 'flowCondMissing': return t('A rule after {name} depends on a question that no longer exists', { name })
      case 'flowCondLater': return t('A rule after {name} depends on a question that comes after that page', { name })
      case 'pageUnreachable': return t('No path through the form reaches {name}', { name })
      case 'endingCondMissing': {
        const ei = (Array.isArray(doc.endings) ? doc.endings : []).findIndex((e) => e?.id === l.item)
        const e = doc.endings?.[ei]
        const title = typeof e?.title === 'string' ? e.title.trim() : ''
        return t('{name} depends on a question that no longer exists', { name: title || t('Ending {n}', { n: ei + 1 }) })
      }
      default: return null
    }
  }

  // ───────────────────────────────────────────────────────────── recall

  /** The earlier questions an answer can be recalled from. */
  const recallChoices = (order: Item[], upTo: number) => (): RecallChoice[] =>
    order.slice(0, upTo).map((q) => ({ id: q.id, name: `${num.get(q.id) ?? ''}. ${nameOf(q)}` }))

  /** What a token names, as the owner reads it: "Q2: Your name". */
  const tokenName = (id: string): string | null => {
    const q = allItems(store.doc).find((i) => i.id === id)
    if (!q || !isQuestion(q)) return null
    return q.type === 'hidden' ? t('Hidden field: {name}', { name: paramOf(q) }) : `Q${num.get(q.id) ?? ''}: ${nameOf(q)}`
  }

  /** A hidden field's name in the link. Only a usable name is stored; the
   *  field keeps what was typed and says so. */
  function paramEditor(item: Item): HTMLElement {
    const hint = h('p', 'fm-build-hint', t('Respondents never see this field. A link ending like #{name}=value fills it in, and the value is kept with the answers.', { name: paramOf(item) }))
    hint.id = `fmb-${item.id}-param`
    const input = textInput(`${item.id}|label`, isSafeId(item.param) ? item.param : '', (v) => {
      const ok = isSafeId(v)
      if (ok) input.removeAttribute('aria-invalid')
      else input.setAttribute('aria-invalid', 'true')
      if (ok) edit(() => { item.param = v })
    }, 64)
    input.setAttribute('aria-describedby', hint.id)
    input.spellcheck = false
    input.dir = 'ltr'
    soft.push(() => setText(hint, t('Respondents never see this field. A link ending like #{name}=value fills it in, and the value is kept with the answers.', { name: paramOf(item) })))
    const box = h('div')
    box.append(field(t('Name in the link'), input), hint)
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
    box.append(...feedbackFields(item))
    return box
  }

  /** Items whose "Custom pattern" field is open while it holds no pattern yet. */
  const customOpen = new Set<string>()

  /**
   * Response validation (rules.ts) for the types that have rules: how many
   * boxes to tick, a text answer's shortest length and format, whole numbers,
   * a date range. Like the scale editor, only a usable value is stored: a
   * half-typed range keeps what was typed and says so with aria-invalid.
   */
  function rulesEditor(item: Item): HTMLElement | null {
    const id = item.id
    const type = item.type
    if (type !== 'multi' && type !== 'text' && type !== 'paragraph' && type !== 'number' && type !== 'date') return null
    const box = h('div', 'fm-build-rules')
    box.setAttribute('role', 'group')
    const capId = `fmb-${id}-rules`
    const cap = h('span', 'fm-build-cap fm-build-rules-h', t('Response validation'))
    cap.id = capId
    box.setAttribute('aria-labelledby', capId)
    box.append(cap)
    const row = h('div', 'fm-build-row')
    box.append(row)
    const mark = (els: HTMLElement[], good: boolean): void => {
      for (const e of els) {
        if (good) e.removeAttribute('aria-invalid')
        else e.setAttribute('aria-invalid', 'true')
      }
    }
    /** Two whole-number bounds, stored only as a valid pair. */
    const intPair = (lo: 'minPick' | 'minLength', hi: 'maxPick' | null, loCap: string, hiCap: string | null): void => {
      const a = numInput(`${id}|${lo}`, item[lo] as number | undefined, () => {})
      const b = hi ? numInput(`${id}|${hi}`, item[hi] as number | undefined, () => {}) : null
      for (const e of b ? [a, b] : [a]) { e.min = '1'; e.step = '1'; e.inputMode = 'numeric' }
      const read = (): void => {
        const x = parseNum(a.value)
        const y = b ? parseNum(b.value) : undefined
        const fine = (n: number | undefined): boolean => n === undefined || (Number.isInteger(n) && n >= 1 && n <= (lo === 'minLength' ? MAX_TEXT_ANSWER : MAX_OPTIONS))
        const good = fine(x) && fine(y) && !(x !== undefined && y !== undefined && x > y) &&
          !(lo === 'minLength' && x !== undefined && typeof item.maxLength === 'number' && x > item.maxLength)
        mark(b ? [a, b] : [a], good)
        if (!good) return
        edit(() => {
          if (x === undefined) delete item[lo]
          else item[lo] = x
          if (hi) {
            if (y === undefined) delete item[hi]
            else item[hi] = y
          }
        })
      }
      a.addEventListener('input', read)
      b?.addEventListener('input', read)
      row.append(field(loCap, a, hi ? 'fm-build-narrow' : 'fm-build-mid'))
      if (b && hiCap) row.append(field(hiCap, b, 'fm-build-narrow'))
    }

    if (type === 'multi') {
      intPair('minPick', 'maxPick', t('Fewest to tick'), t('Most to tick'))
      box.append(h('p', 'fm-build-hint', t('Leave empty for no limit. The same number in both asks for exactly that many.')))
    } else if (type === 'number') {
      row.append(checkbox(`${id}|integer`, t('Whole numbers only'), item.integer === true, (on) => edit(() => {
        if (on) item.integer = true
        else delete item.integer
      })))
    } else if (type === 'date') {
      const mk = (k: 'minDate' | 'maxDate'): HTMLInputElement => {
        const i = reg(h('input', 'fm-input'), `${id}|${k}`)
        i.type = 'date'
        i.value = typeof item[k] === 'string' ? item[k] as string : ''
        return i
      }
      const from = mk('minDate')
      const to = mk('maxDate')
      const read = (): void => {
        const a = from.value, b = to.value
        const good = !(a && b && a > b)
        mark([from, to], good)
        if (!good) return
        edit(() => {
          if (a) item.minDate = a
          else delete item.minDate
          if (b) item.maxDate = b
          else delete item.maxDate
        })
      }
      for (const i of [from, to]) { i.addEventListener('input', read); i.addEventListener('change', read) }
      row.append(field(t('Earliest date'), from, 'fm-build-narrow'), field(t('Latest date'), to, 'fm-build-narrow'))
    } else {
      intPair('minLength', null, t('Shortest answer, in characters (optional)'), null)
      const cur = customOpen.has(id) ? 'custom' : typeof item.pattern === 'string' && item.pattern ? presetOf(item.pattern) : 'none'
      const kinds: Array<PatternPreset | 'custom' | 'none'> = ['none', 'digits', 'letters', 'alnum', 'custom']
      const words = [t('Any text'), t('Digits only'), t('Letters only'), t('Letters and digits'), t('Custom pattern')]
      row.append(field(t('Answer format'), select(`${id}|format`, words, kinds.indexOf(cur), (i) => {
        const k = kinds[i]
        // focus stays on the select: arrowing through its options must not
        // carry the person off it (the pattern field is the next Tab stop)
        change(() => {
          if (k === 'custom') {
            // a preset stays as the starting point of the custom pattern
            customOpen.add(id)
          } else {
            customOpen.delete(id)
            if (k === 'none') { delete item.pattern; delete item.patternHint }
            else item.pattern = PATTERN_PRESETS[k]
          }
        }, `${id}|format`)
      }), 'fm-build-mid'))
      if (cur === 'custom') {
        const hint = h('p', 'fm-build-hint', t('A regular expression the whole answer must match, for example [A-Z]{2}[0-9]{4}.'))
        hint.id = `fmb-${id}-pattern`
        const pat = textInput(`${id}|pattern`, typeof item.pattern === 'string' ? item.pattern : '', (v) => {
          mark([pat], !v || compilePattern(v) !== null)
          edit(() => {
            if (v) item.pattern = v
            else delete item.pattern
          })
        }, PATTERN_MAX)
        pat.dir = 'ltr'
        pat.spellcheck = false
        pat.setAttribute('aria-describedby', hint.id)
        mark([pat], !pat.value || compilePattern(pat.value) !== null)
        box.append(field(t('Pattern'), pat), hint)
      }
      if (cur !== 'none') {
        box.append(field(t('Message when the answer does not match (optional)'), textInput(`${id}|patternHint`, typeof item.patternHint === 'string' ? item.patternHint : '', (v) => edit(() => {
          if (v) item.patternHint = v
          else delete item.patternHint
        }))))
      }
    }
    return box
  }

  /** The form-level "accept responses" switch, closing time and message. */
  function closingEditor(): HTMLElement {
    const doc = store.doc
    const box = h('div', 'fm-build-rules')
    const sets = (): NonNullable<typeof doc.settings> => (store.doc.settings ??= {})
    const status = h('p', 'fm-build-closed')
    status.setAttribute('role', 'status')
    soft.push(() => {
      const closed = isClosed(store.doc, Date.now())
      status.hidden = !closed
      setText(status, closed ? t('Closed: anyone who opens a copy made now sees the closed message instead of the questions.') : '')
    })
    const pad = (n: number): string => String(n).padStart(2, '0')
    const at = typeof doc.settings?.closesAt === 'string' ? Date.parse(doc.settings.closesAt) : NaN
    const when = reg(h('input', 'fm-input'), 'form|closesAt')
    when.type = 'datetime-local'
    if (Number.isFinite(at)) {
      const d = new Date(at)
      when.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
    }
    const read = (): void => {
      // the value is local time; the document keeps the instant
      const ms = when.value ? new Date(when.value).getTime() : NaN
      if (when.value && !Number.isFinite(ms)) return
      edit(() => {
        if (Number.isFinite(ms)) sets().closesAt = new Date(ms).toISOString()
        else delete sets().closesAt
      })
    }
    when.addEventListener('input', read)
    when.addEventListener('change', read)
    const hint = h('p', 'fm-build-hint', t('Copies you have already shared keep the setting they were made with, so set a closing time before you share. The closing time is read from each respondent\'s clock.'))
    hint.id = 'fmb-closing-hint'
    when.setAttribute('aria-describedby', hint.id)
    const row = h('div', 'fm-build-row')
    row.append(field(t('Close on (optional)'), when, 'fm-build-when'))
    box.append(
      checkbox('form|accepting', t('Accept responses'), doc.settings?.closed !== true, (on) => edit(() => {
        if (on) delete sets().closed
        else sets().closed = true
      })),
      status, row,
      field(t('Message when closed (optional)'), textInput('form|closedMessage', doc.settings?.closedMessage ?? '', (v) => edit(() => {
        if (v) sets().closedMessage = v
        else delete sets().closedMessage
      }))),
      hint)
    return box
  }

  /** A file question: the types it takes and its largest file. */
  function fileEditor(item: Item): HTMLElement {
    const box = h('div', 'fm-build-row')
    const types = textInput(`${item.id}|accept`, acceptList(item).join(', '), (v) => edit(() => {
      const list = parseAccept(v)
      if (list.length) item.accept = list
      else delete item.accept
    }), 400)
    types.placeholder = '.pdf, .jpg, image/*'
    const kb = Math.floor(MAX_FILE_BYTES / 1024)
    const max = numInput(`${item.id}|maxSize`, typeof item.maxSize === 'number' ? Math.ceil(item.maxSize / 1024) : undefined, (n) => edit(() => {
      if (n === undefined || !Number.isInteger(n) || n < 1 || n > kb) delete item.maxSize
      else item.maxSize = n * 1024
    }))
    max.min = '1'
    max.max = String(kb)
    max.step = '1'
    max.inputMode = 'numeric'
    max.placeholder = String(kb)
    box.append(
      field(t('Accepted file types (optional, comma separated)'), types),
      field(t('Largest file, in KB (up to {n})', { n: kb }), max, 'fm-build-narrow'),
    )
    const wrap = h('div')
    wrap.append(box, h('p', 'fm-build-hint', t('Files travel inside the sealed response, so keep them small: a signed page, a photo, a short PDF.')))
    return wrap
  }

  /** What the person answering is told, right or wrong. It travels with the
   *  key: on the done page of a practice quiz, in a graded quiz's score report. */
  function feedbackFields(item: Item): HTMLElement[] {
    return (['feedbackRight', 'feedbackWrong'] as const).map((k) => {
      const ta = textArea(`${item.id}|${k}`, item[k] ?? '', (v) => edit(() => {
        if (v.trim()) item[k] = v
        else delete item[k]
      }))
      ta.maxLength = MAX_FEEDBACK
      return field(k === 'feedbackRight' ? t('Feedback when right') : t('Feedback when wrong'), ta, 'fm-build-feedback')
    })
  }

  /** The collector's kiosk timings (settings.kioskIdle / kioskReturn). Empty
   *  means the default; a number is kept whole and within bounds. */
  function kioskFields(): HTMLElement {
    const box = h('div', 'fm-build-row')
    const one = (key: 'kioskIdle' | 'kioskReturn', label: string, max: number): HTMLLabelElement => {
      const cur = store.doc.settings?.[key]
      const i = numInput(`form|${key}`, typeof cur === 'number' ? cur : undefined, (n) => edit(() => {
        const s = (store.doc.settings ??= {})
        const v = n === undefined ? null : kioskValue(key, n)
        if (v === null) delete s[key]
        else s[key] = v
      }))
      i.min = '0'
      i.max = String(max)
      i.step = '1'
      i.inputMode = 'numeric'
      i.placeholder = String(key === 'kioskIdle' ? KIOSK_IDLE_DEFAULT : KIOSK_RETURN_DEFAULT)
      return field(label, i, 'fm-build-narrow')
    }
    box.append(
      one('kioskIdle', t('Collector: clear an unfinished form after this many idle minutes (0 = never)'), KIOSK_IDLE_MAX),
      one('kioskReturn', t('Collector: back to the start this many seconds after a response is kept (0 = never)'), KIOSK_RETURN_MAX),
    )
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
    if (type === 'hidden') item.param = freeParam(store.doc)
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
        soft.push(() => setText(lab, item.type === 'hidden' ? t('Hidden field: {name}', { name: paramOf(item) }) : item.label.trim().replace(/\s+/g, ' ') || kindOf(item)))
        soft.push(() => lab.classList.toggle('fmb-row-empty', item.type !== 'hidden' && !item.label.trim()))
        if (item.required && item.type !== 'hidden') r.append(badge('req', t('Required')))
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
    const name = h('span', 'fmb-row-label', label)
    // the author's words (a title, a label) take their own direction
    name.dir = 'auto'
    li.append(h('span', 'fmb-row-icon'), name)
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
      case 'signature': {
        const pad = h('div', 'fmb-pv-line fmb-pv-sig')
        pad.append(h('span', 'fmb-pv-ph', t('Sign in the box, or type your name.')))
        box.append(pad)
        break
      }
      case 'file': {
        const r = h('div', 'fmb-pv-pills')
        const pill = h('span', 'fmb-pv-pill')
        pill.append(glyph('file', 14), h('span', '', t('Choose a file…')))
        r.append(pill)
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
    // the author's words in the picture (options, rows, ends) take their own direction
    for (const span of box.querySelectorAll('span')) if (!span.children.length && span.textContent) span.dir = 'auto'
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
      label.dir = 'auto'
      soft.push(() => {
        setText(label, item.type === 'hidden' ? t('Hidden field: {name}', { name: paramOf(item) })
          : item.label.trim() || (item.type === 'note' ? t('Text block') : t('Untitled question')))
        label.classList.toggle('fmb-empty', item.type !== 'hidden' && !item.label.trim())
      })
      if (item.required && isQuestion(item) && item.type !== 'hidden') {
        const req = h('span', 'fmb-req', ' *')
        req.setAttribute('aria-hidden', 'true')
        label.after(req)
        el.append(label, req)
      } else {
        el.append(label)
      }
      if (item.help) {
        const help = h('p', 'fmb-card-help', item.help)
        help.dir = 'auto'
        el.append(help)
      }
      if (isKnown(item) && item.type !== 'note' && item.type !== 'hidden') el.append(preview(item, false))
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
    if (item.type === 'hidden') el.append(paramEditor(item))
    else {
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
    }
    if (isKnown(item) && item.type !== 'hidden') {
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
    if (isKnown(item) && item.type !== 'note' && item.type !== 'hidden') el.append(preview(item, true))

    // the card's foot: the switches and actions a question has
    const foot = h('div', 'fmb-card-foot')
    if (isQuestion(item) && item.type !== 'hidden') {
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
      b.id = `fmb-tab-${k}`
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
    whoSub.dir = 'auto'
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
    body.setAttribute('aria-labelledby', `fmb-tab-${tab}`)
    if (tab === 'form') body.append(...formPanel())
    else if (tab === 'logic') body.append(...logicPanel(item, page))
    else if (item) body.append(...questionPanel(item))
    else if (page) body.append(...pagePanel(page))
    box.append(body)
    return box
  }

  /** The questions before `item`, in form order: what it may recall or test. */
  function upToOf(item: Item, order: Item[]): number {
    const all = allItems(store.doc)
    return order.filter((q) => all.indexOf(q) < all.indexOf(item)).length
  }

  /** "Insert answer…" for a text field drawn on the canvas (found by its
   *  key), with the line saying what respondents see. null when there is no
   *  such field, or nothing earlier to recall. */
  function insertRow(key: string, name: string, choices: () => RecallChoice[]): HTMLElement | null {
    const ctl = keys.get(key)
    if (!(ctl instanceof HTMLInputElement || ctl instanceof HTMLTextAreaElement)) return null
    if (!choices().length) return null
    const hint = recallHint(() => ctl.value, tokenName)
    soft.push(hint.update)
    const box = h('div', 'fm-recall-field fmb-recall')
    box.append(withInsert(h('span', 'fmb-prop-cap', name), ctl, choices, name), hint.el)
    return box
  }

  /** A section that brings its own heading (an editor ported whole). */
  function bare(el: HTMLElement | null): HTMLElement | null {
    if (!el) return null
    const s = h('section', 'fmb-sec fmb-sec-bare')
    s.append(el)
    return s
  }

  function questionPanel(item: Item): HTMLElement[] {
    const id = item.id
    const out: Array<HTMLElement | null> = []
    const order = allItems(store.doc).filter(isQuestion)
    const types: string[] = [...ITEM_TYPES]
    // a type from a newer build is kept as it is until the owner picks another
    if (!isKnown(item)) types.unshift(item.type)
    const typeSel = select(`${id}|type`, types.map(typeName), types.indexOf(item.type), (i) => {
      const type = types[i] as ItemType
      if ((ITEM_TYPES as readonly string[]).includes(type)) change(() => retype(item, type), `${id}|type`)
    })
    typeSel.setAttribute('aria-label', t('Type'))
    const basics: Array<HTMLElement | null> = [prop(t('Type'), typeSel)]
    if (isQuestion(item) && item.type !== 'hidden') {
      basics.push(toggle(`${id}|required2`, t('Required'), item.required === true, (v) => change(() => {
        if (v) item.required = true
        else delete item.required
      }, `${id}|required2`)))
    }
    out.push(section(t('Question'), ...basics))

    // recall: the earlier answers the label and the help can show
    if (isKnown(item) && item.type !== 'hidden') {
      const choices = recallChoices(order, upToOf(item, order))
      const cap = item.type === 'note' ? t('Text') : item.type === 'consent' ? t('Statement to agree to') : t('Question')
      const rows = [insertRow(`${id}|label`, cap, choices), insertRow(`${id}|help`, t('Help text (optional)'), choices)]
      if (rows.some(Boolean)) out.push(section(t('Insert answer…'), ...rows))
    }

    if (item.type === 'scale') out.push(section(t('Scale'), scaleEditor(item)))
    if (item.type === 'rating') out.push(section(t('Rating'), ratingEditor(item)))
    const rules = rulesEditor(item)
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
        rules,
      ))
    } else if (item.type === 'text' || item.type === 'paragraph') {
      const max = numInput(`${id}|maxLength`, item.maxLength, (n) => edit(() => {
        if (n === undefined || !Number.isInteger(n) || n < 1 || n > MAX_TEXT_ANSWER) delete item.maxLength
        else item.maxLength = n
      }))
      max.min = '1'
      max.step = '1'
      max.inputMode = 'numeric'
      out.push(section(t('Validation'), prop(t('Longest answer'), max, t('Longest answer, in characters (optional)')), rules))
    } else if (rules) out.push(section(t('Validation'), rules))
    if (item.type === 'file') out.push(section(t('File upload'), fileEditor(item)))
    if (item.type === 'matrix') {
      out.push(section(t('Answers'), checkbox(`${id}|multiple`, t('Allow several answers in each row'), item.multiple === true, (v) => change(() => {
        if (v) item.multiple = true
        else delete item.multiple
      }, `${id}|multiple`))))
    }

    // calculations: what this answer, or each option, adds
    const adds: Array<HTMLElement | null> = [itemAdds(item)]
    if (OPTION_TYPES.includes(item.type)) {
      const opts = Array.isArray(item.options) ? item.options : []
      opts.forEach((opt, i) => {
        const optName = (): string => opt.label.trim() || t('Option {n}', { n: i + 1 })
        adds.push(addsRow(`${id}|opt:${opt.id}`, opt, 'add', optName(),
          (calc) => once(t('{option} adds to {calc}', slots('option', 'calc')), { option: optName(), calc })))
      })
    }
    if (adds.some(Boolean)) out.push(section(t('Calculations'), ...adds))

    if (store.doc.quiz?.on && isQuestion(item) && GRADED.includes(item.type)) {
      out.push(section(t('Quiz'), quizEditor(item),
        OPTION_TYPES.includes(item.type) ? h('p', 'fmb-hint', t('Tick the correct options on the card.')) : null))
    }
    return out.filter((x): x is HTMLElement => !!x)
  }

  function pagePanel(page: Page): HTMLElement[] {
    const pi = store.doc.pages.indexOf(page)
    const title = textInput(`${page.id}|title2`, typeof page.title === 'string' ? page.title : '', (v) => edit(() => {
      if (v) page.title = v
      else delete page.title
    }))
    // the canvas's band edits the same title: each follows the other, never
    // the one being typed in
    soft.push(() => {
      const want = typeof page.title === 'string' ? page.title : ''
      for (const f of [title, keys.get(`${page.id}|title`)]) {
        if (f instanceof HTMLInputElement && f !== document.activeElement && f.value !== want) f.value = want
      }
    })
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
      const upTo = upToOf(item, order)
      const cond = condEditor(item.id, item, false, order, upTo)
      const holder = pageOf(item.id)
      const branch = holder ? branchShortcut(holder, item) : null
      const out = [section(t('Conditions'),
        cond ?? h('p', 'fmb-hint', t('Conditions can only look at earlier questions, and this is the first one.')),
        h('p', 'fmb-hint', t('A hidden question is not asked, and its answer is not sent.')))]
      if (branch) out.push(section(t('After this page'), branch))
      // the whole form's flow, here too: a renamed question renames it as typed
      const map = bare(flowOverview())
      if (map) out.push(map)
      return out
    }
    if (page) {
      const pi = doc.pages.indexOf(page)
      const upTo = doc.pages.slice(0, pi).flatMap((p) => p.items).filter(isQuestion).length
      const cond = condEditor(page.id, page, true, order, upTo)
      const out: Array<HTMLElement | null> = [section(t('Conditions'),
        cond ?? h('p', 'fmb-hint', t('Conditions can only look at earlier questions, and this page has none before it.')),
        h('p', 'fmb-hint', t('A hidden page is skipped, with every question on it.')))]
      // the rules after a page may name any question on it or before it
      const upToHere = doc.pages.slice(0, pi + 1).flatMap((p) => p.items).filter(isQuestion).length
      const after = afterEditor(page, pi, order, upToHere)
      if (after) out.push(section(t('After this page'), after))
      out.push(bare(flowOverview()))
      return out.filter((x): x is HTMLElement => !!x)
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
    const every = allItems(doc).filter(isQuestion)
    const confirmHint = recallHint(() => confirmMsg.value, tokenName)
    soft.push(confirmHint.update)
    const confirmBox = h('div', 'fm-recall-field')
    confirmBox.append(withInsert(prop(t('Confirmation message'), confirmMsg), confirmMsg, recallChoices(every, every.length), t('Confirmation message')), confirmHint.el)
    const after = section(t('Responses'),
      toggle('form|progress', t('Show progress'), doc.settings?.progress !== false, (on) => edit(() => {
        const s = (store.doc.settings ??= {})
        if (on) delete s.progress
        else s.progress = false
      })),
      confirmBox,
    )
    const closing = section(t('Closing'), closingEditor())
    const back = section(t('Sharing'), returnToField(),
      button('form|prefill', t('Prefilled link…'), () => openPrefillDialog(store.doc, (i) => recallReadable(nameOf(i), tokenName)), undefined, 'fm-quiet fm-recall-btn'),
      o.translate ? button('form|translate', t('Translate…'), () => o.translate?.(), undefined, 'fm-quiet') : null)
    const kiosk = section(t('Collector'), kioskFields())
    const stats = h('p', 'fmb-hint')
    soft.push(() => setText(stats, t('{q} questions on {p} pages', { q: allItems(store.doc).filter(isQuestion).length, p: store.doc.pages.length })))
    return [
      section(t('Form'), stats), after, closing,
      bare(endingsEditor(every)), bare(calcEditor()), quiz, back, kiosk,
      designPanel({ store, change, edit, reg, soft: (fn) => soft.push(fn) }),
    ].filter((x): x is HTMLElement => !!x)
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
    // the inspector follows; a redraw of it alone keeps the caret where it is.
    // Its earlier soft updaters go with it: they would pile up otherwise.
    soft.length = inspSoft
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
    inspSoft = soft.length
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

  /** One row per page; the page every one of `ids` is already on is off. */
  function pageRows(m: Menu, ids: string[]): void {
    store.doc.pages.forEach((p) => {
      const here = ids.every((id) => p.items.some((i) => i.id === id))
      m.item(pageName(p), () => bulkMove(ids, p.id), { off: here })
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
    // an input method's own Esc (cancelling a composition) is not ours
    if (e.isComposing || e.keyCode === 229) return
    const tgt = e.target as HTMLElement
    if (tgt.closest('.bkm')) return
    // Esc in a field being typed in leaves the card open: only outside a field
    if (tgt.closest('input, textarea, select, [contenteditable="true"]')) return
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
