// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/draw — boot, and the chrome around the canvas.
//
// ORDER MATTERS at the top of this file, and each step says why. Nothing here
// awaits before `window.bento` is published: the shell's loader runs this
// bundle as a classic script first, and reads `window.bento` straight after to
// learn whether the document started ({ doc }), is waiting at a password
// ({ locked }) or refused to open ({ refused }).

import './styles.css'
import '../../kernel/src/ui/menu.css'
import '../../kernel/src/ui/dialog.css'
import { configureApp } from '../../kernel/src/app.ts'
import {
  capturePristine, readEmbeddedDoc, saveFile, serializeAuto, currentFileName, canWriteInPlace, parseEnvelope,
  decryptEnvelope, setEncryptionPassword, isEncryptionActive, writeUpdatedFileAs, type EncEnvelope,
} from '../../kernel/src/save.ts'
import { checkForUpdates, applyUpdate, offlineEnabled, APP_VERSION, type ReleaseInfo } from '../../kernel/src/update.ts'
import { joinFromDoc, startSharing, stopSharing, sharingOn, onlineTransport, mintInvite } from '../../kernel/src/sync/online.ts'
import { startTheme, setTheme, themeChoice, type ThemeChoice } from '../../kernel/src/theme.ts'
import { lsGet, lsJson, lsSet, lsSetJson } from '../../kernel/src/storage.ts'
import { i18nApi } from '../../kernel/src/i18n.ts'
import { createMenu } from '../../kernel/src/ui/menu.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import {
  FORMAT, addPage, describe, isEdge, isShape, itemCount, keepIdentity, parseDoc, removePage, shapeOf, uid,
  type DrawDoc, type Edge, type End, type Item, type RouteKind, type Shape, type Side, type Tip,
} from './model.ts'
import { KINDS, STICKY_COLORS, kindOf, lookOf, newShape } from './kinds.ts'
import { Store } from './store.ts'
import { Canvas, Z_MAX, Z_MIN, type Tool } from './canvas.ts'
import { starterDoc } from './starter.ts'
import { savedNow, wireAutosave } from './autosave.ts'
import { SyncSession, type SyncNotice } from './sync/session.ts'
import { duplicateAsNew, forClipboard, inviteCopy, isOwner, isReaderCopy, readerCopy, readingCopy, stampSync } from './share.ts'
import { safeColor } from './svg.ts'

/** The name other people see beside this person's selection. The READER's, not
 *  the drawing's: kept beside the browser under the key the whole suite uses
 *  for a person's name, and never written into the file. */
const NAME_KEY = 'bento-author'
const myName = (): string => (lsGet(NAME_KEY) ?? '').trim()

// Tell the kernel who this app is: must precede any kernel module use (the
// save-picker label, the update manifest this shell will accept).
configureApp({
  appId: 'bento-draw',
  appName: 'bento/draw',
  manifestUrl: 'https://bento.page/releases/draw/manifest.json',
})

// The pristine capture must happen BEFORE any DOM mutation: saves re-serialize
// the captured clone, so nothing the app builds afterwards reaches a saved file.
capturePristine()

// Theme after the capture, for exactly that reason: `data-theme` is the
// reader's preference and must not travel in the document.
startTheme()

type Bento = Record<string, unknown>
const publish = (b: Bento): void => { (window as unknown as { bento: Bento }).bento = b }
const app = document.getElementById('app')!

// ─────────────────────────────────────────────────────────── small builders

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const icon = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

const ICON = {
  select: icon('<path d="M5 3l14 8-6 2-2 6z"/>'),
  pan: icon('<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>'),
  shapes: icon('<rect x="3" y="3" width="10" height="10" rx="1.5"/><circle cx="16" cy="16" r="5"/>'),
  sticky: icon('<path d="M4 4h16v10l-6 6H4z"/><path d="M20 14h-6v6"/>'),
  text: icon('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'),
  frame: icon('<path d="M7 3v18M17 3v18M3 7h18M3 17h18"/>'),
  edge: icon('<circle cx="5" cy="18" r="2"/><circle cx="19" cy="6" r="2"/><path d="M7 18h5V6h5"/>'),
  undo: icon('<path d="M9 7H5V3"/><path d="M5 7a8 8 0 1 1-1.5 8"/>'),
  redo: icon('<path d="M15 7h4V3"/><path d="M19 7a8 8 0 1 0 1.5 8"/>'),
  outline: icon('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  live: icon('<circle cx="12" cy="12" r="2.5"/><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15"/>'),
  more: icon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  front: icon('<rect x="8" y="8" width="12" height="12" rx="1.5" fill="currentColor"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>'),
  back: icon('<rect x="4" y="4" width="12" height="12" rx="1.5"/><path d="M20 8v11a1 1 0 0 1-1 1H8" fill="none"/>'),
  copy: icon('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  trash: icon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  bold: icon('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>'),
  fit: icon('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  mark: '<svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="26" height="26" rx="7" fill="currentColor"/><path d="M10 21h5v-10h7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10" cy="21" r="2.4" fill="#fff"/><circle cx="22" cy="11" r="2.4" fill="#fff"/></svg>',
}

/** A bar button. The tip is its name: an icon-only control leans on it. */
function button(ico: string, tip: string, onClick: () => void, label = ''): HTMLButtonElement {
  const b = el('button', 'd-btn')
  b.type = 'button'
  b.innerHTML = ico
  if (label) b.append(el('span', 'd-label', label))
  b.title = tip
  b.setAttribute('aria-label', tip)
  b.addEventListener('click', onClick)
  return b
}

function card(title: string, lines: string[]): HTMLElement {
  // Built with textContent, never markup: a line may quote the file.
  const c = el('div', 'd-card')
  c.append(el('h1', '', title))
  for (const l of lines) c.append(el('p', 'd-hint', l))
  return c
}

// ─────────────────────────────────────────────────────────────── the gate

const embedded = readEmbeddedDoc() ?? ''
const envelope = parseEnvelope(embedded)

if (envelope) gate(envelope)
else open(embedded)

/** An encrypted drawing: ask for the password, hold it in memory, and keep
 *  every later save encrypted (kernel save.ts serializeAuto reads it). */
function gate(env: EncEnvelope): void {
  document.title = 'bento/draw'
  if (env.kdf) {
    // sealed to a person's bento/id, not to a password: this build cannot open it
    app.replaceChildren(card(t('This drawing is sealed'), [
      t('It was sealed to a bento/id, and this version of bento/draw opens only password-protected drawings.'),
      t('Nothing has been changed.'),
    ]))
    publish({ format: FORMAT, refused: true })
    return
  }
  publish({ format: FORMAT, locked: true })
  const c = card(t('This drawing is protected'), [t('Enter its password to open it. The password never leaves this device.')])
  const form = el('form', 'd-form')
  const input = el('input')
  input.type = 'password'
  input.autocomplete = 'current-password'
  input.setAttribute('aria-label', t('Password'))
  const err = el('p', 'd-err')
  err.setAttribute('role', 'alert')
  const go = el('button', 'd-btn d-primary', t('Open'))
  go.type = 'submit'
  form.append(input, err, go)
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    go.disabled = true
    err.textContent = ''
    void decryptEnvelope(env, input.value).then((text) => {
      go.disabled = false
      if (text === null) { err.textContent = t('That password did not open it.'); input.select(); return }
      setEncryptionPassword(input.value)
      open(text)
    })
  })
  c.append(form)
  app.replaceChildren(c)
  input.focus()
}

function open(text: string): void {
  const parsed = parseDoc(text)
  if (parsed.ok) { mount(parsed.doc, parsed.frozen, parsed.repaired); return }
  if (parsed.err === 'empty') { mount(starterDoc(), undefined, []); return }
  // NEVER start a new drawing over a file that could not be read: the first
  // save would make the loss permanent. Say what happened and stop.
  app.replaceChildren(card(t('This file could not be opened'), [
    parsed.detail,
    t('Nothing has been changed. Close this tab rather than saving over it.'),
  ]))
  document.title = 'bento/draw'
  publish({ format: FORMAT, refused: true })
}

// ─────────────────────────────────────────────────────────────── the app

function mount(doc: DrawDoc, frozen: 'version' | 'router' | undefined, repaired: string[]): void {
  const store = new Store(doc)
  // Three unrelated reasons to open locked: a build that does not understand
  // the file, a sealed reading copy, and a live copy that may only follow.
  const reader = isReaderCopy(doc)
  const sealed = doc.readonly === true && !doc.collab
  store.readOnly = !!frozen || doc.readonly === true || reader

  // ── the live session
  //
  // Same-machine tabs of one file sync at once (BroadcastChannel, which never
  // leaves the machine). THE RELAY IS NOT DIALLED HERE: only when the file
  // arrived shared or the person starts a live session (tryJoin, below). A
  // frozen file or a reading copy has no session at all: there is nothing it
  // may send and no room it belongs to. A view-only copy has one, because it
  // follows the drawing, and it stays locked: the session writes what arrives
  // straight into the document, past `readOnly`.
  const session = frozen || sealed ? null : new SyncSession(store)

  // A DRAWING GOES LIVE ONLY WHEN ITS HOLDER SAYS SO. The kernel mints sharing
  // credentials at creation with `on: true`, and a saved file that carries
  // them joins the relay the next time it is opened. So a drawing that has
  // never been live is written with `on: false` (disarm, run before every
  // write), and "Start live session" is what arms it. After that every copy
  // joins on open, because then the file really did arrive shared.
  let armed = !!doc.collab && doc.collab.on !== false
  const disarm = (): void => { if (!armed && store.doc.collab) store.doc.collab.on = false }
  /** Before EVERY write of this drawing: dormant unless it has been live, and
   *  carrying this replica's sync state so the file rejoins as a true fork. */
  const beforeWrite = (): void => { disarm(); stampSync(store, session) }

  type LiveState = 'off' | 'connecting' | 'open' | 'closed'
  const liveState = (): LiveState => (session ? onlineTransport()?.status ?? 'off' : 'off')
  let watched: unknown = null
  const watchTransport = (): void => {
    const tr = onlineTransport()
    if (!tr || tr === watched) return
    watched = tr
    const prev = tr.onStatus
    tr.onStatus = (st) => { prev?.(st); paintLive() }
  }
  const tryJoin = (): void => {
    if (!session || offlineEnabled()) return
    if (armed && sharingOn(store) && session.shareEligible() && !onlineTransport()) joinFromDoc(session, store)
    watchTransport()
  }
  const canInvite = (): boolean => !!session && armed && isOwner(store.doc) && sharingOn(store)

  const bar = el('header', 'd-bar')
  const main = el('div', 'd-main')
  const outline = el('nav', 'd-outline')
  outline.hidden = true
  outline.setAttribute('aria-label', t('Outline'))
  const stage = el('div', 'd-stage')
  main.append(outline, stage)
  app.replaceChildren(bar, main)

  // ── viewer state: the reader's, kept beside the browser, never in the file
  const VIEW_KEY = `bento-draw-view-${doc.docId}`
  const saved = lsJson<{ page?: string; cams?: Record<string, { x: number; y: number; z: number }>; snap?: boolean }>(VIEW_KEY, {})
  const cams: Record<string, { x: number; y: number; z: number }> = saved.cams && typeof saved.cams === 'object' ? saved.cams : {}
  if (typeof saved.page === 'string') store.openPage(saved.page)
  let viewTimer: ReturnType<typeof setTimeout> | undefined
  const saveView = (): void => {
    clearTimeout(viewTimer)
    viewTimer = setTimeout(() => lsSetJson(VIEW_KEY, { page: store.pageId, cams, snap: canvas.snap }), 400)
  }

  let toolButtons: Array<[HTMLButtonElement, (tool: Tool) => boolean]> = []
  const canvas = new Canvas(store, stage, {
    onTool: (tool) => { for (const [b, on] of toolButtons) b.classList.toggle('on', on(tool)) },
    onCamera: (cam) => {
      cams[store.pageId] = { x: cam.x, y: cam.y, z: cam.z }
      pct.textContent = `${Math.round(cam.z * 100)}%`
      saveView()
    },
  })
  if (saved.snap === false) canvas.snap = false

  // ── the bar
  const mark = el('span', 'd-mark')
  mark.innerHTML = ICON.mark
  const title = el('input', 'd-title')
  title.value = doc.title
  title.setAttribute('aria-label', t('Title'))
  title.readOnly = store.readOnly
  title.addEventListener('change', () => {
    const v = title.value.trim() || t('Untitled drawing')
    store.changeDoc(() => { store.doc.title = v })
  })
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') title.blur() })

  const tool = (ico: string, tip: string, tl: Tool, on: (x: Tool) => boolean): HTMLButtonElement => {
    const b = button(ico, tip, () => { canvas.setTool(tl); canvas.root.focus() })
    toolButtons.push([b, on])
    return b
  }
  const placing = (kind: string) => (x: Tool): boolean => x.t === 'place' && x.kind === kind
  const bSelect = tool(ICON.select, t('Select (V)'), { t: 'select' }, (x) => x.t === 'select')
  const bPan = tool(ICON.pan, t('Pan (H, or hold Space)'), { t: 'pan' }, (x) => x.t === 'pan')
  const bSticky = tool(ICON.sticky, t('Sticky note (N)'), { t: 'place', kind: 'sticky' }, placing('sticky'))
  const bText = tool(ICON.text, t('Text (T)'), { t: 'place', kind: 'text' }, placing('text'))
  const bFrame = tool(ICON.frame, t('Frame (F)'), { t: 'place', kind: 'frame' }, placing('frame'))
  const bEdge = tool(ICON.edge, t('Connector (C)'), { t: 'edge' }, (x) => x.t === 'edge')
  bSelect.classList.add('on')

  const shapesMenu = createMenu(t('Shapes'), t('Shapes'), {
    fill: (menu) => {
      const group = (set: 'basic' | 'flow', heading: string): void => {
        const h = el('div', 'd-caption', heading)
        menu.append(h)
        for (const [kind, k] of Object.entries(KINDS)) {
          if (k.set !== set) continue
          const s = 20 / Math.max(k.w, k.h)
          const d = k.path(k.w, k.h)
          const ico = `<svg viewBox="-2 -2 ${k.w + 4} ${k.h + 4}" width="${Math.round(k.w * s) + 2}" height="${Math.round(k.h * s) + 2}" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="${2 / s}" stroke-linejoin="round"/></svg>`
          shapesMenu.item(t(k.name), () => { canvas.setTool({ t: 'place', kind }); canvas.root.focus() }, { icon: ico })
        }
      }
      group('basic', t('Basic'))
      shapesMenu.separator()
      group('flow', t('Flowchart'))
    },
  })
  shapesMenu.trigger.insertAdjacentHTML('afterbegin', ICON.shapes)
  toolButtons.push([shapesMenu.trigger, (x) => x.t === 'place' && !['sticky', 'text', 'frame'].includes(x.kind)])

  const bUndo = button(ICON.undo, t('Undo (⌘Z)'), () => { store.undo(); canvas.root.focus() })
  const bRedo = button(ICON.redo, t('Redo (⇧⌘Z)'), () => { store.redo(); canvas.root.focus() })
  const bOutline = button(ICON.outline, t('Outline: the page as a list'), () => {
    outline.hidden = !outline.hidden
    bOutline.classList.toggle('on', !outline.hidden)
    bOutline.setAttribute('aria-pressed', String(!outline.hidden))
    paintOutline()
  }, t('Outline'))
  bOutline.setAttribute('aria-pressed', 'false')
  const liveLabel = el('span', 'd-label')
  const bLive = button(ICON.live, t('Live session'), () => liveDialog())
  bLive.classList.add('d-live')
  bLive.append(liveLabel)
  // nothing to offer where there is no session: a reading copy, a newer file
  bLive.hidden = !session
  const status = el('span', 'd-status')
  status.setAttribute('role', 'status')
  const bSave = el('button', 'd-btn d-primary', t('Save'))
  bSave.type = 'button'
  bSave.addEventListener('click', () => void save())

  const more = createMenu('', t('More'), {
    alignEnd: true,
    fill: () => {
      more.item(t('Save a copy…'), () => void save(true))
      more.item(t('Save a reading copy…'), () => void saveCopy('reading'), { hint: t('The drawing as it is now, locked, with no way back in') })
      more.item(t('Duplicate as a new drawing…'), () => void saveCopy('duplicate'), { hint: t('The same drawing under a new identity') })
      more.separator()
      more.item(t('Export page as SVG'), () => exportSvg(false))
      more.item(t('Export selection as SVG'), () => exportSvg(true), { off: !store.selection.size })
      more.item(t('Copy the page as text'), () => void copy(describe(store.doc), t('Copied as text')))
      more.separator()
      // forClipboard: the drawing, never the keys to its room
      more.item(t('Copy document JSON'), () => void copy(JSON.stringify(forClipboard(store.doc), null, 1), t('Copied document JSON')))
      more.item(t('Replace from JSON…'), replaceDialog, { off: store.readOnly })
      more.separator()
      more.item(canvas.snap ? t('Snap to grid: on') : t('Snap to grid: off'), () => { canvas.snap = !canvas.snap; saveView() })
      more.item(isEncryptionActive() ? t('Change or remove password…') : t('Protect with a password…'), passwordDialog, { off: store.readOnly })
      const names: Record<ThemeChoice, string> = { auto: t('Theme: auto'), light: t('Theme: light'), dark: t('Theme: dark') }
      more.item(names[themeChoice()], () => {
        const order: ThemeChoice[] = ['auto', 'light', 'dark']
        setTheme(order[(order.indexOf(themeChoice()) + 1) % order.length])
      })
      more.separator()
      more.item(t('About bento/draw'), aboutDialog)
    },
  })
  more.trigger.innerHTML = ICON.more

  if (store.readOnly) {
    bar.append(mark, title, el('span', 'd-sep'), bSelect, bPan, bOutline, bLive, el('span', 'd-grow'), status, more.root)
  } else {
    bar.append(
      mark, title, el('span', 'd-sep'),
      bSelect, bPan, shapesMenu.root, bSticky, bText, bFrame, bEdge, el('span', 'd-sep'),
      bUndo, bRedo, el('span', 'd-sep'), bOutline, bLive,
      el('span', 'd-grow'), status, bSave, more.root,
    )
  }

  // ── what floats over the stage
  const props = el('div', 'd-props')
  props.hidden = true
  props.setAttribute('role', 'toolbar')
  props.setAttribute('aria-label', t('Selection'))
  const foot = el('div', 'd-foot')
  const pages = el('div', 'd-pages')
  pages.setAttribute('role', 'tablist')
  pages.setAttribute('aria-label', t('Pages'))
  const zoom = el('div', 'd-zoom')
  const pct = el('button', 'd-btn d-pct', '100%')
  pct.type = 'button'
  pct.title = t('Zoom to 100%')
  pct.addEventListener('click', () => canvas.zoomAt(1))
  zoom.append(
    button('−', t('Zoom out'), () => canvas.zoomAt(Math.max(Z_MIN, canvas.cam.z / 1.25))),
    pct,
    button('+', t('Zoom in'), () => canvas.zoomAt(Math.min(Z_MAX, canvas.cam.z * 1.25))),
    button(ICON.fit, t('Fit the page (1)'), () => canvas.fit()),
  )
  foot.append(pages, el('span', 'd-grow'), zoom)
  stage.append(props, foot)

  let toastTimer: ReturnType<typeof setTimeout> | undefined
  const toastEl = el('div', 'd-toast')
  toastEl.setAttribute('role', 'status')
  toastEl.hidden = true
  stage.append(toastEl)
  function toast(msg: string): void {
    toastEl.textContent = msg
    toastEl.hidden = false
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { toastEl.hidden = true }, 2600)
  }

  function note(msg: string, actions: Array<[string, () => void]>): void {
    const n = el('div', 'd-note')
    n.setAttribute('role', 'alert')
    n.append(el('span', '', msg))
    for (const [label, fn] of actions) {
      const b = el('button', 'd-btn', label)
      b.type = 'button'
      b.addEventListener('click', () => { n.remove(); fn() })
      n.append(b)
    }
    stage.append(n)
  }

  // ── the camera for this page: where the reader left it, else everything
  const placeCamera = (): void => {
    const c = cams[store.pageId]
    if (c && [c.x, c.y, c.z].every((v) => typeof v === 'number' && Number.isFinite(v))) canvas.setCamera(c)
    else canvas.fit()
  }
  requestAnimationFrame(placeCamera)

  // ── painting the chrome
  const paintStatus = (): void => {
    const name = currentFileName()
    document.title = `${store.dirty ? '• ' : ''}${store.doc.title} · bento/draw`
    if (frozen) status.textContent = t('Made by a newer bento/draw: open read-only')
    else if (reader) status.textContent = t('View-only: follows the drawing live')
    else if (store.readOnly) status.textContent = t('Read-only')
    else status.textContent = store.dirty ? t('Edited') : name ? t('Saved') : ''
    bSave.title = name
      ? t('Save to {file} (⌘S)', { file: name }) + (canWriteInPlace() ? '' : t(' (downloads a copy)'))
      : t('Save (⌘S)')
    bUndo.disabled = !store.canUndo
    bRedo.disabled = !store.canRedo
    if (document.activeElement !== title) title.value = store.doc.title
  }

  let lastPage = store.pageId
  const paintPages = (): void => {
    pages.replaceChildren()
    for (const p of store.doc.pages) {
      const b = el('button', 'd-tab' + (p.id === store.pageId ? ' on' : ''), p.name)
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.setAttribute('aria-selected', String(p.id === store.pageId))
      b.title = store.readOnly ? p.name : t('{name}: double-click to rename', { name: p.name })
      b.addEventListener('click', () => store.openPage(p.id))
      if (!store.readOnly) b.addEventListener('dblclick', () => {
        const input = el('input', 'd-tab-edit')
        input.value = p.name
        input.setAttribute('aria-label', t('Page name'))
        b.replaceWith(input)
        input.focus()
        input.select()
        let done = false
        const end = (keep: boolean): void => {
          if (done) return
          done = true
          const v = input.value.trim().slice(0, 80)
          if (keep && v && v !== p.name) store.changeDoc(() => { p.name = v })
          else paintPages()
        }
        input.addEventListener('blur', () => end(true))
        input.addEventListener('keydown', (e) => {
          e.stopPropagation()
          if (e.key === 'Enter') end(true)
          if (e.key === 'Escape') end(false)
        })
      })
      pages.append(b)
    }
    if (store.readOnly) return
    pages.append(button('+', t('Add a page'), () => {
      let id = ''
      store.changeDoc(() => { id = addPage(store.doc).id })
      store.openPage(id)
    }))
    if (store.doc.pages.length > 1) {
      pages.append(button('×', t('Delete this page'), () => {
        const p = store.page
        if (p.shapes.length && !confirm(t('Delete "{name}" and the {n} items on it?', { name: p.name, n: String(p.shapes.length) }))) return
        store.changeDoc(() => { removePage(store.doc, p.id) })
      }))
    }
  }

  // ── the selection's properties
  const FILLS: Array<[string, string]> = [
    ['none', 'No fill'], ['#FFFFFF', 'White'], ['#EEF2F8', 'Grey'], ['#FFE08A', 'Yellow'], ['#BFE8B2', 'Green'],
    ['#B5D8FF', 'Blue'], ['#FFC2D9', 'Pink'], ['#FFCF9E', 'Orange'], ['#D9C7FF', 'Purple'],
  ]
  const STROKES: Array<[string, string]> = [
    ['none', 'No outline'], ['#5B6B82', 'Slate'], ['#1E2A3A', 'Ink'], ['#2F6FED', 'Blue'], ['#1C7A45', 'Green'],
    ['#C0392B', 'Red'], ['#D98200', 'Orange'],
  ]
  const TIPS: Array<[Tip, string]> = [['none', 'No tip'], ['arrow', 'Arrow'], ['triangle', 'Triangle'], ['dot', 'Dot'], ['diamond', 'Diamond'], ['bar', 'Bar']]

  function swatches(caption: string, list: Array<[string, string]>, current: string, ring: boolean, pick: (v: string) => void): HTMLElement {
    const g = el('span', 'd-group')
    g.setAttribute('role', 'group')
    g.setAttribute('aria-label', caption)
    g.append(el('span', 'd-caption', caption))
    for (const [v, name] of list) {
      const b = el('button', 'd-swatch' + (v === 'none' ? ' none' : ring ? ' ring' : '') + (v.toLowerCase() === current.toLowerCase() ? ' on' : ''))
      b.type = 'button'
      // the NAME is the label: colour is never the only way to tell them apart
      b.title = t(name)
      b.setAttribute('aria-label', `${caption}: ${t(name)}`)
      b.setAttribute('aria-pressed', String(v.toLowerCase() === current.toLowerCase()))
      if (v !== 'none') { if (ring) b.style.borderColor = v; else b.style.background = v }
      b.addEventListener('click', () => pick(v))
      g.append(b)
    }
    return g
  }

  function select<T extends string>(caption: string, list: Array<[T, string]>, current: T, pick: (v: T) => void): HTMLElement {
    const s = el('select', 'd-select')
    s.title = caption
    s.setAttribute('aria-label', caption)
    for (const [v, name] of list) {
      const o = el('option', '', t(name))
      o.value = v
      o.selected = v === current
      s.append(o)
    }
    s.addEventListener('change', () => pick(s.value as T))
    return s
  }

  const paintProps = (): void => {
    const sel = store.selection
    const items = store.page.shapes.filter((s) => sel.has(s.id))
    props.replaceChildren()
    props.hidden = !items.length || store.readOnly
    if (props.hidden) return
    const shapes = items.filter(isShape)
    const edges = items.filter(isEdge)
    const first = items[0]
    const look = lookOf(first)
    const onlyShapes = (it: Item): boolean => isShape(it)
    const onlyEdges = (it: Item): boolean => isEdge(it)
    if (shapes.length) {
      const stickies = shapes.every((s) => s.kind === 'sticky')
      const fills: Array<[string, string]> = stickies ? STICKY_COLORS.map((c) => [c.fill, c.name]) : FILLS
      props.append(swatches(t('Fill'), fills, lookOf(shapes[0]).fill, false, (v) => canvas.setProps({ fill: v }, onlyShapes)))
    }
    props.append(swatches(t('Line'), STROKES.filter(([v]) => v !== 'none' || !edges.length), look.stroke, true, (v) => canvas.setProps({ stroke: v, ...(v !== 'none' && look.sw === 0 ? { sw: 1.5 } : {}) })))
    props.append(select(t('Line style'), [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], look.dash, (v) => canvas.setProps({ dash: v === 'solid' ? undefined : v })))
    if (edges.length) {
      const e = edges[0]
      props.append(el('span', 'd-sep'))
      props.append(select<RouteKind>(t('Route'), [['elbow', 'Elbow'], ['straight', 'Straight'], ['curve', 'Curve']], e.route ?? 'elbow',
        (v) => canvas.setProps({ route: v === 'elbow' ? undefined : v, pts: undefined }, onlyEdges)))
      props.append(select<Tip>(t('Start tip'), TIPS, e.start ?? 'none', (v) => canvas.setProps({ start: v === 'none' ? undefined : v }, onlyEdges)))
      props.append(select<Tip>(t('End tip'), TIPS, e.end ?? 'arrow', (v) => canvas.setProps({ end: v === 'arrow' ? undefined : v }, onlyEdges)))
    }
    props.append(el('span', 'd-sep'))
    const size = look.size
    props.append(
      button('A−', t('Smaller text'), () => canvas.setProps({ size: Math.max(8, Math.round(size * 0.87)) })),
      button('A+', t('Larger text'), () => canvas.setProps({ size: Math.min(160, Math.round(size * 1.15) + (size < 12 ? 1 : 0)) })),
    )
    const bBold = button(ICON.bold, t('Bold'), () => canvas.setProps({ bold: look.bold ? undefined : true }))
    bBold.classList.toggle('on', look.bold)
    bBold.setAttribute('aria-pressed', String(look.bold))
    props.append(bBold)
    if (shapes.length) {
      props.append(select(t('Text alignment'), [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], lookOf(shapes[0]).align,
        (v) => canvas.setProps({ align: v }, onlyShapes)))
    }
    props.append(
      el('span', 'd-sep'),
      button(ICON.front, t('Bring to front (])'), () => canvas.restackSelection('front')),
      button(ICON.back, t('Send to back ([)'), () => canvas.restackSelection('back')),
      button(ICON.copy, t('Duplicate (⌘D)'), () => canvas.duplicateSelection()),
      button(ICON.trash, t('Delete'), () => { canvas.deleteSelection(); canvas.root.focus() }),
    )
  }

  // ── the outline: every shape on the page, as a list a screen reader walks.
  // The canvas mounts only what is on screen, so THIS is the complete page.
  const OUTLINE_MAX = 1500
  function paintOutline(): void {
    if (outline.hidden) return
    outline.replaceChildren(el('h2', '', store.page.name))
    const page = store.page
    const order = canvas.readingOrder()
    if (!order.length) { outline.append(el('p', 'd-empty', t('Nothing on this page yet.'))); return }
    const name = (s: Shape | undefined): string => (s ? s.text?.trim().replace(/\s+/g, ' ') || t(kindOf(s.kind).name) : t('a free point'))
    const outs = new Map<string, string[]>()
    for (const it of page.shapes) {
      if (!isEdge(it) || !it.from.el) continue
      const list = outs.get(it.from.el) ?? []
      list.push(name(shapeOf(page, it.to.el)) + (it.text?.trim() ? ` (${it.text.trim()})` : ''))
      outs.set(it.from.el, list)
    }
    const list = el('div')
    list.setAttribute('role', 'list')
    for (const s of order.slice(0, OUTLINE_MAX)) {
      const b = el('button', 'd-row' + (store.selection.has(s.id) ? ' on' : ''))
      b.type = 'button'
      b.setAttribute('role', 'listitem')
      b.append(document.createTextNode(s.text?.trim().replace(/\s+/g, ' ') || t('(no text)')))
      const to = outs.get(s.id)
      b.append(el('small', '', t(kindOf(s.kind).name) + (to ? ` · ${t('connects to {list}', { list: to.join(', ') })}` : '')))
      b.addEventListener('click', () => { store.select([s.id]); canvas.reveal(s.id) })
      list.append(b)
    }
    outline.append(list)
    if (order.length > OUTLINE_MAX) outline.append(el('p', 'd-empty', t('and {n} more', { n: String(order.length - OUTLINE_MAX) })))
  }

  let outlineQueued = false
  const queueOutline = (): void => {
    if (outline.hidden || outlineQueued) return
    outlineQueued = true
    requestAnimationFrame(() => { outlineQueued = false; paintOutline() })
  }

  store.on('doc', () => { paintStatus(); paintProps(); queueOutline(); if (store.lastChange.full) paintPages() })
  // Somebody else's change: the same chrome, repainted. Nothing here may
  // close what this person has open, so the page tabs are rebuilt only when
  // the page list itself may have moved.
  store.on('remote', () => { paintStatus(); paintProps(); queueOutline(); if (store.lastChange.full) paintPages() })
  store.on('dirty', paintStatus)
  store.on('view', () => {
    if (store.pageId !== lastPage) { lastPage = store.pageId; paintPages(); placeCamera(); saveView() }
    paintProps()
    queueOutline()
  })
  paintStatus()
  paintPages()

  if (frozen === 'router') toast(t('This drawing uses newer connector rules than this version knows. It is open read-only.'))
  else if (repaired.length) toast(t('This drawing was repaired while opening ({n} fixes).', { n: String(repaired.length) }))

  // ── saving
  async function save(forcePicker = false): Promise<void> {
    beforeWrite()
    const rev = store.revision
    let result: Awaited<ReturnType<typeof saveFile>>
    try { result = await saveFile(store.doc, forcePicker) } catch (e) {
      toast(t('Could not save: {why}', { why: (e as Error).message }))
      return
    }
    if (result === 'cancelled') return
    // 'copied' wrote a DIFFERENT file, so the open drawing is still unsaved
    if (result !== 'copied' && store.revision === rev) { store.setDirty(false); savedNow(store) }
    paintStatus()
    if (result === 'downloaded') toast(t('This browser cannot write back to the file, so a copy was downloaded.'))
    else if (result === 'copied') toast(t('Copy saved'))
  }

  // ── the copies somebody else is handed (share.ts says what each may do)
  //
  // Written through the kernel's share-export path: serializeAuto, so a copy
  // taken out of a password-protected drawing is encrypted under the same
  // password, and writeUpdatedFileAs WITHOUT keepHandle, so the open file's
  // handle is never retargeted. If it were, the next ⌘S would write the full
  // drawing, owner key and all, over the copy that was just handed out.
  type CopyKind = 'invite' | 'viewonly' | 'reading' | 'duplicate'
  async function buildCopy(kind: CopyKind): Promise<DrawDoc | null> {
    disarm()
    if (kind === 'invite') {
      const key = store.doc.collab?.ownerPriv
      return canInvite() && key ? inviteCopy(store.doc, await mintInvite(key, 'writer')) : null
    }
    if (kind === 'viewonly') return liveState() === 'off' ? null : readerCopy(store.doc)
    if (kind === 'reading') return readingCopy(store.doc)
    return duplicateAsNew(store.doc)
  }
  async function saveCopy(kind: CopyKind): Promise<void> {
    const said: Record<CopyKind, [string, string, string]> = {
      invite: ['invite', t('Invite copy saved: send it to bring someone in'), t('Only the copy that started this live session can make invites.')],
      viewonly: ['view-only', t('View-only copy saved'), t('Start a live session first: a view-only copy follows one.')],
      reading: ['reading', t('Reading copy saved'), ''],
      duplicate: ['new', t('New drawing saved: open that file to use it'), ''],
    }
    const [suffix, done, refused] = said[kind]
    try {
      const out = await buildCopy(kind)
      if (!out) { toast(refused); return }
      if (await writeUpdatedFileAs(await serializeAuto(out), out, { suffix })) toast(done)
    } catch (e) {
      toast(t('Could not save: {why}', { why: (e as Error).message }))
    }
  }

  // ── the live session: the bar button, its dialog, the people in it
  interface PeerView { actor: string; name: string; color: string; at: string; sel: string[]; away?: boolean }
  const peers = (): PeerView[] => (session?.peers() ?? []).map((p) => ({
    actor: p.actor, name: p.name, color: p.color, at: p.slide, sel: Array.isArray(p.sel) ? p.sel : [], away: p.away,
  }))
  /** set while the dialog is open: repaints its changing part */
  let repaintLiveDialog: (() => void) | null = null
  function paintLive(): void {
    const state = liveState()
    const n = peers().length
    bLive.dataset.state = state
    const long = state === 'off' ? (n ? t('{n} here on this device', { n: String(n + 1) }) : t('Start live session'))
      : state === 'open' ? (n ? t('Live · {n} here', { n: String(n + 1) }) : t('Live'))
        : state === 'connecting' ? t('Connecting…') : t('Offline')
    liveLabel.textContent = state === 'off' ? (n ? String(n + 1) : t('Live'))
      : state === 'open' ? (n ? t('Live · {n}', { n: String(n + 1) }) : t('Live'))
        : state === 'connecting' ? t('Connecting…') : t('Offline')
    bLive.setAttribute('aria-label', long)
    bLive.title = state === 'off'
      ? t('Start live session: draw with other copies of this file in real time, end-to-end encrypted')
      : t('Live session')
    canvas.setPeers(peers())
    repaintLiveDialog?.()
  }

  function startLive(): void {
    if (!session) return
    if (offlineEnabled()) { toast(t('Offline mode is on in this browser.')); return }
    armed = true
    session.enableSharing()
    void startSharing(session, store).then(() => {
      watchTransport()
      paintLive()
      toast(t('Live: send someone an invite copy to bring them in'))
    })
  }
  function stopLive(): void {
    if (!session) return
    stopSharing(session, store)
    armed = false
    watched = null
    paintLive()
    toast(t('Stopped sharing'))
  }

  function liveDialog(): void {
    if (!session) return
    const body = el('div', 'd-form')
    const about = el('p', 'd-hint')
    const lab = el('label', '', t('Your name, as others see it'))
    const name = el('input')
    name.type = 'text'
    name.maxLength = 60
    name.value = myName()
    name.placeholder = t('Guest')
    name.autocomplete = 'name'
    name.addEventListener('change', () => {
      lsSet(NAME_KEY, name.value.trim().slice(0, 60))
      // a presence event: the session tells the others under the new name
      store.emit('view')
      paintDialog()
    })
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur() })
    lab.append(name)
    const head = el('p', 'd-caption', t('Here now'))
    const list = el('ul', 'd-people')
    const copies = el('div', 'd-copies')
    const invite = el('button', 'd-btn', t('Save an invite copy…'))
    invite.type = 'button'
    invite.title = t('Joins this drawing live and can draw')
    const viewonly = el('button', 'd-btn', t('Save a view-only copy…'))
    viewonly.type = 'button'
    viewonly.title = t('Follows this drawing live and cannot change it')
    copies.append(invite, viewonly)
    const kept = el('p', 'd-hint', t('The relay keeps a live drawing for 30 days after anyone last used it. Your saved file is the record.'))
    body.append(about, lab, head, list, copies, kept)
    const toggle = el('button', 'd-btn')
    toggle.type = 'button'
    const done = el('button', 'd-btn d-primary', t('Done'))
    done.type = 'button'

    function paintDialog(): void {
      const state = liveState()
      about.textContent = reader ? t('This is a view-only copy. It follows the drawing live and cannot change it.')
        : state === 'off' ? t('This drawing is not live. Start a live session and every copy of this file that is open joins it, end-to-end encrypted: the relay passes sealed changes it cannot read.')
          : state === 'open' ? t('This drawing is live. Every copy of this file that is open joins it, end-to-end encrypted: the relay passes sealed changes it cannot read.')
            : state === 'connecting' ? t('Connecting to the relay…')
              : t('The relay is not reachable. What you draw is kept in this file and sent when it is.')
      // Built from text nodes: a name is whatever the other copy sent.
      const row = (who: string, color: string | null, where: string, away = false): HTMLElement => {
        const li = el('li', away ? 'away' : '')
        const dot = el('span', 'd-dot')
        if (color) dot.style.background = safeColor(color, '')
        li.append(dot, el('span', 'd-who', who))
        if (where) li.append(el('span', 'd-where', where))
        return li
      }
      const pageName = (id: string): string => (id === store.pageId ? '' : store.doc.pages.find((p) => p.id === id)?.name ?? '')
      list.replaceChildren(
        row(t('{name} (you)', { name: myName() || t('Guest') }), null, ''),
        ...peers().map((p) => row(p.name.trim().slice(0, 60) || t('Guest'), p.color, pageName(p.at), p.away)),
      )
      invite.disabled = !canInvite()
      viewonly.disabled = state === 'off' || !readerCopy(store.doc)
      toggle.textContent = state === 'off' ? t('Start live session') : t('Stop sharing')
      // a view-only copy has no session of its own to start or stop
      toggle.hidden = reader
      copies.hidden = reader
    }

    const dlg = createDialog({ title: t('Live session'), content: body, actions: [toggle, done], onClose: () => { repaintLiveDialog = null } })
    toggle.addEventListener('click', () => { if (liveState() === 'off') startLive(); else stopLive(); paintDialog() })
    invite.addEventListener('click', () => { dlg.close(); void saveCopy('invite') })
    viewonly.addEventListener('click', () => { dlg.close(); void saveCopy('viewonly') })
    done.addEventListener('click', () => dlg.close())
    repaintLiveDialog = paintDialog
    paintDialog()
    dlg.open()
  }

  if (session) {
    session.onPeers(paintLive)
    session.onNotice((n) => toast(noticeText(n)))
    tryJoin()
    // a drawing REPLACED under us may carry different credentials
    store.on('doc', tryJoin)
  }
  paintLive()

  function download(text: string, name: string, type: string): void {
    const a = el('a')
    const url = URL.createObjectURL(new Blob([text], { type }))
    a.href = url
    a.download = name
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  function exportSvg(selectionOnly: boolean): void {
    const base = (store.doc.title || 'drawing').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'drawing'
    download(canvas.exportSvg(selectionOnly), `${base}.svg`, 'image/svg+xml')
  }

  async function copy(text: string, said: string): Promise<void> {
    try { await navigator.clipboard.writeText(text); toast(said) } catch {
      // no clipboard permission here (some file:// contexts): show it instead
      const ta = el('textarea')
      ta.value = text
      ta.readOnly = true
      const body = el('div', 'd-form')
      body.append(el('p', 'd-hint', t('This browser would not copy it. Select and copy it here.')), ta)
      createDialog({ title: said, content: body }).open()
      ta.select()
    }
  }

  function loadDoc(json: string): true {
    const parsed = parseDoc(json)
    if (!parsed.ok) {
      // A fixed sentence: whoever catches this may show it, and `detail` can
      // quote the file. The detail rides on its own property, as data.
      const err = new Error(`bento/draw: the document could not be read (${parsed.err})`)
      if (parsed.err !== 'empty') Object.assign(err, { detail: parsed.detail })
      throw err
    }
    // A replaced drawing keeps the open FILE's identity and mode: replacing
    // the content must not turn this file into another one.
    store.replaceDoc(keepIdentity(parsed.doc, store.doc))
    requestAnimationFrame(() => canvas.fit())
    return true
  }

  // ── dialogs
  function replaceDialog(): void {
    const body = el('div', 'd-form')
    const ta = el('textarea')
    ta.spellcheck = false
    ta.setAttribute('aria-label', t('Document JSON'))
    const err = el('p', 'd-err')
    err.setAttribute('role', 'alert')
    body.append(el('p', 'd-hint', t('Paste a bento/draw document. It replaces everything in this drawing; the file keeps its identity.')), ta, err)
    const go = el('button', 'd-btn d-primary', t('Replace'))
    go.type = 'button'
    const dlg = createDialog({ title: t('Replace from JSON'), content: body, actions: [go] })
    go.addEventListener('click', () => {
      try { loadDoc(ta.value); dlg.close() } catch (e) {
        err.textContent = (e as { detail?: string }).detail ?? t('That is not a bento/draw document.')
      }
    })
    dlg.open()
  }

  function passwordDialog(): void {
    const body = el('div', 'd-form')
    const a = el('input'), b = el('input')
    a.type = b.type = 'password'
    a.autocomplete = b.autocomplete = 'new-password'
    a.setAttribute('aria-label', t('New password'))
    b.setAttribute('aria-label', t('Repeat the password'))
    a.placeholder = t('New password')
    b.placeholder = t('Repeat the password')
    const err = el('p', 'd-err')
    err.setAttribute('role', 'alert')
    body.append(
      el('p', 'd-hint', t('The drawing is encrypted inside the file with this password, from the next save. There is no way to recover a forgotten password.')),
      a, b, err,
    )
    const set = el('button', 'd-btn d-primary', t('Set password'))
    set.type = 'button'
    const actions = [set]
    const dlg = createDialog({ title: t('Password'), content: body, actions })
    if (isEncryptionActive()) {
      const remove = el('button', 'd-btn', t('Remove password'))
      remove.type = 'button'
      remove.addEventListener('click', () => {
        setEncryptionPassword(null)
        store.setDirty(true)
        dlg.close()
        toast(t('Password removed. Save to write the file unprotected.'))
      })
      set.before(remove)
    }
    set.addEventListener('click', () => {
      if (a.value.length < 4) { err.textContent = t('Use at least four characters.'); return }
      if (a.value !== b.value) { err.textContent = t('The two passwords differ.'); return }
      setEncryptionPassword(a.value)
      store.setDirty(true)
      dlg.close()
      toast(t('Password set. Save to write the protected file.'))
    })
    dlg.open()
  }

  function aboutDialog(): void {
    const body = el('div', 'd-form')
    body.append(
      el('p', 'd-hint', t('bento/draw v{app} · format v{fmt} · connector rules v{r}', { app: APP_VERSION, fmt: String(store.doc.version), r: String(store.doc.router) })),
      el('p', 'd-hint', t('{pages} page(s), {items} items. The drawing, the viewer and the editor are all in this one file.', {
        pages: String(store.doc.pages.length), items: String(itemCount(store.doc)),
      })),
    )
    if (!canWriteInPlace()) body.append(el('p', 'd-hint', t('This browser cannot write back to the file, so every save makes a new copy. Chrome and Edge on a computer can save in place.')))
    const upStatus = el('p', 'd-hint')
    upStatus.setAttribute('role', 'status')
    let found: ReleaseInfo | null = null
    const check = el('button', 'd-btn', t('Check for updates'))
    check.type = 'button'
    const apply = el('button', 'd-btn d-primary', t('Update this file'))
    apply.type = 'button'
    apply.hidden = true
    check.addEventListener('click', () => {
      upStatus.textContent = t('Checking…')
      void checkForUpdates().then((r) => {
        if (r.status === 'update') { found = r.release; upStatus.textContent = t('Version {v} is available.', { v: r.release.version }); apply.hidden = false }
        else if (r.status === 'current') upStatus.textContent = t('Up to date: v{v}.', { v: APP_VERSION })
        // the file works offline by design, and that is why a check usually fails
        else upStatus.textContent = t('Could not check right now.')
      })
    })
    apply.addEventListener('click', () => { if (found) { beforeWrite(); void applyUpdate(found, store.doc) } })
    body.append(upStatus)
    createDialog({ title: t('About bento/draw'), content: body, actions: [check, apply] }).open()
  }

  // ── keys and the clipboard, for the whole window
  const typing = (): boolean => {
    const a = document.activeElement
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a as HTMLElement).isContentEditable)
  }
  addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (!store.readOnly) void save(e.shiftKey); return }
    if (typing()) return
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); return }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo() }
  })
  document.addEventListener('copy', (e) => {
    if (typing()) return
    const text = canvas.copyText()
    if (!text) return
    e.clipboardData?.setData('text/plain', text)
    e.preventDefault()
  })
  document.addEventListener('cut', (e) => {
    if (typing() || store.readOnly) return
    const text = canvas.copyText()
    if (!text) return
    e.clipboardData?.setData('text/plain', text)
    e.preventDefault()
    canvas.deleteSelection()
  })
  document.addEventListener('paste', (e) => {
    if (typing() || store.readOnly) return
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (!text) return
    e.preventDefault()
    canvas.pasteText(text)
  })
  // Leaving with unsaved work should cost a prompt: a drawing that edits
  // itself has no server-side copy to fall back on.
  addEventListener('beforeunload', (e) => { if (store.dirty) { e.preventDefault(); e.returnValue = '' } })

  wireAutosave(store, (restore, discard) => {
    note(t('Unsaved changes from an earlier session were found in this browser.'), [
      [t('Restore'), () => { restore(); requestAnimationFrame(() => canvas.fit()) }],
      [t('Discard'), discard],
    ])
  })

  // ── the scripting surface (docs/PLATFORM.md §7)
  const end = (v: string | { el: string; side?: Side }): End => (typeof v === 'string' ? { el: v } : v)
  publish({
    format: FORMAT,
    get doc() { return store.doc },
    store, canvas,
    save: (picker = false) => save(picker),
    serialize: () => JSON.stringify(store.doc),
    /** the whole file as a save would write it now (encrypted, if a password is set) */
    file: () => { beforeWrite(); return serializeAuto(store.doc) },
    /** the drawing with no sharing keys in it: what a tool should be handed */
    read: () => forClipboard(store.doc),
    /** the live session, or null where this file has none (a reading copy, a
     *  file from a newer build) */
    session,
    /** who else has this drawing open: name, colour, page and selection */
    peers,
    /** 'off' | 'connecting' | 'open' | 'closed': the relay, not same-device tabs */
    live: liveState,
    loadDoc,
    /** the drawing as text: each shape and what it connects to */
    describe: () => describe(store.doc),
    /** the current page (or the selection) as a standalone SVG document */
    exportSvg: (selectionOnly = false) => canvas.exportSvg(selectionOnly),
    /** add a shape centred on a page point; returns its id */
    add: (kind: string, x: number, y: number, text?: string, extra: Record<string, unknown> = {}): string => {
      const s: Shape = { ...newShape(uid('s'), kind, x, y), ...extra }
      if (text) s.text = text
      store.change(() => { store.page.shapes.push(s) })
      return s.id
    },
    /** connect two shapes (ids, or { el, side }); returns the connector's id */
    connect: (from: string | { el: string; side?: Side }, to: string | { el: string; side?: Side }, extra: Record<string, unknown> = {}): string => {
      const e: Edge = { ...extra, id: uid('e'), kind: 'edge', from: end(from), to: end(to) }
      store.change(() => { store.page.shapes.push(e) })
      return e.id
    },
    select: (ids: string[]) => store.select(ids),
    fit: () => canvas.fit(),
    stats: () => canvas.stats(),
    updates: { version: APP_VERSION },
    i18n: i18nApi,
  })
}

/** What the relay refused, in words somebody can act on. The wording is
 *  bento/slides' and bento/talk's, so the suite says one thing when live sync
 *  goes wrong. */
function noticeText(n: SyncNotice): string {
  switch (n.code) {
    case 'too-large':
      return t('That change is too large to share live (about 1 MB max). It is saved in your copy, but collaborators will not see it.')
    case 'room-full':
      return t('This live session has run out of room. Your change is saved in your copy, but collaborators will not see it.')
    case 'storage-failed':
      return t('The live session could not store that change. It is saved in your copy, but collaborators will not see it.')
    case 'rate-limited':
      return t('Too many changes at once: live sync is catching up.')
    default:
      return t('The live session refused a change. It is saved in your copy.')
  }
}
