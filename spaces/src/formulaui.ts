// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// How a formula LOOKS and how it is WRITTEN: the computed value in a page's
// header strip and in a table cell, and the editor that defines one.
//
// The language — parsing, types, evaluation, cycles — is formula.ts's and is
// pure. This file builds DOM from its answers with createElement and
// textContent only: a field's name and a formula's text come out of a file
// somebody sent you, and nothing here parses them as markup or puts them in an
// attribute other than as a plain property value.

import type { SpacesDoc, Page } from './model'
import type { FieldSpec } from './fields.ts'
import { fieldsOf, valuesOf, fieldTypeLabel } from './fields.ts'
import {
  type FType, type FormulaError, type Note, type Compiled, type FVal,
  compileFormula, compiledFormulas, evaluateCompiled, pageFormulas, plainOf, parseDate, civilFromDays,
  completionsAt, isFormula, exprOf, renameRefs, resultType, renderClock, appliesTo, evaluateField, FUNCTIONS,
} from './formula.ts'
import { checkBox } from './fieldui.ts'
import { ICONS } from './icons'
import { t, locale } from './i18n'

// ---------------------------------------------------------------------------
// words
// ---------------------------------------------------------------------------

/** A result type's name — the same words the type picker uses. */
export function typeLabel(ty: FType): string {
  switch (ty) {
    case 'number': return t('Number')
    case 'date': return t('Date')
    case 'checkbox': return t('Checkbox')
    default: return t('Text')
  }
}

const sigOf = (name: string): string => FUNCTIONS.find((f) => f.name.toLowerCase() === name.toLowerCase())?.sig ?? `${name}()`

/** Why a formula cannot be computed, in the reader's language. Literal t()
 *  calls, one per case, so the extractor finds every one. */
export function errorText(e: FormulaError): string {
  switch (e.code) {
    case 'empty': return t('Write a formula, such as prop("Due") or {Estimate} * 2.')
    case 'tooLong': return t('A formula can be at most {n} characters long.', { n: String(e.max ?? '') })
    case 'tooDeep': return t('This formula nests too deeply to compute.')
    case 'tooBig': return t('This formula has too many parts to compute.')
    case 'syntax': return e.name
      ? t('“{text}” was not expected here.', { text: e.name })
      : t('The formula ends too early.')
    case 'unclosed': return t('A quote or brace is never closed.')
    case 'unknownField': return t('There is no property called “{name}”.', { name: e.name ?? '' })
    case 'unknownFunction': return t('There is no function called {name}().', { name: e.name ?? '' })
    case 'args': return t('Wrong number of values for {name}(). It is written {sig}.', { name: e.name ?? '', sig: sigOf(e.name ?? '') })
    case 'type': {
      const s = t('Wrong type for {where}: expected {expected}, got {got}.', {
        where: /^[A-Za-z]/.test(e.name ?? '') && e.name !== 'and' && e.name !== 'or' && e.name !== 'not'
          ? `${e.name}()` : `“${e.name ?? ''}”`,
        expected: typeLabel(e.expected ?? 'text'), got: typeLabel(e.got ?? 'text'),
      })
      // date ARITHMETIC is the mistake everybody makes first: say the way out
      return (e.name === '+' || e.name === '-') && (e.got === 'date' || e.expected === 'date')
        ? `${s} ${t('To move a date, use dateAdd(); to count the days between two dates, use dateBetween().')}`
        : s
    }
    case 'branches': return t('Both results of if() must have the same type, not {a} and {b}.', {
      a: typeLabel(e.expected ?? 'text'), b: typeLabel(e.got ?? 'text'),
    })
    case 'propName': return t('prop() takes a property name in quotes, such as prop("Due").')
    case 'unit': return t('“{name}” is not a unit. Use minutes, hours, days, weeks, months, quarters or years.', { name: e.name ?? '' })
    case 'cycle': return t('This formula refers back to itself through “{name}”.', { name: e.name ?? '' })
    case 'brokenRef': return t('“{name}” is a formula with an error of its own.', { name: e.name ?? '' })
    default: return t('This formula cannot be computed.')
  }
}

/** Why a value came out empty on one page — a hint, not an error. */
export function noteText(n: Note): string {
  switch (n) {
    case 'divZero': return t('Division by zero on this page, so the value is left empty.')
    case 'overflow': return t('The result is too large, so the value is left empty.')
    case 'steps': return t('This formula takes too long to compute, so the value is left empty.')
    default: return t('A date unit here is not one of minutes, hours, days, weeks, months, quarters or years.')
  }
}

// ---------------------------------------------------------------------------
// a value, drawn
// ---------------------------------------------------------------------------

/** A computed value as the reader reads it: a number in their digits, a date
 *  in their calendar's words. '' when there is none. `plain` is the shape a
 *  view row holds (formula.ts plainOf): ISO for a date. */
export function shownText(ty: FType | undefined, plain: unknown): string {
  if (plain === undefined || plain === null || plain === '') return ''
  if (ty === 'number' && typeof plain === 'number') {
    try {
      return new Intl.NumberFormat(locale(), { maximumFractionDigits: 10 }).format(Number(plain.toPrecision(12)))
    } catch { return String(plain) }
  }
  if (ty === 'date' && typeof plain === 'string') {
    const d = parseDate(plain)
    if (!d) return plain
    const [y, m, day] = civilFromDays(d.d)
    // the CALENDAR day, formatted in UTC so no zone can move it a day
    const at = new Date(Date.UTC(y, m - 1, day, Math.floor((d.m ?? 0) / 60), (d.m ?? 0) % 60))
    try {
      return new Intl.DateTimeFormat(locale(), d.m === undefined
        ? { dateStyle: 'medium', timeZone: 'UTC' }
        : { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(at)
    } catch { return plain }
  }
  if (typeof plain === 'boolean') return plain ? 'true' : 'false'
  return String(plain)
}

/**
 * Fill `into` with a computed value: a read-only box for a checkbox result,
 * the localized text otherwise, an em dash when empty. `why` is the title an
 * empty value carries when there is a reason for it.
 */
export function fillValue(into: HTMLElement, f: FieldSpec, ty: FType | undefined, plain: unknown, why?: string): void {
  if (ty === 'checkbox') {
    into.appendChild(checkBox(f, plain === true, false, 'sp-fx-check'))
    return
  }
  const s = shownText(ty, plain)
  if (s) {
    into.appendChild(document.createTextNode(s))
    if (ty === 'number') into.classList.add('sp-fx-num')
    return
  }
  into.classList.add('sp-fx-none')
  into.appendChild(document.createTextNode('\u2014'))
  if (why) into.title = why
}

const sigma = (): HTMLElement => {
  const ico = document.createElement('span')
  ico.className = 'sp-fx-ico'
  ico.setAttribute('aria-hidden', 'true')
  // the icon set is markup WE wrote, never document content
  ico.innerHTML = ICONS.formula
  return ico
}

/** One formula in a page's header strip: its name (the control that edits
 *  it, where there is an editor) and its value, which nothing edits. */
function chip(f: FieldSpec, c: Compiled, value: FVal, note: Note | undefined, editable: boolean): HTMLElement {
  const box = document.createElement('div')
  box.className = 'sp-prop sp-fx'
  box.dataset.formula = f.key
  const name = typeof f.label === 'string' && f.label ? f.label : f.key
  const key = document.createElement(editable ? 'button' : 'span')
  key.className = 'sp-prop-key sp-fx-key'
  key.append(sigma(), document.createTextNode(name))
  if (key instanceof HTMLButtonElement) {
    key.type = 'button'
    key.dataset.editFormula = f.key
    key.title = t('Edit formula')
    key.setAttribute('aria-label', t('Edit formula {name}', { name }))
  }
  const val = document.createElement('span')
  val.className = 'sp-prop-val sp-fx-val'
  if (!c.ok) {
    val.classList.add('sp-fx-err')
    val.textContent = t('Error')
    val.title = c.error ? errorText(c.error) : ''
  } else {
    fillValue(val, f, c.type, plainOf(value), note ? noteText(note) : undefined)
    if (c.type === 'checkbox') val.classList.add('sp-fx-boxval')
  }
  box.append(key, val)
  return box
}

/**
 * The formulas that apply to a page, appended to its header strip. A formula
 * the page also carries a `prop` block for (an older build can leave one) is
 * drawn there instead, by `formulaPropBlock`, so it is never shown twice.
 */
export function appendFormulaChips(strip: HTMLElement, doc: SpacesDoc, page: Page, editable: boolean): void {
  const fields = fieldsOf(doc)
  const values = valuesOf(page)
  for (const p of pageFormulas(fields, page, values, renderClock(), locale())) {
    if (values.has(p.field.key)) continue
    strip.appendChild(chip(p.field, p.compiled, p.result.value, p.result.note, editable))
  }
}

/** A `prop` block naming a formula field — what an older build's text picker
 *  leaves behind. Its stored value is ignored: the formula is computed. */
export function formulaPropBlock(host: HTMLElement, doc: SpacesDoc, page: Page | undefined, f: FieldSpec, editable: boolean): HTMLElement {
  const fields = fieldsOf(doc)
  const c = compiledFormulas(fields).get(f.key)
  const values = page ? valuesOf(page) : new Map<string, unknown>()
  const r = c && page ? evaluateField({ fields, values, now: renderClock(), title: page.title, locale: locale() }, f.key) : { value: null }
  host.classList.add('sp-prop')
  const el = chip(f, c ?? { key: f.key, ok: false, refs: [], leaves: [], clock: false, title: false }, r.value, r.note, editable)
  host.append(...el.childNodes)
  return host
}

/** A table cell's content for a formula column: the value, never a control. */
export function formulaCell(doc: SpacesDoc, f: FieldSpec, plain: unknown): HTMLElement {
  const fields = fieldsOf(doc)
  const c = compiledFormulas(fields).get(f.key)
  const span = document.createElement('span')
  span.className = 'sp-fx-cell'
  if (!c?.ok) {
    span.classList.add('sp-fx-err')
    span.textContent = t('Error')
    if (c?.error) span.title = errorText(c.error)
    return span
  }
  fillValue(span, f, c.type, plain)
  return span
}

/** The board columns a TEXT formula groups into: its distinct values, in the
 *  order the rows first show them. A checkbox result has the box's two. */
export function formulaColumns(rows: Array<{ values: Map<string, unknown> }>, key: string): Array<{ id: string; label: string }> {
  const seen = new Set<string>()
  const out: Array<{ id: string; label: string }> = []
  for (const r of rows) {
    const v = r.values.get(key)
    const id = v === undefined || v === null ? '' : String(v)
    if (!id || seen.has(id) || out.length >= 40) continue
    seen.add(id)
    out.push({ id, label: id })
  }
  return out
}

/** Can a view group by this field? A formula can when it returns text or a
 *  box — a number or a date would be one column per value. */
export function groupableFormula(doc: SpacesDoc, f: FieldSpec): boolean {
  if (!isFormula(f)) return false
  const ty = resultType(fieldsOf(doc), f.key)
  return ty === 'text' || ty === 'checkbox'
}

/** Markdown lines for a page's formulas, `**Days left:** 4` — the readable
 *  form a prop block's html would have had, in the exporter's words. `lines`
 *  are the formulas the page carries no block for (they follow its fields);
 *  `stored` is the line for each formula it DOES carry a block for, which an
 *  older build's text picker can leave — the exporter writes the computed
 *  value there in place of the stale one the block holds. */
export function formulaMdLines(doc: SpacesDoc, page: Page): { lines: string[]; stored: Map<string, string> } {
  const fields = fieldsOf(doc)
  const values = valuesOf(page)
  const lines: string[] = []
  const stored = new Map<string, string>()
  for (const p of pageFormulas(fields, page, values, renderClock(), locale())) {
    const s = p.compiled.ok ? (p.compiled.type === 'checkbox' ? String(p.result.value === true) : String(plainOf(p.result.value) ?? '')) : ''
    const line = `**${p.field.label}:** ${s || '\u2014'}`
    if (values.has(p.field.key)) stored.set(p.field.key, line)
    else lines.push(line)
  }
  return { lines, stored }
}

// ---------------------------------------------------------------------------
// the editor
// ---------------------------------------------------------------------------

export interface FormulaEditorHost {
  doc: SpacesDoc
  /** the page the preview is computed on, when there is one */
  page?: Page
  /** the field being edited; absent for a new one */
  field?: FieldSpec
  /** a new formula's name, from "New property" */
  name?: string
  /** a fresh key for a new field's label */
  freeKey: (label: string) => string
  /** commit the schema — ONE commit, one undo step */
  save: (fields: FieldSpec[], saved: FieldSpec) => void
  /** the app's modal (editor openOverlay), so its keyboard rules hold */
  overlay: (title: string, build: (body: HTMLElement, close: () => void) => void) => void
}

let seq = 0

/**
 * The formula editor: a name, the expression, a live preview on the current
 * page, completions for property and function names, and an error that says
 * what is wrong and where — before anything is written. Save stays disabled
 * while the formula cannot be computed, so a broken formula never reaches
 * the file from here.
 */
export function openFormulaEditor(host: FormulaEditorHost): void {
  const { field } = host
  // THE SCHEMA AS IT IS NOW, read again at every keystroke and at Save — never
  // a copy taken when the dialog opened. A collaborator's edit lands on the
  // document directly while this is open (store.ts), and a Save that wrote
  // back the schema as it was at open would silently delete the property they
  // just added. `host.doc` is a getter for the same reason.
  let fields = fieldsOf(host.doc)
  const fresh = () => { fields = fieldsOf(host.doc) }
  const id = ++seq
  host.overlay(field ? t('Edit formula') : t('New formula'), (body, close) => {
    body.classList.add('sp-fx-dlg')

    const nameRow = document.createElement('div')
    nameRow.className = 'sp-field'
    const nameLbl = document.createElement('label')
    nameLbl.className = 'sp-field-lbl'
    nameLbl.textContent = t('Name')
    const name = document.createElement('input')
    name.type = 'text'
    name.className = 'sp-input'
    name.id = `sp-fx-name-${id}`
    nameLbl.htmlFor = name.id
    name.value = field ? String(field.label ?? '') : (host.name ?? '')
    name.autocomplete = 'off'
    nameRow.append(nameLbl, name)

    const exprRow = document.createElement('div')
    exprRow.className = 'sp-field sp-fx-exprrow'
    const exprLbl = document.createElement('label')
    exprLbl.className = 'sp-field-lbl'
    exprLbl.textContent = t('Formula')
    const expr = document.createElement('textarea')
    expr.className = 'sp-input sp-fx-expr'
    expr.id = `sp-fx-expr-${id}`
    exprLbl.htmlFor = expr.id
    expr.rows = 3
    expr.spellcheck = false
    expr.autocomplete = 'off'
    expr.setAttribute('autocapitalize', 'off')
    expr.value = field ? exprOf(field) : ''
    expr.placeholder = 'dateBetween(prop("Due"), today(), "days")'
    expr.setAttribute('role', 'combobox')
    expr.setAttribute('aria-autocomplete', 'list')
    expr.setAttribute('aria-expanded', 'false')
    const list = document.createElement('ul')
    list.className = 'sp-fx-sugg'
    list.id = `sp-fx-sugg-${id}`
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', t('Suggestions'))
    list.hidden = true
    expr.setAttribute('aria-controls', list.id)
    const hint = document.createElement('div')
    hint.className = 'sp-fx-hint'
    hint.textContent = t('Use prop("Name") or {Name} for a property. Type a letter to see properties and functions.')
    exprRow.append(exprLbl, expr, list, hint)

    const err = document.createElement('div')
    err.className = 'sp-fx-error'
    err.id = `sp-fx-err-${id}`
    err.setAttribute('role', 'alert')
    err.hidden = true
    const where = document.createElement('code')
    where.className = 'sp-fx-where'
    where.hidden = true

    const prev = document.createElement('div')
    prev.className = 'sp-fx-preview'
    const prevLbl = document.createElement('span')
    prevLbl.className = 'sp-field-lbl'
    prevLbl.textContent = host.page ? t('Result on this page') : t('Result')
    const prevVal = document.createElement('span')
    prevVal.className = 'sp-fx-pval'
    prevVal.setAttribute('aria-live', 'polite')
    const prevType = document.createElement('span')
    prevType.className = 'sp-fx-ptype'
    prev.append(prevLbl, prevVal, prevType)

    const acts = document.createElement('div')
    acts.className = 'sp-actions sp-dlg-actions'
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.className = 'sp-btn'
    cancel.textContent = t('Cancel')
    cancel.addEventListener('click', () => close())
    const save = document.createElement('button')
    save.type = 'button'
    save.className = 'sp-btn sp-primary'
    save.textContent = t('Save')
    acts.append(cancel, save)

    body.append(nameRow, exprRow, err, where, prev, acts)

    const selfKey = field?.key ?? '\u0000new'
    let compiled: Compiled | null = null
    let nameClash = false

    const update = () => {
      fresh()
      const label = name.value.trim()
      compiled = compileFormula(fields, expr.value, selfKey, label)
      nameClash = !!label && fields.some((f) => f.key !== field?.key
        && typeof f.label === 'string' && f.label.trim().toLowerCase() === label.toLowerCase())
      // STILL TYPING is not wrong. An expression that merely has not been
      // finished yet — an open quote, a call not closed — with the caret at
      // its end is how every formula looks halfway through; shouting about it
      // in red at each keystroke is noise. Save stays disabled; the message
      // appears once the caret leaves the end or the box loses focus.
      const code = compiled.error?.code
      const typing = !compiled.ok && (code === 'unclosed' || (code === 'syntax' && !compiled.error?.name))
        && document.activeElement === expr && expr.selectionStart === expr.value.length
      const problem = nameClash
        ? t('A property called “{name}” already exists.', { name: label })
        : !compiled.ok && compiled.error && !typing ? errorText(compiled.error) : ''
      err.textContent = problem
      err.hidden = !problem
      if (problem && !nameClash) {
        expr.setAttribute('aria-invalid', 'true')
        expr.setAttribute('aria-describedby', err.id)
      } else {
        expr.removeAttribute('aria-invalid')
        expr.removeAttribute('aria-describedby')
      }
      // WHERE, as the expression with the place marked — built from text
      // nodes, so the expression is never markup
      where.textContent = ''
      const at = !nameClash && !compiled.ok && problem ? compiled.error?.at : undefined
      if (at !== undefined && expr.value.length > 1) {
        const s = expr.value.replace(/\s+/g, ' ')
        const from = Math.max(0, at - 30)
        const mark = document.createElement('mark')
        mark.textContent = s.slice(at, at + 1) || ' '
        where.append((from > 0 ? '…' : '') + s.slice(from, at), mark, s.slice(at + 1, at + 30) + (s.length > at + 30 ? '…' : ''))
        where.hidden = false
      } else where.hidden = true

      prevVal.textContent = ''
      prevVal.className = 'sp-fx-pval'
      prevVal.removeAttribute('title')
      prevType.textContent = ''
      if (compiled.ok) {
        prevType.textContent = typeLabel(compiled.type!)
        const f: FieldSpec = { key: selfKey, label: label || t('Formula'), vt: 'formula' }
        if (host.page) {
          const r = evaluateCompiled({
            fields, values: valuesOf(host.page), now: renderClock(), title: host.page.title, locale: locale(),
          }, compiled)
          fillValue(prevVal, f, compiled.type, plainOf(r.value))
          if (r.note) {
            const n = document.createElement('span')
            n.className = 'sp-fx-pnote'
            n.textContent = noteText(r.note)
            prevVal.append(' ', n)
          }
        } else {
          prevVal.textContent = t('Open a page with properties to see the result.')
          prevVal.classList.add('sp-fx-none')
        }
      } else {
        prevVal.textContent = '\u2014'
        prevVal.classList.add('sp-fx-none')
      }
      save.disabled = !compiled.ok || !label || nameClash
    }

    // ---- completions -------------------------------------------------------
    let items: ReturnType<typeof completionsAt> = { from: 0, to: 0, items: [] }
    let active = 0
    // The list's Escape must win over the dialog's, which listens in the
    // capture phase on the DOCUMENT — so this one listens on the window,
    // which the capture phase reaches first, and only while the list is open.
    const escGuard = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || list.hidden) return
      e.preventDefault()
      e.stopImmediatePropagation()
      closeList()
    }
    const closeList = () => {
      window.removeEventListener('keydown', escGuard, true)
      list.hidden = true
      list.textContent = ''
      expr.setAttribute('aria-expanded', 'false')
      expr.removeAttribute('aria-activedescendant')
      items = { from: 0, to: 0, items: [] }
    }
    const paintActive = () => {
      list.querySelectorAll<HTMLElement>('[role="option"]').forEach((li, i) => {
        li.setAttribute('aria-selected', String(i === active))
        li.classList.toggle('sp-on', i === active)
        if (i === active) {
          expr.setAttribute('aria-activedescendant', li.id)
          li.scrollIntoView?.({ block: 'nearest' })
        }
      })
    }
    const accept = (i: number) => {
      const it = items.items[i]
      if (!it) return
      const v = expr.value
      expr.value = v.slice(0, items.from) + it.insert + v.slice(items.to)
      const at = items.from + it.caret
      expr.setSelectionRange(at, at)
      closeList()
      update()
      expr.focus()
    }
    const suggest = () => {
      const caret = expr.selectionStart ?? expr.value.length
      if (caret !== expr.selectionEnd) { closeList(); return }
      fresh()
      items = completionsAt(expr.value, caret, fields, selfKey)
      // nothing to offer, or the word already IS the one suggestion
      const only = items.items.length === 1 ? items.items[0] : null
      if (!items.items.length || (only && expr.value.slice(items.from, items.to) === only.insert)) { closeList(); return }
      list.textContent = ''
      active = 0
      items.items.forEach((it, i) => {
        const li = document.createElement('li')
        li.id = `${list.id}-${i}`
        li.setAttribute('role', 'option')
        li.className = 'sp-fx-opt'
        const ico = document.createElement('span')
        ico.className = 'sp-fx-optico'
        ico.setAttribute('aria-hidden', 'true')
        ico.innerHTML = it.kind === 'function' ? ICONS.formula : ICONS.tag
        const lbl = document.createElement('span')
        lbl.className = 'sp-fx-optlbl'
        lbl.textContent = it.label
        const det = document.createElement('span')
        det.className = 'sp-fx-optdet'
        const fv = it.kind === 'field' ? fields.find((f) => f.label === it.label) : undefined
        det.textContent = it.kind === 'function' ? (it.detail ?? '') : fv ? fieldTypeLabel(fv.vt) : ''
        li.append(ico, lbl, det)
        // pointerdown, not click: the textarea must keep the caret and focus
        li.addEventListener('mousedown', (e) => { e.preventDefault(); accept(i) })
        list.append(li)
      })
      list.hidden = false
      window.addEventListener('keydown', escGuard, true)
      expr.setAttribute('aria-expanded', 'true')
      paintActive()
    }

    const commit = () => {
      update()
      if (!compiled?.ok || save.disabled) { expr.focus(); return }
      const label = name.value.trim()
      const src = expr.value.trim()
      const key = field?.key ?? host.freeKey(label)
      // from the LIVE entry, so a key a newer build (or a peer) added to it
      // since the dialog opened is carried, not dropped
      const base = (field && fields.find((f) => f.key === field.key)) ?? field ?? {}
      const spec: FieldSpec = { ...base, key, label, vt: 'formula', formula: src }
      // A RENAME carries into every formula that read the old name, so
      // renaming one property never breaks another — in the same commit.
      const was = (base as { label?: unknown }).label
      const old = field && typeof was === 'string' ? was : ''
      let next = fields.some((f) => f.key === key) ? fields.map((f) => (f.key === key ? spec : f)) : [...fields, spec]
      if (old && old !== label) {
        next = next.map((f) => (isFormula(f) && f.key !== key ? { ...f, formula: renameRefs(exprOf(f), old, label) } : f))
      }
      host.save(next, spec)
      close()
    }

    name.addEventListener('input', update)
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (expr.value.trim()) commit(); else expr.focus() }
    })
    expr.addEventListener('input', () => { update(); suggest() })
    expr.addEventListener('click', () => suggest())
    expr.addEventListener('blur', () => setTimeout(() => { closeList(); if (expr.isConnected) update() }, 120))
    expr.addEventListener('keyup', (e) => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') update() })
    expr.addEventListener('keydown', (e) => {
      const open = !list.hidden && items.items.length > 0
      if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault()
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.items.length) % items.items.length
        paintActive()
        return
      }
      if (open && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); accept(active); return }
      // a formula is one line: Enter saves, Shift+Enter is a line break
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit() }
    })
    save.addEventListener('click', commit)
    update()
    queueMicrotask(() => {
      const target = name.value.trim() ? expr : name
      target.focus()
      if (target === expr) expr.setSelectionRange(expr.value.length, expr.value.length)
    })
  })
}

/** Is there anything formula-shaped on this page for the editor's preview to
 *  read? A page with properties, or failing that, no page at all. */
export const previewPage = (page: Page | undefined): Page | undefined =>
  page && page.blocks.some((b) => b.type === 'prop') ? page : undefined

/** Does this formula show on this page? (For the "Add a property" menu.) */
export function formulaOnPage(doc: SpacesDoc, page: Page, key: string): boolean {
  return appliesTo(compiledFormulas(fieldsOf(doc)).get(key), valuesOf(page))
}
