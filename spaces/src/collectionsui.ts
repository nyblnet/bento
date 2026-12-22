// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The surfaces for page types (collections.ts): the chip on a typed page and
// its header strip, the Type menu, the Types manager, and every way a page of
// a type is made — the page list's ＋, its ▾, ⌘K and the manager itself.
//
// SEPARATE FROM editor.ts for the reason templateui.ts is: editor.ts is shared
// by every branch at once, so a feature that can live behind a narrow host
// should. `CollectionsHost` is the whole contract, and the editor's diff for
// the feature is a few lines.
//
// UNTRUSTED TEXT. A type's name, icon and colour come out of a file somebody
// mailed you. Names are written with textContent; an icon is markup ONLY when
// it is a key of this app's own icon set (Object.hasOwn), and text otherwise;
// a colour reaches a style only through collections.ts `typeColor`, which
// admits `#rrggbb` and nothing else.

import { livePages } from './trash.ts'
import type { Page, SpacesDoc } from './model.ts'
import { newBlock, newPage, uid } from './model.ts'
import { t, locale } from './i18n.ts'
import { ICONS, type IconName } from './icons.ts'
import { fieldsOf, fieldTypeLabel, type FieldSpec } from './fields.ts'
import { row as menuRow, caption, type Menu } from './menus.ts'
import {
  typesOf, typeById, typeOfPage, typeFields, typeColor, headerPlan, pagesOfType, freeTypeId, putType,
  removeType, setPageType, newPageOfType, homeOfType, keepUnknownFields, TYPE_COLORS, type TypeEntry, type PageType,
} from './collections.ts'
import { templatesOf } from './templates.ts'
import { newPageFromTemplate, type TemplateHost } from './templateui.ts'

/** What this module needs from the editor, and all it may have. */
export interface CollectionsHost {
  readonly doc: SpacesDoc
  readonly readOnly: boolean
  readonly page: Page | undefined
  /** ONE commit per user action — every write below is exactly one of these */
  commit(mutate: () => void): void
  goToPage(id: string): void
  status(msg: string): void
  repaint(): void
  /** repaint, then put the caret in the new page's title */
  afterCreate(): void
  /** a page icon as markup — the editor owns the icon set's emoji fallback */
  pageIcon(icon: string | undefined): string
  dialog(title: string, build: (body: HTMLElement, close: () => void) => void): void
  menu(anchor: HTMLElement, label: string, fill: (m: Menu) => void): void
  /** the value picker a table cell opens — the same one, for a field the page has no value for yet */
  openCellPicker(pageId: string, key: string, anchor: HTMLElement): void
}

/** The icons a type may wear. The page set, and the few things types tend to be. */
export const TYPE_ICONS: IconName[] = [
  'todo', 'board', 'people', 'calendar', 'book', 'note', 'page', 'folder',
  'star', 'tag', 'compass', 'pen', 'link', 'code', 'image', 'mail',
  'phone', 'globe', 'chart', 'inbox', 'scale', 'hash', 'archive', 'comment',
]

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

function button(label: string, run: () => void, cls = 'sp-btn'): HTMLButtonElement {
  const b = el('button', cls, label)
  b.type = 'button'
  b.addEventListener('click', run)
  return b
}

/**
 * A type's mark, into `host`: the icon from the app's own set as markup, an
 * emoji (or anything else the file carried) as TEXT, capped — never the
 * author's string as markup. Tinted with the type's colour when it has one.
 */
export function typeMark(host: HTMLElement, ty: Pick<PageType, 'icon' | 'color'>): HTMLElement {
  host.classList.add('sp-ty-mark')
  const icon = typeof ty.icon === 'string' ? ty.icon : ''
  if (icon && Object.hasOwn(ICONS, icon)) host.innerHTML = ICONS[icon as IconName]
  else if (icon) host.textContent = [...icon].slice(0, 4).join('')
  else host.innerHTML = ICONS.tag
  const c = typeColor(ty)
  if (c) host.style.setProperty('--sp-ty', c)
  return host
}

/** The same mark as menu-row markup: a fixed wrapper around a value this module checked. */
function markHtml(host: CollectionsHost, ty: Pick<PageType, 'icon' | 'color'>): string {
  const c = typeColor(ty)
  const icon = typeof ty.icon === 'string' && ty.icon ? ty.icon : 'tag'
  return `<span class="sp-ty-mark"${c ? ` style="--sp-ty:${c}"` : ''}>${host.pageIcon(icon)}</span>`
}

// ---------------------------------------------------------------------------
// the header strip of a typed page (called by render.ts)
// ---------------------------------------------------------------------------

/** Which typed pages have "More properties" open — this reader, this session. */
const expanded = new Set<string>()

/**
 * Lay out a TYPED page's header strip, after render.ts has filled it: the
 * type's chip first, then its fields in its order, an empty row for each field
 * the page has no value for yet (in the editor), then what the page shows and
 * does not store, then — behind "More properties" — every value for a field
 * the type does not list. Nothing is removed; print and a forced-open render
 * show every value.
 *
 * Moves the nodes render.ts made rather than building its own, so a value is
 * drawn by the one renderer whatever the page's type.
 */
export function typedStrip(
  strip: HTMLElement, page: Page, doc: SpacesDoc,
  opts: { editable?: boolean; printing?: boolean; forceOpen?: boolean },
): void {
  const ty = typeOfPage(doc, page)
  const plan = headerPlan(doc, page)
  if (!ty || !plan) return
  strip.classList.add('sp-props-typed')
  const byId = new Map<string, HTMLElement>()
  for (const c of [...strip.children] as HTMLElement[]) if (c.dataset.blockId) byId.set(c.dataset.blockId, c)
  // whatever is not a header value block — the worked-out rows — keeps its order, after the type's
  const computed = ([...strip.children] as HTMLElement[]).filter((c) => !c.dataset.blockId)

  const chip = el(opts.editable ? 'button' : 'span', 'sp-type-chip')
  if (chip instanceof HTMLButtonElement) {
    chip.type = 'button'
    chip.dataset.pageType = page.id
    chip.title = t('Change this page’s type')
    chip.setAttribute('aria-haspopup', 'menu')
  }
  chip.append(typeMark(el('span', ''), ty), el('span', 'sp-type-name', ty.name))
  const c = typeColor(ty)
  if (c) chip.style.setProperty('--sp-ty', c)
  strip.prepend(chip)

  for (const id of plan.order) {
    if (plan.more.has(id)) continue
    const n = byId.get(id)
    if (n) strip.appendChild(n)
  }
  if (opts.editable) {
    for (const f of plan.missing) strip.appendChild(ghostRow(page, f))
  }
  for (const n of computed) strip.appendChild(n)

  if (!plan.more.size) return
  const all = opts.printing === true || opts.forceOpen === true
  const open = all || expanded.has(page.id)
  const extra = plan.order.filter((id) => plan.more.has(id)).map((id) => byId.get(id)).filter((n): n is HTMLElement => !!n)
  if (!all) {
    const more = el('button', 'sp-props-more')
    more.type = 'button'
    const paint = (on: boolean) => {
      more.textContent = on ? t('Fewer properties') : t('More properties · {n}', { n: extra.length })
      more.setAttribute('aria-expanded', String(on))
      more.title = t('Values this page has for properties its type does not list')
      for (const n of extra) n.hidden = !on
    }
    // a READING affordance, so it works in the reading view too, and it is
    // this reader's: never written to the file
    more.addEventListener('click', () => {
      const on = !expanded.has(page.id)
      if (on) expanded.add(page.id)
      else expanded.delete(page.id)
      paint(on)
    })
    strip.appendChild(more)
    paint(open)
  }
  for (const n of extra) {
    n.classList.add('sp-prop-more')
    strip.appendChild(n)
  }
}

/** An empty value row for a field the type lists and the page does not have yet. */
function ghostRow(page: Page, f: FieldSpec): HTMLElement {
  const r = el('div', 'sp-b sp-prop sp-prop-ghost')
  r.dataset.field = f.key
  r.append(el('span', 'sp-prop-key', String(f.label ?? f.key)))
  const v = el('button', 'sp-prop-val', '—')
  v.type = 'button'
  v.dataset.typeField = f.key
  v.dataset.typePage = page.id
  v.title = t('Set {field}', { field: String(f.label ?? f.key) })
  v.setAttribute('aria-label', t('Set {field}', { field: String(f.label ?? f.key) }))
  r.append(v)
  return r
}

/** Wire what typedStrip drew, on a page the editor just painted. */
export function wireCollections(view: HTMLElement, host: CollectionsHost): void {
  if (host.readOnly) return
  for (const chip of view.querySelectorAll<HTMLElement>('[data-page-type]')) {
    chip.addEventListener('click', (e) => { e.preventDefault(); openTypeMenu(host, chip.dataset.pageType!, chip) })
  }
  // a view of a type's "New Book" (render.ts): the same recipe as the page list's ＋
  for (const b of view.querySelectorAll<HTMLElement>('[data-view-new-type]')) {
    b.addEventListener('click', (e) => { e.preventDefault(); newTypedPage(host, b.dataset.viewNewType!) })
  }
  for (const v of view.querySelectorAll<HTMLElement>('[data-type-field]')) {
    v.addEventListener('click', (e) => {
      e.preventDefault()
      host.openCellPicker(v.dataset.typePage!, v.dataset.typeField!, v)
    })
  }
}

// ---------------------------------------------------------------------------
// the Type menu
// ---------------------------------------------------------------------------

/** Set (or clear) a page's type: one commit, one undo step. */
export function applyType(host: CollectionsHost, pageId: string, typeId: string | undefined): void {
  if (host.readOnly) return
  const page = host.doc.pages.find((p) => p.id === pageId)
  if (!page) return
  if ((page as { type?: unknown }).type === typeId || (!typeId && (page as { type?: unknown }).type === undefined)) return
  host.commit(() => {
    const p = host.doc.pages.find((x) => x.id === pageId)
    if (p) setPageType(host.doc, p, typeId, () => uid('b'))
  })
  host.repaint()
  const ty = typeId ? typeById(host.doc, typeId) : undefined
  host.status(ty ? t('This page is a {type} now', { type: ty.name }) : t('This page has no type now'))
}

/** "Type ▸": every type, None, and the way to make or manage one. */
export function openTypeMenu(host: CollectionsHost, pageId: string, anchor: HTMLElement): void {
  const page = host.doc.pages.find((p) => p.id === pageId)
  if (!page) return
  const cur = typeOfPage(host.doc, page)?.id
  host.menu(anchor, t('Page type'), (m) => {
    caption(m, t('Page type'))
    menuRow(m, { icon: ICONS.page, label: t('No type'), selected: !cur, off: host.readOnly,
      run: () => applyType(host, pageId, undefined) })
    for (const ty of typesOf(host.doc)) {
      menuRow(m, { icon: markHtml(host, ty), label: ty.name, selected: ty.id === cur, off: host.readOnly,
        run: () => applyType(host, pageId, ty.id) })
    }
    m.separator()
    if (!host.readOnly) {
      menuRow(m, { icon: ICONS.plus, label: t('New type…'), run: () => openTypes(host, { create: true, applyTo: pageId }) })
    }
    menuRow(m, { icon: ICONS.edit, label: t('Manage types…'), run: () => openTypes(host) })
  })
}

// ---------------------------------------------------------------------------
// making a page of a type
// ---------------------------------------------------------------------------

/** A new page of a type, as ONE commit, then the caret in its title. */
export function newTypedPage(host: CollectionsHost, typeId: string, parent?: string): void {
  if (host.readOnly) return
  const ty = typeById(host.doc, typeId)
  if (!ty) { host.status(t('That type is no longer in this space')); return }
  const page = newPageOfType(host.doc, ty, { ...(parent ? { parent } : {}), tokens: { locale: locale() } })
  host.commit(() => { host.doc.pages.push(page) })
  host.goToPage(page.id)
  host.afterCreate()
}

/** "New Task", "New Book" — the rows a page list's menu adds, one per type. */
export function typePageRows(host: CollectionsHost, m: Menu, parent?: string): void {
  for (const ty of typesOf(host.doc)) {
    menuRow(m, { icon: markHtml(host, ty), label: t('New {type}', { type: ty.name }), off: host.readOnly,
      run: () => newTypedPage(host, ty.id, parent) })
  }
}

/**
 * The page list's ＋ once the space has types or templates: a blank page, a
 * page of each type, a page from each template. With neither it returns false
 * and the caller makes a blank page, exactly as it always did.
 */
export function openNewPageMenu(
  host: CollectionsHost, tpl: TemplateHost, anchor: HTMLElement, blank: () => void, parent?: string,
): boolean {
  const types = typesOf(host.doc)
  const tpls = templatesOf(host.doc)
  if (!types.length && !tpls.length) return false
  host.menu(anchor, t('New page'), (m) => {
    menuRow(m, { icon: ICONS.plus, label: t('Blank page'), run: blank })
    if (types.length) {
      caption(m, t('Of a type'))
      typePageRows(host, m, parent)
    }
    if (tpls.length) {
      caption(m, t('From a template'))
      for (const x of tpls) {
        menuRow(m, { icon: host.pageIcon(x.icon), label: x.name, run: () => newPageFromTemplate(tpl, x.id, parent) })
      }
    }
  })
  return true
}

/**
 * ⌘K's rows for types: "New Task" for every type whose name matches what was
 * typed (or every type, for "new"), and the manager for "types". Each is a
 * `.sp-result` button, so the palette's arrows and Enter reach it.
 */
export function typeSearchRows(host: CollectionsHost, q: string, close: () => void): HTMLLIElement[] {
  const out: HTMLLIElement[] = []
  const want = q.trim().toLowerCase()
  if (!want || host.readOnly) return out
  const add = (icon: HTMLElement, title: string, sub: string, run: () => void) => {
    const li = el('li', '')
    const b = el('button', 'sp-result')
    b.type = 'button'
    const ico = el('span', 'sp-result-ico')
    ico.append(icon)
    const txt = el('span', 'sp-result-txt')
    txt.append(el('strong', '', title), el('span', '', sub))
    b.append(ico, txt)
    b.addEventListener('click', () => { close(); run() })
    li.append(b)
    out.push(li)
  }
  for (const ty of typesOf(host.doc)) {
    // the row's own words, in the reader's language: "new task", "neu", "task"
    // and "tâche" all find it, with no verb parsed out of the query
    const label = t('New {type}', { type: ty.name })
    if (!label.toLowerCase().includes(want) && !ty.name.toLowerCase().includes(want)) continue
    add(typeMark(el('span', ''), ty), label, t('A new page of this type'), () => newTypedPage(host, ty.id))
  }
  if (t('Types').toLowerCase().startsWith(want)) {
    const i = el('span', '')
    i.innerHTML = ICONS.tag
    add(i, t('Manage types…'), t('Page types and the properties each one shows'), () => openTypes(host))
  }
  return out
}

// ---------------------------------------------------------------------------
// the overview: "all the Tasks", a page holding a view of the type
// ---------------------------------------------------------------------------

/**
 * Open the type's overview page, making it first if it has none: a page named
 * for the type holding a TABLE of every page of it. One commit. When the type
 * has no home for new pages yet, the overview becomes it — so the pages appear
 * inside it in the sidebar, the way a Notion database holds its rows.
 */
export function openOverview(host: CollectionsHost, typeId: string): void {
  const ty = typeById(host.doc, typeId)
  if (!ty) return
  const have = ty.overview && livePages(host.doc).find((p) => p.id === ty.overview)
  if (have) { host.goToPage(have.id); return }
  if (host.readOnly) return
  const page = newPage(ty.name, typeof ty.icon === 'string' && ty.icon ? { icon: ty.icon } : {})
  page.width = 'wide'
  page.blocks = [
    newBlock('view', { html: ty.name, layout: 'table', source: { type: ty.id } }),
    newBlock('p'),
  ]
  const home = !homeOfType(host.doc, ty)
  host.commit(() => {
    host.doc.pages.push(page)
    putType(host.doc, ty.id, { ...ty, overview: page.id, ...(home ? { parent: page.id } : {}) })
  })
  host.goToPage(page.id)
  host.repaint()
  host.status(home
    ? t('Made the {type} overview — new {type} pages go inside it', { type: ty.name })
    : t('Made the {type} overview', { type: ty.name }))
}

// ---------------------------------------------------------------------------
// the Types manager
// ---------------------------------------------------------------------------

export interface TypesOpts {
  /** open straight on a new type's form */
  create?: boolean
  /** open straight on this type's form */
  edit?: string
  /** a page to give the new type to, in the same commit that makes it */
  applyTo?: string
}

/**
 * Every type, with what you can do to each — and the form that makes or edits
 * one: its name, icon and colour, which of the space's properties it shows in
 * which order (drag, or the arrows), the template its pages start from, and
 * where they go. Saving is one commit; so is deleting.
 */
export function openTypes(host: CollectionsHost, opts: TypesOpts = {}): void {
  host.dialog(t('Types'), (box, close) => {
    const list = () => {
      box.textContent = ''
      const types = typesOf(host.doc)
      if (!types.length) {
        box.append(el('p', 'sp-note',
          t('A type gives pages their own set of properties: a Task has a status and a due date, a Book an author. Make one, then give pages that type, or start new pages as one.')))
      }
      const ul = el('ul', 'sp-types')
      for (const ty of types) {
        const li = el('li', 'sp-types-row')
        li.dataset.typeId = ty.id
        const name = el('span', 'sp-types-name')
        const n = pagesOfType(host.doc, ty.id).length
        name.append(typeMark(el('span', ''), ty), el('strong', '', ty.name),
          el('span', 'sp-types-meta', [
            n === 1 ? t('{n} page', { n }) : t('{n} pages', { n }),
            typeFields(host.doc, ty).map((f) => String(f.label ?? f.key)).join(', '),
          ].filter(Boolean).join(' · ')))
        const acts = el('span', 'sp-types-acts')
        const hasOverview = !!(ty.overview && livePages(host.doc).some((p) => p.id === ty.overview))
        if (hasOverview || !host.readOnly) {
          acts.append(button(hasOverview ? t('Overview') : t('Make overview'), () => { close(); openOverview(host, ty.id) }))
        }
        if (!host.readOnly) {
          acts.append(button(t('New page'), () => { close(); newTypedPage(host, ty.id) }))
          acts.append(button(t('Edit'), () => form(ty)))
          acts.append(button(t('Delete'), () => {
            const msg = n
              ? t('Delete the type “{name}”? Its {n} page(s) keep every property and become ordinary pages.', { name: ty.name, n })
              : t('Delete the type “{name}”?', { name: ty.name })
            if (!confirm(msg)) return
            host.commit(() => { removeType(host.doc, ty.id) })
            host.repaint()
            list()
          }))
        }
        li.append(name, acts)
        ul.append(li)
      }
      if (types.length) box.append(ul)
      const foot = el('div', 'sp-row sp-types-foot')
      foot.append(button(t('Close'), close))
      if (!host.readOnly) foot.append(button(t('New type'), () => form(undefined), 'sp-btn sp-primary'))
      box.append(foot)
    }

    const form = (ty: TypeEntry | undefined) => {
      box.textContent = ''
      const schema = fieldsOf(host.doc).filter((f) => typeof f?.key === 'string')
      // the working copy: what Save writes, in ONE commit
      let icon = ty?.icon ?? 'todo'
      let color = typeColor(ty) ?? TYPE_COLORS[typesOf(host.doc).length % TYPE_COLORS.length]
      const chosen: string[] = ty ? typeFields(host.doc, ty).map((f) => f.key) : []

      const field = (label: string, control: HTMLElement, id: string): HTMLElement => {
        const f = el('div', 'sp-field')
        const l = el('label', 'sp-field-lbl', label)
        control.id = id
        l.htmlFor = id
        f.append(l, control)
        return f
      }

      const name = el('input', 'sp-input')
      name.type = 'text'
      name.value = ty?.name ?? ''
      name.placeholder = t('Task, Project, Person, Book…')
      box.append(field(t('Name'), name, 'sp-ty-name'))

      // ICON and COLOUR: two grids, the selection drawn from the working copy
      const looks = el('div', 'sp-ty-looks')
      const icons = el('div', 'sp-ty-icons')
      icons.setAttribute('role', 'radiogroup')
      icons.setAttribute('aria-label', t('Icon'))
      const paintIcons = () => {
        for (const b of icons.children as HTMLCollectionOf<HTMLElement>) {
          const on = b.dataset.icon === icon
          b.classList.toggle('sp-on', on)
          b.setAttribute('aria-checked', String(on))
          b.style.setProperty('--sp-ty', color)
        }
      }
      for (const nm of TYPE_ICONS) {
        const b = el('button', 'sp-iconopt sp-ty-iconopt')
        b.type = 'button'
        b.dataset.icon = nm
        b.setAttribute('role', 'radio')
        b.setAttribute('aria-label', nm)
        b.title = nm
        b.innerHTML = ICONS[nm]
        b.addEventListener('click', () => { icon = nm; paintIcons() })
        icons.append(b)
      }
      const swatches = el('div', 'sp-ty-swatches')
      swatches.setAttribute('role', 'radiogroup')
      swatches.setAttribute('aria-label', t('Colour'))
      const paintSwatches = () => {
        for (const b of swatches.children as HTMLCollectionOf<HTMLElement>) {
          const on = b.dataset.color === color
          b.classList.toggle('sp-on', on)
          b.setAttribute('aria-checked', String(on))
        }
        paintIcons()
      }
      for (const c of TYPE_COLORS) {
        const b = el('button', 'sp-ty-swatch')
        b.type = 'button'
        b.dataset.color = c
        b.setAttribute('role', 'radio')
        b.setAttribute('aria-label', c)
        b.style.setProperty('--sp-ty', c)
        b.addEventListener('click', () => { color = c; paintSwatches() })
        swatches.append(b)
      }
      const lookIcon = el('div', 'sp-field')
      lookIcon.append(el('span', 'sp-field-lbl', t('Icon')), icons)
      const lookColor = el('div', 'sp-field')
      lookColor.append(el('span', 'sp-field-lbl', t('Colour')), swatches)
      looks.append(lookIcon, lookColor)
      box.append(looks)
      paintSwatches()

      // PROPERTIES: every field in the space, the chosen ones first in the
      // type's order. Tick to include; drag the handle or use the arrows to
      // reorder. A property this space does not have yet is added on a page
      // of the type (Add property), and joins the type there.
      const props = el('div', 'sp-field')
      props.append(el('span', 'sp-field-lbl', t('Properties')))
      const ul = el('ul', 'sp-ty-fields')
      ul.setAttribute('aria-label', t('Properties'))
      const order = (): FieldSpec[] => [
        ...chosen.map((k) => schema.find((f) => f.key === k)).filter((f): f is FieldSpec => !!f),
        ...schema.filter((f) => !chosen.includes(f.key)),
      ]
      let dragging = ''
      const paintFields = () => {
        ul.textContent = ''
        for (const f of order()) {
          const on = chosen.includes(f.key)
          const li = el('li', 'sp-ty-field' + (on ? ' sp-on' : ''))
          li.dataset.key = f.key
          const grip = el('span', 'sp-ty-grip')
          grip.innerHTML = ICONS.grip
          grip.setAttribute('aria-hidden', 'true')
          li.draggable = on
          const lab = el('label', 'sp-ty-fieldlbl')
          const box2 = el('input', '')
          box2.type = 'checkbox'
          box2.checked = on
          box2.addEventListener('change', () => {
            const at = chosen.indexOf(f.key)
            if (box2.checked && at < 0) chosen.push(f.key)
            if (!box2.checked && at >= 0) chosen.splice(at, 1)
            paintFields()
            ul.querySelector<HTMLInputElement>(`li[data-key="${CSS.escape(f.key)}"] input`)?.focus()
          })
          lab.append(box2, el('span', '', String(f.label ?? f.key)), el('span', 'sp-ty-vt', fieldTypeLabel(f.vt)))
          const move = (d: -1 | 1) => {
            const at = chosen.indexOf(f.key)
            const to = at + d
            if (at < 0 || to < 0 || to >= chosen.length) return
            chosen.splice(at, 1)
            chosen.splice(to, 0, f.key)
            paintFields()
            ul.querySelector<HTMLElement>(`li[data-key="${CSS.escape(f.key)}"] [data-move="${d}"]`)?.focus()
          }
          const arrows = el('span', 'sp-ty-arrows')
          if (on) {
            const up = button('↑', () => move(-1), 'sp-btn sp-ty-move')
            up.dataset.move = '-1'
            up.title = t('Move up')
            up.setAttribute('aria-label', t('Move {field} up', { field: String(f.label ?? f.key) }))
            up.disabled = chosen.indexOf(f.key) === 0
            const down = button('↓', () => move(1), 'sp-btn sp-ty-move')
            down.dataset.move = '1'
            down.title = t('Move down')
            down.setAttribute('aria-label', t('Move {field} down', { field: String(f.label ?? f.key) }))
            down.disabled = chosen.indexOf(f.key) === chosen.length - 1
            arrows.append(up, down)
          }
          li.append(grip, lab, arrows)
          li.addEventListener('dragstart', (e) => {
            dragging = f.key
            e.dataTransfer?.setData('text/plain', f.key)
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
            li.classList.add('sp-dragging')
          })
          li.addEventListener('dragend', () => { dragging = ''; li.classList.remove('sp-dragging') })
          li.addEventListener('dragover', (e) => {
            if (!dragging || !on || dragging === f.key) return
            e.preventDefault()
            const r = li.getBoundingClientRect()
            li.classList.toggle('sp-drop-before', e.clientY < r.top + r.height / 2)
            li.classList.toggle('sp-drop-after', e.clientY >= r.top + r.height / 2)
          })
          li.addEventListener('dragleave', () => li.classList.remove('sp-drop-before', 'sp-drop-after'))
          li.addEventListener('drop', (e) => {
            if (!dragging || !on) return
            e.preventDefault()
            const r = li.getBoundingClientRect()
            const after = e.clientY >= r.top + r.height / 2
            const from = chosen.indexOf(dragging)
            if (from < 0) return
            chosen.splice(from, 1)
            const at = chosen.indexOf(f.key)
            chosen.splice(after ? at + 1 : at, 0, dragging)
            dragging = ''
            paintFields()
          })
          ul.append(li)
        }
        if (!schema.length) ul.append(el('li', 'sp-note', t('This space has no properties yet.')))
      }
      paintFields()
      props.append(ul)
      box.append(props)

      // WHERE ITS PAGES COME FROM and WHERE THEY GO
      const tplSel = el('select', 'sp-select')
      const opt = (sel: HTMLSelectElement, v: string, label: string) => {
        const o = el('option', '', label)
        o.value = v
        sel.append(o)
      }
      opt(tplSel, '', t('A blank page'))
      for (const x of templatesOf(host.doc)) opt(tplSel, x.id, x.name)
      tplSel.value = ty?.template && templatesOf(host.doc).some((x) => x.id === ty.template) ? ty.template : ''
      const tplWas = tplSel.value
      box.append(field(t('New pages start from'), tplSel, 'sp-ty-tpl'))

      const homeSel = el('select', 'sp-select')
      opt(homeSel, '', t('The top of the page list'))
      // the type's own home stays listed even once archived, so saving the form
      // for some other change never quietly drops it
      for (const p of livePages(host.doc)) if (!p.archived || p.id === ty?.parent) opt(homeSel, p.id, p.title || t('Untitled'))
      homeSel.value = ty?.parent && [...homeSel.options].some((o) => o.value === ty.parent) ? ty.parent : ''
      const homeWas = homeSel.value
      box.append(field(t('New pages go inside'), homeSel, 'sp-ty-home'))

      const err = el('p', 'sp-note sp-dlg-err')
      err.setAttribute('role', 'alert')
      box.append(err)

      const save = () => {
        const nm = name.value.trim()
        if (!nm) { err.textContent = t('A type needs a name'); name.focus(); return }
        const clash = typesOf(host.doc).find((x) => x.name.toLowerCase() === nm.toLowerCase() && x.id !== ty?.id)
        if (clash) { err.textContent = t('There is already a type called “{name}”', { name: clash.name }); name.focus(); return }
        const id = ty?.id ?? freeTypeId(host.doc, nm)
        // the entry AS IT IS NOW, not as it was when the form opened: a
        // collaborator (or an agent) may have set its overview meanwhile
        const live = ty ? typeById(host.doc, ty.id) ?? ty : undefined
        // a picker left alone changes nothing — so a template or home page that
        // is not here (yet) is not dropped by renaming the type
        const spec: PageType = {
          ...(live ?? {}), name: nm, icon, color, fields: keepUnknownFields(host.doc, live?.fields, chosen),
          ...(tplSel.value !== tplWas ? { template: tplSel.value || undefined } : {}),
          ...(homeSel.value !== homeWas ? { parent: homeSel.value || undefined } : {}),
        } as PageType
        host.commit(() => {
          putType(host.doc, id, spec)
          // "New type…" from a page's Type menu: the page takes it in the SAME step
          const p = opts.applyTo && !ty ? host.doc.pages.find((x) => x.id === opts.applyTo) : undefined
          if (p) setPageType(host.doc, p, id, () => uid('b'))
        })
        host.repaint()
        host.status(ty ? t('Saved the {type} type', { type: nm }) : t('Made the {type} type', { type: nm }))
        if (opts.applyTo && !ty) { close(); return }
        opts = {}
        list()
      }
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save() } })

      const foot = el('div', 'sp-row sp-types-foot')
      foot.append(
        button(t('Cancel'), () => { if (opts.create || opts.edit) close(); else list() }),
        button(ty ? t('Save type') : t('Make type'), save, 'sp-btn sp-primary'),
      )
      box.append(foot)
      setTimeout(() => { name.focus(); name.select() }, 0)
    }

    const editing = opts.edit ? typeById(host.doc, opts.edit) : undefined
    if (opts.create && !host.readOnly) form(undefined)
    else if (editing && !host.readOnly) form(editing)
    else list()
  })
}

// ---------------------------------------------------------------------------
// a view's source, and the props panel
// ---------------------------------------------------------------------------

/** The view-source menu's rows: "Pages of type" → one row per type. */
export function typeSourceRows(host: CollectionsHost, m: Menu, set: (src: { type: string }) => void): void {
  const types = typesOf(host.doc)
  if (!types.length) return
  caption(m, t('Pages of type'))
  for (const ty of types) {
    menuRow(m, { icon: markHtml(host, ty), label: ty.name, hint: t('Every page of this type'), run: () => set({ type: ty.id }) })
  }
}

/** The props panel's Type row: a button naming the page's type, opening the Type menu. */
export function typeButton(host: CollectionsHost, pageId: string, locked: boolean): HTMLElement {
  const page = host.doc.pages.find((p) => p.id === pageId)
  const ty = typeOfPage(host.doc, page)
  const b = el('button', 'sp-btn sp-insp-type')
  b.type = 'button'
  b.setAttribute('aria-haspopup', 'menu')
  if (ty) b.append(typeMark(el('span', ''), ty))
  b.append(el('span', '', ty ? ty.name : t('None')))
  b.disabled = locked
  b.addEventListener('click', (e) => { e.preventDefault(); openTypeMenu(host, pageId, b) })
  return b
}
