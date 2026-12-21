// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The shape library panel: keep any selection as an item and drop it into
// any drawing, offline. Two shelves:
//
//   This drawing   kept IN the file (`doc.library`, libformat.ts): whoever
//                  has the file has them. An edit to the file like any other,
//                  refused on a read-only copy.
//   My library     the reader's own, in this browser's storage, for every
//                  drawing opened here. Never written into a file unless the
//                  reader moves an item onto the drawing's shelf.
//
// Everything a shelf holds is somebody else's (a file, another local page on
// the same origin): names are set with textContent and the thumbnails are
// svg.ts markup shown as <img>, never put into the DOM as markup.
//
// Keys: Alt+L opens and closes it, Alt+Shift+L adds the selection (matched by
// `code`, so a Mac's Option layer, which types ¬, still works). The command
// registry on claude/draw-commands has neither (docs/DECISIONS.md).

import './library.css'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { lsGet, lsSet } from '../../kernel/src/storage.ts'
import { t } from './i18n.ts'
import { uid, type Box, type Pt } from './model.ts'
import type { Store } from './store.ts'
import type { Canvas } from './canvas.ts'
import { LIB_ENTRIES, LIB_ITEMS, LIB_TOTAL, libItems } from './libformat.ts'
import {
  MINE_ROUTER, MY_KEY, cleanName, entriesOf, entryFrom, entryMatches, entrySize, freeSpot, insertEntry, newKey, readMine,
  suggestName, thumbSvg, writeMine, type KeyStore, type LibEntry, type Library,
} from './library.ts'

export type Scope = 'doc' | 'mine'

export interface LibraryOpts {
  store: Store
  canvas: Canvas
  stage: HTMLElement
  toast: (text: string) => void
  phone: MediaQueryList
  /** main.ts `say`: run now, and again when the reader picks a language */
  say: (fn: () => void) => void
}

export interface LibraryUI {
  /** the bar's button */
  readonly button: HTMLButtonElement
  readonly isOpen: boolean
  open(scope?: Scope): void
  close(): void
  toggle(): void
  /** "Add to library…": asks for a name and a shelf */
  addSelection(): void
  /** add the selection without asking (the scripting surface); the new key */
  add(scope: Scope, name?: string): string | null
  insert(scope: Scope, key: string, at?: Pt): string[]
  entries(scope: Scope): Array<[string, LibEntry]>
  move(scope: Scope, key: string): string | null
  remove(scope: Scope, key: string): boolean
  rename(scope: Scope, key: string, name: string): boolean
}

const MIME = 'application/x-bento-draw-library'
const SCOPE_KEY = 'bento-draw-library-scope'
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
/** How the two keys are written on this machine. */
export const LIB_KEY = MAC ? '⌥L' : 'Alt+L'
export const ADD_KEY = MAC ? '⌥⇧L' : 'Alt+Shift+L'

const svgIcon = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
export const LIB_ICON = svgIcon('<rect x="3" y="4" width="7" height="7" rx="1.5"/><circle cx="17.5" cy="7.5" r="3.5"/><path d="M6.5 14l3.5 6H3z"/><rect x="14" y="14" width="7" height="6" rx="1.5"/>')
const ICON_CLOSE = svgIcon('<path d="M6 6l12 12M18 6L6 18"/>')
const ICON_TRASH = svgIcon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>')
const ICON_TO_MINE = svgIcon('<path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 20h14"/>')
const ICON_TO_DOC = svgIcon('<path d="M6 3h8l4 4v14H6z"/><path d="M12 10v7M9 14l3 3 3-3"/>')

const storage: KeyStore = { get: lsGet, set: lsSet }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export function mountLibrary(o: LibraryOpts): LibraryUI {
  const { store, canvas, stage, toast, phone, say } = o
  let scope: Scope = lsGet(SCOPE_KEY) === 'doc' ? 'doc' : 'mine'
  let mine: Library = readMine(storage)
  let query = ''
  let fresh: string | null = null
  let undo: { scope: Scope; key: string; entry: LibEntry } | null = null
  let dragging: { scope: Scope; key: string } | null = null
  /** svg markup → its data: URL, so a repaint does not draw every tile again */
  let thumbs = new Map<string, string>()
  /** a tile's own relabelling, so a rename need not rebuild the grid (and
   *  take the keyboard away from the field the reader is in) */
  const relabel = new WeakMap<HTMLElement, (name: string) => void>()
  /** set while a rename writes, so the 'doc' it announces does not repaint */
  let quiet = false

  const lib = (s: Scope): Library | undefined => (s === 'doc' ? store.doc.library : mine)
  const routerOf = (s: Scope): number => (s === 'doc' ? store.doc.router : MINE_ROUTER)
  const shelfName = (s: Scope): string => (s === 'doc' ? t('This drawing') : t('My library'))
  const nameOf = (e: LibEntry): string => e.name || t('Untitled item')

  // ── the panel
  const panel = el('aside', 'd-lib')
  panel.hidden = true
  const head = el('div', 'd-lib-head')
  const h = el('h2')
  const bClose = el('button', 'd-btn')
  bClose.type = 'button'
  bClose.innerHTML = ICON_CLOSE
  bClose.addEventListener('click', () => close())
  head.append(h, bClose)
  const tabs = el('div', 'd-lib-tabs')
  tabs.setAttribute('role', 'tablist')
  const tab = (s: Scope): HTMLButtonElement => {
    const b = el('button', 'd-lib-tab')
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.addEventListener('click', () => { setScope(s); b.focus() })
    return b
  }
  const tDoc = tab('doc')
  const tMine = tab('mine')
  tabs.append(tDoc, tMine)
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    setScope(scope === 'doc' ? 'mine' : 'doc')
    ;(scope === 'doc' ? tDoc : tMine).focus()
  })
  const where = el('p', 'd-hint d-lib-where')
  const find = el('input', 'd-lib-find')
  find.type = 'search'
  find.addEventListener('input', () => { query = find.value; paint() })
  const grid = el('div', 'd-lib-grid')
  grid.setAttribute('role', 'list')
  const empty = el('p', 'd-empty d-lib-empty')
  const undoBar = el('div', 'd-lib-undo')
  undoBar.setAttribute('role', 'status')
  const foot = el('div', 'd-lib-foot')
  const bAdd = el('button', 'd-btn d-primary')
  bAdd.type = 'button'
  bAdd.addEventListener('click', () => addSelection())
  foot.append(bAdd)
  panel.append(head, tabs, where, find, grid, empty, undoBar, foot)
  stage.append(panel)

  // ── the bar's button
  // on a phone it is in More, the way the other wide-only buttons are
  const button = el('button', 'd-btn d-lib-btn')
  button.type = 'button'
  button.innerHTML = LIB_ICON
  const word = el('span', 'd-label')
  button.append(word)
  button.setAttribute('aria-pressed', 'false')
  button.addEventListener('click', () => toggle())

  say(() => {
    panel.setAttribute('aria-label', t('Library'))
    h.textContent = t('Library')
    word.textContent = t('Library')
    button.title = `${t('Library')} · ${t('Shortcut: {key}', { key: LIB_KEY })}`
    button.setAttribute('aria-label', t('Library'))
    bClose.title = t('Close the library')
    bClose.setAttribute('aria-label', t('Close the library'))
    tabs.setAttribute('aria-label', t('Library'))
    find.placeholder = t('Find in the library')
    find.setAttribute('aria-label', t('Find in the library'))
    bAdd.textContent = t('Add selection')
    bAdd.title = t('Shortcut: {key}', { key: ADD_KEY })
    if (!panel.hidden) paint()
  })

  // ── painting
  function thumbUrl(e: LibEntry, s: Scope): string {
    const svg = thumbSvg(e, routerOf(s), canvas.measure)
    let url = thumbs.get(svg)
    if (!url) { url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; thumbs.set(svg, url) }
    return url
  }

  function paint(): void {
    const ro = store.readOnly
    const editable = scope === 'mine' || !ro
    const count = (s: Scope): string => String(Object.keys(lib(s) ?? {}).length)
    for (const [b, s] of [[tDoc, 'doc'], [tMine, 'mine']] as const) {
      b.replaceChildren(document.createTextNode(shelfName(s)), el('span', 'd-lib-count', count(s)))
      b.setAttribute('aria-selected', String(scope === s))
      b.tabIndex = scope === s ? 0 : -1
      b.classList.toggle('on', scope === s)
    }
    where.textContent = scope === 'doc'
      ? t('Saved in this drawing: whoever has the file has these.')
      : t('Kept in this browser for every drawing you open here. Never saved into a file.')
    bAdd.disabled = !store.selection.size || (scope === 'doc' && ro)
    foot.hidden = ro && scope === 'doc'
    const all = entriesOf(lib(scope))
    const shown = all.filter(([, e]) => entryMatches(e, query))
    const used = new Set<string>()
    // what had the keyboard in the grid gets it back in the new grid
    const had = document.activeElement instanceof HTMLElement && grid.contains(document.activeElement) ? document.activeElement : null
    const hadKey = had?.closest<HTMLElement>('.d-lib-tile')?.dataset.key
    const hadCls = had ? ['d-lib-pic', 'd-lib-name'].find((c) => had.classList.contains(c)) : undefined
    grid.replaceChildren()
    for (const [key, e] of shown) {
      const url = thumbUrl(e, scope)
      used.add(url)
      grid.append(tile(key, e, url, editable, ro))
    }
    // forget thumbnails nothing shows any more
    if (thumbs.size > 400) thumbs = new Map([...thumbs].filter(([, u]) => used.has(u)))
    empty.textContent = shown.length ? '' : all.length ? t('Nothing matches.')
      : scope === 'doc'
        ? t('Nothing in this drawing’s library yet. Select shapes, then choose Add selection.')
        : t('Nothing in your library yet. Select shapes, then choose Add selection.')
    empty.hidden = !empty.textContent
    undoBar.hidden = !undo
    if (had && !grid.contains(document.activeElement)) {
      const tileNow = hadKey ? grid.querySelector<HTMLElement>(`[data-key="${CSS.escape(hadKey)}"]`) : null
      const n = (tileNow && hadCls ? tileNow.querySelector<HTMLElement>(`.${hadCls}:not([disabled])`) : null) ?? grid.querySelector<HTMLElement>('.d-lib-pic:not([disabled])') ?? find
      n.focus({ preventScroll: true })
    }
    if (fresh) {
      const n = grid.querySelector<HTMLElement>(`[data-key="${CSS.escape(fresh)}"]`)
      n?.scrollIntoView({ block: 'nearest' })
      fresh = null
    }
  }

  function tile(key: string, e: LibEntry, url: string, editable: boolean, ro: boolean): HTMLElement {
    const s = scope
    const name = nameOf(e)
    const box = el('div', 'd-lib-tile')
    box.setAttribute('role', 'listitem')
    box.dataset.key = key
    if (key === fresh) box.classList.add('new')
    const pic = el('button', 'd-lib-pic')
    pic.type = 'button'
    const labels: Array<(name: string) => void> = []
    labels.push((n) => {
      pic.setAttribute('aria-label', t('Insert "{name}"', { name: n }))
      pic.title = ro ? n : `${n}\n${t('Click to insert, or drag onto the canvas')}`
    })
    relabel.set(box, (n) => { for (const f of labels) f(n) })
    pic.disabled = ro
    const img = el('img')
    img.alt = ''
    img.decoding = 'async'
    img.draggable = false
    img.src = url
    pic.append(img)
    if (!ro) {
      pic.draggable = true
      pic.addEventListener('click', () => { insert(s, key); afterInsert() })
      pic.addEventListener('dragstart', (ev) => {
        dragging = { scope: s, key }
        ev.dataTransfer?.setData(MIME, key)
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'copy'; ev.dataTransfer.setDragImage(img, img.width / 2, img.height / 2) }
      })
      pic.addEventListener('dragend', () => { dragging = null })
    }
    const input = el('input', 'd-lib-name')
    input.type = 'text'
    input.value = e.name
    input.placeholder = t('Untitled item')
    input.dir = 'auto'
    input.maxLength = 200
    input.setAttribute('aria-label', t('Item name'))
    input.readOnly = !editable
    // Enter and Escape leave the field for the tile's picture (the canvas on
    // a reading copy), never for nowhere: a blur alone drops the keyboard
    const leave = (): void => { if (pic.disabled) canvas.root.focus({ preventScroll: true }); else pic.focus() }
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation()
      if (ev.key === 'Enter') { ev.preventDefault(); rename(s, key, input.value); leave() }
      if (ev.key === 'Escape') { ev.preventDefault(); input.value = lib(s)?.[key]?.name ?? e.name; leave() }
    })
    input.addEventListener('change', () => { rename(s, key, input.value) })
    box.append(pic, input)
    if (editable) {
      const acts = el('div', 'd-lib-acts')
      const other: Scope = s === 'doc' ? 'mine' : 'doc'
      if (other === 'mine' || !ro) {
        const mv = el('button', 'd-btn')
        mv.type = 'button'
        mv.innerHTML = other === 'mine' ? ICON_TO_MINE : ICON_TO_DOC
        const said = other === 'mine' ? t('Move to My library') : t('Move to this drawing')
        mv.title = said
        labels.push((n) => mv.setAttribute('aria-label', `${said}: ${n}`))
        mv.addEventListener('click', () => { move(s, key); focusGrid() })
        acts.append(mv)
      }
      const del = el('button', 'd-btn')
      del.type = 'button'
      del.innerHTML = ICON_TRASH
      del.title = t('Delete')
      labels.push((n) => del.setAttribute('aria-label', t('Delete "{name}"', { name: n })))
      del.addEventListener('click', () => { remove(s, key, true); focusGrid() })
      acts.append(del)
      box.append(acts)
    }
    for (const f of labels) f(name)
    return box
  }

  /** After a tile went away, keep the keyboard in the panel. */
  function focusGrid(): void {
    const n = grid.querySelector<HTMLElement>('.d-lib-pic:not([disabled])') ?? find
    n.focus()
  }

  function afterInsert(): void {
    // the sheet covers the drawing on a phone: get out of the way of it
    if (phone.matches) close()
    else canvas.root.focus({ preventScroll: true })
  }

  function setScope(s: Scope): void {
    scope = s
    lsSet(SCOPE_KEY, s)
    paint()
  }

  // ── shelves
  function setUndo(u: typeof undo): void {
    undo = u
    undoBar.replaceChildren()
    if (!u) return
    undoBar.append(el('span', '', t('Deleted "{name}"', { name: nameOf(u.entry) })))
    const b = el('button', 'd-btn', t('Undo'))
    b.type = 'button'
    b.addEventListener('click', () => {
      const back = undo
      setUndo(null)
      if (back && put(back.scope, back.key, back.entry)) { fresh = back.key; if (scope !== back.scope) scope = back.scope }
      paint()
      focusGrid()
    })
    undoBar.append(b)
  }

  /** Put an entry on a shelf. False (and said why) when it cannot go. */
  function put(s: Scope, key: string, e: LibEntry): boolean {
    const now = lib(s)
    if (Object.keys(now ?? {}).length >= LIB_ENTRIES || libItems(now) + e.items.length > LIB_TOTAL) {
      toast(t('That library is full. Delete something from it first.'))
      return false
    }
    if (s === 'doc') {
      return store.changeMeta(() => { store.doc.library = { ...(store.doc.library ?? {}), [key]: e } })
    }
    const next = { ...mine, [key]: e }
    if (!writeMine(storage, next)) {
      toast(t('This browser would not keep it: its storage is full or turned off.'))
      return false
    }
    mine = next
    return true
  }

  function take(s: Scope, key: string): LibEntry | null {
    const e = lib(s)?.[key]
    if (!e) return null
    if (s === 'doc') {
      const ok = store.changeMeta(() => {
        const next = { ...(store.doc.library ?? {}) }
        delete next[key]
        if (Object.keys(next).length) store.doc.library = next
        else delete store.doc.library
      })
      return ok ? e : null
    }
    const next = { ...mine }
    delete next[key]
    if (!writeMine(storage, next)) { toast(t('This browser would not keep it: its storage is full or turned off.')); return null }
    mine = next
    return e
  }

  function remove(s: Scope, key: string, offerUndo = false): boolean {
    const e = take(s, key)
    if (!e) return false
    if (offerUndo) setUndo({ scope: s, key, entry: e })
    if (!panel.hidden) paint()
    return true
  }

  function move(s: Scope, key: string): string | null {
    const e = lib(s)?.[key]
    const to: Scope = s === 'doc' ? 'mine' : 'doc'
    if (!e || (to === 'doc' && store.readOnly) || (s === 'doc' && store.readOnly)) return null
    const k = newKey(lib(to), () => uid('lib'))
    if (!put(to, k, JSON.parse(JSON.stringify(e)) as LibEntry)) return null
    take(s, key)
    toast(to === 'mine' ? t('Moved "{name}" to My library', { name: nameOf(e) }) : t('Moved "{name}" to this drawing', { name: nameOf(e) }))
    if (!panel.hidden) paint()
    return k
  }

  function rename(s: Scope, key: string, name: string): boolean {
    const e = lib(s)?.[key]
    const v = cleanName(name)
    if (!e) { if (!panel.hidden) paint(); return false }
    if (v === e.name) {
      // nothing to keep; show the name as kept (spaces trimmed), in place
      const field = s === scope ? grid.querySelector<HTMLInputElement>(`[data-key="${CSS.escape(key)}"] .d-lib-name`) : null
      if (field && field.value !== v) field.value = v
      return false
    }
    const next: LibEntry = { ...e, name: v }
    let ok: boolean
    quiet = true
    try {
      if (s === 'doc') ok = store.changeMeta(() => { store.doc.library = { ...(store.doc.library ?? {}), [key]: next } })
      else {
        const all = { ...mine, [key]: next }
        ok = writeMine(storage, all)
        if (ok) mine = all
        else toast(t('This browser would not keep it: its storage is full or turned off.'))
      }
    } finally { quiet = false }
    if (panel.hidden) return ok
    // the shelf on show holds this tile: relabel it where it is, so the field
    // the reader is leaving (by Tab, Enter or a click) keeps its place
    const box = s === scope ? grid.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) : null
    const f = box && relabel.get(box)
    if (ok && f) {
      f(nameOf(next))
      const field = box.querySelector<HTMLInputElement>('.d-lib-name')
      if (field && field.value !== v) field.value = v
    } else paint()
    return ok
  }

  // ── inserting
  /** The part of the page the drawing shows, less what the panel covers. */
  function clearView(): Box {
    const v = canvas.viewBox()
    if (panel.hidden || phone.matches) return v
    const r = panel.getBoundingClientRect()
    const c = canvas.root.getBoundingClientRect()
    const covered = Math.max(0, c.right - r.left) / canvas.cam.z
    return covered < v.w * 0.7 ? { ...v, w: v.w - covered } : v
  }

  function insert(s: Scope, key: string, at?: Pt): string[] {
    const e = lib(s)?.[key]
    if (!e || store.readOnly) return []
    const router = store.doc.router
    const centre = at ?? freeSpot(store.page, entrySize(e, router), clearView())
    let made: string[] = []
    store.change(() => { made = insertEntry(store.page, e, centre, router, canvas.snap) })
    store.select(made)
    // a free spot may have been found just outside the view: bring it in
    const box = canvas.contentBounds(new Set(made))
    const v = clearView()
    if (box && !at && (box.x < v.x || box.y < v.y || box.x + box.w > v.x + v.w || box.y + box.h > v.y + v.h)) {
      canvas.setCamera({ x: box.x + box.w / 2 - v.w / 2, y: box.y + box.h / 2 - v.h / 2, z: canvas.cam.z })
    }
    return made
  }

  canvas.root.addEventListener('dragover', (ev) => {
    if (!dragging || !ev.dataTransfer?.types.includes(MIME)) return
    ev.preventDefault()
    ev.dataTransfer.dropEffect = 'copy'
  })
  canvas.root.addEventListener('drop', (ev) => {
    const d = dragging
    if (!d || !ev.dataTransfer?.types.includes(MIME)) return
    ev.preventDefault()
    dragging = null
    if (insert(d.scope, d.key, canvas.toPage(ev.clientX, ev.clientY)).length) afterInsert()
  })

  // ── adding
  function add(s: Scope, name?: string): string | null {
    if (s === 'doc' && store.readOnly) return null
    const e = entryFrom(store.page, store.selection, store.doc.router, name ?? '')
    if (e === 'empty') { toast(t('Select something to add to the library.')); return null }
    if (e === 'too-big') { toast(t('That is too much for one library item (at most {n} items).', { n: String(LIB_ITEMS) })); return null }
    if (name === undefined) e.name = cleanName(suggestName(e, (en) => t(en)))
    const key = newKey(lib(s), () => uid('lib'))
    if (!put(s, key, e)) return null
    fresh = key
    if (!panel.hidden) { scope = s; paint() }
    return key
  }

  function addSelection(): void {
    const e = entryFrom(store.page, store.selection, store.doc.router, '')
    if (e === 'empty') { toast(t('Select something to add to the library.')); return }
    if (e === 'too-big') { toast(t('That is too much for one library item (at most {n} items).', { n: String(LIB_ITEMS) })); return }
    const body = el('div', 'd-form')
    const nameIn = el('input')
    nameIn.type = 'text'
    nameIn.value = suggestName(e, (en) => t(en))
    nameIn.placeholder = t('Untitled item')
    nameIn.maxLength = 200
    nameIn.dir = 'auto'
    nameIn.setAttribute('aria-label', t('Item name'))
    const nameRow = el('label', 'd-lib-field', t('Name'))
    nameRow.append(nameIn)
    const set = el('fieldset', 'd-lib-shelves')
    set.append(el('legend', '', t('Keep it in')))
    let want: Scope = store.readOnly ? 'mine' : scope
    const radio = (s: Scope, hint: string): void => {
      const row = el('label', 'd-lib-shelf')
      const r = el('input')
      r.type = 'radio'
      r.name = 'd-lib-shelf'
      r.value = s
      r.checked = want === s
      r.disabled = s === 'doc' && store.readOnly
      r.addEventListener('change', () => { if (r.checked) want = s })
      const words = el('span')
      words.append(el('strong', '', shelfName(s)), el('small', '', hint))
      row.append(r, words)
      set.append(row)
    }
    radio('doc', t('Saved in the file: whoever has the file has it.'))
    radio('mine', t('In this browser, for every drawing.'))
    body.append(nameRow, set)
    const go = el('button', 'd-btn d-primary', t('Add'))
    go.type = 'button'
    const dlg = createDialog({ title: t('Add to library'), content: body, actions: [go], onClose: () => canvas.root.focus({ preventScroll: true }) })
    go.addEventListener('click', () => {
      const key = add(want, nameIn.value)
      if (!key) return
      lsSet(SCOPE_KEY, want)
      scope = want
      dlg.close()
      const entry = lib(want)?.[key]
      if (!phone.matches) { fresh = key; open(want, false) }
      toast(want === 'doc'
        ? t('Added "{name}" to this drawing’s library', { name: entry ? nameOf(entry) : '' })
        : t('Added "{name}" to My library', { name: entry ? nameOf(entry) : '' }))
    })
    nameIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go.click() })
    dlg.open()
    nameIn.focus()
    nameIn.select()
  }

  // ── opening and closing
  function open(s?: Scope, focus = true): void {
    mine = readMine(storage)
    if (s) scope = s
    else {
      // an empty shelf is no place to open on when the other one has something
      const other: Scope = scope === 'doc' ? 'mine' : 'doc'
      if (!Object.keys(lib(scope) ?? {}).length && Object.keys(lib(other) ?? {}).length) scope = other
    }
    panel.hidden = false
    button.classList.add('on')
    button.setAttribute('aria-pressed', 'true')
    paint()
    if (focus) {
      // a touch screen would answer with its keyboard, over the shelf
      if (matchMedia('(pointer: fine)').matches) find.focus()
      else (scope === 'doc' ? tDoc : tMine).focus()
    }
  }

  function close(): void {
    if (panel.hidden) return
    panel.hidden = true
    button.classList.remove('on')
    button.setAttribute('aria-pressed', 'false')
    setUndo(null)
    canvas.root.focus({ preventScroll: true })
  }

  const toggle = (): void => { if (panel.hidden) open(); else close() }

  panel.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (ev.target === find && find.value) { find.value = ''; query = ''; paint(); ev.stopPropagation(); return }
      ev.preventDefault()
      ev.stopPropagation()
      close()
    }
  })

  // repaint what the drawing's shelf shows when the drawing changes under it
  let shown = store.doc.library
  store.on('doc', () => {
    if (panel.hidden) return
    if (quiet) { shown = store.doc.library; return }
    if (store.doc.library !== shown || store.lastChange.full) { shown = store.doc.library; paint() }
  })
  store.on('view', () => { if (!panel.hidden) bAdd.disabled = !store.selection.size || (scope === 'doc' && store.readOnly) })
  // another tab changed My library
  addEventListener('storage', (ev) => {
    if (ev.key !== MY_KEY) return
    mine = readMine(storage)
    if (!panel.hidden) paint()
  })

  addEventListener('keydown', (ev) => {
    if (!ev.altKey || ev.metaKey || ev.ctrlKey || ev.code !== 'KeyL') return
    const a = document.activeElement as HTMLElement | null
    if (a && !panel.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) return
    if (document.querySelector('.bkd-overlay')) return
    ev.preventDefault()
    if (ev.shiftKey) addSelection()
    else toggle()
  })

  return {
    button,
    get isOpen() { return !panel.hidden },
    open: (s?: Scope) => open(s),
    close,
    toggle,
    addSelection,
    add,
    insert,
    entries: (s: Scope) => entriesOf(lib(s)),
    move,
    remove: (s: Scope, key: string) => remove(s, key),
    rename,
  }
}
