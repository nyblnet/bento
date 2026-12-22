// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The builder: the owner's editor for the questions, the logic and the quiz.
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

/** A copy under fresh ids (rule 3): it is a new question, and its answers
 *  must never be read as the original's. */
function duplicate(item: Item): Item {
  const copy = JSON.parse(JSON.stringify(item)) as Item
  copy.id = uid('q')
  if (Array.isArray(copy.options)) {
    const map = new Map<string, string>()
    for (const o of copy.options) {
      const id = uid('o')
      map.set(o.id, id)
      o.id = id
    }
    // only an option type's key names option ids; any other key is text and stays
    if (Array.isArray(copy.correct) && OPTION_TYPES.includes(copy.type)) {
      copy.correct = copy.correct.map((c) => map.get(c)).filter((c): c is string => !!c)
    }
  }
  if (Array.isArray(copy.rows)) for (const r of copy.rows) r.id = uid('r')
  return copy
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

  /** A field that may hold tokens: the "Insert answer…" menu beside it and
   *  the line saying what respondents see under it. */
  function recallField(wrap: HTMLLabelElement, control: HTMLInputElement | HTMLTextAreaElement, choices: () => RecallChoice[], name: string): HTMLElement {
    const hint = recallHint(() => control.value, tokenName)
    soft.push(hint.update)
    const box = h('div', 'fm-recall-field')
    box.append(withInsert(wrap, control, choices, name), hint.el)
    return box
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
      row.append(label)

      const move = (by: 1 | -1): void => change(() => {
        const j = i + by
        if (j < 0 || j >= opts.length) return
        opts[i] = opts[j]
        opts[j] = opt
      }, `${k}:${by < 0 ? 'up' : 'down'}`)
      const up = button(`${k}:up`, t('Up'), () => move(-1), () => w.up(optName(i)), 'fm-quiet')
      const down = button(`${k}:down`, t('Down'), () => move(1), () => w.down(optName(i)), 'fm-quiet')
      if (i === 0) up.disabled = true
      if (i === opts.length - 1) down.disabled = true
      const del = button(`${k}:del`, t('Remove'), () => {
        const after = opts[i + 1] ?? opts[i - 1]
        change(() => {
          opts.splice(i, 1)
          if (key === 'options' && Array.isArray(item.correct)) {
            item.correct = item.correct.filter((c) => c !== opt.id)
            if (!item.correct.length) delete item.correct
          }
        }, after ? `${item.id}|${tag}:${after.id}:label` : addKey)
      }, () => w.remove(optName(i)), 'fm-quiet')
      row.append(up, down, del)
      box.append(row)
      if (kind === 'option' && OPTION_TYPES.includes(item.type)) {
        const adds = addsRow(k, opt, 'add', t('Adds'),
          (calc) => once(t('{option} adds to {calc}', slots('option', 'calc')), { option: optName(i), calc }))
        if (adds) box.append(adds)
      }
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

  function card(page: Page, idx: number, order: Item[], upTo: number, lastOfAll: boolean, firstOfAll: boolean, full: boolean): HTMLElement {
    const item = page.items[idx]
    const id = item.id
    const el = h('article', 'fm-build-card')
    el.dataset.item = id
    const quiz = !!store.doc.quiz?.on

    // header: what it is, whether it needs attention, and the card's actions
    const head = h('div', 'fm-build-card-head')
    const kind = h('span', 'fm-build-kind')
    soft.push(() => setText(kind, kindOf(item)))
    const mark = h('span', 'fm-build-mark')
    mark.hidden = true
    mark.dataset.mark = id
    const acts = h('div', 'fm-build-acts')
    const pages = store.doc.pages

    const move = (by: 1 | -1): void => change(() => {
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
    }, `${id}|${by < 0 ? 'up' : 'down'}`)

    const up = button(`${id}|up`, t('Move up'), () => move(-1), () => t('Move up: {name}', { name: nameOf(item) }), 'fm-quiet')
    const down = button(`${id}|down`, t('Move down'), () => move(1), () => t('Move down: {name}', { name: nameOf(item) }), 'fm-quiet')
    if (firstOfAll) up.disabled = true
    if (lastOfAll) down.disabled = true
    const dup = button(`${id}|dup`, t('Duplicate'), () => {
      const copy = duplicate(item)
      change(() => { page.items.splice(idx + 1, 0, copy) }, `${copy.id}|label`)
    }, () => t('Duplicate: {name}', { name: nameOf(item) }), 'fm-quiet')
    if (full) dup.disabled = true
    const del = button(`${id}|del`, t('Delete'), () => {
      const near = page.items[idx + 1] ?? page.items[idx - 1]
      change(() => { page.items.splice(idx, 1) }, near ? `${near.id}|label` : `${page.id}|add:text`)
    }, () => t('Delete: {name}', { name: nameOf(item) }), 'fm-quiet fm-danger')
    acts.append(up, down, dup, del)
    head.append(kind, mark, acts)
    el.append(head)

    const choices = recallChoices(order, upTo)
    if (item.type === 'hidden') el.append(paramEditor(item))
    else {
      const label = textArea(`${id}|label`, item.label, (v) => edit(() => { item.label = v }))
      const cap = item.type === 'note' ? t('Text') : item.type === 'consent' ? t('Statement to agree to') : t('Question')
      el.append(recallField(field(cap, label), label, choices, cap))
    }

    const row = h('div', 'fm-build-row')
    const types: string[] = [...ITEM_TYPES]
    // a type from a newer build is kept as it is until the owner picks another
    if (!isKnown(item)) types.unshift(item.type)
    row.append(field(t('Type'), select(`${id}|type`, types.map(typeName), types.indexOf(item.type), (i) => {
      const type = types[i] as ItemType
      if ((ITEM_TYPES as readonly string[]).includes(type)) change(() => retype(item, type), `${id}|type`)
    }), 'fm-build-narrow'))
    if (isQuestion(item) && item.type !== 'hidden') {
      row.append(checkbox(`${id}|required`, t('Required'), item.required === true, (on) => edit(() => {
        if (on) item.required = true
        else delete item.required
      })))
    }
    el.append(row)

    if (isKnown(item) && item.type !== 'hidden') {
      const help = textInput(`${id}|help`, item.help ?? '', (v) => edit(() => {
        if (v) item.help = v
        else delete item.help
      }))
      el.append(recallField(field(t('Help text (optional)'), help), help, choices, t('Help text (optional)')))
    }

    if (OPTION_TYPES.includes(item.type)) el.append(listEditor(item, 'options', 'option', quiz))
    if (OTHER_TYPES.includes(item.type)) {
      // a redraw, not a soft edit: a later question's condition may list this one's options
      el.append(checkbox(`${id}|other`, t('Add "Other" with a text field'), item.other === true, (on) => change(() => {
        if (on) item.other = true
        else delete item.other
      }, `${id}|other`)))
    }
    if (item.type === 'ranking') el.append(listEditor(item, 'options', 'option', false))
    if (item.type === 'matrix') {
      el.append(
        listEditor(item, 'rows', 'row', false),
        listEditor(item, 'options', 'column', false),
        checkbox(`${id}|multiple`, t('Allow several answers in each row'), item.multiple === true, (on) => edit(() => {
          if (on) item.multiple = true
          else delete item.multiple
        })),
      )
    }
    if (item.type === 'scale') el.append(scaleEditor(item))
    if (item.type === 'rating') el.append(ratingEditor(item))
    if (item.type === 'number') {
      const range = h('div', 'fm-build-row')
      range.append(
        field(t('Smallest allowed'), numInput(`${id}|min`, item.min, (n) => edit(() => {
          if (n === undefined) delete item.min
          else item.min = n
        })), 'fm-build-narrow'),
        field(t('Largest allowed'), numInput(`${id}|max`, item.max, (n) => edit(() => {
          if (n === undefined) delete item.max
          else item.max = n
        })), 'fm-build-narrow'),
      )
      el.append(range)
    }
    if (item.type === 'text' || item.type === 'paragraph') {
      const max = numInput(`${id}|maxLength`, item.maxLength, (n) => edit(() => {
        if (n === undefined || !Number.isInteger(n) || n < 1 || n > MAX_TEXT_ANSWER) delete item.maxLength
        else item.maxLength = n
      }))
      max.min = '1'
      max.step = '1'
      max.inputMode = 'numeric'
      el.append(field(t('Longest answer, in characters (optional)'), max, 'fm-build-narrow'))
    }

    const rules = rulesEditor(item)
    if (rules) el.append(rules)
    if (item.type === 'file') el.append(fileEditor(item))

    if (quiz && isQuestion(item) && GRADED.includes(item.type)) el.append(quizEditor(item))
    const adds = itemAdds(item)
    if (adds) el.append(adds)

    const cond = condEditor(id, item, false, order, upTo)
    if (cond) el.append(cond)
    const branch = branchShortcut(page, item)
    if (branch) el.append(branch)
    return el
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

  // ───────────────────────────────────────────────────────────── the column

  function build(): HTMLElement {
    const doc = store.doc
    const col = h('div', 'fm-build')
    col.dataset.builder = ''

    // what needs fixing, kept current by a soft updater
    const lintBox = h('section', 'fm-build-lint')
    lintBox.hidden = true
    soft.push(() => {
      let found: Lint[] = []
      try { found = lint(store.doc) } catch { found = [] }
      lintBox.hidden = !found.length
      const ul = h('ul')
      const marked = new Set<string>()
      for (const l of found) {
        const li = h('li')
        const target = l.item ? keys.get(`${l.item}|label`) : undefined
        if (target) {
          const b = h('button', 'fm-build-lint-link', lintText(l))
          b.type = 'button'
          b.addEventListener('click', () => { target.focus(); target.scrollIntoView({ block: 'center' }) })
          li.append(b)
        } else {
          li.textContent = lintText(l)
        }
        ul.append(li)
        if (l.item) marked.add(l.item)
      }
      lintBox.replaceChildren(h('h2', 'fm-build-h', t('To fix')), ul)
      for (const m of col.querySelectorAll<HTMLElement>('[data-mark]')) {
        const on = marked.has(m.dataset.mark ?? '')
        m.hidden = !on
        setText(m, on ? t('Needs attention') : '')
      }
    })
    col.append(lintBox)

    const top = h('section', 'fm-build-top')
    top.append(
      field(t('Form title'), textInput('form|title', doc.title, (v) => edit(() => { store.doc.title = v }), 300)),
      field(t('Description (optional)'), textArea('form|desc', doc.description ?? '', (v) => edit(() => {
        if (v) store.doc.description = v
        else delete store.doc.description
      }))),
    )
    col.append(top)

    const settings = h('section', 'fm-build-settings')
    settings.append(h('h2', 'fm-build-h', t('Settings')))
    settings.append(checkbox('form|quiz', t('This is a quiz'), !!doc.quiz?.on, (on) => change(() => {
      store.doc.quiz = { ...store.doc.quiz, on }
    }, 'form|quiz')))
    if (doc.quiz?.on) {
      settings.append(checkbox('form|feedback',
        t('Show respondents their score at once (the answer key travels inside the form)'),
        !!doc.quiz.feedback, (on) => edit(() => { store.doc.quiz = { ...store.doc.quiz, on: true, feedback: on } })))
    }
    const confirmIn = textInput('form|confirm', doc.settings?.confirm ?? '', (v) => edit(() => {
      const s = (store.doc.settings ??= {})
      if (v) s.confirm = v
      else delete s.confirm
    }))
    const everyQuestion = allItems(doc).filter(isQuestion)
    settings.append(
      recallField(field(t('Confirmation message'), confirmIn), confirmIn, recallChoices(everyQuestion, everyQuestion.length), t('Confirmation message')),
      checkbox('form|progress', t('Show progress'), doc.settings?.progress !== false, (on) => edit(() => {
        const s = (store.doc.settings ??= {})
        if (on) delete s.progress
        else s.progress = false
      })),
      closingEditor(),
      kioskFields(),
    )
    settings.append(calcEditor(), endingsEditor(allItems(doc).filter(isQuestion)))
    settings.append(button('form|prefill', t('Prefilled link…'), () => openPrefillDialog(store.doc, (i) => recallReadable(nameOf(i), tokenName)), undefined, 'fm-quiet fm-recall-btn'))
    settings.append(returnToField())
    col.append(settings)

    const order = allItems(doc).filter(isQuestion)
    const total = allItems(doc).length
    const full = total >= MAX_ITEMS
    let seenQuestions = 0
    let seenItems = 0

    doc.pages.forEach((page, pi) => {
      const sec = h('section', 'fm-build-page')
      sec.dataset.page = page.id
      const head = h('div', 'fm-build-page-head')
      head.append(h('h2', 'fm-build-h', t('Page {n}', { n: pi + 1 })))
      if (doc.pages.length > 1) {
        const del = button(`${page.id}|del`, t('Delete page'), () => {
          if (page.items.length && !confirm(t('Delete this page and the {n} items on it?', { n: page.items.length }))) return
          const near = doc.pages[pi + 1] ?? doc.pages[pi - 1]
          change(() => { store.doc.pages.splice(pi, 1) }, near ? `${near.id}|label` : 'form|addpage')
        }, () => t('Delete page {n}', { n: pi + 1 }), 'fm-quiet fm-danger')
        head.append(del)
      }
      sec.append(head)
      sec.append(field(t('Page title (optional)'), textInput(`${page.id}|label`, typeof page.title === 'string' ? page.title : '', (v) => edit(() => {
        if (v) page.title = v
        else delete page.title
      }))))
      const pageCond = condEditor(page.id, page, true, order, seenQuestions)
      if (pageCond) sec.append(pageCond)

      page.items.forEach((item, idx) => {
        sec.append(card(page, idx, order, seenQuestions, seenItems === total - 1, seenItems === 0, full))
        seenItems++
        if (isQuestion(item)) seenQuestions++
      })

      const adder = h('div', 'fm-build-add')
      adder.setAttribute('role', 'group')
      const addName = t('Add question')
      adder.setAttribute('aria-label', doc.pages.length > 1 ? t('Add question to page {n}', { n: pi + 1 }) : addName)
      adder.append(h('span', 'fm-build-cap', addName))
      for (const type of ITEM_TYPES) {
        const b = button(`${page.id}|add:${type}`, typeName(type), () => {
          const item = newItem(type)
          if (type === 'hidden') item.param = freeParam(store.doc)
          change(() => { page.items.push(item) }, `${item.id}|label`)
        })
        if (full) b.disabled = true
        adder.append(b)
      }
      sec.append(adder)
      const after = afterEditor(page, pi, order, seenQuestions)
      if (after) sec.append(after)
      col.append(sec)
    })
    const map = flowOverview()
    if (map) col.append(map)

    const addPage = button('form|addpage', t('Add page'), () => {
      const page: Page = { id: uid('p'), items: [] }
      change(() => { store.doc.pages.push(page) }, `${page.id}|label`)
    })
    if (doc.pages.length >= MAX_PAGES) addPage.disabled = true
    const foot = h('div', 'fm-build-foot')
    foot.append(addPage)
    col.append(foot)
    return col
  }

  /** Where focus goes when the control it was on is gone or disabled. */
  function fallback(key: string): string {
    const bar = key.indexOf('|')
    const scope = key.slice(0, bar)
    const opt = /^(opt|row):([^:]+):/.exec(key.slice(bar + 1))
    return opt ? `${scope}|${opt[1]}:${opt[2]}:label` : `${scope}|label`
  }

  function render(): void {
    const active = document.activeElement
    let key = wantFocus
    wantFocus = null
    let caret: [number, number] | null = null
    if (!key && active instanceof HTMLElement && root.contains(active)) {
      key = active.dataset.k ?? null
      if (active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === 'text')) {
        caret = [active.selectionStart ?? active.value.length, active.selectionEnd ?? active.value.length]
      }
    }
    dis = store.readOnly
    keys = new Map()
    soft = []
    growers = []
    renumber()
    root.replaceChildren(build())
    for (const ta of growers) grow(ta)
    for (const fn of soft) fn()
    if (!key) return
    let el = keys.get(key)
    if (!el || el.disabled) el = keys.get(fallback(key))
    if (!el || el.disabled) return
    el.focus()
    if (caret && (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text'))) {
      try { el.setSelectionRange(caret[0], caret[1]) } catch { /* not a field with a caret */ }
    }
  }

  const off = store.on('doc', () => {
    if (!own) { render(); return }
    renumber()
    for (const fn of soft) fn()
  })
  render()

  return () => {
    off()
    root.replaceChildren()
  }
}
