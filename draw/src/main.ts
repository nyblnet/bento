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
import '../../kernel/src/ui/panel.css'
import { configureApp } from '../../kernel/src/app.ts'
import {
  capturePristine, readEmbeddedDoc, saveFile, serializeAuto, currentFileName, canWriteInPlace, parseEnvelope,
  decryptEnvelope, setEncryptionPassword, isEncryptionActive, registerPreview, type EncEnvelope,
} from '../../kernel/src/save.ts'
import { checkForUpdates, applyUpdate, APP_VERSION, type ReleaseInfo } from '../../kernel/src/update.ts'
import { startTheme, setTheme, themeChoice, type ThemeChoice } from '../../kernel/src/theme.ts'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { createMenu } from '../../kernel/src/ui/menu.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { applyDirection, i18nApi, locale, localeChoices, setLocale, t } from './i18n.ts'
import { msg } from './msg.ts'
import {
  FORMAT, addPage, describe, isEdge, isShape, itemCount, keepIdentity, parseDoc, removePage, shapeOf, uid,
  type DrawDoc, type Edge, type End, type Item, type RouteKind, type Shape, type Side, type Tip,
} from './model.ts'
import { NEW_ROUTER, type Pt } from './model.ts'
import { KINDS, STICKY_COLORS, kindOf, lookOf, newShape } from './kinds.ts'
import { fromPhrase } from './keylink.ts'
import { Store } from './store.ts'
import { Canvas, type Tool } from './canvas.ts'
import { FILLS, STROKES, TIPS, createFormat } from './format.ts'
import { createInkBar } from './inkbar.ts'
import { isInkTool } from './inktools.ts'
import { starterDoc } from './starter.ts'
import { stackBars } from '../../kernel/src/ui/stackbars.ts'
import { forgetCopies, savedNow, wireAutosave } from './autosave.ts'
import { noticeRecovery } from '../../kernel/src/autosave.ts'
import { buildDrawPreview } from './preview.ts'
import { elKey } from './sync/crdt.ts'
import { wireLive } from './live.ts'
import { createCollab } from './collab.ts'
import { decorate, readStyle, type NewStyle } from './presets.ts'
import { presetControls } from './stylebar.ts'
import { ImportError, readDrawio, type Imported, type Lost } from './io/drawio.ts'
import { wireCommands } from './menus.ts'
import { appendKey, createMoreMenu, focusBack, type MoreItem } from './moremenu.ts'
import { withKey } from './commands.ts'
import { fileBase, imageExport, type PngOpts } from './exportimage.ts'
import { looksSvg } from './io/embed.ts'
import { looksLikeMermaid } from './io/mermaid.ts'
import { autoLayoutCommand, wireAutoLayout } from './autolayout.ts'
import type { Dir } from './layout.ts'
import { wireMindMap, type MindUi } from './mindmap-ui.ts'
import { insertImages, isPictureFile } from './imagein.ts'
import { adoptAssets, assetRefs, keysIn, pruneAssets } from './images.ts'
import { wireTemplates } from './gallery.ts'
import { wireExcalidraw } from './excalidraw-ui.ts'
import { PRESENT_ICON, Presenter } from './present.ts'
import { createFind } from './findbar.ts'
import { MAP_ICON, createMinimap, type Minimap } from './minimap.ts'
import { CommentsUI } from './commentsui.ts'
import { threadsOf } from './comments.ts'
import { writeDrawio } from './io/drawio-out.ts'
import { readVsdx, VsdxError, type VsdxImported, type VsdxLost } from './io/vsdx.ts'
import { mountLibrary } from './libpanel.ts'
import { mountWorkshop } from './workshopui.ts'
import { kindIcon } from './swap.ts'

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
// and the reader's language, the same way
applyDirection()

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
  more: icon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  front: icon('<rect x="8" y="8" width="12" height="12" rx="1.5" fill="currentColor"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>'),
  back: icon('<rect x="4" y="4" width="12" height="12" rx="1.5"/><path d="M20 8v11a1 1 0 0 1-1 1H8" fill="none"/>'),
  copy: icon('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  trash: icon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  bold: icon('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>'),
  fit: icon('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  save: icon('<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>'),
  tools: icon('<path d="M4 20l1.2-4.2L16.5 4.5l3 3L8.2 18.8z"/><path d="M14 7l3 3"/>'),
  style: icon('<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>'),
  // the suite's mark (slides' square and colours), holding a small diagram
  mark: '<svg class="d-logo-mark" viewBox="0 0 32 32" width="20" height="20" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#16273E"/><path d="M11 10.5h5.5v11H21" fill="none" stroke="#5E7699" stroke-width="2.4" stroke-linejoin="round"/><rect x="4.5" y="6" width="11" height="9" rx="2.5" fill="#FF9E8A"/><circle cx="22" cy="21.5" r="5.5" fill="#F0EBE0"/></svg>',
  turn: icon('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>'),
  waypoint: icon('<path d="M4 18h6V6h10"/><circle cx="10" cy="12" r="2.4" fill="currentColor"/>'),
  alignL: icon('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>'),
  alignC: icon('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>'),
  alignR: icon('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>'),
  pen: icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  highlighter: icon('<path d="M9 11l-5 5v3h5l5-5"/><path d="M9 11l7-7 4 4-7 7z"/><path d="M3 22h9"/>'),
  eraser: icon('<path d="M7 21l-4-4a2 2 0 0 1 0-3L13 4a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-9 9z"/><path d="M8 9l7 7M7 21h14"/>'),
  lasso: icon('<path d="M8 16.6C5 15.8 3 13.6 3 11c0-4 4-7 9-7s9 3 9 7-4 7-9 7c-.9 0-1.8-.1-2.6-.3"/><circle cx="7" cy="17.5" r="1.8"/><path d="M6.4 19.2C6 20.4 5 21.4 4 22"/>'),
  image: icon('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5L5 20"/>'),
  comment: icon('<path d="M4 5h16v11H10l-4 4v-4H4z"/><path d="M12 8v5M9.5 10.5h5"/>'),
  comments: icon('<path d="M4 5h16v11H10l-4 4v-4H4z"/><path d="M8 9h8M8 12h5"/>'),
}

/** What the chrome that is built ONCE says: run when it is built, and again
 *  when the reader picks another language. Whatever is repainted anyway (the
 *  selection's properties, the page tabs, the menus) does not need it. */
const spoken: Array<() => void> = []
const say = (fn: () => void): void => { spoken.push(fn); fn() }

/** A bar button. The tip is its name: an icon-only control leans on it. A
 *  button that stays on screen passes its words as functions (see `say`). */
function button(ico: string, tip: string | (() => string), onClick: () => void, label?: () => string): HTMLButtonElement {
  const b = el('button', 'd-btn')
  b.type = 'button'
  b.innerHTML = ico
  const name = (text: string): void => { b.title = text; b.setAttribute('aria-label', text) }
  if (typeof tip === 'string') name(tip)
  else say(() => name(tip()))
  if (label) { const span = el('span', 'd-label'); b.append(span); say(() => { span.textContent = label() }) }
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
  if (parsed.ok) { mount(parsed.doc, parsed.repaired); return }
  if (parsed.err === 'empty') { mount(starterDoc(), []); return }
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

function mount(doc: DrawDoc, repaired: string[]): void {
  const store = new Store(doc) // locked, if it is a reading copy or from a newer build
  const frozen = store.frozen

  const bar = el('header', 'd-bar')
  const main = el('div', 'd-main')
  const outline = el('nav', 'd-outline')
  outline.hidden = true
  say(() => outline.setAttribute('aria-label', t('Outline')))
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

  /** Phone width. The chrome itself changes in styles.css, at the same width. */
  const phone = matchMedia('(max-width: 700px)')
  /** The starting view a phone was given. It is not the reader's doing, so it
   *  is not kept: the next opening works it out again. */
  let given: { x: number; y: number; z: number } | null = null
  let giving = false

  let presenter: Presenter | undefined
  let toolButtons: Array<[HTMLButtonElement, (tool: Tool) => boolean]> = []
  let mind: MindUi | null = null
  let toolHook = (_tool: Tool): void => {}
  let comments: CommentsUI | null = null
  let paintInk = (): void => {}
  let minimap: Minimap | null = null // made with the stage's chrome, below
  // the style this viewer's new shapes get (stylebar.ts); kept by this browser for every drawing
  const STYLE_KEY = 'bento-draw-new-style'
  let mine: NewStyle = readStyle(lsJson(STYLE_KEY, {}))
  let repaintStyle = (): void => {}
  const canvas = new Canvas(store, stage, {
    onLabel: (id) => mind?.onLabel(id),
    onSay: (text) => toast(text),
    onTool: (tool) => { for (const [b, on] of toolButtons) b.classList.toggle('on', on(tool)); paintInk(); repaintStyle(); comments?.toolChanged(); toolHook(tool) },
    onCamera: (cam) => {
      comments?.onCamera()
      pct.textContent = `${Math.round(cam.z * 100)}%`
      mind?.sync()
      // a talk's camera is not where the reader was
      if (presenter?.active) return
      minimap?.camera()
      if (giving || (given && cam.x === given.x && cam.y === given.y && cam.z === given.z)) return
      given = null
      cams[store.pageId] = { x: cam.x, y: cam.y, z: cam.z }
      saveView()
    },
    onKey: (e) => commands.canvasKey(e),
  })
  if (saved.snap === false) canvas.snap = false
  canvas.decorate = (it) => decorate(it, mine)
  canvas.small = phone.matches
  phone.addEventListener('change', () => { canvas.small = phone.matches; paintProps() })
  // a still of the first page in every save; the kernel keeps it out of an
  // encrypted one
  registerPreview((d) => buildDrawPreview(d as unknown as DrawDoc, canvas.measure))
  // the pen's, highlighter's, eraser's and lasso's bar, over the canvas
  const inkBar = createInkBar({
    canvas, icons: { pen: ICON.pen, highlighter: ICON.highlighter, eraser: ICON.eraser, lasso: ICON.lasso },
    readOnly: () => store.readOnly, load: (k) => lsJson(k, {}), keep: (k, v) => lsSetJson(k, v),
  })
  paintInk = inkBar.paint
  say(() => inkBar.paint())
  stage.append(inkBar.root)

  // the Format panel, at the end edge as slides has its own
  const format = createFormat({
    store, canvas,
    icons: { front: ICON.front, back: ICON.back, copy: ICON.copy, trash: ICON.trash, bold: ICON.bold, turn: ICON.turn, waypoint: ICON.waypoint, alignL: ICON.alignL, alignC: ICON.alignC, alignR: ICON.alignR },
    storageKey: 'bento-draw-panels-format',
    snapChanged: () => saveView(),
    renamePage: (v) => { const p = store.page; store.changeDoc(() => { p.name = v }) },
    // the size and fill-style presets (stylebar.ts): for the selection, or
    // with a drawing tool in hand, for the shapes about to be drawn
    presets: (items) => (store.readOnly || (!items.length && canvas.tool.t !== 'place' && canvas.tool.t !== 'edge') ? null : presetControls(items, mine, {
      restyle: (fn, only) => { if (items.length) store.change(() => { for (const it of items) if (only(it)) fn(it) }) },
      remember: (c) => { mine = { ...mine, ...c }; lsSetJson(STYLE_KEY, mine); if (!items.length) paintProps() },
    })),
  })
  say(() => { format.panel.root.setAttribute('aria-label', t('Format')); format.panel.resizer.title = t('Drag to resize; double-click to reset') })
  main.append(format.panel.root)

  // ── the bar
  // the wordmark, as slides has it; it opens About
  const mark = el('button', 'd-logo')
  mark.type = 'button'
  mark.innerHTML = ICON.mark
  const word = el('b')
  const slash = el('span', 'd-slash', '/')
  word.append('bento', slash, 'draw')
  mark.append(word)
  say(() => { mark.title = t('About bento/draw'); mark.setAttribute('aria-label', t('About bento/draw')) })
  mark.addEventListener('click', () => aboutDialog())
  const title = el('input', 'd-title')
  title.value = doc.title
  title.dir = 'auto'
  say(() => title.setAttribute('aria-label', t('Title')))
  title.readOnly = store.readOnly
  title.addEventListener('change', () => {
    const v = title.value.trim() || t('Untitled drawing')
    store.changeDoc(() => { store.doc.title = v })
  })
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') title.blur() })

  const tool = (ico: string, tip: () => string, tl: Tool, on: (x: Tool) => boolean, key: string): HTMLButtonElement => {
    const b = button(ico, tip, () => { canvas.setTool(tl); canvas.root.focus() })
    // its key, as a small corner letter (slides' tool letters); the tip says it too
    const k = el('span', 'd-key', key)
    k.setAttribute('aria-hidden', 'true')
    b.append(k)
    toolButtons.push([b, on])
    return b
  }
  const placing = (kind: string) => (x: Tool): boolean => x.t === 'place' && x.kind === kind
  const bSelect = tool(ICON.select, () => t('Select (V)'), { t: 'select' }, (x) => x.t === 'select', 'V')
  const bPan = tool(ICON.pan, () => t('Pan (H, or hold Space)'), { t: 'pan' }, (x) => x.t === 'pan', 'H')
  const bSticky = tool(ICON.sticky, () => t('Sticky note (N)'), { t: 'place', kind: 'sticky' }, placing('sticky'), 'N')
  const bText = tool(ICON.text, () => t('Text (T)'), { t: 'place', kind: 'text' }, placing('text'), 'T')
  const bFrame = tool(ICON.frame, () => t('Frame (F)'), { t: 'place', kind: 'frame' }, placing('frame'), 'F')
  const bEdge = tool(ICON.edge, () => t('Connector (C)'), { t: 'edge' }, (x) => x.t === 'edge', 'C')
  // draws with the brush last used; the bar it opens has the other three
  const bDraw = button(ICON.pen, () => t('Draw (P)'), () => { canvas.setTool({ t: 'ink', brush: inkBar.brush() }); canvas.root.focus() })
  { const k = el('span', 'd-key', 'P'); k.setAttribute('aria-hidden', 'true'); bDraw.append(k) }
  toolButtons.push([bDraw, isInkTool])
  bSelect.classList.add('on')
  // review comments (commentsui.ts): the tool, and the panel of every thread
  const bComment = button(ICON.comment, () => t('Comment (Alt+Shift+C)'), () => {
    if (comments?.placing) { comments.setPlacing(false); canvas.root.focus() } else comments?.tool()
  })
  const bComments = button(ICON.comments, () => t('Comments'), () => comments?.togglePanel(), () => t('Comments'))
  bComments.setAttribute('aria-pressed', 'false')
  bComments.classList.add('d-comments-btn')

  const SETS: Array<[NonNullable<(typeof KINDS)[string]['set']>, string]> = [
    ['basic', msg('Basic')], ['flow', msg('Flowchart')], ['uml', msg('UML')], ['net', msg('Network and cloud')],
  ]
  const shapesMenu = createMenu(t('Shapes'), t('Shapes'), {
    menuClass: 'd-shapes',
    fill: (menu) => {
      const find = el('input', 'd-find')
      find.type = 'search'
      find.placeholder = t('Find a shape')
      find.setAttribute('aria-label', t('Find a shape'))
      const list = el('div')
      list.setAttribute('role', 'menu')
      list.setAttribute('aria-label', t('Shapes'))
      const none = el('p', 'd-empty', '')
      none.setAttribute('role', 'status')
      const plain = (v: string): string => v.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      const paint = (): void => {
        // by its name here or in English, or by its group's
        const want = plain(find.value).split(/\s+/).filter(Boolean)
        list.replaceChildren()
        for (const [set, title] of SETS) {
          const g = el('div', 'd-set')
          g.setAttribute('role', 'group')
          g.setAttribute('aria-label', t(title))
          for (const [kind, k] of Object.entries(KINDS)) {
            if (k.set !== set) continue
            const words = plain([t(k.name), k.name, t(title), title].join(' '))
            if (!want.every((w) => words.includes(w))) continue
            g.append(shapesMenu.item(t(k.name), () => { canvas.setTool({ t: 'place', kind }); canvas.root.focus() }, { icon: kindIcon(kind) }))
          }
          if (g.childElementCount) list.append(el('div', 'd-caption', t(title)), g)
        }
        none.textContent = list.childElementCount ? '' : t('No shape matches.')
        // the picture row stays out of a search that is not for it
        const forPic = want.every((w) => plain([t('Image'), 'image picture photo screenshot'].join(' ')).includes(w))
        if (forPic) menu.append(pic)
        else pic.remove()
      }
      find.addEventListener('input', paint)
      find.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); list.querySelector<HTMLElement>('.bkm-item')?.click() }
        // these move the caret here, and the menu must not take them
        if (e.key === 'Home' || e.key === 'End') e.stopPropagation()
      })
      // a picture comes from a file: its row sits under the shapes
      const pic = shapesMenu.item(t('Image…'), () => pickImages(), { icon: ICON.image })
      pic.classList.add('d-pic')
      menu.append(find, list, none)
      paint()
      // a touch screen would answer with its keyboard, over the shapes
      if (matchMedia('(pointer: fine)').matches) requestAnimationFrame(() => { if (shapesMenu.isOpen && !menu.contains(document.activeElement)) find.focus() })
    },
  })
  // It holds a field as well as rows, so the popup itself is not the menu: it
  // is a group the button shows and hides (its aria-expanded says which). Not
  // a dialog, which it would go on being while it is closed.
  shapesMenu.menu.setAttribute('role', 'group')
  shapesMenu.trigger.removeAttribute('aria-haspopup')
  say(() => shapesMenu.menu.setAttribute('aria-label', t('Shapes')))
  shapesMenu.trigger.insertAdjacentHTML('afterbegin', ICON.shapes)
  const menuTip = (b: HTMLElement, text: string): void => { b.title = text; b.setAttribute('aria-label', text) }
  say(() => {
    menuTip(shapesMenu.trigger, t('Shapes'))
    const word = shapesMenu.trigger.querySelector('.bkm-label')
    if (word) word.textContent = t('Shapes')
  })
  toolButtons.push([shapesMenu.trigger, (x) => x.t === 'place' && !['sticky', 'text', 'frame'].includes(x.kind)])

  // what a phone has no room for in its one row; hidden anywhere wider
  const toolsMenu = createMenu('', t('Tools'), {
    className: 'd-narrow',
    fill: () => {
      const now = canvas.tool
      const row = (ico: string, text: string, tl: Tool, on: (x: Tool) => boolean): void => {
        toolsMenu.item(text, () => { canvas.setTool(tl); canvas.root.focus() }, { icon: ico, selected: on(now) })
      }
      row(ICON.select, t('Select (V)'), { t: 'select' }, (x) => x.t === 'select')
      row(ICON.pan, t('Pan (H, or hold Space)'), { t: 'pan' }, (x) => x.t === 'pan')
      row(ICON.sticky, t('Sticky note (N)'), { t: 'place', kind: 'sticky' }, placing('sticky'))
      row(ICON.text, t('Text (T)'), { t: 'place', kind: 'text' }, placing('text'))
      row(ICON.frame, t('Frame (F)'), { t: 'place', kind: 'frame' }, placing('frame'))
      row(ICON.edge, t('Connector (C)'), { t: 'edge' }, (x) => x.t === 'edge')
      row(ICON.pen, t('Pen (P)'), { t: 'ink', brush: 'pen' }, (x) => x.t === 'ink' && x.brush === 'pen')
      row(ICON.highlighter, t('Highlighter (M)'), { t: 'ink', brush: 'highlighter' }, (x) => x.t === 'ink' && x.brush === 'highlighter')
      row(ICON.eraser, t('Eraser (X)'), { t: 'erase' }, (x) => x.t === 'erase')
      row(ICON.lasso, t('Lasso select (Shift+V)'), { t: 'lasso' }, (x) => x.t === 'lasso')
      toolsMenu.separator()
      appendKey(toolsMenu.item(t('Redo'), () => { store.redo(); canvas.root.focus() }, { icon: ICON.redo, off: !store.canRedo }), 'Mod+Shift+Z')
      toolsMenu.item(t('Outline: the page as a list'), () => { bOutline.click(); toolsMenu.trigger.focus() }, { icon: ICON.outline, selected: !outline.hidden })
    },
  })
  toolsMenu.trigger.innerHTML = ICON.tools
  say(() => menuTip(toolsMenu.trigger, t('Tools')))
  toolButtons.push([toolsMenu.trigger, (x) => x.t === 'pan' || x.t === 'edge' || isInkTool(x) || (x.t === 'place' && ['sticky', 'text', 'frame'].includes(x.kind))])

  const bUndo = button(ICON.undo, () => withKey(t('Undo'), 'Mod+Z'), () => { store.undo(); canvas.root.focus() })
  const bRedo = button(ICON.redo, () => withKey(t('Redo'), 'Mod+Shift+Z'), () => { store.redo(); canvas.root.focus() })
  const bOutline = button(ICON.outline, () => t('Outline: the page as a list'), () => {
    outline.hidden = !outline.hidden
    bOutline.classList.toggle('on', !outline.hidden)
    bOutline.setAttribute('aria-pressed', String(!outline.hidden))
    paintOutline()
  }, () => t('Outline'))
  bOutline.setAttribute('aria-pressed', 'false')
  const status = el('span', 'd-status')
  status.setAttribute('role', 'status')
  const bSave = el('button', 'd-btn d-primary')
  bSave.innerHTML = ICON.save
  const saveWord = el('span', 'd-save-word')
  bSave.append(saveWord)
  say(() => { saveWord.textContent = t('Save'); bSave.setAttribute('aria-label', t('Save')) })
  bSave.type = 'button'
  bSave.addEventListener('click', () => void save())

  presenter = new Presenter(store, canvas)
  const present = (at: number | 'here' | 'page' = 'page'): boolean => {
    const ok = presenter!.start(at)
    if (!ok) toast(t('Nothing to present yet: draw something first.'))
    return ok
  }
  const bPresent = button(PRESENT_ICON, () => t('Present (F5)'), () => present(), () => t('Present'))
  // on a phone it is in More: the bar there has no room for another button
  bPresent.classList.add('dp-present')

  // the More menu, in sections (moremenu.ts): a row says where it belongs
  const moreMenu = createMoreMenu(canvas.root)
  const more = moreMenu.menu
  const ro = (): boolean => store.readOnly
  for (const r of [
    { section: 'file', label: () => t('Save a copy…'), key: 'Mod+Shift+S', run: () => void save(true) },
    { section: 'file', label: () => (isEncryptionActive() ? t('Change or remove password…') : t('Protect with a password…')), run: passwordDialog, off: ro },
    { section: 'file', label: () => t('Replace from JSON…'), run: replaceDialog, off: ro },
    { section: 'import', label: () => t('Import from draw.io…'), run: pickDrawio, off: ro, hint: () => t('Adds its pages to this drawing') },
    { section: 'import', label: () => t('Import from Visio…'), run: pickVsdx, off: ro, hint: () => t('Adds its pages to this drawing') },
    { section: 'import', label: () => t('Import from Excalidraw…'), run: () => excalidraw.pick(), off: ro, hint: () => t('A drawing adds a page; a library goes on this page') },
    { section: 'import', label: () => t('Add from a picture…'), run: () => images.pick(), off: ro, hint: () => t('A PNG or SVG exported from bento/draw') },
    { section: 'insert', label: () => t('Templates…'), run: () => templates.open(), off: ro },
    { section: 'insert', label: () => t('Image…'), run: () => pickImages(), off: ro, hint: () => t('PNG, JPEG, WebP, GIF or SVG; paste or drop one too') },
    { section: 'insert', label: () => t('Library'), key: 'Alt+L', run: () => library.toggle() },
    { section: 'insert', label: () => t('Add the selection to the library…'), key: 'Alt+Shift+L', run: () => library.addSelection(), off: () => !store.selection.size },
    { section: 'insert', label: () => t('New mind map'), run: () => mind?.newMap(), off: ro, hint: () => t('Tab adds a child topic, Enter a sibling') },
    { section: 'insert', label: () => t('Add a child topic'), run: () => { const it = [...store.selection][0]; if (it) mind?.addChild(it) }, off: () => !mind?.canAddChild(), hint: () => t('Tab adds a child topic, Enter a sibling') },
    { section: 'insert', label: () => t('Import Mermaid…'), run: () => layout.mermaidDialog(), off: ro, hint: () => t('Adds a flowchart to this page') },
    { section: 'export', label: () => t('Export page as SVG'), run: () => exportSvg(false) },
    { section: 'export', label: () => t('Export selection as SVG'), run: () => exportSvg(true), off: () => !store.selection.size },
    { section: 'export', label: () => t('Export PNG…'), run: () => images.dialog() },
    { section: 'export', label: () => t('Export for draw.io'), run: exportDrawio, hint: () => t('Every page, as a .drawio file') },
    { section: 'export', label: () => t('Copy as PNG'), run: () => void images.copyPng(), hint: () => (store.selection.size ? t('The selection') : t('The whole page')) },
    { section: 'export', label: () => t('Copy as SVG'), run: () => void images.copySvg(), hint: () => (store.selection.size ? t('The selection') : t('The whole page')) },
    { section: 'export', label: () => t('Copy the page as text'), run: () => void copy(describe(store.doc), t('Copied as text')) },
    // content only: a shared drawing's room key and signing key stay in the file
    { section: 'export', label: () => t('Copy document JSON'), run: () => { const { collab: _keys, ...content } = store.doc; void copy(JSON.stringify(content, null, 1), t('Copied document JSON')) } },
    { section: 'arrange', label: () => t('Connect from the selection'), key: 'Shift+C', run: () => { canvas.root.focus(); canvas.startLink() }, off: () => store.readOnly || store.selection.size !== 1 },
    { section: 'arrange', label: () => t('Auto-layout'), key: 'Shift+L', run: () => layoutCmd.run(), off: () => !layoutCmd.when(), hint: () => t('Lays out the selection, or what on this page is not in order') },
    { section: 'arrange', label: () => t('Auto-layout, top to bottom'), run: () => layout.autoLayout('TB'), off: ro },
    { section: 'arrange', label: () => t('Auto-layout, left to right'), run: () => layout.autoLayout('LR'), off: ro },
    // only for a drawing that still has older rules: it keeps them until asked
    { section: 'arrange', label: () => t('Re-route the connectors…'), run: rerouteDialog, off: ro, show: () => store.doc.router < NEW_ROUTER },
    { section: 'insert', label: () => t('Add a comment'), key: 'Alt+Shift+C', run: () => comments?.add(), off: ro },
    { section: 'view', label: () => t('Comments'), run: () => comments?.togglePanel() },
    // dot voting, the timer, clustering (workshopui.ts writes its own rows)
    { section: 'arrange', label: () => '', run: () => {}, fill: (m) => workshop.fillMenu(m) },
    { section: 'view', label: () => t('Present'), key: 'F5', run: () => present() },
    { section: 'view', label: () => t('Find on the canvas'), key: 'Mod+F', run: () => find.open() },
    { section: 'view', label: () => t('Minimap'), key: 'Alt+Shift+M', run: () => minimap?.toggle() },
    { section: 'view', label: () => (canvas.snap ? t('Snap to grid: on') : t('Snap to grid: off')), run: () => { canvas.snap = !canvas.snap; saveView() } },
    {
      section: 'view',
      label: () => ({ auto: t('Theme: auto'), light: t('Theme: light'), dark: t('Theme: dark') } as Record<ThemeChoice, string>)[themeChoice()],
      run: () => { const order: ThemeChoice[] = ['auto', 'light', 'dark']; setTheme(order[(order.indexOf(themeChoice()) + 1) % order.length]) },
    },
    { section: 'help', label: () => t('Command palette'), key: 'Mod+K', run: () => commands.run('palette') },
    { section: 'help', label: () => t('Keyboard shortcuts'), key: '?', run: () => commands.run('shortcuts') },
    { section: 'help', label: () => t('About bento/draw'), run: aboutDialog },
  ] as MoreItem[]) moreMenu.add(r)
  more.trigger.innerHTML = ICON.more
  say(() => menuTip(more.trigger, t('More')))

  // the shape library: a shelf in the file and one in this browser (libpanel.ts)
  const library = mountLibrary({ store, canvas, stage, toast, phone, say })

  if (store.readOnly) {
    bar.append(mark, title, el('span', 'd-sep'), bSelect, bPan, bOutline, bComments, library.button, el('span', 'd-grow'), status, bPresent, more.root)
    bComments.classList.add('d-wide')
  } else {
    bar.append(
      mark, title, el('span', 'd-sep'),
      bSelect, bPan, shapesMenu.root, bSticky, bText, bFrame, bEdge, bDraw, bComment, toolsMenu.root, el('span', 'd-sep'),
      bUndo, bRedo, el('span', 'd-sep'), bOutline, bComments, library.button,
      el('span', 'd-grow'), status, bPresent, bSave, more.root,
    )
    for (const b of [bSelect, bPan, bSticky, bText, bFrame, bEdge, bDraw, bComment, bRedo, bOutline, bComments]) b.classList.add('d-wide')
  }

  // ── what floats over the stage
  const props = el('div', 'd-props')
  props.hidden = true
  props.setAttribute('role', 'toolbar')
  say(() => props.setAttribute('aria-label', t('Selection')))
  const foot = el('div', 'd-foot')
  const pages = el('div', 'd-pages')
  pages.setAttribute('role', 'tablist')
  say(() => pages.setAttribute('aria-label', t('Pages')))
  pages.classList.add('d-wide')
  // the same pages as a menu: a strip of tabs would have to scroll sideways
  const pagesMenu = createMenu('-', t('Pages'), {
    className: 'd-narrow d-pagesel',
    fill: () => {
      for (const p of store.doc.pages) pagesMenu.item(p.name, () => { store.openPage(p.id); focusBack(canvas.root, pagesMenu.menu) }, { selected: p.id === store.pageId })
      if (store.readOnly) return
      pagesMenu.separator()
      pagesMenu.item(t('Rename this page…'), renameDialog)
      pagesMenu.item(t('Add a page'), () => { newPage(); focusBack(canvas.root, pagesMenu.menu) })
      if (store.doc.pages.length > 1) pagesMenu.item(t('Delete this page'), dropPage)
    },
  })
  const zoom = el('div', 'd-zoom')
  const pct = el('button', 'd-btn d-pct', '100%')
  pct.type = 'button'
  say(() => { pct.title = t('Zoom to 100%') })
  pct.addEventListener('click', () => canvas.zoomAt(1))
  zoom.append(
    button('−', () => t('Zoom out'), () => canvas.zoomAt(canvas.cam.z / 1.25)),
    pct,
    button('+', () => t('Zoom in'), () => canvas.zoomAt(canvas.cam.z * 1.25)),
    button(ICON.fit, () => t('Fit the page (1)'), () => canvas.fit()),
  )
  foot.append(pages, pagesMenu.root, el('span', 'd-grow'), zoom)
  stage.append(props, foot)
  const templates = wireTemplates(store, canvas, stage)
  say(templates.relabel)

  // ── finding your way: Find (⌘F on the canvas) and the minimap (Alt+Shift+M)
  const find = createFind({ store, canvas, stage, say, covers: () => (minimap ? [minimap.root] : []) })
  const bMap = button(MAP_ICON, () => t('Minimap (Alt+Shift+M)'), () => minimap?.toggle())
  const mapOn = (on: boolean): void => { bMap.classList.toggle('on', on); bMap.setAttribute('aria-pressed', String(on)) }
  minimap = createMinimap({ store, canvas, stage, onShow: mapOn })
  mapOn(minimap.on)
  zoom.append(bMap)

  let toastTimer: ReturnType<typeof setTimeout> | undefined
  const toastEl = el('div', 'd-toast')
  toastEl.setAttribute('role', 'status')
  toastEl.hidden = true
  stage.append(toastEl)
  const layout = wireAutoLayout({ store, canvas, toast: (m) => toast(m) })
  const layoutCmd = autoLayoutCommand({ store, layout })
  mind = wireMindMap({ store, canvas, toast: (m) => toast(m) })
  function toast(msg: string): void {
    toastEl.textContent = msg
    toastEl.hidden = false
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { toastEl.hidden = true }, 2600)
  }
  // pictures of the drawing, and the drawing back out of them
  const images = imageExport({ store, canvas, toast, copyText: (text, said) => copy(text, said) })

  comments = new CommentsUI({ store, canvas, stage, main, toast })
  comments.onMode((on) => { bComment.classList.toggle('on', on); bComment.setAttribute('aria-pressed', String(on)) })
  comments.onPanel((open) => { bComments.classList.toggle('on', open); bComments.setAttribute('aria-pressed', String(open)) })
  bComment.setAttribute('aria-pressed', 'false')
  // dot voting, the timer, clustering (workshopui.ts)
  const workshop = mountWorkshop({ store, canvas, stage, toast, say })
  toolHook = workshop.onTool

  function note(msg: string, actions: Array<[string, () => void]>): HTMLElement {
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
    return n
  }

  // ── the camera for this page: where the reader left it, else everything
  const placeCamera = (): void => {
    const c = cams[store.pageId]
    if (c && [c.x, c.y, c.z].every((v) => typeof v === 'number' && Number.isFinite(v))) canvas.setCamera(c)
    else openingView()
  }
  /** Everything, or on a phone the part of it that can be read. */
  function openingView(): void {
    if (!phone.matches) { canvas.fit(); return }
    if (cams[store.pageId]) { delete cams[store.pageId]; saveView() }
    giving = true
    canvas.start()
    giving = false
    given = { ...canvas.cam }
  }
  requestAnimationFrame(placeCamera)

  // ── painting the chrome
  const paintStatus = (): void => {
    const name = currentFileName()
    document.title = `${store.dirty ? '• ' : ''}${store.doc.title} · bento/draw`
    if (frozen) status.textContent = t('Made by a newer bento/draw: open read-only')
    else if (store.readOnly) status.textContent = t('Read-only')
    else status.textContent = store.dirty ? t('Edited') : name ? t('Saved') : ''
    bSave.title = name
      ? withKey(t('Save to {file}', { file: name }), 'Mod+S') + (canWriteInPlace() ? '' : t(' (downloads a copy)'))
      : withKey(t('Save'), 'Mod+S')
    bUndo.disabled = !store.canUndo
    bRedo.disabled = !store.canRedo
    if (document.activeElement !== title) title.value = store.doc.title
  }

  let lastPage = store.pageId
  function newPage(): void {
    let id = ''
    store.changeDoc(() => { id = addPage(store.doc).id })
    store.openPage(id)
  }
  function dropPage(): void {
    const p = store.page
    if (p.shapes.length && !confirm(t('Delete "{name}" and the {n} items on it?', { name: p.name, n: String(p.shapes.length) }))) return
    store.changeDoc(() => { removePage(store.doc, p.id) })
  }
  /** A page being renamed in its tab: the strip waits for it (somebody else
   *  adding a page would take the box away, with half a name in it). */
  let renaming: { page: string; input: HTMLInputElement } | null = null
  const paintPages = (): void => {
    if (renaming?.input.isConnected && store.doc.pages.some((p) => p.id === renaming!.page)) return
    if (renaming) { const { input } = renaming; renaming = null; input.dispatchEvent(new Event('d-gone')) }
    const word = pagesMenu.trigger.querySelector('.bkm-label') as HTMLElement
    word.textContent = store.page.name
    word.dir = 'auto'
    menuTip(pagesMenu.trigger, `${t('Pages')}: ${store.page.name}`)
    pages.replaceChildren()
    for (const p of store.doc.pages) {
      const b = el('button', 'd-tab' + (p.id === store.pageId ? ' on' : ''), p.name)
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.setAttribute('aria-selected', String(p.id === store.pageId))
      b.dir = 'auto'
      b.title = store.readOnly ? p.name : t('{name}: double-click to rename', { name: p.name })
      b.addEventListener('click', () => store.openPage(p.id))
      if (!store.readOnly) b.addEventListener('dblclick', () => {
        const input = el('input', 'd-tab-edit')
        input.value = p.name
        input.setAttribute('aria-label', t('Page name'))
        b.replaceWith(input)
        input.focus()
        input.select()
        renaming = { page: p.id, input }
        let done = false
        // its page was deleted: the name is nobody's
        input.addEventListener('d-gone', () => { done = true })
        const end = (keep: boolean): void => {
          if (done) return
          done = true
          renaming = null
          const v = input.value.trim().slice(0, 80)
          const page = store.doc.pages.find((g) => g.id === p.id)
          if (keep && page && v && v !== page.name) store.changeDoc(() => { page.name = v })
          else paintPages()
        }
        input.addEventListener('blur', () => end(true))
        input.addEventListener('keydown', (e) => {
          e.stopPropagation()
          if (e.isComposing) return
          if (e.key === 'Enter') end(true)
          if (e.key === 'Escape') end(false)
        })
      })
      pages.append(b)
    }
    if (store.readOnly) return
    pages.append(button('+', t('Add a page'), newPage))
    if (store.doc.pages.length > 1) {
      pages.append(button('×', t('Delete this page'), dropPage))
    }
  }

  // ── the selection's properties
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

  function styling(open: boolean): void {
    props.classList.toggle('open', open)
    props.querySelector('.d-narrow')?.setAttribute('aria-expanded', String(open))
  }

  const paintProps = (): void => {
    const sel = store.selection
    const items = store.page.shapes.filter((s) => sel.has(s.id))
    // a change repaints this, so the control that made it keeps the focus
    const at = document.activeElement
    const had = at && props.contains(at) ? at.getAttribute('aria-label') : null
    props.replaceChildren()
    // with a drawing tool in hand and nothing selected, the presets are for
    // the new shapes (stylebar.ts)
    const tool = canvas.tool.t === 'place' || canvas.tool.t === 'edge'
    // the panel is not shown at phone width (styles.css), so it holds nothing there
    if (phone.matches) format.panel.content.replaceChildren()
    else format.paint()
    // wider than a phone, the Format panel holds all of this, presets included
    props.hidden = (!items.length && !tool) || store.readOnly || !phone.matches
    if (props.hidden) { styling(false); return }
    // on a phone these wait behind one button, so the drawing stays in view
    const style = el('div', 'd-style')
    const bStyle = button(ICON.style, t('Style'), () => styling(!props.classList.contains('open')))
    bStyle.append(el('span', '', t('Style')))
    bStyle.classList.add('d-narrow')
    props.append(bStyle)
    styling(props.classList.contains('open'))
    const presets = presetControls(items, mine, {
      restyle: (fn, only) => { if (items.length) store.change(() => { for (const it of items) if (only(it)) fn(it) }) },
      remember: (c) => { mine = { ...mine, ...c }; lsSetJson(STYLE_KEY, mine); if (!items.length) paintProps() },
    })
    if (!items.length) {
      style.append(presets)
      props.append(style)
      if (had) ([...props.querySelectorAll('[aria-label]')].find((n) => n.getAttribute('aria-label') === had) as HTMLElement | undefined)?.focus()
      return
    }
    const shapes = items.filter(isShape)
    const edges = items.filter(isEdge)
    const first = items[0]
    const look = lookOf(first)
    const onlyShapes = (it: Item): boolean => isShape(it)
    const onlyEdges = (it: Item): boolean => isEdge(it)
    // a picture covers its fill, and its words are a caption it may not have:
    // offer for it only what shows (its outline, turning, the order); a
    // stroke is all line: it has no fill to choose either
    const filled = shapes.filter((s) => s.kind !== 'image' && s.kind !== 'ink')
    const worded = items.some((it) => it.kind !== 'image' || !!it.text?.trim())
    if (filled.length) {
      const stickies = filled.every((s) => s.kind === 'sticky')
      const fills: Array<[string, string]> = stickies ? STICKY_COLORS.map((c) => [c.fill, c.name]) : FILLS
      style.append(swatches(t('Fill'), fills, lookOf(filled[0]).fill, false, (v) => canvas.setProps({ fill: v }, (it) => isShape(it) && it.kind !== 'image' && it.kind !== 'ink')))
    }
    style.append(swatches(t('Line'), STROKES.filter(([v]) => v !== 'none' || !(edges.length || shapes.some((s) => s.kind === 'ink'))), look.stroke, true, (v) => canvas.setProps({ stroke: v, ...(v !== 'none' && look.sw === 0 ? { sw: 1.5 } : {}) })))
    style.append(select(t('Line style'), [['solid', msg('Solid')], ['dashed', msg('Dashed')], ['dotted', msg('Dotted')]], look.dash, (v) => canvas.setProps({ dash: v === 'solid' ? undefined : v })))
    style.append(el('span', 'd-sep'), presets)
    if (edges.length) {
      const e = edges[0]
      style.append(el('span', 'd-sep'))
      style.append(select<RouteKind>(t('Route'), [['elbow', msg('Elbow')], ['straight', msg('Straight')], ['curve', msg('Curve')]], e.route ?? 'elbow',
        (v) => canvas.setProps({ route: v === 'elbow' ? undefined : v, pts: undefined }, onlyEdges)))
      const one = items.length === 1 ? e : null
      if (one) style.append(button('+◦', t('Add a waypoint (Shift+W)'), () => { canvas.addWaypoint(); canvas.root.focus() }))
      style.append(select<Tip>(t('Start tip'), TIPS, e.start ?? 'none', (v) => canvas.setProps({ start: v === 'none' ? undefined : v }, onlyEdges)))
      style.append(select<Tip>(t('End tip'), TIPS, e.end ?? 'arrow', (v) => canvas.setProps({ end: v === 'arrow' ? undefined : v }, onlyEdges)))
    }
    const size = look.size
    if (worded) {
      style.append(el('span', 'd-sep'))
      style.append(
        button('A−', t('Smaller text'), () => canvas.setProps({ size: Math.max(8, Math.round(size * 0.87)) })),
        button('A+', t('Larger text'), () => canvas.setProps({ size: Math.min(160, Math.round(size * 1.15) + (size < 12 ? 1 : 0)) })),
      )
      const bBold = button(ICON.bold, t('Bold'), () => canvas.setProps({ bold: look.bold ? undefined : true }))
      bBold.classList.toggle('on', look.bold)
      bBold.setAttribute('aria-pressed', String(look.bold))
      style.append(bBold)
    }
    if (shapes.length && worded) {
      style.append(select(t('Text alignment'), [['left', msg('Left')], ['center', msg('Centre')], ['right', msg('Right')]], lookOf(shapes[0]).align,
        (v) => canvas.setProps({ align: v }, onlyShapes)))
    }
    if (shapes.some((s) => s.kind !== 'frame' && !s.locked)) style.append(button('↻', t('Turn 15° (. and , turn it back)'), () => { canvas.rotate(15); canvas.root.focus() }))
    style.append(
      el('span', 'd-sep'),
      button(ICON.front, t('Bring to front (])'), () => canvas.restackSelection('front')),
      button(ICON.back, t('Send to back ([)'), () => canvas.restackSelection('back')),
    )
    props.append(
      style,
      button(ICON.copy, withKey(t('Duplicate'), 'Mod+D'), () => canvas.duplicateSelection()),
      button(ICON.trash, t('Delete'), () => { canvas.deleteSelection(); canvas.root.focus() }),
    )
    if (had) ([...props.querySelectorAll('[aria-label]')].find((n) => n.getAttribute('aria-label') === had) as HTMLElement | undefined)?.focus()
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
      const from = fromPhrase(page, s)
      b.append(el('small', '', t(kindOf(s.kind).name) + (to ? ` · ${t('connects to {list}', { list: to.join(', ') })}` : '') + (from ? ` · ${from}` : '')))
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

  store.on('doc', () => { paintStatus(); if (!store.lastChange.typing) paintProps(); queueOutline(); if (store.lastChange.full) paintPages(); if (store.lastChange.kept) toast(t('Someone else has changed this since, so it stays.')) })
  store.on('dirty', paintStatus)
  store.on('view', () => {
    if (store.pageId !== lastPage) { lastPage = store.pageId; paintPages(); placeCamera(); saveView() }
    paintProps()
    queueOutline()
  })
  repaintStyle = paintProps
  paintStatus()
  paintPages()
  paintProps()

  /** Switch the interface to another language. The drawing is not touched:
   *  nothing here is an edit, and the choice is kept by this browser. */
  function speak(code: string): void {
    setLocale(code)
    applyDirection()
    for (const fn of spoken) fn()
    canvas.relabel()
    paintStatus()
    paintPages()
    paintProps()
    paintOutline()
    comments?.paint()
    comments?.paintPanel()
  }

  if (frozen === 'router') toast(t('This drawing uses newer connector rules than this version knows. It is open read-only.'))
  else if (repaired.length) toast(t('This drawing was repaired while opening ({n} fixes).', { n: String(repaired.length) }))

  // ── saving
  async function save(forcePicker = false): Promise<void> {
    dropUnusedPictures()
    live.beforeWrite()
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
    download(images.svg(selectionOnly), `${fileBase(store.doc)}.svg`, 'image/svg+xml')
  }

  /** Every page as one .drawio file, which draw.io opens as it is. */
  function exportDrawio(): void {
    // the file name as the picture exports make it (exportimage.ts)
    download(writeDrawio(store.doc), `${fileBase(store.doc)}.drawio`, 'application/vnd.jgraph.mxfile')
    // (integration) draw.io's file has no place for these: say so, never silently
    const n = store.doc.pages.reduce((k, pg) => k + pg.shapes.filter((s) => s.kind === 'ink' || s.kind === 'image').length, 0)
    if (n) toast(t('{n} freehand strokes and pictures are plain boxes in the draw.io file.', { n: String(n) }))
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
    if (!store.replaceDoc(keepIdentity(parsed.doc, store.doc))) {
      throw Object.assign(new Error('bento/draw: the document is from a newer version (newer)'), {
        detail: t('That drawing was made by a newer bento/draw, so it cannot replace this one here. Nothing was changed. Opened as its own file, it can be viewed.'),
      })
    }
    requestAnimationFrame(openingView)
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

  // ── pictures
  /** Before a save: the pictures that no item and no undo or redo step names
   *  are not written. Not an edit, and nothing else moves. */
  function dropUnusedPictures(): void {
    if (store.readOnly) return
    const keep = new Set<string>()
    store.eachInHistory((json) => keysIn(json, keep))
    pruneAssets(store.doc, keep)
  }

  /** Pictures at a page point, or where the canvas places an addition:
   *  under the pointer, else on a free spot near the middle of the view. */
  async function addPictures(files: Blob[], at?: { x: number; y: number }): Promise<string[]> {
    if (store.readOnly || !files.length) return []
    const got = await insertImages(store, files, at ?? ((w, h) => canvas.placeFor(w, h)), toast, () => canvas.cancelDrag())
    if (got.ids.length) canvas.root.focus({ preventScroll: true })
    return got.ids
  }

  function pickImages(): void {
    if (store.readOnly) return
    const input = el('input')
    input.type = 'file'
    input.multiple = true
    input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.svg'
    input.addEventListener('change', () => { void addPictures([...input.files ?? []]) })
    input.click()
  }

  // a file dropped on the canvas: pictures where they fall, a draw.io file imported
  stage.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = store.readOnly ? 'none' : 'copy'
    if (store.readOnly) return
    canvas.root.classList.add('d-drop')
  })
  stage.addEventListener('dragleave', (e) => { if (!stage.contains(e.relatedTarget as Node | null)) canvas.root.classList.remove('d-drop') })
  stage.addEventListener('drop', (e) => {
    canvas.root.classList.remove('d-drop')
    // never the browser's own drop, which would open the file in this tab
    e.preventDefault()
    // the same as a drop anywhere else (takeFiles, below), but where it falls
    takeFiles([...e.dataTransfer?.files ?? []], canvas.toPage(e.clientX, e.clientY))
  })

  // ── import
  const excalidraw = wireExcalidraw(store, canvas, toast, openingView)
  function pickDrawio(): void {
    const input = el('input')
    input.type = 'file'
    input.accept = '.drawio,.xml,.svg,.png'
    input.addEventListener('change', () => {
      const f = input.files?.[0]
      // a picture bento/draw exported comes back as its shapes
      if (f) void images.carries(f).then((ours) => { void (ours ? images.addPicture(f) : importDrawio(f)) })
    })
    input.click()
  }

  /** Add a draw.io file's pages to this drawing: one undo step, and nothing
   *  already here is touched. A file that cannot be read changes nothing. */
  async function importDrawio(file: Blob): Promise<Imported | null> {
    if (store.readOnly) return null
    let got: Imported
    try {
      got = await readDrawio(new Uint8Array(await file.arrayBuffer()))
    } catch (e) {
      toast(importRefused(e))
      return null
    }
    if (store.readOnly) return null
    store.changeDoc(() => { store.doc.pages.push(...got.pages) })
    store.openPage(got.pages[0].id)
    requestAnimationFrame(openingView)
    if (got.lost.length) lostDialog(got)
    else toast(t('Imported {pages} page(s), {items} items', { pages: String(got.pages.length), items: String(got.items) }))
    return got
  }

  function lostDialog<L extends { names: string[] }>(
    got: { pages: unknown[]; items: number; lost: L[] },
    say: (l: L) => string = lostText as unknown as (l: L) => string,
    title = t('Import from draw.io'),
  ): void {
    const body = el('div', 'd-form')
    const list = el('ul', 'd-lost')
    // text nodes: a shape's name is whatever the file called it
    for (const l of got.lost) list.append(el('li', '', `${say(l)}${l.names.length ? `: ${l.names.join(', ')}` : ''}`))
    body.append(
      el('p', 'd-hint', t('Imported {pages} page(s), {items} items', { pages: String(got.pages.length), items: String(got.items) })),
      el('p', 'd-caption', t('What could not be brought in as it was')), list,
    )
    const done = el('button', 'd-btn d-primary', t('Done'))
    done.type = 'button'
    // it opens after the file is read, when the menu that asked is long gone:
    // closing it returns to the canvas, not to nothing
    const dlg = createDialog({ title, content: body, actions: [done], onClose: () => canvas.root.focus() })
    done.addEventListener('click', () => dlg.close())
    dlg.open()
  }

  function pickVsdx(): void {
    const input = el('input')
    input.type = 'file'
    input.accept = '.vsdx'
    input.addEventListener('change', () => {
      const f = input.files?.[0]
      if (f) void importVsdx(f)
    })
    input.click()
  }

  /** Add a Visio file's pages to this drawing, as importDrawio does: one undo
   *  step, nothing already here touched, nothing changed by a refusal. */
  async function importVsdx(file: Blob): Promise<VsdxImported | null> {
    if (store.readOnly) return null
    let got: VsdxImported
    try {
      got = await readVsdx(new Uint8Array(await file.arrayBuffer()))
    } catch (e) {
      toast(vsdxRefused(e))
      return null
    }
    if (store.readOnly) return null
    store.changeDoc(() => { store.doc.pages.push(...got.pages) })
    store.openPage(got.pages[0].id)
    requestAnimationFrame(openingView)
    if (got.lost.length) lostDialog(got, vsdxLostText, t('Import from Visio'))
    else toast(t('Imported {pages} page(s), {items} items', { pages: String(got.pages.length), items: String(got.items) }))
    return got
  }

  function renameDialog(): void {
    const p = store.page
    const body = el('div', 'd-form')
    const name = el('input')
    name.type = 'text'
    name.value = p.name
    name.maxLength = 80
    name.dir = 'auto'
    name.setAttribute('aria-label', t('Page name'))
    body.append(name)
    const go = el('button', 'd-btn d-primary', t('Rename'))
    go.type = 'button'
    const dlg = createDialog({ title: t('Page name'), content: body, actions: [go] })
    go.addEventListener('click', () => {
      const v = name.value.trim()
      if (v && v !== p.name) store.changeDoc(() => { p.name = v })
      dlg.close()
    })
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click() })
    dlg.open()
    name.focus()
    name.select()
  }

  /** Newer connector rules for a drawing that has older ones: the person's
   *  choice, and one undo step. */
  function rerouteDialog(): void {
    const body = el('div', 'd-form')
    body.append(
      el('p', 'd-hint', t('Connectors will go around shapes and meet turned shapes where they are drawn. Lines on every page may move. Your corners stay where you put them, and Undo puts it all back.')),
      el('p', 'd-hint', t('Once saved, older versions of bento/draw open this drawing read-only and may draw its connectors differently.')),
    )
    const go = el('button', 'd-btn d-primary', t('Re-route'))
    go.type = 'button'
    const dlg = createDialog({ title: t('Re-route the connectors'), content: body, actions: [go] })
    go.addEventListener('click', () => {
      store.changeDoc(() => { store.doc.router = NEW_ROUTER })
      dlg.close()
      canvas.root.focus()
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
      void forgetCopies(store) // what this browser kept until now can be read without it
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
    const langRow = el('label', 'd-lang', t('Language'))
    const lang = el('select', 'd-select')
    for (const c of localeChoices()) {
      const o = el('option', '', c.label) // in its own language
      o.value = o.lang = c.code
      o.selected = c.code === locale()
      lang.append(o)
    }
    lang.addEventListener('change', () => {
      speak(lang.value)
      dlg.close()
      aboutDialog() // in the new language
    })
    langRow.append(lang)
    body.append(langRow)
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
    apply.addEventListener('click', () => { if (found) { live.beforeWrite(); void applyUpdate(found, store.doc) } })
    body.append(upStatus)
    const dlg = createDialog({ title: t('About bento/draw'), content: body, actions: [check, apply] })
    dlg.open()
  }

  // ── keys and the clipboard, for the whole window
  const typing = (): boolean => {
    const a = document.activeElement
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a as HTMLElement).isContentEditable)
  }
  // every other key, the right-click menu, the palette and the ? sheet: one
  // list of commands (commands.ts, menus.ts)
  const commands = wireCommands({
    store, canvas, toast,
    // commands that live with their feature, listed with the rest (keys, palette, sheet)
    extra: [
      layoutCmd,
      // mind maps (mindmap-ui.ts): Tab and Enter on a topic stay that module's
      // keys (they work inside the label being typed too), so these have none
      // Present (present.ts): F5 from the open page's first step, Shift+F5
      // from the frame in view, Mod+Enter where F5 is the hardware's
      { id: 'present', group: 'view', en: msg('Present'), title: () => t('Present'), keys: ['F5', 'Mod+Enter'], scope: 'app', run: () => { present('page') } },
      { id: 'present-here', group: 'view', en: msg('Present from the frame in view'), title: () => t('Present from the frame in view'), keys: ['Shift+F5'], scope: 'app', run: () => { present('here') } },
      // finding your way (findbar.ts, minimap.ts)
      { id: 'find', group: 'view', en: msg('Find on the canvas'), title: () => t('Find on the canvas'), keys: ['Mod+F'], run: () => find.open() },
      { id: 'minimap', group: 'view', en: msg('Minimap'), title: () => t('Minimap'), keys: ['Alt+Shift+M'], scope: 'app', run: () => { minimap?.toggle() } },
      // review comments (commentsui.ts): Alt+Shift+C, as Shift+C connects;
      // Escape and Enter while placing stay that module's
      { id: 'comment', group: 'edit', en: msg('Add a comment'), title: () => t('Add a comment'), keys: ['Alt+Shift+C'], when: () => !store.readOnly, run: () => { if (comments?.placing) comments.setPlacing(false); else comments?.add() } },
      { id: 'comments-panel', group: 'view', en: msg('Comments'), title: () => t('Comments'), run: () => { comments?.togglePanel() } },
      // what the More menu's Insert and Import sections offer, for the palette too
      { id: 'image', group: 'file', en: msg('Image…'), title: () => t('Image…'), when: () => !store.readOnly, run: () => pickImages() },
      { id: 'import-mermaid', group: 'file', en: msg('Import Mermaid…'), title: () => t('Import Mermaid…'), when: () => !store.readOnly, run: () => layout.mermaidDialog() },
      { id: 'import-excalidraw', group: 'file', en: msg('Import from Excalidraw…'), title: () => t('Import from Excalidraw…'), when: () => !store.readOnly, run: () => excalidraw.pick() },
      { id: 'import-vsdx', group: 'file', en: msg('Import from Visio…'), title: () => t('Import from Visio…'), when: () => !store.readOnly, run: () => pickVsdx() },
      // the shape library (libpanel.ts): Alt+L, and Alt+Shift+L to add the selection
      { id: 'library', group: 'view', en: msg('Library'), title: () => t('Library'), keys: ['Alt+L'], scope: 'app', run: () => library.toggle() },
      { id: 'library-add', group: 'edit', en: msg('Add the selection to the library…'), title: () => t('Add the selection to the library…'), keys: ['Alt+Shift+L'], scope: 'app', when: () => store.selection.size > 0, run: () => library.addSelection() },
      // dot voting and the timer (workshopui.ts): Shift+D, Shift+T
      ...workshop.commands,
      // Share (collab.ts): the dialog, from the palette as from the bar
      { id: 'share', group: 'file', en: msg('Share'), title: () => t('Share'), run: () => collab.openDialog() },
      { id: 'templates', group: 'file', en: msg('Templates…'), title: () => t('Templates…'), when: () => !store.readOnly, run: () => templates.open() },
      { id: 'mind-new', group: 'edit', en: msg('New mind map'), title: () => t('New mind map'), when: () => !store.readOnly, run: () => { mind?.newMap() } },
      {
        id: 'mind-child', group: 'edit', en: msg('Add a child topic'), title: () => t('Add a child topic'),
        when: () => !store.readOnly && !!mind?.canAddChild(), run: () => { const it = [...store.selection][0]; if (it) mind?.addChild(it) },
      },
    ],
    save: (picker) => void save(picker),
    exportSvg, exportPng: () => images.dialog(), exportDrawio, importDrawio: pickDrawio, newPage, renamePage: renameDialog,
    toggleOutline: () => bOutline.click(),
    outlineOpen: () => !outline.hidden,
    toggleSnap: () => { canvas.snap = !canvas.snap; saveView() },
    copy: (cut) => {
      if (cut && store.readOnly) return
      const text = canvas.copyText()
      if (!text) return
      void navigator.clipboard?.writeText(text).catch(() => { /* the tab keeps its own copy */ })
      if (cut) canvas.deleteSelection()
    },
    paste: (at) => {
      if (store.readOnly) return
      // the clipboard may say no (a file:// page, a refused permission): the
      // tab's own last copy is pasted then
      const own = (): void => canvas.pasteText(canvas.lastCopied(), at)
      const read = navigator.clipboard?.readText?.()
      if (!read) { own(); return }
      void read.then((text) => (text ? pasteText(text, at) : own()), own)
    },
  })
  // Present's F5 (present.ts) is a command, with Mod+Enter and Shift+F5; this
  // is only its guard inside a text field, where the list leaves keys alone:
  // F5 never reloads the drawing away.
  addEventListener('keydown', (e) => {
    if (e.key === 'F5' && typing()) { e.preventDefault(); present(e.shiftKey ? 'here' : 'page'); return }
    // Alt+Left/Right and Cmd/Ctrl+Left/Right belong to the canvas (quick-
    // connect); with no field focused they must not be the browser's Back
    const mod = e.metaKey || e.ctrlKey
    const at = document.activeElement
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && mod !== e.altKey && !e.shiftKey && (!at || at === document.body || at === canvas.root)) e.preventDefault()
    // Find's ⌘F is a command on the canvas (findbar.ts); in its own bar it
    // stays Find's, and the browser's own Find stays everywhere else
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && find.root.contains(document.activeElement)) { e.preventDefault(); find.open() }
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
    const ours = text.startsWith('{"__bento":"draw-clip"')
    // a picture (a screenshot, an image copied from a page) comes before
    // text, unless the text is our own items
    const pics = ours ? [] : [...e.clipboardData?.files ?? []].filter(isPictureFile)
    if (pics.length) { e.preventDefault(); void takePictures(pics); return }
    if (!text) return
    e.preventDefault()
    if (!ours || !text.includes('"assets"')) { pasteText(text); return }
    // another drawing's pictures come along, each one checked against its key;
    // a gesture begun while they were checked is put back first
    let assets: unknown, wanted: Set<string> | undefined
    try { const clip = JSON.parse(text) as { assets?: unknown; items?: unknown }; assets = clip.assets; wanted = assetRefs(clip.items) } catch { /* pasted as it is */ }
    const go = (): void => { canvas.cancelDrag(); canvas.pasteText(text) }
    void adoptAssets(store.doc, assets, wanted).then(go, go)
  })
  // shapes copied in Excalidraw arrive as its clipboard JSON (excalidraw-ui.ts);
  // an SVG of ours comes back as its shapes (exportimage.ts); a Mermaid
  // flowchart is drawn, not pasted as one note per line (autolayout.ts)
  const pasteText = (text: string, at?: Pt): void => {
    if (excalidraw.paste(text)) return
    if (looksSvg(text)) images.addSvgText(text)
    else if (looksLikeMermaid(text)) layout.importMermaid(text)
    else canvas.pasteText(text, at)
  }
  /** Pictures pasted or dropped: one bento/draw exported comes back as its
   *  shapes (exportimage.ts); one with a draw.io diagram in it is imported;
   *  any other is added as a picture (imagein.ts), where `at` says. */
  async function takePictures(files: Blob[], at?: { x: number; y: number }): Promise<void> {
    const plain: Blob[] = []
    for (const f of files) {
      if (await images.carries(f)) { await images.addPicture(f); continue }
      // a draw.io picture names its format near its start
      if (/mxfile|mxGraphModel/.test(new TextDecoder('latin1').decode(await f.slice(0, 65536).arrayBuffer()))) { await importDrawio(f); continue }
      plain.push(f)
    }
    if (plain.length) await addPictures(plain, at)
  }
  /** Files dropped: a draw.io file is imported, pictures are taken as above. */
  function takeFiles(files: File[], at?: { x: number; y: number }): void {
    if (store.readOnly || !files.length) return
    const drawio = files.find((f) => /\.(drawio|xml)$/i.test(f.name))
    if (drawio) { void importDrawio(drawio); return }
    // an Excalidraw drawing or library (excalidraw-ui.ts), as its menu row takes it
    const exc = files.find((f) => /\.excalidraw(lib)?$/i.test(f.name))
    if (exc) { void excalidraw.importFile(exc, exc.name); return }
    // a Visio drawing (io/vsdx.ts), as its menu row takes it
    const vsdx = files.find((f) => /\.vsdx$/i.test(f.name))
    if (vsdx) { void importVsdx(vsdx); return }
    const pics = files.filter(isPictureFile)
    if (!pics.length) { toast(t('That file is not a picture bento/draw can add. PNG, JPEG, WebP, GIF and SVG work.')); return }
    void takePictures(pics, at)
  }
  // A file dropped on the window outside the canvas (the canvas's own drop,
  // above, puts pictures where they fall). Never let the browser open it in
  // place of the drawing, which would throw away unsaved work.
  const dragsFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
  addEventListener('dragover', (e) => { if (dragsFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = store.readOnly ? 'none' : 'copy' } })
  addEventListener('drop', (e) => {
    if (!dragsFiles(e) || e.defaultPrevented) return
    e.preventDefault()
    takeFiles([...e.dataTransfer?.files ?? []])
  })
  // Leaving with unsaved work should cost a prompt: a drawing that edits
  // itself has no server-side copy to fall back on.
  addEventListener('beforeunload', (e) => { if (store.dirty) { e.preventDefault(); e.returnValue = '' } })

  // ── somebody else's change (sync/session.ts): the chrome follows the drawing
  // without calling it this person's edit
  const live = wireLive(store)
  const session = live.session
  if (session) canvas.labels = { flush: () => session.flush(), toks: (page, id) => session.state.txt[elKey(page, id)]?.toks }
  // Share, the faces of who is here, and their pointers on the canvas
  const collab = createCollab({ store, canvas, live, toast })
  status.before(collab.root)
  spoken.push(() => collab.repaint())
  store.on('remote', () => {
    if (document.activeElement !== title) title.value = store.doc.title
    paintStatus()
    paintProps()
    queueOutline()
    if (store.lastChange.full || store.lastChange.pages) paintPages()
    // what was under way on it ended with it (canvas.ts), so it is said
    if (store.lastChange.gone) toast(t('The page you were on was deleted.'))
  })

  stackBars('.d-note', stage)
  wireAutosave(store, (restore, discard) => {
    note(t('Unsaved changes from an earlier session were found in this browser.'), [
      [t('Restore'), () => { restore(); requestAnimationFrame(openingView) }],
      [t('Discard'), discard],
    ])
  })
  // this browser has no room for a recovery copy: said once, and it goes when one is kept
  let noCopy: HTMLElement | undefined
  noticeRecovery({
    docId: () => store.doc.docId,
    show: (kind) => { noCopy = note(kind === 'too-large' ? t('This document is too large for a recovery copy in this browser. Save the file to keep your changes.') : t('There is no room for a recovery copy on this device. Save the file to keep your changes.'), [[t('Close'), () => {}]]); noCopy.setAttribute('role', 'status') },
    hide: () => noCopy?.remove(),
  })

  // ── the scripting surface (docs/PLATFORM.md §7)
  const end = (v: string | { el: string; side?: Side }): End => (typeof v === 'string' ? { el: v } : v)
  // The drawing as a script gets it. A script may write it into a file, so a
  // drawing nobody shared goes out disarmed here as it does from a save, or
  // that file would dial the relay when it is opened.
  const shown = (): DrawDoc => { if (!live.armed) live.beforeWrite(); return store.doc }
  publish({
    format: FORMAT,
    get doc() { return shown() },
    store, canvas,
    save: (picker = false) => save(picker),
    serialize: () => JSON.stringify(shown()),
    /** the whole file as a save would write it now (encrypted, if a password is set) */
    file: () => { dropUnusedPictures(); live.beforeWrite(); return serializeAuto(store.doc) },
    /** the live-collaboration session, or null for a copy that may send nothing */
    get sync() { return live.session },
    /** the live connection, in one word: 'off', 'connecting', 'live', 'viewer' or 'offline' */
    live: () => live.state(),
    /** open the Share dialog */
    share: () => collab.openDialog(),
    loadDoc,
    /** add a draw.io file's pages: a Blob in, what came and what was lost out (null if refused) */
    importDrawio,
    /** add a Mermaid flowchart to the open page: what came in, or null if refused */
    importMermaid: (text: string) => layout.importMermaid(text),
    /** Auto-layout the selection, or what is not in order on the page ('auto', 'TB', 'BT', 'LR', 'RL'); how many shapes it placed */
    autoLayout: (dir: Dir | 'auto' = 'auto') => layout.autoLayout(dir),
    /** Auto-layout as a command a registry can list: id, title, keys, run */
    autoLayoutCommand: layoutCmd,
    /** mind maps: a new root in view, or a child / sibling topic of a shape; the new topic's id */
    mindmap: {
      newMap: () => mind!.newMap(),
      addChild: (id: string) => mind!.addChild(id),
      addSibling: (id: string) => mind!.addSibling(id),
    },
    /** add pictures (Blobs) in a row centred on a page point; returns their ids */
    addPictures,
    /** add a .excalidraw file's page, or a library's items on this page: a Blob in, what came and what was lost out (null if refused) */
    importExcalidraw: (file: Blob, name?: string) => excalidraw.importFile(file, name),
    /** add a Visio .vsdx file's pages: a Blob in, what came and what was lost out (null if refused) */
    importVsdx,
    /** the drawing as text: each shape and what it connects to */
    describe: () => describe(store.doc),
    /** the current page (or the selection) as a standalone SVG document */
    exportSvg: (selectionOnly = false) => canvas.exportSvg(selectionOnly),
    /** the page (or the selection) as a PNG with the drawing in it: a Blob, or a data: URL with `as: 'dataURL'` */
    exportPng: async (opts: PngOpts & { as?: 'blob' | 'dataURL' } = {}): Promise<Blob | string> => {
      const { blob } = await images.png(opts)
      if (opts.as !== 'dataURL') return blob
      return await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(blob) })
    },
    /** add what an exported PNG or SVG carries to the open page, as one paste; null if nothing was added */
    addPicture: (file: Blob) => images.addPicture(file),
    /** every page as a .drawio document (plain mxGraph XML) */
    exportDrawio: () => writeDrawio(store.doc),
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
    /** every command (commands.ts): its id and words; run one by id, or open the menus */
    commands: {
      list: () => commands.list.map((c) => ({ id: c.id, title: c.title(), keys: c.keys ?? [], applies: (c.when?.() ?? true) && (c.enabled?.() ?? true) })),
      run: (id: string) => commands.run(id),
      openMenuAt: (x: number, y: number) => !!commands.openMenuAt(x, y),
    },
    /** open the templates gallery, or insert one by id ('flowchart', 'retro', …) */
    templates: { open: templates.open, insert: templates.insert },
    /** Find on the canvas: open(), search(q), step(back), state(), close() */
    find,
    /** the minimap: on, show(on), toggle(), frame() (page to map) */
    minimap,
    /** review comments: the threads in their one order, and the UI (pins, popover, panel) */
    threads: () => threadsOf(store.doc),
    comments,
    /** the shape library: add the selection, list, insert, move, rename, remove */
    library,
    fit: () => canvas.fit(),
    /** present from step `at` (0-based; 'here' = the frame in view; 'page' = the open page's first step); false if there is nothing to present */
    present: (at: number | 'here' | 'page' = 0): boolean => presenter!.start(at),
    /** the talk under way: { step, steps, pageId, frameId, moving, laser }, or null */
    presenting: () => presenter!.state(),
    presenter,
    stats: () => canvas.stats(),
    /** dot votes, the timer and clustering (workshopui.ts) */
    workshop: workshop.api,
    updates: { version: APP_VERSION },
    // setLocale here also repaints, as the picker in About does
    i18n: { ...i18nApi, setLocale: speak },
  })
  // the keys work from the first press: the canvas has the focus once the
  // drawing is open, unless something else (a dialog, a field) already took it
  if (!document.querySelector('.bkd-overlay')) {
    // without its ring until a key is pressed: nobody tabbed here, and a blue
    // frame round the whole drawing is the first thing a reader would see
    const { root } = canvas
    root.classList.add('d-quiet')
    for (const ev of ['keydown', 'blur']) root.addEventListener(ev, () => root.classList.remove('d-quiet'), { once: true })
    focusBack(root)
  }
}

function importRefused(e: unknown): string {
  switch (e instanceof ImportError ? e.code : 'damaged') {
    case 'not-drawio': return t('That is not a draw.io file. An SVG or PNG works only if it was exported with a copy of the diagram in it.')
    case 'too-big': return t('That file is too large to import. Nothing was changed.')
    case 'empty': return t('There is nothing to import in that file.')
    default: return t('That draw.io file is damaged and could not be read. Nothing was changed.')
  }
}

function lostText(l: Lost): string {
  const n = { n: String(l.n) }
  switch (l.code) {
    case 'shape': return t('{n} shape(s) of a kind this app does not have, drawn as rectangles', n)
    case 'picture': return t('{n} picture(s) left out', n)
    case 'link': return t('{n} link(s) left out', n)
    case 'data': return t('{n} shape(s) with data fields, left out', n)
    case 'hidden': return t('{n} hidden item(s) left out', n)
    case 'label-format': return t('{n} label(s) whose formatting was flattened', n)
    case 'label-place': return t('{n} label(s) that sit somewhere else', n)
    case 'label-long': return t('{n} label(s) cut short', n)
    case 'gradient': return t('{n} gradient(s) made one colour', n)
    case 'direction': return t('{n} turned or flipped shape(s) drawn the usual way round', n)
    case 'tip': return t('{n} line end(s) of a kind this app does not have, drawn as arrows', n)
    case 'end': return t('{n} line end(s) that came loose', n)
    case 'points': return t('{n} line(s) with too many corners, simplified', n)
    case 'unreachable': return t('{n} item(s) that belong to nothing in the file, left out', n)
    case 'swimlane': return t('{n} swimlane(s) made into frames', n)
  }
}

function vsdxRefused(e: unknown): string {
  switch (e instanceof VsdxError ? e.code : 'damaged') {
    case 'not-vsdx': return t('That is not a Visio .vsdx file.')
    case 'old-visio': return t('That is a Visio file from before 2013, or a protected one. Save it as .vsdx in Visio first.')
    case 'too-big': return t('That file is too large to import. Nothing was changed.')
    case 'empty': return t('There is nothing to import in that file.')
    default: return t('That Visio file is damaged and could not be read. Nothing was changed.')
  }
}

function vsdxLostText(l: VsdxLost): string {
  const n = { n: String(l.n) }
  switch (l.code) {
    case 'shape': return t('{n} shape(s) of a kind this app does not have, drawn as rectangles', n)
    case 'picture': return t('{n} picture(s) left out', n)
    case 'data': return t('{n} shape(s) with data fields, left out', n)
    case 'link': return t('{n} link(s) left out', n)
    case 'layer': return t('{n} layer setting(s) left out; every shape is shown', n)
    case 'theme': return t('{n} theme(s) left out: themed shapes take this app\'s colours', n)
    case 'theme-color': return t('{n} shape(s) with theme colours, given this app\'s colours', n)
    case 'field': return t('{n} text field(s), such as a date or a page number, left out', n)
    case 'group': return t('{n} group(s) taken apart into their shapes', n)
    case 'end': return t('{n} line end(s) that came loose', n)
    case 'background': return t('{n} background page(s) left out', n)
    case 'text-format': return t('{n} label(s) whose formatting was flattened', n)
    case 'label-long': return t('{n} label(s) cut short', n)
    case 'macro': return t('{n} macro project(s) left out, never run', n)
  }
}
